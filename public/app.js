'use strict';

const safeStorageGet = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
const safeStorageSet = (key, value) => { try { localStorage.setItem(key, value); return localStorage.getItem(key) === value; } catch { return false; } };
const safeStorageRemove = (key) => { try { localStorage.removeItem(key); } catch { /* storage unavailable */ } };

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
const savedLocation = (() => {
  try { return JSON.parse(safeStorageGet('ingobia_location') || 'null'); } catch { return null; }
})();
const savedDraft = (() => {
  try { return JSON.parse(safeStorageGet('ingobia_order_draft') || 'null'); } catch { return null; }
})();
// Support composer draft: saved on this device only, tied to the account
// that wrote it, cleared on send and on every session end (logout/revoke),
// so a shared phone never shows the previous account's problem text.
const SUPPORT_NEW_DRAFT_KEY = 'ingobia_support_new_draft';
const emptySupportNewDraft = () => ({ subject: '', body: '', category: 'general', orderId: '' });
function readSupportNewDraft(userId) {
  try {
    const draft = JSON.parse(safeStorageGet(SUPPORT_NEW_DRAFT_KEY) || 'null');
    if (!draft || typeof draft !== 'object') return null;
    if (draft.userId && userId && String(draft.userId) !== String(userId)) return null;
    return {
      subject: String(draft.subject || '').slice(0, 140),
      body: String(draft.body || '').slice(0, 4000),
      category: typeof draft.category === 'string' ? draft.category : 'general',
      orderId: typeof draft.orderId === 'string' ? draft.orderId : '',
    };
  } catch { return null; }
}
const emptyDraft = () => ({
  type: 'purchase', placeName: '', pickupAddress: '', pickupLat: '', pickupLng: '',
  dropoffAddress: savedLocation?.label || '', dropoffLat: savedLocation?.lat || '', dropoffLng: savedLocation?.lng || '',
  pickupPinConfirmed: '', dropoffPinConfirmed: savedLocation?.pinConfirmed ? 'true' : '', pickupAccuracy: '', dropoffAccuracy: '', pickupSavedAddressId: '', dropoffSavedAddressId: '',
  details: '', quantity: '', notes: '', purchaseEstimate: '', proposedFare: '50', promisedMinutes: '',
  passengerCount: '1', vehiclePreference: 'standard', vehicleType: 'taxi', preferredCaptainGender: 'any', stops: '', passengerGender:'', passengerRelationship:'', passengerName:'', passengerPhone:'', savedPassengerId:'', savePassenger:'', recipientName:'', recipientPhone:'',
});
const PUBLIC_ROUTE_VIEWS = { '/privacy': 'privacy', '/customer-terms': 'customerTerms', '/captain-guide': 'captainGuide', '/trust': 'trust', '/account-deletion': 'accountDeletion' };
function routeViewFromPath(pathname = location.pathname) {
  const normalized = String(pathname || '/').replace(/\/index\.html$/i, '').replace(/\.html$/i, '').replace(/\/+$/, '') || '/';
  return PUBLIC_ROUTE_VIEWS[normalized] || null;
}
const REFRESH_TOKEN_KEY = 'ingobia_refresh_token';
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
  if (!plugin) return;
  try { await plugin.remove({ key }); } catch { /* already gone */ }
}
if (!isNativeClient()) {
  // Legacy migration: older builds kept the refresh token in localStorage.
  // The HttpOnly cookie was always set alongside it, so purging the copy
  // keeps the account signed in and removes the XSS-readable credential.
  safeStorageRemove(REFRESH_TOKEN_KEY);
}
const PROFILE_CACHE_KEY = 'ingobia_profile_cache';
// Only a non-sensitive subset is cached for instant restore: no phone,
// email, documents, addresses or payment data ever lands in localStorage.
function profileCacheSubset(user) {
  if (!user?.id || !user?.role) return null;
  const subset = {};
  for (const key of ['id','name','role','baseRole','grantedRoles','grantedRoleExpiries','multiRoleEnabled','capabilities','verificationStatus','needsPhone','needsGender','gender','vehicleType','fareCreditBalance','feeExemptOrders','activityRank']) {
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
  if (!subset.grantedRoles.includes(subset.role) && subset.role !== subset.baseRole) subset.role = subset.baseRole || subset.role;
  subset.capabilities = Array.isArray(subset.capabilities) ? subset.capabilities.filter((c) => typeof c === 'string') : [];
  return subset;
}
function cacheProfile(user) {
  const subset = profileCacheSubset(user);
  if (!subset) return false;
  return safeStorageSet(PROFILE_CACHE_KEY, JSON.stringify(subset));
}
function readCachedProfile() {
  try {
    const cached = JSON.parse(safeStorageGet(PROFILE_CACHE_KEY) || 'null');
    return profileCacheSubset(cached);
  } catch { return null; }
}
const cachedProfile = readCachedProfile();
const state = {
  token: safeStorageGet('ingobia_token') || '',
  // Native only, loaded from the Keystore at boot; always '' on the web.
  refreshToken: '',
  apiBase: window.CAPTAIN_INGOBIA_API_BASE || '', // api-config.js is authoritative; stale overrides are cleared there
  // Instant restore: the cached profile paints immediately on boot, then
  // /api/me validates in the background. A network/5xx failure never
  // signs the user out (see loadMe/refreshSession).
  user: cachedProfile, points: null, notifications: [], unreadNotifications: 0, config: null,
  sessions: null, sessionsLoading: false, sessionsError: '',
  supportThreads: null, supportThread: null, supportMessages: [], supportCannedReplies: [],
  supportLoading: false, supportError: '', supportQuery: '', supportStatusFilter: 'all',
  supportDraft: '', supportInternal: false, supportNewSending: false,
  supportNewDraft: readSupportNewDraft(cachedProfile?.id) || emptySupportNewDraft(),
  powerOverview: null, powerAccounting: null, powerLegacyReport: null, powerLoading: false, powerError: '',
  powerSection: '', powerLoadedSections: [], powerUserQuery: '', powerSelectedUserId: '',
  powerCapabilityQuery: '', powerSubjectType: 'role', powerSubjectId: 'support',
  powerCapabilityReason: '', powerCapabilityDurationDays: 30, powerCapabilityFilter: 'all',
  powerCapabilityPending: {}, powerCapabilityOpenGroup: '', powerCapabilitySubjectQuery: '',
  powerCapabilitySaving: false, powerCapabilityMessage: '',
  adminActionQuery: '', captainFeeQuery: '', captainFeeMode: 'grant', captainFeeKind: 'orders',
  captainFeeValue: '15', captainFeeDurationDays: 30, captainFeeReason: '', captainFeeConfirm: false,
  captainFeeEditId: '', captainFeeCancelId: '', captainFeeCancelReason: '', captainFeeMessage: '',
  captainOrderFeeId: '', captainOrderFeeMode: 'percent', captainOrderFeeValue: '50',
  captainOrderFeeReason: '', captainOrderFeeManagerNote: '', captainOrderFeeConfirm: false,
  accountingUserId: '', powerOrderActionType: 'cancel',
  feeExemptionAttempt: null, feeAdjustmentAttempt: null, accountingAttempt: null, orderActionAttempt: null,
  view: routeViewFromPath() || (new URLSearchParams(location.search).has('service') ? 'create' : 'home'),
  registerRole: 'customer', captainDocuments: [], captainDocumentUploadsEnabled: false, myComplaints: [], adminDocumentPreview: null,
  myOrders: [], openOrders: [], ordersLoaded: false, ordersLoading: false,
  myOrdersCursor: null, myOrdersHasMore: false, myOrdersSummary: null, openOrdersCursor: null, openOrdersHasMore: false,
  supportCursor: null, supportHasMore: false, supportMessagesCursor: null,
  supportOlderCursor: null, supportHasOlder: false, loadingMore: '',
  supportPagesLoaded: 1, supportOlderPagesLoaded: 0,
  deliveryCodes: {}, myCoupons: null, couponRedeemAttempt: null, pointPurchaseAttempt: null, savedPassengers: [], savedAddresses: [], recentPlaces: [], rankings: [], admin: null, adminLoadedSections: [], places: [], placesAttribution: '', geoStatus: {}, addressPin: null,
  createStep: 1, draft: { ...emptyDraft(), ...(savedDraft || {}), ...({ purchase: { type: 'purchase' }, ride: { type: 'ride', purchaseEstimate: '0' } }[new URLSearchParams(location.search).get('service')] || {}) },
  pendingCreate: false, locationEdit: false, location: savedLocation,
  ordersFilter: 'active', online: navigator.onLine !== false,
  installPrompt: null, installHelpOpen: false, homeQuery: '', updateDismissedVersion: Number(safeStorageGet('ingobia_update_dismissed_version') || 0), installDismissed: safeStorageGet('ingobia_install_dismissed') === '1',
  googleAuthState: 'idle', googleAttemptId: null, googleAuthError: '', // idle|starting|redirecting|returning|exchanging|done|failed
};
const app = document.getElementById('app');
function notifyAuthChanged() { try { window.dispatchEvent(new CustomEvent('ingobia:auth-changed')); } catch { /* native bridge optional */ } }
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const egp = (value) => value === null || value === undefined || value === '' ? 'غير محدد' : `${Number(value).toLocaleString('en-US', { maximumFractionDigits: 2 })} ج`;
const statusLabels = {
  published: 'مستني عروض', offers_available: 'وصلت عروض', negotiating: 'في تفاوض',
  awaiting_customer_approval: 'مستني موافقتك', captain_selected: 'اتختار الكابتن',
  en_route_pickup: 'رايح يستلم', arrived_pickup: 'وصل للمكان',
  awaiting_price_approval: 'مستني موافقة السعر', purchased_or_received: 'استلم طلبك',
  en_route_customer: 'في الطريق ليك', delivered: 'وصل — كود التأكيد مطلوب',
  completed: 'خلص', cancelled: 'اتلغى', disputed: 'في نزاع',
};
const activeStatuses = ['published', 'offers_available', 'negotiating', 'awaiting_customer_approval', 'captain_selected', 'en_route_pickup', 'arrived_pickup', 'awaiting_price_approval', 'purchased_or_received', 'en_route_customer', 'delivered', 'disputed'];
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
  cart: '<path d="M3 4h2l2.5 11h10L20 8H7M9 20h.01M17 20h.01"/>',
  food: '<path d="M5 3v8M3 3v4a2 2 0 0 0 4 0V3M5 11v10M17 3c2 3 2 7 0 9v9M17 3v18"/>',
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
};
const icon = (name, cls = '') => `<svg class="icon ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] || icons.home}</svg>`;

function currentTheme() {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}
function applyTheme(theme, persist = false) {
  const next = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = next;
  document.documentElement.style.colorScheme = next;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = next === 'dark' ? '#121a18' : '#f7f3ea';
  const scheme = document.querySelector('meta[name="color-scheme"]');
  if (scheme) scheme.content = next;
  if (persist) safeStorageSet('ingobia_theme', next);
  return next;
}
function themeToggle() {
  const dark = currentTheme() === 'dark';
  const label = dark ? 'تفعيل الوضع النهاري' : 'تفعيل الوضع الليلي';
  return `<button type="button" class="icon-btn theme-toggle" data-action="toggle-theme" aria-label="${label}" title="${label}" aria-pressed="${dark}">${icon(dark ? 'sun' : 'moon')}</button>`;
}
const systemThemeQuery = window.matchMedia?.('(prefers-color-scheme: dark)');
systemThemeQuery?.addEventListener?.('change', (event) => {
  if (!safeStorageGet('ingobia_theme')) { applyTheme(event.matches ? 'dark' : 'light'); render(false); }
});
const TECHNICAL_ERROR_PATTERN = /(auth\/|firebase|internal-error|typeerror|referenceerror|syntaxerror|failed to fetch|networkerror|load failed|undefined|null|stack|sql|sqlite|d1_|http\s*\d{3}|\b[45]\d\d\b|requestid|token|exception|not-object|unexpected token)/i;
function safeUserMessage(message, fallback = 'حصلت مشكلة. جرّب تاني.') {
  const text = String(message || '').trim();
  if (!text || TECHNICAL_ERROR_PATTERN.test(text) || !/[\u0600-\u06FF]/.test(text)) return fallback;
  return text.slice(0, 220);
}
// Never expose Firebase/Google technical text to users; map every known code to short Arabic.
function friendlyErrorMessage(error, fallback = 'حصلت مشكلة. جرّب تاني.') {
  const code = String(error?.code || '');
  const byCode = {
    'auth/internal-error': 'تعذر إكمال تسجيل الدخول حاليًا. جرّب تاني بعد لحظات.',
    'auth/popup-closed-by-user': 'أغلقت نافذة Google قبل إكمال الدخول.',
    'auth/cancelled-popup-request': 'أغلقت نافذة Google قبل إكمال الدخول.',
    'auth/popup-blocked': 'المتصفح منع نافذة Google. اسمح بالنوافذ المنبثقة وجرّب تاني.',
    'auth/unauthorized-domain': 'تسجيل Google غير متاح على هذا النطاق حاليًا. جرّب تاني بعد لحظات.',
    'auth/operation-not-allowed': 'تسجيل Google غير متاح حاليًا. جرّب تاني بعد لحظات.',
    'auth/network-request-failed': 'تعذر الاتصال. تحقق من الإنترنت وحاول مرة أخرى.',
    'auth/too-many-requests': 'محاولات كثيرة. استنى شوية وجرّب تاني.',
    'auth/user-disabled': 'الحساب ده موقوف. تواصل مع الإدارة.',
    'auth/operation-not-supported-in-this-environment': 'المتصفح ده مش بيدعم تسجيل Google. جرّب متصفح تاني.',
    'auth/account-exists-with-different-credential': 'البريد ده مسجل بحساب تاني. جرّب حساب Google مختلف.',
    'auth/credential-already-in-use': 'حساب Google ده مرتبط بحساب تاني.',
    'auth/invalid-credential': 'بيانات الدخول مش صحيحة. جرّب تاني.',
    'auth/invalid-api-key': 'تسجيل Google غير متاح حاليًا. جرّب تاني بعد لحظات.',
    'auth/app-deleted': 'تسجيل Google غير متاح حاليًا. جرّب تاني بعد لحظات.',
    'auth/web-storage-unsupported': 'المتصفح مانع حفظ جلسة الدخول. فعّل ملفات تعريف الارتباط وجرّب تاني.',
    'auth/timeout': 'الدخول أخد وقت طويل. جرّب تاني.',
    'auth/missing-initial-state': 'جلسة الدخول انتهت قبل ما تكمل. جرّب تاني من نفس المتصفح.',
    'google/not-configured': 'تسجيل Google غير متاح حاليًا. جرّب تاني بعد لحظات.',
    account_exists: 'البريد ده مسجل بحساب تاني. جرّب حساب Google مختلف.',
    google_account_exists: 'البريد ده مسجل بحساب تاني. جرّب حساب Google مختلف.',
    google_identity_conflict: 'حساب Google ده مرتبط بحساب تاني.',
    google_email_mismatch: 'بريد Google مختلف عن بريد حسابك الحالي.',
    google_account_suspended: 'الحساب ده موقوف. تواصل مع الإدارة.',
    google_role_invalid: 'اختر عميل أو كابتن الأول.',
    google_referral_invalid: 'كود الدعوة مش صحيح.',
    invalid_google_token: 'جلسة Google انتهت. اضغط المتابعة باستخدام Google مرة واحدة تاني.',
    google_backend_unavailable: 'تعذر إكمال الدخول دلوقتي. جرّب بعد لحظات.',
    google_attempt_expired: 'محاولة الدخول انتهت. اضغط المتابعة باستخدام Google مرة واحدة تاني.',
    google_attempt_in_progress: 'جاري إكمال تسجيل الدخول…',
    google_timeout: 'نافذة Google أخدت وقت طويل. اقفلها واضغط المتابعة باستخدام Google مرة واحدة تاني.',
    google_cancelled: 'ألغيت محاولة الدخول. تقدر تجرب تاني.',
    offline: 'مفيش إنترنت دلوقتي. طلبك محفوظ، جرّب لما النت يرجع.',
    rate_limited: 'محاولات كثيرة. استنى شوية وجرّب تاني.',
    delivery_code_secret_not_configured: 'تأكيد التسليم غير متاح مؤقتًا. تواصل مع الدعم.',
  };
  if (byCode[code]) return byCode[code];
  if (code.startsWith('auth/')) return 'تعذر إكمال تسجيل الدخول حاليًا. جرّب تاني بعد لحظات.';
  if (error?.name === 'TypeError' || /failed to fetch|networkerror|load failed/i.test(String(error?.message || ''))) {
    return 'تعذر الاتصال. تحقق من الإنترنت وحاول مرة أخرى.';
  }
  return safeUserMessage(error?.message, fallback);
}
function perfMark(name) { try { performance.mark(`ingobia:${name}`); } catch { /* timing only */ } }
function toast(message) {
  const el = document.getElementById('toast');
  el.textContent = safeUserMessage(message, 'حصلت مشكلة. جرّب تاني.'); el.classList.add('show');
  clearTimeout(toast.timer); toast.timer = setTimeout(() => el.classList.remove('show'), 4200);
}
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function isTransientError(error) {
  return Boolean(error) && (Number(error.status) >= 500
    || ['service_unavailable','google_backend_unavailable','offline'].includes(error.code)
    || error.name === 'TypeError' || error.name === 'AbortError'
    || /failed to fetch|networkerror|load failed/i.test(String(error.message || '')));
}
async function persistAuthTokens(data) {
  let persisted = true;
  if (data?.token) { state.token = data.token; persisted = safeStorageSet('ingobia_token', state.token) && persisted; }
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
async function adoptAuthResult(result) {
  // apiOnce already persisted an auth response exactly once and recorded
  // the outcome on it; only persist here for a result that bypassed
  // apiOnce, so one token rotation never writes the Keystore twice.
  const persisted = typeof result?.sessionPersisted === 'boolean'
    ? result.sessionPersisted
    : await persistAuthTokens(result);
  if (result?.user) state.user = result.user;
  if (result?.points !== undefined) state.points = result.points;
  notifyAuthChanged();
  return persisted;
}
// The ONLY paths that end a session locally: explicit logout / account
// deletion (callers) and a refresh the server rejects as revoked, banned
// or expired (401/403 from /api/auth/refresh). Network, timeout and 5xx
// failures must never reach this function.
function clearSessionLocal() {
  cancelGeolocationRequests();
  state.token = ''; state.refreshToken = ''; state.user = null; state.points = null;
  state.myOrders = []; state.openOrders = []; state.admin = null; state.adminLoadedSections = []; state.adminDocumentPreview = null;
  state.ordersLoaded = false; state.myOrdersCursor = null; state.myOrdersHasMore = false;
  state.openOrdersCursor = null; state.openOrdersHasMore = false;
  state.supportCursor = null; state.supportHasMore = false; state.supportMessagesCursor = null;
  state.supportOlderCursor = null; state.supportHasOlder = false;
  state.supportPagesLoaded = 1; state.supportOlderPagesLoaded = 0;
  state.notifications = []; state.unreadNotifications = 0;
  state.sessions = null; state.sessionsError = '';
  state.supportThreads = null; state.supportThread = null; state.supportMessages = []; state.supportCannedReplies = [];
  state.supportDraft = ''; state.supportInternal = false; state.supportNewSending = false;
  state.supportQuery = ''; state.supportStatusFilter = 'all'; state.supportNewDraft = emptySupportNewDraft();
  state.powerOverview = null; state.powerAccounting = null; state.powerLoadedSections = []; state.powerSelectedUserId = '';
  // GPS privacy: exact local location/draft coordinates never survive
  // logout, revoked/expired refresh, ban or account deletion on a shared device.
  state.location = null; state.addressPin = null; state.geoStatus = {};
  state.savedAddresses = []; state.recentPlaces = []; state.savedPassengers = [];
  state.draft = { ...state.draft, pickupLat: '', pickupLng: '', pickupAccuracy: '', pickupPinConfirmed: '', pickupSavedAddressId: '', dropoffLat: '', dropoffLng: '', dropoffAccuracy: '', dropoffPinConfirmed: '', dropoffSavedAddressId: '', passengerName: '', passengerPhone: '', recipientName: '', recipientPhone: '' };
  safeStorageRemove('ingobia_token'); safeStorageRemove(REFRESH_TOKEN_KEY); safeStorageRemove(PROFILE_CACHE_KEY);
  if (isNativeClient()) secureStoreRemove(REFRESH_TOKEN_KEY);
  safeStorageRemove('ingobia_location'); safeStorageRemove('ingobia_order_draft'); safeStorageRemove(SUPPORT_NEW_DRAFT_KEY);
  window.ingobiaNativeNotifications?.forgetLocal?.();
  notifyAuthChanged();
}
const AUTH_RESPONSE_PATH = /^\/api\/(auth\/|me$|me\/active-role$|me\/profile$)/;
async function apiOnce(path, options = {}) {
  if (!navigator.onLine) {
    const error = new Error('مفيش إنترنت دلوقتي. طلبك محفوظ، جرّب لما النت يرجع.');
    error.code = 'offline';
    throw error;
  }
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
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
      const error = new Error('تعذر الاتصال بالخدمة دلوقتي. جرّب تاني بعد لحظات.');
      error.code = path === '/api/auth/google' ? 'google_backend_unavailable' : 'service_unavailable';
      error.status = response.status;
      throw error;
    }
  } catch (error) {
    if (error?.name === 'AbortError') {
      const timeoutError = new Error('تعذر الاتصال بالخدمة دلوقتي. جرّب تاني بعد لحظات.');
      timeoutError.code = path === '/api/auth/google' ? 'google_backend_unavailable' : 'service_unavailable';
      throw timeoutError;
    }
    throw error;
  } finally { if (timeout) clearTimeout(timeout); }
  if (!response.ok) {
    const error = new Error(safeUserMessage(data.error, response.status >= 500 ? 'الخدمة مش متاحة دلوقتي. جرّب تاني بعد لحظات.' : 'حصلت مشكلة. جرّب تاني.'));
    error.code = data.code; error.status = response.status; error.requestId = data.requestId; error.retryAfter = response.headers.get('Retry-After');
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
      // ends the local session. Conflict, network, timeout and 5xx keep
      // the user signed in exactly as they were.
      if (error?.status === 401 || error?.status === 403) clearSessionLocal();
      throw error;
    } finally { refreshSessionPromise = null; }
  })();
  return refreshSessionPromise;
}
async function api(path, options = {}) {
  try {
    return await apiOnce(path, options);
  } catch (error) {
    const hasSession = Boolean(state.token || state.refreshToken || state.user);
    const shouldRefresh = !options.skipAuthRefresh && hasSession
      && !/^\/api\/auth\/(login|google|refresh|logout)/.test(path)
      && (error?.status === 401 || (path === '/api/me' && error?.status === 403));
    if (!shouldRefresh) throw error;
    // One refresh + one retry. If the refresh itself fails transiently the
    // session stays exactly as it was; only its 401/403 clears it (above).
    await refreshSession();
    return apiOnce(path, options);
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
function setView(view) {
  if (state.view !== view) cancelGeolocationRequests();
  state.view = view;
  const route = viewRoutes[view] || '/';
  if (location.pathname !== route) history.pushState({ view }, '', route);
  render(false);
  ensureViewData(view);
  schedulePolling();
  window.scrollTo({ top: 0 });
  const heading = document.querySelector('#main-content h1');
  if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
  else document.getElementById('main-content')?.focus({ preventScroll: true });
}
window.addEventListener('popstate', () => {
  cancelGeolocationRequests();
  state.view = routeViewFromPath() || 'home';
  render();
  ensureViewData(state.view);
  schedulePolling();
});
window.addEventListener('pagehide', cancelGeolocationRequests);
window.addEventListener('beforeunload', cancelGeolocationRequests);
function saveDraft() { safeStorageSet('ingobia_order_draft', JSON.stringify(state.draft)); }
function startCreate(patch = {}, step = 1) {
  cancelGeolocationRequests();
  state.draft = { ...state.draft, ...patch };
  if (step === 1 && state.draft.type !== 'ride' && String(state.draft.purchaseEstimate) === '0') state.draft.purchaseEstimate = '';
  saveDraft(); state.createStep = step; setView('create');
}
const isActive = (order) => activeStatuses.includes(order.status);
const pendingOffers = (order) => (order.offers || []).filter((offer) => offer.status === 'pending');
const ownActiveOrders = () => state.myOrders.filter(isActive);
function elapsed(createdAt) {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(createdAt).getTime()) / 60000));
  if (minutes < 1) return 'لسه من لحظات';
  if (minutes < 60) return `من ${minutes} دقيقة`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `من ${hours} ساعة` : `من ${Math.floor(hours / 24)} يوم`;
}
function netForFare(fare) {
  const tier = (state.config?.feeTiers || []).find((t) => fare >= t.minFare && (t.maxFare === null || fare <= t.maxFare));
  return tier ? { fee: tier.fee, net: fare - tier.fee } : null;
}


