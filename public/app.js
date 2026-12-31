'use strict';

const safeStorageGet = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
const safeStorageSet = (key, value) => { try { localStorage.setItem(key, value); return localStorage.getItem(key) === value; } catch { return false; } };
const safeStorageRemove = (key) => { try { localStorage.removeItem(key); } catch { /* storage unavailable */ } };

const savedLocation = (() => {
  try { return JSON.parse(safeStorageGet('ingobia_location') || 'null'); } catch { return null; }
})();
const savedDraft = (() => {
  try { return JSON.parse(safeStorageGet('ingobia_order_draft') || 'null'); } catch { return null; }
})();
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
const state = {
  token: safeStorageGet('ingobia_token') || '',
  apiBase: window.CAPTAIN_INGOBIA_API_BASE || '', // api-config.js is authoritative; stale overrides are cleared there
  user: null, points: null, notifications: [], unreadNotifications: 0, config: null,
  view: routeViewFromPath() || (new URLSearchParams(location.search).has('service') ? 'create' : 'home'),
  registerRole: 'customer', captainDocuments: [], captainDocumentUploadsEnabled: false, myComplaints: [], adminDocumentPreview: null,
  myOrders: [], openOrders: [], deliveryCodes: {}, myCoupons: null, couponRedeemAttempt: null, pointPurchaseAttempt: null, savedPassengers: [], savedAddresses: [], recentPlaces: [], rankings: [], admin: null, places: [], placesAttribution: '', geoStatus: {}, addressPin: null,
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
async function api(path, options = {}) {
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
      headers: { 'Content-Type': 'application/json', ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}) },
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
  return data;
}
const formData = (form) => Object.fromEntries(new FormData(form).entries());
const viewRoutes = { privacy: '/privacy', customerTerms: '/customer-terms', captainGuide: '/captain-guide', trust: '/trust', accountDeletion: '/account-deletion' };
function setView(view) {
  state.view = view;
  const route = viewRoutes[view] || '/';
  if (location.pathname !== route) history.pushState({ view }, '', route);
  render(false);
  window.scrollTo({ top: 0 });
  const heading = document.querySelector('#main-content h1');
  if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
  else document.getElementById('main-content')?.focus({ preventScroll: true });
}
window.addEventListener('popstate', () => {
  state.view = routeViewFromPath() || 'home';
  render();
});
function saveDraft() { safeStorageSet('ingobia_order_draft', JSON.stringify(state.draft)); }
function startCreate(patch = {}, step = 1) {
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
    result = await api('/api/auth/google', {
      method: 'POST',
      body: { idToken, role },
      timeoutMs: 15000,
    });
    perfMark('google-exchange-end');
    if (!result?.token || !result?.user?.id || !result?.user?.role) {
      const error = new Error('تعذر إكمال الدخول دلوقتي. جرّب تاني بعد لحظات.');
      error.code = 'google_backend_unavailable';
      throw error;
    }
  } catch (error) {
    state.googleAuthState = 'failed';
    state.googleAuthError = googleErrorMessage(error);
    throw error;
  }
  // Backend success is the commit point. A later orders/profile refresh
  // failure must never turn a completed sign-in into another Google loop.
  state.googleAuthState = 'done';
  state.token = result.token; state.user = result.user; state.points = result.points;
  const sessionPersisted = safeStorageSet('ingobia_token', state.token);
  notifyAuthChanged();
  if (!sessionPersisted) {
    // Keep the in-memory session for this page, but never pretend a reload
    // will stay signed in when the browser blocks storage.
    state.googleAuthError = 'دخلت حسابك، لكن المتصفح مانع حفظ الجلسة بعد إعادة الفتح.';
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
    const googleReturn = readGooglePending() ? consumeGoogleRedirect() : Promise.resolve();
    const configPromise = api('/api/config');
    await googleReturn;
    const [configResult, meResult] = await Promise.allSettled([
      configPromise,
      state.token && state.googleAuthState !== 'done' ? loadMe() : Promise.resolve(),
    ]);
    if (configResult.status === 'fulfilled') state.config = configResult.value;
    const bootError = [configResult, meResult].find((result) => result.status === 'rejected');
    if (bootError) throw bootError.reason;
    if (state.user && state.googleAuthState !== 'done') await loadOrders();
  } catch (error) { toast(friendlyErrorMessage(error)); }
  render();
  // Rankings are below-the-fold social proof, never a boot blocker.
  whenIdle(() => {
    loadRankings().then(() => {
      if (state.view === 'home' || state.view === 'rankings') render(false);
    }).catch(() => {});
  }, 2500);
  setInterval(async () => {
    if (!state.user || document.hidden) return;
    try {
      await loadMe(); await loadOrders();
      const editing = document.activeElement?.matches?.('input,textarea,select');
      if (!editing) render(false);
    } catch { /* keep current screen */ }
  }, 20000);
}
async function loadMe() {
  let data;
  try { data = await api('/api/me'); }
  catch (error) {
    if (error?.status === 401) { state.token = ''; state.user = null; safeStorageRemove('ingobia_token'); window.ingobiaNativeNotifications?.forgetLocal?.(); notifyAuthChanged(); }
    throw error;
  }
  state.user = data.user; state.points = data.points; state.notifications = data.notifications || []; state.unreadNotifications = data.unreadNotifications ?? state.notifications.filter((n) => !n.is_read).length;
}
let loadOrdersInFlight = null;
function loadOrders() {
  if (loadOrdersInFlight) return loadOrdersInFlight;
  loadOrdersInFlight = loadOrdersOnce().finally(() => { loadOrdersInFlight = null; });
  return loadOrdersInFlight;
}
async function loadOrdersOnce() {
  // All role data is independent of the orders list; fetch in parallel so a
  // signed-in boot costs one latency round instead of up to six sequential.
  const customerExtras = state.user?.role === 'customer'
    ? Promise.all([
      api('/api/me/passengers').catch(() => ({ passengers: [] })),
      api('/api/me/addresses').catch(() => ({ addresses: [] })),
      api('/api/me/recent-places?limit=8').catch(() => ({ places: [] })),
    ])
    : Promise.resolve(null);
  const captainExtras = state.user?.role === 'captain'
    ? Promise.all([
      state.user.verificationStatus === 'verified'
        ? api('/api/orders/open')
        : Promise.resolve({ orders: [], points: state.points }),
      api('/api/me/documents').catch(() => ({ documents: [], uploadsEnabled: false })),
    ])
    : Promise.resolve(null);
  const complaintsPromise = state.user && ['customer','captain'].includes(state.user.role)
    ? api('/api/me/complaints').catch(() => ({ complaints: [] }))
    : Promise.resolve(null);
  const couponsPromise = state.user && ['customer','captain'].includes(state.user.role)
    ? api('/api/me/coupons').catch(() => null)
    : Promise.resolve(null);
  const adminPromise = PRIVILEGED_ROLES.includes(state.user?.role)
    ? api('/api/admin/dashboard')
    : Promise.resolve(null);
  const [mine, customer, captain, complaints, admin, coupons] = await Promise.all([
    api('/api/orders/mine'), customerExtras, captainExtras, complaintsPromise, adminPromise, couponsPromise,
  ]);
  state.myOrders = mine.orders || [];
  if (captain) {
    const [open, docs] = captain;
    state.openOrders = open.orders || [];
    if (open.points !== undefined) state.points = open.points;
    state.captainDocuments = docs.documents || [];
    state.captainDocumentUploadsEnabled = Boolean(docs.uploadsEnabled || state.user.captainDocumentUploadsEnabled);
  } else {
    state.openOrders = [];
    state.captainDocuments = []; state.captainDocumentUploadsEnabled = false;
  }
  if (customer) {
    const [passengers, addresses, recent] = customer;
    state.savedPassengers = passengers.passengers || [];
    state.savedAddresses = addresses.addresses || [];
    state.recentPlaces = recent.places || [];
  } else { state.savedPassengers = []; state.savedAddresses = []; state.recentPlaces = []; }
  state.myComplaints = complaints?.complaints || [];
  state.myCoupons = coupons || null;
  state.admin = admin || null;
}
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
  const authScreen = !state.user && ['auth', 'orders', 'profile', 'points', 'admin'].includes(state.view);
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
      <button data-view="${view}" class="${state.view === view ? 'active' : ''} ${view === 'create' ? 'center-action' : ''}" ${state.view === view ? 'aria-current="page"' : ''}>${icon(ic)}<span>${label}</span></button>`).join('')}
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
function pinConfirmation(prefix, label) {
  const d = state.draft;
  const status = state.geoStatus[prefix];
  return `${status ? `<p class="geo-status ${status.kind || ''}" role="status">${esc(status.message)}</p>` : ''}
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
      ${state.geoStatus.home ? `<p class="geo-status ${state.geoStatus.home.kind || ''}" role="status">${esc(state.geoStatus.home.message)}</p>` : ''}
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
    </section>`;
}
function captainHome() {
  const assigned = state.myOrders.filter((o) => isActive(o) && o.captain?.id === state.user.id);
  const completed = state.myOrders.filter((o) => o.status === 'completed' && o.captain?.id === state.user.id);
  const net = completed.reduce((sum, o) => sum + Number(o.finalFare || 0) - Number(o.platformFee || 0), 0);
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
    </section>`;
}
function openOrderPreview(order) {
  const calc = netForFare(Number(order.proposedFare));
  return `<article class="open-preview"><div><b>${esc(order.details)}</b><small>${esc(order.placeName)} ← ${esc(order.dropoffAddress)}</small></div>
    <div class="preview-money"><b>${egp(order.proposedFare)}</b><small>${calc ? `صافيك ${egp(calc.net)}` : 'الصافي غير محدد'}</small></div>
    <button class="btn small-btn" data-view="orders">شوف الطلب</button></article>`;
}
function adminHome() {
  const d = { users: [], orders: [], complaints: [], fraudFlags: [], ...state.admin };
  const label = ROLE_LABELS[state.user.role] || 'الإدارة';
  return `<section class="page-title"><small>${label}</small><h1>أهلًا ${esc(state.user.name)}</h1></section>
    ${d ? `<section class="stat-grid">
      <button class="stat-card" data-view="admin"><b>${d.stats.pendingCaptains}</b><small>تحقق مستني</small></button>
      <button class="stat-card" data-view="admin"><b>${d.stats.openComplaints}</b><small>شكاوى مفتوحة</small></button>
      <button class="stat-card" data-view="orders"><b>${d.stats.orders}</b><small>كل الطلبات</small></button>
    </section>` : ''}
    <button class="btn wide" data-view="admin">افتح ${label}</button>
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
      <div>${icon('pin')}<span><small>${order.type === 'ride' ? 'الركوب من' : order.type === 'purchase' ? 'من' : 'استلام من'}</small><b>${esc(order.type === 'ride' ? order.pickupAddress : order.placeName)}</b>${order.type === 'ride' ? `<small>${order.passengerCount || 1} راكب${order.stops ? ` · توقف: ${esc(order.stops)}` : ''}</small>` : `<small>${esc(order.pickupAddress)}</small>`}</span></div>
      <div>${icon('home')}<span><small>${order.type === 'ride' ? 'الوجهة' : 'توصيل إلى'}</small><b>${esc(order.dropoffAddress)}</b>${order.distanceKm !== null && order.distanceKm !== undefined ? `<small>${order.distanceKm} كم مستقيمة تقريبية، ليست مسافة الطريق أو وقت الوصول</small>` : ''}${order.distanceFromCaptainKm !== null && order.distanceFromCaptainKm !== undefined ? `<small>يبعد عنك ${order.distanceFromCaptainKm} كم مستقيمة تقريبية، ليست وقت وصول</small>` : ''}</span></div>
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
      : `<section>${sectionHead('متاحة دلوقتي')}${state.openOrders.length ? state.openOrders.map((o) => orderCard(o, 'open')).join('') : '<div class="empty-card"><b>مفيش طلبات دلوقتي</b><small>الجديد هيظهر هنا.</small></div>'}</section>`}` : ''}
    <div class="filter-tabs" role="group" aria-label="تصفية الطلبات">
      ${[['active', 'شغالة'], ['done', 'خلصت'], ['all', 'الكل']].map(([value, label]) => `<button data-orders-filter="${value}" class="${state.ordersFilter === value ? 'active' : ''}" aria-pressed="${state.ordersFilter === value}">${label}</button>`).join('')}
    </div>
    <section>${sectionHead(state.user.role === 'captain' ? 'طلباتي' : 'سجل الطلبات')}
    ${mine.length ? mine.map((o) => orderCard(o)).join('') : `<div class="empty-card"><b>${state.ordersFilter === 'active' ? 'مفيش طلب شغال' : 'مفيش طلبات هنا'}</b>${state.user.role === 'customer' ? '<button class="btn" data-view="create">اطلب دلوقتي</button>' : ''}</div>`}</section>`;
}

function pointsView() {
  if (state.user?.role !== 'captain') return '<div class="empty-card"><b>دي صفحة الكباتن</b></div>';
  const p = state.points || {};
  const completed = state.myOrders.filter((o) => o.status === 'completed' && o.captain?.id === state.user.id);
  const gross = completed.reduce((sum, o) => sum + Number(o.finalFare || 0), 0);
  const fees = completed.reduce((sum, o) => sum + Number(o.platformFee || 0), 0);
  return `<section class="page-title"><h1>أرباحي ونقاطي</h1></section>
    <section class="earnings-card"><small>صافي طلبات خلصت</small><b>${egp(gross - fees)}</b>
      <div><span>أجور ${egp(gross)}</span><span>رسوم منصة ${egp(fees)}</span><span>${completed.length} طلب</span></div></section>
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
        ${state.geoStatus.address ? `<p class="geo-status ${state.geoStatus.address.kind || ''}" role="status">${esc(state.geoStatus.address.message)}</p>` : ''}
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
  return `<section class="form-card"><h2>الكوبونات</h2>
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
        menuRow('notifications', 'bell', 'الإشعارات', state.unreadNotifications ? `${state.unreadNotifications} جديدة` : '')
        + menuRow('myComplaints', 'orders', 'شكاواي')
        + menuRow('myTrust', 'shield', 'الثقة')
        + menuRow('coupons', 'star', 'الكوبونات', state.myCoupons?.fareCreditBalance ? `رصيد أجرة ${egp(state.myCoupons.fareCreditBalance)}` : 'فعّل كود هدية'))
      + profileGroup('المساعدة والسياسات', menuRow('helpPolicies', 'shield', 'المساعدة والسياسات', 'الخصوصية والبنود ودليل الكباتن'))
      + `<section class="menu-card profile-group">${downloadRow}</section>`;
  } else {
    groups = `<section class="menu-card profile-group">
      ${PRIVILEGED_ROLES.includes(state.user.role) ? menuRow('admin', 'shield', ROLE_LABELS[state.user.role], state.user.role === 'support' ? 'شكاوى ونزاعات' : state.user.role === 'developer' ? 'تقارير وتدقيق وحالة الخدمات' : 'تحقق وشكاوى ورسوم') : ''}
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
function adminView() {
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
      ${d.users.map((u) => `<tr><td>${esc(u.name)}</td><td>${esc(ROLE_LABELS[u.role] || u.role)}${u.multiRoleEnabled ? `<small>أساسي: ${esc(ROLE_LABELS[u.baseRole] || u.baseRole)}</small>` : ''}</td><td>${u.gender === 'female' ? 'أنثى' : u.gender === 'male' ? 'ذكر' : 'غير مسجل'}</td><td>${esc(u.phone || '—')}</td><td>${esc(u.status)} / ${esc(verificationLabel(u.verificationStatus))}${u.verificationDocumentReference ? `<small>مستند: ${esc(u.verificationDocumentReference)}</small>` : ''}${u.verificationNote ? `<small>${esc(u.verificationNote)}</small>` : ''}${u.orderSuspension ? `<small>إيقاف طلبات حتى ${esc(u.orderSuspension.until)} — ${esc(u.orderSuspension.reason || '')}</small>` : ''}${u.trust ? `<small>الثقة: ${u.trust.score === null ? 'جديد' : `${u.trust.score}/100`} · ${esc(u.trust.label)}${u.trust.probation?.active ? ` · متابعة حتى ${esc(u.trust.probation.until)} (${esc(u.trust.probation.restriction)})` : ''}</small>` : ''}</td><td>
        ${isAdmin && (u.role === 'captain' || u.grantedRoles?.includes('captain')) && u.verificationStatus === 'pending' ? `<span class="actions"><button class="btn light small-btn" data-action="admin-verify" data-user="${u.id}">اعتمد</button><button class="btn light small-btn" data-action="admin-request-verification-changes" data-user="${u.id}">اطلب تعديل</button><button class="btn danger small-btn" data-action="admin-reject-verification" data-user="${u.id}">ارفض التحقق</button></span>` : ''}
        ${isAdmin && u.orderSuspension ? `<button class="btn light small-btn" data-action="admin-lift-order-suspension" data-user="${u.id}">رفع إيقاف الطلبات</button>` : ''}
        ${isAdmin && u.trust?.probation?.active ? `<button class="btn light small-btn" data-action="admin-lift-trust-probation" data-user="${u.id}">رفع متابعة الثقة</button>` : ''}
        ${isAdmin && !PRIVILEGED_ROLES.includes(u.baseRole) && !u.grantedRoles?.some((role) => PRIVILEGED_ROLES.includes(role)) ? `<button class="btn ${u.status === 'active' ? 'danger' : 'light'} small-btn" data-action="${u.status === 'active' ? 'admin-suspend' : 'admin-activate'}" data-user="${u.id}">${u.status === 'active' ? 'إيقاف' : 'تفعيل'}</button>` : ''}
      </td></tr>`).join('')}</tbody></table></div></section>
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
      ${(d.ledger || []).slice(0, 30).map((row) => `<tr><td>${esc(row.type)}</td><td>${egp(row.amount)}</td><td>${esc(row.reference)}</td></tr>`).join('') || '<tr><td colspan="3">مفيش حركات لسه</td></tr>'}
      </tbody></table></div></section>` : ''}
    <section class="form-card"><h2>سجل التدقيق</h2><div class="table-scroll"><table>
      <thead><tr><th>الوقت</th><th>الكيان</th><th>الإجراء</th></tr></thead><tbody>
      ${(d.audit || []).slice(0, 30).map((a) => `<tr><td>${esc(a.created_at)}</td><td>${esc(a.entity)}</td><td>${esc(a.action)}</td></tr>`).join('')}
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
    <p>لا نطلب موقع جهازك إلا عند اختيارك زر تحديد الموقع. يمكنك كتابة العنوان يدويًا بدلًا من ذلك. تُستخدم إحداثيات الاستلام والتوصيل أو الركوب والوجهة لتنفيذ الطلب وحساب المسافة عند توفرها.</p>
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
  };
  try {
    app.innerHTML = shell((views[state.view] || homeView)());
  } catch (error) {
    console.error('Ingobia render failed', error);
    try { app.innerHTML = bootFallback(); } catch { /* static index fallback remains visible */ }
    return;
  }
  if (selector) { try { document.querySelector(selector)?.focus({ preventScroll: true }); } catch { /* focus is optional */ } }
}
function idempotencyKey() {
  return globalThis.crypto?.randomUUID ? crypto.randomUUID() : `key-${Date.now()}-${Math.random()}`;
}
function setSavedLocation(label, lat = '', lng = '', pinConfirmed = false) {
  state.location = { label, lat, lng, pinConfirmed };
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
function geolocate(prefix) {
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
  navigator.geolocation.getCurrentPosition((position) => {
    const lat = position.coords.latitude; const lng = position.coords.longitude;
    const accuracy = Number.isFinite(position.coords.accuracy) ? position.coords.accuracy : '';
    const accuracyText = accuracy ? ` دقة الموقع حوالي ${Math.round(accuracy)} متر.` : '';
    if (prefix === 'home') {
      setSavedLocation('موقعي الحالي', lat, lng, false);
      state.geoStatus.home = { kind: 'success', message: `اتحدد موقعك.${accuracyText} أكّد الدبوس داخل الطلب قبل الإرسال، أو عدّل العنوان يدويًا.` };
      state.locationEdit = true; render(false); toast('اتحدد موقعك. راجع العنوان');
      return;
    }
    if (prefix === 'address') {
      state.addressPin = { lat, lng, accuracy };
      state.geoStatus.address = { kind: 'success', message: `اتحدد دبوس العنوان.${accuracyText} اكتب العنوان وأكّد الدبوس قبل الحفظ.` };
      render(false); document.querySelector('#saved-address-form [name="address"]')?.focus(); return;
    }
    syncDraftFromForm();
    state.draft[`${prefix}Lat`] = lat;
    state.draft[`${prefix}Lng`] = lng;
    state.draft[`${prefix}Accuracy`] = accuracy;
    state.draft[`${prefix}PinConfirmed`] = '';
    state.draft[`${prefix}SavedAddressId`] = '';
    if (!state.draft[`${prefix}Address`]) state.draft[`${prefix}Address`] = `موقع GPS: ${lat.toFixed(6)}, ${lng.toFixed(6)}`;
    state.geoStatus[prefix] = { kind: 'success', message: `اتحدد موقعك.${accuracyText} راجع العنوان المكتوب وأكّد الدبوس.` };
    saveDraft(); render(false);
    document.getElementById(`${prefix}-pin-confirmed`)?.focus();
  }, (error) => {
    const message = geoErrorMessage(error);
    state.geoStatus[prefix] = { kind: 'error', message };
    toast(message); render(false);
    const target = prefix === 'home' ? document.getElementById('manual-location')
      : prefix === 'address' ? document.querySelector('#saved-address-form [name="address"]')
      : document.getElementById(`${prefix}-address`);
    target?.focus();
  }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 });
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

document.addEventListener('change', (event) => {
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
        [prefix+'PinConfirmed']: place.pinConfirmed ? '1' : '', [prefix+'SavedAddressId']: '', [prefix+'Accuracy']: '' };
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
        dropoffAddress: order.dropoffAddress, dropoffLat: order.dropoffLat || '', dropoffLng: order.dropoffLng || '', pickupPinConfirmed: order.pickupPinConfirmed?'1':'', dropoffPinConfirmed: order.dropoffPinConfirmed?'1':'', pickupSavedAddressId:'', dropoffSavedAddressId:'',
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
      syncDraftFromForm();
      if (state.createStep > 1) { state.createStep -= 1; render(); } else setView('home');
      return;
    }
    if (action === 'create-prev') { syncDraftFromForm(); state.createStep -= 1; render(); return; }
    if (action === 'create-next') {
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
    button.disabled = true;
    if (action === 'switch-role') {
      const result = await api('/api/me/active-role', { method: 'POST', body: { role: button.dataset.role } });
      // Role switch rotates the session token; adopt the replacement or the
      // next request would use the revoked token.
      if (result.token) { state.token = result.token; safeStorageSet('ingobia_token', state.token); }
      state.user = result.user; state.points = result.points; state.admin = null; state.adminDocumentPreview = null;
      await loadOrders();
      if (state.user.role === 'captain' && captainProfileIncomplete()) setView('profile');
      else if (PRIVILEGED_ROLES.includes(state.user.role)) setView('admin');
      else setView('home');
      toast(`بقيت في وضع ${ROLE_LABELS[state.user.role] || state.user.role}`);
      return;
    }
    if (action === 'logout') {
      await window.ingobiaNativeNotifications?.unregister?.().catch(() => {});
      await api('/api/auth/logout', { method: 'POST', body: {} }).catch(() => {});
      await window.ingobiaGoogleSignOut?.().catch(() => {});
      state.token=''; state.user=null; state.myOrders=[]; state.openOrders=[]; state.admin=null; state.savedAddresses=[]; state.recentPlaces=[]; state.geoStatus={}; state.addressPin=null; state.savedPassengers=[]; state.captainDocuments=[]; state.captainDocumentUploadsEnabled=false; state.myComplaints=[]; state.adminDocumentPreview=null;
      safeStorageRemove('ingobia_token'); clearGooglePending(); state.googleAuthState = 'idle'; googleRedirectConsumePromise = null; notifyAuthChanged(); setView('home');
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
      const response = await fetch(`${state.apiBase}/api/me/export`, { headers: state.token ? { Authorization: `Bearer ${state.token}` } : {} });
      if (!response.ok || !(response.headers.get('content-type') || '').includes('application/json')) throw new Error('تعذر تنزيل بياناتك دلوقتي. جرّب تاني.');
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a'); link.href = url; link.download = 'ingobia-my-data.json'; link.click(); URL.revokeObjectURL(url);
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
      const response = await fetch(`${state.apiBase}/api/admin/export/${button.dataset.dataset}.csv`, { headers: state.token ? { Authorization: `Bearer ${state.token}` } : {} });
      if (!response.ok) throw new Error('تعذر تنزيل التقرير');
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a'); link.href = url; link.download = `ingobia-${button.dataset.dataset}.csv`; link.click(); URL.revokeObjectURL(url);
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
      state.token=''; state.user=null; state.myOrders=[]; state.openOrders=[]; state.admin=null; state.savedAddresses=[]; state.recentPlaces=[]; state.savedPassengers=[]; state.captainDocuments=[]; state.myComplaints=[]; state.adminDocumentPreview=null;
      safeStorageRemove('ingobia_token'); clearGooglePending(); state.googleAuthState = 'idle'; googleRedirectConsumePromise = null; window.ingobiaNativeNotifications?.forgetLocal?.(); notifyAuthChanged();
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
