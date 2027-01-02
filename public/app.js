'use strict';

const safeStorageGet = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
const safeStorageSet = (key, value) => { try { localStorage.setItem(key, value); return localStorage.getItem(key) === value; } catch { return false; } };
const safeStorageRemove = (key) => { try { localStorage.removeItem(key); } catch { /* storage unavailable */ } };
const safeSessionGet = (key) => { try { return sessionStorage.getItem(key); } catch { return null; } };
const safeSessionSet = (key, value) => { try { sessionStorage.setItem(key, value); return sessionStorage.getItem(key) === value; } catch { return false; } };
// Install prompting is deliberately quiet: never on first open. It becomes
// eligible after a completed order or the third separate use, and
// «مش دلوقتي» defers it for a full 30 days instead of forever.
const INSTALL_DEFER_MS = 30 * 24 * 60 * 60 * 1000;
const INSTALL_MIN_VISITS = 3;
const UPDATE_DEFER_MS = 24 * 60 * 60 * 1000;
function recordInstallVisit() {
  const stored = Math.max(0, Math.min(999, Number(safeStorageGet('ingobia_install_visits') || 0) || 0));
  if (safeSessionGet('ingobia_install_visit_counted') === '1') return stored;
  const visits = Math.min(999, stored + 1);
  safeStorageSet('ingobia_install_visits', String(visits));
  safeSessionSet('ingobia_install_visit_counted', '1');
  return visits;
}
function readInstallDeferredUntil() {
  const until = Number(safeStorageGet('ingobia_install_deferred_until') || 0);
  if (Number.isFinite(until) && until > 0) return until;
  if (safeStorageGet('ingobia_install_dismissed') === '1') {
    // Legacy builds hid the prompt forever with no date. Convert that
    // choice to the current 30-day deferral rather than nagging at once.
    const migrated = Date.now() + INSTALL_DEFER_MS;
    safeStorageSet('ingobia_install_deferred_until', String(migrated));
    safeStorageRemove('ingobia_install_dismissed');
    return migrated;
  }
  return 0;
}
function readUpdateDeferredUntil() {
  const until = Number(safeStorageGet('ingobia_update_deferred_until') || 0);
  return Number.isFinite(until) && until > 0 ? until : 0;
}
const preferredScrollBehavior = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';

// One-shot GPS only (no continuous tracking). Every logout,
// navigation away, or page leave bumps this generation; a late geolocation
// or reverse-geocode callback from an older generation is discarded.
let geolocationGeneration = 0;
function cancelGeolocationRequests() {
  geolocationGeneration += 1;
  if (typeof state !== 'undefined' && state.geoStatus) {
    for (const [prefix, status] of Object.entries(state.geoStatus)) {
      if (status?.kind === 'loading') delete state.geoStatus[prefix];
    }
  }
}
// Local drafts carry addresses, coordinates and other people's names and
// phone numbers, so they expire instead of living in localStorage forever
// on a shared phone: order draft 48h, saved location 7 days, support
// draft 7 days (below). Entries written by older builds have no savedAt
// stamp and unknown age, so they are purged once on upgrade rather than
// granted a fresh lifetime. Every session end also deletes all three
// (clearSessionLocal), and switching to a different account does too.
const ORDER_DRAFT_TTL_MS = 48 * 60 * 60 * 1000;
const SAVED_LOCATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SUPPORT_DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
function readExpiringLocal(key, ttlMs) {
  try {
    const wrapped = JSON.parse(safeStorageGet(key) || 'null');
    const savedAt = Number(wrapped?.savedAt);
    if (!wrapped || typeof wrapped !== 'object' || !Number.isFinite(savedAt)
      || Date.now() - savedAt > ttlMs || savedAt > Date.now()) {
      if (wrapped !== null) safeStorageRemove(key);
      return null;
    }
    return wrapped.value && typeof wrapped.value === 'object' ? wrapped.value : null;
  } catch { safeStorageRemove(key); return null; }
}
function writeExpiringLocal(key, value) {
  return safeStorageSet(key, JSON.stringify({ savedAt: Date.now(), value }));
}
function normalizeSavedLocation(value) {
  if (!value || typeof value !== 'object') return null;
  const lat = value.lat === '' || value.lat === null || value.lat === undefined ? '' : Number(value.lat);
  const lng = value.lng === '' || value.lng === null || value.lng === undefined ? '' : Number(value.lng);
  const hasPin = Number.isFinite(lat) && lat >= -90 && lat <= 90
    && Number.isFinite(lng) && lng >= -180 && lng <= 180;
  const accuracy = Number(value.accuracy);
  const capturedAt = Number(value.capturedAt);
  const capturedValid = Number.isFinite(capturedAt) && capturedAt > 0 && capturedAt <= Date.now();
  let label = String(value.label || '').trim();
  // A generic GPS label is only "current" briefly. After that it is a
  // previously captured place the user must review, never a live claim.
  if (/^\s*(موقعي الحالي|موقع GPS\s*:.*)\s*$/.test(label)
    && (!capturedValid || Date.now() - capturedAt > 15 * 60 * 1000)) {
    label = 'موقع محفوظ سابقًا';
  }
  return {
    label,
    lat: hasPin ? lat : '',
    lng: hasPin ? lng : '',
    pinConfirmed: hasPin && value.pinConfirmed === true,
    accuracy: hasPin && Number.isFinite(accuracy) && accuracy > 0 && accuracy <= 100000 ? accuracy : '',
    capturedAt: hasPin && capturedValid ? capturedAt : null,
    source: ['gps', 'saved', 'manual'].includes(value.source) ? value.source : (hasPin ? 'saved' : 'manual'),
  };
}
const savedLocation = normalizeSavedLocation(readExpiringLocal('ingobia_location', SAVED_LOCATION_TTL_MS));
const savedDraft = readExpiringLocal('ingobia_order_draft', ORDER_DRAFT_TTL_MS);
// Resume marker for a create journey interrupted by closing the app:
// only the step and whether sign-in is still pending — no new personal
// data beyond the already-expiring draft. It shares the draft TTL, is
// cleared on deliberate navigation away, submit, logout/account switch,
// and never overrides a public route or an explicit ?service= link.
const CREATE_RESUME_KEY = 'ingobia_create_resume';
function readCreateResume() {
  const value = readExpiringLocal(CREATE_RESUME_KEY, ORDER_DRAFT_TTL_MS);
  const step = Number(value?.step);
  if (!value || ![1, 2, 3].includes(step)) return null;
  return { step, pendingCreate: value.pendingCreate === true };
}
function saveCreateResume(step = state.createStep, pendingCreate = state.pendingCreate) {
  writeExpiringLocal(CREATE_RESUME_KEY, {
    step: [1, 2, 3].includes(Number(step)) ? Number(step) : 1,
    pendingCreate: pendingCreate === true,
  });
}
function clearCreateResume() { safeStorageRemove(CREATE_RESUME_KEY); }
// Support composer draft: saved on this device only, tied to the account
// that wrote it, cleared on send and on every session end (logout/revoke),
// so a shared phone never shows the previous account's problem text.
const SUPPORT_NEW_DRAFT_KEY = 'ingobia_support_new_draft';
const emptySupportNewDraft = () => ({ subject: '', body: '', category: 'general', orderId: '' });
function readSupportNewDraft(userId) {
  try {
    const draft = JSON.parse(safeStorageGet(SUPPORT_NEW_DRAFT_KEY) || 'null');
    if (!draft || typeof draft !== 'object') return null;
    if (!Number.isFinite(Number(draft.savedAt)) || Date.now() - Number(draft.savedAt) > SUPPORT_DRAFT_TTL_MS) {
      safeStorageRemove(SUPPORT_NEW_DRAFT_KEY); return null;
    }
    if (draft.userId && userId && String(draft.userId) !== String(userId)) return null;
    return {
      subject: String(draft.subject || '').slice(0, 140),
      body: String(draft.body || '').slice(0, 4000),
      category: typeof draft.category === 'string' ? draft.category : 'general',
      orderId: typeof draft.orderId === 'string' ? draft.orderId : '',
    };
  } catch { return null; }
}
// Offline captain stage queue (Instinct, inspected 2026-12-31): only the
// captain's own next-stage transitions may wait for the network. New
// orders, payment, offers/negotiation, purchase recording and delivery
// codes are never queued. Items are account-bound, keep one stable
// key per order+from+to, and flush sequentially. The 24h window is
// only the auto-send window: an older item is kept and shown as
// waiting for a manual send, never silently deleted (offline audit
// OF-2 — the captain was told it was saved). The
// server treats an already-reached stage as duplicatePrevented, so a
// lost response can never notify twice or mint a second delivery code.
const OFFLINE_STAGE_QUEUE_KEY = 'ingobia_offline_stage_queue_v1';
const OFFLINE_STAGE_TTL_MS = 24 * 60 * 60 * 1000;
const OFFLINE_STAGE_MAX_ITEMS = 20;
const OFFLINE_STAGE_MAX_AUTO_ATTEMPTS = 3;
const OFFLINE_STAGE_CHAIN = ['captain_selected', 'en_route_pickup', 'arrived_pickup', 'purchased_or_received', 'en_route_customer', 'delivered'];
const OFFLINE_STAGE_NEXT = {
  captain_selected: 'en_route_pickup', en_route_pickup: 'arrived_pickup',
  arrived_pickup: 'purchased_or_received', purchased_or_received: 'en_route_customer',
  en_route_customer: 'delivered',
};
function normalizeOfflineStageQueue(raw, accountId, now = Date.now()) {
  if (!raw || typeof raw !== 'object' || String(raw.accountId || '') !== String(accountId || '')) return [];
  const seen = new Set(); const items = [];
  for (const item of Array.isArray(raw.items) ? raw.items : []) {
    const orderId = String(item?.orderId || '').slice(0, 128);
    const fromStatus = String(item?.fromStatus || '');
    const toStatus = String(item?.toStatus || '');
    const queuedAt = Number(item?.queuedAt);
    // Age never deletes a queued stage: past the auto-send window it
    // stays visible for a manual send (server refusal is then shown,
    // not silent). A future stamp (clock skew) is clamped to now.
    if (!orderId || OFFLINE_STAGE_NEXT[fromStatus] !== toStatus
      || !Number.isFinite(queuedAt) || queuedAt <= 0) continue;
    const key = `${accountId}:${orderId}:${fromStatus}:${toStatus}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({
      key, orderId, orderType: ['ride', 'purchase', 'pickup_delivery'].includes(item.orderType) ? item.orderType : '',
      fromStatus, toStatus, queuedAt: Math.min(queuedAt, now),
      attempts: Math.max(0, Math.min(99, Number(item.attempts) || 0)),
    });
    if (items.length >= OFFLINE_STAGE_MAX_ITEMS) break;
  }
  return items;
}
function readOfflineStageQueue(accountId) {
  if (!accountId) return [];
  try {
    const raw = JSON.parse(safeStorageGet(OFFLINE_STAGE_QUEUE_KEY) || 'null');
    const items = normalizeOfflineStageQueue(raw, accountId);
    if (raw && (String(raw.accountId || '') !== String(accountId) || items.length !== (raw.items || []).length)) {
      if (items.length) safeStorageSet(OFFLINE_STAGE_QUEUE_KEY, JSON.stringify({ accountId: String(accountId), items }));
      else safeStorageRemove(OFFLINE_STAGE_QUEUE_KEY);
    }
    return items;
  } catch { safeStorageRemove(OFFLINE_STAGE_QUEUE_KEY); return []; }
}
function saveOfflineStageQueue() {
  if (!state.offlineStageAccountId || !state.offlineStageQueue.length) {
    safeStorageRemove(OFFLINE_STAGE_QUEUE_KEY); return true;
  }
  return safeStorageSet(OFFLINE_STAGE_QUEUE_KEY, JSON.stringify({
    accountId: String(state.offlineStageAccountId), items: state.offlineStageQueue,
  }));
}
function purgeOfflineStageQueue() {
  if (typeof state !== 'undefined') {
    state.offlineStageQueue = []; state.offlineStageAccountId = ''; state.offlineStageError = '';
  }
  safeStorageRemove(OFFLINE_STAGE_QUEUE_KEY);
}
function syncOfflineStageQueueForUser() {
  // Pure load only (offline audit OF-4): this used to call
  // flushOfflineStageQueue(), which calls back here before its
  // in-flight promise exists — unbounded recursion for every online
  // captain, surfacing as a failed /api/me revalidation. Callers that
  // want a send call flush explicitly after syncing.
  const accountId = String(state.user?.id || '');
  if (!accountId) return;
  if (state.offlineStageAccountId !== accountId) {
    state.offlineStageQueue = readOfflineStageQueue(accountId);
    state.offlineStageAccountId = accountId;
    state.offlineStageError = '';
  }
}
function syncAndFlushOfflineStageQueue() {
  syncOfflineStageQueueForUser();
  if (state.user?.role === 'captain' && state.online) void flushOfflineStageQueue();
}
function pendingStagesForOrder(orderId) {
  return state.offlineStageQueue.filter((item) => String(item.orderId) === String(orderId));
}
function effectiveCaptainStatus(order) {
  const pending = pendingStagesForOrder(order?.id);
  return pending.length ? pending[pending.length - 1].toStatus : order?.status;
}
function enqueueOfflineStage(order, fromStatus, toStatus) {
  syncOfflineStageQueueForUser();
  if (!state.user?.id || state.user.role !== 'captain') throw new Error('تحديث المرحلة متاح للكابتن بس.');
  if (order.type === 'purchase' && toStatus === 'purchased_or_received') {
    throw new Error('سجّل الشراء من نموذج الشراء لما النت يرجع؛ مش هنحطه في طابور.');
  }
  if (OFFLINE_STAGE_NEXT[fromStatus] !== toStatus || effectiveCaptainStatus(order) !== fromStatus) {
    throw new Error('مرحلة الطلب اتغيرت. حدّث الطلب وراجع المرحلة الحالية.');
  }
  const key = `${state.user.id}:${order.id}:${fromStatus}:${toStatus}`;
  const existing = state.offlineStageQueue.find((item) => item.key === key);
  if (existing) return { item: existing, duplicate: true };
  if (state.offlineStageQueue.length >= OFFLINE_STAGE_MAX_ITEMS) {
    throw new Error('في تحديثات مراحل كتير مستنية النت. استنى الاتصال يرجع قبل ما تزود تحديث جديد.');
  }
  const item = {
    key, orderId: String(order.id), orderType: order.type || '',
    fromStatus, toStatus, queuedAt: Date.now(), attempts: 0,
  };
  state.offlineStageQueue = [...state.offlineStageQueue, item];
  state.offlineStageError = '';
  if (!saveOfflineStageQueue()) {
    state.offlineStageQueue = state.offlineStageQueue.filter((entry) => entry.key !== key);
    throw new Error('مقدرناش نحفظ تحديث المرحلة على الجهاز. جرّب لما النت يرجع.');
  }
  return { item, duplicate: false };
}
const isRetryableOfflineError = (error) => !error?.status
  || ['offline', 'service_unavailable'].includes(error.code)
  || error.status === 429 || error.status >= 500;
let offlineStageFlushPromise = null;
function flushOfflineStageQueue({ manual = false } = {}) {
  if (offlineStageFlushPromise) return offlineStageFlushPromise;
  if (!state.user?.id || state.user.role !== 'captain' || !state.online || navigator.onLine === false) {
    return Promise.resolve(false);
  }
  syncOfflineStageQueueForUser();
  if (!state.offlineStageQueue.length) return Promise.resolve(false);
  const accountId = String(state.user.id);
  state.offlineStageFlushing = true;
  offlineStageFlushPromise = (async () => {
    let sent = 0; let rejected = 0;
    try {
      while (state.offlineStageQueue.length
        && String(state.user?.id || '') === accountId && state.user.role === 'captain'
        && state.online && navigator.onLine !== false) {
        const item = state.offlineStageQueue[0];
        if (!manual && Date.now() - item.queuedAt > OFFLINE_STAGE_TTL_MS) {
          state.offlineStageError = 'في تحديث مرحلة مستني من أكتر من يوم. هو لسه محفوظ ومش هيتبعت لوحده؛ راجع حالة الطلب ودوس «ابعت دلوقتي» لو لسه صح.';
          break;
        }
        if (!manual && item.attempts >= OFFLINE_STAGE_MAX_AUTO_ATTEMPTS) {
          state.offlineStageError = 'حاولنا نبعت التحديث وماوصلش. هو لسه محفوظ، دوس «ابعت دلوقتي» لما النت يستقر.';
          break;
        }
        try {
          const result = await api(`/api/orders/${encodeURIComponent(item.orderId)}/transition`, {
            method: 'POST',
            body: { status: item.toStatus, idempotencyKey: item.key },
          });
          state.offlineStageQueue = state.offlineStageQueue.filter((entry) => entry.key !== item.key);
          saveOfflineStageQueue();
          if (result?.order) {
            state.myOrders = state.myOrders.map((order) => String(order.id) === String(item.orderId)
              ? { ...order, ...result.order } : order);
          }
          sent += 1;
        } catch (error) {
          if (isRetryableOfflineError(error)) {
            item.attempts += 1;
            state.offlineStageError = 'التحديث مابعتش لسه. هو محفوظ ومستني، وهنحاول تاني من غير ما يتبعت مرتين.';
            saveOfflineStageQueue();
            break;
          }
          // A real server refusal (cancelled/disputed/reassigned) ends
          // this order's chain: later queued stages depended on it.
          state.offlineStageQueue = state.offlineStageQueue
            .filter((entry) => String(entry.orderId) !== String(item.orderId));
          state.offlineStageError = friendlyErrorMessage(error, 'تحديث مرحلة ما اتقبلش. راجع حالة الطلب الحالية.');
          saveOfflineStageQueue();
          rejected += 1;
        }
      }
      if (sent || rejected) {
        await loadOrders({ extras: false }).catch(() => {});
        render(false);
        toast(rejected && !sent ? state.offlineStageError
          : sent === 1 ? 'اتبعت تحديث المرحلة اللي كان مستني النت'
            : `اتبعت ${sent} تحديث مرحلة كانوا مستنيين النت`);
      } else if (state.offlineStageError) render(false);
      return sent > 0;
    } finally {
      state.offlineStageFlushing = false;
      offlineStageFlushPromise = null;
    }
  })();
  return offlineStageFlushPromise;
}
function connectionBannerHtml() {
  const pending = state.user?.role === 'captain' ? state.offlineStageQueue.length : 0;
  if (state.online && !pending) return '';
  const lastData = state.ordersLoaded && state.ordersRefreshedAt
    ? ` آخر بيانات طلبات وصلتنا ${elapsed(state.ordersRefreshedAt)} وهي موسومة كده.`
    : '';
  if (!state.online) {
    // Role-honest tail: a guest has no orders or earnings to review, and
    // a customer has no earnings; only a captain reviews both. And
    // "last data" is only claimed when data actually arrived this
    // session — after an offline reload nothing has, so say it will
    // appear when the network returns instead (offline audit OF-3).
    const hasLastData = Boolean(state.ordersLoaded && state.ordersRefreshedAt);
    const review = !state.user
      ? 'تقدر تجهّز طلبك هنا وتبعته لما النت يرجع'
      : !hasLastData
        ? 'بياناتك هتظهر أول ما النت يرجع'
        : state.user.role === 'captain'
          ? 'تقدر تراجع آخر طلبات وأرباح وصلتنا'
          : state.user.role === 'customer'
            ? 'تقدر تراجع آخر طلبات وصلتنا'
            : 'تقدر تراجع آخر بيانات وصلتنا';
    return `<div class="connection-banner" role="status" aria-live="polite"><span><b>مفيش نت.</b> الطلبات الجديدة والدفع والعروض محتاجة نت، لكن اللي كتبته محفوظ و${review}.${lastData}${pending ? ` وفي ${pending} تحديث مرحلة مستني النت.` : ''}</span></div>`;
  }
  return `<div class="connection-banner" role="status" aria-live="polite"><span><b>في ${pending} تحديث مرحلة مستني يتبعت.</b>${state.offlineStageError ? ` ${esc(state.offlineStageError)}` : ' هيتبعت بالترتيب ومن غير تكرار.'}</span><button type="button" class="btn light small-btn" data-action="offline-stage-retry" ${state.offlineStageFlushing ? 'disabled aria-busy="true"' : ''}>${state.offlineStageFlushing ? 'بنبعت…' : 'ابعت دلوقتي'}</button></div>`;
}
// Generic unsaved-form memory is deliberately in-memory only: it survives
// a poll/re-render or leaving and returning in this session, but never
// persists admin reasons, phone numbers or addresses in localStorage.
// Order/support drafts keep their existing account-tied expiring storage.
const unsavedFormValues = new Map();
// Support reply drafts are per thread, in memory only: switching threads
// or going back never loses a typed reply, and a sent reply's draft is
// deleted so it cannot resurrect. Purged with the other drafts on
// account/role switch and session end.
const supportReplyDrafts = new Map();
const supportReplyDraftKey = (threadId) => `${state.user?.id || 'guest'}|${threadId || ''}`;
const emptyDraft = () => ({
  type: 'purchase', placeName: '', pickupAddress: '', pickupLat: '', pickupLng: '',
  dropoffAddress: savedLocation?.label || '', dropoffLat: savedLocation?.lat || '', dropoffLng: savedLocation?.lng || '',
  pickupPinConfirmed: '', dropoffPinConfirmed: savedLocation?.pinConfirmed ? 'true' : '', pickupAccuracy: '', dropoffAccuracy: savedLocation?.accuracy || '', pickupSavedAddressId: '', dropoffSavedAddressId: '',
  details: '', quantity: '', notes: '', purchaseEstimate: '', proposedFare: '50', promisedMinutes: '',
  passengerCount: '1', vehiclePreference: 'standard', vehicleType: 'taxi', preferredCaptainGender: 'any', stops: '', passengerGender:'', passengerRelationship:'', passengerName:'', passengerPhone:'', savedPassengerId:'', savePassenger:'', recipientName:'', recipientPhone:'',
});
const PUBLIC_ROUTE_VIEWS = { '/privacy': 'privacy', '/customer-terms': 'customerTerms', '/captain-guide': 'captainGuide', '/trust': 'trust', '/account-deletion': 'accountDeletion' };
function routeViewFromPath(pathname = location.pathname) {
  const normalized = String(pathname || '/').replace(/\/index\.html$/i, '').replace(/\.html$/i, '').replace(/\/+$/, '') || '/';
  return PUBLIC_ROUTE_VIEWS[normalized] || null;
}
const REFRESH_TOKEN_KEY = 'ingobia_refresh_token';
// Non-credential presence flag for boot after the access cookie expires.
// Refresh credential transport: on the web it lives only in the HttpOnly
// cookie (never JSON/localStorage). In the Android app it travels in the
// auth JSON and is stored encrypted via the SecureSession Capacitor plugin
// (Android Keystore), never in WebView localStorage.
const isNativeClient = () => Boolean(window.Capacitor?.isNativePlatform?.())
  || location.protocol === 'capacitor:' || location.protocol === 'file:';
function secureSessionPlugin() {
  try { return window.Capacitor?.registerPlugin?.('SecureSession') || null; } catch { return null; }
}
async function secureStoreGet(key) {
  const plugin = secureSessionPlugin();
  if (!plugin) return '';
  try { return String((await plugin.get({ key }))?.value || ''); } catch { return ''; }
}
async function secureStoreSet(key, value) {
  const plugin = secureSessionPlugin();
  if (!plugin) return false;
  try { await plugin.set({ key, value }); return true; } catch { return false; }
}
async function secureStoreRemove(key) {
  const plugin = secureSessionPlugin();
  // No plugin on a native client means deletion cannot be confirmed;
  // report failure instead of pretending the credential is gone.
  if (!plugin) return false;
  try { await plugin.remove({ key }); return true; } catch { return false; }
}
const legacyToken = safeStorageGet('ingobia_token');
if (!isNativeClient()) safeStorageRemove(REFRESH_TOKEN_KEY);
const PROFILE_CACHE_KEY = 'ingobia_profile_cache';
// Owner defect 2027-01-01: one transient 5xx/timeout made logout fail
// and trapped the user signed in. Logout is idempotent server-side, so
// api() retries it once; if it still fails we sign out locally and set
// this tombstone: boot must finish the server logout (the HttpOnly
// cookie is still there to present) BEFORE any session restore, so the
// account can never silently come back. A fresh sign-in clears it.
const LOGOUT_PENDING_KEY = 'ingobia_logout_pending';
// Instant-restore paint only, never a credential: 24h TTL so a shared or
// revoked device does not keep showing a name/balance indefinitely. The
// session itself (HttpOnly cookie / Keystore) is unaffected; after the TTL
// boot simply waits for /api/me instead of painting the cached profile.
const PROFILE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
// Only a non-sensitive subset is cached for instant restore: no phone,
// email, documents, addresses or payment data ever lands in localStorage.
function profileCacheSubset(user) {
  if (!user?.id || !user?.role) return null;
  const subset = {};
  for (const key of ['id','name','role','baseRole','grantedRoles','grantedRoleExpiries','multiRoleEnabled','capabilities','verificationStatus','needsPhone','needsGender','gender','vehicleType','fareCreditBalance','feeExemptOrders','activityRank','phoneMasked','accountSections']) {
    if (user[key] !== undefined) subset[key] = user[key];
  }
  subset.name = String(subset.name || 'حسابي');
  const cachedExpiries = subset.grantedRoleExpiries && typeof subset.grantedRoleExpiries === 'object' && !Array.isArray(subset.grantedRoleExpiries)
    ? Object.fromEntries(Object.entries(subset.grantedRoleExpiries).filter(([, v]) => typeof v === 'string')) : {};
  // A cached temporary role past its expiry must not reappear on instant
  // restore; the server demotes the session the same way.
  subset.grantedRoles = (Array.isArray(subset.grantedRoles) ? subset.grantedRoles.filter((r) => typeof r === 'string') : [subset.role])
    .filter((r) => r === subset.baseRole || !cachedExpiries[r] || Date.parse(cachedExpiries[r]) > Date.now());
  subset.grantedRoleExpiries = Object.fromEntries(Object.entries(cachedExpiries)
    .filter(([r, v]) => subset.grantedRoles.includes(r) && Date.parse(v) > Date.now()));
  if (!subset.grantedRoles.includes(subset.role) && subset.role !== subset.baseRole) {
    subset.role = subset.baseRole || subset.role;
    // Sections were decided by the server for the expired role; they must
    // not paint for the demoted role before /api/me revalidates.
    subset.accountSections = [];
  }
  subset.phoneMasked = typeof subset.phoneMasked === 'string' ? subset.phoneMasked.slice(0, 24) : '';
  subset.accountSections = Array.isArray(subset.accountSections)
    ? subset.accountSections.filter((section) => typeof section === 'string') : [];
  subset.capabilities = Array.isArray(subset.capabilities) ? subset.capabilities.filter((c) => typeof c === 'string') : [];
  return subset;
}
function cacheProfile(user) {
  const subset = profileCacheSubset(user);
  if (!subset) return false;
  return safeStorageSet(PROFILE_CACHE_KEY, JSON.stringify({ savedAt: Date.now(), profile: subset }));
}
function readCachedProfile() {
  try {
    const wrapped = JSON.parse(safeStorageGet(PROFILE_CACHE_KEY) || 'null');
    const savedAt = Number(wrapped?.savedAt);
    // Legacy unwrapped entries have unknown age: purge once on upgrade
    // rather than granting them a fresh lifetime (same rule as drafts).
    if (!wrapped || typeof wrapped !== 'object' || !Number.isFinite(savedAt)
      || savedAt > Date.now() || Date.now() - savedAt > PROFILE_CACHE_TTL_MS) {
      if (wrapped !== null) safeStorageRemove(PROFILE_CACHE_KEY);
      return null;
    }
    return profileCacheSubset(wrapped.profile);
  } catch { safeStorageRemove(PROFILE_CACHE_KEY); return null; }
}
const cachedProfile = readCachedProfile();
// Auto-resume only a guest journey or a cached customer journey. A
// stored session with no cached profile has an unknown role, and a
// captain/staff account must never reopen into the customer create
// screen; their draft stays saved for a deliberate return as customer.
const createResume = readCreateResume();
const canResumeCreate = Boolean(createResume && savedDraft
  && !routeViewFromPath()
  && !new URLSearchParams(location.search).has('service')
  && (cachedProfile?.role === 'customer'
    || (!cachedProfile && !legacyToken)));
const state = {
  token: safeStorageGet(LOGOUT_PENDING_KEY) ? '' : legacyToken || '',
  // Native only, loaded from the Keystore at boot; always '' on the web.
  refreshToken: '',
  apiBase: window.CAPTAIN_INGOBIA_API_BASE || '', // api-config.js is authoritative; stale overrides are cleared there
  // Instant restore: the cached profile paints immediately on boot, then
  // /api/me validates in the background. A network/5xx failure never
  // signs the user out (see loadMe/refreshSession).
  user: safeStorageGet(LOGOUT_PENDING_KEY) ? null : cachedProfile, points: null, notifications: [], unreadNotifications: 0, config: null,
  sessions: null, sessionsLoading: false, sessionsError: '',
  supportThreads: null, supportThread: null, supportMessages: [], supportCannedReplies: [],
  supportLoading: false, supportError: '', supportQuery: '', supportStatusFilter: 'all',
  supportDraft: '', supportInternal: false, supportScopeFilter: 'all', termHelp: '', cardLimits: {}, supportNewSending: false,
  supportLastReadKey: '', supportPendingRender: false,
  supportNewDraft: readSupportNewDraft(cachedProfile?.id) || emptySupportNewDraft(),
  powerOverview: null, powerAccounting: null, powerLegacyReport: null, powerLoading: false, powerError: '',
  systemStatus: null, systemStatusLoading: false, systemStatusError: '', systemStatusRefreshedAt: 0,
  powerSection: '', powerLoadedSections: [], teamMetrics: null, teamTasks: [], teamTasksTruncated: false, teamTasksCanManage: false, teamMetricsDays: 30, powerUserQuery: '', powerSelectedUserId: '',
  adminUserSearch: { users: null, captains: null, capability: null }, captainFeeSelectedUser: null,
  powerCapabilityQuery: '', powerSubjectType: 'role', powerSubjectId: 'support',
  powerCapabilityReason: '', powerCapabilityDurationDays: 30, powerCapabilityFilter: 'all',
  powerCapabilityPending: {}, powerCapabilityOpenGroup: '', powerCapabilitySubjectQuery: '',
  powerCapabilitySaving: false, powerCapabilityMessage: '',
  adminActionQuery: '', captainFeeQuery: '', captainFeeMode: 'grant', captainFeeKind: 'orders',
  captainFeeValue: '15', captainFeeDurationDays: 30, captainFeeReason: '', captainFeeConfirm: false,
  captainFeeEditId: '', captainFeeCancelId: '', captainFeeCancelReason: '', captainFeeMessage: '',
  captainOrderFeeId: '', captainOrderFeeMode: 'percent', captainOrderFeeValue: '50',
  captainOrderFeeReason: '', captainOrderFeeManagerNote: '', captainOrderFeeConfirm: false,
  captainFeeOrders: [], captainFeeOrdersCaptainId: '', captainFeeOrdersQuery: '',
  captainFeeOrdersCursor: null, captainFeeOrdersHasMore: false, captainFeeOrdersTotal: 0,
  captainFeeOrdersLoading: false, captainFeeOrdersError: '', captainDebt: null,
  captainOrderFeePreview: null, captainOrderFeePreviewSignature: '',
  captainOrderFeePreviewLoading: false, captainOrderFeePreviewError: '',
  accountingUserId: '', powerOrderActionType: 'cancel', powerOrderActionOrderId: '',
  accountingAdjustmentDraft: { userId: '', orderId: '', type: 'adjustment_credit', amount: '', reversesReference: '', reason: '' },
  accountingAdjustmentPreview: null,
  feeExemptionAttempt: null, feeAdjustmentAttempt: null, accountingAttempt: null, orderActionAttempt: null, orderCreateAttempt: null, negotiateOfferAttempt: null, directAcceptAttempt: null,
  rideAdvancedOpen: false, ridePassengerCountBeforeMotorcycle: '',
  view: routeViewFromPath() || (new URLSearchParams(location.search).has('service') ? 'create'
    : canResumeCreate ? (createResume.pendingCreate && !cachedProfile ? 'auth' : 'create') : 'home'),
  registerRole: 'customer', captainDocuments: [], captainDocumentUploadsEnabled: false, myComplaints: [], adminDocumentPreview: null,
  myOrders: [], openOrders: [], ordersLoaded: false, ordersLoading: false,
  myOrdersCursor: null, myOrdersHasMore: false, myOrdersSummary: null, openOrdersCursor: null, openOrdersHasMore: false,
  openOrdersLoaded: false, openOrdersError: '', myOrdersError: '', openOrdersRefreshedAt: 0, adminError: '', adminRefreshedAt: 0,
  supportCursor: null, supportHasMore: false, supportMessagesCursor: null,
  supportOlderCursor: null, supportHasOlder: false, loadingMore: '',
  supportPagesLoaded: 1, supportOlderPagesLoaded: 0,
  deliveryCodes: {}, invoiceLoadingIds: [], offerSelectionBusyOrderId: '', cancelPanelOrderId: '', cancelCategory: 'other', cancelReason: '', cancelBusy: false,
  disputePanelOrderId: '', disputeReason: '', disputeBusy: false, myCoupons: null, myReferral: null, couponRedeemAttempt: null, pointPurchaseAttempt: null, pointPurchaseUncertain: false, pointPurchaseChecking: false, pointPurchaseCheckedMissing: false, savedPassengers: [], savedAddresses: [], recentPlaces: [], rankings: null, rankingsLoading: false, rankingsError: '', admin: null, adminLoadedSections: [], adminListLoading: '', places: [], placesAttribution: '', placesQuery: '', placesLoading: false, placesMessage: '', geoStatus: {}, addressPin: null,
  captainProfileId: '', captainProfile: null, captainProfileLoading: false, captainProfileError: '', captainProfileReturn: 'rankings',
  captainApplications: null, captainApplicationsPagination: null,
  captainApplicationsLoading: false, captainApplicationsError: '',
  createStep: canResumeCreate ? createResume.step : 1, reorderReview: false, draft: { ...emptyDraft(), ...(savedDraft || {}), ...({ purchase: { type: 'purchase' }, ride: { type: 'ride', purchaseEstimate: '0' } }[new URLSearchParams(location.search).get('service')] || {}) },
  pendingCreate: canResumeCreate ? createResume.pendingCreate : false, locationEdit: false, location: savedLocation,
  ordersFilter: 'active', captainOrderTypeFilter: 'all', captainOrderSort: 'newest', ordersRefreshing: false, ordersRefreshedAt: 0, online: navigator.onLine !== false,
  offlineStageQueue: readOfflineStageQueue(cachedProfile?.id), offlineStageAccountId: String(cachedProfile?.id || ''),
  offlineStageFlushing: false, offlineStageError: '',
  installPrompt: null, installHelpOpen: false, homeQuery: '', onboardingStepByRole: {}, onboardingHiddenRoles: {}, updateDismissedVersion: Number(safeStorageGet('ingobia_update_dismissed_version') || 0), updateDeferredUntil: readUpdateDeferredUntil(), installVisits: recordInstallVisit(), installDeferredUntil: readInstallDeferredUntil(),
  googleAuthState: 'idle', googleAttemptId: null, googleAuthError: '', banAppealDraft: readBanAppealDraft(), banAppealMessage: '',  // idle|starting|redirecting|returning|exchanging|done|failed
};
// Support-thread open race guard. Every open starts a new generation;
// leaving the thread/support context and every account-or-role switch
// invalidate the previous one. A response (or error) from an older
// generation is discarded whole: it must not replace the thread/messages,
// clear the newer request's loading state, render, or mark anything read.
// The account id + role captured at open time are checked as a second
// barrier, so a same-generation response can never land in another
// account's (or role's) screen.
let supportThreadGeneration = 0;
let supportThreadInFlight = null;
function invalidateSupportThreadOpen() {
  supportThreadGeneration += 1;
  supportThreadInFlight = null;
  state.supportLoading = false;
  state.supportPendingRender = false;
  return supportThreadGeneration;
}
function isCurrentSupportThreadOpen(generation, accountId, role) {
  return generation === supportThreadGeneration
    && String(state.user?.id || '') === String(accountId || '')
    && String(state.user?.role || '') === String(role || '');
}
function inSupportContext(view = state.view) {
  return view === 'support'
    || (view === 'admin' && effectivePowerSection() === 'support');
}
// Identity changed (sign-in as another account, role switch, session
// end): the previous account's thread, messages and inbox must not
// survive into the new context, and any in-flight open is stale.
function clearSupportThreadContext() {
  invalidateSupportThreadOpen();
  state.supportThreads = null; state.supportThread = null;
  state.supportMessages = []; state.supportCannedReplies = [];
  state.supportDraft = ''; state.supportInternal = false;
  state.supportError = ''; state.supportQuery = ''; state.supportStatusFilter = 'all';
  state.supportCursor = null; state.supportHasMore = false;
  state.supportMessagesCursor = null; state.supportOlderCursor = null;
  state.supportHasOlder = false; state.supportPagesLoaded = 1;
  state.supportOlderPagesLoaded = 0; state.supportLastReadKey = '';
}
// Instinct account inspection, corrected for the owner's rule: switching is
// NOT limited to customer/captain — one granted account may move among
// customer, captain, support, admin and developer. What must not move
// with it is the previous role's screen cache. Clear every role-scoped
// list/draft-of-action/attempt before the new role renders, and bump a
// generation so an in-flight load started under the old role can never
// land afterwards. The same account's order draft, support-new draft,
// saved location, theme and session deliberately survive a role switch;
// a different account still purges drafts via purgeLocalDrafts().
let roleContextGeneration = 0;
// In-flight searches that a newer search (or a role/account switch) must
// cancel for real, not merely ignore after they land.
let placeSearchController = null;
let placeSearchGeneration = 0;
function currentRoleContext() {
  return { generation: roleContextGeneration, accountId: String(state.user?.id || ''), role: String(state.user?.role || '') };
}
function isCurrentRoleContext(context) {
  return Boolean(context) && context.generation === roleContextGeneration
    && context.accountId === String(state.user?.id || '')
    && context.role === String(state.user?.role || '');
}
function clearRoleScopedCache() {
  roleContextGeneration += 1;
  placeSearchGeneration += 1;
  placeSearchController?.abort(); placeSearchController = null;
  abortCaptainFeeOrdersSearch();
  clearSupportThreadContext();
  state.points = null; state.notifications = []; state.unreadNotifications = 0;
  state.sessions = null; state.sessionsLoading = false; state.sessionsError = '';
  state.myOrders = []; state.openOrders = []; state.ordersLoaded = false; state.ordersLoading = false;
  state.myOrdersCursor = null; state.myOrdersHasMore = false; state.myOrdersSummary = null;
  state.openOrdersCursor = null; state.openOrdersHasMore = false;
  state.openOrdersLoaded = false; state.openOrdersError = ''; state.myOrdersError = ''; state.ordersRefreshing = false; state.ordersRefreshedAt = 0; state.openOrdersRefreshedAt = 0; state.adminError = ''; state.adminRefreshedAt = 0;
  state.deliveryCodes = {}; state.invoiceLoadingIds = []; state.myCoupons = null; state.myReferral = null; state.couponRedeemAttempt = null; state.pointPurchaseAttempt = null; state.pointPurchaseUncertain = false; state.pointPurchaseChecking = false; state.pointPurchaseCheckedMissing = false;
  state.savedPassengers = []; state.savedAddresses = []; state.recentPlaces = [];
  state.captainDocuments = []; state.captainDocumentUploadsEnabled = false; state.myComplaints = [];
  state.admin = null; state.adminLoadedSections = []; state.adminListLoading = ''; state.adminDocumentPreview = null;
  state.powerOverview = null; state.powerAccounting = null; state.powerLegacyReport = null;
  state.systemStatus = null; state.systemStatusLoading = false; state.systemStatusError = ''; state.systemStatusRefreshedAt = 0;
  state.powerLoading = false; state.powerError = ''; state.powerSection = ''; state.powerLoadedSections = [];
  state.teamMetrics = null; state.teamTasks = []; state.teamTasksTruncated = false; state.teamTasksCanManage = false;
  state.powerUserQuery = ''; state.powerSelectedUserId = ''; state.powerCapabilityQuery = '';
  state.adminUserSearch = { users: null, captains: null, capability: null }; state.captainFeeSelectedUser = null;
  state.powerCapabilityReason = ''; state.powerCapabilityPending = {}; state.powerCapabilityOpenGroup = '';
  state.powerCapabilitySubjectQuery = ''; state.powerCapabilitySaving = false; state.powerCapabilityMessage = '';
  state.adminActionQuery = ''; state.captainFeeQuery = ''; state.captainFeeReason = ''; state.captainFeeConfirm = false;
  state.captainFeeEditId = ''; state.captainFeeCancelId = ''; state.captainFeeCancelReason = ''; state.captainFeeMessage = '';
  state.captainOrderFeeId = ''; state.captainOrderFeeReason = ''; state.captainOrderFeeManagerNote = '';
  state.captainOrderFeeConfirm = false; state.captainFeeOrders = []; state.captainFeeOrdersCaptainId = '';
  state.captainFeeOrdersQuery = ''; state.captainFeeOrdersCursor = null; state.captainFeeOrdersHasMore = false;
  state.captainFeeOrdersTotal = 0; state.captainFeeOrdersLoading = false; state.captainFeeOrdersError = '';
  state.captainOrderFeePreview = null; state.captainOrderFeePreviewSignature = '';
  state.captainOrderFeePreviewLoading = false; state.captainOrderFeePreviewError = '';
  state.accountingUserId = '';
  state.accountingAdjustmentDraft = { userId: '', orderId: '', type: 'adjustment_credit', amount: '', reversesReference: '', reason: '' };
  state.accountingAdjustmentPreview = null;
  state.feeExemptionAttempt = null; state.feeAdjustmentAttempt = null; state.accountingAttempt = null;
  state.orderActionAttempt = null; state.negotiateOfferAttempt = null; state.directAcceptAttempt = null; state.offerSelectionBusyOrderId = '';
  state.places = []; state.placesAttribution = ''; state.placesQuery = '';
  state.placesLoading = false; state.placesMessage = ''; state.loadingMore = '';
  state.rankings = null; state.rankingsError = ''; state.rankingsLoading = false;
  state.captainProfileId = ''; state.captainProfile = null; state.captainProfileLoading = false;
  state.captainProfileError = ''; state.captainProfileReturn = 'rankings';
  state.captainApplications = null; state.captainApplicationsPagination = null;
  state.captainApplicationsLoading = false; state.captainApplicationsError = '';
  state.homeQuery = ''; state.geoStatus = {}; state.addressPin = null;
  state.orderCreateAttempt = null; state.cancelPanelOrderId = ''; state.cancelCategory = 'other';
  state.cancelReason = ''; state.cancelBusy = false; state.disputePanelOrderId = '';
  state.disputeReason = ''; state.disputeBusy = false; state.offerSelectionBusyOrderId = '';
  state.captainOrderTypeFilter = 'all'; state.captainOrderSort = 'newest'; state.ordersFilter = 'active';
  // Unsaved form memory is keyed by account+role, but it still holds the
  // outgoing role's typed reasons/phones/addresses in memory; empty it
  // here, before any render under the new identity. The same account's
  // order/support drafts keep their own expiring storage and survive.
  unsavedFormValues.clear();
  supportReplyDrafts.clear();
}
const app = document.getElementById('app');
function notifyAuthChanged() { try { window.dispatchEvent(new CustomEvent('ingobia:auth-changed', { detail: state.token })); } catch { /* native bridge optional */ } }
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// esc() alone cannot make a URL safe: a captain-supplied invoice value of
// "javascript:..." would execute in the customer's origin on click (where
// the access token lives). Only inline raster images the upload flow
// actually produces may render as invoice/document images, and the APK
// update link must be https. Everything else renders as nothing.
const safeImageDataUrl = (value) => (/^data:image\/(?:png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/.test(String(value || '')) ? String(value) : '');
const safeHttpsUrl = (value, fallback) => { try { const url = new URL(String(value || '')); return url.protocol === 'https:' ? url.href : fallback; } catch { return fallback; } };
const egp = (value) => {
  if (value === null || value === undefined || value === '') return 'غير محدد';
  const amount = Number(value);
  if (!Number.isFinite(amount)) return 'غير محدد';
  const text = `${amount.toLocaleString('en-US', { maximumFractionDigits: 2 })} ج`;
  // A negative amount inside RTL text must keep its minus sign attached
  // to the number, never drift to the other side and read as positive.
  return amount < 0 ? `\u2066${text}\u2069` : text;
};
const statusLabels = {
  published: 'مستني عروض', offers_available: 'وصلت عروض', negotiating: 'في تفاوض',
  awaiting_customer_approval: 'مستني موافقتك', captain_selected: 'اتختار الكابتن',
  en_route_pickup: 'رايح يستلم', arrived_pickup: 'وصل للمكان',
  awaiting_price_approval: 'مستني موافقة السعر', purchased_or_received: 'استلم طلبك',
  en_route_customer: 'في الطريق ليك', delivered: 'وصل — كود التأكيد مطلوب',
  completed: 'خلص', cancelled: 'اتلغى', disputed: 'في نزاع',
};
const activeStatuses = ['published', 'offers_available', 'negotiating', 'awaiting_customer_approval', 'captain_selected', 'en_route_pickup', 'arrived_pickup', 'awaiting_price_approval', 'purchased_or_received', 'en_route_customer', 'delivered', 'disputed'];
// Tracking honesty (Instinct, inspected 2026-12-31): only statuses the
// server actually records may be shown as a stage. Anything else is
// «بنتأكد» with a re-ask button — never the raw status string and never
// an invented stage, live location or arrival time.
const knownOrderStatuses = new Set([...activeStatuses, 'completed', 'cancelled']);
const isUnknownOrderStatus = (order) => !knownOrderStatuses.has(order?.status);
const UNKNOWN_ORDER_STATUS_LABEL = 'بنتأكد من حالة الطلب…';
const icons = {
  home: '<path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
  orders: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6"/>',
  plus: '<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
  pin: '<path d="M12 21s7-5.5 7-11a7 7 0 1 0-14 0c0 5.5 7 11 7 11z"/><circle cx="12" cy="10" r="2.5"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  bag: '<path d="M5 8h14l-1 13H6zM9 8a3 3 0 0 1 6 0"/>',
  box: '<path d="m4 7 8-4 8 4v10l-8 4-8-4zM4 7l8 4 8-4M12 11v10"/>',
  pill: '<path d="m10 14 4-4M7.5 16.5a4.95 4.95 0 0 1 0-7l5-5a4.95 4.95 0 1 1 7 7l-5 5a4.95 4.95 0 0 1-7 0z"/>',
  store: '<path d="M4 10v10h16V10M3 6l1.5-3h15L21 6c0 2-1.5 3.5-3.5 3.5S14 8 14 6c0 2-1.5 3.5-3.5 3.5S7 8 7 6c0 2-1.5 3.5-3.5 3.5S3 8 3 6zM9 20v-6h6v6"/>',
  tools: '<path d="M14 7a4 4 0 0 1 5-4l-2.5 2.5L18 7l2.5-1.5A4 4 0 0 1 16 11L7 20a2.1 2.1 0 0 1-3-3l9-9z"/>',
  wallet: '<path d="M4 7h15a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h13M16 14h.01"/>',
  star: '<path d="m12 3 2.7 5.5 6 .9-4.3 4.2 1 6-5.4-2.8-5.4 2.8 1-6L3.3 9.4l6-.9z"/>',
  shield: '<path d="M12 3 5 6v6c0 4.5 3 7.5 7 9 4-1.5 7-4.5 7-9V6zM9 12l2 2 4-4"/>',
  chevron: '<path d="m14 6-6 6 6 6"/>',
  chevronBack: '<path d="m10 6 6 6-6 6"/>',
  pencil: '<path d="M4 20h4l10-10a2.8 2.8 0 0 0-4-4L4 16z"/><path d="m13 7 4 4"/>',
  bell: '<path d="M6 9a6 6 0 0 1 12 0c0 5 2 6 2 6H4s2-1 2-6M10 20a2 2 0 0 0 4 0"/>',
  repeat: '<path d="m17 2 4 4-4 4M21 6H8a5 5 0 0 0-5 5M7 22l-4-4 4-4M3 18h13a5 5 0 0 0 5-5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  car: '<path d="M5 16 6.5 9.5A2 2 0 0 1 8.4 8h7.2a2 2 0 0 1 1.9 1.5L19 16M5 16h14M5 16v4M19 16v4M7.5 13h.01M16.5 13h.01M9 20h6"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z"/>',
  refresh: '<path d="M20 12a8 8 0 1 1-2.3-5.6M20 3v5h-5"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  alert: '<path d="M12 3 2.5 20h19zM12 9v5M12 17.5h.01"/>',
  sliders: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  headset: '<path d="M4 13a8 8 0 0 1 16 0M4 13v4a2 2 0 0 0 2 2h1v-7H6a2 2 0 0 0-2 1zM20 13v4a2 2 0 0 1-2 2h-1v-7h1a2 2 0 0 1 2 1zM18 19v1a3 3 0 0 1-3 3h-3"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9 17 7M7 17l-2.1 2.1"/>',
  ticket: '<path d="M4 8a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-2a2 2 0 0 0 0-4zM14 6v2M14 11v2M14 16v2"/>',
  gift: '<path d="M4 11h16v9H4zM3 7h18v4H3zM12 7v13M12 7a3 3 0 1 1 3-3c0 2-3 3-3 3zM12 7a3 3 0 1 0-3-3c0 2 3 3 3 3z"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c1-3.5 3.5-5 6.5-5s5.5 1.5 6.5 5M16 5.5a3.5 3.5 0 0 1 0 6M18.5 15.5c1.6.7 2.7 2.2 3.2 4.5"/>',
  book: '<path d="M5 4h13a1 1 0 0 1 1 1v15H6a2 2 0 0 1-2-2zM4 18a2 2 0 0 1 2-2h13"/>',
  download: '<path d="M12 3v12M7 10l5 5 5-5M4 21h16"/>',
  receipt: '<path d="M6 3h12v18l-2-1.5L14 21l-2-1.5L10 21l-2-1.5L6 21zM9 8h6M9 12h6"/>',
};
// One 24-grid/stroke-2 family. Decorative icons are hidden from assistive
// tech because adjacent text or the control's aria-label carries the name;
// pass label only for a genuinely standalone meaningful icon. Directional
// paths are authored for RTL (forward=left, back=right) and never flipped.
const directionalIcons = new Set(['chevron', 'chevronBack', 'repeat']);
const icon = (name, cls = '', label = '') => {
  const classes = ['icon', directionalIcons.has(name) ? 'icon-directional' : '', cls].filter(Boolean).join(' ');
  const naming = label ? `role="img" aria-label="${esc(label)}"` : 'aria-hidden="true" focusable="false"';
  return `<svg class="${classes}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ${naming}>${icons[name] || icons.alert}</svg>`;
};
const roleIcon = (role) => role === 'support' ? 'headset' : role === 'developer' ? 'settings' : role === 'captain' ? 'wallet' : role === 'admin' ? 'shield' : 'plus';

const THEME_PREFERENCES = ['light', 'dark', 'system'];
const THEME_LABELS = { light: 'فاتح', dark: 'غامق', system: 'حسب التليفون' };
// If storage is blocked/full the choice still applies for this visit:
// the in-memory override keeps the selected card honest and stops the
// system listener from silently reverting it, and the card says the
// choice could not be saved instead of promising persistence.
let themePreferenceOverride = null;
let themePersistFailed = false;
function themePreference() {
  if (themePreferenceOverride) return themePreferenceOverride;
  const stored = safeStorageGet('ingobia_theme');
  return THEME_PREFERENCES.includes(stored) ? stored : 'system';
}
function currentTheme() {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}
function syncNativeTheme(resolved) {
  if (!isNativeClient()) return;
  try {
    // Capacitor's built-in SystemBars: DARK = light icons over the
    // dark page, LIGHT = dark icons over the light page, both bars.
    window.Capacitor?.registerPlugin?.('SystemBars')
      ?.setStyle?.({ style: resolved === 'dark' ? 'DARK' : 'LIGHT' })?.catch?.(() => {});
  } catch { /* older APK without the plugin keeps its system bars */ }
}
function applyTheme(preference, persist = false) {
  const next = THEME_PREFERENCES.includes(preference) ? preference : 'system';
  const resolved = next === 'system'
    ? (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    : next;
  document.documentElement.dataset.theme = resolved;
  document.documentElement.dataset.themePreference = next;
  document.documentElement.style.colorScheme = resolved;
  // Every theme-color meta (light/dark media pair) takes the resolved
  // colour, so a manual choice wins over the system media query.
  document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => {
    meta.content = resolved === 'dark' ? '#121a18' : '#f7f3ea';
  });
  const scheme = document.querySelector('meta[name="color-scheme"]');
  if (scheme) scheme.content = resolved;
  const appleBar = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
  if (appleBar) appleBar.content = resolved === 'dark' ? 'black' : 'default';
  if (persist) {
    const saved = safeStorageSet('ingobia_theme', next);
    themePersistFailed = !saved;
    themePreferenceOverride = saved ? null : next;
  }
  syncNativeTheme(resolved);
  return resolved;
}
function themeToggle() {
  const dark = currentTheme() === 'dark';
  const label = dark ? 'تفعيل الوضع النهاري' : 'تفعيل الوضع الليلي';
  return `<button type="button" class="icon-btn theme-toggle" data-action="toggle-theme" aria-label="${label}" title="${label}" aria-pressed="${dark}">${icon(dark ? 'sun' : 'moon')}<span class="sr-only">${label}</span></button>`;
}
function themeChoiceCard() {
  const preference = themePreference();
  const options = THEME_PREFERENCES.map((value) => {
    const selected = preference === value;
    return `<button type="button" class="theme-choice-btn${selected ? ' active' : ''}" data-action="set-theme" data-theme-pref="${value}" aria-pressed="${selected}" aria-label="الشكل: ${THEME_LABELS[value]}">${icon(value === 'dark' ? 'moon' : value === 'light' ? 'sun' : 'settings')}<span>${THEME_LABELS[value]}</span>${selected ? icon('check') : ''}</button>`;
  }).join('');
  const note = themePersistFailed
    ? 'مش قادرين نحفظ اختيارك على الجهاز ده، فهيتطبق لحد ما تقفل الصفحة بس.'
    : '';
  return `<section class="menu-card profile-group theme-choice"><h2>الشكل</h2><div class="theme-choice-row" role="group" aria-label="الشكل">${options}</div>${note ? `<small>${note}</small>` : ''}</section>`;
}
const systemThemeQuery = window.matchMedia?.('(prefers-color-scheme: dark)');
const onSystemThemeChange = () => {
  if (themePreference() === 'system') { applyTheme('system'); render(false); }
};
if (systemThemeQuery?.addEventListener) systemThemeQuery.addEventListener('change', onSystemThemeChange);
else systemThemeQuery?.addListener?.(onSystemThemeChange);
// A choice made in another tab applies here too, without a reload.
window.addEventListener('storage', (event) => {
  if (event.key && event.key !== 'ingobia_theme') return;
  themePreferenceOverride = null;
  themePersistFailed = false;
  applyTheme(themePreference());
  render(false);
});
// Sync status bars/native canvas with the pre-paint resolution.
applyTheme(themePreference());
const TECHNICAL_ERROR_PATTERN = /(auth\/|firebase|internal-error|typeerror|referenceerror|syntaxerror|failed to fetch|networkerror|load failed|undefined|\bnull\b|\bnan\b|\[object|stack|sql|sqlite|d1_|(?:http|error|status|خطأ|كود)\s*:?\s*[45]\d\d\b|request ?id|token|bearer|authorization|cookie|exception|not-object|unexpected token|constraint|foreign key|\bunique\b|cannot read|is not a function|\b[a-z]+_[a-z_]+\b)/i;
function safeUserMessage(message, fallback = 'حصلت مشكلة. جرّب تاني.') {
  const text = String(message || '').trim();
  if (!text || TECHNICAL_ERROR_PATTERN.test(text) || !/[\u0600-\u06FF]/.test(text)) return fallback;
  return text.slice(0, 220);
}
// Never expose Firebase/Google technical text to users; map every known code to short Arabic.
function friendlyErrorMessage(error, fallback = 'حصلت مشكلة. جرّب تاني.') {
  const code = String(error?.code || '');
  const byCode = {
    'auth/internal-error': 'تعذر إكمال تسجيل الدخول حاليًا. جرّب تاني.',
    'auth/popup-closed-by-user': 'نافذة Google اتقفلت قبل إكمال الدخول. جرّب تاني.',
    'auth/cancelled-popup-request': 'نافذة Google اتقفلت قبل إكمال الدخول. جرّب تاني.',
    'auth/popup-blocked': 'المتصفح منع نافذة Google. اسمح بالنوافذ المنبثقة وجرّب تاني.',
    'auth/unauthorized-domain': 'تسجيل Google غير متاح على هذا النطاق حاليًا. جرّب تاني.',
    'auth/operation-not-allowed': 'تسجيل Google غير متاح حاليًا. جرّب تاني.',
    'auth/network-request-failed': 'مقدرناش نوصل. شوف النت وجرّب تاني.',
    'auth/too-many-requests': 'محاولات كثيرة. استنى شوية وجرّب تاني.',
    'auth/user-disabled': 'الحساب ده موقوف. قدّم اعتراض من النموذج اللي تحت.',
    'auth/operation-not-supported-in-this-environment': 'المتصفح ده مش بيدعم تسجيل Google. جرّب متصفح تاني.',
    'auth/account-exists-with-different-credential': 'البريد ده مسجل بحساب تاني. جرّب حساب Google مختلف.',
    'auth/credential-already-in-use': 'حساب Google ده مرتبط بحساب تاني.',
    'auth/invalid-credential': 'بيانات الدخول مش صحيحة. جرّب تاني.',
    'auth/invalid-api-key': 'تسجيل Google غير متاح حاليًا. جرّب تاني.',
    'auth/app-deleted': 'تسجيل Google غير متاح حاليًا. جرّب تاني.',
    'auth/web-storage-unsupported': 'المتصفح مانع حفظ جلسة الدخول. فعّل ملفات تعريف الارتباط وجرّب تاني.',
    'auth/timeout': 'الدخول أخد وقت طويل. جرّب تاني.',
    'auth/missing-initial-state': 'جلسة الدخول انتهت قبل ما تكمل. جرّب تاني من نفس المتصفح.',
    'google/not-configured': 'تسجيل Google غير متاح حاليًا. جرّب تاني.',
    account_exists: 'البريد ده مسجل بحساب تاني. جرّب حساب Google مختلف.',
    google_account_exists: 'البريد ده مسجل بحساب تاني. جرّب حساب Google مختلف.',
    google_identity_conflict: 'حساب Google ده مرتبط بحساب تاني.',
    google_email_mismatch: 'بريد Google مختلف عن بريد حسابك الحالي.',
    google_email_unverified: 'بريد Google ده مش موثّق. وثّقه أو جرّب حساب Google تاني.',
    google_account_suspended: 'الحساب ده موقوف. قدّم اعتراض من النموذج اللي تحت.',
    google_role_invalid: 'اختر عميل أو كابتن الأول.',
    google_referral_invalid: 'راجع كود الدعوة واكتبه زي ما وصلك، أو سيبه فاضي وكمل.',
    invalid_google_token: 'جلسة Google انتهت. اضغط المتابعة باستخدام Google مرة واحدة تاني.',
    google_backend_unavailable: 'تعذر إكمال الدخول دلوقتي. جرّب تاني.',
    google_attempt_expired: 'محاولة الدخول انتهت. اضغط المتابعة باستخدام Google مرة واحدة تاني.',
    google_attempt_in_progress: 'بنكمل تسجيل دخولك…',
    google_timeout: 'نافذة Google أخدت وقت طويل. اقفلها واضغط المتابعة باستخدام Google مرة واحدة تاني.',
    google_cancelled: 'محاولة الدخول اتلغت. تقدر تجرب تاني.',
    offline: 'الطلب ما اتبعتش. اللي كتبته محفوظ، جرّب لما النت يرجع.',
    rate_limited: 'محاولات كثيرة. استنى شوية وجرّب تاني.',
    delivery_code_secret_not_configured: 'تأكيد التسليم غير متاح مؤقتًا. تواصل مع الدعم.',
  };
  if (byCode[code]) return byCode[code];
  if (code.startsWith('auth/')) return 'تعذر إكمال تسجيل الدخول حاليًا. جرّب تاني.';
  if (error?.name === 'TypeError' || /failed to fetch|networkerror|load failed/i.test(String(error?.message || ''))) {
    return 'مقدرناش نوصل. شوف النت وجرّب تاني.';
  }
  return safeUserMessage(error?.message, fallback);
}
// A failure message must say whether the action happened. A 4xx answer
// means the server refused it (nothing happened); no answer / 5xx means
// the outcome is unknown, so the user must check before retrying instead
// of paying or submitting twice.
function failureOutcomeNote(error) {
  const status = Number(error?.status || 0);
  if (status >= 400 && status < 500) return 'العملية ما اتنفذتش.';
  return 'مش متأكدين العملية وصلت ولا لأ؛ راجع الحالة قبل ما تعيدها عشان ما تتكررش.';
}
function perfMark(name) { try { performance.mark(`ingobia:${name}`); } catch { /* timing only */ } }
function toast(message, kind = 'info') {
  const el = document.getElementById('toast');
  const text = String(message || '');
  const inferred = /^(تم|اتحفظ|اتلغى|اتعدل|اتمنح|اتحذف|اتنسخ|اتثبتت|وصلت|اتبعتت|رجع|بقى|بقيت|نزل|خلص|أهلًا|اتحدثت|اتقفل|انتهت جلسات|اتسجلت|اتحولت|اتحط|بدأ|اخترنا|اتحدد|وصل طلبك)/.test(text) ? 'success'
    : /(تعذر|ما قدرناش|مقدرناش|مش قادرين|ماحصلش|ما ات|مش متاح|اتقفلت قبل|منع|موقوف|مش صحيح|لازم|اكتب|اختار|حدد|كمّل|أقل أجرة|مين اللي|أكّد دبوس|راجع|مفيش نتائج|الحفظ ما|تخفض لحد|النسبة|ملاحظة المدير|مش مفعّل)/.test(text) ? 'error' : 'info';
  const safeKind = ['success', 'error'].includes(kind) ? kind : inferred;
  // Errors interrupt (alert/assertive); success and info stay polite.
  // Set the live semantics before the text so the announcement uses them.
  el.setAttribute?.('role', safeKind === 'error' ? 'alert' : 'status');
  el.setAttribute?.('aria-live', safeKind === 'error' ? 'assertive' : 'polite');
  el.className = `show toast-${safeKind}`;
  el.textContent = safeUserMessage(message, 'حصلت مشكلة. جرّب تاني.');
  el.insertAdjacentHTML?.('afterbegin', icon(safeKind === 'success' ? 'check' : safeKind === 'error' ? 'alert' : 'bell'));
  const closeBtn = document.createElement?.('button');
  if (closeBtn) {
    closeBtn.type = 'button'; closeBtn.className = 'toast-close'; closeBtn.dataset.action = 'toast-close';
    closeBtn.setAttribute?.('aria-label', 'إغلاق التنبيه'); closeBtn.textContent = '×';
    closeBtn.addEventListener?.('click', () => { clearTimeout(toast.timer); el.classList.remove('show'); });
    el.appendChild?.(closeBtn);
  }
  clearTimeout(toast.timer); toast.timer = setTimeout(() => el.classList.remove('show'), safeKind === 'error' ? 6000 : 3500);
}
// Stable live region outside #app: order cards are recreated on poll,
// so a role=status card inserted with its text is not a reliable
// announcement. Only real own-order changes are announced, once per
// poll, summarized when several land together.
function announceStatus(message) {
  const el = document.getElementById('status-announcer');
  if (!el || !message) return;
  el.textContent = '';
  clearTimeout(announceStatus.timer);
  announceStatus.timer = setTimeout(() => { el.textContent = message; }, 30);
  announceStatus.timer?.unref?.();
}
function ownOrderAnnouncementSnapshot() {
  if (!['customer', 'captain'].includes(state.user?.role)) return null;
  return new Map(state.myOrders.map((order) => [String(order.id), {
    status: order.status,
    offers: pendingOffers(order).length,
  }]));
}
function announceOwnOrderChanges(previous) {
  if (!previous || !['customer', 'captain'].includes(state.user?.role)) return;
  const changes = [];
  for (const order of state.myOrders) {
    const before = previous.get(String(order.id));
    const offers = pendingOffers(order).length;
    if (!before) {
      if (isActive(order)) changes.push(`ظهر طلب ${orderTypeLabel(order)} جديد، حالته: ${statusLabel(order)}.`);
      continue;
    }
    if (before.status !== order.status) {
      changes.push(`تغيرت حالة طلب ${orderTypeLabel(order)}: ${statusLabel(order)}.`);
    } else if (offers > before.offers) {
      changes.push(`وصل عرض جديد على طلب ${orderTypeLabel(order)}؛ عندك ${offers} عرض مستني اختيارك.`);
    } else if (offers < before.offers && isActive(order)) {
      changes.push(`قلّت العروض المستنية على طلب ${orderTypeLabel(order)} وبقت ${offers}.`);
    }
  }
  if (!changes.length) return;
  announceStatus(changes.length <= 2
    ? changes.join(' ')
    : `${changes.slice(0, 2).join(' ')} وفي ${changes.length - 2} تحديثات تانية على طلباتك.`);
}
// Quick-choice chips mirror the field they fill: visual .active and
// programmatic aria-pressed must move together when the user types a
// different value instead of pressing a chip.
function syncChoiceChips(selector, selectedValue, numeric = false) {
  document.querySelectorAll(selector).forEach((chip) => {
    const active = numeric
      ? String(selectedValue).trim() !== '' && Number(chip.dataset.value) === Number(selectedValue)
      : chip.dataset.reason === selectedValue;
    chip.classList.toggle('active', active);
    chip.setAttribute('aria-pressed', String(active));
  });
}
function emptyState(iconName, title, detail = '', action = '') {
  return `<div class="empty-card ux-empty">${icon(iconName, 'empty-icon')}<b>${esc(title)}</b>${detail ? `<small>${esc(detail)}</small>` : ''}${action}</div>`;
}
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function isTransientError(error) {
  return Boolean(error) && (Number(error.status) >= 500
    || ['service_unavailable','google_backend_unavailable','offline'].includes(error.code)
    || error.name === 'TypeError' || error.name === 'AbortError'
    || /failed to fetch|networkerror|load failed/i.test(String(error.message || '')));
}
// Boot validation (/api/me) also retries 429 (rate limited) and 409
// (refresh-rotation race won by another tab): both are "wait a moment",
// not "signed out", and neither may clear the session. A definitive
// 401/403 is NOT retried here — api()/refreshSession already handled it,
// and only a refresh rejected as revoked/banned/expired ends the session.
function isRetryableLoadMeError(error) {
  return isTransientError(error) || Number(error?.status) === 429 || Number(error?.status) === 409;
}
function loadMeRetryDelayMs(error, attempt) {
  // Honour the server's Retry-After (seconds or HTTP-date), bounded so a
  // long rate-limit window cannot freeze boot: after the bounded wait we
  // retry once per remaining attempt and then keep the cached session.
  const retryAfter = error?.retryAfter;
  if (retryAfter !== null && retryAfter !== undefined && String(retryAfter).trim() !== '') {
    const seconds = Number(retryAfter);
    const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - Date.now();
    if (Number.isFinite(ms)) return Math.min(Math.max(ms, 250), 5000);
  }
  return 500 * (attempt + 1) ** 2;
}
async function persistAuthTokens(data) {
  let persisted = true;
  if (data?.token || data?.user) {
    safeStorageRemove(LOGOUT_PENDING_KEY);
    safeStorageSet('s', '1');
    // Access token is memory-only on web and Android alike (cookie /
    // Keystore refresh are the stored credentials); a user-only web
    // response drops the legacy in-memory Bearer copy.
    state.token = data.token || (isNativeClient() ? state.token : '');
  }
  if (data?.refreshToken && isNativeClient()) {
    state.refreshToken = data.refreshToken;
    // Await the Keystore write (the plugin commits synchronously) before
    // anyone reports success: a rotated refresh token that never reached
    // disk would leave the revoked old one in place after a restart, and
    // replaying it can revoke this device session. The legacy
    // localStorage copy is purged only once the encrypted write lands;
    // on failure it stays as the fallback and `persisted` reports false.
    const stored = await secureStoreSet(REFRESH_TOKEN_KEY, state.refreshToken);
    if (stored) safeStorageRemove(REFRESH_TOKEN_KEY);
    persisted = stored && persisted;
  } else if (data?.refreshToken) {
    // Defense in depth: a browser must never persist a refresh credential,
    // even if a server build mistakenly sends one.
    safeStorageRemove(REFRESH_TOKEN_KEY);
  }
  if (data?.user) persisted = cacheProfile(data.user) && persisted;
  return persisted;
}
// Native boot: restore the refresh token from the Keystore (migrating any
// legacy localStorage copy into it), before the first /api/me validation.
async function restoreNativeRefreshToken() {
  if (!isNativeClient() || state.refreshToken) return;
  state.refreshToken = await secureStoreGet(REFRESH_TOKEN_KEY);
  if (!state.refreshToken) {
    const legacy = safeStorageGet(REFRESH_TOKEN_KEY) || '';
    if (legacy) {
      state.refreshToken = legacy;
      if (await secureStoreSet(REFRESH_TOKEN_KEY, legacy)) safeStorageRemove(REFRESH_TOKEN_KEY);
    }
  }
}
// Switching to a DIFFERENT account on a shared phone must not inherit
// the previous account's order draft, saved location or support text.
// A guest signing in for the first time keeps their draft (pendingCreate
// flow), and a role switch for the same account keeps it too.
function purgeLocalDrafts() {
  state.location = null; state.addressPin = null; state.geoStatus = {};
  state.draft = { ...emptyDraft(), dropoffAddress: '', dropoffLat: '', dropoffLng: '', dropoffPinConfirmed: '' };
  state.supportNewDraft = emptySupportNewDraft();
  unsavedFormValues.clear();
  supportReplyDrafts.clear();
  purgeOfflineStageQueue();
  safeStorageRemove('ingobia_location');
  safeStorageRemove('ingobia_order_draft');
  clearCreateResume();
  safeStorageRemove(SUPPORT_NEW_DRAFT_KEY);
}
async function adoptAuthResult(result) {
  // apiOnce already persisted an auth response exactly once and recorded
  // the outcome on it; only persist here for a result that bypassed
  // apiOnce, so one token rotation never writes the Keystore twice.
  const persisted = typeof result?.sessionPersisted === 'boolean'
    ? result.sessionPersisted
    : await persistAuthTokens(result);
  if (result?.user) {
    // Account or role switch: any support thread still loading for the
    // previous identity is stale and its data must not carry over. A
    // plain token refresh for the same account+role keeps the open
    // thread (and its generation) untouched.
    const identityChanged = String(state.user?.id || '') !== String(result.user.id || '')
      || String(state.user?.role || '') !== String(result.user.role || '');
    if (identityChanged) clearRoleScopedCache();
    if (state.user?.id && String(state.user.id) !== String(result.user.id || '')) purgeLocalDrafts();
    state.user = result.user;
    purgeInternalNotesState();
    syncAndFlushOfflineStageQueue();
  }
  if (result?.points !== undefined) state.points = result.points;
  notifyAuthChanged();
  return persisted;
}
// The ONLY paths that end a session locally: explicit logout / account
// deletion (callers) and a refresh the server rejects as revoked, banned
// or expired (401/403 from /api/auth/refresh). Network, timeout and 5xx
// failures must never reach this function.
const GOOGLE_USED_KEY = 'ingobia_google_used';
// A leftover Firebase session must die with the app session (logout, ban,
// revoked refresh, account deletion, cancelled Google attempt): otherwise
// it sits in the browser ready to be exchanged by the next pending attempt.
// The used-flag avoids downloading Firebase on devices that never used
// Google; the timeout keeps a hung module load from blocking sign-out
// (the stored-nonce gate still prevents silent exchange if this fails).
async function signOutFirebaseLocal() {
  if (!safeStorageGet(GOOGLE_USED_KEY)) return true;
  safeStorageRemove(GOOGLE_USED_KEY);
  try {
    await Promise.race([
      Promise.resolve(window.ingobiaGoogleSignOut?.()),
      new Promise((resolve) => { const t = setTimeout(resolve, 3000); t?.unref?.(); }),
    ]);
    return true;
  } catch { return false; }
}
async function clearSessionLocal() {
  cancelGeolocationRequests();
  // Invalidate before the first await: a support-thread response landing
  // while the Keystore delete is in flight belongs to the ending account
  // and must be discarded, never applied or marked read.
  clearRoleScopedCache();
  clearSupportThreadContext();
  // Delete the Keystore credential first and await its synchronous
  // commit; callers surface a failure instead of claiming the device
  // session was erased when it may still be recoverable on restart.
  const secureRemoved = !isNativeClient() || await secureStoreRemove(REFRESH_TOKEN_KEY);
  state.token = ''; state.refreshToken = ''; state.user = null; state.points = null;
  state.myOrders = []; state.openOrders = []; state.admin = null; state.adminLoadedSections = []; state.adminDocumentPreview = null;
  state.ordersLoaded = false; state.myOrdersCursor = null; state.myOrdersHasMore = false; state.myOrdersSummary = null;
  state.openOrdersCursor = null; state.openOrdersHasMore = false;
  state.openOrdersLoaded = false; state.openOrdersError = ''; state.myOrdersError = '';
  state.openOrdersRefreshedAt = 0; state.adminError = ''; state.adminRefreshedAt = 0;
  state.supportCursor = null; state.supportHasMore = false; state.supportMessagesCursor = null;
  state.supportOlderCursor = null; state.supportHasOlder = false;
  state.supportPagesLoaded = 1; state.supportOlderPagesLoaded = 0;
  state.notifications = []; state.unreadNotifications = 0;
  state.sessions = null; state.sessionsError = '';
  state.supportThreads = null; state.supportThread = null; state.supportMessages = []; state.supportCannedReplies = [];
  state.supportDraft = ''; state.supportInternal = false; state.supportNewSending = false;
  state.supportQuery = ''; state.supportStatusFilter = 'all'; state.supportNewDraft = emptySupportNewDraft(); state.adminActionQuery = '';
  state.powerOverview = null; state.powerAccounting = null; state.powerLoadedSections = []; state.powerSelectedUserId = ''; state.teamMetrics = null; state.teamTasks = [];
  state.captainFeeOrders = []; state.captainFeeOrdersCaptainId = ''; state.captainFeeOrdersQuery = '';
  state.captainFeeOrdersCursor = null; state.captainFeeOrdersHasMore = false; state.captainFeeOrdersTotal = 0;
  state.captainOrderFeeId = ''; state.captainOrderFeePreview = null; state.captainOrderFeePreviewSignature = '';
  // GPS/draft privacy: the whole order draft (addresses, details, notes,
  // passenger/recipient names and phones, coordinates), the saved
  // location and the support draft never survive logout, revoked/expired
  // refresh, ban or account deletion on a shared device — in storage or
  // in memory, where the next account on this phone could read them.
  state.savedAddresses = []; state.recentPlaces = []; state.savedPassengers = [];
  state.pendingCreate = false; state.homeQuery = ''; state.places = []; state.placesQuery = ''; state.placesLoading = false; state.placesMessage = '';
  purgeLocalDrafts();
  try { clearGooglePending(); } catch { /* pending marker already gone */ }
  await signOutFirebaseLocal();
  safeStorageRemove('ingobia_token'); safeStorageRemove(REFRESH_TOKEN_KEY); safeStorageRemove(PROFILE_CACHE_KEY); safeStorageRemove('s');
  window.ingobiaNativeNotifications?.forgetLocal?.();
  notifyAuthChanged();
  return secureRemoved;
}
const AUTH_RESPONSE_PATH = /^\/api\/(auth\/|me$|me\/active-role$|me\/profile$)/;
async function apiOnce(path, options = {}) {
  if (!navigator.onLine) {
    const error = new Error('الطلب ما اتبعتش. اللي كتبته محفوظ، جرّب لما النت يرجع.');
    error.code = 'offline';
    throw error;
  }
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const externalSignal = options.signal || null;
  if (externalSignal?.aborted) {
    const cancelled = new Error('اتلغى البحث القديم');
    cancelled.name = 'AbortError'; cancelled.code = 'search_cancelled';
    throw cancelled;
  }
  const abortFromExternal = () => controller?.abort();
  externalSignal?.addEventListener?.('abort', abortFromExternal, { once: true });
  const timeout = controller ? setTimeout(() => controller.abort(), options.timeoutMs || 12000) : null;
  if (timeout && typeof timeout.unref === 'function') timeout.unref();
  let response; let data;
  try {
    response = await fetch(`${state.apiBase}${path}`, {
      method: options.method || 'GET',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}), ...(isNativeClient() ? { 'X-Ingobia-Client': 'android' } : {}) },
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: controller?.signal,
    });
    const contentType = response.headers.get('content-type') || '';
    data = contentType.includes('application/json')
      ? await response.json().catch(() => ({}))
      : {};
    if (!contentType.includes('application/json')) {
      // SPA fallback HTML from Pages means the request never reached the API
      // Worker. Surface a clear retryable error instead of treating {} as auth.
      const error = new Error('مقدرناش نوصل دلوقتي. جرّب تاني.');
      error.code = path === '/api/auth/google' ? 'google_backend_unavailable' : 'service_unavailable';
      error.status = response.status;
      throw error;
    }
  } catch (error) {
    if (error?.name === 'AbortError') {
      // A caller-cancelled search is not a service failure and must
      // never surface as an error toast or trigger an auth refresh.
      if (externalSignal?.aborted) {
        const cancelled = new Error('اتلغى البحث القديم');
        cancelled.name = 'AbortError'; cancelled.code = 'search_cancelled';
        throw cancelled;
      }
      const timeoutError = new Error('مقدرناش نوصل دلوقتي. جرّب تاني.');
      timeoutError.code = path === '/api/auth/google' ? 'google_backend_unavailable' : 'service_unavailable';
      throw timeoutError;
    }
    throw error;
  } finally {
    if (timeout) clearTimeout(timeout);
    externalSignal?.removeEventListener?.('abort', abortFromExternal);
  }
  if (!response.ok) {
    const error = new Error(safeUserMessage(data.error, response.status >= 500 ? 'الخدمة مش متاحة دلوقتي. جرّب تاني.' : 'حصلت مشكلة. جرّب تاني.'));
    error.code = data.code; error.status = response.status; error.requestId = data.requestId; error.retryAfter = response.headers.get('Retry-After');
    if (data.code === 'legal_consent_required' && data.consent && state.user) state.user.consent = data.consent;
    throw error;
  }
  // Login / Google / active-role / refresh may rotate token+refreshToken;
  // store whatever the server issued so the session survives restarts.
  // Awaited here, once, so every auth path (sign-in, refresh, role
  // switch) finishes the Keystore write before reporting success, and
  // the recorded outcome lets callers surface a persistence failure
  // instead of claiming the session is saved.
  if (AUTH_RESPONSE_PATH.test(path)) data.sessionPersisted = await persistAuthTokens(data);
  return data;
}
let refreshSessionPromise = null;
// Only a code that proves the session itself ended (expired/revoked) or
// the account is banned/closed clears the local session. A 403 such as
// origin_not_allowed rejects the request's origin, not the session, so
// the signed-in state is kept exactly as it was.
const SESSION_END_CODES = new Set(['authentication_required', 'session_expired', 'session_revoked', 'account_banned']);
function refreshSession() {
  if (refreshSessionPromise) return refreshSessionPromise;
  refreshSessionPromise = (async () => {
    try {
      for (let attempt = 0; ; attempt++) {
        try {
          if (isNativeClient()) await restoreNativeRefreshToken();
          const data = await apiOnce('/api/auth/refresh', {
            method: 'POST',
            // Web: empty body, the HttpOnly cookie is the credential.
            // Android: Bearer-path refresh token from the Keystore.
            body: isNativeClient() ? { refreshToken: state.refreshToken || '' } : {},
          });
          const persisted = await adoptAuthResult(data);
          if (!persisted) {
            // The rotation succeeded and the in-memory session is valid,
            // but the new refresh credential did not reach the Keystore.
            // Say so instead of reporting a saved session; a restart may
            // need a fresh sign-in.
            try { toast('تعذر حفظ الجلسة على الجهاز؛ ممكن تحتاج تسجل دخولك تاني بعد قفل التطبيق.'); } catch { /* toast unavailable during boot */ }
          }
          return data;
        } catch (error) {
          // 409 = a concurrent tab/device won the rotation race; the shared
          // cookie jar (web) or Keystore (Android) already holds the new
          // credential, so retry once instead of signing out.
          if (error?.status === 409 && attempt === 0) {
            if (isNativeClient()) state.refreshToken = await secureStoreGet(REFRESH_TOKEN_KEY);
            await delay(350);
            continue;
          }
          throw error;
        }
      }
    } catch (error) {
      // Revoked / banned / expired refresh is the one server answer that
      // ends the local session. Conflict, origin rejection, network,
      // timeout and 5xx keep the user signed in exactly as they were.
      if (SESSION_END_CODES.has(error?.code)) {
        const cleared = await clearSessionLocal();
        if (!cleared) {
          try { toast('انتهت الجلسة، لكن تعذر حذفها من التخزين الآمن على الجهاز. اقفل التطبيق وافتحه للتأكد.'); } catch { /* toast unavailable during boot */ }
        }
      }
      throw error;
    } finally { refreshSessionPromise = null; }
  })();
  return refreshSessionPromise;
}
// A definitive session 401 (not a failed login/appeal proof) ends the
// local session and its cached profile paint. Transient/5xx/429 never do.
const SESSION_401_CODES = new Set(['authentication_required', 'session_expired', 'session_revoked']);
async function clearOnDefinitive401(error) {
  if (error?.status !== 401 || !SESSION_401_CODES.has(error?.code)) return;
  if (state.token || state.refreshToken || state.user) {
    await clearSessionLocal();
    render(false);
  } else {
    safeStorageRemove(PROFILE_CACHE_KEY);
  }
}
async function api(path, options = {}) {
  const tokenAtStart = state.token;
  try {
    return await apiOnce(path, options);
  } catch (error) {
    // One quiet retry for safe requests on transient 5xx (owner 2027-01-01).
    const safeRetry = (!options.method || options.method === 'GET' || path === '/api/me/active-role' || path === '/api/auth/logout')
      && (error?.status >= 500 || error?.code === 'service_unavailable');
    if (safeRetry && !options.noTransientRetry) {
      await delay(700);
      return api(path, { ...options, noTransientRetry: true });
    }
    // A request sent before a role switch / token rotation carries the
    // revoked token and 401s through no fault of the new session:
    // retry once with the current token instead of refreshing (which
    // can trip refresh-reuse revocation) or clearing the new session.
    if (error?.status === 401 && state.token && state.token !== tokenAtStart
      && !/^\/api\/auth\/(login|google|refresh|logout)/.test(path)) {
      const retryToken = state.token;
      try {
        return await apiOnce(path, options);
      } catch (retryError) {
        if (state.token === retryToken) await clearOnDefinitive401(retryError);
        throw retryError;
      }
    }
    const hasSession = Boolean(state.token || state.refreshToken || state.user || safeStorageGet('s'));
    const shouldRefresh = error?.code !== 'search_cancelled' && !options.skipAuthRefresh && hasSession
      && !/^\/api\/auth\/(login|google|refresh|logout)/.test(path)
      && (error?.status === 401 || (path === '/api/me' && error?.status === 403));
    if (!shouldRefresh) { await clearOnDefinitive401(error); throw error; }
    // One refresh + one retry. If the refresh itself fails transiently the
    // session stays exactly as it was; only a session-end code clears it.
    await refreshSession();
    try {
      return await apiOnce(path, options);
    } catch (retryError) {
      // Refresh succeeded yet the session is still rejected: definitive.
      await clearOnDefinitive401(retryError);
      throw retryError;
    }
  }
}
// Authenticated file download (CSV/JSON) through fetch so credentials and
// the refresh-retry above apply, instead of a bare browser navigation.
async function downloadApiFile(path, filename, options = {}) {
  const attempt = () => fetch(`${state.apiBase}${path}`, {
    credentials: 'include',
    headers: state.token ? { Authorization: `Bearer ${state.token}` } : {},
  });
  let response = await attempt();
  if (response.status === 401 && (state.token || state.refreshToken || state.user)) {
    await refreshSession();
    response = await attempt();
    if (response.status === 401) {
      await clearSessionLocal();
      render(false);
    }
  }
  const contentType = response.headers.get('content-type') || '';
  if (!response.ok || (options.expect && !contentType.includes(options.expect))) {
    const error = new Error(options.errorMessage || 'تعذر التنزيل دلوقتي. جرّب تاني.');
    error.status = response.status;
    throw error;
  }
  if (options.returnText) return { text: await response.text(), headers: response.headers };
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a'); link.href = url; link.download = filename; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
const formData = (form) => Object.fromEntries(new FormData(form).entries());
const viewRoutes = { privacy: '/privacy', customerTerms: '/customer-terms', captainGuide: '/captain-guide', trust: '/trust', accountDeletion: '/account-deletion' };
// Every internal screen is a history entry, not just the legal routes:
// without this, browser Back from orders/profile/support fell through to
// home (or out of the app) instead of the previous internal screen.
const KNOWN_VIEWS = new Set(['home', 'auth', 'create', 'orders', 'points', 'rankings', 'profile', 'admin',
  'captainProfile', 'captainApplications',
  'privacy', 'customerTerms', 'captainGuide', 'trust', 'accountDeletion', 'profileData', 'profileAddresses',
  'profilePassengers', 'notifications', 'myComplaints', 'myTrust', 'referral', 'coupons', 'helpPolicies',
  'privacyData', 'support', 'sessions']);
function setView(view) {
  if (state.view !== view) cancelGeolocationRequests();
  // Leaving the support context abandons any thread still opening: its
  // late response must not resurrect the thread (or mark it read) on
  // whatever screen the user moved to.
  if (state.view !== view && inSupportContext(state.view) && !inSupportContext(view)) invalidateSupportThreadOpen();
  // Deliberate navigation away ends auto-resume (the draft itself stays
  // saved). Sign-in and pending profile completion are part of the same
  // create journey, so they keep the marker.
  if (view !== 'create' && view !== 'auth'
    && !(state.pendingCreate && ['profile', 'profileData'].includes(view))) {
    clearCreateResume();
  }
  const previousView = state.view;
  state.view = view;
  const route = viewRoutes[view] || '/';
  if (previousView !== view || location.pathname !== route) history.pushState({ view }, '', route);
  render(false);
  ensureViewData(view);
  schedulePolling();
  window.scrollTo({ top: 0 });
  focusViewHeading();
}
// A view change replaces the whole DOM, so focus would fall back to
// <body> and a screen-reader/keyboard user loses their place. Land on
// the new view's heading (programmatic focus only, never in tab order).
function focusViewHeading() {
  const heading = document.querySelector('#main-content h1');
  if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
  else document.getElementById('main-content')?.focus({ preventScroll: true });
}
window.addEventListener('popstate', (event) => {
  cancelGeolocationRequests();
  const stateView = event?.state?.view;
  const nextView = (KNOWN_VIEWS.has(stateView) ? stateView : null) || routeViewFromPath() || 'home';
  if (inSupportContext(state.view) && !inSupportContext(nextView)) invalidateSupportThreadOpen();
  if (nextView === 'create' || (nextView === 'auth' && state.pendingCreate)) saveCreateResume();
  else if (!(state.pendingCreate && nextView === 'profile')) clearCreateResume();
  state.view = nextView;
  render(false);
  ensureViewData(state.view);
  schedulePolling();
  focusViewHeading();
});
window.addEventListener('pagehide', cancelGeolocationRequests);
window.addEventListener('pagehide', invalidateSupportThreadOpen);
window.addEventListener('beforeunload', cancelGeolocationRequests);
window.addEventListener('beforeunload', invalidateSupportThreadOpen);
function draftHasContent(draft = state.draft) {
  const textKeys = ['placeName', 'pickupAddress', 'details', 'quantity', 'notes',
    'purchaseEstimate', 'promisedMinutes', 'stops', 'passengerName', 'passengerPhone',
    'recipientName', 'recipientPhone', 'savedPassengerId'];
  if (textKeys.some((key) => String(draft[key] ?? '').trim() !== ''
    && !(key === 'purchaseEstimate' && String(draft[key]) === '0'))) return true;
  if (String(draft.dropoffAddress || '') !== String(savedLocation?.label || '')) return true;
  if (draft.type !== 'purchase' || String(draft.proposedFare) !== '50'
    || String(draft.passengerCount) !== '1' || draft.vehicleType !== 'taxi'
    || draft.vehiclePreference !== 'standard' || draft.preferredCaptainGender !== 'any'
    || draft.passengerGender || draft.passengerRelationship || draft.savePassenger) return true;
  return Boolean(draft.pickupLat || draft.pickupSavedAddressId
    || (draft.dropoffLat && String(draft.dropoffLat) !== String(savedLocation?.lat || ''))
    || draft.dropoffSavedAddressId);
}
function saveDraft() {
  // A submitted/cleared draft is removed, not rewritten empty: an empty
  // entry would resurrect as a phantom resume and keep the personal
  // fields' container alive on a shared phone for another 48h.
  if (!draftHasContent()) { safeStorageRemove('ingobia_order_draft'); return; }
  writeExpiringLocal('ingobia_order_draft', state.draft);
}
function clearOrderDraft() {
  state.draft = emptyDraft();
  safeStorageRemove('ingobia_order_draft');
}
function startCreate(patch = {}, step = 1, options = {}) {
  cancelGeolocationRequests();
  state.reorderReview = Boolean(options.reorderReview);
  state.draft = { ...state.draft, ...patch };
  if (step === 1 && state.draft.type === 'purchase' && String(state.draft.purchaseEstimate) === '0') state.draft.purchaseEstimate = '';
  if (state.draft.type !== 'purchase') state.draft.purchaseEstimate = '0';
  saveDraft(); state.createStep = step; saveCreateResume(step, false); setView('create');
}
// Reorder is a fresh decision, not a clone: the old fare, purchase estimate,
// pin confirmations (and their stale accuracy) and passenger/recipient data
// never carry over. Only the need and the place text/coordinates are kept so
// the customer reviews the location first, then writes today's price.
function reorderDraft(order) {
  return {
    type: order.type, placeName: order.placeName || '', pickupAddress: order.pickupAddress || '',
    pickupLat: order.pickupLat || '', pickupLng: order.pickupLng || '',
    dropoffAddress: order.dropoffAddress || '', dropoffLat: order.dropoffLat || '', dropoffLng: order.dropoffLng || '',
    pickupPinConfirmed: '', dropoffPinConfirmed: '', pickupAccuracy: '', dropoffAccuracy: '',
    pickupSavedAddressId: '', dropoffSavedAddressId: '',
    details: order.details || '', quantity: order.quantity || '', notes: order.notes || '',
    purchaseEstimate: order.type === 'purchase' ? '' : '0', proposedFare: '', promisedMinutes: '',
    passengerCount: String(order.passengerCount || 1), vehiclePreference: order.vehiclePreference || 'standard',
    vehicleType: order.vehicleType || 'taxi', preferredCaptainGender: order.preferredCaptainGender || 'any',
    stops: order.stops || '',
    passengerGender: '', passengerRelationship: '', passengerName: '', passengerPhone: '',
    savedPassengerId: '', savePassenger: '', recipientName: '', recipientPhone: '',
  };
}
// An unknown status is treated as still-open for tracking (it must not
// fall into «السابقة» as if finished), while its actions stay locked
// until a real status arrives.
const isActive = (order) => activeStatuses.includes(order.status) || isUnknownOrderStatus(order);
const offerExpired = (offer) => offer.status === 'expired'
  || (offer.status === 'pending' && offer.expiresAt
    && new Date(offer.expiresAt).getTime() <= Date.now());
const pendingOffers = (order) => (order.offers || [])
  .filter((offer) => offer.status === 'pending' && !offerExpired(offer));
const visibleOffers = (order) => (order.offers || [])
  .filter((offer) => offer.status === 'pending' || offer.status === 'expired');
// «طلبك» means this account is a party (customer, selected captain, or
// an offer it sent) — an admin's orders list contains everyone's orders,
// and those must never be presented as the admin's own active order.
const ownActiveOrders = () => state.myOrders.filter((order) => isActive(order)
  && state.user && (order.customer?.id === state.user.id
    || order.captain?.id === state.user.id
    || (order.offers || []).some((offer) => offer.captainId === state.user.id)));
function orderAgeMinutes(createdAt) {
  const time = new Date(createdAt).getTime();
  return Number.isFinite(time) ? Math.max(0, Math.floor((Date.now() - time) / 60000)) : null;
}
function elapsed(createdAt) {
  const minutes = orderAgeMinutes(createdAt);
  if (minutes === null) return 'وقت الطلب غير ظاهر';
  if (minutes < 1) return 'لسه من لحظات';
  if (minutes === 1) return 'من دقيقة';
  if (minutes === 2) return 'من دقيقتين';
  if (minutes < 60) return `من ${minutes} دقيقة`;
  const hours = Math.floor(minutes / 60);
  if (hours === 1) return 'من ساعة';
  if (hours === 2) return 'من ساعتين';
  if (hours < 24) return `من ${hours} ساعة`;
  const days = Math.floor(hours / 24);
  return days === 1 ? 'من يوم' : days === 2 ? 'من يومين' : `من ${days} يوم`;
}
function orderAgeHtml(order, { open = false } = {}) {
  const minutes = orderAgeMinutes(order.createdAt);
  const freshness = minutes === null ? '' : minutes < 10 ? 'fresh' : minutes < 30 ? 'waiting' : 'stale';
  const exact = minutes === null ? '' : formatDateTime(order.createdAt);
  return `<span class="order-age ${freshness}" title="${esc(exact)}">${icon('clock')}<span>${open ? 'عمر الطلب ' : ''}${esc(elapsed(order.createdAt))}</span></span>`;
}
// Age of the last recorded order update, from the server's updatedAt —
// shown beside every tracked status so an old state is never presented
// as live. Missing/invalid timestamps say so instead of guessing.
// A published order has no automatic expiry in product law (only offers
// expire), so an old order still waiting for offers must say so plainly
// and offer the existing next steps instead of looking live forever.
function staleWaitingHtml(order) {
  const m = orderAgeMinutes(order?.createdAt);
  return m >= 120 && ['published', 'offers_available', 'negotiating'].includes(order.status)
    ? `<div class="notice-card compact" role="status"><b>الطلب مستني ${esc(elapsed(order.createdAt))}</b><p>لسه مفيش كابتن اتختار؛ سيبه أو راجعه من الطلبات.</p></div>` : '';
}
function orderUpdatedHtml(order) {
  const time = new Date(order?.updatedAt).getTime();
  if (!Number.isFinite(time)) return '<p class="tracking-updated">وقت آخر تحديث للطلب غير ظاهر.</p>';
  const exact = formatDateTime(time);
  return `<p class="tracking-updated" title="${esc(exact)}">${icon('clock')}<span>آخر تحديث للطلب: ${esc(elapsed(order.updatedAt))}</span></p>`;
}
function unknownOrderStatusHtml(order) {
  if (!isUnknownOrderStatus(order)) return '';
  return `<div class="notice-card compact tracking-unknown" role="status"><b>${UNKNOWN_ORDER_STATUS_LABEL}</b><p>الحالة اللي وصلتنا مش واضحة، فمش هنعرض مرحلة مش مؤكدة. حدّث عشان نشوف آخر حالة حقيقية.</p><button type="button" class="btn light small-btn" data-action="orders-refresh">اسأل تاني</button></div>`;
}
const cancellationCategoryLabels = {
  changed_mind: 'غيّرت رأيي', wrong_details: 'تفاصيل غلط', captain_delay: 'تأخير الكابتن',
  customer_unavailable: 'العميل مش متاح', captain_unavailable: 'الكابتن مش متاح',
  safety: 'سلامة', other: 'سبب آخر',
};
function cancellationHtml(order) {
  if (order.status !== 'cancelled') return '';
  const reason = String(order.cancellation?.reason || '').trim();
  const category = cancellationCategoryLabels[order.cancellation?.category] || '';
  const nextStep = state.user?.role === 'captain'
    ? 'الخطوة الجاية: الطلب ده انتهى، وتقدر تستقبل طلبات تانية. لو السبب مش واضح أو عندك معلومة ناقصة، كلّم خدمة العملاء عن الطلب.'
    : 'الخطوة الجاية: تقدر تطلب تاني من زر «اطلب تاني» بعد مراجعة الموقع والسعر، أو تكلّم خدمة العملاء عن الطلب لو السبب مش واضح.';
  return `<div class="notice-card compact tracking-cancelled" role="status"><b>الطلب اتلغى</b><p>${reason ? `اتلغى بسبب: ${esc(reason)}${category ? ` (${esc(category)})` : ''}` : 'مفيش سبب مرفق.'}</p><p>مفيش رسوم منصة على طلب ما كملش، ورصيد الكوبون ما بيتصرفش غير بعد اكتمال الطلب.</p><p>${nextStep}</p><button type="button" class="btn light small-btn" data-action="support-for-order" data-order="${esc(order.id)}" data-reason="محتاج مساعدة بخصوص طلب اتلغى.">كلّم خدمة العملاء عن الطلب</button></div>`;
}
function customerApprovalTrackingHtml(order) {
  if (order.status !== 'awaiting_customer_approval') return '';
  const isOrderCustomer = state.user?.role === 'customer' && order.customer?.id === state.user.id;
  if (isOrderCustomer) {
    const hasPendingOffer = pendingOffers(order).length > 0;
    return `<div class="notice-card compact tracking-approval" role="alert"><b>قرارك مطلوب قبل ما الطلب يكمل</b><p>${hasPendingOffer ? 'راجع العروض الظاهرة تحت واختار الكابتن المناسب أو ارفض العرض.' : 'العرض اللي كان مستني قرارك مش ظاهر دلوقتي؛ حدّث الطلبات عشان تشوف آخر حالة حقيقية قبل أي قرار.'} الطلب واقف عند قرارك، ومفيش كابتن هيتحرك قبل ما تختار.</p>${hasPendingOffer ? '' : '<button type="button" class="btn light small-btn" data-action="orders-refresh">حدّث الطلبات</button>'}</div>`;
  }
  return `<div class="notice-card compact tracking-approval" role="status"><b>مستني موافقة العميل</b><p>الطلب واقف عند قرار العميل في العرض. ما تتحركش ولا تبدأ التنفيذ قبل ما الحالة تتغير لتأكيد اختيار الكابتن.</p></div>`;
}
// The customer's wished-for completion time is not an ETA: it is shown
// to the captain before acceptance and labelled as a wish, never as a
// promised or guaranteed arrival.
function promisedMinutesHtml(order) {
  const minutes = Number(order?.promisedMinutes);
  if (!Number.isInteger(minutes) || minutes < 1) return '';
  return `<p class="order-note tracking-wish">${icon('clock')}<span>العميل يتمنى الطلب يخلص خلال ${minutes} دقيقة. ده وقت متمنى، مش وقت وصول مضمون ولا وعد من الكابتن.</span></p>`;
}
function netForFare(fare) {
  // Mirror the server half-open tiers: 49.99 is in 30-49 and 100.99 in
  // 50-100, while above the last tier there is no invented fee.
  const tiers = [...(state.config?.feeTiers || [])].sort((a, b) => a.minFare - b.minFare);
  const tier = tiers.find((t, i) => fare >= t.minFare && (t.maxFare === null || fare <= t.maxFare
    || (tiers[i + 1] && tiers[i + 1].minFare === t.maxFare + 1 && fare < tiers[i + 1].minFare && fare <= 200)));
  return tier ? { fee: tier.fee, net: Math.round((fare - tier.fee) * 100) / 100 } : null;
}
function feeTierAbove200(tiers = state.config?.feeTiers || []) {
  return (Array.isArray(tiers) ? tiers : []).find((tier) => Number(tier.minFare) <= 201
    && (tier.maxFare === null || tier.maxFare === undefined || Number(tier.maxFare) > 200)) || null;
}
function fareAbove200Hint(fare) {
  return Number(fare) > 200 && !netForFare(Number(fare))
    ? 'الأجرة فوق 200 ج مش مفعّلة حاليًا لأن مفيش شريحة رسوم لها. اختر 200 ج أو أقل، أو كلّم خدمة العملاء.'
    : '';
}
// Captain fee preview with the relief he actually holds. Mirrors the
// server choice (best relief; non-consumable before consumable on a
// tie). It is labelled expected: relief is reserved at completion, so
// another order completing first can spend a consumable exemption.
function captainFeePreview(fare) {
  const standard = netForFare(Number(fare));
  if (!standard) return null;
  const options = Array.isArray(state.points?.feeRelief?.options)
    ? state.points.feeRelief.options
    : (Number(state.user?.feeExemptOrders || 0) > 0
      ? [{ source: 'counter', kind: 'counter', amount: null, consumable: true, expiresAt: null }] : []);
  const chargedFor = (option) => {
    if (['counter', 'orders', 'time'].includes(option.kind)) return 0;
    if (option.kind === 'percent') return Math.round(standard.fee * Math.max(0, 100 - Math.min(100, Number(option.amount) || 0))) / 100;
    if (option.kind === 'fixed') return Math.max(0, Math.round((standard.fee - (Number(option.amount) || 0)) * 100) / 100);
    return standard.fee;
  };
  const best = standard.fee > 0 && options.length ? [...options].sort((a, b) =>
    chargedFor(a) - chargedFor(b)
    || Number(Boolean(a.consumable)) - Number(Boolean(b.consumable))
    || String(a.expiresAt || '9999').localeCompare(String(b.expiresAt || '9999')))[0] : null;
  const fee = best ? chargedFor(best) : standard.fee;
  return { standardFee: standard.fee, fee, relief: Math.round((standard.fee - fee) * 100) / 100,
    net: Math.round((Number(fare) - fee) * 100) / 100, reliefKind: best?.kind || null,
    consumable: Boolean(best?.consumable) };
}
function captainFeePreviewText(calc) {
  if (!calc) return 'الصافي غير محدد حاليًا لأن مفيش شريحة رسوم للأجرة دي.';
  if (calc.relief > 0) {
    return `رسوم قياسية ${egp(calc.standardFee)} · إعفاء/تخفيض متوقع ${egp(calc.relief)} · رسوم متوقعة ${egp(calc.fee)} · صافيك المتوقع ${egp(calc.net)}. الإعفاء بيتحجز عند إكمال الطلب.`;
  }
  return `رسوم المنصة ${egp(calc.fee)} · صافيك ${egp(calc.net)}`;
}
// Exact cost of the next negotiation and when the free allowance
// returns, stated before the captain sends anything.
function negotiationCostText() {
  const p = state.points;
  if (!p) return 'تكلفة التفاوض مش ظاهرة دلوقتي؛ حدّث قبل ما تفاوض.';
  const reset = p.freeResetsAt ? ` المجاني يرجع ${formatDateTime(p.freeResetsAt)} بتوقيت القاهرة.` : '';
  const cost = p.nextNegotiationCost;
  if (cost?.kind === 'free' || (!cost && Number(p.freeRemaining || 0) > 0)) {
    return `التفاوض الجاي هيستخدم محاولة مجانية واحدة من ${p.freeRemaining} باقية اليوم، من غير خصم فلوس. المحاولة بتتحسب عند إرسال العرض ومش بترجع لو العميل رفضه أو انتهى أو اختار كابتن تاني.${reset}`;
  }
  if (cost?.kind === 'paid' || (!cost && Number(p.paidBalance || 0) > 0)) {
    return `المجاني خلص. التفاوض الجاي هيخصم نقطة مدفوعة واحدة من رصيدك (${p.paidBalance} نقطة)، ومفيش خصم فلوس جديد دلوقتي؛ النقطة تكلفتها ${egp(cost?.pointPrice ?? p.extraPointPrice ?? 5)} عند الشراء. النقطة بتتحسب عند إرسال العرض ومش بترجع لو العميل رفضه أو انتهى أو اختار كابتن تاني.${reset}`;
  }
  return `مفيش محاولات تفاوض متاحة دلوقتي: المجاني خلص ومفيش نقاط مدفوعة. تقدر تقبل مباشرة مجانًا، أو تشتري نقطة بـ${egp(cost?.pointPrice ?? p.extraPointPrice ?? 5)}.${reset}`;
}


const ROLE_LABELS = { customer: 'عميل', captain: 'كابتن', admin: 'مدير', support: 'خدمة عملاء', developer: 'مطور' };
const PRIVILEGED_ROLES = ['admin', 'support', 'developer'];
const verificationLabel = (status) => ({ verified: 'موثّق', pending: 'قيد المراجعة', changes_requested: 'مطلوب تعديل', rejected: 'غير معتمد', not_required: 'غير مطلوب' }[status] || 'قيد المراجعة');
const profileIncomplete = (user = state.user) => Boolean(user && !PRIVILEGED_ROLES.includes(user.role)
  && (user.needsPhone || user.needsGender || !['male', 'female'].includes(user.gender)
    || (user.phoneMasked !== undefined && !String(user.phoneMasked || '').trim())
    || !String(user.name || '').trim()));
const captainProfileIncomplete = (user = state.user) => Boolean(user?.role === 'captain' && (profileIncomplete(user) || !user.vehicleType || !String(user.vehiclePlate || '').trim()));
function googleErrorMessage(error) {
  return friendlyErrorMessage(error, 'تعذر تسجيل الدخول باستخدام Google. جرّب تاني.');
}
const GOOGLE_PENDING_KEY = 'ingobia_google_pending';
const GOOGLE_PENDING_TTL_MS = 10 * 60 * 1000;
let googleRedirectConsumePromise = null;
// Login-CSRF gate (C-14): the URL marker is only a hint. A Google return
// is consumed ONLY when a pending attempt stored by this browser (at the
// explicit click) exists, carries a secure-random nonce, is unexpired,
// and — when the URL carries a marker — matches that marker's attemptId.
// A crafted ?googleAuth=... link on a browser with a leftover Firebase
// session therefore exchanges nothing and changes no account/role; role
// and pendingCreate always come from the stored attempt, never the URL.
function googleNonce() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function googleUrlAttemptId() {
  try { return new URLSearchParams(location.search).get('googleAuth') || ''; } catch { return ''; }
}
function markGoogleReturnUrl(pending) {
  try {
    const url = new URL(location.href);
    url.searchParams.set('googleAuth', pending.attemptId);
    url.searchParams.set('googleRole', pending.role || 'customer');
    if (pending.pendingCreate) url.searchParams.set('googlePendingCreate', '1');
    else url.searchParams.delete('googlePendingCreate');
    history.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`);
  } catch { /* mirrored storage below is the recovery path */ }
}
function clearGoogleReturnUrl() {
  try {
    const url = new URL(location.href);
    if (!url.searchParams.has('googleAuth')) return;
    url.searchParams.delete('googleAuth');
    url.searchParams.delete('googleRole');
    url.searchParams.delete('googlePendingCreate');
    history.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`);
  } catch { /* URL cleanup is cosmetic after auth resolves */ }
}
function validStoredGooglePending(pending) {
  return Boolean(pending && typeof pending === 'object'
    && typeof pending.attemptId === 'string' && pending.attemptId.length >= 8
    && typeof pending.nonce === 'string' && /^[a-f0-9]{32,}$/.test(pending.nonce)
    && pending.attemptId.endsWith(pending.nonce)
    && Number.isFinite(Number(pending.startedAt))
    && Number(pending.startedAt) <= Date.now() + 60 * 1000);
}
function readGooglePending() {
  const candidates = [];
  // Mirror in localStorage AND sessionStorage: Brave/in-app browsers can
  // return from Google in a different tab/context where sessionStorage is
  // empty. Both stores are same-origin storage written at the click; the
  // URL alone is never a candidate.
  for (const store of [localStorage, sessionStorage]) {
    try {
      const pending = JSON.parse(store.getItem(GOOGLE_PENDING_KEY) || 'null');
      if (validStoredGooglePending(pending)) candidates.push(pending);
    } catch { /* try the other store */ }
  }
  const urlAttemptId = googleUrlAttemptId();
  if (!candidates.length) {
    // Crafted or stale link with no stored attempt: strip the marker so
    // it cannot linger, and consume nothing.
    if (urlAttemptId) clearGoogleReturnUrl();
    return null;
  }
  candidates.sort((a, b) => Number(b.startedAt) - Number(a.startedAt));
  const pending = candidates[0];
  if (urlAttemptId && urlAttemptId !== pending.attemptId) {
    // Marker does not match the stored attempt (crafted link while a real
    // attempt exists): ignore this load and keep the stored attempt intact
    // for its real return. The foreign marker is deliberately NOT stripped
    // here: boot reads the pending state more than once, and stripping it
    // would make the next read look like a marker-less stored return and
    // consume the attempt on the crafted load after all.
    return null;
  }
  const normalized = {
    ...pending,
    role: pending.role === 'captain' ? 'captain' : 'customer',
    pendingCreate: pending.pendingCreate === true,
  };
  if (Date.now() - Number(pending.startedAt) > GOOGLE_PENDING_TTL_MS) {
    return { ...normalized, expired: true };
  }
  return normalized;
}
function writeGooglePending(pending) {
  const value = JSON.stringify(pending);
  for (const store of [localStorage, sessionStorage]) {
    try { store.setItem(GOOGLE_PENDING_KEY, value); } catch { /* other store remains */ }
  }
  safeStorageSet(GOOGLE_USED_KEY, '1');
  markGoogleReturnUrl(pending);
}
function clearGooglePending() {
  for (const store of [sessionStorage, localStorage]) {
    try { store.removeItem(GOOGLE_PENDING_KEY); } catch { /* storage unavailable */ }
  }
  clearGoogleReturnUrl();
}
function showAuthWithoutJump() {
  // Cancel/failure must not yank scroll/focus: if already on the sign-in
  // screen just repaint in place (role choice and place are preserved);
  // only navigate when coming from somewhere else.
  if (state.view === 'auth') render(false);
  else setView('auth');
}
function failGoogleReturn(message) {
  state.googleAuthState = 'failed';
  state.googleAuthError = message;
  clearGooglePending();
  void signOutFirebaseLocal();
  showAuthWithoutJump();
  toast(message);
}
async function finishGoogleSignIn(idToken, options = {}) {
  if (state.googleAuthState === 'exchanging' || state.googleAuthState === 'done') return;
  state.googleAuthState = 'exchanging'; state.googleAuthError = '';
  const role = options.role || state.registerRole || 'customer';
  let result;
  try {
    perfMark('google-exchange-start');
    // Transient backend failure (5xx / timeout / network) retries twice
    // with backoff before the user ever sees an error.
    for (let attempt = 0; ; attempt++) {
      try {
        result = await api('/api/auth/google', {
          method: 'POST',
          body: { idToken, role },
          timeoutMs: 15000,
          skipAuthRefresh: true,
        });
        if (!result?.user?.id || !result?.user?.role) {
          const error = new Error('تعذر إكمال الدخول دلوقتي. جرّب تاني.');
          error.code = 'google_malformed_success';
          throw error;
        }
        break;
      } catch (error) {
        if (attempt >= 2 || !isTransientError(error)) throw error;
        await delay(600 * (attempt + 1) ** 2);
      }
    }
    perfMark('google-exchange-end');
  } catch (error) {
    state.googleAuthState = 'failed';
    state.googleAuthError = googleErrorMessage(error);
    throw error;
  }
  // Backend success is the commit point. A later orders/profile refresh
  // failure must never turn a completed sign-in into another Google loop.
  state.googleAuthState = 'done';
  const sessionPersisted = await adoptAuthResult(result);
  if (!sessionPersisted) {
    // Keep the in-memory session for this run, but never pretend a reload
    // will stay signed in when storage/Keystore refused the write.
    state.googleAuthError = 'دخلت حسابك، لكن تعذر حفظ الجلسة بعد إعادة الفتح.';
  }
  clearGooglePending();
  perfMark('google-signed-in-render');
  if (state.pendingCreate && result.user.role === 'customer' && !profileIncomplete(result.user)) {
    state.pendingCreate = false; state.createStep = 3; saveCreateResume(3, false); setView('create');
  } else if (state.pendingCreate && result.user.role === 'customer' && profileIncomplete(result.user)) {
    // Land on the completion form itself, not the account index: the
    // waiting draft is the reason for sign-in, and its resume marker
    // survives profileData so a reload still returns to the order.
    saveCreateResume(3, true); setView('profileData');
  } else {
    // A Google return must visibly land in the account/completion screen.
    // Sending a complete user to guest-looking home made successful sign-in
    // indistinguishable from not being registered.
    setView('profile');
  }
  toast(`أهلًا ${result.user.name}، أنت داخل حسابك`);
  // Orders are not part of sign-in completion. Load them behind the already
  // visible account screen instead of making Google return wait for them.
  loadOrders().then(() => render(false)).catch(() => {});
}
function consumeGoogleRedirect() {
  if (googleRedirectConsumePromise) return googleRedirectConsumePromise;
  googleRedirectConsumePromise = (async () => {
    const pending = readGooglePending();
    if (!pending) return;
    state.googleAttemptId = pending.attemptId;
    state.pendingCreate = Boolean(pending.pendingCreate);
    state.registerRole = pending.role || 'customer';
    if (pending.expired) {
      failGoogleReturn('محاولة الدخول انتهت. اضغط المتابعة باستخدام Google مرة واحدة تاني.');
      return;
    }
    // Do not clear the pending attempt before token exchange succeeds. If
    // the page reloads or the exchange request fails, the mirrored pending
    // attempt + URL marker let boot recover instead of dropping to guest home.
    state.googleAuthState = 'returning';
    state.view = 'auth';
    render(false);
    window.ingobiaGooglePreload?.();
    for (let i = 0; i < 100 && !window.ingobiaGoogleRedirectToken; i++) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    if (!window.ingobiaGoogleRedirectToken) {
      failGoogleReturn('تعذر إكمال تسجيل الدخول حاليًا. جرّب تاني.');
      return;
    }
    try {
      const idToken = await window.ingobiaGoogleRedirectToken();
      if (!idToken) {
        failGoogleReturn('محاولة الدخول لم تكتمل. اضغط المتابعة باستخدام Google مرة واحدة تاني.');
        return;
      }
      writeGooglePending({ ...pending, stage: 'exchanging' });
      await finishGoogleSignIn(idToken, pending);
    } catch (error) {
      failGoogleReturn(googleErrorMessage(error));
    }
  })();
  return googleRedirectConsumePromise;
}

window.addEventListener('online', () => {
  state.online = true; render(false); toast('النت رجع. بنحدّث');
  checkForPwaUpdate();
  // Queued captain stages go first, sequentially and once each; only
  // then does the page catch up, so reconnect cannot race the queue
  // with a poll/refresh or send the same stage twice.
  void flushOfflineStageQueue().finally(() => {
    if (pollPlan()) schedulePolling(0);
    else refresh().catch(() => {});
  });
});
window.addEventListener('offline', () => {
  state.online = false;
  // No poll may fire while offline; the online handler restarts it at once.
  clearTimeout(pollTimer); pollTimer = null;
  render(false);
});
function installPromptEligible(now = Date.now()) {
  if (!state.installPrompt || isStandaloneApp() || isNativeClient()) return false;
  if (Number(state.installDeferredUntil || 0) > now) return false;
  return Number(state.installVisits || 0) >= INSTALL_MIN_VISITS
    || state.myOrders.some((order) => order.status === 'completed');
}
function deferInstallPrompt(now = Date.now()) {
  state.installDeferredUntil = now + INSTALL_DEFER_MS;
  safeStorageSet('ingobia_install_deferred_until', String(state.installDeferredUntil));
  safeStorageRemove('ingobia_install_dismissed');
  return state.installDeferredUntil;
}
function clearInstallDeferral() {
  state.installDeferredUntil = 0;
  safeStorageRemove('ingobia_install_deferred_until');
  safeStorageRemove('ingobia_install_dismissed');
}
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  state.installPrompt = event;
  if (installPromptEligible()) render(false);
});
window.addEventListener('appinstalled', () => { state.installPrompt = null; state.installHelpOpen = false; clearInstallDeferral(); render(false); toast('اتثبتت انجوبيا على جهازك'); });

// PWA updates never activate or reload on their own. The banner lives
// outside #app, so showing it cannot repaint (and lose) a form the user is
// filling; activation happens only from the explicit update button, and
// even then not while unsaved input or a sensitive operation is live.
// Optional vs required is a server policy: /api/config publishes the
// minimum supported client version, and only a client below that floor
// gets the no-dismiss required banner. The UI never invents "required".
const CLIENT_VERSION = '1.3';
let waitingServiceWorker = null;
let pwaRegistration = null;
let pwaUpdateBanner = null;
let pwaUpdateBannerMode = '';
let pwaUpdateApplyButton = null;
let pwaUpdateDismissButton = null;
let pwaUpdateApplying = false;
let pwaControllerChanged = false;
let pwaReloading = false;
let serviceWorkerRegistrationStarted = false;
let pwaLastUpdateCheckAt = 0;
const PWA_UPDATE_CHECK_MIN_GAP_MS = 60 * 60 * 1000;
function compareClientVersions(a, b) {
  const parse = (value) => String(value || '').trim().split('.').map((part) => Number(part));
  const left = parse(a); const right = parse(b);
  if (!left.length || !right.length || [...left, ...right].some((part) => !Number.isInteger(part) || part < 0)) return null;
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const diff = (left[i] || 0) - (right[i] || 0);
    if (diff) return diff < 0 ? -1 : 1;
  }
  return 0;
}
function clientUpdateMode() {
  const minimum = state.config?.clientUpdate?.minimumSupportedVersion;
  return compareClientVersions(CLIENT_VERSION, minimum) === -1 ? 'required' : 'optional';
}
function hasUnsavedFormInput() {
  return [...document.querySelectorAll('form input, form textarea, form select')].some((control) => {
    if (control.type === 'hidden') return false;
    if (control.type === 'file') return Boolean(control.files?.length);
    if (control.type === 'checkbox' || control.type === 'radio') return control.checked !== control.defaultChecked;
    if (control.tagName === 'SELECT') return [...control.options].some((option) => option.selected !== option.defaultSelected);
    return String(control.value ?? '') !== String(control.defaultValue ?? '');
  });
}
function pwaUpdateBlocked() {
  if (state.supportNewSending || state.powerCapabilitySaving
    || ['starting', 'redirecting', 'returning', 'exchanging'].includes(state.googleAuthState)) return true;
  if (document.querySelector('[aria-busy="true"]')) return true;
  if (document.querySelector('form button[disabled]')) return true;
  const busyAction = [...document.querySelectorAll('[data-action][disabled]')]
    .some((button) => !['switch-role', 'captain-order-fee-review'].includes(button.dataset?.action));
  return busyAction || hasUnsavedFormInput();
}
function flushDraftsForUpdate() {
  // Persist the account-tied drafts before any reload. Generic form
  // memory stays in-memory for privacy, which is exactly why unsaved
  // generic input blocks the update above instead of being stored.
  // An active order lives on the server and is untouched by a reload.
  try { syncDraftFromForm(); } catch { /* no order form on this screen */ }
  saveDraft();
  saveSupportNewDraft();
}
function hidePwaUpdate() {
  pwaUpdateBanner?.remove();
  pwaUpdateBanner = null;
  pwaUpdateBannerMode = '';
  pwaUpdateApplyButton = null;
  pwaUpdateDismissButton = null;
}
function deferPwaUpdate(now = Date.now()) {
  state.updateDeferredUntil = now + UPDATE_DEFER_MS;
  safeStorageSet('ingobia_update_deferred_until', String(state.updateDeferredUntil));
  hidePwaUpdate();
  return state.updateDeferredUntil;
}
function showPwaUpdate(worker = waitingServiceWorker) {
  if (worker) waitingServiceWorker = worker;
  if (isNativeClient()) return;
  const mode = clientUpdateMode();
  if (mode === 'optional') {
    if (!waitingServiceWorker || !navigator.serviceWorker?.controller) return;
    if (Number(state.updateDeferredUntil || 0) > Date.now()) return;
  }
  if (pwaUpdateBanner && pwaUpdateBannerMode === mode) return;
  hidePwaUpdate();
  const banner = document.createElement('section');
  banner.className = 'pwa-update-banner';
  banner.setAttribute('role', mode === 'required' ? 'alert' : 'status');
  banner.setAttribute('aria-live', 'polite');
  const text = document.createElement('span');
  const title = document.createElement('b');
  title.textContent = mode === 'required' ? 'لازم تحدّث انجوبيا عشان تكمل' : 'في نسخة جديدة من انجوبيا';
  const detail = document.createElement('small');
  detail.textContent = mode === 'required'
    ? 'النسخة دي ما بقتش تقدر تكمل مع الخدمة. طلباتك ومسوداتك المحفوظة مش هتتأثر.'
    : 'حدّث لما تخلص اللي في إيدك. طلباتك ومسوداتك المحفوظة مش هتتأثر.';
  text.append(title, detail);
  const applyButton = document.createElement('button');
  applyButton.type = 'button';
  applyButton.className = 'btn small-btn';
  applyButton.textContent = mode === 'required' ? 'حدّث دلوقتي' : 'تحديث الآن';
  applyButton.addEventListener('click', applyPwaUpdate);
  banner.append(text, applyButton);
  let dismissButton = null;
  if (mode === 'optional') {
    dismissButton = document.createElement('button');
    dismissButton.type = 'button';
    dismissButton.className = 'ghost small-btn';
    dismissButton.textContent = 'بعدين';
    dismissButton.addEventListener('click', () => deferPwaUpdate());
    banner.append(dismissButton);
  }
  pwaUpdateBanner = banner;
  pwaUpdateBannerMode = mode;
  pwaUpdateApplyButton = applyButton;
  pwaUpdateDismissButton = dismissButton;
  document.body.appendChild(banner);
}
function refreshClientUpdatePolicy() {
  if (isNativeClient()) return;
  if (clientUpdateMode() === 'required') {
    showPwaUpdate(waitingServiceWorker);
    // Ask the browser to look for the new shell now; the banner stays
    // until the user applies it, and a failed check changes nothing.
    pwaRegistration?.update?.().catch(() => {});
  } else if (waitingServiceWorker) {
    showPwaUpdate(waitingServiceWorker);
  } else if (pwaUpdateBannerMode === 'required') {
    hidePwaUpdate();
  }
}
function reloadForPwaUpdate() {
  if (pwaReloading) return;
  pwaReloading = true;
  location.reload();
}
async function applyPwaUpdate() {
  if (pwaUpdateApplying) return false;
  if (pwaUpdateBlocked()) {
    toast('خلّص اللي بتكتبه أو العملية الحالية الأول، وبعدين اضغط «تحديث الآن».');
    return false;
  }
  flushDraftsForUpdate();
  if (!waitingServiceWorker && !pwaControllerChanged) {
    if (clientUpdateMode() !== 'required') {
      hidePwaUpdate();
      toast('التحديث بقى جاهز، افتح انجوبيا من جديد.');
      return false;
    }
    if (!state.online) {
      toast('النت قطع. مسودتك وطلبك زي ما هما، وحدّث أول ما النت يرجع.', 'error');
      return false;
    }
    pwaUpdateApplying = true;
    if (pwaUpdateApplyButton) {
      pwaUpdateApplyButton.disabled = true;
      pwaUpdateApplyButton.textContent = 'بنحدّث…';
    }
    try { await pwaRegistration?.update?.(); } catch { /* reload below fetches the fresh shell */ }
    if (waitingServiceWorker) {
      waitingServiceWorker.postMessage({ type: 'SKIP_WAITING' });
    } else {
      reloadForPwaUpdate();
    }
    return true;
  }
  pwaUpdateApplying = true;
  if (pwaUpdateApplyButton) {
    pwaUpdateApplyButton.disabled = true;
    pwaUpdateApplyButton.textContent = 'بنحدّث…';
  }
  if (pwaUpdateDismissButton) pwaUpdateDismissButton.disabled = true;
  if (waitingServiceWorker) waitingServiceWorker.postMessage({ type: 'SKIP_WAITING' });
  else reloadForPwaUpdate();
  return true;
}
// A standalone PWA can stay open for days: registration alone only checks
// for a new shell at launch, so a long-lived installed session would sit
// on old code indefinitely. Returning to the foreground, regaining the
// network, and a slow periodic timer each re-check (throttled to hourly);
// finding an update still only shows the banner — activation remains the
// user's explicit press, exactly as at launch.
function checkForPwaUpdate(now = Date.now()) {
  if (isNativeClient() || !pwaRegistration || state.online === false || document.hidden) return false;
  if (now - pwaLastUpdateCheckAt < PWA_UPDATE_CHECK_MIN_GAP_MS) return false;
  pwaLastUpdateCheckAt = now;
  pwaRegistration.update?.().catch(() => {});
  return true;
}
function registerServiceWorker() {
  if (isNativeClient()) {
    // The APK ships its shell in the package; a service worker inside
    // Capacitor can pin a stale shell across APK updates. Never register
    // one natively, and remove any registration/cache an older build left.
    try {
      navigator.serviceWorker?.getRegistrations?.()
        .then((registrations) => registrations.forEach((r) => r.unregister?.()))
        .catch(() => {});
      window.caches?.keys?.()
        .then((keys) => keys.filter((k) => k.startsWith('ingobia-')).forEach((k) => window.caches.delete(k)))
        .catch(() => {});
    } catch { /* native shell works without any of this */ }
    return Promise.resolve(null);
  }
  if (serviceWorkerRegistrationStarted || !('serviceWorker' in navigator) || !location.protocol.startsWith('http')) {
    return Promise.resolve(null);
  }
  serviceWorkerRegistrationStarted = true;
  navigator.serviceWorker.addEventListener?.('controllerchange', () => {
    pwaControllerChanged = true;
    waitingServiceWorker = null;
    // Another tab may activate the update; this tab reloads only after
    // its own user pressed the update button.
    if (pwaUpdateApplying) reloadForPwaUpdate();
  });
  return navigator.serviceWorker.register('/sw.js').then((registration) => {
    pwaRegistration = registration;
    pwaLastUpdateCheckAt = Date.now();
    setInterval(() => checkForPwaUpdate(), 6 * 60 * 60 * 1000);
    if (registration.waiting) showPwaUpdate(registration.waiting);
    else refreshClientUpdatePolicy();
    registration.addEventListener('updatefound', () => {
      const worker = registration.installing;
      if (!worker) return;
      worker.addEventListener('statechange', () => {
        if (worker.state === 'installed' && navigator.serviceWorker.controller) {
          showPwaUpdate(registration.waiting || worker);
        }
        if (worker.state === 'activated' || worker.state === 'redundant') waitingServiceWorker = null;
      });
    });
    return registration;
  }).catch(() => null); // Offline shell is an enhancement; failure must not break the app.
}
function whenIdle(callback, timeout = 2000) {
  if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(callback, { timeout });
  else setTimeout(callback, Math.min(timeout, 800));
}
function loadDeferredAssets() {
  // Arabic text uses the device system font stack (see styles.css): no
  // webfont download, no render-blocking font CSS, nothing to license.
  // Native bridge is dead weight on web/PWA; only Capacitor needs it.
  const isNative = Boolean(window.Capacitor?.isNativePlatform?.())
    || location.protocol === 'capacitor:' || location.protocol === 'file:';
  if (isNative && !window.ingobiaNativeNotifications) {
    const script = document.createElement('script');
    script.src = '/native-notifications.js';
    script.defer = true;
    document.head.appendChild(script);
  }
}
async function boot() {
  safeStorageRemove('ingobia_token');
  if (readGooglePending()) { state.view = 'auth'; state.googleAuthState = 'returning'; }
  render(false);
  whenIdle(loadDeferredAssets, 1200);
  // Registration/precache must not compete with first paint or boot APIs.
  whenIdle(registerServiceWorker, 3000);
  try {
    perfMark('boot-start');
    // Returning state is already rendered above. Start Firebase consumption
    // and config in parallel; neither waits for the other.
    await restoreNativeRefreshToken();
    if (safeStorageGet(LOGOUT_PENDING_KEY)) {
      // Finish a pending server logout first; never restore the old
      // session. Local credentials go regardless of the answer.
      try { await apiOnce('/api/auth/logout', { method: 'POST', body: isNativeClient() ? { refreshToken: state.refreshToken || '' } : {} }); safeStorageRemove(LOGOUT_PENDING_KEY); } catch { /* stay guest, retry next boot */ }
      await clearSessionLocal();
    }
    const googleReturn = readGooglePending() && !safeStorageGet(LOGOUT_PENDING_KEY) ? consumeGoogleRedirect() : Promise.resolve();
    const configPromise = api('/api/config');
    await googleReturn;
    const hasStoredSession = Boolean(state.token || state.refreshToken || state.user || safeStorageGet('s'));
    const [configResult, meResult] = await Promise.allSettled([
      configPromise,
      hasStoredSession && state.googleAuthState !== 'done' ? loadMe({ retries: 2 }) : Promise.resolve(),
    ]);
    if (configResult.status === 'fulfilled') { state.config = configResult.value; refreshClientUpdatePolicy(); }
    if (meResult.status === 'rejected' && state.user) {
      // Cached profile stays signed in through a transient validation
      // failure; the periodic check below keeps retrying quietly.
      toast('أنت لسه داخل حسابك، وهنحدّث بياناتك أول ما الخدمة ترد.');
    } else if (meResult.status === 'rejected' && hasStoredSession) {
      toast(friendlyErrorMessage(meResult.reason));
    } else if (configResult.status === 'rejected' && !state.user) {
      toast(friendlyErrorMessage(configResult.reason));
    }
    // Page data loads behind the signed-in screen (skeletons show where
    // lists belong); first render never waits on orders/extras, which on
    // a weak phone/connection was the slowest part of boot.
    if (state.user && state.googleAuthState !== 'done') {
      loadOrders().then(() => render(false)).catch(() => {});
    }
  } catch (error) { if (!state.user) toast(friendlyErrorMessage(error)); }
  render();
  // Rankings render only on their own page; never fetch them at boot
  // for a page that merely links there (ensureViewData loads on entry).
  if (state.view === 'rankings') {
    whenIdle(() => loadRankings().then(() => render(false)).catch(() => {}), 2500);
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { clearTimeout(pollTimer); pollTimer = null; }
    else { void flushOfflineStageQueue(); schedulePolling(0); checkForPwaUpdate(); } // resume immediately, then per-page cadence
  });
  schedulePolling();
}
async function loadMe({ retries = 0 } = {}) {
  // Validation retries transient failures, 429 and 409 with backoff /
  // Retry-After and NEVER clears the session itself: api() refreshes once
  // on 401, and only a refresh rejected as revoked/banned/expired ends
  // the local session.
  for (let attempt = 0; ; attempt++) {
    try {
      const data = await api('/api/me');
      // Revalidation can reveal a different account (shared device) or a
      // demoted/expired role; either ends the previous support context.
      if (String(state.user?.id || '') !== String(data.user?.id || '')
        || String(state.user?.role || '') !== String(data.user?.role || '')) {
        clearRoleScopedCache();
      }
      state.user = data.user; state.points = data.points;
      purgeInternalNotesState();
      syncAndFlushOfflineStageQueue();
      state.notifications = data.notifications || [];
      state.unreadNotifications = data.unreadNotifications ?? state.notifications.filter((n) => !n.is_read).length;
      // Profile cache already written once by apiOnce's persistAuthTokens.
      return data;
    } catch (error) {
      if (attempt >= retries || !isRetryableLoadMeError(error)) throw error;
      await delay(loadMeRetryDelayMs(error, attempt));
    }
  }
}
// First-page refresh (poll/manual) merges into pages the user already
// loaded with "load more": fresh rows win by id and keep server order,
// older extra rows stay below them, and the deepest cursor/hasMore is
// preserved so the next page continues where the user left off. When
// the fresh first page is the whole list (hasMore=false) it replaces
// outright, so deleted rows cannot linger. With only one page loaded
// the fresh page simply replaces it (no unbounded accumulation).
function mergeFirstPage(existing, fresh, pageSize, existingCursor, existingHasMore, freshPagination, options = {}) {
  const oldRows = asArray(existing);
  const oldById = new Map(oldRows.map((row) => [row.id, row]));
  const freshRows = asArray(fresh).map((row) => {
    const old = oldById.get(row.id);
    return row && !row.invoiceData && row.hasInvoice && old?.invoiceData
      ? { ...row, invoiceData: old.invoiceData } : row;
  });
  const freshHasMore = Boolean(freshPagination?.hasMore);
  // Polling with extra pages loaded must never wipe them, even when the
  // fresh first page now reports hasMore=false (rows closed/merged) or
  // the loaded total fits one page after de-duplication.
  if (!options.preserveLoadedPages && (!freshHasMore || oldRows.length <= pageSize)) {
    return { rows: freshRows, cursor: freshPagination?.nextCursor || null, hasMore: freshHasMore };
  }
  const freshIds = new Set(freshRows.map((row) => row.id));
  return {
    rows: [...freshRows, ...oldRows.filter((row) => !freshIds.has(row.id))],
    cursor: existingCursor || freshPagination?.nextCursor || null,
    hasMore: existingCursor ? Boolean(existingHasMore) : freshHasMore,
  };
}
let loadOrdersInFlight = null;
let loadOrdersInFlightExtras = false;
let loadOrdersInFlightScope = '';
let loadOrdersQueued = null;
// The page scope a load is fetching for: loads are page-scoped, so a
// load started on one screen does not fetch another screen's lists
// (owner defect 2026-12-31: switching to developer landed in admin,
// tapping «كل الطلبات» joined that admin-scoped load, my-orders was
// never fetched, and the list sat empty until the 20s poll).
const loadOrdersScope = () => `${roleContextGeneration}:${state.view}:${state.view === 'admin' ? effectivePowerSection() : ''}`;
// Polls pass { extras: false }: they refresh only the core lists the page
// is watching (my orders, captain open orders, admin section). Page
// extras — saved passengers/addresses/recent places, captain documents,
// complaints, coupons — load when the screen is entered (ensureViewData),
// on boot/manual refresh, and after actions, never on every poll cycle.
function loadOrders({ extras = true } = {}) {
  if (loadOrdersInFlight) {
    const extrasCovered = !extras || loadOrdersInFlightExtras;
    if (extrasCovered && loadOrdersScope() === loadOrdersInFlightScope) return loadOrdersInFlight;
    // The running load is scoped to another screen/section or skips the
    // extras: queue ONE follow-up scoped to the current screen instead
    // of silently joining a fetch that never loads this page's lists.
    if (!loadOrdersQueued) {
      loadOrdersQueued = loadOrdersInFlight.catch(() => {}).then(() => {
        loadOrdersQueued = null;
        return loadOrders({ extras });
      });
    }
    return loadOrdersQueued;
  }
  loadOrdersInFlightExtras = extras;
  loadOrdersInFlightScope = loadOrdersScope();
  loadOrdersInFlight = loadOrdersOnce({ extras }).finally(() => {
    loadOrdersInFlight = null; loadOrdersInFlightExtras = false; loadOrdersInFlightScope = '';
  });
  return loadOrdersInFlight;
}
async function loadOrdersOnce({ extras = true } = {}) {
  // Page-scoped data: only fetch what the current page renders. The
  // admin dashboard (the heaviest payload) loads on home/admin for
  // privileged roles, never on orders/profile/support polls; my orders
  // only on home/orders/points/support (linked-order picker); customer
  // saved data split per page (passengers: create/profile counts;
  // addresses: home location editor/create/profile; recent places:
  // home/create); complaints only on myComplaints, coupons only on
  // profile/coupons; captain documents on profile. Everything fetched
  // in parallel so a signed-in boot costs one latency round.
  const view = state.view;
  const roleContext = currentRoleContext();
  state.ordersLoading = true;
  try {
    const isCustomer = extras && state.user?.role === 'customer';
    const wantPassengers = isCustomer && ['create', 'profile', 'profilePassengers'].includes(view);
    const wantAddresses = isCustomer && ['home', 'create', 'profile', 'profileAddresses'].includes(view);
    const wantRecentPlaces = isCustomer && ['home', 'create'].includes(view);
    const customerExtras = (wantPassengers || wantAddresses || wantRecentPlaces)
      ? Promise.all([
        wantPassengers ? api('/api/me/passengers').catch(() => ({ passengers: [] })) : Promise.resolve(null),
        wantAddresses ? api('/api/me/addresses').catch(() => ({ addresses: [] })) : Promise.resolve(null),
        wantRecentPlaces ? api('/api/me/recent-places?limit=8').catch(() => ({ places: [] })) : Promise.resolve(null),
      ])
      : Promise.resolve(null);
    const wantOpen = state.user?.role === 'captain' && ['home', 'orders'].includes(view);
    const captainExtras = state.user?.role === 'captain'
      ? Promise.all([
        wantOpen && state.user.verificationStatus === 'verified'
          ? api('/api/orders/open?limit=30')
            .then((data) => ({ data })).catch((error) => ({ error }))
          : Promise.resolve(null),
        extras && ['profile', 'profileData'].includes(view)
          ? api('/api/me/documents').catch(() => ({ documents: [], uploadsEnabled: false }))
          : Promise.resolve(null),
      ])
      : Promise.resolve(null);
    const wantComplaints = extras && state.user && ['customer', 'captain'].includes(state.user.role)
      && view === 'myComplaints';
    const complaintsPromise = wantComplaints
      ? api('/api/me/complaints').catch(() => ({ complaints: [] }))
      : Promise.resolve(null);
    const wantCoupons = extras && state.user && ['customer', 'captain'].includes(state.user.role)
      && ['profile', 'coupons'].includes(view);
    const couponsPromise = wantCoupons
      ? api('/api/me/coupons').catch(() => null)
      : Promise.resolve(null);
    const wantReferral = extras && state.user?.role === 'captain' && view === 'referral';
    const referralPromise = wantReferral
      ? api('/api/me/referral').catch(() => null)
      : Promise.resolve(null);
    // Admin data is section-scoped: home needs only the three stat
    // cards, the overview section the full legacy dashboard, orders /
    // accounting / exemptions the orders list, users the users list;
    // capabilities/support need no dashboard payload at all.
    const adminSection = view === 'home' ? 'home'
      : view === 'admin' ? ({ overview: 'overview', users: 'users', orders: 'orders',
          accounting: 'orders', exemptions: 'orders' }[effectivePowerSection()] || null)
      : null;
    const adminPromise = PRIVILEGED_ROLES.includes(state.user?.role) && adminSection
      ? api(`/api/admin/dashboard?section=${adminSection}&ordersLimit=30&usersLimit=30`)
        .then((data) => ({ data })).catch((error) => ({ error }))
      : Promise.resolve(null);
    const wantMine = ['home', 'orders', 'points'].includes(view)
      || (view === 'support' && ['customer', 'captain'].includes(state.user?.role));
    const [mine, customer, captain, complaints, admin, coupons, referral] = await Promise.all([
      wantMine ? api('/api/orders/mine?limit=30').then((data) => ({ data })).catch((error) => ({ error })) : Promise.resolve(null),
      customerExtras, captainExtras, complaintsPromise, adminPromise, couponsPromise, referralPromise,
    ]);
    // An account/role switch mid-flight must not land the previous
    // role's orders or extras on the new role's screen.
    if (!isCurrentRoleContext(roleContext)) return;
    if (mine?.error) {
      // Earnings/history failure is isolated and honest: keep the last
      // server summary (labelled stale in the UI) and never recompute
      // earnings from the loaded page or invent a zero.
      state.myOrdersError = state.user?.role === 'captain'
        ? (state.myOrdersSummary
          ? 'مش قادرين نحدّث أرباحك دلوقتي. اللي ظاهر آخر أرقام وصلتنا من عندنا.'
          : 'مش قادرين نجيب أرباحك دلوقتي.')
        : ['admin', 'developer'].includes(state.user?.role)
          ? (state.ordersLoaded
            ? 'مش قادرين نحدّث كل الطلبات دلوقتي. اللي ظاهر آخر طلبات وصلتنا.'
            : 'مش قادرين نجيب كل الطلبات دلوقتي. جرّب تحدّث القائمة.')
          : (state.ordersLoaded
            ? 'مش قادرين نحدّث طلباتك دلوقتي. اللي ظاهر آخر طلبات وصلتنا.'
            : 'مش قادرين نجيب طلباتك دلوقتي. الخدمات تحت شغالة، وجرّب تحدّث طلباتك.');
    } else if (mine?.data) {
      const mineData = mine.data;
      state.myOrdersError = '';
      const mergedMine = mergeFirstPage(state.myOrders, mineData.orders || [], 30,
        state.myOrdersCursor, state.myOrdersHasMore,
        mineData.pagination || { nextCursor: mineData.nextCursor, hasMore: mineData.hasMore });
      state.myOrders = mergedMine.rows;
      state.myOrdersSummary = mineData.summary || state.myOrdersSummary;
      state.myOrdersCursor = mergedMine.cursor;
      state.myOrdersHasMore = mergedMine.hasMore;
      state.ordersLoaded = true; state.ordersRefreshedAt = Date.now();
    }
    if (captain) {
      const [openResult, docs] = captain;
      if (openResult?.error) {
        // Available-orders failure is isolated: keep the last loaded
        // list, surface the error, and let history/earnings (mine,
        // already applied above) stay fresh.
        state.openOrdersError = `معرفناش نحدّث الطلبات المتاحة دلوقتي. ${state.openOrdersLoaded ? 'اللي ظاهر آخر قائمة وصلتنا' : 'لسه ما وصلتناش قائمة'}${state.myOrdersError ? '' : '، وسجلّك وأرباحك محدّثة'}.`;
      } else if (openResult?.data) {
        const open = openResult.data;
        state.openOrdersError = ''; state.openOrdersLoaded = true; state.openOrdersRefreshedAt = Date.now();
        const mergedOpen = mergeFirstPage(state.openOrders, open.orders || [], 30,
          state.openOrdersCursor, state.openOrdersHasMore,
          open.pagination || { nextCursor: open.nextCursor, hasMore: open.hasMore });
        state.openOrders = mergedOpen.rows;
        state.openOrdersCursor = mergedOpen.cursor;
        state.openOrdersHasMore = mergedOpen.hasMore;
        if (open.points !== undefined) state.points = open.points;
      }
      if (docs) {
        state.captainDocuments = docs.documents || [];
        state.captainDocumentUploadsEnabled = Boolean(docs.uploadsEnabled || state.user.captainDocumentUploadsEnabled);
      }
    }
    if (customer) {
      const [passengers, addresses, recent] = customer;
      if (passengers) state.savedPassengers = passengers.passengers || [];
      if (addresses) state.savedAddresses = addresses.addresses || [];
      if (recent) state.recentPlaces = recent.places || [];
    }
    if (complaints) state.myComplaints = complaints.complaints || [];
    if (coupons) state.myCoupons = coupons;
    if (referral) state.myReferral = referral;
    if (admin?.error) {
      // Dashboard failure is explicit: last stats stay labelled stale
      // with a retry, never bare dashes that look like real zeros.
      state.adminError = state.adminRefreshedAt
        ? 'مش قادرين نحدّث أرقام الإدارة دلوقتي. اللي ظاهر آخر أرقام وصلتنا.'
        : 'مش قادرين نجيب أرقام الإدارة دلوقتي.';
    } else if (admin?.data) {
      const adminData = admin.data;
      state.adminError = ''; state.adminRefreshedAt = Date.now();
      // Section payloads merge over the previous dashboard so other
      // sections' data survives; users/orders first pages merge with
      // any extra pages already loaded instead of wiping them.
      const mergedAdmin = { ...(state.admin || {}), ...adminData,
        stats: { ...(state.admin?.stats || {}), ...(adminData.stats || {}) },
        pagination: { ...(state.admin?.pagination || {}), ...(adminData.pagination || {}) } };
      for (const key of ['users', 'orders']) {
        if (Array.isArray(adminData[key]) && adminData.pagination?.[key]) {
          const merged = mergeFirstPage(state.admin?.[key], adminData[key], 30,
            state.admin?.pagination?.[key]?.nextCursor, state.admin?.pagination?.[key]?.hasMore,
            adminData.pagination[key]);
          mergedAdmin[key] = merged.rows;
          mergedAdmin.pagination[key] = { ...adminData.pagination[key],
            nextCursor: merged.cursor, hasMore: merged.hasMore };
        }
      }
      state.admin = mergedAdmin;
      if (adminSection && !state.adminLoadedSections.includes(adminSection)) state.adminLoadedSections.push(adminSection);
    }
  } finally {
    if (isCurrentRoleContext(roleContext)) state.ordersLoading = false;
  }
}
const ADMIN_LIST_SECTION_KEYS = {
  users: 'users', orders: 'orders', complaints: 'complaints',
  documents: 'captainDocuments', purchases: 'pointPurchases', coupons: 'coupons',
  'fee-tiers': 'feeTiers', fraud: 'fraudFlags', trust: 'trustIncidents',
  safety: 'safetyViolations', 'provider-events': 'providerEvents',
  'phone-challenges': 'phoneVerificationChallenges',
  'notification-deliveries': 'notificationDeliveries', audit: 'audit', ledger: 'ledger',
};
// Operational lists load only when their overview shortcut is opened;
// overview itself is summary-only. First pages merge with extra pages.
async function loadAdminListSections(sections, { force = false } = {}) {
  const wanted = [...new Set(asArray(sections))].filter((section) =>
    (ADMIN_LIST_SECTION_KEYS[section] || section === 'providers')
    && (force || !state.adminLoadedSections.includes(section)));
  if (!wanted.length) return;
  const roleContext = currentRoleContext();
  state.adminListLoading = wanted.join(',');
  if (state.view === 'admin') render(false);
  try {
    const results = await Promise.all(wanted.map(async (section) => {
      const query = section === 'users' ? 'usersLimit=30'
        : section === 'orders' ? 'ordersLimit=30' : 'limit=30';
      return [section, await api(`/api/admin/dashboard?section=${section}&${query}`)];
    }));
    if (!isCurrentRoleContext(roleContext)) return;
    const merged = { ...(state.admin || {}), stats: { ...(state.admin?.stats || {}) },
      pagination: { ...(state.admin?.pagination || {}) } };
    for (const [section, data] of results) {
      Object.assign(merged.stats, data.stats || {});
      if (data.providers) merged.providers = data.providers;
      const key = ADMIN_LIST_SECTION_KEYS[section];
      if (key && Array.isArray(data[key]) && data.pagination?.[key]) {
        const page = mergeFirstPage(state.admin?.[key], data[key], 30,
          state.admin?.pagination?.[key]?.nextCursor,
          state.admin?.pagination?.[key]?.hasMore, data.pagination[key]);
        merged[key] = page.rows;
        merged.pagination[key] = { ...data.pagination[key],
          nextCursor: page.cursor, hasMore: page.hasMore };
      }
      if (!state.adminLoadedSections.includes(section)) state.adminLoadedSections.push(section);
    }
    state.admin = merged;
  } finally {
    if (isCurrentRoleContext(roleContext)) {
      state.adminListLoading = '';
      if (state.view === 'admin') render(false);
    }
  }
}
// Append the next keyset page (my orders / open orders / admin lists /
// support inbox / power users), de-duplicated by id. First-page refresh
// stays with loadOrders/loadSupportThreads so live status stays fresh.
async function loadMore(kind) {
  if (state.loadingMore) return;
  const roleContext = currentRoleContext();
  state.loadingMore = kind; render(false);
  try {
    if (kind === 'mine' && state.myOrdersCursor) {
      const data = await api(`/api/orders/mine?limit=30&cursor=${encodeURIComponent(state.myOrdersCursor)}`);
      if (!isCurrentRoleContext(roleContext)) return;
      const seen = new Set(state.myOrders.map((o) => o.id));
      state.myOrders = [...state.myOrders, ...(data.orders || []).filter((o) => !seen.has(o.id))];
      state.myOrdersCursor = data.pagination?.nextCursor || null;
      state.myOrdersHasMore = Boolean(data.pagination?.hasMore);
    } else if (kind === 'open' && state.openOrdersCursor) {
      const data = await api(`/api/orders/open?limit=30&cursor=${encodeURIComponent(state.openOrdersCursor)}`);
      if (!isCurrentRoleContext(roleContext)) return;
      const seen = new Set(state.openOrders.map((o) => o.id));
      state.openOrders = [...state.openOrders, ...(data.orders || []).filter((o) => !seen.has(o.id))];
      state.openOrdersCursor = data.pagination?.nextCursor || null;
      state.openOrdersHasMore = Boolean(data.pagination?.hasMore);
    } else if ((kind === 'admin-orders' || kind === 'admin-users') && state.admin?.pagination) {
      const key = kind === 'admin-orders' ? 'orders' : 'users';
      const cursor = state.admin.pagination[key]?.nextCursor;
      if (cursor) {
        const param = key === 'orders' ? 'ordersCursor' : 'usersCursor';
        const data = await api(`/api/admin/dashboard?section=${key}&${param}=${encodeURIComponent(cursor)}&${key}Limit=30`);
      if (!isCurrentRoleContext(roleContext)) return;
        const seen = new Set(asArray(state.admin[key]).map((row) => row.id));
        state.admin = { ...state.admin,
          [key]: [...asArray(state.admin[key]), ...asArray(data[key]).filter((row) => !seen.has(row.id))],
          pagination: { ...state.admin.pagination, [key]: data.pagination?.[key] || null } };
      }
    } else if (kind.startsWith('admin-list:')) {
      const section = kind.slice('admin-list:'.length);
      const key = ADMIN_LIST_SECTION_KEYS[section];
      const cursor = key ? state.admin?.pagination?.[key]?.nextCursor : null;
      if (key && cursor) {
        const data = await api(`/api/admin/dashboard?section=${section}&limit=30&cursor=${encodeURIComponent(cursor)}`);
      if (!isCurrentRoleContext(roleContext)) return;
        const seen = new Set(asArray(state.admin[key]).map((row) => row.id));
        state.admin = { ...state.admin,
          [key]: [...asArray(state.admin[key]), ...asArray(data[key]).filter((row) => !seen.has(row.id))],
          pagination: { ...state.admin.pagination, [key]: data.pagination?.[key] || null } };
      }
    } else if (kind === 'captain-applications' && state.captainApplicationsPagination?.nextCursor) {
      const cursor = state.captainApplicationsPagination.nextCursor;
      const data = await api(`/api/admin/dashboard?section=captain-applications&limit=30&cursor=${encodeURIComponent(cursor)}`);
      if (!isCurrentRoleContext(roleContext)) return;
      const seen = new Set(asArray(state.captainApplications).map((row) => row.id));
      state.captainApplications = [...asArray(state.captainApplications),
        ...asArray(data.captainApplications).filter((row) => !seen.has(row.id))];
      state.captainApplicationsPagination = data.pagination?.captainApplications || null;
    } else if (kind === 'support' && state.supportCursor) {
      const data = await api(`/api/support/threads?limit=50&cursor=${encodeURIComponent(state.supportCursor)}`);
      if (!isCurrentRoleContext(roleContext)) return;
      const seen = new Set(asArray(state.supportThreads).map((t) => t.id));
      state.supportThreads = [...asArray(state.supportThreads),
        ...normalizeSupportThreads(data).filter((t) => !seen.has(t.id))];
      state.supportCursor = data.pagination?.nextCursor || null;
      state.supportHasMore = Boolean(data.pagination?.hasMore);
      state.supportPagesLoaded = (state.supportPagesLoaded || 1) + 1;
    } else if (kind === 'power-users' && state.powerOverview?.pagination?.users?.nextCursor) {
      const cursor = state.powerOverview.pagination.users.nextCursor;
      const data = await api(`/api/admin/power/overview?section=users&usersLimit=50&usersCursor=${encodeURIComponent(cursor)}`);
      if (!isCurrentRoleContext(roleContext)) return;
      const seen = new Set(asArray(state.powerOverview.users).map((u) => u.id));
      state.powerOverview = { ...state.powerOverview,
        users: [...asArray(state.powerOverview.users), ...asArray(data.users).filter((u) => !seen.has(u.id))],
        pagination: { ...state.powerOverview.pagination, users: data.pagination?.users || null } };
    } else if (kind === 'support-older' && state.supportThread?.id && state.supportOlderCursor) {
      const data = await api(`/api/support/threads/${encodeURIComponent(state.supportThread.id)}?before=${encodeURIComponent(state.supportOlderCursor)}`);
      if (!isCurrentRoleContext(roleContext)) return;
      const seen = new Set(state.supportMessages.map((m) => m.id));
      state.supportMessages = [...asArray(data.messages).filter((m) => !seen.has(m.id)), ...state.supportMessages];
      state.supportOlderCursor = data.messagesPagination?.olderCursor || null;
      state.supportHasOlder = Boolean(data.messagesPagination?.hasOlder);
      state.supportOlderPagesLoaded = (state.supportOlderPagesLoaded || 0) + 1;
      if (data.messagesPagination?.canViewInternalNotes === false) {
        state.supportInternal = false;
        state.supportMessages = state.supportMessages
          .filter((m) => !(m.internal || m.isInternal));
      } else purgeInternalNotesState();
    }
  } finally {
    if (isCurrentRoleContext(roleContext)) { state.loadingMore = ''; render(false); }
  }
}
const loadMoreButton = (kind, hasMore, label = 'عرض المزيد') => (hasMore
  ? `<button type="button" class="btn light wide" data-action="load-more" data-kind="${kind}" ${state.loadingMore === kind ? 'disabled aria-busy="true"' : ''}>${state.loadingMore === kind ? 'بنحمّل…' : label}</button>`
  : '');
// Skeleton placeholders painted before the first API answer lands, so the
// page shape is stable instead of flashing empty states.
const skeletonCards = (count = 3, label = 'بنحمّل…') => `<div class="skeleton-list" role="status" aria-label="${label}">${'<div class="skeleton-card" aria-hidden="true"><span class="skeleton-line wide"></span><span class="skeleton-line"></span><span class="skeleton-line short"></span></div>'.repeat(count)}</div>`;

async function loadRankings() {
  if (state.rankingsLoading) return;
  state.rankingsLoading = true;
  state.rankingsError = '';
  try {
    const data = await api('/api/rankings/captains');
    if (!Array.isArray(data?.captains)) throw new Error('rankings_unavailable');
    state.rankings = data.captains;
  } catch {
    // A failed load is not an empty ranking: keep the last real list when
    // there is one and say so, instead of claiming nobody qualified.
    state.rankingsError = 'مش قادرين نجيب القايمة دلوقتي.';
  } finally {
    state.rankingsLoading = false;
  }
}
async function refresh(message) {
  if (message) toast(message, 'success');
  await loadMe().catch(() => {});
  await loadOrders().catch(() => {});
  const loadedAdminLists = state.adminLoadedSections.filter((section) =>
    ADMIN_LIST_SECTION_KEYS[section] || section === 'providers');
  if (loadedAdminLists.length) await loadAdminListSections(loadedAdminLists, { force: true }).catch(() => {});
  if (state.captainApplications !== null) await loadCaptainApplications({ force: true }).catch(() => {});
  render(false);
  if (state.view === 'rankings') {
    whenIdle(() => loadRankings().then(() => render(false)).catch(() => {}), 2500);
  }
}

function navItems() {
  if (PRIVILEGED_ROLES.includes(state.user?.role)) return [
    ['home', 'الرئيسية', 'home'],
    ['orders', ['admin', 'developer'].includes(state.user.role) ? 'كل الطلبات' : 'الطلبات', 'orders'],
    ['admin', ROLE_LABELS[state.user.role], roleIcon(state.user.role)], ['profile', 'حسابي', 'user'],
  ];
  if (state.user?.role === 'captain') return [
    ['home', 'الرئيسية', 'home'], ['orders', 'الطلبات', 'orders'],
    ['points', 'أرباحي', 'wallet'], ['profile', 'حسابي', 'user'],
  ];
  return [
    ['home', 'الرئيسية', 'home'], ['orders', 'طلباتي', 'orders'],
    ['create', 'اطلب', 'plus'], ['profile', 'حسابي', 'user'],
  ];
}
function isStandaloneApp() {
  return window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
}
function installInstructions() {
  const ua = navigator.userAgent || '';
  const isIos = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  const isSafari = /Safari/i.test(ua) && !/Chrome|Chromium|CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua);
  const isSamsung = /SamsungBrowser/i.test(ua);
  const isFirefox = /Firefox|FxiOS/i.test(ua);
  const isEdge = /Edg/i.test(ua);
  const isBrave = /Brave/i.test(ua);
  if (isIos && !isSafari) return ['افتح انجوبيا في Safari.', 'اضغط زر المشاركة.', 'اختر «إضافة إلى الشاشة الرئيسية»، ثم «إضافة».'];
  if (isIos) return ['اضغط زر المشاركة في Safari.', 'اختر «إضافة إلى الشاشة الرئيسية».', 'اضغط «إضافة».'];
  if (isAndroid && isSamsung) return ['افتح قائمة المتصفح ⋮.', 'اختر «إضافة الصفحة إلى» ثم «الشاشة الرئيسية».', 'أكّد الإضافة.'];
  if (isAndroid && isFirefox) return ['افتح قائمة المتصفح ⋮.', 'اختر «تثبيت» أو «إضافة إلى الشاشة الرئيسية» لو ظهرت.', 'أكّد الإضافة.'];
  if (isAndroid) return ['افتح قائمة المتصفح ⋮.', 'اختر «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية».', 'أكّد التثبيت.'];
  if (isSafari) return ['افتح قائمة «ملف» في Safari.', 'اختر «إضافة إلى Dock».', 'أكّد الإضافة.'];
  if (isFirefox) return ['Firefox على الكمبيوتر لا يوفر تثبيت انجوبيا كتطبيق.', 'افتح الرابط في Chrome أو Edge، ثم اختر «تثبيت انجوبيا» من قائمة المتصفح.'];
  if (isEdge || isBrave || /Chrome|Chromium/i.test(ua)) return ['افتح قائمة المتصفح ⋮ أو أيقونة التثبيت في شريط العنوان.', 'اختر «تثبيت انجوبيا».', 'أكّد التثبيت.'];
  return ['افتح قائمة المتصفح.', 'اختر «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية» لو ظهرت.', 'أكّد الإضافة.'];
}
const BUNDLED_ANDROID_VERSION_CODE = 4;
const BUNDLED_ANDROID_VERSION_NAME = '1.3';
const isNativeApp = () => Boolean(window.Capacitor?.isNativePlatform?.()) || location.protocol === 'capacitor:' || location.protocol === 'file:';
const isAndroidDevice = () => /Android/i.test(navigator.userAgent || '');
function androidUpdate() {
  const latest = state.config?.androidApp;
  const latestCode = Number(latest?.latestVersionCode || 0);
  const minimumCode = Number(latest?.minimumSupportedVersionCode || 0);
  if (!isNativeApp() || !latestCode || latestCode <= BUNDLED_ANDROID_VERSION_CODE) return null;
  // Required is decided by the server floor, never by the UI: a bundled
  // build below minimumSupportedVersionCode cannot dismiss the update.
  const required = minimumCode > BUNDLED_ANDROID_VERSION_CODE;
  if (!required && state.updateDismissedVersion >= latestCode
    && Number(state.updateDeferredUntil || 0) > Date.now()) return null;
  return { ...latest, latestVersionCode: latestCode, required };
}
function updateBanner() {
  const update = androidUpdate();
  if (!update) return '';
  const href = safeHttpsUrl(update.downloadUrl, 'https://ingobia.pages.dev/download/captain-ingobia.apk');
  const title = update.required ? 'لازم تحدّث انجوبيا عشان تكمل' : 'في نسخة جديدة من انجوبيا';
  const detail = update.required
    ? 'النسخة دي ما بقتش تقدر تكمل مع الخدمة. طلباتك ومسوداتك المحفوظة مش هتتأثر. نزّل التحديث وثبّته فوق النسخة الحالية.'
    : 'حدّث لما تخلص اللي في إيدك. طلباتك ومسوداتك المحفوظة مش هتتأثر.';
  return `<div class="update-banner" role="${update.required ? 'alert' : 'status'}"><span><b>${title}</b><small>${detail}</small></span><a class="btn small-btn" href="${esc(href)}" download>تنزيل التحديث</a>${update.required ? '' : `<button class="ghost small-btn" data-action="dismiss-update" data-version="${update.latestVersionCode}">بعدين</button>`}</div>`;
}
function installCard() {
  if (isStandaloneApp() || isNativeApp()) return '';
  const isAndroid = isAndroidDevice();
  return `<section class="form-card install-card"><h2>تثبيت انجوبيا</h2>
    <p class="one-line">افتحها من شاشة جهازك زي أي تطبيق.</p>
    ${isAndroid ? `<a class="btn wide" href="/download/captain-ingobia.apk" download>تنزيل تطبيق أندرويد</a>
    <p class="one-line">إصدار 1.3 · 4.7 ميجابايت · 31 ديسمبر 2026</p><p class="one-line">بعد التنزيل افتح الملف. أندرويد ممكن يحذّرك لأن التثبيت من المتصفح مش من متجر، وممكن يسألك تسمح بالتثبيت من المتصفح؛ راجع إن اسم التطبيق «انجوبيا» وإنك نزّلته من الصفحة دي بس، ولو التحذير قال إن الملف ضار أو المصدر مختلف وقّف ومتثبّتش. لو عندك نسخة تجريبية قديمة من انجوبيا، احذفها الأول قبل تثبيت النسخة دي. الموقع يفضل شغال زي ما هو لو مش عايز تثبّت.</p>` : ''}
    ${state.installPrompt ? '<button class="btn wide" data-action="install-app">تثبيت الآن</button>'
      : `<button class="btn light wide" data-action="toggle-install-help" aria-expanded="${state.installHelpOpen}">طريقة التثبيت على جهازي</button>
        ${state.installHelpOpen ? `<ol class="install-steps">${installInstructions().map((step) => `<li>${esc(step)}</li>`).join('')}</ol>` : ''}`}
  </section>`;
}

// In-app marketing governance (Instinct inspection): one quiet card at
// most, low on home, never during an active order or beside install /
// update prompts. Hard bounds per account + prompt on this device:
// 3 impressions total, at least 7 days between impressions, 14 quiet
// days after «مش دلوقتي» (or after opening it), and a permanent
// «مش عايز أشوف ده تاني» that only the user can choose. The profile
// menu entries stay available regardless. Coupon copy names the real
// approved rewards only (platform fare credit / fee-exempt orders /
// negotiation points) — never a price discount — and referral copy
// never rejects anyone for sharing a device.
const MARKETING_PROMPT_LIMITS = Object.freeze({
  maxImpressions: 3,
  minGapMs: 7 * 24 * 60 * 60 * 1000,
  quietMs: 14 * 24 * 60 * 60 * 1000,
});
const marketingPromptSession = new Set();
function marketingPromptDecision(record, now = Date.now()) {
  if (!record || typeof record !== 'object') return true;
  if (record.hiddenForever === true) return false;
  const impressions = Number(record.impressions || 0);
  if (Number.isFinite(impressions) && impressions >= MARKETING_PROMPT_LIMITS.maxImpressions) return false;
  const quietUntil = Number(record.quietUntil || 0);
  if (Number.isFinite(quietUntil) && quietUntil > now) return false;
  const lastShownAt = Number(record.lastShownAt || 0);
  if (Number.isFinite(lastShownAt) && lastShownAt > 0 && now - lastShownAt < MARKETING_PROMPT_LIMITS.minGapMs) return false;
  return true;
}
function marketingPromptKey(promptId) {
  return `ingobia_marketing_${state.user?.id || 'guest'}_${promptId}`;
}
function marketingPromptRecord(promptId) {
  try {
    const parsed = JSON.parse(safeStorageGet(marketingPromptKey(promptId)) || 'null');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch { return {}; }
}
function saveMarketingPromptRecord(promptId, record) {
  return safeStorageSet(marketingPromptKey(promptId), JSON.stringify(record));
}
function marketingPromptCard() {
  if (!state.user || state.view !== 'home' || !state.ordersLoaded) return '';
  if (onboardingVisible()) return '';
  if (profileIncomplete() || ownActiveOrders().length) return '';
  if (androidUpdate() || installPromptEligible()) return '';
  const isCaptain = state.user.role === 'captain';
  const isCustomer = state.user.role === 'customer';
  if (!isCaptain && !isCustomer) return '';
  if (isCaptain && (state.user.verificationStatus !== 'verified' || !state.user.referralCode)) return '';
  if (isCustomer && (Number(state.user.fareCreditBalance || 0) > 0 || Number(state.user.feeExemptOrders || 0) > 0)) return '';
  const promptId = isCaptain ? 'referral' : 'coupons';
  const sessionKey = `${state.user.id}:${promptId}`;
  if (marketingPromptSession.has(`hidden:${sessionKey}`)) return '';
  const record = marketingPromptRecord(promptId);
  if (!marketingPromptSession.has(`shown:${sessionKey}`)) {
    // One marketing card per account per session, even across a
    // customer/captain role switch.
    if (marketingPromptSession.has(`shown:any:${state.user.id}`)) return '';
    if (!marketingPromptDecision(record)) return '';
    marketingPromptSession.add(`shown:${sessionKey}`);
    marketingPromptSession.add(`shown:any:${state.user.id}`);
    saveMarketingPromptRecord(promptId, {
      ...record,
      impressions: Math.min(MARKETING_PROMPT_LIMITS.maxImpressions, Number(record.impressions || 0) + 1),
      lastShownAt: Date.now(),
    });
  }
  const title = isCaptain ? 'ادعُ كابتن تعرفه' : 'معاك كود كوبون؟';
  const body = isCaptain
    ? 'بعد تحققه وأول طلب يخلصه، كل واحد فيكم ياخد إعفاء رسوم 15 طلب. الإعفاء للرسوم فقط ولا يُصرف نقدًا.'
    : 'لو وصلك كود، فعّله من الكوبونات وشوف مكافأته قبل التفعيل. رصيد الأجرة تتحمله المنصة ولا ينقص أجرة الكابتن.';
  const target = isCaptain ? 'referral' : 'coupons';
  const cta = isCaptain ? 'شوف كود الدعوة' : 'افتح الكوبونات';
  return `<section class="marketing-card" aria-label="${title}">${icon(isCaptain ? 'gift' : 'ticket')}
    <div><h2>${title}</h2><p>${body}</p>
    <div class="marketing-actions">
      <button type="button" class="btn small-btn" data-action="marketing-open" data-prompt="${promptId}" data-target="${target}">${cta}</button>
      <button type="button" class="ghost small-btn" data-action="marketing-quiet" data-prompt="${promptId}">مش دلوقتي</button>
      <button type="button" class="ghost small-btn" data-action="marketing-hide" data-prompt="${promptId}">مش عايز أشوف ده تاني</button>
    </div></div></section>`;
}
function marketingPromptChoice(promptId, choice) {
  if (!['referral', 'coupons'].includes(promptId)) return;
  const sessionKey = `${state.user?.id || 'guest'}:${promptId}`;
  marketingPromptSession.add(`hidden:${sessionKey}`);
  const record = marketingPromptRecord(promptId);
  if (choice === 'hide') saveMarketingPromptRecord(promptId, { ...record, hiddenForever: true });
  else saveMarketingPromptRecord(promptId, { ...record, quietUntil: Date.now() + MARKETING_PROMPT_LIMITS.quietMs });
}

function shell(content) {
  const unread = state.unreadNotifications || 0;
  const authScreen = state.view === 'auth' || (!state.user && ['orders', 'profile', 'points', 'admin', 'support', 'sessions'].includes(state.view));
  const navView = ['support','sessions','profileData','profileAddresses','profilePassengers','notifications','myComplaints','myTrust','referral','coupons','helpPolicies','privacyData'].includes(state.view) ? 'profile'
    : state.view === 'captainApplications' ? 'admin'
    : state.view === 'captainProfile' ? (state.captainProfileReturn === 'orders' ? 'orders' : 'rankings')
    : state.view;
  return `<div class="app-shell ${authScreen ? 'auth-shell' : ''}">
    <header class="topbar">
      <button type="button" class="brand" data-view="home" aria-label="انجوبيا — الرئيسية"><img class="brand-lockup" src="${currentTheme() === 'dark' ? '/logo-lockup-dark.svg' : '/logo-lockup.svg'}" alt=""><span class="sr-only">انجوبيا — الرئيسية</span></button>
      <div class="top-actions">
        ${themeToggle()}
        ${state.user ? `<button class="icon-btn" data-view="notifications" aria-label="الإشعارات${unread ? `، ${unread} غير مقروءة` : ''}" title="الإشعارات">${icon('bell')}<span class="sr-only">الإشعارات</span>${unread ? `<span class="dot">${unread}</span>` : ''}</button>` : ''}
      </div>
    </header>
    ${connectionBannerHtml()}${state.termHelp ? `<div class="term-help-bar" role="status"><span>${esc(state.termHelp)}</span><button type="button" class="ghost small-btn" data-action="term-help-close" aria-label="قفل الشرح">تمام</button></div>` : ''}
    ${updateBanner()}
    ${!authScreen && state.view === 'home' ? `<a class="new-look-banner" href="/v2/"><span><b>جرّب الشكل الجديد</b><small>نفس حسابك، بشكل أسهل</small></span><span class="new-look-go" aria-hidden="true">افتح ←</span></a>` : ''}
    ${!authScreen && state.view === 'home' && installPromptEligible() && !onboardingVisible() ? `<div class="install-banner" role="status"><span><b>ثبّت التطبيق</b><small>يفتح أسرع</small></span><button class="btn small-btn" data-action="install-app">ثبّت</button><button class="ghost small-btn" data-action="dismiss-install" aria-label="تأجيل اقتراح التثبيت">مش دلوقتي</button></div>` : ''}
    <main class="wrap ${authScreen ? 'auth-main' : ''}" id="main-content" tabindex="-1">${content}
      ${authScreen ? '' : `<footer class="site-footer"><nav aria-label="روابط مهمة">
        <a href="/privacy" data-view="privacy">سياسة الخصوصية</a>
        <a href="/customer-terms" data-view="customerTerms">بنود العملاء</a>
        <a href="/captain-guide" data-view="captainGuide">دليل الكباتن</a>
        <a href="/trust" data-view="trust">الثقة والترتيب</a>
        <a href="/account-deletion" data-view="accountDeletion">حذف الحساب</a></nav>
      </footer>`}
    </main>
    ${authScreen ? '' : `<nav class="bottom-nav" aria-label="التنقل الرئيسي">${navItems().map(([view, label, ic]) => `
      <button data-view="${view}" class="${navView === view ? 'active' : ''} ${view === 'create' ? 'center-action' : ''}" ${navView === view ? 'aria-current="page"' : ''}>${icon(ic)}<span>${label}</span></button>`).join('')}
    </nav>`}
  </div>`;
}
// Plain-Arabic glossary: every hard term gets a short «؟» explanation
// (owner order 2026-12-31: complex terms with no ?). Tap shows one line.
const TERM_HELP = {
  'رسوم المنصة': 'رسم العميل لو عليه + رسم الكابتن لو مش معفى. أول 3 مكتملة يوميًا بلا رسوم كابتن، والسقف 50 جنيه.',
  'نقاط التفاوض': '3 محاولات سعر مجانًا يوميًا، وبعدها النقطة بـ5 جنيه.',
  'حظر': 'منع حساب لمدة أو نهائيًا لمخالفة.',
  'اعتماد': 'قبول الكابتن بعد مراجعة مستنداته.',
  'ثقتي': 'نقاط طلبات حقيقية، ما بتتشريش.',
  'الكوبونات': 'خصومات يعملها المدير/المطور بس.',
  'كل الطلبات': 'طلبات الكل، مش طلباتك بس.',
  'ملف الكابتن': 'طلباته وتقييمات الناس له.',
  'أعلى رتبة': 'أعلى نشاط وصله قبل كده.',
  'صورتك اللي الناس تشوفها': 'تظهر للناس ولا مخفية؟',
  'الأفاتار': 'صورة كرتونية بدل صورتك.',
  'صافيك': 'أجرتك بعد الرسوم.',
  'قرارك': 'خطوة مستنية اختيارك.',
  'مستندات التحقق المطلوبة': 'صور تثبت إنك صاحب الحساب.',
};
function helpBtn(term) {
  const text = TERM_HELP[term];
  if (!text) return '';
  return ` <button type="button" class="help-btn" data-action="term-help" data-term="${esc(term)}" aria-label="يعني إيه ${esc(term)}؟">؟</button>`;
}
function sectionHead(title, action = '') {
  const plain = String(title).replace(/<[^>]*>/g, '').trim();
  return `<div class="section-head"><h2>${title}${helpBtn(plain)}</h2>${action}</div>`;
}
const hasPin = (d, prefix) => d[`${prefix}Lat`] !== '' && d[`${prefix}Lat`] !== null && d[`${prefix}Lat`] !== undefined
  && d[`${prefix}Lng`] !== '' && d[`${prefix}Lng`] !== null && d[`${prefix}Lng`] !== undefined;
const pinIsConfirmed = (d, prefix) => [true, 1, '1', 'true'].includes(d[`${prefix}PinConfirmed`]);
// Straight-line distance is an estimate from two pins, not road
// distance: display it rounded (whole km, «أقل من 1» below that)
// instead of two-decimal precision the pins cannot support.
function approximateKmText(value) {
  const km = Number(value);
  if (!Number.isFinite(km) || km < 0) return '';
  return km < 1 ? 'أقل من 1 كم' : `حوالي ${Math.round(km)} كم`;
}
function straightLineKm(aLat, aLng, bLat, bLng) {
  const nums = [aLat, aLng, bLat, bLng].map(Number);
  if (nums.some((n) => !Number.isFinite(n))) return null;
  const rad = (deg) => (deg * Math.PI) / 180;
  const dLat = rad(nums[2] - nums[0]); const dLng = rad(nums[3] - nums[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(nums[0])) * Math.cos(rad(nums[2])) * Math.sin(dLng / 2) ** 2;
  return Math.round(6371 * 2 * Math.asin(Math.sqrt(h)) * 100) / 100;
}
function geoStatusHtml(prefix) {
  const status = state.geoStatus[prefix];
  if (!status) return '';
  return `<p class="geo-status ${status.kind || ''}" role="status" data-geo-status="${prefix}">${esc(status.message)}${status.attribution ? `<small class="geo-attribution" dir="ltr">${esc(status.attribution)}</small>` : ''}</p>`;
}
function geoHintHtml() {
  // Permission is requested only from the explicit button press, never on
  // app open; the manual address field beside it always works without it.
  return '<p class="one-line geo-hint">الإذن بيُطلب لما تدوس الزر بس، عشان نملأ العنوان. تقدر تكتب العنوان بنفسك من غير إذن.</p>';
}
function pinConfirmation(prefix, label) {
  const d = state.draft;
  return `${geoStatusHtml(prefix)}
    ${hasPin(d, prefix) ? `<label class="pin-confirm check-row">
      <input type="checkbox" id="${prefix}-pin-confirmed" name="${prefix}PinConfirmed" value="true" ${pinIsConfirmed(d, prefix) ? 'checked' : ''}>
      <span><b>تأكيد موقع ${label}</b><small>الدبوس على العنوان المكتوب${d[`${prefix}Accuracy`] ? ` · دقة الموقع حوالي ${Math.round(Number(d[`${prefix}Accuracy`]))} متر` : ''}. راجع العنوان المكتوب قبل التأكيد.</small></span>
    </label>` : `<input type="hidden" name="${prefix}PinConfirmed" value="">`}`;
}
function savedAddressChoice(prefix, label) {
  if (!state.user || state.user.role !== 'customer' || !state.savedAddresses.length) return '';
  const current = state.draft[`${prefix}SavedAddressId`] || '';
  return `<label for="${prefix}-saved-address">${label} من عناوينك المحفوظة</label>
    <select id="${prefix}-saved-address" name="${prefix}SavedAddressId" data-saved-address-prefix="${prefix}">
      <option value="">اختيار سريع…</option>
      ${state.savedAddresses.map((address) => `<option value="${esc(address.id)}" ${String(current) === String(address.id) ? 'selected' : ''}>${esc(address.label)}${address.isDefault ? ' · الأساسي' : ''} — ${esc(address.address)}</option>`).join('')}
    </select>`;
}
function recentPlaceChoices(kind, prefix) {
  const places = state.recentPlaces.filter((place) => place.kind === kind).slice(0, 4);
  if (!places.length) return '';
  return `<div class="recent-places" aria-label="أماكن حديثة من طلباتك">
    <small>من طلباتك اللي فاتت</small>
    <div>${places.map((place) => `<button type="button" data-recent-place="${esc(place.orderId)}" data-recent-kind="${kind}" data-recent-prefix="${prefix}">${icon('pin')}<span>${esc(place.name)}</span></button>`).join('')}</div>
  </div>`;
}
function addressKindLabel(kind) { return { home: 'البيت', work: 'الشغل', other: 'عنوان آخر' }[kind] || 'عنوان آخر'; }
function locationStrip() {
  const label = state.location?.label || state.draft.dropoffAddress || 'حدد مكان التوصيل';
  return `<section class="location-wrap">
    <button class="location-strip" data-action="toggle-location" aria-expanded="${state.locationEdit}">
      ${icon('pin')}<span><small>التوصيل إلى</small><b>${esc(label)}</b></span>${icon('pencil')}
    </button>
    ${state.locationEdit ? `<form id="location-form" class="location-editor">
      <label for="manual-location">عنوان التوصيل</label>
      <div class="inline-form"><input id="manual-location" name="label" value="${esc(state.location?.label || '')}" placeholder="الشارع والمنطقة" autocomplete="street-address">
      <button class="btn small-btn">حفظ</button></div>
      <button type="button" class="ghost wide" data-action="geo-home">${icon('pin')} استخدم موقعي</button>
      ${geoHintHtml()}
      ${geoStatusHtml('home')}
      ${state.savedAddresses.length ? `<div class="saved-address-list">${state.savedAddresses.map((address) => `<button type="button" data-action="use-saved-address" data-id="${esc(address.id)}">${icon('pin')}<span><b>${esc(address.label)}${address.isDefault ? ' · الأساسي' : ''}</b><small>${esc(address.address)}</small></span></button>`).join('')}</div>` : ''}
    </form>` : ''}
  </section>`;
}
function statusLabel(order) {
  if (isUnknownOrderStatus(order)) return UNKNOWN_ORDER_STATUS_LABEL;
  if (order.status === 'awaiting_customer_approval') {
    return state.user?.role === 'customer' && order.customer?.id === state.user.id
      ? 'مستني موافقتك' : 'مستني موافقة العميل';
  }
  if (order.type === 'pickup_delivery' && order.status === 'purchased_or_received') return 'استلم الشحنة';
  if (order.type !== 'ride') return statusLabels[order.status] || UNKNOWN_ORDER_STATUS_LABEL;
  return {
    published: 'مستني عروض', offers_available: 'وصلت عروض', negotiating: 'في تفاوض',
    awaiting_price_approval: 'مستني موافقة السعر',
    captain_selected: 'اتختار الكابتن', en_route_pickup: 'الكابتن في الطريق إليك',
    arrived_pickup: 'الكابتن وصل', purchased_or_received: 'ركبت مع الكابتن',
    en_route_customer: 'في الطريق للوجهة', delivered: 'وصلت — أكّد الوصول',
    completed: 'خلص وصلني', cancelled: 'اتلغى', disputed: 'في نزاع',
  }[order.status] || UNKNOWN_ORDER_STATUS_LABEL;
}
function orderTypeLabel(order) {
  return order.type === 'ride' ? 'وصلني' : order.type === 'purchase' ? 'اشتريلي' : 'وصّل حاجة';
}
function activeOrderCard(order) {
  const offers = pendingOffers(order);
  return `<article class="active-card" aria-label="عندك طلب شغال، الحالة: ${esc(statusLabel(order))}">
    <div class="active-top"><span class="live-dot"></span><b>${statusLabel(order)}${pendingStagesForOrder(order.id).length ? ' · تحديث مستني النت' : ''}</b>${orderAgeHtml(order)}</div>
    <h3>${esc(order.details || orderTypeLabel(order))}</h3>
    <p>${esc(order.type === 'ride' ? order.pickupAddress : order.placeName)} ← ${esc(order.dropoffAddress)}</p>
    <div class="active-money">${order.type === 'purchase' ? `<span>سعر الحاجة لحد <b>${egp(order.authorizedPurchaseLimit ?? order.purchaseLimit ?? order.purchaseEstimate)}</b></span>` : ''}<span>${order.type === 'purchase' ? 'أجرة الكابتن' : 'الأجرة'} <b>${egp(order.finalFare || order.proposedFare)}</b></span>${offers.length ? `<span class="offer-count">${offers.length} عرض</span>` : ''}</div>
    ${staleWaitingHtml(order)}${orderUpdatedHtml(order)}${unknownOrderStatusHtml(order)}${customerApprovalTrackingHtml(order)}${orderProblemLine(order)}
    <button class="btn amber wide" data-view="orders">${offers.length || order.status === 'awaiting_customer_approval' ? 'شوف العروض وقرر' : order.status === 'awaiting_price_approval' ? 'راجع موافقة السعر' : 'تابع الطلب'}</button>
  </article>`;
}
function activeFirstSection(orders, title) {
  if (!orders.length) return '';
  return `<section class="active-first" aria-label="${title}">${sectionHead(title, '<button class="text-btn" data-view="orders">كل الطلبات</button>')}${orders.slice(0, 2).map(activeOrderCard).join('')}</section>`;
}
// First-use explanation (Instinct, inspected 2026-12-31): three short
// slides once per customer/captain role, on the home only, below the
// primary service/open-order actions and never as a blocking gate or a
// screen before the first order — a guest can start immediately.
// Skip and finish both store a permanent per-role marker on this device;
// logout, role switching and app updates do not clear it. The copy makes
// no nearby-captain, live-tracking, same-day-earnings, speed or price
// promise: orders are newest/highest-fare, status is recorded stages, and
// earnings are a server record after completion.
const ONBOARDING_SLIDES = {
  customer: [
    ['bag', 'اطلب اللي تحتاجه', 'مشوار «وصلني»، أو «اشتريلي» حاجة، أو «وصّل حاجة» من مكان لمكان.'],
    ['wallet', 'الأجرة منك', 'اكتب الأجرة اللي تقترحها، والكابتن يقبلها أو يفاوض عليها.'],
    ['check', 'الاختيار عندك', 'شوف العروض واختار الكابتن بنفسك قبل ما يبدأ الطلب.'],
  ],
  captain: [
    ['orders', 'شوف الطلبات المتاحة', 'اختار الطلب اللي يناسبك من القائمة.'],
    ['wallet', 'الأرقام قبل القرار', 'الأجرة ورسوم المنصة وصافيك ظاهرين قبل القبول أو التفاوض.'],
    ['check', 'سجل أرباحك', 'بعد ما تخلص طلب، صافيّه بيظهر في سجل أرباحك في حسابك.'],
  ],
};
function onboardingRole() {
  if (!state.user) return 'customer'; // guest home is the customer home
  return ONBOARDING_SLIDES[state.user.role] ? state.user.role : '';
}
function onboardingSeen(role) {
  return Boolean(state.onboardingHiddenRoles?.[role])
    || safeStorageGet(`ingobia_onboarding_seen_${role}`) === '1';
}
function finishOnboarding(role) {
  if (!ONBOARDING_SLIDES[role]) return;
  state.onboardingHiddenRoles = { ...(state.onboardingHiddenRoles || {}), [role]: true };
  safeStorageSet(`ingobia_onboarding_seen_${role}`, '1');
}
function advanceOnboarding(role) {
  if (!ONBOARDING_SLIDES[role] || onboardingRole() !== role) return;
  const step = Math.min(2, Math.max(0, Number(state.onboardingStepByRole?.[role]) || 0));
  if (step >= 2) { finishOnboarding(role); return; }
  state.onboardingStepByRole = { ...(state.onboardingStepByRole || {}), [role]: step + 1 };
}
// One first-use prompt at a time on the home: while the quick
// explanation is showing, the marketing card and the save-your-first-
// address empty prompt stay hidden (and no marketing impression is
// recorded for a card nobody saw), so the services stay the clear
// first action instead of competing with three prompts.
function onboardingVisible() {
  if (state.view !== 'home') return false;
  const role = onboardingRole();
  if (!role || onboardingSeen(role)) return false;
  // An existing signed-in account with real orders is not a first use;
  // never nag it after an app update just because no marker exists yet.
  // Until its orders are known, stay hidden instead of flashing the
  // explanation on every open and vanishing when the list arrives.
  if (state.user && !state.ordersLoaded) return false;
  if (state.user && state.myOrders.length) return false;
  // The captain slides promise available orders; an unverified captain
  // cannot see any yet, so the honest documents/approval state on the
  // captain home stands alone and the slides wait until verification.
  if (role === 'captain' && state.user?.verificationStatus !== 'verified') return false;
  return true;
}
function onboardingCard() {
  if (!onboardingVisible()) return '';
  const role = onboardingRole();
  const slides = ONBOARDING_SLIDES[role];
  const step = Math.min(2, Math.max(0, Number(state.onboardingStepByRole?.[role]) || 0));
  const [iconName, title, body] = slides[step];
  return `<section class="onboarding-card" aria-labelledby="onboarding-title">
    <div class="onboarding-copy">${icon(iconName)}<div aria-live="polite">
      <small>شرح سريع · خطوة ${step + 1} من 3</small>
      <h2 id="onboarding-title">${esc(title)}</h2><p>${esc(body)}</p>
    </div></div>
    <div class="onboarding-actions">
      <span class="onboarding-dots" aria-hidden="true">${slides.map((_, i) => `<i class="${i === step ? 'active' : ''}"></i>`).join('')}</span>
      <button type="button" class="ghost small-btn" data-action="onboarding-skip" data-role="${role}" aria-label="تخطي الشرح ومش هيظهر تاني">تخطي</button>
      <button type="button" class="btn small-btn" data-action="onboarding-next" data-role="${role}">${step === 2 ? 'ابدأ' : 'التالي'}</button>
    </div></section>`;
}
function homeCustomer() {
  const active = ownActiveOrders();
  const withOffers = active.filter((order) => pendingOffers(order).length);
  const completed = state.myOrders.filter((order) => order.status === 'completed').slice(0, 4);
  const recentPlaces = state.recentPlaces.filter((place) => place.kind === 'pickup' && place.orderType !== 'ride').slice(0, 4);
  const shortcuts = [
    ['pill', 'صيدلية', { type: 'purchase', placeName: 'صيدلية', details: '' }],
    ['store', 'سوبر ماركت', { type: 'purchase', placeName: 'سوبر ماركت', details: '' }],
    ['bag', 'أكل', { type: 'purchase', placeName: '', details: '' }],
    ['tools', 'مستلزمات', { type: 'purchase', placeName: '', details: '' }],
  ];
  return `<h1 class="sr-only">انجوبيا</h1>${consentCard()}${activeFirstSection(active, 'طلبك دلوقتي')}
    ${withOffers.length ? `<button class="offers-banner" data-view="orders">${icon('bell')}<span><b>وصلتك عروض</b><small>${withOffers.reduce((n, o) => n + pendingOffers(o).length, 0)} عرض مستني اختيارك</small></span>${icon('chevron')}</button>` : ''}
    ${state.user && state.myOrdersError ? `<article class="notice-card compact" role="alert"><b>طلباتك ما اتحدّثتش</b><p>${esc(state.myOrdersError)}</p><button type="button" class="btn light small-btn" data-action="orders-refresh" ${state.ordersRefreshing ? 'disabled aria-busy="true"' : ''}>${state.ordersRefreshing ? 'بنحدّث…' : 'حاول تاني'}</button></article>`
      : state.user && !state.ordersLoaded ? `<section aria-busy="true">${sectionHead('طلبك دلوقتي')}${skeletonCards(1, 'بنحمّل طلباتك')}</section>` : ''}
    ${state.user && state.ordersLoaded && !active.length && !completed.length ? emptyState('orders', 'لسه مفيش طلبات', 'اختار خدمة من تحت وابدأ أول طلب، وهتتابعه من هنا.') : ''}
    ${locationStrip()}${state.user ? activityRankCard(state.user, true) : ''}
    ${profileIncomplete() ? `<article class="notice-card profile-nudge"><b>كمّل بياناتك</b><p>الاسم والهاتف والنوع مطلوبين قبل إرسال أول طلب. تقدر تتصفح الخدمات دلوقتي.</p><button class="btn wide" data-view="profile">استكمال البيانات</button></article>` : ''}
    <form id="home-search" class="search-box" role="search">
      ${icon('search')}<label class="sr-only" for="home-query">عايز إيه النهارده؟</label>
      <input id="home-query" name="query" placeholder="عايز إيه النهارده؟" autocomplete="off" value="${esc(state.homeQuery)}" enterkeyhint="go">
      <button type="button" class="search-clear" data-action="clear-home-search" aria-label="مسح البحث" title="مسح البحث" ${state.homeQuery ? '' : 'hidden'}><span aria-hidden="true">×</span><span class="sr-only">مسح البحث</span></button>
      <button type="submit" class="btn small-btn">اطلب</button>
    </form>
    <section class="hero-actions three" aria-label="خدمات انجوبيا">
      <button class="hero-action hero-ride" data-action="start-ride">${icon('car')}<b>وصلني</b><small>تاكسي وعربية وميكروباص وموتسيكل</small></button>
      <button class="hero-action" data-action="start-purchase">${icon('bag')}<b>اشتريلي</b><small>كابتن يشتري لك</small></button>
      <button class="hero-action" data-action="start-delivery">${icon('box')}<b>وصّل حاجة</b><small>استلام وتوصيل من مكان لمكان</small></button>
    </section>
    ${onboardingCard()}
    <section>${sectionHead('محتاج إيه؟')}<div class="shortcut-row">${shortcuts.map(([ic, label, patch]) => `
      <button class="shortcut" data-action="shortcut" data-patch='${esc(JSON.stringify(patch))}'>${icon(ic)}<span>${label}</span></button>`).join('')}</div></section>
    ${state.user ? (state.savedAddresses.length ? `<section>${sectionHead('عناوينك السريعة', '<button class="text-btn" data-view="profileAddresses">كل العناوين</button>')}<div class="saved-address-list">${state.savedAddresses.slice(0, 3).map((address) => `<button type="button" data-action="use-saved-address" data-id="${esc(address.id)}">${icon('pin')}<span><b>${esc(address.label)}${address.isDefault ? ' · الأساسي' : ''}</b><small>${esc(address.address)}</small></span></button>`).join('')}</div></section>`
      : onboardingVisible() ? ''
      : `<section class="home-saved-empty">${emptyState('pin', 'احفظ عنوانك الأول', 'عشان تطلب أسرع بعد كده، من غير ما نطلب إذن موقع.', '<button type="button" class="btn light" data-view="profileAddresses">أضف عنوان</button>')}</section>`) : ''}
    ${completed.length ? `<section>${sectionHead('اطلب تاني')}<div class="rail">${completed.map((order) => `
      <article class="mini-card"><b>${esc(order.details)}</b><small>${esc(order.placeName)}</small>
      <span>${order.type === 'purchase' ? `${egp(order.finalPurchaseAmount ?? order.authorizedPurchaseLimit ?? order.purchaseLimit ?? order.purchaseEstimate)} + ${egp(order.finalFare || order.proposedFare)}` : egp(order.finalFare || order.proposedFare)}</span>
      <button class="ghost" data-action="reorder" data-order="${esc(order.id)}">${icon('repeat')} اطلب تاني</button></article>`).join('')}</div></section>` : ''}
    ${recentPlaces.length ? `<section>${sectionHead('أماكن طلبت منها')}<div class="place-list">${recentPlaces.map((place) => `
      <button data-recent-place="${esc(place.orderId)}" data-recent-kind="pickup" data-recent-prefix="pickup">${icon('pin')}<span><b>${esc(place.name)}</b><small>${esc(place.address)}${place.useCount > 1 ? ` · طلبت منه ${place.useCount} مرات` : ''}</small></span>${icon('chevron')}</button>`).join('')}</div></section>` : ''}
    <section class="home-links" aria-label="روابط سريعة">
      <button data-view="rankings">${icon('star')}<span>أفضل الكباتن</span></button>
      <button data-view="trust">${icon('shield')}<span>الثقة والأمان</span></button>
      <button data-view="profile">${icon('download')}<span>التطبيق</span></button>
      <button data-view="support">${icon('headset')}<span>خدمة العملاء</span></button>
    </section>${marketingPromptCard()}`;
}
function openOrdersFreshnessHtml() {
  return state.openOrdersRefreshedAt
    ? `آخر تحديث للقائمة: ${elapsed(state.openOrdersRefreshedAt)} (${formatTimeOnly(state.openOrdersRefreshedAt)}).`
    : 'لسه ما وصلناش تحديث للقائمة.';
}
function captainEmptyOrdersHtml(detail) {
  return emptyState('clock', 'مفيش طلبات دلوقتي', `${detail} ${openOrdersFreshnessHtml()}`,
    `<button type="button" class="btn light" data-action="orders-refresh" ${state.ordersRefreshing ? 'disabled aria-busy="true"' : ''}>${icon('refresh')}<span>${state.ordersRefreshing ? 'بنحدّث…' : 'حدّث القائمة'}</span></button>`);
}
function adminErrorHtml() {
  if (!state.adminError) return '';
  const last = state.adminRefreshedAt
    ? ` آخر تحديث ناجح: ${elapsed(state.adminRefreshedAt)} (${formatTimeOnly(state.adminRefreshedAt)}).`
    : '';
  return `<article class="notice-card compact" role="alert"><b>أرقام الإدارة ما اتحدّثتش</b><p>${esc(state.adminError)}${last}</p><button type="button" class="btn light small-btn" data-action="orders-refresh" ${state.ordersRefreshing ? 'disabled aria-busy="true"' : ''}>${state.ordersRefreshing ? 'بنحدّث…' : 'حاول تاني'}</button></article>`;
}

function orderSuspensionCard() {
  const suspension = state.user?.orderSuspension;
  if (!suspension) return '';
  return `<article class="notice-card"><b>موقوف عن استقبال الطلبات</b><p>${esc(suspension.reason || 'من غير سبب مسجل ظاهر.')} حتى ${esc(formatDateTime(suspension.until))}. بعد الوقت ده الطلبات هترجع تظهر لو مفيش سبب تاني، ولو شايف الإيقاف غلط كلّم خدمة العملاء.</p><button type="button" class="btn light small-btn" data-action="support-for-order" data-category="account" data-reason="أنا موقوف عن استقبال الطلبات وشايف إن الإيقاف غلط ومحتاج مراجعة.">كلّم خدمة العملاء عن الإيقاف</button></article>`;
}
function captainHome() {
  const assigned = state.myOrders.filter((o) => isActive(o) && o.captain?.id === state.user.id);
  const completed = state.myOrders.filter((o) => o.status === 'completed' && o.captain?.id === state.user.id);
  const today = state.myOrdersSummary?.periods?.today;
  const todayNet = today?.netEarnings;
  const net = todayNet ?? state.myOrdersSummary?.netEarnings ?? null; // server summary only; never recompute from the loaded page
  return `<div class="captain-home">${activeFirstSection(assigned, 'شغلك دلوقتي')}${state.myOrdersError ? `<article class="notice-card compact" role="alert"><b>طلباتك وأرباحك ما اتحدّثتش</b><p>${esc(state.myOrdersError)}</p><button type="button" class="btn light small-btn" data-action="orders-refresh" ${state.ordersRefreshing ? 'disabled aria-busy="true"' : ''}>${state.ordersRefreshing ? 'بنحدّث…' : 'حاول تاني'}</button></article>`
      : !state.ordersLoaded && !assigned.length ? `<section aria-busy="true">${sectionHead('شغلك دلوقتي')}${skeletonCards(1, 'بنحمّل طلباتك وأرباحك')}</section>` : ''}<section class="captain-summary">
      <div><small>أهلًا</small><h1>${esc(state.user.name)}</h1></div>
      <span class="badge ${state.user.verificationStatus === 'verified' ? '' : 'warn'}">${verificationLabel(state.user.verificationStatus)}</span>
    </section>${consentCard()}${activityRankCard(state.user, true)}
    ${orderSuspensionCard()}
    ${state.user.verificationStatus !== 'verified' ? `<article class="notice-card"><b>${captainProfileIncomplete() ? 'كمّل بيانات الكابتن' : 'بياناتك قيد المراجعة'}</b><p>${captainProfileIncomplete() ? 'الاسم والهاتف والنوع والوسيلة واللوحة ومستند التحقق مطلوبين قبل ظهور الطلبات.' : 'الطلبات المتاحة بتظهر بعد اعتماد التحقق.'}</p><button class="btn wide" data-view="profile">${captainProfileIncomplete() ? 'استكمال البيانات' : 'حالة التحقق'}</button></article>` : ''}
    <section class="stat-grid">
      <button class="stat-card" data-view="orders">${icon('orders')}<b>${state.user.verificationStatus !== 'verified' ? '—' : state.openOrdersLoaded ? `${state.openOrders.length}${state.openOrdersHasMore ? '+' : ''}` : '…'}</b><small>${state.user.verificationStatus !== 'verified' ? 'طلبات متاحة بعد التحقق' : 'طلبات متاحة محمّلة'}</small></button>
      <button class="stat-card" data-view="points">${icon('sliders')}<b>${state.points?.freeRemaining ?? '—'}</b><small>${state.points ? 'تفاوض مجاني اليوم' : 'التفاوض المجاني مش ظاهر دلوقتي'}</small></button>
      <button class="stat-card" data-view="points">${icon('wallet')}<b>${net === null ? '—' : egp(net)}</b><small>${net === null ? 'أرباحك مش ظاهرة دلوقتي' : `${todayNet !== undefined && todayNet !== null ? 'صافي النهارده' : 'صافي الطلبات المكتملة'}${state.myOrdersError ? ' · آخر أرقام وصلتنا' : ''}`}</small></button>
    </section>
    ${today ? `<p class="one-line captain-today-line">${today.completedOrders || today.priorOrderFeeAdjustments ? `النهارده: ${today.completedOrders} طلب خلص · أجور ${egp(today.grossFare)} · رسوم محصلة ${egp(today.platformFees)}${today.feeRelief ? ` · إعفاء/تخفيض ${egp(today.feeRelief)}` : ''}${today.priorOrderFeeAdjustments ? ` · تعديلات رسوم طلبات قبل الفترة ${egp(today.priorOrderFeeAdjustments)}` : ''} · صافيك ${egp(today.netEarnings)}` : 'لسه مفيش أرباح النهارده — أول طلب تخلّصه هيظهر صافيّه هنا.'} <span>(بتوقيت القاهرة${state.myOrdersError ? ' · آخر أرقام وصلتنا' : ''})</span></p>` : ''}
    ${state.openOrdersError ? `<article class="notice-card" role="alert"><b>الطلبات المتاحة ما اتحدّثتش</b><p>${esc(state.openOrdersError)}</p><button type="button" class="btn light small-btn" data-action="orders-refresh">حاول تاني</button></article>` : ''}
    ${state.openOrders.length ? `<section>${sectionHead('طلبات جديدة', '<button class="text-btn" data-view="orders">شوف الكل</button>')}
      ${state.openOrders.slice(0, 3).map((order) => openOrderPreview(order)).join('')}</section>`
    : state.user.verificationStatus === 'verified' && !state.openOrdersLoaded && !state.openOrdersError ? `<section>${sectionHead('طلبات جديدة')}${skeletonCards(2, 'بنحمّل الطلبات المتاحة')}</section>`
    : state.user.verificationStatus === 'verified' && !state.openOrdersError ? captainEmptyOrdersHtml('دي آخر قائمة وصلتنا.') : ''}
    ${onboardingCard()}
    <section class="trust-row">
      <button data-view="points">${icon('wallet')}<span><b>نقاطي وأرباحي</b><small>${state.points ? `${state.points.paidBalance ?? 0} نقطة مدفوعة` : 'نقاطك مش ظاهرة دلوقتي'}</small></span></button>
      <button data-view="rankings">${icon('star')}<span><b>أفضل الكباتن</b><small>بثقة وطلبات حقيقية</small></span></button>
      <button data-view="support">${icon('headset')}<span><b>خدمة العملاء</b><small>ابعت مشكلتك من هنا</small></span></button>
    </section>${marketingPromptCard()}</div>`;
}

function captainDecisionBox(order) {
  const calc = captainFeePreview(Number(order.proposedFare));
  const ownOffer = ownOfferStateHtml(order);
  if (ownOffer.pending) return ownOffer.html;
  return `${ownOffer.html}<div class="captain-offer-box decision-box">
      <div class="net-line"><span>أجرة العميل <b>${egp(order.proposedFare)}</b></span><span>${calc ? captainFeePreviewText(calc) : 'الصافي غير محدد حاليًا لأن مفيش شريحة رسوم للأجرة دي.'}${helpBtn('صافيك')}</span></div>
      <button class="btn wide" data-action="direct-accept" data-order="${esc(order.id)}">اقبل مجانًا بـ${egp(order.proposedFare)}</button>
      <form class="negotiate-form" data-order="${esc(order.id)}" data-proposed="${order.proposedFare}">
        <label for="negotiate-fare-${esc(order.id)}">أو فاوض بمحاولة واحدة</label>
        <div class="fare-chips">${[5, 10, 20].map((plus) => `<button type="button" data-negotiate-plus="${plus}">+${plus} ج</button>`).join('')}</div>
        <p class="one-line" id="negotiate-hint-${esc(order.id)}">الحد الأدنى ${egp(state.config?.minCaptainFare ?? 30)}. العرض بيبقى صالح 10 دقائق من إرساله، والعميل هو اللي بيختار — مفيش ضمان إن عرض أعلى يتقبل.</p>
        <div class="inline-form"><input id="negotiate-fare-${esc(order.id)}" name="fare" type="number" min="${state.config?.minCaptainFare ?? 30}" max="100000" step="0.01" required placeholder="أجرتك" inputmode="decimal" aria-describedby="negotiate-hint-${esc(order.id)}">
        <button class="btn amber">تفاوض</button></div>
        <small class="negotiate-net" aria-live="polite"></small>
      </form>
      <p class="one-line">القبول المباشر من غير نقاط. ${negotiationCostText()} لو الأوردر اتاخد أو العرض ما اتبعتش ما بتتخصمش محاولة.</p>
      <p class="one-line">مجاني اليوم: ${state.points?.freeRemaining ?? '—'} · نقاط مدفوعة: ${state.points?.paidBalance ?? '—'}</p>
    </div>`;
}
function firstCards(list, key) {
  const limit = state.cardLimits?.[key] || 10;
  return { shown: list.slice(0, limit), more: list.length > limit
    ? `<button type="button" class="btn light wide" data-action="show-more-cards" data-key="${key}">عرض 10 كمان (${list.length - limit} باقي)</button>` : '' };
}
function openOrderPreview(order) {
  const calc = captainFeePreview(Number(order.proposedFare));
  const fromLabel = order.type === 'ride' ? 'الركوب من' : order.type === 'purchase' ? 'الشراء من' : 'الاستلام من';
  const fromValue = order.type === 'ride' ? order.pickupAddress : order.placeName;
  const toLabel = order.type === 'ride' ? 'الوجهة' : 'التوصيل إلى';
  return `<article class="open-preview">
    <div class="preview-main"><span class="order-type">${icon(order.type === 'ride' ? 'car' : order.type === 'purchase' ? 'bag' : 'box')}${orderTypeLabel(order)}</span><b>${esc(order.details || orderTypeLabel(order))}</b>${orderAgeHtml(order, { open: true })}</div>
    <div class="preview-route" aria-label="مسار الطلب">
      <span>${icon('pin')}<small>${fromLabel}</small><b>${esc(fromValue)}</b></span>
      <span>${icon('home')}<small>${toLabel}</small><b>${esc(order.dropoffAddress)}</b></span>
    </div>
    <div class="preview-money">
      <span><small>الأجرة</small><b>${egp(order.proposedFare)}</b></span>
      <span><small>${calc?.relief > 0 ? 'صافيك المتوقع' : 'صافيك'}</small><b>${calc ? egp(calc.net) : 'غير محدد'}</b></span>
      <span><small>${calc?.relief > 0 ? 'رسوم متوقعة بعد الإعفاء' : 'رسوم المنصة'}${helpBtn('رسوم المنصة')}</small><b>${calc ? egp(calc.fee) : 'غير محددة'}</b></span>
    </div>
    ${captainDecisionBox(order)}</article>`;
}
function adminHome() {
  const d = { users: [], orders: [], complaints: [], fraudFlags: [], stats: {}, ...(state.admin || {}) };
  const label = ROLE_LABELS[state.user.role] || 'الإدارة';
  const role = state.user.role;
  // Each staff home leads with that role's real first job: support opens
  // the inbox (never verification it cannot review, never «كل الطلبات»
  // it cannot list), developer opens its workspace, admin keeps the
  // management counters. Counts name exactly what the tap opens.
  const chatButton = '<button class="btn wide" data-view="support">شات خدمة العملاء</button>';
  const workspaceButton = `<button class="btn ${role === 'developer' ? '' : 'light '}wide" data-view="admin">افتح ${label}</button>`;
  const stat = (view, value, label) => `<button class="stat-card" data-view="${view}"><b>${value ?? '—'}</b><small>${label}</small></button>`;
  const hireCard = stat('captainApplications', d.stats.pendingCaptains, 'توظيف كابتن');
  const ordersCard = stat('orders', d.stats.orders, 'كل الطلبات');
  const waitingCard = stat('support', d.stats.waitingSupportThreads, 'محادثات مستنية رد');
  const cards = role === 'support' ? waitingCard + hireCard
    : role === 'developer' ? hireCard + ordersCard + waitingCard
      : hireCard + stat('support', d.stats.openComplaints, 'شكاوى مفتوحة') + ordersCard;
  const lead = role === 'support' ? chatButton : role === 'developer' ? workspaceButton : '';
  const rest = role === 'admin' ? chatButton + workspaceButton : role === 'support' ? workspaceButton : chatButton;
  return `${activeFirstSection(ownActiveOrders(), 'طلبك النشط')}<section class="page-title"><small>${label}</small><h1>أهلًا ${esc(state.user.name)}</h1>${state.adminRefreshedAt && !state.adminError ? `<small>آخر تحديث للأرقام: ${elapsed(state.adminRefreshedAt)}</small>` : ''}</section>
    ${adminErrorHtml()}${lead}
    <section class="stat-grid">${cards}</section>
    ${rest}
    <section class="trust-row"><button data-view="rankings">${icon('star')}<span><b>أفضل الكباتن</b><small>بثقة وطلبات حقيقية</small></span></button>
    <button data-view="profile">${icon('user')}<span><b>حسابي</b><small>الإعدادات</small></span></button></section>`;
}
function homeView() {
  if (state.user?.role === 'captain') return captainHome();
  if (PRIVILEGED_ROLES.includes(state.user?.role)) return adminHome();
  return homeCustomer();
}

function roleChoice() {
  return `<div class="auth-role-choice" role="group" aria-label="هتستخدم انجوبيا إزاي؟">
      <button type="button" data-register-role="customer" class="${state.registerRole === 'customer' ? 'active' : ''}" aria-pressed="${state.registerRole === 'customer'}">
        ${icon('bag')}<b>عميل / راكب</b><small>اطلب أو اركب</small>
      </button>
      <button type="button" data-register-role="captain" class="${state.registerRole === 'captain' ? 'active' : ''}" aria-pressed="${state.registerRole === 'captain'}">
        ${icon('car')}<b>كابتن</b><small>نفّذ طلبات</small>
      </button>
    </div>`;
}
function googleButton(label = 'المتابعة باستخدام Google') {
  if (typeof window !== 'undefined') setTimeout(() => window.ingobiaGooglePreload?.(), 0);
  const busy = ['starting', 'redirecting', 'returning', 'exchanging'].includes(state.googleAuthState);
  return `<button type="button" class="google-btn" data-action="google-sign-in" ${busy ? 'disabled aria-busy="true"' : ''}>
    <span class="google-g" aria-hidden="true">G</span><span>${busy ? 'بنكمل تسجيل دخولك…' : label}</span></button>
    ${busy ? '<button type="button" class="btn ghost wide" data-action="google-cancel">إلغاء المحاولة</button>' : ''}`;
}
function inAppBrowserName() {
  const ua = navigator.userAgent || '';
  if (/WhatsApp/i.test(ua)) return 'واتساب';
  if (/Instagram/i.test(ua)) return 'إنستجرام';
  if (/FBAN|FBAV|FB_IAB|FB4A|FBIOS|Messenger/i.test(ua)) return 'فيسبوك أو ماسنجر';
  if (/Line\//i.test(ua)) return 'LINE';
  if (/Twitter/i.test(ua)) return 'إكس';
  return '';
}
function webviewWarning() {
  const source = inAppBrowserName();
  if (!source || isNativeApp()) return '';
  const browser = /iPhone|iPad|iPod/i.test(navigator.userAgent || '') ? 'Safari' : 'Chrome';
  return `<section class="webview-warning" role="alert">
    <b>افتح انجوبيا في ${browser} قبل تسجيل Google</b>
    <p>أنت داخل متصفح ${source}، وتسجيل Google قد لا يكتمل داخل التطبيقات. انسخ الرابط وافتحه في ${browser}، ثم اختر عميل أو كابتن وكمل بـGoogle.</p>
    <button type="button" class="btn light wide" data-action="copy-site-link">نسخ رابط انجوبيا</button>
  </section>`;
}

// Ban appeal (dead-ends audit 2026-12-31): the appeal API existed with
// ownership proof, but no screen reached it — a suspended account was
// told «تواصل مع الإدارة» with no route. The draft (identifier + text,
// never the password) survives the Google redirect round-trip in
// sessionStorage so the user does not retype it after returning.
const BAN_APPEAL_DRAFT_KEY = 'ingobia_ban_appeal_draft';
function readBanAppealDraft() {
  try {
    const parsed = JSON.parse(safeSessionGet(BAN_APPEAL_DRAFT_KEY) || 'null');
    if (parsed && typeof parsed === 'object') {
      return { identifier: String(parsed.identifier || '').slice(0, 160), body: String(parsed.body || '').slice(0, 4000) };
    }
  } catch { /* storage unavailable */ }
  return { identifier: '', body: '' };
}
function saveBanAppealDraft() {
  try { safeSessionSet(BAN_APPEAL_DRAFT_KEY, JSON.stringify(state.banAppealDraft)); } catch { /* storage unavailable */ }
}
function clearBanAppealDraft() {
  state.banAppealDraft = { identifier: '', body: '' };
  try { sessionStorage.removeItem(BAN_APPEAL_DRAFT_KEY); } catch { /* storage unavailable */ }
}
function authView() {
  const isCaptain = state.registerRole === 'captain';
  const legal = isCaptain
    ? '<a href="/captain-guide" data-view="captainGuide">دليل الكباتن</a>'
    : '<a href="/customer-terms" data-view="customerTerms">بنود العملاء</a>';
  const benefits = isCaptain
    ? [['wallet', 'تقبل أجرة العميل أو تفاوض عليها'], ['check', 'القبول المباشر مجاني، ورسوم المنصة بعد إتمام الطلب بس'], ['shield', 'المستندات بعد الدخول، من حسابك — مش دلوقتي']]
    : [['shield', 'أنت تختار الكابتن'], ['wallet', 'أجرة واضحة منك'], ['check', 'إلغاء بسبب حقيقي قبل الشراء أو الاستلام أو الركوب']];
  return `<section class="auth-wrap" aria-labelledby="auth-title">
    <div class="auth-intro">
      <h1 id="auth-title">${state.pendingCreate ? 'خطوة أخيرة لطلبك' : 'أهلًا بيك في انجوبيا'}</h1>
    </div>
    <ul class="auth-services" aria-label="خدمات انجوبيا">
      <li>${icon('car')}<b>وصلني</b><small>مشاوير ركاب</small></li>
      <li>${icon('bag')}<b>اشتريلي</b><small>كابتن يشتري لك</small></li>
      <li>${icon('box')}<b>وصّل حاجة</b><small>استلام وتوصيل</small></li>
    </ul>
    ${webviewWarning()}
    ${state.googleAuthError ? `<section class="webview-warning" role="alert"><b>الدخول لسه ما كملش</b><p>${esc(state.googleAuthError)}</p><p>اختيارك (${isCaptain ? 'كابتن' : 'عميل / راكب'}) زي ما هو، جرب نفس زر Google تاني.</p></section>` : ''}
    ${['returning','exchanging'].includes(state.googleAuthState) ? '<p class="one-line" role="status">رجعت من Google، بنكمل دخولك لحسابك…</p>' : ''}
    ${roleChoice()}
    ${googleButton()}
    <p class="auth-returning">الدخول بـGoogle بس، ومش هنشوف كلمة مرورك.</p>
    <p class="auth-legal">بالمتابعة أنت موافق على ${legal} و<a href="/privacy" data-view="privacy">سياسة الخصوصية</a>.</p>
    <ul class="auth-benefits" aria-label="${isCaptain ? 'مزايا الكابتن' : 'مزايا انجوبيا'}">
      ${benefits.map(([ic, text]) => `<li>${icon(ic)}<span>${text}</span></li>`).join('')}
    </ul>
    <details class="auth-appeal" ${/موقوف/.test(state.googleAuthError || '') || state.banAppealDraft.identifier || state.banAppealDraft.body || state.banAppealMessage ? 'open' : ''}>
      <summary>حسابك موقوف؟ قدّم اعتراض</summary>
      <p class="one-line">اكتب اعتراضك وهنراجعه.</p>
      ${state.banAppealMessage ? `<p class="one-line" role="status">${esc(state.banAppealMessage)}</p>` : ''}
      <form id="ban-appeal-form">
        <div><label for="appeal-identifier">رقم الهاتف أو البريد</label>
        <input id="appeal-identifier" name="identifier" autocomplete="username" maxlength="160" required value="${esc(state.banAppealDraft.identifier)}"></div>
        <div><label for="appeal-password">كلمة المرور (لو عندك)</label>
        <input id="appeal-password" name="password" type="password" autocomplete="current-password" maxlength="200"></div>
        <div><label for="appeal-message">اكتب اعتراضك</label>
        <textarea id="appeal-message" name="message" rows="3" minlength="10" maxlength="2000" required placeholder="اشرح ليه شايف الإيقاف غلط">${esc(state.banAppealDraft.body)}</textarea></div>
        <button class="btn" type="submit">ابعت الاعتراض بكلمة المرور</button>
        <button class="btn light" type="button" data-action="appeal-google">ابعت الاعتراض بحساب Google</button>
      </form>
    </details>
  </section>`;
}

const passengerPresets = [['self','أنا'],['son','ابني'],['daughter','بنتي'],['husband','زوجي'],['wife','زوجتي'],['relative','قريب'],['other','شخص آخر']];
const passengerRelationshipLabel = (v) => Object.fromEntries(passengerPresets)[v] || '';
const passengerGenderLabel = (v) => v === 'male' ? 'راكب' : v === 'female' ? 'راكبة' : '';
function reviewSummary(d) {
  const typeLabel = { ride: 'وصلني', purchase: 'اشتريلي', pickup_delivery: 'وصّل حاجة' }[d.type] || 'اشتريلي';
  const rows = [['الخدمة', typeLabel]];
  if (d.type === 'ride') {
    rows.push(['من', d.pickupAddress || '—'], ['إلى', d.dropoffAddress || '—'], ['نوع المركبة', ({ taxi: 'تاكسي', private_car: 'عربية ملاكي', microbus: 'ميكروباص', motorcycle: 'موتسيكل' })[d.vehicleType || 'taxi']], ['مستوى المركبة', ({ standard: 'عادية', comfort: 'مريحة', family: 'عائلية' })[d.vehiclePreference] || 'عادية'], ['عدد الركاب', d.passengerCount || '1']);
    if (d.passengerGender || d.passengerName || d.passengerRelationship) rows.push(['الراكب', [passengerRelationshipLabel(d.passengerRelationship), d.passengerName, passengerGenderLabel(d.passengerGender), d.passengerPhone].filter(Boolean).join(' · ')]);
    if (d.stops) rows.push(['محطة في الطريق', d.stops]);
    if (d.notes) rows.push(['ملاحظات', d.notes]);
  } else {
    rows.push(['الطلب', d.details || '—']);
    if (d.quantity) rows.push(['الكمية', d.quantity]);
    if (d.notes) rows.push(['ملاحظات', d.notes]);
    rows.push([d.type === 'purchase' ? 'مكان الشراء' : 'مكان الاستلام', d.placeName || '—']);
    rows.push(['عنوان الاستلام', d.pickupAddress || '—']);
    rows.push(['عنوان التوصيل', d.dropoffAddress || '—']);
    if (d.type === 'purchase') rows.push(['حد مبلغ المشتريات', String(d.purchaseEstimate ?? '').trim() === '' ? 'لسه ما اتكتبش' : egp(d.purchaseEstimate)]);
    if (d.recipientName || d.recipientPhone) rows.push(['المستلم', [d.recipientName, d.recipientPhone ? `••••${String(d.recipientPhone).replace(/\D/g, '').slice(-4)}` : ''].filter(Boolean).join(' · ')]);
  }
  if (hasPin(d, 'pickup') || hasPin(d, 'dropoff')) rows.push(['تأكيد الموقع', `${hasPin(d, 'pickup') ? (pinIsConfirmed(d, 'pickup') ? 'موقع الاستلام متأكد' : 'موقع الاستلام تقريبي') : 'الاستلام بالعنوان'} · ${hasPin(d, 'dropoff') ? (pinIsConfirmed(d, 'dropoff') ? 'موقع التوصيل متأكد' : 'موقع التوصيل تقريبي') : 'التوصيل بالعنوان'}`]);
  const reviewDistance = hasPin(d, 'pickup') && hasPin(d, 'dropoff') ? straightLineKm(d.pickupLat, d.pickupLng, d.dropoffLat, d.dropoffLng) : null;
  if (reviewDistance !== null) rows.push(['المسافة', `${approximateKmText(reviewDistance)} مستقيمة تقريبية، ليست مسافة الطريق أو وقت الوصول`]);
  rows.push(['نوع الكابتن المفضل', ({ any: 'أي كابتن', male: 'كابتن راجل', female: 'كابتن ست' })[d.type==='ride' && d.vehicleType==='motorcycle' && d.passengerGender ? d.passengerGender : (d.preferredCaptainGender || 'any')]]);
  return `<dl class="review-list">${rows.map(([key, value]) => `<div><dt>${key}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>`;
}
function captainPreferenceChoice(d) {
  const motoSafety = d.type === 'ride' && (d.vehicleType || 'taxi') === 'motorcycle' && d.passengerGender;
  const current = motoSafety ? d.passengerGender : (d.preferredCaptainGender || 'any');
  return `<span class="field-label">نوع الكابتن المفضل</span>
    <div class="gender-choice three" role="group" aria-label="نوع الكابتن المفضل">
      ${[['any','أي كابتن'],['male','كابتن راجل'],['female','كابتن ست']].map(([value,label]) => `<button type="button" data-captain-preference="${value}" class="${current === value ? 'active' : ''}" aria-pressed="${current === value}" ${motoSafety && value !== d.passengerGender ? 'disabled' : ''}><b>${label}</b></button>`).join('')}
    </div>
    <input type="hidden" name="preferredCaptainGender" value="${esc(current)}">
    ${motoSafety ? '<p class="one-line safety-note">الموتسيكل لنفس النوع فقط: الراكب مع كابتن راجل، والراكبة مع كابتن ست.</p>' : ''}`;
}
function createOrderView() {
  if (state.user && state.user.role !== 'customer') {
    return `<section class="empty-card large"><b>الطلبات للعملاء</b><p>وضعك الحالي ${ROLE_LABELS[state.user.role] || 'حساب'}.</p><button class="btn" data-view="orders">شوف الطلبات</button></section>`;
  }
  const d = state.draft;
  const step = state.createStep;
  const isRide = d.type === 'ride';
  const isPurchase = d.type === 'purchase';
  const hasPurchaseEstimate = isPurchase && String(d.purchaseEstimate ?? '').trim() !== '';
  const purchase = isPurchase && hasPurchaseEstimate ? Number(d.purchaseEstimate) : 0;
  const fare = Number(d.proposedFare || 0);
  const isMotorcycle = isRide && (d.vehicleType || 'taxi') === 'motorcycle';
  // A legacy/restored motorcycle draft can still carry a multi-passenger
  // count. Show the only lawful motorcycle count (1) without discarding
  // the earlier choice: switching back to a car/microbus restores it.
  if (isMotorcycle && Number(d.passengerCount || 1) > 1 && !state.ridePassengerCountBeforeMotorcycle) {
    state.ridePassengerCountBeforeMotorcycle = String(d.passengerCount);
  }
  const displayedPassengerCount = isMotorcycle ? '1' : String(d.passengerCount || 1);
  const rideAdvancedOpen = isMotorcycle || state.rideAdvancedOpen || d.passengerRelationship === 'other';
  const rideAdvancedSummary = [
    passengerRelationshipLabel(d.passengerRelationship) || d.passengerName,
    `${displayedPassengerCount} راكب`,
    d.vehiclePreference && d.vehiclePreference !== 'standard'
      ? ({ comfort: 'مريحة', family: 'عائلية' })[d.vehiclePreference] : '',
    d.stops || d.notes || d.passengerPhone || d.savePassenger ? 'تفاصيل مضافة' : '',
  ].filter(Boolean).join(' · ');
  const titles = isRide ? ['منين؟ لفين؟', 'الأجرة', 'تأكيد وصلني'] : ['عايز إيه؟', 'منين وفين؟', 'راجع المبلغ'];
  const fareField = `
        <label for="proposed-fare">${isRide ? 'أجرة وصلني اللي تقترحها' : 'أجرة الكابتن'} <small>(ج.م)</small></label>
        <input id="proposed-fare" name="proposedFare" type="number" min="30" max="100000" step="0.01" required value="${esc(d.proposedFare)}" placeholder="اكتب أجرتك" inputmode="decimal" aria-describedby="fare-hint">
        <div class="fare-chips" role="group" aria-label="اختيار سريع للأجرة">${[30, 40, 50, 70, 100].map((value) => `<button type="button" data-fare-value="${value}" class="${fare === value ? 'active' : ''}" aria-pressed="${fare === value}">${value} ج</button>`).join('')}<button type="button" class="fare-other ${fare > 105 ? 'active' : ''}" data-fare-other aria-pressed="${fare > 105}">أكتر من 105 ج</button></div>
        
        <p class="one-line" id="fare-hint">${fare < 30 ? 'أقل أجرة 30 ج.' : fareAbove200Hint(fare) || (isRide ? 'الكابتن يقبل أجرتك أو يفاوض، وأنت تختار.' : isPurchase ? 'تمن الحاجة لوحده، وأجرة الكابتن لوحدها.' : 'أجرة التوصيل فقط؛ مفيش قيمة شحنة أو فاتورة.')}</p>`;
  const phoneField = `${profileIncomplete() ? `<section class="order-profile-completion" aria-label="استكمال البيانات قبل إرسال الطلب">
          <b>كمّل بياناتك قبل الإرسال</b>
          <label for="customer-name">الاسم بالكامل</label>
          <input id="customer-name" name="customerName" required minlength="2" maxlength="80" autocomplete="name" value="${esc(state.user.name || '')}">
          <label for="customer-phone">رقم هاتفك</label>
          <input id="customer-phone" name="customerPhone" required inputmode="tel" autocomplete="tel" value="${esc(state.user.phone || '')}" placeholder="01xxxxxxxxx">
          ${genderRadioChoice('customerGender', state.user.gender || '')}
        </section>` : ''}`;
  return `<section class="create-wrap">
    <div class="create-head"><button class="icon-btn" data-action="create-back" aria-label="رجوع" title="رجوع">${icon('chevronBack')}<span class="sr-only">رجوع</span></button>
      <div><small>${isRide ? 'وصلني جديد' : 'طلب جديد'} · ${step} من 3</small><h1>${titles[step - 1]}</h1></div></div>
    <ol class="step-progress" aria-label="خطوة ${step} من 3: ${titles[step - 1]}">${titles.map((title, index) => { const n = index + 1; return `<li class="${n < step ? 'done' : n === step ? 'current' : ''}" ${n === step ? 'aria-current="step"' : ''}><span class="step-bar" aria-hidden="true"></span><small>${n}. ${title}</small></li>`; }).join('')}</ol>
    ${state.reorderReview ? `<div class="notice-card compact reorder-review" role="status"><b>طلب سابق للمراجعة</b><p>راجع الموقع وأكّد الدبوس بنفسك، وبعدين اكتب ${isPurchase ? 'حد مبلغ المشتريات والأجرة' : 'الأجرة'} من جديد. الأجرة والحد وبيانات ${isRide ? 'الراكب' : 'المستلم'} القديمة ما اتنقلتش.</p></div>` : ''}
    <form id="order-form" novalidate>
      <section class="form-card step-panel ${step === 1 ? '' : 'hidden'}" data-step="1">
        <div class="type-choice three" role="group" aria-label="نوع الخدمة">
          <button type="button" data-order-type="ride" class="${isRide ? 'active' : ''}" aria-pressed="${isRide}">${icon('car')}<b>وصلني</b></button>
          <button type="button" data-order-type="purchase" class="${d.type === 'purchase' ? 'active' : ''}" aria-pressed="${d.type === 'purchase'}">${icon('bag')}<b>اشتريلي</b></button>
          <button type="button" data-order-type="pickup_delivery" class="${d.type === 'pickup_delivery' ? 'active' : ''}" aria-pressed="${d.type === 'pickup_delivery'}">${icon('box')}<b>وصّل حاجة</b></button>
        </div>
        <input type="hidden" name="type" value="${esc(d.type)}">
        ${isRide ? `
        ${savedAddressChoice('pickup', 'مكان الركوب')}
        <label for="pickup-address">هتركب منين؟</label>
        <input id="pickup-address" name="pickupAddress" required value="${esc(d.pickupAddress)}" placeholder="مكان الركوب" autocomplete="street-address">
        <input type="hidden" name="pickupLat" id="pickup-lat" value="${esc(d.pickupLat)}">
        <input type="hidden" name="pickupLng" id="pickup-lng" value="${esc(d.pickupLng)}">
        <input type="hidden" name="pickupAccuracy" value="${esc(d.pickupAccuracy || '')}">
        ${recentPlaceChoices('pickup', 'pickup')}
        <button type="button" class="ghost wide" data-action="geo-pickup">${icon('pin')} موقعي الحالي</button>
        ${geoHintHtml()}
        ${pinConfirmation('pickup', 'الركوب')}
        ${savedAddressChoice('dropoff', 'الوجهة')}
        <label for="dropoff-address">رايح فين؟</label>
        <input id="dropoff-address" name="dropoffAddress" required value="${esc(d.dropoffAddress)}" placeholder="الوجهة" autocomplete="street-address">
        <input type="hidden" name="dropoffLat" id="dropoff-lat" value="${esc(d.dropoffLat)}">
        <input type="hidden" name="dropoffLng" id="dropoff-lng" value="${esc(d.dropoffLng)}">
        <input type="hidden" name="dropoffAccuracy" value="${esc(d.dropoffAccuracy || '')}">
        ${recentPlaceChoices('dropoff', 'dropoff')}
        <button type="button" class="ghost wide" data-action="geo-dropoff">${icon('pin')} موقعي للوجهة</button>
        ${geoHintHtml()}
        ${pinConfirmation('dropoff', 'الوجهة')}
        <span class="field-label">هتركب إيه؟</span>
        <div class="vehicle-choice" role="group" aria-label="نوع المركبة">
          ${[['taxi','تاكسي','حتى 4 ركاب'],['private_car','عربية ملاكي','حتى 4 ركاب'],['microbus','ميكروباص','حتى 14 راكبًا'],['motorcycle','موتسيكل','راكب واحد']].map(([value,label,sub]) => `<button type="button" data-vehicle-type="${value}" class="${(d.vehicleType || 'taxi') === value ? 'active' : ''}" aria-pressed="${(d.vehicleType || 'taxi') === value}"><b>${label}</b><small>${sub}</small></button>`).join('')}
        </div>
        <input type="hidden" name="vehicleType" value="${esc(d.vehicleType || 'taxi')}">
        ${isMotorcycle ? '<p class="one-line safety-note">الموتسيكل لنفس النوع فقط: الراكب مع كابتن راجل، والراكبة مع كابتن ست.</p>' : ''}
        <details class="more-details ride-optional ride-advanced" ${rideAdvancedOpen ? 'open' : ''}>
        <summary><span>${isMotorcycle ? 'تفاصيل الراكب المطلوبة للموتسيكل' : 'تفاصيل متقدمة'}<small> · ${esc(rideAdvancedSummary)}</small></span></summary>
        <span class="field-label">مين اللي هيركب؟</span>
        ${state.savedPassengers.length ? `<label for="saved-passenger">راكب محفوظ</label><select id="saved-passenger" name="savedPassengerId"><option value="">اختيار سريع…</option>${state.savedPassengers.map((passenger) => `<option value="${esc(passenger.id)}" ${String(d.savedPassengerId)===String(passenger.id)?'selected':''}>${esc(passenger.name)} · ${esc(passengerRelationshipLabel(passenger.relationship)||'راكب')} · ${esc(passengerGenderLabel(passenger.gender))}</option>`).join('')}</select>` : ''}
        <div class="gender-choice passenger-presets" role="group" aria-label="مين اللي هيركب؟">${passengerPresets.map(([value,label]) => `<button type="button" data-passenger-preset="${value}" class="${d.passengerRelationship===value?'active':''}" aria-pressed="${d.passengerRelationship===value}"><b>${label}</b></button>`).join('')}</div>
        <span class="field-label">نوع الراكب</span>
        <div class="gender-choice" role="group" aria-label="نوع الراكب">${[['male','راكب راجل'],['female','راكبة ست']].map(([value,label]) => `<button type="button" data-passenger-gender="${value}" class="${d.passengerGender===value?'active':''}" aria-pressed="${d.passengerGender===value}"><b>${label}</b></button>`).join('')}</div>
        <input type="hidden" name="passengerGender" value="${esc(d.passengerGender)}"><input type="hidden" name="passengerRelationship" value="${esc(d.passengerRelationship)}">
        <span class="field-label">${d.passengerRelationship === 'other' ? 'بيانات الشخص الآخر' : 'بيانات الراكب الاختيارية'}</span>
        <div class="two-cols"><div><label for="passenger-name">${d.passengerRelationship === 'other' ? 'اسم الشخص اللي هيركب' : 'اسم الراكب <small>(اختياري)</small>'}</label><input id="passenger-name" name="passengerName" value="${esc(d.passengerName)}" maxlength="80"></div>
        <div><label for="passenger-phone">رقم الراكب <small>(اختياري)</small></label><input id="passenger-phone" name="passengerPhone" value="${esc(d.passengerPhone)}" inputmode="tel" maxlength="20"></div></div>
        ${state.user ? `<label class="check-row"><input type="checkbox" name="savePassenger" value="1" ${d.savePassenger?'checked':''}> احفظ الراكب لطلبات جاية <small>(اختياري — لو ما اخترتش، مش هنسألك تاني في الطلب ده)</small></label>` : ''}
        <div class="two-cols">
          <div><label for="passenger-count">عدد الركاب</label>
            <input id="passenger-count" name="passengerCount" type="number" min="1" max="${({ taxi: 4, private_car: 4, microbus: 14, motorcycle: 1 })[d.vehicleType || 'taxi']}" step="1" required value="${esc(displayedPassengerCount)}" inputmode="numeric" ${isMotorcycle ? 'readonly aria-readonly="true"' : '' }></div>
          <div><label for="vehicle-preference">مستوى المركبة</label>
            <select id="vehicle-preference" name="vehiclePreference">
              <option value="standard" ${d.vehiclePreference === 'standard' ? 'selected' : ''}>عادية</option>
              <option value="comfort" ${d.vehiclePreference === 'comfort' ? 'selected' : ''}>مريحة</option>
              <option value="family" ${d.vehiclePreference === 'family' ? 'selected' : ''}>عائلية</option>
            </select></div>
        </div>
        <span class="field-label">محطة أو ملحوظة اختيارية</span>
        <label for="ride-stops">محطة في الطريق <small>(اختياري)</small></label>
        <input id="ride-stops" name="stops" value="${esc(d.stops || '')}" placeholder="مثال: وقفة قصيرة عند…">
        <label for="order-notes">ملحوظة للكابتن <small>(اختياري)</small></label>
        <input id="order-notes" name="notes" value="${esc(d.notes)}" placeholder="علامة مميزة لمكان الركوب">
        </details>`
        : `
        <label for="order-details">${d.type === 'purchase' ? 'اكتب احتياجك' : 'بتبعت إيه؟'}</label>
        <textarea id="order-details" name="details" required placeholder="${d.type === 'purchase' ? 'مثال: علبة لبن وخبز بلدي' : 'مثال: شنطة هدوم، مفتاح، ورق'}">${esc(d.details)}</textarea>
        ${d.type === 'pickup_delivery' ? '<p class="one-line">اكتب الحاجة بوضوح عشان الكابتن يعرف هيستلم إيه. الأجرة أنت بتحددها، ومفيش تسعير بالحجم.</p>' : ''}
        <div class="two-cols">
          <div><label for="order-quantity">الكمية <small>(اختياري)</small></label><input id="order-quantity" name="quantity" value="${esc(d.quantity)}" placeholder="مثال: 2"></div>
          <div><label for="order-notes">ملحوظة <small>(اختياري)</small></label><input id="order-notes" name="notes" value="${esc(d.notes)}" placeholder="${d.type === 'purchase' ? 'بديل مقبول؟' : 'علامة أو تعليمات للاستلام'}"></div>
        </div>`}
      </section>
      <section class="form-card step-panel ${step === 2 ? '' : 'hidden'}" data-step="2">
        ${isRide ? `
        <div class="review-line"><span>${esc(d.pickupAddress || 'مكان الركوب')}</span><b>← ${esc(d.dropoffAddress || 'الوجهة')}</b></div>
        <p class="one-line">${esc(d.passengerCount || 1)} راكب${d.stops ? ` · توقف: ${esc(d.stops)}` : ''}${hasPin(d, 'pickup') && hasPin(d, 'dropoff') ? ` · ${approximateKmText(straightLineKm(d.pickupLat, d.pickupLng, d.dropoffLat, d.dropoffLng))} مستقيمة تقريبية، ليست وقت وصول` : ''}</p>
        ${fareField}`
        : `
        <label for="place-name">${d.type === 'purchase' ? 'هيشتري منين؟' : 'هيستلم منين؟'}</label>
        <input id="place-name" name="placeName" required value="${esc(d.placeName)}" placeholder="اسم المحل أو الشخص">
        ${state.user ? `<label for="place-query">دوّر على المكان</label>
        <div class="inline-form"><input id="place-query" placeholder="الاسم والمنطقة" value="${esc(state.placesQuery)}"><button type="button" class="btn light" data-action="search-places" ${state.placesLoading ? 'disabled aria-busy="true"' : ''}>${state.placesLoading ? 'بندوّر…' : 'دوّر'}</button></div>
        <div id="place-results" aria-live="polite">${state.placesLoading
          ? `<p class="one-line" role="status">بندوّر على «${esc(state.placesQuery)}»…</p>`
          : state.placesMessage ? `<div class="empty-card" role="status"><b>${esc(state.placesMessage)}</b><small>تقدر تكتب العنوان يدويًا تحت وتكمل طلبك.</small></div>`
          : state.places.length ? `<p class="search-result-count" role="status">${state.places.length >= 6 ? 'أول 6 أماكن' : `ظاهر ${state.places.length} مكان`} لـ «${esc(state.placesQuery)}» · مرتبة بترتيب خدمة الخرائط</p>${state.places.map((place, i) => `<button type="button" class="place-result" data-place-index="${i}">${icon('pin')}<span><b>${esc(place.shortName || place.name)}</b><small>${esc(place.name)}${place.distanceKm !== null && place.distanceKm !== undefined ? ` · ${approximateKmText(place.distanceKm)} مستقيمة تقريبية` : ''}</small></span></button>`).join('')}` : ''}${state.placesAttribution ? `<p class="one-line attribution">${esc(state.placesAttribution)}</p>` : ''}</div>` : ''}
        ${savedAddressChoice('pickup', 'مكان الاستلام')}
        <label for="pickup-address">عنوان الاستلام</label>
        <input id="pickup-address" name="pickupAddress" required value="${esc(d.pickupAddress)}" placeholder="الشارع والمنطقة" autocomplete="street-address">
        <input type="hidden" name="pickupLat" id="pickup-lat" value="${esc(d.pickupLat)}">
        <input type="hidden" name="pickupLng" id="pickup-lng" value="${esc(d.pickupLng)}">
        <input type="hidden" name="pickupAccuracy" value="${esc(d.pickupAccuracy || '')}">
        ${recentPlaceChoices('pickup', 'pickup')}
        <button type="button" class="ghost wide" data-action="geo-pickup">${icon('pin')} موقعي للاستلام</button>
        ${geoHintHtml()}
        ${pinConfirmation('pickup', 'الاستلام')}
        ${savedAddressChoice('dropoff', 'مكان التوصيل')}
        <label for="dropoff-address">هيوصّل لفين؟</label>
        <input id="dropoff-address" name="dropoffAddress" required value="${esc(d.dropoffAddress)}" placeholder="عنوان التوصيل" autocomplete="street-address">
        <input type="hidden" name="dropoffLat" id="dropoff-lat" value="${esc(d.dropoffLat)}">
        <input type="hidden" name="dropoffLng" id="dropoff-lng" value="${esc(d.dropoffLng)}">
        <input type="hidden" name="dropoffAccuracy" value="${esc(d.dropoffAccuracy || '')}">
        ${recentPlaceChoices('dropoff', 'dropoff')}
        <button type="button" class="ghost wide" data-action="geo-dropoff">${icon('pin')} موقعي للتوصيل</button>
        ${geoHintHtml()}
        ${pinConfirmation('dropoff', 'التوصيل')}
        <span class="field-label">مين هيستلم؟</span>
        <p class="one-line">الاسم والرقم اختياريين مع بعض؛ لو كتبت واحد كمّل التاني. الكابتن المختار بس هيشوفهم بعد ما تختاره، ومش بيظهروا للكباتن قبل الاختيار.</p>
        <div class="two-cols"><div><label for="recipient-name">اسم المستلم <small>(اختياري)</small></label><input id="recipient-name" name="recipientName" value="${esc(d.recipientName)}" maxlength="80" autocomplete="off"></div>
        <div><label for="recipient-phone">رقم المستلم <small>(اختياري)</small></label><input id="recipient-phone" name="recipientPhone" value="${esc(d.recipientPhone)}" inputmode="tel" maxlength="20" placeholder="01xxxxxxxxx" autocomplete="off"></div></div>`}
      </section>
      <section class="form-card step-panel ${step === 3 ? '' : 'hidden'}" data-step="3">
        ${isRide ? `
        <div class="step-group"><h2 class="step-group-title"><span>1</span> الملخص</h2>${reviewSummary(d)}</div>
        <div class="step-group"><h2 class="step-group-title"><span>2</span> الأجرة</h2>
        <div class="total-box"><span>الأجرة المعروضة</span><b id="order-total">${egp(fare)}</b></div>
        <div class="assure">${icon('shield')}<span>دي أجرتك المعروضة للكباتن، مش نهائية: الأجرة بتثبت بس لما تختار عرض. أول 3 طلبات مكتملة من غير رسوم تطبيق.</span></div>
        <p class="one-line">راجع رقم لوحة السيارة واسم الكابتن قبل الركوب.</p></div>
        <div class="step-group"><h2 class="step-group-title"><span>3</span> مين ينفّذ</h2>
        ${captainPreferenceChoice(d)}
        ${phoneField}</div>`
        : `
        <div class="step-group"><h2 class="step-group-title"><span>1</span> المبلغ</h2>
        ${isPurchase ? `<label for="purchase-estimate">حد مبلغ المشتريات <small>(ج.م)</small></label>
        <input id="purchase-estimate" name="purchaseEstimate" type="number" min="0" max="1000000" step="0.01" required value="${esc(d.purchaseEstimate)}" placeholder="مثال: 200" inputmode="decimal" aria-describedby="purchase-estimate-hint">
        <p class="one-line" id="purchase-estimate-hint">ده أعلى مبلغ للكابتن يشتري بيه من غير موافقتك. لو لقى السعر أعلى أو الحاجة مش موجودة، لازم يوافقك قبل ما يشتري أو يجيب بديل. السعر والتوفر مش مضمونين. لو مفيش مبلغ شراء اكتب 0 بنفسك.</p>` : '<input type="hidden" name="purchaseEstimate" value="0"><p class="one-line">وصّل حاجة أجرته بس؛ الكابتن بيستلم الشحنة ويوصّلها من غير قيمة أو فاتورة.</p>'}
        ${fareField}
        <div class="total-box"><span>${isPurchase ? 'أعلى إجمالي من غير موافقة جديدة' : 'أجرة التوصيل'}</span><b id="order-total">${isPurchase ? (hasPurchaseEstimate ? egp(purchase + fare) : 'لسه ناقص حد المشتريات') : egp(fare)}</b></div>
        <p class="one-line" id="total-note">${isPurchase ? (hasPurchaseEstimate ? 'حد المشتريات + أجرة الكابتن. السعر الفعلي ممكن يقل، وأي زيادة محتاجة موافقتك قبل الشراء.' : 'الإجمالي هيظهر بعد ما تكتب حد المشتريات.') : 'الإجمالي أجرة التوصيل فقط.'}</p>
        <div class="assure">${icon('shield')}<span>أول 3 من غير رسوم تطبيق. بعدها: تحت 200 صفر، 200–300 خمسة، فوق 300 نسبة 2.5٪.</span></div></div>
        <div class="step-group"><h2 class="step-group-title"><span>2</span> مين ينفّذ</h2>
        ${captainPreferenceChoice(d)}
        ${phoneField}</div>
        <div class="step-group"><h2 class="step-group-title"><span>3</span> الملخص</h2>
        ${reviewSummary(d)}
        <details class="more-details"><summary>الوقت اللي تتمنى الطلب يخلص فيه (اختياري)</summary>
          <label for="promised-minutes">خلال كام دقيقة؟ <small>(اختياري)</small></label>
          <input id="promised-minutes" name="promisedMinutes" type="number" min="1" max="10080" step="1" value="${esc(d.promisedMinutes)}" inputmode="numeric" aria-describedby="promised-minutes-hint">
          <p class="one-line" id="promised-minutes-hint">ده وقت تتمناه، مش وقت وصول مضمون ولا وعد من الكابتن. الكابتن هيشوفه قبل ما يقبل.</p>
        </details></div>`}
      </section>
      <div class="sticky-actions">
        ${step === 3 ? `<div class="sticky-total"><small>${isRide ? 'الأجرة المعروضة' : isPurchase ? 'أعلى إجمالي من غير موافقة جديدة' : 'أجرة التوصيل'}</small><b id="sticky-total">${isPurchase ? (hasPurchaseEstimate ? egp(purchase + fare) : 'لسه ناقص حد المشتريات') : egp(fare)}</b></div>` : ''}
        ${step > 1 ? '<button type="button" class="btn light" data-action="create-prev">رجوع</button>' : ''}
        ${step < 3 ? `<button type="button" class="btn grow" data-action="create-next">${isRide ? (step === 1 ? 'كمّل للأجرة' : 'راجع وابعت') : 'كمّل'}</button>`
          : `<button class="btn grow" type="submit">${state.user ? 'ابعت للكباتن' : 'سجّل وابعت'}</button>`}
      </div>
    </form>
  </section>`;
}
function syncDraftFromForm() {
  const form = document.getElementById('order-form');
  if (!form) return;
  state.draft = { ...state.draft, ...formData(form) };
  // FormData omits an unchecked checkbox; without this explicit sync an
  // old checked value would resurrect after any re-render (vehicle or
  // passenger change), silently changing what the customer chose.
  const savePassenger = form.querySelector('[name="savePassenger"]');
  if (savePassenger) state.draft.savePassenger = savePassenger.checked ? '1' : '';
  delete state.draft.customerName; delete state.draft.customerPhone; delete state.draft.customerGender;
  for (const prefix of ['pickup', 'dropoff']) {
    const checkbox = form.querySelector(`#${prefix}-pin-confirmed`);
    if (checkbox) state.draft[`${prefix}PinConfirmed`] = checkbox.checked ? 'true' : '';
  }
  saveDraft();
}
const normalizeFormDigits = (value) => String(value ?? '')
  .replace(/[\u0660-\u0669]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
  .replace(/[\u06f0-\u06f9]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
  .replace(/\u066b/g, '.').replace(/\u066c/g, '');
// Phone, code and numeric/amount fields all accept Arabic-Indic digits
// (and the Arabic decimal/thousands separators) from Egyptian keyboards.
const isNumericFormField = (field) => field.inputMode === 'tel'
  || field.inputMode === 'decimal' || field.inputMode === 'numeric'
  || field.type === 'number' || field.name === 'code'
  || /phone/i.test(field.name || '');
function fieldLabelText(field) {
  const label = field.labels?.[0];
  if (label) {
    const clone = label.cloneNode(true);
    clone.querySelectorAll('input,select,textarea,button,small').forEach((node) => node.remove());
    const text = clone.textContent.replace(/\s+/g, ' ').trim().replace(/[:：]$/, '');
    if (text) return text;
  }
  return String(field.getAttribute?.('aria-label') || field.placeholder || 'الحقل').trim();
}
function fieldValidationMessage(field) {
  const label = fieldLabelText(field);
  const validity = field.validity || {};
  if (validity.valueMissing) {
    if (field.tagName === 'SELECT') return `اختر ${label} عشان نكمل.`;
    if (field.type === 'file') return `اختر ${label} عشان نكمل.`;
    if (field.type === 'checkbox' || field.type === 'radio') return `اختر ${label} عشان نكمل.`;
    // Labels that already start with the verb («اكتب احتياجك») must not
    // double it into «اكتب اكتب احتياجك».
    return /^(اكتب|اختر)\s/.test(label) ? `${label} عشان نكمل.` : `اكتب ${label} عشان نكمل.`;
  }
  if (validity.badInput || (validity.typeMismatch && field.type === 'number')) {
    return `اكتب ${label} بالأرقام من غير حروف.`;
  }
  if (validity.patternMismatch) {
    if (field.name === 'code') return 'اكتب الكود 4 أرقام.';
    return `راجع صيغة ${label} واكتبها زي المثال.`;
  }
  if (validity.rangeUnderflow) return `${label} ما تقلش عن ${field.min}.`;
  if (validity.rangeOverflow) return `${label} ما تزيدش عن ${field.max}.`;
  if (validity.tooShort) return `${label} لازم ${field.minLength} أحرف على الأقل.`;
  if (validity.tooLong) return `${label} لازم ${field.maxLength} حرف بالكتير.`;
  if (validity.stepMismatch) return `اكتب ${label} بقيمة صحيحة من غير كسور زيادة.`;
  if (validity.typeMismatch) return `راجع صيغة ${label}.`;
  return `راجع ${label}.`;
}
function clearFieldError(field) {
  field.classList.remove('field-invalid');
  field.removeAttribute('aria-invalid');
  const errorId = field.dataset.errorId;
  if (errorId) {
    const describedBy = String(field.getAttribute('aria-describedby') || '')
      .split(/\s+/).filter((id) => id && id !== errorId);
    if (describedBy.length) field.setAttribute('aria-describedby', describedBy.join(' '));
    else field.removeAttribute('aria-describedby');
    delete field.dataset.errorId;
  }
  const next = field.nextElementSibling;
  if (next && next.classList && next.classList.contains('field-error')) next.remove();
}
let fieldErrorSequence = 0;
function showFieldError(field, message, options = {}) {
  const details = field.closest?.('details');
  if (details && !details.open) {
    details.open = true;
    if (details.classList.contains('ride-advanced')) state.rideAdvancedOpen = true;
  }
  clearFieldError(field);
  field.classList.add('field-invalid');
  field.setAttribute('aria-invalid', 'true');
  const note = document.createElement('small');
  fieldErrorSequence += 1;
  note.id = `error-${field.id || field.name || 'field'}-${fieldErrorSequence}`;
  field.dataset.errorId = note.id;
  const describedBy = String(field.getAttribute('aria-describedby') || '')
    .split(/\s+/).filter(Boolean);
  field.setAttribute('aria-describedby', [...describedBy, note.id].join(' '));
  note.className = 'field-error';
  note.setAttribute('role', 'alert');
  note.textContent = message;
  field.insertAdjacentElement('afterend', note);
  if (options.focus !== false) field.focus();
  return note;
}
function showFormError(form, error) {
  if (!form?.querySelector) return false;
  const message = friendlyErrorMessage(error);
  const code = String(error?.code || '');
  const fieldByName = (...names) => names
    .map((name) => form.querySelector(`[name="${name}"]`))
    .find((field) => field && field.type !== 'hidden');
  let field = null;
  if (code.startsWith('delivery_code_')) field = fieldByName('code');
  else if (/نفس المكان/.test(message)) field = fieldByName('dropoffAddress');
  else if (/رقم المستلم/.test(message)) field = fieldByName('recipientPhone');
  else if (/اسم المستلم/.test(message)) field = fieldByName('recipientName');
  else if (/رقم هاتف|رقم الهاتف|رقم التليفون/.test(message)) field = fieldByName('phone', 'customerPhone', 'passengerPhone', 'recipientPhone');
  else if (/صورة الفاتورة/.test(message)) field = fieldByName('invoice');
  else if (code.startsWith('captain_document_') || code === 'invalid_document_image' || /صورة المستند|المستند ده مرفوع/.test(message)) field = form.querySelector('input[type="file"].field-invalid') || form.querySelector('input[type="file"]');
  else if (/ملاحظة للمدير/.test(message)) field = fieldByName('managerNote');
  else if (/نسبة/.test(message)) field = fieldByName('percent');
  else if (/مرجع/.test(message)) field = fieldByName('paymentReference', 'reversesReference');
  else if (/حذف حسابي|تأكيد الحذف/.test(message)) field = fieldByName('confirmation');
  else if (/الكوبون|كود الكوبون/.test(message)) field = fieldByName('code');
  else if (/الأجرة|أجرة/.test(message)) field = fieldByName('fare', 'proposedFare');
  else if (/المبلغ|مبلغ/.test(message)) field = fieldByName('amount', 'actualPurchaseAmount');
  else if (/اسم الراكب/.test(message)) field = fieldByName('passengerName', 'name');
  else if (/هاتف الراكب|رقم الراكب/.test(message)) field = fieldByName('passengerPhone', 'phone');
  else if (/اسمًا واضحًا للعنوان/.test(message)) field = fieldByName('label');
  else if (/اسم المكان/.test(message)) field = fieldByName('placeName');
  else if (/عنوان الاستلام|مكان الركوب/.test(message)) field = fieldByName('pickupAddress');
  else if (/عنوان التسليم|الوجهة مطلوبة/.test(message)) field = fieldByName('dropoffAddress');
  else if (/العنوان كاملًا|اكتب العنوان/.test(message)) field = fieldByName('address', 'dropoffAddress', 'label');
  else if (/تفاصيل الغرض/.test(message)) field = fieldByName('details');
  else if (/حد مبلغ المشتريات/.test(message)) field = fieldByName('purchaseEstimate', 'purchaseLimit');
  else if (/الكمية/.test(message)) field = fieldByName('quantity');
  else if (/دقائق صحيحة|الوقت اللي تتمنى/.test(message)) field = fieldByName('promisedMinutes');
  else if (/عدد الركاب|الموتسيكل لراكب/.test(message)) field = fieldByName('passengerCount');
  else if (/نوع المركبة|وسيلة نقل/.test(message)) field = fieldByName('vehicleType');
  else if (/رقم اللوحة/.test(message)) field = fieldByName('vehiclePlate');
  else if (/البريد الإلكتروني/.test(message)) field = fieldByName('email');
  else if (/كلمة المرور/.test(message)) field = fieldByName('password');
  else if (/اسمك|الاسم بالكامل/.test(message)) field = fieldByName('name', 'customerName');
  else if (/محطات التوقف/.test(message)) field = fieldByName('stops');
  else if (/ملحوظة العنوان|الملاحظات/.test(message)) field = fieldByName('notes');
  else if (/بديل/.test(message)) field = fieldByName('substituteText');
  else if (/سبب/.test(message)) field = fieldByName('reason');
  if (field) {
    showFieldError(field, `${message} ${failureOutcomeNote(error)}`);
    return true;
  }
  let summary = form.querySelector(':scope > .form-error-summary');
  if (!summary) {
    summary = document.createElement('div');
    summary.className = 'form-error-summary';
    summary.setAttribute('role', 'alert');
    summary.setAttribute('tabindex', '-1');
    form.prepend(summary);
  }
  summary.textContent = `${message} ${failureOutcomeNote(error)} اللي كتبته لسه موجود ومش هيتمسح.`;
  summary.focus();
  return true;
}
const FORM_DRAFT_STATE_BACKED = new Set([
  'order-form', 'support-new-form', 'support-message-form',
  'accounting-adjustment-form', 'home-search', 'location-form',
]);
function formDraftIdentity(form) {
  return form.id || `${form.className}:${form.dataset.id || form.dataset.order || form.dataset.user || ''}`;
}
function fieldDraftIdentity(field) {
  if (field.id) return `#${field.id}`;
  if (field.type === 'radio' || field.type === 'checkbox') return `${field.name}=${field.value}`;
  const sameName = [...field.form.querySelectorAll(`[name="${field.name}"]`)];
  return `${field.name}[${sameName.indexOf(field)}]`;
}
function canRememberUnsavedField(field) {
  const form = field?.form;
  if (!form || FORM_DRAFT_STATE_BACKED.has(form.id)) return false;
  if (!field.name && !field.id) return false;
  if (['file', 'password', 'hidden', 'submit', 'button', 'reset'].includes(field.type)) return false;
  if (['confirmation', 'documentReference'].includes(field.name)) return false;
  return true;
}
function unsavedFieldKey(field) {
  return [state.user?.id || 'guest', state.user?.role || 'guest', state.view,
    formDraftIdentity(field.form), fieldDraftIdentity(field)].join('|');
}
function rememberUnsavedField(field) {
  if (!canRememberUnsavedField(field)) return;
  unsavedFormValues.set(unsavedFieldKey(field), {
    checked: Boolean(field.checked),
    value: String(field.value ?? ''),
  });
}
function captureUnsavedForm(form) {
  form?.querySelectorAll?.('input,select,textarea').forEach(rememberUnsavedField);
}
function forgetUnsavedForm(form) {
  if (!form) return;
  const identity = formDraftIdentity(form);
  for (const key of [...unsavedFormValues.keys()]) {
    if (key.split('|')[3] === identity) unsavedFormValues.delete(key);
  }
}
function fieldErrorToast(id, message) {
  const field = document.getElementById(id);
  if (field) showFieldError(field, message);
  else toast(message);
}
function restoreUnsavedFormValues() {
  document.querySelectorAll('form').forEach((form) => {
    form.querySelectorAll('input,select,textarea').forEach((field) => {
      if (!canRememberUnsavedField(field)) return;
      const saved = unsavedFormValues.get(unsavedFieldKey(field));
      if (!saved) return;
      if (field.type === 'radio' || field.type === 'checkbox') field.checked = saved.checked;
      else if (field.tagName !== 'SELECT'
        || [...field.options].some((option) => option.value === saved.value)) {
        field.value = saved.value;
      }
    });
  });
}
function validateStep(step) {
  syncDraftFromForm();
  if (step === 3 && state.draft.type === 'purchase' && String(state.draft.purchaseEstimate ?? '').trim() === '') {
    const field = document.getElementById('purchase-estimate');
    if (field) showFieldError(field, 'اكتب حد مبلغ المشتريات، أو 0 بنفسك لو مفيش مبلغ شراء.');
    return false;
  }
  const fields = [...document.querySelectorAll(`[data-step="${step}"] [required]`)];
  const invalid = fields.find((field) => !field.checkValidity());
  if (invalid) {
    showFieldError(invalid, fieldValidationMessage(invalid));
    return false;
  }
  if ((step === 2 && state.draft.type === 'pickup_delivery')
      || (step === 1 && state.draft.type === 'ride')) {
    const fold = (value) => normalizeFormDigits(value).normalize('NFKD').toLowerCase()
      .replace(/[\u064b-\u065f\u0670\u0640]/g, '')
      .replace(/[إأآٱ]/g, 'ا').replace(/ؤ/g, 'و').replace(/[ئى]/g, 'ي').replace(/ة/g, 'ه')
      .replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\s+/g, ' ').trim();
    const pickupText = fold(state.draft.pickupAddress);
    if (pickupText && pickupText === fold(state.draft.dropoffAddress)) {
      const field = document.getElementById('dropoff-address');
      if (field) showFieldError(field, state.draft.type === 'ride'
        ? 'الركوب والوجهة نفس المكان. راجع العنوانين.'
        : 'الاستلام والتسليم نفس المكان. راجع العنوانين.');
      return false;
    }
    const recipientName = state.draft.type === 'pickup_delivery'
      ? String(state.draft.recipientName || '').trim() : '';
    const recipientPhone = state.draft.type === 'pickup_delivery'
      ? normalizeFormDigits(state.draft.recipientPhone || '').replace(/[\s\-().]/g, '') : '';
    if (recipientName && !recipientPhone) {
      const field = document.getElementById('recipient-phone');
      if (field) showFieldError(field, 'اكتب رقم المستلم أو امسح اسم المستلم.');
      return false;
    }
    if (recipientPhone && !recipientName) {
      const field = document.getElementById('recipient-name');
      if (field) showFieldError(field, 'اكتب اسم المستلم أو امسح رقم المستلم.');
      return false;
    }
    const localPhone = /^\+20\d{10}$/.test(recipientPhone) ? `0${recipientPhone.slice(3)}`
      : /^0020\d{10}$/.test(recipientPhone) ? `0${recipientPhone.slice(4)}`
      : /^20\d{10}$/.test(recipientPhone) ? `0${recipientPhone.slice(2)}`
      : /^1[0125]\d{8}$/.test(recipientPhone) ? `0${recipientPhone}` : recipientPhone;
    if (recipientPhone && !/^01[0125]\d{8}$/.test(localPhone)) {
      const field = document.getElementById('recipient-phone');
      if (field) showFieldError(field, 'رقم المستلم لازم 11 رقم ويبدأ بـ01، أو 10 أرقام من غير الصفر.');
      return false;
    }
  }
  const pinStep = state.draft.type === 'ride' ? 1 : 2;
  if (step === pinStep) {
    for (const [prefix, label] of [['pickup', state.draft.type === 'ride' ? 'الركوب' : 'الاستلام'], ['dropoff', state.draft.type === 'ride' ? 'الوجهة' : 'التوصيل']]) {
      if (hasPin(state.draft, prefix) && !pinIsConfirmed(state.draft, prefix)) {
        const pinField = document.getElementById(`${prefix}-pin-confirmed`);
        if (pinField) showFieldError(pinField, `أكّد دبوس ${label} أو عدّل العنوان يدويًا.`);
        else toast(`أكّد دبوس ${label} أو عدّل العنوان يدويًا`);
        return false;
      }
    }
  }
  if (step === 1 && state.draft.type === 'ride' && state.draft.vehicleType === 'motorcycle' && !state.draft.passengerGender) {
    state.rideAdvancedOpen = true;
    const advanced = document.querySelector('.ride-advanced');
    if (advanced) advanced.open = true;
    toast('مين اللي هيركب؟ اختر راجل أو ست');
    document.querySelector('[data-passenger-gender="male"]')?.focus();
    return false;
  }
  if ((step === 3 || (step === 2 && state.draft.type === 'ride')) && Number(state.draft.proposedFare) < 30) {
    const fareField = document.getElementById('proposed-fare');
    if (fareField) showFieldError(fareField, 'أقل أجرة للكابتن 30 ج.');
    else toast('أقل أجرة للكابتن 30 ج');
    return false;
  }
  return true;
}

function stageStepper(order) {
  const stages = order.type === 'ride' ? ['العروض', 'الكابتن', 'الركوب', 'المشوار', 'الوصول'] : ['العروض', 'الكابتن', 'الاستلام', 'في الطريق', 'التسليم'];
  const index = {
    published: 0, offers_available: 0, negotiating: 0, awaiting_customer_approval: 0,
    captain_selected: 1, en_route_pickup: 2, arrived_pickup: 2, awaiting_price_approval: 2,
    purchased_or_received: 3, en_route_customer: 3, delivered: 4, completed: 4,
  }[order.status];
  if (index === undefined) return '';
  return `<ol class="stepper" aria-label="مرحلة الطلب: ${stages[index]}">${stages.map((label, i) => `
    <li class="${i < index ? 'done' : i === index ? 'current' : ''}" ${i === index ? 'aria-current="step"' : ''}><span aria-hidden="true">${i < index ? icon('check') : ''}</span><small>${label}</small></li>`).join('')}</ol>`;
}


function activityRankCard(person = state.user, compact = false) {
  const rank = person?.activityRank;
  if (!rank) return '';
  const next = rank.nextLevel
    ? `باقي ${rank.ordersToNextLevel} طلب مكتمل لمستوى «${esc(rank.nextLevel.label)}»`
    : 'وصلت لأعلى مستوى نشاط';
  return `<section class="activity-rank ${compact ? 'compact' : ''}" aria-label="مستوى النشاط">
    <div class="activity-rank-head"><span>${icon('star')} مستوى النشاط</span><b>${esc(rank.label)}</b>
    ${rank.activityBadge ? `<span class="trust-chip">${esc(rank.activityBadge.label)}</span>` : ''}</div>
    <div class="activity-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.max(0, Math.min(100, Number(rank.progressPercent) || 0))}" aria-label="تقدم مستوى النشاط"><span style="width:${Math.max(0, Math.min(100, Number(rank.progressPercent) || 0))}%"></span></div>
    <p>${rank.completedOrders} طلب مكتمل · ${next}. المستوى محفوظ ولا يُشترى، ولا يؤثر في الأجرة أو الرسوم أو الأولوية أو الثقة.</p>
  </section>`;
}

const RATING_DISPLAY_MIN_COUNT = 3;
function ratingSummaryText(stats = {}, emptyText = 'لسه مفيش تقييمات ظاهرة') {
  const count = Number(stats?.ratingsCount || 0);
  if (!count) return emptyText;
  if (count < RATING_DISPLAY_MIN_COUNT || stats.averageRating === null || stats.averageRating === undefined) {
    return `${count} ${count === 1 ? 'تقييم ظاهر' : 'تقييمات ظاهرة'}، والمتوسط يظهر بعد ${RATING_DISPLAY_MIN_COUNT} تقييمات`;
  }
  return `تقييم ${Number(stats.averageRating).toFixed(1)} من 5 (${count} تقييم)`;
}
function trustSummary(person, title = 'الثقة') {
  const trust = person?.trust;
  if (!trust) return '';
  const score = trust.score === null || trust.score === undefined ? 'جديد' : `${trust.score}/100`;
  const badges = (trust.badges || []).slice(0, 4)
    .map((b) => `<span class="trust-chip ${b.key === 'probation' ? 'bad' : ''}" title="${esc(b.detail || '')}">${esc(b.label)}</span>`).join('');
  const factors = (trust.factors || [])
    .map((f) => `<li><b>${esc(f.label)}</b><span>${esc(f.detail)}</span></li>`).join('');
  const probation = trust.probation?.active
    ? `<p class="trust-probation">تحت المتابعة${trust.probation.until ? ` حتى ${esc(formatDateOnly(trust.probation.until))}` : ''}${trust.probation.restriction === 'limited_value' ? ` · حد المشتريات ${egp(trust.probation.limitedPurchaseEgp || 500)}` : trust.probation.restriction === 'orders_paused' ? ' · الطلبات موقوفة مؤقتًا' : ''}</p>` : '';
  return `<div class="trust-panel trust-${esc(trust.level || 'new')}">
    <div class="trust-head"><span>${esc(title)}</span><b>${esc(score)}</b><span class="trust-level">${esc(trust.label || '')}</span></div>
    ${badges ? `<div class="trust-chips">${badges}</div>` : ''}
    ${probation}
    <details class="trust-details"><summary>إزاي اتحسبت؟</summary>
      <p>${esc(trust.explanation || 'الثقة من طلبات حقيقية فقط، وشراء النقاط لا يرفعها.')}</p>
      <ul>${factors}</ul>
    </details>
  </div>`;
}
function trustIncidentTypeLabel(type) {
  return { theft: 'سرقة', fraud: 'احتيال', safety: 'سلامة', damage: 'تلف', delay: 'تأخير', no_show: 'عدم حضور', abuse: 'تعامل مسيء', payment: 'دفع/سعر', quality: 'جودة', other: 'أخرى', dispute: 'نزاع طلب', general: 'عام', price: 'سعر', behavior: 'تعامل' }[type] || 'شكوى';
}
function trustSeverityLabel(severity) {
  return { minor: 'بسيطة', low: 'بسيطة', medium: 'متوسطة', serious: 'خطيرة', high: 'خطيرة', critical: 'خطيرة جدًا' }[severity] || 'خطورة غير معروفة';
}
function trustStatusLabel(status) {
  return { reported: 'مبلغ عنها', under_review: 'قيد المراجعة', proven: 'مثبتة', rejected: 'مرفوضة', resolved: 'اتحلت' }[status] || 'بنتأكد من الحالة';
}

function trustRestrictionLabel(restriction) {
  return { monitoring: 'متابعة فقط', limited_value: 'حد لقيمة المشتريات', orders_paused: 'إيقاف طلبات مؤقت' }[restriction] || 'قيد متابعة';
}
function pointPurchaseStatusLabel(status) {
  return { pending: 'مستني التأكيد', confirmed: 'مؤكد', rejected: 'مرفوض', disputed: 'في نزاع', refunded: 'اتسترد', expired: 'انتهى' }[status] || 'بنتأكد من الحالة';
}
function offerExpiryLabel(offer) {
  if (offerExpired(offer)) return 'انتهى العرض';
  if (!offer.expiresAt) return '';
  const remainingMs = new Date(offer.expiresAt).getTime() - Date.now();
  if (!Number.isFinite(remainingMs)) return '';
  if (remainingMs < 60000) return 'العرض صالح أقل من دقيقة';
  const minutes = Math.ceil(remainingMs / 60000);
  return `العرض صالح ${minutes} ${minutes === 1 ? 'دقيقة' : minutes === 2 ? 'دقيقتين' : 'دقائق'}`;
}
const OFFER_VEHICLE_LABELS = {
  taxi: 'تاكسي', private_car: 'عربية ملاكي',
  microbus: 'ميكروباص', motorcycle: 'موتسيكل',
};
function offerVehicleLabel(offer) {
  return OFFER_VEHICLE_LABELS[offer.captain?.vehicleType] || 'مركبة غير ظاهرة';
}
function offerCustomerTotal(order, offer) {
  const purchaseLimit = Number(offer.customerPurchaseLimit
    ?? (order.type === 'purchase'
      ? (order.authorizedPurchaseLimit ?? order.purchaseLimit ?? order.purchaseEstimate ?? 0)
      : 0));
  const total = Number(offer.customerTotalBeforeFareCredit
    ?? (purchaseLimit + Number(offer.fare || 0)));
  return { purchaseLimit, total };
}
function offerCard(order, offer) {
  // One unified field set on every card, in arrival order: identity,
  // vehicle, rating/completed, public trust, fare, delta, clear total,
  // expiry, then the same two actions. No ranking/activity badge and
  // no captain fee/net or negotiation-point signal reaches the customer.
  const stats = offer.captain?.stats || {};
  const delta = Number(offer.fare) - Number(order.proposedFare);
  const expired = offerExpired(offer);
  const busy = state.offerSelectionBusyOrderId === order.id;
  const expiry = offerExpiryLabel(offer) || 'مدة العرض غير ظاهرة';
  const rating = ratingSummaryText(stats, 'جديد من غير تقييم');
  const vehicle = offerVehicleLabel(offer);
  const { purchaseLimit, total } = offerCustomerTotal(order, offer);
  const totalLabel = order.type === 'purchase'
    ? 'أعلى إجمالي قبل موافقة جديدة'
    : 'إجمالي الأجرة';
  const feeText = offer.customerFeeFreeApplied
    ? 'أول 3 طلبات من غير رسوم تطبيق'
    : `رسوم تطبيق ${egp(offer.customerFee || 0)}`;
  const totalBreakdown = order.type === 'purchase'
    ? `حد المشتريات ${egp(purchaseLimit)} + أجرة الكابتن ${egp(offer.fare)} + ${feeText}`
    : `أجرة الكابتن ${egp(offer.fare)} + ${feeText}`;
  const captainId = offer.captainId || offer.captain?.id || '';
  return `<article class="offer-card ${expired ? 'expired' : ''}" aria-label="عرض ${esc(offer.captain?.name || 'كابتن')}، ${esc(vehicle)}، التقييم ${esc(rating)}، الأجرة ${esc(egp(offer.fare))}، ${esc(totalLabel)} ${esc(egp(total))}، ${esc(expiry)}">
    <div class="captain-line">${captainId ? `<button type="button" class="captain-open" data-action="captain-profile-open" data-id="${esc(captainId)}" aria-label="شوف ملف الكابتن ${esc(offer.captain?.name || 'كابتن')}">
      ${captainAvatarHtml(offer.captain, offer.captain?.name)}
      <span class="captain-open-text"><b>${esc(offer.captain?.name || 'كابتن')}</b>
      <small>${esc(rating)} · ${stats.completedOrders || 0} طلب خلص · ${esc(vehicle)}</small>
      <small class="captain-open-hint">دوس عشان تشوف ملفه وتقييماته</small></span>${icon('chevron')}</button>`
    : `${captainAvatarHtml(offer.captain, offer.captain?.name)}
      <div><b>${esc(offer.captain?.name || 'كابتن')}</b>
      <small>${esc(rating)} · ${stats.completedOrders || 0} طلب خلص · ${esc(vehicle)}</small></div>`}</div>
    ${trustSummary(offer.captain, 'ثقة الكابتن')}
    <div class="offer-money"><div><small>${offer.kind === 'accept' ? 'قبل أجرتك' : 'عرض الكابتن'}</small><b>${egp(offer.fare)}</b></div>
      <span class="${delta > 0 ? 'delta up' : delta < 0 ? 'delta down' : 'delta'}">${delta === 0 ? 'نفس أجرتك' : `فرق ${egp(Math.abs(delta))} ${delta > 0 ? 'أعلى' : 'أقل'}`}</span></div>
    <div class="offer-total"><span>${totalLabel}</span><b>${egp(total)}</b><small>${totalBreakdown}. قبل أي رصيد كوبون يطبق عند الإكمال.</small></div>
    <p class="offer-expiry" role="status">${icon('clock')}<span>${esc(expiry)}</span></p>
    <div class="actions"><button class="btn grow" data-action="accept-offer" data-order="${esc(order.id)}" data-offer="${esc(offer.id)}" ${expired || busy ? 'disabled' : ''} ${busy ? 'aria-busy="true"' : ''}>${expired ? 'انتهى العرض' : busy ? 'بنختار…' : 'اختار الكابتن'}</button>
    <button class="btn danger" data-action="reject-offer" data-order="${esc(order.id)}" data-offer="${esc(offer.id)}" ${expired || busy ? 'disabled' : ''}>ارفض</button></div>
  </article>`;
}
function ownOfferStateHtml(order) {
  // The captain sees the same expiry truth as the customer for their own
  // latest offer. A pending offer replaces the send box (no duplicate);
  // a rejected/expired offer is announced and NEVER resent automatically
  // — the manual box below is the captain's own explicit decision.
  const own = [...(order.offers || [])]
    .filter((offer) => offer.captainId === state.user?.id)
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
      || String(b.id).localeCompare(String(a.id)))[0];
  if (!own) return { html: '', pending: false };
  if (own.status === 'pending' && !offerExpired(own)) {
    return {
      pending: true,
      html: `<div class="notice-card compact own-offer-state" role="status"><b>عرضك مستني اختيار العميل</b><p>أجرتك ${egp(own.fare)} · ${esc(offerExpiryLabel(own) || 'مدة العرض غير ظاهرة')}. مش محتاج تبعت عرض تاني على نفس الطلب.</p></div>`,
    };
  }
  if (own.status === 'rejected') {
    return {
      pending: false,
      html: `<div class="notice-card compact own-offer-state" role="status"><b>العميل رفض عرضك اللي فات</b><p>كان بأجرة ${egp(own.fare)}. ما اتبعتش عرض جديد تلقائيًا؛ لو عايز تعرض تاني ابعته بنفسك من تحت.</p></div>`,
    };
  }
  if (own.status === 'expired' || offerExpired(own)) {
    return {
      pending: false,
      html: `<div class="notice-card compact own-offer-state" role="status"><b>عرضك اللي فات انتهى</b><p>كان بأجرة ${egp(own.fare)}. ما اتبعتش عرض جديد تلقائيًا؛ لو الطلب لسه مفتوح وعايز تعرض تاني ابعته بنفسك من تحت.</p></div>`,
    };
  }
  return { html: '', pending: false };
}

// Cancellation/dispute (Instinct inspection): reason first, the money
// effect is stated before confirming, one submission at a time, and the
// dispute state is shown without any time or outcome promise.
const CANCELLATION_REASON_CHIPS = {
  customer: [['changed_mind','غيّرت رأيي'],['wrong_details','العنوان أو التفاصيل غلط'],['captain_delay','الكابتن اتأخر'],['captain_unavailable','الكابتن مش متاح'],['safety','سبب سلامة'],['other','سبب تاني']],
  captain: [['captain_unavailable','مش هقدر أكمل'],['customer_unavailable','العميل مش متاح أو مش بيرد'],['wrong_details','العنوان أو التفاصيل غلط'],['safety','سبب سلامة'],['other','سبب تاني']],
};
function cancellationMoneyEffect(order) {
  if (!order.captain) return 'لسه مفيش كابتن اتختار: مفيش أجرة هتتدفع، ومفيش رسوم منصة على طلب ما كملش، ومفيش مبلغ إلغاء.';
  if (order.status === 'awaiting_price_approval') return 'الكابتن مستني موافقتك قبل الشراء: الإلغاء مش هيضيف رسوم منصة ولا مبلغ إلغاء. لو في خلاف، افتح نزاع بدل الإلغاء.';
  if (order.type === 'purchase' && order.priceApprovalStatus === 'approved') return 'لو الكابتن اشترى فعلًا بموافقتك، الإلغاء هنا مش بيسوّي تمن الشراء ولا بيعد بتعويض؛ افتح نزاع أو كلّم خدمة العملاء عشان السجلات تتراجع. مفيش رسوم منصة أو مبلغ إلغاء تلقائي على طلب ما كملش.';
  return 'مفيش أجرة هتتدفع، ومفيش رسوم منصة على طلب ما كملش، ومفيش مبلغ إلغاء. هنبلغ الطرف التاني بالسبب.';
}
function cancelPanel(order) {
  if (state.cancelPanelOrderId !== order.id) return '';
  const chips = CANCELLATION_REASON_CHIPS[state.user?.role === 'captain' ? 'captain' : 'customer'];
  const ready = state.cancelReason.trim().length >= 3 && !state.cancelBusy;
  return `<section class="notice-card compact cancel-panel" aria-label="إلغاء الطلب">
    <b>إلغاء الطلب</b>
    <p class="one-line">اختار السبب الأول، واكتبه باختصار. ${esc(cancellationMoneyEffect(order))}</p>
    <div class="fare-chips" role="group" aria-label="سبب الإلغاء">${chips.map(([value,label]) => `<button type="button" class="${state.cancelCategory === value ? 'active' : ''}" data-action="cancel-category" data-category="${value}" aria-pressed="${state.cancelCategory === value}">${label}</button>`).join('')}</div>
    <label for="cancel-reason-${esc(order.id)}">سبب الإلغاء الحقيقي</label>
    <input id="cancel-reason-${esc(order.id)}" maxlength="500" value="${esc(state.cancelReason)}" placeholder="سبب الإلغاء الحقيقي باختصار" autocomplete="off">
    <div class="actions">
      <button type="button" class="btn light grow" data-action="cancel-panel-close" ${state.cancelBusy ? 'disabled' : ''}>رجوع</button>
      <button type="button" class="btn danger grow" data-action="cancel-order-confirm" data-order="${esc(order.id)}" ${ready ? '' : 'disabled'}>${state.cancelBusy ? 'بنلغي…' : 'أيوه، ألغي الطلب'}</button>
    </div></section>`;
}
function disputePanel(order) {
  if (state.disputePanelOrderId !== order.id) return '';
  const ready = state.disputeReason.trim().length >= 3 && !state.disputeBusy;
  return `<section class="notice-card compact dispute-panel" aria-label="فتح نزاع">
    <b>فتح نزاع</b>
    <p class="one-line">النزاع هيوقف الطلب لحد ما الإدارة تراجعه وتقرر يكمل أو يتلغي. مفيش وعد بموعد قرار أو نتيجة معينة.</p>
    <label for="dispute-reason-${esc(order.id)}">سبب النزاع</label>
    <input id="dispute-reason-${esc(order.id)}" maxlength="500" value="${esc(state.disputeReason)}" placeholder="احكي المشكلة باختصار" autocomplete="off">
    <div class="actions">
      <button type="button" class="btn light grow" data-action="dispute-panel-close" ${state.disputeBusy ? 'disabled' : ''}>رجوع</button>
      <button type="button" class="btn danger grow" data-action="dispute-order-confirm" data-order="${esc(order.id)}" ${ready ? '' : 'disabled'}>${state.disputeBusy ? 'بنفتح النزاع…' : 'افتح النزاع'}</button>
    </div></section>`;
}
function orderProblemLine(order) {
  // Cancelled reason + money consequence render once via cancellationHtml.
  if (order.status === 'disputed') {
    return `<div class="notice-card compact tracking-disputed" role="status"><b>النزاع مفتوح والطلب واقف</b><p>الإدارة بتراجع سبب النزاع والبيانات المسجلة، وبعدها تقرر الطلب يكمل أو يتلغي. مفيش تنفيذ أو رسوم جديدة قبل القرار، ومفيش وعد بموعد أو نتيجة معينة.</p><p>الخطوة الجاية: استنى قرار الإدارة هنا، ولو عندك معلومة أو دليل إضافي ابعته لخدمة العملاء مرتبطًا بالطلب.</p><button type="button" class="btn light small-btn" data-action="support-for-order" data-order="${esc(order.id)}" data-reason="عندي معلومة إضافية عن نزاع الطلب.">ابعت معلومة لخدمة العملاء</button></div>`;
  }
  return '';
}
function captainActions(order) {
  if (isUnknownOrderStatus(order)) return '';
  const buttons = order.type === 'ride' ? {
    captain_selected: ['en_route_pickup', 'في الطريق للعميل'],
    en_route_pickup: ['arrived_pickup', 'وصلت لمكان الركوب'],
    arrived_pickup: ['purchased_or_received', 'ركب العميل'],
    purchased_or_received: ['en_route_customer', 'بدأ المشوار'],
    en_route_customer: ['delivered', 'وصلنا للوجهة'],
  } : order.type === 'pickup_delivery' ? {
    captain_selected: ['en_route_pickup', 'رايح أستلم'],
    en_route_pickup: ['arrived_pickup', 'وصلت للمكان'],
    arrived_pickup: ['purchased_or_received', 'استلمت الشحنة'],
    purchased_or_received: ['en_route_customer', 'رايح للمستلم'],
    en_route_customer: ['delivered', 'سلّمت الشحنة'],
  } : {
    captain_selected: ['en_route_pickup', 'رايح أستلم'],
    en_route_pickup: ['arrived_pickup', 'وصلت للمكان'],
    purchased_or_received: ['en_route_customer', 'رايح للعميل'],
    en_route_customer: ['delivered', 'سلّمت الطلب'],
  };
  const pendingStages = pendingStagesForOrder(order.id);
  const effectiveStatus = effectiveCaptainStatus(order);
  let html = '';
  if (pendingStages.length) {
    html += `<div class="notice-card compact offline-stage-pending" role="status"><b>التحديث مستني النت</b><p>آخر حالة وصلتنا من الخدمة: ${esc(statusLabel(order))}. المستني يتبعت بالترتيب: ${pendingStages.map((item) => esc(statusLabel({ ...order, status: item.toStatus }))).join(' ← ')}. مش هنعتبره وصل قبل تأكيد الخدمة.</p>${state.online ? `<button type="button" class="btn light small-btn" data-action="offline-stage-retry" ${state.offlineStageFlushing ? 'disabled aria-busy="true"' : ''}>${state.offlineStageFlushing ? 'بنبعت…' : 'ابعت دلوقتي'}</button>` : ''}</div>`;
  }
  if (order.type === 'purchase' && order.status === 'arrived_pickup' && !pendingStages.length) {
    const purchaseLimit = order.authorizedPurchaseLimit ?? order.purchaseLimit ?? order.purchaseEstimate;
    html += `<form class="purchase-form action-card" data-order="${esc(order.id)}">
      <h3>سعر الشراء</h3>
      <p class="one-line"><b>حد العميل: ${egp(purchaseLimit)}</b>${order.priceApprovalStatus === 'approved' ? ' (شامل موافقته على الزيادة أو البديل)' : ''}</p>
      <label for="purchase-actual-${esc(order.id)}">السعر اللي لقيته <small>جنيه</small></label>
      <input id="purchase-actual-${esc(order.id)}" name="actualPurchaseAmount" type="number" min="0" step="0.01" required value="" placeholder="اكتب السعر بنفسك" inputmode="decimal" aria-describedby="purchase-limit-note-${esc(order.id)}">
      <label for="purchase-invoice-${esc(order.id)}">صورة الفاتورة بعد الشراء <small>(اختياري)</small></label><input id="purchase-invoice-${esc(order.id)}" name="invoice" type="file" accept="image/*" capture="environment">
      <label for="purchase-substitute-${esc(order.id)}">بديل مقترح <small>(لو الحاجة مش موجودة)</small></label><input id="purchase-substitute-${esc(order.id)}" name="substituteText" value="${esc(order.priceApprovalStatus === 'approved' ? (order.substituteText || '') : '')}">
      <p class="one-line" id="purchase-limit-note-${esc(order.id)}">لو السعر فوق الحد أو في بديل، ما تشتريش قبل موافقة العميل. ابعت السعر والفرق هنا واستنى قراره؛ ولو اشتريت فوق الحد المعتمد من غير موافقة جديدة، الفرق عليك ومش هيتضاف على العميل. لو السعر جوه الحد ومفيش بديل جديد، اشتري وسجّل السعر النهائي. صورة الفاتورة بتتسجل مع السعر النهائي بعد الشراء بس؛ لو بعت سعر للموافقة، ارفع الفاتورة تاني مع السعر النهائي.</p>
      <button class="btn wide">ابعت السعر</button></form>`;
  }
  if (order.type === 'purchase' && order.status === 'awaiting_price_approval') html += `<div class="notice-card compact" role="status"><b>مستني موافقة العميل — ما تشتريش فوق الحد قبل الموافقة</b><p>السعر المقترح ${egp(order.proposedPurchaseAmount ?? order.actualPurchaseAmount)}، وحد العميل ${egp(order.authorizedPurchaseLimit ?? order.purchaseLimit ?? order.purchaseEstimate)}${order.purchaseOverBy ? `، الفرق ${egp(order.purchaseOverBy)}` : ''}.</p></div>`;
  if (order.status === 'delivered' && !pendingStages.length) {
    const dc = order.deliveryConfirmation || {};
    html += dc.locked
      ? `<div class="notice-card compact"><b>كود التأكيد اتقفل</b><p>مراجعة الدعم مطلوبة لإتمام الطلب. افتح محادثة مرتبطة بالطلب ده، والطلب مش هيكمل ولا الرسوم هتتحسب قبل قرار الدعم.</p><button type="button" class="btn light small-btn" data-action="support-for-order" data-order="${esc(order.id)}" data-reason="كود التأكيد اتقفل ومحتاج مراجعة الدعم لإتمام الطلب.">كلّم خدمة العملاء عن الطلب</button></div>`
      : `<form class="delivery-code-form action-card" data-order="${esc(order.id)}">
          <h3>${order.type === 'ride' ? 'تأكيد الوصول' : 'تأكيد التسليم'}</h3>
          <p class="one-line">اطلب من ${order.type === 'ride' ? 'الراكب' : 'المستلم'} كود التأكيد المكوّن من 4 أرقام واكتبه هنا. الطلب مش هيكمل من غيره.</p>
          <label for="delivery-code-${esc(order.id)}">كود التأكيد</label>
          <input id="delivery-code-${esc(order.id)}" name="code" inputmode="numeric" autocomplete="off" pattern="[0-9]{4}" maxlength="4" required placeholder="0000" dir="ltr">
          ${dc.attemptsRemaining !== undefined ? `<p class="one-line">باقي ${dc.attemptsRemaining} محاولة قبل قفل الكود.</p>` : ''}
          <button class="btn wide">تأكيد وإنهاء الطلب</button></form>`;
  }
  html += '<div class="actions">';
  if (buttons[effectiveStatus]) html += `<button class="btn grow" data-action="transition" data-order="${esc(order.id)}" data-from-status="${esc(effectiveStatus)}" data-status="${buttons[effectiveStatus][0]}">${buttons[effectiveStatus][1]}</button>`;
  if (!['completed', 'cancelled', 'disputed', 'delivered', 'en_route_customer', 'purchased_or_received'].includes(effectiveStatus)) {
    html += `<button class="btn danger" data-action="cancel-order" data-order="${esc(order.id)}">إلغاء</button>`;
  }
  if (!['completed', 'cancelled', 'disputed'].includes(effectiveStatus)) {
    html += `<button class="btn light" data-action="dispute-order" data-order="${esc(order.id)}">نزاع</button>`;
  }
  html += '</div>' + cancelPanel(order) + disputePanel(order);
  return html;
}
function customerActions(order) {
  if (isUnknownOrderStatus(order)) return '';
  let html = '';
  if (order.type === 'purchase' && order.status === 'awaiting_price_approval') {
    const proposed = order.proposedPurchaseAmount ?? order.actualPurchaseAmount;
    const limit = order.authorizedPurchaseLimit ?? order.purchaseLimit ?? order.purchaseEstimate;
    const overBy = order.purchaseOverBy ?? Math.max(0, Number(proposed || 0) - Number(limit || 0));
    html += `<div class="approval-card" role="alert"><b>موافقة مطلوبة قبل الشراء</b>
      <p>الكابتن لقى السعر ${egp(proposed)}، وحدك ${egp(limit)}${overBy > 0 ? `، الفرق ${egp(overBy)}` : ''}.${order.substituteText ? ` البديل المقترح: ${esc(order.substituteText)}.` : ''}</p>
      <p class="one-line">لو وافقت، الكابتن يقدر يشتري لحد ${egp(proposed)} وبعدها يسجّل السعر النهائي. لو رفضت، مش هيشتري بالسعر أو البديل ده.</p>
      <div class="actions"><button class="btn grow" data-action="price-approval" data-order="${esc(order.id)}" data-approved="true">موافق قبل الشراء</button>
      <button class="btn danger" data-action="price-approval" data-order="${esc(order.id)}" data-approved="false">مش موافق</button></div></div>`;
  }
  if (order.status === 'delivered') {
    const dc = order.deliveryConfirmation || {};
    const shown = state.deliveryCodes[order.id];
    html += `<div class="approval-card delivery-code-card">
      <b>${order.type === 'ride' ? 'كود تأكيد الوصول' : 'كود تأكيد التسليم'}</b>
      ${dc.locked ? '<p>الكود اتقفل بعد محاولات كتير. اطلب مراجعة الدعم لإتمام الطلب.</p>'
        : shown ? `<p class="delivery-code-value" dir="ltr" aria-label="كود التأكيد">${esc(shown.code)}</p>
          <p>ادّي الكود ده للكابتن بس بعد ${order.type === 'ride' ? 'الوصول' : 'استلام حاجتك'}. صالح 30 دقيقة، وآخر كود ظاهر هو الصح.</p>`
        : `<p>الكابتن وصل. اعرض الكود وادّيهوله بس بعد ${order.type === 'ride' ? 'الوصول' : 'استلام حاجتك'} عشان الطلب يكمل.</p>`}
      <div class="actions">
        ${dc.locked ? '' : `<button class="btn amber grow" data-action="delivery-code" data-order="${esc(order.id)}" data-mode="${shown ? 'renew' : 'display'}">${shown ? 'كود جديد' : 'اعرض الكود'}</button>`}
        <button class="btn light" data-action="delivery-code-support" data-order="${esc(order.id)}">مش قادر أكمل بالكود</button>
      </div></div>`;
  }
  html += '<div class="actions">';
  if (!['completed', 'cancelled', 'disputed', 'purchased_or_received', 'en_route_customer', 'delivered'].includes(order.status)) {
    html += `<button class="btn danger" data-action="cancel-order" data-order="${esc(order.id)}">إلغاء الطلب</button>`;
  }
  if (order.captain && !['completed', 'cancelled', 'disputed'].includes(order.status)) html += `<button class="btn light" data-action="dispute-order" data-order="${esc(order.id)}">نزاع</button>`;
  return html + '</div>' + cancelPanel(order) + disputePanel(order);
}
// Rating is asked once per completed order (Instinct proposal, inspected):
// «مش دلوقتي» is a permanent no-nag skip for that order on this device,
// tied to the account so another account on a shared phone is still asked
// for its own orders. The blind window stays 7 days, never 48 hours.
function ratingSkipKey(orderId) {
  return `ingobia_rating_skip_${state.user?.id || 'guest'}_${orderId}`;
}
function ratingSkipped(orderId) {
  return safeStorageGet(ratingSkipKey(orderId)) === '1';
}
function ratingComplaintForms(order) {
  const ratingWindowEndsAt = order.ratingWindowEndsAt ? new Date(order.ratingWindowEndsAt) : null;
  const ratingWindowOpen = !ratingWindowEndsAt || ratingWindowEndsAt.getTime() > Date.now();
  const ratingSection = order.myRatingSubmitted
    ? `<section class="form-card"><h3>قيّم التجربة</h3><p class="one-line">شكرًا. تقييمك اتحفظ، ويظهر في المتوسط بعد ما الطرفين يقيّموا أو بعد 7 أيام من اكتمال الطلب، عشان محدش يتأثر بتقييم التاني.</p></section>`
    : ratingSkipped(order.id)
      ? `<section class="form-card"><h3>قيّم التجربة</h3><p class="one-line">تمام. مش هنسألك تاني على الأوردر ده.</p></section>`
      : ratingWindowOpen
      ? `<details class="more-details" open><summary>قيّم التجربة</summary>
      <form class="rating-form" data-order="${esc(order.id)}">
        <label for="rating-stars-${esc(order.id)}">النجوم</label><select id="rating-stars-${esc(order.id)}" name="stars" required><option value="" selected>اختار النجوم بنفسك</option><option value="5">5 من 5 — ممتاز</option><option value="4">4 من 5 — كويس</option><option value="3">3 من 5 — مقبول</option><option value="2">2 من 5 — ضعيف</option><option value="1">1 من 5 — سيء</option></select>
        <label for="rating-tag-${esc(order.id)}">أحسن حاجة؟ <small>(اختياري)</small></label><select id="rating-tag-${esc(order.id)}" name="tag"><option value="" selected>من غير اختيار</option><option>الالتزام</option><option>الاحترام</option><option>سرعة التنفيذ</option><option>وضوح التفاصيل</option><option>التعامل الجيد</option></select>
        <label for="rating-comment-${esc(order.id)}">تعليق <small>(اختياري، 500 حرف بالكثير)</small></label><input id="rating-comment-${esc(order.id)}" name="comment" maxlength="500">
        <p class="one-line">قدامك 7 أيام من اكتمال الطلب. التقييم يفضل مخفي عن المتوسط لحد ما الطرفين يقيّموا أو المدة تخلص، ومش مربوط بخصم ولا أولوية. التعليق المسيء أو اللي فيه رقم تليفون أو بيانات تواصل مش هيتنشر، واسم اللي قيّم مش بيظهر للطرف التاني.</p>
        <button class="btn light wide">ابعت التقييم</button>
        <button type="button" class="btn ghost wide" data-action="skip-rating" data-order="${esc(order.id)}" aria-label="مش دلوقتي، متسألنيش تاني عن تقييم الأوردر ده">مش دلوقتي</button></form></details>`
      : `<section class="form-card"><h3>قيّم التجربة</h3><p class="one-line">مدة التقييم خلصت بعد 7 أيام من اكتمال الطلب.</p></section>`;
  return `<div class="post-order">
    ${ratingSection}
    <details class="more-details"><summary>في مشكلة أو إساءة؟ بلّغ هنا</summary>
      <form class="complaint-form" data-order="${esc(order.id)}">
        <label for="complaint-category-${esc(order.id)}">نوع المشكلة</label><select id="complaint-category-${esc(order.id)}" name="category"><option value="theft">سرقة</option><option value="fraud">احتيال</option><option value="safety">سلامة</option><option value="damage">تلف</option><option value="delay">تأخير</option><option value="no_show">عدم حضور</option><option value="abuse">تعامل مسيء</option><option value="payment">دفع/سعر</option><option value="quality">جودة</option><option value="other">أخرى</option></select>
        <label for="complaint-details-${esc(order.id)}">احكي باختصار</label><textarea id="complaint-details-${esc(order.id)}" name="details" required minlength="3" maxlength="2000"></textarea>
        <p class="one-line">اختار «تعامل مسيء» لو البلاغ عن إساءة. الشكوى لا تخفض الثقة إلا إذا ثبتت بعد مراجعة الإدارة.</p>
        <button class="btn danger wide">ابعت الشكوى</button></form></details>
  </div>`;
}
function orderCard(order, context = 'mine') {
  const isCustomer = state.user?.role === 'customer' && order.customer?.id === state.user.id;
  const isCaptain = state.user?.role === 'captain';
  const isAssignedCaptain = isCaptain && order.captain?.id === state.user.id;
  const offers = pendingOffers(order);
  const waiting = isCustomer && ['published', 'offers_available', 'negotiating'].includes(order.status);
  const calc = captainFeePreview(Number(order.proposedFare));
  const actionNeeded = isCustomer && (offers.length || ['awaiting_customer_approval', 'awaiting_price_approval', 'delivered'].includes(order.status));
  const cardState = actionNeeded ? 'is-action-needed' : waiting || isUnknownOrderStatus(order) ? 'is-waiting' : order.status === 'completed' ? 'is-completed' : ['cancelled', 'disputed'].includes(order.status) ? 'is-closed' : isActive(order) ? 'is-active' : '';
  return `<article class="order-card compact-card ${cardState}">${actionNeeded ? `<div class="decision-strip" role="status"><b>قرارك دلوقتي${helpBtn('قرارك')}</b><span>${offers.length ? `${offers.length} عرض مستني اختيارك تحت` : 'راجع الطلب واختار الخطوة اللي تحت'}</span></div>` : context === 'open' && isCaptain ? `<div class="decision-strip" role="status"><b>قرارك دلوقتي${helpBtn('قرارك')}</b><span>اقبل مجانًا أو فاوض من آخر البطاقة</span></div>` : ''}
    <div class="order-head"><div><span class="order-type">${icon(order.type === 'ride' ? 'car' : order.type === 'purchase' ? 'bag' : 'box')}${orderTypeLabel(order)}${order.preferredCaptainGender && order.preferredCaptainGender !== 'any' ? ` · كابتن ${order.preferredCaptainGender === 'female' ? 'ست' : 'راجل'}` : ''}</span>
      <h3>${esc(order.details || orderTypeLabel(order))}</h3>${orderAgeHtml(order, { open: context === 'open' })}</div>
      <span class="badge ${['cancelled', 'disputed'].includes(order.status) ? 'bad' : waiting || actionNeeded ? 'warn' : ''}">${actionNeeded ? 'محتاج قرارك · ' : ''}${statusLabel(order)}${pendingStagesForOrder(order.id).length ? ' · تحديث مستني النت' : ''}</span></div>
    <div class="route">
      <div>${icon('pin')}<span><small>${order.type === 'ride' ? 'الركوب من' : order.type === 'purchase' ? 'من' : 'استلام من'}</small><b>${esc(order.type === 'ride' ? order.pickupAddress : order.placeName)}</b>${order.type === 'ride' ? `<small>${order.passengerCount || 1} راكب${order.stops ? ` · توقف: ${esc(order.stops)}` : ''}</small>` : `<small>${order.pickupAddress && order.pickupAddress !== order.placeName ? esc(order.pickupAddress) : ''}${order.locationExact && order.pickupAccuracy ? ` · دقة الموقع حوالي ${Math.round(Number(order.pickupAccuracy))} متر` : ''}</small>`}</span></div>
      <div>${icon('home')}<span><small>${order.type === 'ride' ? 'الوجهة' : 'توصيل إلى'}</small><b>${esc(order.dropoffAddress)}</b>${order.locationExact && order.dropoffAccuracy ? `<small>دقة الموقع حوالي ${Math.round(Number(order.dropoffAccuracy))} متر</small>` : ''}${order.distanceKm !== null && order.distanceKm !== undefined ? `<small>${approximateKmText(order.distanceKm)} مستقيمة تقريبية، ليست مسافة الطريق أو وقت الوصول</small>` : ''}</span></div>
    </div>
    ${order.type==='ride' && order.vehicleType==='motorcycle' && order.passengerGender ? `<p class="order-note">${esc(passengerGenderLabel(order.passengerGender))} · الموتسيكل لنفس النوع فقط</p>` : ''}${order.passengerName || order.passengerRelationship ? `<p class="order-note">الراكب: ${esc([passengerRelationshipLabel(order.passengerRelationship),order.passengerName,order.passengerPhone].filter(Boolean).join(' · '))}</p>` : ''}${order.recipientName || order.recipientPhone ? `<p class="order-note">المستلم: ${esc([order.recipientName,order.recipientPhone].filter(Boolean).join(' · '))}</p>` : ''}
    ${order.quantity || order.notes ? `<p class="order-note">${order.quantity ? `الكمية: ${esc(order.quantity)}` : ''}${order.quantity && order.notes ? ' · ' : ''}${order.notes ? esc(order.notes) : ''}</p>` : ''}
    ${order.type !== 'purchase' ? `<div class="money-split">
      <div><small>${order.type === 'ride' ? 'أجرة وصلني' : 'أجرة التوصيل'}</small><b>${egp(order.finalFare || order.proposedFare)}</b><small>${order.finalFare ? 'نهائية' : 'مقترحة'}</small></div>
      ${order.type === 'ride' ? `<div><small>الركاب</small><b>${order.passengerCount || 1}</b><small>${({ taxi: 'تاكسي', private_car: 'ملاكي', microbus: 'ميكروباص', motorcycle: 'موتسيكل' })[order.vehicleType || 'taxi']}</small></div>` : '<div><small>الشحنة</small><b>استلام وتوصيل</b><small>من غير قيمة أو فاتورة</small></div>'}
      <div class="total"><small>الإجمالي</small><b>${egp(order.customerDueTotal ?? (order.finalFare || order.proposedFare))}</b><small>${order.fareCreditApplied ? `بعد رصيد كوبون ${egp(order.fareCreditApplied)} من المنصة` : 'أجرة فقط'}</small></div>
    </div>` : `<div class="money-split">
      <div><small>${order.finalPurchaseAmount !== null && order.finalPurchaseAmount !== undefined ? 'سعر الشراء النهائي' : 'حد المشتريات'}</small><b>${egp(order.finalPurchaseAmount ?? order.authorizedPurchaseLimit ?? order.purchaseLimit ?? order.purchaseEstimate)}</b><small>${order.finalPurchaseAmount !== null && order.finalPurchaseAmount !== undefined ? 'نهائي' : order.status === 'awaiting_price_approval' ? 'لسه مستني موافقتك على الزيادة' : 'أعلى مبلغ من غير موافقة جديدة'}</small></div>
      <div><small>أجرة الكابتن</small><b>${egp(order.finalFare || order.proposedFare)}</b><small>${order.finalFare ? 'نهائية' : 'مقترحة'}</small></div>
      <div class="total"><small>الإجمالي</small><b>${egp(order.customerDueTotal ?? ((order.finalPurchaseAmount ?? order.authorizedPurchaseLimit ?? order.purchaseLimit ?? order.purchaseEstimate) + (order.finalFare || order.proposedFare)))}</b><small>${order.fareCreditApplied ? `بعد رصيد كوبون ${egp(order.fareCreditApplied)} من المنصة` : order.finalPurchaseAmount !== null && order.finalPurchaseAmount !== undefined ? 'حالي' : 'أعلى إجمالي من غير موافقة جديدة'}</small></div>
    </div>`}
    ${order.customerFee !== null && order.customerFee !== undefined && order.status !== 'cancelled' ? `<p class="one-line">${order.customerFeeFreeApplied ? 'أول 3 طلبات من غير رسوم تطبيق.' : `رسوم التطبيق ${egp(order.customerFee)}${order.customerFeeEstimated ? ' (تقديرية، تثبت على الفعلي)' : ''} في الإجمالي، والكابتن يوردها.`}</p>` : ''}
    ${stageStepper(order)}
    ${staleWaitingHtml(order)}${orderUpdatedHtml(order)}${promisedMinutesHtml(order)}${unknownOrderStatusHtml(order)}${cancellationHtml(order)}
    ${customerApprovalTrackingHtml(order)}${orderProblemLine(order)}
    ${waiting ? `<div class="waiting-line ${offers.length ? 'has-offers' : 'no-offers'}" role="status">${icon(offers.length ? 'bell' : 'clock')}<span><b>${offers.length ? `${offers.length} عرض وصل — القرار عندك` : 'لسه مفيش عروض على طلبك'}</b><small>${offers.length ? 'قارن الأجرة والتقييم، واختار الكابتن المناسب.' : `${elapsed(order.createdAt)} · ده معناه إن لسه مفيش كابتن بعت عرض، مش إن الطلب ضاع. العروض هتظهر هنا أول ما توصل. تقدر تحدّث دلوقتي، أو تراجع العنوان والتفاصيل والأجرة وتلغي وتعمل طلب جديد لو في حاجة غلط، أو تكلّم الدعم عن الطلب.`}</small>${offers.length ? '' : `<span class="actions"><button type="button" class="btn light small-btn" data-action="orders-refresh" ${state.ordersRefreshing ? 'disabled aria-busy="true"' : ''}>${state.ordersRefreshing ? 'بنحدّث…' : 'حدّث العروض'}</button><button type="button" class="btn light small-btn" data-action="support-for-order" data-order="${esc(order.id)}" data-reason="لسه مفيش عروض على الطلب ومحتاج مساعدة.">كلّم خدمة العملاء</button></span>`}</span></div>` : ''}
    ${order.captain ? `<div class="person-line"><span class="avatar">${esc((order.captain.name || 'كابتن').trim().charAt(0))}</span><div><b>${esc(order.captain.name || 'كابتن')}</b><small>${esc(ratingSummaryText(order.captain.stats))} · ${order.captain.vehicleType ? esc(order.captain.vehicleType) : 'كابتنك'}${order.captain.vehiclePlate ? ` · لوحة ${esc(order.captain.vehiclePlate)}` : ''}${order.captain.phone ? ` · <span dir="ltr">${esc(order.captain.phone)}</span>` : ''}</small></div></div>` : ''}
    ${order.captain && (isCustomer || isAssignedCaptain || state.user?.role === 'admin') ? trustSummary(order.captain, 'ثقة الكابتن') : ''}
    ${order.type === 'ride' && isCustomer && order.captain ? '<p class="one-line">راجع اسم الكابتن ورقم اللوحة قبل الركوب، وشارك تفاصيل المشوار مع شخص تثق به عند الحاجة.</p>' : ''}
    ${isCaptain && order.customer && (context === 'open' || context === 'mine') ? `<div class="person-line"><span class="avatar">${esc((order.customer.name || 'عميل').trim().charAt(0))}</span><div><b>${esc(order.customer.name || 'عميل')}</b><small>العميل${context === 'mine' && order.customer.phone ? ` · <span dir="ltr">${esc(order.customer.phone)}</span>` : ''}</small></div></div>${trustSummary(order.customer, 'ثقة العميل')}` : ''}
    ${order.type === 'purchase' && order.substituteText && order.status !== 'awaiting_price_approval' ? `<p class="order-note">بديل مقترح: ${esc(order.substituteText)}</p>` : ''}
    ${order.type === 'purchase' && safeImageDataUrl(order.invoiceData) ? `<figure class="invoice-figure"><img src="${esc(safeImageDataUrl(order.invoiceData))}" alt="صورة الفاتورة" loading="lazy" decoding="async"><figcaption>صورة الفاتورة المسجلة مع السعر النهائي</figcaption></figure>` : order.type === 'purchase' && order.hasInvoice ? `<button type="button" class="btn light small-btn" data-action="load-invoice" data-order="${esc(order.id)}" ${state.invoiceLoadingIds.includes(order.id) ? 'disabled aria-busy="true"' : ''}>${state.invoiceLoadingIds.includes(order.id) ? 'بنحمّل الفاتورة…' : 'شوف صورة الفاتورة'}</button>` : ''}
    ${isCustomer && visibleOffers(order).length ? `<section class="offers-list">${sectionHead('عروض الكباتن')}${visibleOffers(order).map((offer) => offerCard(order, offer)).join('')}</section>` : ''}
    ${context === 'open' && isCaptain ? captainDecisionBox(order) : ''}
    ${isAssignedCaptain ? captainActions(order) : ''}
    ${isCustomer ? customerActions(order) : ''}
    ${order.status === 'completed' && (isCustomer || isAssignedCaptain) ? ratingComplaintForms(order) : ''}
    ${order.status === 'completed' && isAssignedCaptain ? `<p class="one-line">أجرتك ${egp(order.finalFare || 0)} · رسوم قياسية ${egp(order.standardPlatformFee ?? order.platformFee ?? 0)}${Number(order.standardPlatformFee ?? order.platformFee ?? 0) > Number(order.platformFee || 0) ? ` · إعفاء/تخفيض ${egp(Number(order.standardPlatformFee) - Number(order.platformFee || 0))}` : ''} · رسوم محصلة ${egp(order.platformFee || 0)} · رسوم تطبيق العميل ${egp(order.customerFee || 0)} · <b>صافي أرباحك ${egp(Number(order.finalFare || 0) - Number(order.platformFee || 0))}</b> · عليك توريد ${egp(order.captainDebtDue ?? (Number(order.platformFee || 0) + Number(order.customerFee || 0)))} لانجوبيا من الطلب ده.${order.captainDailyFreeApplied ? ' ده من أول 3 مجانية النهارده بلا رسوم كابتن.' : ''}${order.fareCreditApplied ? ` رصيد كوبون العميل ${egp(order.fareCreditApplied)} تحملته المنصة ومش مخصوم من أجرتك.` : ''}</p>` : ''}
    ${['completed', 'cancelled'].includes(order.status) && isCustomer ? `<button class="btn light wide reorder-btn" data-action="reorder" data-order="${esc(order.id)}">${icon('repeat')} اطلب تاني</button><p class="one-line reorder-note">هنفتح مراجعة الموقع والسعر الأول؛ الأجرة وحد المشتريات وتأكيد الدبوس وبيانات الراكب أو المستلم مش هيتنقلوا.</p>` : ''}
  </article>`;
}
function captainOpenOrdersView() {
  const type = state.captainOrderTypeFilter || 'all';
  const sort = state.captainOrderSort === 'fare' ? 'fare' : 'newest';
  const filtered = state.openOrders.filter((order) => type === 'all' || order.type === type);
  const createdMs = (order) => {
    const value = Date.parse(order.createdAt || order.created_at || '');
    return Number.isFinite(value) ? value : 0;
  };
  const sorted = [...filtered].sort((a, b) => {
    if (sort === 'fare') {
      return Number(b.proposedFare || 0) - Number(a.proposedFare || 0)
        || createdMs(b) - createdMs(a) || String(b.id).localeCompare(String(a.id));
    }
    return createdMs(b) - createdMs(a) || String(b.id).localeCompare(String(a.id));
  });
  const counts = { all: state.openOrders.length, ride: 0, purchase: 0, pickup_delivery: 0 };
  state.openOrders.forEach((order) => { if (counts[order.type] !== undefined) counts[order.type] += 1; });
  const filters = [['all', 'الكل'], ['ride', 'وصلني'], ['purchase', 'اشتريلي'], ['pickup_delivery', 'وصّل حاجة']];
  const sorts = [['newest', 'الأحدث'], ['fare', 'أعلى أجرة']];
  return `<div class="captain-order-tools" aria-label="فلترة وترتيب الطلبات المتاحة">
      <div class="tool-label">${icon('sliders')}<b>نوع الطلب</b><span>${sorted.length} من ${state.openOrders.length} محمّلة${state.openOrdersHasMore ? ' · وفي أكتر لسه ما اتحمّلش' : ''}</span></div>
      <div class="chip-row" role="group" aria-label="نوع الطلب">${filters.map(([value, label]) => `<button type="button" data-captain-order-type="${value}" class="ux-chip ${type === value ? 'active' : ''}" aria-pressed="${type === value}">${label} <span>${counts[value]}</span></button>`).join('')}</div>
      <div class="tool-label"><b>الترتيب</b><span>${sort === 'fare' ? 'أعلى أجرة أولًا، وعند التساوي الأحدث' : 'الأحدث أولًا'}</span></div>
      <div class="chip-row" role="group" aria-label="ترتيب الطلبات">${sorts.map(([value, label]) => `<button type="button" data-captain-order-sort="${value}" class="ux-chip ${sort === value ? 'active' : ''}" aria-pressed="${sort === value}">${label}</button>`).join('')}</div>
      ${activeSearchChipsHtml([
        ['captainOrderType', 'النوع', type !== 'all' ? (filters.find(([value]) => value === type)?.[1] || type) : ''],
        ['captainOrderSort', 'الترتيب', sort !== 'newest' ? 'أعلى أجرة' : ''],
      ])}
    </div>
    ${state.openOrdersError ? `<div class="notice-card compact" role="alert"><b>الطلبات المتاحة ما اتحدّثتش</b><p>${esc(state.openOrdersError)}</p><button type="button" class="btn light small-btn" data-action="orders-refresh">حاول تاني</button></div>` : ''}
    ${!state.openOrdersLoaded && !state.openOrdersError ? skeletonCards(2, 'بنحمّل الطلبات المتاحة')
      : sorted.length ? (() => { const f = firstCards(sorted, 'open'); return f.shown.map((order) => orderCard(order, 'open')).join('') + f.more; })() + loadMoreButton('open', state.openOrdersHasMore, 'عرض طلبات متاحة أكتر')
      : state.openOrders.length ? emptyState('search', `مفيش طلبات «${filters.find(([value]) => value === type)?.[1] || 'النوع ده'}» ${state.openOrdersHasMore ? 'في المحمّلة دلوقتي' : 'دلوقتي'}`, state.openOrdersHasMore ? 'في طلبات أقدم لسه ما اتحمّلتش، فممكن يكون فيها النوع ده. حمّل الأقدم أو غيّر فلتر النوع.' : 'غيّر فلتر النوع أو حدّث القائمة، والطلبات الجديدة هتظهر هنا.', '<button type="button" class="btn light" data-captain-order-type="all">شوف كل الأنواع</button>' + loadMoreButton('open', state.openOrdersHasMore, 'عرض طلبات متاحة أقدم'))
      : state.openOrdersError ? '' : captainEmptyOrdersHtml('خليك جاهز؛ أول طلب جديد هيظهر هنا.')}`;
}
function ordersView() {
  if (!state.user) return authView();
  const activeMine = state.myOrders.filter(isActive);
  const previousMine = state.myOrders.filter((order) => ['completed', 'cancelled'].includes(order.status));
  const mine = state.ordersFilter === 'active' ? activeMine
    : state.ordersFilter === 'done' ? previousMine : state.myOrders;
  const tabs = [
    ['active', 'شغالة', activeMine.length],
    ['done', 'السابقة', previousMine.length],
    ['all', 'الكل', state.myOrders.length],
  ];
  const refreshed = `${state.ordersRefreshedAt
    ? `آخر تحديث للقائمة: ${elapsed(state.ordersRefreshedAt)} (${formatTimeOnly(state.ordersRefreshedAt)})`
    : 'بنجهز أحدث الطلبات'} · مرتبة الأحدث أولًا · محمّلة ${state.myOrders.length}${state.myOrdersHasMore ? ' وفي أقدم' : ''}`;
  // Tab counts/empties cover the loaded page only; with older pages
  // pending, never claim none exist at all.
  const olderNote = state.myOrdersHasMore
    ? ' ده في الطلبات المحمّلة بس؛ في أقدم لسه ما اتحمّلش، حمّله من الزرار اللي تحت.' : '';
  const seesAllOrders = ['admin', 'developer'].includes(state.user.role);
  const empty = state.ordersFilter === 'active'
    ? emptyState('orders', state.myOrdersHasMore ? 'مفيش طلب شغال في المحمّلة' : 'مفيش طلب شغال', (state.user.role === 'customer' ? 'ابدأ طلب جديد، وهتتابعه من هنا خطوة بخطوة.' : seesAllOrders ? 'أي طلب شغال لأي عميل أو كابتن هيظهر هنا.' : 'طلباتك اللي قبلتها هتظهر هنا لحد ما تخلص.') + olderNote, state.user.role === 'customer' ? '<button class="btn" data-view="create">اطلب دلوقتي</button>' : '<button type="button" class="btn light" data-action="orders-refresh">حدّث القائمة</button>')
    : state.ordersFilter === 'done'
      ? emptyState('repeat', state.myOrdersHasMore ? 'مفيش طلبات سابقة في المحمّلة' : 'لسه مفيش طلبات سابقة', (seesAllOrders ? 'الطلبات اللي خلصت أو اتلغت هتظهر هنا.' : 'الطلبات اللي تخلص أو تتلغي هتظهر هنا، وتقدر تطلبها تاني بعد مراجعة الموقع والسعر.') + olderNote, state.user.role === 'customer' ? '<button class="btn" data-view="create">ابدأ أول طلب</button>' : '<button type="button" class="btn light" data-action="orders-refresh">حدّث القائمة</button>')
      : emptyState('orders', 'مفيش طلبات هنا', 'أي طلب جديد هيظهر في القائمة دي. حدّث من الزرار اللي فوق لو مستني طلب.' + olderNote, '<button type="button" class="btn light" data-action="orders-refresh">حدّث القائمة</button>');
  return `<section class="page-title orders-title"><div><h1>${state.user.role === 'captain' ? 'الطلبات' : seesAllOrders ? 'كل الطلبات' : 'طلباتي'}</h1>${seesAllOrders ? helpBtn('كل الطلبات') : ''}<small>${refreshed}</small></div>
      <button type="button" class="btn light refresh-btn ${state.ordersRefreshing || state.ordersLoading ? 'is-refreshing' : ''}" data-action="orders-refresh" ${state.ordersRefreshing ? 'disabled aria-busy="true"' : ''}>${icon('refresh')}<span>${state.ordersRefreshing ? 'بنحدّث…' : 'تحديث'}</span></button>
    </section>
    ${state.user.role === 'captain' ? `
      ${state.user.verificationStatus !== 'verified' ? '<div class="notice-card"><b>قيد المراجعة</b><p>سنراجع بياناتك، ثم تظهر لك الطلبات المتاحة.</p><button class="btn wide" data-view="profileData">بيانات التحقق</button></div>'
      : `<section>${sectionHead('متاحة دلوقتي')}${captainOpenOrdersView()}</section>`}` : ''}
    <div class="filter-tabs" role="tablist" aria-label="${seesAllOrders ? 'كل الطلبات' : 'طلباتي'}">
      ${tabs.map(([value, label, count]) => `<button type="button" role="tab" id="orders-tab-${value}" data-orders-filter="${value}" class="${state.ordersFilter === value ? 'active' : ''}" aria-selected="${state.ordersFilter === value}" aria-controls="orders-panel" tabindex="${state.ordersFilter === value ? '0' : '-1'}">${label}<span class="tab-count">${count}</span></button>`).join('')}
    </div>
    <section id="orders-panel" role="tabpanel" aria-labelledby="orders-tab-${state.ordersFilter}" tabindex="0">${sectionHead(state.user.role === 'captain' ? 'طلباتي' : seesAllOrders ? 'كل الطلبات' : state.ordersFilter === 'done' ? 'طلباتك السابقة' : 'سجل الطلبات')}
    ${state.myOrdersError ? `<div class="notice-card compact" role="alert"><b>${seesAllOrders ? 'كل الطلبات ما اتحدّثتش' : 'طلباتك ما اتحدّثتش'}</b><p>${esc(state.myOrdersError)}</p><button type="button" class="btn light small-btn" data-action="orders-refresh">حاول تاني</button></div>` : ''}
    ${!state.ordersLoaded && !state.myOrdersError ? skeletonCards(3, 'بنحمّل طلباتك') : mine.length ? (() => { const f = firstCards(mine, 'mine'); return f.shown.map((order) => orderCard(order)).join('') + f.more; })() : state.ordersLoaded ? empty : ''}
    ${state.ordersLoaded ? loadMoreButton('mine', state.myOrdersHasMore, 'عرض طلبات أقدم') : ''}</section>`;
}

// Point-purchase attempt survives a network cut / reload on this device,
// scoped to the account, so retrying resolves the SAME purchase through
// its idempotency key instead of creating a second one. 24h matches the
// purchase expiry; a different account never restores it.
const pointPurchaseAttemptKey = () => `ingobia_point_purchase_attempt_${state.user?.id || ''}`;
function savePointPurchaseAttempt() {
  if (!state.user?.id || !state.pointPurchaseAttempt) return;
  safeStorageSet(pointPurchaseAttemptKey(), JSON.stringify({ ...state.pointPurchaseAttempt, savedAt: Date.now() }));
}
function restorePointPurchaseAttempt() {
  if (state.pointPurchaseAttempt || !state.user?.id) return;
  try {
    const saved = JSON.parse(safeStorageGet(pointPurchaseAttemptKey()) || 'null');
    if (saved?.idempotencyKey && Date.now() - Number(saved.savedAt || 0) < 24 * 60 * 60 * 1000) {
      state.pointPurchaseAttempt = { points: saved.points, paymentReference: saved.paymentReference || '',
        expectedAmount: saved.expectedAmount, idempotencyKey: saved.idempotencyKey };
      state.pointPurchaseUncertain = true;
    } else if (saved) safeStorageRemove(pointPurchaseAttemptKey());
  } catch { safeStorageRemove(pointPurchaseAttemptKey()); }
}
function clearPointPurchaseAttempt() {
  state.pointPurchaseAttempt = null; state.pointPurchaseUncertain = false; state.pointPurchaseCheckedMissing = false;
  if (state.user?.id) safeStorageRemove(pointPurchaseAttemptKey());
}
// Offline audit OF-1: order creation, negotiation (spends a point),
// direct accept and coupon redeem kept their idempotency key only in
// memory, so a lost response followed by closing/reloading the app —
// or a role switch, which clears attempts — minted a fresh key and a
// retry could duplicate the order/offer/redemption. The key now
// persists account-bound like the point-purchase attempt, keyed by a
// hash of the exact attempt signature (the signature itself can carry
// addresses, so it is never stored). Editing the attempt changes the
// hash and starts a genuinely new key; success clears the record.
const PERSISTED_ATTEMPT_TTL_MS = {
  orderCreate: ORDER_DRAFT_TTL_MS,
  negotiate: 24 * 60 * 60 * 1000,
  directAccept: 24 * 60 * 60 * 1000,
  couponRedeem: 24 * 60 * 60 * 1000,
};
const persistedAttemptKey = (kind) => `ingobia_attempt_${kind}_${state.user?.id || ''}`;
function attemptSignatureHash(signature) {
  let djb = 5381; let fnv = 0x811c9dc5;
  for (let i = 0; i < signature.length; i += 1) {
    const code = signature.charCodeAt(i);
    djb = ((djb * 33) ^ code) >>> 0;
    fnv = Math.imul(fnv ^ code, 0x01000193) >>> 0;
  }
  return `${signature.length}:${djb.toString(36)}:${fnv.toString(36)}`;
}
function resolvePersistedAttempt(kind, signature, current) {
  if (current?.signature === signature && current.idempotencyKey) return current;
  const sigHash = attemptSignatureHash(signature);
  if (state.user?.id) {
    try {
      const saved = JSON.parse(safeStorageGet(persistedAttemptKey(kind)) || 'null');
      if (saved?.sigHash === sigHash
        && /^[A-Za-z0-9._:-]{8,160}$/.test(String(saved.idempotencyKey || ''))
        && Date.now() - Number(saved.savedAt || 0) < PERSISTED_ATTEMPT_TTL_MS[kind]
        && Number(saved.savedAt || 0) <= Date.now()) {
        return { signature, idempotencyKey: saved.idempotencyKey };
      }
      if (saved && saved.sigHash !== sigHash) safeStorageRemove(persistedAttemptKey(kind));
    } catch { safeStorageRemove(persistedAttemptKey(kind)); }
  }
  const attempt = { signature, idempotencyKey: idempotencyKey() };
  if (state.user?.id) {
    safeStorageSet(persistedAttemptKey(kind), JSON.stringify({
      sigHash, idempotencyKey: attempt.idempotencyKey, savedAt: Date.now(),
    }));
  }
  return attempt;
}
function clearPersistedAttempt(kind) {
  if (state.user?.id) safeStorageRemove(persistedAttemptKey(kind));
}
function pointPrice() { return Number(state.points?.extraPointPrice ?? state.config?.extraNegotiationPrice ?? 5); }
function pointsView() {
  if (state.user?.role !== 'captain') return '<div class="empty-card"><b>دي صفحة الكباتن</b></div>';
  const p = state.points || {};
  // Earnings come from the server summary only (all completed orders,
  // Cairo periods). No summary = no invented zero and no page-local sum.
  const summary = state.myOrdersSummary;
  const gross = summary?.grossFare ?? null;
  const fees = summary?.platformFees ?? null;
  const completedCount = summary?.completedOrders ?? null;
  const periods = state.myOrdersSummary?.periods;
  const periodCards = periods ? [['النهارده', periods.today], ['آخر 7 أيام', periods.last7Days],
    ['الشهر ده', periods.month], ['الإجمالي', periods.total]] : [];
  restorePointPurchaseAttempt();
  const attempt = state.pointPurchaseAttempt;
  const shownPoints = attempt?.points || 1;
  return `<section class="page-title"><h1>أرباحي ونقاطي</h1></section>
    ${state.myOrdersError ? `<div class="notice-card compact" role="alert"><b>أرباحك ما اتحدّثتش</b><p>${esc(state.myOrdersError)}</p><button type="button" class="btn light small-btn" data-action="orders-refresh">حاول تاني</button></div>` : ''}
    <section class="earnings-card"><small>صافي الطلبات المكتملة${state.myOrdersError && summary ? ' (آخر أرقام وصلتنا)' : ''}</small><b>${summary ? egp(summary.netEarnings) : '—'}</b>
      ${summary ? `<div><span>أجور ${egp(gross)}</span><span>رسوم قياسية ${egp(summary.standardPlatformFees ?? fees)}</span><span>إعفاء/تخفيض رسوم ${egp(summary.feeRelief ?? 0)}</span><span>رسوم محصلة ${egp(fees)}</span><span>${completedCount} طلب</span></div>` : '<div><span>مش قادرين نجيب أرباحك دلوقتي</span></div>'}</section>
    ${summary?.captainDebt ? `<section class="earnings-card"><small>اللي عليك لانجوبيا</small><b>${egp(summary.captainDebt.debt)}</b><div><span>اتجمع ${egp(summary.captainDebt.accrued)}</span><span>سددت ${egp(summary.captainDebt.settled)}</span><span>سقف المديونية ${egp(summary.captainDebt.limit)}</span><span>طلبات مجانية باقية النهارده ${summary.captainDebt.dailyFree?.remainingToday ?? 0} من 3</span></div>${summary.captainDebt.blocked ? '<p role="alert">عديت سقف 50 جنيه: مفيش طلبات جديدة لحد ما تسدد وتنزل تحته، والجاري يكمل.</p>' : '<p>أول 3 مكتملة يوميًا بلا رسوم كابتن.</p>'}</section>` : ''}
    ${summary?.fareCreditApplied ? `<p class="one-line">رصيد كوبونات العملاء في طلباتك المكتملة ${egp(summary.fareCreditApplied)}؛ ده مبلغ تحملته المنصة ومش مخصوم من أجرتك ولا من صافيك.</p>` : ''}
    ${summary && !completedCount ? '<p class="one-line">لسه مفيش أرباح — أول ما تخلّص طلب، صافيّه هيظهر هنا بعد رسوم المنصة.</p>' : ''}
    <p class="one-line">الصافي ده سجل طلباتك المكتملة بعد رسوم المنصة، ومش وعد بموعد تحويل أو سحب.</p>
    ${periodCards.length ? `<section aria-label="أرباحي بالفترة"><div class="tool-label">${icon('wallet')}<b>صافي أرباحي</b><span>بتوقيت القاهرة</span></div>
      <div class="stat-grid">${periodCards.map(([label, period]) => `<div class="stat-card"><b>${egp(period?.netEarnings ?? 0)}</b><small>${label} · ${period?.completedOrders || period?.priorOrderFeeAdjustments ? `${period.completedOrders} طلب · أجور ${egp(period.grossFare)} · رسوم محصلة ${egp(period.platformFees)}${period.feeRelief ? ` · إعفاء/تخفيض ${egp(period.feeRelief)}` : ''}${period.priorOrderFeeAdjustments ? ` · تعديلات رسوم طلبات قبل الفترة ${egp(period.priorOrderFeeAdjustments)}` : ''}` : 'مفيش طلبات خلصت في الفترة دي'}${period?.negotiationPointsUsed?.paid ? ` · ${period.negotiationPointsUsed.paid} نقطة تفاوض مدفوعة استعملتها في الفترة (مدفوعة قبل كده ومش مخصومة من الصافي تاني)` : ''}${period?.negotiationPointsUsed?.free ? ` · ${period.negotiationPointsUsed.free} محاولة تفاوض مجانية` : ''}</small></div>`).join('')}</div></section>` : ''}
    <section class="stat-grid">
      <div class="stat-card"><b>${p.freeRemaining ?? 0}/${p.freeTotal ?? 3}</b><small>تفاوض مجاني اليوم${p.freeResetsAt ? ` · يرجع ${formatDateTime(p.freeResetsAt)} بتوقيت القاهرة` : ''}</small></div>
      <div class="stat-card"><b>${p.paidBalance ?? 0}</b><small>نقطة مدفوعة</small></div>
      ${Number(p.heldPoints || 0) ? `<div class="stat-card"><b>${esc(p.heldPoints)}</b><small>نقطة معلقة من شراء متنازع عليه أو مسترد، هتتسوى من نقاطك الجاية</small></div>` : ''}
      <div class="stat-card"><b>${state.user.feeExemptOrders || 0}</b><small>طلب معفى من الرسوم</small></div>
    </section>
    <p class="one-line">${negotiationCostText()}</p>
    ${(p.feeRelief?.options || []).length ? `<section class="form-card"><h2>إعفاءاتك الحالية</h2>${p.feeRelief.options.map((option) => `<div class="fee-line"><span>${option.kind === 'percent' ? `خصم ${option.amount}٪ من رسوم المنصة` : option.kind === 'fixed' ? `خصم ${egp(option.amount)} من رسوم المنصة` : option.kind === 'daily_free' ? `أول 3 مكتملة النهارده بلا رسوم كابتن، باقي ${option.ordersRemaining} طلب` : option.kind === 'time' ? 'إعفاء كامل لمدة محددة' : `إعفاء كامل لـ${option.ordersRemaining ?? state.user.feeExemptOrders ?? 0} طلب`}${option.expiresAt ? ` · حتى ${formatDateTime(option.expiresAt)}` : ''}</span><b>${option.consumable ? 'يُستهلك عند الإكمال' : 'لا يستهلك طلبًا معفى'}</b></div>`).join('')}<p class="one-line">المجاني اليومي الأول، فلا يستهلك كوبون/هدية/خصم.</p></section>` : ''}
    <section class="form-card"><h2>زوّد نقاط التفاوض</h2>
      <p class="one-line">النقطة بـ${egp(pointPrice())} وتديك محاولة تفاوض واحدة. النقاط المشتراة لا ترفع الثقة ولا الترتيب.</p>
      ${state.pointPurchaseUncertain && attempt ? `<div class="notice-card compact" role="alert"><b>مش متأكدين طلب الشراء وصل ولا لأ</b><p>النت قطع وقت الإرسال. اسأل تاني وهنحسمها من عندنا، ومش هيتكرر الطلب ولا هيتخصم مرتين.</p><button type="button" class="btn light small-btn" data-action="point-purchase-check" ${state.pointPurchaseChecking ? 'disabled aria-busy="true"' : ''}>${state.pointPurchaseChecking ? 'بنتأكد…' : 'اسأل تاني عن حالة الشراء'}</button></div>` : ''}
      <form id="buy-points-form" class="inline-form"><div><label for="points-count">عدد النقاط</label>
      <input id="points-count" name="points" type="number" min="1" max="100" step="1" value="${esc(shownPoints)}" required inputmode="numeric"></div>
      <div><label for="points-transfer-reference">مرجع التحويل إن حوّلت</label>
      <input id="points-transfer-reference" name="paymentReference" maxlength="120" autocomplete="off" placeholder="رقم عملية التحويل" aria-describedby="points-reference-hint" value="${esc(attempt?.paymentReference || '')}">
      <small id="points-reference-hint">رقم عملية التحويل بس — متكتبش رقم الكارت ولا رمزه.</small></div>
      <p class="one-line" id="points-total" aria-live="polite">هتدفع ${egp(shownPoints * pointPrice())} مقابل ${shownPoints} نقطة. مفيش رسوم تانية.</p>
      <button class="btn amber">اشتري نقاط</button></form>
      <p class="one-line">طلب الشراء صالح 24 ساعة، والنقاط تُضاف بعد تأكيد الدفع فقط.</p>
    </section>
    <section class="form-card"><h2>رسوم المنصة</h2>
      ${(state.config?.feeTiers || []).map((t) => `<div class="fee-line"><span>أجرة ${t.minFare}–${t.maxFare ?? 'أكتر'} ج</span><b>${t.fee === 0 ? 'إعفاء' : egp(t.fee)}</b></div>`).join('')}
      ${feeTierAbove200() ? '' : '<p class="one-line"><b>أجرة 201 ج:</b> مش مغطاة بشريحة رسوم حاليًا، فالأجرة فوق 200 مش هتتقبل إلا لو الشريحة المعلنة بتغطيها.</p>'}
      <p class="one-line">أول 3 مكتملة يوميًا بلا رسوم كابتن. بعدها رسومك بلا خصم/هدية/كوبون + رسم العميل = مديونية بسقف 50 جنيه.</p></section>`;
}
function rankingsView() {
  const captains = Array.isArray(state.rankings) ? state.rankings.slice(0, 100) : null;
  const ratingText = (c) => ratingSummaryText(c.stats);
  const list = captains?.length ? `<ol class="rank-list" aria-label="ترتيب أفضل الكباتن">${captains.map((c, i) => `<li class="rank-line">
      <span class="rank-num" aria-hidden="true">${i + 1}</span>
      ${c.id ? `<button type="button" class="rank-open" data-action="captain-profile-open" data-id="${esc(c.id)}" aria-label="المركز ${i + 1}: ${esc(c.name)}، ${c.stats?.completedOrders ?? 0} طلب خلص، ${esc(ratingText(c))}. دوس عشان تشوف ملف الكابتن">
        ${captainAvatarHtml(c, c.name)}
        <span class="rank-open-text"><b>${esc(c.name)}</b><small>${c.stats?.completedOrders ?? 0} طلب خلص · ${esc(ratingText(c))}${c.trust?.label ? ` · ${esc(c.trust.label)}` : ''}</small>
        ${(c.trust?.badges || []).slice(0, 3).map((b) => `<span class="trust-chip">${esc(b.label)}</span>`).join('')}<small class="captain-open-hint">دوس عشان تشوف ملفه</small></span>
      </button>` : `${captainAvatarHtml(c, c.name)}
      <div><b>${esc(c.name)}</b><small>${c.stats?.completedOrders ?? 0} طلب خلص · ${esc(ratingText(c))}${c.trust?.label ? ` · ${esc(c.trust.label)}` : ''}</small>
      ${(c.trust?.badges || []).slice(0, 3).map((b) => `<span class="trust-chip">${esc(b.label)}</span>`).join('')}</div>`}
      <b aria-label="نقاط الثقة ${Number.isFinite(Number(c.trust?.score ?? c.rankingScore)) ? (c.trust?.score ?? c.rankingScore) : 'غير ظاهرة'} من 100">${Number.isFinite(Number(c.trust?.score ?? c.rankingScore)) ? `${c.trust?.score ?? c.rankingScore}/100` : '—'}</b></li>`).join('')}</ol>` : '';
  const body = captains === null && !state.rankingsError
    ? skeletonCards(3, 'بنحمّل أفضل الكباتن')
    : captains === null && state.rankingsError
      ? `<div class="empty-card" role="alert"><b>مش قادرين نجيب القايمة دلوقتي</b><small>ده مش معناه إن مفيش كباتن وصلوا الحد.</small><button type="button" class="btn light small-btn" data-action="rankings-retry">جرّب تاني</button></div>`
      : captains?.length
        ? `${state.rankingsError ? `<div class="notice-card compact" role="alert"><b>القايمة ما اتحدّثتش</b><p>اللي ظاهر آخر قايمة وصلتنا.</p><button type="button" class="btn light small-btn" data-action="rankings-retry" ${state.rankingsLoading ? 'disabled aria-busy="true"' : ''}>${state.rankingsLoading ? 'بنحدّث…' : 'جرّب تاني'}</button></div>` : ''}${list}`
        : '<div class="empty-card"><b>لسه مفيش كباتن وصلوا الحد</b><small>أول ظهور بعد 50 طلبًا فعّالًا موثقًا.</small></div>';
  return `<section class="page-title"><h1>أفضل الكباتن</h1>
    <p>شرط الظهور: 50 طلبًا فعّالًا موثقًا على الأقل، وتكرار نفس العميل بوزن أقل. الكابتن الموقوف عن الطلبات مش بيظهر.</p>
    <p>الترتيب بنقاط الثقة أولًا، وهي من طلبات مكتملة وتقييم وإلغاء ذاتي والتزام بالوقت وتحقق ووقائع مثبتة. عند التعادل: الطلبات الفعّالة، ثم متوسط التقييم وعدد التقييمات، ثم الطلبات المكتملة، ثم الاسم الأول بترتيب ثابت ما بيتبدلش بين تحديثين.</p>
    <p>مفيش ترتيب مدفوع ولا اشتراك ولا كابتن مميز، وشراء نقاط التفاوض لا يرفع الترتيب.</p></section>
    <section class="form-card" ${state.rankingsLoading && captains === null ? 'aria-busy="true"' : ''}>${body}</section>`;
}
/* ----- Captain public face: photo choice, light CSS/SVG 3D avatars,
   full public profile, and the admin/developer hiring queue ----- */
// Required identity set (P1 contract) plus the optional public photo.
// Older vehicle/licence uploads stay available as optional fields so an
// already-uploaded document is never stranded, but they no longer block.
const CAPTAIN_REQUIRED_DOCUMENTS = [
  ['national_id_front', 'بطاقة أمام', 'صوّر وش البطاقة، وخلي الاسم والصورة واضحين'],
  ['national_id_back', 'بطاقة خلف', 'صوّر ضهر البطاقة كله من غير ما تقص حاجة'],
  ['selfie_front', 'سيلفي أمام', 'بص للكاميرا على طول، وخلي وشك كله باين'],
  ['selfie_left', 'سيلفي شمال', 'لف وشك شمال شوية وصوّر نفسك'],
  ['selfie_right', 'سيلفي يمين', 'لف وشك يمين شوية وصوّر نفسك'],
  ['driving_license', 'رخصة القيادة ', 'صورة واضحة وسارية'],
  ['vehicle_license', 'رخصة الوسيلة ', 'صورة واضحة وسارية'],
  ['vehicle_photo', 'صورة الوسيلة ', 'صورة واضحة لوسيلتك من بره'],
];
const CAPTAIN_OPTIONAL_DOCUMENTS = [
  ['driver_operation_card', 'كارت تشغيل السائق (اختياري حاليًا)', 'ارفعها لو معاك، ومش هتوقف اعتماد حسابك'],
  ['vehicle_operation_permit', 'تصريح تشغيل المركبة (اختياري حاليًا)', 'ارفعها لو معاك، ومش هتوقف اعتماد حسابك'],
  ['profile_photo', 'صورة شخصية (اختياري)', 'دي الصورة اللي ممكن تظهر للناس، لو اخترت كده من تحت'],
];
const CAPTAIN_ALL_DOCUMENT_TYPES = [...CAPTAIN_REQUIRED_DOCUMENTS, ...CAPTAIN_OPTIONAL_DOCUMENTS]
  .map(([type]) => type);
// Eight hand-drawn SVG captains (gradients + shading give the 3D feel;
// no library, no image download, a few hundred bytes each).
const AVATAR_3D_OPTIONS = [
  { id: 'avatar-1', label: 'الكابتن الأخضر', bg: ['#bfe8dd', '#5fb3a1'], shirt: '#0f766e', cap: '#0b4f49', skin: '#c98a5e', hair: '#2b2118', style: 'cap' },
  { id: 'avatar-2', label: 'الكابتن الأزرق', bg: ['#c7ddf7', '#6f9fd8'], shirt: '#2563eb', cap: '#1e40af', skin: '#8a5a3b', hair: '#171310', style: 'cap', beard: true },
  { id: 'avatar-3', label: 'الكابتن البرتقالي', bg: ['#fde3bd', '#f2a65a'], shirt: '#ea580c', cap: '#9a3412', skin: '#e0aa7e', hair: '#4a2c14', style: 'helmet' },
  { id: 'avatar-4', label: 'الكابتن البنفسجي', bg: ['#e3d4f7', '#9a7fd4'], shirt: '#7c3aed', cap: '#5b21b6', skin: '#a9714b', hair: '#241a12', style: 'hair', glasses: true },
  { id: 'avatar-5', label: 'الكابتن الأحمر', bg: ['#f8cfc9', '#e07a6b'], shirt: '#dc2626', cap: '#991b1b', skin: '#d99c72', hair: '#33241a', style: 'cap', glasses: true },
  { id: 'avatar-6', label: 'الكابتن الذهبي', bg: ['#f7ecc4', '#dfb84f'], shirt: '#b45309', cap: '#92400e', skin: '#7c4f30', hair: '#120e0a', style: 'helmet', beard: true },
  { id: 'avatar-7', label: 'الكابتن الوردي', bg: ['#f9d7e8', '#e58bb8'], shirt: '#db2777', cap: '#9d174d', skin: '#e8b48c', hair: '#3a2417', style: 'hair' },
  { id: 'avatar-8', label: 'الكابتن الرمادي', bg: ['#dbe4ea', '#8fa6b5'], shirt: '#475569', cap: '#334155', skin: '#b57e56', hair: '#1d1712', style: 'cap', beard: true, glasses: true },
];
function avatar3dVariant(avatar3dId) {
  const found = AVATAR_3D_OPTIONS.find((option) => option.id === avatar3dId);
  if (found) return found;
  // An id this build does not know still renders a stable captain
  // instead of a blank hole.
  const seed = [...String(avatar3dId || 'avatar-1')]
    .reduce((sum, ch) => sum + ch.charCodeAt(0), 0);
  return AVATAR_3D_OPTIONS[seed % AVATAR_3D_OPTIONS.length];
}
function avatar3dSvg(avatar3dId, label = '') {
  const v = avatar3dVariant(avatar3dId);
  const gid = `av3d-${v.id}`;
  const headgear = v.style === 'helmet'
    ? `<path d="M28 42a20 19 0 0 1 40 0z" fill="${v.cap}"/><rect x="25" y="41" width="46" height="6" rx="3" fill="${v.cap}"/><ellipse cx="40" cy="31" rx="8" ry="4.5" fill="#fff" opacity=".35" transform="rotate(-18 40 31)"/>`
    : v.style === 'hair'
      ? `<path d="M28 44c-1-13 8-21 20-21s21 8 20 21c-4-8-10-11-20-11s-16 3-20 11z" fill="${v.hair}"/>`
      : `<path d="M29 41a19 17 0 0 1 38 0z" fill="${v.cap}"/><path d="M24 42h48a4 4 0 0 1-4 6H28a4 4 0 0 1-4-6z" fill="${v.cap}"/><circle cx="48" cy="25" r="3.4" fill="${v.shirt}"/><ellipse cx="40" cy="32" rx="7" ry="3.6" fill="#fff" opacity=".3" transform="rotate(-16 40 32)"/>`;
  return `<svg class="avatar-3d" viewBox="0 0 96 96" role="img" aria-label="${esc(label || v.label)}" focusable="false">
    <defs><radialGradient id="${gid}" cx="35%" cy="28%" r="85%">
      <stop offset="0%" stop-color="${v.bg[0]}"/><stop offset="100%" stop-color="${v.bg[1]}"/>
    </radialGradient></defs>
    <rect width="96" height="96" fill="url(#${gid})"/>
    <ellipse cx="48" cy="90" rx="26" ry="5" fill="#000" opacity=".16"/>
    <path d="M18 96c2-16 14-24 30-24s28 8 30 24z" fill="${v.shirt}"/>
    <path d="M18 96c2-16 14-24 30-24v24z" fill="#fff" opacity=".12"/>
    <path d="M40 72h16l-8 10z" fill="#fff" opacity=".85"/>
    <rect x="42" y="60" width="12" height="14" rx="5" fill="${v.skin}"/>
    <rect x="42" y="60" width="12" height="7" rx="3.5" fill="#000" opacity=".14"/>
    <circle cx="28.5" cy="48" r="4.6" fill="${v.skin}"/><circle cx="67.5" cy="48" r="4.6" fill="${v.skin}"/>
    <ellipse cx="48" cy="47" rx="19.5" ry="21" fill="${v.skin}"/>
    <ellipse cx="40" cy="38" rx="9" ry="12" fill="#fff" opacity=".16"/>
    ${v.beard ? `<path d="M31 52c1 13 8 19 17 19s16-6 17-19c-4 6-9 8-17 8s-13-2-17-8z" fill="${v.hair}"/>` : ''}
    ${headgear}
    <circle cx="41" cy="49" r="2.1" fill="#241a12"/><circle cx="55" cy="49" r="2.1" fill="#241a12"/>
    ${v.glasses ? `<g fill="none" stroke="#241a12" stroke-width="2"><rect x="34" y="44" width="13" height="10" rx="3.5"/><rect x="49" y="44" width="13" height="10" rx="3.5"/><path d="M47 48h2"/></g>` : ''}
    <path d="M48 51v4" stroke="#00000033" stroke-width="2" stroke-linecap="round"/>
    <path d="M42 60c2 2.6 10 2.6 12 0" fill="none" stroke="#7c3f21" stroke-width="2.4" stroke-linecap="round"/>
    <circle cx="35" cy="57" r="3" fill="#e8836b" opacity=".35"/><circle cx="61" cy="57" r="3" fill="#e8836b" opacity=".35"/>
  </svg>`;
}
// A public photo may arrive as an inline data image or an https URL;
// anything else (javascript:, protocol-relative, quotes) never renders.
function safeProfilePhotoSrc(value) {
  const dataUrl = safeImageDataUrl(value);
  if (dataUrl) return dataUrl;
  const text = String(value || '').trim();
  if (/^https:\/\/[^\s"'<>]+$/.test(text)) return text;
  if (/^\/(?!\/)[^\s"'<>]*$/.test(text)) return text;
  return '';
}
function captainAvatarHtml(person, name = '', sizeClass = '') {
  const photoHidden = person?.profilePhotoVisibility === 'hidden' || person?.profilePhotoDataUrlVisibility === 'hidden';
  const photo = photoHidden ? '' : safeProfilePhotoSrc(person?.profilePhoto || person?.profilePhotoDataUrl);
  if (photo) {
    return `<span class="avatar avatar-photo ${sizeClass}"><img src="${esc(photo)}" alt="صورة الكابتن ${esc(name || '')}" loading="lazy" decoding="async"></span>`;
  }
  if (person?.avatar3dId) {
    return `<span class="avatar avatar-photo ${sizeClass}" aria-hidden="true">${avatar3dSvg(person.avatar3dId)}</span>`;
  }
  return `<span class="avatar ${sizeClass}" aria-hidden="true">${esc(String(name || 'ك').trim().charAt(0) || 'ك')}</span>`;
}
async function loadCaptainProfile(id) {
  if (!id || state.captainProfileLoading) return;
  state.captainProfileLoading = true;
  state.captainProfileError = '';
  try {
    const data = await api(`/api/captains/${encodeURIComponent(id)}/profile`);
    if (String(state.captainProfileId) !== String(id)) return;
    if (!data?.captain) throw new Error('captain_profile_unavailable');
    state.captainProfile = data.captain;
  } catch (error) {
    if (String(state.captainProfileId) !== String(id)) return;
    state.captainProfileError = friendlyErrorMessage(error, 'مش قادرين نجيب ملف الكابتن دلوقتي.');
  } finally {
    if (String(state.captainProfileId) === String(id)) state.captainProfileLoading = false;
    if (state.view === 'captainProfile') render(false);
  }
}
function captainStarsHtml(stars) {
  const value = Math.max(0, Math.min(5, Math.round(Number(stars) || 0)));
  return `<span class="captain-stars" role="img" aria-label="${value} من 5 نجوم"><span aria-hidden="true">${value}/5</span></span>`;
}
function captainProfileView() {
  // Public face: a guest browsing أفضل الكباتن can open it too; if the
  // service refuses, the error card below says so honestly.
  const backView = KNOWN_VIEWS.has(state.captainProfileReturn)
    && state.captainProfileReturn !== 'captainProfile'
    ? state.captainProfileReturn : 'rankings';
  const back = `<section class="page-title subview-head"><button type="button" class="ghost small-btn" data-view="${backView}">رجوع</button><h1>ملف الكابتن${helpBtn('ملف الكابتن')}</h1></section>`;
  const captain = state.captainProfile;
  if (!state.captainProfileId) {
    return back + '<div class="empty-card"><b>اختر كابتن الأول</b><small>دوس على أي كابتن في أفضل الكباتن أو في عرض وصلّك، وملفه هيفتح هنا.</small><button type="button" class="btn light" data-view="rankings">أفضل الكباتن</button></div>';
  }
  if (!captain && state.captainProfileLoading) {
    return back + skeletonCards(3, 'بنحمّل ملف الكابتن');
  }
  if (!captain) {
    return back + `<div class="empty-card" role="alert"><b>مش قادرين نجيب ملف الكابتن دلوقتي</b><small>${esc(state.captainProfileError || 'جرّب تاني بعد شوية.')}</small><button type="button" class="btn light" data-action="captain-profile-retry">جرّب تاني</button></div>`;
  }
  const firstName = captain.firstName || String(captain.name || 'كابتن').trim().split(/\s+/)[0];
  const rank = captain.activityRank;
  const rankLabel = typeof rank === 'string' ? rank : rank?.label;
  const rankProgress = Number(rank?.progressPercent);
  const orders = captain.completedOrders || {};
  const rating = captain.rating || {};
  const ratingCount = Number(rating.count ?? rating.ratingsCount ?? 0);
  const ratingAverageRaw = rating.average ?? rating.averageRating;
  const ratingAverage = ratingAverageRaw === null || ratingAverageRaw === undefined ? null : Number(ratingAverageRaw);
  const highest = captain.highestRank || captain.highestActivityRank;
  const ratings = asArray(captain.ratings);
  return `${back}
    <section class="form-card captain-profile-hero">
      ${captainAvatarHtml(captain, firstName, 'large captain-profile-avatar')}
      <div class="captain-profile-name"><h2>${esc(firstName)}</h2>
        ${rankLabel ? `<span class="badge">${esc(rankLabel)}</span>` : ''}
        ${highest?.label ? `<small>أعلى رتبة وصلها${helpBtn('أعلى رتبة')}: <b>${esc(highest.label)}</b>${Number(highest.times ?? highest.reachedCount) > 0 ? ` · وصلها ${Number(highest.times ?? highest.reachedCount)} ${Number(highest.times ?? highest.reachedCount) === 1 ? 'مرة' : 'مرات'}` : ''}</small>` : ''}
      </div>
      ${Number.isFinite(rankProgress) ? `<div class="activity-progress captain-profile-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.max(0, Math.min(100, rankProgress))}" aria-label="تقدم مستوى النشاط"><span style="width:${Math.max(0, Math.min(100, rankProgress))}%"></span></div>` : ''}
      <p class="one-line">بنعرض الاسم الأول بس، عشان خصوصية الكابتن.</p>
    </section>
    <section class="stat-grid captain-profile-stats" aria-label="طلبات الكابتن اللي خلصها">
      <div class="stat-card"><b>${Number(orders.total || 0)}</b><small>طلب خلصه كله</small></div>
      <div class="stat-card"><b>${Number(orders.monthly || 0)}</b><small>طلب الشهر ده</small></div>
      <div class="stat-card"><b>${Number(orders.weekly || 0)}</b><small>طلب آخر 7 أيام</small></div>
    </section>
    <section class="form-card"><h2>تقييم الناس له</h2>
      ${ratingCount && ratingAverage !== null && Number.isFinite(ratingAverage)
        ? `<p class="captain-rating-summary">${captainStarsHtml(ratingAverage)} <b>${ratingAverage.toFixed(1)} من 5</b> · من ${ratingCount} ${ratingCount === 1 ? 'تقييم' : 'تقييمات'}</p>`
        : ratingCount
          ? `<p class="one-line">عنده ${ratingCount} ${ratingCount === 1 ? 'تقييم ظاهر' : 'تقييمات ظاهرة'}، والمتوسط لسه مش ظاهر.</p>`
          : '<p class="one-line">لسه مفيش تقييمات ظاهرة للكابتن ده.</p>'}
      ${ratings.length ? `<div class="captain-ratings">${ratings.map((item) => `<article class="captain-rating">
          <div class="captain-rating-head">${captainStarsHtml(item.stars)}${item.createdAt ? `<small>${esc(formatDateOnly(item.createdAt))}</small>` : ''}</div>
          ${asArray(item.tags).length ? `<div class="trust-chips">${asArray(item.tags).slice(0, 5).map((tag) => `<span class="trust-chip">${esc(tag)}</span>`).join('')}</div>` : ''}
          ${item.comment ? `<p>${esc(item.comment)}</p>` : ''}
        </article>`).join('')}</div>`
        : '<p class="one-line">تعليقات الناس على الكابتن هتظهر هنا أول ما توصله تقييمات.</p>'}
    </section>`;
}
function captainPresentationCard() {
  if (state.user?.role !== 'captain') return '';
  const visibility = state.user.profilePhotoVisibility === 'public' ? 'public' : 'hidden';
  const currentAvatarId = state.user.avatar3dId || 'avatar-1';
  const avatarOptions = AVATAR_3D_OPTIONS.some((option) => option.id === currentAvatarId)
    ? AVATAR_3D_OPTIONS
    : [{ ...avatar3dVariant(currentAvatarId), id: currentAvatarId, label: 'أفاتارك الحالي' }, ...AVATAR_3D_OPTIONS];
  const photoDoc = state.captainDocuments.find((doc) => doc.documentType === 'profile_photo'
    && ['pending', 'approved'].includes(doc.status));
  const hasPhoto = Boolean(photoDoc || safeProfilePhotoSrc(state.user.profilePhoto));
  return `<section class="form-card captain-presentation">
    <h2>صورتك اللي الناس تشوفها${helpBtn('صورتك اللي الناس تشوفها')}</h2>
    <p class="one-line">العميل بيشوفك في العرض وفي ملفك. اختار صورتك الحقيقية تظهر، ولا تفضل مخفية ويظهر الأفاتار مكانها.</p>
    ${hasPhoto ? '' : '<p class="one-line">لسه ما رفعتش صورة حسابك. ارفعها من «صورة شخصية (اختياري)» فوق، وبعدين اختار تظهر ولا لأ.</p>'}
    <form id="profile-presentation-form">
      <span class="field-label">صورتك الحقيقية</span>
      <div class="presentation-choice" role="radiogroup" aria-label="صورتك الحقيقية تظهر للناس ولا تفضل مخفية">
        <label class="presentation-option"><input type="radio" name="profilePhotoVisibility" value="public" ${visibility === 'public' ? 'checked' : ''} required>
          <span><b>تظهر للناس</b><small>العميل هيشوف صورتك الحقيقية في العرض وملفك</small></span></label>
        <label class="presentation-option"><input type="radio" name="profilePhotoVisibility" value="hidden" ${visibility === 'hidden' ? 'checked' : ''} required>
          <span><b>تفضل مخفية</b><small>محدش هيشوف صورتك، والأفاتار هيظهر مكانها</small></span></label>
      </div>
      <span class="field-label">اختار الأفاتار بتاعك${helpBtn('الأفاتار')}</span>
      <div class="avatar-choice-grid" role="radiogroup" aria-label="اختار الأفاتار بتاعك">
        ${avatarOptions.map((option) => `<label class="avatar-choice">
          <input type="radio" name="avatar3dId" value="${esc(option.id)}" ${option.id === currentAvatarId ? 'checked' : ''} required>
          <span class="avatar-choice-art">${avatar3dSvg(option.id, option.label)}</span>
          <small>${esc(option.label)}</small>
        </label>`).join('')}
      </div>
      <button class="btn wide">حفظ شكلي للناس</button>
    </form>
  </section>`;
}
function menuRow(view, ic, title, sub = '') {
  return `<button class="menu-row" data-view="${view}">${icon(ic)}<span><b>${title}</b>${sub ? `<small>${sub}</small>` : ''}</span>${icon('chevron')}</button>`;
}

function genderRadioChoice(name = 'gender', current = state.user?.gender || '') {
  return `<span class="field-label" id="${name}-label">النوع</span>
    <div class="profile-gender-choice" role="radiogroup" aria-labelledby="${name}-label">
      ${[['female', 'ست'], ['male', 'راجل']].map(([value, label]) => `<label class="${current === value ? 'active' : ''}"><input type="radio" name="${name}" value="${value}" ${current === value ? 'checked' : ''} required><span>${label}</span></label>`).join('')}
    </div>`;
}
function basicProfileFields(prefix) {
  return `<label for="${prefix}-name">الاسم بالكامل</label>
    <input id="${prefix}-name" name="name" required minlength="2" maxlength="80" autocomplete="name" value="${esc(state.user.name || '')}" placeholder="اسمك">
    <label for="${prefix}-phone">رقم الهاتف</label>
    <input id="${prefix}-phone" name="phone" required inputmode="tel" autocomplete="tel" value="${esc(state.user.phone || '')}" placeholder="01xxxxxxxxx">
    ${genderRadioChoice('gender')}`;
}
function customerProfileCard() {
  const incomplete = profileIncomplete();
  return `<section class="form-card profile-completion">
    <div class="completion-head"><div><h2>${incomplete ? 'كمّل بياناتك' : 'بياناتي'}</h2><p>${incomplete ? 'خطوة واحدة قبل إرسال أول طلب.' : 'راجع بياناتك وعدّلها وقت ما تحتاج.'}</p></div><span class="badge ${incomplete ? 'warn' : ''}">${incomplete ? 'لسه ناقص' : 'مكتملة'}</span></div>
    <form id="customer-profile-form">
      ${basicProfileFields('customer')}
      ${state.savedAddresses.length ? '' : `<label for="customer-address">عنوانك الأساسي <small>(اختياري)</small></label>
        <input id="customer-address" name="address" maxlength="300" autocomplete="street-address" placeholder="الشارع والمنطقة وعلامة مميزة">
        <label class="check-row"><input type="checkbox" name="saveAddress" value="1"> احفظه في عناويني المحفوظة واجعله الأساسي <small>(اختياري — من غير الاختيار ده مش هيتحفظ)</small></label>`}
      <button class="btn wide">${state.pendingCreate ? 'حفظ وكمّل طلبك' : 'حفظ البيانات'}</button>
    </form>
  </section>`;
}
function captainDocumentFields() {
  const byType = {}; for (const doc of state.captainDocuments) if (doc.status !== 'superseded' && !byType[doc.documentType]) byType[doc.documentType] = doc;
  const documentField = ([value, label, hint], optional = false) => {
    const doc = byType[value];
    const needsUpload = !optional && (!doc || ['rejected', 'expired'].includes(doc.status));
    const statusText = doc
      ? `${documentStatusLabel(doc.status)}${doc.expiresAt ? ` · ينتهي ${String(doc.expiresAt).slice(0, 10)}` : ''}${doc.status === 'rejected' && doc.reviewNote ? ` · سبب الرفض: ${doc.reviewNote}` : ''}`
      : 'لسه ما اترفعش';
    return `<div class="document-upload"><label for="document-${value}"><span><b>${label}</b><small>${hint}</small><small>صورة واضحة JPG أو PNG أو WebP، لا تقل عن 300×200 ولا تزيد عن 2 ميجا${optional ? ' · اختياري ولا يوقف اعتماد حسابك' : ''}</small><small class="document-upload-status" data-document-upload-status="${value}" aria-live="polite">${esc(statusText)}</small></span>
      <input id="document-${value}" type="file" name="document_${value}" accept="image/jpeg,image/png,image/webp" ${needsUpload ? 'required' : ''}></label>
      <img class="document-upload-preview" data-document-preview="${value}" alt="معاينة ${label}" hidden>
      ${doc ? `<button type="button" class="btn danger small-btn" data-action="delete-captain-document" data-id="${esc(doc.id)}">حذف الصورة</button>` : ''}</div>`;
  };
  return `<p class="one-line">صور البطاقة ووشك دي للإدارة بس عشان تتأكد إنك صاحب الحساب، ومش بتظهر للعملاء. لو انتهى مستند مطلوب، الطلبات الجديدة هتتوقف لحد ما تجدده ويُعتمد، والطلب الجاري فعلًا بيكمل لحد التسليم أو الوصول.</p><span class="field-label">مستندات التحقق المطلوبة${helpBtn('مستندات التحقق المطلوبة')}</span>
    <div class="document-grid">${CAPTAIN_REQUIRED_DOCUMENTS.map((type) => documentField(type)).join('')}</div>
    <span class="field-label">صور اختيارية</span>
    <p class="one-line">رفعها اختياري ولا يوقف اعتماد حسابك. صورتك الشخصية هي اللي ممكن تظهر للناس لو اخترت كده تحت.</p>
    <div class="document-grid">${CAPTAIN_OPTIONAL_DOCUMENTS.map((type) => documentField(type, true)).join('')}</div>
    <input type="hidden" name="documentReference" value="${esc(state.user.verificationDocumentReference || '')}">`;
}
function captainProfileCard() {
  const incomplete = captainProfileIncomplete();
  return `<section class="form-card profile-completion">
    <div class="completion-head"><div><h2>${incomplete ? 'كمّل بيانات الكابتن' : 'بيانات الكابتن والتحقق'}</h2><p>الطلبات هتظهر بعد مراجعة الإدارة واعتماد حسابك.</p></div><span class="badge ${state.user.verificationStatus === 'verified' ? '' : 'warn'}">${verificationLabel(state.user.verificationStatus)}</span></div>
    ${state.user.verificationNote ? `<div class="notice-card compact"><b>ملاحظة الإدارة</b><p>${esc(state.user.verificationNote)}</p></div>` : ''}
    <form id="verification-form">
      ${basicProfileFields('captain')}
      <span class="field-label">وسيلة النقل</span>
      <div class="vehicle-choice profile-vehicle-choice" role="radiogroup" aria-label="وسيلة النقل">
        ${[['taxi', 'تاكسي'], ['private_car', 'عربية ملاكي'], ['microbus', 'ميكروباص'], ['motorcycle', 'موتسيكل']].map(([value, label]) => `<label class="${state.user.vehicleType === value ? 'active' : ''}"><input type="radio" name="vehicleType" value="${value}" ${state.user.vehicleType === value ? 'checked' : ''} required><span>${label}</span></label>`).join('')}
      </div>
      <label for="vehicle-plate">رقم اللوحة</label>
      <input id="vehicle-plate" name="vehiclePlate" required maxlength="30" value="${esc(state.user.vehiclePlate || '')}" placeholder="رقم اللوحة">
      ${captainDocumentFields()}
      <button class="btn wide">حفظ وابعت للمراجعة</button>
    </form>
  </section>`;
}

const legalDocumentMeta = {
  privacy: ['سياسة الخصوصية', 'privacy'],
  customerTerms: ['بنود العملاء', 'customerTerms'],
  captainGuide: ['دليل الكباتن', 'captainGuide'],
};
function documentStatusLabel(status) {
  return ({ pending: 'قيد المراجعة', approved: 'مقبول', rejected: 'مرفوض', superseded: 'مستبدل', expired: 'منتهي الصلاحية' }[status] || 'بنتأكد من حالة المستند…');
}
function captainDocumentTypeLabel(type) {
  return ({ national_id_front: 'بطاقة أمام', national_id_back: 'بطاقة خلف', selfie_front: 'سيلفي أمام', selfie_left: 'سيلفي شمال', selfie_right: 'سيلفي يمين', driving_license: 'رخصة القيادة', vehicle_license: 'رخصة الوسيلة', vehicle_photo: 'صورة الوسيلة', driver_operation_card: 'كارت تشغيل السائق (اختياري)', vehicle_operation_permit: 'تصريح تشغيل المركبة (اختياري)', profile_photo: 'صورة شخصية', national_id: 'البطاقة الشخصية' }[type] || 'مستند تحقق');
}
function complaintStatusLabel(status) {
  return ({ open: 'مفتوحة', reviewing: 'قيد المراجعة', proven: 'مثبتة', rejected: 'مرفوضة', resolved: 'اتحلت' }[status] || 'بنتأكد من الحالة');
}
function complaintSlaLabel(complaint) {
  if (!complaint?.slaDueAt) return '';
  const due = formatDateTime(complaint.slaDueAt);
  const stateLabel = ({ on_time: 'داخل مهلة الرد', due_soon: 'قربت مهلة الرد', overdue: 'عدّت مهلة الرد', closed: 'مقفولة' }[complaint.slaState] || 'مهلة الرد');
  return `${stateLabel} · آخر موعد مستهدف ${due}`;
}
function consentCard() {
  const consent = state.user?.consent;
  if (!consent?.needsConsent) return '';
  const docs = (consent.missing || []).map((key) => {
    const [label, view] = legalDocumentMeta[key] || ['مستند', 'privacy'];
    const version = consent.currentVersions?.[key]?.version;
    return `<button type="button" class="btn light consent-doc" data-view="${view}"><span>${label}</span>${version ? `<small>نسخة <bdi dir="ltr">${esc(version.replaceAll('-', '\u2011'))}</bdi></small>` : ''}</button>`;
  }).join('');
  return `<section class="notice-card" aria-label="موافقة على النسخة الحالية"><b>في تحديث للبنود محتاج موافقتك</b>
    <p>راجع النسخة الحالية، وبعدين أكّد الموافقة عشان نكمل استخدام حسابك بصورة صحيحة.</p>
    <div class="consent-docs">${docs}</div>
    <button type="button" class="btn wide" data-action="accept-consent">راجعت وموافق</button></section>`;
}
function myComplaintsCard() {
  if (!['customer','captain'].includes(state.user?.role)) return '';
  return `<section class="form-card"><h2>شكاواي</h2>
    <p class="one-line">هدفنا نرد أو نحسم الشكوى خلال ${state.config?.complaintSlaHours || 72} ساعة من فتحها. الشكوى وحدها لا تخفض الثقة قبل مراجعة الإدارة وإثباتها.</p>
    ${state.myComplaints.length ? state.myComplaints.map((c) => `<div class="admin-line"><span><b>${esc(trustIncidentTypeLabel(c.category))} · ${esc(complaintStatusLabel(c.status))}</b><small>${esc(c.details || '')}</small><small>${esc(complaintSlaLabel(c))}${c.firstResponseAt ? ` · أول رد ${esc(formatDateTime(c.firstResponseAt))}` : ''}</small>${c.resolution_note ? `<small>قرار الإدارة: ${esc(c.resolution_note)}</small>` : ''}</span></div>`).join('') : '<p class="one-line">مفيش شكاوى مفتوحة أو سابقة من حسابك. لو حصلت مشكلة في طلب، افتح الشكوى من الطلب نفسه وهتظهر هنا.</p>'}
  </section>`;
}
function privacyControlsCard() {
  // Downloading/deleting one's own account belongs to the account, not
  // to customer/captain mode: staff modes keep the same path (the server
  // accountSections list already gates who sees the entry point).
  if (!state.user) return '';
  return `<section class="form-card"><h2>بياناتي والخصوصية</h2>
    <p class="one-line">نزّل نسخة من بيانات حسابك وطلباتك وشكاواك وعناوينك المحفوظة. صور مستندات الكابتن نفسها لا تدخل في ملف التنزيل، وتظهر بياناتها الوصفية فقط.</p>
    <button type="button" class="btn light wide" data-action="export-my-data">تنزيل بياناتي</button>
    <details class="more-details danger-zone"><summary>حذف الحساب</summary>
      <p class="one-line"><b>قبل ما تحذف، ده اللي هيضيع ومش هيرجع:</b></p>
      <ul class="one-line">
        <li>دخولك من كل الأجهزة، وأوضاع حسابك كلها (عميل وكابتن وأي وضع فريق)، وثقتك ورتبتك وسجل طلباتك من ناحيتك.</li>
        <li>عناوينك وركابك المحفوظين، وصور مستندات التحقق، وإشعاراتك، ومحادثات الدعم الخاصة بيك.</li>
        <li>عروضك المعلقة ككابتن هتتلغي، وكود دعوتك هيقف، وأي مكافأة دعوة لسه ما اتحسبتش مش هتتصرف بعد الحذف.</li>
      </ul>
      <p class="one-line">الحذف مش هيتنفذ لو في طلب نشط أو نزاع مفتوح، أو شكوى مفتوحة، أو محادثة دعم لسه ما اتقفلتش، أو عملية شراء نقاط معلقة أو متنازع عليها، أو رصيد قائم أو قادم (رصيد أجرة أو نقاط تفاوض أو إعفاءات رسوم متبقية أو تبدأ بعدين) أو مبلغ مستحق عليك؛ الرصيد مش هيضيع صامتًا، لازم تستخدمه أو تسوّيه الأول. هنخفي بيانات هويتك من الحساب وننقح عناوين طلباتك وتفاصيلها، وقد تبقى سجلات الطلبات والمال والتدقيق اللازمة قانونًا ولحماية حقوق أطراف الطلب ومنع الاحتيال من غير بيانات هويتك.</p>
      <form id="delete-account-form">
        <label for="delete-account-confirmation">اكتب «حذف حسابي» للتأكيد</label>
        <input id="delete-account-confirmation" name="confirmation" required autocomplete="off" placeholder="حذف حسابي">
        <label for="delete-account-password">كلمة المرور <small>(لو دخولك من فترة؛ أو سجّل الدخول من جديد قبل الحذف)</small></label>
        <input id="delete-account-password" name="password" type="password" autocomplete="current-password" placeholder="كلمة المرور">
        <button class="btn danger wide">حذف حسابي نهائيًا</button>
      </form>
    </details>
  </section>`;
}

function roleSwitcherCard() {
  const granted = state.user?.grantedRoles || [];
  if (!state.user?.multiRoleEnabled || granted.length < 2) return '';
  return `<section class="form-card role-switcher" aria-label="تبديل وضع الحساب">
    <div class="completion-head"><div><h2>وضع الحساب</h2><p>بدّل وضعك من نفس الحساب، من غير تسجيل خروج.</p></div>
    <span class="badge">${ROLE_LABELS[state.user.role] || 'حساب'}</span></div>
    <div class="role-switch-grid" role="group" aria-label="اختر الوضع">
      ${granted.map((role) => `<button type="button" class="role-switch-btn ${state.user.role === role ? 'active' : ''}" data-action="switch-role" data-role="${role}" aria-pressed="${state.user.role === role}" aria-label="${state.user.role === role ? `الوضع الحالي: ${ROLE_LABELS[role] || 'حساب'}` : `انتقل إلى ${ROLE_LABELS[role] || 'حساب'}`}" ${state.user.role === role ? 'disabled aria-current="true"' : ''}><b>${ROLE_LABELS[role] || 'حساب'}</b><small>${state.user.role === role ? 'الوضع الحالي' : `انتقل إلى ${ROLE_LABELS[role] || 'حساب'}`}</small></button>`).join('')}
    </div>
  </section>`;
}
function subviewHead(title) {
  return `<section class="page-title subview-head"><button type="button" class="ghost small-btn" data-view="profile">رجوع لحسابي</button><h1>${title}</h1></section>`;
}
function savedAddressesCard() { return `<section class="form-card"><h2>عناوين محفوظة</h2>
      ${state.savedAddresses.length ? state.savedAddresses.map((address) => `<div class="admin-line saved-address-line"><span><b>${esc(address.label)}${address.isDefault ? ' · الأساسي' : ''}</b><small>${esc(addressKindLabel(address.kind))} · ${esc(address.address)}${address.lat !== null && address.lat !== undefined ? ` · دبوس ${address.pinConfirmed ? 'مؤكد' : 'غير مؤكد'}` : ''}${address.notes ? ` · ${esc(address.notes)}` : ''}</small></span><span class="actions">${address.isDefault ? '' : `<button class="btn light small-btn" data-action="default-address" data-id="${esc(address.id)}">اجعله أساسيًا</button>`}<button class="btn danger small-btn" data-action="delete-address" data-id="${esc(address.id)}" aria-label="حذف العنوان المحفوظ ${esc(address.label)}">حذف</button></span></div>`).join('') : '<p class="one-line">احفظ البيت أو الشغل عشان تختاره بسرعة في أي طلب.</p>'}
      <details class="more-details"><summary>إضافة عنوان محفوظ</summary><form id="saved-address-form">
        <div class="two-cols"><div><label>اسم العنوان<input name="label" required maxlength="60" placeholder="البيت"></label></div>
        <div><label>النوع<select name="kind"><option value="home">البيت</option><option value="work">الشغل</option><option value="other">عنوان آخر</option></select></label></div></div>
        <label>العنوان كاملًا<input name="address" required maxlength="300" autocomplete="street-address" placeholder="الشارع والمنطقة وعلامة مميزة"></label>
        <label>ملحوظة للكابتن <small>(اختياري)</small><input name="notes" maxlength="200" placeholder="الدور أو علامة قريبة"></label>
        <input type="hidden" name="lat" value="${esc(state.addressPin?.lat ?? '')}"><input type="hidden" name="lng" value="${esc(state.addressPin?.lng ?? '')}">
        <button type="button" class="ghost wide" data-action="geo-address">${icon('pin')} استخدم موقعي الحالي للدبوس</button>
      ${geoHintHtml()}
        ${geoStatusHtml('address')}
        ${state.addressPin ? `<label class="pin-confirm check-row"><input type="checkbox" name="pinConfirmed" value="true"><span><b>أكّد دبوس العنوان</b><small>الدبوس على العنوان المكتوب${state.addressPin.accuracy ? ` · دقة الموقع حوالي ${Math.round(Number(state.addressPin.accuracy))} متر` : ''}. راجع العنوان المكتوب قبل التأكيد.</small></span></label>` : '<p class="one-line">تقدر تحفظ العنوان من غير دبوس وتكتبه يدويًا في كل طلب.</p>'}
        <label class="check-row"><input type="checkbox" name="isDefault" value="true"> اجعله العنوان الأساسي</label>
        <button class="btn light wide">احفظ العنوان</button></form></details></section>`; }
function savedPassengersCard() { return `<section class="form-card"><h2>ركاب محفوظين</h2>
      ${state.savedPassengers.length ? state.savedPassengers.map((passenger) => `<div class="admin-line"><span><b>${esc(passenger.name)}</b> · ${esc(passengerRelationshipLabel(passenger.relationship)||'راكب')} · ${esc(passengerGenderLabel(passenger.gender))}${passenger.phone?` · <span dir="ltr">${esc(passenger.phone)}</span>`:''}</span><button class="btn danger small-btn" data-action="delete-passenger" data-id="${esc(passenger.id)}" aria-label="حذف الراكب المحفوظ ${esc(passenger.name)}">حذف</button></div>`).join('') : '<p class="one-line">احفظ ابنك أو قريبك عشان تختاره بسرعة في وصلني.</p>'}
      <details class="more-details"><summary>إضافة راكب محفوظ</summary><form id="saved-passenger-form">
        <label>الاسم<input name="name" required maxlength="80"></label>
        <div class="two-cols"><div><label>صلة القرابة<select name="relationship">${passengerPresets.map(([value,label])=>`<option value="${value}">${label}</option>`).join('')}</select></label></div>
        <div><label>النوع<select name="gender" required><option value="">اختر</option><option value="male">راجل</option><option value="female">ست</option></select></label></div></div>
        <label>رقم الهاتف <small>(اختياري)</small><input name="phone" inputmode="tel" maxlength="20"></label>
        <button class="btn light wide">احفظ الراكب</button></form></details></section>`; }
function notificationPreferenceRow(name, title, detail, checked) {
  return `<div class="capability-row notification-pref-row"><span><b>${title}</b><small>${detail}</small></span>
    <label class="capability-switch"><input type="checkbox" name="${name}" ${checked ? 'checked' : ''} aria-label="${title}"><span></span></label></div>`;
}
function notificationsCard() {
  const prefs = { support: true, rewards: true, marketing: false, quietHours: true,
    ...(state.user?.notificationPreferences || {}) };
  return `<section class="form-card"><div class="section-head"><h2>الإشعارات ${state.unreadNotifications ? `(${state.unreadNotifications} جديدة)` : ''}</h2>
      ${state.unreadNotifications ? '<button class="btn light small-btn" data-action="read-all-notifications">علّم الكل كمقروء</button>' : ''}</div>
      <form id="notification-preferences-form" class="notification-preferences">
        <h3>تنبيهات الموبايل</h3>
        <p class="one-line">إشعارات الطلبات والحساب المهمة بتوصل دائمًا، والتحديثات المتقاربة على نفس الطلب بتتجمع في تنبيه موبايل واحد. التفاصيل بتفضل جوه انجوبيا، وتنبيه الموبايل عام بس عشان الخصوصية.</p>
        ${notificationPreferenceRow('support', 'خدمة العملاء', 'ردود ومحادثات الدعم', prefs.support)}
        ${notificationPreferenceRow('rewards', 'المكافآت', 'الكوبونات والإعفاءات ومكافآت الدعوة', prefs.rewards)}
        ${notificationPreferenceRow('marketing', 'العروض التسويقية', 'مقفولة لحد ما تشغّلها بنفسك', prefs.marketing)}
        ${notificationPreferenceRow('quietHours', 'وقت الهدوء', 'المكافآت والعروض تستنى من 9 بالليل لـ9 الصبح', prefs.quietHours)}
        <button class="btn light wide">احفظ اختيارات الإشعارات</button>
      </form>
      ${state.notifications.length ? state.notifications.slice(0, 20).map((n) => `<button class="notice-line ${n.is_read ? '' : 'unread'}" data-action="read-notification" data-id="${esc(n.id)}"><b>${esc(n.title)}</b><small>${esc(n.body)}</small><small>${esc(elapsed(n.created_at))}${n.is_read ? '' : ' · جديد'}</small></button>`).join('') : '<p class="one-line">مفيش إشعارات لسه. إشعارات طلباتك وحسابك هتظهر هنا أول ما توصل.</p>'}
    </section>`; }
function notificationsView() { if (!state.user) return authView(); return subviewHead('الإشعارات') + notificationsCard(); }
function profileDataView() {
  if (!state.user) return authView();
  // Completing customer/captain data is a core account action, never a
  // server-menu extra: a stale/missing accountSections list must not turn
  // «كمّل بياناتي» into a loop back to the account index.
  if (!['customer', 'captain'].includes(state.user.role) && !hasAccountSection('profileData')) return profileView();
  return subviewHead(state.user.role === 'captain' ? 'بياناتي والتحقق' : 'بياناتي')
    + (state.user.role === 'customer' ? customerProfileCard() : state.user.role === 'captain' ? captainProfileCard() + captainPresentationCard() : '')
    + (state.user.authProvider !== 'google' ? `<section class="form-card"><h2>تسجيل أسرع</h2>${googleButton('ربط حساب Google')}</section>` : '');
}
function profileAddressesView() { if (!state.user) return authView(); if (!hasAccountSection('profileAddresses')) return profileView(); return subviewHead('عناويني') + savedAddressesCard(); }
function profilePassengersView() { if (!state.user) return authView(); if (!hasAccountSection('profilePassengers')) return profileView(); return subviewHead('الركاب المحفوظين') + savedPassengersCard(); }
function myComplaintsView() { if (!state.user) return authView(); if (!hasAccountSection('myComplaints')) return profileView(); return subviewHead('شكاواي') + myComplaintsCard(); }
function myTrustView() {
  if (!state.user) return authView();
  if (!hasAccountSection('myTrust')) return profileView();
  return subviewHead('ثقتي') + activityRankCard(state.user) + `<section class="form-card"><h2>ثقتي${helpBtn('ثقتي')}</h2>${trustSummary(state.user, 'نقاط الثقة')}<p class="one-line">بتزيد بطلبات حقيقية مكتملة وتقييم كويس والتزام بالوقت وقلة الإلغاء. شراء نقاط التفاوض لا يرفعها.</p></section>`
    + `<section class="menu-card">${menuRow('trust', 'shield', 'الثقة والترتيب', 'إزاي بتتحسب والشكاوى')}${menuRow('rankings', 'star', 'أفضل الكباتن', 'بثقة وطلبات حقيقية')}</section>`;
}
function referralView() {
  if (!state.user) return authView();
  if (!hasAccountSection('referral')) return profileView();
  const code = state.user.referralCode || '';
  const r = state.myReferral;
  const status = r ? `<div class="referral-status" role="status" aria-label="حالة دعواتك">
      <span>دعوات مسجلة <b>${r.invited || 0}</b></span>
      <span>مستنية التحقق وأول طلب <b>${r.awaiting || 0}</b></span>
      <span>قيد المراجعة <b>${r.inReview || 0}</b></span>
      <span>اتحسبت <b>${r.granted || 0}</b></span>
      <span>ملغية <b>${r.rejected || 0}</b></span></div>
    <p class="one-line">الحالة أرقام مجمعة بس؛ مش بنعرض اسم أو تليفون أو أرباح أي كابتن دعوته.</p>`
    : '<p class="one-line" role="status">بنحمّل حالة دعواتك…</p>';
  return subviewHead('كود الدعوة') + `<section class="form-card"><h2>ادعُ كابتن</h2>
    <h3>شروط الدعوة قبل ما تشارك</h3>
    <ul class="referral-terms">
      <li>الكابتن الجديد يسجل بكودك، وبعدين يتوثق ويخلص أول طلب. التسجيل لوحده ما يحسبش المكافأة.</li>
      <li>بعدها كل واحد فيكم ياخد إعفاء رسوم 15 طلب. الإعفاء للرسوم فقط ولا يُصرف نقدًا.</li>
      <li>مفيش وعد بدخل أو عدد طلبات؛ الإعفاء بيقلل رسوم طلبات بتخلص فعلًا.</li>
      <li>دعوة نفسك أو حساب مكرر ما تتحسبش، والدعوة المرتبطة بحسابك بتقف لمراجعة بشرية قبل أي صرف.</li>
      <li>كل كابتن مدعو يتحسب مرة واحدة بس.</li>
    </ul>
    <div class="copy-line"><span>كود دعوتك <b dir="ltr" aria-label="كود الدعوة ${esc(code.split('').join(' '))}">${esc(code)}</b></span>
      <button class="btn small-btn" data-action="share-referral">شارك الكود</button>
      <button class="ghost" data-action="copy-referral">انسخ</button></div>
    ${status}</section>`;
}
function helpPoliciesView() {
  if (!state.user) return authView();
  return subviewHead('المساعدة والسياسات') + `<section class="menu-card">
    ${menuRow('support', 'headset', 'خدمة العملاء', 'محادثة مع فريقنا')}
    ${menuRow('privacy', 'shield', 'سياسة الخصوصية')}
    ${menuRow('customerTerms', 'orders', 'بنود العملاء')}
    ${menuRow('captainGuide', 'book', 'دليل الكباتن')}
    ${menuRow('trust', 'shield', 'الثقة والترتيب', 'إزاي بتتحسب والشكاوى')}
    ${hasAccountSection('exportData') ? menuRow('privacyData', 'user', 'بياناتي وحذف الحساب', 'التنزيل وخطوات الحذف') : ''}
  </section>` + installCard();
}
function privacyDataView() { if (!state.user) return authView(); if (!hasAccountSection('exportData')) return profileView(); return subviewHead('بياناتي والخصوصية') + privacyControlsCard(); }

function datetimeLocalInputValue(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
function couponRewardLabel(type, amount) {
  if (type === 'fee_exempt_orders') return `${amount} طلب معفى من رسوم المنصة`;
  if (type === 'negotiation_points') return `${amount} نقطة تفاوض`;
  return `رصيد أجرة ${egp(amount)} من المنصة`;
}
function couponsView() {
  if (!state.user) return authView();
  if (!hasAccountSection('coupons')) return profileView();
  const c = state.myCoupons || { fareCreditBalance: state.user.fareCreditBalance || 0, feeExemptOrders: state.user.feeExemptOrders || 0, redemptions: [] };
  return subviewHead('الكوبونات') + `<section class="form-card"><h2>عندك كوبون؟</h2>
    <p class="one-line">رصيد الأجرة الحالي <b>${egp(c.fareCreditBalance)}</b> · طلبات معفاة من الرسوم <b>${c.feeExemptOrders || 0}</b>. رصيد الأجرة تتحمله المنصة ولا ينقص أجرة الكابتن.</p>
    <ul class="one-line">
      <li>المكافأة الحقيقية واحدة من تلاتة: رصيد أجرة من المنصة، أو طلبات معفاة من رسوم المنصة، أو نقاط تفاوض. مفيش خصم من سعر حاجة ولا من أجرة الكابتن.</li>
      <li>عدد مرات تفعيل الكود لكل حساب حسب حد الكوبون نفسه، ولو انتهى أو لسه ما بدأش مش هيتفعل. بعد التفعيل المكافأة بتفضل في رصيدك.</li>
      <li>رصيد الأجرة بيُستخدم بس لما الطلب يخلص، وبحد أقصى أجرة الطلب نفسه؛ الباقي بيفضل في رصيدك، والطلب الملغي مش بيستهلك منه حاجة.</li>
      <li>الكوبون مش بيغيّر ترتيبك ولا أولويتك ولا تقييمك.</li>
    </ul>
    <form id="redeem-coupon-form" class="inline-form"><div><label for="coupon-code">كود الكوبون</label>
      <input id="coupon-code" name="code" required maxlength="40" autocomplete="off" placeholder="مثال: WELCOME50"></div>
      <button class="btn">فعّل الكوبون</button></form>
    <h3>كوبونات فعّلتها</h3>
    ${(c.redemptions || []).length ? c.redemptions.map((r) => `<div class="admin-line"><span><b>${esc(r.title)}</b> · ${esc(r.code)}<small>${esc(couponRewardLabel(r.rewardType, r.amount))} · ${esc(formatDateTime(r.createdAt))}</small></span></div>`).join('') : '<p class="one-line">لسه مفيش كوبونات مفعّلة. لو معاك كود، اكتبه فوق وفعّله وهيظهر هنا.</p>'}
  </section>`;
}
function adminCouponsCard(d, canManage) {
  if (!canManage) return '';
  const audience = { customer:'عملاء', captain:'كباتن', both:'الكل' };
  return `<section class="form-card" id="admin-coupons"><h2>الكوبونات${helpBtn('الكوبونات')}</h2>
    <p class="one-line">إنشاء الكوبونات وتعديلها للمدير والمطور فقط. رصيد الأجرة للعملاء وتتحمله المنصة ولا ينقص أجرة الكابتن، والإعفاء ونقاط التفاوض للكباتن. «الكل» للحساب متعدد الأدوار، والتفعيل يكون في الوضع اللي يقدر يستخدم المكافأة.</p>
    ${(d.coupons || []).map((c) => `<div class="admin-line"><span><b>${esc(c.title)}</b> · ${esc(c.code)}<small>${esc(audience[c.audience] || 'جمهور محدد')} · ${esc(couponRewardLabel(c.rewardType, c.amount))} · استُخدم ${c.redemptionCount ?? 0}${c.maxRedemptions ? `/${c.maxRedemptions}` : ''} · ${c.active ? 'شغال' : 'متوقف'}${c.expiresAt ? ` · ينتهي ${esc(formatDateTime(c.expiresAt))}` : ''}</small></span>
      <span class="actions"><button type="button" class="btn light small-btn" data-action="admin-toggle-coupon" data-id="${esc(c.id)}" data-active="${c.active ? '0' : '1'}">${c.active ? 'إيقاف' : 'تشغيل'}</button>
      <button type="button" class="btn danger small-btn" data-action="admin-delete-coupon" data-id="${esc(c.id)}">حذف</button></span>
      <details class="more-details"><summary>تعديل الكوبون</summary>
        <form class="coupon-edit-form admin-form" data-id="${esc(c.id)}">
          <div><label>الكود<input name="code" required maxlength="40" value="${esc(c.code)}"></label></div>
          <div><label>العنوان<input name="title" required maxlength="120" value="${esc(c.title)}"></label></div>
          <div><label>لمن؟<select name="audience">${[['customer','عملاء'],['captain','كباتن'],['both','الكل']].map(([v,l]) => `<option value="${v}" ${c.audience===v?'selected':''}>${l}</option>`).join('')}</select></label></div>
          <div><label>المكافأة<select name="rewardType">${[['fare_credit','رصيد أجرة'],['fee_exempt_orders','طلبات معفاة من الرسوم'],['negotiation_points','نقاط تفاوض']].map(([v,l]) => `<option value="${v}" ${c.rewardType===v?'selected':''}>${l}</option>`).join('')}</select></label></div>
          <div><label>القيمة<input name="amount" type="number" min="0.01" max="1000" step="0.01" required value="${esc(c.amount)}"></label></div>
          <div><label>أقصى استخدام<input name="maxRedemptions" type="number" min="1" max="100000" value="${esc(c.maxRedemptions ?? '')}" placeholder="فاضي = بلا حد"></label></div>
          <div><label>لكل حساب<input name="perUserLimit" type="number" min="1" max="10" required value="${esc(c.perUserLimit)}"></label></div>
          <div><label>يبدأ<input name="startsAt" type="datetime-local" value="${esc(datetimeLocalInputValue(c.startsAt))}"></label></div>
          <div><label>ينتهي<input name="expiresAt" type="datetime-local" value="${esc(datetimeLocalInputValue(c.expiresAt))}"></label></div>
          <label class="check-row"><input type="checkbox" name="active" value="true" ${c.active ? 'checked' : ''}> شغال</label>
          <button class="btn">حفظ التعديل</button>
        </form></details></div>`).join('') || '<p class="one-line">مفيش كوبونات لسه. أنشئ أول كوبون من النموذج اللي تحت.</p>'}
    <details class="more-details"><summary>إنشاء كوبون جديد</summary>
      <form id="coupon-create-form" class="admin-form">
        <div><label>الكود<input name="code" required maxlength="40" placeholder="WELCOME50"></label></div>
        <div><label>العنوان<input name="title" required maxlength="120" placeholder="هدية أول طلب"></label></div>
        <div><label>لمن؟<select name="audience"><option value="customer">عملاء</option><option value="captain">كباتن</option><option value="both">الكل</option></select></label></div>
        <div><label>المكافأة<select name="rewardType"><option value="fare_credit">رصيد أجرة</option><option value="fee_exempt_orders">طلبات معفاة من الرسوم</option><option value="negotiation_points">نقاط تفاوض</option></select></label></div>
        <div><label>القيمة<input name="amount" type="number" min="0.01" max="1000" step="0.01" required placeholder="50"></label></div>
        <div><label>أقصى استخدام<input name="maxRedemptions" type="number" min="1" max="100000" placeholder="فاضي = بلا حد"></label></div>
        <div><label>لكل حساب<input name="perUserLimit" type="number" min="1" max="10" value="1" required></label></div>
        <div><label>يبدأ<input name="startsAt" type="datetime-local"></label></div>
        <div><label>ينتهي<input name="expiresAt" type="datetime-local"></label></div>
        <label class="check-row"><input type="checkbox" name="active" value="true" checked> شغال</label>
        <button class="btn">إنشاء الكوبون</button>
      </form></details>
  </section>`;
}
// The server decides which account sections this effective role gets
// (user.accountSections); the client only groups/labels them and never
// invents a section from a cached role string. No server list (old
// cache before revalidation) means no role sections paint yet.
const accountSections = () => (Array.isArray(state.user?.accountSections) ? state.user.accountSections : []);
const hasAccountSection = (section) => accountSections().includes(section);
function profileGroup(title, rows) { return `<section class="menu-card profile-group"><h2>${title}</h2>${rows}</section>`; }
function profileView() {
  if (!state.user) return authView();
  const roleLabel = ROLE_LABELS[state.user.role] || 'حساب';
  const incomplete = state.user.role === 'customer' ? profileIncomplete() : state.user.role === 'captain' ? captainProfileIncomplete() : false;
  const couponSub = state.myCoupons?.fareCreditBalance ? `رصيد أجرة ${egp(state.myCoupons.fareCreditBalance)}` : 'فعّل كود كوبون';
  const rows = {
    profileData: () => menuRow('profileData', 'user',
      state.user.role === 'captain' ? 'بياناتي والتحقق' : 'بياناتي',
      state.user.role === 'captain' ? verificationLabel(state.user.verificationStatus)
        : incomplete ? 'لسه ناقص بيانات' : 'الاسم والهاتف والنوع'),
    profileAddresses: () => menuRow('profileAddresses', 'pin', 'عناويني',
      state.savedAddresses.length ? `${state.savedAddresses.length} عنوان محفوظ` : 'احفظ البيت أو الشغل'),
    profilePassengers: () => menuRow('profilePassengers', 'users', 'الركاب المحفوظين',
      state.savedPassengers.length ? `${state.savedPassengers.length} راكب محفوظ` : 'لطلبات وصلني'),
    referral: () => menuRow('referral', 'gift', 'كود الدعوة', 'إعفاء رسوم 15 طلبًا لكل واحد'),
    coupons: () => menuRow('coupons', 'ticket', 'الكوبونات', couponSub),
    points: () => menuRow('points', 'wallet', 'أرباحي ونقاطي', `${state.points?.freeRemaining ?? 0} تفاوض مجاني اليوم`),
    admin: () => menuRow('admin', roleIcon(state.user.role), ROLE_LABELS[state.user.role],
      state.user.role === 'support' ? 'شكاوى ونزاعات' : state.user.role === 'developer' ? 'تقارير وتدقيق وحالة الخدمات' : 'تحقق وشكاوى ورسوم'),
    support: () => PRIVILEGED_ROLES.includes(state.user.role)
      ? menuRow('support', 'headset', 'شات خدمة العملاء', 'صندوق محادثات العملاء والكباتن')
      : menuRow('support', 'headset', 'خدمة العملاء'),
    notifications: () => menuRow('notifications', 'bell', 'الإشعارات',
      state.unreadNotifications ? `${state.unreadNotifications} جديدة` : ''),
    sessions: () => menuRow('sessions', 'shield', 'جلسات الدخول'),
    myComplaints: () => menuRow('myComplaints', 'alert', 'شكاواي'),
    myTrust: () => menuRow('myTrust', 'shield', 'الثقة'),
    helpPolicies: () => menuRow('helpPolicies', 'shield', 'المساعدة والسياسات',
      state.user.role === 'customer' ? 'الخصوصية والبنود ودليل الكباتن' : ''),
    exportData: () => `<button class="menu-row" data-action="export-my-data">${icon('download')}<span><b>تنزيل بياناتي</b></span>${icon('chevron')}</button>`,
  };
  const renderRows = (keys) => keys.filter((key) => hasAccountSection(key) && rows[key])
    .map((key) => rows[key]()).join('');
  let groups = '';
  if (state.user.role === 'customer') {
    const account = renderRows(['profileData', 'profileAddresses', 'profilePassengers']);
    const activity = renderRows(['support', 'notifications', 'sessions', 'myComplaints', 'myTrust', 'coupons']);
    const help = renderRows(['helpPolicies']);
    const download = renderRows(['exportData']);
    groups = (account ? profileGroup('الحساب', account) : '')
      + (activity ? profileGroup('النشاط والدعم', activity) : '')
      + (help ? profileGroup('المساعدة والسياسات', help) : '')
      + (download ? `<section class="menu-card profile-group">${download}</section>` : '');
  } else {
    const all = renderRows(accountSections());
    groups = all ? `<section class="menu-card profile-group">${all}</section>` : '';
    if (PRIVILEGED_ROLES.includes(state.user.role)) {
      groups += `<section class="menu-card profile-group"><h2>الإدارة</h2>${menuRow('captainApplications', 'user', 'طلبات توظيف كابتن')}</section>`;
    }
  }
  return `<section class="profile-head"><span class="avatar large">${esc(state.user.name.trim().charAt(0))}</span>
      <div><h1>${esc(state.user.name)}</h1><p>${roleLabel}${state.user.phoneMasked ? ` · <span dir="ltr">${esc(state.user.phoneMasked)}</span>` : ''}</p>
      <small>${esc(ratingSummaryText(state.user.stats, 'لسه مفيش تقييمات'))}</small></div></section>
    ${roleSwitcherCard()}${['customer','captain'].includes(state.user.role) ? activityRankCard(state.user, true) : ''}
    ${incomplete ? `<section class="notice-card"><b>لسه ناقص بيانات</b><p>كمّل بياناتك عشان تقدر تستخدم الحساب بالكامل.</p><button class="btn wide" data-view="profileData">كمّل بياناتي</button></section>` : ''}
    ${consentCard()}
    ${orderSuspensionCard()}
    ${groups}
    ${hasAccountSection('theme') ? themeChoiceCard() : ''}
    ${hasAccountSection('logout') ? '<button class="btn danger wide" data-action="logout">تسجيل الخروج</button>' : ''}`;
}
/* ===== Sessions, support chat and privileged power UI =====
   Public copy stays plain Arabic; capability keys and ids only appear
   inside the staff area where they are the working vocabulary. */
const CAIRO_TIME_ZONE = 'Africa/Cairo';
function formatDateTime(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('ar-EG', { dateStyle: 'medium', timeStyle: 'short', timeZone: CAIRO_TIME_ZONE });
}
function formatDateOnly(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('ar-EG', { timeZone: CAIRO_TIME_ZONE });
}
function formatTimeOnly(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString('ar-EG', { hour: 'numeric', minute: '2-digit', timeZone: CAIRO_TIME_ZONE });
}
const asArray = (value) => Array.isArray(value) ? value : [];
function userCapabilities() {
  return asArray(state.user?.capabilities).filter((c) => typeof c === 'string');
}
function hasCapabilityPattern(patterns) {
  const caps = userCapabilities().map((c) => c.toLowerCase());
  if (caps.some((c) => ['*', 'all', 'admin', 'developer', 'power', 'power.all', 'admin.all'].includes(c))) return true;
  return caps.some((cap) => patterns.some((pattern) => cap.includes(pattern)));
}
function isSupportStaff() {
  return PRIVILEGED_ROLES.includes(state.user?.role)
    || hasCapabilityPattern(['support', 'thread', 'ticket']);
}
const SUPPORT_DEFAULT_CAPABILITIES = ['dashboard.view','users.view_limited','users.ban','orders.view_limited','orders.manage','complaints.view','complaints.manage','support.view','support.reply','support.assign','support.notes','support.manage','support.contact','support.escalate','team.metrics.view','team.tasks.use','fees.adjust','notifications.send','rank.view','verification.review','documents.view','documents.review','documents.upload'];
const isSupportRole = () => state.user?.role === 'support';
function hasAnyCapability(keys) {
  const caps = userCapabilities().map((c) => c.toLowerCase());
  if (caps.some((c) => ['*', 'all', 'admin', 'developer', 'power', 'power.all', 'admin.all'].includes(c))) return true;
  if (caps.length) {
    if (caps.includes('support') && isSupportRole()) return keys.some((k) => SUPPORT_DEFAULT_CAPABILITIES.includes(k));
    return keys.some((k) => caps.includes(k));
  }
  // Legacy accounts without a capability list keep their role defaults.
  if (['admin', 'developer'].includes(state.user?.role)) return true;
  if (isSupportRole()) return keys.some((k) => SUPPORT_DEFAULT_CAPABILITIES.includes(k));
  return false;
}
// Internal notes need the exact support.notes capability (support.view is
// not enough) and never apply to the thread owner, matching the server.
function canUseInternalNotes(thread = state.supportThread) {
  if (!isSupportStaff() || !hasAnyCapability(['support.notes'])) return false;
  const ownerId = thread?.userId || thread?.user?.id || '';
  return !ownerId || String(ownerId) !== String(state.user?.id || '');
}
// Losing the capability (or opening a thread as its owner) purges loaded
// internal notes and the composer toggle at once, before any render.
function purgeInternalNotesState() {
  if (canUseInternalNotes()) return false;
  const hadInternal = state.supportInternal
    || state.supportMessages.some((message) => message.internal || message.isInternal);
  state.supportInternal = false;
  state.supportMessages = state.supportMessages
    .filter((message) => !(message.internal || message.isInternal));
  return hadInternal;
}
const POWER_SECTIONS = [
  ['overview', 'النهارده', 'chart'],
  ['users', 'المستخدمون', 'user'],
  ['orders', 'مشكلة في طلب', 'orders'],
  ['capabilities', 'مين يقدر يعمل إيه', 'sliders'],
  ['accounting', 'المحاسبة', 'wallet'],
  ['support', 'محادثات العملاء', 'headset'],
  ['exemptions', 'رسوم الكابتن', 'receipt'],
  ['team', 'شغل الفريق', 'chart'],
];
function canPowerSection(section) {
  if (!state.user) return false;
  const caps = userCapabilities();
  if (!caps.length) {
    // Legacy accounts without a capability list keep their role scope.
    if (['admin', 'developer'].includes(state.user.role)) return true;
    if (state.user.role === 'support') return ['overview', 'users', 'orders', 'support', 'exemptions', 'team'].includes(section);
    return false;
  }
  if (caps.some((c) => ['*', 'all', 'admin', 'developer', 'power', 'power.all', 'admin.all'].includes(c.toLowerCase()))) return true;
  if (caps.map((c) => c.toLowerCase()).includes('support')) return ['overview', 'users', 'orders', 'support', 'exemptions', 'team'].includes(section);
  const patterns = {
    overview: ['overview', 'dashboard', 'power', 'complaint', 'verification', 'audit', 'orders.manage', 'fees.adjust', 'users.ban', 'support.contact', 'support.escalate'],
    users: ['user', 'ban', 'mode', 'account', 'support.contact'],
    orders: ['order', 'fees.adjust', 'support.escalate'],
    capabilities: ['capabilit', 'permission', 'grant'],
    accounting: ['accounting', 'ledger', 'finance'],
    support: ['support', 'thread', 'ticket', 'chat'],
    exemptions: ['exemption', 'fee', 'waive'],
    team: ['team.metrics', 'team.tasks'],
  }[section] || [];
  return hasCapabilityPattern(patterns);
}
function effectivePowerSection() {
  const allowed = POWER_SECTIONS.map(([key]) => key).filter(canPowerSection);
  if (state.powerSection && allowed.includes(state.powerSection)) return state.powerSection;
  return allowed.includes('support') && state.user?.role === 'support' ? 'support' : (allowed[0] || 'overview');
}
function ensureViewData(view) {
  if (!state.user) return;
  // Page-scoped loading: heavy lists load when their page opens, not on
  // every boot/poll. loadOrders itself also scopes extras by view.
  // Extras load on entering a screen that renders them (saved
  // addresses/passengers/recent places, documents, complaints, coupons);
  // polling cycles deliberately skip them (see loadOrders).
  const EXTRAS_VIEWS = ['home', 'create', 'profile', 'profileData',
    'profileAddresses', 'profilePassengers', 'myComplaints', 'coupons', 'myTrust'];
  if (EXTRAS_VIEWS.includes(view) && ['customer', 'captain'].includes(state.user.role)) {
    loadOrders({ extras: true }).then(() => render(false)).catch(() => {});
  } else if (['home', 'orders', 'points', 'profile'].includes(view) && !state.ordersLoaded) {
    // No ordersLoading guard: a load still running for the previous
    // screen must not swallow this screen's fetch — loadOrders queues
    // one follow-up scoped to this view when the scope differs.
    loadOrders({ extras: false }).then(() => render(false)).catch(() => {});
  }
  if (view === 'admin' && PRIVILEGED_ROLES.includes(state.user.role)) {
    const dashSection = { overview: 'overview', users: 'users', orders: 'orders',
      accounting: 'orders', exemptions: 'orders' }[effectivePowerSection()];
    if (dashSection && !state.adminLoadedSections.includes(dashSection)) {
      loadOrders().then(() => render(false)).catch(() => {});
    }
  }
  if (view === 'sessions' && state.sessions === null) loadSessions().catch(() => {});
  if (view === 'rankings') loadRankings().then(() => { if (state.view === 'rankings') render(false); }).catch(() => {});
  if (view === 'captainProfile' && state.captainProfileId && !state.captainProfile
    && !state.captainProfileLoading && !state.captainProfileError) {
    loadCaptainProfile(state.captainProfileId).catch(() => {});
  }
  if (view === 'captainApplications' && PRIVILEGED_ROLES.includes(state.user.role)) {
    loadCaptainApplications({ force: true }).catch(() => {});
  }
  if (view === 'support') {
    if (state.supportThreads === null) loadSupportThreads().catch(() => {});
    // Staff transfer picker needs only the users slice, not the whole
    // power overview (grants/accounting/ledger/audit stay unloaded).
    if (isSupportStaff() && !state.powerLoadedSections.includes('users')) {
      loadPowerOverview({ silent: true, section: 'users' }).catch(() => {});
    }
  }
  if (view === 'admin') {
    const section = effectivePowerSection();
    if (section === 'team') { if (state.teamMetrics === null) loadTeamMetrics({ silent: true }).catch(() => {}); }
    else if (!state.powerLoadedSections.includes(section)) loadPowerOverview({ section }).catch(() => {});
    if (section === 'overview' && state.user.role === 'developer' && state.systemStatus === null && !state.systemStatusLoading) {
      loadSystemStatus().catch(() => {});
    }
    if (['accounting', 'exemptions'].includes(section) && state.powerAccounting === null) loadPowerAccounting().catch(() => {});
    if (section === 'support' && state.supportThreads === null) loadSupportThreads().catch(() => {});
  }
}

/* ----- Login sessions ----- */
async function loadSessions() {
  const roleContext = currentRoleContext();
  state.sessionsLoading = true; state.sessionsError = '';
  if (state.view === 'sessions') render(false);
  try {
    const data = await api('/api/me/sessions');
    if (!isCurrentRoleContext(roleContext)) return;
    state.sessions = asArray(data.sessions || data.items || data);
  } catch (error) {
    state.sessionsError = friendlyErrorMessage(error, 'تعذر تحميل جلسات الدخول. جرّب تاني.');
    if (state.sessions === null) state.sessions = [];
  } finally {
    state.sessionsLoading = false;
    if (state.view === 'sessions') render(false);
  }
}
function sessionsView() {
  if (!state.user) return authView();
  const sessions = [...asArray(state.sessions)].sort((a, b) => Number(Boolean(b.current)) - Number(Boolean(a.current)));
  return subviewHead('جلسات الدخول') + `<section class="form-card">
    <p class="one-line">دي الأجهزة اللي حسابك مفتوح عليها. اقفل أي جهاز مش بتاعك، وهيفضل جهازك الحالي شغال.</p>
    ${state.sessionsError ? `<div class="notice-card compact" role="alert"><b>ما قدرناش نحدّث القائمة</b><p>${esc(state.sessionsError)}</p><button type="button" class="btn light small-btn" data-action="sessions-refresh">حاول تاني</button></div>` : ''}
    ${state.sessionsLoading && !sessions.length ? '<p class="one-line" role="status">بنحمّل جلساتك…</p>' : ''}
    ${sessions.length ? `<div class="session-list">${sessions.map((session) => `<article class="session-card ${session.current ? 'current' : ''}">
      <div class="session-main"><b>${esc(session.deviceLabel || session.device || 'جهاز مسجل')}</b>
      ${session.current ? '<span class="badge">ده جهازك الحالي</span>' : ''}
      <small>${session.createdAt ? `بدأ الدخول ${esc(formatDateTime(session.createdAt))}` : ''}${session.lastSeenAt ? ` · آخر نشاط ${esc(formatDateTime(session.lastSeenAt))}` : ''}</small>
      <small>${session.refreshExpiresAt ? `الدخول محفوظ حتى ${esc(formatDateTime(session.refreshExpiresAt))}` : session.expiresAt ? `ينتهي ${esc(formatDateTime(session.expiresAt))}` : ''}</small></div>
      ${session.current ? '' : `<button type="button" class="btn danger small-btn" data-action="revoke-session" data-id="${esc(session.id)}">اقفل الجهاز ده</button>`}
    </article>`).join('')}</div>
    ${sessions.length > 1 ? '<button type="button" class="btn danger wide" data-action="revoke-other-sessions">اقفل كل الأجهزة التانية</button>' : ''}`
    : state.sessionsLoading ? '' : '<div class="empty-card"><b>مفيش جلسات ظاهرة</b><small>جهازك الحالي هيظهر هنا بعد تحديث القائمة.</small><button type="button" class="btn light small-btn" data-action="sessions-refresh">تحديث</button></div>'}
  </section>`;
}

// One Arabic search normalization for every role (Instinct search
// inspection, corrected): diacritics/tatweel dropped, hamza/ya/ta-marbuta
// folded, Arabic-Indic/Persian digits become Latin. It matches only data
// already loaded for this role; it grants nothing and never ranks by
// distance, restaurant/menu, rating or paid priority.
function normalizeArabicSearch(value) {
  return String(value || '').normalize('NFKD').toLowerCase()
    .replace(/[\u064b-\u065f\u0670\u0640]/g, '')
    .replace(/[إأآٱ]/g, 'ا').replace(/ؤ/g, 'و').replace(/[ئى]/g, 'ي')
    .replace(/ة/g, 'ه').replace(/[\u0660-\u0669]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\s+/g, ' ').trim();
}
function normalizeAdminSearch(value) { return normalizeArabicSearch(value); }
// Every typed word must appear somewhere in the allowed fields, so
// «ساره ٠١٠» and «سارة 010» find the same account.
function matchesArabicSearch(values, query) {
  const words = normalizeArabicSearch(query).split(' ').filter(Boolean);
  if (!words.length) return true;
  const haystack = normalizeArabicSearch(asArray(values).join(' '));
  return words.every((word) => haystack.includes(word));
}
// Active search/filters are always visible as clearable chips; a hidden
// filter must never silently empty a list. Items: [target, label, value].
function activeSearchChipsHtml(items) {
  const active = asArray(items).filter((item) => item && String(item[2] || '').trim());
  if (!active.length) return '';
  return `<div class="active-search-chips" role="group" aria-label="البحث والفلاتر الشغالة">
    <span class="active-search-label">شغال دلوقتي:</span>
    ${active.map(([target, label, value]) => `<button type="button" class="active-search-chip" data-action="clear-search-filter" data-target="${esc(target)}" aria-label="امسح ${esc(label)} ${esc(value)}"><span>${esc(label)}: ${esc(value)}</span><span aria-hidden="true">×</span></button>`).join('')}
    ${active.length > 1 ? `<button type="button" class="active-search-chip clear-all" data-action="clear-search-filter" data-target="${esc(active.map(([target]) => target).join(','))}">مسح الكل</button>` : ''}
  </div>`;
}
function searchNoResultsHtml(query, hint = 'جرّب كلمة تانية أو امسح الفلاتر.') {
  const word = String(query || '').trim();
  return `<div class="empty-card" role="status"><b>${word ? `مفيش نتايج لـ «${esc(word)}»` : 'مفيش نتايج مطابقة'}</b><small>${esc(hint)}</small></div>`;
}
/* ----- Support chat (customer/captain + staff inbox) ----- */
const SUPPORT_CATEGORY_LABELS = { general: 'سؤال عام', order: 'طلب', account: 'الحساب', payment: 'دفع ورسوم', safety: 'سلامة', other: 'حاجة تانية' };
const SUPPORT_STATUS_LABELS = { open: 'مفتوحة', pending: 'بانتظار الرد', assigned: 'مع موظف', waiting_customer: 'بانتظار العميل', waiting_staff: 'بانتظار الفريق', resolved: 'اتحلت', closed: 'مقفولة' };
const supportThreadStatus = (thread) => SUPPORT_STATUS_LABELS[thread?.status] || thread?.status || 'مفتوحة';
// One-box composer: the customer writes only the problem; the subject is
// derived from its first line (server still enforces 3..140 chars).
function supportSubjectFromBody(body) {
  const text = String(body || '');
  const firstLine = text.split(/\r?\n/).map((line) => line.trim()).find(Boolean) || '';
  const collapsed = (firstLine.length >= 3 ? firstLine : text).replace(/\s+/g, ' ').trim();
  if (collapsed.length < 3) return 'رسالة لخدمة العملاء';
  if (collapsed.length <= 140) return collapsed;
  const cut = collapsed.slice(0, 140);
  const space = cut.lastIndexOf(' ');
  return (space > 40 ? cut.slice(0, space) : cut).trim();
}
function saveSupportNewDraft() {
  const draft = state.supportNewDraft;
  if (!draft.subject && !draft.body && !draft.orderId && draft.category === 'general') {
    safeStorageRemove(SUPPORT_NEW_DRAFT_KEY); return;
  }
  safeStorageSet(SUPPORT_NEW_DRAFT_KEY, JSON.stringify({ userId: state.user?.id || '', savedAt: Date.now(), ...draft }));
}
function clearSupportNewDraft() {
  state.supportNewDraft = emptySupportNewDraft();
  safeStorageRemove(SUPPORT_NEW_DRAFT_KEY);
}
// Optional common problems: tapping one only fills the box (and category),
// it never sends. Typed text is never overwritten.
const SUPPORT_QUICK_PROBLEMS = [
  ['الكابتن اتأخر', 'order', 'الكابتن اتأخر عن الطلب، محتاج مساعدة. '],
  ['مشكلة في الطلب', 'order', 'عندي مشكلة في الطلب: '],
  ['الدفع والرسوم', 'payment', 'عندي سؤال عن الدفع أو الرسوم: '],
  ['حسابي', 'account', 'عندي مشكلة في حسابي: '],
  ['حاجة تانية', 'other', ''],
];
const supportRequesterName = (thread) => thread?.requesterName || thread?.customerName || thread?.userName || thread?.requester?.name || thread?.user?.name || '';
const supportAssigneeName = (thread) => thread?.assigneeName || thread?.assignedToName || thread?.assignee?.name || '';
function normalizeSupportThreads(data) {
  return asArray(data?.threads || data?.items || data);
}
// ---- Page-scoped polling: one scheduler, no overlap, hidden/offline = stopped ----
// Support chat pages poll every 15s; home/orders every 20s; admin every
// 30s; profile/notifications every 45s (account/notifications only).
// No page polls faster than 15s: at 8s one support screen left open all
// day cost ~10,800 requests; 15s costs 5,760 and push/manual refresh
// still update instantly. Consecutive poll failures back off x2/x4.
// create/auth/legal/static pages do not poll at all. The next tick is
// scheduled only after the previous one finishes, so slow networks can
// never stack overlapping polls, and hiding the tab cancels the timer.
let pollTimer = null;
let pollInFlight = false;
let pollFailures = 0;
function pollPlan() {
  if (!state.user || document.hidden || !state.online || navigator.onLine === false) return null;
  const inSupport = state.view === 'support'
    || (state.view === 'admin' && effectivePowerSection() === 'support');
  if (inSupport) return { delay: 15000, run: () => pollSupport() };
  if (['home', 'orders'].includes(state.view)) return { delay: 20000, run: pollOrders };
  if (state.view === 'admin') return { delay: 30000, run: pollOrders };
  if (['profile', 'notifications', 'points'].includes(state.view)) return { delay: 45000, run: pollAccount };
  return null;
}
function schedulePolling(delayOverride) {
  clearTimeout(pollTimer); pollTimer = null;
  const plan = pollPlan();
  if (!plan) return;
  if (delayOverride !== undefined) pollFailures = 0;
  // Backpressure: repeated failures (429/503/network) stretch the next
  // tick x2 then x4 instead of hammering a struggling service at the
  // base cadence forever. Success resets to the base cadence.
  const backoff = Math.min(4, 2 ** pollFailures);
  pollTimer = setTimeout(async () => {
    pollTimer = null;
    if (pollInFlight || document.hidden || !state.online || navigator.onLine === false) { schedulePolling(); return; }
    pollInFlight = true;
    let ok = true;
    try { ok = (await plan.run()) !== false; } catch { ok = false; /* keep current screen */ }
    pollInFlight = false;
    pollFailures = ok ? 0 : Math.min(2, pollFailures + 1);
    schedulePolling();
  }, delayOverride ?? plan.delay * backoff);
  pollTimer?.unref?.();
}
async function pollOrders() {
  const previousOrders = ownOrderAnnouncementSnapshot();
  try { await loadMe({ retries: 1 }); } catch { return false; }
  await loadOrders({ extras: false });
  if (!state.myOrdersError) announceOwnOrderChanges(previousOrders);
  const editing = document.activeElement?.matches?.('input,textarea,select');
  if (!editing) render();
  return !state.myOrdersError && !state.openOrdersError;
}
async function pollAccount() {
  try { await loadMe({ retries: 1 }); } catch { return false; }
  const editing = document.activeElement?.matches?.('input,textarea,select');
  if (!editing) render();
  return true;
}
// Foreground push arrival: refresh the authenticated inbox/unread count
// immediately instead of waiting for the page poll. Bursts coalesce into
// one in-flight refresh plus at most one queued follow-up, so a batch of
// pushes cannot stampede /api/me. The generic push payload is never
// trusted for content; loadMe re-reads the real notifications.
let pushNotificationRefreshInFlight = null;
let pushNotificationRefreshQueued = false;
function refreshNotificationsFromPush() {
  if (!state.user || !state.online || navigator.onLine === false) return Promise.resolve(false);
  if (pushNotificationRefreshInFlight) {
    pushNotificationRefreshQueued = true;
    return pushNotificationRefreshInFlight;
  }
  const accountId = String(state.user.id || '');
  pushNotificationRefreshInFlight = (async () => {
    try {
      do {
        pushNotificationRefreshQueued = false;
        await loadMe({ retries: 1 });
        if (String(state.user?.id || '') !== accountId) break;
        const editing = document.activeElement?.matches?.('input,textarea,select');
        if (!editing) render();
      } while (pushNotificationRefreshQueued && state.user);
      return true;
    } catch {
      return false;
    } finally {
      pushNotificationRefreshInFlight = null;
      pushNotificationRefreshQueued = false;
    }
  })();
  return pushNotificationRefreshInFlight;
}
window.addEventListener('ingobia:push-received', () => {
  void refreshNotificationsFromPush();
});
let supportThreadsInFlight = null;
async function loadSupportThreads({ silent = false, renderAfter = true } = {}) {
  if (supportThreadsInFlight) return supportThreadsInFlight;
  supportThreadsInFlight = loadSupportThreadsOnce({ silent, renderAfter })
    .finally(() => { supportThreadsInFlight = null; });
  return supportThreadsInFlight;
}
async function loadSupportThreadsOnce({ silent = false, renderAfter = true } = {}) {
  const roleContext = currentRoleContext();
  if (!silent) { state.supportLoading = true; if (renderAfter && ['support', 'admin'].includes(state.view)) render(false); }
  try {
    const data = await api('/api/support/threads?limit=50');
    if (!isCurrentRoleContext(roleContext)) return state.supportThreads;
    const mergedThreads = mergeFirstPage(state.supportThreads, normalizeSupportThreads(data), 50,
      state.supportCursor, state.supportHasMore, data.pagination,
      { preserveLoadedPages: silent && (state.supportPagesLoaded || 1) > 1 });
    if (!silent) state.supportPagesLoaded = 1;
    state.supportThreads = mergedThreads.rows;
    state.supportCursor = mergedThreads.cursor;
    state.supportHasMore = mergedThreads.hasMore;
    state.supportError = '';
    state.supportLoadFailed = false;
  } catch (error) {
    state.supportLoadFailed = true;
    if (!silent || state.supportThreads === null) state.supportError = friendlyErrorMessage(error, 'تعذر تحميل المحادثات. جرّب تاني.');
    if (state.supportThreads === null) state.supportThreads = [];
  } finally {
    state.supportLoading = false;
    if (renderAfter && ['support', 'admin'].includes(state.view)) render(false);
  }
  return state.supportThreads;
}
async function openSupportThread(id, { silent = false, renderAfter = true } = {}) {
  // Every open is a new generation, even re-opening the same thread:
  // joining an older in-flight request could resurrect a thread the
  // user already left, or pre-action data after claim/status/message.
  // Only the latest generation may apply its response or mark read.
  const generation = ++supportThreadGeneration;
  const accountId = state.user?.id || '';
  const role = state.user?.role || '';
  const promise = openSupportThreadOnce(id, { silent, renderAfter, generation, accountId, role })
    .finally(() => {
      if (supportThreadInFlight?.generation === generation) supportThreadInFlight = null;
    });
  supportThreadInFlight = { id, generation, promise };
  return promise;
}
async function openSupportThreadOnce(id, { silent = false, renderAfter = true, generation, accountId, role } = {}) {
  // Still in the support context as well: an open started from an admin
  // action must not apply (or mark read) after the user moved elsewhere.
  const isCurrent = () => isCurrentSupportThreadOpen(generation, accountId, role) && inSupportContext();
  if (!isCurrent()) return false;
  if (!silent) { state.supportLoading = true; if (renderAfter) render(false); }
  try {
    // Silent poll of the open thread fetches only messages after the last
    // one we hold; a fresh open loads the latest page. Snapshot what the
    // merge needs before awaiting, so a newer open cannot change the
    // meaning of this request halfway through.
    const sameThread = state.supportThread?.id === id;
    const heldAtStart = sameThread ? state.supportMessages : [];
    const olderPagesAtStart = sameThread ? (state.supportOlderPagesLoaded || 0) : 0;
    // Do not clear the currently displayed thread before the response
    // lands: if this open goes stale (newer open, leaving, account
    // switch) or fails, the screen the user is still on stays intact.
    const incremental = silent && sameThread && state.supportMessagesCursor;
    const data = await api(`/api/support/threads/${encodeURIComponent(id)}${incremental ? `?after=${encodeURIComponent(state.supportMessagesCursor)}` : ''}`);
    // Slow A, fast B: B already applied and A is now an older
    // generation. Discard A whole — no thread/messages, no error
    // clearing, no loading/render side effects, and no read receipt.
    if (!isCurrent()) return false;
    state.supportThread = data.thread || data;
    const incoming = asArray(data.messages || state.supportThread?.messages);
    // Losing support.notes purges already-loaded internal notes at once.
    const held = data.messagesPagination?.canViewInternalNotes === false
      ? heldAtStart.filter((m) => !m.internal) : heldAtStart;
    const byTimeThenId = (a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || ''))
      || String(a.id).localeCompare(String(b.id));
    if (incremental) {
      const seen = new Set(held.map((m) => m.id));
      state.supportMessages = [...held, ...incoming.filter((m) => !seen.has(m.id))].sort(byTimeThenId);
    } else if (sameThread && olderPagesAtStart > 0) {
      // Re-opening/polling the latest page must not wipe older pages
      // already loaded, whatever the fresh page size/hasOlder says.
      const freshIds = new Set(incoming.map((m) => m.id));
      state.supportMessages = [...held.filter((m) => !freshIds.has(m.id)), ...incoming].sort(byTimeThenId);
    } else {
      state.supportMessages = incoming;
      state.supportOlderCursor = data.messagesPagination?.olderCursor || null;
      state.supportHasOlder = Boolean(data.messagesPagination?.hasOlder);
      state.supportOlderPagesLoaded = 0;
    }
    if (!sameThread || data.messagesPagination?.latestCursor) {
      state.supportMessagesCursor = data.messagesPagination?.latestCursor || null;
    }
    state.supportCannedReplies = asArray(data.cannedReplies || data.canned || []);
    if (!sameThread) {
      state.supportDraft = supportReplyDrafts.get(supportReplyDraftKey(id)) || '';
      state.supportInternal = false;
    }
    if (data.messagesPagination?.canViewInternalNotes === false) {
      state.supportInternal = false;
      state.supportMessages = state.supportMessages
        .filter((message) => !(message.internal || message.isInternal));
    } else purgeInternalNotesState();
    state.supportError = '';
    // Read receipt only for the generation still on screen, checked
    // again immediately before sending. The key binds account+role and
    // the latest known message, so a stale open never consumes the
    // current open's receipt (and vice versa).
    const latestMessage = state.supportMessages[state.supportMessages.length - 1];
    const readKey = `${accountId}:${role}:${id}:${state.supportMessagesCursor || latestMessage?.id || ''}:${state.supportMessages.length}`;
    if (isCurrent() && state.supportLastReadKey !== readKey) {
      state.supportLastReadKey = readKey;
      api(`/api/support/threads/${encodeURIComponent(id)}/read`, { method: 'POST', body: {} }).catch(() => {});
    }
    return true;
  } catch (error) {
    if (!isCurrent()) return false;
    if (!silent) state.supportError = friendlyErrorMessage(error, 'تعذر فتح المحادثة. جرّب تاني.');
    return false;
  } finally {
    // A stale request finishing late must not switch off the newer
    // open's loading state or repaint over its screen.
    if (isCurrent()) {
      state.supportLoading = false;
      if (renderAfter && inSupportContext()) render(false);
    }
  }
}
let supportPollInFlight = false;
async function pollSupport() {
  if (!state.user || document.hidden || !state.online || navigator.onLine === false || supportPollInFlight) return true;
  supportPollInFlight = true;
  try { return (await pollSupportOnce()) !== false; } finally { supportPollInFlight = false; }
}
async function pollSupportOnce() {
  if (!inSupportContext()) return true;
  const editing = document.activeElement?.matches?.('input,textarea,select');
  if (state.supportPendingRender && !editing) { state.supportPendingRender = false; render(false); return true; }
  const before = JSON.stringify([state.supportThreads, state.supportThread, state.supportMessages]);
  if (state.supportThread?.id) {
    // If the user opened another thread (or left/switched account)
    // while this poll was in flight, its result is stale: the newer
    // open owns the screen, so do not compare or render from here.
    const applied = await openSupportThread(state.supportThread.id, { silent: true, renderAfter: false });
    if (!applied) return false;
  } else {
    await loadSupportThreads({ silent: true, renderAfter: false });
    if (state.supportLoadFailed) return false;
  }
  const after = JSON.stringify([state.supportThreads, state.supportThread, state.supportMessages]);
  if (before !== after) {
    if (editing) state.supportPendingRender = true;
    else render(false);
  }
  return true;
}
function filteredSupportThreads() {
  // Search/status filtering is a staff tool; a customer/captain always
  // sees their own conversations unfiltered, even if a staff filter value
  // survived a role switch in state.
  const staff = isSupportStaff();
  const query = staff ? state.supportQuery : '';
  return asArray(state.supportThreads).filter((thread) => {
    if (staff && state.supportStatusFilter !== 'all' && thread.status !== state.supportStatusFilter) return false;
    if (staff && state.supportScopeFilter === 'mine' && String(thread.assigneeId || thread.assignee?.id || '') !== String(state.user?.id || '')) return false;
    if (staff && state.supportScopeFilter === 'unassigned' && (thread.assigneeId || thread.assignee?.id)) return false;
    if (staff && state.supportScopeFilter === 'unread' && !(thread.unreadCount || thread.unread)) return false;
    return matchesArabicSearch([thread.subject, supportRequesterName(thread),
      SUPPORT_CATEGORY_LABELS[thread.category] || 'سؤال عام', thread.orderId,
      thread.lastMessage, thread.preview], query);
  });
}
function supportActiveChipsHtml() {
  if (!isSupportStaff()) return '';
  return activeSearchChipsHtml([
    ['supportQuery', 'بحث', state.supportQuery],
    ['supportStatus', 'الحالة', state.supportStatusFilter !== 'all'
      ? (SUPPORT_STATUS_LABELS[state.supportStatusFilter] || 'حالة محددة') : ''],
  ]);
}
function supportThreadListHtml() {
  const staff = isSupportStaff();
  const threads = filteredSupportThreads();
  if (!threads.length) {
    if (staff && (state.supportQuery.trim() || state.supportStatusFilter !== 'all')) {
      const named = [
        state.supportQuery.trim() ? `بحث «${state.supportQuery.trim()}»` : '',
        state.supportStatusFilter !== 'all'
          ? `حالة «${SUPPORT_STATUS_LABELS[state.supportStatusFilter] || 'محددة'}»` : '',
      ].filter(Boolean).join(' و');
      return searchNoResultsHtml(named,
        'جرّب كلمة تانية أو امسح البحث والحالة من الشرائح اللي فوق.'
        + (state.supportHasMore ? ' البحث في المحادثات المحمّلة بس، وفي أقدم لسه ما اتحمّلش.' : ''));
    }
    return `<div class="empty-card support-empty" role="status"><b>${state.supportThreads?.length ? 'مفيش محادثات مطابقة' : staff ? 'مفيش محادثات لسه' : 'لسه مفيش محادثات سابقة'}</b><small>${staff ? 'محادثات العملاء والكباتن هتظهر هنا أول ما توصل.' : 'رسالتك هتظهر هنا بعد ما تبعتها، وردنا هيكون في نفس المحادثة.'}</small></div>`;
  }
  return `${staff ? `<p class="search-result-count" role="status">ظاهر ${threads.length} من ${asArray(state.supportThreads).length} محادثة محمّلة${state.supportHasMore ? ' · وفي أقدم لسه ما اتحمّلش' : ''} · المفتوحة والمنتظرة الأول، وبعدها الأحدث تحديثًا</p>` : ''}<div class="support-thread-list${staff ? '' : ' compact'}">${firstCards(threads, 'support').shown.map((thread) => `<button type="button" class="support-thread-row" data-action="open-support-thread" data-id="${esc(thread.id)}">
    <span class="support-thread-main"><b>${esc(thread.subject || 'محادثة دعم')}</b>
    ${staff ? `<small>${[supportRequesterName(thread), SUPPORT_CATEGORY_LABELS[thread.category] || thread.category, thread.orderId ? `طلب ${thread.orderId}` : '', supportAssigneeName(thread) ? `مع ${supportAssigneeName(thread)}` : '' ].filter(Boolean).map(esc).join(' · ')}</small>` : ''}
    <small class="support-preview">${esc(thread.lastMessage || thread.preview || thread.body || '')}</small></span>
    <span class="support-thread-side"><span class="badge ${['resolved','closed'].includes(thread.status) ? '' : 'warn'}">${esc(supportThreadStatus(thread))}</span>
    <small>${esc(formatDateTime(thread.updatedAt || thread.lastMessageAt || thread.createdAt))}</small>
    ${thread.unreadCount || thread.unread ? `<span class="unread-pill">${esc(thread.unreadCount || thread.unread)} جديد</span>` : ''}</span>
  </button>`).join('')}</div>${firstCards(threads, 'support').more}`;
}
function supportInboxHtml(embedded = false) {
  const staff = isSupportStaff();
  const statusCounts = {};
  for (const thread of asArray(state.supportThreads)) {
    statusCounts[thread.status] = (statusCounts[thread.status] || 0) + 1;
  }
  // Staff keep search + small horizontally scrollable status chips (no
  // giant native select). Customers/captains get no search and no status
  // filter at all: just their previous conversations, compact.
  const filters = staff ? `<div class="support-filters">
      <label class="sr-only" for="support-search">ابحث في المحادثات</label>
      <div class="search-field">${icon('search')}<input id="support-search" type="search" aria-label="بحث محادثات الدعم" placeholder="ابحث بعنوان أو اسم…" value="${esc(state.supportQuery)}" autocomplete="off"></div>
      <small class="support-chips-hint" aria-hidden="true">مرّر يمين وشمال عشان تشوف كل الحالات</small>
      <div class="support-status-chips" role="group" aria-label="فلترة بحالة المحادثة، مرّر لعرض باقي الحالات">
        <button type="button" class="support-chip${state.supportStatusFilter === 'all' ? ' active' : ''}" data-action="support-status-chip" data-status="all" aria-pressed="${state.supportStatusFilter === 'all'}">الكل <span>${asArray(state.supportThreads).length}</span></button>
        ${Object.entries(SUPPORT_STATUS_LABELS).map(([value, label]) => `<button type="button" class="support-chip${state.supportStatusFilter === value ? ' active' : ''}" data-action="support-status-chip" data-status="${value}" aria-pressed="${state.supportStatusFilter === value}">${label} <span>${statusCounts[value] || 0}</span></button>`).join('')}
      </div>
      <div class="support-status-chips" role="group" aria-label="فلترة سريعة">${[['all','الكل'],['mine','المسندة ليا'],['unassigned','من غير مسؤول'],['unread','فيها جديد']].map(([v,l])=>`<button type="button" class="support-chip${state.supportScopeFilter===v?' active':''}" data-action="support-scope-chip" data-scope="${v}" aria-pressed="${state.supportScopeFilter===v}">${l}</button>`).join('')}</div>
      <div id="support-active-chips">${supportActiveChipsHtml()}</div>
    </div>` : '';
  return `<section class="form-card support-inbox" aria-busy="${state.supportLoading}">
    ${embedded ? '' : `<div class="section-head"><h2>${staff ? 'صندوق المحادثات' : 'محادثاتك السابقة'}</h2><button type="button" class="btn light small-btn" data-action="support-refresh">تحديث</button></div>`}
    ${state.supportError ? `<div class="notice-card compact support-state-error" role="alert"><b>ما قدرناش نحدّث المحادثات</b><p>${esc(state.supportError)}</p><button type="button" class="btn light small-btn" data-action="support-refresh">حاول تاني</button></div>` : ''}
    ${filters}
    ${state.supportLoading && state.supportThreads === null ? skeletonCards(3, 'بنحمّل المحادثات') : `<div id="support-thread-list">${supportThreadListHtml()}</div>${loadMoreButton('support', state.supportHasMore, 'عرض محادثات أقدم')}`}
  </section>`;
}
function supportNewThreadHtml() {
  if (isSupportStaff()) return '';
  const draft = state.supportNewDraft;
  const orders = state.myOrders.slice(0, 20);
  const category = SUPPORT_CATEGORY_LABELS[draft.category] ? draft.category : 'general';
  const detailsOpen = Boolean(draft.subject || draft.orderId || category !== 'general');
  // Fast path first: one message box + send. Subject/category/related
  // order are optional and folded away; the subject is derived from the
  // message when left empty.
  return `<section class="form-card support-quick"><h2>كلّمنا بسرعة</h2>
    <p class="one-line">اكتب مشكلتك وابعت على طول، وهنرد عليك هنا.</p>
    <form id="support-new-form">
      <label for="support-new-body">اكتب مشكلتك</label>
      <textarea id="support-new-body" name="body" required maxlength="4000" rows="4" autocomplete="off" autocapitalize="sentences" enterkeyhint="send" aria-describedby="support-draft-note" placeholder="مثال: الكابتن اتأخر ومش عارف أوصل له">${esc(draft.body)}</textarea>
      <small class="support-quick-label">اختصار اختياري يملأ الصندوق، ومش بيبعت لوحده:</small>
      <div class="support-quick-chips" role="group" aria-label="مشكلات شائعة">
        ${SUPPORT_QUICK_PROBLEMS.map(([label, quickCategory, text]) => `<button type="button" class="support-chip${category === quickCategory && draft.body === text && text ? ' active' : ''}" data-action="support-quick" data-category="${quickCategory}" data-text="${esc(text)}" aria-pressed="${category === quickCategory && draft.body === text && Boolean(text)}">${label}</button>`).join('')}
      </div>
      <details class="more-details support-more"${detailsOpen ? ' open' : ''}>
        <summary>تفاصيل اختيارية <small>نوع المشكلة أو طلب مرتبط أو عنوان</small></summary>
        <label for="support-new-subject">عنوان المشكلة <small>(اختياري)</small></label>
        <input id="support-new-subject" name="subject" maxlength="140" value="${esc(draft.subject)}" placeholder="سيبه فاضي وهناخد العنوان من رسالتك">
        <div class="two-cols">
          <div><label for="support-new-category">نوع المشكلة</label>
          <select id="support-new-category" name="category">${Object.entries(SUPPORT_CATEGORY_LABELS).map(([value, label]) => `<option value="${value}" ${category === value ? 'selected' : ''}>${label}</option>`).join('')}</select></div>
          <div><label for="support-new-order">طلب مرتبط <small>(اختياري)</small></label>
          <select id="support-new-order" name="orderId"><option value="">من غير طلب</option>
          ${orders.map((order) => `<option value="${esc(order.id)}" ${String(draft.orderId) === String(order.id) ? 'selected' : ''}>${esc(order.details || orderTypeLabel(order))} · ${esc(statusLabel(order))}</option>`).join('')}</select></div>
        </div>
      </details>
      <div class="support-send-row">
        <small id="support-draft-note">مسودتك بتتحفظ على جهازك لحد ما تبعت.</small>
        <button class="btn" ${state.supportNewSending ? 'disabled' : ''}>${state.supportNewSending ? 'بنبعت…' : 'ابعت لخدمة العملاء'}</button>
      </div>
    </form></section>`;
}
function supportMessageHtml(message) {
  const internal = Boolean(message.internal || message.isInternal);
  const mine = Boolean(message.mine || message.isMine)
    || [message.senderId, message.authorId, message.userId].some((id) => id && String(id) === String(state.user?.id));
  const author = message.authorName || message.senderName || message.author?.name
    || (internal ? 'الفريق' : mine ? 'أنت' : PRIVILEGED_ROLES.includes(message.authorRole || message.senderRole) ? 'خدمة العملاء' : supportRequesterName(state.supportThread) || 'صاحب المحادثة');
  return `<article class="support-message ${mine && !internal ? 'mine' : ''} ${internal ? 'internal' : ''}">
    <div class="support-message-head"><b>${internal ? 'ملاحظة داخلية' : esc(author)}</b><small>${esc(formatDateTime(message.createdAt || message.created_at))}</small></div>
    ${internal ? `<small class="internal-note-label">للفريق بس · مش باينة للعميل${author ? ` · ${esc(author)}` : ''}</small>` : ''}
    <p>${esc(message.body || message.text || '')}</p>
  </article>`;
}
function cannedReplyText(reply) {
  return typeof reply === 'string' ? reply : (reply?.body || reply?.text || reply?.message || '');
}
function supportThreadHtml() {
  purgeInternalNotesState();
  const thread = state.supportThread;
  const staff = isSupportStaff();
  const canInternal = canUseInternalNotes(thread);
  const staffUsers = powerUsers().filter((user) => PRIVILEGED_ROLES.includes(user.role) || asArray(user.grantedRoles).some((role) => PRIVILEGED_ROLES.includes(role)));
  const closed = ['resolved', 'closed'].includes(thread.status);
  // Each staff tool follows its own capability, matching the server:
  // claim/transfer need support.assign, status needs support.manage,
  // a public staff reply needs support.reply, internal notes need
  // support.notes. The thread owner always replies as the owner.
  const isThreadOwner = String(thread.userId || thread.user?.id || '') === String(state.user?.id || '');
  const canAssignSupport = staff && hasAnyCapability(['support.assign']);
  const canManageSupport = staff && hasAnyCapability(['support.manage']);
  const canEscalateSupport = staff && !isThreadOwner && hasAnyCapability(['support.escalate']);
  const canDecideAppeal = staff && !isThreadOwner && thread.category === 'appeal' && !closed && hasAnyCapability(['support.manage']) && hasAnyCapability(['users.ban']);
  const canReplySupport = !staff || isThreadOwner || hasAnyCapability(['support.reply']);
  const internalOnly = staff && !canReplySupport && canInternal;
  const effectiveInternal = canInternal && (internalOnly || state.supportInternal);
  return `<div class="support-thread-view ${staff ? 'staff' : 'customer'}"><section class="page-title subview-head">
      <button type="button" class="ghost small-btn" data-action="support-back">رجوع للمحادثات</button>
      <h1>${esc(thread.subject || 'محادثة دعم')}</h1>
      <p>${[supportRequesterName(thread), SUPPORT_CATEGORY_LABELS[thread.category] || thread.category, thread.orderId ? `طلب ${thread.orderId}` : '', supportAssigneeName(thread) ? `مع ${supportAssigneeName(thread)}` : ''].filter(Boolean).map(esc).join(' · ')}</p>
      <span class="badge ${closed ? '' : 'warn'}">${esc(supportThreadStatus(thread))}</span>
      ${staff && !isThreadOwner && thread.orderId && hasAnyCapability(['orders.manage','support.escalate','fees.adjust'])
        ? `<button type="button" class="btn light small-btn" data-action="support-order-actions" data-order="${esc(thread.orderId)}">إجراءات الطلب المرتبط</button>` : ''}
    </section>
    ${state.supportError ? `<div class="notice-card compact" role="alert"><p>${esc(state.supportError)}</p></div>` : ''}
    ${canAssignSupport || canManageSupport || canEscalateSupport || canDecideAppeal ? `<section class="form-card support-staff-tools"><div class="section-head"><h2>إدارة المحادثة${helpBtn('إدارة المحادثة')}</h2>
      ${canAssignSupport ? '<button type="button" class="btn light small-btn" data-action="support-claim">استلم المحادثة</button>' : ''}</div>
      <details class="more-details"><summary>${canAssignSupport && canManageSupport ? 'تحويل أو تغيير الحالة' : canAssignSupport ? 'تحويل المحادثة' : 'تغيير الحالة'}</summary>
        ${canAssignSupport ? `<form id="support-transfer-form" class="power-form">
          <div><label for="support-assignee">حوّل لموظف</label>
          ${staffUsers.length ? `<select id="support-assignee" name="assigneeId" required><option value="">اختر موظفًا</option>${staffUsers.map((user) => `<option value="${esc(user.id)}">${esc(user.name)} · ${esc(ROLE_LABELS[user.role] || 'حساب')}</option>`).join('')}</select>`
            : '<p class="one-line">قائمة الموظفين لسه ما اتحمّلتش؛ حدّث الصفحة واختار بالاسم.</p>'}</div>
          <button class="btn light">حوّل المحادثة</button>
        </form>` : ''}
        ${canDecideAppeal ? `<form id="support-appeal-form" class="power-form">
          <div><label for="support-appeal-decision">قرار الاعتراض على الحظر</label>
          <select id="support-appeal-decision" name="decision" required>
            <option value="">اختر القرار</option><option value="lifted">رفع الحظر وتفعيل الحساب</option><option value="kept">استمرار الحظر</option></select></div>
          <div><label for="support-appeal-reason">سبب القرار (هيوصل لصاحب الحساب)</label>
          <input id="support-appeal-reason" name="reason" required minlength="3" maxlength="500" placeholder="اكتب سبب واضح"></div>
          <button class="btn">تنفيذ القرار وقفل الاعتراض</button>
        </form>` : ''}
        ${canEscalateSupport && !closed ? `<form id="support-escalate-form" class="power-form">
          <div><label for="support-escalate-reason">تصعيد للمدير</label>
          <input id="support-escalate-reason" name="reason" required minlength="3" maxlength="500" placeholder="ليه محتاج المدير؟"></div>
          <button class="btn light">صعّد للمدير</button>
        </form>` : ''}
        ${canManageSupport ? `<form id="support-status-form" class="power-form">
          <div><label for="support-status">حالة المحادثة</label>
          <select id="support-status" name="status">${Object.entries(SUPPORT_STATUS_LABELS).map(([value, label]) => `<option value="${value}" ${thread.status === value ? 'selected' : ''}>${label}</option>`).join('')}</select></div>
          <button class="btn light">حفظ الحالة</button>
        </form>` : ''}
      </details></section>` : ''}
    <section class="support-messages" aria-live="polite">
      ${loadMoreButton('support-older', state.supportHasOlder, 'عرض رسائل أقدم')}
      ${state.supportMessages.length ? state.supportMessages.map(supportMessageHtml).join('') : '<div class="empty-card support-empty" role="status"><b>لسه مفيش رسائل</b><small>اكتب رسالتك تحت وابعتها، وهتظهر هنا مع الرد.</small></div>'}
    </section>
    ${canReplySupport || canInternal ? `<section class="form-card support-composer">
      ${staff && canReplySupport && state.supportCannedReplies.length ? `<div class="canned-replies" aria-label="ردود جاهزة"><small>ردود جاهزة</small><div>${state.supportCannedReplies.map((reply, index) => `<button type="button" class="ghost small-btn" data-action="support-canned" data-index="${index}">${esc(typeof reply === 'string' ? reply.slice(0, 42) : (reply.title || reply.label || cannedReplyText(reply).slice(0, 42)))}</button>`).join('')}</div></div>` : ''}
      <form id="support-message-form">
        <label for="support-message-body">${internalOnly ? 'ملاحظة داخلية للفريق' : staff && !isThreadOwner ? 'ردك' : 'رسالتك لخدمة العملاء'}</label>
        ${closed ? `<div class="notice-card compact" role="status"><p>${staff && !isThreadOwner ? `المحادثة مغلقة.${canManageSupport ? ' أعد فتحها من إدارة المحادثة قبل الرد' : ' إعادة فتحها محتاجة صلاحية إدارة المحادثات'}${canInternal ? '، أو احفظ ملاحظة داخلية للفريق' : ''}.` : 'المحادثة مغلقة. افتح محادثة جديدة لو محتاج مساعدة تانية.'}</p></div>` : ''}
        ${internalOnly ? '<p class="one-line">الرد على العميل مش متاح لحسابك، لكن تقدر تحفظ ملاحظة داخلية للفريق.</p>' : ''}
        <textarea id="support-message-body" name="body" required maxlength="4000" autocomplete="off" autocapitalize="sentences" enterkeyhint="send" placeholder="${effectiveInternal ? 'اكتب ملاحظة للفريق بس…' : 'اكتب رسالتك…'}" ${closed && !effectiveInternal ? 'disabled' : ''}>${esc(state.supportDraft)}</textarea>
        <small>حتى 4000 حرف.</small>
        ${canInternal ? `<div class="reply-mode-switch" role="group" aria-label="نوع الرسالة"><button type="button" class="support-chip${!effectiveInternal?' active':''}" data-action="support-mode" data-mode="reply" aria-pressed="${!effectiveInternal}" ${internalOnly?'disabled':''}>رد للعميل</button><button type="button" class="support-chip${effectiveInternal?' active':''}" data-action="support-mode" data-mode="note" aria-pressed="${effectiveInternal}">ملاحظة للفريق بس</button></div><input type="checkbox" id="support-internal" name="internal" value="true" class="sr-only" ${effectiveInternal ? 'checked' : ''} ${internalOnly ? 'disabled' : ''} tabindex="-1" aria-hidden="true">` : ''}
        <button class="btn wide" ${closed && !effectiveInternal ? 'disabled' : ''}>${effectiveInternal ? 'احفظ الملاحظة الداخلية' : 'ابعت الرسالة'}</button>
      </form>
    </section>` : `<section class="form-card support-composer"><div class="notice-card compact" role="status"><p>الرد في المحادثة دي مش متاح لحسابك. لو ده غلط، كلّم المدير.</p></div></section>`}</div>`;
}
function supportView() {
  if (!state.user) return authView();
  if (state.supportThread?.id) return supportThreadHtml();
  if (isSupportStaff()) {
    return subviewHead('خدمة العملاء')
      + '<p class="one-line support-intro">المحادثات المسندة ليك واللي لسه من غير مسؤول، وبتتحدث لوحدها.</p>'
      + supportInboxHtml();
  }
  // Customer/captain: isolated presentation scope, message box first,
  // previous conversations below, and no customer search/status filter.
  return subviewHead('خدمة العملاء')
    + '<div class="support-home">'
    + supportNewThreadHtml()
    + supportInboxHtml()
    + '</div>';
}

/* ----- Privileged power area ----- */
// Settlement types are exactly the server list; Arabic labels only in
// the UI, never free text (a typed type could only fail or mislead).
const ACCOUNTING_ADJUSTMENT_TYPES = [
  ['adjustment_credit', 'تسوية إضافة — تزود رصيد الحساب'],
  ['adjustment_debit', 'تسوية خصم — تقلل رصيد الحساب'],
  ['fee_waiver', 'إعفاء رسوم طلب'],
  ['fee_reduction', 'تخفيض رسوم طلب'],
  ['fee_refund', 'رد رسوم طلب'],
  ['fee_adjustment', 'تعديل رسوم طلب'],
  ['reversal', 'عكس قيد أصلي'],
];
// __LAZY_STAFF_START__
Object.assign(TERM_HELP || {}, {
  'صلاحية': 'إذن لشخص من الفريق يعمل حاجة معينة بس.',
  'صلاحيات الفريق': 'مين من الفريق يقدر يعمل إيه، ولمدة قد إيه.',
  'تصعيد': 'نقل المشكلة لمدير أعلى لو الدعم مقدرش يحلها.',
  'إسناد': 'توجيه المحادثة لموظف دعم معين يتابعها.',
  'مطابقة': 'التأكد إن الأرقام المسجلة زي اللي حصل فعلًا.',
  'حالة النظام والمخطط': 'هل الخدمة شغالة وقاعدة البيانات سليمة ولا فيه نقص.',
  'إيقاف جزئي وقت الحوادث': 'زر طوارئ يوقف جزء من الخدمة مؤقتًا وقت مشكلة كبيرة.',
  'التشغيل اليومي': 'أرقام النهارده: طلبات وشكاوى وانتظار.',
  'إدارة المحادثة': 'أدوات الدعم: حل، حظر مؤقت، أو تصعيد لمدير.',
  'أقسام الإدارة': 'كل أدوات المدير في مكان واحد، ابحث بالفعل اللي عاوزه.',
  'حسابات الناس': 'ابحث عن عميل أو كابتن وكلّمه أو عدّل حسابه.',
  'مشكلة في طلب': 'اختر طلبًا وبعدين إلغاء أو تغيير كابتن أو تخفيض رسوم.',
  'فلوس وحركات': 'كل حركة فلوس مسجلة وما بتتمسحش.',
  'إعفاءات الكباتن': 'إعفاء كابتن من رسوم المنصة أو تخفيضها.',
  'مين يقدر يعمل إيه': 'صلاحيات كل واحد في الفريق ولمدة قد إيه.',
  'طلبات توظيف كابتن': 'ناس قدمت تبقى كباتن ومستنية مراجعة صورها وبياناتها.',
});
async function loadPowerOverview({ silent = false, section = null } = {}) {
  const roleContext = currentRoleContext();
  if (!silent) { state.powerLoading = true; if (state.view === 'admin') render(false); }
  const wanted = section || (state.view === 'admin' ? effectivePowerSection() : 'users');
  try {
    const data = await api(`/api/admin/power/overview?section=${encodeURIComponent(wanted)}&usersLimit=50`);
    if (!isCurrentRoleContext(roleContext)) return state.powerOverview;
    // Section slices merge over earlier sections; the users first page
    // merges with extra user pages already loaded (poll-safe).
    const merged = { ...(state.powerOverview || {}), ...data,
      pagination: { ...(state.powerOverview?.pagination || {}), ...(data.pagination || {}) } };
    if (Array.isArray(data.users) && data.pagination?.users) {
      const mergedUsers = mergeFirstPage(state.powerOverview?.users, data.users, 50,
        state.powerOverview?.pagination?.users?.nextCursor,
        state.powerOverview?.pagination?.users?.hasMore, data.pagination.users);
      merged.users = mergedUsers.rows;
      merged.pagination.users = { ...data.pagination.users,
        nextCursor: mergedUsers.cursor, hasMore: mergedUsers.hasMore };
    }
    state.powerOverview = merged;
    if (!state.powerLoadedSections.includes(wanted)) state.powerLoadedSections.push(wanted);
    state.powerError = '';
  } catch (error) {
    if (!silent || state.powerOverview === null) state.powerError = friendlyErrorMessage(error, 'تعذر تحميل بيانات الإدارة. جرّب تاني.');
  } finally {
    state.powerLoading = false;
    if (['admin', 'support'].includes(state.view)) render(false);
  }
  return state.powerOverview;
}

// Server-side admin user search: the loaded first page is never the
// search universe. Each picker keeps its own bucket so a captain-fee
// search cannot replace the users/capability lists, and a stale reply
// for an older query/role is discarded.
const adminUserSearchTimers = {};
const adminUserSearchGenerations = {};
function adminUserSearchBucket(bucket) {
  if (!state.adminUserSearch) state.adminUserSearch = { users: null, captains: null, capability: null };
  if (!state.adminUserSearch[bucket]) {
    state.adminUserSearch[bucket] = { results: null, total: 0, loading: false,
      error: '', hasMore: false, cursor: null, query: null };
  }
  return state.adminUserSearch[bucket];
}
function adminUserSearchQuery(bucket) {
  return (bucket === 'captains' ? state.captainFeeQuery
    : bucket === 'capability' ? state.powerCapabilitySubjectQuery
      : state.powerUserQuery).trim();
}
async function loadAdminUserSearch(bucket, { append = false } = {}) {
  const slot = adminUserSearchBucket(bucket);
  const query = adminUserSearchQuery(bucket);
  if (append && (!slot.hasMore || !slot.cursor || slot.query !== query)) return false;
  const generation = (adminUserSearchGenerations[bucket] || 0) + 1;
  adminUserSearchGenerations[bucket] = generation;
  const roleContext = currentRoleContext();
  slot.loading = true; slot.error = '';
  try {
    const params = new URLSearchParams({ section: 'users', usersLimit: '50' });
    if (query) params.set('usersQuery', query);
    if (bucket === 'captains') params.set('usersRole', 'captain');
    if (append && slot.cursor) params.set('usersCursor', slot.cursor);
    const data = await api(`/api/admin/power/overview?${params}`);
    if (generation !== adminUserSearchGenerations[bucket]
      || !isCurrentRoleContext(roleContext)
      || adminUserSearchQuery(bucket) !== query) return false;
    const incoming = asArray(data.users);
    if (append) {
      const seen = new Set(asArray(slot.results).map((u) => u.id));
      slot.results = [...asArray(slot.results), ...incoming.filter((u) => !seen.has(u.id))];
    } else slot.results = incoming;
    slot.total = Number(data.pagination?.users?.total ?? slot.results.length);
    slot.cursor = data.pagination?.users?.nextCursor || null;
    slot.hasMore = Boolean(data.pagination?.users?.hasMore);
    slot.query = query;
    return true;
  } catch (error) {
    if (generation !== adminUserSearchGenerations[bucket]) return false;
    slot.error = friendlyErrorMessage(error, 'تعذر البحث في الحسابات. جرّب تاني.');
    return false;
  } finally {
    if (generation === adminUserSearchGenerations[bucket]) {
      slot.loading = false;
      if (state.view === 'admin') render(false);
    }
  }
}
function scheduleAdminUserSearch(bucket) {
  const slot = adminUserSearchBucket(bucket);
  slot.loading = true;
  clearTimeout(adminUserSearchTimers[bucket]);
  adminUserSearchTimers[bucket] = setTimeout(
    () => loadAdminUserSearch(bucket).catch(() => {}), 300);
}
function adminUserSearchResults(bucket, fallback) {
  const slot = adminUserSearchBucket(bucket);
  // Before the first server reply for this exact query, show the loaded
  // page filtered locally and label it updating; never present it as
  // the complete server result.
  return slot.query === adminUserSearchQuery(bucket) && Array.isArray(slot.results)
    ? { users: slot.results, total: slot.total, server: true, slot }
    : { users: fallback, total: fallback.length, server: false, slot };
}
function knownAdminUser(id) {
  if (!id) return null;
  const buckets = state.adminUserSearch || {};
  const pools = [powerUsers(), asArray(buckets.users?.results),
    asArray(buckets.captains?.results), asArray(buckets.capability?.results),
    state.captainFeeSelectedUser ? [state.captainFeeSelectedUser] : []];
  for (const pool of pools) {
    const found = pool.find((user) => String(user.id) === String(id));
    if (found) return found;
  }
  return null;
}
async function loadPowerAccounting({ silent = false } = {}) {
  const roleContext = currentRoleContext();
  if (!silent) { state.powerLoading = true; if (state.view === 'admin') render(false); }
  try {
    const accountingData = await api(`/api/admin/power/accounting${state.accountingUserId ? `?userId=${encodeURIComponent(state.accountingUserId)}` : ''}`);
    if (!isCurrentRoleContext(roleContext)) return state.powerAccounting;
    state.powerAccounting = accountingData;
    state.powerError = '';
  } catch (error) {
    if (!silent || state.powerAccounting === null) state.powerError = friendlyErrorMessage(error, 'تعذر تحميل المحاسبة. جرّب تاني.');
  } finally {
    state.powerLoading = false;
    if (state.view === 'admin') render(false);
  }
  return state.powerAccounting;
}
function powerOverviewData() {
  const data = state.powerOverview || {};
  return data.overview || data;
}
function powerUsers() {
  const overview = powerOverviewData();
  const users = asArray(overview.users || state.powerOverview?.users);
  return users.length ? users : asArray(state.admin?.users);
}
function powerOrders() {
  const overview = powerOverviewData();
  const orders = asArray(overview.orders || state.powerOverview?.orders);
  return orders.length ? orders : asArray(state.admin?.orders);
}
function powerFeeExemptions() {
  const overview = powerOverviewData();
  const accounting = state.powerAccounting?.accounting || state.powerAccounting || {};
  return asArray(overview.feeExemptions || overview.exemptions || accounting.feeExemptions || accounting.exemptions
    || overview.accounting?.feeExemptions || overview.accounting?.exemptions);
}
const FALLBACK_CAPABILITY_CATALOG = [
  ['support.view', 'عرض محادثات الدعم', 'شات الدعم'],
  ['support.reply', 'الرد على العملاء والكباتن', 'شات الدعم'],
  ['support.notes', 'كتابة ملاحظات داخلية', 'شات الدعم'],
  ['support.assign', 'استلام وتحويل المحادثات', 'شات الدعم'],
  ['support.manage', 'إدارة محادثات الدعم وحالتها', 'شات الدعم'],
  ['support.contact', 'التواصل الاستباقي مع العملاء والكباتن', 'شات الدعم'],
  ['support.escalate', 'تصعيد الطلبات والمحادثات', 'شات الدعم'],
  ['orders.manage', 'إدارة الطلبات: إلغاء وإعادة إسناد', 'الطلبات'],
  ['fees.adjust', 'تخفيض رسوم طلب حتى 50٪ بملاحظة للمدير', 'إعفاءات الرسوم'],
  ['users.view', 'عرض المستخدمين', 'المستخدمون'],
  ['users.mode', 'تبديل أوضاع المستخدمين', 'المستخدمون'],
  ['users.ban', 'حظر وإغلاق الحسابات', 'المستخدمون'],
  ['users.sessions', 'إنهاء جلسات المستخدمين', 'المستخدمون'],
  ['users.manage', 'إدارة المستخدمين وطلب استكمال البيانات', 'المستخدمون'],
  ['capabilities.manage', 'إدارة الصلاحيات', 'الصلاحيات'],
  ['accounting.view', 'عرض المحاسبة', 'المحاسبة'],
  ['accounting.adjust', 'تسجيل تسويات مالية', 'المحاسبة'],
  ['accounting.export', 'تصدير المحاسبة', 'المحاسبة'],
  ['fees.exempt', 'إدارة إعفاءات الرسوم', 'إعفاءات الرسوم'],
  ['fees.tiers', 'شرائح رسوم المنصة', 'إعفاءات الرسوم'],
];
function capabilityGroupLabel(raw, key) {
  const text = `${raw || ''} ${key || ''}`.toLowerCase();
  if (/support|thread|ticket|chat|دعم/.test(text)) return 'شات الدعم';
  if (/account|ledger|finance|محاسب/.test(text)) return 'المحاسبة';
  if (/fee|exempt|waive|رسوم|إعفاء/.test(text)) return 'إعفاءات الرسوم';
  if (/capabilit|permission|role|صلاح/.test(text)) return 'الصلاحيات';
  if (/user|ban|session|مستخدم/.test(text)) return 'المستخدمون';
  if (/coupon|كوبون/.test(text)) return 'الكوبونات';
  if (/complaint|شكو/.test(text)) return 'الشكاوى';
  if (/verification|document|تحقق|مستند/.test(text)) return 'التحقق والمستندات';
  if (/order|طلب/.test(text)) return 'الطلبات';
  if (/trust|ثقة/.test(text)) return 'الثقة';
  if (/point|نقاط/.test(text)) return 'النقاط';
  if (/audit|تدقيق/.test(text)) return 'التدقيق';
  return raw && /[\u0600-\u06FF]/.test(raw) ? raw : 'عام';
}
function capabilityLabel(raw, key) {
  if (raw && /[\u0600-\u06FF]/.test(raw)) return raw;
  const known = Object.fromEntries(FALLBACK_CAPABILITY_CATALOG.map(([k, label]) => [k, label]));
  if (known[key]) return known[key];
  const segments = {
    support: 'خدمة العملاء', reply: 'الرد', view: 'العرض', manage: 'الإدارة', users: 'المستخدمون',
    ban: 'الحظر', mode: 'الأوضاع', sessions: 'الجلسات', revoke: 'الإنهاء', profile: 'البيانات',
    accounting: 'المحاسبة', adjust: 'التسوية', export: 'التصدير', fees: 'الرسوم', fee: 'الرسوم',
    exemptions: 'الإعفاءات', exempt: 'الإعفاء', coupons: 'الكوبونات', capabilities: 'الصلاحيات',
    grant: 'المنح', orders: 'الطلبات', complaints: 'الشكاوى', verification: 'التحقق', trust: 'الثقة',
    points: 'النقاط', documents: 'المستندات', audit: 'التدقيق', providers: 'الخدمات', internal: 'داخلي',
    notes: 'ملاحظات', assign: 'الإسناد', status: 'الحالة', refund: 'الاسترداد', waive: 'الإعفاء', contact: 'التواصل', escalate: 'التصعيد',
    overview: 'نظرة عامة', admin: 'الإدارة', developer: 'المطور', dashboard: 'لوحة المتابعة',
    close: 'الإغلاق', reactivate: 'إعادة التفعيل', force: 'الطلب', edit: 'التعديل', create: 'الإنشاء',
    delete: 'الحذف', read: 'القراءة', write: 'الكتابة', threads: 'المحادثات', inbox: 'الصندوق',
    claim: 'الاستلام', transfer: 'التحويل', resolve: 'الحل', approve: 'الاعتماد', reject: 'الرفض',
  };
  const parts = String(key || '').split(/[._-]/).filter(Boolean);
  const translated = parts.map((part) => segments[part.toLowerCase()]);
  return translated.every(Boolean) ? translated.join(' · ') : parts.join(' ');
}
function powerCapabilityCatalog() {
  const overview = powerOverviewData();
  const raw = asArray(overview.capabilities || overview.capabilityCatalog || overview.availableCapabilities || overview.catalog
    || state.powerOverview?.capabilities || state.powerOverview?.capabilityCatalog);
  const items = raw.length ? raw : FALLBACK_CAPABILITY_CATALOG.map(([key, label, group]) => ({ key, label, group }));
  const seen = new Set();
  return items.map((item) => {
    const key = typeof item === 'string' ? item : (item.key || item.id || item.name || item.capability);
    if (!key || seen.has(key)) return null;
    seen.add(key);
    const label = typeof item === 'string' ? '' : (item.label || item.title || item.description || '');
    const group = typeof item === 'string' ? '' : (item.group || item.category || '');
    return { key, label: capabilityLabel(label, key), group: capabilityGroupLabel(group, key) };
  }).filter(Boolean);
}
function powerSummaryCards(summary) {
  const labels = {
    users: 'كل المستخدمين', customers: 'عملاء', captains: 'كباتن', orders: 'طلبات', completedOrders: 'طلبات خلصت',
    openThreads: 'محادثات مفتوحة', waitingSupportThreads: 'محادثات مستنية رد', supportThreads: 'محادثات دعم', openComplaints: 'شكاوى مفتوحة',
    platformFees: 'رسوم محصلة', fees: 'رسوم', totalFees: 'إجمالي الرسوم', refunds: 'استردادات',
    customerFees: 'رسوم تطبيق العميل', captainDebtAccrued: 'مديونية كباتن اتجمعت',
    captainDebtSettled: 'مديونية كباتن اتسددت', captainDebtOutstanding: 'مديونية كباتن باقية',
    exemptions: 'إعفاءات نشطة', activeExemptions: 'إعفاءات نشطة', adjustments: 'تسويات', balance: 'الرصيد',
    revenue: 'الإيراد', pendingCaptains: 'تحقق مستني', bannedUsers: 'حسابات محظورة', activeSessions: 'جلسات نشطة',
    exemptionsGranted: 'إعفاءات ممنوحة', exemptionsRevoked: 'إعفاءات ملغاة', adjustmentsTotal: 'إجمالي التسويات',
    feeAdjustments: 'تعديلات رسوم', openSupportThreads: 'محادثات دعم مفتوحة', supportOpen: 'دعم مفتوح',
    disputedOrders: 'طلبات متنازع عليها', overdueComplaints: 'شكاوى عدّت المهلة',
    pendingPointPurchases: 'شراء نقاط مستني', verificationChangesRequested: 'تعديل تحقق مطلوب',
    verificationRejected: 'تحقق مرفوض', openFraudFlags: 'تنبيهات احتيال مفتوحة',
    openTrustIncidents: 'حالات ثقة مفتوحة', probationUsers: 'تحت المراقبة',
  };
  const entries = Object.entries(summary || {})
    .filter(([key, value]) => labels[key] && ['number', 'string'].includes(typeof value));
  const priority = ['waitingSupportThreads','openComplaints','orders','pendingCaptains','users','captains','completedOrders','platformFees'];
  const rank = (k) => { const i = priority.indexOf(k); return i < 0 ? 99 : i; };
  entries.sort((a,b)=>rank(a[0])-rank(b[0]));
  if (!entries.length) return '';
  const cardHtml = ([key, value]) => `<div class="stat-card"><b>${esc(/fee|revenue|balance|refund|amount/i.test(key) && Number.isFinite(Number(value)) ? egp(value) : value)}</b><small>${esc(labels[key] || key)}</small></div>`;
  return `<section class="stat-grid power-stats overview-four">${entries.slice(0,4).map(cardHtml).join('')}</section>${entries.length>4?`<details class="more-details"><summary>أرقام تانية (${entries.length-4})</summary><section class="stat-grid power-stats">${entries.slice(4).map(cardHtml).join('')}</section></details>`:''}`;
}
function adminOperationsHtml() {
  const role = state.user?.role;
  const accounting = role !== 'support' || userCapabilities().includes('accounting.view');
  const groups = [
    ['التحقق والمستخدمون', ['users'], role !== 'support'],
    ['الرسوم والكوبونات', ['fee-tiers', 'coupons'], role !== 'support'],
    ['شراء النقاط', ['purchases'], role !== 'developer' && accounting],
    ['الشكاوى والاحتيال', accounting ? ['complaints', 'fraud'] : ['complaints'], role !== 'developer'],
    ['مستندات الكباتن', ['documents'], hasAnyCapability(['documents.view'])],
    ['الثقة والسلامة', ['trust', 'safety'], role !== 'support'],
    ['حالة الخدمات', ['providers', 'provider-events', 'phone-challenges', 'notification-deliveries'], accounting],
    ['المال والتدقيق', role === 'developer' ? ['audit'] : ['ledger', 'audit'], accounting],
  ].filter(([, , visible]) => visible);
  return `<section class="form-card"><h2>التشغيل اليومي${helpBtn('التشغيل اليومي')}</h2>
    <p class="hint">اختر اللي محتاجه بس؛ القائمة بتتحمل وقتها ومش بتتقل الصفحة.</p>
    <div class="power-quick-links">${groups.map(([label, sections]) => {
      const loaded = sections.every((section) => state.adminLoadedSections.includes(section));
      const loading = sections.some((section) => state.adminListLoading.split(',').includes(section));
      return `<button type="button" class="btn ${loaded ? 'primary' : 'light'}" data-action="admin-load-lists"
        data-sections="${sections.join(',')}" ${loading ? 'disabled' : ''}>${loading ? 'بنحمل…' : label}${loaded ? icon('check') : ''}</button>`;
    }).join('')}</div></section>`;
}
async function loadTeamMetrics({ silent = false } = {}) {
  const roleContext = currentRoleContext();
  if (!silent) { state.powerLoading = true; if (state.view === 'admin') render(false); }
  try {
    const [metricsData, tasksData] = await Promise.all([
      api(`/api/admin/power/team-metrics?days=${state.teamMetricsDays}`),
      api('/api/team/tasks'),
    ]);
    if (!isCurrentRoleContext(roleContext)) return state.teamMetrics;
    state.teamMetrics = metricsData.metrics || null;
    state.teamTasks = asArray(tasksData.tasks);
    state.teamTasksTruncated = Boolean(tasksData.truncated);
    state.teamTasksCanManage = Boolean(tasksData.canManage);
    if (!state.powerLoadedSections.includes('team')) state.powerLoadedSections.push('team');
    state.powerError = '';
  } catch (error) {
    if (!silent || state.teamMetrics === null) state.powerError = friendlyErrorMessage(error, 'تعذر تحميل قياس الفريق. جرّب تاني.');
  } finally {
    state.powerLoading = false;
    if (state.view === 'admin') render(false);
  }
  return state.teamMetrics;
}
function formatDurationSeconds(seconds) {
  if (seconds === null || seconds === undefined || !Number.isFinite(Number(seconds))) return 'لسه مفيش بيانات';
  const total = Math.max(0, Math.round(Number(seconds)));
  if (total < 60) return `${total} ثانية`;
  if (total < 3600) return `${Math.round(total / 60)} دقيقة`;
  const hours = Math.floor(total / 3600); const minutes = Math.round((total % 3600) / 60);
  return minutes ? `${hours} ساعة و${minutes} دقيقة` : `${hours} ساعة`;
}
const TEAM_TASK_CATEGORY_LABELS = { support: 'دعم', orders: 'طلبات', verification: 'تحقق', accounting: 'محاسبة', development: 'تطوير', other: 'أخرى' };
const TEAM_TASK_STATUS_LABELS = { running: 'شغالة', paused: 'موقوفة مؤقتًا', closed: 'مقفولة' };
function teamMetricsHtml() {
  const metrics = state.teamMetrics;
  const periodChips = `<div class="support-status-chips team-period-chips" role="group" aria-label="فترة القياس">
    ${[7, 30, 90].map((days) => `<button type="button" class="support-chip${state.teamMetricsDays === days ? ' active' : ''}" data-action="team-metrics-days" data-days="${days}" aria-pressed="${state.teamMetricsDays === days}">آخر ${days} يوم</button>`).join('')}
    <button type="button" class="support-chip" data-action="team-metrics-refresh">تحديث</button></div>`;
  if (!metrics) return `${periodChips}<div class="empty-card" role="status"><b>بنحمّل قياس الفريق</b><small>أول رد والإسناد والحل وSLA وجلسات المهام هتظهر هنا.</small></div>`;
  const sup = metrics.support || {}; const tasks = metrics.tasks || {}; const sla = sup.sla || {};
  const measurement = metrics.measurement || {}; const truncated = measurement.truncated || {};
  const partial = truncated.threads || truncated.events || truncated.tasks;
  const decisionNote = (ready) => ready ? '' : ' · عينة أقل من 30 أو بيانات جزئية، للمتابعة بس مش لقرار';
  const card = (label, value, hint) => `<article class="team-metric-card"><small>${label}</small><b>${esc(String(value))}</b><span>${esc(hint)}</span></article>`;
  const staffRows = asArray(metrics.staff).slice(0, 30).map((row) => `<div class="admin-line team-staff-row">
    <span><b>${esc(row.name || 'عضو فريق')}</b><small>إسناد ${row.assigned || 0} · أول رد ${row.firstResponses || 0} · حل ${row.resolved || 0} · قفل بلا رد ${row.closedWithoutReply || 0} · تصعيد ${row.escalated || 0} · مهام ${row.taskSessions || 0} (${formatDurationSeconds(row.taskSeconds)})${row.runningTasks ? ' · عنده مهمة شغالة' : ''}</small></span></div>`).join('');
  const taskRows = asArray(state.teamTasks).slice(0, 50).map((task) => `<article class="team-task-row">
    <span class="team-task-main"><b>${esc(task.title)}</b>
    <small>${esc([TEAM_TASK_CATEGORY_LABELS[task.category] || 'مهمة', TEAM_TASK_STATUS_LABELS[task.status] || 'حالة غير معروفة', task.userName, formatDurationSeconds(task.elapsedSeconds), task.stale ? 'شغالة من أكتر من 8 ساعات — راجعها' : ''].filter(Boolean).join(' · '))}</small></span>
    <span class="actions">
      ${task.status === 'running' ? `<button type="button" class="btn light small-btn" data-action="team-task-pause" data-id="${esc(task.id)}">إيقاف مؤقت</button>` : ''}
      ${task.status === 'paused' ? `<button type="button" class="btn light small-btn" data-action="team-task-resume" data-id="${esc(task.id)}">استكمال</button>` : ''}
      ${task.status !== 'closed' ? `<button type="button" class="btn small-btn" data-action="team-task-close" data-id="${esc(task.id)}">إغلاق المهمة</button>` : ''}
    </span></article>`).join('');
  return `${periodChips}
    <details class="more-details team-explain"><summary>الأرقام دي معناها إيه؟</summary><p class="one-line">${metrics.scope === 'team' ? 'بتشوف قياس الفريق كله.' : 'بتشوف قياسك إنت بس.'} الفترة من ${esc(formatDateTime(measurement.periodStart))} لحد ${esc(formatDateTime(metrics.generatedAt))} بتوقيت القاهرة، والمحادثات اللي اتفتحت في الفترة وكل أحداث دوراتها المسجلة. SLA أول رد هدفه ${sla.targetHours || 24} ساعة، ومقامه الدورات اللي اترد عليها أو اتقفلت، والمستني اللي عدّى الوقت ظاهر لوحده. محادثات آخر الفترة لسه ممكن تتحل أو تتفتح تاني، فمعدلات الحل وإعادة الفتح للمتابعة التشغيلية مش مقارنة ناضجة.</p></details>
    ${partial ? '<p class="one-line" role="status">البيانات وصلت لحد القياس، فالأرقام دي جزئية ومش صالحة لقرار لحد ما الفترة تتقسم أو الحد يتراجع.</p>' : ''}
    <div class="team-metric-grid">
      ${card('محادثات الدعم', sup.threads || 0, `مفتوحة ${sup.open || 0} · من غير إسناد ${sup.unassigned || 0}`)}
      ${card('أول رد (وسيط)', formatDurationSeconds(sup.firstResponse?.medianSeconds), `متوسط ${formatDurationSeconds(sup.firstResponse?.averageSeconds)} · ${sup.firstResponse?.count || 0} محادثة`)}
      ${card('الإسناد (وسيط)', formatDurationSeconds(sup.assignment?.medianSeconds), `متوسط ${formatDurationSeconds(sup.assignment?.averageSeconds)} · ${sup.assignment?.count || 0} محادثة`)}
      ${card('الحل (وسيط)', formatDurationSeconds(sup.resolution?.medianSeconds), `${sup.resolution?.count || 0} دورة حل أو قفل · اتحلت ${sup.resolved || 0} · اتقفلت ${sup.closed || 0}`)}
      ${card('SLA أول رد', sla.rate === null || sla.rate === undefined ? 'لسه مفيش بيانات' : `${sla.rate}%`, `في الوقت ${sla.met || 0} من ${sla.denominator || 0} دورة محسومة · اتأخر ${sla.breached || 0} · مستني وعدّى الوقت ${sla.pendingOverdue || 0}${decisionNote(sla.decisionReady)}`)}
      ${card('قفل بلا رد', sup.closedWithoutReply || 0, sup.closedWithoutReplyRate === null || sup.closedWithoutReplyRate === undefined ? 'لسه مفيش قفل للمقارنة' : `${sup.closedWithoutReplyRate}% من ${sup.terminalCycles || 0} دورة حل أو قفل · تصعيد ${sup.escalated || 0}${decisionNote(sup.closedWithoutReplyDecisionReady)}`)}
      ${card('إعادة الفتح', sup.reopened || 0, sup.reopenRate === null || sup.reopenRate === undefined ? 'لسه مفيش حل للمقارنة' : `${sup.reopenRate}% من ${sup.reopenDenominator || 0} حالة اتحلت أو اتقفلت${decisionNote(sup.reopenDecisionReady)}`)}
      ${card('وقت المهام', formatDurationSeconds(tasks.totalSeconds), `${tasks.sessions || 0} جلسة بدأت في الفترة أو لسه مفتوحة · شغالة ${tasks.running || 0} · موقوفة ${tasks.paused || 0} · مقفولة ${tasks.closed || 0}`)}
    </div>
    ${metrics.onboarding ? (() => { const ob = metrics.onboarding; const rate = (v) => v === null || v === undefined ? 'لسه مفيش عينة كافية' : `${v}%`; const cohort = (label, row, doneLabel, medianLabel) => row?.suppressed
      ? card(label, 'عينة صغيرة', 'أقل من 5 حسابات في الفترة، فالأرقام مخفية لحماية الخصوصية')
      : card(label, rate(row?.completionRate), `${doneLabel} ${row?.completed || 0} من ${row?.accounts || 0} حساب · ${medianLabel} (وسيط) ${formatDurationSeconds(row?.medianSeconds)}${decisionNote(row?.decisionReady)}`);
      return `<section class="form-card"><h2>أول استخدام</h2>
      <p class="one-line">مجموعة ناضجة: حسابات اتعملت من ${esc(formatDateTime(ob.cohortStart))} لحد ${esc(formatDateTime(ob.cohortEnd))} بتوقيت القاهرة، وكل حساب اتتابع ${ob.followUpDays || metrics.days} يوم بالتساوي. قياس تجميعي من الحسابات والطلبات والعروض المسجلة بس، من غير أسماء أو أرقام أو تتبع فتح التطبيق. الزمن من إنشاء الحساب، مش من فتح التطبيق، ونقطة التوقف داخل الخطوات مش مقاسة، و«موثّق حاليًا» حالة وقت القياس مش زمن التوثيق.</p>
      <div class="team-metric-grid">
        ${cohort('عميل نشر أول طلب', ob.customer, 'نشر', 'لأول طلب')}
        ${cohort('كابتن بعت أول عرض', ob.captainFirstOffer, 'بعت', 'لأول عرض')}
        ${cohort('كابتن اتقبل عرضه', ob.captainFirstAccepted, 'اتقبل', 'لأول قبول')}
        ${ob.captainVerified?.suppressed ? card('كابتن موثّق حاليًا', 'عينة صغيرة', 'أقل من 5 حسابات في الفترة، فالأرقام مخفية لحماية الخصوصية')
          : card('كابتن موثّق حاليًا', rate(ob.captainVerified?.completionRate), `${ob.captainVerified?.completed || 0} من ${ob.captainVerified?.accounts || 0} حساب كابتن في المجموعة الناضجة${decisionNote(ob.captainVerified?.decisionReady)}`)}
      </div>${ob.truncated ? '<p class="one-line">العينة وصلت لحد القياس، فالأرقام دي لجزء من الفترة مش كلها.</p>' : ''}</section>`; })() : ''}
    ${metrics.retention ? (() => { const rt = metrics.retention;
      const cohort = (label, comparison, returnedLabel) => {
        const current = comparison?.current; const previous = comparison?.previous;
        if (current?.suppressed || previous?.suppressed) {
          return card(label, 'عينة صغيرة', 'أقل من 5 حسابات في فترة من الفترتين، فالمقارنة مخفية لحماية الخصوصية');
        }
        const delta = comparison?.deltaPercentagePoints;
        const deltaText = delta === null || delta === undefined
          ? 'الفرق مش معروض لحد ما كل فترة توصل 30 حساب على الأقل'
          : `الفرق ${delta > 0 ? '+' : ''}${delta} نقطة مئوية`;
        return card(label, `${current?.returnRate ?? 0}%`,
          `${returnedLabel} ${current?.returned || 0} من ${current?.accounts || 0} · الفترة اللي قبلها ${previous?.returnRate ?? 0}% (${previous?.returned || 0} من ${previous?.accounts || 0}) · ${deltaText}`);
      };
      return `<section class="form-card"><h2>رجوع المستخدمين</h2>
      <p class="one-line">قياس وصفي تجميعي: أول طلب مكتمل أو أول تفعيل كوبون من ${esc(formatDateTime(rt.currentCohortStart))} لحد ${esc(formatDateTime(rt.currentCohortEnd))} بتوقيت القاهرة، ثم متابعة ${rt.followUpDays} يوم، مقارنة بالفترة اللي قبلها بنفس المتابعة. الفرق لا يثبت أن الكوبون سبب الرجوع، ومفيش أسماء أو أرقام أو تتبع فتح التطبيق.</p>
      <div class="team-metric-grid">
        ${cohort('عميل عمل طلب تاني', rt.customer, 'رجع')}
        ${cohort('كابتن كمل طلب تاني', rt.captain, 'رجع')}
        ${cohort('بعد أول كوبون: طلب مكتمل', rt.coupon, 'كمل طلب')}
      </div></section>`; })() : ''}
    <section class="form-card"><h2>ابدأ مهمة</h2>
      <form id="team-task-form" class="power-form">
        <div><label for="team-task-title">اسم المهمة</label><input id="team-task-title" name="title" required minlength="3" maxlength="120" placeholder="مثال: متابعة محادثات الدعم"></div>
        <div><label for="team-task-category">النوع</label><select id="team-task-category" name="category">
          ${Object.entries(TEAM_TASK_CATEGORY_LABELS).map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}</select></div>
        <button class="btn">بدء المهمة</button>
        <small>مهمة واحدة شغالة لكل عضو. تقدر توقفها مؤقتًا وتستكملها أو تقفلها، وكل خطوة بتتسجل.</small>
      </form></section>
    <section class="form-card"><h2>جلسات المهام</h2>
      ${taskRows || '<div class="empty-card"><b>لسه مفيش جلسات مهام</b><small>ابدأ أول مهمة من فوق وهتظهر هنا.</small></div>'}
      ${asArray(state.teamTasks).length > 50 ? `<p class="one-line">ظاهر أول 50 من ${asArray(state.teamTasks).length} جلسة محملة${state.teamTasksTruncated ? '، والقائمة نفسها جزئية عند حد 200' : ''}.</p>` : (state.teamTasksTruncated ? '<p class="one-line">قائمة الجلسات جزئية عند حد 200.</p>' : '')}</section>
    <section class="form-card"><h2>حسب عضو الفريق</h2>
      ${staffRows || '<div class="empty-card"><b>لسه مفيش نشاط مسجل</b><small>الإسناد وأول رد والحل والمهام هتظهر هنا.</small></div>'}
      ${asArray(metrics.staff).length > 30 ? `<p class="one-line">ظاهر أول 30 من ${asArray(metrics.staff).length} عضو حسب النشاط المسجل.</p>` : ''}</section>`;
}
async function loadSystemStatus() {
  if (state.user?.role !== 'developer' || state.systemStatusLoading) return state.systemStatus;
  const roleContext = currentRoleContext();
  state.systemStatusLoading = true;
  if (state.view === 'admin') render(false);
  try {
    if (!navigator.onLine) throw new Error('offline');
    const [readinessResult, configResult] = await Promise.allSettled([
      fetch(`${state.apiBase}/api/readiness`, {
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}) },
      }).then(async (response) => ({
        httpStatus: response.status,
        data: await response.json().catch(() => ({})),
      })),
      api('/api/config'),
    ]);
    if (!isCurrentRoleContext(roleContext)) return state.systemStatus;
    if (configResult.status === 'fulfilled') state.config = configResult.value;
    if (readinessResult.status !== 'fulfilled') throw readinessResult.reason;
    const readiness = readinessResult.value.data || {};
    if (!readiness.status && !readiness.database) throw new Error('readiness_unavailable');
    state.systemStatus = {
      ...readiness,
      httpStatus: readinessResult.value.httpStatus,
      feeAbove200Configured: configResult.status === 'fulfilled'
        ? Boolean(configResult.value.feeAbove200Configured ?? feeTierAbove200(configResult.value.feeTiers))
        : Boolean(feeTierAbove200()),
    };
    state.systemStatusError = '';
    state.systemStatusRefreshedAt = Date.now();
  } catch {
    if (isCurrentRoleContext(roleContext)) {
      state.systemStatusError = state.systemStatus
        ? 'مش قادرين نحدّث حالة النظام دلوقتي. اللي ظاهر آخر حالة وصلتنا.'
        : 'مش قادرين نجيب حالة النظام دلوقتي.';
    }
  } finally {
    if (isCurrentRoleContext(roleContext)) {
      state.systemStatusLoading = false;
      if (state.view === 'admin') render(false);
    }
  }
  return state.systemStatus;
}
function systemStatusHtml() {
  if (state.user?.role !== 'developer') return '';
  const status = state.systemStatus;
  const row = (label, value) => `<div class="admin-line"><span><b>${label}</b><small>${esc(value)}</small></span></div>`;
  const schemaLabel = !status ? 'لسه بنسأل الخدمة'
    : status.schema === 'ok' ? 'المخطط كامل للكود الحالي'
      : status.schema === 'missing' ? 'المخطط ناقص عن الكود الحالي'
        : status.schema === 'error' ? 'فحص المخطط فشل' : 'حالة المخطط مش ظاهرة لحسابك';
  return `<section class="form-card" id="developer-system-status"><div class="section-head"><div><h2>حالة النظام والمخطط${helpBtn('حالة النظام والمخطط')}</h2>
    <p class="one-line">للمطور فقط. دي حالة عقد المخطط اللي الكود الحالي محتاجه، مش قائمة ترحيلات قاعدة بيانات مطبقة.</p></div>
    <button type="button" class="btn light small-btn" data-action="system-status-refresh" ${state.systemStatusLoading ? 'disabled aria-busy="true"' : ''}>${state.systemStatusLoading ? 'بنحدّث…' : 'حدّث الحالة'}</button></div>
    ${state.systemStatusError ? `<div class="notice-card compact" role="alert"><p>${esc(state.systemStatusError)}</p></div>` : ''}
    ${status ? `
      ${row('الحالة العامة', status.ok ? 'جاهز' : 'مش جاهز بالكامل')}
      ${row('قاعدة البيانات', status.database === 'ok' ? 'بترد' : 'مش بترد بشكل سليم')}
      ${row('المخطط وترحيلاته', schemaLabel)}
      ${row('سر كود التسليم', status.deliveryCodeConfigured ? 'مهيأ' : 'مش مهيأ')}
      ${row('رسوم فوق 200 ج', status.feeAbove200Configured ? 'في تغطية معلنة فوق 200' : 'مفيش تغطية معلنة فوق 200')}
      ${row('النسخة والبناء', [status.version, status.build].filter(Boolean).join(' · ') || 'مش ظاهر')}
      ${row('البيئة', status.environment || 'مش ظاهرة')}
      ${state.systemStatusRefreshedAt ? `<p class="one-line">آخر تحديث للحالة: ${esc(formatDateTime(state.systemStatusRefreshedAt))}${status.databaseLatencyMs !== undefined ? ` · رد قاعدة البيانات ${esc(status.databaseLatencyMs)} مللي ثانية` : ''}.</p>` : ''}
      ${status.schema && status.schema !== 'ok' ? '<p class="one-line"><b>ما تطبّقش ترحيل قاعدة بيانات على الإنتاج من هنا.</b> راجع سجل النشر والنسخة الاحتياطية وحالة قاعدة البيانات الأول.</p>' : ''}
    ` : state.systemStatusLoading ? '<p class="one-line" role="status">بنحمّل حالة النظام…</p>' : '<p class="one-line">اضغط «حدّث الحالة» عشان نسأل الخدمة.</p>'}
  </section>`;
}
function incidentSwitchesHtml() {
  const switches = asArray(powerOverviewData().incidentSwitches);
  if (state.user?.role !== 'developer' || !switches.length) return '';
  return `<section class="form-card"><h2>إيقاف جزئي وقت الحوادث${helpBtn('إيقاف جزئي وقت الحوادث')}</h2>
    <p class="one-line">للمطور فقط. الإيقاف بيشتغل فورًا من غير نشر، وكل تغيير بيتسجل بسبب واضح.</p>
    ${switches.map((item) => `<form class="power-form incident-switch-form" data-name="${esc(item.name)}" data-paused="${item.paused ? '1' : '0'}">
      <div class="section-head"><div><b>${esc(item.label)}</b>
      <small>${item.paused ? 'موقوف دلوقتي' : 'شغال دلوقتي'}${item.corrupt ? ' · الإعداد تالف فاتقفل احتياطيًا' : ''}${item.reason ? ` · ${esc(item.reason)}` : ''}${item.updatedAt ? ` · ${esc(formatDateTime(item.updatedAt))}` : ''}</small></div>
      <span class="badge ${item.paused ? 'warn' : ''}">${item.paused ? 'موقوف' : 'شغال'}</span></div>
      <label for="incident-reason-${esc(item.name)}">سبب ${item.paused ? 'التشغيل' : 'الإيقاف'}</label>
      <input id="incident-reason-${esc(item.name)}" name="reason" required minlength="3" maxlength="300" placeholder="اكتب سبب واضح للتسجيل">
      <button class="btn ${item.paused ? '' : 'danger'}">${item.paused ? 'تشغيل تاني' : 'إيقاف مؤقت'}</button>
    </form>`).join('')}</section>`;
}
function powerOverviewHtml() {
  const overview = powerOverviewData();
  const summary = Object.keys(state.admin?.stats || {}).length
    ? state.admin.stats : (overview.stats || overview.summary || overview.counts || overview.totals || {});
  const activity = asArray(overview.audit || overview.activity || overview.recentActivity).slice(0, 12);
  const listsOpen = state.adminLoadedSections.some((section) =>
    ADMIN_LIST_SECTION_KEYS[section] || section === 'providers');
  return `${powerSummaryCards(summary) || '<div class="empty-card"><b>لسه بنجمع الصورة العامة</b><small>الأرقام هتظهر هنا أول ما توصل.</small></div>'}
    <section class="form-card"><h2>أقسام الإدارة${helpBtn('أقسام الإدارة')}</h2><div class="power-quick-links">
      ${POWER_SECTIONS.filter(([key]) => key !== 'overview' && canPowerSection(key)).map(([key, label, sectionIcon]) => `<button type="button" class="btn light power-quick-link" data-action="power-section" data-section="${key}">${icon(sectionIcon)}<span>${label}</span></button>`).join('')}
    </div></section>
    ${systemStatusHtml()}
    ${incidentSwitchesHtml()}
    ${adminOperationsHtml()}
    ${activity.length ? `<section class="form-card"><h2>آخر إجراءات</h2>${activity.map((row) => `<div class="admin-line"><span><b>${esc(row.action || row.title || 'إجراء')}</b><small>${esc([row.entity, row.actorName, formatDateTime(row.createdAt || row.created_at)].filter(Boolean).join(' · '))}</small></span></div>`).join('')}</section>` : ''}
    ${state.admin && listsOpen ? `<details class="more-details power-legacy" open><summary>التشغيل والمراجعة اليومية</summary>${legacyAdminView()}</details>` : ''}`;
}
function powerUserStatusLabel(user) {
  return ({ active: 'نشط', suspended: 'موقوف', banned: 'محظور', closed: 'مغلق', disabled: 'معطل' }[user.status] || 'بنتأكد من الحالة');
}
function filteredPowerUsers() {
  return powerUsers().filter((user) => matchesArabicSearch(
    [user.name, user.phone, user.email, user.id, ROLE_LABELS[user.role] || 'حساب',
      powerUserStatusLabel(user)], state.powerUserQuery));
}
function powerUsersListHtml() {
  const found = adminUserSearchResults('users', filteredPowerUsers());
  const users = found.users;
  const chips = activeSearchChipsHtml([['powerUserQuery', 'بحث', state.powerUserQuery]]);
  const status = found.slot.loading ? '<p class="one-line" role="status">بندوّر في كل الحسابات… النتائج اللي تحت لسه بتتحدث.</p>' : '';
  const error = found.slot.error ? `<div class="notice-card compact" role="alert"><p>${esc(found.slot.error)}</p></div>` : '';
  if (!users.length) return chips + status + error + (found.slot.loading || found.slot.error ? ''
    : state.powerUserQuery.trim() ? searchNoResultsHtml(state.powerUserQuery,
      'جرّب اسم تاني أو امسح البحث. البحث بيتم في كل الحسابات، وأرقام الهاتف في القوائم مموهة.')
      : '<div class="empty-card" role="status"><b>لسه مفيش حسابات ظاهرة</b><small>الحسابات هتظهر هنا أول ما توصل؛ ولو مستني حساب معين ابحث باسمه.</small></div>');
  return `${chips}${status}${error}<p class="search-result-count" role="status">ظاهر ${Math.min(users.length, state.cardLimits?.powerUsers || 10)} من ${found.total} حساب مطابق · مرتبة الأحدث تسجيلًا أولًا</p><div class="power-user-list">${firstCards(users, 'powerUsers').shown.map((user) => `<article class="power-user-row ${String(state.powerSelectedUserId) === String(user.id) ? 'selected' : ''}">
    <span class="avatar">${esc(String(user.name || '؟').trim().charAt(0))}</span>
    <span class="power-user-main"><b>${esc(user.name || 'من غير اسم')}</b>
    <small>${esc([ROLE_LABELS[user.role] || 'حساب', powerUserStatusLabel(user), user.phone, user.email].filter(Boolean).join(' · '))}</small>
    ${asArray(user.capabilities).length ? `<small>${user.capabilities.length} صلاحية خاصة</small>` : ''}</span>
    <span class="power-user-actions">
      ${String(user.id) !== String(state.user?.id) && hasAnyCapability(['support.contact']) ? `<button type="button" class="btn small-btn" data-action="power-contact-user" data-id="${esc(user.id)}">تواصل</button>` : ''}
      <button type="button" class="btn light small-btn" data-action="power-select-user" data-id="${esc(user.id)}">${String(state.powerSelectedUserId) === String(user.id) ? 'مفتوح' : 'إدارة'}</button>
      ${captainFeeButtonsHtml(user)}
    </span>
  </article>`).join('')}</div>${found.server && found.slot.hasMore
    ? `<button type="button" class="btn light wide" data-action="admin-user-search-more" data-bucket="users" ${found.slot.loading ? 'disabled aria-busy="true"' : ''}>عرض حسابات مطابقة أقدم</button>` : ''}`;
}
function powerSelectedUserHtml() {
  const user = knownAdminUser(state.powerSelectedUserId);
  if (!user) return '';
  const granted = asArray(user.grantedRoles).length ? user.grantedRoles : [user.role];
  return `<section class="form-card power-user-panel">
    <div class="section-head"><div><h2>${esc(user.name || 'مستخدم')}</h2><p class="one-line">${esc([ROLE_LABELS[user.role] || 'حساب', powerUserStatusLabel(user), user.phone, user.email].filter(Boolean).join(' · '))}</p></div>
    ${String(user.id) === String(state.user.id) ? '<span class="badge warn">ده حسابك</span>' : ''}</div>
    ${captainFeeButtonsHtml(user)}
    ${String(user.id) !== String(state.user.id) && hasAnyCapability(['support.contact']) ? `<details class="more-details" open><summary>تواصل مع ${esc(user.name || 'المستخدم')}</summary>
      <form id="power-contact-form" class="power-form" data-user="${esc(user.id)}">
        <label for="power-contact-subject">عنوان الرسالة</label>
        <input id="power-contact-subject" name="subject" required maxlength="140" placeholder="مثال: متابعة بخصوص طلبك">
        <label for="power-contact-body">الرسالة</label>
        <textarea id="power-contact-body" name="body" required maxlength="4000" placeholder="اكتب رسالة واضحة هتوصل للمستخدم في شات خدمة العملاء"></textarea><small>حتى 4000 حرف.</small>
        <label for="power-contact-order">طلب مرتبط <small>(اختياري)</small></label>
        <select id="power-contact-order" name="orderId"><option value="">من غير طلب مرتبط</option>${powerOrders().slice(0, 100).map((order) => `<option value="${esc(order.id)}">${esc(order.details || orderTypeLabel(order))} · ${esc(statusLabel(order))}</option>`).join('')}</select><p class="one-line preview-line">معاينة: الرسالة هتوصل لـ${esc(user.name || 'المستخدم')} في شات خدمة العملاء.</p>
        <button class="btn">تواصل</button>
      </form>
    </details>` : ''}
    ${hasAnyCapability(['users.mode']) ? `<form id="power-user-mode-form" class="power-form" data-user="${esc(user.id)}">
      <fieldset class="power-fieldset"><legend>أوضاع الحساب المسموحة</legend>
        <div class="power-check-grid">${Object.entries(ROLE_LABELS).map(([role, label]) => `<label class="check-row"><input type="checkbox" name="roles" value="${role}" ${granted.includes(role) ? 'checked' : ''}> ${label}</label>`).join('')}</div>
      </fieldset>
      <div class="two-cols">
        <div><label for="power-active-role">الوضع الحالي بعد الحفظ</label>
        <select id="power-active-role" name="activeRole">${Object.entries(ROLE_LABELS).map(([role, label]) => `<option value="${role}" ${user.role === role ? 'selected' : ''}>${label}</option>`).join('')}</select></div>
        <div><label for="power-mode-reason">سبب التعديل</label>
        <input id="power-mode-reason" name="reason" required maxlength="300" placeholder="مثال: انضم لفريق الدعم"></div>
      </div>
      <div><label for="power-mode-expires">انتهاء الأدوار الإضافية <small>(إلزامي لأي دور إداري جديد وبحد أقصى 90 يومًا؛ فاضي يحفظ المنح الحالي كما هو من غير تمديد)</small></label>
      <input id="power-mode-expires" name="expiresAt" type="datetime-local">
      ${state.user.role === 'developer' ? '<label class="check-row"><input type="checkbox" name="permanentRoles"> منح الأدوار الإضافية دائمًا (للمطور فقط)</label>' : ''}
      ${Object.entries(user.grantedRoleExpiries || {}).length ? `<small>منح مؤقت حالي: ${Object.entries(user.grantedRoleExpiries).map(([role, at]) => `${esc(ROLE_LABELS[role] || 'حساب')} حتى ${esc(formatDateTime(at))}`).join(' · ')}</small>` : ''}</div>
      <button class="btn">حفظ الأوضاع</button>
    </form>` : ''}
    ${hasAnyCapability(['users.ban', 'users.sessions', 'users.manage']) ? `<details class="more-details"><summary>${isSupportRole() ? 'حظر مؤقت أو جلسات' : 'حظر أو إغلاق أو جلسات'}</summary>
      <form id="power-user-action-form" class="power-form" data-user="${esc(user.id)}">
        <div class="two-cols">
          <div><label for="power-user-action">الإجراء</label>
          <select id="power-user-action" name="action">
            ${hasAnyCapability(['users.ban']) ? `<option value="ban">حظر الحساب مؤقتًا</option>
            ${isSupportRole() ? '' : '<option value="close">إغلاق الحساب</option>'}
            <option value="reactivate">إعادة تفعيل</option>` : ''}
            ${hasAnyCapability(['users.sessions']) ? '<option value="revoke_sessions">إنهاء كل الجلسات</option>' : ''}
            ${hasAnyCapability(['users.manage']) ? '<option value="force_profile">طلب استكمال البيانات</option>' : ''}
          </select></div>
          <div><label for="power-ban-duration">مدة الحظر${isSupportRole() ? ' (لحد شهر)' : ''}</label>
          <select id="power-ban-duration" name="duration">
            <option value="1">ساعة</option>
            <option value="24" selected>يوم</option>
            <option value="168">أسبوع</option>
            <option value="720">شهر</option>
            ${isSupportRole() ? '' : '<option value="permanent">دائم</option>'}
          </select></div>
        </div>
        <label for="power-action-reason">السبب</label>
        <input id="power-action-reason" name="reason" maxlength="300" placeholder="سبب واضح يظهر في السجل">
        <p class="one-line preview-line">معاينة: الإجراء هيتنفذ على ${esc(user.name || 'الحساب ده')} (${esc(ROLE_LABELS[user.role] || 'حساب')}) والسبب هيتسجل.</p><button class="btn danger">تنفيذ الإجراء على ${esc(user.name || 'الحساب')}</button>
      </form>
    </details>` : ''}
  </section>`;
}
function powerUsersHtml() {
  return `<section class="form-card">
    <div class="section-head"><h2>المستخدمون</h2><span class="badge">${powerUsers().length} حساب</span></div>
    <label class="sr-only" for="power-user-search">ابحث عن مستخدم</label>
    <div class="search-field">${icon('search')}<input id="power-user-search" type="search" aria-label="بحث المستخدمين" placeholder="ابحث في كل الحسابات بالاسم أو الهاتف…" value="${esc(state.powerUserQuery)}" autocomplete="off"></div>
    <div id="power-users-list">${state.powerLoading && !powerUsers().length ? skeletonCards(3, 'بنحمّل المستخدمين') : powerUsersListHtml() + (state.powerUserQuery.trim() ? '' : loadMoreButton('power-users', Boolean(state.powerOverview?.pagination?.users?.hasMore), 'عرض مستخدمين أكتر'))}</div>
  </section>${powerSelectedUserHtml()}`;
}
const CAPABILITY_EFFECTS = {
  'dashboard.view': 'يشوف ملخص الشغل والأرقام العامة.',
  'users.view': 'يشوف حسابات الناس وبياناتهم الإدارية.',
  'users.view_limited': 'يشوف الاسم والدور والحالة بس، من غير تفاصيل حساسة.',
  'users.manage': 'يعدّل بيانات الحسابات ويطلب استكمالها.',
  'users.mode': 'يبدّل حساب بين عميل وكابتن وأدوار الفريق.',
  'users.ban': 'يحظر حساب أو يقفله أو يرجّعه للخدمة.',
  'users.sessions': 'يقفل دخول حساب من كل أجهزته.',
  'verification.review': 'يراجع طلبات اعتماد الكباتن.',
  'documents.view': 'يفتح صور مستندات الكباتن، وكل عرض بيتسجل.',
  'documents.review': 'يقبل أو يرفض مستندات الكباتن.',
  'documents.upload': 'يرفع مستندات كابتن نيابة عنه من لوحة الفريق.',
  'orders.view': 'يشوف تفاصيل كل الطلبات.',
  'orders.view_limited': 'يشوف بيانات الطلب الأساسية بس.',
  'orders.manage': 'يلغي طلب أو يغيّر الكابتن؛ التصعيد صلاحية منفصلة.',
  'complaints.view': 'يقرأ شكاوى العملاء والكباتن.',
  'complaints.manage': 'يعالج الشكاوى ويغيّر حالتها.',
  'support.view': 'يفتح صندوق محادثات خدمة العملاء.',
  'support.reply': 'يرد على العملاء والكباتن في الشات.',
  'support.assign': 'يستلم محادثة أو يحوّلها لزميل.',
  'support.notes': 'يقرأ ويكتب ملاحظات الفريق الداخلية.',
  'support.manage': 'يدير حالات المحادثات وإغلاقها وإعادة فتحها.',
  'support.contact': 'يبدأ محادثة مع عميل أو كابتن من نفسه.',
  'support.escalate': 'يرفع مشكلة أو طلب للمدير.',
  'accounting.view': 'يشوف الحركات والأرصدة وكشوف الحساب.',
  'accounting.adjust': 'يسجل تسوية أو عكسًا ماليًا موثقًا؛ الدعم لا يعدّل المبالغ يدويًا.',
  'accounting.export': 'ينزّل ملف المحاسبة كاملًا.',
  'fees.view': 'يشوف رسوم المنصة وإعفاءات الكباتن.',
  'fees.exempt': 'يدي كابتن إعفاءً من الرسوم أو يلغيه.',
  'fees.adjust': 'يخفّض رسوم طلب معين؛ الدعم لحد 50٪ بملاحظة للمدير.',
  'fees.tiers': 'يعدّل شرائح رسوم المنصة.',
  'points.manage': 'يدير نقاط التفاوض وعمليات شرائها.',
  'coupons.view': 'يشوف الكوبونات؛ للمدير والمطور فقط.',
  'coupons.manage': 'يعمل كوبونات ويعدّلها؛ للمدير والمطور فقط.',
  'referrals.manage': 'يدير دعوات الأصحاب ومكافآتها.',
  'trust.manage': 'يثبت وقائع الثقة ويغيّر حالة الحساب بسببها.',
  'team.metrics.view': 'يشوف قياسات مهام الفريق.',
  'team.tasks.use': 'يبدأ ويوقف مهام شغله ويربطها بمحادثة أو طلب.',
  'team.tasks.manage': 'يدير مهام الفريق وقياساتها.',
  'rank.view': 'يشوف مستويات نشاط العملاء والكباتن.',
  'notifications.send': 'يبعت إشعارات للناس.',
  'notifications.manage': 'يعيد إرسال إشعار فشل بعد كل المحاولات، ومش بيكرر اللي اتبعت.',
  'exports.users': 'ينزّل بيانات المستخدمين في ملف.',
  'exports.orders': 'ينزّل بيانات الطلبات في ملف.',
  'exports.ledger': 'ينزّل السجل المالي في ملف.',
  'exports.complaints': 'ينزّل الشكاوى في ملف.',
  'audit.view': 'يشوف مين عمل إيه وإمتى في الإدارة.',
  'settings.view': 'يشوف إعدادات تشغيل النظام.',
  'settings.manage': 'يغيّر إعدادات تشغيل النظام.',
  'capabilities.manage': 'يدي صلاحيات إضافية مؤقتة أو يسحبها.',
  'system.manage': 'يدير وظائف النظام الحساسة.',
};
const SUPPORT_CAPABILITY_DEFAULTS = SUPPORT_DEFAULT_CAPABILITIES;
function capabilityDefaultsForRole(role, catalog = powerCapabilityCatalog()) {
  if (role === 'developer') return new Set(catalog.map((item) => item.key));
  if (role === 'admin') return new Set(catalog.map((item) => item.key)
    .filter((key) => !['capabilities.manage','system.manage','settings.manage'].includes(key)));
  if (role === 'support') return new Set(SUPPORT_CAPABILITY_DEFAULTS);
  return new Set();
}
function activeCapabilityGrants(subjectType, subjectId) {
  const overview = powerOverviewData();
  const rows = asArray(overview.grants || overview.capabilityGrants || state.powerOverview?.grants || state.powerOverview?.capabilityGrants);
  const now = Date.now();
  return rows.filter((row) => {
    const type = row.subjectType || row.subject_type;
    const id = row.subjectId || row.subject_id;
    const expires = Date.parse(row.expiresAt || row.expires_at || '');
    const created = Date.parse(row.createdAt || row.created_at || '');
    return type === subjectType && String(id) === String(subjectId)
      && !(row.revokedAt || row.revoked_at) && Number.isFinite(expires) && expires > now
      && (!Number.isFinite(created) || expires - created <= 90 * 24 * 60 * 60 * 1000 + 1000);
  });
}
function capabilitySubject() {
  if (state.powerSubjectType === 'user') {
    const user = knownAdminUser(state.powerSubjectId);
    return { type: 'user', id: user?.id || '', user, role: user?.role || '',
      name: user?.name || 'اختار حسابًا' };
  }
  const role = ['support','admin','developer'].includes(state.powerSubjectId) ? state.powerSubjectId : 'support';
  return { type: 'role', id: role, user: null, role, name: `كل ${ROLE_LABELS[role]}` };
}
function capabilityModel() {
  const subject = capabilitySubject();
  const catalog = powerCapabilityCatalog();
  const subjectRoles = subject.type === 'role' ? [subject.role]
    : [...new Set([subject.user?.baseRole, subject.role, ...asArray(subject.user?.grantedRoles)].filter(Boolean))];
  const defaults = new Set(subjectRoles.flatMap((role) => [...capabilityDefaultsForRole(role, catalog)]));
  const directRows = subject.id ? activeCapabilityGrants(subject.type, subject.id) : [];
  const direct = new Map(directRows.map((row) => [row.capability, row]));
  const inheritedRows = subject.type === 'user'
    ? subjectRoles.filter((role) => PRIVILEGED_ROLES.includes(role))
      .flatMap((role) => activeCapabilityGrants('role', role)) : [];
  const inherited = new Set(inheritedRows.map((row) => row.capability));
  const supportSubject = subjectRoles.includes('support')
    && !subjectRoles.some((role) => ['admin','developer'].includes(role));
  const rows = catalog.map((item) => {
    const forbidden = supportSubject && (item.key.startsWith('coupons.') || item.key.startsWith('documents.'));
    const isDefault = defaults.has(item.key) && !forbidden;
    const isInherited = inherited.has(item.key) && !forbidden;
    const directOn = direct.has(item.key) && !forbidden;
    const currentOn = !forbidden && (isDefault || isInherited || directOn);
    const pending = Object.prototype.hasOwnProperty.call(state.powerCapabilityPending, item.key)
      ? Boolean(state.powerCapabilityPending[item.key]) : null;
    const desiredOn = pending === null ? currentOn : pending;
    const locked = forbidden || isDefault || isInherited;
    const source = forbidden ? 'ممنوعة عن خدمة العملاء'
      : isDefault ? 'أساسية للدور'
        : isInherited ? 'جاية من صلاحيات الدور'
          : directOn ? `إضافية حتى ${formatDateTime(direct.get(item.key).expiresAt || direct.get(item.key).expires_at)}`
            : 'مش شغالة';
    return { ...item, effect: CAPABILITY_EFFECTS[item.key] || 'تسمح بتنفيذ هذا الإجراء داخل الإدارة.',
      forbidden, isDefault, isInherited, directOn, currentOn, desiredOn, pending, locked, source,
      directRow: direct.get(item.key) || null };
  });
  return { subject, rows, onCount: rows.filter((row) => row.desiredOn).length,
    pendingRows: rows.filter((row) => row.pending !== null && row.pending !== row.directOn) };
}
function capabilityPendingCount() { return capabilityModel().pendingRows.length; }
function discardCapabilityPending(actionLabel = 'تغيير الاختيار') {
  if (!Object.keys(state.powerCapabilityPending).length) return true;
  if (!confirm(`عندك تغييرات صلاحيات لسه ما اتحفظتش. ${actionLabel} هيلغيها. أكمل؟`)) return false;
  state.powerCapabilityPending = {};
  state.powerCapabilityMessage = '';
  return true;
}
function capabilityMatrixHtml() {
  const model = capabilityModel();
  const searched = model.rows.filter((item) => matchesArabicSearch(
    [item.label, item.effect, item.group, item.key], state.powerCapabilityQuery));
  const filterCounts = { all: searched.length,
    on: searched.filter((item) => item.desiredOn).length,
    off: searched.filter((item) => !item.desiredOn).length };
  const visible = searched.filter((item) => {
    if (state.powerCapabilityFilter === 'on' && !item.desiredOn) return false;
    if (state.powerCapabilityFilter === 'off' && item.desiredOn) return false;
    return true;
  });
  const groups = [...new Set(visible.map((item) => item.group))];
  const openGroup = groups.includes(state.powerCapabilityOpenGroup)
    ? state.powerCapabilityOpenGroup : groups[0] || '';
  return `<div class="capability-summary" role="status">
      <b>${model.onCount} صلاحية شغالة</b><span>من ${model.rows.length} · الأساسي مقفول لأنه جزء من الدور</span>
    </div>
    ${activeSearchChipsHtml([
      ['capabilityQuery', 'بحث', state.powerCapabilityQuery],
      ['capabilityFilter', 'العرض', state.powerCapabilityFilter === 'on' ? 'شغالة'
        : state.powerCapabilityFilter === 'off' ? 'مقفولة' : ''],
    ])}
    <p class="search-result-count" role="status">ظاهر ${visible.length} من ${model.rows.length} صلاحية · مرتبة بمجموعاتها</p>
    <div class="admin-chip-row" role="group" aria-label="تصفية الصلاحيات">
      ${[['all','الكل'],['on','شغالة'],['off','مقفولة']].map(([value,label]) => `<button type="button" class="admin-chip ${state.powerCapabilityFilter === value ? 'active' : ''}" data-action="capability-filter" data-filter="${value}" aria-pressed="${state.powerCapabilityFilter === value}">${label} <span>${filterCounts[value]}</span></button>`).join('')}
    </div>
    ${groups.length ? groups.map((group) => {
      const items = visible.filter((item) => item.group === group);
      const groupOn = items.filter((item) => item.desiredOn).length;
      return `<details class="capability-group" data-capability-group="${esc(group)}" ${group === openGroup ? 'open' : ''}>
        <summary><span>${esc(group)}</span><small>${groupOn} شغالة من ${items.length}</small></summary>
        <div class="capability-list">${items.map((item) => `<div class="capability-row ${item.pending !== null ? 'pending' : ''}">
          <span class="capability-copy"><b>${esc(item.label)}</b><small>${esc(item.effect)}</small>
            <small class="capability-source">${esc(item.source)}${item.pending !== null ? ` · هيبقى ${item.desiredOn ? 'شغالة' : 'مقفولة'} بعد الحفظ` : ''}</small>
            <details class="capability-tech"><summary>التفاصيل التقنية</summary><code dir="ltr">${esc(item.key)}</code></details>
          </span>
          <label class="capability-switch">
            <input type="checkbox" class="capability-toggle" data-capability="${esc(item.key)}" aria-label="${esc(item.label)}"
              ${item.desiredOn ? 'checked' : ''} ${item.locked || state.powerCapabilitySaving || !model.subject.id ? 'disabled' : ''}>
            <span aria-hidden="true"></span>
          </label>
        </div>`).join('')}</div>
      </details>`;
    }).join('') : searchNoResultsHtml([
        state.powerCapabilityQuery.trim() ? `بحث «${state.powerCapabilityQuery.trim()}»` : '',
        state.powerCapabilityFilter !== 'all'
          ? `عرض «${state.powerCapabilityFilter === 'on' ? 'شغالة' : 'مقفولة'}»` : '',
      ].filter(Boolean).join(' و'),
      state.powerCapabilityQuery.trim() || state.powerCapabilityFilter !== 'all'
        ? 'غيّر البحث أو امسح الفلاتر واختر «الكل».'
        : 'الصلاحيات هتظهر هنا أول ما توصل بيانات الفريق.')}`;
}
function capabilitySaveBarHtml() {
  const count = capabilityPendingCount();
  if (!count && !state.powerCapabilitySaving) return '';
  return `<div class="capability-save-bar" role="region" aria-label="حفظ تغييرات الصلاحيات">
    <span><b>${count} تغيير لسه ما اتحفظش</b><small>راجعهم وبعدين احفظ مرة واحدة</small></span>
    <button type="button" class="btn light" data-action="capability-cancel" ${state.powerCapabilitySaving ? 'disabled' : ''}>إلغاء</button>
    <button type="button" class="btn" data-action="capability-save" ${state.powerCapabilitySaving ? 'disabled aria-busy="true"' : ''}>${state.powerCapabilitySaving ? 'بنحفظ…' : 'حفظ'}</button>
  </div>`;
}
function capabilitySubjectResultsHtml(model = capabilityModel()) {
  const fallback = powerUsers().filter((user) => matchesArabicSearch(
    [user.name, user.phone, user.email, ROLE_LABELS[user.role] || 'حساب'],
    state.powerCapabilitySubjectQuery));
  const found = adminUserSearchResults('capability', fallback);
  const matchedUsers = found.users;
  const shownUsers = matchedUsers.slice(0, 50);
  return `${activeSearchChipsHtml([['capabilitySubjectQuery', 'بحث', state.powerCapabilitySubjectQuery]])}
    ${found.slot.loading ? '<p class="one-line" role="status">بندوّر في كل الحسابات… النتائج اللي تحت لسه بتتحدث.</p>' : ''}
    ${found.slot.error ? `<div class="notice-card compact" role="alert"><p>${esc(found.slot.error)}</p></div>` : ''}
    ${shownUsers.length || (!found.slot.loading && !found.slot.error)
      ? `<p class="search-result-count" role="status">ظاهر ${shownUsers.length} من ${found.total} حساب مطابق · مرتبة الأحدث تسجيلًا أولًا</p>` : ''}
    <div class="admin-account-list">${shownUsers.length ? shownUsers.map((user) => `<button type="button" class="admin-account-card ${String(model.subject.id) === String(user.id) ? 'active' : ''}" data-action="capability-subject" data-id="${esc(user.id)}" aria-pressed="${String(model.subject.id) === String(user.id)}">
      <span class="avatar">${esc(String(user.name || '؟').trim().charAt(0))}</span>
      <span><b>${esc(user.name || 'من غير اسم')}</b><small>${esc([ROLE_LABELS[user.role] || 'حساب', user.phone].filter(Boolean).join(' · '))}</small></span>
      <span class="badge">${String(model.subject.id) === String(user.id) ? 'مختار' : 'اختر'}</span>
    </button>`).join('') : found.slot.loading || found.slot.error ? ''
      : state.powerCapabilitySubjectQuery.trim() ? searchNoResultsHtml(state.powerCapabilitySubjectQuery,
        'جرّب اسم أو رقم تاني أو امسح البحث. البحث بيتم في كل الحسابات.')
        : '<div class="empty-card" role="status"><b>لسه مفيش حسابات ظاهرة</b><small>ابحث بالاسم أو الهاتف، والحسابات هتظهر هنا أول ما توصل.</small></div>'}</div>
    ${found.server && found.slot.hasMore ? `<button type="button" class="btn light wide" data-action="admin-user-search-more" data-bucket="capability" ${found.slot.loading ? 'disabled aria-busy="true"' : ''}>عرض حسابات مطابقة أقدم</button>` : ''}`;
}
function powerCapabilitiesHtml() {
  const model = capabilityModel();
  const expiry = new Date(Date.now() + state.powerCapabilityDurationDays * 24 * 60 * 60 * 1000);
  return `<section class="form-card capability-flow ${capabilityPendingCount() ? 'has-save-bar' : ''}">
    <div class="section-head"><div><h2>صلاحيات الفريق${helpBtn('صلاحيات الفريق')}</h2>
    <p class="one-line">ثلاث خطوات: اختر مين، حدد المدة والسبب، شغّل أو اقفل. مفيش حاجة بتتغير قبل ما تدوس حفظ.</p></div></div>
    ${state.powerCapabilityMessage ? `<div class="notice-card compact" role="alert"><p>${esc(state.powerCapabilityMessage)}</p></div>` : ''}
    <section class="admin-step"><h3><span>1</span> الصلاحيات لمين؟</h3>
      <div class="admin-chip-row" role="group" aria-label="نوع الاختيار">
        <button type="button" class="admin-chip ${state.powerSubjectType === 'role' ? 'active' : ''}" data-action="capability-subject-type" data-type="role" aria-pressed="${state.powerSubjectType === 'role'}">دور كامل</button>
        <button type="button" class="admin-chip ${state.powerSubjectType === 'user' ? 'active' : ''}" data-action="capability-subject-type" data-type="user" aria-pressed="${state.powerSubjectType === 'user'}">حساب واحد</button>
      </div>
      ${state.powerSubjectType === 'role' ? `<div class="admin-choice-grid" role="group" aria-label="اختر الدور">
        ${['support','admin','developer'].map((role) => `<button type="button" class="admin-choice ${model.subject.id === role ? 'active' : ''}" data-action="capability-subject" data-id="${role}" aria-pressed="${model.subject.id === role}"><b>${ROLE_LABELS[role]}</b><small>${role === 'support' ? 'كل فريق خدمة العملاء' : role === 'admin' ? 'كل المديرين' : 'كل المطورين'}</small></button>`).join('')}
      </div>` : `<label for="power-capability-subject-search">ابحث عن حساب</label>
        <input id="power-capability-subject-search" type="search" placeholder="ابحث في كل الحسابات بالاسم أو الهاتف…" value="${esc(state.powerCapabilitySubjectQuery)}" autocomplete="off">
        <div id="capability-subject-results">${capabilitySubjectResultsHtml(model)}</div>`}
      <p class="admin-selected-line">المختار: <b>${esc(model.subject.name)}</b>${model.subject.type === 'user' && !PRIVILEGED_ROLES.includes(model.subject.role) ? ' · الصلاحية هتشتغل لما الحساب يدخل بدور فريق' : ''}</p>
    </section>
    <section class="admin-step"><h3><span>2</span> المدة والسبب</h3>
      <p class="one-line">المدة للصلاحيات الإضافية الجديدة بس. سحب صلاحية بيحصل فور الحفظ.</p>
      <div class="admin-chip-row" role="group" aria-label="مدة الصلاحية">
        ${[[1,'يوم'],[7,'أسبوع'],[30,'شهر'],[90,'90 يوم']].map(([days,label]) => `<button type="button" class="admin-chip ${state.powerCapabilityDurationDays === days ? 'active' : ''}" data-action="capability-duration" data-days="${days}" aria-pressed="${state.powerCapabilityDurationDays === days}">${label}</button>`).join('')}
      </div>
      <p class="one-line">الصلاحية الجديدة تنتهي ${esc(formatDateTime(expiry.toISOString()))}.</p>
      <div class="admin-chip-row" aria-label="أسباب سريعة">
        ${['تغطية شغل مؤقتة','مساعدة في مشكلة محددة','تدريب ومتابعة','تصحيح صلاحية'].map((reason) => `<button type="button" class="admin-chip ${state.powerCapabilityReason === reason ? 'active' : ''}" data-action="capability-reason-chip" data-reason="${esc(reason)}" aria-pressed="${state.powerCapabilityReason === reason}">${reason}</button>`).join('')}
      </div>
      <label for="power-capability-reason">السبب باختصار</label>
      <input id="power-capability-reason" maxlength="300" value="${esc(state.powerCapabilityReason)}" placeholder="مثال: تغطية إجازة زميل">
    </section>
    <section class="admin-step"><h3><span>3</span> شغّل أو اقفل</h3>
      <label class="sr-only" for="power-capability-search">ابحث في الصلاحيات</label>
      <div class="search-field">${icon('search')}<input id="power-capability-search" type="search" aria-label="بحث الصلاحيات" placeholder="ابحث بكلمة بسيطة: حظر، رسوم، كوبون…" value="${esc(state.powerCapabilityQuery)}" autocomplete="off"></div>
      <div id="capability-matrix">${capabilityMatrixHtml()}</div>
    </section>
    ${capabilitySaveBarHtml()}
  </section>`;
}
async function saveCapabilityPending() {
  const model = capabilityModel();
  const changes = model.pendingRows.map((row) => ({ row, desired: row.desiredOn,
    originalExpiry: row.directRow?.expiresAt || row.directRow?.expires_at || null }));
  if (!changes.length || state.powerCapabilitySaving) return;
  const reason = state.powerCapabilityReason.trim();
  if (!model.subject.id) { toast('اختار الدور أو الحساب الأول'); return; }
  if (!reason) { fieldErrorToast('power-capability-reason', 'اكتب سبب تغيير الصلاحيات'); return; }
  if (changes.some(({ row, desired }) => row.key === 'capabilities.manage' && !desired)
      && !confirm('سحب صلاحية منح الصلاحيات ممكن يقفل باب الإدارة. متأكد؟')) return;
  const summary = changes.map(({ row, desired }) => `${desired ? 'تشغيل' : 'قفل'}: ${row.label}`).join('\n');
  if (!confirm(`هيتنفذ ${changes.length} تغيير على ${model.subject.name}:\n${summary}\n\nأكمل الحفظ؟`)) return;
  state.powerCapabilitySaving = true;
  state.powerCapabilityMessage = '';
  render(false);
  const expiresAt = new Date(Date.now() + state.powerCapabilityDurationDays * 24 * 60 * 60 * 1000).toISOString();
  const completed = [];
  let failed = null;
  for (const change of changes) {
    try {
      await api('/api/admin/power/capabilities', { method: 'POST', body: {
        subjectType: model.subject.type, subjectId: model.subject.id, capability: change.row.key,
        action: change.desired ? 'grant' : 'revoke', reason,
        expiresAt: change.desired ? expiresAt : null,
      } });
      completed.push(change);
    } catch (error) { failed = { change, error }; break; }
  }
  if (!failed) {
    state.powerCapabilityPending = {};
    state.powerCapabilitySaving = false;
    await loadPowerOverview({ silent: true, section: 'capabilities' }).catch(() => {});
    await loadMe({ retries: 1 }).catch(() => {});
    state.powerCapabilityMessage = `اتحفظ ${completed.length} تغيير بنجاح على ${model.subject.name}.`;
    render(false);
    toast('اتحفظت الصلاحيات');
    return;
  }
  const rollbackFailed = [];
  for (const change of [...completed].reverse()) {
    try {
      const restoreExpiry = change.originalExpiry && Date.parse(change.originalExpiry) > Date.now()
        ? new Date(change.originalExpiry).toISOString() : expiresAt;
      await api('/api/admin/power/capabilities', { method: 'POST', body: {
        subjectType: model.subject.type, subjectId: model.subject.id, capability: change.row.key,
        action: change.desired ? 'revoke' : 'grant',
        reason: `تراجع تلقائي بعد فشل حفظ الصلاحيات: ${reason}`,
        expiresAt: change.desired ? null : restoreExpiry,
      } });
    } catch { rollbackFailed.push(change); }
  }
  const attempted = new Set([...completed, failed.change].map((change) => change.row.key));
  const nextPending = {};
  for (const change of changes) {
    if (!attempted.has(change.row.key) || change === failed.change
        || rollbackFailed.includes(change)) nextPending[change.row.key] = change.desired;
  }
  state.powerCapabilityPending = nextPending;
  state.powerCapabilitySaving = false;
  await loadPowerOverview({ silent: true, section: 'capabilities' }).catch(() => {});
  const rolledBack = completed.length - rollbackFailed.length;
  state.powerCapabilityMessage = `ما اتحفظش الكل. وقفنا عند «${failed.change.row.label}»: ${friendlyErrorMessage(failed.error, 'تعذر تنفيذ التغيير.')}`
    + (completed.length ? ` رجّعنا ${rolledBack} من ${completed.length} تغييرات اتنفذت قبلها.` : '')
    + (rollbackFailed.length ? ` ما قدرناش نرجّع: ${rollbackFailed.map((change) => change.row.label).join('، ')}؛ راجعها قبل أي حفظ جديد.` : '')
    + ' التغييرات اللي لسه ظاهرة تحت ما اتحفظتش.';
  render(false);
  toast('الحفظ ما كملش؛ راجع الرسالة');
}
function accountingData() {
  return state.powerAccounting?.accounting || state.powerAccounting
    || powerOverviewData().accounting || state.powerOverview?.accounting || {};
}
const LEDGER_TYPE_LABELS = {
  platform_fee: 'رسوم منصة', fee_exemption_applied: 'إعفاء رسوم مطبق',
  fee_exemption_granted: 'منح إعفاء رسوم', fare_credit_applied: 'رصيد أجرة مستخدم',
  coupon_fare_credit: 'رصيد أجرة من كوبون', coupon_fee_exempt_orders: 'إعفاء رسوم من كوبون',
  coupon_negotiation_points: 'نقاط تفاوض من كوبون', negotiation_points_purchase: 'شراء نقاط تفاوض',
  negotiation_points_refund: 'استرداد نقاط تفاوض', referral_reward: 'مكافأة دعوة',
  negotiation_points_clawback: 'خصم نقاط متنازع عليها', negotiation_points_release: 'رجوع نقاط بعد نزاع',
  negotiation_points_held_offset: 'تسوية نقاط معلقة',
};
function ledgerTypeLabel(type) {
  return ACCOUNTING_ADJUSTMENT_TYPES.find(([value]) => value === type)?.[1]
    || LEDGER_TYPE_LABELS[type] || 'حركة مالية';
}
function accountingAdjustmentTypeLabel(type) {
  return ACCOUNTING_ADJUSTMENT_TYPES.find(([value]) => value === type)?.[1] || LEDGER_TYPE_LABELS[type] || 'حركة مالية';
}
function accountingAdjustmentPreviewHtml(preview) {
  if (!preview) return '';
  const user = powerUsers().find((item) => String(item.id) === String(preview.body.userId));
  const data = accountingData();
  const entries = asArray(data.entries || data.ledger || data.transactions || data.adjustments);
  const original = preview.body.reversesReference
    ? entries.find((row) => String(row.reference || '') === String(preview.body.reversesReference)) : null;
  const signed = preview.body.type === 'reversal' ? null
    : preview.body.type === 'adjustment_debit' ? -Math.abs(preview.body.amount) : Math.abs(preview.body.amount);
  let balanceLine = '';
  if (preview.body.userId && signed !== null) {
    const statementBalance = String(state.accountingUserId) === String(preview.body.userId)
      && data.statement && Number.isFinite(Number(data.statement.balance)) ? Number(data.statement.balance) : null;
    const listed = asArray(data.summary?.balances)
      .find((row) => String(row.user_id || row.userId) === String(preview.body.userId));
    const before = statementBalance ?? (listed && Number.isFinite(Number(listed.balance)) ? Number(listed.balance) : null);
    balanceLine = before === null
      ? '<p>رصيد الحساب الحالي مش ظاهر في القائمة المحملة، فمش هنعرض رصيدًا متوقعًا.</p>'
      : `<p>الرصيد قبل التسوية ${esc(egp(before))}، وبعدها ${esc(egp(before + signed))}.</p>`;
  }
  return `<div class="admin-result-preview" id="accounting-adjustment-preview" role="status">
    <b>راجع التسوية قبل التنفيذ</b>
    <p>النوع: ${esc(accountingAdjustmentTypeLabel(preview.body.type))}</p>
    <p>الحساب: ${preview.body.userId ? `${esc(user?.name || 'حساب محدد')} (${esc(preview.body.userId)})` : preview.body.type === 'reversal' ? 'بيتاخد من القيد الأصلي' : 'من غير حساب محدد'}</p>
    <p>الطلب: ${preview.body.orderId ? esc(preview.body.orderId) : preview.body.type === 'reversal' ? 'بيتاخد من القيد الأصلي' : 'من غير طلب'}</p>
    <p>المبلغ: ${preview.body.amount === null ? 'قيمة القيد الأصلي بالعكس' : `${esc(egp(Math.abs(preview.body.amount)))}${signed !== null ? ` (${signed < 0 ? 'خصم من الرصيد' : 'إضافة للرصيد'})` : ''}`}</p>
    ${preview.body.reversesReference ? `<p>القيد الأصلي: ${esc(preview.body.reversesReference)}${original ? ` · ${esc(accountingAdjustmentTypeLabel(original.type))} · ${esc(egp(original.amount))}` : ' · مش ظاهر في الحركات المحملة، وهنتحقق منه قبل التنفيذ'}</p>` : ''}
    ${balanceLine}
    <p>السبب: ${esc(preview.body.reason)}</p>
    <p>لسه ما اتنفذش حاجة. لو البيانات صح، اضغط «تأكيد تسجيل التسوية».</p>
    <button type="button" class="btn light small-btn" data-action="accounting-adjustment-edit">رجوع للتعديل</button>
  </div>`;
}
function powerAccountingHtml() {
  const data = accountingData();
  const summary = data.summary || data.stats || data.totals || {};
  const entries = asArray(data.entries || data.ledger || data.transactions || data.adjustments).slice(0, 60);
  const users = powerUsers();
  // Tools follow their own capability, matching the server endpoints:
  // legacy report = accounting.view, CSV = accounting.export,
  // manual settlement = accounting.adjust.
  const canViewAccounting = hasAnyCapability(['accounting.view']);
  const canExportAccounting = hasAnyCapability(['accounting.export']);
  const canAdjustAccounting = !isSupportRole() && hasAnyCapability(['accounting.adjust']);
  const draft = state.accountingAdjustmentDraft;
  return `${canViewAccounting ? powerSummaryCards(summary) : ''}
  <section class="form-card" id="accounting-statement">
    <div class="section-head"><h2>${state.accountingUserId && canViewAccounting ? 'كشف الحساب' : 'المحاسبة'}</h2>
    <span class="actions">${canViewAccounting ? '<button type="button" class="btn light small-btn" data-action="accounting-refresh">تحديث</button>' : ''}
    ${canViewAccounting ? '<button type="button" class="btn light small-btn" data-action="accounting-legacy-report">فحص القيود والمطابقة</button>' : ''}
    ${canExportAccounting ? '<button type="button" class="btn small-btn" data-action="accounting-csv">تنزيل CSV كامل</button>' : ''}</span></div>
    ${canViewAccounting ? '' : '<p class="one-line">عرض الحركات والأرصدة مش متاح لحسابك؛ الأدوات المتاحة ليك ظاهرة هنا بس.</p>'}
    ${canViewAccounting && state.accountingUserId ? `<div class="admin-result-preview"><b>${esc(data.statement?.user?.name || powerUsers().find((user) => String(user.id) === String(state.accountingUserId))?.name || 'كشف حساب')}</b>
      <p>الرصيد الحالي ${esc(egp(data.statement?.balance || 0))}. الإعفاءات والتعديلات والإلغاءات باينة كحركات منفصلة، ومفيش سجل مالي بيتمسح.</p>
      <button type="button" class="btn light small-btn" data-action="accounting-clear-user">شوف كل المحاسبة</button></div>` : ''}
    ${canViewAccounting && data.metadata ? `<p class="one-line">المعروض ${esc(data.metadata.rowCount)} حركة · ${data.metadata.isComplete ? 'القائمة كاملة' : canExportAccounting ? 'في حركات أقدم؛ تنزيل CSV بيجمع كل الصفحات' : 'في حركات أقدم من المعروض'}.</p>` : ''}
    ${canViewAccounting && state.powerLegacyReport ? `<div class="notice-card compact" role="status"><b>فحص قيود ومطابقة للقراءة فقط</b>
      <p>${state.powerLegacyReport.reconciliation?.balanced ? 'المطابقة سليمة: مفيش فروق مؤكدة.' : 'في فروق مطابقة محتاجة مراجعة قبل أي تسوية.'}</p>
      <p>احتمال إعفاء مكرر: ${esc(state.powerLegacyReport.summary?.possibleDoubleOrdersExemptions || 0)} · قيود بلا حساب: ${esc(state.powerLegacyReport.summary?.orphanUserLedger || 0)} · قيود بلا طلب: ${esc(state.powerLegacyReport.summary?.orphanOrderLedger || 0)} · حساب لا يخص الطلب: ${esc(state.powerLegacyReport.summary?.unrelatedUserOrderLedger || 0)} · مشاكل عكس: ${esc(state.powerLegacyReport.summary?.reversalIssues || 0)} · قيود مكررة على طلب: ${esc(state.powerLegacyReport.summary?.duplicateOrderEntries || 0)} · طلبات دفترها مش مطابق: ${esc(state.powerLegacyReport.summary?.orderLedgerMismatch || 0)} · ملغي عليه فلوس: ${esc(state.powerLegacyReport.summary?.cancelledWithMoney || 0)} · رصيد أجرة مش مطابق: ${esc(state.powerLegacyReport.summary?.fareCreditMismatch || 0)} · محفظة نقاط مش مطابقة: ${esc(state.powerLegacyReport.summary?.pointWalletMismatch || 0)}.</p>
      <p>ما اتعملش أي تسوية أو تعديل إنتاجي؛ أي إصلاح محتاج موافقة الإدارة الأول.</p></div>` : ''}
    ${canViewAccounting && state.powerLoading && state.powerAccounting === null ? '<p class="one-line" role="status">بنحمّل المحاسبة…</p>' : ''}
    ${canViewAccounting && entries.length ? `<div class="table-scroll"><table>
      <thead><tr><th>الوقت</th><th>النوع</th><th>الحساب / الطلب</th><th>المبلغ</th><th>السبب</th></tr></thead>
      <tbody>${entries.map((row) => `<tr>
        <td data-label="الوقت">${esc(formatDateTime(row.createdAt || row.created_at))}</td>
        <td data-label="النوع">${esc(ledgerTypeLabel(row.type || row.kind))}</td>
        <td data-label="الحساب / الطلب">${esc([row.userName || row.userId || row.user_id, row.orderId || row.order_id ? `طلب ${row.orderId || row.order_id}` : ''].filter(Boolean).join(' · '))}</td>
        <td data-label="المبلغ">${row.amount !== undefined ? egp(row.amount) : '—'}</td>
        <td data-label="السبب">${esc(row.reason || row.reference || '')}</td>
      </tr>`).join('')}</tbody></table></div>`
      : canViewAccounting ? '<p class="one-line">مفيش حركات محاسبية ظاهرة لسه. الحركات هتظهر هنا أول ما تتسجل، أو حدّث من فوق.</p>' : ''}
  </section>
  ${canAdjustAccounting ? `<section class="form-card"><h2>تسوية مالية يدوية</h2>
    <form id="accounting-adjustment-form" class="power-form">
      <div class="two-cols">
        <div><label for="accounting-user">الحساب</label>
        <select id="accounting-user" name="userId"><option value="">من غير حساب محدد</option>
        ${users.map((user) => `<option value="${esc(user.id)}" ${String(draft.userId) === String(user.id) ? 'selected' : ''}>${esc(user.name)} · ${esc(ROLE_LABELS[user.role] || 'حساب')}</option>`).join('')}</select></div>
        <div><label for="accounting-order">الطلب بالاسم <small>(اختياري)</small></label>
        <select id="accounting-order" name="orderId"><option value="">من غير طلب</option>${powerOrders().slice(0, 100).map((order) => `<option value="${esc(order.id)}" ${String(draft.orderId)===String(order.id)?'selected':''}>${esc(order.details || orderTypeLabel(order))} · ${esc(order.customer?.name || 'عميل')}</option>`).join('')}</select></div>
      </div>
      <div class="two-cols">
        <div><label for="accounting-type">نوع التسوية</label>
        <select id="accounting-type" name="type" required>
        ${ACCOUNTING_ADJUSTMENT_TYPES.map(([value, label]) => `<option value="${value}" ${draft.type === value ? 'selected' : ''}>${label}</option>`).join('')}</select></div>
        <div><label for="accounting-amount">المبلغ بالجنيه</label>
        <input id="accounting-amount" name="amount" type="number" min="0" step="0.01" placeholder="0" value="${esc(draft.amount)}"></div>
      </div>
      <label for="accounting-reverses-reference">مرجع القيد الأصلي <small>(للعكس فقط؛ القيمة والحساب والطلب بيتاخدوا منه)</small></label>
      <input id="accounting-reverses-reference" name="reversesReference" maxlength="300" placeholder="مرجع القيد المطلوب عكسه" value="${esc(draft.reversesReference)}">
      <label for="accounting-reason">السبب</label>
      <input id="accounting-reason" name="reason" required maxlength="300" placeholder="سبب واضح للتسوية" value="${esc(draft.reason)}">
      ${accountingAdjustmentPreviewHtml(state.accountingAdjustmentPreview)}
      <button class="btn">${state.accountingAdjustmentPreview ? 'تأكيد تسجيل التسوية' : 'معاينة التسوية قبل التنفيذ'}</button>
    </form>
  </section>` : ''}`;
}
function powerOrderActionsHtml() {
  const support = isSupportRole();
  const canManageOrders = hasAnyCapability(['orders.manage']);
  const canEscalate = hasAnyCapability(['support.escalate']);
  const canRefundFee = hasAnyCapability(['fees.adjust']);
  const actions = [
    ...(canManageOrders ? [['cancel', 'إلغاء الطلب'], ['dispute', 'فتح نزاع وتوقيف الطلب'], ['reassign', 'إعادة إسناد لكابتن']] : []),
    ...(canEscalate ? [['escalate', 'تصعيد للمدير']] : []),
    ...(canRefundFee ? [['refund_fee', support ? 'تخفيض رسوم حتى 50٪' : 'تخفيض أو استرداد رسوم']] : []),
  ];
  if (!actions.length) return '<div class="empty-card"><b>إجراءات الطلبات مش متاحة للحساب ده</b><small>لو ده غلط، كلّم المدير.</small></div>';
  const selectedAction = actions.some(([value]) => value === state.powerOrderActionType)
    ? state.powerOrderActionType : actions[0][0];
  const captains = powerUsers().filter(isCaptainUser);
  return `<section class="form-card"><h2>إجراءات الطلبات</h2>
    <p class="one-line">${support ? 'الأزرار الظاهرة هي صلاحياتك بس. تخفيض الرسوم لحد 50٪ تراكميًا ومعاه ملاحظة إلزامية للمدير، وكل إجراء له سبب وبيتسجل أثره.' : 'الأزرار الظاهرة هي صلاحياتك بس، وكل إجراء له سبب وبيتسجل أثره قبل ما يتنفذ.'}</p>
    <form id="power-order-action-form" class="power-form">
      <input type="hidden" name="action" value="${esc(selectedAction)}">
      <p class="field-label">عايز تعمل إيه في الطلب؟</p>
      <div class="admin-chip-row" role="group" aria-label="إجراء الطلب">
        ${actions.map(([value,label]) => `<button type="button" class="admin-chip ${selectedAction === value ? 'active' : ''}" data-action="power-order-action-type" data-type="${value}" aria-pressed="${selectedAction === value}">${label}</button>`).join('')}
      </div>
      <label for="power-order-action-order">اختار الطلب بالاسم</label>
      <select id="power-order-action-order" name="orderId" required><option value="">اختار طلبًا</option>${powerOrders().slice(0, 100).map((order) => `<option value="${esc(order.id)}" ${String(state.powerOrderActionOrderId)===String(order.id)?'selected':''}>${esc(order.details || orderTypeLabel(order))} · ${esc(order.customer?.name || 'عميل')} · ${esc(statusLabel(order))} · ${egp(order.finalFare || order.proposedFare || 0)}</option>`).join('')}</select>
      ${selectedAction === 'reassign' ? `<label for="power-order-action-captain">الكابتن الجديد</label>
      <select id="power-order-action-captain" name="captainId" required><option value="">اختار كابتن بالاسم</option>${captains.slice(0, 100).map((user) => `<option value="${esc(user.id)}">${esc(user.name || 'كابتن')} · ${esc(verificationLabel(user.verificationStatus))}</option>`).join('')}</select>` : '<input type="hidden" name="captainId" value="">'}
      ${selectedAction === 'refund_fee' ? `<label for="power-order-action-percent">نسبة تخفيض الرسوم ٪${support ? ' <small>(الحد الأقصى 50٪)</small>' : ''}</label>
      <input id="power-order-action-percent" name="percent" type="number" min="0" max="${support ? 50 : 100}" step="0.01" required placeholder="${support ? 'لحد 50' : 'مثال: 50'}">` : '<input type="hidden" name="percent" value="">'}
      <label for="power-order-action-reason">السبب</label>
      <input id="power-order-action-reason" name="reason" required maxlength="300" placeholder="سبب واضح يظهر في السجل">
      <label for="power-order-action-manager-note">ملاحظة للمدير${support && selectedAction === 'refund_fee' ? ' <small>(إلزامية عند تخفيض الرسوم)</small>' : ' <small>(اختيارية)</small>'}</label>
      <textarea id="power-order-action-manager-note" name="managerNote" maxlength="500" placeholder="اشرح للمدير ليه الرسوم اتخفضت" ${support && selectedAction === 'refund_fee' ? 'required' : ''}></textarea>
      <p class="one-line preview-line">معاينة قبل التنفيذ: ${esc(actions.find(([v])=>v===selectedAction)?.[1] || '')} على الطلب المختار، والسبب هيتسجل. راجع الاختيار قبل الضغط.</p><button class="btn">تنفيذ إجراء الطلب</button>
    </form>
  </section>`;
}
const FEE_EXEMPTION_KIND_LABELS = { orders: 'عدد طلبات', time: 'مدة زمنية', percent: 'نسبة من الرسوم', fixed: 'مبلغ ثابت' };
const isCaptainUser = (user) => user?.role === 'captain' || asArray(user?.grantedRoles).includes('captain');
function captainFeeUsers() { return powerUsers().filter(isCaptainUser); }
function selectedCaptainFeeUser() {
  // Never default to the first loaded captain: fee edits must target
  // only the captain staff explicitly chose.
  const user = knownAdminUser(state.powerSelectedUserId);
  return user && isCaptainUser(user) ? user : null;
}
function normalizeFeeExemption(item) {
  return {
    id: item.id,
    userId: item.userId || item.user_id,
    kind: item.kind,
    amount: Number(item.amount || 0),
    ordersTotal: Number(item.ordersTotal ?? item.orders_total ?? item.orders ?? 0),
    ordersRemaining: Number(item.ordersRemaining ?? item.orders_remaining ?? item.orders ?? 0),
    expiresAt: item.expiresAt || item.expires_at || null,
    startsAt: item.startsAt || item.starts_at || null,
    status: item.status || 'active',
    reason: item.reason || '',
    createdAt: item.createdAt || item.created_at || null,
  };
}
function feeExemptionStatus(item) {
  if (item.status === 'revoked') return 'ملغي';
  if (item.status === 'expired' || (item.expiresAt && Date.parse(item.expiresAt) <= Date.now())) return 'منتهي';
  if (item.kind === 'orders' && item.ordersRemaining <= 0) return 'خلص';
  if (item.startsAt && Date.parse(item.startsAt) > Date.now()) return 'لسه هيبدأ';
  return 'شغال';
}
function describeFeeExemption(item) {
  const value = item.kind === 'orders' ? `إعفاء رسوم ${item.ordersRemaining} طلب باقي من ${item.ordersTotal}`
    : item.kind === 'percent' ? `خصم ${item.amount}٪ من رسوم المنصة`
      : item.kind === 'fixed' ? `خصم ${egp(item.amount)} من رسوم كل طلب`
        : 'إعفاء كامل من رسوم المنصة لمدة محددة';
  return `${value}${item.expiresAt ? ` حتى ${formatDateTime(item.expiresAt)}` : ''}`;
}
function captainFeeGrantPreview(captain) {
  const value = Number(state.captainFeeValue || 0);
  const expiry = state.captainFeeDurationDays > 0
    ? new Date(Date.now() + state.captainFeeDurationDays * 24 * 60 * 60 * 1000) : null;
  const what = state.captainFeeKind === 'orders' ? `مش هيدفع رسوم منصة على ${value || 0} طلب جايين`
    : state.captainFeeKind === 'percent' ? `هيدفع رسوم أقل بنسبة ${value || 0}٪`
      : state.captainFeeKind === 'fixed' ? `هيتخصم ${egp(value)} من رسوم كل طلب`
        : 'مش هيدفع رسوم منصة خالص في المدة دي';
  return `${captain?.name || 'الكابتن'} ${what}${expiry ? ` حتى ${formatDateTime(expiry.toISOString())}` : ' من غير تاريخ انتهاء'}. أجرة الطلب نفسها مش هتتغير.`;
}
function captainOrders(captain) {
  if (!captain || String(state.captainFeeOrdersCaptainId) !== String(captain.id)) return [];
  return state.captainFeeOrders;
}
let captainFeeOrdersGeneration = 0;
let captainFeeOrdersSearchTimer = null;
let captainFeeOrdersController = null;
function abortCaptainFeeOrdersSearch() {
  clearTimeout(captainFeeOrdersSearchTimer); captainFeeOrdersSearchTimer = null;
  captainFeeOrdersController?.abort(); captainFeeOrdersController = null;
}
function scheduleCaptainFeeOrdersSearch() {
  clearTimeout(captainFeeOrdersSearchTimer);
  captainFeeOrdersSearchTimer = setTimeout(() => loadCaptainFeeOrders().catch(() => {}), 300);
}
function cancelCaptainFeeOrdersSearch() {
  clearTimeout(captainFeeOrdersSearchTimer); captainFeeOrdersSearchTimer = null;
}
async function loadCaptainFeeOrders({ append = false } = {}) {
  const captain = selectedCaptainFeeUser();
  if (!captain || !hasAnyCapability(['fees.adjust'])) return false;
  if (append && (!state.captainFeeOrdersHasMore || !state.captainFeeOrdersCursor)) return false;
  const generation = ++captainFeeOrdersGeneration;
  // Cancel the previous search request itself; the generation check
  // below remains as a second guard if a response was already parsed.
  captainFeeOrdersController?.abort();
  captainFeeOrdersController = typeof AbortController === 'function' ? new AbortController() : null;
  const searchSignal = captainFeeOrdersController?.signal;
  const captainId = String(captain.id);
  const query = state.captainFeeOrdersQuery.trim();
  const cursor = append ? state.captainFeeOrdersCursor : null;
  if (!append && state.captainFeeOrdersCaptainId !== captainId) {
    state.captainFeeOrders = []; state.captainFeeOrdersTotal = 0;
    state.captainFeeOrdersCursor = null; state.captainFeeOrdersHasMore = false;
    state.captainOrderFeeId = ''; state.captainOrderFeePreview = null;
    state.captainOrderFeePreviewSignature = '';
  }
  state.captainFeeOrdersCaptainId = captainId;
  state.captainFeeOrdersLoading = true; state.captainFeeOrdersError = '';
  if (state.view === 'admin') render(false);
  try {
    const params = new URLSearchParams({ limit: '30' });
    if (query) params.set('q', query);
    if (cursor) params.set('cursor', cursor);
    const data = await api(`/api/admin/power/captains/${encodeURIComponent(captainId)}/orders?${params}`,
      { signal: searchSignal });
    if (generation !== captainFeeOrdersGeneration
      || String(selectedCaptainFeeUser()?.id || '') !== captainId
      || state.captainFeeOrdersQuery.trim() !== query) return false;
    const incoming = asArray(data.orders);
    if (append) {
      const seen = new Set(state.captainFeeOrders.map((order) => order.id));
      state.captainFeeOrders = [...state.captainFeeOrders,
        ...incoming.filter((order) => !seen.has(order.id))];
    } else state.captainFeeOrders = incoming;
    state.captainFeeOrdersTotal = Number(data.total ?? data.pagination?.total ?? state.captainFeeOrders.length);
    if (data.captainDebt) state.captainDebt = data.captainDebt;
    state.captainFeeOrdersCursor = data.pagination?.nextCursor || null;
    state.captainFeeOrdersHasMore = Boolean(data.pagination?.hasMore);
    return true;
  } catch (error) {
    if (generation !== captainFeeOrdersGeneration || error?.code === 'search_cancelled') return false;
    state.captainFeeOrdersError = friendlyErrorMessage(error, 'تعذر تحميل طلبات الكابتن. جرّب تاني.');
    return false;
  } finally {
    if (generation === captainFeeOrdersGeneration) {
      state.captainFeeOrdersLoading = false;
      if (state.view === 'admin') render(false);
    }
  }
}
function ensureCaptainFeeOrders(captain) {
  if (!captain || state.captainFeeOrdersLoading
    || String(state.captainFeeOrdersCaptainId) === String(captain.id)) return;
  queueMicrotask(() => loadCaptainFeeOrders().catch(() => {}));
}
function orderFeeValue(order) {
  return Number(order?.platformFee ?? order?.platform_fee ?? order?.fee ?? 0);
}
function captainOrderFeeRequestBody() {
  const mode = isSupportRole() ? 'percent' : state.captainOrderFeeMode;
  const value = Number(state.captainOrderFeeValue || 0);
  return { mode, percent: mode === 'percent' ? value : null,
    amount: ['reduce','refund','fixed'].includes(mode) ? value : null };
}
function captainOrderFeePreviewSignature(order) {
  return order ? `${state.user?.id || ''}:${state.user?.role || ''}:${order.id}:${JSON.stringify(captainOrderFeeRequestBody())}` : '';
}
let captainOrderFeePreviewGeneration = 0;
let captainOrderFeePreviewTimer = null;
async function loadCaptainOrderFeePreview(order) {
  if (!order) return false;
  const signature = captainOrderFeePreviewSignature(order);
  if (state.captainOrderFeePreviewSignature === signature
    && (state.captainOrderFeePreview || state.captainOrderFeePreviewLoading
      || state.captainOrderFeePreviewError)) return false;
  const generation = ++captainOrderFeePreviewGeneration;
  state.captainOrderFeePreviewSignature = signature;
  state.captainOrderFeePreview = null;
  state.captainOrderFeePreviewError = '';
  state.captainOrderFeePreviewLoading = true;
  try {
    const data = await api(`/api/admin/power/orders/${encodeURIComponent(order.id)}/fee-adjustment/preview`,
      { method: 'POST', body: captainOrderFeeRequestBody() });
    if (generation !== captainOrderFeePreviewGeneration
      || state.captainOrderFeePreviewSignature !== signature) return false;
    state.captainOrderFeePreview = data.feeAdjustmentPreview || null;
    return true;
  } catch (error) {
    if (generation !== captainOrderFeePreviewGeneration) return false;
    state.captainOrderFeePreviewError = friendlyErrorMessage(error, 'مقدرناش نحسب المعاينة. جرّب تاني.');
    return false;
  } finally {
    if (generation === captainOrderFeePreviewGeneration) {
      state.captainOrderFeePreviewLoading = false;
      if (state.view === 'admin') render(false);
    }
  }
}
function scheduleCaptainOrderFeePreview(order) {
  clearTimeout(captainOrderFeePreviewTimer);
  captainOrderFeePreviewTimer = setTimeout(() => {
    loadCaptainOrderFeePreview(order).catch(() => {});
  }, 300);
}
function captainOrderFeePreview(order) {
  if (!order) return 'اختار طلبًا الأول.';
  const signature = captainOrderFeePreviewSignature(order);
  if (state.captainOrderFeePreviewSignature !== signature) {
    scheduleCaptainOrderFeePreview(order);
    return 'بنحسب النتيجة…';
  }
  if (state.captainOrderFeePreviewLoading) return 'بنحسب النتيجة…';
  if (state.captainOrderFeePreviewError) return state.captainOrderFeePreviewError;
  const preview = state.captainOrderFeePreview;
  if (!preview) return 'بنحسب النتيجة…';
  const base = `الرسوم الأصلية ${egp(preview.originalFee)}، خصومات سابقة ${egp(preview.priorRelief)}، `
    + `الحالية ${egp(preview.currentFee)}، والمتبقي ${isSupportRole() ? 'لخدمة العملاء ' : ''}${egp(preview.remainingRelief)}`
    + `${isSupportRole() ? ` (الحد التراكمي ${egp(preview.supportMaxRelief)})` : ''}.`;
  if (!preview.allowed) return `${base} ${preview.message || 'التعديل ده مش متاح.'}`;
  return `${base} الخصم ${egp(preview.reduction)}، ورسوم المنصة هتروح من ${egp(preview.currentFee)} إلى ${egp(preview.nextFee)}. `
    + 'أجرة الكابتن المتفق عليها مش هتتغير، والتعديل هيتسجل في كشف الحساب.';
}
function captainOrderFeePreviewReady(order) {
  return Boolean(order
    && state.captainOrderFeePreviewSignature === captainOrderFeePreviewSignature(order)
    && state.captainOrderFeePreview?.allowed
    && !state.captainOrderFeePreviewLoading);
}
function captainFeeCaptainResultsHtml(captain = selectedCaptainFeeUser()) {
  const fallback = captainFeeUsers().filter((user) => matchesArabicSearch(
    [user.name, user.phone, user.email], state.captainFeeQuery));
  const found = adminUserSearchResults('captains', fallback);
  const matchedCaptains = found.users.filter(isCaptainUser);
  const shownCaptains = matchedCaptains.slice(0, 50);
  return `${activeSearchChipsHtml([['captainFeeQuery', 'بحث', state.captainFeeQuery]])}
    ${found.slot.loading ? '<p class="one-line" role="status">بندوّر في كل الكباتن… النتائج اللي تحت لسه بتتحدث.</p>' : ''}
    ${found.slot.error ? `<div class="notice-card compact" role="alert"><p>${esc(found.slot.error)}</p></div>` : ''}
    ${shownCaptains.length || (!found.slot.loading && !found.slot.error)
      ? `<p class="search-result-count" role="status">ظاهر ${shownCaptains.length} من ${found.total} كابتن مطابق · مرتبة الأحدث تسجيلًا أولًا</p>` : ''}
    <div class="admin-account-list">${shownCaptains.length ? shownCaptains.map((user) => `<button type="button" class="admin-account-card ${captain && String(captain.id) === String(user.id) ? 'active' : ''}" data-action="captain-fee-select" data-id="${esc(user.id)}" aria-pressed="${Boolean(captain && String(captain.id) === String(user.id))}">
      <span class="avatar">${esc(String(user.name || '؟').trim().charAt(0))}</span>
      <span><b>${esc(user.name || 'كابتن')}</b><small>${esc([user.phone, user.feeExemptOrders ? `${user.feeExemptOrders} طلب معفي` : ''].filter(Boolean).join(' · '))}</small></span>
      <span class="badge">${captain && String(captain.id) === String(user.id) ? 'مختار' : 'اختر'}</span>
    </button>`).join('') : found.slot.loading || found.slot.error ? ''
      : state.captainFeeQuery.trim() ? searchNoResultsHtml(state.captainFeeQuery,
        'جرّب اسم أو رقم تاني أو امسح البحث. البحث بيتم في كل الكباتن.')
        : '<div class="empty-card" role="status"><b>لسه مفيش كباتن ظاهرين</b><small>ابحث بالاسم أو الهاتف، والكباتن هيظهروا هنا أول ما يوصلوا.</small></div>'}</div>
    ${found.server && found.slot.hasMore ? `<button type="button" class="btn light wide" data-action="admin-user-search-more" data-bucket="captains" ${found.slot.loading ? 'disabled aria-busy="true"' : ''}>عرض كباتن مطابقين أقدم</button>` : ''}`;
}
function powerExemptionsHtml() {
  const captain = selectedCaptainFeeUser();
  const exemptions = captain ? powerFeeExemptions().map(normalizeFeeExemption)
    .filter((item) => String(item.userId) === String(captain.id)) : [];
  const activeExemptions = exemptions.filter((item) => feeExemptionStatus(item) === 'شغال');
  const canGrant = !isSupportRole() && hasAnyCapability(['fees.exempt']);
  const canAdjustOrder = hasAnyCapability(['fees.adjust']);
  if (canAdjustOrder) ensureCaptainFeeOrders(captain);
  const orders = captainOrders(captain);
  const selectedOrder = orders.find((order) => String(order.id) === String(state.captainOrderFeeId)) || null;
  const valueChips = state.captainFeeKind === 'orders' ? [5,15,30,50]
    : state.captainFeeKind === 'percent' ? [25,50,100] : [5,10,15,30];
  const editing = exemptions.find((item) => String(item.id) === String(state.captainFeeEditId));
  const cancelling = exemptions.find((item) => String(item.id) === String(state.captainFeeCancelId));
  return `<section class="form-card captain-fees" id="captain-fees-top">
    <div class="section-head"><div><h2>رسوم الكابتن</h2>
    <p class="one-line">هنا تعدّل رسوم المنصة، تدي إعفاء أو خصم، تلغي إعفاء، وتشوف كشف الحساب. السجل المالي القديم ما بيتمسحش؛ الإلغاء أو العكس بيتسجل فوقه عشان الحساب يفضل مفهوم.</p></div></div>
    ${state.captainFeeMessage ? `<div class="notice-card compact" role="alert"><p>${esc(state.captainFeeMessage)}</p></div>` : ''}
    <section class="admin-step"><h3><span>1</span> اختر الكابتن</h3>
      <label class="sr-only" for="captain-fee-search">ابحث عن كابتن</label>
      <div class="search-field">${icon('search')}<input id="captain-fee-search" type="search" aria-label="بحث الكباتن لرسومهم" placeholder="ابحث في كل الكباتن بالاسم أو الهاتف…" value="${esc(state.captainFeeQuery)}" autocomplete="off"></div>
      <div id="captain-fee-captain-results">${captainFeeCaptainResultsHtml(captain)}</div>
      ${captain ? `<div class="captain-fee-actions">
        <button type="button" class="btn light" data-action="captain-fee-mode" data-mode="grant">إعفاء / خصم جديد</button>
        <button type="button" class="btn light" data-action="captain-fee-mode" data-mode="current">إلغاء إعفاء</button>
        <button type="button" class="btn light" data-action="captain-fee-mode" data-mode="order">تعديل رسوم طلب</button>
        ${canPowerSection('accounting') ? `<button type="button" class="btn light" data-action="captain-statement" data-id="${esc(captain.id)}">كشف الحساب</button>` : ''}
      </div>` : ''}
    </section>
    ${captain ? `<section class="admin-step" id="captain-fee-current"><h3><span>2</span> إعفاءات ${esc(captain.name || 'الكابتن')} الحالية</h3>
      ${exemptions.length ? `<div class="captain-exemption-list">${exemptions.map((item) => {
        const status = feeExemptionStatus(item);
        return `<article class="captain-exemption-card">
          <div><b>${esc(describeFeeExemption(item))}</b>
          <small>${esc(status)}${item.reason ? ` · السبب: ${esc(item.reason)}` : ''}</small></div>
          ${status === 'شغال' && canGrant ? `<div class="captain-fee-actions">
            <button type="button" class="btn light small-btn" data-action="captain-fee-edit" data-id="${esc(item.id)}">تعديل</button>
            <button type="button" class="btn danger small-btn" data-action="captain-fee-cancel-open" data-id="${esc(item.id)}">إلغاء الإعفاء</button>
          </div>` : ''}
        </article>`;
      }).join('')}</div>` : '<div class="empty-card"><b>مفيش إعفاءات للكابتن ده</b><small>تقدر تدي له إعفاء جديد من الخطوة اللي تحت.</small></div>'}
      ${cancelling ? `<div class="notice-card compact captain-fee-confirm">
        <b>إلغاء الإعفاء مش حذف للسجل</b>
        <p>هنوقف «${esc(describeFeeExemption(cancelling))}» من دلوقتي. اللي فات هيفضل باين في كشف الحساب، والإلغاء نفسه هيتسجل بسببه.</p>
        <label for="captain-fee-cancel-reason">سبب الإلغاء</label>
        <input id="captain-fee-cancel-reason" maxlength="300" value="${esc(state.captainFeeCancelReason)}" placeholder="مثال: انتهى سبب الإعفاء">
        <div class="captain-fee-actions">
          <button type="button" class="btn light" data-action="captain-fee-cancel-close">رجوع</button>
          <button type="button" class="btn danger" data-action="captain-fee-cancel-confirm" data-id="${esc(cancelling.id)}">أيوه، ألغي الإعفاء</button>
        </div>
      </div>` : ''}
    </section>
    <section class="admin-step" id="captain-fee-grant"><h3><span>3</span> ${editing ? 'تعديل الإعفاء' : 'إعفاء أو خصم جديد'}</h3>
      ${canGrant ? `
      ${editing ? `<p class="one-line">هنعمل إعفاء جديد بدل «${esc(describeFeeExemption(editing))}»، وبعد ما الجديد ينجح هنلغي القديم. لو حاجة فشلت هنرجّع اللي اتعمل ونقولك بوضوح.</p>` : ''}
      <div class="admin-chip-row" role="group" aria-label="نوع الإعفاء">
        ${[['orders','عدد طلبات'],['time','مدة كاملة'],['percent','نسبة خصم'],['fixed','مبلغ خصم']].map(([kind,label]) => `<button type="button" class="admin-chip ${state.captainFeeKind === kind ? 'active' : ''}" data-action="captain-fee-kind" data-kind="${kind}" aria-pressed="${state.captainFeeKind === kind}">${label}</button>`).join('')}
      </div>
      ${state.captainFeeKind !== 'time' ? `<div class="admin-chip-row" role="group" aria-label="قيمة سريعة">
        ${valueChips.map((value) => `<button type="button" class="admin-chip ${Number(state.captainFeeValue) === value ? 'active' : ''}" data-action="captain-fee-value" data-value="${value}" aria-pressed="${Number(state.captainFeeValue) === value}">${state.captainFeeKind === 'percent' ? `${value}٪` : state.captainFeeKind === 'fixed' ? egp(value) : `${value} طلب`}</button>`).join('')}
      </div>
      <label for="captain-fee-value">${state.captainFeeKind === 'orders' ? 'عدد الطلبات المعفاة' : state.captainFeeKind === 'percent' ? 'نسبة الخصم ٪' : 'مبلغ الخصم من كل طلب بالجنيه'}</label>
      <input id="captain-fee-value" type="number" min="0" step="${state.captainFeeKind === 'orders' ? '1' : '0.01'}" value="${esc(state.captainFeeValue)}">` : ''}
      <p class="field-label">المدة</p>
      <div class="admin-chip-row" role="group" aria-label="مدة الإعفاء">
        ${[[7,'أسبوع'],[30,'شهر'],[90,'90 يوم'],[0,'من غير انتهاء']].map(([days,label]) => `<button type="button" class="admin-chip ${state.captainFeeDurationDays === days ? 'active' : ''}" data-action="captain-fee-duration" data-days="${days}" aria-pressed="${state.captainFeeDurationDays === days}">${label}</button>`).join('')}
      </div>
      ${state.captainFeeKind === 'time' && state.captainFeeDurationDays === 0 ? '<p class="one-line">إعفاء المدة لازم له تاريخ انتهاء؛ اختر أسبوع أو شهر أو 90 يوم.</p>' : ''}
      <div class="admin-chip-row" aria-label="أسباب سريعة">
        ${['مكافأة','تعويض عن مشكلة','دعوة صاحب','بداية شغل'].map((reason) => `<button type="button" class="admin-chip ${state.captainFeeReason === reason ? 'active' : ''}" data-action="captain-fee-reason-chip" data-reason="${reason}" aria-pressed="${state.captainFeeReason === reason}">${reason}</button>`).join('')}
      </div>
      <label for="captain-fee-reason">سبب الإعفاء</label>
      <input id="captain-fee-reason" maxlength="300" value="${esc(state.captainFeeReason)}" placeholder="اكتب سبب واضح">
      <div class="admin-result-preview"><b>النتيجة قبل التنفيذ</b><p>${esc(captainFeeGrantPreview(captain))}</p></div>
      ${state.captainFeeConfirm ? `<div class="notice-card compact"><b>متأكد؟</b><p>${esc(captainFeeGrantPreview(captain))}</p>
        <div class="captain-fee-actions"><button type="button" class="btn light" data-action="captain-fee-confirm-cancel">رجوع</button>
        <button type="button" class="btn" data-action="captain-fee-grant-confirm">${editing ? 'أيوه، عدّل الإعفاء' : 'أيوه، ادّي الإعفاء'}</button></div></div>`
        : `<button type="button" class="btn wide" data-action="captain-fee-review">${editing ? 'راجع التعديل' : 'راجع الإعفاء قبل التنفيذ'}</button>`}
      ` : `<p class="one-line">خدمة العملاء ما تديش إعفاء عام؛ تقدر تخفّض رسوم طلب محدد لحد 50٪ بملاحظة للمدير من الخطوة اللي تحت. الإعفاء العام للمدير والمطور.</p>`}
    </section>
    <section class="admin-step" id="captain-order-fee"><h3><span>4</span> تعديل رسوم طلب معين</h3>
      ${canAdjustOrder ? `
      <label for="captain-fee-orders-search">ابحث في طلبات الكابتن</label>
      <input id="captain-fee-orders-search" type="search" placeholder="ابحث بوصف الطلب أو حالته أو كوده…" value="${esc(state.captainFeeOrdersQuery)}" autocomplete="off">
      ${activeSearchChipsHtml([['captainFeeOrdersQuery', 'بحث', state.captainFeeOrdersQuery]])}
      <p class="one-line" id="captain-fee-orders-count" role="status">${state.captainFeeOrdersLoading ? 'بندوّر في طلبات الكابتن… النتائج اللي تحت لسه بتتحدث.'
        : `ظاهر ${orders.length} من ${state.captainFeeOrdersTotal} طلب${state.captainFeeOrdersQuery.trim() ? ' مطابق للبحث' : ''} · مرتبة الأحدث أولًا.`}</p>
      ${state.captainFeeOrdersError ? `<div class="notice-card compact" role="alert"><p>${esc(state.captainFeeOrdersError)}</p><button type="button" class="btn light small-btn" data-action="captain-fee-orders-refresh">حاول تاني</button></div>` : ''}
      ${orders.length ? `<div class="captain-order-list">${orders.map((order) => `<button type="button" class="admin-account-card ${selectedOrder && String(selectedOrder.id) === String(order.id) ? 'active' : ''}" data-action="captain-order-fee-select" data-id="${esc(order.id)}" aria-pressed="${Boolean(selectedOrder && String(selectedOrder.id) === String(order.id))}">
        <span><b>${esc(order.details || orderTypeLabel(order))}</b>
        <small>${esc([order.id, statusLabel(order), formatDateTime(order.createdAt || order.created_at), `أجرة ${egp(order.finalFare ?? order.final_fare ?? order.proposedFare ?? order.proposed_fare)}`, `رسوم ${egp(orderFeeValue(order))}`].filter(Boolean).join(' · '))}</small></span>
        <span class="badge">${selectedOrder && String(selectedOrder.id) === String(order.id) ? 'مختار' : 'اختر'}</span>
      </button>`).join('')}</div>` : state.captainFeeOrdersLoading ? skeletonCards(2, 'بنحمّل طلبات الكابتن')
        : state.captainFeeOrdersError ? ''
          : state.captainFeeOrdersQuery.trim() ? searchNoResultsHtml(state.captainFeeOrdersQuery,
            'جرّب بحث تاني أو امسح البحث أو اختر كابتن تاني.')
            : '<div class="empty-card" role="status"><b>الكابتن ده لسه مفيش طلبات له</b><small>طلباته هتظهر هنا أول ما يستلم طلب، وساعتها تقدر تعدّل رسوم طلب معين.</small></div>'}
      ${state.captainFeeOrdersHasMore ? `<button type="button" class="btn light wide" data-action="captain-fee-orders-more" ${state.captainFeeOrdersLoading ? 'disabled aria-busy="true"' : ''}>${state.captainFeeOrdersLoading ? 'بنحمّل…' : 'عرض طلبات أقدم'}</button>` : ''}
      <div class="admin-chip-row" role="group" aria-label="نوع تعديل رسوم الطلب">
        ${isSupportRole() ? `<button type="button" class="admin-chip active" aria-pressed="true">خصم نسبة لحد 50٪</button>`
          : [['percent','خصم نسبة'],['waive','إعفاء كامل'],['reduce','خصم مبلغ'],['refund','استرداد مبلغ'],['fixed','خصم ثابت']].map(([mode,label]) => `<button type="button" class="admin-chip ${state.captainOrderFeeMode === mode ? 'active' : ''}" data-action="captain-order-fee-mode" data-mode="${mode}" aria-pressed="${state.captainOrderFeeMode === mode}">${label}</button>`).join('')}
      </div>
      ${state.captainOrderFeeMode !== 'waive' ? `<div class="admin-chip-row" role="group" aria-label="قيمة سريعة">
        ${(state.captainOrderFeeMode === 'percent' ? [25,50,100].filter((value) => !isSupportRole() || value <= 50) : [5,10,15]).map((value) => `<button type="button" class="admin-chip ${Number(state.captainOrderFeeValue) === value ? 'active' : ''}" data-action="captain-order-fee-value" data-value="${value}" aria-pressed="${Number(state.captainOrderFeeValue) === value}">${state.captainOrderFeeMode === 'percent' ? `${value}٪` : egp(value)}</button>`).join('')}
      </div>
      <label for="captain-order-fee-value">${state.captainOrderFeeMode === 'percent' ? 'نسبة الخصم ٪' : 'المبلغ بالجنيه'}</label>
      <input id="captain-order-fee-value" type="number" min="0" max="${state.captainOrderFeeMode === 'percent' ? (isSupportRole() ? 50 : 100) : ''}" step="0.01" value="${esc(state.captainOrderFeeValue)}">` : ''}
      <label for="captain-order-fee-reason">سبب التعديل</label>
      <input id="captain-order-fee-reason" maxlength="300" value="${esc(state.captainOrderFeeReason)}" placeholder="مثال: تعويض عن تأخير خارج عن الكابتن">
      <label for="captain-order-fee-manager-note">ملاحظة للمدير${isSupportRole() ? ' (إلزامية)' : ' (اختيارية)'}</label>
      <textarea id="captain-order-fee-manager-note" maxlength="500" placeholder="اشرح للمدير ليه الرسوم اتخفضت">${esc(state.captainOrderFeeManagerNote)}</textarea>
      <div class="admin-result-preview"><b>النتيجة قبل التنفيذ</b><p>${esc(captainOrderFeePreview(selectedOrder))}</p></div>
      ${state.captainOrderFeeConfirm && captainOrderFeePreviewReady(selectedOrder) ? `<div class="notice-card compact"><b>متأكد؟</b><p>${esc(captainOrderFeePreview(selectedOrder))}</p>
        <div class="captain-fee-actions"><button type="button" class="btn light" data-action="captain-order-fee-confirm-cancel">رجوع</button>
        <button type="button" class="btn" data-action="captain-order-fee-confirm">أيوه، عدّل الرسوم</button></div></div>`
        : `<button type="button" class="btn wide" data-action="captain-order-fee-review" ${captainOrderFeePreviewReady(selectedOrder) ? '' : 'disabled aria-disabled="true"'}>${state.captainOrderFeePreviewLoading ? 'بنحسب…' : 'راجع تعديل الرسوم'}</button>`}
      ` : '<p class="one-line">تعديل رسوم طلب معين مش متاح لصلاحيات حسابك.</p>'}
    </section>
    <section class="admin-step" id="captain-debt"><h3><span>5</span> مديونية الكابتن لانجوبيا</h3>
      ${state.captainDebt ? `<p class="one-line">عليه <b>${egp(state.captainDebt.debt)}</b> (اتجمع ${egp(state.captainDebt.accrued)}: رسومه ${egp(state.captainDebt.captainFees)} + رسوم تطبيق ${egp(state.captainDebt.customerFees)}، وسدد ${egp(state.captainDebt.settled)}). سقف المديونية ${egp(state.captainDebt.limit)}، وباقي له ${state.captainDebt.dailyFree?.remainingToday ?? 0} من 3 طلبات مجانية النهارده${state.captainDebt.blocked ? ' — عدى سقف 50 جنيه، فمش هيستقبل طلبات جديدة لحد السداد والنزول تحته، وطلبه الجاري يكمل.' : '.'}${state.captainDebt.lastSettlementAt ? ` آخر سداد ${formatDateTime(state.captainDebt.lastSettlementAt)}.` : ''}</p>` : '<p class="one-line">بنحمّل مديونية الكابتن…</p>'}
      ${hasAnyCapability(['accounting.adjust']) ? `
      <label for="captain-debt-amount">مبلغ السداد بالجنيه</label>
      <input id="captain-debt-amount" type="number" min="0" step="0.01" inputmode="decimal" placeholder="مثال: 50">
      <label for="captain-debt-method">طريقة السداد</label>
      <select id="captain-debt-method">
        <option value="cash">كاش</option><option value="instapay">إنستاباي</option>
        <option value="wallet">محفظة</option><option value="bank">تحويل بنكي</option>
        <option value="other">طريقة تانية</option>
      </select>
      <label for="captain-debt-reference">مرجع العملية (اختياري)</label>
      <input id="captain-debt-reference" maxlength="120" autocomplete="off" placeholder="رقم عملية التحويل بس">
      <button type="button" class="btn wide" data-action="captain-debt-settle-confirm">سجّل السداد</button>
      <p class="one-line">السداد بيتسجل بتاريخه في كشف الحساب وبيقلل المديونية، ومش بيتمسح.</p>`
      : '<p class="one-line">تسجيل السداد محتاج صلاحية التسويات المحاسبية.</p>'}
    </section>` : ''}
  </section>`;
}
async function executeCaptainDebtSettlement() {
  const captain = selectedCaptainFeeUser();
  if (!captain) { toast('اختار الكابتن الأول'); return; }
  const amount = Number(document.getElementById('captain-debt-amount')?.value || 0);
  if (!(amount > 0)) { toast('اكتب مبلغ سداد أكبر من صفر'); return; }
  try {
    const data = await api(`/api/admin/power/captains/${encodeURIComponent(captain.id)}/debt-settlements`, {
      method: 'POST',
      body: { amount, method: document.getElementById('captain-debt-method')?.value || 'other',
        reference: document.getElementById('captain-debt-reference')?.value || '',
        idempotencyKey: idempotencyKey() },
    });
    state.captainDebt = data.captainDebt || state.captainDebt;
    state.captainFeeMessage = `اتسجل سداد ${egp(amount)}. اللي على الكابتن دلوقتي ${egp(state.captainDebt?.debt || 0)}.`;
    toast('اتسجل السداد');
  } catch (error) {
    state.captainFeeMessage = `السداد ما اتسجلش: ${friendlyErrorMessage(error, 'تعذر تسجيل السداد.')}`;
  }
  render(false);
}
async function refreshCaptainFeeData() {
  await loadPowerOverview({ silent: true, section: 'exemptions' }).catch(() => {});
  await loadCaptainFeeOrders().catch(() => {});
  if (state.accountingUserId) await loadPowerAccounting({ silent: true }).catch(() => {});
}
async function executeCaptainFeeGrant() {
  const captain = selectedCaptainFeeUser();
  if (!captain) { toast('اختار الكابتن الأول'); return; }
  const value = Number(state.captainFeeValue || 0);
  const reason = state.captainFeeReason.trim();
  if (!reason) { fieldErrorToast('captain-fee-reason', 'اكتب سبب الإعفاء'); return; }
  if (state.captainFeeKind === 'orders' && !(value > 0)) { toast('اكتب عدد الطلبات المعفاة'); return; }
  if (state.captainFeeKind === 'percent' && !(value > 0 && value <= 100)) { toast('نسبة الخصم من 1 إلى 100٪'); return; }
  if (state.captainFeeKind === 'fixed' && !(value > 0)) { toast('اكتب مبلغ الخصم'); return; }
  if (state.captainFeeKind === 'time' && !(state.captainFeeDurationDays > 0)) { toast('اختر مدة للإعفاء الكامل'); return; }
  const body = {
    userId: captain.id, kind: state.captainFeeKind,
    orders: state.captainFeeKind === 'orders' ? Math.floor(value) : null,
    amount: ['percent','fixed'].includes(state.captainFeeKind) ? value : null,
    expiresAt: state.captainFeeDurationDays > 0
      ? new Date(Date.now() + state.captainFeeDurationDays * 24 * 60 * 60 * 1000).toISOString() : null,
    reason,
  };
  const signature = `${state.captainFeeEditId}:${JSON.stringify(body)}`;
  if (state.feeExemptionAttempt?.signature !== signature) {
    state.feeExemptionAttempt = { signature, idempotencyKey: idempotencyKey() };
  }
  const editId = state.captainFeeEditId;
  let created = null;
  try {
    const result = await api('/api/admin/power/fee-exemptions', { method: 'POST',
      body: { ...body, idempotencyKey: state.feeExemptionAttempt.idempotencyKey } });
    created = result.exemption;
    if (editId) {
      try {
        await api(`/api/admin/power/fee-exemptions/${encodeURIComponent(editId)}/revoke`,
          { method: 'POST', body: { reason: `استبدال بإعفاء جديد: ${reason}` } });
      } catch (revokeError) {
        let rolledBack = false;
        if (created?.id) {
          try {
            await api(`/api/admin/power/fee-exemptions/${encodeURIComponent(created.id)}/revoke`,
              { method: 'POST', body: { reason: 'تراجع تلقائي لأن إلغاء الإعفاء القديم فشل' } });
            rolledBack = true;
          } catch { /* reported below, never hidden */ }
        }
        state.captainFeeMessage = rolledBack
          ? `التعديل ما كملش: الجديد اتعمل وبعدين لغيناه لأن القديم ما اتلغاش (${friendlyErrorMessage(revokeError, 'تعذر إلغاء القديم')}). القديم لسه شغال زي ما هو.`
          : `التعديل ما كملش بأمان: الإعفاء الجديد والقديم ممكن يكونوا شغالين معًا لأن إلغاء القديم والتراجع فشلوا (${friendlyErrorMessage(revokeError, 'تعذر إلغاء القديم')}). راجع القائمة والغي واحدًا منهم فورًا.`;
        state.captainFeeConfirm = false;
        await refreshCaptainFeeData();
        render(false);
        return;
      }
    }
    state.feeExemptionAttempt = null;
    state.captainFeeEditId = '';
    state.captainFeeConfirm = false;
    state.captainFeeMessage = editId
      ? `اتعدل إعفاء ${captain.name || 'الكابتن'}: الجديد شغال والقديم اتلغى واتسجل في الحساب.`
      : `اتمنح الإعفاء لـ${captain.name || 'الكابتن'} واتسجل في كشف حسابه.`;
    await refreshCaptainFeeData();
    render(false);
    toast(editId ? 'اتعدل الإعفاء' : 'اتمنح الإعفاء');
  } catch (error) {
    state.captainFeeConfirm = false;
    state.captainFeeMessage = `الإعفاء ما اتعملش: ${friendlyErrorMessage(error, 'تعذر منح الإعفاء.')}`;
    render(false);
  }
}
async function executeCaptainFeeCancel(id) {
  const reason = state.captainFeeCancelReason.trim();
  if (!reason) { fieldErrorToast('captain-fee-cancel-reason', 'اكتب سبب إلغاء الإعفاء'); return; }
  try {
    await api(`/api/admin/power/fee-exemptions/${encodeURIComponent(id)}/revoke`,
      { method: 'POST', body: { reason } });
    state.captainFeeCancelId = '';
    state.captainFeeCancelReason = '';
    state.captainFeeMessage = 'اتلغى الإعفاء من دلوقتي، والسجل القديم لسه موجود في كشف الحساب.';
    await refreshCaptainFeeData();
    render(false);
    toast('اتلغى الإعفاء');
  } catch (error) {
    state.captainFeeMessage = `الإعفاء ما اتلغاش: ${friendlyErrorMessage(error, 'تعذر إلغاء الإعفاء.')}`;
    render(false);
  }
}
async function executeCaptainOrderFee() {
  const captain = selectedCaptainFeeUser();
  const order = captainOrders(captain).find((item) => String(item.id) === String(state.captainOrderFeeId));
  if (!order) { toast('اختار طلب الكابتن الأول'); return; }
  const mode = isSupportRole() ? 'percent' : state.captainOrderFeeMode;
  const value = Number(state.captainOrderFeeValue || 0);
  const reason = state.captainOrderFeeReason.trim();
  const managerNote = state.captainOrderFeeManagerNote.trim();
  if (!reason) { fieldErrorToast('captain-order-fee-reason', 'اكتب سبب تعديل الرسوم'); return; }
  if (mode === 'percent' && !(value > 0 && value <= (isSupportRole() ? 50 : 100))) {
    toast(isSupportRole() ? 'خدمة العملاء تخفض لحد 50٪ بس' : 'النسبة من 1 إلى 100٪'); return;
  }
  if (['reduce','refund','fixed'].includes(mode) && !(value > 0)) { toast('اكتب مبلغ التعديل'); return; }
  if (isSupportRole() && !managerNote) { fieldErrorToast('captain-order-fee-manager-note', 'ملاحظة المدير إلزامية'); return; }
  if (!captainOrderFeePreviewReady(order)) {
    await loadCaptainOrderFeePreview(order).catch(() => {});
    if (!captainOrderFeePreviewReady(order)) {
      toast(state.captainOrderFeePreview?.message || 'راجع المعاينة الأول');
      render(false); return;
    }
  }
  const body = { ...captainOrderFeeRequestBody(), reason, managerNote: managerNote || null,
    expectedCurrentFee: state.captainOrderFeePreview?.currentFee ?? null };
  const signature = `${order.id}:${JSON.stringify(body)}`;
  if (state.feeAdjustmentAttempt?.signature !== signature) {
    state.feeAdjustmentAttempt = { signature, idempotencyKey: idempotencyKey() };
  }
  try {
    await api(`/api/admin/power/orders/${encodeURIComponent(order.id)}/fee-adjustment`,
      { method: 'POST', body: { ...body, idempotencyKey: state.feeAdjustmentAttempt.idempotencyKey } });
    state.feeAdjustmentAttempt = null;
    state.captainOrderFeeConfirm = false;
    state.captainOrderFeePreview = null; state.captainOrderFeePreviewSignature = '';
    state.captainFeeMessage = 'اتعدلت رسوم الطلب واتسجل التعديل في كشف حساب الكابتن.';
    await refreshCaptainFeeData();
    render(false);
    toast('اتعدلت رسوم الطلب');
  } catch (error) {
    state.captainOrderFeeConfirm = false;
    state.captainFeeMessage = `رسوم الطلب ما اتعدلتش: ${friendlyErrorMessage(error, 'تعذر تعديل الرسوم.')}`;
    render(false);
  }
}
async function downloadAccountingCsv(path = '/api/admin/power/accounting/export.csv', filename = 'ingobia-accounting.csv') {
  // Follow the export cursor until the server says isComplete, then save
  // one combined CSV. A partial file is never presented as complete.
  let cursor = null; const chunks = []; let complete = false;
  for (let page = 0; page < 200 && !complete; page += 1) {
    const query = new URLSearchParams({ limit: '5000' });
    if (cursor) query.set('cursor', cursor);
    const result = await downloadApiFile(`${path}?${query}`, filename,
      { expect: 'csv', returnText: true, errorMessage: 'تعذر تنزيل المحاسبة. جرّب تاني.' });
    let text = result.text.replace(/^\ufeff/, '');
    if (page > 0) text = text.replace(/^.*\r?\n/, '');
    if (text) chunks.push(text.replace(/\r?\n$/, ''));
    complete = result.headers.get('x-accounting-export-is-complete') === 'true';
    cursor = result.headers.get('x-accounting-export-next-cursor');
    if (!complete && !cursor) throw new Error('تصدير المحاسبة غير مكتمل؛ جرّب تاني.');
  }
  if (!complete) throw new Error('تصدير المحاسبة كبير جدًا للتنزيل مرة واحدة؛ صفِّه بالتاريخ أو الحساب.');
  const blob = new Blob(['\ufeff' + chunks.join('\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a'); link.href = url; link.download = filename; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
function canUseAdminCommandPalette() {
  return ['admin', 'developer'].includes(state.user?.role);
}
function adminActionDefinitions() {
  if (!canUseAdminCommandPalette()) return [];
  const actions = [
    { id:'captain-applications', icon:'user', label:'طلبات توظيف كابتن', help:'راجع المتقدمين وفعّلهم', keywords:'تفعيل توظيف انضمام اعتماد قبول كابتن متقدمين طلبات شغل تعيين', view:'captainApplications' },
    { id:'captain-fees', icon:'wallet', label:'رسوم الكابتن', help:'شوف وعدّل رسوم وإعفاءات كابتن', keywords:'رسوم كابتن عموله عمولة خصم اعفاء إعفاء حذف الغاء إلغاء تعديل', section:'exemptions', anchor:'captain-fees-top' },
    { id:'grant-exemption', icon:'gift', label:'إعفاء أو خصم لكابتن', help:'ادي كابتن إعفاء طلبات أو نسبة أو مبلغ', keywords:'اعفاء إعفاء خصم مجاني رسوم كابتن هديه مكافاه', section:'exemptions', anchor:'captain-fee-grant', mode:'grant' },
    { id:'cancel-exemption', icon:'alert', label:'إلغاء أو تعديل إعفاء', help:'وقف إعفاء شغال من غير حذف السجل', keywords:'حذف الغاء إلغاء تعديل اعفاء إعفاء وقف رسوم', section:'exemptions', anchor:'captain-fee-current', mode:'current' },
    { id:'order-fee', icon:'pencil', label:'تعديل رسوم طلب', help:'خفّض أو استرد رسوم طلب كابتن معين', keywords:'رسوم طلب خصم استرداد تعديل عموله حذف رسوم', section:'exemptions', anchor:'captain-order-fee', mode:'order' },
    { id:'statement', icon:'chart', label:'كشف حساب كابتن', help:'شوف الحركات والرصيد والتعديلات', keywords:'كشف حساب رصيد حركات مالي رسوم كابتن', section:'accounting', anchor:'accounting-statement' },
    { id:'ban', icon:'shield', label:'حظر أو إغلاق حساب', help:'ابحث عن الحساب واختر المدة والسبب', keywords:'حظر حذف اغلاق إغلاق ايقاف إيقاف حساب عميل كابتن', section:'users', anchor:'power-user-search' },
    { id:'contact', icon:'headset', label:'التواصل مع عميل أو كابتن', help:'ابعت رسالة دعم لحساب معين', keywords:'تواصل رساله كلم عميل كابتن دعم', section:'users', anchor:'power-user-search' },
    { id:'capabilities', icon:'sliders', label:'صلاحيات الفريق', help:'شغّل أو اقفل صلاحية بدور أو حساب', keywords:'صلاحيه صلاحية صلاحيات اذن إذن منح سحب فريق موظف', section:'capabilities', anchor:'capability-matrix' },
    { id:'support', icon:'headset', label:'شات خدمة العملاء', help:'رد على العملاء والكباتن وحل المشاكل', keywords:'دعم شات خدمه عملاء محادثه رد مشكله', section:'support', anchor:'support-search' },
    { id:'fee-tiers', icon:'wallet', label:'شرائح رسوم المنصة', help:'شوف وزوّد شريحة، خصوصًا أجرة فوق 200', keywords:'شرائح شريحة رسوم منصه منصة فوق 200 اكتر أكثر عموله عمولة', section:'overview', anchor:'admin-fee-tiers', lists:['fee-tiers'] },
    { id:'coupons', icon:'star', label:'الكوبونات', help:'اعمل أو عدّل كوبون؛ مدير ومطور فقط', keywords:'كوبون كوبونات خصم عرض كود', section:'overview', anchor:'admin-coupons', lists:['fee-tiers','coupons'] },
    { id:'accounting', icon:'chart', label:'المحاسبة والتسويات', help:'راجع الحركات وسجّل تسوية أو عكسًا', keywords:'محاسبه حسابات تسويه عكس حذف قيد مالي فلوس', section:'accounting', anchor:'accounting-statement' },
    { id:'users', icon:'user', label:'المستخدمون والأدوار', help:'ابحث عن حساب وبدّل وضعه', keywords:'مستخدم حساب عميل كابتن دور وضع تبديل', section:'users', anchor:'power-user-search' },
    { id:'orders', icon:'orders', label:'إجراءات الطلبات', help:'إلغاء أو تغيير كابتن أو تصعيد', keywords:'طلب الغاء إلغاء كابتن اعاده اسناد تصعيد مشكله', section:'orders', anchor:'power-order-action-order' },
  ];
  // A shortcut is only a route to an existing screen. Existing section and
  // capability checks still decide visibility; the palette grants nothing.
  return actions.filter((action) => action.view || canPowerSection(action.section));
}
function adminActionSearchScore(action, query) {
  if (!query) return 0;
  const label = normalizeAdminSearch(action.label);
  const haystack = normalizeAdminSearch(`${action.label} ${action.help} ${action.keywords}`);
  const words = query.split(' ');
  if (!words.every((word) => haystack.includes(word))) return -1;
  if (label === query) return 100;
  if (label.startsWith(query)) return 90;
  if (label.split(' ').some((word) => word.startsWith(words[0]))) return 80;
  if (haystack.includes(query)) return 70;
  return 60 - words.findIndex((word) => !label.includes(word));
}
function adminActionSearchResultsHtml() {
  const query = normalizeAdminSearch(state.adminActionQuery);
  const actions = adminActionDefinitions()
    .map((action, index) => ({ action, index, score: adminActionSearchScore(action, query) }))
    .filter(({ score }) => score >= 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(({ action }) => action);
  const chips = activeSearchChipsHtml([['adminActionQuery', 'بحث', state.adminActionQuery]]);
  if (!actions.length) return chips + (state.adminActionQuery.trim()
    ? searchNoResultsHtml(state.adminActionQuery,
      'جرّب: تفعيل، رسوم، حظر، كوبون.')
    : '<div class="empty-card" role="status"><b>مفيش إجراءات متاحة لصلاحياتك</b><small>الإجراءات اللي تقدر تعملها هتظهر هنا؛ ولو ده غلط كلّم المطور.</small></div>');
  return `${chips}<p class="search-result-count" role="status">${actions.length} نتيجة</p><div class="admin-action-results" role="group" aria-label="اختصارات الإدارة">${actions.slice(0, query ? 12 : 6).map((action, index) => `<button type="button" class="admin-action-card" style="--command-index:${index}" data-action="admin-action-open" data-id="${action.id}">
    <span class="admin-command-icon">${icon(action.icon || 'settings')}</span><span class="admin-command-copy"><b>${esc(action.label)}</b><small>${esc(action.help)}</small></span><span class="admin-command-arrow" aria-hidden="true">‹</span>
  </button>`).join('')}</div>`;
}
function adminActionSearchHtml() {
  if (!canUseAdminCommandPalette()) return '';
  return `<section class="form-card admin-action-search admin-command-palette" aria-label="لوحة أوامر الإدارة والمطور">
    <div class="admin-command-head"><label for="admin-action-search">عايز تعمل إيه؟</label></div>
    <div class="search-field">${icon('search', 'admin-search-icon')}<input id="admin-action-search" type="search" placeholder="تفعيل كابتن، رسوم، حظر، كوبون…" value="${esc(state.adminActionQuery)}" autocomplete="off" aria-controls="admin-action-results" aria-describedby="admin-command-help"></div>
    <small id="admin-command-help" class="admin-command-help">اكتب كلمة، ودوس على النتيجة.</small>
    <div id="admin-action-results" aria-live="polite">${adminActionSearchResultsHtml()}</div>
  </section>`;
}
async function openAdminSection(section, anchor = '') {
  if (effectivePowerSection() === 'capabilities' && section !== 'capabilities'
      && !discardCapabilityPending('الخروج من الصلاحيات')) return false;
  if (effectivePowerSection() === 'support' && section !== 'support') invalidateSupportThreadOpen();
  state.powerSection = section;
  render(false);
  if (section === 'team') loadTeamMetrics({ silent: true }).catch(() => {});
  else if (!state.powerLoadedSections.includes(section)) loadPowerOverview({ section }).catch(() => {});
  if (section === 'overview' && state.user?.role === 'developer' && state.systemStatus === null && !state.systemStatusLoading) {
    loadSystemStatus().catch(() => {});
  }
  const dashSection = { overview:'overview', users:'users', orders:'orders',
    accounting:'orders', exemptions:'orders' }[section];
  if (dashSection && !state.adminLoadedSections.includes(dashSection)) loadOrders().then(() => render(false)).catch(() => {});
  if (['accounting','exemptions'].includes(section) && state.powerAccounting === null) loadPowerAccounting().catch(() => {});
  if (section === 'support' && state.supportThreads === null) loadSupportThreads().catch(() => {});
  if (anchor) {
    setTimeout(() => {
      const target = document.getElementById(anchor);
      target?.scrollIntoView({ behavior:preferredScrollBehavior(), block:'start' });
      if (target?.matches?.('input,textarea,select')) target.focus({ preventScroll:true });
    }, 60);
  } else window.scrollTo({ top:0 });
  return true;
}
function captainFeeButtonsHtml(user) {
  if (!isCaptainUser(user)) return '';
  return `<span class="captain-fee-quick-actions">
    <button type="button" class="btn light small-btn" data-action="captain-fee-open" data-id="${esc(user.id)}" data-mode="current">رسوم الكابتن</button>
    <button type="button" class="btn light small-btn" data-action="captain-fee-open" data-id="${esc(user.id)}" data-mode="grant">إعفاء / خصم</button>
    <button type="button" class="btn light small-btn" data-action="captain-fee-open" data-id="${esc(user.id)}" data-mode="current">إلغاء إعفاء</button>
    ${canPowerSection('accounting') ? `<button type="button" class="btn light small-btn" data-action="captain-statement" data-id="${esc(user.id)}">كشف الحساب</button>` : ''}
  </span>`;
}
async function loadCaptainApplications({ force = false } = {}) {
  if (!PRIVILEGED_ROLES.includes(state.user?.role) || state.captainApplicationsLoading) return;
  if (!force && state.captainApplications !== null) return;
  const roleContext = currentRoleContext();
  state.captainApplicationsLoading = true;
  state.captainApplicationsError = '';
  if (state.view === 'captainApplications') render(false);
  try {
    // Dedicated server queue: pending captains oldest-first, each with
    // all of their own documents. Never the generic users/documents
    // pages, which hid older applicants and their documents.
    const data = await api('/api/admin/dashboard?section=captain-applications&limit=30');
    if (!isCurrentRoleContext(roleContext)) return;
    state.captainApplications = asArray(data.captainApplications);
    state.captainApplicationsPagination = data.pagination?.captainApplications || null;
  } catch (error) {
    if (isCurrentRoleContext(roleContext)) {
      state.captainApplicationsError = friendlyErrorMessage(error, 'مش قادرين نجيب طلبات التوظيف دلوقتي.');
    }
  } finally {
    if (isCurrentRoleContext(roleContext)) {
      state.captainApplicationsLoading = false;
      if (state.view === 'captainApplications') render(false);
    }
  }
}

function staffDocSearch(field) {
  state.captainApplicationsSearch = field.value;
  const cursor = field.selectionStart;
  render(false);
  const next = document.getElementById('captain-applications-search');
  if (next) { next.focus(); try { next.setSelectionRange(cursor, cursor); } catch { /* search */ } }
}
async function staffDocDelete(button) {
  if (!confirm('تحذف مستند الكابتن ده؟ هيتسجل مين حذفه، وهيحتاج يترفع تاني قبل التفعيل.')) return;
  await api(`/api/admin/users/${encodeURIComponent(button.dataset.user)}/documents/${encodeURIComponent(button.dataset.id)}`, { method: 'DELETE' });
  state.captainApplications = null;
  await refresh('اتحذف المستند');
}
async function staffDocUpload(form, data) {
  const file = form.querySelector('[name="documentFile"]')?.files?.[0];
  if (!file) throw new Error('اختر صورة المستند الأول.');
  if (file.size > 2000000) throw new Error('صورة المستند أكبر من 2 ميجا. اختار صورة أصغر.');
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader(); reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('معرفناش نقرا الصورة؛ اختارها تاني.')); reader.readAsDataURL(file);
  });
  await api(`/api/admin/users/${encodeURIComponent(form.dataset.user)}/documents`, { method: 'POST',
    body: { documentType: data.documentType, dataUrl, fileName: file.name, profilePhotoVisibility: data.profilePhotoVisibility } });
  state.captainApplications = null;
  await refresh('اترفع المستند وبقى قيد المراجعة');
}
function adminView() {
  if (!state.user) return authView();
  const allowed = POWER_SECTIONS.filter(([key]) => canPowerSection(key));
  if (!allowed.length) return '<div class="empty-card"><b>الإدارة مش متاحة للحساب ده</b><small>لو ده غلط، كلّم خدمة العملاء.</small><button type="button" class="btn light small-btn" data-view="support">خدمة العملاء</button></div>';
  const section = effectivePowerSection();
  const content = {
    overview: powerOverviewHtml,
    users: powerUsersHtml,
    orders: powerOrderActionsHtml,
    capabilities: powerCapabilitiesHtml,
    accounting: powerAccountingHtml,
    support: () => supportInboxHtml(true),
    exemptions: powerExemptionsHtml,
    team: teamMetricsHtml,
  }[section]();
  return `<div class="power-workspace" data-power-section="${section}">
    <section class="page-title"><small>${esc(ROLE_LABELS[state.user.role] || 'الإدارة')}</small><h1>أهلًا ${esc(state.user.name)}</h1></section>
    ${adminActionSearchHtml()}
    <button type="button" class="btn light wide" data-view="captainApplications">طلبات توظيف كابتن — تفعيل واعتماد</button>
    <div class="power-tabs-wrap"><small class="power-tabs-hint" aria-hidden="true">مرّر يمين وشمال عشان تشوف كل الأقسام</small>
    <nav class="power-tabs" aria-label="أقسام الإدارة">${allowed.map(([key, label, sectionIcon]) => `<button type="button" data-action="power-section" data-section="${key}" class="${section === key ? 'active' : ''}" aria-pressed="${section === key}"${section === key ? ' aria-current="page"' : ''}>${icon(sectionIcon)}<span>${label}</span></button>`).join('')}</nav></div>
    ${adminErrorHtml()}
    ${state.powerError ? `<div class="notice-card compact" role="alert"><b>في بيانات ما اتحدثتش</b><p>${esc(state.powerError)}</p><button type="button" class="btn light small-btn" data-action="power-refresh">حاول تاني</button></div>` : ''}
    ${state.powerLoading && state.powerOverview === null && section !== 'support' ? skeletonCards(3, 'بنحمّل بيانات الإدارة') : ''}
    ${content}
  </div>`;
}

function captainApplicationsView() {
  if (!state.user) return authView();
  if (!PRIVILEGED_ROLES.includes(state.user.role)) {
    return '<div class="empty-card"><b>الشاشة دي لفريق انجوبيا بس</b><small>طلبات توظيف الكباتن فيها بيانات ومستندات خاصة.</small><button type="button" class="btn light" data-view="home">رجوع للرئيسية</button></div>';
  }
  const searchQuery = String(state.captainApplicationsSearch || '').trim().toLowerCase();
  const applicants = asArray(state.captainApplications).filter((u) => !searchQuery
    || [u.name, u.phone, u.vehiclePlate].join(' ').toLowerCase().includes(searchQuery));
  const loaded = state.captainApplications !== null;
  const canReviewVerification = hasAnyCapability(['verification.review']);
  const canViewDocuments = hasAnyCapability(['documents.view']);
  const canReviewDocuments = hasAnyCapability(['documents.review']);
  const canUploadDocuments = hasAnyCapability(['documents.upload']);
  const applicantCard = (u) => {
    const ownDocs = asArray(u.documents);
    const missingTypes = new Set(asArray(u.missingDocuments));
    const missing = CAPTAIN_REQUIRED_DOCUMENTS.filter(([type]) => missingTypes.has(type));
    const isSelf = String(u.id) === String(state.user.id);
    const vehicle = OFFER_VEHICLE_LABELS[u.vehicleType] || '';
    return `<article class="form-card applicant-card">
      <div class="applicant-head"><div><h2>${esc(u.name || 'متقدم')}</h2>
        <small>${u.gender === 'female' ? 'ست' : u.gender === 'male' ? 'راجل' : 'النوع مش مسجل'}${vehicle ? ` · ${esc(vehicle)}` : ''}${u.vehiclePlate ? ` · لوحة ${esc(u.vehiclePlate)}` : ''}</small>
        <small>الهاتف: <span dir="ltr">${esc(u.phone || '—')}</span> · حالة الحساب: ${esc(powerUserStatusLabel(u))} · التحقق: ${esc(verificationLabel(u.verificationStatus))}</small>
        ${u.createdAt || u.created_at ? `<small>قدم الطلب: ${esc(formatDateTime(u.createdAt || u.created_at))}</small>` : ''}
        ${u.verificationDocumentReference ? `<small>رقم مستند مكتوب: ${esc(u.verificationDocumentReference)}</small>` : ''}
        ${u.verificationNote ? `<small>آخر ملاحظة: ${esc(u.verificationNote)}</small>` : ''}
      </div><span class="badge warn">مستني المراجعة</span></div>
      <h3>مستنداته</h3>
      ${ownDocs.length ? ownDocs.map((doc) => `<div class="admin-line applicant-document">
          <span><b>${esc(captainDocumentTypeLabel(doc.documentType))} · ${esc(documentStatusLabel(doc.status))}</b>
          <small>${esc(doc.fileName || 'صورة')}${doc.sizeBytes ? ` · ${Math.ceil(Number(doc.sizeBytes) / 1024)} كيلوبايت` : ''}${doc.expiresAt ? ` · ينتهي ${esc(String(doc.expiresAt).slice(0, 10))}` : ''}</small>
          ${doc.submissionSource === 'staff' ? '<small>رفعه فريق انجوبيا من لوحته</small>' : ''}
          ${doc.reviewNote ? `<small>ملاحظة المراجعة: ${esc(doc.reviewNote)}</small>` : ''}
          ${doc.imageDestroyedAt ? '<small>الصورة اتلفت، والسجل الوصفي بس هو اللي باقي.</small>' : ''}</span>
          ${canViewDocuments && !doc.imageDestroyedAt ? `<span class="actions"><button type="button" class="btn light small-btn" data-action="admin-view-document" data-id="${esc(doc.id)}">عرض الصورة</button></span>` : ''}
          ${canUploadDocuments && !isSelf ? `<span class="actions"><button type="button" class="btn danger small-btn" data-action="admin-delete-captain-document" data-user="${esc(u.id)}" data-id="${esc(doc.id)}">احذف المستند</button></span>` : ''}
          ${canReviewDocuments && doc.status === 'pending' ? `<form class="admin-document-review-form inline-form" data-id="${esc(doc.id)}">
            <div><label for="applicant-document-status-${esc(doc.id)}">قرار المستند</label><select id="applicant-document-status-${esc(doc.id)}" name="status"><option value="approved">قبول</option><option value="rejected">رفض</option></select></div>
            <div><label for="applicant-document-note-${esc(doc.id)}">ملاحظة</label><input id="applicant-document-note-${esc(doc.id)}" name="note" placeholder="إلزامية عند الرفض"></div>
            <div><label for="applicant-document-expires-${esc(doc.id)}">ينتهي إمتى؟ (عند القبول)</label><input id="applicant-document-expires-${esc(doc.id)}" name="expiresAt" type="date"></div>
            <button class="btn light small-btn">حفظ القرار</button>
          </form>` : ''}
          ${canViewDocuments && String(state.adminDocumentPreview?.id || '') === String(doc.id) && safeImageDataUrl(state.adminDocumentPreview?.dataUrl)
            ? `<figure class="admin-document-preview"><img src="${esc(safeImageDataUrl(state.adminDocumentPreview.dataUrl))}" alt="صورة ${esc(captainDocumentTypeLabel(doc.documentType))}" loading="lazy" decoding="async"><figcaption>${esc(captainDocumentTypeLabel(doc.documentType))} · ${esc(documentStatusLabel(doc.status))}</figcaption></figure>` : ''}
        </div>`).join('')
        : u.documentsHidden ? '<p class="one-line">صور المستندات مش متاحة لصلاحيات حسابك، وحالة كل مستند مطلوب باينة تحت.</p>'
        : '<p class="one-line">لسه ما رفعش صور مستندات.</p>'}
      ${canUploadDocuments && !isSelf ? `<form class="doc-up-form form-card" data-user="${esc(u.id)}">
        <h3>ارفع مستنداته من عندك</h3>
        <p class="one-line">ارفع صوره هنا خانة خانة، مهما بعتها بأي طريقة. التفعيل بعد قبول كل المطلوب.</p>
        <label>المستند<select name="documentType">${[...CAPTAIN_REQUIRED_DOCUMENTS, ...CAPTAIN_OPTIONAL_DOCUMENTS].map(([type,label]) => `<option value="${type}">${esc(label)}</option>`).join('')}</select></label>
        <label>الصورة<input type="file" name="documentFile" accept="image/jpeg,image/png,image/webp" required></label>
        <label>الصورة الشخصية لو اخترتها<select name="profilePhotoVisibility"><option value="hidden">مخفية</option><option value="public">عامة</option></select></label>
        <button class="btn small-btn">ارفع المستند</button>
      </form>` : ''}
      ${missing.length ? `<p class="one-line">لسه مش مقبول من المطلوب: ${missing.map(([type, label]) => `${esc(label)} (${esc(u.documentStatuses?.[type] === 'approved' || !u.documentStatuses?.[type] ? 'مش مرفوع' : documentStatusLabel(u.documentStatuses[type]))})`).join('، ')}. زر قبول وتعيين هيفتح بعد قبولها كلها.</p>`
        : '<p class="one-line">كل المستندات المطلوبة مقبولة، وتقدر تدوس قبول وتعيين.</p>'}
      <div class="actions wrap-actions applicant-actions">
        ${isSelf ? '<p class="one-line">ده حسابك، والقرار لازم ييجي من مدير أو مطور تاني.</p>'
          : canReviewVerification ? `<button type="button" class="btn small-btn" data-action="admin-verify" data-user="${esc(u.id)}" data-name="${esc(u.name || '')}" ${u.documentsComplete ? '' : 'disabled aria-disabled="true" title="بعد قبول المستندات"'}>قبول وتعيين</button>
        <button type="button" class="btn light small-btn" data-action="admin-request-verification-changes" data-user="${esc(u.id)}">اطلب مستندات / تعديل</button>
        <button type="button" class="btn danger small-btn" data-action="admin-reject-verification" data-user="${esc(u.id)}">ارفض التحقق</button>`
          : '<p class="one-line">قرار القبول والرفض مش متاح لصلاحيات حسابك.</p>'}
        ${!PRIVILEGED_ROLES.includes(u.baseRole) && !asArray(u.grantedRoles).some((role) => PRIVILEGED_ROLES.includes(role))
          ? `<button type="button" class="btn ${u.status === 'active' ? 'danger' : 'light'} small-btn" data-action="${u.status === 'active' ? 'admin-suspend' : 'admin-activate'}" data-user="${esc(u.id)}">${u.status === 'active' ? 'إيقاف الحساب' : 'تفعيل الحساب'}</button>` : ''}
        <button type="button" class="btn light small-btn" data-action="captain-profile-open" data-id="${esc(u.id)}">شوف ملفه العام</button>
      </div>
    </article>`;
  };
  return `<section class="page-title orders-title"><div><h1>طلبات توظيف كابتن${helpBtn('طلبات توظيف كابتن')}</h1>
      <small>${loaded ? `${applicants.length} طلب مستني المراجعة، الأقدم الأول${state.captainApplicationsPagination?.hasMore ? '، وفي طلبات تانية تحت' : ''}` : 'بنجهزها…'}</small></div>
      <button type="button" class="btn light refresh-btn ${state.captainApplicationsLoading ? 'is-refreshing' : ''}" data-action="captain-applications-retry" ${state.captainApplicationsLoading ? 'disabled aria-busy="true"' : ''}>${icon('refresh')}<span>${state.captainApplicationsLoading ? 'بنحدّث…' : 'تحديث'}</span></button>
    </section>
    <label class="field"><span>دور على كابتن</span><input type="search" id="captain-applications-search" value="${esc(state.captainApplicationsSearch || '')}" placeholder="الاسم أو رقم الهاتف أو اللوحة"></label>
    ${state.captainApplicationsError ? `<div class="notice-card compact" role="alert"><b>ما اتحدّثتش، حاول تاني</b><button type="button" class="btn light small-btn" data-action="captain-applications-retry">حاول تاني</button></div>` : ''}
    ${!loaded && state.captainApplicationsLoading ? skeletonCards(3, 'بنحمّل طلبات توظيف الكباتن')
      : applicants.length ? applicants.map(applicantCard).join('')
      : loaded ? emptyState('user', 'مفيش طلبات مستنية', 'طلب الكابتن الجديد هيظهر هنا.')
      : ''}
    ${loadMoreButton('captain-applications', Boolean(state.captainApplicationsPagination?.hasMore), 'عرض طلبات توظيف تانية')}`;
}

// __LAZY_STAFF_END__
function providerStatusCards(providers = {}) {
  const card = (iconName, title, available, configured, detail) => {
    const stateLabel = available ? 'متاحة للاستخدام' : configured ? 'الإعداد موجود، التشغيل غير متاح' : 'غير مفعّلة';
    const stateClass = available ? 'is-ready' : configured ? 'is-partial' : 'is-off';
    return `<article class="provider-status-card ${stateClass}">${icon(iconName)}<span><b>${title}</b><small>${stateLabel}</small><small>${detail}</small></span></article>`;
  };
  const payment = providers.payment || {};
  const phone = providers.phoneVerification || {};
  const push = providers.push || {};
  return `<div class="provider-status-grid" aria-label="حالة الخدمات الخارجية">
    ${card('wallet', 'الدفع الإلكتروني', payment.checkoutAvailable, payment.credentialsConfigured, payment.checkoutAvailable ? 'إنشاء عملية الدفع متاح.' : 'لا يُنشأ دفع إلكتروني من هذه الحالة وحدها.')}
    ${card('shield', 'تحقق الهاتف', phone.sendAvailable, phone.credentialsConfigured, phone.sendAvailable ? 'إرسال رسالة التحقق متاح.' : 'إرسال رسالة التحقق غير متاح حاليًا.')}
    ${card('bell', 'إشعارات الجهاز', push.deliveryAvailable, push.credentialsConfigured, push.deliveryAvailable ? 'إرسال إشعارات الجهاز مهيأ.' : 'الإشعارات داخل انجوبيا فقط حاليًا.')}
  </div>
  <details class="provider-tech-details"><summary>التفاصيل التقنية</summary><pre class="tech-status">${esc(JSON.stringify(providers, null, 2))}</pre></details>`;
}
// __LAZY_ADMIN_START__
function legacyAdminView() {
  if (!PRIVILEGED_ROLES.includes(state.user?.role) || !state.admin) return '<div class="empty-card"><b>الإدارة مش متاحة للحساب ده</b></div>';
  const d = { users: [], orders: [], complaints: [], fraudFlags: [], pointPurchases: [],
    captainDocuments: [], trustIncidents: [], safetyViolations: [], feeTiers: [], coupons: [],
    ledger: [], audit: [], providerEvents: [], phoneVerificationChallenges: [],
    notificationDeliveries: [], stats: {}, ...state.admin };
  const loaded = (section) => state.adminLoadedSections.includes(section);
  const more = (section, label) => loadMoreButton(`admin-list:${section}`,
    Boolean(d.pagination?.[ADMIN_LIST_SECTION_KEYS[section]]?.hasMore), label);
  const isAdmin = state.user.role === 'admin';
  const isSupport = state.user.role === 'support';
  const isDeveloper = state.user.role === 'developer';
  const canViewDocuments = !isSupport && hasAnyCapability(['documents.view']);
  const canReviewDocuments = !isSupport && hasAnyCapability(['documents.review']);
  const canManageFeeTiers = !isSupport && hasAnyCapability(['fees.tiers']);
  const canManagePointPurchases = !isSupport && hasAnyCapability(['points.manage']);
  const canManageTrust = hasAnyCapability(['trust.manage']);
  // This board ships as a lazy chunk whose factory only receives the
  // deps listed in the build; these four helpers are not among them, so
  // keep local copies here instead of reaching for core scope (which
  // does not exist inside the chunk and would throw in production).
  const LAZY_TERM_HELP = { 'تقارير وتصدير': 'تنزيل ملخصات أرقام لمراجعتها بره الموقع.', 'شرائح رسوم المنصة': 'رسوم الكابتن حسب الأجرة: لحد 49 صفر، 50–100 عشرة، 101–200 خمسة عشر.', 'الشكاوى والاحتيال': 'بلاغات العملاء وحسابات مشكوك فيها للمراجعة البشرية.', 'مستندات تحقق الكباتن': 'بطاقة ورخص الكباتن لمراجعتها وقبولهم.', 'وقائع الثقة': 'حوادث مثبتة أثرت على ثقة حساب.', 'مخالفات سلامة وصلني': 'محاولات كسر قاعدة الراكب والكابتن في الموتوسيكل.', 'حالة الخدمات': 'هل الإشعارات والدفع والرسائل شغالة.', 'سجل المال': 'قائمة بكل حركة فلوس: مين، كام، وليه.', 'سجل التدقيق': 'قائمة بكل إجراء إداري: مين عمل إيه وإمتى.' };
  const helpBtn = (term) => ` <button type="button" class="help-btn" data-action="term-help" data-term="${esc(term)}" data-help="${esc(LAZY_TERM_HELP[term] || '')}" aria-label="يعني إيه ${esc(term)}؟">؟</button>`;
  const feeTierAbove200 = (tiers = state.config?.feeTiers || []) => (Array.isArray(tiers) ? tiers : [])
    .find((tier) => Number(tier.minFare) <= 201
      && (tier.maxFare === null || tier.maxFare === undefined || Number(tier.maxFare) > 200)) || null;
  const pointPurchaseStatusLabel = (status) => ({ pending: 'مستني التأكيد', confirmed: 'مؤكد', rejected: 'مرفوض', disputed: 'في نزاع', refunded: 'اتسترد', expired: 'انتهى' }[status] || 'بنتأكد من الحالة');
  const trustRestrictionLabel = (restriction) => ({ monitoring: 'متابعة فقط', limited_value: 'حد لقيمة المشتريات', orders_paused: 'إيقاف طلبات مؤقت' }[restriction] || 'قيد متابعة');
  return `<section class="page-title"><h1>${ROLE_LABELS[state.user.role]}</h1></section>
    ${!isAdmin ? '' : `<section class="form-card"><h2>تقارير وتصدير${helpBtn('تقارير وتصدير')}</h2><div class="actions wrap-actions">
      ${[['orders','الطلبات'],['users','المستخدمين'],['ledger','سجل المال'],['complaints','الشكاوى']].map(([dataset,label]) => `<button class="btn light small-btn" data-action="admin-export" data-dataset="${dataset}">تنزيل ${label} CSV</button>`).join('')}
    </div></section>`}
    ${!loaded('users') ? '' : `<section class="form-card"><h2>المستخدمين</h2><div class="table-scroll"><table>
      <thead><tr><th>الاسم</th><th>الدور</th><th>النوع</th><th>الهاتف</th><th>الحالة</th><th>إجراء</th></tr></thead><tbody>
      ${(d.users || []).map((u) => `<tr><td data-label="الاسم">${esc(u.name)}</td><td data-label="الدور">${esc(ROLE_LABELS[u.role] || 'حساب')}${u.multiRoleEnabled ? `<small>أساسي: ${esc(ROLE_LABELS[u.baseRole] || 'حساب')}</small>` : ''}</td><td data-label="النوع">${u.gender === 'female' ? 'أنثى' : u.gender === 'male' ? 'ذكر' : 'غير مسجل'}</td><td data-label="الهاتف"><span dir="ltr">${esc(u.phone || '—')}</span></td><td data-label="الحالة">${esc(powerUserStatusLabel(u))} / ${esc(verificationLabel(u.verificationStatus))}${u.verificationDocumentReference ? `<small>مستند: ${esc(u.verificationDocumentReference)}</small>` : ''}${u.verificationNote ? `<small>${esc(u.verificationNote)}</small>` : ''}${u.orderSuspension ? `<small>إيقاف طلبات حتى ${esc(u.orderSuspension.until)} — ${esc(u.orderSuspension.reason || '')}</small>` : ''}${u.trust ? `<small>الثقة: ${u.trust.score === null ? 'جديد' : `${u.trust.score}/100`} · ${esc(u.trust.label)}${u.trust.probation?.active ? ` · متابعة حتى ${esc(u.trust.probation.until)} (${esc(trustRestrictionLabel(u.trust.probation.restriction))})` : ''}</small>` : ''}</td><td data-label="إجراء">
        ${(isAdmin || isDeveloper) && (u.role === 'captain' || u.grantedRoles?.includes('captain')) && u.verificationStatus === 'pending' ? `<span class="actions"><button class="btn light small-btn" data-action="admin-verify" data-user="${esc(u.id)}" data-name="${esc(u.name || '')}">قبول وتعيين</button><button class="btn light small-btn" data-action="admin-request-verification-changes" data-user="${esc(u.id)}">اطلب تعديل</button><button class="btn danger small-btn" data-action="admin-reject-verification" data-user="${esc(u.id)}">ارفض التحقق</button></span>` : ''}
        ${isAdmin && u.orderSuspension ? `<button class="btn light small-btn" data-action="admin-lift-order-suspension" data-user="${esc(u.id)}">رفع إيقاف الطلبات</button>` : ''}
        ${isAdmin && u.trust?.probation?.active ? `<button class="btn light small-btn" data-action="admin-lift-trust-probation" data-user="${esc(u.id)}">رفع متابعة الثقة</button>` : ''}
        ${(isAdmin || isDeveloper) && !PRIVILEGED_ROLES.includes(u.baseRole) && !u.grantedRoles?.some((role) => PRIVILEGED_ROLES.includes(role)) ? `<button class="btn ${u.status === 'active' ? 'danger' : 'light'} small-btn" data-action="${u.status === 'active' ? 'admin-suspend' : 'admin-activate'}" data-user="${esc(u.id)}">${u.status === 'active' ? 'إيقاف' : 'تفعيل'}</button>` : ''}
      </td></tr>`).join('')}</tbody></table></div>
      ${loadMoreButton('admin-users', Boolean(d.pagination?.users?.hasMore), 'عرض مستخدمين أكتر')}</section>`}
    ${!canManageFeeTiers || !loaded('fee-tiers') ? '' : `<section class="form-card" id="admin-fee-tiers"><h2>شرائح رسوم المنصة${helpBtn('شرائح رسوم المنصة')}</h2>
      <p class="one-line">${feeTierAbove200(d.feeTiers || state.config?.feeTiers) ? 'أجرة 201 ج مغطاة بشريحة رسوم مفعّلة.' : '<b>أجرة 201 ج مش مغطاة بشريحة رسوم.</b> الأجرة فوق 200 مش هتتقبل إلا لو زودت شريحة بتغطيها هنا بسبب واضح. عشان تغطي كل اللي فوق 200 ابدأ الشريحة من 200.01 مش 201، وإلا أجرة 200.50 هتفضل مرفوضة.'}</p>
      <p class="one-line">الشريحة الجديدة تطبق على الطلبات اللي هتتقبل بعدها بس؛ الطلب المقبول رسمه ثابت. كل إضافة أو تعطيل له سبب وبيتسجل.</p>
      ${(d.feeTiers || []).map((t) => `<div class="fee-line"><span>${t.minFare}–${t.maxFare ?? 'أكتر'} ج</span><span class="actions"><b>${egp(t.fee)}</b><button class="btn danger small-btn" data-action="admin-deactivate-fee-tier" data-id="${esc(t.id)}" data-min-fare="${esc(t.minFare)}" data-max-fare="${esc(t.maxFare ?? '')}" data-fee="${esc(t.fee)}">تعطيل</button></span></div>`).join('')}
      <form id="fee-tier-form" class="admin-form">
        <div><label for="fee-tier-min-fare">من أجرة</label><input id="fee-tier-min-fare" name="minFare" type="number" min="30" step="0.01" required placeholder="200.01"></div>
        <div><label for="fee-tier-max-fare">لأجرة</label><input id="fee-tier-max-fare" name="maxFare" type="number" placeholder="فاضي = أكتر"></div>
        <div><label for="fee-tier-fee">الرسوم</label><input id="fee-tier-fee" name="fee" type="number" min="0" required></div>
        <div><label for="fee-tier-reason">سبب الشريحة</label><input id="fee-tier-reason" name="reason" maxlength="300" required placeholder="سبب واضح يظهر في السجل"></div>
        <button class="btn">زوّد شريحة</button></form>${more('fee-tiers', 'عرض شرائح أكتر')}</section>`}
    ${loaded('coupons') ? `${adminCouponsCard(d, isAdmin || isDeveloper)}${more('coupons', 'عرض كوبونات أكتر')}` : ''}
    ${isSupport || !loaded('purchases') ? '' : `<section class="form-card"><h2>شراء النقاط</h2>
      ${d.pointPurchases.length ? d.pointPurchases.map((p) => `<div class="admin-line"><span>${p.points} نقطة · ${egp(p.amount)} · ${esc(pointPurchaseStatusLabel(p.status))}${Number(p.held_points || 0) ? ` · معلقة ${esc(p.held_points)}` : ''}${Number(p.clawed_points || 0) ? ` · مخصومة ${esc(p.clawed_points)}` : ''}</span>
        ${canManagePointPurchases && ['pending','disputed'].includes(p.status) && !p.confirmed_at ? `<span class="actions"><button class="btn small-btn" data-action="admin-confirm-purchase" data-id="${esc(p.id)}" data-points="${esc(p.points)}" data-amount="${esc(p.amount)}" data-reference="${esc(p.payment_reference || '')}">أكّد</button>
        <button class="btn danger small-btn" data-action="admin-reject-purchase" data-id="${esc(p.id)}" data-points="${esc(p.points)}" data-amount="${esc(p.amount)}">ارفض</button>
        ${p.status === 'pending' ? `<button class="btn light small-btn" data-action="admin-dispute-purchase" data-id="${esc(p.id)}" data-points="${esc(p.points)}" data-amount="${esc(p.amount)}">نزاع</button>` : ''}</span>` : ''}
        ${canManagePointPurchases && ['confirmed','disputed'].includes(p.status) && p.confirmed_at ? `<span class="actions"><button class="btn danger small-btn" data-action="admin-refund-purchase" data-id="${esc(p.id)}" data-points="${esc(p.points)}" data-amount="${esc(p.amount)}">استرداد</button>
        ${p.status === 'confirmed' ? `<button class="btn light small-btn" data-action="admin-dispute-purchase" data-id="${esc(p.id)}" data-points="${esc(p.points)}" data-amount="${esc(p.amount)}">نزاع</button>` : ''}
        ${p.status === 'disputed' ? `<button class="btn light small-btn" data-action="admin-resolve-purchase" data-id="${esc(p.id)}" data-points="${esc(p.points)}" data-amount="${esc(p.amount)}">رجّع مؤكد</button>` : ''}</span>` : ''}</div>`).join('') : '<p class="one-line">مفيش طلبات شراء. طلبات شراء النقاط الجديدة هتظهر هنا للمراجعة.</p>'}${more('purchases', 'عرض عمليات شراء أكتر')}</section>`}
    ${!loaded('complaints') && !loaded('fraud') ? '' : `<section class="form-card"><h2>الشكاوى والاحتيال${helpBtn('الشكاوى والاحتيال')}</h2>
      ${!loaded('complaints') ? '' : d.complaints.map((c) => `<div class="admin-line"><span><b>${esc(trustIncidentTypeLabel(c.category))}</b> — ${esc(c.details)}<small>${esc(complaintStatusLabel(c.status))} · ${esc(complaintSlaLabel(c))}${c.firstResponseAt ? ` · أول رد ${esc(formatDateTime(c.firstResponseAt))}` : ''}</small></span>
        ${c.resolution_note ? `<small>قرار الإدارة: ${esc(c.resolution_note)}${c.resolution_outcome ? ` · ${c.resolution_outcome === 'cancel' ? 'إلغاء الطلب' : 'استكمال الطلب'}` : ''}</small>` : ''}
        ${['proven','rejected','resolved'].includes(c.status) || (c.status === 'reviewing' && !canManageTrust) ? '' : `<form class="complaint-status-form inline-form" data-id="${esc(c.id)}"><div><label for="complaint-status-${esc(c.id)}">حالة الشكوى</label><select id="complaint-status-${esc(c.id)}" name="status">
        ${c.status === 'open' ? '<option value="reviewing">مراجعة</option>' : ''}${canManageTrust ? '<option value="proven">مثبتة</option><option value="rejected">مرفوضة</option><option value="resolved">اتحلت</option>' : ''}</select></div>
        ${canManageTrust && c.category === 'dispute' ? '<div><label for="complaint-outcome-${esc(c.id)}">نتيجة النزاع عند القرار النهائي</label><select id="complaint-outcome-${esc(c.id)}" name="outcome"><option value="">اختر نتيجة النزاع</option><option value="resume">استكمال الطلب</option><option value="cancel">إلغاء الطلب</option></select></div>' : ''}
        <div><label for="complaint-note-${esc(c.id)}">ملخص القرار</label><input id="complaint-note-${esc(c.id)}" name="note" maxlength="1000" placeholder="اكتب القرار باختصار"></div>
        <button class="btn light small-btn">حفظ</button></form>`}</div>`).join('') || '<p class="one-line">مفيش شكاوى. الشكاوى الجديدة هتظهر هنا للمراجعة.</p>'}
      ${more('complaints', 'عرض شكاوى أكتر')}
      ${!loaded('fraud') ? '' : d.fraudFlags.map((f) => `<div class="notice-card compact"><b>تنبيه احتيال</b><p>${esc(f.reason)} · خطورة ${esc(trustSeverityLabel(f.severity))} · ${f.status === 'open' ? 'لسه للمراجعة' : f.status === 'dismissed' ? 'اتستبعد بعد مراجعة' : 'اتأكد بعد مراجعة'}</p>
        ${f.status === 'open' && canManageTrust ? `<form class="fraud-review-form inline-form" data-id="${esc(f.id)}">
          <div><label for="fraud-decision-${esc(f.id)}">قرار المراجعة</label><select id="fraud-decision-${esc(f.id)}" name="decision"><option value="dismissed">استبعاد التنبيه</option><option value="confirmed">تأكيد التنبيه</option></select></div>
          <div><label for="fraud-reason-${esc(f.id)}">سبب القرار</label><input id="fraud-reason-${esc(f.id)}" name="reason" maxlength="500" required placeholder="سبب واضح يتسجل"></div>
          <button class="btn small-btn">سجّل القرار</button>
          <p class="one-line">القرار بيسجل المراجعة بس، ومش بيحظر ولا بيخصم ثقة لوحده.</p></form>` : ''}</div>`).join('')}
      ${more('fraud', 'عرض تنبيهات أكتر')}
    </section>`}
    ${isSupport || !loaded('documents') ? '' : `<section class="form-card"><h2>مستندات تحقق الكباتن${helpBtn('مستندات تحقق الكباتن')}</h2>
      <p class="one-line">الصورة لا تظهر إلا عند طلب عرضها بصلاحية عرض المستندات، والقرار بصلاحية مراجعة منفصلة، وكل عرض أو قرار بيتسجل في التدقيق. صورة المستند المستبدل أو المنتهي بتتلف ويبقى سجلها الوصفي بس. الرفض لازم له سبب يصل للكابتن.</p>
      ${(d.captainDocuments || []).map((doc) => `<div class="admin-line"><span><b>${esc(captainDocumentTypeLabel(doc.documentType))} · ${esc(documentStatusLabel(doc.status))}</b><small>الكابتن ${esc(doc.captainId)} · ${esc(doc.fileName || 'صورة')} · ${Math.ceil((doc.sizeBytes || 0) / 1024)} كيلوبايت</small>${doc.reviewNote ? `<small>ملاحظة المراجعة: ${esc(doc.reviewNote)}</small>` : ''}${doc.imageDestroyedAt ? `<small>الصورة اتلفت بعد ${doc.imageDestroyedReason === 'expired' ? 'انتهاء المستند' : 'استبدال المستند'}، والسجل الوصفي بس هو اللي باقي.</small>` : ''}</span>
        ${canViewDocuments && !doc.imageDestroyedAt ? `<span class="actions"><button type="button" class="btn light small-btn" data-action="admin-view-document" data-id="${esc(doc.id)}">عرض الصورة</button></span>` : ''}
        ${canReviewDocuments && doc.status === 'pending' ? `<form class="admin-document-review-form inline-form" data-id="${esc(doc.id)}">
          <div><label for="document-review-status-${esc(doc.id)}">قرار مراجعة المستند</label><select id="document-review-status-${esc(doc.id)}" name="status"><option value="approved">قبول</option><option value="rejected">رفض</option></select></div>
          <div><label for="document-review-note-${esc(doc.id)}">ملاحظة مراجعة المستند</label><input id="document-review-note-${esc(doc.id)}" name="note" placeholder="إلزامية عند الرفض"></div>
          <div><label for="document-review-expires-${esc(doc.id)}">تاريخ انتهاء المستند عند القبول</label><input id="document-review-expires-${esc(doc.id)}" name="expiresAt" type="date"></div>
          <button class="btn light small-btn">حفظ القرار</button>
        </form>` : ''}</div>`).join('') || '<p class="one-line">مفيش صور مستندات مرفوعة. مستندات الكباتن الجديدة هتظهر هنا للمراجعة.</p>'}
      ${canViewDocuments && safeImageDataUrl(state.adminDocumentPreview?.dataUrl) ? `<figure class="admin-document-preview"><img src="${esc(safeImageDataUrl(state.adminDocumentPreview.dataUrl))}" alt="صورة ${esc(captainDocumentTypeLabel(state.adminDocumentPreview.documentType))}" loading="lazy" decoding="async"><figcaption>${esc(captainDocumentTypeLabel(state.adminDocumentPreview.documentType))} · ${esc(documentStatusLabel(state.adminDocumentPreview.status))}</figcaption></figure>` : ''}
      ${more('documents', 'عرض مستندات أكتر')}</section>`}
    ${isSupport || !loaded('trust') ? '' : `<section class="form-card"><h2>وقائع الثقة${helpBtn('وقائع الثقة')}</h2>
      <p class="one-line">الشكوى وحدها لا تخفض الثقة. الإثبات بعد مراجعة الإدارة فقط، والخطير يوقف الطلبات مؤقتًا ويضع الحساب تحت المتابعة.</p>
      ${(d.trustIncidents || []).map((i) => `<div class="admin-line trust-incident"><span><b>${esc(trustIncidentTypeLabel(i.type))} · ${esc(trustSeverityLabel(i.severity))} · ${esc(trustStatusLabel(i.status))}</b> — ${esc(i.details)}<small>ضد ${esc(i.userId)}${i.reporterId ? ` · بلاغ ${esc(i.reporterId)}` : ''}${i.orderId ? ` · طلب ${esc(i.orderId)}` : ''}${i.probationUntil ? ` · متابعة حتى ${esc(i.probationUntil)} (${esc(trustRestrictionLabel(i.restriction))})` : ''}${i.reviewNote ? ` · قرار: ${esc(i.reviewNote)}` : ''}</small></span>
        ${canManageTrust && !['proven','rejected','resolved'].includes(i.status) ? `<form class="trust-incident-form inline-form" data-id="${esc(i.id)}">
          <div><label for="trust-decision-${esc(i.id)}">قرار الواقعة</label><select id="trust-decision-${esc(i.id)}" name="decision">${i.status === 'reported' ? '<option value="under_review">قيد المراجعة</option>' : ''}<option value="proven">مثبتة</option><option value="rejected">مرفوضة</option><option value="resolved">اتحلت</option></select></div>
          <div><label for="trust-type-${esc(i.id)}">نوع الواقعة</label><select id="trust-type-${esc(i.id)}" name="type">${['theft','fraud','safety','damage','delay','no_show','abuse','payment','quality','other'].map((t) => `<option value="${t}" ${i.type === t ? 'selected' : ''}>${trustIncidentTypeLabel(t)}</option>`).join('')}</select></div>
          <div><label for="trust-severity-${esc(i.id)}">خطورة الواقعة</label><select id="trust-severity-${esc(i.id)}" name="severity">${['minor','medium','serious'].map((sev) => `<option value="${sev}" ${i.severity === sev ? 'selected' : ''}>${trustSeverityLabel(sev)}</option>`).join('')}</select></div>
          <div><label for="trust-restriction-${esc(i.id)}">قيد المتابعة</label><select id="trust-restriction-${esc(i.id)}" name="restriction"><option value="">القيد الافتراضي</option><option value="monitoring">متابعة فقط</option><option value="limited_value">حد مشتريات 500 ج</option><option value="orders_paused">إيقاف طلبات مؤقت</option></select></div>
          <div><label for="trust-note-${esc(i.id)}">ملخص المراجعة</label><input id="trust-note-${esc(i.id)}" name="note" maxlength="1000" placeholder="إلزامي عند القرار النهائي"></div>
          <button class="btn light small-btn">حفظ القرار</button></form>` : ''}</div>`).join('') || '<p class="one-line">مفيش وقائع ثقة. الوقائع المبلغ عنها هتظهر هنا للمراجعة.</p>'}
      ${more('trust', 'عرض وقائع أكتر')}</section>`}
    ${isSupport || !loaded('safety') ? '' : `<section class="form-card"><h2>مخالفات سلامة وصلني${helpBtn('مخالفات سلامة وصلني')}</h2>
      ${(d.safetyViolations || []).map((v) => `<div class="notice-card compact"><b>${esc(v.reason)}</b><p>الكابتن ${esc(v.captain_id)} · إيقاف حتى ${esc(v.suspended_until)}</p></div>`).join('') || '<p class="one-line">مفيش مخالفات سلامة. أي مخالفة مسجلة هتظهر هنا.</p>'}
      ${more('safety', 'عرض مخالفات أكتر')}</section>`}
    ${!loaded('providers') && !loaded('provider-events') && !loaded('phone-challenges') && !loaded('notification-deliveries') ? '' : `<section class="form-card"><h2>حالة الخدمات${helpBtn('حالة الخدمات')}</h2>
      ${providerStatusCards(d.providers || {})}
      <p class="one-line">أحداث مزودين: ${(d.providerEvents || []).length} · تحديات هاتف: ${(d.phoneVerificationChallenges || []).length} · تسليم إشعارات: ${(d.notificationDeliveries || []).length}. لا تظهر قيم الأسرار هنا.</p>
      ${(d.notificationDeliveries || []).filter((row) => row.status === 'failed' && row.channel === 'fcm').map((row) => `<div class="admin-line"><span><b>إشعار فشل إرساله</b> — محاولات ${esc(row.attempts ?? 0)}<small>${esc(formatDateTime(row.updated_at || row.created_at))}</small></span>${hasAnyCapability(['notifications.manage']) ? `<button type="button" class="btn light small-btn" data-action="notification-delivery-retry" data-id="${esc(row.id)}">إعادة إرسال</button>` : ''}</div>`).join('')}
      ${more('provider-events', 'عرض أحداث مزودين أكتر')}${more('phone-challenges', 'عرض تحديات هاتف أكتر')}${more('notification-deliveries', 'عرض تسليمات إشعارات أكتر')}
    </section>`}
    ${isDeveloper || !loaded('ledger') ? '' : `<section class="form-card"><h2>سجل المال${helpBtn('سجل المال')}</h2><div class="table-scroll"><table>
      <thead><tr><th>النوع</th><th>المبلغ</th><th>المرجع</th></tr></thead><tbody>
      ${(d.ledger || []).map((row) => `<tr><td data-label="النوع">${esc(ledgerTypeLabel(row.type))}</td><td data-label="المبلغ">${egp(row.amount)}</td><td data-label="المرجع">${esc(row.reference)}</td></tr>`).join('') || '<tr><td colspan="3">مفيش حركات لسه. حركات المال هتظهر هنا أول ما تتسجل.</td></tr>'}
      </tbody></table></div>${more('ledger', 'عرض حركات مال أكتر')}</section>`}
    ${!loaded('audit') ? '' : `<section class="form-card"><h2>سجل التدقيق${helpBtn('سجل التدقيق')}</h2><div class="table-scroll"><table>
      <thead><tr><th>الوقت</th><th>الكيان</th><th>الإجراء</th></tr></thead><tbody>
      ${(d.audit || []).map((a) => `<tr><td data-label="الوقت">${esc(a.created_at)}</td><td data-label="الكيان">${esc(a.entity)}</td><td data-label="الإجراء">${esc(a.action)}</td></tr>`).join('')}
      </tbody></table></div>${more('audit', 'عرض تدقيق أكتر')}</section>`}`;
}
// __LAZY_ADMIN_END__
// __LAZY_LEGAL_START__
const LEGAL_DOCUMENT_FALLBACK = {
  privacy: { version: '2026-12-31.1', updatedAt: '2026-12-31' },
  customerTerms: { version: '2027-01-02.1', updatedAt: '2027-01-02' },
  captainGuide: { version: '2027-01-02.3', updatedAt: '2027-01-02' },
};
function legalShell(title, body, updated = '30 ديسمبر 2026') {
  const current = (view) => state.view === view ? ' aria-current="page"' : '';
  // The lazy legal chunk receives only `state`, so this line must not
  // reach core helpers (esc/formatDateOnly): sanitize inline instead.
  const meta = state.config?.legalDocuments?.[state.view] || LEGAL_DOCUMENT_FALLBACK[state.view];
  const metaLine = meta?.version
    ? `نسخة <span dir="ltr">${String(meta.version).replace(/[^0-9A-Za-z.-]/g, '')}</span> · آخر تحديث: ${new Date(`${meta.updatedAt}T12:00:00Z`).toLocaleDateString('ar-EG', { timeZone: 'Africa/Cairo' })}`
    : `آخر تحديث: ${updated}`;
  return `<article class="legal">
    <button class="text-btn" data-view="home">رجوع للرئيسية</button>
    <h1>${title}</h1>
    <p class="legal-updated">${metaLine}</p>
    ${body}
    <nav class="legal-links" aria-label="صفحات انجوبيا">
      <a href="/privacy" data-view="privacy"${current('privacy')}>سياسة الخصوصية</a>
      <a href="/customer-terms" data-view="customerTerms"${current('customerTerms')}>بنود العملاء</a>
      <a href="/captain-guide" data-view="captainGuide"${current('captainGuide')}>دليل الكباتن</a>
      <a href="/trust" data-view="trust"${current('trust')}>الثقة والترتيب</a>
      <a href="/account-deletion" data-view="accountDeletion"${current('accountDeletion')}>حذف الحساب</a>
    </nav>
  </article>`;
}
function privacyView() {
  return legalShell('سياسة الخصوصية', `
    <p>توضح هذه السياسة البيانات التي تجمعها انجوبيا عند استخدام خدمات الشراء والاستلام والتوصيل والمشاوير، وأسباب استخدامها، وحدود مشاركتها.</p>
    <h2>البيانات التي نجمعها</h2>
    <ul>
      <li>بيانات الحساب: الاسم ورقم الهاتف والبريد الإلكتروني ونوع الحساب.</li>
      <li>عند تسجيل الدخول باستخدام Google: الاسم والبريد الإلكتروني ومعرّف حساب Google اللازم لربط حسابك بانجوبيا. لا تتلقى انجوبيا كلمة مرور Google.</li>
      <li>بيانات الطلب: وصف الغرض والكمية والملاحظات ومكان الشراء أو الاستلام وعنوان التوصيل وحد مبلغ المشتريات وأجرة الكابتن والعروض ومراحل التنفيذ. وفي المشاوير: مكان الركوب والوجهة وعدد الركاب وتفضيل السيارة ومحطات التوقف التي يدخلها العميل.</li>
      <li>بيانات التنفيذ: السعر المقترح أو النهائي للمشتريات وصورة الفاتورة عند رفعها والبدائل المقترحة وقرارات الموافقة قبل الشراء والتقييمات والشكاوى والنزاعات.</li>
      <li>بيانات الكابتن: وسيلة النقل ورقم اللوحة وبيانات التحقق التي يقدمها، ونقاط التفاوض ورسوم المنصة والإعفاءات وسجل الأرباح داخل المنصة. وعند إتاحة رفع صور مستندات التحقق، تُحفظ الصورة الحالية لمراجعة الاعتماد، ولا تظهر إلا لمن له صلاحية عرض المستندات، ويُسجل كل عرض وقرار.</li>
      <li>بيانات محفوظة باختيارك: العناوين والركاب المحفوظون في حسابك لاستخدامهم بسرعة في طلبات لاحقة.</li>
      <li>بيانات الدعم والسلامة: محادثات خدمة العملاء ورسائلها، والشكاوى والنزاعات والتقييمات ووقائع الثقة والسلامة وسجلات مراجعتها.</li>
      <li>بيانات الإشعارات: إشعارات الحساب والطلب، وعند تفعيل إشعارات الجهاز يُحفظ معرّف جهاز الإشعارات اللازم لإرسالها، دون إرسال تفاصيل الطلب أو العناوين في نص إشعار شاشة القفل.</li>
      <li>بيانات تقنية وتشغيلية لازمة للأمان ومنع إساءة الاستخدام، مثل سجلات تسجيل الدخول والجلسات والأجهزة وإجراءات الحساب والطلب وحدود الاستخدام وسجلات التدقيق وتنبيهات الاحتيال.</li>
      <li>عند إتاحة شراء نقاط أو دفع إلكتروني: بيانات العملية ومرجعها وحالتها اللازمة للتسوية والاسترداد، دون حفظ بيانات بطاقة الدفع داخل انجوبيا.</li>
    </ul>
    <h2>الموقع الجغرافي</h2>
    <p>لا نطلب موقع جهازك إلا عند اختيارك زر تحديد الموقع، ولا نتتبع موقعك باستمرار. عند ضغطك زر تحديد الموقع فقط، قد تُرسل الإحداثيات إلى OpenStreetMap/Nominatim للحصول على نص العنوان المقابل لها. يمكنك كتابة العنوان يدويًا بدلًا من ذلك في أي وقت. تُستخدم إحداثيات الاستلام والتوصيل أو الركوب والوجهة لتنفيذ الطلب وحساب المسافة عند توفرها.</p>
    <h2>أغراض الاستخدام</h2>
    <ul>
      <li>إنشاء الحساب وتأمينه وتمييز العميل عن الكابتن.</li>
      <li>نشر الطلبات وعرضها على الكباتن المؤهلين وتمكين القبول والتفاوض والاختيار.</li>
      <li>تنفيذ الشراء أو الاستلام والتوصيل أو المشوار وتأكيد الاستلام أو الوصول.</li>
      <li>حساب أجرة الكابتن ورسوم المنصة والنقاط والإعفاءات وسجلاتها.</li>
      <li>التحقق من الكباتن، ومنع الاحتيال وإساءة الاستخدام، ومراجعة الشكاوى والنزاعات.</li>
      <li>إرسال إشعارات مرتبطة بالحساب والطلب، وتحسين جودة الخدمة وأمانها.</li>
    </ul>
    <h2>بيانات النوع وسلامة وصلني</h2>
    <p>تجمع انجوبيا نوع الكابتن ونوع الراكب الفعلي الذي يعلنه العميل عند طلب وصلني، وقد يكون الراكب العميل نفسه أو ابنه أو قريبه أو شخصًا آخر، ولا تعتمد القاعدة على نوع صاحب الحساب وحده. في الموتسيكل يكون الركوب لنفس النوع فقط: الراكب مع كابتن رجل والراكبة مع كابتن أنثى، ولا يظهر الطلب للكابتن المخالف ولا يقبل النظام قبوله أو تفاوضه. يمكن حفظ ركاب في الحساب بالاسم وصلة القرابة والنوع ورقم هاتف اختياري لاختيارهم بسرعة، ولا يراهم إلا صاحب الحساب. لا يرى الكابتن اسم الراكب أو صلة قرابته أو رقمه قبل اختياره، وقد يرى راكب/راكبة في طلب الموتسيكل المتاح لمعرفة أهليته. في طلبات الأشياء يمكن إضافة اسم المستلم ورقمه اختياريًا دون أي قاعدة نوع. إذا اكتشف النظام محاولة مخالفة، يُوقف الكابتن عن استقبال جميع الطلبات لمدة أسبوع كامل، وتُحفظ المخالفة وسبب الإيقاف ومدته لسجلات السلامة والإدارة.</p>
    <h2>المشاركة بين العميل والكابتن</h2>
    <p>يرى الكابتن تفاصيل الطلب اللازمة لتقييمه وتنفيذه. وبعد ارتباط العميل والكابتن بطلب، يرى كل منهما الاسم ورقم الهاتف اللازمين للتواصل بشأن الطلب. لا تُعرض بيانات التحقق الخاصة بالكابتن للعميل.</p>
    <h2>نقاط الثقة والترتيب</h2>
    <p>تحسب انجوبيا نقاط ثقة للعميل والكابتن من الطلبات المكتملة فعلًا والتقييمات بعد الاكتمال والإلغاء الذاتي والالتزام بالوقت المتفق عليه والتحقق من الهوية والهاتف وعمر الحساب والوقائع المثبتة بعد مراجعة الإدارة. يظهر للطرف الآخر مستوى الثقة وشاراتها وشرح عام لعواملها عند اختيار الكابتن أو تقييم الطلب، دون بيانات التحقق الخاصة أو نهاية المتابعة وقيودها وسببها، ودون عدد الإلغاءات أو عمر الحساب أو تفصيل الوقائع. الحساب الجديد لا يحصل على نقاط قبل اكتمال 3 طلبات حقيقية. الشكوى غير المثبتة لا تخفض الثقة، وشراء نقاط التفاوض لا يدخل في الحساب ولا يرفع الترتيب. لتقليل التلاعب، يقل وزن تكرار الطلبات والتقييمات مع نفس الطرف بعد حد معين، وتُحفظ سجلات الوقائع والمراجعة والمتابعة لأغراض السلامة ومنع الاحتيال.</p>
    <h2>مقدمو الخدمات</h2>
    <ul>
      <li>Cloudflare: استضافة الموقع وتشغيل واجهة الخدمة وقاعدة البيانات، بالقدر اللازم لتشغيل انجوبيا وحمايتها.</li>
      <li>Google: تسجيل الدخول بحساب Google عند اختيارك، وخدمات Firebase لإرسال إشعارات الجهاز عند تفعيلها. لا تتلقى انجوبيا كلمة مرور Google.</li>
      <li>OpenStreetMap/Nominatim: تحويل إحداثيات موقع تختاره أو نص مكان تبحث عنه إلى عنوان أو نتائج أماكن، عند طلبك ذلك فقط، دون تتبع مستمر لموقعك.</li>
      <li>عند تفعيل دفع إلكتروني أو تحقق هاتفي عبر مقدم خدمة، تُشارك البيانات اللازمة فقط لإتمام العملية أو التحقق، وفق سياسات مقدم الخدمة والقانون المعمول به، ويُعلن عن ذلك داخل الخدمة قبل الاستخدام.</li>
    </ul>
    <p>لا نبيع بياناتك الشخصية، ولا نشاركها لأغراض إعلانية. داخل انجوبيا لا يطلع على البيانات إلا من يحتاجها لعمله وبصلاحية ممنوحة له، مثل خدمة العملاء في محادثات الدعم، والإدارة في المراجعة والسلامة والمحاسبة.</p>
    <h2>الاحتفاظ بالبيانات</h2>
    <p>لا توجد مدة موحدة لكل البيانات؛ تُحذف كل فئة أو تُخفى هويتها عند انتهاء الغرض منها، مع مراعاة حقوق أطراف الطلب والالتزامات القانونية والمحاسبية:</p>
    <ul>
      <li>الحساب والجلسات: بيانات الحساب طوال وجوده، والجلسات حتى انتهائها أو إلغائها أو تسجيل الخروج، وتُحذف الجلسات وأجهزة الإشعارات عند حذف الحساب.</li>
      <li>العناوين والركاب المحفوظون: حتى تحذفهم من حسابك أو تحذف الحساب.</li>
      <li>صور مستندات الكابتن: الصورة الحالية أثناء حاجة التحقق إليها. عند استبدال المستند بنسخة أحدث أو انتهاء صلاحيته تُتلف الصورة القديمة ويبقى سجل وصفي وسجل إتلاف دون محتوى الصورة. وعند حذف الحساب تُحذف صور المستندات.</li>
      <li>الطلبات: أثناء التنفيذ وبعده لتسوية النزاعات وحماية حقوق العميل والكابتن. عند حذف حساب العميل تُنقح عناوين طلباته وإحداثياتها وتفاصيلها الحرة وبيانات الراكب والمستلم، ويبقى هيكل مالي وتشغيلي محدود مثل نوع الطلب وحالته والأجرة والرسوم والتواريخ.</li>
      <li>الدعم والشكاوى والسلامة: محادثات الدعم الخاصة بك تُحذف عند حذف الحساب، وتبقى سجلات الشكاوى والوقائع والقرارات بالقدر اللازم للسلامة ومنع الاحتيال وتسوية النزاعات، مع تنقيح النص الحر الذي كتبته عند حذف حسابك.</li>
      <li>المال والتدقيق والموافقات: سجلات الرسوم والإعفاءات والنقاط والكوبونات والتسويات والتدقيق والموافقات تُحفظ للمدة اللازمة للمحاسبة ومنع الاحتيال والوفاء بالالتزامات القانونية، ولا تُحذف حذفًا يمحو أثر عملية مالية.</li>
      <li>النسخ الاحتياطية: قد تبقى نسخ احتياطية لفترة محدودة قبل حذفها أو استبدالها في دورة النسخ، ولا تُستخدم لتشغيل الخدمة اليومية.</li>
    </ul>
    <h2>الأمان</h2>
    <p>نستخدم ضوابط وصول وجلسات مسجلة وسجلات تدقيق لحماية الحسابات والطلبات والسجلات المالية. لا توجد وسيلة نقل أو حفظ إلكتروني خالية تمامًا من المخاطر، ويجب على كل مستخدم حماية وسيلة تسجيل دخوله وعدم مشاركتها.</p>
    <h2>حقوقك</h2>
    <p>يمكنك من داخل حسابك تنزيل نسخة من بياناتك، وتصحيح بيانات ملفك، وطلب حذف الحساب. لا يتم الحذف أثناء طلب نشط أو نزاع مفتوح أو شكوى مفتوحة أو محادثة دعم لم تُغلق أو عملية شراء نقاط معلقة أو متنازع عليها أو رصيد قائم أو قادم أو مبلغ مستحق، حتى تُسوّى حقوق أطراف الطلب والرصيد أولًا. عند الحذف تُزال جلسات الدخول وأجهزة الإشعارات والعناوين والركاب المحفوظون وصور مستندات التحقق والإشعارات ومحادثات الدعم الخاصة بك، وتُخفى بيانات الهوية من الحساب، وتُنقح عناوين طلباتك وإحداثياتها وتفاصيلها الحرة وبيانات الراكب والمستلم والنصوص الحرة التي كتبتها في الشكاوى والتقييمات. قد يبقى هيكل محدود من سجلات الطلبات والمال والتدقيق والموافقات والسلامة للمدة اللازمة قانونًا ومحاسبيًا أو لحماية حقوق أطراف الطلب ومنع الاحتيال، دون العناوين الدقيقة أو التفاصيل المنقحة. صور مستندات الكابتن لا تدخل في ملف تنزيل البيانات، وتظهر بياناتها الوصفية فقط. لطلبات الخصوصية أو الاعتراض على معالجة بياناتك، تواصل مع خدمة العملاء من داخل حسابك، وإذا تعذر الدخول فمن صفحة حذف الحساب والمساعدة داخل انجوبيا.</p>
    <h2>الشكاوى ومهلة الرد</h2>
    <p>تظهر الشكوى وحالتها ومهلة الرد المستهدفة في حساب صاحبها. الهدف التشغيلي هو الرد أو الحسم خلال 72 ساعة من فتح الشكوى، وقد تتطلب الوقائع المعقدة مراجعة إضافية. الشكوى وحدها لا تخفض الثقة قبل إثباتها بعد مراجعة الإدارة.</p>
    <h2>الأطفال</h2>
    <p>الخدمة موجهة لمن يجوز لهم قانونًا إبرام المعاملات واستخدام وسائل الدفع والتواصل المرتبطة بها.</p>
    <h2>تعديل السياسة</h2>
    <p>قد تُحدّث هذه السياسة عند تغير الخدمة أو المتطلبات القانونية. يظهر تاريخ آخر تحديث أعلى الصفحة، ويُعلن عن التعديلات الجوهرية داخل انجوبيا قبل سريانها متى كان ذلك مطلوبًا.</p>
    `);
}
function customerTermsView() {
  return legalShell('بنود العملاء', `
    <p>تنظم هذه البنود استخدام العميل لانجوبيا لطلب شراء غرض من مكان يختاره، أو استلام غرض وتوصيله، أو طلب مشوار.</p>
    <h2>طبيعة الخدمة</h2>
    <p>انجوبيا منصة وسيطة بين العميل والكابتن. يختار العميل المكان ويكتب احتياجه، أو يحدد مكان الركوب والوجهة لطلب مشوار، ويقبل الكابتن التنفيذ أو يعرض أجرة مختلفة. لا تعرض انجوبيا قوائم منتجات لمتاجر متعاقدة، ولا تملك أسطول توصيل أو سيارات مشاوير.</p>
    <h2>إنشاء الطلب</h2>
    <ul>
      <li>يحدد العميل الغرض والكمية والملاحظات ومكان الشراء أو الاستلام وعنوان التوصيل بدقة.</li>
      <li>يحدد العميل حد مبلغ المشتريات وأجرة الكابتن المقترحة بصورة منفصلة، ويكتب 0 بنفسه إذا لم يكن هناك مبلغ شراء.</li>
      <li>في المشوار يحدد العميل مكان الركوب والوجهة وعدد الركاب وأجرة وصلني المقترحة، ولا توجد قيمة مشتريات.</li>
      <li>الحد الأدنى لأجرة الكابتن 30 جنيهًا، ولا تُفعّل أجرة أعلى من 200 جنيه قبل إعلان شريحة رسومها داخل انجوبيا.</li>
      <li>يجب أن يكون رقم هاتف العميل صحيحًا ومتاحًا أثناء تنفيذ الطلب.</li>
    </ul>
    <h2>العروض والتفاوض</h2>
    <p>قد يقبل الكابتن الأجرة المقترحة مباشرة أو يقدم عرض تفاوض بأجرة مختلفة. لا يثبت الكابتن ولا الأجرة إلا بعد اختيار العميل للعرض. لا تتغير الأجرة المتفق عليها بعد الاختيار دون موافقة موثقة جديدة من العميل.</p>
    <h2>حد مبلغ المشتريات والأجرة</h2>
    <p>حد مبلغ المشتريات هو أعلى مبلغ يأذن العميل للكابتن بالشراء به دون موافقة جديدة، وأجرة الكابتن تخص خدمة الشراء والتوصيل بصورة منفصلة. الإجمالي الظاهر قبل إرسال الطلب هو حد المشتريات مضافًا إلى الأجرة ورسوم التطبيق التقديرية، وقد يقل السعر النهائي. لا تضمن انجوبيا سعر الغرض أو توفره في المكان الذي اختاره العميل. أول 3 طلبات مكتملة للعميل من غير رسوم تطبيق، فيدفع أجرة الكابتن وسعر الحاجة فقط. ومن الطلب الرابع المكتمل: رسوم التطبيق صفر إذا كان مجموع الأجرة النهائية وسعر الحاجة الفعلي أقل من 200 جنيه، و5 جنيهات إذا كان من 200 إلى 300 جنيه شاملًا، و2.5٪ من المجموع إذا زاد عن 300 جنيه. تظهر الرسوم تقديرية قبل البدء على أساس الحد المتوقع، وتثبت عند الإكمال على السعر الفعلي، ويأخذ الكابتن المبلغ كله ويورد رسوم التطبيق لانجوبيا. رسوم الكابتن الخاصة به منفصلة وتتحملها أجرته. رصيد أجرة الكوبون، عند توفره، تتحمله المنصة ويُطبق عند اكتمال الطلب حتى قيمة الأجرة، ولا يقلل أجرة الكابتن المتفق عليها، ولا يُستهلك عند إلغاء الطلب.</p>
    <h2>فرق السعر والبدائل</h2>
    <p>إذا وجد الكابتن سعرًا أعلى من حد العميل أو لم يتوفر الغرض واقترح بديلًا، يعرض السعر المقترح والفرق أو البديل على العميل وينتظر موافقته المسجلة قبل الشراء. الموافقة تأذن بالشراء حتى السعر المقترح ولا تعني أن الشراء تم؛ وبعد الشراء يسجل الكابتن السعر النهائي ويرفع صورة الفاتورة عند توفرها. إذا رفض العميل، لا يشتري الكابتن بالسعر أو البديل المرفوض ولا يدخل المبلغ المرفوض في إجمالي العميل. أي زيادة أخرى فوق الحد المعتمد تحتاج موافقة جديدة.</p>
    <h2>المشاوير والسلامة</h2>
    <p>قبل الركوب، تحقق من اسم الكابتن وبيانات السيارة ورقم اللوحة الظاهرة في الطلب. التزم بعدد الركاب المعلن وبقواعد المرور والسلامة، ولا تطلب من الكابتن مخالفة القانون أو القيادة بصورة خطرة. أجرة المشوار هي الأجرة المتفق عليها في الطلب. أول 3 طلبات مكتملة للعميل من غير رسوم تطبيق، ومن الطلب الرابع تُحسب رسوم التطبيق على الأجرة وحدها بالقانون المعلن أعلاه وتظهر في الإجمالي، ويأخذها الكابتن ويوردها لانجوبيا، بينما رسوم الكابتن الخاصة تتحملها أجرته. أي تغيير جوهري في الوجهة أو محطات التوقف يحتاج اتفاقًا موثقًا جديدًا قبل تنفيذه.</p>
    <h2>الاستلام والتأكيد</h2>
    <p>عند وصول الكابتن يظهر لصاحب الطلب كود تأكيد من 4 أرقام صالح لمدة 30 دقيقة. لا تعطِ الكود للكابتن إلا بعد استلام الغرض أو الوصول في المشوار، لأن إدخال الكابتن للكود ينهي الطلب. يمكن طلب كود جديد فيبطل القديم. خمس محاولات خاطئة تقفل الكود وتحتاج مراجعة الدعم، ويمكنك طلب مراجعة الدعم من الطلب إذا تعذر الإكمال بالكود. إذا وجدت مشكلة، افتح شكوى أو نزاعًا من الطلب وبيّن سببها بدقة.</p>
    <h2>اختيار نوع الكابتن</h2>
    <p>في جميع الطلبات يستطيع العميل اختيار كابتن رجل أو كابتن أنثى أو أي كابتن، ويعرض النظام الطلب على الكباتن المطابقين للاختيار فقط. في وصلني على موتسيكل تتقدم قاعدة السلامة على هذا الاختيار، فيكون التنفيذ لنفس نوع الراكب الفعلي فقط حتى لو اختار العميل غير ذلك.</p>
    <h2>سلامة وصلني على الموتسيكل</h2>
    <p>عند إنشاء وصلني يعلن العميل مين اللي هيركب فعليًا، ويمكنه اختيار أنا أو ابني أو بنتي أو زوجي أو زوجتي أو قريب أو شخص آخر، أو راكب محفوظ، مع الاسم والرقم اختياريًا. يتحمل العميل مسؤولية صحة إعلان نوع الراكب الفعلي، ولا تُبنى القاعدة على نوع صاحب الحساب وحده. في الموتسيكل، الذي يحمل راكبًا واحدًا، يكون الركوب لنفس النوع فقط: الراكب مع كابتن رجل والراكبة مع كابتن أنثى، ويمنع النظام عرض الطلب على الكابتن المخالف وقبول عرضه أو تفاوضه واختياره وتنفيذه. إذا اكتشف النظام محاولة مخالفة، يُوقف الكابتن عن استقبال جميع الطلبات لمدة أسبوع كامل. في المركبات الأخرى لا توجد قاعدة نفس النوع، ويبقى اختيار العميل لنوع الكابتن معمولًا به. لا تنطبق قاعدة الموتسيكل على شراء أو استلام وتوصيل الأشياء المادية، ويمكن في تلك الطلبات إضافة اسم المستلم ورقمه اختياريًا دون قاعدة نوع.</p>
    <h2>الإلغاء حسب مرحلة الطلب</h2>
    <p>الإلغاء العادي من داخل الطلب يحتاج سببًا حقيقيًا مكتوبًا، ويصل الطرف الآخر إشعار بالإلغاء وسببه. انجوبيا لا تخصم مبلغ إلغاء تلقائيًا، ولا تحسب رسوم منصة على طلب لم يكتمل، والإلغاء وحده لا ينشئ عقوبة ثقة تلقائية؛ لكن تكرار الإلغاء غير المبرر قد تراجعه الإدارة. المراحل كما ينفذها النظام:</p>
    <div class="table-scroll"><table>
      <thead><tr><th>مرحلة الطلب</th><th>مين يقدر يلغي؟</th><th>إيه اللي يحصل؟</th></tr></thead>
      <tbody>
        <tr><td data-label="مرحلة الطلب">قبل اختيار كابتن: مستني عروض، أو وصلت عروض، أو في تفاوض، أو مستني موافقتك</td><td data-label="مين يقدر يلغي؟">العميل من داخل الطلب</td><td data-label="إيه اللي يحصل؟">تترفض العروض المعلقة ويتبلغ الكباتن أصحابها بالإلغاء وسببه، ولا أجرة ولا رسوم منصة على الطلب الملغي.</td></tr>
        <tr><td data-label="مرحلة الطلب">بعد اختيار الكابتن وقبل الشراء أو الاستلام أو ركوب الراكب: اتختار الكابتن، أو رايح يستلم، أو وصل للمكان، أو مستني موافقة السعر</td><td data-label="مين يقدر يلغي؟">العميل أو الكابتن المختار من داخل الطلب</td><td data-label="إيه اللي يحصل؟">يتبلغ الطرف الآخر بالإلغاء وسببه. لو كان الكابتن اشترى الغرض بناءً على موافقتك المعتمدة، فلا يلغي تغير الرأي وحده الالتزامات الناشئة عن الشراء والتنفيذ، وتراجع انجوبيا الطلب وسجلاته وفق القانون. عند عدم حضور العميل أو الكابتن أو تعذر التنفيذ في هذه المراحل، يلغي الطرف المتضرر من داخل الطلب ويكتب السبب الحقيقي.</td></tr>
        <tr><td data-label="مرحلة الطلب">بعد الشراء أو الاستلام أو ركوب الراكب: استلم طلبك أو ركبت مع الكابتن، أو في الطريق إليك أو للوجهة، أو وصل وكود التأكيد مطلوب</td><td data-label="مين يقدر يلغي؟">لا يوجد إلغاء عادي من الطرفين</td><td data-label="إيه اللي يحصل؟">افتح نزاعًا أو شكوى من الطلب أو تواصل مع خدمة العملاء، وتراجع الإدارة السجلات وتقرر استكمال الطلب أو إلغاءه وتسوية أي مبالغ بحسب ما ثبت.</td></tr>
        <tr><td data-label="مرحلة الطلب">طلب متنازع عليه</td><td data-label="مين يقدر يلغي؟">لا يوجد إلغاء عادي أثناء النزاع</td><td data-label="إيه اللي يحصل؟">تقرر الإدارة بعد المراجعة استكمال الطلب أو إلغاءه، ويصلك القرار.</td></tr>
        <tr><td data-label="مرحلة الطلب">طلب مكتمل أو ملغي</td><td data-label="مين يقدر يلغي؟">لا يمكن إلغاؤه</td><td data-label="إيه اللي يحصل؟">لو في مشكلة بعد الاكتمال، افتح شكوى من الطلب وبيّن سببها.</td></tr>
      </tbody></table></div>
    <p>أي مبلغ دفعته للكابتن مباشرة خارج انجوبيا، مثل قيمة مشتريات معتمدة، فتسويته أو استرداده يكون بحسب سجلات الطلب ومراجعة النزاع والقانون، وليس بخصم تلقائي من انجوبيا.</p>
    <h2>النزاعات والشكاوى</h2>
    <p>تراجع انجوبيا تفاصيل الطلب ومراحله والعروض والفاتورة والموافقات المسجلة عند نظر الشكوى أو النزاع. فتح النزاع لا يغير وحده المبالغ المسجلة، ويصدر القرار بناءً على السجلات المتاحة والقانون المعمول به.</p>
    <h2>الطلبات المحظورة</h2>
    <p>يُحظر طلب شراء أو نقل أي غرض محظور أو مقيد قانونيًا، أو استخدام المشوار في أي نشاط محظور أو خطر، أو ما يعرض الأشخاص أو الممتلكات للخطر، أو ما يتطلب تصريحًا لا يملكه العميل أو الكابتن. يجوز رفض الطلب أو إيقاف الحساب عند المخالفة أو الاحتيال أو إساءة الاستخدام.</p>
    <h2>التقييم</h2>
    <p>يمكن للعميل والكابتن تقييم بعضهما خلال 7 أيام من اكتمال الطلب، مرة واحدة لكل طرف. يفضل أول تقييم مخفيًا عن المتوسط والعدد حتى يقيّم الطرفان أو تنتهي الأيام السبعة، حتى لا يتأثر أي طرف بتقييم الآخر. التعليق اختياري وبحد أقصى 500 حرف، والوسوم من الاختيارات المعروضة وبحد أقصى 5. يجب أن يكون التقييم صادقًا ومرتبطًا بتجربة الطلب، ولا يجوز استخدامه للابتزاز أو الإساءة. التقييم المنخفض وحده لا يوقف الحساب ولا ينشئ عقوبة تلقائية.</p>
    <h2>الثقة والمتابعة</h2>
    <p>تظهر ثقة الكابتن وشاراتها وشرح عواملها قبل اختيار عرضه، وتظهر ثقة العميل للكابتن قبل قبول الطلب أو التفاوض عليه. تعتمد الثقة على طلبات مكتملة وتقييم وإلغاء ووقت وتحقق ووقائع مثبتة فقط، ولا تُشترى ولا يرفعها شراء نقاط التفاوض. الحساب الجديد يظهر بلا نقاط حتى يكمل 3 طلبات حقيقية. الشكوى وحدها لا تخفض الثقة؛ فإذا ثبتت واقعة بعد مراجعة الإدارة، قد يوضع الحساب تحت متابعة مؤقتة مع قيد متناسب، مثل حد لقيمة المشتريات أو إيقاف مؤقت للطلبات في الوقائع الخطيرة كالسرقة أو الاحتيال أو السلامة.</p>
    <h2>مسؤوليات العميل</h2>
    <p>يتحمل العميل صحة بياناته وتعليماته وعناوينه، وتوفره للرد أثناء التنفيذ، وسداد قيمة المشتريات المعتمدة أو أجرة المشوار، وأجرة الكابتن المتفق عليها بالوسيلة المتاحة في انجوبيا أو عند التسليم بحسب ما يظهر في الطلب.</p>
    `, '2 يناير 2027');
}
function captainGuideView() {
  return legalShell('دليل الكباتن', `
    <p>يوضح هذا الدليل طريقة العمل في انجوبيا من التسجيل حتى تأكيد التسليم أو الوصول والتقييم.</p>
    <h2>1. إنشاء الحساب والتحقق</h2>
    <p>اختر حساب كابتن عند التسجيل، ثم أضف رقم هاتفك ووسيلة النقل ورقم اللوحة إن وجد وبيانات التحقق المطلوبة من حسابك. لا تظهر الطلبات المتاحة إلا بعد اعتماد التحقق.</p>
    <p>المستندات المطلوبة للتحقق:</p>
    <ul>
      <li>بطاقة الهوية: وجه وظهر.</li>
      <li>صور شخصية: وجه وجانبين.</li>
      <li>رخصة القيادة ورخصة الوسيلة وصورة الوسيلة.</li>
    </ul>
    <p>صورة البروفايل اختيارية، وتقدر تخليها ظاهرة للعميل أو مخفية.</p>
    <p>تقدر ترفع مستنداتك بنفسك من حسابك، أو تبعتها لفريق انجوبيا بأي وسيلة بره النظام وهم يرفعوها من لوحتهم نيابة عنك مع تسجيل من رفعها، ومراجعتها قبل الاعتماد. لو رفع صور المستندات مش متاح في حسابك، اكتب رقم مستند التحقق والإدارة هتراجع بياناتك قبل الاعتماد. لازم المستندات تكون سارية وواضحة ومطابقة لبياناتك ووسيلتك المسجلة، وتجددها قبل انتهائها أو عند تغيير الوسيلة أو اللوحة؛ وقد يتوقف اعتمادك حتى مراجعة المستند الجديد. لو انتهى مستند مطلوب، هتتوقف الطلبات الجديدة لحد ما تجدده ويُعتمد، والطلب المسند ليك والجاري فعلًا بيكمل لحد التسليم أو الوصول. مراجعة انجوبيا للمستندات واعتمادها لا تعفيك من مسؤوليتك القانونية: أنت المسؤول عن امتلاك رخصة القيادة ورخصة الوسيلة والتصاريح والتأمين اللازمين قانونًا لعملك ونقل الركاب، وعن سلامة الوسيلة وصيانتها، واعتماد المنصة ليس بديلًا عن أي ترخيص أو تأمين يطلبه القانون.</p>
    <h2>2. استقبال الطلبات</h2>
    <p>يعرض كل طلب الغرض ومكان الشراء أو الاستلام وعنوان التوصيل وحد مبلغ المشتريات الذي أذن به العميل وأجرة العميل المقترحة. ويعرض المشوار مكان الركوب والوجهة وعدد الركاب وتفضيل السيارة ومحطات التوقف وأجرة العميل المقترحة. راجع التفاصيل والمسافة والوقت قبل القبول أو التفاوض.</p>
    <h2>3. القبول المباشر</h2>
    <p>إذا كانت الأجرة المقترحة مناسبة، اقبلها مباشرة. القبول المباشر لا يستهلك نقطة تفاوض. يثبت الطلب لك بعد اختيار العميل لعرضك.</p>
    <h2>4. التفاوض ونقاطه</h2>
    <ul>
      <li>لك 3 محاولات تفاوض مجانية كل يوم بتوقيت القاهرة.</li>
      <li>كل عرض تفاوض ترسله يستهلك محاولة واحدة عند إرساله، والمحاولة مش بترجع لو العميل رفض العرض أو انتهى أو اختار كابتن تاني.</li>
      <li>النقطة الإضافية بسعر 5 جنيهات وتمنح محاولة تفاوض واحدة.</li>
      <li>فتح الطلب أو مشاهدته لا يستهلك نقطة، والقبول المباشر لا يستهلك نقطة.</li>
      <li>شراء النقاط لا يؤثر في تقييمك أو ترتيبك.</li>
    </ul>
    <h2>5. رسوم المنصة</h2>
    <ul>
      <li>أجرة من 30 جنيهًا وأقل من 50 جنيهًا: إعفاء كامل من رسوم المنصة.</li>
      <li>أجرة من 50 جنيهًا وأقل من 101 جنيه: رسوم المنصة 10 جنيهات.</li>
      <li>أجرة من 101 إلى 200 جنيه: رسوم المنصة 15 جنيهًا.</li>
      <li>رصيد أجرة الكوبون تتحمله المنصة ولا يقلل أجرتك ولا يغيّر رسوم المنصة المحسوبة من الأجرة.</li>
      <li>تُحسب الرسوم من أجرة الكابتن أو أجرة المشوار فقط، لا من قيمة المشتريات، وتُسجل بعد اكتمال الطلب بنجاح.</li>
      <li>لا تُفعّل أجرة أعلى من النطاقات المعلنة قبل إعلان رسومها داخل انجوبيا.</li>
      <li>رسوم تطبيق العميل: أول 3 طلبات مكتملة للعميل من غير رسوم تطبيق، ومن الطلب الرابع صفر تحت 200 جنيه لمجموع الأجرة وسعر الحاجة الفعلي، و5 جنيهات من 200 إلى 300 جنيه، و2.5٪ فوق 300 جنيه. أنت تأخذ المبلغ كله من العميل.</li>
      <li>لك أول 3 طلبات مكتملة كل يوم بتوقيت القاهرة من غير رسوم كابتن؛ الإلغاء لا يستهلكها، ومن الطلب الرابع المكتمل في اليوم تُحسب رسومك ما لم يغطها خصم أو هدية أو كوبون من التطبيق، ولا تُستهلك الهدية أو الكوبون على الطلبات اليومية المجانية.</li>
      <li>صاحب الموقع يستلم رسومه: رسوم تطبيق العميل إن كانت مستحقة، مضافًا إليها رسومك الخاصة إن لم تكن معفاة أو مخفضة. مديونيتك لانجوبيا تزيد عند إكمال كل طلب بهذا المجموع مرة واحدة، وتظهر لك في «فلوسك» وللإدارة. سقف المديونية 50 جنيهًا؛ إذا تجاوزته يتوقف استقبالك وقبولك لطلبات جديدة حتى تسدد وتنزل إلى السقف أو تحته، دون إيقاف طلب جارٍ. لازم تسدد بالطريقة والموعد المعلنين من الإدارة.</li>
    </ul>
    <h2>6. تنفيذ الطلب</h2>
    <ol>
      <li>توجه إلى مكان الشراء أو الاستلام وحدّث مرحلة الطلب.</li>
      <li>في اشتريلي، تحقق من السعر والتوفر أولًا. إذا كان السعر داخل حد العميل ولم يوجد بديل جديد، اشترِ وسجل السعر النهائي. وفي وصّل حاجة، استلم الشحنة من المكان المحدد.</li>
      <li>ارفع صورة الفاتورة عند توفرها.</li>
      <li>إذا زاد السعر عن حد العميل أو لم يتوفر الغرض، اعرض السعر المقترح والفرق أو البديل وانتظر موافقة العميل المسجلة قبل الشراء؛ لا تشترِ أولًا ثم تطلب الموافقة.</li>
      <li>توجه إلى عنوان التوصيل، وسلّم الغرض، وحدّث مرحلة التسليم.</li>
      <li>اطلب من المستلم كود التأكيد المكوّن من 4 أرقام واكتبه في الطلب؛ لا ينتهي الطلب ولا تُحسب الرسوم قبل صحة الكود.</li>
      <li>في المشوار: توجه إلى مكان الركوب، وحدّث وصولك، ثم ركوب العميل، ثم بدء المشوار، ثم الوصول إلى الوجهة، وينتهي المشوار بعد إدخال كود التأكيد الذي يعطيه الراكب عند الوصول.</li>
    </ol>
    <h2>7. المشاوير والترخيص والتأمين</h2>
    <p>لا تقبل مشوارًا إلا بسيارة وبيانات لوحة صحيحة مطابقة لما هو مسجل في حسابك، وبعد استيفاء التحقق المطلوب. يتحمل الكابتن مسؤولية امتلاك رخصة القيادة ورخصة السيارة والتصاريح والتأمين اللازمين قانونًا لنقل الركاب، وصيانة السيارة وسلامتها، والالتزام بقواعد المرور وعدد الركاب المعلن. لا تطلب مبلغًا خارج الأجرة المتفق عليها، ولا تغيّر الوجهة أو محطات التوقف تغييرًا جوهريًا دون اتفاق موثق جديد.</p>
    <h2>8. فرق السعر والبدائل</h2>
    <p>لا تشترِ بسعر أعلى من حد العميل أو الحد الذي وافق عليه لاحقًا، ولا تستبدل الغرض، دون موافقة العميل المسجلة في انجوبيا قبل الشراء. الموافقة ليست تسجيلًا لشراء تم؛ بعدها اشترِ وسجل السعر النهائي داخل الحد المعتمد. إذا رفض العميل، لا تشترِ بالسعر أو البديل المرفوض ولا تحمّله مبلغًا لم يوافق عليه. ولو اشتريت فوق الحد المعتمد من غير موافقة جديدة، فالفرق عليك ولا يُضاف على العميل. لا تضمن انجوبيا سعر الغرض أو توفره.</p>
    <h2>9. دعوة كابتن آخر</h2>
    <p>عند تسجيل كابتن جديد بكود دعوتك واعتماد تحققه وإكماله أول طلب، يحصل كل منكما على إعفاء من رسوم المنصة لخمسة عشر طلبًا. الإعفاء يخص رسوم المنصة فقط ولا يُصرف نقدًا.</p>
    <h2>10. التقييم والثقة والترتيب</h2>
    <p>يقيّم العميل والكابتن بعضهما خلال 7 أيام من اكتمال الطلب، مرة واحدة لكل طرف. يفضل أول تقييم مخفيًا عن المتوسط والعدد حتى يقيّم الطرفان أو تنتهي الأيام السبعة، حتى لا يتأثر أي طرف بتقييم الآخر. التعليق اختياري وبحد أقصى 500 حرف، والوسوم من الاختيارات المعروضة وبحد أقصى 5، والتقييم المنخفض وحده لا يوقف الحساب ولا ينشئ عقوبة تلقائية. تظهر ثقة العميل للكابتن قبل القبول أو التفاوض، وتظهر ثقة الكابتن للعميل قبل اختيار عرضه. الحساب الجديد بلا نقاط ثقة حتى يكمل 3 طلبات حقيقية، وتبدأ أهلية ترتيب أفضل الكباتن عند 50 طلبًا فعّالًا موثقًا، وتكرار نفس العميل بوزن أقل من الطلبات المتنوعة. تعتمد الثقة والترتيب على الطلبات المكتملة والتقييم والإلغاء الذاتي والالتزام بالوقت والتحقق وعمر الحساب والوقائع المثبتة بعد مراجعة الإدارة. الشكوى غير المثبتة لا تخفض الثقة، وشراء نقاط التفاوض لا يرفع الثقة أو الترتيب، ويقل وزن تكرار نفس الطرف لمنع التلاعب. إذا ثبتت واقعة، قد يوضع الحساب تحت متابعة مؤقتة مع قيد متناسب، والوقائع الخطيرة كالسرقة أو الاحتيال أو السلامة قد توقف الطلبات مؤقتًا.</p>
    <h2>اختيار العميل لنوع الكابتن</h2>
    <p>قد يختار العميل في أي طلب كابتنًا رجلًا أو كابتن أنثى أو أي كابتن، ولا يظهر الطلب إلا للكباتن المطابقين لاختياره ولا يقبل النظام عرضًا مخالفًا. في وصلني على موتسيكل تتقدم قاعدة السلامة على الاختيار، فيكون التنفيذ لنفس نوع الراكب الفعلي فقط.</p>
    <h2>حظر وصلني على الموتسيكل</h2>
    <p>الموتسيكل في وصلني لنفس النوع فقط بناءً على الراكب الفعلي الذي أعلنه العميل، لا صاحب الحساب وحده: الراكب مع كابتن رجل والراكبة مع كابتن أنثى. يُحظر على الكابتن المخالف قبول الطلب أو التفاوض عليه، ويمنع النظام ظهوره له وقبول عرضه أو تفاوضه واختياره وتنفيذه. إذا اكتشف النظام محاولة مخالفة، يُوقف حساب الكابتن عن استقبال جميع الطلبات لمدة أسبوع كامل دون استقبال أي طلب، مع تسجيل المخالفة للإدارة. لا تنطبق هذه القاعدة على المركبات الأخرى أو طلبات شراء واستلام وتوصيل الأشياء المادية، مع بقاء اختيار العميل لنوع الكابتن معمولًا به فيها.</p>
    <h2>الإلغاء حسب مرحلة الطلب</h2>
    <ul>
      <li>قبل اختيارك أو بعد اختيارك وقبل الشراء أو الاستلام أو ركوب الراكب: تقدر تلغي من داخل الطلب بسبب حقيقي مكتوب، ويتبلغ العميل بالإلغاء وسببه. عند عدم حضور العميل أو تعذر التنفيذ في هذه المراحل، اكتب السبب الحقيقي في الإلغاء.</li>
      <li>بعد الشراء أو الاستلام أو ركوب الراكب، أو أثناء التوجه للتسليم أو الوجهة، أو عند وصولك وانتظار كود التأكيد: لا يوجد إلغاء عادي؛ افتح نزاعًا أو شكوى من الطلب أو تواصل مع خدمة العملاء، وتقرر الإدارة استكمال الطلب أو إلغاءه بعد مراجعة السجلات.</li>
      <li>الطلب المتنازع عليه لا يُلغى إلغاءً عاديًا أثناء النزاع، والطلب المكتمل أو الملغي لا يمكن إلغاؤه.</li>
      <li>انجوبيا لا تخصم مبلغ إلغاء تلقائيًا ولا تحسب رسوم منصة على طلب لم يكتمل، والإلغاء وحده لا ينشئ عقوبة ثقة تلقائية؛ لكن تكرار الإلغاء غير المبرر قد تراجعه الإدارة وقد يؤدي لإيقاف الحساب.</li>
    </ul>
    <h2>11. الشكاوى والسلوك</h2>
    <ul>
      <li>عامل العميل باحترام، وحافظ على الغرض وخصوصية بياناته.</li>
      <li>لا تطلب مبلغًا خارج الأجرة المتفق عليها وقيمة المشتريات المعتمدة.</li>
      <li>لا تنقل أي غرض محظور أو مقيد قانونيًا أو خطر.</li>
      <li>في المشاوير: التزم بالقيادة الآمنة والاحترام وخصوصية الراكب، ولا تقُد تحت تأثير أي مادة تؤثر في القيادة، ولا تستخدم الهاتف بصورة مخالفة لقواعد المرور.</li>
      <li>افتح شكوى من الطلب عند حدوث مشكلة، واذكر الوقائع بدقة.</li>
      <li>قد يؤدي الاحتيال أو الإساءة أو تكرار الإلغاء غير المبرر إلى إيقاف الحساب.</li>
    </ul>
    `, '2 يناير 2027');
}

function trustView() {
  return legalShell('الثقة والأمان — إزاي بنحميك', `
    <div class="trust-public-grid">
      <section><h2>مراجعة هوية الكابتن</h2><p>الكابتن لا يستقبل الطلبات قبل مراجعة هويته وبياناته واعتماد تحققه.</p></section>
      <section><h2>الشكاوى والإبلاغ</h2><p>تقدر تفتح شكوى أو بلاغ من الطلب، أو تكلّم خدمة العملاء من داخل حسابك. الهدف التشغيلي للرد أو الحسم خلال ${state.config?.complaintSlaHours || 72} ساعة، وهو هدف مش وعد بموعد أو نتيجة.</p><button type="button" class="text-btn" data-view="support">خدمة العملاء</button></section>
      <section><h2>ثقة مبنية على طلبات حقيقية</h2><p>الثقة والترتيب يعتمدان على الطلبات المكتملة والتقييم والالتزام والوقائع المثبتة، وشراء النقاط لا يرفعهما.</p></section>
    </div>
    <p>الثقة تساعد العميل والكابتن يختاروا بوضوح، لكنها ليست وعدًا بنتيجة ولا بديلًا عن مراجعة تفاصيل الطلب والعرض قبل القبول. مفيش وسيلة إلكترونية بلا مخاطر تمامًا: اتأكد من اسم الكابتن واللوحة قبل الركوب، وما تديش كود التأكيد إلا بعد الاستلام أو الوصول، وبلّغ من الطلب لو حصلت مشكلة.</p>
    <div class="trust-public-grid">
      <section><h2>حساب جديد</h2><p>يظهر الحساب «جديد» وبلا نقاط حتى يكمل 3 طلبات حقيقية. لا نمنح نقاط بداية وهمية.</p></section>
      <section><h2>إزاي بتتحسب؟</h2><p>من الطلبات المكتملة فعلًا، والتقييم بعد الاكتمال، والإلغاء الذاتي، والالتزام بالوقت والمراحل، والتحقق من الهوية والهاتف، وعمر الحساب، والوقائع المثبتة بعد مراجعة الإدارة.</p></section>
      <section><h2>الترتيب</h2><p>أهلية ترتيب أفضل الكباتن تبدأ عند 50 طلبًا فعّالًا موثقًا، وتكرار نفس العميل بوزن أقل من الطلبات المتنوعة. شراء نقاط التفاوض لا يرفع الثقة ولا الترتيب ولا الشارات.</p></section>
      <section><h2>منع التلاعب</h2><p>التقييم مرة واحدة لكل طرف خلال 7 أيام من اكتمال الطلب، ويفضل أول تقييم مخفيًا عن المتوسط والعدد حتى يقيّم الطرفان أو تنتهي المدة. يقل وزن تكرار الطلبات والتقييمات مع نفس الطرف بعد حد معين، والتقييم المنخفض وحده لا ينشئ عقوبة تلقائية. بطاقة الطرف الآخر تعرض عوامل عامة فقط، ولا تظهر بيانات التحقق الخاصة أو تفاصيل المتابعة والإلغاء والوقائع.</p></section>
      <section><h2>الشكاوى والوقائع</h2><p>فتح شكوى وحده لا يخفض الثقة. تراجع الإدارة الطلب والمراحل والفاتورة والموافقات، ولا تؤثر الواقعة إلا إذا ثبتت. الهدف التشغيلي للرد أو الحسم خلال ${state.config?.complaintSlaHours || 72} ساعة، وقد تحتاج الوقائع المعقدة مراجعة إضافية.</p></section>
      <section><h2>المتابعة والقيود</h2><p>الواقعة المثبتة قد تؤدي لمتابعة مؤقتة وقيد متناسب، مثل حد لقيمة المشتريات أو إيقاف مؤقت للطلبات في الوقائع الخطيرة كالسرقة أو الاحتيال أو السلامة. سبب المتابعة التفصيلي يظهر لصاحب الحساب والإدارة فقط.</p></section>
    </div>
    <h2>حذف الحساب والبيانات</h2>
    <p>يمكنك تنزيل بياناتك وطلب حذف حسابك من داخل الحساب بعد تسجيل الدخول. شرح الخطوات وما قد يبقى من سجلات الطلبات والمال والتدقيق موجود في <a href="/account-deletion" data-view="accountDeletion">صفحة حذف الحساب</a>.</p>
    <p>راجع أيضًا <a href="/privacy" data-view="privacy">سياسة الخصوصية</a> و<a href="/customer-terms" data-view="customerTerms">بنود العملاء</a> و<a href="/captain-guide" data-view="captainGuide">دليل الكباتن</a>.</p>
  `);
}
function accountDeletionView() {
  const canDeleteHere = Boolean(state.user);
  return legalShell('حذف حساب انجوبيا', `
    <p>هذه الصفحة تشرح حذف الحساب للجميع. تنفيذ الحذف نفسه يتم من داخل حسابك بعد تسجيل الدخول، حتى لا يحذف أي شخص حساب غيره.</p>
    <h2>خطوات الحذف</h2>
    <ol>
      <li>سجّل الدخول بحساب Google المرتبط بانجوبيا.</li>
      <li>افتح «حسابي»، ثم «بياناتي والخصوصية».</li>
      <li>يمكنك أولًا تنزيل نسخة من بياناتك.</li>
      <li>افتح «حذف الحساب»، واكتب «حذف حسابي» للتأكيد، ثم اضغط «حذف حسابي نهائيًا».</li>
    </ol>
    ${canDeleteHere ? '<button type="button" class="btn wide" data-view="privacyData">افتح حذف الحساب من حسابي</button>' : '<button type="button" class="btn wide" data-view="auth">سجّل الدخول لحذف حسابك</button>'}
    <h2>متى يتأجل الحذف؟</h2>
    <p>يتأجل الحذف لو وجد أي مانع من الموانع دي، وتظهر لك رسالة بالمانع عند المحاولة:</p>
    <ul>
      <li>طلب نشط أو نزاع مفتوح، حتى تنتهي حقوق العميل والكابتن في الطلب.</li>
      <li>شكوى مفتوحة لم يصدر قرارها بعد.</li>
      <li>محادثة دعم لم تُغلق بعد؛ انتظر إغلاقها أو اطلب إغلاقها من خدمة العملاء.</li>
      <li>عملية شراء نقاط معلقة أو متنازع عليها.</li>
      <li>رصيد قائم أو قادم أو مبلغ مستحق: رصيد أجرة، أو نقاط تفاوض، أو إعفاءات رسوم متبقية أو تبدأ بعدين؛ استخدمها أو سوّها أو تواصل مع الدعم.</li>
      <li>مكافأة دعوة لسه ما اتحسبتش مش مانع للحذف، لكنها مش هتتصرف بعد الحذف، وكود دعوتك هيقف.</li>
    </ul>
    <p>بعد زوال المانع يمكنك إعادة طلب الحذف من داخل حسابك.</p>
    <h2>ما الذي يُحذف أو يُخفى؟</h2>
    <p>تُحذف جلسات الدخول وأجهزة الإشعارات والعناوين والركاب المحفوظون وصور مستندات التحقق والإشعارات ومحادثات الدعم الخاصة بك، وتُخفى بيانات هويتك من الحساب، وتُنقح عناوين طلباتك وإحداثياتها وتفاصيلها الحرة وبيانات الراكب والمستلم. صور مستندات الكابتن لا تدخل أصلًا في ملف تنزيل البيانات، وتظهر بياناتها الوصفية فقط.</p>
    <h2>ما الذي قد يبقى؟</h2>
    <p>قد تبقى سجلات الطلبات والمال والتدقيق والموافقات والوقائع المثبتة للمدة اللازمة قانونًا أو محاسبيًا، أو لحماية حقوق أطراف الطلب ومنع الاحتيال وتسوية النزاعات. لا يعني بقاء هذه السجلات أن الحساب ما زال قابلًا لتسجيل الدخول.</p>
    <p>لمزيد من التفاصيل راجع <a href="/privacy" data-view="privacy">سياسة الخصوصية</a> و<a href="/trust" data-view="trust">الثقة والترتيب</a> و<a href="/customer-terms" data-view="customerTerms">بنود العملاء</a> و<a href="/captain-guide" data-view="captainGuide">دليل الكباتن</a>.</p>
  `, '31 ديسمبر 2026');
}

// __LAZY_LEGAL_END__
function focusDescriptor(el) {
  if (!el || el === document.body || !el.tagName) return null;
  const tag = el.tagName.toLowerCase();
  const sameTag = [...document.querySelectorAll(tag)];
  return {
    tag,
    ordinal: Math.max(0, sameTag.indexOf(el)),
    id: el.id || '',
    name: el.getAttribute?.('name') || '',
    type: el.getAttribute?.('type') || '',
    value: el.getAttribute?.('value') || '',
    role: el.getAttribute?.('role') || '',
    ariaLabel: el.getAttribute?.('aria-label') || '',
    dataset: { ...(el.dataset || {}) },
    text: String(el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 160),
  };
}
function restoreFocus(descriptor) {
  if (!descriptor) return;
  const candidates = [...document.querySelectorAll(descriptor.tag)]
    .filter((el) => !el.disabled);
  let best = null;
  let bestScore = 0;
  let bestDistance = Infinity;
  candidates.forEach((el, index) => {
    let score = 0;
    if (descriptor.id && el.id === descriptor.id) score += 100;
    for (const [key, value] of Object.entries(descriptor.dataset)) {
      if (el.dataset?.[key] === value) score += 25;
      else if (el.dataset?.[key] !== undefined) score -= 10;
    }
    if (descriptor.name && el.getAttribute?.('name') === descriptor.name) score += 15;
    if (descriptor.type && el.getAttribute?.('type') === descriptor.type) score += 5;
    if (descriptor.value && el.getAttribute?.('value') === descriptor.value) score += 10;
    if (descriptor.role && el.getAttribute?.('role') === descriptor.role) score += 5;
    if (descriptor.ariaLabel && el.getAttribute?.('aria-label') === descriptor.ariaLabel) score += 20;
    const text = String(el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 160);
    if (descriptor.text && text === descriptor.text) score += 20;
    const distance = Math.abs(index - descriptor.ordinal);
    if (score > bestScore || (score === bestScore && score > 0 && distance < bestDistance)) {
      best = el; bestScore = score; bestDistance = distance;
    }
  });
  if (best && bestScore > 0) {
    try { best.focus({ preventScroll: true }); } catch { /* focus is optional */ }
  }
}
function bootFallback() {
  return `<main class="wrap" id="main-content" tabindex="-1"><section class="form-card" role="alert">
    <h1>انجوبيا</h1><p>حصلت مشكلة أثناء فتح الصفحة. بياناتك وطلبك المحفوظ مش هيضيعوا.</p>
    <button type="button" class="btn wide" data-action="reload-app">حاول تاني</button>
  </section></main>`;
}
let lastRenderedHtml = '';
function render(preserveFocus = true) {
  let focus = null;
  try { focus = preserveFocus ? focusDescriptor(document.activeElement) : null; } catch { focus = null; }
  const views = {
    home: homeView, auth: authView, create: createOrderView, orders: ordersView,
    points: pointsView, rankings: rankingsView, profile: profileView, admin: adminView,
    privacy: privacyView, customerTerms: customerTermsView, captainGuide: captainGuideView, trust: trustView, accountDeletion: accountDeletionView,
    profileData: profileDataView, profileAddresses: profileAddressesView, profilePassengers: profilePassengersView,
    notifications: notificationsView, myComplaints: myComplaintsView, myTrust: myTrustView,
    referral: referralView, coupons: couponsView, helpPolicies: helpPoliciesView, privacyData: privacyDataView,
    support: supportView, sessions: sessionsView,
    captainProfile: captainProfileView, captainApplications: captainApplicationsView,
  };
  try {
    if (state.user) {
      const subset = profileCacheSubset(state.user);
      if (subset && safeStorageGet(PROFILE_CACHE_KEY) !== JSON.stringify(subset)) cacheProfile(state.user);
    }
    const html = shell((views[state.view] || homeView)());
    // No render without change: identical markup keeps the live DOM (and
    // focus, scroll, typed-but-unsaved input) untouched — polls that find
    // nothing new cost a string compare, not a full repaint.
    if (html === lastRenderedHtml && app.firstElementChild) return;
    lastRenderedHtml = html;
    app.innerHTML = html;
    restoreUnsavedFormValues();
  } catch (error) {
    console.error('Ingobia render failed', error);
    lastRenderedHtml = '';
    try { app.innerHTML = bootFallback(); } catch { /* static index fallback remains visible */ }
    return;
  }
  restoreFocus(focus);
}
function idempotencyKey() {
  return globalThis.crypto?.randomUUID ? crypto.randomUUID() : `key-${Date.now()}-${Math.random()}`;
}
function setSavedLocation(label, lat = '', lng = '', pinConfirmed = false, meta = {}) {
  const accuracy = Number(meta.accuracy);
  const capturedAt = Number(meta.capturedAt);
  state.location = normalizeSavedLocation({
    label, lat, lng, pinConfirmed,
    accuracy: Number.isFinite(accuracy) && accuracy > 0 && accuracy <= 100000 ? accuracy : '',
    capturedAt: Number.isFinite(capturedAt) && capturedAt > 0 ? capturedAt : null,
    source: meta.source || (lat !== '' && lng !== '' ? 'saved' : 'manual'),
  });
  writeExpiringLocal('ingobia_location', state.location);
  state.draft.dropoffAddress = state.location.label;
  state.draft.dropoffLat = state.location.lat; state.draft.dropoffLng = state.location.lng;
  state.draft.dropoffPinConfirmed = state.location.pinConfirmed ? 'true' : '';
  state.draft.dropoffAccuracy = state.location.accuracy || '';
  state.draft.dropoffSavedAddressId = '';
  saveDraft();
}
function geoErrorMessage(error) {
  if (!window.isSecureContext) return 'الموقع يحتاج اتصالًا آمنًا. اكتب العنوان يدويًا.';
  if (error?.code === 1) return 'مفيش مشكلة. اكتب عنوانك بنفسك وهنكمل، أو فعّل إذن الموقع من إعدادات المتصفح لو حابب.';
  if (error?.code === 3) return 'تحديد الموقع أخذ وقتًا طويلًا. جرّب تاني أو اكتب العنوان يدويًا.';
  return 'معرفناش نحدد الموقع دلوقتي. اكتب العنوان يدويًا.';
}
const GPS_PLACEHOLDER = /^\s*(موقعي الحالي|موقع GPS\s*:.*)?\s*$/;
function showGeoAttribution(prefix, attribution) {
  if (!attribution || !state.geoStatus[prefix]) return;
  state.geoStatus[prefix] = { ...state.geoStatus[prefix], attribution };
  const el = document.querySelector(`[data-geo-status="${prefix}"]`);
  if (el && !el.querySelector('.geo-attribution')) {
    const small = document.createElement('small');
    small.className = 'geo-attribution'; small.dir = 'ltr'; small.textContent = attribution;
    el.appendChild(small);
  }
}
async function reverseGeocode(prefix, lat, lng, generation = geolocationGeneration) {
  if (!state.user || generation !== geolocationGeneration) return; // signed-in only; guests keep manual/GPS label
  const userId = state.user.id;
  let data;
  try {
    data = await api(`/api/places/reverse?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}`);
  } catch { return; } // address text is a bonus; never break the pin flow
  if (generation !== geolocationGeneration || state.user?.id !== userId) return;
  const address = String(data?.address || '').trim();
  showGeoAttribution(prefix, data?.attribution || '© OpenStreetMap contributors');
  if (!address || data?.fallback) return;
  if (prefix === 'home') {
    if (Number(state.location?.lat) !== lat || Number(state.location?.lng) !== lng) return;
    if (!GPS_PLACEHOLDER.test(state.location?.label || '')) return;
    setSavedLocation(address, lat, lng, false, {
      accuracy: state.location?.accuracy || '', capturedAt: state.location?.capturedAt || null, source: 'gps',
    });
    const input = document.getElementById('manual-location');
    if (input && GPS_PLACEHOLDER.test(input.value)) input.value = address;
    return;
  }
  if (prefix === 'address') {
    if (Number(state.addressPin?.lat) !== lat || Number(state.addressPin?.lng) !== lng) return;
    const input = document.querySelector('#saved-address-form [name="address"]');
    if (input && GPS_PLACEHOLDER.test(input.value)) {
      input.value = address;
      if (state.addressPin) state.addressPin.addressText = address;
    }
    return;
  }
  if (Number(state.draft[`${prefix}Lat`]) !== lat || Number(state.draft[`${prefix}Lng`]) !== lng) return;
  if (!GPS_PLACEHOLDER.test(state.draft[`${prefix}Address`] || '')) return;
  state.draft[`${prefix}Address`] = address;
  // Pin stays unconfirmed: the user still reviews and confirms it.
  saveDraft();
  const input = document.getElementById(`${prefix}-address`);
  if (input && GPS_PLACEHOLDER.test(input.value)) input.value = address;
}
function geolocate(prefix, retriedStale = false, generation = ++geolocationGeneration) {
  const manualTarget = prefix === 'home' ? document.getElementById('manual-location')
    : prefix === 'address' ? document.querySelector('#saved-address-form [name="address"]')
    : document.getElementById(`${prefix}-address`);
  if (!navigator.geolocation || !window.isSecureContext) {
    const message = geoErrorMessage(null);
    state.geoStatus[prefix] = { kind: 'error', message };
    toast(message); render(false); manualTarget?.focus(); return;
  }
  state.geoStatus[prefix] = { kind: 'loading', message: 'بنحدد موقعك…' };
  render(false);
  const viewAtStart = state.view;
  const userIdAtStart = state.user?.id || null;
  navigator.geolocation.getCurrentPosition((position) => {
    if (generation !== geolocationGeneration || state.view !== viewAtStart || (state.user?.id || null) !== userIdAtStart) return;
    const capturedAt = Number(position.timestamp);
    const ageMs = Number.isFinite(capturedAt) && capturedAt > 0 ? Date.now() - capturedAt : null;
    const ageUnknown = ageMs === null || ageMs < -60000;
    if ((ageUnknown || ageMs > 60000) && !retriedStale) { geolocate(prefix, true, generation); return; }
    const lat = Number(position.coords?.latitude); const lng = Number(position.coords?.longitude);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
      const message = 'معرفناش نحدد الموقع دلوقتي. اكتب العنوان يدويًا.';
      state.geoStatus[prefix] = { kind: 'error', message };
      toast(message); render(false); manualTarget?.focus(); return;
    }
    const rawAccuracy = Number(position.coords?.accuracy);
    const accuracy = Number.isFinite(rawAccuracy) && rawAccuracy > 0 && rawAccuracy <= 100000 ? rawAccuracy : '';
    const accuracyText = accuracy ? ` دقة الموقع حوالي ${Math.round(accuracy)} متر.` : ' دقة الموقع غير معروفة.';
    const lowAccuracy = accuracy === '' || accuracy > 100;
    const staleText = ageUnknown
      ? ' وقت القراءة غير معروف، راجع الدبوس قبل التأكيد.'
      : ageMs > 60000 ? ` القراءة من حوالي ${Math.round(ageMs / 60000)} دقيقة، راجع الدبوس قبل التأكيد.`
      : ageMs > 15000 ? ` القراءة من حوالي ${Math.round(ageMs / 1000)} ثانية.` : '';
    const lowAccuracyText = (lowAccuracy ? ' مكانك مش واضح، اتأكد من العنوان المكتوب أو اتحرك لمكان مفتوح وجرّب تاني.' : '') + staleText;
    const geoKind = lowAccuracy ? 'warn' : 'success';
    if (prefix === 'home') {
      const previousLabel = document.getElementById('manual-location')?.value ?? state.location?.label ?? '';
      setSavedLocation(GPS_PLACEHOLDER.test(previousLabel) ? 'موقعي الحالي' : previousLabel.trim(), lat, lng, false,
        { accuracy, capturedAt: ageUnknown ? null : capturedAt, source: 'gps' });
      state.geoStatus.home = { kind: geoKind, message: `اتحدد موقعك.${accuracyText}${lowAccuracyText} أكّد الدبوس داخل الطلب قبل الإرسال، أو عدّل العنوان يدويًا.` };
      state.locationEdit = true; render(false); toast('اتحدد موقعك. راجع العنوان');
      reverseGeocode('home', lat, lng, generation).catch(() => {});
      return;
    }
    if (prefix === 'address') {
      const before = document.getElementById('saved-address-form');
      const kept = before ? Object.fromEntries(['label', 'kind', 'address', 'notes'].map((name) => [name, before.querySelector(`[name="${name}"]`)?.value || ''])) : {};
      const keptDefault = Boolean(before?.querySelector('[name="isDefault"]')?.checked);
      state.addressPin = { lat, lng, accuracy, capturedAt: ageUnknown ? null : capturedAt, addressText: kept.address || '' };
      state.geoStatus.address = { kind: geoKind, message: `اتحدد دبوس العنوان.${accuracyText}${lowAccuracyText} اكتب العنوان وأكّد الدبوس قبل الحفظ.` };
      render(false);
      const form = document.getElementById('saved-address-form');
      if (form) {
        form.closest('details')?.setAttribute('open', '');
        for (const [name, value] of Object.entries(kept)) { const el = form.querySelector(`[name="${name}"]`); if (el) el.value = value; }
        const def = form.querySelector('[name="isDefault"]'); if (def) def.checked = keptDefault;
      }
      document.querySelector('#saved-address-form [name="address"]')?.focus();
      reverseGeocode('address', lat, lng, generation).catch(() => {});
      return;
    }
    syncDraftFromForm();
    state.draft[`${prefix}Lat`] = lat;
    state.draft[`${prefix}Lng`] = lng;
    state.draft[`${prefix}Accuracy`] = accuracy;
    state.draft[`${prefix}PinConfirmed`] = '';
    state.draft[`${prefix}SavedAddressId`] = '';
    if (!state.draft[`${prefix}Address`]) state.draft[`${prefix}Address`] = `موقع GPS: ${lat.toFixed(6)}, ${lng.toFixed(6)}`;
    state.geoStatus[prefix] = { kind: geoKind, message: `اتحدد موقعك.${accuracyText}${lowAccuracyText} راجع العنوان المكتوب وأكّد الدبوس.` };
    saveDraft(); render(false);
    document.getElementById(`${prefix}-pin-confirmed`)?.focus();
    reverseGeocode(prefix, lat, lng, generation).catch(() => {});
  }, (error) => {
    if (generation !== geolocationGeneration || state.view !== viewAtStart || (state.user?.id || null) !== userIdAtStart) return;
    const message = geoErrorMessage(error);
    state.geoStatus[prefix] = { kind: 'error', message };
    toast(message); render(false);
    const target = prefix === 'home' ? document.getElementById('manual-location')
      : prefix === 'address' ? document.querySelector('#saved-address-form [name="address"]')
      : document.getElementById(`${prefix}-address`);
    target?.focus();
  }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 });
}

document.addEventListener('invalid', (event) => {
  const field = event.target;
  if (!field || !field.validity || field.closest('#order-form')) return;
  event.preventDefault();
  // Browsers fire invalid once per bad field in DOM order; focusing each
  // one would land on the LAST error. Only the first marked field (or a
  // field before every marked one) takes focus.
  const fields = [...(field.form?.querySelectorAll('input,select,textarea') || [])];
  const earlierMarked = fields.slice(0, fields.indexOf(field))
    .some((other) => other.classList?.contains('field-invalid'));
  showFieldError(field, fieldValidationMessage(field), { focus: !earlierMarked });
}, true);
// Validate when the person leaves a field they actually filled (or one
// already marked wrong), never on every keystroke and never for merely
// tabbing through an untouched empty field.
document.addEventListener('focusout', (event) => {
  const field = event.target;
  if (!field?.validity || !field.form || field.type === 'hidden') return;
  if (field.checkValidity()) {
    if (field.classList.contains('field-invalid')) clearFieldError(field);
    return;
  }
  const filled = field.type === 'file' ? Boolean(field.files?.length)
    : field.type === 'checkbox' || field.type === 'radio' ? field.checked
    : String(field.value || '').trim() !== '';
  if (filled || field.classList.contains('field-invalid')) {
    showFieldError(field, fieldValidationMessage(field), { focus: false });
  }
});
// Registered before the main input/change handlers: Arabic-Indic digits in
// phone/code fields become Latin digits in place (nothing typed is erased),
// and every edit is remembered for the next repaint.
document.addEventListener('input', (event) => {
  const field = event.target;
  if (field?.id === 'captain-applications-search') { staffDocSearch(field); return; }
  if (!field?.form) return;
  if (isNumericFormField(field) && typeof field.value === 'string') {
    const normalized = normalizeFormDigits(field.value);
    if (normalized !== field.value) {
      const cursor = field.selectionStart;
      field.value = normalized;
      if (cursor !== null) {
        try { field.setSelectionRange(cursor, cursor); } catch { /* input type has no selection */ }
      }
    }
  }
  rememberUnsavedField(field);
});
document.addEventListener('change', (event) => {
  if (event.target?.form) rememberUnsavedField(event.target);
  const fileField = event.target;
  if (fileField?.matches?.('input[type="file"][name^="document_"]')) {
    const type = fileField.name.slice('document_'.length);
    const preview = fileField.closest('.document-upload')?.querySelector(`[data-document-preview="${type}"]`);
    const status = fileField.closest('.document-upload')?.querySelector(`[data-document-upload-status="${type}"]`);
    const file = fileField.files?.[0];
    if (preview) {
      preview.hidden = !file;
      if (file) preview.src = URL.createObjectURL(file);
    }
    if (status && file) status.textContent = 'اخترت صورة، احفظ عشان تترفع.';
  }
  const field = event.target;
  if (field?.classList?.contains('field-invalid')
    && (!field.checkValidity || field.checkValidity())) clearFieldError(field);
  field?.form?.querySelector(':scope > .form-error-summary')?.remove();
});
document.addEventListener('keydown', (event) => {
  const ordersTab = event.target?.closest?.('[role="tab"][data-orders-filter]');
  if (ordersTab && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
    const tabs = [...document.querySelectorAll('[role="tab"][data-orders-filter]')];
    const index = tabs.indexOf(ordersTab);
    if (index >= 0 && tabs.length) {
      event.preventDefault();
      // RTL: ArrowLeft moves to the next tab visually (next in DOM),
      // ArrowRight to the previous one. Activation is automatic, as
      // with click, and render() restores focus to the selected tab.
      const nextIndex = event.key === 'Home' ? 0
        : event.key === 'End' ? tabs.length - 1
          : (index + (event.key === 'ArrowLeft' ? 1 : -1) + tabs.length) % tabs.length;
      tabs[nextIndex].focus();
      tabs[nextIndex].click();
    }
    return;
  }
  if (!canUseAdminCommandPalette() || state.view !== 'admin') return;
  const input = document.getElementById('admin-action-search');
  if (!input) return;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    input.focus({ preventScroll: false });
    input.select();
    return;
  }
  const cards = [...document.querySelectorAll('#admin-action-results .admin-action-card')];
  if (event.target === input && event.key === 'Enter' && cards[0]) {
    event.preventDefault();
    cards[0].click();
  } else if (event.target === input && event.key === 'ArrowDown' && cards[0]) {
    event.preventDefault();
    cards[0].focus();
  } else if (event.target.classList?.contains('admin-action-card')
      && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
    event.preventDefault();
    const index = cards.indexOf(event.target);
    const next = event.key === 'ArrowDown'
      ? cards[Math.min(index + 1, cards.length - 1)]
      : (index > 0 ? cards[index - 1] : input);
    next?.focus();
  } else if (event.target === input && event.key === 'Escape' && input.value) {
    event.preventDefault();
    input.value = '';
    state.adminActionQuery = '';
    const results = document.getElementById('admin-action-results');
    if (results) results.innerHTML = adminActionSearchResultsHtml();
  }
});
document.addEventListener('input', (event) => {
  if (event.target.id === 'support-search') {
    state.supportQuery = event.target.value;
    const list = document.getElementById('support-thread-list');
    if (list) list.innerHTML = supportThreadListHtml();
    const chips = document.getElementById('support-active-chips');
    if (chips) chips.innerHTML = supportActiveChipsHtml();
  }
  if (event.target.id === 'support-message-body') {
    state.supportDraft = event.target.value;
    if (state.supportThread?.id) {
      if (event.target.value) supportReplyDrafts.set(supportReplyDraftKey(state.supportThread.id), event.target.value);
      else supportReplyDrafts.delete(supportReplyDraftKey(state.supportThread.id));
    }
  }
  if (event.target.id === 'points-count') {
    // Show a payable total only for the exact integer count that will
    // be submitted; never cap 101 or price 1.5 as if it were buyable.
    const points = Number(event.target.value);
    const total = document.getElementById('points-total');
    if (total) total.textContent = Number.isInteger(points) && points >= 1 && points <= 100
      ? `هتدفع ${egp(points * pointPrice())} مقابل ${points} نقطة. مفيش رسوم تانية.`
      : 'اكتب عددًا صحيحًا من 1 إلى 100 نقطة وهنحسب الإجمالي.';
  }
  if (event.target.id === 'support-new-subject') { state.supportNewDraft.subject = event.target.value; saveSupportNewDraft(); }
  if (event.target.id === 'support-new-body') { state.supportNewDraft.body = event.target.value; saveSupportNewDraft(); }
  if (event.target.id === 'admin-action-search') {
    state.adminActionQuery = event.target.value;
    const results = document.getElementById('admin-action-results');
    if (results) results.innerHTML = adminActionSearchResultsHtml();
  }
  if (event.target.id === 'captain-fee-search') {
    state.captainFeeQuery = event.target.value;
    scheduleAdminUserSearch('captains');
    const results = document.getElementById('captain-fee-captain-results');
    if (results) results.innerHTML = captainFeeCaptainResultsHtml();
  }
  if (event.target.id === 'captain-fee-value') { state.captainFeeValue = event.target.value; state.captainFeeConfirm = false; syncChoiceChips('[data-action="captain-fee-value"]', event.target.value, true); }
  if (event.target.id === 'captain-fee-reason') { state.captainFeeReason = event.target.value; state.captainFeeConfirm = false; syncChoiceChips('[data-action="captain-fee-reason-chip"]', event.target.value); }
  if (event.target.id === 'captain-fee-cancel-reason') state.captainFeeCancelReason = event.target.value;
  if (event.target.id.startsWith('cancel-reason-')) {
    state.cancelReason = event.target.value;
    const confirmButton = document.querySelector('[data-action="cancel-order-confirm"]');
    if (confirmButton) confirmButton.disabled = state.cancelReason.trim().length < 3 || state.cancelBusy;
  }
  if (event.target.id.startsWith('dispute-reason-')) {
    state.disputeReason = event.target.value;
    const confirmButton = document.querySelector('[data-action="dispute-order-confirm"]');
    if (confirmButton) confirmButton.disabled = state.disputeReason.trim().length < 3 || state.disputeBusy;
  }
  if (event.target.id === 'captain-fee-orders-search') {
    state.captainFeeOrdersQuery = event.target.value;
    state.captainOrderFeeConfirm = false;
    state.captainFeeOrdersLoading = true;
    const count = document.getElementById('captain-fee-orders-count');
    if (count) count.textContent = 'بندوّر في طلبات الكابتن… النتائج اللي تحت لسه بتتحدث.';
    scheduleCaptainFeeOrdersSearch();
  }
  if (event.target.id === 'captain-order-fee-value') {
    state.captainOrderFeeValue = event.target.value; state.captainOrderFeeConfirm = false;
    syncChoiceChips('[data-action="captain-order-fee-value"]', event.target.value, true);
    const order = captainOrders(selectedCaptainFeeUser())
      .find((item) => String(item.id) === String(state.captainOrderFeeId));
    if (order) scheduleCaptainOrderFeePreview(order);
  }
  if (event.target.id === 'captain-order-fee-reason') { state.captainOrderFeeReason = event.target.value; state.captainOrderFeeConfirm = false; }
  if (event.target.id === 'captain-order-fee-manager-note') { state.captainOrderFeeManagerNote = event.target.value; state.captainOrderFeeConfirm = false; }
  if (event.target.id === 'power-user-search') {
    state.powerUserQuery = event.target.value;
    scheduleAdminUserSearch('users');
    const list = document.getElementById('power-users-list');
    if (list) list.innerHTML = powerUsersListHtml();
  }
  if (event.target.id === 'power-capability-search') {
    state.powerCapabilityQuery = event.target.value;
    const matrix = document.getElementById('capability-matrix');
    if (matrix) matrix.innerHTML = capabilityMatrixHtml();
  }
  if (event.target.id === 'power-capability-reason') { state.powerCapabilityReason = event.target.value; syncChoiceChips('[data-action="capability-reason-chip"]', event.target.value); }
  if (event.target.closest?.('#accounting-adjustment-form') && event.target.name) {
    // Keep the settlement draft across re-renders; any edit invalidates
    // the preview so confirmation always matches the shown values.
    state.accountingAdjustmentDraft[event.target.name] = event.target.value;
    if (state.accountingAdjustmentPreview) {
      state.accountingAdjustmentPreview = null;
      document.getElementById('accounting-adjustment-preview')?.remove();
      const submit = event.target.form?.querySelector('button:not([type])');
      if (submit) submit.textContent = 'معاينة التسوية قبل التنفيذ';
    }
  }
  if (event.target.id === 'power-capability-subject-search') {
    state.powerCapabilitySubjectQuery = event.target.value;
    scheduleAdminUserSearch('capability');
    const results = document.getElementById('capability-subject-results');
    if (results) results.innerHTML = capabilitySubjectResultsHtml();
  }
  if (event.target.id === 'home-query') {
    state.homeQuery = event.target.value;
    const clear = event.target.form?.querySelector('[data-action="clear-home-search"]');
    if (clear) clear.hidden = !event.target.value;
  }
  if (event.target.classList && event.target.classList.contains('field-invalid')) clearFieldError(event.target);
  event.target.form?.querySelector(':scope > .form-error-summary')?.remove();
  if (event.target.closest?.('#saved-address-form') && event.target.name === 'address'
    && state.addressPin && event.target.value !== (state.addressPin.addressText || '')) {
    // The pin belongs to the address text present at capture (or the
    // reverse-geocoded label). Editing that text must not silently keep
    // exact coordinates for a different place.
    state.addressPin = null;
    state.geoStatus.address = { kind: 'warn', message: 'غيّرت العنوان، فشيلنا دبوس الموقع السابق. حدّد موقعك تاني أو احفظ العنوان يدويًا من غير دبوس.' };
    const form = event.target.form;
    for (const name of ['lat', 'lng']) {
      const hidden = form.querySelector(`[name="${name}"]`);
      if (hidden) hidden.value = '';
    }
    form.querySelector('.pin-confirm')?.remove();
    const status = form.querySelector('[data-geo-status="address"]');
    if (status) { status.className = 'geo-status warn'; status.textContent = state.geoStatus.address.message; }
  }
  if (event.target.closest('#order-form')) {
    if (['passengerName','passengerPhone'].includes(event.target.name) && state.draft.savedPassengerId) {
      // Editing a saved passenger's name/phone makes this a new
      // passenger for this order; detach the saved id so the server
      // never receives a hybrid identity.
      const savedPassenger = state.savedPassengers.find((item) => String(item.id) === String(state.draft.savedPassengerId));
      const savedValue = event.target.name === 'passengerName' ? savedPassenger?.name : (savedPassenger?.phone || '');
      if (!savedPassenger || event.target.value !== savedValue) {
        state.draft.savedPassengerId = '';
        const select = event.target.form?.querySelector('#saved-passenger');
        if (select) select.value = '';
      }
    }
    if (['pickupAddress','dropoffAddress'].includes(event.target.name)) {
      const prefix = event.target.name.replace('Address','');
      if (state.draft[prefix+'Address'] !== event.target.value) { state.draft[prefix+'Lat']=''; state.draft[prefix+'Lng']=''; state.draft[prefix+'PinConfirmed']=''; state.draft[prefix+'SavedAddressId']=''; state.draft[prefix+'Accuracy']=''; const f=event.target.form; if(f){['Lat','Lng','Accuracy','SavedAddressId'].forEach(k=>{const el=f.querySelector(`[name="${prefix}${k}"]`); if(el)el.value='';}); const cb=f.querySelector(`#${prefix}-pin-confirmed`); if(cb)cb.checked=false;} }
    }
    syncDraftFromForm();
    const hasPurchaseEstimate = String(state.draft.purchaseEstimate ?? '').trim() !== '';
    const purchase = hasPurchaseEstimate ? Number(state.draft.purchaseEstimate) : 0;
    const fare = Number(state.draft.proposedFare || 0);
    const total = document.getElementById('order-total');
    const hint = document.getElementById('fare-hint');
    const isPurchaseDraft = state.draft.type === 'purchase';
    if (total) total.textContent = isPurchaseDraft ? (hasPurchaseEstimate ? egp(purchase + fare) : 'لسه ناقص حد المشتريات') : egp(fare);
    const stickyTotal = document.getElementById('sticky-total');
    if (stickyTotal) stickyTotal.textContent = isPurchaseDraft ? (hasPurchaseEstimate ? egp(purchase + fare) : 'لسه ناقص حد المشتريات') : egp(fare);
    const note = document.getElementById('total-note');
    if (note) note.textContent = isPurchaseDraft ? (hasPurchaseEstimate ? 'حد المشتريات + أجرة الكابتن. السعر الفعلي ممكن يقل، وأي زيادة محتاجة موافقتك قبل الشراء.' : 'الإجمالي هيظهر بعد ما تكتب حد المشتريات.') : 'الإجمالي أجرة التوصيل فقط.';
    if (hint) hint.textContent = fare < 30 ? 'أقل أجرة 30 ج.' : fareAbove200Hint(fare) || (state.draft.type === 'ride' ? 'الكابتن يقبل أجرتك أو يفاوض، وأنت تختار.' : isPurchaseDraft ? 'حد المشتريات لوحده، وأجرة الكابتن لوحدها.' : 'أجرة التوصيل فقط؛ مفيش قيمة شحنة أو فاتورة.');
    document.querySelectorAll('[data-fare-value]').forEach((button) => { const active = Number(button.dataset.fareValue) === fare; button.classList.toggle('active', active); button.setAttribute('aria-pressed', String(active)); });
    const other = document.querySelector('[data-fare-other]');
    if (other) { other.classList.toggle('active', fare > 105); other.setAttribute('aria-pressed', String(fare > 105)); }
  }
  if (event.target.matches('.negotiate-form input[name="fare"]')) {
    const fare = Number(event.target.value || 0);
    const calc = fare >= 30 ? captainFeePreview(fare) : null;
    const preview = event.target.closest('form').querySelector('.negotiate-net');
    if (preview) preview.textContent = fare < 30 ? 'أقل أجرة 30 ج' : calc ? captainFeePreviewText(calc) : fareAbove200Hint(fare) || 'الصافي غير محدد حاليًا لأن مفيش شريحة رسوم للأجرة دي.';
  }
});

document.addEventListener('change', async (event) => {
  if (event.target.id === 'support-new-category') { state.supportNewDraft.category = event.target.value; saveSupportNewDraft(); }
  if (event.target.id === 'support-new-order') { state.supportNewDraft.orderId = event.target.value; saveSupportNewDraft(); }
  if (event.target.id === 'support-internal') {
    state.supportInternal = Boolean(event.target.checked && canUseInternalNotes());
    event.target.checked = state.supportInternal;
    const body = document.getElementById('support-message-body');
    if (body) body.placeholder = state.supportInternal ? 'اكتب ملاحظة للفريق بس…' : 'اكتب رسالتك…';
    const submit = event.target.form?.querySelector('button:not([type])');
    if (submit) submit.textContent = state.supportInternal ? 'احفظ الملاحظة الداخلية' : 'ابعت الرسالة';
    return;
  }
  if (event.target.id === 'power-order-action-type') {
    const action = event.target.value;
    const captain = document.getElementById('power-order-action-captain');
    const percent = document.getElementById('power-order-action-percent');
    const managerNote = document.getElementById('power-order-action-manager-note');
    if (captain) captain.required = action === 'reassign';
    if (percent) percent.required = action === 'refund_fee';
    if (managerNote) managerNote.required = action === 'refund_fee' && isSupportRole();
    return;
  }
  if (event.target.classList?.contains('capability-toggle')) {
    const toggle = event.target;
    const row = capabilityModel().rows.find((item) => item.key === toggle.dataset.capability);
    if (!row || row.locked) { toggle.checked = Boolean(row?.desiredOn); return; }
    if (toggle.checked === row.directOn) delete state.powerCapabilityPending[row.key];
    else state.powerCapabilityPending[row.key] = toggle.checked;
    state.powerCapabilityMessage = '';
    render(false);
    return;
  }
  const savedSel = event.target.closest?.('[data-saved-address-prefix]');
  if (savedSel) {
    syncDraftFromForm(); const prefix = savedSel.dataset.savedAddressPrefix;
    const a = state.savedAddresses.find((x) => String(x.id) === savedSel.value);
    if (a) { state.draft[prefix+'Address']=a.address; state.draft[prefix+'Lat']=a.lat ?? ''; state.draft[prefix+'Lng']=a.lng ?? '';
      state.draft[prefix+'PinConfirmed']=a.pinConfirmed ? '1' : ''; state.draft[prefix+'SavedAddressId']=a.id; state.draft[prefix+'Accuracy']=''; const f=event.target.form; if(f){['Lat','Lng','Accuracy','SavedAddressId'].forEach(k=>{const el=f.querySelector(`[name="${prefix}${k}"]`); if(el)el.value='';}); const cb=f.querySelector(`#${prefix}-pin-confirmed`); if(cb)cb.checked=false;} }
    else state.draft[prefix+'SavedAddressId']='';
    saveDraft(); render(); return;
  }
  if (event.target.id === 'saved-passenger') {
    syncDraftFromForm();
    const passenger = state.savedPassengers.find((item) => String(item.id) === event.target.value);
    if (passenger) Object.assign(state.draft, { savedPassengerId: passenger.id, passengerGender: passenger.gender, passengerRelationship: passenger.relationship || '', passengerName: passenger.name, passengerPhone: passenger.phone || '' });
    else state.draft.savedPassengerId = '';
    saveDraft(); render();
  }
});
document.addEventListener('toggle', (event) => {
  if (event.target.classList?.contains('ride-advanced')) {
    state.rideAdvancedOpen = Boolean(event.target.open);
    return;
  }
  const group = event.target.closest?.('[data-capability-group]');
  if (!group || !group.open) return;
  state.powerCapabilityOpenGroup = group.dataset.capabilityGroup;
  document.querySelectorAll('[data-capability-group]').forEach((item) => {
    if (item !== group) item.open = false;
  });
}, true);
document.addEventListener('click', async (event) => {
  const viewButton = event.target.closest('[data-view]');
  if (viewButton) { event.preventDefault(); setView(viewButton.dataset.view); return; }
  const roleButton = event.target.closest('[data-register-role]');
  if (roleButton) { state.registerRole = roleButton.dataset.registerRole; render(); return; }
  const preferenceButton = event.target.closest('[data-captain-preference]');
  if (preferenceButton && !preferenceButton.disabled) {
    syncDraftFromForm(); state.draft.preferredCaptainGender = preferenceButton.dataset.captainPreference;
    saveDraft(); render(); return;
  }
  const passengerPreset = event.target.closest('[data-passenger-preset]');
  if (passengerPreset) {
    syncDraftFromForm(); const rel = passengerPreset.dataset.passengerPreset;
    state.draft.passengerRelationship = rel; state.draft.savedPassengerId = '';
    const auto = { son:'male', husband:'male', daughter:'female', wife:'female', self: state.user?.gender || '' }[rel];
    if (auto) state.draft.passengerGender = auto;
    if (rel === 'self' && state.user?.name) state.draft.passengerName = state.user.name;
    saveDraft(); render(); if (rel === 'other') document.getElementById('passenger-name')?.focus(); return;
  }
  const passengerGenderButton = event.target.closest('[data-passenger-gender]');
  if (passengerGenderButton) { syncDraftFromForm(); state.draft.passengerGender = passengerGenderButton.dataset.passengerGender; state.draft.savedPassengerId=''; saveDraft(); render(); return; }
  const vehicleButton = event.target.closest('[data-vehicle-type]');
  if (vehicleButton) {
    syncDraftFromForm();
    const previousVehicleType = state.draft.vehicleType || 'taxi';
    state.draft.vehicleType = vehicleButton.dataset.vehicleType;
    const capacity = ({ taxi: 4, private_car: 4, microbus: 14, motorcycle: 1 })[state.draft.vehicleType];
    if (state.draft.vehicleType === 'motorcycle') {
      // Advanced passenger details open for the motorcycle safety choice.
      // Preserve a multi-passenger count for a later switch back instead
      // of clamping it away; every other advanced value stays in draft.
      if (Number(state.draft.passengerCount || 1) > 1) {
        state.ridePassengerCountBeforeMotorcycle = String(state.draft.passengerCount);
      }
      state.draft.passengerCount = '1';
      state.rideAdvancedOpen = true;
    } else {
      if (previousVehicleType === 'motorcycle') {
        if (state.ridePassengerCountBeforeMotorcycle) {
          state.draft.passengerCount = String(Math.min(
            capacity, Number(state.ridePassengerCountBeforeMotorcycle) || 1));
          state.ridePassengerCountBeforeMotorcycle = '';
        }
        state.rideAdvancedOpen = false;
      }
      if (Number(state.draft.passengerCount || 1) > capacity) state.draft.passengerCount = String(capacity);
    }
    saveDraft(); render(); return;
  }
  const filterButton = event.target.closest('[data-orders-filter]');
  if (filterButton) { state.ordersFilter = filterButton.dataset.ordersFilter; render(); return; }
  const captainTypeButton = event.target.closest('[data-captain-order-type]');
  if (captainTypeButton) { state.captainOrderTypeFilter = captainTypeButton.dataset.captainOrderType; render(); return; }
  const captainSortButton = event.target.closest('[data-captain-order-sort]');
  if (captainSortButton) {
    state.captainOrderSort = captainSortButton.dataset.captainOrderSort === 'fare' ? 'fare' : 'newest';
    render(); return;
  }
  const typeButton = event.target.closest('[data-order-type]');
  if (typeButton) { syncDraftFromForm(); state.draft.type = typeButton.dataset.orderType; state.draft.purchaseEstimate = state.draft.type === 'purchase' ? (String(state.draft.purchaseEstimate) === '0' ? '' : state.draft.purchaseEstimate) : '0'; saveDraft(); render(); return; }
  const fareOther = event.target.closest('[data-fare-other]');
  if (fareOther) {
    const input = document.getElementById('proposed-fare');
    if (input) { input.placeholder='اكتب أجرة أكبر من 105'; if (Number(input.value||0)<=105) input.value=''; input.focus(); input.select?.(); }
    return;
  }
  const fareButton = event.target.closest('[data-fare-value]');
  if (fareButton) {
    const input = document.getElementById('proposed-fare');
    input.value = fareButton.dataset.fareValue;
    input.dispatchEvent(new Event('input', { bubbles: true })); return;
  }
  const negotiatePlus = event.target.closest('[data-negotiate-plus]');
  if (negotiatePlus) {
    const form = negotiatePlus.closest('form');
    const input = form.querySelector('[name="fare"]');
    input.value = Number(form.dataset.proposed || 0) + Number(negotiatePlus.dataset.negotiatePlus);
    input.dispatchEvent(new Event('input', { bubbles: true })); return;
  }
  const placeButton = event.target.closest('[data-place-index]');
  if (placeButton) {
    const place = state.places[Number(placeButton.dataset.placeIndex)];
    syncDraftFromForm();
    state.draft.pickupAddress = place.name; state.draft.pickupLat = place.lat; state.draft.pickupLng = place.lng;
    state.draft.placeName = place.shortName || place.name.split(',')[0]; state.draft.pickupPinConfirmed=''; state.draft.pickupAccuracy=''; state.draft.pickupSavedAddressId=''; saveDraft(); render(); return;
  }
  const recentBtn = event.target.closest('[data-recent-place]');
  if (recentBtn) {
    const place = state.recentPlaces.find((x) => String(x.orderId)===recentBtn.dataset.recentPlace && x.kind===recentBtn.dataset.recentKind);
    if (place) { const prefix = recentBtn.dataset.recentPrefix || 'pickup';
      const patch = { [prefix+'Address']: place.address, [prefix+'Lat']: place.lat ?? '', [prefix+'Lng']: place.lng ?? '',
        [prefix+'PinConfirmed']: place.pinConfirmed ? '1' : '', [prefix+'SavedAddressId']: '', [prefix+'Accuracy']: place.accuracy ?? '' };
      if (prefix==='pickup' && place.orderType!=='ride') patch.placeName = place.name;
      if (state.view==='create') { syncDraftFromForm(); Object.assign(state.draft, patch); saveDraft(); render(); }
      else startCreate({ type: place.orderType==='ride'?'purchase':undefined, ...patch }, 1);
    }
    return;
  }
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const action = button.dataset.action;
  // Double-tap guard for click actions (forms have their own): a second
  // tap on the same button while the first is in flight is ignored, so
  // accept/approve/delete/admin actions never send twice. Actions that
  // re-render replace the button, so the next deliberate tap is fresh.
  if (button.dataset.busy === '1') return;
  button.dataset.busy = '1';
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  try {
    if (action === 'term-help') { state.termHelp = button.dataset.help || TERM_HELP[button.dataset.term] || ''; render(false); return; }
    if (action === 'term-help-close') { state.termHelp = ''; render(false); return; }
    if (action === 'show-more-cards') { const k = button.dataset.key; state.cardLimits[k] = (state.cardLimits[k] || 10) + 10; render(false); return; }
    if (action === 'support-scope-chip') { state.supportScopeFilter = button.dataset.scope || 'all'; render(false); return; }
    if (action === 'support-mode') { state.supportInternal = button.dataset.mode === 'note'; render(false); return; }
    if (action === 'reload-app') { location.reload(); return; }
    if (action === 'retry-legal') { window.__ingobiaRetryLegal?.(); return; }
    if (action === 'retry-admin-legacy') { window.__ingobiaRetryAdminLegacy?.(); return; }
    if (action === 'retry-staff') { window.__ingobiaRetryStaff?.(); return; }
    if (action === 'load-invoice') {
      const orderId = button.dataset.order || '';
      if (!orderId || state.invoiceLoadingIds.includes(orderId)) return;
      state.invoiceLoadingIds = [...state.invoiceLoadingIds, orderId]; render(false);
      try {
        const data = await api(`/api/orders/${encodeURIComponent(orderId)}`);
        const invoiceData = safeImageDataUrl(data.order?.invoiceData);
        if (!invoiceData) throw new Error('صورة الفاتورة مش متاحة دلوقتي.');
        const applyInvoice = (rows) => asArray(rows).map((row) => (
          String(row.id) === String(orderId) ? { ...row, invoiceData, hasInvoice: true } : row));
        state.myOrders = applyInvoice(state.myOrders);
        state.openOrders = applyInvoice(state.openOrders);
        if (state.admin?.orders) state.admin = { ...state.admin, orders: applyInvoice(state.admin.orders) };
        if (state.powerOverview?.orders) {
          state.powerOverview = { ...state.powerOverview, orders: applyInvoice(state.powerOverview.orders) };
        }
      } catch (error) {
        toast(friendlyErrorMessage(error, 'ما قدرناش نحمّل صورة الفاتورة. جرّب تاني.'), 'error');
      } finally {
        state.invoiceLoadingIds = state.invoiceLoadingIds.filter((id) => id !== orderId);
        render(false);
      }
      return;
    }
    if (action === 'orders-refresh') {
      if (state.ordersRefreshing) return;
      const focus = focusDescriptor(button);
      state.ordersRefreshing = true; render(false);
      try {
        await loadOrders({ extras: false });
        if (state.myOrdersError || state.openOrdersError || state.adminError) toast(state.myOrdersError || state.openOrdersError || state.adminError, 'error');
        else toast('اتحدثت الطلبات', 'success');
      } catch (error) {
        toast(friendlyErrorMessage(error, 'ما قدرناش نحدّث الطلبات. جرّب تاني.'), 'error');
      } finally {
        state.ordersRefreshing = false; render(false); restoreFocus(focus);
      }
      return;
    }
    if (action === 'support-for-order') {
      const orderId = button.dataset.order || '';
      const reason = button.dataset.reason || 'عندي مشكلة في الطلب ومحتاج مساعدة.';
      state.supportNewDraft = {
        ...state.supportNewDraft,
        category: SUPPORT_CATEGORY_LABELS[button.dataset.category] ? button.dataset.category : 'order',
        orderId,
        body: state.supportNewDraft.body?.trim() ? state.supportNewDraft.body : reason,
      };
      saveSupportNewDraft();
      state.supportThread = null;
      setView('support');
      return;
    }
    if (action === 'rankings-retry') {
      if (state.rankingsLoading) return;
      const loading = loadRankings();
      render(false);
      await loading;
      render(false);
      return;
    }
    if (action === 'captain-profile-open') {
      const captainId = button.dataset.id || '';
      if (!captainId) return;
      state.captainProfileReturn = state.view === 'captainProfile'
        ? state.captainProfileReturn : state.view;
      state.captainProfileId = captainId;
      state.captainProfile = null;
      state.captainProfileError = '';
      setView('captainProfile');
      await loadCaptainProfile(captainId);
      return;
    }
    if (action === 'captain-profile-retry') {
      state.captainProfileError = '';
      render(false);
      await loadCaptainProfile(state.captainProfileId);
      return;
    }
    if (action === 'captain-applications-retry') {
      await loadCaptainApplications({ force: true });
      return;
    }
    if (action === 'point-purchase-check') {
      // Resolve an interrupted purchase from the server record itself:
      // found = that exact purchase (never a second one), not found =
      // resubmitting the same form reuses the same attempt key once.
      if (state.pointPurchaseChecking) return;
      restorePointPurchaseAttempt();
      const attempt = state.pointPurchaseAttempt;
      if (!attempt) { state.pointPurchaseUncertain = false; render(false); return; }
      state.pointPurchaseChecking = true; render(false);
      try {
        const result = await api('/api/captain/points');
        const purchase = (result.purchases || []).find((row) => row.idempotency_key === attempt.idempotencyKey);
        if (purchase) {
          clearPointPurchaseAttempt();
          toast(purchase.status === 'confirmed' ? 'طلب الشراء مؤكد والنقاط اتضافت.'
            : purchase.status === 'pending' ? `طلب الشراء مسجل بـ${egp(purchase.amount)} وبانتظار تأكيد الدفع.`
            : 'طلب الشراء مسجل وحالته اتحدثت في حسابك.', 'success');
          await refresh();
        } else {
          state.pointPurchaseCheckedMissing = true;
          toast('لسه مش ظاهر عندنا. اضغط «اشتري نقاط» بنفس البيانات وهنسجله مرة واحدة من غير تكرار.');
        }
      } catch (error) {
        toast(friendlyErrorMessage(error, 'مقدرناش نتأكد دلوقتي. جرّب «اسأل تاني» لما النت يرجع.'), 'error');
      } finally {
        state.pointPurchaseChecking = false; render(false);
      }
      return;
    }
    if (action === 'toggle-install-help') { state.installHelpOpen = !state.installHelpOpen; render(false); return; }
    if (action === 'install-app') {
      const prompt = state.installPrompt;
      if (!prompt) { state.installHelpOpen = true; render(false); return; }
      state.installPrompt = null;
      try {
        await prompt.prompt();
        const choice = await prompt.userChoice.catch(() => null);
        if (choice?.outcome === 'accepted') { clearInstallDeferral(); toast('بدأ تثبيت انجوبيا'); }
        else { deferInstallPrompt(); state.installHelpOpen = true; }
      } catch {
        state.installHelpOpen = true;
        toast('المتصفح ما فتحش نافذة التثبيت. شوف الطريقة اليدوية لجهازك.');
      }
      render(false); return;
    }
    if (action === 'clear-home-search') {
      state.homeQuery = '';
      const input = document.getElementById('home-query');
      if (input) { input.value = ''; input.focus(); }
      button.hidden = true; return;
    }
    if (action === 'dismiss-update') {
      state.updateDismissedVersion = Number(button.dataset.version || 0);
      state.updateDeferredUntil = Date.now() + UPDATE_DEFER_MS;
      safeStorageSet('ingobia_update_dismissed_version', String(state.updateDismissedVersion));
      safeStorageSet('ingobia_update_deferred_until', String(state.updateDeferredUntil));
      render(false); return;
    }
    if (action === 'copy-site-link') {
      const url = 'https://ingobia.pages.dev/';
      try { await navigator.clipboard.writeText(url); toast('اتنسخ رابط انجوبيا. الصقه في المتصفح'); }
      catch { window.prompt('انسخ رابط انجوبيا وافتحه في المتصفح', url); }
      return;
    }
    if (action === 'dismiss-install') {
      deferInstallPrompt(); render(false); return;
    }
    if (action === 'marketing-open') {
      marketingPromptChoice(button.dataset.prompt, 'quiet');
      setView(button.dataset.target); return;
    }
    if (action === 'marketing-quiet') { marketingPromptChoice(button.dataset.prompt, 'quiet'); render(false); return; }
    if (action === 'marketing-hide') { marketingPromptChoice(button.dataset.prompt, 'hide'); render(false); toast('تمام، مش هنعرض ده تاني. تقدر توصله من حسابك في أي وقت.'); return; }
    if (action === 'onboarding-skip') { finishOnboarding(button.dataset.role); render(false); return; }
    if (action === 'onboarding-next') {
      advanceOnboarding(button.dataset.role); render(false);
      document.querySelector('[data-action="onboarding-next"]')?.focus({ preventScroll: true });
      return;
    }
    if (action === 'toggle-location') { state.locationEdit = !state.locationEdit; render(); return; }
    if (action === 'geo-home') { geolocate('home'); return; }
    if (action === 'geo-address') { geolocate('address'); return; }
    if (action === 'use-saved-address') { const a=state.savedAddresses.find(x=>String(x.id)===button.dataset.id);
      if(a){ setSavedLocation(a.address, a.lat, a.lng, a.pinConfirmed); state.locationEdit=false; toast('اخترنا '+a.label+' للتوصيل'); render(); } return; }
    if (action === 'default-address') { await api('/api/me/addresses/'+button.dataset.id+'/default',{method:'POST',body:{}}); await loadOrders(); render(false); toast('بقى العنوان الأساسي'); return; }
    if (action === 'delete-address') { const target = state.savedAddresses.find((a) => String(a.id) === String(button.dataset.id)); if (!confirm(`تحذف العنوان المحفوظ «${target?.label || 'ده'}» نهائيًا من عناوينك المحفوظة؟ سجل طلباتك السابقة مش هيتغير، وتقدر تحفظه من جديد.`)) return; await api('/api/me/addresses/'+button.dataset.id,{method:'DELETE'}); state.savedAddresses = state.savedAddresses.filter((a) => String(a.id) !== String(button.dataset.id)); for (const prefix of ['pickup','dropoff']) if (String(state.draft[`${prefix}SavedAddressId`] || '') === String(button.dataset.id)) state.draft[`${prefix}SavedAddressId`] = ''; if (target && state.location?.label === target.address) { state.location = null; safeStorageRemove('ingobia_location'); } saveDraft(); await loadOrders(); render(false); toast('اتحذف العنوان'); return; }
    if (action === 'start-purchase') { startCreate({ type: 'purchase', purchaseEstimate: String(state.draft.purchaseEstimate) === '0' ? '' : state.draft.purchaseEstimate }); return; }
    if (action === 'start-delivery') { startCreate({ type: 'pickup_delivery', purchaseEstimate: '0' }); return; }
    if (action === 'start-ride') { startCreate({ type: 'ride', purchaseEstimate: '0', passengerCount: state.draft.passengerCount || '1' }); return; }
    if (action === 'toggle-theme') { applyTheme(currentTheme() === 'dark' ? 'light' : 'dark', true); render(); return; }
    if (action === 'set-theme') { applyTheme(button.dataset.themePref, true); render(false); return; }
    if (action === 'shortcut') { startCreate(JSON.parse(button.dataset.patch)); return; }
    if (action === 'skip-rating') {
      safeStorageSet(ratingSkipKey(button.dataset.order), '1');
      render(false); toast('تمام. مش هنسألك تاني على الأوردر ده.');
      return;
    }
    if (action === 'reorder') {
      const order = state.myOrders.find((o) => o.id === button.dataset.order);
      // Open on the location-review step (ride: 1, others: 2); the price
      // step follows with fare/estimate blank for a fresh decision.
      if (order) startCreate(reorderDraft(order), order.type === 'ride' ? 1 : 2, { reorderReview: true });
      toast('راجع الموقع الأول، وبعدين اكتب السعر من جديد.');
      return;
    }
    if (action === 'recent-place') {
      const order = state.myOrders.find((o) => o.id === button.dataset.order);
      if (order) startCreate({
        placeName: order.placeName, pickupAddress: order.pickupAddress,
        pickupLat: order.pickupLat || '', pickupLng: order.pickupLng || '',
      }, 1);
      return;
    }
    if (action === 'create-back') {
      cancelGeolocationRequests(); syncDraftFromForm();
      if (state.createStep > 1) { state.createStep -= 1; saveCreateResume(); render(); } else setView('home');
      return;
    }
    if (action === 'create-prev') { cancelGeolocationRequests(); syncDraftFromForm(); state.createStep -= 1; saveCreateResume(); render(); return; }
    if (action === 'create-next') {
      cancelGeolocationRequests();
      if (validateStep(state.createStep)) { state.createStep += 1; saveCreateResume(); render(); window.scrollTo({ top: 0 }); }
      return;
    }
    if (action === 'copy-referral' || action === 'share-referral') {
      const code = state.user?.referralCode || '';
      const text = `سجل ككابتن في انجوبيا بكود الدعوة ${code}. بعد توثيقك وأول طلب تخلصه، كل واحد فينا ياخد إعفاء رسوم 15 طلب.`;
      if (action === 'share-referral' && navigator.share) {
        try { await navigator.share({ title: 'كود دعوة انجوبيا', text }); return; }
        catch (error) { if (error?.name === 'AbortError') return; }
      }
      // Copy is local, so it works with no connection; never claim a
      // copy that the browser refused.
      try {
        if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable');
        await navigator.clipboard.writeText(action === 'share-referral' ? text : code);
        toast('اتنسخ كود الدعوة');
      } catch { toast('معرفناش ننسخ الكود. اكتبه زي ما هو ظاهر قدامك.'); }
      return;
    }
    if (action === 'google-cancel') {
      clearGooglePending(); void signOutFirebaseLocal(); state.googleAttemptId = null; state.googleAuthState = 'failed'; state.googleAuthError = 'محاولة الدخول اتلغت. تقدر تجرب تاني.'; showAuthWithoutJump();
      toast('محاولة الدخول اتلغت. تقدر تجرب تاني.');
      return;
    }
    if (action === 'appeal-google') {
      const identifier = document.getElementById('appeal-identifier')?.value?.trim() || '';
      const message = document.getElementById('appeal-message')?.value?.trim() || '';
      if (!identifier) { fieldErrorToast('appeal-identifier', 'اكتب بريدك أو رقمك الأول.'); return; }
      if (message.length < 10) { fieldErrorToast('appeal-message', 'اكتب اعتراضك في 10 حروف على الأقل.'); return; }
      // Draft (never the password) survives the mobile Google redirect.
      state.banAppealDraft = { identifier, body: message }; saveBanAppealDraft();
      if (!window.ingobiaGoogleSignIn && !window.ingobiaGoogleCurrentToken) { toast('تسجيل Google غير متاح حاليًا؛ جرّب كلمة المرور لو عندك.'); return; }
      button.disabled = true; button.setAttribute('aria-busy', 'true');
      try {
        // After a redirect return the Firebase user is already restored;
        // use that token instead of redirecting away a second time.
        let idToken = window.ingobiaGoogleCurrentToken ? await window.ingobiaGoogleCurrentToken().catch(() => null) : null;
        if (!idToken) idToken = await window.ingobiaGoogleSignIn();
        if (!idToken) { toast('أكمل اختيار حساب Google، وبعد ما ترجع دوس «ابعت الاعتراض بحساب Google» تاني — كلامك محفوظ.'); return; }
        const result = await api('/api/support/appeal', { method: 'POST', skipAuthRefresh: true, body: { identifier, idToken, message } });
        clearBanAppealDraft();
        state.banAppealMessage = result.duplicatePrevented
          ? 'اعتراضك وصل قبل كده ولسه قيد المراجعة، ما عملناش نسخة تانية.'
          : 'لو الحساب موقوف، الاعتراض وصل لفريق الدعم للمراجعة. مفيش وعد بموعد أو نتيجة.';
        render(false);
        toast('وصل اعتراضك لخدمة العملاء للمراجعة', 'success');
      } finally { if (button.isConnected) { button.disabled = false; button.removeAttribute('aria-busy'); } }
      return;
    }
    if (action === 'google-sign-in') {
      if (['starting', 'redirecting', 'returning', 'exchanging', 'done'].includes(state.googleAuthState)) return;
      state.googleAuthState = 'starting'; state.googleAuthError = '';
      button.disabled = true; button.setAttribute('aria-busy', 'true');
      try {
        if (!window.ingobiaGoogleSignIn) {
          const error = new Error('تسجيل Google غير متاح حاليًا'); error.code = 'google/not-configured'; throw error;
        }
        // A full-page redirect can discard this tab/context: persist the
        // guest draft and its resume marker at the explicit click, not
        // only on earlier edits, so return/failure never loses the order.
        saveDraft();
        if (state.pendingCreate) saveCreateResume(3, true);
        const nonce = googleNonce();
        const pending = {
          attemptId: `${Date.now()}-${nonce}`,
          nonce,
          startedAt: Date.now(), stage: 'starting',
          role: state.user?.role || state.registerRole || 'customer',
          pendingCreate: state.pendingCreate,
        };
        state.googleAttemptId = pending.attemptId;
        writeGooglePending(pending);
        const idToken = await window.ingobiaGoogleSignIn();
        if (state.googleAttemptId !== pending.attemptId) return; // cancelled/timed out locally
        if (!idToken) {
          // Full-page redirect is leaving now. Keep the single pending
          // attempt for consumeGoogleRedirect() on return; never retry here.
          state.googleAuthState = 'redirecting';
          writeGooglePending({ ...pending, stage: 'redirecting' });
          return;
        }
        await finishGoogleSignIn(idToken, pending);
      } catch (error) {
        clearGooglePending();
        void signOutFirebaseLocal();
        state.googleAuthState = 'failed';
        state.googleAuthError = googleErrorMessage(error);
        showAuthWithoutJump();
        toast(state.googleAuthError);
      } finally {
        if (state.googleAuthState === 'failed' || state.googleAuthState === 'idle') {
          button.disabled = false; button.removeAttribute('aria-busy');
        }
      }
      return;
    }
    if (action === 'sessions-refresh') { button.disabled = true; await loadSessions(); return; }
    if (action === 'revoke-session') {
      if (!confirm('تقفل دخول الجهاز ده؟ هيحتاج يسجل دخول من جديد.')) return;
      button.disabled = true;
      await api(`/api/me/sessions/${encodeURIComponent(button.dataset.id)}`, { method: 'DELETE' });
      await loadSessions(); toast('اتقفل دخول الجهاز'); return;
    }
    if (action === 'revoke-other-sessions') {
      if (!confirm('تقفل دخول كل الأجهزة التانية وتفضل داخل من جهازك الحالي؟')) return;
      button.disabled = true;
      await api('/api/me/sessions/revoke-others', { method: 'POST', body: {} });
      await loadSessions(); toast('اتقفلت كل الأجهزة التانية'); return;
    }
    if (action === 'load-more') { await loadMore(button.dataset.kind); return; }
    if (action === 'admin-user-search-more') {
      await loadAdminUserSearch(button.dataset.bucket, { append: true }); return;
    }
    if (action === 'support-refresh') {
      button.disabled = true;
      if (state.supportThread?.id && state.view === 'support') await openSupportThread(state.supportThread.id);
      else await loadSupportThreads();
      return;
    }
    if (action === 'support-status-chip') {
      // Staff status filter chips: update list + chip states in place so
      // the search box keeps focus and no giant native select opens.
      state.supportStatusFilter = button.dataset.status || 'all';
      document.querySelectorAll('[data-action="support-status-chip"]').forEach((chip) => {
        const active = chip.dataset.status === state.supportStatusFilter;
        chip.classList.toggle('active', active);
        chip.setAttribute('aria-pressed', String(active));
      });
      const list = document.getElementById('support-thread-list');
      if (list) list.innerHTML = supportThreadListHtml();
      const chips = document.getElementById('support-active-chips');
      if (chips) chips.innerHTML = supportActiveChipsHtml();
      return;
    }
    if (action === 'clear-search-filter') {
      // Clearing one chip (or all of them) resets only those filters;
      // role/capability state is untouched, so nothing new is exposed.
      const targets = String(button.dataset.target || '').split(',').filter(Boolean);
      const focusIds = { supportQuery: 'support-search', powerUserQuery: 'power-user-search',
        capabilitySubjectQuery: 'power-capability-subject-search',
        capabilityQuery: 'power-capability-search', captainFeeQuery: 'captain-fee-search',
        captainFeeOrdersQuery: 'captain-fee-orders-search', adminActionQuery: 'admin-action-search' };
      for (const target of targets) {
        if (target === 'supportQuery') state.supportQuery = '';
        else if (target === 'supportStatus') state.supportStatusFilter = 'all';
        else if (target === 'powerUserQuery') state.powerUserQuery = '';
        else if (target === 'capabilitySubjectQuery') state.powerCapabilitySubjectQuery = '';
        else if (target === 'capabilityQuery') state.powerCapabilityQuery = '';
        else if (target === 'capabilityFilter') state.powerCapabilityFilter = 'all';
        else if (target === 'captainFeeQuery') state.captainFeeQuery = '';
        else if (target === 'captainFeeOrdersQuery') {
          state.captainFeeOrdersQuery = ''; state.captainOrderFeeConfirm = false;
          cancelCaptainFeeOrdersSearch();
        } else if (target === 'adminActionQuery') state.adminActionQuery = '';
        else if (target === 'captainOrderType') state.captainOrderTypeFilter = 'all';
        else if (target === 'captainOrderSort') state.captainOrderSort = 'newest';
      }
      render(false);
      if (targets.includes('captainFeeOrdersQuery')) loadCaptainFeeOrders().catch(() => {});
      if (targets.includes('powerUserQuery')) loadAdminUserSearch('users').catch(() => {});
      if (targets.includes('captainFeeQuery')) loadAdminUserSearch('captains').catch(() => {});
      if (targets.includes('capabilitySubjectQuery')) loadAdminUserSearch('capability').catch(() => {});
      const focusId = targets.map((target) => focusIds[target]).find(Boolean);
      if (focusId) document.getElementById(focusId)?.focus({ preventScroll: true });
      return;
    }
    if (action === 'support-quick') {
      // Common-problem chip: fills the message box + category only.
      // Never sends, and never overwrites text the customer typed.
      const text = button.dataset.text || '';
      state.supportNewDraft.category = button.dataset.category || 'general';
      const body = document.getElementById('support-new-body');
      if (body && text && !body.value.trim()) {
        body.value = text;
        state.supportNewDraft.body = text;
      }
      const categorySelect = document.getElementById('support-new-category');
      if (categorySelect) categorySelect.value = state.supportNewDraft.category;
      document.querySelectorAll('[data-action="support-quick"]').forEach((chip) => {
        const active = chip === button;
        chip.classList.toggle('active', active);
        chip.setAttribute('aria-pressed', String(active));
      });
      saveSupportNewDraft();
      if (body) { body.focus(); body.setSelectionRange(body.value.length, body.value.length); }
      return;
    }
    if (action === 'open-support-thread') {
      button.disabled = true;
      state.supportDraft = ''; state.supportInternal = false;
      if (state.view !== 'support') setView('support');
      await openSupportThread(button.dataset.id);
      window.scrollTo({ top: 0 });
      return;
    }
    if (action === 'support-back') {
      // Leaving the thread abandons any open still in flight for it.
      invalidateSupportThreadOpen();
      state.supportThread = null; state.supportMessages = []; state.supportCannedReplies = [];
      state.supportDraft = ''; state.supportInternal = false; state.supportLastReadKey = '';
      state.supportMessagesCursor = null; state.supportOlderCursor = null;
      state.supportHasOlder = false; state.supportOlderPagesLoaded = 0;
      render(false); await loadSupportThreads({ silent: true }); return;
    }
    if (action === 'support-claim') {
      if (!hasAnyCapability(['support.assign'])) { toast('استلام المحادثات مش متاح لحسابك'); return; }
      button.disabled = true;
      await api(`/api/support/threads/${encodeURIComponent(state.supportThread.id)}/claim`, { method: 'POST', body: {} });
      await openSupportThread(state.supportThread.id, { silent: true });
      await loadSupportThreads({ silent: true, renderAfter: false });
      render(false); toast('بقيت مسؤول عن المحادثة'); return;
    }
    if (action === 'support-canned') {
      const text = cannedReplyText(state.supportCannedReplies[Number(button.dataset.index)]);
      const body = document.getElementById('support-message-body');
      if (body && text) {
        body.value = text; state.supportDraft = text;
        if (state.supportThread?.id) supportReplyDrafts.set(supportReplyDraftKey(state.supportThread.id), text);
        body.focus();
      }
      return;
    }
    if (action === 'capability-subject-type') {
      if (state.powerSubjectType !== button.dataset.type && !discardCapabilityPending('تغيير نوع الاختيار')) return;
      state.powerSubjectType = button.dataset.type;
      state.powerSubjectId = state.powerSubjectType === 'user' ? (powerUsers()[0]?.id || '') : 'support';
      state.powerCapabilityOpenGroup = '';
      render(false); return;
    }
    if (action === 'capability-subject') {
      if (String(state.powerSubjectId) !== String(button.dataset.id) && !discardCapabilityPending('اختيار شخص أو دور تاني')) return;
      state.powerSubjectId = button.dataset.id;
      state.powerCapabilityOpenGroup = '';
      render(false); return;
    }
    if (action === 'capability-duration') { state.powerCapabilityDurationDays = Number(button.dataset.days); render(false); return; }
    if (action === 'capability-reason-chip') { state.powerCapabilityReason = button.dataset.reason; render(false); return; }
    if (action === 'capability-filter') { state.powerCapabilityFilter = button.dataset.filter; render(false); return; }
    if (action === 'capability-cancel') {
      state.powerCapabilityPending = {}; state.powerCapabilityMessage = 'اتلغت التغييرات اللي ما اتحفظتش.';
      render(false); return;
    }
    if (action === 'capability-save') { await saveCapabilityPending(); return; }
    if (action === 'admin-action-open') {
      const definition = adminActionDefinitions().find((item) => item.id === button.dataset.id);
      if (!definition) return;
      if (definition.view) { setView(definition.view); return; }
      if (definition.mode) state.captainFeeMode = definition.mode;
      if (definition.id === 'statement') {
        const captain = selectedCaptainFeeUser();
        if (captain) state.accountingUserId = captain.id;
        state.powerAccounting = null;
      }
      await openAdminSection(definition.section, definition.anchor);
      if (definition.lists?.length) {
        await loadAdminListSections(definition.lists).catch((error) => toast('مش قادرين نحمل القائمة دلوقتي، حاول تاني'));
        document.getElementById(definition.anchor)?.scrollIntoView({ behavior: preferredScrollBehavior(), block: 'start' });
      }
      if (definition.section === 'accounting') loadPowerAccounting({ silent: true }).then(() => render(false)).catch(() => {});
      return;
    }
    if (action === 'captain-fee-open') {
      if (String(state.powerSelectedUserId) !== String(button.dataset.id)) {
        state.captainFeeOrdersQuery = ''; state.captainOrderFeeId = '';
        state.captainOrderFeePreview = null; state.captainOrderFeePreviewSignature = '';
      }
      state.powerSelectedUserId = button.dataset.id;
      state.captainFeeSelectedUser = knownAdminUser(button.dataset.id);
      state.captainFeeMode = button.dataset.mode || 'current';
      state.captainFeeEditId = ''; state.captainFeeCancelId = '';
      state.captainFeeConfirm = false; state.captainOrderFeeConfirm = false;
      const anchor = state.captainFeeMode === 'grant' ? 'captain-fee-grant'
        : state.captainFeeMode === 'order' ? 'captain-order-fee' : 'captain-fee-current';
      await openAdminSection('exemptions', anchor);
      refreshCaptainFeeData().then(() => render(false)).catch(() => {});
      return;
    }
    if (action === 'captain-statement') {
      state.powerSelectedUserId = button.dataset.id;
      state.accountingUserId = button.dataset.id;
      state.powerAccounting = null;
      await openAdminSection('accounting', 'accounting-statement');
      loadPowerAccounting({ silent: true }).then(() => render(false)).catch(() => {});
      return;
    }
    if (action === 'captain-fee-select') {
      if (String(state.powerSelectedUserId) !== String(button.dataset.id)) {
        state.captainFeeOrdersQuery = ''; state.captainOrderFeeId = '';
        state.captainOrderFeePreview = null; state.captainOrderFeePreviewSignature = '';
      }
      state.powerSelectedUserId = button.dataset.id;
      state.captainFeeSelectedUser = knownAdminUser(button.dataset.id);
      state.captainFeeEditId = ''; state.captainFeeCancelId = '';
      state.captainFeeConfirm = false; state.captainOrderFeeConfirm = false;
      render(false);
      loadCaptainFeeOrders().catch(() => {});
      return;
    }
    if (action === 'captain-fee-mode') {
      state.captainFeeMode = button.dataset.mode;
      render(false);
      const anchor = state.captainFeeMode === 'grant' ? 'captain-fee-grant'
        : state.captainFeeMode === 'order' ? 'captain-order-fee' : 'captain-fee-current';
      document.getElementById(anchor)?.scrollIntoView({ behavior: preferredScrollBehavior(), block: 'start' });
      return;
    }
    if (action === 'captain-fee-kind') {
      state.captainFeeKind = button.dataset.kind;
      state.captainFeeValue = state.captainFeeKind === 'orders' ? '15'
        : state.captainFeeKind === 'percent' ? '50' : '10';
      if (state.captainFeeKind === 'time' && !state.captainFeeDurationDays) state.captainFeeDurationDays = 30;
      state.captainFeeConfirm = false; render(false); return;
    }
    if (action === 'captain-fee-value') { state.captainFeeValue = button.dataset.value; state.captainFeeConfirm = false; render(false); return; }
    if (action === 'captain-fee-duration') { state.captainFeeDurationDays = Number(button.dataset.days); state.captainFeeConfirm = false; render(false); return; }
    if (action === 'captain-fee-reason-chip') { state.captainFeeReason = button.dataset.reason; state.captainFeeConfirm = false; render(false); return; }
    if (action === 'captain-fee-edit') {
      const item = powerFeeExemptions().map(normalizeFeeExemption).find((row) => String(row.id) === String(button.dataset.id));
      if (!item) return;
      state.captainFeeEditId = item.id;
      state.captainFeeKind = item.kind;
      state.captainFeeValue = String(item.kind === 'orders' ? item.ordersRemaining : item.amount || '');
      state.captainFeeDurationDays = item.expiresAt
        ? Math.max(1, Math.min(90, Math.ceil((Date.parse(item.expiresAt) - Date.now()) / 86400000))) : 0;
      if (item.kind === 'time' && !state.captainFeeDurationDays) state.captainFeeDurationDays = 30;
      state.captainFeeReason = item.reason || '';
      state.captainFeeConfirm = false;
      render(false);
      document.getElementById('captain-fee-grant')?.scrollIntoView({ behavior: preferredScrollBehavior(), block: 'start' });
      return;
    }
    if (action === 'captain-fee-review') { state.captainFeeConfirm = true; render(false); return; }
    if (action === 'captain-fee-confirm-cancel') { state.captainFeeConfirm = false; render(false); return; }
    if (action === 'captain-fee-grant-confirm') { button.disabled = true; await executeCaptainFeeGrant(); return; }
    if (action === 'captain-fee-cancel-open') { state.captainFeeCancelId = button.dataset.id; render(false); return; }
    if (action === 'captain-fee-cancel-close') { state.captainFeeCancelId = ''; render(false); return; }
    if (action === 'captain-fee-cancel-confirm') { button.disabled = true; await executeCaptainFeeCancel(button.dataset.id); return; }
    if (action === 'captain-fee-orders-more') { button.disabled = true; await loadCaptainFeeOrders({ append: true }); return; }
    if (action === 'captain-fee-orders-refresh') { button.disabled = true; await loadCaptainFeeOrders(); return; }
    if (action === 'captain-order-fee-select') {
      state.captainOrderFeeId = button.dataset.id; state.captainOrderFeeConfirm = false;
      render(false);
      const order = captainOrders(selectedCaptainFeeUser())
        .find((item) => String(item.id) === String(state.captainOrderFeeId));
      if (order) loadCaptainOrderFeePreview(order).catch(() => {});
      return;
    }
    if (action === 'captain-order-fee-mode') {
      state.captainOrderFeeMode = button.dataset.mode; state.captainOrderFeeConfirm = false; render(false);
      const order = captainOrders(selectedCaptainFeeUser())
        .find((item) => String(item.id) === String(state.captainOrderFeeId));
      if (order) loadCaptainOrderFeePreview(order).catch(() => {});
      return;
    }
    if (action === 'captain-order-fee-value') {
      state.captainOrderFeeValue = button.dataset.value; state.captainOrderFeeConfirm = false; render(false);
      const order = captainOrders(selectedCaptainFeeUser())
        .find((item) => String(item.id) === String(state.captainOrderFeeId));
      if (order) loadCaptainOrderFeePreview(order).catch(() => {});
      return;
    }
    if (action === 'captain-order-fee-review') {
      const order = captainOrders(selectedCaptainFeeUser())
        .find((item) => String(item.id) === String(state.captainOrderFeeId));
      if (!captainOrderFeePreviewReady(order)) {
        if (order) await loadCaptainOrderFeePreview(order).catch(() => {});
        if (!captainOrderFeePreviewReady(order)) {
          toast(state.captainOrderFeePreview?.message || 'راجع المعاينة الأول');
          render(false); return;
        }
      }
      state.captainOrderFeeConfirm = true; render(false); return;
    }
    if (action === 'captain-order-fee-confirm-cancel') { state.captainOrderFeeConfirm = false; render(false); return; }
    if (action === 'captain-order-fee-confirm') { button.disabled = true; await executeCaptainOrderFee(); return; }
    if (action === 'captain-debt-settle-confirm') { button.disabled = true; await executeCaptainDebtSettlement(); return; }
    if (action === 'power-order-action-type') { state.powerOrderActionType = button.dataset.type; render(false); return; }
    if (action === 'support-order-actions') {
      state.powerOrderActionOrderId = button.dataset.order || '';
      setView('admin');
      await openAdminSection('orders', 'power-order-action-order');
      return;
    }
    if (action === 'team-metrics-days') {
      state.teamMetricsDays = Number(button.dataset.days) || 30;
      await loadTeamMetrics().catch(() => {}); return;
    }
    if (action === 'team-metrics-refresh') { button.disabled = true; await loadTeamMetrics({ silent: true }).catch(() => {}); render(false); return; }
    if (['team-task-pause', 'team-task-resume', 'team-task-close'].includes(action)) {
      const verb = action.replace('team-task-', '');
      button.disabled = true;
      await api(`/api/team/tasks/${encodeURIComponent(button.dataset.id)}/${verb}`, { method: 'POST', body: {} });
      await loadTeamMetrics({ silent: true }).catch(() => {});
      render(false);
      toast(verb === 'pause' ? 'اتوقفت المهمة مؤقتًا' : verb === 'resume' ? 'استكملت المهمة' : 'اتقفلت المهمة');
      return;
    }
    if (action === 'power-section') {
      await openAdminSection(button.dataset.section);
      return;
    }
    if (action === 'admin-load-lists') {
      await loadAdminListSections(String(button.dataset.sections || '').split(',').filter(Boolean))
        .catch((error) => toast('مش قادرين نحمل القائمة دلوقتي، حاول تاني'));
      return;
    }
    if (action === 'accounting-clear-user') {
      state.accountingUserId = ''; state.powerAccounting = null; render(false);
      loadPowerAccounting({ silent: true }).then(() => render(false)).catch(() => {}); return;
    }
    if (action === 'notification-delivery-retry') {
      if (!confirm('هنحط الإشعار الفاشل ده بس في قائمة إعادة الإرسال مرة تانية. الإشعار اللي وصل قبل كده مش هيتبعت تاني.')) return;
      const reason = prompt('سبب إعادة إرسال الإشعار الفاشل؟ هيتسجل مع عدد المحاولات السابقة.');
      if (!reason?.trim()) return;
      button.disabled = true;
      await api(`/api/admin/power/notification-deliveries/${encodeURIComponent(button.dataset.id)}/retry`,
        { method: 'POST', body: { reason: reason.trim() } });
      await loadAdminListSections(['notification-deliveries'], { force: true }).catch(() => {});
      render(false); toast('اتحط الإشعار في قائمة إعادة الإرسال'); return;
    }
    if (action === 'system-status-refresh') {
      await loadSystemStatus().catch(() => {});
      return;
    }
    if (action === 'power-refresh' || action === 'accounting-refresh') {
      button.disabled = true;
      await loadPowerOverview({ silent: true }).catch(() => {});
      if (effectivePowerSection() === 'overview' && state.user?.role === 'developer') await loadSystemStatus().catch(() => {});
      if (['accounting', 'exemptions'].includes(effectivePowerSection())) await loadPowerAccounting({ silent: true }).catch(() => {});
      if (effectivePowerSection() === 'exemptions') await loadCaptainFeeOrders().catch(() => {});
      if (effectivePowerSection() === 'support') await loadSupportThreads({ silent: true, renderAfter: false }).catch(() => {});
      if (effectivePowerSection() === 'team') await loadTeamMetrics({ silent: true }).catch(() => {});
      render(false); return;
    }
    if (action === 'power-select-user') {
      state.powerSelectedUserId = String(state.powerSelectedUserId) === String(button.dataset.id) ? '' : button.dataset.id;
      render(false);
      document.querySelector('.power-user-panel')?.scrollIntoView({ behavior: preferredScrollBehavior(), block: 'start' });
      return;
    }
    if (action === 'power-contact-user') {
      state.powerSelectedUserId = button.dataset.id;
      render(false);
      document.getElementById('power-contact-subject')?.focus();
      document.querySelector('.power-user-panel')?.scrollIntoView({ behavior: preferredScrollBehavior(), block: 'start' });
      return;
    }
    if (action === 'power-revoke-exemption') {
      const item = powerFeeExemptions().map(normalizeFeeExemption).find((row) => String(row.id) === String(button.dataset.id));
      if (item?.userId) state.powerSelectedUserId = item.userId;
      state.captainFeeCancelId = button.dataset.id;
      await openAdminSection('exemptions', 'captain-fee-current');
      return;
    }
    if (action === 'accounting-adjustment-edit') {
      state.accountingAdjustmentPreview = null;
      render(false);
      document.getElementById('accounting-type')?.focus();
      return;
    }
    if (action === 'accounting-legacy-report') {
      if (!hasAnyCapability(['accounting.view'])) { toast('فحص القيود مش متاح لحسابك'); return; }
      button.disabled = true;
      const result = await api('/api/admin/power/accounting/legacy-report');
      state.powerLegacyReport = result.report;
      render(false); toast('خلص فحص القيود القديمة من غير أي تعديل'); return;
    }
    if (action === 'accounting-csv') {
      if (!hasAnyCapability(['accounting.export'])) { toast('تنزيل ملف المحاسبة مش متاح لحسابك'); return; }
      button.disabled = true;
      await downloadAccountingCsv();
      toast('نزل ملف المحاسبة'); return;
    }
    button.disabled = true;
    if (action === 'toast-close') { document.getElementById('toast')?.classList.remove('show'); return; }
    if (action === 'switch-role') {
      // Abandon any thread opening for the outgoing role before the
      // switch request, not only when its result is adopted.
      invalidateSupportThreadOpen();
      // Save the same account's order draft before leaving the role;
      // switching among all granted roles never discards it.
      syncDraftFromForm(); saveDraft();
      const result = await api('/api/me/active-role', { method: 'POST', body: { role: button.dataset.role } });
      // Role switch rotates the session tokens; adopt the replacements or
      // the next request would use the revoked ones. Awaited so the
      // Keystore write finishes before success is reported.
      const sessionPersisted = await adoptAuthResult(result);
      if (result?.points !== undefined) state.points = result.points;
      await loadOrders().catch(() => {});
      // Active order first after a switch too; otherwise land in the
      // new role's natural home. All granted roles remain switchable.
      // Land on the new role's own home (support opens its inbox
      // section inside admin; an incomplete captain sees the
      // verification card on captain home, not a bare profile).
      if (ownActiveOrders().length) setView('home');
      else if (PRIVILEGED_ROLES.includes(state.user.role)) setView('admin');
      else setView('home');
      toast(sessionPersisted
        ? `بقيت في وضع ${ROLE_LABELS[state.user.role] || 'حساب'}`
        : 'اتبدل الوضع، لكن تعذر حفظ الجلسة بعد إعادة الفتح.');
      return;
    }
    if (action === 'logout') {
      cancelGeolocationRequests();
      invalidateSupportThreadOpen();
      await window.ingobiaNativeNotifications?.unregister?.().catch(() => {});
      try {
        // Native sends its Keystore refresh credential so the server can
        // delete this device session even if a concurrent rotation moved
        // it to prev_refresh_hash; web relies on the HttpOnly cookie.
        await api('/api/auth/logout', { method: 'POST',
          body: isNativeClient() ? { refreshToken: state.refreshToken || '' } : {} });
      } catch {
        // Server unreachable after the quiet retry: sign out on this
        // device now (owner order) and tombstone the pending server
        // logout so boot finishes it before any restore attempt.
        safeStorageSet(LOGOUT_PENDING_KEY, '1');
      }
      await window.ingobiaGoogleSignOut?.().catch(() => {});
      const cleared = await clearSessionLocal();
      state.savedAddresses=[]; state.recentPlaces=[]; state.geoStatus={}; state.addressPin=null; state.savedPassengers=[]; state.captainDocuments=[]; state.captainDocumentUploadsEnabled=false; state.myComplaints=[]; state.myCoupons=null; state.myReferral=null;
      clearGooglePending(); state.googleAuthState = 'idle'; googleRedirectConsumePromise = null; setView('home');
      toast(cleared ? (safeStorageGet(LOGOUT_PENDING_KEY) ? 'خرجت. هنقفل الجلسة أول ما الخدمة ترد.' : 'تم تسجيل الخروج')
        : 'خرجت من حسابك، لكن تعذر حذف جلسة الجهاز من التخزين الآمن. اقفل التطبيق وافتحه للتأكد.');
      return;
    }
    if (action === 'search-places') {
      syncDraftFromForm();
      const q = document.getElementById('place-query').value.trim();
      if (!q) { toast('اكتب اسم المكان الأول'); return; }
      // A newer place search cancels the older request, and a response
      // that lands after a role/account switch or a newer query is
      // discarded: stale places must never overwrite the latest search.
      const generation = ++placeSearchGeneration;
      placeSearchController?.abort();
      placeSearchController = typeof AbortController === 'function' ? new AbortController() : null;
      const roleContext = currentRoleContext();
      const biasLat = state.draft.pickupLat || state.draft.dropoffLat || ''; const biasLng = state.draft.pickupLng || state.draft.dropoffLng || '';
      // Clear the previous query's places before the request: stale
      // results must never sit under a newer search while it runs or
      // after it fails.
      state.places = []; state.placesAttribution = ''; state.placesQuery = q;
      state.placesLoading = true; state.placesMessage = '';
      render(false);
      let data;
      try {
        data = await api(`/api/places/search?q=${encodeURIComponent(q)}${biasLat&&biasLng?`&lat=${biasLat}&lng=${biasLng}`:''}`,
          { signal: placeSearchController?.signal });
      } catch (error) {
        if (error?.code === 'search_cancelled' || generation !== placeSearchGeneration) return;
        if (!isCurrentRoleContext(roleContext)) return;
        state.placesLoading = false;
        state.placesMessage = `بحث الأماكن ما كملش لـ «${q}». جرّب تاني أو اكتبه يدويًا`;
        render(false);
        toast(state.placesMessage);
        return;
      }
      if (generation !== placeSearchGeneration || !isCurrentRoleContext(roleContext)) return;
      state.placesLoading = false;
      state.placesAttribution = data.attribution || '';
      state.places = data.places || [];
      state.placesMessage = state.places.length ? ''
        : data.fallbackReason === 'rate_limited'
          ? `بحث الأماكن مشغول دلوقتي لـ «${q}». استنى شوية أو اكتبه يدويًا`
          : data.fallbackReason
            ? `خدمة بحث الأماكن مش متاحة دلوقتي لـ «${q}». اكتبه يدويًا`
            : `مفيش نتايج لـ «${q}». جرّب كلمة تانية أو اكتبه يدويًا`;
      render(false);
      if (!state.places.length) toast(state.placesMessage);
    }
    if (action === 'geo-pickup') geolocate('pickup');
    if (action === 'geo-dropoff') geolocate('dropoff');
    if (action === 'direct-accept') {
      // One key per exact attempt (captain + order): a lost response
      // retries the same acceptance instead of a fresh key that the
      // server can only answer with offer_already_pending.
      const signature = JSON.stringify({ userId: state.user?.id || '', orderId: button.dataset.order });
      state.directAcceptAttempt = resolvePersistedAttempt('directAccept', signature, state.directAcceptAttempt);
      const result = await api(`/api/orders/${button.dataset.order}/offers`, {
        method: 'POST',
        body: { kind: 'accept', idempotencyKey: state.directAcceptAttempt.idempotencyKey },
      });
      state.directAcceptAttempt = null; clearPersistedAttempt('directAccept');
      await refresh(result.duplicatePrevented
        ? 'قبولك كان وصل قبل كده، رجعناه نفسه وما اتخصمتش نقاط'
        : 'بعت قبولك المجاني للعميل — ما اتخصمتش نقاط');
    }
    if (action === 'accept-offer' || action === 'reject-offer') {
      // One selection decision per order at a time: a double tap, or
      // choosing two captains in the same moment, cannot send twice.
      // The server claim remains the final guard if another tab races.
      if (state.offerSelectionBusyOrderId === button.dataset.order) return;
      state.offerSelectionBusyOrderId = button.dataset.order;
      render(false);
      try {
        if (action === 'accept-offer') {
          await api(`/api/orders/${button.dataset.order}/accept-offer`, { method: 'POST', body: { offerId: button.dataset.offer } });
          await refresh('اخترت الكابتن وثبّتنا الأجرة');
        } else {
          await api(`/api/orders/${button.dataset.order}/reject-offer`, { method: 'POST', body: { offerId: button.dataset.offer } });
          await refresh('رفضت العرض');
        }
      } finally {
        if (state.offerSelectionBusyOrderId === button.dataset.order) {
          state.offerSelectionBusyOrderId = '';
          render(false);
        }
      }
    }
    if (action === 'offline-stage-retry') {
      state.offlineStageQueue.forEach((item) => { item.attempts = 0; });
      saveOfflineStageQueue();
      await flushOfflineStageQueue({ manual: true });
      return;
    }
    if (action === 'transition') {
      const order = state.myOrders.find((entry) => String(entry.id) === String(button.dataset.order));
      if (!order) throw new Error('الطلب مش ظاهر دلوقتي. حدّث القائمة وراجعه.');
      const fromStatus = button.dataset.fromStatus || effectiveCaptainStatus(order);
      const toStatus = button.dataset.status;
      if (!state.online || navigator.onLine === false) {
        const queued = enqueueOfflineStage(order, fromStatus, toStatus);
        render(false);
        toast(queued.duplicate ? 'التحديث ده مستني النت بالفعل، ومش هيتبعت مرتين.' : 'التحديث مستني النت، وهيتبعت بالترتيب أول ما يرجع.');
        return;
      }
      if (pendingStagesForOrder(order.id).length) {
        const queued = enqueueOfflineStage(order, fromStatus, toStatus);
        render(false);
        toast(queued.duplicate ? 'التحديث ده مستني يتبعت بالفعل.' : 'حطينا التحديث بعد اللي قبله عشان المراحل توصل بالترتيب.');
        void flushOfflineStageQueue();
        return;
      }
      try {
        await api(`/api/orders/${encodeURIComponent(order.id)}/transition`, {
          method: 'POST',
          body: { status: toStatus, idempotencyKey: `${state.user.id}:${order.id}:${fromStatus}:${toStatus}` },
        });
        await refresh('اتحدثت مرحلة الطلب');
      } catch (error) {
        if (!isRetryableOfflineError(error)) throw error;
        const queued = enqueueOfflineStage(order, fromStatus, toStatus);
        render(false);
        toast(queued.duplicate
          ? 'التحديث ده مستني يتبعت بالفعل، ومش هيتبعت مرتين.'
          : 'مقدرناش نتأكد إن تحديث المرحلة وصل، فحفظناه مستني وهيتبعت من غير تكرار.');
      }
      return;
    }
    if (action === 'price-approval') {
      await api(`/api/orders/${button.dataset.order}/price-approval`, { method: 'POST', body: { approved: button.dataset.approved === 'true' } });
      await refresh(button.dataset.approved === 'true' ? 'وافقت قبل الشراء. الكابتن هيسجّل السعر النهائي بعد الشراء' : 'رفضت الزيادة أو البديل، ومش هيتحسب عليك');
    }
    if (action === 'delivery-code') {
      const result = await api(`/api/orders/${button.dataset.order}/confirm-receipt`, {
        method: 'POST', body: { action: button.dataset.mode || 'display' },
      });
      if (result.deliveryCode) state.deliveryCodes[button.dataset.order] = {
        code: result.deliveryCode, expiresAt: result.deliveryConfirmation?.expiresAt || null,
      };
      await loadOrders(); render(false);
      toast('ادّي الكود للكابتن بعد الاستلام بس');
    }
    if (action === 'delivery-code-support') {
      if (!confirm('هنوقف الكود ونفتح مراجعة دعم لإتمام التسليم. تكمل؟')) return;
      await api(`/api/orders/${button.dataset.order}/confirm-receipt`, { method: 'POST', body: { action: 'support' } });
      delete state.deliveryCodes[button.dataset.order];
      await refresh('فتحنا مراجعة الدعم، والكود اتوقف مؤقتًا');
    }
    if (action === 'cancel-order') {
      state.cancelPanelOrderId = state.cancelPanelOrderId === button.dataset.order ? '' : button.dataset.order;
      state.disputePanelOrderId = '';
      state.cancelCategory = 'other'; state.cancelReason = '';
      render(false);
      document.getElementById(`cancel-reason-${button.dataset.order}`)?.focus({ preventScroll: true });
      return;
    }
    if (action === 'cancel-category') { state.cancelCategory = button.dataset.category; render(false); return; }
    if (action === 'cancel-panel-close') { state.cancelPanelOrderId = ''; state.cancelReason = ''; render(false); return; }
    if (action === 'cancel-order-confirm') {
      if (state.cancelBusy) return;
      const reason = state.cancelReason.trim();
      if (reason.length < 3) { toast('اختار السبب الأول واكتبه باختصار'); return; }
      state.cancelBusy = true; button.disabled = true; button.textContent = 'بنلغي…';
      try {
        await api(`/api/orders/${button.dataset.order}/cancel`, {
          method: 'POST', body: { reason, category: state.cancelCategory },
        });
        state.cancelPanelOrderId = ''; state.cancelReason = '';
        await refresh('اتلغى الطلب');
      } finally { state.cancelBusy = false; }
      return;
    }
    if (action === 'dispute-order') {
      state.disputePanelOrderId = state.disputePanelOrderId === button.dataset.order ? '' : button.dataset.order;
      state.cancelPanelOrderId = '';
      state.disputeReason = '';
      render(false);
      document.getElementById(`dispute-reason-${button.dataset.order}`)?.focus({ preventScroll: true });
      return;
    }
    if (action === 'dispute-panel-close') { state.disputePanelOrderId = ''; state.disputeReason = ''; render(false); return; }
    if (action === 'dispute-order-confirm') {
      if (state.disputeBusy) return;
      const reason = state.disputeReason.trim();
      if (reason.length < 3) { toast('اكتب سبب النزاع باختصار'); return; }
      state.disputeBusy = true; button.disabled = true; button.textContent = 'بنفتح النزاع…';
      try {
        await api(`/api/orders/${button.dataset.order}/dispute`, { method: 'POST', body: { reason } });
        state.disputePanelOrderId = ''; state.disputeReason = '';
        await refresh('النزاع مفتوح. بنراجعه');
      } finally { state.disputeBusy = false; }
      return;
    }
    if (action === 'read-notification') { const r = await api(`/api/me/notifications/${button.dataset.id}/read`, { method: 'POST', body: {} }); state.unreadNotifications = r.unreadNotifications; await refresh(); }
    if (action === 'read-all-notifications') { await api('/api/me/notifications/read-all', { method: 'POST', body: {} }); state.unreadNotifications = 0; await refresh('اتعلمت الإشعارات كمقروءة'); }

    if (action === 'accept-consent') {
      const versions = Object.fromEntries(Object.entries(state.user.consent?.currentVersions || {}).map(([key, value]) => [key, value.version]));
      const result = await api('/api/me/consent', { method: 'POST', body: { versions } });
      state.user.consent = result.consent;
      await refresh('اتسجلت موافقتك على النسخة الحالية');
    }
    if (action === 'export-my-data') {
      await downloadApiFile('/api/me/export', 'ingobia-my-data.json', { expect: 'json', errorMessage: 'تعذر تنزيل بياناتك دلوقتي. جرّب تاني.' });
      toast('نزلت نسخة بياناتك');
    }
    if (action === 'delete-captain-document') {
      if (!confirm('تحذف صورة المستند دي؟ هتحتاج ترفعها تاني قبل الاعتماد.')) return;
      await api(`/api/me/documents/${button.dataset.id}`, { method: 'DELETE' });
      await refresh('اتحذفت صورة المستند');
    }
    if (action === 'admin-delete-captain-document') await staffDocDelete(button);
    if (action === 'admin-view-document') {
      const result = await api(`/api/admin/documents/${button.dataset.id}`);
      state.adminDocumentPreview = result.document;
      render(false);
    }
    if (action === 'delete-passenger') { const target = state.savedPassengers.find((p) => String(p.id) === String(button.dataset.id)); if (!confirm(`تحذف الراكب المحفوظ «${target?.name || 'ده'}» نهائيًا من ركابك المحفوظين؟ سجل طلباتك السابقة مش هيتغير، وتقدر تحفظه من جديد.`)) return; await api(`/api/me/passengers/${button.dataset.id}`, { method: 'DELETE' }); state.savedPassengers = state.savedPassengers.filter((p) => String(p.id) !== String(button.dataset.id)); if (String(state.draft.savedPassengerId || '') === String(button.dataset.id)) { state.draft.savedPassengerId = ''; state.draft.passengerName = ''; state.draft.passengerPhone = ''; state.draft.passengerRelationship = ''; state.draft.passengerGender = ''; state.draft.savePassenger = ''; saveDraft(); } await refresh('اتحذف الراكب المحفوظ'); }
    if (action === 'admin-export') {
      if (button.dataset.dataset === 'ledger') {
        // Legacy ledger export is cursor-paged; follow it to completion so
        // a partial file is never presented as complete.
        await downloadAccountingCsv('/api/admin/export/ledger.csv', 'ingobia-ledger.csv');
      } else {
        await downloadApiFile(`/api/admin/export/${button.dataset.dataset}.csv`, `ingobia-${button.dataset.dataset}.csv`, { expect: 'csv', errorMessage: 'تعذر تنزيل التقرير' });
      }
    }
    if (action === 'admin-request-verification-changes' || action === 'admin-reject-verification') {
      const note = prompt(action === 'admin-reject-verification' ? 'سبب رفض التحقق' : 'التعديل المطلوب من الكابتن');
      if (!note) return;
      await api(`/api/admin/users/${button.dataset.user}/${action === 'admin-reject-verification' ? 'reject-verification' : 'request-verification-changes'}`, { method: 'POST', body: { note } });
      await refresh('اتسجل قرار التحقق وبعتناه للكابتن');
    }
    if (action === 'admin-deactivate-fee-tier') {
      const range = `${button.dataset.minFare || ''}–${button.dataset.maxFare || 'أكتر'} ج`;
      if (!confirm(`تعطيل شريحة ${range} برسوم ${egp(button.dataset.fee || 0)}؟ الطلبات المقبولة قبل كده مش هتتغير، والطلبات الجديدة داخل النطاق هتحتاج شريحة بديلة.`)) return;
      const reason = prompt('سبب تعطيل شريحة الرسوم؟ هيتسجل مع النطاق والرسوم.');
      if (!reason?.trim()) return;
      await api(`/api/admin/fee-tiers/${button.dataset.id}/deactivate`, { method: 'POST', body: { reason: reason.trim() } });
      state.config = await api('/api/config'); await refresh('اتعطلت شريحة الرسوم');
    }
    if (action === 'admin-toggle-coupon') {
      const coupon = (state.admin?.coupons || []).find((c) => c.id === button.dataset.id);
      if (!coupon) return;
      await api(`/api/admin/coupons/${button.dataset.id}`, { method: 'PATCH', body: { active: button.dataset.active === '1' } });
      await refresh(button.dataset.active === '1' ? 'شغّلنا الكوبون' : 'وقفنا الكوبون');
    }
    if (action === 'admin-delete-coupon') {
      if (!confirm('حذف الكوبون؟ لو استُخدم قبل كده هيتوقف بس عشان السجل يفضل موجود.')) return;
      await api(`/api/admin/coupons/${button.dataset.id}`, { method: 'DELETE' });
      await refresh('اتحذف أو اتوقف الكوبون');
    }
    if (action === 'admin-verify') {
      const captainName = button.dataset.name || 'الكابتن ده';
      if (!confirm(`قبول وتعيين ${captainName} ككابتن؟ هيقدر يستقبل طلبات والقرار هيتسجل باسمك.`)) return;
      await api(`/api/admin/users/${button.dataset.user}/verify`, { method: 'POST', body: {} }); await refresh('قبلنا وعيّنا الكابتن');
    }
    if (action === 'admin-suspend') {
      const reason = prompt('سبب إيقاف الحساب (هيوصل للمستخدم ويتسجل)');
      if (!reason || reason.trim().length < 3) return;
      await api(`/api/admin/users/${button.dataset.user}/suspend`, { method: 'POST', body: { reason: reason.trim() } });
      await refresh('وقفنا الحساب');
    }
    if (action === 'admin-activate') { await api(`/api/admin/users/${button.dataset.user}/activate`, { method: 'POST', body: {} }); await refresh('فعّلنا الحساب'); }
    if (action === 'admin-lift-order-suspension') { await api(`/api/admin/users/${button.dataset.user}/lift-order-suspension`, { method: 'POST', body: {} }); await refresh('رفعنا إيقاف استقبال الطلبات'); }
    if (action === 'admin-lift-trust-probation') {
      const note = prompt('سبب رفع متابعة الثقة');
      if (!note) return;
      await api(`/api/admin/users/${button.dataset.user}/lift-trust-probation`, { method: 'POST', body: { note } });
      await refresh('رفعنا متابعة الثقة');
    }
    if (action === 'admin-confirm-purchase') {
      if (!confirm(`تأكيد شراء ${button.dataset.points || ''} نقطة بـ${egp(button.dataset.amount || 0)}؟ النقاط هتتضاف مرة واحدة بس بعد مرجع تحويل صحيح.`)) return;
      const transferReference = prompt('مرجع التحويل من المحفظة أو البنك', button.dataset.reference || '');
      if (!transferReference) return;
      await api(`/api/admin/point-purchases/${button.dataset.id}/confirm`, { method: 'POST', body: { transferReference } });
      await refresh('أكدنا الشراء وزودنا النقاط');
    }
    if (action === 'admin-reject-purchase' || action === 'admin-dispute-purchase' || action === 'admin-resolve-purchase') {
      if (!confirm(action === 'admin-reject-purchase'
        ? `رفض شراء ${button.dataset.points || ''} نقطة بـ${egp(button.dataset.amount || 0)}؟ مش هتتضاف نقاط، والسبب هيتسجل.`
        : action === 'admin-resolve-purchase'
          ? `إنهاء نزاع شراء ${button.dataset.points || ''} نقطة ورجوعه مؤكدًا؟ النقاط المخصومة هترجع للكابتن والمعلقة هتتلغي.`
          : `فتح نزاع على شراء ${button.dataset.points || ''} نقطة بـ${egp(button.dataset.amount || 0)}؟ غير المستخدم هيتخصم والمستخدم هيتعلّق لحد القرار.`)) return;
      const note = prompt(action === 'admin-reject-purchase' ? 'سبب رفض طلب الشراء'
        : action === 'admin-resolve-purchase' ? 'سبب إنهاء النزاع ورجوع الشراء مؤكدًا' : 'سبب فتح نزاع الشراء');
      if (!note) return;
      const purchaseAction = action === 'admin-reject-purchase' ? 'reject'
        : action === 'admin-resolve-purchase' ? 'resolve' : 'dispute';
      await api(`/api/admin/point-purchases/${button.dataset.id}/${purchaseAction}`, { method: 'POST', body: { note } });
      await refresh(action === 'admin-reject-purchase' ? 'رفضنا طلب الشراء'
        : action === 'admin-resolve-purchase' ? 'رجعنا الشراء مؤكدًا' : 'فتحنا نزاع الشراء للمراجعة');
    }
    if (action === 'admin-refund-purchase') {
      if (!confirm(`استرداد شراء ${button.dataset.points || ''} نقطة بـ${egp(button.dataset.amount || 0)}؟ غير المستخدم هيتخصم، والمستخدم هيبقى معلّقًا يتسوى من نقاط الكابتن الجاية، من غير رصيد سالب.`)) return;
      const transferReference = prompt('مرجع تحويل الاسترداد');
      if (!transferReference) return;
      const note = prompt('سبب الاسترداد');
      if (!note) return;
      await api(`/api/admin/point-purchases/${button.dataset.id}/refund`, { method: 'POST', body: { transferReference, note } });
      await refresh('سجلنا الاسترداد وخصمنا النقاط');
    }
  } catch (error) { toast(`${friendlyErrorMessage(error)} ${failureOutcomeNote(error)}`, 'error'); }
  finally {
    delete button.dataset.busy;
    button.removeAttribute('aria-busy');
    // Google sign-in keeps its button locked while redirecting/done;
    // everything else is tappable again once its action settles.
    if (!(action === 'google-sign-in'
      && ['starting', 'redirecting', 'returning', 'exchanging', 'done'].includes(state.googleAuthState))) {
      button.disabled = false;
    }
  }
});

document.addEventListener('submit', async (event) => {
  const form = event.target;
  if (!form.id && !form.className) return;
  event.preventDefault();
  // Double-tap guard for every form: a second submit while the first is
  // in flight is ignored, submit buttons lock, and typed values are
  // never cleared by an error (see catch/finally below).
  if (form.dataset.submitting === '1') return;
  form.dataset.submitting = '1';
  form.setAttribute('aria-busy', 'true');
  form.querySelector(':scope > .form-error-summary')?.remove();
  form.querySelectorAll('input,textarea').forEach((field) => {
    if (isNumericFormField(field) && typeof field.value === 'string') field.value = normalizeFormDigits(field.value);
  });
  const data = formData(form);
  const submitButtons = [...form.querySelectorAll('button[type="submit"], button:not([type])')];
  const originallyDisabled = new Map(submitButtons.map((button) => [button, button.disabled]));
  submitButtons.forEach((button) => { button.disabled = true; });
  try {
    if (form.id === 'saved-address-form') {
      const f = new FormData(form);
      const saved = await api('/api/me/addresses', { method:'POST', body:{ label:f.get('label'), kind:f.get('kind'), address:f.get('address'), notes:f.get('notes')||'',
        lat: state.addressPin?.lat ?? '', lng: state.addressPin?.lng ?? '', pinConfirmed: f.get('pinConfirmed')==='true' || f.get('pinConfirmed')==='1', isDefault: f.get('isDefault')==='true' || f.get('isDefault')==='1' } });
      state.addressPin=null; await loadOrders(); render(false); toast(saved.duplicatePrevented ? 'العنوان ده محفوظ عندك بالفعل، ما عملناش نسخة تانية' : 'اتحفظ العنوان'); return;
    }
    if (form.id === 'ban-appeal-form') {
      const identifier = String(data.identifier || '').trim();
      const message = String(data.message || '').trim();
      state.banAppealDraft = { identifier, body: message }; saveBanAppealDraft();
      const result = await api('/api/support/appeal', { method: 'POST', skipAuthRefresh: true, body: {
        identifier,
        password: String(data.password || ''),
        message,
      } });
      clearBanAppealDraft();
      state.banAppealMessage = result.duplicatePrevented
        ? 'اعتراضك وصل قبل كده ولسه قيد المراجعة، ما عملناش نسخة تانية.'
        : 'لو الحساب موقوف، الاعتراض وصل لفريق الدعم للمراجعة. مفيش وعد بموعد أو نتيجة.';
      render(false);
      toast('وصل اعتراضك لخدمة العملاء للمراجعة', 'success');
      return;
    }
    if (form.id === 'home-search') {
      const query = String(data.query || '').trim();
      state.homeQuery = query;
      if (!query) { fieldErrorToast('home-query', 'اكتب عايز إيه الأول'); return; }
      startCreate({ type: 'purchase', details: query });
      return;
    }
    if (form.id === 'location-form') {
      const label = String(data.label || '').trim();
      if (!label) { fieldErrorToast('manual-location', 'اكتب عنوان التوصيل.'); return; }
      setSavedLocation(label); state.locationEdit = false; render(); toast('اتحفظ العنوان'); return;
    }
    if (form.id === 'saved-passenger-form') {
      const savedPassenger = await api('/api/me/passengers', { method:'POST', body:data }); await refresh(savedPassenger.duplicatePrevented ? 'الراكب ده محفوظ عندك بالفعل، ما عملناش نسخة تانية' : 'اتحفظ الراكب'); return;
    }
    if (form.id === 'support-new-form') {
      // Double-tap / re-render guard: one send at a time, draft kept on
      // failure so the customer never retypes the problem.
      if (state.supportNewSending) return;
      const bodyText = String(data.body || '').trim().slice(0, 4000);
      if (bodyText.length < 2) {
        fieldErrorToast('support-new-body', 'اكتب مشكلتك الأول.');
        return;
      }
      state.supportNewDraft = {
        subject: String(data.subject || '').trim().slice(0, 140),
        body: bodyText,
        category: SUPPORT_CATEGORY_LABELS[data.category] ? data.category : 'general',
        orderId: String(data.orderId || ''),
      };
      saveSupportNewDraft();
      state.supportNewSending = true;
      render(false);
      try {
        const result = await api('/api/support/threads', { method: 'POST', body: {
          subject: state.supportNewDraft.subject || supportSubjectFromBody(bodyText),
          body: bodyText,
          category: state.supportNewDraft.category,
          orderId: state.supportNewDraft.orderId || null,
        } });
        clearSupportNewDraft();
        await loadSupportThreads({ silent: true, renderAfter: false }).catch(() => {});
        const threadId = result.thread?.id || result.id;
        if (threadId) await openSupportThread(threadId, { silent: true });
        render(false);
        toast('وصلت رسالتك لخدمة العملاء');
      } finally {
        state.supportNewSending = false;
        if (state.view === 'support' && !state.supportThread?.id) render(false);
      }
      return;
    }
    if (form.id === 'power-contact-form') {
      const result = await api('/api/support/threads', { method: 'POST', body: {
        userId: form.dataset.user,
        subject: String(data.subject || '').trim(),
        body: String(data.body || '').trim(),
        orderId: String(data.orderId || '').trim() || null,
      } });
      await loadSupportThreads({ silent: true, renderAfter: false }).catch(() => {});
      const threadId = result.thread?.id || result.id;
      // Enter the support screen before opening, so leaving it while the
      // thread loads invalidates that open like any other.
      setView('support');
      if (threadId) await openSupportThread(threadId, { silent: true });
      toast('اتبعتت رسالتك للمستخدم');
      return;
    }
    if (form.id === 'support-message-form') {
      const threadOwner = String(state.supportThread?.userId || state.supportThread?.user?.id || '') === String(state.user?.id || '');
      const staffReply = isSupportStaff() && !threadOwner;
      // A notes-only staff member's toggle is locked on (and disabled, so
      // it is absent from FormData); derive internal from capabilities.
      const internal = Boolean(canUseInternalNotes()
        && (data.internal || (staffReply && !hasAnyCapability(['support.reply']))));
      if (staffReply && !internal && !hasAnyCapability(['support.reply'])) {
        toast('الرد على العميل مش متاح لحسابك'); return;
      }
      await api(`/api/support/threads/${encodeURIComponent(state.supportThread.id)}/messages`, {
        method: 'POST', body: { body: String(data.body || '').trim(), internal },
      });
      supportReplyDrafts.delete(supportReplyDraftKey(state.supportThread.id));
      state.supportDraft = ''; state.supportInternal = false;
      await openSupportThread(state.supportThread.id, { silent: true });
      await loadSupportThreads({ silent: true, renderAfter: false }).catch(() => {});
      render(false);
      toast(internal ? 'اتحفظت الملاحظة الداخلية' : 'اتبعتت رسالتك');
      return;
    }
    if (form.id === 'support-transfer-form') {
      if (!hasAnyCapability(['support.assign'])) { toast('تحويل المحادثات مش متاح لحسابك'); return; }
      await api(`/api/support/threads/${encodeURIComponent(state.supportThread.id)}/transfer`, {
        method: 'POST', body: { assigneeId: data.assigneeId },
      });
      await openSupportThread(state.supportThread.id, { silent: true });
      await loadSupportThreads({ silent: true, renderAfter: false }).catch(() => {});
      render(false); toast('اتحولت المحادثة'); return;
    }
    if (form.classList.contains('incident-switch-form')) {
      const paused = form.dataset.paused !== '1';
      const label = form.querySelector('b')?.textContent || 'المفتاح';
      if (!confirm(paused ? `توقف «${label}» مؤقتًا؟ القراءة وإجراءات تقليل الضرر هتفضل شغالة.` : `تشغل «${label}» تاني؟`)) return;
      const result = await api('/api/admin/power/incident-switches', { method: 'POST',
        body: { name: form.dataset.name, paused, reason: data.reason } });
      if (state.powerOverview) state.powerOverview.incidentSwitches = result.incidentSwitches || result.switches;
      render(false); toast(paused ? 'اتوقف مؤقتًا واتسجل السبب' : 'رجع يشتغل واتسجل السبب'); return;
    }
    if (form.id === 'team-task-form') {
      await api('/api/team/tasks', { method: 'POST', body: { title: data.title, category: data.category,
        idempotencyKey: `team-task-${state.user?.id || 'me'}-${Date.now()}` } });
      await loadTeamMetrics({ silent: true }).catch(() => {});
      render(false); toast('بدأت المهمة'); return;
    }
    if (form.id === 'support-status-form') {
      if (!hasAnyCapability(['support.manage'])) { toast('تغيير حالة المحادثات مش متاح لحسابك'); return; }
      await api(`/api/support/threads/${encodeURIComponent(state.supportThread.id)}/status`, {
        method: 'POST', body: { status: data.status },
      });
      await openSupportThread(state.supportThread.id, { silent: true });
      await loadSupportThreads({ silent: true, renderAfter: false }).catch(() => {});
      render(false); toast('اتحدثت حالة المحادثة'); return;
    }
    if (form.id === 'support-escalate-form') {
      const result = await api(`/api/support/threads/${encodeURIComponent(state.supportThread.id)}/escalate`, {
        method: 'POST', body: { reason: data.reason },
      });
      await openSupportThread(state.supportThread.id, { silent: true });
      render(false); toast(result.duplicatePrevented ? 'التصعيد مسجل بالفعل من قريب' : 'اتصعّدت للمدير واتسجل السبب'); return;
    }
    if (form.id === 'support-appeal-form') {
      if (!confirm(data.decision === 'lifted' ? 'رفع الحظر وتفعيل الحساب وقفل الاعتراض؟' : 'استمرار الحظر وقفل الاعتراض؟')) return;
      await api(`/api/support/threads/${encodeURIComponent(state.supportThread.id)}/appeal-decision`, {
        method: 'POST', body: { decision: data.decision, reason: data.reason },
      });
      await openSupportThread(state.supportThread.id, { silent: true });
      await loadSupportThreads({ silent: true, renderAfter: false }).catch(() => {});
      render(false); toast('اتنفذ قرار الاعتراض واتسجل'); return;
    }
    if (form.id === 'power-user-mode-form') {
      const roles = new FormData(form).getAll('roles').map(String);
      if (!roles.length) { toast('اختار وضع واحد على الأقل'); return; }
      if (!roles.includes(data.activeRole)) { toast('الوضع الحالي لازم يكون من الأوضاع المسموحة'); return; }
      const permanentRoles = Boolean(data.permanentRoles);
      if (permanentRoles && state.user.role !== 'developer') { toast('منح دور إداري دائم للمطور فقط'); return; }
      if (permanentRoles && data.expiresAt) { toast('اختار تاريخ انتهاء أو منح دائم، مش الاتنين'); return; }
      const modeTarget = powerUsers().find((item) => String(item.id) === String(form.dataset.user));
      const existingRoles = asArray(modeTarget?.grantedRoles).length ? modeTarget.grantedRoles : [modeTarget?.role];
      const newPrivilegedRoles = roles.filter((role) => PRIVILEGED_ROLES.includes(role)
        && role !== modeTarget?.baseRole && !existingRoles.includes(role));
      if (newPrivilegedRoles.length && !data.expiresAt && !permanentRoles) {
        toast('حدد تاريخ انتهاء الدور الإداري الجديد خلال 90 يومًا');
        document.getElementById('power-mode-expires')?.focus(); return;
      }
      const modeExpiresMs = data.expiresAt ? new Date(data.expiresAt).getTime() : null;
      if (data.expiresAt && (!Number.isFinite(modeExpiresMs) || modeExpiresMs <= Date.now() || modeExpiresMs > Date.now() + 90 * 24 * 60 * 60 * 1000)) {
        toast('اختار تاريخ انتهاء للأدوار الإضافية خلال 90 يومًا'); return;
      }
      await api(`/api/admin/power/users/${encodeURIComponent(form.dataset.user)}/action`, { method: 'POST', body: {
        action: 'mode', roles, activeRole: data.activeRole, reason: String(data.reason || '').trim(),
        ...(permanentRoles ? { expiresAt: null } : data.expiresAt ? { expiresAt: new Date(data.expiresAt).toISOString() } : {}),
      } });
      await loadPowerOverview({ silent: true }).catch(() => {});
      await loadMe({ retries: 1 }).catch(() => {});
      await loadOrders().catch(() => {});
      render(false); toast('اتحدثت أوضاع الحساب'); return;
    }
    if (form.id === 'power-user-action-form') {
      const action = data.action;
      const permanent = data.duration === 'permanent';
      const reason = String(data.reason || '').trim();
      if (['ban', 'close'].includes(action) && !reason) { toast('اكتب سبب الحظر أو الإغلاق'); return; }
      if (['ban', 'close', 'revoke_sessions'].includes(action)
        && !confirm({ ban: 'تحظر الحساب ده؟ مش هيقدر يستخدم انجوبيا لحد ما الحظر يخلص أو يتلغي.', close: 'تقفل الحساب ده؟ مش هيقدر يدخل أو يطلب لحد ما يرجع نشط.', reactivate: 'ترجّع الحساب ده نشط؟ هيقدر يدخل ويستخدم انجوبيا من جديد.', revoke_sessions: 'تنهي كل جلسات الحساب ده؟ هيحتاج يسجل دخول من جديد على كل أجهزته.', force_profile: 'تطلب استكمال بيانات الحساب ده؟ هيشوف طلب الاستكمال في حسابه.' }[action] || 'تنفذ الإجراء ده على الحساب؟')) return;
      await api(`/api/admin/power/users/${encodeURIComponent(form.dataset.user)}/action`, { method: 'POST', body: {
        action,
        durationHours: action === 'ban' && !permanent ? Number(data.duration) : null,
        permanent: action === 'ban' ? permanent : false,
        reason,
      } });
      await loadPowerOverview({ silent: true }).catch(() => {});
      await loadOrders().catch(() => {});
      render(false);
      toast({ ban: 'اتحظر الحساب', close: 'اتقفل الحساب', reactivate: 'رجع الحساب نشط', revoke_sessions: 'انتهت جلسات الحساب', force_profile: 'طلبنا استكمال البيانات' }[action] || 'اتنفذ الإجراء');
      return;
    }
    if (form.id === 'power-order-action-form') {
      const action = data.action;
      const orderId = String(data.orderId || '').trim();
      const reason = String(data.reason || '').trim();
      const captainId = String(data.captainId || '').trim();
      const percent = data.percent === '' || data.percent === undefined ? null : Number(data.percent);
      const managerNote = String(data.managerNote || '').trim();
      if (!orderId) { fieldErrorToast('power-order-action-order', 'اكتب رقم الطلب'); return; }
      if (!reason) { fieldErrorToast('power-order-action-reason', 'اكتب سبب الإجراء'); return; }
      if (action === 'reassign' && !captainId) { fieldErrorToast('power-order-action-captain', 'اختار الكابتن الجديد'); return; }
      if (action === 'refund_fee') {
        if (!(percent > 0)) { fieldErrorToast('power-order-action-percent', 'اكتب نسبة تخفيض الرسوم'); return; }
        if (isSupportRole() && percent > 50) { fieldErrorToast('power-order-action-percent', 'خدمة العملاء تقدر تخفض الرسوم لحد 50٪ بس'); return; }
        if (percent > 100) { fieldErrorToast('power-order-action-percent', 'النسبة ما تزيدش عن 100٪'); return; }
        if (isSupportRole() && !managerNote) { fieldErrorToast('power-order-action-manager-note', 'اكتب ملاحظة للمدير، هي إلزامية لخدمة العملاء'); return; }
      }
      const effect = action === 'cancel' ? 'تلغي الطلب؟ مش هيتنفذ، وهنبلغ الطرف التاني بالسبب، ومفيش رسوم منصة على طلب ما كملش.'
        : action === 'reassign' ? 'الطلب هيتنقل للكابتن المختار وهيوصله إشعار بالسبب.'
          : action === 'escalate' ? 'الطلب هيتصعّد للمدير بالسبب، من غير تغيير حالته أو مبلغه.'
            : `تخفّض أو تسترد رسوم الطلب ده؟ هيتسجل التعديل في كشف الحساب ومش هيتمسح السجل القديم. النسبة ${percent}٪${isSupportRole() ? ' ضمن حد 50٪ التراكمي' : ''}، وملاحظة المدير هتتسجل معاه.`;
      if (!confirm(`${effect}\nالسبب: ${reason}\nنكمل؟`)) return;
      const body = {
        action, reason,
        captainId: action === 'reassign' ? captainId : null,
        percent: action === 'refund_fee' ? percent : null,
        managerNote: managerNote || null,
      };
      const signature = `${orderId}:${JSON.stringify(body)}`;
      if (state.orderActionAttempt?.signature !== signature) {
        state.orderActionAttempt = { signature, idempotencyKey: idempotencyKey() };
      }
      await api(`/api/admin/power/orders/${encodeURIComponent(orderId)}/action`, {
        method: 'POST', body: { ...body, idempotencyKey: state.orderActionAttempt.idempotencyKey },
      });
      state.orderActionAttempt = null;
      await loadPowerOverview({ silent: true }).catch(() => {});
      await loadPowerAccounting({ silent: true }).catch(() => {});
      await loadOrders().catch(() => {});
      render(false);
      toast({ cancel: 'اتلغى الطلب', reassign: 'اتعاد إسناد الطلب', escalate: 'اتصعّد الطلب للمدير', refund_fee: 'اتخفضت رسوم الطلب' }[action] || 'اتنفذ إجراء الطلب');
      return;
    }
    if (form.id === 'fee-exemption-form') {
      const body = {
        userId: data.userId, kind: data.kind,
        amount: data.amount === '' || data.amount === undefined ? null : Number(data.amount),
        orders: data.orders === '' || data.orders === undefined ? null : Number(data.orders),
        expiresAt: data.expiresAt ? new Date(data.expiresAt).toISOString() : null,
        reason: String(data.reason || '').trim(),
      };
      if (body.kind === 'orders' && !(body.orders > 0)) { toast('اكتب عدد الطلبات المعفاة'); return; }
      if (body.kind === 'time' && !body.expiresAt) { toast('اختار تاريخ انتهاء الإعفاء'); return; }
      if (['percent', 'fixed'].includes(body.kind) && !(body.amount > 0)) { toast('اكتب قيمة الإعفاء'); return; }
      const signature = JSON.stringify(body);
      if (state.feeExemptionAttempt?.signature !== signature) {
        state.feeExemptionAttempt = { signature, idempotencyKey: idempotencyKey() };
      }
      await api('/api/admin/power/fee-exemptions', { method: 'POST', body: { ...body, idempotencyKey: state.feeExemptionAttempt.idempotencyKey } });
      state.feeExemptionAttempt = null;
      await loadPowerOverview({ silent: true }).catch(() => {});
      await loadPowerAccounting({ silent: true }).catch(() => {});
      render(false); toast('اتمنح إعفاء الرسوم'); return;
    }
    if (form.id === 'order-fee-adjustment-form') {
      const body = {
        mode: isSupportRole() ? 'percent' : data.mode,
        amount: data.amount === '' || data.amount === undefined ? null : Number(data.amount),
        percent: data.percent === '' || data.percent === undefined ? null : Number(data.percent),
        reason: String(data.reason || '').trim(),
        managerNote: String(data.managerNote || '').trim() || null,
      };
      if (isSupportRole()) {
        if (!(body.percent > 0)) { fieldErrorToast('fee-adjustment-percent', 'اكتب نسبة التخفيض'); return; }
        if (body.percent > 50) { fieldErrorToast('fee-adjustment-percent', 'خدمة العملاء تقدر تخفض الرسوم لحد 50٪ بس'); return; }
        if (!body.managerNote) { fieldErrorToast('fee-adjustment-manager-note', 'اكتب ملاحظة للمدير، هي إلزامية لخدمة العملاء'); return; }
        body.amount = null;
      }
      if (['reduce', 'refund', 'fixed'].includes(body.mode) && !(body.amount >= 0)) { toast('اكتب مبلغ التعديل'); return; }
      if (body.mode === 'percent' && !(body.percent > 0)) { toast('اكتب نسبة التخفيض'); return; }
      if (body.percent !== null && body.percent > 100) { toast('النسبة ما تزيدش عن 100٪'); return; }
      const signature = `${data.orderId}:${JSON.stringify(body)}`;
      if (state.feeAdjustmentAttempt?.signature !== signature) {
        state.feeAdjustmentAttempt = { signature, idempotencyKey: idempotencyKey() };
      }
      await api(`/api/admin/power/orders/${encodeURIComponent(data.orderId)}/fee-adjustment`, {
        method: 'POST', body: { ...body, idempotencyKey: state.feeAdjustmentAttempt.idempotencyKey },
      });
      state.feeAdjustmentAttempt = null;
      await loadPowerOverview({ silent: true }).catch(() => {});
      await loadPowerAccounting({ silent: true }).catch(() => {});
      render(false); toast('اتعدلت رسوم الطلب'); return;
    }
    if (form.id === 'accounting-adjustment-form') {
      if (isSupportRole() || !hasAnyCapability(['accounting.adjust'])) { toast('التسويات اليدوية للمدير والمطور؛ الدعم يخفض رسوم طلب محدد لحد 50٪ بملاحظة للمدير'); return; }
      const body = {
        userId: data.userId || null,
        orderId: String(data.orderId || '').trim() || null,
        type: String(data.type || '').trim(),
        amount: data.amount === '' || data.amount === undefined ? null : Number(data.amount),
        reversesReference: String(data.reversesReference || '').trim() || null,
        reason: String(data.reason || '').trim(),
      };
      state.accountingAdjustmentDraft = {
        userId: body.userId || '', orderId: body.orderId || '', type: body.type,
        amount: data.amount ?? '', reversesReference: body.reversesReference || '', reason: body.reason,
      };
      if (!ACCOUNTING_ADJUSTMENT_TYPES.some(([value]) => value === body.type)) {
        fieldErrorToast('accounting-type', 'اختار نوع التسوية من القائمة'); return;
      }
      if (body.type === 'reversal' && !body.reversesReference) {
        toast('اكتب مرجع القيد الأصلي المطلوب عكسه');
        document.getElementById('accounting-reverses-reference')?.focus(); return;
      }
      if (body.type !== 'reversal' && !(body.amount > 0)) {
        fieldErrorToast('accounting-amount', 'اكتب مبلغ تسوية أكبر من صفر'); return;
      }
      if (body.type.startsWith('fee_') && (!body.userId || !body.orderId)) {
        toast('تسوية الرسوم محتاجة حساب وطلب مرتبطين');
        document.getElementById(body.userId ? 'accounting-order' : 'accounting-user')?.focus(); return;
      }
      const signature = JSON.stringify(body);
      // First submit only previews; execution needs the separate confirm
      // press with the exact same values (any edit clears the preview).
      if (state.accountingAdjustmentPreview?.signature !== signature) {
        state.accountingAdjustmentPreview = { signature, body };
        render(false);
        document.getElementById('accounting-adjustment-preview')
          ?.scrollIntoView({ behavior: preferredScrollBehavior(), block: 'center' });
        toast('راجع المعاينة، ولسه ما اتنفذش حاجة');
        return;
      }
      if (state.accountingAttempt?.signature !== signature) {
        state.accountingAttempt = { signature, idempotencyKey: idempotencyKey() };
      }
      await api('/api/admin/power/accounting/adjustments', {
        method: 'POST', body: { ...body, idempotencyKey: state.accountingAttempt.idempotencyKey },
      });
      state.accountingAttempt = null;
      state.accountingAdjustmentPreview = null;
      state.accountingAdjustmentDraft = { userId: '', orderId: '', type: 'adjustment_credit', amount: '', reversesReference: '', reason: '' };
      await loadPowerAccounting({ silent: true }).catch(() => {});
      await loadPowerOverview({ silent: true }).catch(() => {});
      render(false); toast('اتسجلت التسوية'); return;
    }
    if (form.id === 'customer-profile-form') {
      const { address, saveAddress, ...profile } = data;
      const updated = await api('/api/me/profile', { method: 'POST', body: profile });
      state.user = updated.user;
      // No auto-save: typing an optional profile address never creates
      // a saved/default address unless the unchecked opt-in is chosen.
      if (saveAddress === '1' && String(address || '').trim()) {
        await api('/api/me/addresses', { method: 'POST', body: { label: 'البيت', kind: 'home', address: String(address).trim(), notes: '', isDefault: true } });
      }
      await loadOrders();
      if (state.pendingCreate && !profileIncomplete()) {
        state.pendingCreate = false; state.createStep = 3; saveCreateResume(3, false); setView('create');
        toast('بياناتك اكتملت. راجع طلبك وابعه');
      } else { render(); toast('اتحفظت بياناتك'); }
      return;
    }
    if (form.id === 'order-form') {
      if (!validateStep(1) || !validateStep(2) || !validateStep(3)) return;
      if (!state.user) {
        state.pendingCreate = true; state.registerRole = 'customer'; saveCreateResume(3, true); setView('auth');
        toast('سجّل عشان تبعت طلبك'); return;
      }
      if (profileIncomplete()) {
        const profile = {
          name: document.getElementById('customer-name')?.value?.trim(),
          phone: document.getElementById('customer-phone')?.value?.trim(),
          gender: form.querySelector('[name="customerGender"]:checked')?.value || '',
        };
        if (!profile.name || !profile.phone || !profile.gender) { toast('كمّل الاسم والهاتف والنوع قبل إرسال الطلب'); return; }
        const updated = await api('/api/me/profile', { method: 'POST', body: profile });
        state.user = updated.user;
      }
      const { customerName, customerPhone, customerGender, savePassenger, ...orderDraft } = state.draft;
      if (orderDraft.type !== 'purchase') orderDraft.purchaseEstimate = '0';
      // One idempotency key per exact draft signature: a lost response or
      // double submit retries the same creation and returns the same
      // order; editing the draft starts a genuinely new attempt/key.
      const signature = JSON.stringify({ userId: state.user.id, draft: orderDraft });
      state.orderCreateAttempt = resolvePersistedAttempt('orderCreate', signature, state.orderCreateAttempt);
      try {
        await api('/api/orders', {
          method: 'POST',
          body: { ...orderDraft, idempotencyKey: state.orderCreateAttempt.idempotencyKey },
        });
      } catch (error) {
        // Offline or a lost answer: never claim the order was sent. The
        // draft and the attempt key stay, so pressing send again resolves
        // the same creation instead of making a duplicate order.
        if (!error?.status || error.code === 'offline' || error.code === 'service_unavailable') {
          throw new Error('الطلب مابعتش أو مقدرناش نتأكد إنه وصل. اللي كتبته محفوظ، دوس إرسال تاني وهنحسمها من غير طلب مكرر.');
        }
        throw error;
      }
      state.orderCreateAttempt = null; clearPersistedAttempt('orderCreate');
      if (savePassenger && orderDraft.type === 'ride' && orderDraft.passengerName && orderDraft.passengerGender && !orderDraft.savedPassengerId) {
        await api('/api/me/passengers', { method:'POST', body:{ name:orderDraft.passengerName, relationship:orderDraft.passengerRelationship || 'other', gender:orderDraft.passengerGender, phone:orderDraft.passengerPhone || '' } }).catch(() => {});
      }
      clearOrderDraft(); state.places = []; state.placesQuery = ''; state.placesLoading = false; state.placesMessage = ''; state.createStep = 1; state.reorderReview = false; clearCreateResume();
      state.ordersFilter = 'active'; state.view = 'orders';
      await refresh('وصل طلبك إلى الكباتن. تقدر تلغي بسبب حقيقي قبل الشراء أو الاستلام أو الركوب.');
      return;
    }
    if (form.classList.contains('negotiate-form')) {
      // One key per exact negotiation attempt (captain + order + fare):
      // a lost response retries the same offer and cannot spend a second
      // point, while changing the fare is a genuinely new attempt/key.
      const fare = Number(data.fare);
      const minFare = Number(state.config?.minCaptainFare ?? 30);
      if (!Number.isFinite(fare) || fare < minFare) {
        showFieldError(form.querySelector('[name="fare"]'),
          `اكتب أجرة ${minFare} جنيهًا أو أكتر عشان تكمل. ما اتخصمتش نقطة.`);
        return;
      }
      const signature = JSON.stringify({
        userId: state.user?.id || '', orderId: form.dataset.order, fare,
      });
      state.negotiateOfferAttempt = resolvePersistedAttempt('negotiate', signature, state.negotiateOfferAttempt);
      let result;
      try {
        result = await api(`/api/orders/${form.dataset.order}/offers`, {
          method: 'POST',
          body: {
            kind: 'negotiate', fare,
            idempotencyKey: state.negotiateOfferAttempt.idempotencyKey,
          },
        });
      } catch (error) {
        // Offline/timeout: never claim the offer is live and never claim
        // a point was or was not spent when the answer was lost. The
        // attempt key stays, so pressing «تفاوض» again with the same
        // fare resolves the same offer instead of spending a second point.
        if (!error?.status || error.code === 'offline' || error.code === 'service_unavailable') {
          throw new Error('النت قطع أو مقدرناش نتأكد. العرض مش محسوب شغال لحد ما يوصلك تأكيد؛ دوس «تفاوض» تاني بنفس الأجرة وهنحسمها من غير نقطة تانية.');
        }
        throw error;
      }
      state.negotiateOfferAttempt = null; clearPersistedAttempt('negotiate');
      state.points = result.points;
      await refresh(result.duplicatePrevented
        ? 'عرضك كان وصل قبل كده، رجعناه نفسه وما اتخصمتش نقطة تانية'
        : 'اتبعت عرض التفاوض، وصالح 10 دقائق');
    }
    if (form.classList.contains('purchase-form')) {
      const file = form.querySelector('[name="invoice"]').files[0];
      let invoiceData = '';
      if (file) invoiceData = await new Promise((resolve, reject) => {
        const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(file);
      });
      const result = await api(`/api/orders/${form.dataset.order}/purchase`, {
        method: 'POST', body: { actualPurchaseAmount: data.actualPurchaseAmount, substituteText: data.substituteText, invoiceData },
      });
      await refresh(result.needsApproval ? 'بعتنا السعر والفرق للعميل. ما تشتريش قبل موافقته' : 'اتسجل سعر الشراء النهائي');
    }
    if (form.classList.contains('delivery-code-form')) {
      await api(`/api/orders/${form.dataset.order}/delivery-code-verify`, { method: 'POST', body: { code: String(data.code || '').trim() } });
      delete state.deliveryCodes[form.dataset.order];
      await refresh('تم تأكيد التسليم والطلب خلص');
    }
    if (form.classList.contains('rating-form')) {
      const stars = Number(data.stars);
      if (!Number.isInteger(stars) || stars < 1 || stars > 5) {
        showFieldError(form.querySelector('[name="stars"]'), 'اختار عدد النجوم بنفسك الأول.');
        return;
      }
      const ratingResult = await api(`/api/orders/${form.dataset.order}/rating`, { method: 'POST', body: { stars, tags: data.tag ? [data.tag] : [], comment: data.comment } });
      await refresh(ratingResult.commentFiltered
        ? 'شكرًا، تقييمك اتحفظ. التعليق ده مش هيتنشر.'
        : 'شكرًا، تقييمك اتحفظ');
    }
    if (form.classList.contains('complaint-form')) {
      const result = await api(`/api/orders/${form.dataset.order}/complaint`, { method: 'POST', body: data });
      await refresh(result.message || 'اتبعت الشكوى للإدارة');
    }
    if (form.id === 'notification-preferences-form') {
      const result = await api('/api/me/notification-preferences', { method: 'PUT', body: {
        support: Boolean(form.elements.support?.checked),
        rewards: Boolean(form.elements.rewards?.checked),
        marketing: Boolean(form.elements.marketing?.checked),
        quietHours: Boolean(form.elements.quietHours?.checked),
      } });
      if (state.user) state.user = { ...state.user, notificationPreferences: result.notificationPreferences };
      await refresh('اتحفظت اختيارات الإشعارات'); return;
    }
    if (form.id === 'redeem-coupon-form') {
      const couponCode = String(data.code || '').trim().toUpperCase();
      state.couponRedeemAttempt = resolvePersistedAttempt('couponRedeem', couponCode, state.couponRedeemAttempt);
      const result = await api('/api/me/coupons/redeem', { method: 'POST', body: { code: couponCode, idempotencyKey: state.couponRedeemAttempt.idempotencyKey } });
      state.couponRedeemAttempt = null; clearPersistedAttempt('couponRedeem');
      state.user = result.user; state.points = result.points ?? state.points;
      state.myCoupons = { fareCreditBalance: result.fareCreditBalance, feeExemptOrders: result.feeExemptOrders, redemptions: result.redemptions };
      await refresh('تم تفعيل الكوبون'); return;
    }
    if (form.id === 'coupon-create-form' || form.classList.contains('coupon-edit-form')) {
      const body = { ...data, amount: Number(data.amount), perUserLimit: Number(data.perUserLimit),
        maxRedemptions: data.maxRedemptions ? Number(data.maxRedemptions) : null,
        startsAt: data.startsAt ? new Date(data.startsAt).toISOString() : null,
        expiresAt: data.expiresAt ? new Date(data.expiresAt).toISOString() : null,
        active: data.active === 'true' || data.active === true };
      if (form.id === 'coupon-create-form') await api('/api/admin/coupons', { method: 'POST', body });
      else await api(`/api/admin/coupons/${form.dataset.id}`, { method: 'PATCH', body });
      await refresh(form.id === 'coupon-create-form' ? 'اتعمل الكوبون' : 'اتعدل الكوبون'); return;
    }
    if (form.id === 'buy-points-form') {
      const points = Number(data.points);
      const paymentReference = String(data.paymentReference || '').trim();
      // The amount shown on screen is locked into the attempt; the
      // server stops the purchase if the price moved since.
      const expectedAmount = points * pointPrice();
      // An unresolved interrupted attempt must be checked against the
      // server record first; only a verified-missing attempt may be
      // resubmitted, so a price move can never spawn a second purchase.
      if (state.pointPurchaseUncertain && !state.pointPurchaseCheckedMissing) {
        throw new Error('اضغط «اسأل تاني عن حالة الشراء» الأول عشان نتأكد الطلب وصل ولا لأ، وبعدها كمّل من غير تكرار.');
      }
      if (state.pointPurchaseAttempt?.points !== points
        || state.pointPurchaseAttempt?.paymentReference !== paymentReference
        || state.pointPurchaseAttempt?.expectedAmount !== expectedAmount) {
        state.pointPurchaseAttempt = { points, paymentReference, expectedAmount, idempotencyKey: idempotencyKey() };
      }
      savePointPurchaseAttempt();
      let result;
      try {
        result = await api('/api/captain/points/purchase', { method: 'POST',
          body: { points, paymentReference, expectedAmount, idempotencyKey: state.pointPurchaseAttempt.idempotencyKey } });
      } catch (error) {
        if (error?.code === 'amount_changed') {
          // Nothing was created at another amount; a fresh attempt at
          // the newly shown total is a new, explicit confirmation.
          clearPointPurchaseAttempt();
          await refresh();
          throw error;
        }
        if (!error?.status || error.code === 'offline' || error.code === 'service_unavailable') {
          state.pointPurchaseUncertain = true;
          render(false);
          throw new Error('النت قطع ومش متأكدين طلب الشراء وصل ولا لأ. اضغط «اسأل تاني عن حالة الشراء» وهنحسمها من غير ما يتكرر الطلب.');
        }
        throw error;
      }
      clearPointPurchaseAttempt();
      toast(safeUserMessage(result.message, 'اتسجل طلب شراء النقاط')); await refresh();
    }
    if (form.id === 'profile-presentation-form') {
      const profilePhotoVisibility = data.profilePhotoVisibility === 'public' ? 'public' : 'hidden';
      const avatar3dId = String(data.avatar3dId || 'avatar-1');
      const result = await api('/api/me/profile-presentation', { method: 'PATCH',
        body: { profilePhotoVisibility, avatar3dId } });
      const saved = result?.user || result || {};
      state.user = { ...state.user, ...saved,
        profilePhotoVisibility: saved.profilePhotoVisibility || profilePhotoVisibility,
        avatar3dId: saved.avatar3dId || avatar3dId };
      toast(profilePhotoVisibility === 'public'
        ? 'اتحفظ. صورتك الحقيقية هتظهر للناس.'
        : 'اتحفظ. صورتك مخفية، والأفاتار هيظهر مكانها.', 'success');
      render(false);
    }
    if (form.id === 'verification-form') {
      const { name, phone, gender, vehicleType, vehiclePlate, documentReference } = data;
      const updated = await api('/api/me/profile', { method: 'POST', body: { name, phone, gender } });
      state.user = updated.user;
      {
        const documentTypes = CAPTAIN_ALL_DOCUMENT_TYPES;
        const missingRequired = CAPTAIN_REQUIRED_DOCUMENTS
          .filter(([type]) => {
            const existing = state.captainDocuments.find((doc) => doc.documentType === type && doc.status !== 'superseded');
            const chosen = form.querySelector(`[name="document_${type}"]`)?.files?.[0];
            return !chosen && (!existing || ['rejected', 'expired'].includes(existing.status));
          })
          .map(([, label]) => label);
        if (missingRequired.length) {
          throw new Error(`لسه ناقص: ${missingRequired.join('، ')}`);
        }
        const selected = documentTypes
          .map((type) => ({ type, input: form.querySelector(`[name="document_${type}"]`), file: form.querySelector(`[name="document_${type}"]`)?.files?.[0] }))
          .filter((item) => item.file);
        const setDocumentStatus = (type, text) => {
          const node = form.querySelector(`[data-document-upload-status="${type}"]`);
          if (node) node.textContent = text;
        };
        // Validate every selected file before uploading any of them, so a
        // wrong type/size in the last field never leaves a half-uploaded set.
        for (const { type, input, file } of selected) {
          const allowedType = ['image/jpeg', 'image/png', 'image/webp'].includes(file.type)
            || (!file.type && /\.(jpe?g|png|webp)$/i.test(file.name || ''));
          if (!allowedType) {
            const message = `${captainDocumentTypeLabel(type)}: ارفع صورة JPG أو PNG أو WebP فقط.`;
            setDocumentStatus(type, 'الرفع وقف: نوع الملف مش صورة مقبولة.');
            showFieldError(input, message);
            throw new Error(message);
          }
          if (!file.size || file.size > 2000000) {
            const message = `${captainDocumentTypeLabel(type)}: صورة المستند أكبر من 2 ميجا. اختار صورة أصغر.`;
            setDocumentStatus(type, 'الرفع وقف: الصورة أكبر من 2 ميجا.');
            showFieldError(input, message);
            throw new Error(message);
          }
        }
        const failures = [];
        let uploadedCount = 0;
        for (let index = 0; index < selected.length; index += 1) {
          const { type, input, file } = selected[index];
          const previous = state.captainDocuments.find((doc) => doc.documentType === type && doc.status !== 'superseded');
          setDocumentStatus(type, 'بنرفع الصورة…');
          try {
            const dataUrl = await new Promise((resolve, reject) => {
              const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(new Error('معرفناش نقرا الصورة من الجهاز؛ اختارها تاني.')); reader.readAsDataURL(file);
            });
            const result = await api('/api/me/documents', { method: 'POST', body: { documentType: type, dataUrl, fileName: file.name } });
            if (result.document) {
              state.captainDocuments = [result.document, ...state.captainDocuments.filter((doc) => doc.id !== result.document.id)];
            }
            uploadedCount += 1;
            setDocumentStatus(type, 'اترفع وبقى قيد المراجعة.');
          } catch (error) {
            // The exact same file already pending/approved is not a failure:
            // it is already there, and re-uploading must not un-verify.
            if (error?.code === 'captain_document_duplicate' && error.documentType === type
              && ['pending', 'approved'].includes(error.documentStatus)) {
              setDocumentStatus(type, error.documentStatus === 'approved'
                ? 'مرفوع بالفعل ومقبول؛ ما اترفعش تاني.'
                : 'مرفوع بالفعل وقيد المراجعة؛ ما اترفعش تاني.');
              continue;
            }
            let message = friendlyErrorMessage(error);
            // Interrupted upload: ask the server what actually landed before
            // saying it failed, so a lost response is never shown as missing
            // and a retry never duplicates (server also blocks same-file).
            if (!error?.status || error.code === 'offline' || error.code === 'service_unavailable') {
              try {
                const docs = await api('/api/me/documents');
                state.captainDocuments = docs.documents || state.captainDocuments;
                const current = state.captainDocuments.find((doc) => doc.documentType === type && doc.status !== 'superseded');
                if (current && current.id !== previous?.id && ['pending', 'approved'].includes(current.status)) {
                  uploadedCount += 1;
                  setDocumentStatus(type, 'النت قطع، بس الصورة وصلت وبقت قيد المراجعة.');
                  continue;
                }
              } catch { /* still unknown: say so below, never claim pending */ }
              message = 'الرفع وقف والنت قطع؛ الصورة مش مؤكدة عندنا. جرّب تاني وهنمنع التكرار لو كانت وصلت.';
            }
            setDocumentStatus(type, `الرفع وقف: ${message}`);
            showFieldError(input, `${captainDocumentTypeLabel(type)}: ${message}`, { focus: failures.length === 0 });
            failures.push(captainDocumentTypeLabel(type));
            if (!error?.status || error.code === 'offline' || error.code === 'service_unavailable') {
              for (const rest of selected.slice(index + 1)) {
                setDocumentStatus(rest.type, 'لسه ما اترفعش لأن الرفع وقف قبله.');
                failures.push(captainDocumentTypeLabel(rest.type));
              }
              break;
            }
          }
        }
        if (failures.length) {
          throw new Error(uploadedCount
            ? `اترفع ${uploadedCount} مستند، والرفع وقف عند: ${failures.join('، ')}. صلّح اللي وقف وجرّب تاني؛ اللي اترفع مش هيتكرر.`
            : `الرفع وقف عند: ${failures.join('، ')}. صلّح اللي وقف وجرّب تاني.`);
        }
      }
      const verified = await api('/api/me/verification', { method: 'POST', body: { phone, gender, vehicleType, vehiclePlate, documentReference } });
      state.user = verified.user;
      await refresh('اتبعت بياناتك للمراجعة. الطلبات هتظهر بعد الاعتماد');
    }
    if (form.id === 'fee-tier-form') {
      const reason = String(data.reason || '').trim();
      if (!reason) { fieldErrorToast('fee-tier-reason', 'اكتب سبب شريحة الرسوم'); return; }
      if (!confirm(`إضافة شريحة أجرة ${data.minFare}–${data.maxFare || 'أكتر'} ج برسوم ${egp(data.fee)}؟ هتطبق على الطلبات المقبولة بعد كده بس، والسبب هيتسجل.`)) return;
      await api('/api/admin/fee-tiers', { method: 'POST', body: { minFare: data.minFare, maxFare: data.maxFare || null, fee: data.fee, reason } });
      state.config = await api('/api/config'); await refresh('اتزودت شريحة الرسوم');
    }

    if (form.id === 'delete-account-form') {
      if (String(data.confirmation || '') !== 'حذف حسابي') {
        fieldErrorToast('delete-account-confirmation', 'اكتب «حذف حسابي» للتأكيد');
        return;
      }
      if (!confirm('تحذف حسابك نهائيًا؟ هتتقفل جلسات دخولك، ومش هتقدر ترجع الحساب بعد الحذف. سجلات الطلبات والمال والتدقيق اللازمة قانونًا قد تفضل من غير بيانات هويتك.')) return;
      await api('/api/me/delete-account', { method: 'POST', body: { confirmation: data.confirmation, password: data.password || undefined } });
      await window.ingobiaGoogleSignOut?.().catch(() => {});
      const cleared = await clearSessionLocal();
      state.savedAddresses=[]; state.recentPlaces=[]; state.savedPassengers=[]; state.captainDocuments=[]; state.myComplaints=[]; state.myCoupons=null; state.myReferral=null;
      clearGooglePending(); state.googleAuthState = 'idle'; googleRedirectConsumePromise = null;
      setView('home');
      toast(cleared ? 'اتحذف حسابك واتقفلت جلسات الدخول'
        : 'اتحذف حسابك، لكن تعذر حذف جلسة الجهاز من التخزين الآمن. اقفل التطبيق وافتحه للتأكد.');
      return;
    }
    if (form.classList.contains('doc-up-form')) { await staffDocUpload(form, data); return; }
    if (form.classList.contains('admin-document-review-form')) {
      if (data.status === 'rejected' && !String(data.note || '').trim()) {
        const noteField = form.querySelector('[name="note"]');
        if (noteField) showFieldError(noteField, 'اكتب سبب رفض المستند عشان يوصل للكابتن.');
        throw new Error('اكتب سبب رفض المستند عشان يوصل للكابتن.');
      }
      await api(`/api/admin/documents/${form.dataset.id}/review`, { method: 'POST', body: { status: data.status, note: data.note, expiresAt: data.expiresAt ? new Date(`${data.expiresAt}T23:59:59`).toISOString() : null } });
      state.adminDocumentPreview = null;
      await refresh('اتسجل قرار مراجعة المستند وبعتناه للكابتن');
    }
    if (form.classList.contains('fraud-review-form')) {
      await api(`/api/admin/fraud-flags/${encodeURIComponent(form.dataset.id)}/review`, { method: 'POST', body: data });
      await refresh('اتسجل قرار مراجعة تنبيه الاحتيال'); return;
    }
    if (form.classList.contains('complaint-status-form')) {
      const terminalComplaint = ['proven','rejected','resolved'].includes(data.status);
      const outcomeField = form.querySelector('[name="outcome"]');
      if (terminalComplaint && outcomeField && !data.outcome) {
        showFieldError(outcomeField, 'اختر نتيجة النزاع: استكمال الطلب أو إلغاؤه.');
        throw new Error('اختر نتيجة النزاع: استكمال الطلب أو إلغاؤه.');
      }
      await api(`/api/admin/complaints/${form.dataset.id}/status`, { method: 'POST',
        body: { status: data.status, note: data.note, ...(terminalComplaint && data.outcome ? { outcome: data.outcome } : {}) } });
      await refresh('اتحدثت الشكوى');
    }
    if (form.classList.contains('trust-incident-form')) {
      const body = { decision: data.decision, type: data.type, severity: data.severity, note: data.note };
      if (data.restriction) body.restriction = data.restriction;
      await api(`/api/admin/incidents/${form.dataset.id}/review`, { method: 'POST', body });
      await refresh('اتسجل قرار واقعة الثقة');
    }
  } catch (error) {
    // Keep everything typed: remember it for the next repaint and put the
    // error under its field when we can name one, else at the form top.
    captureUnsavedForm(form);
    showFormError(form, error);
    toast(friendlyErrorMessage(error), 'error');
  } finally {
    delete form.dataset.submitting;
    form.removeAttribute('aria-busy');
    submitButtons.forEach((button) => {
      if (button.isConnected) button.disabled = originallyDisabled.get(button);
    });
    // Still on screen (validation stop, cancelled confirm, or error):
    // keep the draft. Replaced by a repaint after success: forget it so
    // submitted text never resurrects in the fresh blank form.
    if (form.isConnected) captureUnsavedForm(form);
    else forgetUnsavedForm(form);
  }
});

// Warm Firebase on intent only: auth screen idle, pointerdown, or focus.
document.addEventListener('pointerdown', (event) => {
  if (event.target.closest?.('[data-action="google-sign-in"]')) window.ingobiaGooglePreload?.();
}, { passive: true });
document.addEventListener('focusin', (event) => {
  if (event.target.closest?.('[data-action="google-sign-in"]')) window.ingobiaGooglePreload?.();
});
boot();