const ROLE_LABELS = { customer: 'عميل', captain: 'كابتن', admin: 'مدير', support: 'خدمة عملاء', developer: 'مطور' };
const PRIVILEGED_ROLES = ['admin', 'support', 'developer'];
const isPrivilegedRole = (role = state.user?.role) => PRIVILEGED_ROLES.includes(role);
const verificationLabel = (status) => ({ verified: 'موثّق', pending: 'قيد المراجعة', changes_requested: 'مطلوب تعديل', rejected: 'غير معتمد', not_required: 'غير مطلوب' }[status] || 'قيد المراجعة');
const profileIncomplete = (user = state.user) => Boolean(user && !PRIVILEGED_ROLES.includes(user.role) && (user.needsPhone || user.needsGender || !String(user.name || '').trim()));
const captainProfileIncomplete = (user = state.user) => Boolean(user?.role === 'captain' && (profileIncomplete(user) || !user.vehicleType || !String(user.vehiclePlate || '').trim()));
function googleErrorMessage(error) {
  return friendlyErrorMessage(error, 'تعذر تسجيل الدخول باستخدام Google. جرّب تاني بعد لحظات.');
}
const GOOGLE_PENDING_KEY = 'ingobia_google_pending';
const GOOGLE_PENDING_TTL_MS = 10 * 60 * 1000;
let googleRedirectConsumePromise = null;
function googlePendingFromUrl() {
  try {
    const params = new URLSearchParams(location.search);
    const attemptId = params.get('googleAuth') || '';
    const startedAt = Number(String(attemptId).split('-')[0]);
    if (!attemptId || !Number.isFinite(startedAt)) return null;
    return {
      attemptId, startedAt, stage: 'redirecting',
      role: params.get('googleRole') === 'captain' ? 'captain' : 'customer',
      pendingCreate: params.get('googlePendingCreate') === '1',
      fromUrl: true,
      expired: Date.now() - startedAt > GOOGLE_PENDING_TTL_MS,
    };
  } catch { return null; }
}
function markGoogleReturnUrl(pending) {
  try {
    const url = new URL(location.href);
    url.searchParams.set('googleAuth', pending.attemptId);
    url.searchParams.set('googleRole', pending.role || 'customer');
    if (pending.pendingCreate) url.searchParams.set('googlePendingCreate', '1');
    else url.searchParams.delete('googlePendingCreate');
    history.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`);
  } catch { /* mirrored storage below is the other recovery path */ }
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
function readGooglePending() {
  const candidates = [];
  // Mirror in localStorage AND sessionStorage: Brave/in-app browsers can
  // return from Google in a different tab/context where sessionStorage is
  // empty. Reading only sessionStorage made a successful Google return look
  // like a guest home page because getRedirectResult was never called.
  for (const store of [localStorage, sessionStorage]) {
    try {
      const pending = JSON.parse(store.getItem(GOOGLE_PENDING_KEY) || 'null');
      if (pending?.attemptId && pending?.startedAt) candidates.push(pending);
    } catch { /* try the other store / URL marker */ }
  }
  const urlPending = googlePendingFromUrl();
  if (urlPending) candidates.push(urlPending);
  if (!candidates.length) return null;
  candidates.sort((a, b) => Number(b.startedAt) - Number(a.startedAt));
  const pending = candidates[0];
  if (Date.now() - Number(pending.startedAt) > GOOGLE_PENDING_TTL_MS) {
    return { ...pending, expired: true };
  }
  return pending;
}
function writeGooglePending(pending) {
  const value = JSON.stringify(pending);
  for (const store of [localStorage, sessionStorage]) {
    try { store.setItem(GOOGLE_PENDING_KEY, value); } catch { /* URL marker remains */ }
  }
  markGoogleReturnUrl(pending);
}
function clearGooglePending() {
  for (const store of [sessionStorage, localStorage]) {
    try { store.removeItem(GOOGLE_PENDING_KEY); } catch { /* storage unavailable */ }
  }
  clearGoogleReturnUrl();
}
function failGoogleReturn(message) {
  state.googleAuthState = 'failed';
  state.googleAuthError = message;
  clearGooglePending();
  setView('auth');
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
          const error = new Error('تعذر إكمال الدخول دلوقتي. جرّب تاني بعد لحظات.');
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
    state.pendingCreate = false; state.createStep = 3; setView('create');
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
      failGoogleReturn('تعذر إكمال تسجيل الدخول حاليًا. جرّب تاني بعد لحظات.');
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

window.addEventListener('online', () => { state.online = true; render(false); toast('رجع الإنترنت'); refresh().catch(() => {}); });
window.addEventListener('offline', () => { state.online = false; render(false); });
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  state.installPrompt = event;
  if (!state.installDismissed) render(false);
});
window.addEventListener('appinstalled', () => { state.installPrompt = null; state.installHelpOpen = false; render(false); toast('اتثبتت انجوبيا على جهازك'); });
function whenIdle(callback, timeout = 2000) {
  if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(callback, { timeout });
  else setTimeout(callback, Math.min(timeout, 800));
}
function loadDeferredAssets() {
  // IBM Plex Sans Arabic is declared once in index.html with display=swap;
  // there is no second family or idle-time font flip to mismatch the UI.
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
  if (readGooglePending()) { state.view = 'auth'; state.googleAuthState = 'returning'; }
  render(false);
  whenIdle(loadDeferredAssets, 1200);
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    // Registration/precache must not compete with first paint or boot APIs.
    whenIdle(() => {
      navigator.serviceWorker.register('/sw.js').then((registration) => {
        registration.addEventListener('updatefound', () => {
          const worker = registration.installing;
          worker?.addEventListener('statechange', () => {
            if (worker.state === 'installed' && navigator.serviceWorker.controller) toast('في تحديث جديد لانجوبيا، هيشتغل مع فتح التطبيق الجاي.');
          });
        });
      }).catch(() => {});
    }, 3000);
  }
  try {
    perfMark('boot-start');
    // Returning state is already rendered above. Start Firebase consumption
    // and config in parallel; neither waits for the other.
    await restoreNativeRefreshToken();
    const googleReturn = readGooglePending() ? consumeGoogleRedirect() : Promise.resolve();
    const configPromise = api('/api/config');
    await googleReturn;
    const hasStoredSession = Boolean(state.token || state.refreshToken || state.user);
    const [configResult, meResult] = await Promise.allSettled([
      configPromise,
      hasStoredSession && state.googleAuthState !== 'done' ? loadMe({ retries: 2 }) : Promise.resolve(),
    ]);
    if (configResult.status === 'fulfilled') state.config = configResult.value;
    if (meResult.status === 'rejected' && state.user) {
      // Cached profile stays signed in through a transient validation
      // failure; the periodic check below keeps retrying quietly.
      toast('أنت لسه داخل حسابك، وهنحدّث بياناتك أول ما الخدمة ترد.');
    } else if (meResult.status === 'rejected' && hasStoredSession) {
      toast(friendlyErrorMessage(meResult.reason));
    } else if (configResult.status === 'rejected' && !state.user) {
      toast(friendlyErrorMessage(configResult.reason));
    }
    if (state.user && state.googleAuthState !== 'done') await loadOrders().catch(() => {});
  } catch (error) { if (!state.user) toast(friendlyErrorMessage(error)); }
  render();
  // Rankings are below-the-fold social proof, never a boot blocker.
  whenIdle(() => {
    loadRankings().then(() => {
      if (state.view === 'home' || state.view === 'rankings') render(false);
    }).catch(() => {});
  }, 2500);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { clearTimeout(pollTimer); pollTimer = null; }
    else schedulePolling(0); // resume immediately, then per-page cadence
  });
  schedulePolling();
}
async function loadMe({ retries = 0 } = {}) {
  // Validation retries transient failures with backoff and NEVER clears
  // the session itself: api() refreshes once on 401, and only a refresh
  // rejected as revoked/banned/expired ends the local session.
  for (let attempt = 0; ; attempt++) {
    try {
      const data = await api('/api/me');
      state.user = data.user; state.points = data.points;
      state.notifications = data.notifications || [];
      state.unreadNotifications = data.unreadNotifications ?? state.notifications.filter((n) => !n.is_read).length;
      // Profile cache already written once by apiOnce's persistAuthTokens.
      return data;
    } catch (error) {
      if (attempt >= retries || !isTransientError(error)) throw error;
      await delay(500 * (attempt + 1) ** 2);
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
  const freshRows = asArray(fresh);
  const oldRows = asArray(existing);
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
function loadOrders() {
  if (loadOrdersInFlight) return loadOrdersInFlight;
  loadOrdersInFlight = loadOrdersOnce().finally(() => { loadOrdersInFlight = null; });
  return loadOrdersInFlight;
}
async function loadOrdersOnce() {
  // Page-scoped extras: only fetch what the current page renders. The
  // admin dashboard (the heaviest payload) loads on home/admin for
  // privileged roles, never on orders/profile/support polls; customer
  // addresses/passengers on home/create/profile; complaints/coupons on
  // profile pages; captain documents on profile. Everything fetched in
  // parallel so a signed-in boot costs one latency round.
  const view = state.view;
  state.ordersLoading = true;
  try {
    const wantCustomerExtras = state.user?.role === 'customer'
      && ['home', 'create', 'profile', 'profileAddresses', 'profilePassengers'].includes(view);
    const customerExtras = wantCustomerExtras
      ? Promise.all([
        api('/api/me/passengers').catch(() => ({ passengers: [] })),
        api('/api/me/addresses').catch(() => ({ addresses: [] })),
        api('/api/me/recent-places?limit=8').catch(() => ({ places: [] })),
      ])
      : Promise.resolve(null);
    const wantOpen = state.user?.role === 'captain' && ['home', 'orders'].includes(view);
    const captainExtras = state.user?.role === 'captain'
      ? Promise.all([
        wantOpen && state.user.verificationStatus === 'verified'
          ? api('/api/orders/open?limit=30')
          : Promise.resolve(null),
        ['profile', 'profileData'].includes(view)
          ? api('/api/me/documents').catch(() => ({ documents: [], uploadsEnabled: false }))
          : Promise.resolve(null),
      ])
      : Promise.resolve(null);
    const wantProfileExtras = state.user && ['customer', 'captain'].includes(state.user.role)
      && ['profile', 'myComplaints', 'coupons', 'myTrust'].includes(view);
    const complaintsPromise = wantProfileExtras
      ? api('/api/me/complaints').catch(() => ({ complaints: [] }))
      : Promise.resolve(null);
    const couponsPromise = wantProfileExtras
      ? api('/api/me/coupons').catch(() => null)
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
      ? api(`/api/admin/dashboard?section=${adminSection}&ordersLimit=30&usersLimit=30`).catch(() => null)
      : Promise.resolve(null);
    const [mine, customer, captain, complaints, admin, coupons] = await Promise.all([
      api('/api/orders/mine?limit=30'), customerExtras, captainExtras, complaintsPromise, adminPromise, couponsPromise,
    ]);
    const mergedMine = mergeFirstPage(state.myOrders, mine.orders || [], 30,
      state.myOrdersCursor, state.myOrdersHasMore,
      mine.pagination || { nextCursor: mine.nextCursor, hasMore: mine.hasMore });
    state.myOrders = mergedMine.rows;
    state.myOrdersSummary = mine.summary || state.myOrdersSummary;
    state.myOrdersCursor = mergedMine.cursor;
    state.myOrdersHasMore = mergedMine.hasMore;
    state.ordersLoaded = true;
    if (captain) {
      const [open, docs] = captain;
      if (open) {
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
      state.savedPassengers = passengers.passengers || [];
      state.savedAddresses = addresses.addresses || [];
      state.recentPlaces = recent.places || [];
    }
    if (complaints) state.myComplaints = complaints.complaints || [];
    if (coupons) state.myCoupons = coupons;
    if (admin) {
      // Section payloads merge over the previous dashboard so other
      // sections' data survives; users/orders first pages merge with
      // any extra pages already loaded instead of wiping them.
      const mergedAdmin = { ...(state.admin || {}), ...admin,
        stats: { ...(state.admin?.stats || {}), ...(admin.stats || {}) },
        pagination: { ...(state.admin?.pagination || {}), ...(admin.pagination || {}) } };
      for (const key of ['users', 'orders']) {
        if (Array.isArray(admin[key]) && admin.pagination?.[key]) {
          const merged = mergeFirstPage(state.admin?.[key], admin[key], 30,
            state.admin?.pagination?.[key]?.nextCursor, state.admin?.pagination?.[key]?.hasMore,
            admin.pagination[key]);
          mergedAdmin[key] = merged.rows;
          mergedAdmin.pagination[key] = { ...admin.pagination[key],
            nextCursor: merged.cursor, hasMore: merged.hasMore };
        }
      }
      state.admin = mergedAdmin;
      if (adminSection && !state.adminLoadedSections.includes(adminSection)) state.adminLoadedSections.push(adminSection);
    }
  } finally {
    state.ordersLoading = false;
  }
}
// Append the next keyset page (my orders / open orders / admin lists /
// support inbox / power users), de-duplicated by id. First-page refresh
// stays with loadOrders/loadSupportThreads so live status stays fresh.
async function loadMore(kind) {
  if (state.loadingMore) return;
  state.loadingMore = kind; render(false);
  try {
    if (kind === 'mine' && state.myOrdersCursor) {
      const data = await api(`/api/orders/mine?limit=30&cursor=${encodeURIComponent(state.myOrdersCursor)}`);
      const seen = new Set(state.myOrders.map((o) => o.id));
      state.myOrders = [...state.myOrders, ...(data.orders || []).filter((o) => !seen.has(o.id))];
      state.myOrdersCursor = data.pagination?.nextCursor || null;
      state.myOrdersHasMore = Boolean(data.pagination?.hasMore);
    } else if (kind === 'open' && state.openOrdersCursor) {
      const data = await api(`/api/orders/open?limit=30&cursor=${encodeURIComponent(state.openOrdersCursor)}`);
      const seen = new Set(state.openOrders.map((o) => o.id));
      state.openOrders = [...state.openOrders, ...(data.orders || []).filter((o) => !seen.has(o.id))];
      state.openOrdersCursor = data.pagination?.nextCursor || null;
      state.openOrdersHasMore = Boolean(data.pagination?.hasMore);
    } else if ((kind === 'admin-orders' || kind === 'admin-users') && state.admin?.pagination) {
      const key = kind === 'admin-orders' ? 'orders' : 'users';
      const cursor = state.admin.pagination[key]?.nextCursor;
      if (cursor) {
        const param = key === 'orders' ? 'ordersCursor' : 'usersCursor';
        const data = await api(`/api/admin/dashboard?ordersLimit=30&usersLimit=30&${param}=${encodeURIComponent(cursor)}`);
        const seen = new Set(asArray(state.admin[key]).map((row) => row.id));
        state.admin = { ...state.admin,
          [key]: [...asArray(state.admin[key]), ...asArray(data[key]).filter((row) => !seen.has(row.id))],
          pagination: { ...state.admin.pagination, [key]: data.pagination?.[key] || null } };
      }
    } else if (kind === 'support' && state.supportCursor) {
      const data = await api(`/api/support/threads?limit=50&cursor=${encodeURIComponent(state.supportCursor)}`);
      const seen = new Set(asArray(state.supportThreads).map((t) => t.id));
      state.supportThreads = [...asArray(state.supportThreads),
        ...normalizeSupportThreads(data).filter((t) => !seen.has(t.id))];
      state.supportCursor = data.pagination?.nextCursor || null;
      state.supportHasMore = Boolean(data.pagination?.hasMore);
      state.supportPagesLoaded = (state.supportPagesLoaded || 1) + 1;
    } else if (kind === 'power-users' && state.powerOverview?.pagination?.users?.nextCursor) {
      const cursor = state.powerOverview.pagination.users.nextCursor;
      const data = await api(`/api/admin/power/overview?section=users&usersLimit=50&usersCursor=${encodeURIComponent(cursor)}`);
      const seen = new Set(asArray(state.powerOverview.users).map((u) => u.id));
      state.powerOverview = { ...state.powerOverview,
        users: [...asArray(state.powerOverview.users), ...asArray(data.users).filter((u) => !seen.has(u.id))],
        pagination: { ...state.powerOverview.pagination, users: data.pagination?.users || null } };
    } else if (kind === 'support-older' && state.supportThread?.id && state.supportOlderCursor) {
      const data = await api(`/api/support/threads/${encodeURIComponent(state.supportThread.id)}?before=${encodeURIComponent(state.supportOlderCursor)}`);
      const seen = new Set(state.supportMessages.map((m) => m.id));
      state.supportMessages = [...asArray(data.messages).filter((m) => !seen.has(m.id)), ...state.supportMessages];
      state.supportOlderCursor = data.messagesPagination?.olderCursor || null;
      state.supportHasOlder = Boolean(data.messagesPagination?.hasOlder);
      state.supportOlderPagesLoaded = (state.supportOlderPagesLoaded || 0) + 1;
      if (data.messagesPagination?.canViewInternalNotes === false) {
        state.supportMessages = state.supportMessages.filter((m) => !m.internal);
      }
    }
  } finally {
    state.loadingMore = '';
    render(false);
  }
}
const loadMoreButton = (kind, hasMore, label = 'عرض المزيد') => (hasMore
  ? `<button type="button" class="btn light wide" data-action="load-more" data-kind="${kind}" ${state.loadingMore === kind ? 'disabled aria-busy="true"' : ''}>${state.loadingMore === kind ? 'بنحمّل…' : label}</button>`
  : '');
// Skeleton placeholders painted before the first API answer lands, so the
// page shape is stable instead of flashing empty states.
const skeletonCards = (count = 3, label = 'بنحمّل…') => `<div class="skeleton-list" role="status" aria-label="${label}">${'<div class="skeleton-card" aria-hidden="true"><span class="skeleton-line wide"></span><span class="skeleton-line"></span><span class="skeleton-line short"></span></div>'.repeat(count)}</div>`;

async function loadRankings() {
  const data = await api('/api/rankings/captains').catch(() => ({ captains: [] }));
  state.rankings = data.captains || [];
}
async function refresh(message) {
  if (message) toast(message);
  await loadMe().catch(() => {});
  await loadOrders().catch(() => {});
  render(false);
  whenIdle(() => loadRankings().then(() => {
    if (state.view === 'home' || state.view === 'rankings') render(false);
  }).catch(() => {}), 2500);
}

function navItems() {
  if (PRIVILEGED_ROLES.includes(state.user?.role)) return [
    ['home', 'الرئيسية', 'home'], ['orders', 'الطلبات', 'orders'],
    ['admin', ROLE_LABELS[state.user.role], 'shield'], ['profile', 'حسابي', 'user'],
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
  if (!isNativeApp() || !latestCode || latestCode <= BUNDLED_ANDROID_VERSION_CODE) return null;
  if (state.updateDismissedVersion >= latestCode) return null;
  return { ...latest, latestVersionCode: latestCode };
}
function updateBanner() {
  const update = androidUpdate();
  if (!update) return '';
  const href = update.downloadUrl || 'https://ingobia.pages.dev/download/captain-ingobia.apk';
  return `<div class="update-banner" role="status"><span><b>في تحديث جديد لانجوبيا ${esc(update.latestVersionName || '')}</b><small>نسختك الحالية ${BUNDLED_ANDROID_VERSION_NAME}. نزّل التحديث وثبّته فوق النسخة الحالية.</small></span><a class="btn small-btn" href="${esc(href)}" download>تنزيل التحديث</a><button class="ghost small-btn" data-action="dismiss-update" data-version="${update.latestVersionCode}">لاحقًا</button></div>`;
}
function apkHomeCard() {
  if (isNativeApp() || isStandaloneApp()) return '';
  if (isAndroidDevice()) return `<section class="apk-home-card" aria-label="تطبيق أندرويد">
    ${icon('box')}<div><h2>تطبيق انجوبيا لأندرويد</h2><p>تنزيل مباشر APK، منفصل عن تثبيت الموقع كتطبيق ويب. الموقع يفضل متاحًا من غير تثبيت.</p><small>إصدار 1.3 · 4.7 ميجابايت · 31 ديسمبر 2026</small></div>
    <a class="btn" href="/download/captain-ingobia.apk" download>تنزيل APK</a></section>`;
  return `<section class="apk-home-card" aria-label="تطبيق انجوبيا">
    ${icon('shield')}<div><h2>انجوبيا على جهازك</h2><p>ملف APK مخصص لأندرويد فقط. على جهازك الحالي تقدر تستخدم الموقع أو تثبّته كتطبيق ويب من حسابك.</p></div>
    <button class="btn light" data-view="profile">طريقة التثبيت</button></section>`;
}
function installCard() {
  if (isStandaloneApp() || isNativeApp()) return '';
  const isAndroid = isAndroidDevice();
  return `<section class="form-card install-card"><h2>تثبيت انجوبيا</h2>
    <p class="one-line">افتحها من شاشة جهازك زي أي تطبيق.</p>
    ${isAndroid ? `<a class="btn wide" href="/download/captain-ingobia.apk" download>تنزيل تطبيق أندرويد (APK)</a>
    <p class="one-line">إصدار 1.3 · 4.7 ميجابايت · 31 ديسمبر 2026</p><p class="one-line">بعد التنزيل افتح الملف، ولو أندرويد سألك اسمح بالتثبيت من المتصفح. لو عندك نسخة تجريبية قديمة من انجوبيا، احذفها الأول قبل تثبيت النسخة دي. الموقع يفضل شغال زي ما هو لو مش عايز تثبّت.</p>` : ''}
    ${state.installPrompt ? '<button class="btn wide" data-action="install-app">تثبيت الآن</button>'
      : `<button class="btn light wide" data-action="toggle-install-help" aria-expanded="${state.installHelpOpen}">طريقة التثبيت على جهازي</button>
        ${state.installHelpOpen ? `<ol class="install-steps">${installInstructions().map((step) => `<li>${esc(step)}</li>`).join('')}</ol>` : ''}`}
  </section>`;
}
function shell(content) {
  const unread = state.unreadNotifications || 0;
  const authScreen = state.view === 'auth' || (!state.user && ['orders', 'profile', 'points', 'admin', 'support', 'sessions'].includes(state.view));
  const navView = ['support','sessions','profileData','profileAddresses','profilePassengers','notifications','myComplaints','myTrust','referral','coupons','helpPolicies','privacyData'].includes(state.view) ? 'profile' : state.view;
  return `<div class="app-shell ${authScreen ? 'auth-shell' : ''}">
    <header class="topbar">
      <button type="button" class="brand" data-view="home" aria-label="انجوبيا — الرئيسية"><img class="brand-lockup" src="/logo-lockup.svg" alt=""></button>
      <div class="top-actions">
        ${themeToggle()}
        ${state.user ? `<button class="icon-btn" data-view="notifications" aria-label="الإشعارات${unread ? `، ${unread} غير مقروءة` : ''}">${icon('bell')}${unread ? `<span class="dot">${unread}</span>` : ''}</button>` : ''}
      </div>
    </header>
    ${!state.online ? '<div class="connection-banner" role="status">مفيش إنترنت دلوقتي — تقدر تراجع طلبك، والإرسال هيشتغل لما النت يرجع.</div>' : ''}
    ${updateBanner()}
    ${!authScreen && state.view === 'home' && state.installPrompt && !state.installDismissed ? `<div class="install-banner" role="status"><span><b>ثبّت انجوبيا</b><small>افتحها بسرعة من شاشة موبايلك</small></span><button class="btn small-btn" data-action="install-app">تثبيت</button><button class="ghost small-btn" data-action="dismiss-install" aria-label="إخفاء اقتراح التثبيت">لاحقًا</button></div>` : ''}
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
function sectionHead(title, action = '') {
  return `<div class="section-head"><h2>${title}</h2>${action}</div>`;
}
const hasPin = (d, prefix) => d[`${prefix}Lat`] !== '' && d[`${prefix}Lat`] !== null && d[`${prefix}Lat`] !== undefined
  && d[`${prefix}Lng`] !== '' && d[`${prefix}Lng`] !== null && d[`${prefix}Lng`] !== undefined;
const pinIsConfirmed = (d, prefix) => [true, 1, '1', 'true'].includes(d[`${prefix}PinConfirmed`]);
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
function pinConfirmation(prefix, label) {
  const d = state.draft;
  return `${geoStatusHtml(prefix)}
    ${hasPin(d, prefix) ? `<label class="pin-confirm check-row">
      <input type="checkbox" id="${prefix}-pin-confirmed" name="${prefix}PinConfirmed" value="true" ${pinIsConfirmed(d, prefix) ? 'checked' : ''}>
      <span><b>تأكيد موقع ${label}</b><small>${Number(d[`${prefix}Lat`]).toFixed(5)}, ${Number(d[`${prefix}Lng`]).toFixed(5)}${d[`${prefix}Accuracy`] ? ` · دقة الموقع حوالي ${Math.round(Number(d[`${prefix}Accuracy`]))} متر` : ''}. راجع العنوان المكتوب قبل التأكيد.</small></span>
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
      ${geoStatusHtml('home')}
      ${state.savedAddresses.length ? `<div class="saved-address-list">${state.savedAddresses.map((address) => `<button type="button" data-action="use-saved-address" data-id="${esc(address.id)}">${icon('pin')}<span><b>${esc(address.label)}${address.isDefault ? ' · الأساسي' : ''}</b><small>${esc(address.address)}</small></span></button>`).join('')}</div>` : ''}
    </form>` : ''}
  </section>`;
}
function statusLabel(order) {
  if (order.type !== 'ride') return statusLabels[order.status] || order.status;
  return {
    published: 'مستني عروض', offers_available: 'وصلت عروض', negotiating: 'في تفاوض',
    captain_selected: 'اتختار الكابتن', en_route_pickup: 'الكابتن في الطريق إليك',
    arrived_pickup: 'الكابتن وصل', purchased_or_received: 'ركبت مع الكابتن',
    en_route_customer: 'في الطريق للوجهة', delivered: 'وصلت — أكّد الوصول',
    completed: 'خلص وصلني', cancelled: 'اتلغى', disputed: 'في نزاع',
  }[order.status] || order.status;
}
function orderTypeLabel(order) {
  return order.type === 'ride' ? 'وصلني' : order.type === 'purchase' ? 'اشتريلي' : 'وصّل حاجة';
}
function activeOrderCard(order) {
  const offers = pendingOffers(order);
  return `<article class="active-card">
    <div class="active-top"><span class="live-dot"></span><b>${statusLabel(order)}</b><span>${elapsed(order.createdAt)}</span></div>
    <h3>${esc(order.details)}</h3>
    <p>${esc(order.type === 'ride' ? order.pickupAddress : order.placeName)} ← ${esc(order.dropoffAddress)}</p>
    <div class="active-money">${order.type === 'ride' ? '' : `<span>الحاجة <b>${egp(order.purchaseEstimate)}</b></span>`}<span>${order.type === 'ride' ? 'الأجرة' : 'الكابتن'} <b>${egp(order.finalFare || order.proposedFare)}</b></span>${offers.length ? `<span class="offer-count">${offers.length} عرض</span>` : ''}</div>
    <button class="btn amber wide" data-view="orders">${offers.length ? 'شوف العروض' : 'تابع الطلب'}</button>
  </article>`;
}
function homeCustomer() {
  const active = ownActiveOrders();
  const withOffers = active.filter((order) => pendingOffers(order).length);
  const completed = state.myOrders.filter((order) => order.status === 'completed').slice(0, 4);
  const recentPlaces = state.recentPlaces.filter((place) => place.kind === 'pickup' && place.orderType !== 'ride').slice(0, 4);
  const shortcuts = [
    ['pill', 'صيدلية', { type: 'purchase', placeName: 'صيدلية', details: '' }],
    ['cart', 'سوبر ماركت', { type: 'purchase', placeName: 'سوبر ماركت', details: '' }],
    ['food', 'أكل', { type: 'purchase', placeName: '', details: '' }],
    ['tools', 'مستلزمات', { type: 'purchase', placeName: '', details: '' }],
  ];
  return `<h1 class="sr-only">انجوبيا</h1>${locationStrip()}${state.user ? activityRankCard(state.user, true) : ''}
    ${profileIncomplete() ? `<article class="notice-card profile-nudge"><b>كمّل بياناتك في ثواني</b><p>الاسم والهاتف والنوع مطلوبين قبل إرسال أول طلب. تقدر تتصفح الخدمات دلوقتي.</p><button class="btn wide" data-view="profile">استكمال البيانات</button></article>` : ''}
    ${state.user && !state.ordersLoaded ? `<section>${sectionHead('طلبك دلوقتي')}${skeletonCards(1, 'بنحمّل طلباتك')}</section>` : ''}
    ${active.length ? `<section>${sectionHead('طلبك دلوقتي', '<button class="text-btn" data-view="orders">كل الطلبات</button>')}${active.slice(0, 2).map(activeOrderCard).join('')}</section>` : ''}
    ${withOffers.length ? `<button class="offers-banner" data-view="orders">${icon('bell')}<span><b>وصلتك عروض</b><small>${withOffers.reduce((n, o) => n + pendingOffers(o).length, 0)} عرض مستني اختيارك</small></span>${icon('chevron')}</button>` : ''}
    <form id="home-search" class="search-box" role="search">
      ${icon('search')}<label class="sr-only" for="home-query">عايز إيه النهارده؟</label>
      <input id="home-query" name="query" placeholder="عايز إيه النهارده؟" autocomplete="off" value="${esc(state.homeQuery)}" enterkeyhint="go">
      <button type="button" class="search-clear" data-action="clear-home-search" aria-label="مسح البحث" ${state.homeQuery ? '' : 'hidden'}>×</button>
      <button type="submit" class="btn small-btn">اطلب</button>
    </form>
    <p class="home-search-hint">اكتب احتياجك واضغط «اطلب» أو Enter، وهنبدأ «اشتريلي» وهو مكتوب جاهز.</p>
    <section class="hero-actions three" aria-label="خدمات انجوبيا">
      <button class="hero-action hero-ride" data-action="start-ride">${icon('car')}<b>وصلني</b><small>تاكسي وعربية وميكروباص وموتسيكل</small></button>
      <button class="hero-action" data-action="start-purchase">${icon('bag')}<b>اشتريلي</b><small>كابتن يشتري لك</small></button>
      <button class="hero-action" data-action="start-delivery">${icon('box')}<b>وصّل حاجة</b><small>استلام وتوصيل من مكان لمكان</small></button>
    </section>
    <p class="home-assurance">${icon('shield')}<span>أنت تختار الكابتن والأجرة · إلغاء قبل القبول</span></p>
    <section>${sectionHead('محتاج إيه؟')}<div class="shortcut-row">${shortcuts.map(([ic, label, patch]) => `
      <button class="shortcut" data-action="shortcut" data-patch='${esc(JSON.stringify(patch))}'>${icon(ic)}<span>${label}</span></button>`).join('')}</div></section>
    ${completed.length ? `<section>${sectionHead('اطلب تاني')}<div class="rail">${completed.map((order) => `
      <article class="mini-card"><b>${esc(order.details)}</b><small>${esc(order.placeName)}</small>
      <span>${order.type === 'ride' ? egp(order.finalFare || order.proposedFare) : `${egp(order.purchaseEstimate)} + ${egp(order.finalFare || order.proposedFare)}`}</span>
      <button class="ghost" data-action="reorder" data-order="${order.id}">${icon('repeat')} اطلب تاني</button></article>`).join('')}</div></section>` : ''}
    ${recentPlaces.length ? `<section>${sectionHead('أماكن طلبت منها')}<div class="place-list">${recentPlaces.map((place) => `
      <button data-recent-place="${esc(place.orderId)}" data-recent-kind="pickup" data-recent-prefix="pickup">${icon('pin')}<span><b>${esc(place.name)}</b><small>${esc(place.address)}${place.useCount > 1 ? ` · طلبت منه ${place.useCount} مرات` : ''}</small></span>${icon('chevron')}</button>`).join('')}</div></section>` : ''}
    <section class="home-links" aria-label="روابط سريعة">
      <button data-view="rankings">${icon('star')}<span>أفضل الكباتن</span></button>
      <button data-view="trust">${icon('shield')}<span>الثقة والأمان</span></button>
      <button data-view="profile">${icon('box')}<span>التطبيق</span></button>
      <button data-view="support">${icon('bell')}<span>خدمة العملاء</span></button>
    </section>`;
}
function captainHome() {
  const assigned = state.myOrders.filter((o) => isActive(o) && o.captain?.id === state.user.id);
  const completed = state.myOrders.filter((o) => o.status === 'completed' && o.captain?.id === state.user.id);
  const net = state.myOrdersSummary?.netEarnings ?? completed.reduce((sum, o) => sum + Number(o.finalFare || 0) - Number(o.platformFee || 0), 0);
  return `<section class="captain-summary">
      <div><small>أهلًا</small><h1>${esc(state.user.name)}</h1></div>
      <span class="badge ${state.user.verificationStatus === 'verified' ? '' : 'warn'}">${verificationLabel(state.user.verificationStatus)}</span>
    </section>${activityRankCard(state.user, true)}
    ${state.user.orderSuspension ? `<article class="notice-card"><b>موقوف عن استقبال الطلبات</b><p>${esc(state.user.orderSuspension.reason || '')} حتى ${esc(new Date(state.user.orderSuspension.until).toLocaleString('ar-EG'))}.</p></article>` : ''}
    ${state.user.verificationStatus !== 'verified' ? `<article class="notice-card"><b>${captainProfileIncomplete() ? 'كمّل بيانات الكابتن' : 'بياناتك قيد المراجعة'}</b><p>${captainProfileIncomplete() ? 'الاسم والهاتف والنوع والوسيلة واللوحة ومستند التحقق مطلوبين قبل ظهور الطلبات.' : 'سنراجع بياناتك، ثم تظهر لك الطلبات المتاحة.'}</p><button class="btn wide" data-view="profile">${captainProfileIncomplete() ? 'استكمال البيانات' : 'حالة التحقق'}</button></article>` : ''}
    ${assigned.length ? `<section>${sectionHead('شغلك دلوقتي')}${assigned.map(activeOrderCard).join('')}</section>` : ''}
    <section class="stat-grid">
      <button class="stat-card" data-view="orders"><b>${state.openOrders.length}</b><small>طلبات متاحة</small></button>
      <button class="stat-card" data-view="points"><b>${state.points?.freeRemaining ?? 0}</b><small>تفاوض مجاني اليوم</small></button>
      <button class="stat-card" data-view="points"><b>${egp(net)}</b><small>صافي طلبات خلصت</small></button>
    </section>
    ${state.openOrders.length ? `<section>${sectionHead('طلبات جديدة', '<button class="text-btn" data-view="orders">شوف الكل</button>')}
      ${state.openOrders.slice(0, 3).map((order) => openOrderPreview(order)).join('')}</section>`
    : state.user.verificationStatus === 'verified' ? '<div class="empty-card"><b>مفيش طلبات دلوقتي</b><small>الطلبات الجديدة هتظهر هنا.</small></div>' : ''}
    <section class="trust-row">
      <button data-view="points">${icon('wallet')}<span><b>نقاطي وأرباحي</b><small>${state.points?.paidBalance ?? 0} نقطة مدفوعة</small></span></button>
      <button data-view="rankings">${icon('star')}<span><b>أفضل الكباتن</b><small>حسب الأداء</small></span></button>
      <button data-view="support">${icon('bell')}<span><b>خدمة العملاء</b><small>كلّمنا في أي وقت</small></span></button>
    </section>`;
}
function openOrderPreview(order) {
  const calc = netForFare(Number(order.proposedFare));
  return `<article class="open-preview"><div><b>${esc(order.details)}</b><small>${esc(order.placeName)} ← ${esc(order.dropoffAddress)}</small></div>
    <div class="preview-money"><b>${egp(order.proposedFare)}</b><small>${calc ? `صافيك ${egp(calc.net)}` : 'الصافي غير محدد'}</small></div>
    <button class="btn small-btn" data-view="orders">شوف الطلب</button></article>`;
}
function adminHome() {
  const d = { users: [], orders: [], complaints: [], fraudFlags: [], stats: {}, ...(state.admin || {}) };
  const label = ROLE_LABELS[state.user.role] || 'الإدارة';
  return `<section class="page-title"><small>${label}</small><h1>أهلًا ${esc(state.user.name)}</h1></section>
    <section class="stat-grid">
      <button class="stat-card" data-view="admin"><b>${d.stats.pendingCaptains ?? '—'}</b><small>تحقق مستني</small></button>
      <button class="stat-card" data-view="support"><b>${d.stats.openComplaints ?? '—'}</b><small>شكاوى مفتوحة</small></button>
      <button class="stat-card" data-view="orders"><b>${d.stats.orders ?? '—'}</b><small>كل الطلبات</small></button>
    </section>
    <button class="btn wide" data-view="support">شات خدمة العملاء</button>
    <button class="btn light wide" data-view="admin">افتح ${label}</button>
    <section class="trust-row"><button data-view="rankings">${icon('star')}<span><b>أفضل الكباتن</b><small>حسب الأداء</small></span></button>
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
        ${icon('car')}<b>كابتن</b><small>اشتغل واكسب</small>
      </button>
    </div>`;
}
function googleButton(label = 'المتابعة باستخدام Google') {
  if (typeof window !== 'undefined') setTimeout(() => window.ingobiaGooglePreload?.(), 0);
  const busy = ['starting', 'redirecting', 'returning', 'exchanging'].includes(state.googleAuthState);
  return `<button type="button" class="google-btn" data-action="google-sign-in" ${busy ? 'disabled aria-busy="true"' : ''}>
    <span class="google-g" aria-hidden="true">G</span><span>${busy ? 'جاري إكمال تسجيل الدخول…' : label}</span></button>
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
function authView() {
  const legal = state.registerRole === 'captain'
    ? '<a href="/captain-guide" data-view="captainGuide">دليل الكباتن</a>'
    : '<a href="/customer-terms" data-view="customerTerms">بنود العملاء</a>';
  return `<section class="auth-wrap" aria-labelledby="auth-title">
    <div class="auth-intro">
      <h1 id="auth-title">${state.pendingCreate ? 'خطوة أخيرة لطلبك' : 'أهلًا بيك في انجوبيا'}</h1>
      <p>اختار هتستخدمها إزاي، وكمل بحساب Google.</p>
    </div>
    ${webviewWarning()}
    ${state.googleAuthError ? `<section class="webview-warning" role="alert"><b>الدخول لسه ما كملش</b><p>${esc(state.googleAuthError)}</p></section>` : ''}
    ${['returning','exchanging'].includes(state.googleAuthState) ? '<p class="one-line" role="status">رجعت من Google، بنكمل دخولك لحسابك…</p>' : ''}
    ${roleChoice()}
    ${googleButton()}
    <p class="auth-legal">بالمتابعة أنت موافق على ${legal} و<a href="/privacy" data-view="privacy">سياسة الخصوصية</a>.</p>
    <p class="auth-returning">الدخول بـGoogle آمن، ومش هنشوف كلمة مرورك. عندك حساب؟ اختر نفس نوع الحساب وكمل.</p>
    <ul class="auth-benefits" aria-label="مزايا انجوبيا">
      <li>${icon('shield')}<span>أنت تختار الكابتن</span></li>
      <li>${icon('wallet')}<span>أجرة واضحة منك</span></li>
      <li>${icon('check')}<span>إلغاء قبل القبول</span></li>
    </ul>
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
    if (d.recipientName || d.recipientPhone) rows.push(['المستلم', [d.recipientName, d.recipientPhone].filter(Boolean).join(' · ')]);
  }
  if (hasPin(d, 'pickup') || hasPin(d, 'dropoff')) rows.push(['تأكيد الموقع', `${hasPin(d, 'pickup') ? (pinIsConfirmed(d, 'pickup') ? 'موقع الاستلام متأكد' : 'موقع الاستلام تقريبي') : 'الاستلام بالعنوان'} · ${hasPin(d, 'dropoff') ? (pinIsConfirmed(d, 'dropoff') ? 'موقع التوصيل متأكد' : 'موقع التوصيل تقريبي') : 'التوصيل بالعنوان'}`]);
  const reviewDistance = hasPin(d, 'pickup') && hasPin(d, 'dropoff') ? straightLineKm(d.pickupLat, d.pickupLng, d.dropoffLat, d.dropoffLng) : null;
  if (reviewDistance !== null) rows.push(['المسافة', `${reviewDistance} كم مستقيمة تقريبية، ليست مسافة الطريق أو وقت الوصول`]);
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
    return `<section class="empty-card large"><b>الطلبات للعملاء</b><p>وضعك الحالي ${ROLE_LABELS[state.user.role] || state.user.role}.</p><button class="btn" data-view="orders">شوف الطلبات</button></section>`;
  }
  const d = state.draft;
  const step = state.createStep;
  const isRide = d.type === 'ride';
  const hasPurchaseEstimate = !isRide && String(d.purchaseEstimate ?? '').trim() !== '';
  const purchase = isRide ? 0 : hasPurchaseEstimate ? Number(d.purchaseEstimate) : 0;
  const fare = Number(d.proposedFare || 0);
  const titles = isRide ? ['منين؟ لفين؟', 'الأجرة', 'تأكيد وصلني'] : ['عايز إيه؟', 'منين وفين؟', 'راجع المبلغ'];
  const fareField = `
        <label for="proposed-fare">${isRide ? 'أجرة وصلني اللي تقترحها' : 'أجرة الكابتن'} <small>(ج.م)</small></label>
        <input id="proposed-fare" name="proposedFare" type="number" min="30" step="0.01" required value="${esc(d.proposedFare)}" inputmode="decimal" aria-describedby="fare-hint">
        <div class="fare-chips">${[30, 40, 50, 70, 100].map((value) => `<button type="button" data-fare-value="${value}" class="${fare === value ? 'active' : ''}">${value} ج</button>`).join('')}<button type="button" class="fare-other ${fare > 105 ? 'active' : ''}" data-fare-other aria-pressed="${fare > 105}">أكتر من 105 ج</button></div>
        
        <p class="one-line" id="fare-hint">${fare < 30 ? 'أقل أجرة 30 ج.' : isRide ? 'الكابتن يقبل أجرتك أو يفاوض، وأنت تختار.' : 'تمن الحاجة لوحده، وأجرة الكابتن لوحدها.'}</p>`;
  const phoneField = `${profileIncomplete() ? `<section class="order-profile-completion" aria-label="استكمال البيانات قبل إرسال الطلب">
          <b>كمّل بياناتك قبل الإرسال</b>
          <label for="customer-name">الاسم بالكامل</label>
          <input id="customer-name" name="customerName" required minlength="2" maxlength="80" autocomplete="name" value="${esc(state.user.name || '')}">
          <label for="customer-phone">رقم هاتفك</label>
          <input id="customer-phone" name="customerPhone" required inputmode="tel" autocomplete="tel" value="${esc(state.user.phone || '')}" placeholder="01xxxxxxxxx">
          ${genderRadioChoice('customerGender', state.user.gender || '')}
        </section>` : ''}`;
  return `<section class="create-wrap">
    <div class="create-head"><button class="icon-btn" data-action="create-back" aria-label="رجوع">${icon('chevronBack')}</button>
      <div><small>${isRide ? 'وصلني جديد' : 'طلب جديد'} · ${step} من 3</small><h1>${titles[step - 1]}</h1></div></div>
    <ol class="step-progress" aria-label="خطوة ${step} من 3">${[1, 2, 3].map((n) => `<li class="${n <= step ? 'done' : ''}" ${n === step ? 'aria-current="step"' : ''}><span class="sr-only">خطوة ${n}</span></li>`).join('')}</ol>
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
        ${pinConfirmation('pickup', 'الركوب')}
        ${savedAddressChoice('dropoff', 'الوجهة')}
        <label for="dropoff-address">رايح فين؟</label>
        <input id="dropoff-address" name="dropoffAddress" required value="${esc(d.dropoffAddress)}" placeholder="الوجهة" autocomplete="street-address">
        <input type="hidden" name="dropoffLat" id="dropoff-lat" value="${esc(d.dropoffLat)}">
        <input type="hidden" name="dropoffLng" id="dropoff-lng" value="${esc(d.dropoffLng)}">
        <input type="hidden" name="dropoffAccuracy" value="${esc(d.dropoffAccuracy || '')}">
        ${recentPlaceChoices('dropoff', 'dropoff')}
        <button type="button" class="ghost wide" data-action="geo-dropoff">${icon('pin')} موقعي للوجهة</button>
        ${pinConfirmation('dropoff', 'الوجهة')}
        <span class="field-label">هتركب إيه؟</span>
        <div class="vehicle-choice" role="group" aria-label="نوع المركبة">
          ${[['taxi','تاكسي','حتى 4 ركاب'],['private_car','عربية ملاكي','حتى 4 ركاب'],['microbus','ميكروباص','حتى 14 راكبًا'],['motorcycle','موتسيكل','راكب واحد']].map(([value,label,sub]) => `<button type="button" data-vehicle-type="${value}" class="${(d.vehicleType || 'taxi') === value ? 'active' : ''}" aria-pressed="${(d.vehicleType || 'taxi') === value}"><b>${label}</b><small>${sub}</small></button>`).join('')}
        </div>
        <input type="hidden" name="vehicleType" value="${esc(d.vehicleType || 'taxi')}">
        ${(d.vehicleType || 'taxi') === 'motorcycle' ? '<p class="one-line safety-note">الموتسيكل لنفس النوع فقط: الراكب مع كابتن راجل، والراكبة مع كابتن ست.</p>' : ''}
        <span class="field-label">مين اللي هيركب؟</span>
        ${state.savedPassengers.length ? `<label for="saved-passenger">راكب محفوظ</label><select id="saved-passenger" name="savedPassengerId"><option value="">اختيار سريع…</option>${state.savedPassengers.map((passenger) => `<option value="${esc(passenger.id)}" ${String(d.savedPassengerId)===String(passenger.id)?'selected':''}>${esc(passenger.name)} · ${esc(passengerRelationshipLabel(passenger.relationship)||'راكب')} · ${esc(passengerGenderLabel(passenger.gender))}</option>`).join('')}</select>` : ''}
        <div class="gender-choice passenger-presets" role="group" aria-label="مين اللي هيركب؟">${passengerPresets.map(([value,label]) => `<button type="button" data-passenger-preset="${value}" class="${d.passengerRelationship===value?'active':''}" aria-pressed="${d.passengerRelationship===value}"><b>${label}</b></button>`).join('')}</div>
        <span class="field-label">نوع الراكب</span>
        <div class="gender-choice" role="group" aria-label="نوع الراكب">${[['male','راكب راجل'],['female','راكبة ست']].map(([value,label]) => `<button type="button" data-passenger-gender="${value}" class="${d.passengerGender===value?'active':''}" aria-pressed="${d.passengerGender===value}"><b>${label}</b></button>`).join('')}</div>
        <input type="hidden" name="passengerGender" value="${esc(d.passengerGender)}"><input type="hidden" name="passengerRelationship" value="${esc(d.passengerRelationship)}">
        <details class="more-details ride-optional" ${d.passengerRelationship === 'other' ? 'open' : ''}><summary>${d.passengerRelationship === 'other' ? 'بيانات الشخص الآخر' : 'بيانات الراكب الاختيارية'}</summary><div class="two-cols"><div><label for="passenger-name">${d.passengerRelationship === 'other' ? 'اسم الشخص اللي هيركب' : 'اسم الراكب <small>(اختياري)</small>'}</label><input id="passenger-name" name="passengerName" value="${esc(d.passengerName)}" maxlength="80"></div>
        <div><label for="passenger-phone">رقم الراكب <small>(اختياري)</small></label><input id="passenger-phone" name="passengerPhone" value="${esc(d.passengerPhone)}" inputmode="tel" maxlength="20"></div></div>
        ${state.user ? `<label class="check-row"><input type="checkbox" name="savePassenger" value="1" ${d.savePassenger?'checked':''}> احفظ الراكب لطلبات جاية</label>` : ''}</details>
        <div class="two-cols">
          <div><label for="passenger-count">عدد الركاب</label>
            <input id="passenger-count" name="passengerCount" type="number" min="1" max="${({ taxi: 4, private_car: 4, microbus: 14, motorcycle: 1 })[d.vehicleType || 'taxi']}" step="1" required value="${esc(d.passengerCount || 1)}" inputmode="numeric" ${(d.vehicleType || 'taxi') === 'motorcycle' ? 'readonly aria-readonly="true"' : '' }></div>
          <div><label for="vehicle-preference">مستوى المركبة</label>
            <select id="vehicle-preference" name="vehiclePreference">
              <option value="standard" ${d.vehiclePreference === 'standard' ? 'selected' : ''}>عادية</option>
              <option value="comfort" ${d.vehiclePreference === 'comfort' ? 'selected' : ''}>مريحة</option>
              <option value="family" ${d.vehiclePreference === 'family' ? 'selected' : ''}>عائلية</option>
            </select></div>
        </div>
        <details class="more-details ride-optional"><summary>محطة أو ملحوظة اختيارية</summary><label for="ride-stops">محطة في الطريق <small>(اختياري)</small></label>
        <input id="ride-stops" name="stops" value="${esc(d.stops || '')}" placeholder="مثال: وقفة قصيرة عند…">
        <label for="order-notes">ملحوظة للكابتن <small>(اختياري)</small></label>
        <input id="order-notes" name="notes" value="${esc(d.notes)}" placeholder="علامة مميزة لمكان الركوب"></details>`
        : `
        <label for="order-details">${d.type === 'purchase' ? 'اكتب احتياجك' : 'هتوصّل إيه؟'}</label>
        <textarea id="order-details" name="details" required placeholder="${d.type === 'purchase' ? 'مثال: علبة لبن وخبز بلدي' : 'مثال: ظرف أوراق'}">${esc(d.details)}</textarea>
        <div class="two-cols">
          <div><label for="order-quantity">الكمية</label><input id="order-quantity" name="quantity" value="${esc(d.quantity)}" placeholder="مثال: 2"></div>
          <div><label for="order-notes">ملحوظة</label><input id="order-notes" name="notes" value="${esc(d.notes)}" placeholder="بديل مقبول؟"></div>
        </div>`}
      </section>
      <section class="form-card step-panel ${step === 2 ? '' : 'hidden'}" data-step="2">
        ${isRide ? `
        <div class="review-line"><span>${esc(d.pickupAddress || 'مكان الركوب')}</span><b>← ${esc(d.dropoffAddress || 'الوجهة')}</b></div>
        <p class="one-line">${esc(d.passengerCount || 1)} راكب${d.stops ? ` · توقف: ${esc(d.stops)}` : ''}${hasPin(d, 'pickup') && hasPin(d, 'dropoff') ? ` · ${straightLineKm(d.pickupLat, d.pickupLng, d.dropoffLat, d.dropoffLng)} كم مستقيمة تقريبية، ليست وقت وصول` : ''}</p>
        ${fareField}`
        : `
        <label for="place-name">${d.type === 'purchase' ? 'هيشتري منين؟' : 'هيستلم منين؟'}</label>
        <input id="place-name" name="placeName" required value="${esc(d.placeName)}" placeholder="اسم المحل أو الشخص">
        ${state.user ? `<label for="place-query">دوّر على المكان</label>
        <div class="inline-form"><input id="place-query" placeholder="الاسم والمنطقة"><button type="button" class="btn light" data-action="search-places">دوّر</button></div>
        <div id="place-results">${state.places.map((place, i) => `<button type="button" class="place-result" data-place-index="${i}">${icon('pin')}<span><b>${esc(place.shortName || place.name)}</b><small>${esc(place.name)}${place.distanceKm !== null && place.distanceKm !== undefined ? ` · ${place.distanceKm} كم مستقيمة تقريبية` : ''}</small></span></button>`).join('')}${state.placesAttribution ? `<p class="one-line attribution">${esc(state.placesAttribution)}</p>` : ''}</div>` : ''}
        ${savedAddressChoice('pickup', 'مكان الاستلام')}
        <label for="pickup-address">عنوان الاستلام</label>
        <input id="pickup-address" name="pickupAddress" required value="${esc(d.pickupAddress)}" placeholder="الشارع والمنطقة" autocomplete="street-address">
        <input type="hidden" name="pickupLat" id="pickup-lat" value="${esc(d.pickupLat)}">
        <input type="hidden" name="pickupLng" id="pickup-lng" value="${esc(d.pickupLng)}">
        <input type="hidden" name="pickupAccuracy" value="${esc(d.pickupAccuracy || '')}">
        ${recentPlaceChoices('pickup', 'pickup')}
        <button type="button" class="ghost wide" data-action="geo-pickup">${icon('pin')} موقعي للاستلام</button>
        ${pinConfirmation('pickup', 'الاستلام')}
        ${savedAddressChoice('dropoff', 'مكان التوصيل')}
        <label for="dropoff-address">هيوصّل لفين؟</label>
        <input id="dropoff-address" name="dropoffAddress" required value="${esc(d.dropoffAddress)}" placeholder="عنوان التوصيل" autocomplete="street-address">
        <input type="hidden" name="dropoffLat" id="dropoff-lat" value="${esc(d.dropoffLat)}">
        <input type="hidden" name="dropoffLng" id="dropoff-lng" value="${esc(d.dropoffLng)}">
        <input type="hidden" name="dropoffAccuracy" value="${esc(d.dropoffAccuracy || '')}">
        ${recentPlaceChoices('dropoff', 'dropoff')}
        <button type="button" class="ghost wide" data-action="geo-dropoff">${icon('pin')} موقعي للتوصيل</button>
        ${pinConfirmation('dropoff', 'التوصيل')}
        <div class="two-cols"><div><label for="recipient-name">اسم المستلم <small>(اختياري)</small></label><input id="recipient-name" name="recipientName" value="${esc(d.recipientName)}" maxlength="80"></div>
        <div><label for="recipient-phone">رقم المستلم <small>(اختياري)</small></label><input id="recipient-phone" name="recipientPhone" value="${esc(d.recipientPhone)}" inputmode="tel" maxlength="20"></div></div>`}
      </section>
      <section class="form-card step-panel ${step === 3 ? '' : 'hidden'}" data-step="3">
        ${isRide ? `
        <div class="step-group"><h2 class="step-group-title"><span>1</span> الملخص</h2>${reviewSummary(d)}</div>
        <div class="step-group"><h2 class="step-group-title"><span>2</span> الأجرة</h2>
        <div class="total-box"><span>أجرة وصلني المقترحة</span><b id="order-total">${egp(fare)}</b></div>
        <div class="assure">${icon('shield')}<span>الأجرة التي تحددها هي التي تدفعها. لا رسوم إضافية على العميل.</span></div>
        <p class="one-line">راجع رقم لوحة السيارة واسم الكابتن قبل الركوب.</p></div>
        <div class="step-group"><h2 class="step-group-title"><span>3</span> مين ينفّذ</h2>
        ${captainPreferenceChoice(d)}
        ${phoneField}</div>`
        : `
        <div class="step-group"><h2 class="step-group-title"><span>1</span> المبلغ</h2>
        <label for="purchase-estimate">${d.type === 'purchase' ? 'قيمة المشتريات المتوقعة' : 'قيمة الشحنة المتوقعة'} <small>(ج.م)</small></label>
        <input id="purchase-estimate" name="purchaseEstimate" type="number" min="0" step="0.01" required value="${esc(d.purchaseEstimate)}" placeholder="مثال: 200" inputmode="decimal" aria-describedby="purchase-estimate-hint">
        <p class="one-line" id="purchase-estimate-hint">اكتب القيمة المتوقعة؛ لو مفيش قيمة للحاجة اكتب 0 بنفسك.</p>
        ${fareField}
        <div class="total-box"><span>الإجمالي التقديري</span><b id="order-total">${hasPurchaseEstimate ? egp(purchase + fare) : 'لسه ناقص قيمة الحاجة'}</b></div>
        <p class="one-line" id="total-note">${hasPurchaseEstimate ? 'قيمة الحاجة + أجرة الكابتن.' : 'الإجمالي هيظهر بعد ما تكتب قيمة الحاجة.'}</p>
        <div class="assure">${icon('shield')}<span>الأجرة التي تحددها هي التي تدفعها. الرسوم على الكابتن فقط، وتُحسب بعد اكتمال الطلب.</span></div></div>
        <div class="step-group"><h2 class="step-group-title"><span>2</span> مين ينفّذ</h2>
        ${captainPreferenceChoice(d)}
        ${phoneField}</div>
        <div class="step-group"><h2 class="step-group-title"><span>3</span> الملخص</h2>
        ${reviewSummary(d)}
        <details class="more-details"><summary>وقت الوصول المتوقع (اختياري)</summary>
          <label for="promised-minutes">بالدقائق <small>(اختياري)</small></label>
          <input id="promised-minutes" name="promisedMinutes" type="number" min="1" value="${esc(d.promisedMinutes)}" inputmode="numeric">
        </details></div>`}
      </section>
      <div class="sticky-actions">
        ${step === 3 ? `<div class="sticky-total"><small>${isRide ? 'أجرة وصلني' : 'الإجمالي التقديري'}</small><b id="sticky-total">${isRide ? egp(fare) : hasPurchaseEstimate ? egp(purchase + fare) : 'لسه ناقص قيمة الحاجة'}</b></div>` : ''}
        ${step > 1 ? '<button type="button" class="btn light" data-action="create-prev">رجوع</button>' : ''}
        ${step < 3 ? '<button type="button" class="btn grow" data-action="create-next">كمّل</button>'
          : `<button class="btn grow" type="submit">${state.user ? 'ابعت للكباتن' : 'سجّل وابعت'}</button>`}
      </div>
    </form>
  </section>`;
}
function syncDraftFromForm() {
  const form = document.getElementById('order-form');
  if (!form) return;
  state.draft = { ...state.draft, ...formData(form) };
  delete state.draft.customerName; delete state.draft.customerPhone; delete state.draft.customerGender;
  for (const prefix of ['pickup', 'dropoff']) {
    const checkbox = form.querySelector(`#${prefix}-pin-confirmed`);
    if (checkbox) state.draft[`${prefix}PinConfirmed`] = checkbox.checked ? 'true' : '';
  }
  saveDraft();
}
function clearFieldError(field) {
  field.classList.remove('field-invalid');
  field.removeAttribute('aria-invalid');
  if (field.dataset.errorId) field.removeAttribute('aria-describedby');
  const next = field.nextElementSibling;
  if (next && next.classList && next.classList.contains('field-error')) next.remove();
}
function showFieldError(field, message) {
  clearFieldError(field);
  field.classList.add('field-invalid');
  field.setAttribute('aria-invalid', 'true');
  const note = document.createElement('small');
  note.id = `error-${field.id || field.name || 'field'}`;
  field.dataset.errorId = note.id;
  field.setAttribute('aria-describedby', note.id);
  note.className = 'field-error';
  note.textContent = message;
  field.insertAdjacentElement('afterend', note);
  field.focus();
}
function validateStep(step) {
  syncDraftFromForm();
  if (step === 3 && state.draft.type !== 'ride' && String(state.draft.purchaseEstimate ?? '').trim() === '') {
    const field = document.getElementById('purchase-estimate');
    if (field) showFieldError(field, state.draft.type === 'purchase' ? 'اكتب قيمة المشتريات المتوقعة، أو 0 لو مفيش قيمة.' : 'اكتب قيمة الشحنة المتوقعة، أو 0 لو مفيش قيمة.');
    return false;
  }
  const fields = [...document.querySelectorAll(`[data-step="${step}"] [required]`)];
  const invalid = fields.find((field) => !field.checkValidity());
  if (invalid) {
    const message = invalid.validity.valueMissing ? 'هذا الحقل مطلوب.'
      : invalid.validity.rangeUnderflow ? `أقل قيمة مسموحة ${invalid.min}.`
      : invalid.validity.rangeOverflow ? `أعلى قيمة مسموحة ${invalid.max}.`
      : invalid.validity.typeMismatch ? 'تحقق من صيغة هذا الحقل.'
      : 'تحقق من هذا الحقل.';
    showFieldError(invalid, message);
    return false;
  }
  const pinStep = state.draft.type === 'ride' ? 1 : 2;
  if (step === pinStep) {
    for (const [prefix, label] of [['pickup', state.draft.type === 'ride' ? 'الركوب' : 'الاستلام'], ['dropoff', state.draft.type === 'ride' ? 'الوجهة' : 'التوصيل']]) {
      if (hasPin(state.draft, prefix) && !pinIsConfirmed(state.draft, prefix)) {
        toast(`أكّد دبوس ${label} أو عدّل العنوان يدويًا`);
        document.getElementById(`${prefix}-pin-confirmed`)?.focus();
        return false;
      }
    }
  }
  if (step === 1 && state.draft.type === 'ride' && state.draft.vehicleType === 'motorcycle' && !state.draft.passengerGender) {
    toast('مين اللي هيركب؟ اختر راجل أو ست');
    document.querySelector('[data-passenger-gender="male"]')?.focus();
    return false;
  }
  if ((step === 3 || (step === 2 && state.draft.type === 'ride')) && Number(state.draft.proposedFare) < 30) {
    toast('أقل أجرة للكابتن 30 ج');
    document.getElementById('proposed-fare')?.focus();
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
  return `<ol class="stepper" aria-label="مرحلة الطلب">${stages.map((label, i) => `
    <li class="${i < index ? 'done' : i === index ? 'current' : ''}"><span></span><small>${label}</small></li>`).join('')}</ol>`;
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
    <div class="activity-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${rank.progressPercent}" aria-label="تقدم مستوى النشاط"><span style="width:${rank.progressPercent}%"></span></div>
    <p>${rank.completedOrders} طلب مكتمل · ${next}. المستوى محفوظ ولا يُشترى، ولا يؤثر في الأجرة أو الرسوم أو الأولوية أو الثقة.</p>
  </section>`;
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
    ? `<p class="trust-probation">تحت المتابعة حتى ${esc(new Date(trust.probation.until).toLocaleDateString('ar-EG'))}${trust.probation.restriction === 'limited_value' ? ` · حد المشتريات ${egp(trust.probation.limitedPurchaseEgp || 500)}` : trust.probation.restriction === 'orders_paused' ? ' · الطلبات موقوفة مؤقتًا' : ''}</p>` : '';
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
  return { theft: 'سرقة', fraud: 'احتيال', safety: 'سلامة', damage: 'تلف', delay: 'تأخير', no_show: 'عدم حضور', abuse: 'تعامل مسيء', payment: 'دفع/سعر', quality: 'جودة', other: 'أخرى', dispute: 'نزاع', general: 'عام', price: 'سعر', behavior: 'تعامل' }[type] || type || 'واقعة';
}
function trustSeverityLabel(severity) {
  return { minor: 'بسيطة', medium: 'متوسطة', serious: 'خطيرة' }[severity] || severity || '';
}
function trustStatusLabel(status) {
  return { reported: 'مبلغ عنها', under_review: 'قيد المراجعة', proven: 'مثبتة', rejected: 'مرفوضة', resolved: 'اتحلت' }[status] || status || '';
}

function offerCard(order, offer) {
  const stats = offer.captain?.stats || {};
  const delta = Number(offer.fare) - Number(order.proposedFare);
  return `<article class="offer-card">
    <div class="captain-line"><span class="avatar">${esc((offer.captain?.name || 'ك').trim().charAt(0))}</span>
      <div><b>${esc(offer.captain?.name || 'كابتن')}</b>
      <small>${stats.ratingsCount ? `${stats.averageRating} ★ · ` : 'جديد · '}${stats.completedOrders || 0} طلب خلص${offer.captain?.vehicleType ? ` · ${esc(offer.captain.vehicleType)}` : ''}${offer.captain?.vehiclePlate ? ` · لوحة ${esc(offer.captain.vehiclePlate)}` : ''}</small></div>
      ${offer.captain?.rankingEligible ? '<span class="badge">أداء عالي</span>' : ''}</div>
    ${trustSummary(offer.captain, 'ثقة الكابتن')}
    <div class="offer-money"><div><small>${offer.kind === 'accept' ? 'قبل أجرتك' : 'عرض الكابتن'}</small><b>${egp(offer.fare)}</b></div>
      <span class="${delta > 0 ? 'delta up' : delta < 0 ? 'delta down' : 'delta'}">${delta === 0 ? 'نفس أجرتك' : `فرق ${egp(Math.abs(delta))} ${delta > 0 ? 'أعلى' : 'أقل'}`}</span></div>
    <div class="actions"><button class="btn grow" data-action="accept-offer" data-order="${order.id}" data-offer="${offer.id}">اختار الكابتن</button>
    <button class="btn danger" data-action="reject-offer" data-order="${order.id}" data-offer="${offer.id}">ارفض</button></div>
  </article>`;
}
function captainActions(order) {
  const buttons = order.type === 'ride' ? {
    captain_selected: ['en_route_pickup', 'في الطريق للعميل'],
    en_route_pickup: ['arrived_pickup', 'وصلت لمكان الركوب'],
    arrived_pickup: ['purchased_or_received', 'ركب العميل'],
    purchased_or_received: ['en_route_customer', 'بدأ المشوار'],
    en_route_customer: ['delivered', 'وصلنا للوجهة'],
  } : {
    captain_selected: ['en_route_pickup', 'رايح أستلم'],
    en_route_pickup: ['arrived_pickup', 'وصلت للمكان'],
    purchased_or_received: ['en_route_customer', 'رايح للعميل'],
    en_route_customer: ['delivered', 'سلّمت الطلب'],
  };
  let html = '';
  if (order.type !== 'ride' && order.status === 'arrived_pickup') {
    html += `<form class="purchase-form action-card" data-order="${order.id}">
      <h3>سجّل الاستلام</h3>
      <label>التمن الفعلي <small>جنيه</small></label>
      <input name="actualPurchaseAmount" type="number" min="0" step="0.01" required value="${esc(order.purchaseEstimate)}" inputmode="decimal">
      <label>صورة الفاتورة</label><input name="invoice" type="file" accept="image/*" capture="environment">
      <label>بديل مقترح <small>(لو الحاجة مش موجودة)</small></label><input name="substituteText">
      <p class="one-line">أي زيادة أو بديل لازم العميل يوافق عليه.</p>
      <button class="btn wide">ابعت للعميل</button></form>`;
  }
  if (order.status === 'awaiting_price_approval') html += '<div class="notice-card compact"><b>مستني موافقة العميل</b></div>';
  if (order.status === 'delivered') {
    const dc = order.deliveryConfirmation || {};
    html += dc.locked
      ? '<div class="notice-card compact"><b>كود التأكيد اتقفل</b><p>مراجعة الدعم مطلوبة لإتمام الطلب.</p></div>'
      : `<form class="delivery-code-form action-card" data-order="${order.id}">
          <h3>${order.type === 'ride' ? 'تأكيد الوصول' : 'تأكيد التسليم'}</h3>
          <p class="one-line">اطلب من ${order.type === 'ride' ? 'الراكب' : 'المستلم'} كود التأكيد المكوّن من 4 أرقام واكتبه هنا. الطلب مش هيكمل من غيره.</p>
          <label>كود التأكيد</label>
          <input name="code" inputmode="numeric" autocomplete="off" pattern="[0-9]{4}" maxlength="4" required placeholder="0000" dir="ltr">
          ${dc.attemptsRemaining !== undefined ? `<p class="one-line">باقي ${dc.attemptsRemaining} محاولة قبل قفل الكود.</p>` : ''}
          <button class="btn wide">تأكيد وإنهاء الطلب</button></form>`;
  }
  html += '<div class="actions">';
  if (buttons[order.status]) html += `<button class="btn grow" data-action="transition" data-order="${order.id}" data-status="${buttons[order.status][0]}">${buttons[order.status][1]}</button>`;
  if (!['completed', 'cancelled', 'delivered', 'en_route_customer', 'purchased_or_received'].includes(order.status)) {
    html += `<button class="btn danger" data-action="cancel-order" data-order="${order.id}">إلغاء</button>`;
  }
  html += `<button class="btn light" data-action="dispute-order" data-order="${order.id}">نزاع</button></div>`;
  return html;
}
function customerActions(order) {
  let html = '';
  if (order.status === 'awaiting_price_approval') {
    html += `<div class="approval-card"><b>السعر اتغيّر</b>
      <p>الفعلي ${egp(order.actualPurchaseAmount)} بدل ${egp(order.purchaseEstimate)}${order.substituteText ? ` · بديل: ${esc(order.substituteText)}` : ''}</p>
      <div class="actions"><button class="btn grow" data-action="price-approval" data-order="${order.id}" data-approved="true">موافق</button>
      <button class="btn danger" data-action="price-approval" data-order="${order.id}" data-approved="false">مش موافق</button></div></div>`;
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
        ${dc.locked ? '' : `<button class="btn amber grow" data-action="delivery-code" data-order="${order.id}" data-mode="${shown ? 'renew' : 'display'}">${shown ? 'كود جديد' : 'اعرض الكود'}</button>`}
        <button class="btn light" data-action="delivery-code-support" data-order="${order.id}">مش قادر أكمل بالكود</button>
      </div></div>`;
  }
  html += '<div class="actions">';
  if (!['completed', 'cancelled', 'purchased_or_received', 'en_route_customer', 'delivered'].includes(order.status)) {
    html += `<button class="btn danger" data-action="cancel-order" data-order="${order.id}">إلغاء الطلب</button>`;
  }
  if (order.captain) html += `<button class="btn light" data-action="dispute-order" data-order="${order.id}">نزاع</button>`;
  return html + '</div>';
}
function ratingComplaintForms(order) {
  return `<div class="post-order">
    <details class="more-details" open><summary>قيّم التجربة</summary>
      <form class="rating-form" data-order="${order.id}">
        <label>النجوم</label><select name="stars"><option>5</option><option>4</option><option>3</option><option>2</option><option>1</option></select>
        <label>أحسن حاجة؟</label><select name="tag"><option>الالتزام</option><option>الاحترام</option><option>سرعة التنفيذ</option><option>وضوح التفاصيل</option><option>التعامل الجيد</option></select>
        <label>تعليق <small>(اختياري)</small></label><input name="comment">
        <button class="btn light wide">ابعت التقييم</button></form></details>
    <details class="more-details"><summary>في مشكلة؟</summary>
      <form class="complaint-form" data-order="${order.id}">
        <label>نوع المشكلة</label><select name="category"><option value="theft">سرقة</option><option value="fraud">احتيال</option><option value="safety">سلامة</option><option value="damage">تلف</option><option value="delay">تأخير</option><option value="no_show">عدم حضور</option><option value="abuse">تعامل مسيء</option><option value="payment">دفع/سعر</option><option value="quality">جودة</option><option value="other">أخرى</option></select>
        <label>احكي باختصار</label><textarea name="details" required minlength="3" maxlength="2000"></textarea>
        <p class="one-line">الشكوى لا تخفض الثقة إلا إذا ثبتت بعد مراجعة الإدارة.</p>
        <button class="btn danger wide">ابعت الشكوى</button></form></details>
  </div>`;
}
function orderCard(order, context = 'mine') {
  const isCustomer = state.user?.role === 'customer' && order.customer?.id === state.user.id;
  const isCaptain = state.user?.role === 'captain';
  const isAssignedCaptain = isCaptain && order.captain?.id === state.user.id;
  const offers = pendingOffers(order);
  const waiting = isCustomer && ['published', 'offers_available', 'negotiating'].includes(order.status);
  const calc = netForFare(Number(order.proposedFare));
  return `<article class="order-card">
    <div class="order-head"><div><span class="order-type">${orderTypeLabel(order)}${order.preferredCaptainGender && order.preferredCaptainGender !== 'any' ? ` · كابتن ${order.preferredCaptainGender === 'female' ? 'ست' : 'راجل'}` : ''}</span>
      <h3>${esc(order.details)}</h3><small>${elapsed(order.createdAt)}</small></div>
      <span class="badge ${['cancelled', 'disputed'].includes(order.status) ? 'bad' : order.status === 'awaiting_price_approval' ? 'warn' : ''}">${statusLabel(order)}</span></div>
    <div class="route">
      <div>${icon('pin')}<span><small>${order.type === 'ride' ? 'الركوب من' : order.type === 'purchase' ? 'من' : 'استلام من'}</small><b>${esc(order.type === 'ride' ? order.pickupAddress : order.placeName)}</b>${order.type === 'ride' ? `<small>${order.passengerCount || 1} راكب${order.stops ? ` · توقف: ${esc(order.stops)}` : ''}</small>` : `<small>${esc(order.pickupAddress)}${order.locationExact && order.pickupAccuracy ? ` · دقة الموقع حوالي ${Math.round(Number(order.pickupAccuracy))} متر` : ''}</small>`}</span></div>
      <div>${icon('home')}<span><small>${order.type === 'ride' ? 'الوجهة' : 'توصيل إلى'}</small><b>${esc(order.dropoffAddress)}</b>${order.locationExact && order.dropoffAccuracy ? `<small>دقة الموقع حوالي ${Math.round(Number(order.dropoffAccuracy))} متر</small>` : ''}${order.distanceKm !== null && order.distanceKm !== undefined ? `<small>${order.distanceKm} كم مستقيمة تقريبية، ليست مسافة الطريق أو وقت الوصول</small>` : ''}${order.distanceFromCaptainKm !== null && order.distanceFromCaptainKm !== undefined ? `<small>يبعد عنك ${order.distanceFromCaptainKm} كم مستقيمة تقريبية، ليست وقت وصول</small>` : ''}</span></div>
    </div>
    ${order.type==='ride' && order.vehicleType==='motorcycle' && order.passengerGender ? `<p class="order-note">${esc(passengerGenderLabel(order.passengerGender))} · الموتسيكل لنفس النوع فقط</p>` : ''}${order.passengerName || order.passengerRelationship ? `<p class="order-note">الراكب: ${esc([passengerRelationshipLabel(order.passengerRelationship),order.passengerName,order.passengerPhone].filter(Boolean).join(' · '))}</p>` : ''}${order.recipientName || order.recipientPhone ? `<p class="order-note">المستلم: ${esc([order.recipientName,order.recipientPhone].filter(Boolean).join(' · '))}</p>` : ''}
    ${order.quantity || order.notes ? `<p class="order-note">${order.quantity ? `الكمية: ${esc(order.quantity)}` : ''}${order.quantity && order.notes ? ' · ' : ''}${order.notes ? esc(order.notes) : ''}</p>` : ''}
    ${order.type === 'ride' ? `<div class="money-split">
      <div><small>أجرة وصلني</small><b>${egp(order.finalFare || order.proposedFare)}</b><small>${order.finalFare ? 'نهائية' : 'مقترحة'}</small></div>
      <div><small>الركاب</small><b>${order.passengerCount || 1}</b><small>${({ taxi: 'تاكسي', private_car: 'ملاكي', microbus: 'ميكروباص', motorcycle: 'موتسيكل' })[order.vehicleType || 'taxi']}</small></div>
      <div class="total"><small>الإجمالي</small><b>${egp(order.customerDueTotal ?? (order.finalFare || order.proposedFare))}</b><small>${order.fareCreditApplied ? `بعد رصيد كوبون ${egp(order.fareCreditApplied)} من المنصة` : 'أجرة فقط'}</small></div>
    </div>` : `<div class="money-split">
      <div><small>الحاجة</small><b>${egp(order.actualPurchaseAmount ?? order.purchaseEstimate)}</b>${order.actualPurchaseAmount !== null && order.actualPurchaseAmount !== undefined ? '<small>فعلي</small>' : '<small>متوقع</small>'}</div>
      <div><small>الكابتن</small><b>${egp(order.finalFare || order.proposedFare)}</b><small>${order.finalFare ? 'نهائية' : 'مقترحة'}</small></div>
      <div class="total"><small>الإجمالي</small><b>${egp(order.customerDueTotal ?? ((order.actualPurchaseAmount ?? order.purchaseEstimate) + (order.finalFare || order.proposedFare)))}</b><small>${order.fareCreditApplied ? `بعد رصيد كوبون ${egp(order.fareCreditApplied)} من المنصة` : order.actualPurchaseAmount !== null && order.actualPurchaseAmount !== undefined ? 'حالي' : 'متوقع'}</small></div>
    </div>`}
    ${stageStepper(order)}
    ${waiting ? `<div class="waiting-line">${icon('clock')}<span><b>${offers.length ? `${offers.length} عرض وصل` : 'مستني عروض الكباتن'}</b><small>${elapsed(order.createdAt)} · اختار براحتك</small></span></div>` : ''}
    ${order.captain ? `<div class="person-line"><span class="avatar">${esc(order.captain.name.trim().charAt(0))}</span><div><b>${esc(order.captain.name)}</b><small>${order.captain.stats?.ratingsCount ? `${order.captain.stats.averageRating} ★ · ` : ''}${order.captain.vehicleType ? esc(order.captain.vehicleType) : 'كابتنك'}${order.captain.vehiclePlate ? ` · لوحة ${esc(order.captain.vehiclePlate)}` : ''}${order.captain.phone ? ` · ${esc(order.captain.phone)}` : ''}</small></div></div>` : ''}
    ${order.captain && (isCustomer || isAssignedCaptain || state.user?.role === 'admin') ? trustSummary(order.captain, 'ثقة الكابتن') : ''}
    ${order.type === 'ride' && isCustomer && order.captain ? '<p class="one-line">راجع اسم الكابتن ورقم اللوحة قبل الركوب، وشارك تفاصيل المشوار مع شخص تثق به عند الحاجة.</p>' : ''}
    ${isCaptain && order.customer && (context === 'open' || context === 'mine') ? `<div class="person-line"><span class="avatar">${esc(order.customer.name.trim().charAt(0))}</span><div><b>${esc(order.customer.name)}</b><small>العميل${context === 'mine' && order.customer.phone ? ` · ${esc(order.customer.phone)}` : ''}</small></div></div>${trustSummary(order.customer, 'ثقة العميل')}` : ''}
    ${order.substituteText && order.status !== 'awaiting_price_approval' ? `<p class="order-note">بديل مقترح: ${esc(order.substituteText)}</p>` : ''}
    ${order.invoiceData ? `<a class="invoice-link" href="${esc(order.invoiceData)}" target="_blank" rel="noopener">شوف صورة الفاتورة</a>` : ''}
    ${isCustomer && offers.length ? `<section class="offers-list">${sectionHead('عروض الكباتن')}${offers.map((offer) => offerCard(order, offer)).join('')}</section>` : ''}
    ${context === 'open' && isCaptain ? `<div class="captain-offer-box">
      <div class="net-line"><span>أجرة العميل <b>${egp(order.proposedFare)}</b></span><span>${calc ? `رسوم المنصة ${egp(calc.fee)} · صافيك <b>${egp(calc.net)}</b>` : 'الصافي غير محدد حاليًا'}</span></div>
      <button class="btn wide" data-action="direct-accept" data-order="${order.id}">اقبل بـ${egp(order.proposedFare)}</button>
      <form class="negotiate-form" data-order="${order.id}" data-proposed="${order.proposedFare}">
        <label>أو اطلب أجرة تانية</label>
        <div class="fare-chips">${[5, 10, 20].map((plus) => `<button type="button" data-negotiate-plus="${plus}">+${plus} ج</button>`).join('')}</div>
        <div class="inline-form"><input name="fare" type="number" min="30" step="0.01" required placeholder="أجرتك" inputmode="decimal">
        <button class="btn amber">تفاوض</button></div>
        <small class="negotiate-net"></small>
      </form>
      <p class="one-line">القبول المباشر من غير نقاط. التفاوض بنقطة واحدة.</p>
      <p class="one-line">مجاني اليوم: ${state.points?.freeRemaining ?? 0} · مدفوع: ${state.points?.paidBalance ?? 0}</p>
    </div>` : ''}
    ${isAssignedCaptain ? captainActions(order) : ''}
    ${isCustomer ? customerActions(order) : ''}
    ${order.status === 'completed' && (isCustomer || isAssignedCaptain) ? ratingComplaintForms(order) : ''}
    ${order.status === 'completed' && isAssignedCaptain ? `<p class="one-line">صافي أرباحك ${egp(Number(order.finalFare || 0) - Number(order.platformFee || 0))} بعد الرسوم.</p>` : ''}
    ${order.status === 'completed' && isCustomer ? `<button class="ghost wide" data-action="reorder" data-order="${order.id}">${icon('repeat')} اطلب تاني</button>` : ''}
  </article>`;
}
function ordersView() {
  if (!state.user) return authView();
  const mine = state.ordersFilter === 'active' ? state.myOrders.filter(isActive)
    : state.ordersFilter === 'done' ? state.myOrders.filter((o) => !isActive(o)) : state.myOrders;
  return `<section class="page-title"><h1>${state.user.role === 'captain' ? 'الطلبات' : PRIVILEGED_ROLES.includes(state.user.role) ? 'كل الطلبات' : 'طلباتي'}</h1></section>
    ${state.user.role === 'captain' ? `
      ${state.user.verificationStatus !== 'verified' ? '<div class="notice-card"><b>قيد المراجعة</b><p>سنراجع بياناتك، ثم تظهر لك الطلبات المتاحة.</p><button class="btn wide" data-view="profileData">بيانات التحقق</button></div>'
      : `<section>${sectionHead('متاحة دلوقتي')}${!state.ordersLoaded ? skeletonCards(2, 'بنحمّل الطلبات المتاحة') : state.openOrders.length ? state.openOrders.map((o) => orderCard(o, 'open')).join('') + loadMoreButton('open', state.openOrdersHasMore, 'عرض طلبات متاحة أكتر') : '<div class="empty-card"><b>مفيش طلبات دلوقتي</b><small>الجديد هيظهر هنا.</small></div>'}</section>`}` : ''}
    <div class="filter-tabs" role="group" aria-label="تصفية الطلبات">
      ${[['active', 'شغالة'], ['done', 'خلصت'], ['all', 'الكل']].map(([value, label]) => `<button data-orders-filter="${value}" class="${state.ordersFilter === value ? 'active' : ''}" aria-pressed="${state.ordersFilter === value}">${label}</button>`).join('')}
    </div>
    <section>${sectionHead(state.user.role === 'captain' ? 'طلباتي' : 'سجل الطلبات')}
    ${!state.ordersLoaded ? skeletonCards(3, 'بنحمّل طلباتك') : mine.length ? mine.map((o) => orderCard(o)).join('') : `<div class="empty-card"><b>${state.ordersFilter === 'active' ? 'مفيش طلب شغال' : 'مفيش طلبات هنا'}</b>${state.user.role === 'customer' ? '<button class="btn" data-view="create">اطلب دلوقتي</button>' : ''}</div>`}
    ${state.ordersLoaded ? loadMoreButton('mine', state.myOrdersHasMore, 'عرض طلبات أقدم') : ''}</section>`;
}

function pointsView() {
  if (state.user?.role !== 'captain') return '<div class="empty-card"><b>دي صفحة الكباتن</b></div>';
  const p = state.points || {};
  const completed = state.myOrders.filter((o) => o.status === 'completed' && o.captain?.id === state.user.id);
  const gross = state.myOrdersSummary?.grossFare ?? completed.reduce((sum, o) => sum + Number(o.finalFare || 0), 0);
  const fees = state.myOrdersSummary?.platformFees ?? completed.reduce((sum, o) => sum + Number(o.platformFee || 0), 0);
  const completedCount = state.myOrdersSummary?.completedOrders ?? completed.length;
  return `<section class="page-title"><h1>أرباحي ونقاطي</h1></section>
    <section class="earnings-card"><small>صافي طلبات خلصت</small><b>${egp(gross - fees)}</b>
      <div><span>أجور ${egp(gross)}</span><span>رسوم منصة ${egp(fees)}</span><span>${completedCount} طلب</span></div></section>
    <section class="stat-grid">
      <div class="stat-card"><b>${p.freeRemaining ?? 0}/${p.freeTotal ?? 3}</b><small>تفاوض مجاني اليوم</small></div>
      <div class="stat-card"><b>${p.paidBalance ?? 0}</b><small>نقطة مدفوعة</small></div>
      <div class="stat-card"><b>${state.user.feeExemptOrders || 0}</b><small>طلب معفى من الرسوم</small></div>
    </section>
    <section class="form-card"><h2>زوّد نقاط التفاوض</h2>
      <p class="one-line">النقطة بـ${egp(p.extraPointPrice ?? state.config?.extraNegotiationPrice ?? 5)} وتديك محاولة تفاوض واحدة. النقاط المشتراة لا ترفع الثقة ولا الترتيب.</p>
      <form id="buy-points-form" class="inline-form"><div><label for="points-count">عدد النقاط</label>
      <input id="points-count" name="points" type="number" min="1" max="100" value="1" required inputmode="numeric"></div>
      <div><label for="points-transfer-reference">مرجع التحويل إن حوّلت</label>
      <input id="points-transfer-reference" name="paymentReference" maxlength="120" autocomplete="off" placeholder="رقم عملية التحويل"></div>
      <button class="btn amber">اشتري نقاط</button></form>
      <p class="one-line">طلب الشراء صالح 24 ساعة، والنقاط تُضاف بعد تأكيد الدفع فقط.</p>
    </section>
    <section class="form-card"><h2>رسوم المنصة</h2>
      ${(state.config?.feeTiers || []).map((t) => `<div class="fee-line"><span>أجرة ${t.minFare}–${t.maxFare ?? 'أكتر'} ج</span><b>${t.fee === 0 ? 'إعفاء' : egp(t.fee)}</b></div>`).join('')}
      <p class="one-line">الرسوم من أجرتك بس، وبعد ما الطلب يخلص.</p></section>`;
}
function rankingsView() {
  return `<section class="page-title"><h1>أفضل الكباتن</h1><p>الترتيب بثقة حقيقية: أهليته من 50 طلبًا فعّالًا موثقًا، وتكرار نفس العميل بوزن أقل. شراء النقاط لا يرفع الترتيب.</p></section>
    <section class="form-card">
    ${state.rankings.length ? state.rankings.slice(0, 100).map((c, i) => `<div class="rank-line">
      <span class="rank-num">${i + 1}</span><span class="avatar">${esc(c.name.trim().charAt(0))}</span>
      <div><b>${esc(c.name)}</b><small>${c.stats.completedOrders} طلب خلص · ${c.stats.averageRating} ★${c.trust ? ` · ${esc(c.trust.label)}` : ''}</small>
      ${(c.trust?.badges || []).slice(0, 3).map((b) => `<span class="trust-chip">${esc(b.label)}</span>`).join('')}</div>
      <b>${c.trust?.score ?? c.rankingScore}/100</b></div>`).join('')
    : '<div class="empty-card"><b>لا يوجد ترتيب بعد</b><small>يبدأ الترتيب بعد اكتمال أول مجموعة طلبات.</small></div>'}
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
        <input id="customer-address" name="address" maxlength="300" autocomplete="street-address" placeholder="الشارع والمنطقة وعلامة مميزة">`}
      <button class="btn wide">${state.pendingCreate ? 'حفظ وكمّل طلبك' : 'حفظ البيانات'}</button>
    </form>
  </section>`;
}
function captainDocumentFields() {
  const types = [['national_id', 'البطاقة الشخصية'], ['driving_license', 'رخصة القيادة'], ['vehicle_license', 'رخصة الوسيلة'], ['vehicle_photo', 'صورة الوسيلة']];
  const byType = {}; for (const doc of state.captainDocuments) if (doc.status !== 'superseded' && !byType[doc.documentType]) byType[doc.documentType] = doc;
  if (!state.captainDocumentUploadsEnabled) {
    return `<label for="document-reference">رقم مستند التحقق</label>
      <input id="document-reference" name="documentReference" required maxlength="120" value="${esc(state.user.verificationDocumentReference || '')}" placeholder="رقم البطاقة أو الرخصة">
      <p class="one-line">اكتب رقم المستند دلوقتي، والإدارة هتراجع بياناتك قبل اعتماد الحساب.</p>`;
  }
  return `<span class="field-label">مستندات التحقق</span>
    <div class="document-grid">${types.map(([value, label]) => {
      const doc = byType[value];
      return `<div class="document-upload"><label><span><b>${label}</b><small>${doc ? `مرفوع · ${documentStatusLabel(doc.status)}${doc.expiresAt ? ` · ينتهي ${esc(String(doc.expiresAt).slice(0, 10))}` : ''}${doc.reviewNote ? ` · ${esc(doc.reviewNote)}` : ''}` : 'صورة واضحة JPG أو PNG أو WebP لا تقل عن 300×200'}</small></span>
        <input type="file" name="document_${value}" accept="image/jpeg,image/png,image/webp" ${doc?.status === 'approved' ? '' : 'required'}></label>
        ${doc ? `<button type="button" class="btn danger small-btn" data-action="delete-captain-document" data-id="${esc(doc.id)}">حذف الصورة</button>` : ''}</div>`;
    }).join('')}</div>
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
  return ({ pending: 'قيد المراجعة', approved: 'مقبول', rejected: 'مرفوض', superseded: 'مستبدل', expired: 'منتهي الصلاحية' }[status] || 'قيد المراجعة');
}
function captainDocumentTypeLabel(type) {
  return ({ national_id: 'البطاقة الشخصية', driving_license: 'رخصة القيادة', vehicle_license: 'رخصة الوسيلة', vehicle_photo: 'صورة الوسيلة' }[type] || 'مستند تحقق');
}
function complaintStatusLabel(status) {
  return ({ open: 'مفتوحة', reviewing: 'قيد المراجعة', proven: 'مثبتة', rejected: 'مرفوضة', resolved: 'اتحلت' }[status] || status || 'مفتوحة');
}
function complaintSlaLabel(complaint) {
  if (!complaint?.slaDueAt) return '';
  const due = new Date(complaint.slaDueAt).toLocaleString('ar-EG');
  const stateLabel = ({ on_time: 'داخل مهلة الرد', due_soon: 'قربت مهلة الرد', overdue: 'عدّت مهلة الرد', closed: 'مقفولة' }[complaint.slaState] || 'مهلة الرد');
  return `${stateLabel} · آخر موعد مستهدف ${due}`;
}
function consentCard() {
  const consent = state.user?.consent;
  if (!consent?.needsConsent) return '';
  const docs = (consent.missing || []).map((key) => {
    const [label, view] = legalDocumentMeta[key] || [key, 'privacy'];
    return `<button type="button" class="btn light small-btn" data-view="${view}">${label}</button>`;
  }).join('');
  return `<section class="notice-card" aria-label="موافقة على النسخة الحالية"><b>في تحديث للبنود محتاج موافقتك</b>
    <p>راجع النسخة الحالية، وبعدين أكّد الموافقة عشان نكمل استخدام حسابك بصورة صحيحة.</p>
    <div class="actions wrap-actions">${docs}<button type="button" class="btn" data-action="accept-consent">راجعت وموافق</button></div></section>`;
}
function myComplaintsCard() {
  if (!['customer','captain'].includes(state.user?.role)) return '';
  return `<section class="form-card"><h2>شكاواي</h2>
    <p class="one-line">هدفنا نرد أو نحسم الشكوى خلال ${state.config?.complaintSlaHours || 72} ساعة من فتحها. الشكوى وحدها لا تخفض الثقة قبل مراجعة الإدارة وإثباتها.</p>
    ${state.myComplaints.length ? state.myComplaints.map((c) => `<div class="admin-line"><span><b>${esc(c.category || 'شكوى')} · ${esc(complaintStatusLabel(c.status))}</b><small>${esc(c.details || '')}</small><small>${esc(complaintSlaLabel(c))}${c.firstResponseAt ? ` · أول رد ${esc(new Date(c.firstResponseAt).toLocaleString('ar-EG'))}` : ''}</small>${c.resolution_note ? `<small>قرار الإدارة: ${esc(c.resolution_note)}</small>` : ''}</span></div>`).join('') : '<p class="one-line">مفيش شكاوى مفتوحة أو سابقة من حسابك.</p>'}
  </section>`;
}
function privacyControlsCard() {
  if (!['customer','captain'].includes(state.user?.role)) return '';
  return `<section class="form-card"><h2>بياناتي والخصوصية</h2>
    <p class="one-line">نزّل نسخة JSON من بيانات حسابك وطلباتك وشكاواك وعناوينك المحفوظة. صور مستندات الكابتن نفسها لا تدخل في ملف التنزيل، وتظهر بياناتها الوصفية فقط.</p>
    <button type="button" class="btn light wide" data-action="export-my-data">تنزيل بياناتي</button>
    <details class="more-details danger-zone"><summary>حذف الحساب</summary>
      <p class="one-line">الحذف لا يتم أثناء طلب نشط أو نزاع مفتوح. هنحذف جلسات الدخول والعناوين والركاب المحفوظين وصور المستندات والإشعارات، ونخفي بيانات هويتك من الحساب. قد تبقى سجلات الطلبات والمال والتدقيق اللازمة قانونًا ولحماية حقوق أطراف الطلب ومنع الاحتيال.</p>
      <form id="delete-account-form">
        <label for="delete-account-confirmation">اكتب «حذف حسابي» للتأكيد</label>
        <input id="delete-account-confirmation" name="confirmation" required autocomplete="off" placeholder="حذف حسابي">
        <button class="btn danger wide">حذف حسابي نهائيًا</button>
      </form>
    </details>
  </section>`;
}

function roleSwitcherCard() {
  const granted = state.user?.grantedRoles || [];
  if (!state.user?.multiRoleEnabled || granted.length < 2) return '';
  return `<section class="form-card role-switcher" aria-label="تبديل وضع الحساب">
    <div class="completion-head"><div><h2>وضع الحساب</h2><p>أنت دلوقتي في وضع <b>${ROLE_LABELS[state.user.role] || state.user.role}</b>. بدّل من نفس حسابك من غير تسجيل خروج.</p></div>
    <span class="badge">${ROLE_LABELS[state.user.role] || state.user.role}</span></div>
    <div class="role-switch-grid" role="group" aria-label="اختر الوضع">
      ${granted.map((role) => `<button type="button" class="role-switch-btn ${state.user.role === role ? 'active' : ''}" data-action="switch-role" data-role="${role}" aria-pressed="${state.user.role === role}" ${state.user.role === role ? 'disabled' : ''}><b>${ROLE_LABELS[role] || role}</b><small>${state.user.role === role ? 'الوضع الحالي' : 'بدّل لهذا الوضع'}</small></button>`).join('')}
    </div>
  </section>`;
}
function subviewHead(title) {
  return `<section class="page-title subview-head"><button type="button" class="ghost small-btn" data-view="profile">رجوع لحسابي</button><h1>${title}</h1></section>`;
}
function savedAddressesCard() { return `<section class="form-card"><h2>عناوين محفوظة</h2>
      ${state.savedAddresses.length ? state.savedAddresses.map((address) => `<div class="admin-line saved-address-line"><span><b>${esc(address.label)}${address.isDefault ? ' · الأساسي' : ''}</b><small>${esc(addressKindLabel(address.kind))} · ${esc(address.address)}${address.lat !== null && address.lat !== undefined ? ` · دبوس ${address.pinConfirmed ? 'مؤكد' : 'غير مؤكد'}` : ''}${address.notes ? ` · ${esc(address.notes)}` : ''}</small></span><span class="actions">${address.isDefault ? '' : `<button class="btn light small-btn" data-action="default-address" data-id="${esc(address.id)}">اجعله أساسيًا</button>`}<button class="btn danger small-btn" data-action="delete-address" data-id="${esc(address.id)}">حذف</button></span></div>`).join('') : '<p class="one-line">احفظ البيت أو الشغل عشان تختاره بسرعة في أي طلب.</p>'}
      <details class="more-details"><summary>إضافة عنوان محفوظ</summary><form id="saved-address-form">
        <div class="two-cols"><div><label>اسم العنوان<input name="label" required maxlength="60" placeholder="البيت"></label></div>
        <div><label>النوع<select name="kind"><option value="home">البيت</option><option value="work">الشغل</option><option value="other">عنوان آخر</option></select></label></div></div>
        <label>العنوان كاملًا<input name="address" required maxlength="300" autocomplete="street-address" placeholder="الشارع والمنطقة وعلامة مميزة"></label>
        <label>ملحوظة للكابتن <small>(اختياري)</small><input name="notes" maxlength="200" placeholder="الدور أو علامة قريبة"></label>
        <input type="hidden" name="lat" value="${esc(state.addressPin?.lat ?? '')}"><input type="hidden" name="lng" value="${esc(state.addressPin?.lng ?? '')}">
        <button type="button" class="ghost wide" data-action="geo-address">${icon('pin')} استخدم موقعي الحالي للدبوس</button>
        ${geoStatusHtml('address')}
        ${state.addressPin ? `<label class="pin-confirm check-row"><input type="checkbox" name="pinConfirmed" value="true"><span><b>أكّد دبوس العنوان</b><small>${Number(state.addressPin.lat).toFixed(5)}, ${Number(state.addressPin.lng).toFixed(5)}${state.addressPin.accuracy ? ` · دقة الموقع حوالي ${Math.round(Number(state.addressPin.accuracy))} متر` : ''}. راجع العنوان المكتوب قبل التأكيد.</small></span></label>` : '<p class="one-line">تقدر تحفظ العنوان من غير دبوس وتكتبه يدويًا في كل طلب.</p>'}
        <label class="check-row"><input type="checkbox" name="isDefault" value="true"> اجعله العنوان الأساسي</label>
        <button class="btn light wide">احفظ العنوان</button></form></details></section>`; }
function savedPassengersCard() { return `<section class="form-card"><h2>ركاب محفوظين</h2>
      ${state.savedPassengers.length ? state.savedPassengers.map((passenger) => `<div class="admin-line"><span><b>${esc(passenger.name)}</b> · ${esc(passengerRelationshipLabel(passenger.relationship)||'راكب')} · ${esc(passengerGenderLabel(passenger.gender))}${passenger.phone?` · ${esc(passenger.phone)}`:''}</span><button class="btn danger small-btn" data-action="delete-passenger" data-id="${esc(passenger.id)}">حذف</button></div>`).join('') : '<p class="one-line">احفظ ابنك أو قريبك عشان تختاره بسرعة في وصلني.</p>'}
      <details class="more-details"><summary>إضافة راكب محفوظ</summary><form id="saved-passenger-form">
        <label>الاسم<input name="name" required maxlength="80"></label>
        <div class="two-cols"><div><label>صلة القرابة<select name="relationship">${passengerPresets.map(([value,label])=>`<option value="${value}">${label}</option>`).join('')}</select></label></div>
        <div><label>النوع<select name="gender" required><option value="">اختر</option><option value="male">راجل</option><option value="female">ست</option></select></label></div></div>
        <label>رقم الهاتف <small>(اختياري)</small><input name="phone" inputmode="tel" maxlength="20"></label>
        <button class="btn light wide">احفظ الراكب</button></form></details></section>`; }
function notificationsCard() { return `<section class="form-card"><div class="section-head"><h2>الإشعارات ${state.unreadNotifications ? `(${state.unreadNotifications} جديدة)` : ''}</h2>
      ${state.unreadNotifications ? '<button class="btn light small-btn" data-action="read-all-notifications">علّم الكل كمقروء</button>' : ''}</div>
      ${state.notifications.length ? state.notifications.slice(0, 20).map((n) => `<button class="notice-line ${n.is_read ? '' : 'unread'}" data-action="read-notification" data-id="${esc(n.id)}"><b>${esc(n.title)}</b><small>${esc(n.body)}</small><small>${esc(elapsed(n.created_at))}${n.is_read ? '' : ' · جديد'}</small></button>`).join('') : '<p class="one-line">مفيش إشعارات لسه.</p>'}
    </section>`; }
function notificationsView() { if (!state.user) return authView(); return subviewHead('الإشعارات') + notificationsCard(); }
function profileDataView() {
  if (!state.user) return authView();
  return subviewHead(state.user.role === 'captain' ? 'بياناتي والتحقق' : 'بياناتي')
    + (state.user.role === 'customer' ? customerProfileCard() : state.user.role === 'captain' ? captainProfileCard() : '')
    + (state.user.authProvider !== 'google' ? `<section class="form-card"><h2>تسجيل أسرع</h2>${googleButton('ربط حساب Google')}</section>` : '');
}
function profileAddressesView() { if (!state.user) return authView(); return subviewHead('عناويني') + savedAddressesCard(); }
function profilePassengersView() { if (!state.user) return authView(); return subviewHead('الركاب المحفوظين') + savedPassengersCard(); }
function myComplaintsView() { if (!state.user) return authView(); return subviewHead('شكاواي') + myComplaintsCard(); }
function myTrustView() {
  if (!state.user) return authView();
  return subviewHead('ثقتي') + activityRankCard(state.user) + `<section class="form-card"><h2>ثقتي</h2>${trustSummary(state.user, 'نقاط الثقة')}<p class="one-line">بتزيد بطلبات حقيقية مكتملة وتقييم كويس والتزام بالوقت وقلة الإلغاء. شراء نقاط التفاوض لا يرفعها.</p></section>`
    + `<section class="menu-card">${menuRow('trust', 'shield', 'الثقة والترتيب', 'إزاي بتتحسب والشكاوى')}${menuRow('rankings', 'star', 'أفضل الكباتن', 'حسب الأداء')}</section>`;
}
function referralView() {
  if (!state.user) return authView();
  return subviewHead('كود الدعوة') + `<section class="form-card"><h2>ادعُ كابتن</h2>
    <div class="copy-line"><span>كود دعوتك <b>${esc(state.user.referralCode || '')}</b></span><button class="ghost" data-action="copy-referral">انسخ</button></div>
    <p class="one-line">بعد تحققه وأول طلب يخلصه، كل واحد فيكم ياخد إعفاء رسوم 15 طلب. الإعفاء للرسوم فقط ولا يُصرف نقدًا.</p></section>`;
}
function helpPoliciesView() {
  if (!state.user) return authView();
  return subviewHead('المساعدة والسياسات') + `<section class="menu-card">
    ${menuRow('support', 'bell', 'خدمة العملاء', 'محادثة مباشرة مع فريقنا')}
    ${menuRow('privacy', 'shield', 'سياسة الخصوصية')}
    ${menuRow('customerTerms', 'orders', 'بنود العملاء')}
    ${menuRow('captainGuide', 'box', 'دليل الكباتن')}
    ${menuRow('trust', 'shield', 'الثقة والترتيب', 'إزاي بتتحسب والشكاوى')}
    ${menuRow('privacyData', 'user', 'بياناتي وحذف الحساب', 'التنزيل وخطوات الحذف')}
  </section>` + installCard();
}
function privacyDataView() { if (!state.user) return authView(); return subviewHead('بياناتي والخصوصية') + privacyControlsCard(); }

function couponRewardLabel(type, amount) {
  if (type === 'fee_exempt_orders') return `${amount} طلب معفى من رسوم المنصة`;
  if (type === 'negotiation_points') return `${amount} نقطة تفاوض`;
  return `رصيد أجرة ${egp(amount)} من المنصة`;
}
function couponsView() {
  if (!state.user) return authView();
  const c = state.myCoupons || { fareCreditBalance: state.user.fareCreditBalance || 0, feeExemptOrders: state.user.feeExemptOrders || 0, redemptions: [] };
  return subviewHead('الكوبونات') + `<section class="form-card"><h2>عندك كوبون؟</h2>
    <p class="one-line">رصيد الأجرة الحالي <b>${egp(c.fareCreditBalance)}</b> · طلبات معفاة من الرسوم <b>${c.feeExemptOrders || 0}</b>. رصيد الأجرة تتحمله المنصة ولا ينقص أجرة الكابتن.</p>
    <form id="redeem-coupon-form" class="inline-form"><div><label for="coupon-code">كود الكوبون</label>
      <input id="coupon-code" name="code" required maxlength="40" autocomplete="off" placeholder="مثال: WELCOME50"></div>
      <button class="btn">فعّل الكوبون</button></form>
    <h3>كوبونات فعّلتها</h3>
    ${(c.redemptions || []).length ? c.redemptions.map((r) => `<div class="admin-line"><span><b>${esc(r.title)}</b> · ${esc(r.code)}<small>${esc(couponRewardLabel(r.rewardType, r.amount))} · ${esc(new Date(r.createdAt).toLocaleString('ar-EG'))}</small></span></div>`).join('') : '<p class="one-line">لسه مفيش كوبونات مفعّلة.</p>'}
  </section>`;
}
function adminCouponsCard(d, canManage) {
  if (!canManage) return '';
  const audience = { customer:'عملاء', captain:'كباتن', both:'الكل' };
  return `<section class="form-card" id="admin-coupons"><h2>الكوبونات</h2>
    <p class="one-line">إنشاء الكوبونات وتعديلها للمدير والمطور فقط. رصيد الأجرة تتحمله المنصة ولا ينقص أجرة الكابتن.</p>
    ${(d.coupons || []).map((c) => `<div class="admin-line"><span><b>${esc(c.title)}</b> · ${esc(c.code)}<small>${esc(audience[c.audience] || c.audience)} · ${esc(couponRewardLabel(c.rewardType, c.amount))} · استُخدم ${c.redemptionCount}${c.maxRedemptions ? `/${c.maxRedemptions}` : ''} · ${c.active ? 'شغال' : 'متوقف'}${c.expiresAt ? ` · ينتهي ${esc(new Date(c.expiresAt).toLocaleString('ar-EG'))}` : ''}</small></span>
      <span class="actions"><button type="button" class="btn light small-btn" data-action="admin-toggle-coupon" data-id="${esc(c.id)}" data-active="${c.active ? '0' : '1'}">${c.active ? 'إيقاف' : 'تشغيل'}</button>
      <button type="button" class="btn danger small-btn" data-action="admin-delete-coupon" data-id="${esc(c.id)}">حذف</button></span>
      <details class="more-details"><summary>تعديل الكوبون</summary>
        <form class="coupon-edit-form admin-form" data-id="${esc(c.id)}">
          <div><label>الكود<input name="code" required maxlength="40" value="${esc(c.code)}"></label></div>
          <div><label>العنوان<input name="title" required maxlength="120" value="${esc(c.title)}"></label></div>
          <div><label>لمن؟<select name="audience">${[['customer','عملاء'],['captain','كباتن'],['both','الكل']].map(([v,l]) => `<option value="${v}" ${c.audience===v?'selected':''}>${l}</option>`).join('')}</select></label></div>
          <div><label>المكافأة<select name="rewardType">${[['fare_credit','رصيد أجرة'],['fee_exempt_orders','طلبات معفاة من الرسوم'],['negotiation_points','نقاط تفاوض']].map(([v,l]) => `<option value="${v}" ${c.rewardType===v?'selected':''}>${l}</option>`).join('')}</select></label></div>
          <div><label>القيمة<input name="amount" type="number" min="0.01" step="0.01" required value="${esc(c.amount)}"></label></div>
          <div><label>أقصى استخدام<input name="maxRedemptions" type="number" min="1" value="${esc(c.maxRedemptions ?? '')}" placeholder="فاضي = بلا حد"></label></div>
          <div><label>لكل حساب<input name="perUserLimit" type="number" min="1" max="100" required value="${esc(c.perUserLimit)}"></label></div>
          <div><label>يبدأ<input name="startsAt" type="datetime-local" value="${esc(c.startsAt ? c.startsAt.slice(0,16) : '')}"></label></div>
          <div><label>ينتهي<input name="expiresAt" type="datetime-local" value="${esc(c.expiresAt ? c.expiresAt.slice(0,16) : '')}"></label></div>
          <label class="check-row"><input type="checkbox" name="active" value="true" ${c.active ? 'checked' : ''}> شغال</label>
          <button class="btn">حفظ التعديل</button>
        </form></details></div>`).join('') || '<p class="one-line">مفيش كوبونات لسه.</p>'}
    <details class="more-details"><summary>إنشاء كوبون جديد</summary>
      <form id="coupon-create-form" class="admin-form">
        <div><label>الكود<input name="code" required maxlength="40" placeholder="WELCOME50"></label></div>
        <div><label>العنوان<input name="title" required maxlength="120" placeholder="هدية أول طلب"></label></div>
        <div><label>لمن؟<select name="audience"><option value="customer">عملاء</option><option value="captain">كباتن</option><option value="both">الكل</option></select></label></div>
        <div><label>المكافأة<select name="rewardType"><option value="fare_credit">رصيد أجرة</option><option value="fee_exempt_orders">طلبات معفاة من الرسوم</option><option value="negotiation_points">نقاط تفاوض</option></select></label></div>
        <div><label>القيمة<input name="amount" type="number" min="0.01" step="0.01" required placeholder="50"></label></div>
        <div><label>أقصى استخدام<input name="maxRedemptions" type="number" min="1" placeholder="فاضي = بلا حد"></label></div>
        <div><label>لكل حساب<input name="perUserLimit" type="number" min="1" max="100" value="1" required></label></div>
        <div><label>يبدأ<input name="startsAt" type="datetime-local"></label></div>
        <div><label>ينتهي<input name="expiresAt" type="datetime-local"></label></div>
        <label class="check-row"><input type="checkbox" name="active" value="true" checked> شغال</label>
        <button class="btn">إنشاء الكوبون</button>
      </form></details>
  </section>`;
}
function profileGroup(title, rows) { return `<section class="menu-card profile-group"><h2>${title}</h2>${rows}</section>`; }
function profileView() {
  if (!state.user) return authView();
  const roleLabel = ROLE_LABELS[state.user.role] || state.user.role;
  const incomplete = state.user.role === 'customer' ? profileIncomplete() : state.user.role === 'captain' ? captainProfileIncomplete() : false;
  const downloadRow = ['customer','captain'].includes(state.user.role)
    ? `<button class="menu-row" data-action="export-my-data">${icon('box')}<span><b>تنزيل بياناتي</b><small>نسخة من بيانات حسابك</small></span>${icon('chevron')}</button>` : '';
  let groups = '';
  if (state.user.role === 'captain') {
    groups = `<section class="menu-card profile-group">
      ${menuRow('profileData', 'user', 'بياناتي والتحقق', verificationLabel(state.user.verificationStatus))}
      ${menuRow('referral', 'star', 'كود الدعوة', 'إعفاء رسوم 15 طلبًا لكل واحد')}
      ${menuRow('coupons', 'star', 'الكوبونات', state.myCoupons?.fareCreditBalance ? `رصيد أجرة ${egp(state.myCoupons.fareCreditBalance)}` : 'فعّل كود هدية')}
      ${menuRow('points', 'wallet', 'أرباحي ونقاطي', `${state.points?.freeRemaining ?? 0} تفاوض مجاني اليوم`)}
      ${menuRow('notifications', 'bell', 'الإشعارات', state.unreadNotifications ? `${state.unreadNotifications} جديدة` : '')}
      ${menuRow('support', 'bell', 'خدمة العملاء', 'محادثة مباشرة مع فريقنا')}
      ${menuRow('sessions', 'shield', 'جلسات الدخول', 'الأجهزة المسجلة دخولك')}
      ${menuRow('myComplaints', 'orders', 'شكاواي')}
      ${menuRow('myTrust', 'shield', 'الثقة')}
      ${menuRow('helpPolicies', 'shield', 'المساعدة والسياسات')}
      ${downloadRow}
    </section>`;
  } else if (state.user.role === 'customer') {
    groups = profileGroup('الحساب',
        menuRow('profileData', 'user', 'بياناتي', incomplete ? 'لسه ناقص بيانات' : 'الاسم والهاتف والنوع')
        + menuRow('profileAddresses', 'pin', 'عناويني', state.savedAddresses.length ? `${state.savedAddresses.length} عنوان محفوظ` : 'احفظ البيت أو الشغل')
        + menuRow('profilePassengers', 'user', 'الركاب المحفوظين', state.savedPassengers.length ? `${state.savedPassengers.length} راكب محفوظ` : 'لطلبات وصلني'))
      + profileGroup('النشاط والدعم',
        menuRow('support', 'bell', 'خدمة العملاء', 'محادثة مباشرة مع فريقنا')
        + menuRow('notifications', 'bell', 'الإشعارات', state.unreadNotifications ? `${state.unreadNotifications} جديدة` : '')
        + menuRow('sessions', 'shield', 'جلسات الدخول', 'الأجهزة المسجلة دخولك')
        + menuRow('myComplaints', 'orders', 'شكاواي')
        + menuRow('myTrust', 'shield', 'الثقة')
        + menuRow('coupons', 'star', 'الكوبونات', state.myCoupons?.fareCreditBalance ? `رصيد أجرة ${egp(state.myCoupons.fareCreditBalance)}` : 'فعّل كود هدية'))
      + profileGroup('المساعدة والسياسات', menuRow('helpPolicies', 'shield', 'المساعدة والسياسات', 'الخصوصية والبنود ودليل الكباتن'))
      + `<section class="menu-card profile-group">${downloadRow}</section>`;
  } else {
    groups = `<section class="menu-card profile-group">
      ${PRIVILEGED_ROLES.includes(state.user.role) ? menuRow('admin', 'shield', ROLE_LABELS[state.user.role], state.user.role === 'support' ? 'شكاوى ونزاعات' : state.user.role === 'developer' ? 'تقارير وتدقيق وحالة الخدمات' : 'تحقق وشكاوى ورسوم') : ''}
      ${menuRow('support', 'bell', 'شات خدمة العملاء', 'صندوق محادثات العملاء والكباتن')}
      ${menuRow('sessions', 'shield', 'جلسات الدخول', 'الأجهزة المسجلة دخولك')}
      ${menuRow('notifications', 'bell', 'الإشعارات', state.unreadNotifications ? `${state.unreadNotifications} جديدة` : '')}
      ${menuRow('helpPolicies', 'shield', 'المساعدة والسياسات')}
    </section>`;
  }
  return `<section class="profile-head"><span class="avatar large">${esc(state.user.name.trim().charAt(0))}</span>
      <div><h1>${esc(state.user.name)}</h1><p>${roleLabel}${state.user.phone ? ` · ${esc(state.user.phone)}` : state.user.email ? ` · ${esc(state.user.email)}` : ''}</p>
      <small>${state.user.stats?.ratingsCount ? `${state.user.stats.averageRating} ★ · ${state.user.stats.ratingsCount} تقييم` : 'لسه مفيش تقييمات'}</small></div></section>
    ${roleSwitcherCard()}${['customer','captain'].includes(state.user.role) ? activityRankCard(state.user, true) : ''}
    ${incomplete ? `<section class="notice-card"><b>لسه ناقص بيانات</b><p>كمّل بياناتك عشان تقدر تستخدم الحساب بالكامل.</p><button class="btn wide" data-view="profileData">كمّل بياناتي</button></section>` : ''}
    ${consentCard()}
    ${state.user.orderSuspension ? `<section class="notice-card"><b>موقوف عن استقبال الطلبات</b><p>${esc(state.user.orderSuspension.reason || '')} حتى ${esc(new Date(state.user.orderSuspension.until).toLocaleString('ar-EG'))}.</p></section>` : ''}
    ${groups}
    <button class="btn danger wide" data-action="logout">تسجيل الخروج</button>`;
}
/* ===== Sessions, support chat and privileged power UI =====
   Public copy stays plain Arabic; capability keys and ids only appear
   inside the staff area where they are the working vocabulary. */
function formatDateTime(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('ar-EG', { dateStyle: 'medium', timeStyle: 'short' });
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
const SUPPORT_DEFAULT_CAPABILITIES = ['users.ban', 'orders.manage', 'fees.adjust', 'support.contact', 'support.escalate'];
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
const POWER_SECTIONS = [
  ['overview', 'نظرة عامة'],
  ['users', 'المستخدمون'],
  ['orders', 'إجراءات الطلبات'],
  ['capabilities', 'الصلاحيات'],
  ['accounting', 'المحاسبة'],
  ['support', 'شات الدعم'],
  ['exemptions', 'رسوم الكابتن'],
];
function canPowerSection(section) {
  if (!state.user) return false;
  const caps = userCapabilities();
  if (!caps.length) {
    // Legacy accounts without a capability list keep their role scope.
    if (['admin', 'developer'].includes(state.user.role)) return true;
    if (state.user.role === 'support') return ['overview', 'users', 'orders', 'support', 'exemptions'].includes(section);
    return false;
  }
  if (caps.some((c) => ['*', 'all', 'admin', 'developer', 'power', 'power.all', 'admin.all'].includes(c.toLowerCase()))) return true;
  if (caps.map((c) => c.toLowerCase()).includes('support')) return ['overview', 'users', 'orders', 'support', 'exemptions'].includes(section);
  const patterns = {
    overview: ['overview', 'dashboard', 'power', 'complaint', 'verification', 'audit', 'orders.manage', 'fees.adjust', 'users.ban', 'support.contact', 'support.escalate'],
    users: ['user', 'ban', 'mode', 'account', 'support.contact'],
    orders: ['order', 'fees.adjust', 'support.escalate'],
    capabilities: ['capabilit', 'permission', 'grant'],
    accounting: ['accounting', 'ledger', 'finance'],
    support: ['support', 'thread', 'ticket', 'chat'],
    exemptions: ['exemption', 'fee', 'waive'],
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
  if (['home', 'orders', 'points', 'profile'].includes(view) && !state.ordersLoaded && !state.ordersLoading) {
    loadOrders().then(() => render(false)).catch(() => {});
  }
  if (view === 'admin' && PRIVILEGED_ROLES.includes(state.user.role)) {
    const dashSection = { overview: 'overview', users: 'users', orders: 'orders',
      accounting: 'orders', exemptions: 'orders' }[effectivePowerSection()];
    if (dashSection && !state.adminLoadedSections.includes(dashSection) && !state.ordersLoading) {
      loadOrders().then(() => render(false)).catch(() => {});
    }
  }
  if (view === 'sessions' && state.sessions === null) loadSessions().catch(() => {});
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
    if (!state.powerLoadedSections.includes(section)) loadPowerOverview({ section }).catch(() => {});
    if (['accounting', 'exemptions'].includes(section) && state.powerAccounting === null) loadPowerAccounting().catch(() => {});
    if (section === 'support' && state.supportThreads === null) loadSupportThreads().catch(() => {});
  }
}

/* ----- Login sessions ----- */
async function loadSessions() {
  state.sessionsLoading = true; state.sessionsError = '';
  if (state.view === 'sessions') render(false);
  try {
    const data = await api('/api/me/sessions');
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
  safeStorageSet(SUPPORT_NEW_DRAFT_KEY, JSON.stringify({ userId: state.user?.id || '', ...draft }));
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
// ---- Page-scoped polling: one scheduler, no overlap, hidden = stopped ----
// Support chat pages poll every 8s; home/orders every 20s; admin every
// 30s; profile/notifications every 45s (account/notifications only);
// create/auth/legal/static pages do not poll at all. The next tick is
// scheduled only after the previous one finishes, so slow networks can
// never stack overlapping polls, and hiding the tab cancels the timer.
let pollTimer = null;
let pollInFlight = false;
function pollPlan() {
  if (!state.user || document.hidden) return null;
  const inSupport = state.view === 'support'
    || (state.view === 'admin' && effectivePowerSection() === 'support');
  if (inSupport) return { delay: 8000, run: () => pollSupport() };
  if (['home', 'orders'].includes(state.view)) return { delay: 20000, run: pollOrders };
  if (state.view === 'admin') return { delay: 30000, run: pollOrders };
  if (['profile', 'notifications', 'points'].includes(state.view)) return { delay: 45000, run: pollAccount };
  return null;
}
function schedulePolling(delayOverride) {
  clearTimeout(pollTimer); pollTimer = null;
  const plan = pollPlan();
  if (!plan) return;
  pollTimer = setTimeout(async () => {
    pollTimer = null;
    if (pollInFlight || document.hidden) { schedulePolling(); return; }
    pollInFlight = true;
    try { await plan.run(); } catch { /* keep current screen */ }
    pollInFlight = false;
    schedulePolling();
  }, delayOverride ?? plan.delay);
}
async function pollOrders() {
  await loadMe({ retries: 1 });
  await loadOrders();
  const editing = document.activeElement?.matches?.('input,textarea,select');
  if (!editing) render(false);
}
async function pollAccount() {
  await loadMe({ retries: 1 });
  const editing = document.activeElement?.matches?.('input,textarea,select');
  if (!editing) render(false);
}
let supportThreadsInFlight = null;
let supportThreadInFlight = null;
async function loadSupportThreads({ silent = false, renderAfter = true } = {}) {
  if (supportThreadsInFlight) return supportThreadsInFlight;
  supportThreadsInFlight = loadSupportThreadsOnce({ silent, renderAfter })
    .finally(() => { supportThreadsInFlight = null; });
  return supportThreadsInFlight;
}
async function loadSupportThreadsOnce({ silent = false, renderAfter = true } = {}) {
  if (!silent) { state.supportLoading = true; if (renderAfter && ['support', 'admin'].includes(state.view)) render(false); }
  try {
    const data = await api('/api/support/threads?limit=50');
    const mergedThreads = mergeFirstPage(state.supportThreads, normalizeSupportThreads(data), 50,
      state.supportCursor, state.supportHasMore, data.pagination,
      { preserveLoadedPages: silent && (state.supportPagesLoaded || 1) > 1 });
    if (!silent) state.supportPagesLoaded = 1;
    state.supportThreads = mergedThreads.rows;
    state.supportCursor = mergedThreads.cursor;
    state.supportHasMore = mergedThreads.hasMore;
    state.supportError = '';
  } catch (error) {
    if (!silent || state.supportThreads === null) state.supportError = friendlyErrorMessage(error, 'تعذر تحميل المحادثات. جرّب تاني.');
    if (state.supportThreads === null) state.supportThreads = [];
  } finally {
    state.supportLoading = false;
    if (renderAfter && ['support', 'admin'].includes(state.view)) render(false);
  }
  return state.supportThreads;
}
async function openSupportThread(id, { silent = false, renderAfter = true } = {}) {
  if (supportThreadInFlight?.id === id) return supportThreadInFlight.promise;
  const promise = openSupportThreadOnce(id, { silent, renderAfter })
    .finally(() => { if (supportThreadInFlight?.id === id) supportThreadInFlight = null; });
  supportThreadInFlight = { id, promise };
  return promise;
}
async function openSupportThreadOnce(id, { silent = false, renderAfter = true } = {}) {
  if (!silent) { state.supportLoading = true; if (renderAfter) render(false); }
  try {
    // Silent poll of the open thread fetches only messages after the last
    // one we hold; a fresh open loads the latest page.
    const sameThread = state.supportThread?.id === id;
    if (!sameThread) {
      state.supportMessages = []; state.supportMessagesCursor = null;
      state.supportOlderCursor = null; state.supportHasOlder = false;
      state.supportOlderPagesLoaded = 0;
    }
    const incremental = silent && sameThread && state.supportMessagesCursor;
    const data = await api(`/api/support/threads/${encodeURIComponent(id)}${incremental ? `?after=${encodeURIComponent(state.supportMessagesCursor)}` : ''}`);
    state.supportThread = data.thread || data;
    const incoming = asArray(data.messages || state.supportThread?.messages);
    // Losing support.notes purges already-loaded internal notes at once.
    const held = data.messagesPagination?.canViewInternalNotes === false
      ? state.supportMessages.filter((m) => !m.internal) : state.supportMessages;
    const byTimeThenId = (a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || ''))
      || String(a.id).localeCompare(String(b.id));
    if (incremental) {
      const seen = new Set(held.map((m) => m.id));
      state.supportMessages = [...held, ...incoming.filter((m) => !seen.has(m.id))].sort(byTimeThenId);
    } else if (sameThread && (state.supportOlderPagesLoaded || 0) > 0) {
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
    if (data.messagesPagination?.latestCursor) state.supportMessagesCursor = data.messagesPagination.latestCursor;
    state.supportCannedReplies = asArray(data.cannedReplies || data.canned || []);
    state.supportError = '';
    const readKey = `${id}:${state.supportMessages.length}`;
    if (state.supportLastReadKey !== readKey) {
      state.supportLastReadKey = readKey;
      api(`/api/support/threads/${encodeURIComponent(id)}/read`, { method: 'POST', body: {} }).catch(() => {});
    }
  } catch (error) {
    if (!silent) state.supportError = friendlyErrorMessage(error, 'تعذر فتح المحادثة. جرّب تاني.');
  } finally {
    state.supportLoading = false;
    if (renderAfter && ['support', 'admin'].includes(state.view)) render(false);
  }
}
let supportPollInFlight = false;
async function pollSupport() {
  if (!state.user || document.hidden || supportPollInFlight) return;
  supportPollInFlight = true;
  try { await pollSupportOnce(); } finally { supportPollInFlight = false; }
}
async function pollSupportOnce() {
  const inSupport = state.view === 'support' || (state.view === 'admin' && effectivePowerSection() === 'support');
  if (!inSupport) return;
  const editing = document.activeElement?.matches?.('input,textarea,select');
  if (state.supportPendingRender && !editing) { state.supportPendingRender = false; render(false); return; }
  const before = JSON.stringify([state.supportThreads, state.supportThread, state.supportMessages]);
  if (state.supportThread?.id && inSupport) {
    await openSupportThread(state.supportThread.id, { silent: true, renderAfter: false });
  } else {
    await loadSupportThreads({ silent: true, renderAfter: false });
  }
  const after = JSON.stringify([state.supportThreads, state.supportThread, state.supportMessages]);
  if (before !== after) {
    if (editing) state.supportPendingRender = true;
    else render(false);
  }
}
function filteredSupportThreads() {
  // Search/status filtering is a staff tool; a customer/captain always
  // sees their own conversations unfiltered, even if a staff filter value
  // survived a role switch in state.
  const staff = isSupportStaff();
  const query = staff ? state.supportQuery.trim().toLowerCase() : '';
  return asArray(state.supportThreads).filter((thread) => {
    if (staff && state.supportStatusFilter !== 'all' && thread.status !== state.supportStatusFilter) return false;
    if (!query) return true;
    return [thread.subject, supportRequesterName(thread), thread.category, thread.orderId, thread.lastMessage, thread.preview]
      .some((value) => String(value || '').toLowerCase().includes(query));
  });
}
function supportThreadListHtml() {
  const staff = isSupportStaff();
  const threads = filteredSupportThreads();
  if (!threads.length) {
    return `<div class="empty-card"><b>${state.supportThreads?.length ? 'مفيش محادثات مطابقة' : staff ? 'مفيش محادثات لسه' : 'لسه مفيش محادثات سابقة'}</b><small>${staff ? 'محادثات العملاء والكباتن هتظهر هنا أول ما توصل.' : 'رسالتك هتظهر هنا بعد ما تبعتها، وردنا هيكون في نفس المحادثة.'}</small></div>`;
  }
  return `<div class="support-thread-list${staff ? '' : ' compact'}">${threads.map((thread) => `<button type="button" class="support-thread-row" data-action="open-support-thread" data-id="${esc(thread.id)}">
    <span class="support-thread-main"><b>${esc(thread.subject || 'محادثة دعم')}</b>
    ${staff ? `<small>${[supportRequesterName(thread), SUPPORT_CATEGORY_LABELS[thread.category] || thread.category, thread.orderId ? `طلب ${thread.orderId}` : '', supportAssigneeName(thread) ? `مع ${supportAssigneeName(thread)}` : '' ].filter(Boolean).map(esc).join(' · ')}</small>` : ''}
    <small class="support-preview">${esc(thread.lastMessage || thread.preview || thread.body || '')}</small></span>
    <span class="support-thread-side"><span class="badge ${['resolved','closed'].includes(thread.status) ? '' : 'warn'}">${esc(supportThreadStatus(thread))}</span>
    <small>${esc(formatDateTime(thread.updatedAt || thread.lastMessageAt || thread.createdAt))}</small>
    ${thread.unreadCount || thread.unread ? `<span class="unread-pill">${esc(thread.unreadCount || thread.unread)} جديد</span>` : ''}</span>
  </button>`).join('')}</div>`;
}
function supportInboxHtml(embedded = false) {
  const staff = isSupportStaff();
  // Staff keep search + small horizontally scrollable status chips (no
  // giant native select). Customers/captains get no search and no status
  // filter at all: just their previous conversations, compact.
  const filters = staff ? `<div class="support-filters">
      <label class="sr-only" for="support-search">ابحث في المحادثات</label>
      <input id="support-search" type="search" placeholder="ابحث بعنوان أو اسم…" value="${esc(state.supportQuery)}" autocomplete="off">
      <div class="support-status-chips" role="group" aria-label="فلترة بحالة المحادثة">
        <button type="button" class="support-chip${state.supportStatusFilter === 'all' ? ' active' : ''}" data-action="support-status-chip" data-status="all" aria-pressed="${state.supportStatusFilter === 'all'}">الكل</button>
        ${Object.entries(SUPPORT_STATUS_LABELS).map(([value, label]) => `<button type="button" class="support-chip${state.supportStatusFilter === value ? ' active' : ''}" data-action="support-status-chip" data-status="${value}" aria-pressed="${state.supportStatusFilter === value}">${label}</button>`).join('')}
      </div>
    </div>` : '';
  return `<section class="form-card support-inbox">
    ${embedded ? '' : `<div class="section-head"><h2>${staff ? 'صندوق المحادثات' : 'محادثاتك السابقة'}</h2><button type="button" class="btn light small-btn" data-action="support-refresh">تحديث</button></div>`}
    ${state.supportError ? `<div class="notice-card compact" role="alert"><b>ما قدرناش نحدّث المحادثات</b><p>${esc(state.supportError)}</p><button type="button" class="btn light small-btn" data-action="support-refresh">حاول تاني</button></div>` : ''}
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
      <div class="support-quick-chips" role="group" aria-label="مشكلات شائعة">
        ${SUPPORT_QUICK_PROBLEMS.map(([label, quickCategory, text]) => `<button type="button" class="support-chip${category === quickCategory && draft.body === text && text ? ' active' : ''}" data-action="support-quick" data-category="${quickCategory}" data-text="${esc(text)}" aria-pressed="${category === quickCategory && draft.body === text && Boolean(text)}">${label}</button>`).join('')}
      </div>
      <label for="support-new-body">اكتب مشكلتك</label>
      <textarea id="support-new-body" name="body" required maxlength="4000" rows="4" placeholder="مثال: الكابتن اتأخر ومش عارف أوصل له">${esc(draft.body)}</textarea>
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
        <small>مسودتك بتتحفظ على جهازك لحد ما تبعت.</small>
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
  const thread = state.supportThread;
  const staff = isSupportStaff();
  const staffUsers = powerUsers().filter((user) => PRIVILEGED_ROLES.includes(user.role) || asArray(user.grantedRoles).some((role) => PRIVILEGED_ROLES.includes(role)));
  const closed = ['resolved', 'closed'].includes(thread.status);
  return `<section class="page-title subview-head">
      <button type="button" class="ghost small-btn" data-action="support-back">رجوع للمحادثات</button>
      <h1>${esc(thread.subject || 'محادثة دعم')}</h1>
      <p>${[supportRequesterName(thread), SUPPORT_CATEGORY_LABELS[thread.category] || thread.category, thread.orderId ? `طلب ${thread.orderId}` : '', supportAssigneeName(thread) ? `مع ${supportAssigneeName(thread)}` : ''].filter(Boolean).map(esc).join(' · ')}</p>
      <span class="badge ${closed ? '' : 'warn'}">${esc(supportThreadStatus(thread))}</span>
    </section>
    ${state.supportError ? `<div class="notice-card compact" role="alert"><p>${esc(state.supportError)}</p></div>` : ''}
    ${staff ? `<section class="form-card support-staff-tools"><div class="section-head"><h2>إدارة المحادثة</h2>
      <button type="button" class="btn light small-btn" data-action="support-claim">استلم المحادثة</button></div>
      <details class="more-details"><summary>تحويل أو تغيير الحالة</summary>
        <form id="support-transfer-form" class="power-form">
          <div><label for="support-assignee">حوّل لموظف</label>
          ${staffUsers.length ? `<select id="support-assignee" name="assigneeId" required><option value="">اختر موظفًا</option>${staffUsers.map((user) => `<option value="${esc(user.id)}">${esc(user.name)} · ${esc(ROLE_LABELS[user.role] || user.role)}</option>`).join('')}</select>`
            : '<input id="support-assignee" name="assigneeId" required placeholder="رقم حساب الموظف">'}</div>
          <button class="btn light">حوّل المحادثة</button>
        </form>
        <form id="support-status-form" class="power-form">
          <div><label for="support-status">حالة المحادثة</label>
          <select id="support-status" name="status">${Object.entries(SUPPORT_STATUS_LABELS).map(([value, label]) => `<option value="${value}" ${thread.status === value ? 'selected' : ''}>${label}</option>`).join('')}</select></div>
          <button class="btn light">حفظ الحالة</button>
        </form>
      </details></section>` : ''}
    <section class="support-messages" aria-live="polite">
      ${loadMoreButton('support-older', state.supportHasOlder, 'عرض رسائل أقدم')}
      ${state.supportMessages.length ? state.supportMessages.map(supportMessageHtml).join('') : '<div class="empty-card"><b>لسه مفيش رسائل</b><small>أول رسالة هتظهر هنا.</small></div>'}
    </section>
    <section class="form-card support-composer">
      ${staff && state.supportCannedReplies.length ? `<div class="canned-replies" aria-label="ردود جاهزة"><small>ردود جاهزة</small><div>${state.supportCannedReplies.map((reply, index) => `<button type="button" class="ghost small-btn" data-action="support-canned" data-index="${index}">${esc(typeof reply === 'string' ? reply.slice(0, 42) : (reply.title || reply.label || cannedReplyText(reply).slice(0, 42)))}</button>`).join('')}</div></div>` : ''}
      <form id="support-message-form">
        <label for="support-message-body">${staff ? 'ردك' : 'رسالتك لخدمة العملاء'}</label>
        ${closed ? `<div class="notice-card compact" role="status"><p>${staff ? 'المحادثة مغلقة. أعد فتحها من إدارة المحادثة قبل الرد، أو احفظ ملاحظة داخلية للفريق.' : 'المحادثة مغلقة. افتح محادثة جديدة لو محتاج مساعدة تانية.'}</p></div>` : ''}
        <textarea id="support-message-body" name="body" required maxlength="4000" placeholder="${state.supportInternal ? 'اكتب ملاحظة للفريق بس…' : 'اكتب رسالتك…'}" ${closed && !staff ? 'disabled' : ''}>${esc(state.supportDraft)}</textarea>
        <small>حتى 4000 حرف.</small>
        ${staff ? `<label class="check-row internal-toggle"><input type="checkbox" id="support-internal" name="internal" value="true" ${state.supportInternal ? 'checked' : ''}> ملاحظة داخلية للفريق بس، مش هتوصل للعميل</label>` : ''}
        <button class="btn wide">${state.supportInternal && staff ? 'احفظ الملاحظة الداخلية' : 'ابعت الرسالة'}</button>
      </form>
    </section>`;
}
function supportView() {
  if (!state.user) return authView();
  if (state.supportThread?.id) return supportThreadHtml();
  if (isSupportStaff()) {
    return subviewHead('خدمة العملاء')
      + '<p class="one-line support-intro">المحادثات المسندة ليك واللي لسه من غير مسؤول، وبتتحدث لوحدها.</p>'
      + supportInboxHtml();
  }
  // Customer/captain: message box first, previous conversations below.
  return subviewHead('خدمة العملاء')
    + supportNewThreadHtml()
    + supportInboxHtml();
}

/* ----- Privileged power area ----- */
async function loadPowerOverview({ silent = false, section = null } = {}) {
  if (!silent) { state.powerLoading = true; if (state.view === 'admin') render(false); }
  const wanted = section || (state.view === 'admin' ? effectivePowerSection() : 'users');
  try {
    const data = await api(`/api/admin/power/overview?section=${encodeURIComponent(wanted)}&usersLimit=50`);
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
async function loadPowerAccounting({ silent = false } = {}) {
  if (!silent) { state.powerLoading = true; if (state.view === 'admin') render(false); }
  try {
    state.powerAccounting = await api(`/api/admin/power/accounting${state.accountingUserId ? `?userId=${encodeURIComponent(state.accountingUserId)}` : ''}`);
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
  ['support.threads.view', 'عرض محادثات الدعم', 'شات الدعم'],
  ['support.threads.reply', 'الرد على العملاء والكباتن', 'شات الدعم'],
  ['support.threads.internal_notes', 'كتابة ملاحظات داخلية', 'شات الدعم'],
  ['support.threads.assign', 'استلام وتحويل المحادثات', 'شات الدعم'],
  ['support.threads.status', 'تغيير حالة المحادثة', 'شات الدعم'],
  ['support.contact', 'التواصل الاستباقي مع العملاء والكباتن', 'شات الدعم'],
  ['support.escalate', 'تصعيد الطلبات والمحادثات', 'شات الدعم'],
  ['orders.manage', 'إدارة الطلبات: إلغاء وإعادة إسناد وتصعيد', 'الطلبات'],
  ['fees.adjust', 'تخفيض رسوم طلب حتى 50٪ بملاحظة للمدير', 'إعفاءات الرسوم'],
  ['users.view', 'عرض المستخدمين', 'المستخدمون'],
  ['users.mode', 'تبديل أوضاع المستخدمين', 'المستخدمون'],
  ['users.ban', 'حظر وإغلاق الحسابات', 'المستخدمون'],
  ['users.sessions.revoke', 'إنهاء جلسات المستخدمين', 'المستخدمون'],
  ['users.profile.force', 'طلب استكمال البيانات', 'المستخدمون'],
  ['capabilities.manage', 'إدارة الصلاحيات', 'الصلاحيات'],
  ['accounting.view', 'عرض المحاسبة', 'المحاسبة'],
  ['accounting.adjust', 'تسجيل تسويات مالية', 'المحاسبة'],
  ['accounting.export', 'تصدير المحاسبة', 'المحاسبة'],
  ['fees.exemptions.manage', 'إدارة إعفاءات الرسوم', 'إعفاءات الرسوم'],
  ['fees.orders.adjust', 'تعديل رسوم طلب', 'إعفاءات الرسوم'],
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
function grantedCapabilities(subjectType, subjectId) {
  const overview = powerOverviewData();
  const toSet = (value) => Array.isArray(value) ? new Set(value.filter((c) => typeof c === 'string'))
    : value && typeof value === 'object' ? new Set(Object.entries(value).filter(([, v]) => v).map(([k]) => k)) : null;
  const grantRows = asArray(overview.grants || overview.capabilityGrants || state.powerOverview?.grants || state.powerOverview?.capabilityGrants);
  if (grantRows.length) {
    const rows = grantRows.filter((row) => row.subjectType === subjectType && String(row.subjectId) === String(subjectId));
    if (rows.length) return new Set(rows.map((row) => row.capability).filter(Boolean));
  }
  if (subjectType === 'role') {
    const sources = [overview.roleCapabilities, overview.capabilitiesByRole, overview.roles, state.powerOverview?.roleCapabilities];
    for (const source of sources) {
      const set = toSet(source?.[subjectId]);
      if (set) return set;
    }
    return null;
  }
  const user = powerUsers().find((item) => String(item.id) === String(subjectId));
  if (Array.isArray(user?.capabilities)) return new Set(user.capabilities);
  const sources = [overview.userCapabilities, overview.capabilitiesByUser, state.powerOverview?.userCapabilities];
  for (const source of sources) {
    const set = toSet(source?.[subjectId]);
    if (set) return set;
  }
  if (String(subjectId) === String(state.user?.id) && userCapabilities().length) return new Set(userCapabilities());
  return null;
}
function powerSummaryCards(summary) {
  const labels = {
    users: 'كل المستخدمين', customers: 'عملاء', captains: 'كباتن', orders: 'طلبات', completedOrders: 'طلبات خلصت',
    openThreads: 'محادثات مفتوحة', supportThreads: 'محادثات دعم', openComplaints: 'شكاوى مفتوحة',
    platformFees: 'رسوم محصلة', fees: 'رسوم', totalFees: 'إجمالي الرسوم', refunds: 'استردادات',
    exemptions: 'إعفاءات نشطة', activeExemptions: 'إعفاءات نشطة', adjustments: 'تسويات', balance: 'الرصيد',
    revenue: 'الإيراد', pendingCaptains: 'تحقق مستني', bannedUsers: 'حسابات محظورة', activeSessions: 'جلسات نشطة',
    exemptionsGranted: 'إعفاءات ممنوحة', exemptionsRevoked: 'إعفاءات ملغاة', adjustmentsTotal: 'إجمالي التسويات',
    feeAdjustments: 'تعديلات رسوم', openSupportThreads: 'محادثات دعم مفتوحة', supportOpen: 'دعم مفتوح',
  };
  const entries = Object.entries(summary || {}).filter(([, value]) => ['number', 'string'].includes(typeof value)).slice(0, 12);
  if (!entries.length) return '';
  return `<section class="stat-grid power-stats">${entries.map(([key, value]) => `<div class="stat-card"><b>${esc(/fee|revenue|balance|refund|amount/i.test(key) && Number.isFinite(Number(value)) ? egp(value) : value)}</b><small>${esc(labels[key] || key)}</small></div>`).join('')}</section>`;
}
function powerOverviewHtml() {
  const overview = powerOverviewData();
  const summary = overview.stats || overview.summary || overview.counts || overview.totals || state.admin?.stats || {};
  const activity = asArray(overview.audit || overview.activity || overview.recentActivity).slice(0, 12);
  return `${powerSummaryCards(summary) || '<div class="empty-card"><b>لسه بنجمع الصورة العامة</b><small>الأرقام هتظهر هنا أول ما توصل.</small></div>'}
    <section class="form-card"><h2>أقسام الإدارة</h2><div class="power-quick-links">
      ${POWER_SECTIONS.filter(([key]) => key !== 'overview' && canPowerSection(key)).map(([key, label]) => `<button type="button" class="btn light" data-action="power-section" data-section="${key}">${label}</button>`).join('')}
    </div></section>
    ${activity.length ? `<section class="form-card"><h2>آخر إجراءات</h2>${activity.map((row) => `<div class="admin-line"><span><b>${esc(row.action || row.title || 'إجراء')}</b><small>${esc([row.entity, row.actorName, formatDateTime(row.createdAt || row.created_at)].filter(Boolean).join(' · '))}</small></span></div>`).join('')}</section>` : ''}
    ${state.admin ? `<details class="more-details power-legacy"><summary>التشغيل والمراجعة اليومية</summary>${legacyAdminView()}</details>` : ''}`;
}
function powerUserStatusLabel(user) {
  return ({ active: 'نشط', suspended: 'موقوف', banned: 'محظور', closed: 'مغلق', disabled: 'معطل' }[user.status] || user.status || 'نشط');
}
function filteredPowerUsers() {
  const query = state.powerUserQuery.trim().toLowerCase();
  return powerUsers().filter((user) => !query || [user.name, user.phone, user.email, user.id, user.role, user.status]
    .some((value) => String(value || '').toLowerCase().includes(query)));
}
function powerUsersListHtml() {
  const users = filteredPowerUsers();
  if (!users.length) return '<div class="empty-card"><b>مفيش مستخدمين مطابقين</b><small>جرّب اسم أو رقم هاتف تاني.</small></div>';
  return `<div class="power-user-list">${users.slice(0, 100).map((user) => `<article class="power-user-row ${String(state.powerSelectedUserId) === String(user.id) ? 'selected' : ''}">
    <span class="avatar">${esc(String(user.name || '؟').trim().charAt(0))}</span>
    <span class="power-user-main"><b>${esc(user.name || 'من غير اسم')}</b>
    <small>${esc([ROLE_LABELS[user.role] || user.role, powerUserStatusLabel(user), user.phone, user.email].filter(Boolean).join(' · '))}</small>
    ${asArray(user.capabilities).length ? `<small>${user.capabilities.length} صلاحية خاصة</small>` : ''}</span>
    <span class="power-user-actions">
      ${String(user.id) !== String(state.user?.id) && hasAnyCapability(['support.contact']) ? `<button type="button" class="btn small-btn" data-action="power-contact-user" data-id="${esc(user.id)}">تواصل</button>` : ''}
      <button type="button" class="btn light small-btn" data-action="power-select-user" data-id="${esc(user.id)}">${String(state.powerSelectedUserId) === String(user.id) ? 'مفتوح' : 'إدارة'}</button>
      ${captainFeeButtonsHtml(user)}
    </span>
  </article>`).join('')}</div>`;
}
function powerSelectedUserHtml() {
  const user = powerUsers().find((item) => String(item.id) === String(state.powerSelectedUserId));
  if (!user) return '';
  const granted = asArray(user.grantedRoles).length ? user.grantedRoles : [user.role];
  return `<section class="form-card power-user-panel">
    <div class="section-head"><div><h2>${esc(user.name || 'مستخدم')}</h2><p class="one-line">${esc([ROLE_LABELS[user.role] || user.role, powerUserStatusLabel(user), user.phone, user.email].filter(Boolean).join(' · '))}</p></div>
    ${String(user.id) === String(state.user.id) ? '<span class="badge warn">ده حسابك</span>' : ''}</div>
    ${captainFeeButtonsHtml(user)}
    ${String(user.id) !== String(state.user.id) && hasAnyCapability(['support.contact']) ? `<details class="more-details" open><summary>تواصل مع ${esc(user.name || 'المستخدم')}</summary>
      <form id="power-contact-form" class="power-form" data-user="${esc(user.id)}">
        <label for="power-contact-subject">عنوان الرسالة</label>
        <input id="power-contact-subject" name="subject" required maxlength="140" placeholder="مثال: متابعة بخصوص طلبك">
        <label for="power-contact-body">الرسالة</label>
        <textarea id="power-contact-body" name="body" required maxlength="4000" placeholder="اكتب رسالة واضحة هتوصل للمستخدم في شات خدمة العملاء"></textarea><small>حتى 4000 حرف.</small>
        <label for="power-contact-order">طلب مرتبط <small>(اختياري)</small></label>
        <input id="power-contact-order" name="orderId" list="power-contact-order-ids" placeholder="رقم الطلب إن وجد">
        <datalist id="power-contact-order-ids">${powerOrders().slice(0, 100).map((order) => `<option value="${esc(order.id)}">${esc(order.details || '')}</option>`).join('')}</datalist>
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
      ${Object.entries(user.grantedRoleExpiries || {}).length ? `<small>منح مؤقت حالي: ${Object.entries(user.grantedRoleExpiries).map(([role, at]) => `${esc(ROLE_LABELS[role] || role)} حتى ${esc(formatDateTime(at))}`).join(' · ')}</small>` : ''}</div>
      <button class="btn">حفظ الأوضاع</button>
    </form>` : ''}
    ${hasAnyCapability(['users.ban', 'users.sessions.revoke', 'users.profile.force']) ? `<details class="more-details"><summary>حظر أو إغلاق أو جلسات</summary>
      <form id="power-user-action-form" class="power-form" data-user="${esc(user.id)}">
        <div class="two-cols">
          <div><label for="power-user-action">الإجراء</label>
          <select id="power-user-action" name="action">
            <option value="ban">حظر الحساب</option>
            <option value="close">إغلاق الحساب</option>
            <option value="reactivate">إعادة تفعيل</option>
            <option value="revoke_sessions">إنهاء كل الجلسات</option>
            <option value="force_profile">طلب استكمال البيانات</option>
          </select></div>
          <div><label for="power-ban-duration">المدة للحظر أو الإغلاق</label>
          <select id="power-ban-duration" name="duration">
            <option value="1">ساعة</option>
            <option value="24" selected>يوم</option>
            <option value="168">أسبوع</option>
            <option value="720">شهر</option>
            <option value="permanent">دائم</option>
          </select></div>
        </div>
        <label for="power-action-reason">السبب</label>
        <input id="power-action-reason" name="reason" maxlength="300" placeholder="سبب واضح يظهر في السجل">
        <button class="btn danger">تنفيذ الإجراء</button>
      </form>
    </details>` : ''}
  </section>`;
}
function powerUsersHtml() {
  return `<section class="form-card">
    <div class="section-head"><h2>المستخدمون</h2><span class="badge">${powerUsers().length} حساب</span></div>
    <label class="sr-only" for="power-user-search">ابحث عن مستخدم</label>
    <input id="power-user-search" type="search" placeholder="ابحث بالاسم أو الهاتف أو البريد…" value="${esc(state.powerUserQuery)}" autocomplete="off">
    <div id="power-users-list">${state.powerLoading && !powerUsers().length ? skeletonCards(3, 'بنحمّل المستخدمين') : powerUsersListHtml() + loadMoreButton('power-users', Boolean(state.powerOverview?.pagination?.users?.hasMore), 'عرض مستخدمين أكتر')}</div>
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
  'documents.view': 'يفتح صور مستندات الكباتن.',
  'documents.review': 'يقبل أو يرفض مستندات الكباتن.',
  'orders.view': 'يشوف تفاصيل كل الطلبات.',
  'orders.view_limited': 'يشوف بيانات الطلب الأساسية بس.',
  'orders.manage': 'يلغي طلب أو يغيّر الكابتن أو يصعّد المشكلة.',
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
  'accounting.adjust': 'يسجل تسوية أو عكسًا ماليًا موثقًا.',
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
  'rank.view': 'يشوف مستويات نشاط العملاء والكباتن.',
  'notifications.send': 'يبعت إشعارات للناس.',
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
const SUPPORT_CAPABILITY_DEFAULTS = ['dashboard.view','users.view_limited','users.ban','orders.view_limited','orders.manage','complaints.view','complaints.manage','support.view','support.reply','support.assign','support.notes','support.manage','support.contact','support.escalate','fees.adjust','notifications.send','rank.view'];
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
  const users = powerUsers();
  if (state.powerSubjectType === 'user') {
    const user = users.find((item) => String(item.id) === String(state.powerSubjectId)) || null;
    return { type: 'user', id: user?.id || '', user, role: user?.role || '',
      name: user?.name || 'اختار حسابًا' };
  }
  const role = ['support','admin','developer'].includes(state.powerSubjectId) ? state.powerSubjectId : 'support';
  return { type: 'role', id: role, user: null, role, name: `كل ${ROLE_LABELS[role]}` };
}
function capabilityModel() {
  const subject = capabilitySubject();
  const catalog = powerCapabilityCatalog();
  const defaults = capabilityDefaultsForRole(subject.role, catalog);
  const directRows = subject.id ? activeCapabilityGrants(subject.type, subject.id) : [];
  const direct = new Map(directRows.map((row) => [row.capability, row]));
  const inheritedRows = subject.type === 'user' && subject.role
    ? activeCapabilityGrants('role', subject.role) : [];
  const inherited = new Set(inheritedRows.map((row) => row.capability));
  const supportSubject = subject.role === 'support';
  const rows = catalog.map((item) => {
    const forbidden = supportSubject && item.key.startsWith('coupons.');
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
  const query = state.powerCapabilityQuery.trim().toLowerCase();
  const visible = model.rows.filter((item) => {
    if (state.powerCapabilityFilter === 'on' && !item.desiredOn) return false;
    if (state.powerCapabilityFilter === 'off' && item.desiredOn) return false;
    return !query || [item.label, item.effect, item.group, item.key]
      .some((value) => String(value).toLowerCase().includes(query));
  });
  const groups = [...new Set(visible.map((item) => item.group))];
  const openGroup = groups.includes(state.powerCapabilityOpenGroup)
    ? state.powerCapabilityOpenGroup : groups[0] || '';
  return `<div class="capability-summary" role="status">
      <b>${model.onCount} صلاحية شغالة</b><span>من ${model.rows.length} · الأساسي مقفول لأنه جزء من الدور</span>
    </div>
    <div class="admin-chip-row" role="group" aria-label="تصفية الصلاحيات">
      ${[['all','الكل'],['on','شغالة'],['off','مقفولة']].map(([value,label]) => `<button type="button" class="admin-chip ${state.powerCapabilityFilter === value ? 'active' : ''}" data-action="capability-filter" data-filter="${value}" aria-pressed="${state.powerCapabilityFilter === value}">${label}</button>`).join('')}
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
          <label class="capability-switch" aria-label="${esc(item.label)}">
            <input type="checkbox" class="capability-toggle" data-capability="${esc(item.key)}"
              ${item.desiredOn ? 'checked' : ''} ${item.locked || state.powerCapabilitySaving || !model.subject.id ? 'disabled' : ''}>
            <span aria-hidden="true"></span>
          </label>
        </div>`).join('')}</div>
      </details>`;
    }).join('') : '<div class="empty-card"><b>مفيش صلاحيات مطابقة</b><small>غيّر البحث أو اختر «الكل».</small></div>'}`;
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
function powerCapabilitiesHtml() {
  const model = capabilityModel();
  const users = powerUsers();
  const query = state.powerCapabilitySubjectQuery.trim().toLowerCase();
  const shownUsers = users.filter((user) => !query
    || [user.name, user.phone, user.email, ROLE_LABELS[user.role] || user.role]
      .some((value) => String(value || '').toLowerCase().includes(query))).slice(0, 30);
  const expiry = new Date(Date.now() + state.powerCapabilityDurationDays * 24 * 60 * 60 * 1000);
  return `<section class="form-card capability-flow ${capabilityPendingCount() ? 'has-save-bar' : ''}">
    <div class="section-head"><div><h2>صلاحيات الفريق</h2>
    <p class="one-line">ثلاث خطوات: اختر مين، حدد المدة والسبب، شغّل أو اقفل. مفيش حاجة بتتغير قبل ما تدوس حفظ.</p></div></div>
    ${state.powerCapabilityMessage ? `<div class="notice-card compact" role="alert"><p>${esc(state.powerCapabilityMessage)}</p></div>` : ''}
    <section class="admin-step"><h3><span>1</span> الصلاحيات لمين؟</h3>
      <div class="admin-chip-row" role="group" aria-label="نوع الاختيار">
        <button type="button" class="admin-chip ${state.powerSubjectType === 'role' ? 'active' : ''}" data-action="capability-subject-type" data-type="role" aria-pressed="${state.powerSubjectType === 'role'}">دور كامل</button>
        <button type="button" class="admin-chip ${state.powerSubjectType === 'user' ? 'active' : ''}" data-action="capability-subject-type" data-type="user" aria-pressed="${state.powerSubjectType === 'user'}">حساب واحد</button>
      </div>
      ${state.powerSubjectType === 'role' ? `<div class="admin-choice-grid" role="group" aria-label="اختر الدور">
        ${['support','admin','developer'].map((role) => `<button type="button" class="admin-choice ${model.subject.id === role ? 'active' : ''}" data-action="capability-subject" data-id="${role}" aria-pressed="${model.subject.id === role}"><b>${ROLE_LABELS[role]}</b><small>${role === 'support' ? 'كل فريق خدمة العملاء' : role === 'admin' ? 'كل المديرين' : 'كل المطورين'}</small></button>`).join('')}
      </div>` : `<label class="sr-only" for="power-capability-subject-search">ابحث عن حساب</label>
        <input id="power-capability-subject-search" type="search" placeholder="ابحث بالاسم أو الهاتف…" value="${esc(state.powerCapabilitySubjectQuery)}" autocomplete="off">
        <div class="admin-account-list">${shownUsers.length ? shownUsers.map((user) => `<button type="button" class="admin-account-card ${String(model.subject.id) === String(user.id) ? 'active' : ''}" data-action="capability-subject" data-id="${esc(user.id)}" aria-pressed="${String(model.subject.id) === String(user.id)}">
          <span class="avatar">${esc(String(user.name || '؟').trim().charAt(0))}</span>
          <span><b>${esc(user.name || 'من غير اسم')}</b><small>${esc([ROLE_LABELS[user.role] || user.role, user.phone].filter(Boolean).join(' · '))}</small></span>
          <span class="badge">${String(model.subject.id) === String(user.id) ? 'مختار' : 'اختر'}</span>
        </button>`).join('') : '<div class="empty-card"><b>مفيش حساب مطابق</b><small>جرّب اسم أو رقم تاني.</small></div>'}</div>`}
      <p class="admin-selected-line">المختار: <b>${esc(model.subject.name)}</b>${model.subject.type === 'user' && !PRIVILEGED_ROLES.includes(model.subject.role) ? ' · الصلاحية هتشتغل لما الحساب يدخل بدور فريق' : ''}</p>
    </section>
    <section class="admin-step"><h3><span>2</span> المدة والسبب</h3>
      <p class="one-line">المدة للصلاحيات الإضافية الجديدة بس. سحب صلاحية بيحصل فور الحفظ.</p>
      <div class="admin-chip-row" role="group" aria-label="مدة الصلاحية">
        ${[[1,'يوم'],[7,'أسبوع'],[30,'شهر'],[90,'90 يوم']].map(([days,label]) => `<button type="button" class="admin-chip ${state.powerCapabilityDurationDays === days ? 'active' : ''}" data-action="capability-duration" data-days="${days}" aria-pressed="${state.powerCapabilityDurationDays === days}">${label}</button>`).join('')}
      </div>
      <p class="one-line">الصلاحية الجديدة تنتهي ${esc(formatDateTime(expiry.toISOString()))}.</p>
      <div class="admin-chip-row" aria-label="أسباب سريعة">
        ${['تغطية شغل مؤقتة','مساعدة في مشكلة محددة','تدريب ومتابعة','تصحيح صلاحية'].map((reason) => `<button type="button" class="admin-chip ${state.powerCapabilityReason === reason ? 'active' : ''}" data-action="capability-reason-chip" data-reason="${esc(reason)}">${reason}</button>`).join('')}
      </div>
      <label for="power-capability-reason">السبب باختصار</label>
      <input id="power-capability-reason" maxlength="300" value="${esc(state.powerCapabilityReason)}" placeholder="مثال: تغطية إجازة زميل">
    </section>
    <section class="admin-step"><h3><span>3</span> شغّل أو اقفل</h3>
      <label class="sr-only" for="power-capability-search">ابحث في الصلاحيات</label>
      <input id="power-capability-search" type="search" placeholder="ابحث بكلمة بسيطة: حظر، رسوم، كوبون…" value="${esc(state.powerCapabilityQuery)}" autocomplete="off">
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
  if (!reason) { toast('اكتب سبب تغيير الصلاحيات'); document.getElementById('power-capability-reason')?.focus(); return; }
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
function powerAccountingHtml() {
  const data = accountingData();
  const summary = data.summary || data.stats || data.totals || {};
  const entries = asArray(data.entries || data.ledger || data.transactions || data.adjustments).slice(0, 60);
  const users = powerUsers();
  return `${powerSummaryCards(summary)}
  <section class="form-card" id="accounting-statement">
    <div class="section-head"><h2>${state.accountingUserId ? 'كشف الحساب' : 'المحاسبة'}</h2>
    <span class="actions"><button type="button" class="btn light small-btn" data-action="accounting-refresh">تحديث</button>
    <button type="button" class="btn light small-btn" data-action="accounting-legacy-report">فحص القيود القديمة</button>
    <button type="button" class="btn small-btn" data-action="accounting-csv">تنزيل CSV كامل</button></span></div>
    ${state.accountingUserId ? `<div class="admin-result-preview"><b>${esc(data.statement?.user?.name || powerUsers().find((user) => String(user.id) === String(state.accountingUserId))?.name || 'كشف حساب')}</b>
      <p>الرصيد الحالي ${esc(egp(data.statement?.balance || 0))}. الإعفاءات والتعديلات والإلغاءات باينة كحركات منفصلة، ومفيش سجل مالي بيتمسح.</p>
      <button type="button" class="btn light small-btn" data-action="accounting-clear-user">شوف كل المحاسبة</button></div>` : ''}
    ${data.metadata ? `<p class="one-line">المعروض ${esc(data.metadata.rowCount)} حركة · ${data.metadata.isComplete ? 'القائمة كاملة' : 'في حركات أقدم؛ تنزيل CSV بيجمع كل الصفحات'}.</p>` : ''}
    ${state.powerLegacyReport ? `<div class="notice-card compact" role="status"><b>فحص قديم للقراءة فقط</b>
      <p>احتمال إعفاء مكرر: ${esc(state.powerLegacyReport.summary?.possibleDoubleOrdersExemptions || 0)} · قيود بلا حساب: ${esc(state.powerLegacyReport.summary?.orphanUserLedger || 0)} · قيود بلا طلب: ${esc(state.powerLegacyReport.summary?.orphanOrderLedger || 0)} · حساب لا يخص الطلب: ${esc(state.powerLegacyReport.summary?.unrelatedUserOrderLedger || 0)} · مشاكل عكس: ${esc(state.powerLegacyReport.summary?.reversalIssues || 0)}.</p>
      <p>ما اتعملش أي تسوية أو تعديل إنتاجي؛ أي إصلاح محتاج موافقة الإدارة الأول.</p></div>` : ''}
    ${state.powerLoading && state.powerAccounting === null ? '<p class="one-line" role="status">بنحمّل المحاسبة…</p>' : ''}
    ${entries.length ? `<div class="table-scroll"><table>
      <thead><tr><th>الوقت</th><th>النوع</th><th>الحساب / الطلب</th><th>المبلغ</th><th>السبب</th></tr></thead>
      <tbody>${entries.map((row) => `<tr>
        <td data-label="الوقت">${esc(formatDateTime(row.createdAt || row.created_at))}</td>
        <td data-label="النوع">${esc(row.type || row.kind || 'حركة')}</td>
        <td data-label="الحساب / الطلب">${esc([row.userName || row.userId || row.user_id, row.orderId || row.order_id ? `طلب ${row.orderId || row.order_id}` : ''].filter(Boolean).join(' · '))}</td>
        <td data-label="المبلغ">${row.amount !== undefined ? egp(row.amount) : '—'}</td>
        <td data-label="السبب">${esc(row.reason || row.reference || '')}</td>
      </tr>`).join('')}</tbody></table></div>`
      : '<p class="one-line">مفيش حركات محاسبية ظاهرة لسه.</p>'}
  </section>
  <section class="form-card"><h2>تسوية مالية يدوية</h2>
    <form id="accounting-adjustment-form" class="power-form">
      <div class="two-cols">
        <div><label for="accounting-user">الحساب</label>
        <select id="accounting-user" name="userId"><option value="">من غير حساب محدد</option>
        ${users.map((user) => `<option value="${esc(user.id)}">${esc(user.name)} · ${esc(ROLE_LABELS[user.role] || user.role)}</option>`).join('')}</select></div>
        <div><label for="accounting-order">رقم الطلب <small>(اختياري)</small></label>
        <input id="accounting-order" name="orderId" list="power-order-ids" placeholder="رقم الطلب">
        <datalist id="power-order-ids">${powerOrders().slice(0, 100).map((order) => `<option value="${esc(order.id)}">${esc(order.details || '')}</option>`).join('')}</datalist></div>
      </div>
      <div class="two-cols">
        <div><label for="accounting-type">نوع التسوية</label>
        <input id="accounting-type" name="type" required list="accounting-types" placeholder="اختر أو اكتب النوع">
        <datalist id="accounting-types"><option value="adjustment_credit">تسوية إضافة</option><option value="adjustment_debit">تسوية خصم</option><option value="fee_waiver">إعفاء رسوم</option><option value="fee_reduction">تخفيض رسوم</option><option value="fee_refund">رد رسوم</option><option value="fee_adjustment">تعديل رسوم</option><option value="reversal">عكس قيد أصلي</option></datalist></div>
        <div><label for="accounting-amount">المبلغ بالجنيه</label>
        <input id="accounting-amount" name="amount" type="number" min="0" step="0.01" placeholder="0"></div>
      </div>
      <label for="accounting-reverses-reference">مرجع القيد الأصلي <small>(للعكس فقط؛ القيمة والحساب والطلب بيتاخدوا منه)</small></label>
      <input id="accounting-reverses-reference" name="reversesReference" maxlength="300" placeholder="مرجع القيد المطلوب عكسه">
      <label for="accounting-reason">السبب</label>
      <input id="accounting-reason" name="reason" required maxlength="300" placeholder="سبب واضح للتسوية">
      <button class="btn">تسجيل التسوية</button>
    </form>
  </section>`;
}
function powerOrderActionsHtml() {
  const support = isSupportRole();
  const canManageOrders = hasAnyCapability(['orders.manage']);
  const canEscalate = canManageOrders || hasAnyCapability(['support.escalate']);
  const canRefundFee = canManageOrders || hasAnyCapability(['fees.adjust']);
  const actions = [
    ...(canManageOrders ? [['cancel', 'إلغاء الطلب'], ['reassign', 'إعادة إسناد لكابتن']] : []),
    ...(canEscalate ? [['escalate', 'تصعيد للمدير']] : []),
    ...(canRefundFee ? [['refund_fee', support ? 'تخفيض رسوم حتى 50٪' : 'تخفيض أو استرداد رسوم']] : []),
  ];
  if (!actions.length) return '<div class="empty-card"><b>إجراءات الطلبات مش متاحة للحساب ده</b><small>لو ده غلط، كلّم المدير.</small></div>';
  const selectedAction = actions.some(([value]) => value === state.powerOrderActionType)
    ? state.powerOrderActionType : actions[0][0];
  const captains = powerUsers().filter(isCaptainUser);
  return `<section class="form-card"><h2>إجراءات الطلبات</h2>
    <p class="one-line">${support ? 'خدمة العملاء تقدر تلغي أو تعيد إسناد أو تصعّد الطلب، وتخفض الرسوم بنسبة لحد 50٪ بس مع ملاحظة إلزامية للمدير.' : 'إلغاء أو إعادة إسناد أو تصعيد طلب، أو تخفيض رسومه.'}</p>
    <form id="power-order-action-form" class="power-form">
      <input type="hidden" name="action" value="${esc(selectedAction)}">
      <p class="field-label">عايز تعمل إيه في الطلب؟</p>
      <div class="admin-chip-row" role="group" aria-label="إجراء الطلب">
        ${actions.map(([value,label]) => `<button type="button" class="admin-chip ${selectedAction === value ? 'active' : ''}" data-action="power-order-action-type" data-type="${value}" aria-pressed="${selectedAction === value}">${label}</button>`).join('')}
      </div>
      <label for="power-order-action-order">رقم الطلب</label>
      <input id="power-order-action-order" name="orderId" required list="power-order-action-ids" placeholder="رقم الطلب">
      <datalist id="power-order-action-ids">${powerOrders().slice(0, 100).map((order) => `<option value="${esc(order.id)}">${esc(order.details || '')}</option>`).join('')}</datalist>
      ${selectedAction === 'reassign' ? `<label for="power-order-action-captain">الكابتن الجديد</label>
      <input id="power-order-action-captain" name="captainId" required list="power-captain-ids" placeholder="رقم حساب الكابتن">
      <datalist id="power-captain-ids">${captains.slice(0, 100).map((user) => `<option value="${esc(user.id)}">${esc(user.name || '')}</option>`).join('')}</datalist>` : '<input type="hidden" name="captainId" value="">'}
      ${selectedAction === 'refund_fee' ? `<label for="power-order-action-percent">نسبة تخفيض الرسوم ٪${support ? ' <small>(الحد الأقصى 50٪)</small>' : ''}</label>
      <input id="power-order-action-percent" name="percent" type="number" min="0" max="${support ? 50 : 100}" step="0.01" required placeholder="${support ? 'لحد 50' : 'مثال: 50'}">` : '<input type="hidden" name="percent" value="">'}
      <label for="power-order-action-reason">السبب</label>
      <input id="power-order-action-reason" name="reason" required maxlength="300" placeholder="سبب واضح يظهر في السجل">
      <label for="power-order-action-manager-note">ملاحظة للمدير${support && selectedAction === 'refund_fee' ? ' <small>(إلزامية عند تخفيض الرسوم)</small>' : ' <small>(اختيارية)</small>'}</label>
      <textarea id="power-order-action-manager-note" name="managerNote" maxlength="1000" placeholder="اشرح للمدير ليه الرسوم اتخفضت" ${support && selectedAction === 'refund_fee' ? 'required' : ''}></textarea>
      <button class="btn">تنفيذ إجراء الطلب</button>
    </form>
  </section>`;
}
const FEE_EXEMPTION_KIND_LABELS = { orders: 'عدد طلبات', time: 'مدة زمنية', percent: 'نسبة من الرسوم', fixed: 'مبلغ ثابت' };
const isCaptainUser = (user) => user?.role === 'captain' || asArray(user?.grantedRoles).includes('captain');
function captainFeeUsers() { return powerUsers().filter(isCaptainUser); }
function selectedCaptainFeeUser() {
  const captains = captainFeeUsers();
  return captains.find((user) => String(user.id) === String(state.powerSelectedUserId)) || captains[0] || null;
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
  if (!captain) return [];
  return powerOrders().filter((order) => String(order.captainId || order.captain_id || '') === String(captain.id))
    .slice(0, 30);
}
function orderFeeValue(order) {
  return Number(order?.platformFee ?? order?.platform_fee ?? order?.fee ?? 0);
}
function captainOrderFeePreview(order) {
  if (!order) return 'اختار طلبًا الأول.';
  const current = orderFeeValue(order);
  const value = Number(state.captainOrderFeeValue || 0);
  let next = current;
  if (state.captainOrderFeeMode === 'waive') next = 0;
  else if (state.captainOrderFeeMode === 'percent') next = Math.max(0, current - current * value / 100);
  else if (['reduce','refund'].includes(state.captainOrderFeeMode)) next = Math.max(0, current - value);
  else if (state.captainOrderFeeMode === 'fixed') next = Math.max(0, current - Math.min(current, value));
  return `رسوم المنصة على الطلب هتروح من ${egp(current)} إلى حوالي ${egp(Math.round(next * 100) / 100)}. أجرة الكابتن المتفق عليها مش هتتغير، والتعديل هيتسجل في كشف الحساب.`;
}
function powerExemptionsHtml() {
  const captains = captainFeeUsers();
  const captain = selectedCaptainFeeUser();
  const query = state.captainFeeQuery.trim().toLowerCase();
  const shownCaptains = captains.filter((user) => !query
    || [user.name, user.phone, user.email].some((value) => String(value || '').toLowerCase().includes(query))).slice(0, 30);
  const exemptions = captain ? powerFeeExemptions().map(normalizeFeeExemption)
    .filter((item) => String(item.userId) === String(captain.id)) : [];
  const activeExemptions = exemptions.filter((item) => feeExemptionStatus(item) === 'شغال');
  const canGrant = !isSupportRole() && hasAnyCapability(['fees.exempt']);
  const canAdjustOrder = hasAnyCapability(['fees.adjust']);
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
      <input id="captain-fee-search" type="search" placeholder="ابحث باسم الكابتن أو هاتفه…" value="${esc(state.captainFeeQuery)}" autocomplete="off">
      <div class="admin-account-list">${shownCaptains.length ? shownCaptains.map((user) => `<button type="button" class="admin-account-card ${captain && String(captain.id) === String(user.id) ? 'active' : ''}" data-action="captain-fee-select" data-id="${esc(user.id)}" aria-pressed="${Boolean(captain && String(captain.id) === String(user.id))}">
        <span class="avatar">${esc(String(user.name || '؟').trim().charAt(0))}</span>
        <span><b>${esc(user.name || 'كابتن')}</b><small>${esc([user.phone, user.feeExemptOrders ? `${user.feeExemptOrders} طلب معفي` : ''].filter(Boolean).join(' · '))}</small></span>
        <span class="badge">${captain && String(captain.id) === String(user.id) ? 'مختار' : 'اختر'}</span>
      </button>`).join('') : '<div class="empty-card"><b>مفيش كابتن مطابق</b><small>جرّب اسم أو رقم تاني، أو حمّل مستخدمين أكتر من قسم المستخدمين.</small></div>'}</div>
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
        ${valueChips.map((value) => `<button type="button" class="admin-chip ${Number(state.captainFeeValue) === value ? 'active' : ''}" data-action="captain-fee-value" data-value="${value}">${state.captainFeeKind === 'percent' ? `${value}٪` : state.captainFeeKind === 'fixed' ? egp(value) : `${value} طلب`}</button>`).join('')}
      </div>
      <label for="captain-fee-value">${state.captainFeeKind === 'orders' ? 'عدد الطلبات المعفاة' : state.captainFeeKind === 'percent' ? 'نسبة الخصم ٪' : 'مبلغ الخصم من كل طلب بالجنيه'}</label>
      <input id="captain-fee-value" type="number" min="0" step="${state.captainFeeKind === 'orders' ? '1' : '0.01'}" value="${esc(state.captainFeeValue)}">` : ''}
      <p class="field-label">المدة</p>
      <div class="admin-chip-row" role="group" aria-label="مدة الإعفاء">
        ${[[7,'أسبوع'],[30,'شهر'],[90,'90 يوم'],[0,'من غير انتهاء']].map(([days,label]) => `<button type="button" class="admin-chip ${state.captainFeeDurationDays === days ? 'active' : ''}" data-action="captain-fee-duration" data-days="${days}" aria-pressed="${state.captainFeeDurationDays === days}">${label}</button>`).join('')}
      </div>
      ${state.captainFeeKind === 'time' && state.captainFeeDurationDays === 0 ? '<p class="one-line">إعفاء المدة لازم له تاريخ انتهاء؛ اختر أسبوع أو شهر أو 90 يوم.</p>' : ''}
      <div class="admin-chip-row" aria-label="أسباب سريعة">
        ${['مكافأة','تعويض عن مشكلة','دعوة صاحب','بداية شغل'].map((reason) => `<button type="button" class="admin-chip ${state.captainFeeReason === reason ? 'active' : ''}" data-action="captain-fee-reason-chip" data-reason="${reason}">${reason}</button>`).join('')}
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
      ${orders.length ? `<div class="captain-order-list">${orders.map((order) => `<button type="button" class="admin-account-card ${selectedOrder && String(selectedOrder.id) === String(order.id) ? 'active' : ''}" data-action="captain-order-fee-select" data-id="${esc(order.id)}" aria-pressed="${Boolean(selectedOrder && String(selectedOrder.id) === String(order.id))}">
        <span><b>${esc(order.details || orderTypeLabel(order))}</b>
        <small>${esc([statusLabel(order), formatDateTime(order.createdAt || order.created_at), `أجرة ${egp(order.finalFare ?? order.final_fare ?? order.proposedFare ?? order.proposed_fare)}`, `رسوم ${egp(orderFeeValue(order))}`].filter(Boolean).join(' · '))}</small></span>
        <span class="badge">${selectedOrder && String(selectedOrder.id) === String(order.id) ? 'مختار' : 'اختر'}</span>
      </button>`).join('')}</div>` : '<div class="empty-card"><b>مفيش طلبات ظاهرة للكابتن ده</b><small>حمّل طلبات أقدم من قسم الطلبات أو اختر كابتن تاني.</small></div>'}
      <div class="admin-chip-row" role="group" aria-label="نوع تعديل رسوم الطلب">
        ${isSupportRole() ? `<button type="button" class="admin-chip active" aria-pressed="true">خصم نسبة لحد 50٪</button>`
          : [['percent','خصم نسبة'],['waive','إعفاء كامل'],['reduce','خصم مبلغ'],['refund','استرداد مبلغ'],['fixed','خصم ثابت']].map(([mode,label]) => `<button type="button" class="admin-chip ${state.captainOrderFeeMode === mode ? 'active' : ''}" data-action="captain-order-fee-mode" data-mode="${mode}" aria-pressed="${state.captainOrderFeeMode === mode}">${label}</button>`).join('')}
      </div>
      ${state.captainOrderFeeMode !== 'waive' ? `<div class="admin-chip-row" role="group" aria-label="قيمة سريعة">
        ${(state.captainOrderFeeMode === 'percent' ? [25,50,100].filter((value) => !isSupportRole() || value <= 50) : [5,10,15]).map((value) => `<button type="button" class="admin-chip ${Number(state.captainOrderFeeValue) === value ? 'active' : ''}" data-action="captain-order-fee-value" data-value="${value}">${state.captainOrderFeeMode === 'percent' ? `${value}٪` : egp(value)}</button>`).join('')}
      </div>
      <label for="captain-order-fee-value">${state.captainOrderFeeMode === 'percent' ? 'نسبة الخصم ٪' : 'المبلغ بالجنيه'}</label>
      <input id="captain-order-fee-value" type="number" min="0" max="${state.captainOrderFeeMode === 'percent' ? (isSupportRole() ? 50 : 100) : ''}" step="0.01" value="${esc(state.captainOrderFeeValue)}">` : ''}
      <label for="captain-order-fee-reason">سبب التعديل</label>
      <input id="captain-order-fee-reason" maxlength="300" value="${esc(state.captainOrderFeeReason)}" placeholder="مثال: تعويض عن تأخير خارج عن الكابتن">
      <label for="captain-order-fee-manager-note">ملاحظة للمدير${isSupportRole() ? ' (إلزامية)' : ' (اختيارية)'}</label>
      <textarea id="captain-order-fee-manager-note" maxlength="1000" placeholder="اشرح للمدير ليه الرسوم اتخفضت">${esc(state.captainOrderFeeManagerNote)}</textarea>
      <div class="admin-result-preview"><b>النتيجة قبل التنفيذ</b><p>${esc(captainOrderFeePreview(selectedOrder))}</p></div>
      ${state.captainOrderFeeConfirm ? `<div class="notice-card compact"><b>متأكد؟</b><p>${esc(captainOrderFeePreview(selectedOrder))}</p>
        <div class="captain-fee-actions"><button type="button" class="btn light" data-action="captain-order-fee-confirm-cancel">رجوع</button>
        <button type="button" class="btn" data-action="captain-order-fee-confirm">أيوه، عدّل الرسوم</button></div></div>`
        : '<button type="button" class="btn wide" data-action="captain-order-fee-review">راجع تعديل الرسوم</button>'}
      ` : '<p class="one-line">تعديل رسوم طلب معين مش متاح لصلاحيات حسابك.</p>'}
    </section>` : ''}
  </section>`;
}
async function refreshCaptainFeeData() {
  await loadPowerOverview({ silent: true, section: 'exemptions' }).catch(() => {});
  await loadOrders().catch(() => {});
  if (state.accountingUserId) await loadPowerAccounting({ silent: true }).catch(() => {});
}
async function executeCaptainFeeGrant() {
  const captain = selectedCaptainFeeUser();
  if (!captain) { toast('اختار الكابتن الأول'); return; }
  const value = Number(state.captainFeeValue || 0);
  const reason = state.captainFeeReason.trim();
  if (!reason) { toast('اكتب سبب الإعفاء'); document.getElementById('captain-fee-reason')?.focus(); return; }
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
  if (!reason) { toast('اكتب سبب إلغاء الإعفاء'); document.getElementById('captain-fee-cancel-reason')?.focus(); return; }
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
  if (!reason) { toast('اكتب سبب تعديل الرسوم'); document.getElementById('captain-order-fee-reason')?.focus(); return; }
  if (mode === 'percent' && !(value > 0 && value <= (isSupportRole() ? 50 : 100))) {
    toast(isSupportRole() ? 'خدمة العملاء تخفض لحد 50٪ بس' : 'النسبة من 1 إلى 100٪'); return;
  }
  if (['reduce','refund','fixed'].includes(mode) && !(value > 0)) { toast('اكتب مبلغ التعديل'); return; }
  if (isSupportRole() && !managerNote) { toast('ملاحظة المدير إلزامية'); document.getElementById('captain-order-fee-manager-note')?.focus(); return; }
  const body = { mode, percent: mode === 'percent' ? value : null,
    amount: ['reduce','refund','fixed'].includes(mode) ? value : null,
    reason, managerNote: managerNote || null };
  const signature = `${order.id}:${JSON.stringify(body)}`;
  if (state.feeAdjustmentAttempt?.signature !== signature) {
    state.feeAdjustmentAttempt = { signature, idempotencyKey: idempotencyKey() };
  }
  try {
    await api(`/api/admin/power/orders/${encodeURIComponent(order.id)}/fee-adjustment`,
      { method: 'POST', body: { ...body, idempotencyKey: state.feeAdjustmentAttempt.idempotencyKey } });
    state.feeAdjustmentAttempt = null;
    state.captainOrderFeeConfirm = false;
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
function normalizeAdminSearch(value) {
  return String(value || '').toLowerCase()
    .replace(/[ً-ٰٟ]/g, '')
    .replace(/[إأآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ').trim();
}
function adminActionDefinitions() {
  const actions = [
    { id:'captain-fees', label:'رسوم الكابتن', help:'شوف وعدّل رسوم وإعفاءات كابتن', keywords:'رسوم كابتن عموله عمولة خصم اعفاء إعفاء حذف الغاء إلغاء تعديل', section:'exemptions', anchor:'captain-fees-top' },
    { id:'grant-exemption', label:'إعفاء أو خصم لكابتن', help:'ادي كابتن إعفاء طلبات أو نسبة أو مبلغ', keywords:'اعفاء إعفاء خصم مجاني رسوم كابتن هديه مكافاه', section:'exemptions', anchor:'captain-fee-grant', mode:'grant' },
    { id:'cancel-exemption', label:'إلغاء أو تعديل إعفاء', help:'وقف إعفاء شغال من غير حذف السجل', keywords:'حذف الغاء إلغاء تعديل اعفاء إعفاء وقف رسوم', section:'exemptions', anchor:'captain-fee-current', mode:'current' },
    { id:'order-fee', label:'تعديل رسوم طلب', help:'خفّض أو استرد رسوم طلب كابتن معين', keywords:'رسوم طلب خصم استرداد تعديل عموله حذف رسوم', section:'exemptions', anchor:'captain-order-fee', mode:'order' },
    { id:'statement', label:'كشف حساب كابتن', help:'شوف الحركات والرصيد والتعديلات', keywords:'كشف حساب رصيد حركات مالي رسوم كابتن', section:'accounting', anchor:'accounting-statement' },
    { id:'ban', label:'حظر أو إغلاق حساب', help:'ابحث عن الحساب واختر المدة والسبب', keywords:'حظر حذف اغلاق إغلاق ايقاف إيقاف حساب عميل كابتن', section:'users', anchor:'power-user-search' },
    { id:'contact', label:'التواصل مع عميل أو كابتن', help:'ابعت رسالة دعم لحساب معين', keywords:'تواصل رساله كلم عميل كابتن دعم', section:'users', anchor:'power-user-search' },
    { id:'capabilities', label:'صلاحيات الفريق', help:'شغّل أو اقفل صلاحية بدور أو حساب', keywords:'صلاحيه صلاحية صلاحيات اذن إذن منح سحب فريق موظف', section:'capabilities', anchor:'capability-matrix' },
    { id:'support', label:'شات خدمة العملاء', help:'رد على العملاء والكباتن وحل المشاكل', keywords:'دعم شات خدمه عملاء محادثه رد مشكله', section:'support', anchor:'support-search' },
    { id:'coupons', label:'الكوبونات', help:'اعمل أو عدّل كوبون؛ مدير ومطور فقط', keywords:'كوبون كوبونات خصم عرض كود', section:'overview', anchor:'admin-coupons' },
    { id:'accounting', label:'المحاسبة والتسويات', help:'راجع الحركات وسجّل تسوية أو عكسًا', keywords:'محاسبه حسابات تسويه عكس حذف قيد مالي فلوس', section:'accounting', anchor:'accounting-statement' },
    { id:'users', label:'المستخدمون والأدوار', help:'ابحث عن حساب وبدّل وضعه', keywords:'مستخدم حساب عميل كابتن دور وضع تبديل', section:'users', anchor:'power-user-search' },
    { id:'orders', label:'إجراءات الطلبات', help:'إلغاء أو تغيير كابتن أو تصعيد', keywords:'طلب الغاء إلغاء كابتن اعاده اسناد تصعيد مشكله', section:'orders', anchor:'power-order-action-order' },
  ];
  return actions.filter((action) => canPowerSection(action.section)
    && (action.id !== 'coupons' || ['admin','developer'].includes(state.user?.role)));
}
function adminActionSearchResultsHtml() {
  const query = normalizeAdminSearch(state.adminActionQuery);
  const actions = adminActionDefinitions().filter((action) => !query
    || normalizeAdminSearch(`${action.label} ${action.help} ${action.keywords}`).includes(query)
    || query.split(' ').every((word) => normalizeAdminSearch(`${action.label} ${action.help} ${action.keywords}`).includes(word)));
  if (!actions.length) return '<div class="empty-card"><b>مش لاقي الإجراء ده</b><small>جرّب كلمة أبسط: رسوم، حظر، كوبون، صلاحية.</small></div>';
  return `<div class="admin-action-results">${actions.slice(0, query ? 12 : 6).map((action) => `<button type="button" class="admin-action-card" data-action="admin-action-open" data-id="${action.id}">
    <span><b>${esc(action.label)}</b><small>${esc(action.help)}</small></span><span aria-hidden="true">‹</span>
  </button>`).join('')}</div>`;
}
function adminActionSearchHtml() {
  return `<section class="form-card admin-action-search">
    <label for="admin-action-search">عايز تعمل إيه؟</label>
    <input id="admin-action-search" type="search" placeholder="اكتب: رسوم كابتن، إلغاء إعفاء، حظر، كوبون…" value="${esc(state.adminActionQuery)}" autocomplete="off">
    <div id="admin-action-results">${adminActionSearchResultsHtml()}</div>
  </section>`;
}
async function openAdminSection(section, anchor = '') {
  if (effectivePowerSection() === 'capabilities' && section !== 'capabilities'
      && !discardCapabilityPending('الخروج من الصلاحيات')) return false;
  state.powerSection = section;
  render(false);
  if (!state.powerLoadedSections.includes(section)) loadPowerOverview({ section }).catch(() => {});
  const dashSection = { overview:'overview', users:'users', orders:'orders',
    accounting:'orders', exemptions:'orders' }[section];
  if (dashSection && !state.adminLoadedSections.includes(dashSection)) loadOrders().then(() => render(false)).catch(() => {});
  if (['accounting','exemptions'].includes(section) && state.powerAccounting === null) loadPowerAccounting().catch(() => {});
  if (section === 'support' && state.supportThreads === null) loadSupportThreads().catch(() => {});
  if (anchor) {
    setTimeout(() => {
      const target = document.getElementById(anchor);
      target?.scrollIntoView({ behavior:'smooth', block:'start' });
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
  }[section]();
  return `<section class="page-title"><small>${esc(ROLE_LABELS[state.user.role] || 'الإدارة')}</small><h1>أهلًا ${esc(state.user.name)}</h1></section>
    ${adminActionSearchHtml()}
    <nav class="power-tabs" aria-label="أقسام الإدارة">${allowed.map(([key, label]) => `<button type="button" data-action="power-section" data-section="${key}" class="${section === key ? 'active' : ''}" aria-pressed="${section === key}">${label}</button>`).join('')}</nav>
    ${state.powerError ? `<div class="notice-card compact" role="alert"><b>في بيانات ما اتحدثتش</b><p>${esc(state.powerError)}</p><button type="button" class="btn light small-btn" data-action="power-refresh">حاول تاني</button></div>` : ''}
    ${state.powerLoading && state.powerOverview === null && section !== 'support' ? skeletonCards(3, 'بنحمّل بيانات الإدارة') : ''}
    ${content}`;
}

function legacyAdminView() {
  if (!PRIVILEGED_ROLES.includes(state.user?.role) || !state.admin) return '<div class="empty-card"><b>الإدارة مش متاحة للحساب ده</b></div>';
  const d = state.admin;
  const isAdmin = state.user.role === 'admin';
  const isSupport = state.user.role === 'support';
  const isDeveloper = state.user.role === 'developer';
  return `<section class="page-title"><h1>${ROLE_LABELS[state.user.role]}</h1></section>
    <section class="stat-grid admin-stats">
      ${[['عملاء', d.stats.customers], ['كباتن', d.stats.captains], ['تحقق مستني', d.stats.pendingCaptains], ['طلبات', d.stats.orders], ['خلصت', d.stats.completedOrders], ['شكاوى مفتوحة', d.stats.openComplaints], ['شكاوى عدّت المهلة', d.stats.overdueComplaints ?? 0], ['رسوم محصلة', egp(d.stats.platformFees)], ['شراء نقاط مستني', d.stats.pendingPointPurchases], ['نزاعات مفتوحة', d.stats.disputedOrders ?? 0], ['تعديل تحقق مطلوب', d.stats.verificationChangesRequested ?? 0], ['تحقق مرفوض', d.stats.verificationRejected ?? 0], ['تنبيهات احتيال', d.stats.openFraudFlags ?? 0], ['وقائع ثقة مفتوحة', d.stats.openTrustIncidents ?? 0], ['تحت المتابعة', d.stats.probationUsers ?? 0]]
        .filter(([, value]) => value !== undefined).map(([label, value]) => `<div class="stat-card"><b>${value}</b><small>${label}</small></div>`).join('')}
    </section>
    ${!isAdmin ? '' : `<section class="form-card"><h2>تقارير وتصدير</h2><div class="actions wrap-actions">
      ${[['orders','الطلبات'],['users','المستخدمين'],['ledger','سجل المال'],['complaints','الشكاوى']].map(([dataset,label]) => `<button class="btn light small-btn" data-action="admin-export" data-dataset="${dataset}">تنزيل ${label} CSV</button>`).join('')}
    </div></section>`}
    <section class="form-card"><h2>المستخدمين</h2><div class="table-scroll"><table>
      <thead><tr><th>الاسم</th><th>الدور</th><th>النوع</th><th>الهاتف</th><th>الحالة</th><th>إجراء</th></tr></thead><tbody>
      ${(d.users || []).map((u) => `<tr><td data-label="الاسم">${esc(u.name)}</td><td data-label="الدور">${esc(ROLE_LABELS[u.role] || u.role)}${u.multiRoleEnabled ? `<small>أساسي: ${esc(ROLE_LABELS[u.baseRole] || u.baseRole)}</small>` : ''}</td><td data-label="النوع">${u.gender === 'female' ? 'أنثى' : u.gender === 'male' ? 'ذكر' : 'غير مسجل'}</td><td data-label="الهاتف">${esc(u.phone || '—')}</td><td data-label="الحالة">${esc(u.status)} / ${esc(verificationLabel(u.verificationStatus))}${u.verificationDocumentReference ? `<small>مستند: ${esc(u.verificationDocumentReference)}</small>` : ''}${u.verificationNote ? `<small>${esc(u.verificationNote)}</small>` : ''}${u.orderSuspension ? `<small>إيقاف طلبات حتى ${esc(u.orderSuspension.until)} — ${esc(u.orderSuspension.reason || '')}</small>` : ''}${u.trust ? `<small>الثقة: ${u.trust.score === null ? 'جديد' : `${u.trust.score}/100`} · ${esc(u.trust.label)}${u.trust.probation?.active ? ` · متابعة حتى ${esc(u.trust.probation.until)} (${esc(u.trust.probation.restriction)})` : ''}</small>` : ''}</td><td data-label="إجراء">
        ${isAdmin && (u.role === 'captain' || u.grantedRoles?.includes('captain')) && u.verificationStatus === 'pending' ? `<span class="actions"><button class="btn light small-btn" data-action="admin-verify" data-user="${u.id}">اعتمد</button><button class="btn light small-btn" data-action="admin-request-verification-changes" data-user="${u.id}">اطلب تعديل</button><button class="btn danger small-btn" data-action="admin-reject-verification" data-user="${u.id}">ارفض التحقق</button></span>` : ''}
        ${isAdmin && u.orderSuspension ? `<button class="btn light small-btn" data-action="admin-lift-order-suspension" data-user="${u.id}">رفع إيقاف الطلبات</button>` : ''}
        ${isAdmin && u.trust?.probation?.active ? `<button class="btn light small-btn" data-action="admin-lift-trust-probation" data-user="${u.id}">رفع متابعة الثقة</button>` : ''}
        ${isAdmin && !PRIVILEGED_ROLES.includes(u.baseRole) && !u.grantedRoles?.some((role) => PRIVILEGED_ROLES.includes(role)) ? `<button class="btn ${u.status === 'active' ? 'danger' : 'light'} small-btn" data-action="${u.status === 'active' ? 'admin-suspend' : 'admin-activate'}" data-user="${u.id}">${u.status === 'active' ? 'إيقاف' : 'تفعيل'}</button>` : ''}
      </td></tr>`).join('')}</tbody></table></div>
      ${loadMoreButton('admin-users', Boolean(d.pagination?.users?.hasMore), 'عرض مستخدمين أكتر')}
      ${loadMoreButton('admin-orders', Boolean(d.pagination?.orders?.hasMore), 'تحميل طلبات إدارة أقدم')}</section>
    ${!isAdmin ? '' : `<section class="form-card"><h2>رسوم المنصة</h2>
      ${(d.feeTiers || []).map((t) => `<div class="fee-line"><span>${t.minFare}–${t.maxFare ?? 'أكتر'} ج</span><span class="actions"><b>${egp(t.fee)}</b>${isAdmin ? `<button class="btn danger small-btn" data-action="admin-deactivate-fee-tier" data-id="${esc(t.id)}">تعطيل</button>` : ''}</span></div>`).join('')}
      ${isAdmin ? `<form id="fee-tier-form" class="admin-form">
        <div><label>من أجرة</label><input name="minFare" type="number" min="30" required placeholder="201"></div>
        <div><label>لأجرة</label><input name="maxFare" type="number" placeholder="فاضي = أكتر"></div>
        <div><label>الرسوم</label><input name="fee" type="number" min="0" required></div>
        <button class="btn">زوّد شريحة</button></form>` : ''}</section>`}
    ${adminCouponsCard(d, isAdmin || isDeveloper)}
    ${!isAdmin ? '' : `<section class="form-card"><h2>شراء النقاط</h2>
      ${d.pointPurchases.length ? d.pointPurchases.map((p) => `<div class="admin-line"><span>${p.points} نقطة · ${egp(p.amount)} · ${esc(p.status)}</span>
        ${isAdmin && ['pending','disputed'].includes(p.status) && !p.confirmed_at ? `<span class="actions"><button class="btn small-btn" data-action="admin-confirm-purchase" data-id="${p.id}" data-reference="${esc(p.payment_reference || '')}">أكّد</button>
        <button class="btn danger small-btn" data-action="admin-reject-purchase" data-id="${p.id}">ارفض</button>
        ${p.status === 'pending' ? `<button class="btn light small-btn" data-action="admin-dispute-purchase" data-id="${p.id}">نزاع</button>` : ''}</span>` : ''}
        ${isAdmin && ['confirmed','disputed'].includes(p.status) && p.confirmed_at ? `<span class="actions"><button class="btn danger small-btn" data-action="admin-refund-purchase" data-id="${p.id}">استرداد</button>
        ${p.status === 'confirmed' ? `<button class="btn light small-btn" data-action="admin-dispute-purchase" data-id="${p.id}">نزاع</button>` : ''}</span>` : ''}</div>`).join('') : '<p class="one-line">مفيش طلبات شراء.</p>'}</section>`}
    <section class="form-card"><h2>الشكاوى والاحتيال</h2>
      ${d.complaints.map((c) => `<div class="admin-line"><span><b>${esc(c.category)}</b> — ${esc(c.details)}<small>${esc(complaintStatusLabel(c.status))} · ${esc(complaintSlaLabel(c))}${c.firstResponseAt ? ` · أول رد ${esc(new Date(c.firstResponseAt).toLocaleString('ar-EG'))}` : ''}</small></span>
        ${c.resolution_note ? `<small>قرار الإدارة: ${esc(c.resolution_note)}${c.resolution_outcome ? ` · ${c.resolution_outcome === 'cancel' ? 'إلغاء الطلب' : 'استكمال الطلب'}` : ''}</small>` : ''}
        ${isDeveloper ? '' : `<form class="complaint-status-form inline-form" data-id="${c.id}"><select name="status" aria-label="حالة الشكوى">
        <option value="reviewing">مراجعة</option>${isSupport ? '' : '<option value="proven">مثبتة</option><option value="rejected">مرفوضة</option><option value="resolved">اتحلت</option>'}</select>
        ${!isSupport && c.category === 'dispute' ? '<select name="outcome" aria-label="نتيجة النزاع"><option value="resume">استكمال الطلب</option><option value="cancel">إلغاء الطلب</option></select>' : ''}
        <input name="note" placeholder="ملخص القرار" aria-label="ملخص القرار">
        <button class="btn light small-btn">حفظ</button></form>`}</div>`).join('') || '<p class="one-line">مفيش شكاوى.</p>'}
      ${d.fraudFlags.map((f) => `<div class="notice-card compact"><b>تنبيه احتيال</b><p>${esc(f.reason)} · ${esc(f.severity)}</p></div>`).join('')}
    </section>

    ${!isAdmin ? '' : `<section class="form-card"><h2>مستندات تحقق الكباتن</h2>
      <p class="one-line">الصورة لا تظهر إلا عند طلب عرضها، وكل عرض أو قرار بيتسجل في التدقيق. الرفض لازم له سبب يصل للكابتن.</p>
      ${(d.captainDocuments || []).map((doc) => `<div class="admin-line"><span><b>${esc(captainDocumentTypeLabel(doc.documentType))} · ${esc(documentStatusLabel(doc.status))}</b><small>الكابتن ${esc(doc.captainId)} · ${esc(doc.fileName || 'صورة')} · ${Math.ceil((doc.sizeBytes || 0) / 1024)} كيلوبايت</small>${doc.reviewNote ? `<small>ملاحظة المراجعة: ${esc(doc.reviewNote)}</small>` : ''}</span>
        ${isAdmin ? `<span class="actions"><button type="button" class="btn light small-btn" data-action="admin-view-document" data-id="${esc(doc.id)}">عرض الصورة</button></span>
        ${doc.status === 'pending' ? `<form class="admin-document-review-form inline-form" data-id="${esc(doc.id)}">
          <select name="status" aria-label="قرار مراجعة المستند"><option value="approved">قبول</option><option value="rejected">رفض</option></select>
          <input name="note" placeholder="ملاحظة، وإلزامية عند الرفض" aria-label="ملاحظة مراجعة المستند">
          <input name="expiresAt" type="date" aria-label="تاريخ انتهاء المستند عند القبول">
          <button class="btn light small-btn">حفظ القرار</button>
        </form>` : ''}` : ''}</div>`).join('') || '<p class="one-line">مفيش صور مستندات مرفوعة.</p>'}
      ${isAdmin && state.adminDocumentPreview ? `<figure class="admin-document-preview"><img src="${esc(state.adminDocumentPreview.dataUrl)}" alt="صورة ${esc(captainDocumentTypeLabel(state.adminDocumentPreview.documentType))}"><figcaption>${esc(captainDocumentTypeLabel(state.adminDocumentPreview.documentType))} · ${esc(documentStatusLabel(state.adminDocumentPreview.status))}</figcaption></figure>` : ''}
    </section>`}
    ${isSupport ? '' : `<section class="form-card"><h2>وقائع الثقة</h2>
      <p class="one-line">الشكوى وحدها لا تخفض الثقة. الإثبات بعد مراجعة الإدارة فقط، والخطير يوقف الطلبات مؤقتًا ويضع الحساب تحت المتابعة.</p>
      ${(d.trustIncidents || []).map((i) => `<div class="admin-line trust-incident"><span><b>${esc(trustIncidentTypeLabel(i.type))} · ${esc(trustSeverityLabel(i.severity))} · ${esc(trustStatusLabel(i.status))}</b> — ${esc(i.details)}<small>ضد ${esc(i.userId)}${i.reporterId ? ` · بلاغ ${esc(i.reporterId)}` : ''}${i.orderId ? ` · طلب ${esc(i.orderId)}` : ''}${i.probationUntil ? ` · متابعة حتى ${esc(i.probationUntil)} (${esc(i.restriction)})` : ''}${i.reviewNote ? ` · قرار: ${esc(i.reviewNote)}` : ''}</small></span>
        ${isAdmin ? `<form class="trust-incident-form inline-form" data-id="${esc(i.id)}">
          <select name="decision" aria-label="قرار الواقعة"><option value="under_review">قيد المراجعة</option><option value="proven">مثبتة</option><option value="rejected">مرفوضة</option><option value="resolved">اتحلت</option></select>
          <select name="type" aria-label="نوع الواقعة">${['theft','fraud','safety','damage','delay','no_show','abuse','payment','quality','other'].map((t) => `<option value="${t}" ${i.type === t ? 'selected' : ''}>${trustIncidentTypeLabel(t)}</option>`).join('')}</select>
          <select name="severity" aria-label="خطورة الواقعة">${['minor','medium','serious'].map((sev) => `<option value="${sev}" ${i.severity === sev ? 'selected' : ''}>${trustSeverityLabel(sev)}</option>`).join('')}</select>
          <select name="restriction" aria-label="قيد المتابعة"><option value="">القيد الافتراضي</option><option value="monitoring">متابعة فقط</option><option value="limited_value">حد مشتريات 500 ج</option><option value="orders_paused">إيقاف طلبات مؤقت</option></select>
          <input name="note" placeholder="ملخص المراجعة" aria-label="ملخص المراجعة" required>
          <button class="btn light small-btn">حفظ القرار</button></form>` : ''}</div>`).join('') || '<p class="one-line">مفيش وقائع ثقة.</p>'}
    </section>
    <section class="form-card"><h2>مخالفات سلامة وصلني</h2>
      ${(d.safetyViolations || []).map((v) => `<div class="notice-card compact"><b>${esc(v.reason)}</b><p>الكابتن ${esc(v.captain_id)} · إيقاف حتى ${esc(v.suspended_until)}</p></div>`).join('') || '<p class="one-line">مفيش مخالفات سلامة.</p>'}
    </section>
    <section class="form-card"><h2>حالة الخدمات</h2>
      <pre class="tech-status">${esc(JSON.stringify(d.providers || {}, null, 2))}</pre>
      <p class="one-line">أحداث مزودين: ${(d.providerEvents || []).length} · تحديات هاتف: ${(d.phoneVerificationChallenges || []).length} · تسليم إشعارات: ${(d.notificationDeliveries || []).length}. لا تظهر قيم الأسرار هنا.</p>
    </section>
    ${isAdmin ? `<section class="form-card"><h2>سجل المال</h2><div class="table-scroll"><table>
      <thead><tr><th>النوع</th><th>المبلغ</th><th>المرجع</th></tr></thead><tbody>
      ${(d.ledger || []).slice(0, 30).map((row) => `<tr><td data-label="النوع">${esc(row.type)}</td><td data-label="المبلغ">${egp(row.amount)}</td><td data-label="المرجع">${esc(row.reference)}</td></tr>`).join('') || '<tr><td colspan="3">مفيش حركات لسه</td></tr>'}
      </tbody></table></div></section>` : ''}
    <section class="form-card"><h2>سجل التدقيق</h2><div class="table-scroll"><table>
      <thead><tr><th>الوقت</th><th>الكيان</th><th>الإجراء</th></tr></thead><tbody>
      ${(d.audit || []).slice(0, 30).map((a) => `<tr><td data-label="الوقت">${esc(a.created_at)}</td><td data-label="الكيان">${esc(a.entity)}</td><td data-label="الإجراء">${esc(a.action)}</td></tr>`).join('')}
      </tbody></table></div></section>`}`;
}
function legalShell(title, body) {
  const current = (view) => state.view === view ? ' aria-current="page"' : '';
  return `<article class="legal">
    <button class="text-btn" data-view="home">رجوع للرئيسية</button>
    <h1>${title}</h1>
    <p class="legal-updated">آخر تحديث: 30 ديسمبر 2026</p>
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
      <li>بيانات الطلب: وصف الغرض والكمية والملاحظات ومكان الشراء أو الاستلام وعنوان التوصيل وقيمة المشتريات المتوقعة وأجرة الكابتن والعروض ومراحل التنفيذ. وفي المشاوير: مكان الركوب والوجهة وعدد الركاب وتفضيل السيارة ومحطات التوقف التي يدخلها العميل.</li>
      <li>بيانات التنفيذ: القيمة الفعلية للمشتريات وصورة الفاتورة عند رفعها والبدائل المقترحة وقرارات الموافقة والتقييمات والشكاوى والنزاعات.</li>
      <li>بيانات الكابتن: وسيلة النقل ورقم اللوحة وبيانات التحقق التي يقدمها، ونقاط التفاوض ورسوم المنصة والإعفاءات وسجل الأرباح داخل المنصة.</li>
      <li>بيانات تقنية وتشغيلية لازمة للأمان ومنع إساءة الاستخدام، مثل سجلات تسجيل الدخول وإجراءات الحساب والطلب.</li>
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
    <p>تجمع انجوبيا نوع الكابتن ونوع الراكب الفعلي الذي يعلنه العميل عند طلب وصلني، وقد يكون الراكب العميل نفسه أو ابنه أو قريبه أو شخصًا آخر، ولا تعتمد القاعدة على نوع صاحب الحساب وحده. في الموتسيكل يكون الركوب لنفس النوع فقط: الراكب مع كابتن رجل والراكبة مع كابتن أنثى، ولا يظهر الطلب للكابتن المخالف ولا يقبل النظام قبوله أو تفاوضه. يمكن حفظ ركاب في الحساب بالاسم وصلة القرابة والنوع ورقم هاتف اختياري لاختيارهم بسرعة، ولا يراهم إلا صاحب الحساب والإدارة. لا يرى الكابتن اسم الراكب أو صلة قرابته أو رقمه قبل اختياره، وقد يرى راكب/راكبة في طلب الموتسيكل المتاح لمعرفة أهليته. في طلبات الأشياء يمكن إضافة اسم المستلم ورقمه اختياريًا دون أي قاعدة نوع. إذا اكتشف النظام محاولة مخالفة، يُوقف الكابتن عن استقبال جميع الطلبات لمدة أسبوع كامل، وتُحفظ المخالفة وسبب الإيقاف ومدته لسجلات السلامة والإدارة.</p>
    <h2>المشاركة بين العميل والكابتن</h2>
    <p>يرى الكابتن تفاصيل الطلب اللازمة لتقييمه وتنفيذه. وبعد ارتباط العميل والكابتن بطلب، يرى كل منهما الاسم ورقم الهاتف اللازمين للتواصل بشأن الطلب. لا تُعرض بيانات التحقق الخاصة بالكابتن للعميل.</p>
    <h2>نقاط الثقة والترتيب</h2>
    <p>تحسب انجوبيا نقاط ثقة للعميل والكابتن من الطلبات المكتملة فعلًا والتقييمات بعد الاكتمال والإلغاء الذاتي والالتزام بالوقت المتفق عليه والتحقق من الهوية والهاتف وعمر الحساب والوقائع المثبتة بعد مراجعة الإدارة. يظهر للطرف الآخر مستوى الثقة وشاراتها وشرح مختصر لعواملها عند اختيار الكابتن أو تقييم الطلب، دون عرض بيانات التحقق الخاصة أو سبب المتابعة التفصيلي. الحساب الجديد لا يحصل على نقاط قبل اكتمال 3 طلبات حقيقية. الشكوى غير المثبتة لا تخفض الثقة، وشراء نقاط التفاوض لا يدخل في الحساب ولا يرفع الترتيب. لتقليل التلاعب، يقل وزن تكرار الطلبات والتقييمات مع نفس الطرف بعد حد معين، وتُحفظ سجلات الوقائع والمراجعة والمتابعة لأغراض السلامة ومنع الاحتيال.</p>
    <h2>مقدمو الخدمات</h2>
    <p>قد تُعالج بيانات محدودة بواسطة مقدمي خدمات الاستضافة وقاعدة البيانات وتسجيل الدخول والخرائط أو البحث عن الأماكن، وذلك بالقدر اللازم لتشغيل انجوبيا. وعند إتاحة دفع إلكتروني أو إشعارات خارجية، تُشارك البيانات اللازمة لإتمام العملية أو إرسال الإشعار وفق سياسات مقدم الخدمة والقانون المعمول به.</p>
    <h2>الاحتفاظ بالبيانات</h2>
    <p>نحتفظ ببيانات الحساب والطلبات والسجلات المالية والتدقيقية للمدة اللازمة لتشغيل الخدمة وتسوية النزاعات ومنع الاحتيال والوفاء بالالتزامات القانونية والمحاسبية. قد تبقى نسخ احتياطية لفترة محدودة قبل حذفها أو استبدالها.</p>
    <h2>الأمان</h2>
    <p>نستخدم ضوابط وصول وجلسات مسجلة وسجلات تدقيق لحماية الحسابات والطلبات والسجلات المالية. لا توجد وسيلة نقل أو حفظ إلكتروني خالية تمامًا من المخاطر، ويجب على كل مستخدم حماية وسيلة تسجيل دخوله وعدم مشاركتها.</p>
    <h2>حقوقك</h2>
    <p>يمكنك من داخل حسابك تنزيل نسخة من بياناتك، وتصحيح بيانات ملفك، وطلب حذف الحساب. لا يتم الحذف أثناء طلب نشط أو نزاع مفتوح؛ وعند الحذف تُزال جلسات الدخول والعناوين والركاب المحفوظون وصور مستندات التحقق والإشعارات وتُخفى بيانات الهوية من الحساب. قد تبقى سجلات الطلبات والمال والتدقيق والموافقات للمدة اللازمة قانونًا أو لحماية حقوق أطراف الطلب ومنع الاحتيال. صور مستندات الكابتن لا تدخل في ملف تنزيل البيانات، وتظهر بياناتها الوصفية فقط.</p>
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
      <li>يحدد العميل قيمة المشتريات المتوقعة وأجرة الكابتن المقترحة بصورة منفصلة.</li>
      <li>في المشوار يحدد العميل مكان الركوب والوجهة وعدد الركاب وأجرة وصلني المقترحة، ولا توجد قيمة مشتريات.</li>
      <li>الحد الأدنى لأجرة الكابتن 30 جنيهًا.</li>
      <li>يجب أن يكون رقم هاتف العميل صحيحًا ومتاحًا أثناء تنفيذ الطلب.</li>
    </ul>
    <h2>العروض والتفاوض</h2>
    <p>قد يقبل الكابتن الأجرة المقترحة مباشرة أو يقدم عرض تفاوض بأجرة مختلفة. لا يثبت الكابتن ولا الأجرة إلا بعد اختيار العميل للعرض. لا تتغير الأجرة المتفق عليها بعد الاختيار دون موافقة موثقة جديدة من العميل.</p>
    <h2>قيمة المشتريات والأجرة</h2>
    <p>قيمة المشتريات تخص ثمن الغرض، وأجرة الكابتن تخص خدمة الشراء أو الاستلام والتوصيل. الإجمالي الظاهر قبل إرسال الطلب تقديري لأن قيمة المشتريات الفعلية قد تختلف. رسوم منصة انجوبيا تُحسب من أجرة الكابتن وتتحملها أجرة الكابتن، ولا تُضاف كرسم منصة مستقل على العميل.</p>
    <h2>فرق السعر والبدائل</h2>
    <p>يسجل الكابتن القيمة الفعلية ويرفع صورة الفاتورة عند توفرها. إذا زادت القيمة عن التقدير أو لم يتوفر الغرض واقترح الكابتن بديلًا، يلزم موافقة العميل قبل إكمال الشراء بالسعر أو البديل الجديد.</p>
    <h2>المشاوير والسلامة</h2>
    <p>قبل الركوب، تحقق من اسم الكابتن وبيانات السيارة ورقم اللوحة الظاهرة في الطلب. التزم بعدد الركاب المعلن وبقواعد المرور والسلامة، ولا تطلب من الكابتن مخالفة القانون أو القيادة بصورة خطرة. أجرة المشوار هي الأجرة المتفق عليها في الطلب، ورسوم المنصة تُحسب منها وتتحملها أجرة الكابتن دون رسم منصة مستقل على العميل. أي تغيير جوهري في الوجهة أو محطات التوقف يحتاج اتفاقًا موثقًا جديدًا قبل تنفيذه.</p>
    <h2>الاستلام والتأكيد</h2>
    <p>عند وصول الكابتن يظهر لصاحب الطلب كود تأكيد من 4 أرقام صالح لمدة 30 دقيقة. لا تعطِ الكود للكابتن إلا بعد استلام الغرض أو الوصول في المشوار، لأن إدخال الكابتن للكود ينهي الطلب. يمكن طلب كود جديد فيبطل القديم. خمس محاولات خاطئة تقفل الكود وتحتاج مراجعة الدعم، ويمكنك طلب مراجعة الدعم من الطلب إذا تعذر الإكمال بالكود. إذا وجدت مشكلة، افتح شكوى أو نزاعًا من الطلب وبيّن سببها بدقة.</p>
    <h2>اختيار نوع الكابتن</h2>
    <p>في جميع الطلبات يستطيع العميل اختيار كابتن رجل أو كابتن أنثى أو أي كابتن، ويعرض النظام الطلب على الكباتن المطابقين للاختيار فقط. في وصلني على موتسيكل تتقدم قاعدة السلامة على هذا الاختيار، فيكون التنفيذ لنفس نوع الراكب الفعلي فقط حتى لو اختار العميل غير ذلك.</p>
    <h2>سلامة وصلني على الموتسيكل</h2>
    <p>عند إنشاء وصلني يعلن العميل مين اللي هيركب فعليًا، ويمكنه اختيار أنا أو ابني أو بنتي أو زوجي أو زوجتي أو قريب أو شخص آخر، أو راكب محفوظ، مع الاسم والرقم اختياريًا. يتحمل العميل مسؤولية صحة إعلان نوع الراكب الفعلي، ولا تُبنى القاعدة على نوع صاحب الحساب وحده. في الموتسيكل، الذي يحمل راكبًا واحدًا، يكون الركوب لنفس النوع فقط: الراكب مع كابتن رجل والراكبة مع كابتن أنثى، ويمنع النظام عرض الطلب على الكابتن المخالف وقبول عرضه أو تفاوضه واختياره وتنفيذه. إذا اكتشف النظام محاولة مخالفة، يُوقف الكابتن عن استقبال جميع الطلبات لمدة أسبوع كامل. في المركبات الأخرى لا توجد قاعدة نفس النوع، ويبقى اختيار العميل لنوع الكابتن معمولًا به. لا تنطبق قاعدة الموتسيكل على شراء أو استلام وتوصيل الأشياء المادية، ويمكن في تلك الطلبات إضافة اسم المستلم ورقمه اختياريًا دون قاعدة نوع.</p>
    <h2>الإلغاء</h2>
    <p>تعتمد إمكانية الإلغاء وآثاره على مرحلة التنفيذ، وما إذا كان الكابتن قد اشترى الغرض أو استلمه أو بدأ التوجه لتنفيذ المشوار بناءً على تعليمات العميل وموافقته. لا يلغي العميل طلبًا بعد شراء معتمد لمجرد تغير رأيه دون تحمل الالتزامات الناشئة عن الشراء والتنفيذ وفق القانون ومراجعة انجوبيا للطلب.</p>
    <h2>النزاعات والشكاوى</h2>
    <p>تراجع انجوبيا تفاصيل الطلب ومراحله والعروض والفاتورة والموافقات المسجلة عند نظر الشكوى أو النزاع. فتح النزاع لا يغير وحده المبالغ المسجلة، ويصدر القرار بناءً على السجلات المتاحة والقانون المعمول به.</p>
    <h2>الطلبات المحظورة</h2>
    <p>يُحظر طلب شراء أو نقل أي غرض محظور أو مقيد قانونيًا، أو استخدام المشوار في أي نشاط محظور أو خطر، أو ما يعرض الأشخاص أو الممتلكات للخطر، أو ما يتطلب تصريحًا لا يملكه العميل أو الكابتن. يجوز رفض الطلب أو إيقاف الحساب عند المخالفة أو الاحتيال أو إساءة الاستخدام.</p>
    <h2>التقييم</h2>
    <p>يمكن للعميل تقييم الكابتن بعد اكتمال الطلب. يجب أن يكون التقييم صادقًا ومرتبطًا بتجربة الطلب، ولا يجوز استخدامه للابتزاز أو الإساءة.</p>
    <h2>الثقة والمتابعة</h2>
    <p>تظهر ثقة الكابتن وشاراتها وشرح عواملها قبل اختيار عرضه، وتظهر ثقة العميل للكابتن قبل قبول الطلب أو التفاوض عليه. تعتمد الثقة على طلبات مكتملة وتقييم وإلغاء ووقت وتحقق ووقائع مثبتة فقط، ولا تُشترى ولا يرفعها شراء نقاط التفاوض. الحساب الجديد يظهر بلا نقاط حتى يكمل 3 طلبات حقيقية. الشكوى وحدها لا تخفض الثقة؛ فإذا ثبتت واقعة بعد مراجعة الإدارة، قد يوضع الحساب تحت متابعة مؤقتة مع قيد متناسب، مثل حد لقيمة المشتريات أو إيقاف مؤقت للطلبات في الوقائع الخطيرة كالسرقة أو الاحتيال أو السلامة.</p>
    <h2>مسؤوليات العميل</h2>
    <p>يتحمل العميل صحة بياناته وتعليماته وعناوينه، وتوفره للرد أثناء التنفيذ، وسداد قيمة المشتريات المعتمدة أو أجرة المشوار، وأجرة الكابتن المتفق عليها بالوسيلة المتاحة في انجوبيا أو عند التسليم بحسب ما يظهر في الطلب.</p>
    `);
}
function captainGuideView() {
  return legalShell('دليل الكباتن', `
    <p>يوضح هذا الدليل طريقة العمل في انجوبيا من التسجيل حتى تأكيد التسليم أو الوصول والتقييم.</p>
    <h2>1. إنشاء الحساب والتحقق</h2>
    <p>اختر حساب كابتن عند التسجيل، ثم أضف رقم هاتفك ووسيلة النقل ورقم اللوحة إن وجد وبيانات التحقق المطلوبة من حسابك. لا تظهر الطلبات المتاحة إلا بعد اعتماد التحقق.</p>
    <h2>2. استقبال الطلبات</h2>
    <p>يعرض كل طلب الغرض ومكان الشراء أو الاستلام وعنوان التوصيل وقيمة المشتريات المتوقعة وأجرة العميل المقترحة. ويعرض المشوار مكان الركوب والوجهة وعدد الركاب وتفضيل السيارة ومحطات التوقف وأجرة العميل المقترحة. راجع التفاصيل والمسافة والوقت قبل القبول أو التفاوض.</p>
    <h2>3. القبول المباشر</h2>
    <p>إذا كانت الأجرة المقترحة مناسبة، اقبلها مباشرة. القبول المباشر لا يستهلك نقطة تفاوض. يثبت الطلب لك بعد اختيار العميل لعرضك.</p>
    <h2>4. التفاوض ونقاطه</h2>
    <ul>
      <li>لك 3 محاولات تفاوض مجانية كل يوم بتوقيت القاهرة.</li>
      <li>كل عرض تفاوض ترسله يستهلك محاولة واحدة.</li>
      <li>النقطة الإضافية بسعر 5 جنيهات وتمنح محاولة تفاوض واحدة.</li>
      <li>فتح الطلب أو مشاهدته لا يستهلك نقطة، والقبول المباشر لا يستهلك نقطة.</li>
      <li>شراء النقاط لا يؤثر في تقييمك أو ترتيبك.</li>
    </ul>
    <h2>5. رسوم المنصة</h2>
    <ul>
      <li>أجرة من 30 إلى 49 جنيهًا: إعفاء كامل من رسوم المنصة.</li>
      <li>أجرة من 50 إلى 100 جنيه: رسوم المنصة 10 جنيهات.</li>
      <li>أجرة من 101 إلى 200 جنيه: رسوم المنصة 15 جنيهًا.</li>
      <li>تُحسب الرسوم من أجرة الكابتن أو أجرة المشوار فقط، لا من قيمة المشتريات، وتُسجل بعد اكتمال الطلب بنجاح.</li>
      <li>لا تُفعّل أجرة أعلى من النطاقات المعلنة قبل إعلان رسومها داخل انجوبيا.</li>
    </ul>
    <h2>6. تنفيذ الطلب</h2>
    <ol>
      <li>توجه إلى مكان الشراء أو الاستلام وحدّث مرحلة الطلب.</li>
      <li>اشترِ الغرض المطلوب أو استلمه، وسجل القيمة الفعلية.</li>
      <li>ارفع صورة الفاتورة عند توفرها.</li>
      <li>إذا زاد السعر عن التقدير أو لم يتوفر الغرض، اعرض الفرق أو البديل وانتظر موافقة العميل قبل الإكمال.</li>
      <li>توجه إلى عنوان التوصيل، وسلّم الغرض، وحدّث مرحلة التسليم.</li>
      <li>اطلب من المستلم كود التأكيد المكوّن من 4 أرقام واكتبه في الطلب؛ لا ينتهي الطلب ولا تُحسب الرسوم قبل صحة الكود.</li>
      <li>في المشوار: توجه إلى مكان الركوب، وحدّث وصولك، ثم ركوب العميل، ثم بدء المشوار، ثم الوصول إلى الوجهة، وينتهي المشوار بعد إدخال كود التأكيد الذي يعطيه الراكب عند الوصول.</li>
    </ol>
    <h2>7. المشاوير والترخيص والتأمين</h2>
    <p>لا تقبل مشوارًا إلا بسيارة وبيانات لوحة صحيحة مطابقة لما هو مسجل في حسابك، وبعد استيفاء التحقق المطلوب. يتحمل الكابتن مسؤولية امتلاك رخصة القيادة ورخصة السيارة والتصاريح والتأمين اللازمين قانونًا لنقل الركاب، وصيانة السيارة وسلامتها، والالتزام بقواعد المرور وعدد الركاب المعلن. لا تطلب مبلغًا خارج الأجرة المتفق عليها، ولا تغيّر الوجهة أو محطات التوقف تغييرًا جوهريًا دون اتفاق موثق جديد.</p>
    <h2>8. فرق السعر والبدائل</h2>
    <p>لا تشترِ بسعر أعلى من التقدير ولا تستبدل الغرض دون موافقة العميل المسجلة في انجوبيا. إذا رفض العميل، اتبع تعليمات الطلب وتواصل عبر القنوات المتاحة دون تحميله مبلغًا لم يوافق عليه.</p>
    <h2>9. دعوة كابتن آخر</h2>
    <p>عند تسجيل كابتن جديد بكود دعوتك واعتماد تحققه وإكماله أول طلب، يحصل كل منكما على إعفاء من رسوم المنصة لخمسة عشر طلبًا. الإعفاء يخص رسوم المنصة فقط ولا يُصرف نقدًا.</p>
    <h2>10. التقييم والثقة والترتيب</h2>
    <p>يقيّم العميل الكابتن بعد اكتمال الطلب، ويمكن للكابتن تقييم العميل. تظهر ثقة العميل للكابتن قبل القبول أو التفاوض، وتظهر ثقة الكابتن للعميل قبل اختيار عرضه. الحساب الجديد بلا نقاط ثقة حتى يكمل 3 طلبات حقيقية، وتبدأ أهلية ترتيب أفضل الكباتن عند 50 طلبًا فعّالًا موثقًا، وتكرار نفس العميل بوزن أقل من الطلبات المتنوعة. تعتمد الثقة والترتيب على الطلبات المكتملة والتقييم والإلغاء الذاتي والالتزام بالوقت والتحقق وعمر الحساب والوقائع المثبتة بعد مراجعة الإدارة. الشكوى غير المثبتة لا تخفض الثقة، وشراء نقاط التفاوض لا يرفع الثقة أو الترتيب، ويقل وزن تكرار نفس الطرف لمنع التلاعب. إذا ثبتت واقعة، قد يوضع الحساب تحت متابعة مؤقتة مع قيد متناسب، والوقائع الخطيرة كالسرقة أو الاحتيال أو السلامة قد توقف الطلبات مؤقتًا.</p>
    <h2>اختيار العميل لنوع الكابتن</h2>
    <p>قد يختار العميل في أي طلب كابتنًا رجلًا أو كابتن أنثى أو أي كابتن، ولا يظهر الطلب إلا للكباتن المطابقين لاختياره ولا يقبل النظام عرضًا مخالفًا. في وصلني على موتسيكل تتقدم قاعدة السلامة على الاختيار، فيكون التنفيذ لنفس نوع الراكب الفعلي فقط.</p>
    <h2>حظر وصلني على الموتسيكل</h2>
    <p>الموتسيكل في وصلني لنفس النوع فقط بناءً على الراكب الفعلي الذي أعلنه العميل، لا صاحب الحساب وحده: الراكب مع كابتن رجل والراكبة مع كابتن أنثى. يُحظر على الكابتن المخالف قبول الطلب أو التفاوض عليه، ويمنع النظام ظهوره له وقبول عرضه أو تفاوضه واختياره وتنفيذه. إذا اكتشف النظام محاولة مخالفة، يُوقف حساب الكابتن عن استقبال جميع الطلبات لمدة أسبوع كامل دون استقبال أي طلب، مع تسجيل المخالفة للإدارة. لا تنطبق هذه القاعدة على المركبات الأخرى أو طلبات شراء واستلام وتوصيل الأشياء المادية، مع بقاء اختيار العميل لنوع الكابتن معمولًا به فيها.</p>
    <h2>11. الشكاوى والسلوك</h2>
    <ul>
      <li>عامل العميل باحترام، وحافظ على الغرض وخصوصية بياناته.</li>
      <li>لا تطلب مبلغًا خارج الأجرة المتفق عليها وقيمة المشتريات المعتمدة.</li>
      <li>لا تنقل أي غرض محظور أو مقيد قانونيًا أو خطر.</li>
      <li>في المشاوير: التزم بالقيادة الآمنة والاحترام وخصوصية الراكب، ولا تقُد تحت تأثير أي مادة تؤثر في القيادة، ولا تستخدم الهاتف بصورة مخالفة لقواعد المرور.</li>
      <li>افتح شكوى من الطلب عند حدوث مشكلة، واذكر الوقائع بدقة.</li>
      <li>قد يؤدي الاحتيال أو الإساءة أو تكرار الإلغاء غير المبرر إلى إيقاف الحساب.</li>
    </ul>
    `);
}

function trustView() {
  return legalShell('الثقة والأمان — إزاي بنحميك', `
    <div class="trust-public-grid">
      <section><h2>مراجعة هوية الكابتن</h2><p>الكابتن لا يستقبل الطلبات قبل مراجعة هويته وبياناته واعتماد تحققه.</p></section>
      <section><h2>الشكاوى</h2><p>تقدر تفتح شكوى من الطلب، والهدف التشغيلي للرد أو الحسم خلال ${state.config?.complaintSlaHours || 72} ساعة.</p></section>
      <section><h2>ثقة مبنية على طلبات حقيقية</h2><p>الثقة والترتيب يعتمدان على الطلبات المكتملة والتقييم والالتزام والوقائع المثبتة، وشراء النقاط لا يرفعهما.</p></section>
    </div>
    <p>الثقة تساعد العميل والكابتن يختاروا بوضوح، لكنها ليست وعدًا بنتيجة ولا بديلًا عن مراجعة تفاصيل الطلب والعرض قبل القبول.</p>
    <div class="trust-public-grid">
      <section><h2>حساب جديد</h2><p>يظهر الحساب «جديد» وبلا نقاط حتى يكمل 3 طلبات حقيقية. لا نمنح نقاط بداية وهمية.</p></section>
      <section><h2>إزاي بتتحسب؟</h2><p>من الطلبات المكتملة فعلًا، والتقييم بعد الاكتمال، والإلغاء الذاتي، والالتزام بالوقت والمراحل، والتحقق من الهوية والهاتف، وعمر الحساب، والوقائع المثبتة بعد مراجعة الإدارة.</p></section>
      <section><h2>الترتيب</h2><p>أهلية ترتيب أفضل الكباتن تبدأ عند 50 طلبًا فعّالًا موثقًا، وتكرار نفس العميل بوزن أقل من الطلبات المتنوعة. شراء نقاط التفاوض لا يرفع الثقة ولا الترتيب ولا الشارات.</p></section>
      <section><h2>منع التلاعب</h2><p>التقييم مرة واحدة بعد اكتمال الطلب، ويقل وزن تكرار الطلبات والتقييمات مع نفس الطرف بعد حد معين. لا تظهر بيانات التحقق الخاصة في بطاقة الثقة.</p></section>
      <section><h2>الشكاوى والوقائع</h2><p>فتح شكوى وحده لا يخفض الثقة. تراجع الإدارة الطلب والمراحل والفاتورة والموافقات، ولا تؤثر الواقعة إلا إذا ثبتت. الهدف التشغيلي للرد أو الحسم خلال ${state.config?.complaintSlaHours || 72} ساعة، وقد تحتاج الوقائع المعقدة مراجعة إضافية.</p></section>
      <section><h2>المتابعة والقيود</h2><p>الواقعة المثبتة قد تؤدي لمتابعة مؤقتة وقيد متناسب، مثل حد لقيمة المشتريات أو إيقاف مؤقت للطلبات في الوقائع الخطيرة كالسرقة أو الاحتيال أو السلامة. سبب المتابعة التفصيلي يظهر لصاحب الحساب والإدارة فقط.</p></section>
    </div>
    <h2>حذف الحساب والبيانات</h2>
    <p>يمكنك تنزيل بياناتك وطلب حذف حسابك من داخل الحساب بعد تسجيل الدخول. شرح الخطوات وما قد يبقى من سجلات الطلبات والمال والتدقيق موجود في <a href="/account-deletion" data-view="accountDeletion">صفحة حذف الحساب</a>.</p>
    <p>راجع أيضًا <a href="/privacy" data-view="privacy">سياسة الخصوصية</a> و<a href="/customer-terms" data-view="customerTerms">بنود العملاء</a> و<a href="/captain-guide" data-view="captainGuide">دليل الكباتن</a>.</p>
  `);
}
function accountDeletionView() {
  const canDeleteHere = ['customer', 'captain'].includes(state.user?.role);
  return legalShell('حذف حساب انجوبيا', `
    <p>هذه الصفحة تشرح حذف الحساب للجميع. تنفيذ الحذف نفسه يتم من داخل حسابك بعد تسجيل الدخول، حتى لا يحذف أي شخص حساب غيره.</p>
    <h2>خطوات الحذف</h2>
    <ol>
      <li>سجّل الدخول بحساب Google المرتبط بانجوبيا.</li>
      <li>افتح «حسابي»، ثم «بياناتي والخصوصية».</li>
      <li>يمكنك أولًا تنزيل نسخة JSON من بياناتك.</li>
      <li>افتح «حذف الحساب»، واكتب «حذف حسابي» للتأكيد، ثم اضغط «حذف حسابي نهائيًا».</li>
    </ol>
    ${canDeleteHere ? '<button type="button" class="btn wide" data-view="privacyData">افتح حذف الحساب من حسابي</button>' : '<button type="button" class="btn wide" data-view="auth">سجّل الدخول لحذف حسابك</button>'}
    <h2>متى يتأجل الحذف؟</h2>
    <p>لا يتم الحذف أثناء طلب نشط أو نزاع مفتوح، حتى تنتهي حقوق العميل والكابتن في الطلب. بعد إغلاق الطلب أو النزاع يمكنك إعادة طلب الحذف.</p>
    <h2>ما الذي يُحذف أو يُخفى؟</h2>
    <p>تُحذف جلسات الدخول والعناوين والركاب المحفوظون وصور مستندات التحقق والإشعارات، وتُخفى بيانات هويتك من الحساب. صور مستندات الكابتن لا تدخل أصلًا في ملف تنزيل البيانات، وتظهر بياناتها الوصفية فقط.</p>
    <h2>ما الذي قد يبقى؟</h2>
    <p>قد تبقى سجلات الطلبات والمال والتدقيق والموافقات والوقائع المثبتة للمدة اللازمة قانونًا أو محاسبيًا، أو لحماية حقوق أطراف الطلب ومنع الاحتيال وتسوية النزاعات. لا يعني بقاء هذه السجلات أن الحساب ما زال قابلًا لتسجيل الدخول.</p>
    <p>لمزيد من التفاصيل راجع <a href="/privacy" data-view="privacy">سياسة الخصوصية</a> و<a href="/trust" data-view="trust">الثقة والترتيب</a> و<a href="/customer-terms" data-view="customerTerms">بنود العملاء</a> و<a href="/captain-guide" data-view="captainGuide">دليل الكباتن</a>.</p>
  `);
}

function focusSelector(el) {
  if (!el || el === document.body) return '';
  const keys = ['action','view','registerRole','captainPreference','passengerPreset','passengerGender','vehicleType','ordersFilter','orderType','fareValue','fareOther'];
  for (const key of keys) if (el.dataset?.[key] !== undefined) return `[data-${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}="${(window.CSS?.escape ? CSS.escape(el.dataset[key]) : String(el.dataset[key]).replace(/[^a-zA-Z0-9_-]/g, ''))}"]`;
  return el.id ? `#${window.CSS?.escape ? CSS.escape(el.id) : String(el.id).replace(/[^a-zA-Z0-9_-]/g, '')}` : '';
}
function bootFallback() {
  return `<main class="wrap" id="main-content" tabindex="-1"><section class="form-card" role="alert">
    <h1>انجوبيا</h1><p>حصلت مشكلة أثناء فتح الصفحة. بياناتك وطلبك المحفوظ مش هيضيعوا.</p>
    <button type="button" class="btn wide" data-action="reload-app">حاول تاني</button>
  </section></main>`;
}
let lastRenderedHtml = '';
function render(preserveFocus = true) {
  let selector = '';
  try { selector = preserveFocus ? focusSelector(document.activeElement) : ''; } catch { selector = ''; }
  const views = {
    home: homeView, auth: authView, create: createOrderView, orders: ordersView,
    points: pointsView, rankings: rankingsView, profile: profileView, admin: adminView,
    privacy: privacyView, customerTerms: customerTermsView, captainGuide: captainGuideView, trust: trustView, accountDeletion: accountDeletionView,
    profileData: profileDataView, profileAddresses: profileAddressesView, profilePassengers: profilePassengersView,
    notifications: notificationsView, myComplaints: myComplaintsView, myTrust: myTrustView,
    referral: referralView, coupons: couponsView, helpPolicies: helpPoliciesView, privacyData: privacyDataView,
    support: supportView, sessions: sessionsView,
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
  } catch (error) {
    console.error('Ingobia render failed', error);
    lastRenderedHtml = '';
    try { app.innerHTML = bootFallback(); } catch { /* static index fallback remains visible */ }
    return;
  }
  if (selector) { try { document.querySelector(selector)?.focus({ preventScroll: true }); } catch { /* focus is optional */ } }
}
function idempotencyKey() {
  return globalThis.crypto?.randomUUID ? crypto.randomUUID() : `key-${Date.now()}-${Math.random()}`;
}
function setSavedLocation(label, lat = '', lng = '', pinConfirmed = false) {
  state.location = { label, lat, lng, pinConfirmed, capturedAt: lat !== '' && lng !== '' ? Date.now() : null };
  safeStorageSet('ingobia_location', JSON.stringify(state.location));
  state.draft.dropoffAddress = label; state.draft.dropoffLat = lat; state.draft.dropoffLng = lng;
  state.draft.dropoffPinConfirmed = pinConfirmed ? 'true' : '';
  state.draft.dropoffAccuracy = '';
  saveDraft();
}
function geoErrorMessage(error) {
  if (!window.isSecureContext) return 'الموقع يحتاج اتصالًا آمنًا. اكتب العنوان يدويًا.';
  if (error?.code === 1) return 'إذن الموقع مرفوض. فعّله من إعدادات المتصفح أو اكتب العنوان يدويًا.';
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
    setSavedLocation(address, lat, lng, false);
    const input = document.getElementById('manual-location');
    if (input && GPS_PLACEHOLDER.test(input.value)) input.value = address;
    return;
  }
  if (prefix === 'address') {
    if (Number(state.addressPin?.lat) !== lat || Number(state.addressPin?.lng) !== lng) return;
    const input = document.querySelector('#saved-address-form [name="address"]');
    if (input && GPS_PLACEHOLDER.test(input.value)) input.value = address;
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
    const ageMs = position.timestamp ? Date.now() - position.timestamp : 0;
    if (ageMs > 60000 && !retriedStale) { geolocate(prefix, true, generation); return; }
    const lat = position.coords.latitude; const lng = position.coords.longitude;
    const accuracy = Number.isFinite(position.coords.accuracy) ? position.coords.accuracy : '';
    const accuracyText = accuracy ? ` دقة الموقع حوالي ${Math.round(accuracy)} متر.` : '';
    const lowAccuracy = accuracy !== '' && accuracy > 100;
    const staleText = ageMs > 60000 ? ' القراءة قديمة شوية، راجع الدبوس قبل التأكيد.' : '';
    const lowAccuracyText = (lowAccuracy ? ' الدقة ضعيفة، راجع الدبوس/العنوان.' : '') + staleText;
    const geoKind = lowAccuracy ? 'warn' : 'success';
    if (prefix === 'home') {
      const previousLabel = document.getElementById('manual-location')?.value ?? state.location?.label ?? '';
      setSavedLocation(GPS_PLACEHOLDER.test(previousLabel) ? 'موقعي الحالي' : previousLabel.trim(), lat, lng, false);
      state.geoStatus.home = { kind: geoKind, message: `اتحدد موقعك.${accuracyText}${lowAccuracyText} أكّد الدبوس داخل الطلب قبل الإرسال، أو عدّل العنوان يدويًا.` };
      state.locationEdit = true; render(false); toast('اتحدد موقعك. راجع العنوان');
      reverseGeocode('home', lat, lng, generation).catch(() => {});
      return;
    }
    if (prefix === 'address') {
      const before = document.getElementById('saved-address-form');
      const kept = before ? Object.fromEntries(['label', 'kind', 'address', 'notes'].map((name) => [name, before.querySelector(`[name="${name}"]`)?.value || ''])) : {};
      const keptDefault = Boolean(before?.querySelector('[name="isDefault"]')?.checked);
      state.addressPin = { lat, lng, accuracy };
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
  }, { enableHighAccuracy: true, timeout: 10000, maximumAge: retriedStale ? 0 : 30000 });
}

document.addEventListener('invalid', (event) => {
  const field = event.target;
  if (!field || !field.validity || field.closest('#order-form')) return;
  event.preventDefault();
  const message = field.validity.valueMissing ? 'هذا الحقل مطلوب.'
    : field.validity.typeMismatch ? 'تحقق من صيغة هذا الحقل.'
    : field.validity.tooShort ? `أقل عدد أحرف مسموح ${field.minLength}.`
    : field.validity.tooLong ? `أعلى عدد أحرف مسموح ${field.maxLength}.`
    : 'تحقق من هذا الحقل.';
  showFieldError(field, message);
}, true);
document.addEventListener('input', (event) => {
  if (event.target.id === 'support-search') {
    state.supportQuery = event.target.value;
    const list = document.getElementById('support-thread-list');
    if (list) list.innerHTML = supportThreadListHtml();
  }
  if (event.target.id === 'support-message-body') state.supportDraft = event.target.value;
  if (event.target.id === 'support-new-subject') { state.supportNewDraft.subject = event.target.value; saveSupportNewDraft(); }
  if (event.target.id === 'support-new-body') { state.supportNewDraft.body = event.target.value; saveSupportNewDraft(); }
  if (event.target.id === 'admin-action-search') {
    state.adminActionQuery = event.target.value;
    const results = document.getElementById('admin-action-results');
    if (results) results.innerHTML = adminActionSearchResultsHtml();
  }
  if (event.target.id === 'captain-fee-search') {
    state.captainFeeQuery = event.target.value;
    const cursor = event.target.selectionStart;
    render(false);
    const input = document.getElementById('captain-fee-search');
    input?.focus({ preventScroll: true });
    if (input && cursor !== null) input.setSelectionRange(cursor, cursor);
  }
  if (event.target.id === 'captain-fee-value') { state.captainFeeValue = event.target.value; state.captainFeeConfirm = false; }
  if (event.target.id === 'captain-fee-reason') { state.captainFeeReason = event.target.value; state.captainFeeConfirm = false; }
  if (event.target.id === 'captain-fee-cancel-reason') state.captainFeeCancelReason = event.target.value;
  if (event.target.id === 'captain-order-fee-value') { state.captainOrderFeeValue = event.target.value; state.captainOrderFeeConfirm = false; }
  if (event.target.id === 'captain-order-fee-reason') { state.captainOrderFeeReason = event.target.value; state.captainOrderFeeConfirm = false; }
  if (event.target.id === 'captain-order-fee-manager-note') { state.captainOrderFeeManagerNote = event.target.value; state.captainOrderFeeConfirm = false; }
  if (event.target.id === 'power-user-search') {
    state.powerUserQuery = event.target.value;
    const list = document.getElementById('power-users-list');
    if (list) list.innerHTML = powerUsersListHtml();
  }
  if (event.target.id === 'power-capability-search') {
    state.powerCapabilityQuery = event.target.value;
    const matrix = document.getElementById('capability-matrix');
    if (matrix) matrix.innerHTML = capabilityMatrixHtml();
  }
  if (event.target.id === 'power-capability-reason') state.powerCapabilityReason = event.target.value;
  if (event.target.id === 'power-capability-subject-search') {
    state.powerCapabilitySubjectQuery = event.target.value;
    const cursor = event.target.selectionStart;
    render(false);
    const input = document.getElementById('power-capability-subject-search');
    input?.focus({ preventScroll: true });
    if (input && cursor !== null) input.setSelectionRange(cursor, cursor);
  }
  if (event.target.id === 'home-query') {
    state.homeQuery = event.target.value;
    const clear = event.target.form?.querySelector('[data-action="clear-home-search"]');
    if (clear) clear.hidden = !event.target.value;
  }
  if (event.target.classList && event.target.classList.contains('field-invalid')) clearFieldError(event.target);
  if (event.target.closest('#order-form')) {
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
    if (total) total.textContent = state.draft.type === 'ride' ? egp(fare) : hasPurchaseEstimate ? egp(purchase + fare) : 'لسه ناقص قيمة الحاجة';
    const stickyTotal = document.getElementById('sticky-total');
    if (stickyTotal) stickyTotal.textContent = state.draft.type === 'ride' ? egp(fare) : hasPurchaseEstimate ? egp(purchase + fare) : 'لسه ناقص قيمة الحاجة';
    const note = document.getElementById('total-note');
    if (note && state.draft.type !== 'ride') note.textContent = hasPurchaseEstimate ? 'قيمة الحاجة + أجرة الكابتن.' : 'الإجمالي هيظهر بعد ما تكتب قيمة الحاجة.';
    if (hint) hint.textContent = fare < 30 ? 'أقل أجرة 30 ج.' : state.draft.type === 'ride' ? 'الكابتن يقبل أجرتك أو يفاوض، وأنت تختار.' : 'تمن الحاجة لوحده، وأجرة الكابتن لوحدها.';
    document.querySelectorAll('[data-fare-value]').forEach((button) => button.classList.toggle('active', Number(button.dataset.fareValue) === fare));
    const other = document.querySelector('[data-fare-other]');
    if (other) { other.classList.toggle('active', fare > 105); other.setAttribute('aria-pressed', String(fare > 105)); }
  }
  if (event.target.matches('.negotiate-form input[name="fare"]')) {
    const fare = Number(event.target.value || 0);
    const calc = fare >= 30 ? netForFare(fare) : null;
    const preview = event.target.closest('form').querySelector('.negotiate-net');
    if (preview) preview.textContent = fare < 30 ? 'أقل أجرة 30 ج' : calc ? `صافيك ${egp(calc.net)} بعد رسوم ${egp(calc.fee)}` : 'الصافي غير محدد حاليًا';
  }
});

document.addEventListener('change', async (event) => {
  if (event.target.id === 'support-new-category') { state.supportNewDraft.category = event.target.value; saveSupportNewDraft(); }
  if (event.target.id === 'support-new-order') { state.supportNewDraft.orderId = event.target.value; saveSupportNewDraft(); }
  if (event.target.id === 'support-internal') {
    state.supportInternal = event.target.checked;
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
    syncDraftFromForm(); state.draft.vehicleType = vehicleButton.dataset.vehicleType;
    const capacity = ({ taxi: 4, private_car: 4, microbus: 14, motorcycle: 1 })[state.draft.vehicleType];
    if (Number(state.draft.passengerCount || 1) > capacity) state.draft.passengerCount = String(capacity);
    saveDraft(); render(); return;
  }
  const filterButton = event.target.closest('[data-orders-filter]');
  if (filterButton) { state.ordersFilter = filterButton.dataset.ordersFilter; render(); return; }
  const typeButton = event.target.closest('[data-order-type]');
  if (typeButton) { syncDraftFromForm(); state.draft.type = typeButton.dataset.orderType; if (state.draft.type !== 'ride' && String(state.draft.purchaseEstimate) === '0') state.draft.purchaseEstimate = ''; saveDraft(); render(); return; }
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
  try {
    if (action === 'reload-app') { location.reload(); return; }
    if (action === 'toggle-install-help') { state.installHelpOpen = !state.installHelpOpen; render(false); return; }
    if (action === 'install-app') {
      const prompt = state.installPrompt;
      if (!prompt) { state.installHelpOpen = true; render(false); return; }
      state.installPrompt = null;
      try {
        await prompt.prompt();
        const choice = await prompt.userChoice.catch(() => null);
        if (choice?.outcome === 'accepted') toast('بدأ تثبيت انجوبيا');
        else { state.installDismissed = true; safeStorageSet('ingobia_install_dismissed', '1'); state.installHelpOpen = true; }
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
      safeStorageSet('ingobia_update_dismissed_version', String(state.updateDismissedVersion));
      render(false); return;
    }
    if (action === 'copy-site-link') {
      const url = 'https://ingobia.pages.dev/';
      try { await navigator.clipboard.writeText(url); toast('اتنسخ رابط انجوبيا. الصقه في المتصفح'); }
      catch { window.prompt('انسخ رابط انجوبيا وافتحه في المتصفح', url); }
      return;
    }
    if (action === 'dismiss-install') {
      state.installDismissed = true; safeStorageSet('ingobia_install_dismissed', '1'); render(false); return;
    }
    if (action === 'toggle-location') { state.locationEdit = !state.locationEdit; render(); return; }
    if (action === 'geo-home') { geolocate('home'); return; }
    if (action === 'geo-address') { geolocate('address'); return; }
    if (action === 'use-saved-address') { const a=state.savedAddresses.find(x=>String(x.id)===button.dataset.id);
      if(a){ setSavedLocation(a.address, a.lat, a.lng, a.pinConfirmed); state.locationEdit=false; toast('اخترنا '+a.label+' للتوصيل'); render(); } return; }
    if (action === 'default-address') { await api('/api/me/addresses/'+button.dataset.id+'/default',{method:'POST',body:{}}); await loadOrders(); render(false); toast('بقى العنوان الأساسي'); return; }
    if (action === 'delete-address') { await api('/api/me/addresses/'+button.dataset.id,{method:'DELETE'}); await loadOrders(); render(false); toast('اتحذف العنوان'); return; }
    if (action === 'start-purchase') { startCreate({ type: 'purchase', purchaseEstimate: String(state.draft.purchaseEstimate) === '0' ? '' : state.draft.purchaseEstimate }); return; }
    if (action === 'start-delivery') { startCreate({ type: 'pickup_delivery', purchaseEstimate: '' }); return; }
    if (action === 'start-ride') { startCreate({ type: 'ride', purchaseEstimate: '0', passengerCount: state.draft.passengerCount || '1' }); return; }
    if (action === 'toggle-theme') { applyTheme(currentTheme() === 'dark' ? 'light' : 'dark', true); render(); return; }
    if (action === 'shortcut') { startCreate(JSON.parse(button.dataset.patch)); return; }
    if (action === 'reorder') {
      const order = state.myOrders.find((o) => o.id === button.dataset.order);
      if (order) startCreate({
        type: order.type, placeName: order.placeName, pickupAddress: order.pickupAddress,
        pickupLat: order.pickupLat || '', pickupLng: order.pickupLng || '',
        dropoffAddress: order.dropoffAddress, dropoffLat: order.dropoffLat || '', dropoffLng: order.dropoffLng || '', pickupPinConfirmed: order.pickupPinConfirmed?'1':'', dropoffPinConfirmed: order.dropoffPinConfirmed?'1':'', pickupAccuracy: order.locationExact ? (order.pickupAccuracy ?? '') : '', dropoffAccuracy: order.locationExact ? (order.dropoffAccuracy ?? '') : '', pickupSavedAddressId:'', dropoffSavedAddressId:'',
        details: order.details, quantity: order.quantity || '', notes: order.notes || '',
        purchaseEstimate: String(order.purchaseEstimate), proposedFare: String(order.finalFare || order.proposedFare), promisedMinutes: '',
        passengerCount: String(order.passengerCount || 1), vehiclePreference: order.vehiclePreference || 'standard', vehicleType: order.vehicleType || 'taxi', preferredCaptainGender: order.preferredCaptainGender || 'any', stops: order.stops || '', passengerGender: order.passengerGender || '', passengerRelationship: order.passengerRelationship || '', passengerName: order.passengerName || '', passengerPhone: order.passengerPhone || '', savedPassengerId:'', savePassenger:'', recipientName: order.recipientName || '', recipientPhone: order.recipientPhone || '',
      }, 3);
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
      if (state.createStep > 1) { state.createStep -= 1; render(); } else setView('home');
      return;
    }
    if (action === 'create-prev') { cancelGeolocationRequests(); syncDraftFromForm(); state.createStep -= 1; render(); return; }
    if (action === 'create-next') {
      cancelGeolocationRequests();
      if (validateStep(state.createStep)) { state.createStep += 1; render(); window.scrollTo({ top: 0 }); }
      return;
    }
    if (action === 'copy-referral') {
      await navigator.clipboard?.writeText(state.user?.referralCode || '');
      toast('اتنسخ كود الدعوة'); return;
    }
    if (action === 'google-cancel') {
      clearGooglePending(); state.googleAttemptId = null; state.googleAuthState = 'failed'; state.googleAuthError = 'ألغيت محاولة الدخول. تقدر تجرب تاني.'; setView('auth');
      toast('ألغيت محاولة الدخول. تقدر تجرب تاني.');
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
        const pending = {
          attemptId: `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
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
        state.googleAuthState = 'failed';
        state.googleAuthError = googleErrorMessage(error);
        setView('auth');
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
      state.supportThread = null; state.supportMessages = []; state.supportCannedReplies = [];
      state.supportDraft = ''; state.supportInternal = false;
      render(false); await loadSupportThreads({ silent: true }); return;
    }
    if (action === 'support-claim') {
      button.disabled = true;
      await api(`/api/support/threads/${encodeURIComponent(state.supportThread.id)}/claim`, { method: 'POST', body: {} });
      await openSupportThread(state.supportThread.id, { silent: true });
      await loadSupportThreads({ silent: true, renderAfter: false });
      render(false); toast('بقيت مسؤول عن المحادثة'); return;
    }
    if (action === 'support-canned') {
      const text = cannedReplyText(state.supportCannedReplies[Number(button.dataset.index)]);
      const body = document.getElementById('support-message-body');
      if (body && text) { body.value = text; state.supportDraft = text; body.focus(); }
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
      if (definition.mode) state.captainFeeMode = definition.mode;
      if (definition.id === 'statement') {
        const captain = selectedCaptainFeeUser();
        if (captain) state.accountingUserId = captain.id;
        state.powerAccounting = null;
      }
      await openAdminSection(definition.section, definition.anchor);
      if (definition.section === 'accounting') loadPowerAccounting({ silent: true }).then(() => render(false)).catch(() => {});
      return;
    }
    if (action === 'captain-fee-open') {
      state.powerSelectedUserId = button.dataset.id;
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
      state.powerSelectedUserId = button.dataset.id;
      state.captainFeeEditId = ''; state.captainFeeCancelId = '';
      state.captainFeeConfirm = false; state.captainOrderFeeConfirm = false; state.captainOrderFeeId = '';
      render(false); return;
    }
    if (action === 'captain-fee-mode') {
      state.captainFeeMode = button.dataset.mode;
      render(false);
      const anchor = state.captainFeeMode === 'grant' ? 'captain-fee-grant'
        : state.captainFeeMode === 'order' ? 'captain-order-fee' : 'captain-fee-current';
      document.getElementById(anchor)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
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
      document.getElementById('captain-fee-grant')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    if (action === 'captain-fee-review') { state.captainFeeConfirm = true; render(false); return; }
    if (action === 'captain-fee-confirm-cancel') { state.captainFeeConfirm = false; render(false); return; }
    if (action === 'captain-fee-grant-confirm') { button.disabled = true; await executeCaptainFeeGrant(); return; }
    if (action === 'captain-fee-cancel-open') { state.captainFeeCancelId = button.dataset.id; render(false); return; }
    if (action === 'captain-fee-cancel-close') { state.captainFeeCancelId = ''; render(false); return; }
    if (action === 'captain-fee-cancel-confirm') { button.disabled = true; await executeCaptainFeeCancel(button.dataset.id); return; }
    if (action === 'captain-order-fee-select') { state.captainOrderFeeId = button.dataset.id; state.captainOrderFeeConfirm = false; render(false); return; }
    if (action === 'captain-order-fee-mode') { state.captainOrderFeeMode = button.dataset.mode; state.captainOrderFeeConfirm = false; render(false); return; }
    if (action === 'captain-order-fee-value') { state.captainOrderFeeValue = button.dataset.value; state.captainOrderFeeConfirm = false; render(false); return; }
    if (action === 'captain-order-fee-review') { state.captainOrderFeeConfirm = true; render(false); return; }
    if (action === 'captain-order-fee-confirm-cancel') { state.captainOrderFeeConfirm = false; render(false); return; }
    if (action === 'captain-order-fee-confirm') { button.disabled = true; await executeCaptainOrderFee(); return; }
    if (action === 'power-order-action-type') { state.powerOrderActionType = button.dataset.type; render(false); return; }
    if (action === 'power-section') {
      await openAdminSection(button.dataset.section);
      return;
    }
    if (action === 'accounting-clear-user') {
      state.accountingUserId = ''; state.powerAccounting = null; render(false);
      loadPowerAccounting({ silent: true }).then(() => render(false)).catch(() => {}); return;
    }
    if (action === 'power-refresh' || action === 'accounting-refresh') {
      button.disabled = true;
      await loadPowerOverview({ silent: true }).catch(() => {});
      if (['accounting', 'exemptions'].includes(effectivePowerSection())) await loadPowerAccounting({ silent: true }).catch(() => {});
      if (effectivePowerSection() === 'support') await loadSupportThreads({ silent: true, renderAfter: false }).catch(() => {});
      render(false); return;
    }
    if (action === 'power-select-user') {
      state.powerSelectedUserId = String(state.powerSelectedUserId) === String(button.dataset.id) ? '' : button.dataset.id;
      render(false);
      document.querySelector('.power-user-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    if (action === 'power-contact-user') {
      state.powerSelectedUserId = button.dataset.id;
      render(false);
      document.getElementById('power-contact-subject')?.focus();
      document.querySelector('.power-user-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    if (action === 'power-revoke-exemption') {
      const item = powerFeeExemptions().map(normalizeFeeExemption).find((row) => String(row.id) === String(button.dataset.id));
      if (item?.userId) state.powerSelectedUserId = item.userId;
      state.captainFeeCancelId = button.dataset.id;
      await openAdminSection('exemptions', 'captain-fee-current');
      return;
    }
    if (action === 'accounting-legacy-report') {
      button.disabled = true;
      const result = await api('/api/admin/power/accounting/legacy-report');
      state.powerLegacyReport = result.report;
      render(false); toast('خلص فحص القيود القديمة من غير أي تعديل'); return;
    }
    if (action === 'accounting-csv') {
      button.disabled = true;
      await downloadAccountingCsv();
      toast('نزل ملف المحاسبة'); return;
    }
    button.disabled = true;
    if (action === 'switch-role') {
      const result = await api('/api/me/active-role', { method: 'POST', body: { role: button.dataset.role } });
      // Role switch rotates the session tokens; adopt the replacements or
      // the next request would use the revoked ones. Awaited so the
      // Keystore write finishes before success is reported.
      const sessionPersisted = await adoptAuthResult(result);
      state.admin = null; state.adminLoadedSections = []; state.adminDocumentPreview = null;
      state.powerOverview = null; state.powerAccounting = null; state.powerLoadedSections = []; state.supportThread = null;
      await loadOrders();
      if (state.user.role === 'captain' && captainProfileIncomplete()) setView('profile');
      else if (PRIVILEGED_ROLES.includes(state.user.role)) setView('admin');
      else setView('home');
      toast(sessionPersisted
        ? `بقيت في وضع ${ROLE_LABELS[state.user.role] || state.user.role}`
        : 'اتبدل الوضع، لكن تعذر حفظ الجلسة بعد إعادة الفتح.');
      return;
    }
    if (action === 'logout') {
      cancelGeolocationRequests();
      await window.ingobiaNativeNotifications?.unregister?.().catch(() => {});
      await api('/api/auth/logout', { method: 'POST', body: {} }).catch(() => {});
      await window.ingobiaGoogleSignOut?.().catch(() => {});
      clearSessionLocal();
      state.savedAddresses=[]; state.recentPlaces=[]; state.geoStatus={}; state.addressPin=null; state.savedPassengers=[]; state.captainDocuments=[]; state.captainDocumentUploadsEnabled=false; state.myComplaints=[]; state.myCoupons=null;
      clearGooglePending(); state.googleAuthState = 'idle'; googleRedirectConsumePromise = null; setView('home');
    }
    if (action === 'search-places') {
      syncDraftFromForm();
      const q = document.getElementById('place-query').value.trim();
      if (!q) { toast('اكتب اسم المكان الأول'); return; }
      const biasLat = state.draft.pickupLat || state.draft.dropoffLat || ''; const biasLng = state.draft.pickupLng || state.draft.dropoffLng || '';
      const data = await api(`/api/places/search?q=${encodeURIComponent(q)}${biasLat&&biasLng?`&lat=${biasLat}&lng=${biasLng}`:''}`);
      state.placesAttribution = data.attribution || '';
      state.places = data.places || []; render();
      document.getElementById('place-query').value = q;
      if (!state.places.length) toast('ملقيناش نتائج. اكتبه يدويًا');
    }
    if (action === 'geo-pickup') geolocate('pickup');
    if (action === 'geo-dropoff') geolocate('dropoff');
    if (action === 'direct-accept') {
      await api(`/api/orders/${button.dataset.order}/offers`, { method: 'POST', body: { kind: 'accept', idempotencyKey: idempotencyKey() } });
      await refresh('بعت قبولك للعميل');
    }
    if (action === 'accept-offer') {
      await api(`/api/orders/${button.dataset.order}/accept-offer`, { method: 'POST', body: { offerId: button.dataset.offer } });
      await refresh('اخترت الكابتن وثبّتنا الأجرة');
    }
    if (action === 'reject-offer') {
      await api(`/api/orders/${button.dataset.order}/reject-offer`, { method: 'POST', body: { offerId: button.dataset.offer } });
      await refresh('رفضت العرض');
    }
    if (action === 'transition') {
      await api(`/api/orders/${button.dataset.order}/transition`, { method: 'POST', body: { status: button.dataset.status } });
      await refresh('اتحدثت مرحلة الطلب');
    }
    if (action === 'price-approval') {
      await api(`/api/orders/${button.dataset.order}/price-approval`, { method: 'POST', body: { approved: button.dataset.approved === 'true' } });
      await refresh('اتسجل قرارك');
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
      if (!confirm('تلغي الطلب؟')) return;
      await api(`/api/orders/${button.dataset.order}/cancel`, { method: 'POST', body: { reason: 'إلغاء من المستخدم' } });
      await refresh('اتلغى الطلب');
    }
    if (action === 'dispute-order') {
      const reason = prompt('سبب النزاع باختصار');
      if (!reason) return;
      await api(`/api/orders/${button.dataset.order}/dispute`, { method: 'POST', body: { reason } });
      await refresh('فتحنا النزاع للإدارة');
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
    if (action === 'admin-view-document') {
      const result = await api(`/api/admin/documents/${button.dataset.id}`);
      state.adminDocumentPreview = result.document;
      render(false);
    }
    if (action === 'delete-passenger') { await api(`/api/me/passengers/${button.dataset.id}`, { method: 'DELETE' }); await refresh('اتحذف الراكب المحفوظ'); }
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
      if (!confirm('تعطيل شريحة الرسوم دي؟ الأجور داخلها هتحتاج شريحة بديلة.')) return;
      await api(`/api/admin/fee-tiers/${button.dataset.id}/deactivate`, { method: 'POST', body: {} });
      state.config = await api('/api/config'); await refresh('اتعطلت شريحة الرسوم');
    }
    if (action === 'admin-toggle-coupon') {
      const coupon = (state.admin?.coupons || []).find((c) => c.id === button.dataset.id);
      if (!coupon) return;
      await api(`/api/admin/coupons/${button.dataset.id}`, { method: 'PATCH', body: { ...coupon, active: button.dataset.active === '1' } });
      await refresh(button.dataset.active === '1' ? 'شغّلنا الكوبون' : 'وقفنا الكوبون');
    }
    if (action === 'admin-delete-coupon') {
      if (!confirm('حذف الكوبون؟ لو استُخدم قبل كده هيتوقف بس عشان السجل يفضل موجود.')) return;
      await api(`/api/admin/coupons/${button.dataset.id}`, { method: 'DELETE' });
      await refresh('اتحذف أو اتوقف الكوبون');
    }
    if (action === 'admin-verify') { await api(`/api/admin/users/${button.dataset.user}/verify`, { method: 'POST', body: {} }); await refresh('اعتمدنا الكابتن'); }
    if (action === 'admin-suspend') { await api(`/api/admin/users/${button.dataset.user}/suspend`, { method: 'POST', body: {} }); await refresh('وقفنا الحساب'); }
    if (action === 'admin-activate') { await api(`/api/admin/users/${button.dataset.user}/activate`, { method: 'POST', body: {} }); await refresh('فعّلنا الحساب'); }
    if (action === 'admin-lift-order-suspension') { await api(`/api/admin/users/${button.dataset.user}/lift-order-suspension`, { method: 'POST', body: {} }); await refresh('رفعنا إيقاف استقبال الطلبات'); }
    if (action === 'admin-lift-trust-probation') {
      const note = prompt('سبب رفع متابعة الثقة');
      if (!note) return;
      await api(`/api/admin/users/${button.dataset.user}/lift-trust-probation`, { method: 'POST', body: { note } });
      await refresh('رفعنا متابعة الثقة');
    }
    if (action === 'admin-confirm-purchase') {
      const transferReference = prompt('مرجع التحويل من المحفظة أو البنك', button.dataset.reference || '');
      if (!transferReference) return;
      await api(`/api/admin/point-purchases/${button.dataset.id}/confirm`, { method: 'POST', body: { transferReference } });
      await refresh('أكدنا الشراء وزودنا النقاط');
    }
    if (action === 'admin-reject-purchase' || action === 'admin-dispute-purchase') {
      const note = prompt(action === 'admin-reject-purchase' ? 'سبب رفض طلب الشراء' : 'سبب فتح نزاع الشراء');
      if (!note) return;
      const purchaseAction = action === 'admin-reject-purchase' ? 'reject' : 'dispute';
      await api(`/api/admin/point-purchases/${button.dataset.id}/${purchaseAction}`, { method: 'POST', body: { note } });
      await refresh(action === 'admin-reject-purchase' ? 'رفضنا طلب الشراء' : 'فتحنا نزاع الشراء للمراجعة');
    }
    if (action === 'admin-refund-purchase') {
      const transferReference = prompt('مرجع تحويل الاسترداد');
      if (!transferReference) return;
      const note = prompt('سبب الاسترداد');
      if (!note) return;
      await api(`/api/admin/point-purchases/${button.dataset.id}/refund`, { method: 'POST', body: { transferReference, note } });
      await refresh('سجلنا الاسترداد وخصمنا النقاط');
    }
  } catch (error) { toast(friendlyErrorMessage(error)); }
  finally { button.disabled = false; }
});

document.addEventListener('submit', async (event) => {
  if (event.target.id === 'saved-address-form') {
    event.preventDefault(); const f = new FormData(event.target);
    try { await api('/api/me/addresses', { method:'POST', body:{ label:f.get('label'), kind:f.get('kind'), address:f.get('address'), notes:f.get('notes')||'',
      lat: state.addressPin?.lat ?? '', lng: state.addressPin?.lng ?? '', pinConfirmed: f.get('pinConfirmed')==='1', isDefault: f.get('isDefault')==='1' } });
      state.addressPin=null; await loadOrders(); render(false); toast('اتحفظ العنوان');
    } catch(e){ toast(friendlyErrorMessage(e)); } return;
  }
  const form = event.target;
  if (!form.id && !form.className) return;
  event.preventDefault();
  const data = formData(form);
  const submitButton = form.querySelector('button[type="submit"], button:not([type])');
  try {
    if (submitButton) submitButton.disabled = true;
    if (form.id === 'home-search') {
      const query = String(data.query || '').trim();
      state.homeQuery = query;
      if (!query) { toast('اكتب عايز إيه الأول'); document.getElementById('home-query')?.focus(); return; }
      startCreate({ type: 'purchase', details: query });
      return;
    }
    if (form.id === 'location-form') {
      const label = String(data.label || '').trim();
      if (!label) { toast('اكتب عنوان التوصيل'); return; }
      setSavedLocation(label); state.locationEdit = false; render(); toast('اتحفظ العنوان'); return;
    }
    if (form.id === 'saved-passenger-form') {
      await api('/api/me/passengers', { method:'POST', body:data }); await refresh('اتحفظ الراكب'); return;
    }
    if (form.id === 'support-new-form') {
      // Double-tap / re-render guard: one send at a time, draft kept on
      // failure so the customer never retypes the problem.
      if (state.supportNewSending) return;
      const bodyText = String(data.body || '').trim().slice(0, 4000);
      if (bodyText.length < 2) {
        toast('اكتب مشكلتك الأول');
        document.getElementById('support-new-body')?.focus();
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
      if (threadId) await openSupportThread(threadId, { silent: true });
      setView('support');
      toast('اتبعتت رسالتك للمستخدم');
      return;
    }
    if (form.id === 'support-message-form') {
      const internal = Boolean(isSupportStaff() && data.internal);
      await api(`/api/support/threads/${encodeURIComponent(state.supportThread.id)}/messages`, {
        method: 'POST', body: { body: String(data.body || '').trim(), internal },
      });
      state.supportDraft = ''; state.supportInternal = false;
      await openSupportThread(state.supportThread.id, { silent: true });
      await loadSupportThreads({ silent: true, renderAfter: false }).catch(() => {});
      render(false);
      toast(internal ? 'اتحفظت الملاحظة الداخلية' : 'اتبعتت رسالتك');
      return;
    }
    if (form.id === 'support-transfer-form') {
      await api(`/api/support/threads/${encodeURIComponent(state.supportThread.id)}/transfer`, {
        method: 'POST', body: { assigneeId: data.assigneeId },
      });
      await openSupportThread(state.supportThread.id, { silent: true });
      await loadSupportThreads({ silent: true, renderAfter: false }).catch(() => {});
      render(false); toast('اتحولت المحادثة'); return;
    }
    if (form.id === 'support-status-form') {
      await api(`/api/support/threads/${encodeURIComponent(state.supportThread.id)}/status`, {
        method: 'POST', body: { status: data.status },
      });
      await openSupportThread(state.supportThread.id, { silent: true });
      await loadSupportThreads({ silent: true, renderAfter: false }).catch(() => {});
      render(false); toast('اتحدثت حالة المحادثة'); return;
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
        && !confirm(action === 'revoke_sessions' ? 'تنهي كل جلسات الحساب ده؟' : 'تنفذ الإجراء ده على الحساب؟')) return;
      await api(`/api/admin/power/users/${encodeURIComponent(form.dataset.user)}/action`, { method: 'POST', body: {
        action,
        durationHours: ['ban', 'close'].includes(action) && !permanent ? Number(data.duration) : null,
        permanent: ['ban', 'close'].includes(action) ? permanent : false,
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
      if (!orderId) { toast('اكتب رقم الطلب'); document.getElementById('power-order-action-order')?.focus(); return; }
      if (!reason) { toast('اكتب سبب الإجراء'); document.getElementById('power-order-action-reason')?.focus(); return; }
      if (action === 'reassign' && !captainId) { toast('اختار الكابتن الجديد'); document.getElementById('power-order-action-captain')?.focus(); return; }
      if (action === 'refund_fee') {
        if (!(percent > 0)) { toast('اكتب نسبة تخفيض الرسوم'); document.getElementById('power-order-action-percent')?.focus(); return; }
        if (isSupportRole() && percent > 50) { toast('خدمة العملاء تقدر تخفض الرسوم لحد 50٪ بس'); document.getElementById('power-order-action-percent')?.focus(); return; }
        if (percent > 100) { toast('النسبة ما تزيدش عن 100٪'); document.getElementById('power-order-action-percent')?.focus(); return; }
        if (isSupportRole() && !managerNote) { toast('اكتب ملاحظة للمدير، هي إلزامية لخدمة العملاء'); document.getElementById('power-order-action-manager-note')?.focus(); return; }
      }
      if (['cancel', 'refund_fee'].includes(action)
        && !confirm(action === 'cancel' ? 'تلغي الطلب ده؟' : 'تنفذ تخفيض/استرداد رسوم الطلب ده؟')) return;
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
        if (!(body.percent > 0)) { toast('اكتب نسبة التخفيض'); document.getElementById('fee-adjustment-percent')?.focus(); return; }
        if (body.percent > 50) { toast('خدمة العملاء تقدر تخفض الرسوم لحد 50٪ بس'); document.getElementById('fee-adjustment-percent')?.focus(); return; }
        if (!body.managerNote) { toast('اكتب ملاحظة للمدير، هي إلزامية لخدمة العملاء'); document.getElementById('fee-adjustment-manager-note')?.focus(); return; }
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
      const body = {
        userId: data.userId || null,
        orderId: String(data.orderId || '').trim() || null,
        type: String(data.type || '').trim(),
        amount: data.amount === '' || data.amount === undefined ? null : Number(data.amount),
        reversesReference: String(data.reversesReference || '').trim() || null,
        reason: String(data.reason || '').trim(),
      };
      const signature = JSON.stringify(body);
      if (state.accountingAttempt?.signature !== signature) {
        state.accountingAttempt = { signature, idempotencyKey: idempotencyKey() };
      }
      await api('/api/admin/power/accounting/adjustments', {
        method: 'POST', body: { ...body, idempotencyKey: state.accountingAttempt.idempotencyKey },
      });
      state.accountingAttempt = null;
      await loadPowerAccounting({ silent: true }).catch(() => {});
      await loadPowerOverview({ silent: true }).catch(() => {});
      render(false); toast('اتسجلت التسوية'); return;
    }
    if (form.id === 'customer-profile-form') {
      const { address, ...profile } = data;
      const updated = await api('/api/me/profile', { method: 'POST', body: profile });
      state.user = updated.user;
      if (String(address || '').trim()) {
        await api('/api/me/addresses', { method: 'POST', body: { label: 'البيت', kind: 'home', address: String(address).trim(), notes: '', isDefault: true } });
      }
      await loadOrders();
      if (state.pendingCreate && !profileIncomplete()) {
        state.pendingCreate = false; state.createStep = 3; setView('create');
        toast('بياناتك اكتملت. راجع طلبك وابعه');
      } else { render(); toast('اتحفظت بياناتك'); }
      return;
    }
    if (form.id === 'order-form') {
      if (!validateStep(1) || !validateStep(2) || !validateStep(3)) return;
      if (!state.user) {
        state.pendingCreate = true; state.registerRole = 'customer'; setView('auth');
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
      await api('/api/orders', { method: 'POST', body: orderDraft });
      if (savePassenger && orderDraft.type === 'ride' && orderDraft.passengerName && orderDraft.passengerGender && !orderDraft.savedPassengerId) {
        await api('/api/me/passengers', { method:'POST', body:{ name:orderDraft.passengerName, relationship:orderDraft.passengerRelationship || 'other', gender:orderDraft.passengerGender, phone:orderDraft.passengerPhone || '' } }).catch(() => {});
      }
      state.draft = emptyDraft(); state.places = []; state.createStep = 1; saveDraft();
      state.ordersFilter = 'active'; state.view = 'orders';
      await refresh('وصل طلبك إلى الكباتن. الإلغاء مجاني قبل القبول.');
      return;
    }
    if (form.classList.contains('negotiate-form')) {
      const result = await api(`/api/orders/${form.dataset.order}/offers`, {
        method: 'POST', body: { kind: 'negotiate', fare: data.fare, idempotencyKey: idempotencyKey() },
      });
      state.points = result.points; await refresh('اتبعت عرض التفاوض');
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
      await refresh(result.needsApproval ? 'بعتنا فرق السعر للعميل' : 'اتسجل الاستلام');
    }
    if (form.classList.contains('delivery-code-form')) {
      await api(`/api/orders/${form.dataset.order}/delivery-code-verify`, { method: 'POST', body: { code: String(data.code || '').trim() } });
      delete state.deliveryCodes[form.dataset.order];
      await refresh('تم تأكيد التسليم والطلب خلص');
    }
    if (form.classList.contains('rating-form')) {
      await api(`/api/orders/${form.dataset.order}/rating`, { method: 'POST', body: { stars: Number(data.stars), tags: [data.tag], comment: data.comment } });
      await refresh('اتبعت التقييم');
    }
    if (form.classList.contains('complaint-form')) {
      const result = await api(`/api/orders/${form.dataset.order}/complaint`, { method: 'POST', body: data });
      await refresh(result.message || 'اتبعت الشكوى للإدارة');
    }
    if (form.id === 'redeem-coupon-form') {
      const couponCode = String(data.code || '').trim().toUpperCase();
      if (state.couponRedeemAttempt?.code !== couponCode) {
        state.couponRedeemAttempt = { code: couponCode, idempotencyKey: idempotencyKey() };
      }
      const result = await api('/api/me/coupons/redeem', { method: 'POST', body: { code: couponCode, idempotencyKey: state.couponRedeemAttempt.idempotencyKey } });
      state.couponRedeemAttempt = null;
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
      if (state.pointPurchaseAttempt?.points !== points || state.pointPurchaseAttempt?.paymentReference !== paymentReference) {
        state.pointPurchaseAttempt = { points, paymentReference, idempotencyKey: idempotencyKey() };
      }
      const result = await api('/api/captain/points/purchase', { method: 'POST',
        body: { points, paymentReference, idempotencyKey: state.pointPurchaseAttempt.idempotencyKey } });
      state.pointPurchaseAttempt = null;
      toast(safeUserMessage(result.message, 'اتسجل طلب شراء النقاط')); await refresh();
    }
    if (form.id === 'verification-form') {
      const { name, phone, gender, vehicleType, vehiclePlate, documentReference } = data;
      const updated = await api('/api/me/profile', { method: 'POST', body: { name, phone, gender } });
      state.user = updated.user;
      if (state.captainDocumentUploadsEnabled) {
        for (const type of ['national_id', 'driving_license', 'vehicle_license', 'vehicle_photo']) {
          const file = form.querySelector(`[name="document_${type}"]`)?.files?.[0];
          if (!file) continue;
          if (file.size > 2000000) throw new Error('حجم صورة المستند يجب ألا يتجاوز 2 ميجابايت');
          const dataUrl = await new Promise((resolve, reject) => {
            const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(file);
          });
          await api('/api/me/documents', { method: 'POST', body: { documentType: type, dataUrl, fileName: file.name } });
        }
      }
      const verified = await api('/api/me/verification', { method: 'POST', body: { phone, gender, vehicleType, vehiclePlate, documentReference } });
      state.user = verified.user;
      await refresh('اتبعت بياناتك للمراجعة. الطلبات هتظهر بعد الاعتماد');
    }
    if (form.id === 'fee-tier-form') {
      await api('/api/admin/fee-tiers', { method: 'POST', body: { minFare: data.minFare, maxFare: data.maxFare || null, fee: data.fee } });
      state.config = await api('/api/config'); await refresh('اتزودت شريحة الرسوم');
    }

    if (form.id === 'delete-account-form') {
      if (!confirm('متأكد؟ حذف الحساب نهائي ولا يمكن التراجع عنه.')) return;
      await api('/api/me/delete-account', { method: 'POST', body: { confirmation: data.confirmation } });
      await window.ingobiaGoogleSignOut?.().catch(() => {});
      clearSessionLocal();
      state.savedAddresses=[]; state.recentPlaces=[]; state.savedPassengers=[]; state.captainDocuments=[]; state.myComplaints=[]; state.myCoupons=null;
      clearGooglePending(); state.googleAuthState = 'idle'; googleRedirectConsumePromise = null;
      setView('home'); toast('اتحذف حسابك واتقفلت جلسات الدخول');
      return;
    }
    if (form.classList.contains('admin-document-review-form')) {
      await api(`/api/admin/documents/${form.dataset.id}/review`, { method: 'POST', body: { status: data.status, note: data.note, expiresAt: data.expiresAt ? new Date(`${data.expiresAt}T23:59:59`).toISOString() : null } });
      state.adminDocumentPreview = null;
      await refresh('اتسجل قرار مراجعة المستند وبعتناه للكابتن');
    }
    if (form.classList.contains('complaint-status-form')) {
      await api(`/api/admin/complaints/${form.dataset.id}/status`, { method: 'POST', body: { status: data.status, note: data.note, outcome: data.outcome } });
      await refresh('اتحدثت الشكوى');
    }
    if (form.classList.contains('trust-incident-form')) {
      const body = { decision: data.decision, type: data.type, severity: data.severity, note: data.note };
      if (data.restriction) body.restriction = data.restriction;
      await api(`/api/admin/incidents/${form.dataset.id}/review`, { method: 'POST', body });
      await refresh('اتسجل قرار واقعة الثقة');
    }
  } catch (error) { toast(friendlyErrorMessage(error)); }
  finally { if (submitButton) submitButton.disabled = false; }
});

// Warm Firebase on intent only: auth screen idle, pointerdown, or focus.
document.addEventListener('pointerdown', (event) => {
  if (event.target.closest?.('[data-action="google-sign-in"]')) window.ingobiaGooglePreload?.();
}, { passive: true });
document.addEventListener('focusin', (event) => {
  if (event.target.closest?.('[data-action="google-sign-in"]')) window.ingobiaGooglePreload?.();
});
boot();
