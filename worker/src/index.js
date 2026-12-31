// Captain Ingobia production API for Cloudflare Workers + D1.
// Single-file ES module, no npm dependencies. The Node/SQLite server remains
// the local-development implementation; this Worker preserves its public API.

export const MIN_CAPTAIN_FARE = 30;
export const FREE_NEGOTIATIONS_PER_DAY = 3;
export const EXTRA_NEGOTIATION_PRICE = 5;
export const REFERRAL_EXEMPT_ORDERS = 15;
export const RANKING_MIN_COMPLETED = 50;
export const RIDE_VEHICLE_CAPACITY = { taxi: 4, private_car: 4, microbus: 14, motorcycle: 1 };
export const WASLNY_SAFETY_REASON = 'الموتسيكل في وصلني لنفس النوع فقط: الراكب مع كابتن راجل والراكبة مع كابتن ست';
export const LEGAL_DOCUMENTS={privacy:{version:'2026-12-30.1',updatedAt:'2026-12-30'},customerTerms:{version:'2026-12-30.1',updatedAt:'2026-12-30'},captainGuide:{version:'2026-12-30.1',updatedAt:'2026-12-30'}};
export const COMPLAINT_SLA_HOURS=72;
export const CAPTAIN_DOCUMENT_TYPES=['national_id','driving_license','vehicle_license','vehicle_photo'];
export const TRUST_NEW_COMPLETED = 3;
export const TRUST_LIMITED_PURCHASE_EGP = 500;
export const TRUST_INCIDENT_TYPES = ['theft','fraud','safety','damage','delay','no_show','abuse','payment','quality','other'];
export const TRUST_SEVERITIES = ['minor','medium','serious'];
export const DEFAULT_FEE_TIERS = [
  { minFare: 30, maxFare: 49, fee: 0 },
  { minFare: 50, maxFare: 100, fee: 10 },
  { minFare: 101, maxFare: 200, fee: 15 },
];
// Refresh-token transport split (Node parity): browsers only ever receive
// the refresh credential as an HttpOnly cookie, never JSON/localStorage.
// The Android app (Capacitor WebView origin, or a non-browser client with
// no Origin to forge) uses Bearer + Android Keystore storage.
const NATIVE_CLIENT_ORIGINS = new Set(['https://localhost', 'capacitor://localhost']);
export function isNativeTokenClient(origin, clientHeader) {
  return NATIVE_CLIENT_ORIGINS.has(origin) || (!origin && clientHeader === 'android');
}
function nativeTokenClient(request) {
  return isNativeTokenClient(request.headers.get('Origin'), request.headers.get('x-ingobia-client'));
}
// Rotated-out refresh replay inside this window = concurrent-refresh race
// (retryable 409, session survives); after it = theft, revoke that device
// session only.
const REFRESH_REUSE_GRACE_MS = 60 * 1000;
export const SESSION_IDLE_MS = 1000 * 60 * 60 * 24 * 30;
export const SESSION_ABSOLUTE_MS = 1000 * 60 * 60 * 24 * 180;
export const REFRESH_ABSOLUTE_MS = SESSION_ABSOLUTE_MS;
const SESSION_COOKIE = '__Host-ingobia_session';
const LEGACY_SESSION_COOKIE = 'ingobia_session';
const REFRESH_COOKIE = '__Host-ingobia_refresh';
const LEGACY_REFRESH_COOKIE = 'ingobia_refresh';
export const CAPABILITY_CATALOG = [
  ['dashboard.view','لوحة المتابعة','عام'],['users.view','عرض المستخدمين','المستخدمون'],['users.view_limited','عرض محدود للمستخدمين','المستخدمون'],
  ['users.manage','إدارة الحسابات','المستخدمون'],['users.mode','تبديل وضع الحساب','المستخدمون'],['users.ban','الحظر والإغلاق','المستخدمون'],
  ['users.sessions','إنهاء جلسات المستخدمين','المستخدمون'],['verification.review','مراجعة التحقق','التحقق'],['documents.view','عرض المستندات','التحقق'],['documents.review','مراجعة المستندات','التحقق'],
  ['orders.view','عرض الطلبات','الطلبات'],['orders.view_limited','عرض محدود للطلبات','الطلبات'],['orders.manage','إدارة الطلبات','الطلبات'],
  ['complaints.view','عرض الشكاوى','الدعم'],['complaints.manage','معالجة الشكاوى','الدعم'],['support.view','صندوق شات الدعم','الدعم'],['support.reply','الرد في شات الدعم','الدعم'],['support.assign','تعيين وتحويل المحادثات','الدعم'],['support.notes','ملاحظات داخلية','الدعم'],['support.manage','إدارة شات الدعم','الدعم'],['support.contact','التواصل الاستباقي مع العملاء والكباتن','الدعم'],['support.escalate','تصعيد للمدير','الدعم'],
  ['accounting.view','عرض المحاسبة','المحاسبة'],['accounting.adjust','تسويات محاسبية','المحاسبة'],['accounting.export','تصدير المحاسبة','المحاسبة'],
  ['fees.view','عرض الرسوم','الرسوم'],['fees.exempt','منح إعفاءات الرسوم','الرسوم'],['fees.adjust','تعديل رسم طلب','الرسوم'],['fees.tiers','شرائح الرسوم','الرسوم'],
  ['points.manage','إدارة النقاط والشراء','النقاط'],['coupons.view','عرض الكوبونات','الكوبونات'],['coupons.manage','إنشاء وتعديل الكوبونات','الكوبونات'],
  ['referrals.manage','إدارة الدعوات','الدعوات'],['trust.manage','الثقة والوقائع','الثقة'],['rank.view','عرض المستويات','الثقة'],
  ['notifications.send','إرسال إشعارات','الإشعارات'],['exports.users','تصدير المستخدمين','التصدير'],['exports.orders','تصدير الطلبات','التصدير'],['exports.ledger','تصدير السجل المالي','التصدير'],['exports.complaints','تصدير الشكاوى','التصدير'],
  ['audit.view','عرض سجل التدقيق','النظام'],['settings.view','عرض إعدادات النظام','النظام'],['settings.manage','تعديل إعدادات النظام','النظام'],['capabilities.manage','منح الصلاحيات','النظام'],['system.manage','إدارة النظام','النظام'],
];
export const CAPABILITY_KEYS = CAPABILITY_CATALOG.map(([key]) => key);
export const ROLE_CAPABILITY_DEFAULTS = {
  admin: CAPABILITY_KEYS.filter((k) => !['capabilities.manage','system.manage','settings.manage'].includes(k)),
  support: ['dashboard.view','users.view_limited','users.ban','orders.view_limited','orders.manage','complaints.view','complaints.manage','support.view','support.reply','support.assign','support.notes','support.manage','support.contact','support.escalate','fees.adjust','notifications.send','rank.view'],
  developer: CAPABILITY_KEYS,
};
const CAPABILITY_GRANT_MAX_MS = 90 * 24 * 60 * 60 * 1000;
const FEE_RELIEF_LEDGER_TYPES = ['fee_waiver','fee_reduction','fee_refund','fee_adjustment','fee_exemption_applied'];

export const SWITCHABLE_ROLES = ['customer', 'captain', 'admin', 'support', 'developer'];
export const PRIVILEGED_ROLES = ['admin', 'support', 'developer'];
const ROLE_GRANT_MAX_MS = 90 * 24 * 60 * 60 * 1000;
function rawGrantedRoles(user) {
  if (!user || !(user.multi_role_enabled === 1 || user.multi_role_enabled === true)) return [];
  let parsed = [];
  try { parsed = Array.isArray(user.granted_roles) ? user.granted_roles : JSON.parse(user.granted_roles || '[]'); } catch { parsed = []; }
  if (!Array.isArray(parsed)) return [];
  return [...new Set(parsed.filter((role) => SWITCHABLE_ROLES.includes(role)))];
}
function roleGrantExpiries(user) {
  let parsed = {};
  try {
    parsed = user?.granted_role_expiries && typeof user.granted_role_expiries === 'object'
      ? user.granted_role_expiries : JSON.parse(user?.granted_role_expiries || '{}');
  } catch { parsed = {}; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  const out = {};
  for (const [role, value] of Object.entries(parsed)) {
    if (SWITCHABLE_ROLES.includes(role) && typeof value === 'string' && value) out[role] = value;
  }
  return out;
}
// Temporary role grants: an expiry entry applies to every granted role except
// the account base role (users.role), which is the permanent identity. An
// expired (or malformed) expiry fails closed: the role stops being granted
// immediately, so effectiveRole demotes live sessions to the fallback role
// instead of letting a stale session active_role keep privileged access.
export function grantedRoles(user, now = Date.now()) {
  const expiries = roleGrantExpiries(user);
  return rawGrantedRoles(user).filter((role) => {
    if (role === baseRole(user) || !expiries[role]) return true;
    return Date.parse(expiries[role]) > now;
  });
}
function activeRoleGrantExpiries(user, roles = grantedRoles(user)) {
  const expiries = roleGrantExpiries(user);
  const out = {};
  for (const role of roles) {
    if (role !== baseRole(user) && expiries[role] && Date.parse(expiries[role]) > Date.now()) {
      out[role] = new Date(expiries[role]).toISOString();
    }
  }
  return out;
}
function expiredGrantedRoles(user, now = Date.now()) {
  const granted = new Set(grantedRoles(user, now));
  return rawGrantedRoles(user).filter((role) => role !== baseRole(user) && !granted.has(role));
}
// Build the expiry map for a mode/multi-role reshape. A NEW privileged
// (admin/support/developer) role beyond the account base always needs an
// explicit decision: a future expiry at most 90 days out, or an explicit
// null (permanent) that only a developer actor may choose. Omitting expiry
// on a reshape preserves an already-active grant exactly as it is — an
// unexpired temporary grant keeps its original date (never silently
// extended or made permanent) and an existing permanent grant stays —
// while expiresAt applies to every non-base role and roleExpiresAt
// overrides it per role.
function roleGrantExpiryPlan(body, target, roles, base, actorRole) {
  const now = Date.now();
  const existing = roleGrantExpiries(target);
  const activeGranted = new Set(grantedRoles(target, now));
  const plan = {};
  for (const role of roles) {
    if (role !== base && existing[role] && Date.parse(existing[role]) > now) {
      plan[role] = new Date(existing[role]).toISOString();
    }
  }
  if (body && body.roleExpiresAt !== undefined
    && (!body.roleExpiresAt || typeof body.roleExpiresAt !== 'object' || Array.isArray(body.roleExpiresAt))) {
    throw httpError(422, 'بيانات انتهاء منح الأدوار غير صحيحة', 'role_grant_expiry_invalid');
  }
  const hasGlobal = Boolean(body && Object.prototype.hasOwnProperty.call(body, 'expiresAt') && body.expiresAt !== undefined);
  const explicitFor = (role) => {
    if (body?.roleExpiresAt && Object.prototype.hasOwnProperty.call(body.roleExpiresAt, role)
      && body.roleExpiresAt[role] !== undefined) return { explicit: true, value: body.roleExpiresAt[role] };
    if (hasGlobal) return { explicit: true, value: body.expiresAt };
    return { explicit: false, value: undefined };
  };
  for (const role of roles) {
    if (role === base) continue;
    const { explicit, value } = explicitFor(role);
    if (!explicit) {
      if (PRIVILEGED_ROLES.includes(role) && !activeGranted.has(role)) {
        throw httpError(422, 'حدد تاريخ انتهاء الدور الإداري الإضافي خلال 90 يومًا', 'role_grant_expiry_required');
      }
      continue;
    }
    if (value === null) {
      if (PRIVILEGED_ROLES.includes(role) && actorRole !== 'developer') {
        throw httpError(403, 'منح دور إداري دائم للمطور فقط', 'role_grant_permanent_developer_only');
      }
      delete plan[role];
      continue;
    }
    const ms = Date.parse(value);
    if (!(ms > now)) throw httpError(422, 'تاريخ انتهاء منح الدور غير صحيح', 'role_grant_expiry_invalid');
    if (ms > now + ROLE_GRANT_MAX_MS) throw httpError(422, 'منح الدور المؤقت بحد أقصى 90 يومًا', 'role_grant_expiry_too_long');
    plan[role] = new Date(ms).toISOString();
  }
  return Object.keys(plan).length ? JSON.stringify(plan) : null;
}
export function baseRole(user) { return user?.base_role || user?.role || 'customer'; }
export function effectiveRole(user, sessionRole) {
  if (!user) return null;
  const granted = grantedRoles(user);
  if (SWITCHABLE_ROLES.includes(sessionRole)
    && (sessionRole === baseRole(user) || granted.includes(sessionRole))) return sessionRole;
  return granted.includes(user.active_role) ? user.active_role : baseRole(user);
}
export function withEffectiveRole(user, sessionRole) {
  if (!user) return null;
  const role = effectiveRole(user, sessionRole);
  return { ...user, base_role: baseRole(user), role, active_role: role };
}
export function hasGrantedRole(user, role) {
  return baseRole(user) === role || grantedRoles(user).includes(role);
}
const MAX_JSON_BYTES = 3_500_000;
export const APP_VERSION = '0.1.0';
export const androidAppConfig = (env = {}) => ({
  latestVersionCode: Number(env.ANDROID_LATEST_VERSION_CODE || 4),
  latestVersionName: env.ANDROID_LATEST_VERSION_NAME || '1.3',
  downloadUrl: env.ANDROID_DOWNLOAD_URL || 'https://ingobia.pages.dev/download/captain-ingobia.apk',
});
export const RATE_LIMITS = {
  register: { limit: 30, windowMs: 15 * 60 * 1000 },
  login: { limit: 20, windowMs: 15 * 60 * 1000 },
  'login-identity': { limit: 10, windowMs: 15 * 60 * 1000 },
  google: { limit: 30, windowMs: 15 * 60 * 1000 },
  orders: { limit: 30, windowMs: 60 * 60 * 1000 },
  offers: { limit: 120, windowMs: 60 * 60 * 1000 },
  'point-purchase': { limit: 20, windowMs: 60 * 60 * 1000 },
  'phone-verification': { limit: 10, windowMs: 15 * 60 * 1000 },
  webhook: { limit: 300, windowMs: 15 * 60 * 1000 },
  places: { limit: 60, windowMs: 15 * 60 * 1000 },
  admin: { limit: 300, windowMs: 15 * 60 * 1000 },
  'delivery-code': { limit: 15, windowMs: 15 * 60 * 1000 },
  'delivery-code-verify': { limit: 15, windowMs: 15 * 60 * 1000 },
  'captain-document-upload': { limit: 12, windowMs: 60 * 60 * 1000 },
  'coupon-redeem': { limit: 10, windowMs: 15 * 60 * 1000 },
  complaint: { limit: 10, windowMs: 60 * 60 * 1000 },
  'fcm-device': { limit: 30, windowMs: 60 * 60 * 1000 },
  export: { limit: 5, windowMs: 60 * 60 * 1000 },
  'admin-export': { limit: 10, windowMs: 60 * 60 * 1000 },
  'support-chat': { limit: 60, windowMs: 60 * 60 * 1000 },
  'places-reverse': { limit: 30, windowMs: 60 * 60 * 1000 },
  refresh: { limit: 120, windowMs: 15 * 60 * 1000 },
};
const SUPPORT_MESSAGE_MAX = 4000;
const SUPPORT_SUBJECT_MAX = 140;
const SUPPORT_NOTIFY_BODY = 'افتح محادثة خدمة العملاء لعرض التفاصيل.';
function supportText(value, { min = 1 } = {}) {
  const text = String(value || '').trim();
  if (text.length > SUPPORT_MESSAGE_MAX) throw httpError(422, `الرسالة أطول من الحد المسموح (${SUPPORT_MESSAGE_MAX} حرف)`, 'support_message_too_long');
  if (text.length < min) throw httpError(422, 'اكتب رسالتك', 'support_message_required');
  return text;
}
function supportCanAccess(user, thread, staff) {
  if (!thread) return false;
  if (thread.user_id === user.id) return true;
  if (!staff) return false;
  if (user.role === 'support') return !thread.assigned_to || thread.assigned_to === user.id;
  return true;
}
const requestIds = new WeakMap();
const requestEnvs = new WeakMap();
const API_CSP = "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export const nowIso = () => new Date().toISOString();
export const money = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
};
export function cairoDateKey(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(date);
}
function pinCoordinate(value) {
  return value === undefined || value === null || value === '' ? null : Number(value);
}
export function validatePin(input, prefix, label, errors) {
  const lat = pinCoordinate(input[`${prefix}Lat`]);
  const lng = pinCoordinate(input[`${prefix}Lng`]);
  const rawAccuracy = input[`${prefix}Accuracy`];
  const accuracy = rawAccuracy === undefined || rawAccuracy === null || rawAccuracy === '' ? null : Number(rawAccuracy);
  const confirmed = [true, 1, '1', 'true'].includes(input[`${prefix}PinConfirmed`]);
  if (accuracy !== null && (!Number.isFinite(accuracy) || accuracy <= 0 || accuracy > 100000)) errors.push(`دقة موقع ${label} غير صحيحة`);
  if (lat === null && lng === null) {
    if (accuracy !== null) errors.push(`دقة موقع ${label} تحتاج إحداثيات`);
    return { lat: null, lng: null, accuracy: null, pinConfirmed: false };
  }
  if (lat === null || lng === null || !Number.isFinite(lat) || !Number.isFinite(lng)
    || lat < -90 || lat > 90 || lng < -180 || lng > 180 || (lat === 0 && lng === 0)) {
    errors.push(`إحداثيات ${label} غير صحيحة`);
    return { lat: null, lng: null, accuracy: null, pinConfirmed: false };
  }
  if (!confirmed) errors.push(`أكّد دبوس ${label} قبل إرسال الطلب`);
  return { lat, lng, accuracy: accuracy === null || !Number.isFinite(accuracy) || accuracy <= 0 || accuracy > 100000 ? null : Math.round(accuracy * 10) / 10, pinConfirmed: confirmed };
}
export function validateSavedAddress(input = {}) {
  const errors = [];
  const label = String(input.label || '').trim();
  const address = String(input.address || '').trim();
  const kind = String(input.kind || 'other').trim();
  const notes = String(input.notes || '').trim() || null;
  if (label.length < 2 || label.length > 60) errors.push('اكتب اسمًا واضحًا للعنوان');
  if (address.length < 3 || address.length > 300) errors.push('اكتب العنوان كاملًا');
  if (!['home', 'work', 'other'].includes(kind)) errors.push('نوع العنوان غير صحيح');
  if (notes && notes.length > 200) errors.push('ملحوظة العنوان طويلة جدًا');
  const pin = validatePin({ savedLat: input.lat, savedLng: input.lng, savedPinConfirmed: input.pinConfirmed }, 'saved', 'العنوان المحفوظ', errors);
  return {
    ok: errors.length === 0, errors, label, address, kind, notes,
    lat: pin.lat, lng: pin.lng, pinConfirmed: pin.pinConfirmed,
    isDefault: [true, 1, '1', 'true'].includes(input.isDefault),
  };
}
export function validateOrderInput(input = {}) {
  const errors = [];
  const type = input.type;
  if (!['purchase', 'pickup_delivery', 'ride'].includes(type)) errors.push('نوع الطلب غير صحيح');
  if (input.preferredCaptainGender !== undefined && !['any','male','female'].includes(input.preferredCaptainGender)) errors.push('اختيار نوع الكابتن غير صحيح');
  const isRide = type === 'ride';
  if (!isRide && !String(input.placeName || '').trim()) errors.push('اسم المكان مطلوب');
  if (!String(input.pickupAddress || '').trim()) errors.push(isRide ? 'مكان الركوب مطلوب' : 'عنوان الاستلام مطلوب');
  if (!String(input.dropoffAddress || '').trim()) errors.push(isRide ? 'الوجهة مطلوبة' : 'عنوان التسليم مطلوب');
  if (!isRide && !String(input.details || '').trim()) errors.push('تفاصيل الغرض مطلوبة');
  const purchaseEstimate = isRide ? 0 : money(input.purchaseEstimate);
  const proposedFare = money(input.proposedFare);
  if (purchaseEstimate === null || purchaseEstimate < 0) errors.push('قيمة المشتريات غير صحيحة');
  if (proposedFare === null || proposedFare < MIN_CAPTAIN_FARE) {
    errors.push(`الحد الأدنى لأجرة الكابتن ${MIN_CAPTAIN_FARE} جنيهًا`);
  }
  let passengerCount = null;
  let vehiclePreference = null;
  let vehicleType = null;
  let stops = null;
  let passengerGender = null;
  let passengerRelationship = null;
  let passengerName = null;
  let passengerPhone = null;
  let recipientName = String(input.recipientName || '').trim() || null;
  let recipientPhone = String(input.recipientPhone || '').replace(/[\s-]/g, '') || null;
  if (recipientName && recipientName.length > 80) errors.push('اسم المستلم طويل جدًا');
  if (recipientPhone && !/^\+?\d{10,15}$/.test(recipientPhone)) errors.push('رقم هاتف المستلم غير صحيح');
  if (isRide) { recipientName = null; recipientPhone = null; }
  if (isRide) {
    vehicleType = String(input.vehicleType || input.rideVehicleType || 'taxi').trim();
    if (!Object.hasOwn(RIDE_VEHICLE_CAPACITY, vehicleType)) errors.push('نوع المركبة غير صحيح');
    passengerCount = Number(input.passengerCount ?? 1);
    const capacity = RIDE_VEHICLE_CAPACITY[vehicleType] || 4;
    if (!Number.isInteger(passengerCount) || passengerCount < 1 || passengerCount > capacity) {
      errors.push(vehicleType === 'motorcycle' ? 'الموتسيكل لراكب واحد فقط' : `عدد الركاب من 1 إلى ${capacity}`);
    }
    vehiclePreference = String(input.vehiclePreference || 'standard').trim();
    if (!['standard', 'comfort', 'family'].includes(vehiclePreference)) {
      errors.push('تفضيل السيارة غير صحيح');
    }
    stops = String(input.stops || '').trim() || null;
    if (stops && stops.length > 300) errors.push('محطات التوقف طويلة جدًا');
    passengerGender = ['male','female'].includes(input.passengerGender) ? input.passengerGender : null;
    if (input.passengerGender && !passengerGender) errors.push('اختر مين اللي هيركب: راجل أو ست');
    if (vehicleType === 'motorcycle' && !passengerGender) errors.push('مين اللي هيركب؟ اختر راجل أو ست للموتسيكل');
    passengerRelationship = String(input.passengerRelationship || '').trim() || null;
    if (passengerRelationship && !['self','son','daughter','husband','wife','relative','other'].includes(passengerRelationship)) errors.push('صلة الراكب غير صحيحة');
    passengerName = String(input.passengerName || '').trim() || null;
    if (passengerName && passengerName.length > 80) errors.push('اسم الراكب طويل جدًا');
    passengerPhone = String(input.passengerPhone || '').replace(/[\s-]/g, '') || null;
    if (passengerPhone && !/^\+?\d{10,15}$/.test(passengerPhone)) errors.push('رقم هاتف الراكب غير صحيح');
  }
  const pickupPin = validatePin(input, 'pickup', isRide ? 'مكان الركوب' : 'مكان الاستلام', errors);
  const dropoffPin = validatePin(input, 'dropoff', isRide ? 'الوجهة' : 'مكان التوصيل', errors);
  return {
    ok: errors.length === 0, errors, purchaseEstimate, proposedFare,
    passengerCount, vehiclePreference, vehicleType, stops, passengerGender, passengerRelationship, passengerName, passengerPhone, recipientName, recipientPhone,
    pickupLat: pickupPin.lat, pickupLng: pickupPin.lng, pickupPinConfirmed: pickupPin.pinConfirmed, pickupAccuracy: pickupPin.accuracy,
    dropoffLat: dropoffPin.lat, dropoffLng: dropoffPin.lng, dropoffPinConfirmed: dropoffPin.pinConfirmed, dropoffAccuracy: dropoffPin.accuracy,
    preferredCaptainGender: ['any','male','female'].includes(input.preferredCaptainGender) ? input.preferredCaptainGender : 'any',
  };
}
export function feeForFare(fare, tiers = DEFAULT_FEE_TIERS) {
  const amount = money(fare);
  if (amount === null || amount < MIN_CAPTAIN_FARE) return null;
  const tier = [...tiers].sort((a, b) => a.minFare - b.minFare)
    .find((t) => amount >= t.minFare && (t.maxFare === null || amount <= t.maxFare));
  return tier ? money(tier.fee) : null;
}
export function haversineKm(aLat, aLng, bLat, bLng) {
  const nums = [aLat, aLng, bLat, bLng].map(Number);
  if (nums.some((n) => !Number.isFinite(n)) || nums[0] < -90 || nums[0] > 90 || nums[2] < -90 || nums[2] > 90 || nums[1] < -180 || nums[1] > 180 || nums[3] < -180 || nums[3] > 180) return null;
  const [lat1, lng1, lat2, lng2] = nums;
  const rad = (deg) => (deg * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(6371 * 2 * Math.asin(Math.sqrt(h)) * 100) / 100;
}
export function approximateArea(address, fallback) {
  const parts = String(address || '').split(/[,،]/).map((part) => part.trim()).filter(Boolean)
    .filter((part) => !/^(مصر|egypt)$/i.test(part) && !/^\d+$/.test(part));
  if (parts.length < 3) return fallback;
  const area = parts.slice(-2).map((part) => part.replace(/[0-9٠-٩]/g, ' ').replace(/\s+/g, ' ').trim())
    .filter((part) => part && !/(شارع|طريق|ميدان|كوبري|عمارة|برج|شقة|دور|street|road|avenue|building)/i.test(part));
  return area.length ? `منطقة ${area.join('، ')} تقريبًا` : fallback;
}
export function trustIncidentClassification(category = '') {
  const value = String(category || '').trim().toLowerCase();
  if (['theft','steal','stolen','سرقة','سرقه'].includes(value)) return { type: 'theft', severity: 'serious' };
  if (['fraud','scam','احتيال','نصب'].includes(value)) return { type: 'fraud', severity: 'serious' };
  if (['safety','danger','سلامة','خطر'].includes(value)) return { type: 'safety', severity: 'serious' };
  if (['damage','broken','تلف','كسر'].includes(value)) return { type: 'damage', severity: 'medium' };
  if (['delay','late','تأخير','تاخير'].includes(value)) return { type: 'delay', severity: 'medium' };
  if (['no_show','noshow','absence','غياب','لم يحضر'].includes(value)) return { type: 'no_show', severity: 'medium' };
  if (['abuse','behavior','behaviour','تعامل','إساءة','اساءة'].includes(value)) return { type: 'abuse', severity: 'medium' };
  if (['payment','price','دفع','سعر'].includes(value)) return { type: 'payment', severity: 'medium' };
  if (['quality','جودة'].includes(value)) return { type: 'quality', severity: 'minor' };
  return { type: 'other', severity: 'minor' };
}

export function trustProbationPolicy(type, severity) {
  const serious = severity === 'serious' || ['theft','fraud','safety'].includes(type);
  if (serious) return { probationDays: 90, restriction: 'orders_paused', pauseDays: 30, scoreCap: 49 };
  if (severity === 'medium') return { probationDays: 30, restriction: 'limited_value', pauseDays: 0, scoreCap: 64 };
  return { probationDays: 14, restriction: 'monitoring', pauseDays: 0, scoreCap: 79 };
}

export function trustProfile(stats = {}, role = 'customer', now = new Date()) {
  const completed = Math.max(0, Number(stats.roleCompletedOrders ?? stats.completedOrders ?? 0));
  const effectiveCompleted = Math.max(0, Math.min(completed,
    Number(stats.effectiveCompletedOrders ?? completed)));
  const ratingsCount = Math.max(0, Number(stats.ratingsCount || 0));
  const ratingSum = Number(stats.ratingSum ?? (Number(stats.averageRating || 0) * ratingsCount));
  // Bayesian shrinkage: a few 5-star ratings cannot look like a long record.
  const adjustedRating = ratingsCount ? (ratingSum + 3.8 * 5) / (ratingsCount + 5) : null;
  const cancellationRate = Math.min(1, Math.max(0, Number(stats.cancellationRate || 0)));
  const timedOrders = Math.max(0, Number(stats.timedOrders || 0));
  const onTimeRate = timedOrders ? Math.min(1, Math.max(0, Number(stats.onTimeRate ?? 1))) : null;
  const accountAgeDays = Math.max(0, Number(stats.accountAgeDays || 0));
  const incidents = stats.provenIncidents || {};
  const minor = Math.max(0, Number(incidents.minor || 0));
  const medium = Math.max(0, Number(incidents.medium || 0));
  const serious = Math.max(0, Number(incidents.serious || 0));
  const provenTotal = Math.max(Number(stats.provenComplaints || 0), minor + medium + serious);
  const probationUntil = stats.probationUntil || stats.trustProbationUntil || null;
  const probationActive = Boolean(probationUntil && new Date(probationUntil) > now);
  const restriction = probationActive ? (stats.trustRestriction || 'monitoring') : 'none';
  const verifiedIdentity = Boolean(stats.verifiedIdentity);
  const phoneVerified = Boolean(stats.phoneVerified);
  const experiencePoints = 25 * Math.min(1, Math.log1p(effectiveCompleted) / Math.log1p(100));
  const ratingPoints = adjustedRating === null ? 12 : 30 * (adjustedRating / 5);
  const reliabilityPoints = 20 * (1 - cancellationRate);
  const punctualityPoints = onTimeRate === null ? 5 : 10 * onTimeRate;
  const verificationPoints = (verifiedIdentity ? 5 : 0) + (phoneVerified ? 3 : 0)
    + 2 * Math.min(1, accountAgeDays / 180);
  const cleanPoints = provenTotal ? 0 : 5;
  const incidentPenalty = Math.min(45, minor * 4 + medium * 10 + serious * 25);
  let rawScore = experiencePoints + ratingPoints + reliabilityPoints + punctualityPoints
    + verificationPoints + cleanPoints - incidentPenalty;
  if (probationActive) {
    const cap = restriction === 'orders_paused' ? 49 : restriction === 'limited_value' ? 64 : 79;
    rawScore = Math.min(rawScore, cap);
  }
  const isNew = completed < TRUST_NEW_COMPLETED;
  const score = isNew ? null : Math.max(0, Math.min(100, Math.round(rawScore)));
  let level = 'new'; let label = 'جديد';
  if (!isNew) {
    if (probationActive) { level = 'probation'; label = 'تحت المتابعة'; }
    else if (score >= 90 && completed >= 50 && serious === 0) { level = 'elite'; label = 'نخبة الثقة'; }
    else if (score >= 82 && completed >= 25) { level = 'very_trusted'; label = 'موثوق جدًا'; }
    else if (score >= 70 && completed >= 10) { level = 'trusted'; label = 'موثوق'; }
    else { level = 'building'; label = 'يبني الثقة'; }
  }
  const badges = [];
  if (isNew) badges.push({ key: 'new', label: 'جديد', detail: 'لسه بيبني سجل طلبات حقيقي' });
  if (verifiedIdentity) badges.push({ key: 'identity_verified', label: 'هوية موثقة', detail: 'الإدارة راجعت بيانات التحقق' });
  if (phoneVerified) badges.push({ key: 'phone_verified', label: 'هاتف موثق', detail: 'رقم الهاتف مؤكد' });
  if (completed >= 50) badges.push({ key: 'experienced', label: 'خبرة 50+ طلب', detail: `${completed} طلب مكتمل` });
  if (ratingsCount >= 10 && adjustedRating >= 4.7) badges.push({ key: 'top_rated', label: 'تقييم ممتاز', detail: `${ratingsCount} تقييم بعد طلبات مكتملة` });
  if (timedOrders >= 10 && onTimeRate >= 0.9) badges.push({ key: 'on_time', label: 'ملتزم بالوقت', detail: `${Math.round(onTimeRate * 100)}٪ في الوقت` });
  if (completed >= 20 && cancellationRate <= 0.03 && !probationActive) badges.push({ key: 'reliable', label: 'قليل الإلغاء', detail: 'إلغاءات ذاتية منخفضة' });
  if (probationActive) badges.push({ key: 'probation', label: 'تحت المتابعة', detail: 'بعد واقعة مثبتة ومراجعة إدارة' });
  const factors = [
    { key: 'completed', label: 'طلبات مكتملة', value: completed, detail: `${completed} طلب خلص فعلًا مع ${Number(stats.distinctCounterparties || 0)} طرف مختلف` },
    { key: 'rating', label: 'التقييم', value: adjustedRating === null ? null : Math.round(adjustedRating * 100) / 100,
      detail: ratingsCount ? `${ratingsCount} تقييم، ومتوسط معدل يمنع تضخيم العينات الصغيرة` : 'لا تقييمات بعد' },
    { key: 'cancellations', label: 'الإلغاء الذاتي', value: Math.round(cancellationRate * 100),
      detail: `${Number(stats.selfCancellations || 0)} إلغاء من صاحب الحساب` },
    { key: 'punctuality', label: 'الالتزام بالوقت', value: onTimeRate === null ? null : Math.round(onTimeRate * 100),
      detail: timedOrders ? `${timedOrders} طلب له وقت متفق عليه` : 'لا توجد طلبات موقوتة كافية' },
    { key: 'verification', label: 'التحقق وعمر الحساب', value: accountAgeDays,
      detail: `${verifiedIdentity ? 'هوية موثقة' : 'هوية غير موثقة'} · ${phoneVerified ? 'هاتف موثق' : 'هاتف غير موثق'} · حساب عمره ${accountAgeDays} يوم` },
    { key: 'incidents', label: 'وقائع مثبتة', value: provenTotal,
      detail: provenTotal ? `${serious} خطيرة · ${medium} متوسطة · ${minor} بسيطة. الشكوى غير المثبتة لا تخفض النقاط` : 'لا وقائع مثبتة' },
    { key: 'anti_gaming', label: 'منع التلاعب', value: null,
      detail: 'النقاط المشتراة لا تدخل الثقة، وتكرار نفس الطرف له سقف في الخبرة والتقييم' },
  ];
  return {
    score, level, label, isNew, role,
    confidence: completed >= 25 && ratingsCount >= 10 ? 'high' : completed >= 10 ? 'medium' : 'low',
    completedOrders: completed, effectiveCompletedOrders: Math.round(effectiveCompleted * 100) / 100,
    distinctCounterparties: Number(stats.distinctCounterparties || 0),
    ratingsCount, adjustedRating: adjustedRating === null ? null : Math.round(adjustedRating * 100) / 100,
    badges, factors,
    probation: probationActive ? { active: true, until: probationUntil, restriction,
      reason: stats.trustRestrictionReason || null,
      limitedPurchaseEgp: restriction === 'limited_value' ? TRUST_LIMITED_PURCHASE_EGP : null } : { active: false, until: null, restriction: 'none' },
    explanation: isNew
      ? 'حساب جديد: لا توجد نقاط ثقة بعد حتى يكتمل 3 طلبات حقيقية.'
      : 'النقاط من طلبات مكتملة وتقييم وإلغاء ووقت وتحقق ووقائع مثبتة فقط؛ شراء نقاط التفاوض لا يرفعها.',
  };
}


export const ACTIVITY_RANK_LEVELS = {
  customer: [
    { key: 'start', label: 'بداية', min: 0, max: 2 },
    { key: 'active', label: 'نشيط', min: 3, max: 7 },
    { key: 'steady', label: 'مستمر', min: 8, max: 19 },
    { key: 'experienced', label: 'متمرس', min: 20, max: 49 },
    { key: 'distinguished', label: 'مميز', min: 50, max: null },
  ],
  captain: [
    { key: 'start', label: 'بداية', min: 0, max: 4 },
    { key: 'committed', label: 'ملتزم', min: 5, max: 19 },
    { key: 'professional', label: 'محترف', min: 20, max: 49 },
    { key: 'expert', label: 'خبير', min: 50, max: 99 },
    { key: 'elite', label: 'نخبة', min: 100, max: null },
  ],
};

export function activityRank(stats = {}, role = 'customer', now = new Date()) {
  const rankRole = role === 'captain' ? 'captain' : 'customer';
  const levels = ACTIVITY_RANK_LEVELS[rankRole];
  const completedOrders = Math.max(0, Math.floor(Number(stats.roleCompletedOrders ?? stats.completedOrders ?? 0)));
  // Same anti-gaming weight as trust: first 3 orders with one counterparty count
  // fully, later repeats count 0.25. Raw completed count is still shown.
  const weightedOrders = Math.max(0, Math.min(completedOrders,
    Number(stats.effectiveCompletedOrders ?? completedOrders)));
  const levelIndex = levels.reduce((found, level, index) => weightedOrders >= level.min ? index : found, 0);
  const level = levels[levelIndex];
  const nextLevel = levels[levelIndex + 1] || null;
  const progressPercent = nextLevel
    ? Math.max(0, Math.min(100, Math.round(((weightedOrders - level.min) / (nextLevel.min - level.min)) * 100)))
    : 100;
  const recentCompletedOrders90d = Math.max(0, Math.floor(Number(stats.recentCompletedOrders90d || 0)));
  const lastCompletedAt = stats.lastCompletedAt || null;
  const recentByDate = lastCompletedAt
    ? (now.getTime() - new Date(lastCompletedAt).getTime()) <= 90 * 86400000
    : recentCompletedOrders90d > 0;
  const activeLast90Days = recentCompletedOrders90d > 0 || recentByDate;
  return {
    role: rankRole,
    level: level.key, label: level.label, levelIndex, levels,
    completedOrders,
    weightedOrders: Math.round(weightedOrders * 100) / 100,
    distinctCounterparties: Number(stats.distinctCounterparties || 0),
    nextLevel: nextLevel ? { key: nextLevel.key, label: nextLevel.label, min: nextLevel.min } : null,
    ordersToNextLevel: nextLevel ? Math.max(0, Math.ceil(nextLevel.min - weightedOrders)) : 0,
    progressPercent,
    retained: true,
    recentCompletedOrders90d,
    lastCompletedAt,
    activityBadge: activeLast90Days
      ? { key: 'active_90d', label: 'نشط آخر 90 يوم', detail: `${recentCompletedOrders90d} طلب مكتمل في آخر 90 يوم` }
      : null,
    purchasable: false,
    affectsFare: false, affectsFees: false, affectsPriority: false, affectsTrust: false,
    explanation: 'مستوى النشاط من طلبات حقيقية مكتملة فقط، ويبقى محفوظًا. تكرار نفس الطرف بعد أول 3 طلبات له وزن أقل. لا يُشترى ولا يؤثر في الأجرة أو الرسوم أو الأولوية أو الثقة.',
  };
}

export function captainScore(stats = {}) {
  const completed = Number(stats.completedOrders || 0);
  if (completed < RANKING_MIN_COMPLETED) return null;
  return trustProfile({ ...stats, roleCompletedOrders: completed }, 'captain').score;
}

export function customerScore(stats = {}) {
  const completed = Number(stats.roleCompletedOrders ?? stats.customerCompletedOrders ?? stats.completedOrders ?? 0);
  return trustProfile({ ...stats, roleCompletedOrders: completed }, 'customer').score ?? 0;
}

// Explicit origins only: no wildcard/preview-subdomain trust. Extra exact
// origins go in CORS_ALLOWED_ORIGINS. https://localhost +
// capacitor://localhost are Capacitor WebView origins (Bearer auth);
// http://localhost:* only outside production.
const EXPLICIT_CORS_ORIGINS = new Set([
  'https://ingobia.pages.dev', 'https://localhost', 'capacitor://localhost',
]);
function isExactOrigin(value) {
  if (value === 'capacitor://localhost') return true; // opaque URL origin
  try {
    const url = new URL(value);
    if (url.origin !== value) return false;
    return url.protocol === 'https:' || url.protocol === 'capacitor:'
      || (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname));
  } catch { return false; }
}
export function allowedCorsOrigin(origin, env = {}) {
  if (!origin || !isExactOrigin(origin)) return null;
  if (EXPLICIT_CORS_ORIGINS.has(origin)) return origin;
  const configured = String(env.CORS_ALLOWED_ORIGINS || '').split(',').map((v) => v.trim()).filter(Boolean);
  if (configured.includes(origin)) return origin;
  const environment = String(env.ENVIRONMENT || env.NODE_ENV || 'production').toLowerCase();
  if (['development', 'dev', 'test', 'local'].includes(environment)) {
    const url = new URL(origin);
    if (['localhost', '127.0.0.1'].includes(url.hostname)
      && ['http:', 'https:'].includes(url.protocol)) return origin;
  }
  return null;
}
export function mutationOriginAllowed(method, pathname, origin, env = {}) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return true;
  if (!origin) return true;
  if (/^\/api\/webhooks\//.test(pathname)) return true;
  return Boolean(allowedCorsOrigin(origin, env));
}

const encoder = new TextEncoder();
const bytesToHex = (bytes) => [...new Uint8Array(bytes)]
  .map((b) => b.toString(16).padStart(2, '0')).join('');
const hexToBytes = (hex) => Uint8Array.from(
  String(hex).match(/.{1,2}/g)?.map((part) => parseInt(part, 16)) || [],
);
function base64Url(bytes) {
  let binary = '';
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
export async function sha256Hex(value) {
  return bytesToHex(await crypto.subtle.digest('SHA-256', encoder.encode(String(value))));
}
export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iterations = 100_000;
  const key = await crypto.subtle.importKey('raw', encoder.encode(String(password)), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256,
  );
  return `pbkdf2-sha256:${iterations}:${bytesToHex(salt)}:${bytesToHex(bits)}`;
}
export async function verifyPassword(password, stored) {
  const [scheme, iterationsText, saltHex, expectedHex] = String(stored || '').split(':');
  if (scheme !== 'pbkdf2-sha256' || !saltHex || !expectedHex) return false;
  const iterations = Number(iterationsText);
  if (!Number.isInteger(iterations) || iterations < 10_000 || iterations > 1_000_000) return false;
  const key = await crypto.subtle.importKey('raw', encoder.encode(String(password)), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: hexToBytes(saltHex), iterations }, key, 256,
  );
  const actual = new Uint8Array(bits);
  const expected = hexToBytes(expectedHex);
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= actual[i] ^ expected[i];
  return diff === 0;
}

export const FIREBASE_JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
let firebaseJwksCache = { keys: null, expiresAt: 0 };
let firebaseJwksInFlight = null;
const firebaseKeyCache = new Map();
function googleAuthError(message = 'تعذر التحقق من حساب Google') {
  const error = httpError(401, message);
  error.code = 'invalid_google_token';
  return error;
}
function decodeJwtJson(segment) {
  try {
    const padded = segment.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(segment.length / 4) * 4, '=');
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(padded), (c) => c.charCodeAt(0))));
  } catch { throw googleAuthError(); }
}
function base64UrlToBytes(value) {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
}
async function fetchFirebaseJwks(fetchImpl = fetch, { force = false } = {}) {
  if (!force && firebaseJwksCache.keys && Date.now() < firebaseJwksCache.expiresAt) return firebaseJwksCache.keys;
  if (firebaseJwksInFlight) return firebaseJwksInFlight;
  firebaseJwksInFlight = (async () => {
    let response; let body;
    try {
      response = await fetchImpl(FIREBASE_JWKS_URL, { headers: { Accept: 'application/json' } });
      if (!response.ok) throw new Error('jwks_http_error');
      body = await response.json();
      if (!Array.isArray(body.keys)) throw new Error('jwks_invalid');
    } catch {
      // Stale Google signing keys are safer than failing every sign-in during
      // a transient JWKS outage; signature/claims are still fully verified.
      if (firebaseJwksCache.keys) return firebaseJwksCache.keys;
      const error = googleAuthError('تعذر التحقق من حساب Google الآن');
      error.status = 503; error.code = 'google_backend_unavailable'; throw error;
    }
    const maxAge = Number(String(response.headers.get('cache-control') || '').match(/max-age=(\d+)/)?.[1] || 3600);
    firebaseJwksCache = { keys: body.keys, expiresAt: Date.now() + Math.max(60, maxAge) * 1000 };
    return body.keys;
  })().finally(() => { firebaseJwksInFlight = null; });
  return firebaseJwksInFlight;
}
export async function verifyFirebaseGoogleIdToken(idToken, options = {}) {
  const projectId = options.projectId || 'captain-ingobia';
  const nowSeconds = Math.floor((options.nowMs ?? Date.now()) / 1000);
  const parts = String(idToken || '').split('.');
  if (parts.length !== 3) throw googleAuthError();
  const header = decodeJwtJson(parts[0]);
  const payload = decodeJwtJson(parts[1]);
  if (header.alg !== 'RS256' || !header.kid) throw googleAuthError();
  if (payload.aud !== projectId) throw googleAuthError();
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) throw googleAuthError();
  if (!payload.sub || typeof payload.sub !== 'string') throw googleAuthError();
  if (!Number.isFinite(payload.exp) || payload.exp <= nowSeconds) throw googleAuthError('انتهت جلسة Google، حاول مرة أخرى');
  if (!Number.isFinite(payload.iat) || payload.iat > nowSeconds + 60) throw googleAuthError();
  if (!Number.isFinite(payload.auth_time) || payload.auth_time > nowSeconds + 60) throw googleAuthError();
  if (payload.firebase?.sign_in_provider !== 'google.com') throw googleAuthError();
  const email = String(payload.email || '').trim().toLowerCase();
  if (!email || payload.email_verified !== true) throw googleAuthError('يلزم بريد Google موثّق');
  let keys = options.jwks || await fetchFirebaseJwks(options.fetchImpl);
  let jwk = keys.find((key) => key.kid === header.kid && key.kty === 'RSA');
  if (!jwk && !options.jwks) {
    // Key rotation: refresh once instead of rejecting a valid new token.
    keys = await fetchFirebaseJwks(options.fetchImpl, { force: true });
    jwk = keys.find((key) => key.kid === header.kid && key.kty === 'RSA');
  }
  if (!jwk) throw googleAuthError();
  let valid = false;
  try {
    let publicKey = firebaseKeyCache.get(header.kid);
    if (!publicKey) {
      publicKey = await crypto.subtle.importKey(
        'jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify'],
      );
      if (firebaseKeyCache.size > 8) firebaseKeyCache.clear();
      firebaseKeyCache.set(header.kid, publicKey);
    }
    valid = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5', publicKey, base64UrlToBytes(parts[2]),
      encoder.encode(`${parts[0]}.${parts[1]}`),
    );
  } catch { valid = false; }
  if (!valid) throw googleAuthError();
  return {
    subject: payload.sub, email,
    name: String(payload.name || '').trim(),
    picture: typeof payload.picture === 'string' ? payload.picture : null,
  };
}

// Provider boundaries mirror src/providers.js. FCM HTTP v1 is implemented;
// it still never reports sent until Google accepts a message.
const cleanProviderValue = (value) => String(value || '').trim();
export function providerStatus(env = {}) {
  const paymentProvider = cleanProviderValue(env.PAYMENT_PROVIDER).toLowerCase() || null;
  const paymentConfigured = Boolean(paymentProvider && cleanProviderValue(env.PAYMENT_API_KEY)
    && cleanProviderValue(env.PAYMENT_WEBHOOK_SECRET));
  const phoneProvider = cleanProviderValue(env.PHONE_VERIFICATION_PROVIDER || env.SMS_PROVIDER).toLowerCase() || null;
  const phoneConfigured = Boolean(phoneProvider
    && cleanProviderValue(env.PHONE_VERIFICATION_API_KEY || env.SMS_API_KEY)
    && cleanProviderValue(env.PHONE_VERIFICATION_SENDER_ID || env.SMS_SENDER_ID));
  const fcmProjectId = cleanProviderValue(env.FCM_PROJECT_ID || env.FIREBASE_PROJECT_ID) || null;
  const pushConfigured = Boolean(fcmProjectId && cleanProviderValue(env.FCM_SERVICE_ACCOUNT_EMAIL)
    && cleanProviderValue(env.FCM_SERVICE_ACCOUNT_PRIVATE_KEY));
  return {
    payment: { provider: paymentProvider, configured: paymentConfigured, adapterImplemented: false,
      mode: paymentConfigured ? 'provider_pending_adapter' : 'manual_admin_fallback',
      currency: cleanProviderValue(env.PAYMENT_CURRENCY || 'EGP').toUpperCase(),
      webhookPath: paymentProvider ? `/api/webhooks/payment/${paymentProvider}` : null },
    phoneVerification: { provider: phoneProvider, configured: phoneConfigured, adapterImplemented: false,
      mode: phoneConfigured ? 'provider_pending_adapter' : 'manual_admin_fallback',
      required: ['1','true','yes','on'].includes(cleanProviderValue(env.REQUIRE_PHONE_VERIFICATION).toLowerCase()),
      codeTtlSeconds: Math.min(900, Math.max(120, Number(env.PHONE_VERIFICATION_TTL_SECONDS || 600) || 600)),
      maxAttempts: Math.min(10, Math.max(3, Number(env.PHONE_VERIFICATION_MAX_ATTEMPTS || 5) || 5)) },
    push: { provider: 'fcm', projectId: fcmProjectId, configured: pushConfigured,
      adapterImplemented: true, mode: pushConfigured ? 'fcm_http_v1' : 'in_app_notifications_only',
      api: 'fcm-http-v1' },
  };
}
export function normalizeEgyptPhone(value) {
  let phone = cleanProviderValue(value).replace(/[\s()-]/g, '');
  if (phone.startsWith('0020')) phone = `+20${phone.slice(4)}`;
  else if (/^01\d{9}$/.test(phone)) phone = `+20${phone.slice(1)}`;
  else if (/^201\d{9}$/.test(phone)) phone = `+${phone}`;
  return /^\+20(10|11|12|15)\d{8}$/.test(phone) ? phone : null;
}
export async function verifyHmacWebhook({ rawBody, signature, timestamp, secret, nowSeconds, toleranceSeconds = 300 }) {
  const ts = Number(timestamp); const now = Number(nowSeconds || Math.floor(Date.now() / 1000));
  const provided = cleanProviderValue(signature).replace(/^sha256=/i, '').toLowerCase();
  if (!secret || !Number.isInteger(ts) || Math.abs(now - ts) > toleranceSeconds || !/^[a-f0-9]{64}$/.test(provided)) return false;
  const key = await crypto.subtle.importKey('raw', encoder.encode(String(secret)),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const expected = bytesToHex(await crypto.subtle.sign('HMAC', key, encoder.encode(`${ts}.${rawBody}`)));
  let diff = provided.length ^ expected.length;
  for (let i = 0; i < Math.min(provided.length, expected.length); i++) diff |= provided.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}
export function normalizePaymentWebhookEvent(payload = {}) {
  const data = payload.data && typeof payload.data === 'object' ? payload.data : payload;
  const rawStatus = cleanProviderValue(data.status || payload.status).toLowerCase();
  const status = ['paid','succeeded','success','confirmed','completed'].includes(rawStatus) ? 'confirmed'
    : ['expired','expiry'].includes(rawStatus) ? 'expired'
      : ['failed','failure','declined'].includes(rawStatus) ? 'failed'
        : ['refunded','refund','refund_succeeded'].includes(rawStatus) ? 'refunded'
          : ['disputed','dispute','chargeback','chargeback_opened'].includes(rawStatus) ? 'disputed'
            : ['cancelled','canceled','rejected'].includes(rawStatus) ? 'rejected'
              : ['pending','processing','authorized'].includes(rawStatus) ? 'pending' : null;
  const amount = Number(data.amount ?? payload.amount);
  return { eventId: cleanProviderValue(payload.id || payload.eventId || data.eventId) || null,
    type: cleanProviderValue(payload.type || payload.eventType || 'payment.updated') || 'payment.updated',
    purchaseId: cleanProviderValue(data.purchaseId || data.merchantReference || payload.purchaseId) || null,
    providerCheckoutId: cleanProviderValue(data.providerCheckoutId || data.checkoutId || data.transactionId) || null,
    amount: Number.isFinite(amount) ? Math.round(amount * 100) / 100 : null,
    currency: cleanProviderValue(data.currency || payload.currency || 'EGP').toUpperCase(), status };
}
export async function validatePushDevice(input = {}) {
  const token = cleanProviderValue(input.token);
  const platform = cleanProviderValue(input.platform || 'android').toLowerCase();
  if (token.length < 20 || token.length > 4096 || /\s/.test(token)) return { ok: false, error: 'رمز جهاز الإشعارات غير صحيح' };
  if (!['android','ios','web'].includes(platform)) return { ok: false, error: 'منصة جهاز الإشعارات غير صحيحة' };
  return { ok: true, token, platform, tokenHash: await sha256Hex(`:${token}`) };
}

// Privacy: lock-screen/FCM payload is always generic. Sensitive title/body,
// orderId and notificationId stay in the authenticated in-app inbox only.
export function buildFcmHttpV1Message({ token }) {
  return { message: {
    token,
    notification: { title: 'انجوبيا', body: 'عندك تحديث جديد. افتح انجوبيا للتفاصيل.' },
    data: { type: 'update' },
    android: { priority: 'high', notification: {
      channel_id: 'ingobia_orders', icon: 'ic_stat_ingobia', color: '#0F766E', visibility: 'PRIVATE',
    } },
    apns: { headers: { 'apns-priority': '10' } },
  } };
}

function fcmDeliveryError(message, { status = null, code = 'fcm_send_failed', retryAfterSeconds = null } = {}) {
  const error = new Error(message);
  error.name = 'FcmDeliveryError'; error.status = status; error.code = code;
  error.retryAfterSeconds = retryAfterSeconds;
  error.invalidToken = code === 'UNREGISTERED';
  error.retryable = status === 429 || status >= 500 || code === 'QUOTA_EXCEEDED' || code === 'UNAVAILABLE';
  return error;
}
function parseRetryAfter(value, nowMs = Date.now()) {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds);
  const when = Date.parse(value);
  return Number.isFinite(when) ? Math.max(0, Math.ceil((when - nowMs) / 1000)) : null;
}
function fcmErrorCode(payload, status) {
  const details = payload?.error?.details;
  if (Array.isArray(details)) {
    const found = details.find((item) => item?.errorCode);
    if (found?.errorCode) return String(found.errorCode);
  }
  return String(payload?.error?.status || `HTTP_${status || 'NETWORK'}`);
}
function privateKeyBytes(value) {
  const pem = cleanProviderValue(value).replace(/\\n/g, '\n');
  const body = pem.replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '').replace(/\s/g, '');
  if (!body) throw fcmDeliveryError('FCM service-account private key is invalid', { code: 'FCM_INVALID_PRIVATE_KEY' });
  try { return Uint8Array.from(atob(body), (c) => c.charCodeAt(0)); }
  catch { throw fcmDeliveryError('FCM service-account private key is invalid', { code: 'FCM_INVALID_PRIVATE_KEY' }); }
}

/**
 * Real FCM HTTP v1 sender for Workers. Secrets come only from env bindings;
 * the private key is used in-memory to sign the OAuth JWT assertion and is
 * never returned or logged. fetchImpl/now are injectable for tests.
 */
export function createFcmPushAdapter(env = {}, { fetchImpl = fetch, now = () => Date.now() } = {}) {
  const projectId = cleanProviderValue(env.FCM_PROJECT_ID || env.FIREBASE_PROJECT_ID);
  const clientEmail = cleanProviderValue(env.FCM_SERVICE_ACCOUNT_EMAIL);
  const privateKey = env.FCM_SERVICE_ACCOUNT_PRIVATE_KEY;
  if (!projectId || !clientEmail || !cleanProviderValue(privateKey)) {
    const error = new Error('push provider is not configured');
    error.code = 'provider_not_configured'; throw error;
  }
  let cachedToken = null; let cachedTokenExpiresAt = 0; let tokenRequest = null;
  async function accessToken() {
    if (cachedToken && cachedTokenExpiresAt - now() > 60_000) return cachedToken;
    if (tokenRequest) return tokenRequest;
    tokenRequest = (async () => {
      const iat = Math.floor(now() / 1000);
      const header = base64Url(encoder.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
      const claims = base64Url(encoder.encode(JSON.stringify({
        iss: clientEmail,
        scope: 'https://www.googleapis.com/auth/firebase.messaging',
        aud: 'https://oauth2.googleapis.com/token', iat, exp: iat + 3600,
      })));
      const unsigned = `${header}.${claims}`;
      let signature;
      try {
        const key = await crypto.subtle.importKey('pkcs8', privateKeyBytes(privateKey),
          { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
        signature = base64Url(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, encoder.encode(unsigned)));
      } catch (error) {
        if (error?.code === 'FCM_INVALID_PRIVATE_KEY') throw error;
        throw fcmDeliveryError('FCM service-account private key is invalid', { code: 'FCM_INVALID_PRIVATE_KEY' });
      }
      const response = await fetchImpl('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion: `${unsigned}.${signature}`,
        }).toString(),
      }).catch(() => { throw fcmDeliveryError('FCM OAuth request failed', { code: 'UNAVAILABLE' }); });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.access_token) {
        throw fcmDeliveryError('FCM OAuth token exchange failed', {
          status: response.status, code: fcmErrorCode(payload, response.status),
          retryAfterSeconds: parseRetryAfter(response.headers?.get?.('retry-after'), now()),
        });
      }
      cachedToken = payload.access_token;
      cachedTokenExpiresAt = now() + Math.max(60, Number(payload.expires_in || 3600)) * 1000;
      return cachedToken;
    })();
    try { return await tokenRequest; } finally { tokenRequest = null; }
  }
  return {
    async send(input = {}) {
      const access = await accessToken();
      const response = await fetchImpl(
        `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/messages:send`,
        { method: 'POST',
          headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(buildFcmHttpV1Message(input)) },
      ).catch(() => { throw fcmDeliveryError('FCM send request failed', { code: 'UNAVAILABLE' }); });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.name) {
        throw fcmDeliveryError('FCM rejected the notification', {
          status: response.status, code: fcmErrorCode(payload, response.status),
          retryAfterSeconds: parseRetryAfter(response.headers?.get?.('retry-after'), now()),
        });
      }
      return { providerMessageId: payload.name, status: 'sent' };
    },
  };
}

export async function processNominatimCacheCleanup(env = {}) {
  const db = new Db(env.DB);
  await ensureSeedData(db, env);
  const ctx = new ApiContext(new Request('https://internal.invalid/'), env);
  return ctx.cleanupExpiredNominatimCache(true);
}

export async function processPointPurchaseExpiry(env = {}) {
  const db = new Db(env.DB);
  await ensureSeedData(db, env);
  const ctx = new ApiContext(new Request('https://internal.invalid/'), env);
  return ctx.expirePointPurchases();
}

export async function processNotificationDeliveries(env = {}, { fetchImpl = fetch, limit = 50 } = {}) {
  const status = providerStatus(env).push;
  const result = { configured: status.configured, claimed: 0, sent: 0, failed: 0, invalidToken: 0 };
  if (!status.configured) return result;
  const db = new Db(env.DB);
  await ensureSeedData(db, env);
  const adapter = createFcmPushAdapter(env, { fetchImpl });
  const maxAttempts = Math.min(10, Math.max(1, Number(env.FCM_MAX_ATTEMPTS || 5) || 5));
  const rows = await db.all(`SELECT d.*, p.token, p.platform
    FROM notification_deliveries d
    JOIN notifications n ON n.id=d.notification_id AND n.user_id=d.user_id
    JOIN push_devices p ON p.id=d.device_id AND p.status='active' AND d.user_id=p.user_id
    WHERE d.channel='fcm' AND d.status IN ('pending','pending_provider')
      AND (d.next_attempt_at IS NULL OR d.next_attempt_at<=?)
    ORDER BY d.created_at ASC LIMIT ?`, nowIso(), Math.min(200, Math.max(1, Number(limit) || 50)));
  for (const row of rows) {
    const leaseUntil = new Date(Date.now() + 5 * 60 * 1000).toISOString();
    const claimed = await db.run(`UPDATE notification_deliveries
      SET attempts=attempts+1, next_attempt_at=?, updated_at=?
      WHERE id=? AND status IN ('pending','pending_provider')
        AND (next_attempt_at IS NULL OR next_attempt_at<=?)
        AND EXISTS (SELECT 1 FROM push_devices p WHERE p.id=notification_deliveries.device_id AND p.status='active' AND notification_deliveries.user_id=p.user_id)
        AND EXISTS (SELECT 1 FROM notifications n WHERE n.id=notification_deliveries.notification_id AND n.user_id=notification_deliveries.user_id)`, leaseUntil, nowIso(), row.id, nowIso());
    if (!changesOf(claimed)) continue;
    result.claimed += 1;
    const attempt = Number(row.attempts || 0) + 1;
    try {
      const sent = await adapter.send({
        token: row.token, platform: row.platform, data: { type: 'update' },
        idempotencyKey: row.id,
      });
      await db.run(`UPDATE notification_deliveries SET status='sent', provider_message_id=?,
        next_attempt_at=NULL, last_error=NULL, updated_at=? WHERE id=? AND status IN ('pending','pending_provider') AND user_id=?`,
        sent.providerMessageId || null, nowIso(), row.id, row.user_id);
      await db.run('UPDATE push_devices SET last_seen_at=?, updated_at=? WHERE id=? AND user_id=?', nowIso(), nowIso(), row.device_id, row.user_id);
      result.sent += 1;
    } catch (error) {
      const code = String(error?.code || 'fcm_send_failed').slice(0, 120);
      if (error?.invalidToken || code === 'UNREGISTERED') {
        await db.run(`UPDATE notification_deliveries SET status='invalid_token', next_attempt_at=NULL,
          last_error=?, updated_at=? WHERE id=? AND status IN ('pending','pending_provider') AND user_id=?`, code, nowIso(), row.id, row.user_id);
        await db.run("UPDATE push_devices SET status='disabled', updated_at=? WHERE id=? AND user_id=?", nowIso(), row.device_id, row.user_id);
        result.invalidToken += 1;
      } else if (error?.retryable && attempt < maxAttempts) {
        const backoffSeconds = Math.min(3600, Math.max(Number(error.retryAfterSeconds || 0), 30 * (2 ** (attempt - 1))));
        await db.run(`UPDATE notification_deliveries SET status='pending_provider', next_attempt_at=?,
          last_error=?, updated_at=? WHERE id=? AND status IN ('pending','pending_provider') AND user_id=?`,
          new Date(Date.now() + backoffSeconds * 1000).toISOString(), code, nowIso(), row.id, row.user_id);
      } else {
        await db.run(`UPDATE notification_deliveries SET status='failed', next_attempt_at=NULL,
          last_error=?, updated_at=? WHERE id=? AND status IN ('pending','pending_provider') AND user_id=?`, code, nowIso(), row.id, row.user_id);
        result.failed += 1;
      }
    }
  }
  return result;
}


const newId = (prefix) => `${prefix}_${crypto.randomUUID()}`;
const referralCode = () => `ING-${bytesToHex(crypto.getRandomValues(new Uint8Array(4))).toUpperCase()}`;
function publicErrorMessage(error, status) {
  const text = String(error?.message || '').trim();
  const technical = /(auth\/|firebase|internal-error|typeerror|referenceerror|syntaxerror|failed to fetch|undefined|stack|sql|sqlite|exception|not-object|unexpected token)/i;
  if (status >= 500 || !text || technical.test(text) || !/[\u0600-\u06FF]/.test(text)) {
    return status >= 500 ? 'الخدمة مش متاحة دلوقتي. جرّب تاني بعد لحظات.' : 'حصلت مشكلة. جرّب تاني.';
  }
  return text.slice(0, 220);
}
function httpError(status, message, code) {
  const error = new Error(message);
  error.status = status;
  if (code) error.code = code;
  return error;
}
const cleanParams = (params) => params.map((value) => (value === undefined ? null : value));
// Keyset (cursor) pagination, Node parity: cursor = last row's sort key +
// id, so pages are stable/index-backed while new rows arrive (no OFFSET).
function encodeCursor(values) {
  return btoa(JSON.stringify(values)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function decodeCursor(raw, arity) {
  if (!raw) return null;
  try {
    const text = atob(String(raw).replace(/-/g, '+').replace(/_/g, '/'));
    const values = JSON.parse(text);
    if (!Array.isArray(values) || values.length !== arity
      || values.some((v) => !['string', 'number'].includes(typeof v) || String(v).length > 128)) throw new Error('bad cursor');
    return values;
  } catch { throw httpError(422, 'مؤشر الصفحة غير صحيح', 'invalid_cursor'); }
}
function pageParams(url, { limitParam = 'limit', cursorParam = 'cursor', defaultLimit = 50, maxLimit = 100, arity = 2 } = {}) {
  const rawLimit = Number(url.searchParams.get(limitParam));
  const limit = Number.isFinite(rawLimit) && rawLimit > 0
    ? Math.min(maxLimit, Math.max(1, Math.floor(rawLimit))) : defaultLimit;
  return { limit, cursor: arity ? decodeCursor(url.searchParams.get(cursorParam), arity) : null };
}
function pageSlice(rows, limit, keyOf) {
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  return { page, pagination: { limit, hasMore,
    nextCursor: hasMore && page.length ? encodeCursor(keyOf(page[page.length - 1])) : null } };
}

class Db {
  constructor(binding) {
    if (!binding) throw httpError(500, 'قاعدة بيانات D1 غير مربوطة');
    this.binding = binding;
  }
  prepare(sql, params = []) {
    return this.binding.prepare(sql).bind(...cleanParams(params));
  }
  async one(sql, ...params) {
    return this.prepare(sql, params).first();
  }
  async all(sql, ...params) {
    const result = await this.prepare(sql, params).all();
    return result.results || [];
  }
  async run(sql, ...params) {
    return this.prepare(sql, params).run();
  }
  async batch(items) {
    return this.binding.batch(items.map(([sql, params = []]) => this.prepare(sql, params)));
  }
}
const changesOf = (result) => Number(result?.meta?.changes ?? result?.changes ?? 0);

async function ensureSeedDataOnce(db, env) {
  const tiers = [
    ['tier_default_30_49', 30, 49, 0],
    ['tier_default_50_100', 50, 100, 10],
    ['tier_default_101_200', 101, 200, 15],
  ];
  const schemaStatements = [];
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS auth_identities (
    provider TEXT NOT NULL, subject TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id), email TEXT NOT NULL,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    PRIMARY KEY(provider, subject), UNIQUE(provider, user_id)
  )`, []]);
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS safety_violations (
    id TEXT PRIMARY KEY, captain_id TEXT NOT NULL REFERENCES users(id), order_id TEXT REFERENCES orders(id),
    type TEXT NOT NULL, reason TEXT NOT NULL, suspended_until TEXT NOT NULL, created_at TEXT NOT NULL
  )`, []]);
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS provider_events (
    id TEXT PRIMARY KEY, provider TEXT NOT NULL, event_id TEXT NOT NULL,
    event_type TEXT NOT NULL, entity_type TEXT, entity_id TEXT,
    payload_hash TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'received',
    received_at TEXT NOT NULL, processed_at TEXT, UNIQUE(provider,event_id))`, []]);
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS phone_verification_challenges (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
    phone_e164 TEXT NOT NULL, phone_hash TEXT NOT NULL, code_hash TEXT,
    provider TEXT, provider_message_id TEXT, status TEXT NOT NULL DEFAULT 'pending_provider',
    attempts INTEGER NOT NULL DEFAULT 0, max_attempts INTEGER NOT NULL DEFAULT 5,
    expires_at TEXT NOT NULL, verified_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`, []]);
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS push_devices (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
    provider TEXT NOT NULL DEFAULT 'fcm', platform TEXT NOT NULL,
    token TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, status TEXT NOT NULL DEFAULT 'active',
    last_seen_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`, []]);
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS notification_deliveries (
    id TEXT PRIMARY KEY, notification_id TEXT NOT NULL REFERENCES notifications(id),
    user_id TEXT NOT NULL REFERENCES users(id), device_id TEXT REFERENCES push_devices(id),
    channel TEXT NOT NULL DEFAULT 'fcm', status TEXT NOT NULL DEFAULT 'pending_provider',
    provider_message_id TEXT, attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at TEXT, last_error TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(notification_id,device_id,channel))`, []]);
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS trust_incidents (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), reporter_id TEXT REFERENCES users(id),
    order_id TEXT REFERENCES orders(id), complaint_id TEXT UNIQUE REFERENCES complaints(id),
    type TEXT NOT NULL, severity TEXT NOT NULL DEFAULT 'minor', status TEXT NOT NULL DEFAULT 'reported',
    details TEXT NOT NULL, evidence_note TEXT, review_note TEXT, reviewed_by TEXT, reviewed_at TEXT,
    probation_until TEXT, restriction TEXT NOT NULL DEFAULT 'none', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`, []]);
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS saved_addresses (
    id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id),
    label TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'other', address TEXT NOT NULL,
    lat REAL, lng REAL, pin_confirmed INTEGER NOT NULL DEFAULT 0, notes TEXT,
    is_default INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`, []]);
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS consent_records (id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),document TEXT NOT NULL,version TEXT NOT NULL,source TEXT NOT NULL,accepted_at TEXT NOT NULL,UNIQUE(user_id,document,version))`, []]);
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS captain_documents (id TEXT PRIMARY KEY,captain_id TEXT NOT NULL REFERENCES users(id),document_type TEXT NOT NULL,file_name TEXT,mime_type TEXT NOT NULL,size_bytes INTEGER NOT NULL,sha256 TEXT NOT NULL,data_url TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',review_note TEXT,reviewed_by TEXT,reviewed_at TEXT,expires_at TEXT,superseded_at TEXT,image_width INTEGER,image_height INTEGER,created_at TEXT NOT NULL,updated_at TEXT NOT NULL)`, []]);
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS saved_passengers (
    id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id), name TEXT NOT NULL,
    relationship TEXT NOT NULL, gender TEXT NOT NULL, phone TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`, []]);
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS coupons (
    id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, title TEXT NOT NULL,
    audience TEXT NOT NULL CHECK(audience IN ('customer','captain','both')),
    reward_type TEXT NOT NULL CHECK(reward_type IN ('fee_exempt_orders','negotiation_points','fare_credit')),
    amount REAL NOT NULL CHECK(amount > 0), max_redemptions INTEGER, per_user_limit INTEGER NOT NULL DEFAULT 1,
    starts_at TEXT, expires_at TEXT, active INTEGER NOT NULL DEFAULT 1,
    redemption_count INTEGER NOT NULL DEFAULT 0, created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`, []]);
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS coupon_redemptions (
    id TEXT PRIMARY KEY, coupon_id TEXT NOT NULL REFERENCES coupons(id), user_id TEXT NOT NULL REFERENCES users(id),
    reward_type TEXT NOT NULL, amount REAL NOT NULL, idempotency_key TEXT, created_at TEXT NOT NULL)`, []]);
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS delivery_confirmation_codes (
    id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id),
    customer_id TEXT NOT NULL REFERENCES users(id), captain_id TEXT REFERENCES users(id),
    code_hash TEXT NOT NULL, code_salt TEXT NOT NULL, hash_algo TEXT NOT NULL, code_ciphertext TEXT,
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','consumed','locked','expired','superseded','frozen')),
    attempts INTEGER NOT NULL DEFAULT 0, max_attempts INTEGER NOT NULL DEFAULT 5,
    expires_at TEXT NOT NULL, consumed_at TEXT, locked_at TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`, []]);
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS rate_limit_counters (
    bucket TEXT NOT NULL, key_hash TEXT NOT NULL,
    window_start INTEGER NOT NULL, count INTEGER NOT NULL DEFAULT 0,
    reset_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    PRIMARY KEY(bucket, key_hash, window_start))`, []]);

  schemaStatements.push([`CREATE TABLE IF NOT EXISTS capability_grants (id TEXT PRIMARY KEY, subject_type TEXT NOT NULL, subject_id TEXT NOT NULL, capability TEXT NOT NULL, granted_by TEXT, reason TEXT, expires_at TEXT, revoked_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(subject_type,subject_id,capability))`, []]);
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS support_threads (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, order_id TEXT, subject TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'general', status TEXT NOT NULL DEFAULT 'open', assigned_to TEXT, assigned_at TEXT, sla_due_at TEXT, first_response_at TEXT, last_message_at TEXT, user_unread INTEGER NOT NULL DEFAULT 0, staff_unread INTEGER NOT NULL DEFAULT 0, closed_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`, []]);
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS support_messages (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, sender_id TEXT NOT NULL, sender_role TEXT NOT NULL, body TEXT NOT NULL, is_internal INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL)`, []]);
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS fee_exemptions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, kind TEXT NOT NULL, amount REAL NOT NULL DEFAULT 0, orders_total INTEGER NOT NULL DEFAULT 0, orders_remaining INTEGER NOT NULL DEFAULT 0, starts_at TEXT, expires_at TEXT, status TEXT NOT NULL DEFAULT 'active', reason TEXT NOT NULL, created_by TEXT, revoked_by TEXT, revoked_at TEXT, idempotency_key TEXT UNIQUE, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`, []]);
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS system_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_by TEXT, updated_at TEXT NOT NULL)`, []]);
  try { await db.batch(schemaStatements); } catch (error) {
    // D1 batch is atomic: one incompatible statement must not prevent the
    // rest of runtime schema ensure (0019 tables) from being created.
    console.error(JSON.stringify({ level: 'error', event: 'schema_ensure_batch_failed', error: String(error?.message || error).slice(0, 200) }));
    for (const [sql, params] of schemaStatements) {
      try { await db.run(sql, ...params); } catch (e) { console.error(JSON.stringify({ level: 'error', event: 'schema_ensure_statement_failed', error: String(e?.message || e).slice(0, 200) })); }
    }
  }
  const columnDefinitions = [
    ['users', 'gender', 'TEXT'], ['users', 'order_suspended_until', 'TEXT'],
    ['users', 'suspension_reason', 'TEXT'], ['users','phone_verified_at','TEXT'],
    ['users','phone_verification_status',"TEXT NOT NULL DEFAULT 'unverified'"],
    ['point_purchases','provider','TEXT'], ['point_purchases','provider_checkout_id','TEXT'],
    ['point_purchases','provider_status','TEXT'], ['point_purchases','currency',"TEXT NOT NULL DEFAULT 'EGP'"],
    ['point_purchases','idempotency_key','TEXT'], ['point_purchases','checkout_url','TEXT'],
    ['point_purchases','expires_at','TEXT'], ['point_purchases','confirmed_at','TEXT'],
    ['point_purchases','transfer_reference','TEXT'], ['point_purchases','status_reason','TEXT'],
    ['point_purchases','refunded_at','TEXT'], ['point_purchases','disputed_at','TEXT'], ['point_purchases','fulfillment_token','TEXT'],
    ['orders', 'ride_vehicle_type', 'TEXT'],
    ['orders', 'preferred_captain_gender', "TEXT DEFAULT 'any'"], ['orders','passenger_gender','TEXT'], ['orders','passenger_relationship','TEXT'], ['orders','passenger_name','TEXT'], ['orders','passenger_phone','TEXT'], ['orders','recipient_name','TEXT'], ['orders','recipient_phone','TEXT'], ['orders','pre_dispute_status','TEXT'], ['orders','pickup_pin_confirmed',"INTEGER NOT NULL DEFAULT 0"], ['orders','dropoff_pin_confirmed',"INTEGER NOT NULL DEFAULT 0"], ['orders','pickup_accuracy','REAL'], ['orders','dropoff_accuracy','REAL'],
    ['users','verification_document_reference','TEXT'], ['users','verification_note','TEXT'],
    ['users','verification_reviewed_at','TEXT'], ['users','verification_reviewed_by','TEXT'],
    ['notifications','read_at','TEXT'], ['complaints','resolution_note','TEXT'],
    ['complaints','resolution_outcome','TEXT'], ['complaints','resolved_by','TEXT'], ['complaints','resolved_at','TEXT'], ['complaints','sla_due_at','TEXT'], ['complaints','first_response_at','TEXT'], ['complaints','assigned_to','TEXT'], ['complaints','assigned_at','TEXT'], ['users','deleted_at','TEXT'], ['users','trust_probation_until','TEXT'], ['users','trust_restriction',"TEXT NOT NULL DEFAULT 'none'"], ['users','trust_restriction_reason','TEXT'], ['users','multi_role_enabled',"INTEGER NOT NULL DEFAULT 0"], ['users','granted_roles','TEXT'], ['users','granted_role_expiries','TEXT'], ['users','active_role','TEXT'], ['users','fare_credit_balance',"REAL NOT NULL DEFAULT 0"], ['orders','fare_credit_applied',"REAL NOT NULL DEFAULT 0"], ['coupon_redemptions','idempotency_key','TEXT'],
    ['captain_documents','expires_at','TEXT'], ['captain_documents','superseded_at','TEXT'],
    ['captain_documents','image_width','INTEGER'], ['captain_documents','image_height','INTEGER'],
    ['sessions','active_role','TEXT'], ['sessions','last_seen_at','TEXT'], ['sessions','refresh_hash','TEXT'], ['sessions','prev_refresh_hash','TEXT'], ['sessions','refresh_expires_at','TEXT'], ['sessions','device_label','TEXT'], ['sessions','revoked_at','TEXT'], ['users','ban_until','TEXT'], ['users','ban_reason','TEXT'], ['users','closed_at','TEXT'], ['users','force_profile_completion',"INTEGER NOT NULL DEFAULT 0"],
  ];
  // D1 rejects the previous 8-term compound SELECT ("too many terms in
  // compound SELECT"), which made ensureSeedData throw before ALTERs and
  // turned every API route (including health/config) into a 500 after
  // 69c01fd. Query each table separately; never UNION pragma_table_info.
  const existingColumns = new Set();
  for (const table of ['users','orders','point_purchases','notifications','complaints','coupon_redemptions','captain_documents','sessions']) {
    const rows = await db.all(`SELECT name FROM pragma_table_info('${table}')`);
    for (const row of rows) existingColumns.add(`${table}.${row.name}`);
  }
  const alterStatements = columnDefinitions
    .filter(([table, column]) => !existingColumns.has(`${table}.${column}`))
    .map(([table, column, definition]) => [`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`, []]);
  if (alterStatements.length) {
    try { await db.batch(alterStatements); }
    catch (batchError) {
      // Atomic batch rolled back; apply individually so one bad/duplicate
      // column cannot block the remaining 0017/0019 columns.
      for (const [sql, params] of alterStatements) {
        try { await db.run(sql, ...params); }
        catch (error) {
          if (!/duplicate column/i.test(String(error?.message || error))) throw error;
        }
      }
    }
  }
  await db.run(`UPDATE sessions SET last_seen_at=COALESCE(last_seen_at,created_at),
    refresh_expires_at=COALESCE(refresh_expires_at,?) WHERE refresh_expires_at IS NULL OR last_seen_at IS NULL`,
    new Date(Date.now() + REFRESH_ABSOLUTE_MS).toISOString());
  const indexStatements = [
    ['CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at)', []],
    ['CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id,last_seen_at DESC)', []],
    ['CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_refresh ON sessions(refresh_hash) WHERE refresh_hash IS NOT NULL', []],
    ['CREATE INDEX IF NOT EXISTS idx_capability_subject ON capability_grants(subject_type,subject_id,revoked_at,expires_at)', []],
    ['CREATE INDEX IF NOT EXISTS idx_support_threads_user ON support_threads(user_id,updated_at DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_support_threads_status ON support_threads(status,assigned_to,updated_at DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_support_messages_thread ON support_messages(thread_id,created_at)', []],
    ['CREATE INDEX IF NOT EXISTS idx_fee_exemptions_user ON fee_exemptions(user_id,status,expires_at)', []],
    ['CREATE INDEX IF NOT EXISTS idx_orders_created_id ON orders(created_at DESC, id DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_users_created_id ON users(created_at DESC, id DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_offers_captain_order ON offers(captain_id, order_id)', []],
    ['CREATE INDEX IF NOT EXISTS idx_support_threads_page ON support_threads(status, updated_at DESC, id DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_support_messages_thread_page ON support_messages(thread_id, created_at, id)', []],
    ['CREATE INDEX IF NOT EXISTS idx_orders_customer_created_id ON orders(customer_id, created_at DESC, id DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_orders_captain_created_id ON orders(captain_id, created_at DESC, id DESC)', []],
    ["CREATE INDEX IF NOT EXISTS idx_orders_captain_earnings ON orders(captain_id, final_fare, platform_fee) WHERE status='completed'", []],
    ["CREATE INDEX IF NOT EXISTS idx_support_threads_priority_page ON support_threads((CASE status WHEN 'open' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END), updated_at DESC, id DESC)", []],
    ["CREATE INDEX IF NOT EXISTS idx_support_threads_user_priority_page ON support_threads(user_id, (CASE status WHEN 'open' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END), updated_at DESC, id DESC)", []],
    ["CREATE INDEX IF NOT EXISTS idx_support_threads_assigned_priority_page ON support_threads(assigned_to, (CASE status WHEN 'open' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END), updated_at DESC, id DESC)", []],
    ['CREATE INDEX IF NOT EXISTS idx_support_messages_thread_visible_page ON support_messages(thread_id, is_internal, created_at, id)', []],
    ['CREATE INDEX IF NOT EXISTS idx_support_threads_snapshot_page ON support_threads(updated_at DESC, id DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_rate_limit_counters_reset ON rate_limit_counters(reset_at)', []],
    ['CREATE INDEX IF NOT EXISTS idx_audit_entity_created ON audit_log(entity, entity_id, created_at DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_orders_customer_created ON orders(customer_id, created_at DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_orders_captain_created ON orders(captain_id, created_at DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_orders_status_created ON orders(status, created_at DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_notifications_user_created ON notifications(user_id, created_at DESC)', []],
    ['CREATE UNIQUE INDEX IF NOT EXISTS idx_point_purchases_idempotency ON point_purchases(idempotency_key) WHERE idempotency_key IS NOT NULL', []],
    ['CREATE UNIQUE INDEX IF NOT EXISTS idx_point_purchases_transfer_reference ON point_purchases(transfer_reference) WHERE transfer_reference IS NOT NULL', []],
    ['CREATE UNIQUE INDEX IF NOT EXISTS idx_point_purchases_provider_checkout ON point_purchases(provider, provider_checkout_id) WHERE provider IS NOT NULL AND provider_checkout_id IS NOT NULL', []],
    ['CREATE INDEX IF NOT EXISTS idx_provider_events_entity ON provider_events(entity_type,entity_id,received_at DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_phone_challenges_user ON phone_verification_challenges(user_id,created_at DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_push_devices_user ON push_devices(user_id,status)', []],
    ['CREATE INDEX IF NOT EXISTS idx_notification_deliveries_status ON notification_deliveries(status,next_attempt_at)', []],['CREATE INDEX IF NOT EXISTS idx_consent_user ON consent_records(user_id,document,accepted_at DESC)',[]],['CREATE INDEX IF NOT EXISTS idx_captain_documents_captain ON captain_documents(captain_id,status,created_at DESC)',[]],['CREATE INDEX IF NOT EXISTS idx_complaints_sla ON complaints(status,sla_due_at)',[]],
    ['CREATE INDEX IF NOT EXISTS idx_saved_addresses_owner ON saved_addresses(owner_id,is_default DESC,updated_at DESC)', []],
    ['CREATE UNIQUE INDEX IF NOT EXISTS idx_saved_addresses_one_default ON saved_addresses(owner_id) WHERE is_default=1', []],
    ['CREATE INDEX IF NOT EXISTS idx_trust_incidents_user_status ON trust_incidents(user_id,status,created_at DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_trust_incidents_status_created ON trust_incidents(status,created_at DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_trust_incidents_order ON trust_incidents(order_id)', []],
    ['CREATE INDEX IF NOT EXISTS idx_ratings_ratee_rater ON ratings(ratee_id,rater_id)', []],
    ['CREATE INDEX IF NOT EXISTS idx_orders_cancelled_by ON orders(cancelled_by,status)', []],
    ['CREATE INDEX IF NOT EXISTS idx_users_multi_role ON users(multi_role_enabled, active_role)', []], ['CREATE UNIQUE INDEX IF NOT EXISTS idx_coupon_redemptions_idempotency ON coupon_redemptions(user_id, idempotency_key) WHERE idempotency_key IS NOT NULL', []], ['CREATE INDEX IF NOT EXISTS idx_coupon_redemptions_user ON coupon_redemptions(user_id, created_at DESC)', []], ['CREATE INDEX IF NOT EXISTS idx_coupon_redemptions_coupon_user ON coupon_redemptions(coupon_id, user_id)', []], ['CREATE UNIQUE INDEX IF NOT EXISTS idx_delivery_codes_one_active ON delivery_confirmation_codes(order_id) WHERE status=\'active\'', []], ['CREATE INDEX IF NOT EXISTS idx_delivery_codes_order_created ON delivery_confirmation_codes(order_id, created_at DESC)', []],
  ];

  try { await db.batch(indexStatements); }
  catch (batchError) {
    for (const [sql, params] of indexStatements) {
      try { await db.run(sql, ...params); }
      catch (error) {
        // A duplicate-data unique index must be visible in logs but must not
        // take health/config/auth down for every user.
        console.error(JSON.stringify({ level: 'error', event: 'schema_index_failed', error: String(error?.message || error).slice(0, 200) }));
      }
    }
  }
  await db.batch(tiers.map(([id, min, max, fee]) => [
    `INSERT OR IGNORE INTO fee_tiers(id,min_fare,max_fare,fee,active,created_by,created_at)
     VALUES(?,?,?,?,1,'system',?)`,
    [id, min, max, fee, nowIso()],
  ]));

  const admin = await db.one("SELECT id FROM users WHERE role='admin' LIMIT 1");
  if (!admin && env.ADMIN_EMAIL && env.ADMIN_PASSWORD) {
    const email = String(env.ADMIN_EMAIL).trim().toLowerCase();
    if (String(env.ADMIN_PASSWORD).length < 12) {
      console.warn(JSON.stringify({ level: 'warn', event: 'admin_bootstrap_skipped', reason: 'weak_password' }));
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      console.warn(JSON.stringify({ level: 'warn', event: 'admin_bootstrap_skipped', reason: 'invalid_email' }));
    } else {
      const existing = await db.one('SELECT id, role FROM users WHERE email=? OR phone=?', email, `admin:${email}`);
      if (existing) {
        console.warn(JSON.stringify({ level: 'warn', event: 'admin_bootstrap_skipped', reason: 'email_in_use' }));
      } else {
        const adminId = newId('usr');
        const result = await db.run(
          `INSERT OR IGNORE INTO users
           (id,role,name,phone,email,password_hash,status,verification_status,referral_code,created_at)
           VALUES(?,?,?,?,?,?,?,?,?,?)`,
          adminId, 'admin', 'إدارة انجوبيا', `admin:${email}`, email,
          await hashPassword(env.ADMIN_PASSWORD), 'active', 'verified', referralCode(), nowIso(),
        );
        if (changesOf(result) > 0) {
          await db.run('INSERT INTO audit_log VALUES(?,?,?,?,?,?,?)',
            newId('aud'), adminId, 'user', adminId, 'admin_bootstrapped',
            JSON.stringify({ method: 'configured_secret' }), nowIso());
        }
      }
    }
  }

}

// Schema/seed checks are isolate-level initialization, not per-request work.
// Repeating ~100 D1 statements on every API call made Google exchange take
// tens of seconds on a slow D1 link. Memoize per D1 binding; a failed init
// is evicted so the next request can recover.
const seedDataPromises = new WeakMap();
function ensureSeedData(db, env) {
  const binding = db.binding || db;
  let byConfig = seedDataPromises.get(binding);
  if (!byConfig) { byConfig = new Map(); seedDataPromises.set(binding, byConfig); }
  const key = `${env.ADMIN_EMAIL || ''}|${env.ADMIN_PASSWORD ? 'configured' : ''}`;
  if (!byConfig.has(key)) {
    const promise = ensureSeedDataOnce(db, env).catch((error) => { byConfig.delete(key); throw error; });
    byConfig.set(key, promise);
  }
  return byConfig.get(key);
}

function corsHeaders(request, env = {}) {
  const origin = allowedCorsOrigin(request.headers.get('Origin'), { ...requestEnvs.get(request), ...env });
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'geolocation=(self), camera=(self), microphone=(), payment=(), usb=()',
    'Content-Security-Policy': API_CSP,
    'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Permitted-Cross-Domain-Policies': 'none',
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
    'X-Request-Id': requestIds.get(request) || 'unknown',
    'Cache-Control': 'no-store',
  };
  if (origin) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Credentials'] = 'true';
    headers['Access-Control-Allow-Headers'] = 'Content-Type, Authorization, X-Request-Id, Idempotency-Key, X-Ingobia-Client';
    headers['Access-Control-Expose-Headers'] = 'X-Request-Id, Retry-After, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset';
    headers['Access-Control-Allow-Methods'] = 'GET,POST,PUT,PATCH,DELETE,OPTIONS';
    headers.Vary = 'Origin';
  }
  return headers;
}
function json(request, status, payload, extraHeaders = {}, env = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders(request, env), ...extraHeaders },
  });
}
async function readRawBody(request) {
  const length = Number(request.headers.get('Content-Length') || 0);
  if (length > MAX_JSON_BYTES) throw httpError(413, 'حجم الطلب كبير جدًا');
  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_JSON_BYTES) throw httpError(413, 'حجم الطلب كبير جدًا');
  return text;
}
function parseJsonBody(text) {
  if (!text.trim()) return {};
  try { return JSON.parse(text); } catch { throw httpError(400, 'البيانات المرسلة غير صحيحة'); }
}
function bearerToken(request) {
  const header = request.headers.get('Authorization') || '';
  return header.startsWith('Bearer ') ? header.slice(7) : null;
}
function cookieValue(request, name) {
  const cookies = String(request.headers.get('Cookie') || '').split(';').map((c) => c.trim());
  const found = cookies.find((c) => c.startsWith(`${name}=`));
  return found ? decodeURIComponent(found.slice(name.length + 1)) : null;
}
function sessionCookieValue(request) {
  return cookieValue(request, SESSION_COOKIE) || cookieValue(request, LEGACY_SESSION_COOKIE);
}
function sessionToken(request) { return bearerToken(request) || sessionCookieValue(request); }
function sessionCookie(request, token) {
  const secure = new URL(request.url).protocol === 'https:';
  const name = secure ? SESSION_COOKIE : LEGACY_SESSION_COOKIE;
  return `${name}=${token}; HttpOnly; Path=/; Max-Age=${SESSION_ABSOLUTE_MS / 1000}; SameSite=Lax${secure ? '; Secure' : ''}`;
}
function refreshCookieValue(request) { return cookieValue(request, REFRESH_COOKIE) || cookieValue(request, LEGACY_REFRESH_COOKIE); }
function refreshCookie(request, token) {
  const secure = new URL(request.url).protocol === 'https:';
  const name = secure ? REFRESH_COOKIE : LEGACY_REFRESH_COOKIE;
  return `${name}=${token}; HttpOnly; Path=/; Max-Age=${REFRESH_ABSOLUTE_MS / 1000}; SameSite=Lax${secure ? '; Secure' : ''}`;
}
// Browser JSON never carries the refresh credential.
function authPayload(request, user, token, refreshToken, points) {
  return { user, token, ...(nativeTokenClient(request) ? { refreshToken } : {}), points };
}
function clearSessionCookies(request) {
  const secure = new URL(request.url).protocol === 'https:';
  return [
    `${SESSION_COOKIE}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax; Secure`,
    `${LEGACY_SESSION_COOKIE}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax${secure ? '; Secure' : ''}`,
    `${REFRESH_COOKIE}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax; Secure`,
    `${LEGACY_REFRESH_COOKIE}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax${secure ? '; Secure' : ''}`,
  ];
}
async function rateLimit(ctx, request, bucket, subject = '') {
  // Durable D1 counters (not isolate memory): limits survive isolate churn
  // and are shared across isolates. Cloudflare WAF remains a second layer.
  const config = RATE_LIMITS[bucket] || { limit: 100, windowMs: 15 * 60 * 1000 };
  // Only Cloudflare's own connecting-IP header is the network dimension;
  // X-Forwarded-For is client-spoofable and is never used as a fallback.
  const ip = String(request.headers.get('CF-Connecting-IP') || 'unknown').replace(/^::ffff:/, '');
  const subjectText = String(subject || '').trim().slice(0, 200);
  // Composite dimensions, each enforced: subject (user / identity /
  // provider / user:order / user:device) survives IP rotation, and
  // subject+network stops one network hammering many subjects. Anonymous
  // buckets have only the network dimension. Keys are hashed; no raw IP
  // or subject is stored.
  const dimensions = subjectText
    ? [`subject:${subjectText}`, `network:${ip}:${subjectText}`]
    : [`network:${ip}:anonymous`];
  const now = Date.now();
  const windowStart = Math.floor(now / config.windowMs) * config.windowMs;
  const resetAt = windowStart + config.windowMs;
  // Bounded expiry cleanup only; active counters are never cleared.
  await ctx.db.run(`WITH expired AS (
      SELECT bucket, key_hash, window_start FROM rate_limit_counters
      WHERE reset_at <= ? ORDER BY reset_at LIMIT 100)
    DELETE FROM rate_limit_counters
    WHERE (bucket, key_hash, window_start) IN (SELECT bucket, key_hash, window_start FROM expired)`, now);
  let highest = 0;
  for (const dimension of dimensions) {
    const row = await ctx.db.one(`INSERT INTO rate_limit_counters(bucket,key_hash,window_start,count,reset_at,updated_at)
      VALUES(?,?,?,1,?,?)
      ON CONFLICT(bucket,key_hash,window_start)
      DO UPDATE SET count=count+1, updated_at=excluded.updated_at
      RETURNING count`,
      bucket, await sha256Hex(`${bucket}:${dimension}`), windowStart, resetAt, now);
    highest = Math.max(highest, Number(row?.count || 0));
  }
  const info = {
    limit: config.limit,
    remaining: Math.max(0, config.limit - highest),
    reset: Math.ceil(resetAt / 1000),
  };
  if (highest > config.limit) {
    const error = httpError(429, 'محاولات كثيرة، حاول لاحقًا');
    error.code = 'rate_limited';
    error.retryAfter = Math.max(1, Math.ceil((resetAt - now) / 1000));
    error.rateLimit = info;
    throw error;
  }
  return info;
}

let nominatimCacheCleanupAt = 0;
class ApiContext {
  constructor(request, env) {
    this.request = request;
    this.env = env || {};
    this.db = new Db(this.env.DB);
    this.user = null;
    this._feeTiers = null;
    this.providers = providerStatus(this.env);
  }
  auditStatement(actorId, entity, entityId, action, metadata = {}, guard = null) {
    if (!guard) return ['INSERT INTO audit_log VALUES(?,?,?,?,?,?,?)',
      [newId('aud'), actorId, entity, entityId, action, JSON.stringify(metadata), nowIso()]];
    return [`INSERT INTO audit_log SELECT ?,?,?,?,?,?,? WHERE ${guard.sql}`,
      [newId('aud'), actorId, entity, entityId, action, JSON.stringify(metadata), nowIso(), ...(guard.params || [])]];
  }
  async notifyStatements(userId, title, body, orderId = null, guard = null) {
    if (!userId) return [];
    const notificationId = newId('ntf'); const stamp = nowIso();
    const deliveryStatus = this.providers.push.configured ? 'pending_provider' : 'skipped_provider_not_configured';
    const devices = await this.db.all("SELECT id FROM push_devices WHERE user_id=? AND status='active'", userId);
    return [
      [`INSERT INTO notifications(id,user_id,title,body,order_id,is_read,created_at) SELECT ?,?,?,?,?,0,?${guard ? ` WHERE ${guard.sql}` : ''}`,
        [notificationId, userId, title, body, orderId, stamp, ...(guard?.params || [])]],
      ...devices.map((device) => [`INSERT OR IGNORE INTO notification_deliveries
        (id,notification_id,user_id,device_id,channel,status,attempts,created_at,updated_at)
        SELECT ?,?,?,?, 'fcm', ?,0,?,? WHERE EXISTS (SELECT 1 FROM notifications WHERE id=?)`,
        [newId('dlv'), notificationId, userId, device.id, deliveryStatus, stamp, stamp, notificationId]]),
    ];
  }
  async audit(actorId, entity, entityId, action, metadata = {}) {
    await this.db.run(
      'INSERT INTO audit_log VALUES(?,?,?,?,?,?,?)',
      newId('aud'), actorId, entity, entityId, action, JSON.stringify(metadata), nowIso(),
    );
  }
  async notify(userId, title, body, orderId = null) {
    if (!userId) return null;
    const notificationId = newId('ntf');
    await this.db.run(
      'INSERT INTO notifications(id,user_id,title,body,order_id,is_read,created_at) VALUES(?,?,?,?,?,0,?)',
      notificationId, userId, title, body, orderId, nowIso(),
    );
    const deliveryStatus = this.providers.push.configured ? 'pending_provider' : 'skipped_provider_not_configured';
    const devices = await this.db.all("SELECT id FROM push_devices WHERE user_id=? AND status='active'", userId);
    for (const device of devices) {
      await this.db.run(`INSERT OR IGNORE INTO notification_deliveries
        (id,notification_id,user_id,device_id,channel,status,attempts,created_at,updated_at)
        VALUES(?,?,?,?, 'fcm', ?,0,?,?)`,
        newId('dlv'), notificationId, userId, device.id, deliveryStatus, nowIso(), nowIso());
    }
    return notificationId;
  }
  purchaseView(purchase) {
    if (!purchase) return null;
    return { ...purchase, checkout: {
      status: purchase.status === 'pending'
        ? (purchase.provider_status || (purchase.provider ? 'pending_provider' : 'pending_manual_review'))
        : purchase.status,
      provider: purchase.provider || null,
      providerCheckoutId: purchase.provider_checkout_id || null,
      checkoutUrl: purchase.checkout_url || null,
      currency: purchase.currency || 'EGP',
      expiresAt: purchase.expires_at || null,
      nextAction: purchase.status !== 'pending' ? 'none' : purchase.checkout_url ? 'redirect_to_provider' : 'awaiting_confirmation',
    } };
  }
  cleanPurchaseReference(value) {
    return String(value || '').trim().replace(/\s+/g, ' ').slice(0, 120);
  }
  validPurchaseReference(value) {
    return value.length >= 4 && value.length <= 120 && !/[\u0000-\u001f\u007f]/.test(value);
  }
  purchaseNotificationStatements(purchase, token, title, body, stamp) {
    const notificationId = newId('ntf');
    const deliveryStatus = this.providers.push.configured ? 'pending_provider' : 'skipped_provider_not_configured';
    return [
      [`INSERT INTO notifications(id,user_id,title,body,order_id,is_read,created_at)
        SELECT ?,captain_id,?,?,NULL,0,? FROM point_purchases WHERE id=? AND fulfillment_token=?`,
        [notificationId, title, body, stamp, purchase.id, token]],
      [`INSERT OR IGNORE INTO notification_deliveries
        (id,notification_id,user_id,device_id,channel,status,attempts,created_at,updated_at)
        SELECT lower(hex(randomblob(16))),?,?,d.id,'fcm',?,0,?,?
        FROM push_devices d JOIN point_purchases p ON p.captain_id=d.user_id
        WHERE p.id=? AND p.fulfillment_token=? AND d.status='active'
          AND EXISTS (SELECT 1 FROM notifications n WHERE n.id=? AND n.user_id=d.user_id)`,
        [notificationId, purchase.captain_id, deliveryStatus, stamp, stamp, purchase.id, token, notificationId]],
    ];
  }
  async expirePointPurchases(purchaseId = null) {
    const stamp = nowIso();
    const rows = purchaseId
      ? await this.db.all("SELECT * FROM point_purchases WHERE id=? AND status='pending' AND expires_at IS NOT NULL AND expires_at<=?", purchaseId, stamp)
      : await this.db.all("SELECT * FROM point_purchases WHERE status='pending' AND expires_at IS NOT NULL AND expires_at<=? LIMIT 200", stamp);
    let expired = 0;
    for (const purchase of rows) {
      const result = await this.transitionPointPurchase(purchase, null, 'expire', {
        reason: 'purchase_expired', method: 'system_expiry',
      });
      if (result.changed) expired += 1;
    }
    return expired;
  }
  async confirmPointPurchase(purchase, actorId, method, reference = null) {
    await this.expirePointPurchases(purchase.id);
    const current = await this.db.one('SELECT * FROM point_purchases WHERE id=?', purchase.id);
    if (!current || !['pending', 'disputed'].includes(current.status) || current.confirmed_at) return false;
    const transferReference = method === 'manual_admin_fallback' ? this.cleanPurchaseReference(reference) : null;
    if (method === 'manual_admin_fallback' && !this.validPurchaseReference(transferReference)) {
      throw httpError(422, 'مرجع التحويل مطلوب لتأكيد الشراء يدويًا', 'transfer_reference_required');
    }
    if (transferReference && current.payment_reference
      && this.cleanPurchaseReference(current.payment_reference) !== transferReference) {
      throw httpError(409, 'مرجع التحويل لا يطابق مرجع طلب الشراء', 'transfer_reference_mismatch');
    }
    const captain = await this.db.one('SELECT status,deleted_at FROM users WHERE id=?', current.captain_id);
    if (!captain || captain.status !== 'active' || captain.deleted_at) {
      throw httpError(403, 'لا يمكن إضافة نقاط لحساب غير نشط', 'account_not_active');
    }
    if (transferReference && await this.db.one(
      'SELECT id FROM point_purchases WHERE transfer_reference=? AND id<>?', transferReference, current.id)) {
      throw httpError(409, 'مرجع التحويل مستخدم في طلب شراء آخر', 'transfer_reference_reused');
    }
    const stamp = nowIso();
    const token = newId('ful');
    // One D1 batch: conditional claim (status/expiry/active account/unique
    // transfer reference) + wallet + ledger + audit + notification/outbox.
    // Every later statement is gated by this attempt's fulfillment_token, so
    // a concurrent loser or a batch failure credits nothing.
    try {
      const results = await this.db.batch([
        [`UPDATE point_purchases
          SET status='confirmed', confirmed_by=?, payment_reference=COALESCE(payment_reference,?),
              transfer_reference=COALESCE(?,transfer_reference), provider_status=?, confirmed_at=?, updated_at=?,
              status_reason=NULL, disputed_at=NULL, fulfillment_token=?
          WHERE id=? AND status IN ('pending','disputed') AND confirmed_at IS NULL
            AND (expires_at IS NULL OR expires_at>?)
            AND EXISTS (SELECT 1 FROM users WHERE id=point_purchases.captain_id AND status='active' AND deleted_at IS NULL)
            AND (? IS NULL OR NOT EXISTS (SELECT 1 FROM point_purchases other WHERE other.transfer_reference=? AND other.id<>point_purchases.id))`,
          [actorId, transferReference || reference, transferReference, method, stamp, stamp, token,
            current.id, stamp, transferReference, transferReference]],
        [`INSERT INTO point_wallets(captain_id,balance)
          SELECT captain_id,points FROM point_purchases WHERE id=? AND fulfillment_token=?
          ON CONFLICT(captain_id) DO UPDATE SET balance=balance+excluded.balance`,
          [current.id, token]],
        [`INSERT INTO ledger(id,user_id,order_id,type,amount,reference,metadata,created_at)
          SELECT ?,captain_id,NULL,'negotiation_points_purchase',amount,?,?,?
          FROM point_purchases WHERE id=? AND fulfillment_token=?`,
          [newId('led'), `point_purchase:${current.id}`,
            JSON.stringify({ points: current.points, method }), stamp, current.id, token]],
        [`INSERT INTO audit_log(id,actor_id,entity,entity_id,action,metadata,created_at)
          SELECT ?,?,'point_purchase',id,'fulfilled',?,? FROM point_purchases
          WHERE id=? AND fulfillment_token=?`,
          [newId('aud'), actorId, JSON.stringify({ points: current.points, amount: current.amount, method }), stamp, current.id, token]],
        ...this.purchaseNotificationStatements(current, token, 'تمت إضافة نقاط التفاوض',
          `أُضيفت ${current.points} نقطة إلى رصيدك.`, stamp),
      ]);
      return changesOf(results?.[0]) > 0;
    } catch (error) {
      if (transferReference && await this.db.one(
        'SELECT id FROM point_purchases WHERE transfer_reference=? AND id<>?', transferReference, current.id)) {
        throw httpError(409, 'مرجع التحويل مستخدم في طلب شراء آخر', 'transfer_reference_reused');
      }
      throw error;
    }
  }
  async transitionPointPurchase(purchase, actorId, action, { reason = null, reference = null, method = 'manual_admin_fallback' } = {}) {
    if (action !== 'expire') await this.expirePointPurchases(purchase.id);
    const current = await this.db.one('SELECT * FROM point_purchases WHERE id=?', purchase.id);
    if (!current) return { changed: false, purchase: null };
    const stamp = nowIso();
    const cleanReason = String(reason || '').trim().slice(0, 500) || null;
    const token = newId('ful');
    if (action === 'refund') {
      const transferReference = method === 'manual_admin_fallback' ? this.cleanPurchaseReference(reference) : null;
      if (method === 'manual_admin_fallback' && !this.validPurchaseReference(transferReference)) {
        throw httpError(422, 'مرجع تحويل الاسترداد مطلوب', 'transfer_reference_required');
      }
      if (!['confirmed', 'disputed'].includes(current.status) || !current.confirmed_at) {
        return { changed: false, purchase: current };
      }
      const wallet = await this.db.one('SELECT balance FROM point_wallets WHERE captain_id=?', current.captain_id) || { balance: 0 };
      if (wallet.balance < current.points) {
        const results = await this.db.batch([
          [`UPDATE point_purchases SET status='disputed', provider_status='refund_disputed',
            status_reason='refund_points_already_spent', disputed_at=COALESCE(disputed_at,?), updated_at=?, fulfillment_token=?
            WHERE id=? AND status IN ('confirmed','disputed') AND confirmed_at IS NOT NULL`,
            [stamp, stamp, token, current.id]],
          ...this.purchaseNotificationStatements(current, token, 'مراجعة استرداد نقاط',
            'تعذر خصم النقاط المستردة لأن جزءًا منها استُخدم، والطلب قيد المراجعة.', stamp),
        ]);
        return { changed: changesOf(results?.[0]) > 0,
          purchase: await this.db.one('SELECT * FROM point_purchases WHERE id=?', current.id), disputed: true };
      }
      const results = await this.db.batch([
        [`UPDATE point_purchases SET status='refunded', provider_status=?, status_reason=?,
          refunded_at=?, updated_at=?, fulfillment_token=?
          WHERE id=? AND status IN ('confirmed','disputed') AND confirmed_at IS NOT NULL
            AND EXISTS (SELECT 1 FROM point_wallets WHERE captain_id=point_purchases.captain_id AND balance>=point_purchases.points)`,
          [method === 'provider_webhook' ? 'provider_refunded' : 'manual_refunded', cleanReason, stamp, stamp, token, current.id]],
        [`UPDATE point_wallets SET balance=balance-? WHERE captain_id=?
          AND EXISTS (SELECT 1 FROM point_purchases WHERE id=? AND fulfillment_token=?)`,
          [current.points, current.captain_id, current.id, token]],
        [`INSERT INTO ledger(id,user_id,order_id,type,amount,reference,metadata,created_at)
          SELECT ?,captain_id,NULL,'negotiation_points_refund',-amount,?,?,?
          FROM point_purchases WHERE id=? AND fulfillment_token=?`,
          [newId('led'), `point_purchase_refund:${current.id}`,
            JSON.stringify({ points: current.points, method, transferReference }), stamp, current.id, token]],
        ...this.purchaseNotificationStatements(current, token, 'تم استرداد شراء النقاط',
          `خُصمت ${current.points} نقطة بعد استرداد مبلغ الشراء.`, stamp),
      ]);
      return { changed: changesOf(results?.[0]) > 0,
        purchase: await this.db.one('SELECT * FROM point_purchases WHERE id=?', current.id) };
    }
    const rules = {
      reject: { from: ['pending', 'disputed'], credited: false, status: 'rejected', providerStatus: method === 'provider_webhook' ? 'provider_rejected' : 'admin_rejected' },
      fail: { from: ['pending', 'disputed'], credited: false, status: 'failed', providerStatus: method === 'provider_webhook' ? 'provider_failed' : 'admin_failed' },
      expire: { from: ['pending'], credited: false, status: 'expired', providerStatus: 'expired' },
      dispute: { from: ['pending', 'confirmed'], credited: null, status: 'disputed', providerStatus: method === 'provider_webhook' ? 'provider_disputed' : 'manual_disputed' },
    };
    const rule = rules[action];
    if (!rule || !rule.from.includes(current.status) || (rule.credited === false && current.confirmed_at)) {
      return { changed: false, purchase: current };
    }
    const messages = {
      rejected: ['رُفض طلب شراء النقاط', 'لم تُضف نقاط لأن طلب الشراء رُفض بعد المراجعة.'],
      failed: ['فشل شراء النقاط', 'لم يكتمل دفع نقاط التفاوض ولم تُضف نقاط.'],
      expired: ['انتهى طلب شراء النقاط', 'انتهت مهلة طلب شراء النقاط دون تأكيد دفع.'],
      disputed: ['مراجعة شراء النقاط', 'طلب شراء النقاط قيد المراجعة بسبب نزاع على الدفع.'],
    }[rule.status];
    const results = await this.db.batch([
      [`UPDATE point_purchases SET status=?, provider_status=?, status_reason=?,
        disputed_at=CASE WHEN ?='disputed' THEN COALESCE(disputed_at,?) ELSE disputed_at END,
        updated_at=?, fulfillment_token=?
        WHERE id=? AND status IN (${rule.from.map(() => '?').join(',')})
          AND (? IS NULL OR (?=0 AND confirmed_at IS NULL))`,
        [rule.status, rule.providerStatus, cleanReason, rule.status, stamp, stamp, token,
          current.id, ...rule.from, rule.credited, rule.credited]],
      ...this.purchaseNotificationStatements(current, token, messages[0], messages[1], stamp),
    ]);
    return { changed: changesOf(results?.[0]) > 0,
      purchase: await this.db.one('SELECT * FROM point_purchases WHERE id=?', current.id) };
  }
  async flag(userId, orderId, reason, severity = 'medium') {
    await this.db.run(
      'INSERT INTO fraud_flags VALUES(?,?,?,?,?,?,?)',
      newId('flg'), userId, orderId, reason, severity, 'open', nowIso(),
    );
  }
  csvCell(value) {
    let text = value === null || value === undefined ? '' : String(value);
    if (/^[\s\u0000-\u001f\u007f]*[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return `"${text.replaceAll('"', '""')}"`;
  }
  toCsv(rows, columns) {
    return [columns.join(','), ...rows.map((row) => columns.map((c) => this.csvCell(row[c])).join(','))].join('\n');
  }
  async feeTiers() {
    if (!this._feeTiers) {
      const rows = await this.db.all(
        'SELECT * FROM fee_tiers WHERE active=1 ORDER BY min_fare',
      );
      this._feeTiers = rows.map((t) => ({
        id: t.id, minFare: t.min_fare, maxFare: t.max_fare, fee: t.fee, createdAt: t.created_at,
      }));
    }
    return this._feeTiers;
  }
  async userStats(userId, role = null, accountRow = null) {
    const account = accountRow || await this.db.one('SELECT * FROM users WHERE id=?', userId) || {};
    const effectiveRole = role || account.role || 'customer';
    const [core, counterpartyRows, ratingRows, incidentRows, timed, recentActivity] = await Promise.all([
      this.db.one(`SELECT
        (SELECT COUNT(*) FROM orders WHERE captain_id=? AND status='completed') completed,
        (SELECT COUNT(*) FROM orders WHERE customer_id=? AND status='completed') customer_completed,
        (SELECT COUNT(*) FROM orders WHERE captain_id=?) assigned,
        (SELECT COUNT(*) FROM orders WHERE customer_id=?) created_orders,
        (SELECT COUNT(*) FROM orders WHERE cancelled_by=? AND status='cancelled') self_cancelled,
        (SELECT COUNT(*) FROM orders WHERE cancelled_by=? AND status='cancelled' AND captain_id IS NOT NULL) late_cancelled,
        (SELECT COUNT(*) FROM complaints WHERE against_id=? AND status='proven') proven_complaints,
        (SELECT COUNT(*) FROM trust_incidents WHERE user_id=? AND status IN ('reported','under_review')) pending_incidents,
        (SELECT COUNT(*) FROM audit_log WHERE actor_id=? AND entity='order' AND action LIKE 'status:%') stage_transitions`,
      userId, userId, userId, userId, userId, userId, userId, userId, userId),
      effectiveRole === 'captain'
        ? this.db.all("SELECT customer_id counterparty, COUNT(*) c FROM orders WHERE captain_id=? AND status='completed' GROUP BY customer_id", userId)
        : this.db.all("SELECT captain_id counterparty, COUNT(*) c FROM orders WHERE customer_id=? AND status='completed' AND captain_id IS NOT NULL GROUP BY captain_id", userId),
      this.db.all('SELECT rater_id, COUNT(*) c, SUM(stars) total FROM ratings WHERE ratee_id=? GROUP BY rater_id', userId),
      this.db.all("SELECT severity, COUNT(*) c FROM trust_incidents WHERE user_id=? AND status='proven' GROUP BY severity", userId),
      effectiveRole === 'captain' ? this.db.all(`SELECT promised_minutes, created_at, completed_at FROM orders
        WHERE captain_id=? AND status='completed' AND promised_minutes IS NOT NULL AND completed_at IS NOT NULL`, userId) : [],
      this.db.one(`SELECT COUNT(*) c, MAX(completed_at) last_completed_at FROM orders
        WHERE ${effectiveRole === 'captain' ? 'captain_id' : 'customer_id'}=? AND status='completed'
        AND completed_at IS NOT NULL AND completed_at>=?`, userId, new Date(Date.now() - 90 * 86400000).toISOString()),
    ]);
    const completed = { c: core.completed }; const customerCompleted = { c: core.customer_completed };
    const assigned = { c: core.assigned }; const createdOrders = { c: core.created_orders };
    const selfCancelled = { c: core.self_cancelled }; const lateCancelled = { c: core.late_cancelled };
    const proven = { c: core.proven_complaints }; const pending = { c: core.pending_incidents };
    const stageTransitions = { c: effectiveRole === 'captain' ? core.stage_transitions : 0 };
    const roleCompletedOrders = effectiveRole === 'captain' ? completed.c : customerCompleted.c;
    const effectiveCompletedOrders = counterpartyRows.reduce((sum, row) => sum + Math.min(row.c, 3) + Math.max(0, row.c - 3) * 0.25, 0);
    const ratingsCount = ratingRows.reduce((sum, row) => sum + row.c, 0);
    const rawRatingSum = ratingRows.reduce((sum, row) => sum + Number(row.total || 0), 0);
    const weightedRating = ratingRows.reduce((acc, row) => {
      const full = Math.min(row.c, 3); const extra = Math.max(0, row.c - 3);
      const average = row.c ? Number(row.total || 0) / row.c : 0;
      acc.sum += average * (full + extra * 0.25); acc.count += full + extra * 0.25; return acc;
    }, { sum: 0, count: 0 });
    const provenIncidents = { minor: 0, medium: 0, serious: 0 };
    for (const row of incidentRows) if (Object.hasOwn(provenIncidents, row.severity)) provenIncidents[row.severity] = row.c;
    const incidentTotal = provenIncidents.minor + provenIncidents.medium + provenIncidents.serious;
    if (proven.c > incidentTotal) provenIncidents.medium += proven.c - incidentTotal;
    const onTimeOrders = timed.filter((o) => (new Date(o.completed_at) - new Date(o.created_at)) / 60000 <= o.promised_minutes).length;
    const denominator = roleCompletedOrders + selfCancelled.c;
    return {
      completedOrders: completed.c, customerCompletedOrders: customerCompleted.c, roleCompletedOrders,
      effectiveCompletedOrders: Math.round(effectiveCompletedOrders * 100) / 100,
      distinctCounterparties: counterpartyRows.length, recentCompletedOrders90d: recentActivity?.c || 0, lastCompletedAt: recentActivity?.last_completed_at || null, assignedOrders: assigned.c, createdOrders: createdOrders.c,
      averageRating: ratingsCount ? Math.round((rawRatingSum / ratingsCount) * 100) / 100 : 0,
      ratingsCount, effectiveRatingsCount: Math.round(weightedRating.count * 100) / 100,
      ratingSum: Math.round(weightedRating.sum * 100) / 100, distinctRaters: ratingRows.length,
      selfCancellations: selfCancelled.c, lateCancellations: lateCancelled.c,
      cancellationRate: denominator ? selfCancelled.c / denominator : 0,
      timedOrders: timed.length, onTimeOrders, lateOrders: timed.length - onTimeOrders,
      onTimeRate: timed.length ? onTimeOrders / timed.length : null, stageTransitions: stageTransitions.c,
      provenComplaints: proven.c, provenIncidents, pendingIncidents: pending.c,
      verifiedIdentity: account.verification_status === 'verified', phoneVerified: Boolean(account.phone_verified_at),
      accountAgeDays: account.created_at ? Math.max(0, Math.floor((Date.now() - new Date(account.created_at)) / 86400000)) : 0,
      probationUntil: account.trust_probation_until || null, trustRestriction: account.trust_restriction || 'none',
      trustRestrictionReason: account.trust_restriction_reason || null, purchasedPointsExcluded: true,
    };
  }
  trustForUser(user, stats, includeReason = false) {
    const trust = trustProfile(stats, user.role);
    if (!includeReason && trust.probation.active) trust.probation.reason = null;
    return trust;
  }
  activeTrustRestriction(user) {
    if (!user?.trust_probation_until || new Date(user.trust_probation_until) <= new Date()) return null;
    return { until: user.trust_probation_until, restriction: user.trust_restriction || 'monitoring',
      reason: user.trust_restriction_reason || null, limitedPurchaseEgp: TRUST_LIMITED_PURCHASE_EGP };
  }
  assertTrustAllowsOrderValue(user, purchaseEstimate, actorLabel = 'الحساب') {
    const restriction = this.activeTrustRestriction(user);
    if (!restriction) return;
    if (restriction.restriction === 'orders_paused') {
      const error = httpError(403, `${actorLabel} تحت المتابعة وموقوف مؤقتًا عن الطلبات حتى ${restriction.until}`);
      error.code = 'trust_orders_paused'; error.trustRestriction = restriction; throw error;
    }
    if (restriction.restriction === 'limited_value' && Number(purchaseEstimate || 0) > TRUST_LIMITED_PURCHASE_EGP) {
      const error = httpError(403, `أثناء فترة المتابعة الحد الأقصى لقيمة المشتريات ${TRUST_LIMITED_PURCHASE_EGP} جنيه حتى ${restriction.until}`);
      error.code = 'trust_limited_value'; error.trustRestriction = restriction; throw error;
    }
  }
  trustIncidentView(row) {
    return row ? { id: row.id, userId: row.user_id, reporterId: row.reporter_id, orderId: row.order_id,
      complaintId: row.complaint_id, type: row.type, severity: row.severity, status: row.status,
      details: row.details, evidenceNote: row.evidence_note, reviewNote: row.review_note,
      reviewedBy: row.reviewed_by, reviewedAt: row.reviewed_at, probationUntil: row.probation_until,
      restriction: row.restriction, createdAt: row.created_at, updatedAt: row.updated_at } : null;
  }
  async createTrustIncidentFromComplaint(complaint) {
    if (!complaint?.against_id) return null;
    const existing = await this.db.one('SELECT * FROM trust_incidents WHERE complaint_id=?', complaint.id);
    if (existing) return existing;
    const classified = trustIncidentClassification(complaint.category);
    const incidentId = newId('inc');
    await this.db.run(`INSERT INTO trust_incidents(id,user_id,reporter_id,order_id,complaint_id,type,severity,status,details,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,'reported',?,?,?)`, incidentId, complaint.against_id, complaint.reporter_id,
      complaint.order_id || null, complaint.id, classified.type, classified.severity, complaint.details, nowIso(), nowIso());
    await this.audit(complaint.reporter_id, 'trust_incident', incidentId, 'reported', { complaintId: complaint.id, type: classified.type, severity: classified.severity });
    return this.db.one('SELECT * FROM trust_incidents WHERE id=?', incidentId);
  }
  async recomputeTrustProbation(userId) {
    const rows = await this.db.all(`SELECT * FROM trust_incidents WHERE user_id=? AND status='proven'
      AND probation_until IS NOT NULL AND probation_until>? ORDER BY probation_until DESC`, userId, nowIso());
    if (!rows.length) {
      await this.db.run("UPDATE users SET trust_probation_until=NULL, trust_restriction='none', trust_restriction_reason=NULL WHERE id=?", userId);
      return null;
    }
    const rank = { monitoring: 1, limited_value: 2, orders_paused: 3 };
    const strongest = [...rows].sort((a, b) => (rank[b.restriction] || 0) - (rank[a.restriction] || 0))[0];
    const until = rows[0].probation_until;
    await this.db.run('UPDATE users SET trust_probation_until=?, trust_restriction=?, trust_restriction_reason=? WHERE id=?',
      until, strongest.restriction, strongest.review_note || 'فترة متابعة بعد واقعة مثبتة', userId);
    return { until, restriction: strongest.restriction };
  }
  async applyTrustIncidentDecision(incident, admin, decision, body = {}) {
    const type = TRUST_INCIDENT_TYPES.includes(body.type) ? body.type : incident.type;
    const severity = TRUST_SEVERITIES.includes(body.severity) ? body.severity : incident.severity;
    const note = String(body.note || body.reviewNote || '').trim().slice(0, 1000);
    if (['proven','rejected','resolved'].includes(decision) && note.length < 3) throw httpError(422, 'اكتب ملخص مراجعة الواقعة');
    let probationUntil = null; let restriction = 'none';
    if (decision === 'proven') {
      const policy = trustProbationPolicy(type, severity);
      const days = Number.isInteger(Number(body.probationDays)) && Number(body.probationDays) >= 0
        ? Math.min(365, Number(body.probationDays)) : policy.probationDays;
      restriction = ['monitoring','limited_value','orders_paused'].includes(body.restriction) ? body.restriction : policy.restriction;
      probationUntil = new Date(Date.now() + days * 86400000).toISOString();
      if (restriction === 'orders_paused') {
        const pauseDays = Number.isInteger(Number(body.pauseDays)) ? Math.min(90, Math.max(1, Number(body.pauseDays))) : policy.pauseDays || 30;
        const pauseUntil = new Date(Date.now() + pauseDays * 86400000).toISOString();
        const target = await this.db.one('SELECT * FROM users WHERE id=?', incident.user_id);
        if (!target?.order_suspended_until || new Date(target.order_suspended_until) < new Date(pauseUntil)) {
          await this.db.run('UPDATE users SET order_suspended_until=?, suspension_reason=? WHERE id=?', pauseUntil,
            'إيقاف مؤقت بعد واقعة ثقة خطيرة مثبتة ومراجعة إدارة', incident.user_id);
        }
      }
    }
    await this.db.run(`UPDATE trust_incidents SET type=?, severity=?, status=?, evidence_note=COALESCE(?,evidence_note),
      review_note=?, reviewed_by=?, reviewed_at=?, probation_until=?, restriction=?, updated_at=? WHERE id=?`,
      type, severity, decision, String(body.evidenceNote || '').trim().slice(0, 1000) || null,
      note || null, admin.id, nowIso(), probationUntil, restriction, nowIso(), incident.id);
    const probation = await this.recomputeTrustProbation(incident.user_id);
    await this.audit(admin.id, 'trust_incident', incident.id, `review:${decision}`, { userId: incident.user_id, type, severity, note, probation });
    await this.notify(incident.user_id, decision === 'proven' ? 'قرار مراجعة واقعة الثقة' : 'انتهت مراجعة واقعة الثقة',
      decision === 'proven' ? `${note} فترة المتابعة حتى ${probationUntil}.` : note, incident.order_id);
    if (incident.reporter_id && incident.reporter_id !== incident.user_id) {
      await this.notify(incident.reporter_id, 'قرار مراجعة الشكوى', note, incident.order_id);
    }
    return this.trustIncidentView(await this.db.one('SELECT * FROM trust_incidents WHERE id=?', incident.id));
  }
  validGender(value) { return ['male', 'female'].includes(value) ? value : null; }
  orderSuspension(captain) {
    return captain?.order_suspended_until && new Date(captain.order_suspended_until) > new Date()
      ? { until: captain.order_suspended_until, reason: captain.suspension_reason } : null;
  }
  normalizeCaptainVehicle(value) {
    const text = String(value || '').trim().toLowerCase();
    if (Object.hasOwn(RIDE_VEHICLE_CAPACITY, text)) return text;
    if (/موتوسيكل|موتسيكل|motorcycle|bike/.test(text)) return 'motorcycle';
    if (/ميكروباص|microbus|minibus/.test(text)) return 'microbus';
    if (/تاكسي|taxi/.test(text)) return 'taxi';
    if (/ملاكي|عربية|سيارة|private|car/.test(text)) return 'private_car';
    return null;
  }
  passengerGenderOf(order, customer) {
    return this.validGender(order?.passenger_gender || order?.passengerGender) || this.validGender(customer?.gender);
  }
  isProhibitedMotorcycleRide(order, customer, captain) {
    const passengerGender = this.passengerGenderOf(order, customer);
    return order?.type === 'ride' && (order.ride_vehicle_type || order.vehicleType || 'taxi') === 'motorcycle'
      && passengerGender && this.validGender(captain?.gender) && captain.gender !== passengerGender;
  }
  effectivePreferredGender(order, customer) {
    return order?.type === 'ride' && (order.ride_vehicle_type || order.vehicleType || 'taxi') === 'motorcycle' && this.passengerGenderOf(order, customer)
      ? this.passengerGenderOf(order, customer) : (order?.preferred_captain_gender || order?.preferredCaptainGender || 'any');
  }
  savedPassengerView(row) {
    return row ? { id: row.id, name: row.name, relationship: row.relationship, gender: row.gender, phone: row.phone || '', createdAt: row.created_at, updatedAt: row.updated_at } : null;
  }
  savedAddressView(row) {
    return row ? {
      id: row.id, label: row.label, kind: row.kind, address: row.address,
      lat: row.lat, lng: row.lng, pinConfirmed: Boolean(row.pin_confirmed),
      notes: row.notes || '', isDefault: Boolean(row.is_default),
      createdAt: row.created_at, updatedAt: row.updated_at,
    } : null;
  }
  recentPlacesFromOrders(rows, limit = 8) {
    const byKey = new Map();
    const add = (entry) => {
      if (!entry.address) return;
      const key = [entry.kind, entry.name, entry.address, entry.lat ?? '', entry.lng ?? ''].join('|').toLocaleLowerCase('ar-EG');
      const existing = byKey.get(key);
      if (existing) { existing.useCount += 1; return; }
      byKey.set(key, { ...entry, useCount: 1 });
    };
    for (const order of rows) {
      add({ kind: 'pickup', name: order.type === 'ride' ? order.pickup_address : order.place_name, address: order.pickup_address, lat: order.pickup_lat, lng: order.pickup_lng, pinConfirmed: Boolean(order.pickup_pin_confirmed), accuracy: order.pickup_accuracy ?? null, orderId: order.id, orderType: order.type, lastUsedAt: order.created_at });
      add({ kind: 'dropoff', name: order.dropoff_address, address: order.dropoff_address, lat: order.dropoff_lat, lng: order.dropoff_lng, pinConfirmed: Boolean(order.dropoff_pin_confirmed), accuracy: order.dropoff_accuracy ?? null, orderId: order.id, orderType: order.type, lastUsedAt: order.created_at });
    }
    return [...byKey.values()].sort((a, b) => String(b.lastUsedAt).localeCompare(String(a.lastUsedAt)) || b.useCount - a.useCount)
      .slice(0, Math.max(1, Math.min(12, Number(limit) || 8)));
  }
  validateSavedPassenger(body) {
    const name = String(body.name || '').trim();
    const relationship = String(body.relationship || 'other').trim();
    const gender = this.validGender(body.gender);
    const phone = String(body.phone || '').replace(/[\s-]/g, '') || null;
    if (name.length < 2 || name.length > 80) throw httpError(422, 'اكتب اسم الراكب');
    if (!['self','son','daughter','husband','wife','relative','other'].includes(relationship)) throw httpError(422, 'صلة الراكب غير صحيحة');
    if (!gender) throw httpError(422, 'اختر نوع الراكب: راجل أو ست');
    if (phone && !/^\+?\d{10,15}$/.test(phone)) throw httpError(422, 'رقم هاتف الراكب غير صحيح');
    return { name, relationship, gender, phone };
  }
  captainMatchesPreference(order, customer, captain) {
    const pref = this.effectivePreferredGender(order, customer);
    return pref === 'any' || captain?.gender === pref;
  }
  async recordSafetyViolation(captain, order, action) {
    const existing = this.orderSuspension(captain);
    if (existing) return existing;
    const until = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const reason = WASLNY_SAFETY_REASON;
    await this.db.batch([
      ['INSERT INTO safety_violations VALUES(?,?,?,?,?,?,?)',
        [newId('vio'), captain.id, order?.id || null, 'waslny_motorcycle_gender', reason, until, nowIso()]],
      ['UPDATE users SET order_suspended_until=?, suspension_reason=? WHERE id=?', [until, reason, captain.id]],
    ]);
    await this.audit(captain.id, 'safety_violation', order?.id || captain.id, action, { reason, suspendedUntil: until });
    await this.flag(captain.id, order?.id || null, reason, 'high');
    await this.notify(captain.id, 'إيقاف استقبال الطلبات أسبوعًا', `${reason}. لن تستقبل أو تقبل أي طلب حتى ${until}.`, order?.id || null);
    return { until, reason };
  }

  async consentState(user){const required=user.role==='captain'?['privacy','captainGuide']:user.role==='customer'?['privacy','customerTerms']:[];const rows=await this.db.all('SELECT document,version,accepted_at FROM consent_records WHERE user_id=? ORDER BY accepted_at DESC',user.id);const accepted={};for(const r of rows)if(!accepted[r.document])accepted[r.document]={version:r.version,acceptedAt:r.accepted_at};const missing=required.filter(d=>accepted[d]?.version!==LEGAL_DOCUMENTS[d].version);return{required,accepted,missing,needsConsent:missing.length>0,currentVersions:LEGAL_DOCUMENTS};}
  async recordConsent(userId,role,source){const docs=role==='captain'?['privacy','captainGuide']:role==='customer'?['privacy','customerTerms']:[];if(docs.length)await this.db.batch(docs.map(d=>['INSERT OR IGNORE INTO consent_records VALUES(?,?,?,?,?,?)',[newId('con'),userId,d,LEGAL_DOCUMENTS[d].version,source,nowIso()]]));}
  complaintView(c){if(!c)return null;const terminal=['proven','rejected','resolved'].includes(c.status);const due=c.sla_due_at||new Date(new Date(c.created_at).getTime()+COMPLAINT_SLA_HOURS*3600000).toISOString();const ms=new Date(due)-Date.now();return{...c,slaDueAt:due,firstResponseAt:c.first_response_at||null,slaState:terminal?'closed':ms<0?'overdue':ms<=86400000?'due_soon':'on_time'};}
  supportUserView(u){return u?{id:u.id,name:u.name,role:baseRole(u),status:u.status,verificationStatus:u.verification_status}:null;}
  supportOrderView(o){return o?{id:o.id,type:o.type,status:o.status,proposedFare:o.proposed_fare,finalFare:o.final_fare,platformFee:o.platform_fee,createdAt:o.created_at,updatedAt:o.updated_at}:null;}
  // Bounded periodic purge (Node parity): expired reverse/search rows are
  // deleted, not merely ignored; legacy shared reverse keys carrying raw
  // coordinates (comma in the key) are purged at any age.
  async cleanupExpiredNominatimCache(force = false) {
    const now = Date.now();
    if (!force && now - nominatimCacheCleanupAt < 60 * 60 * 1000) return 0;
    nominatimCacheCleanupAt = now;
    const cutoff = new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString();
    const result = await this.db.run(`WITH expired AS (
           SELECT key FROM system_settings
           WHERE ((key LIKE 'reverse:%' OR key LIKE 'search:%')
                  AND (updated_at IS NULL OR updated_at <= ?))
              OR key LIKE 'reverse:%,%'
           ORDER BY updated_at LIMIT 500)
         DELETE FROM system_settings WHERE key IN (SELECT key FROM expired)`, cutoff);
    return changesOf(result);
  }
  async nominatimCacheGet(key) {
    await this.cleanupExpiredNominatimCache();
    const row = await this.db.one('SELECT value,updated_at FROM system_settings WHERE key=?', key);
    if (!row) return null;
    const updatedAt = Date.parse(row.updated_at || '');
    if (!Number.isFinite(updatedAt) || Date.now() - updatedAt > 30 * 24 * 60 * 60 * 1000) {
      await this.db.run('DELETE FROM system_settings WHERE key=?', key);
      return null;
    }
    try { return JSON.parse(row.value); } catch {
      await this.db.run('DELETE FROM system_settings WHERE key=?', key);
      return null;
    }
  }
  async nominatimCacheSet(key, payload) {
    await this.cleanupExpiredNominatimCache();
    await this.db.run('INSERT INTO system_settings VALUES(?,?,NULL,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at', key, JSON.stringify(payload), nowIso());
  }
  // Reverse results are private to one account: opaque hashes of the user
  // and the 4-decimal cell, never the raw user id or coordinates.
  async reverseCacheKey(userId, lat, lng) {
    return `reverse:${await sha256Hex(userId)}:${await sha256Hex(`${lat.toFixed(4)},${lng.toFixed(4)}`)}`;
  }
  // Cached search places carry no distance (the cache cell is 2 decimals,
  // the bias is exact): recompute from this request's bias on every reply.
  withSearchDistances(payload, bias) {
    const places = Array.isArray(payload?.places) ? payload.places : [];
    return { ...payload, places: places.map((place) => ({
      ...place,
      distanceKm: bias.lat === null ? null : haversineKm(bias.lat, bias.lng, place.lat, place.lng),
      distanceKind: bias.lat === null ? null : 'straight_line_estimate',
    })) };
  }
  async claimNominatimGate() {
    const now = Date.now();
    await this.db.run("INSERT OR IGNORE INTO system_settings(key,value,updated_by,updated_at) SELECT 'nominatim:gate',value,NULL,updated_at FROM system_settings WHERE key='nominatim:last_call'");
    const claimed = await this.db.one(`INSERT INTO system_settings(key,value,updated_by,updated_at) VALUES('nominatim:gate',?,NULL,?)
      ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at
      WHERE CAST(system_settings.value AS INTEGER) <= ? RETURNING value`, JSON.stringify(now), nowIso(), now - 1100);
    return Boolean(claimed);
  }
  supportComplaintView(c){const v=this.complaintView(c);return v?{id:v.id,orderId:v.order_id,reporterId:v.reporter_id,againstId:v.against_id,category:v.category,details:v.details,status:v.status,assignedTo:v.assigned_to||null,slaDueAt:v.slaDueAt,firstResponseAt:v.firstResponseAt,slaState:v.slaState,createdAt:v.created_at,updatedAt:v.updated_at}:null;}
  captainDocumentUploadsEnabled(){return this.env.CAPTAIN_DOCUMENT_UPLOADS_ENABLED==='1'||this.env.CAPTAIN_DOCUMENT_UPLOADS_ENABLED===true;}
  captainDocumentImageDimensions(bytes,mimeType){
    const u16be=(o)=>(bytes[o]<<8)|bytes[o+1];
    const u32be=(o)=>((bytes[o]<<24)>>>0)+(bytes[o+1]<<16)+(bytes[o+2]<<8)+bytes[o+3];
    const u24le=(o)=>bytes[o]|(bytes[o+1]<<8)|(bytes[o+2]<<16);
    const u16le=(o)=>bytes[o]|(bytes[o+1]<<8);
    const text=(a,b)=>String.fromCharCode(...bytes.subarray(a,b));
    if(mimeType==='image/png'){
      if(bytes.length<45||u32be(8)!==13||text(12,16)!=='IHDR'||!text(bytes.length-12,bytes.length).includes('IEND'))return null;
      return{width:u32be(16),height:u32be(20)};
    }
    if(mimeType==='image/jpeg'){
      if(bytes.length<4||bytes[bytes.length-2]!==255||bytes[bytes.length-1]!==217)return null;
      let offset=2;
      while(offset+9<bytes.length){
        if(bytes[offset]!==255)return null;
        let marker=bytes[offset+1];
        while(marker===255&&offset+2<bytes.length){offset+=1;marker=bytes[offset+1];}
        if(marker===216||marker===1||(marker>=208&&marker<=215)){offset+=2;continue;}
        if(offset+4>bytes.length)return null;
        const length=u16be(offset+2);
        if(length<2||offset+2+length>bytes.length)return null;
        if([192,193,194,195,197,198,199,201,202,203,205,206,207].includes(marker)){
          if(length<7)return null;
          return{width:u16be(offset+7),height:u16be(offset+5)};
        }
        if(marker===218)return null;
        offset+=2+length;
      }
      return null;
    }
    if(mimeType==='image/webp'){
      if(bytes.length<21)return null;
      const riffSize=bytes[4]|(bytes[5]<<8)|(bytes[6]<<16)|(bytes[7]<<24);
      if(riffSize+8>bytes.length)return null;
      const chunk=text(12,16);
      if(chunk==='VP8X'&&bytes.length>=30)return{width:u24le(24)+1,height:u24le(27)+1};
      if(chunk==='VP8L'&&bytes.length>=25&&bytes[20]===47){
        const bits=bytes[21]|(bytes[22]<<8)|(bytes[23]<<16)|(bytes[24]<<24);
        return{width:(bits&0x3fff)+1,height:((bits>>>14)&0x3fff)+1};
      }
      if(chunk==='VP8 '&&bytes.length>=30&&bytes[23]===157&&bytes[24]===1&&bytes[25]===42){
        return{width:u16le(26)&0x3fff,height:u16le(28)&0x3fff};
      }
      return null;
    }
    return null;
  }
  async validateCaptainDocument(body){
    const type=String(body.documentType||'');
    if(!CAPTAIN_DOCUMENT_TYPES.includes(type))throw httpError(422,'نوع المستند غير صحيح');
    const dataUrl=String(body.dataUrl||'');
    const m=dataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
    if(!m)throw httpError(422,'ارفع صورة JPG أو PNG أو WebP فقط');
    let bytes;
    try{bytes=Uint8Array.from(atob(m[2]),ch=>ch.charCodeAt(0));}catch{throw httpError(422,'محتوى الصورة غير صالح');}
    if(!bytes.length||bytes.length>2000000)throw httpError(413,'حجم صورة المستند يجب ألا يتجاوز 2 ميجابايت');
    const ok=(m[1]==='image/jpeg'&&bytes[0]===255&&bytes[1]===216)||(m[1]==='image/png'&&[137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v))||(m[1]==='image/webp'&&String.fromCharCode(...bytes.subarray(0,4))==='RIFF'&&String.fromCharCode(...bytes.subarray(8,12))==='WEBP');
    if(!ok)throw httpError(422,'محتوى الصورة لا يطابق نوعها');
    const dimensions=this.captainDocumentImageDimensions(bytes,m[1]);
    if(!dimensions||dimensions.width<300||dimensions.height<200||dimensions.width>8000||dimensions.height>8000||dimensions.width*dimensions.height>20000000){
      const e=httpError(422,'الصورة غير صالحة أو أبعادها صغيرة؛ ارفع صورة واضحة لا تقل عن 300×200');
      e.code='invalid_document_image';throw e;
    }
    return{type,dataUrl,mimeType:m[1],sizeBytes:bytes.length,width:dimensions.width,height:dimensions.height,fileName:String(body.fileName||'').replace(/[^\w.\- ]/g,'').slice(0,100)||null,sha256:bytesToHex(await crypto.subtle.digest('SHA-256',bytes))};
  }
  captainDocumentView(d){return d?{id:d.id,captainId:d.captain_id,documentType:d.document_type,fileName:d.file_name,mimeType:d.mime_type,sizeBytes:d.size_bytes,sha256:d.sha256,status:d.status,reviewNote:d.review_note,reviewedBy:d.reviewed_by,reviewedAt:d.reviewed_at,expiresAt:d.expires_at||null,supersededAt:d.superseded_at||null,imageWidth:d.image_width||null,imageHeight:d.image_height||null,createdAt:d.created_at,updatedAt:d.updated_at}:null;}
  requiredCaptainDocuments(vehicleType){
    const vehicle=this.normalizeCaptainVehicle(vehicleType);
    const byVehicle={taxi:CAPTAIN_DOCUMENT_TYPES,private_car:CAPTAIN_DOCUMENT_TYPES,microbus:CAPTAIN_DOCUMENT_TYPES,motorcycle:CAPTAIN_DOCUMENT_TYPES};
    return [...(byVehicle[vehicle]||CAPTAIN_DOCUMENT_TYPES)];
  }
  async expireCaptainDocuments(captainId=null){
    const now=nowIso();
    const rows=captainId
      ?await this.db.all("SELECT * FROM captain_documents WHERE captain_id=? AND status IN ('pending','approved') AND expires_at IS NOT NULL AND expires_at<=?",captainId,now)
      :await this.db.all("SELECT * FROM captain_documents WHERE status IN ('pending','approved') AND expires_at IS NOT NULL AND expires_at<=?",now);
    for(const doc of rows){
      const changed=await this.db.run("UPDATE captain_documents SET status='expired',updated_at=? WHERE id=? AND status IN ('pending','approved')",now,doc.id);
      if(!changesOf(changed))continue;
      await this.audit(null,'captain_document',doc.id,'expired',{captainId:doc.captain_id,documentType:doc.document_type,expiresAt:doc.expires_at});
      const captain=await this.db.one('SELECT verification_status FROM users WHERE id=?',doc.captain_id);
      if(captain?.verification_status==='verified'){
        await this.db.run("UPDATE users SET verification_status='pending',verification_note=?,verification_reviewed_at=NULL,verification_reviewed_by=NULL WHERE id=? AND verification_status='verified'",'انتهت صلاحية مستند تحقق مطلوب؛ ارفع نسخة حديثة للمراجعة',doc.captain_id);
      }
      await this.notify(doc.captain_id,'انتهت صلاحية مستند التحقق','ارفع نسخة حديثة من المستند المنتهي حتى تكتمل مراجعة حسابك.');
    }
    return rows.length;
  }
  async captainDocumentState(captain){
    await this.expireCaptainDocuments(captain.id);
    const required=this.requiredCaptainDocuments(captain.vehicle_type);
    const rows=await this.db.all('SELECT * FROM captain_documents WHERE captain_id=? ORDER BY created_at DESC,id DESC',captain.id);
    const current={};
    for(const row of rows)if(row.status!=='superseded'&&!current[row.document_type])current[row.document_type]=row;
    const missing=required.filter(type=>current[type]?.status!=='approved');
    return{required,current,missing,complete:missing.length===0,statuses:Object.fromEntries(required.map(type=>[type,current[type]?.status||'missing']))};
  }
  async assertCaptainDocumentsApproved(captain){
    const state=await this.captainDocumentState(captain);
    if(!state.complete){
      const e=httpError(409,'لا يمكن اعتماد الكابتن قبل قبول كل مستندات التحقق المطلوبة وعدم انتهاء صلاحيتها');
      e.code='captain_documents_incomplete';e.missingDocuments=state.missing;e.documentStatuses=state.statuses;
      throw e;
    }
    return state;
  }
  async publicUser(user, options = {}) {
    if (!user) return null;
    const accountBaseRole = baseRole(user);
    const activeRole = effectiveRole(user);
    const granted = grantedRoles(user);
    const statsRole = options.roleOverride || (['customer','captain'].includes(activeRole) ? activeRole : (['customer','captain'].includes(accountBaseRole) ? accountBaseRole : 'customer'));
    const [stats, authIdentity, consent, capabilities, feeExemptOrders] = await Promise.all([
      this.userStats(user.id, statsRole, user),
      this.db.one('SELECT provider FROM auth_identities WHERE user_id=?', user.id),
      this.consentState({ ...user, role: activeRole }),
      this.capabilitiesFor({ ...user, role: activeRole }),
      this.feeExemptOrdersTotal(user),
    ]);
    const trust = this.trustForUser({ ...user, role: statsRole }, stats, options.includeTrustReason === true);
    return {
      id: user.id, role: options.roleOverride || activeRole, baseRole: accountBaseRole, activeRole,
      multiRoleEnabled: granted.length > 0, grantedRoles: granted, grantedRoleExpiries: activeRoleGrantExpiries(user, granted), name: user.name,
      phone: String(user.phone || '').startsWith('google:') ? '' : user.phone,
      needsPhone: String(user.phone || '').startsWith('google:'),
      phoneVerified: Boolean(user.phone_verified_at),
      phoneVerificationStatus: user.phone_verification_status || 'unverified',
      phoneVerifiedAt: user.phone_verified_at || null,
      authProvider: authIdentity?.provider || 'password',
      email: user.email,
      status: user.status, verificationStatus: user.verification_status, verificationNote: user.verification_note || null, verificationDocumentReference: user.verification_document_reference || null, verificationReviewedAt: user.verification_reviewed_at || null,
      vehicleType: user.vehicle_type, vehiclePlate: user.vehicle_plate,
      gender: user.gender || null, needsGender: !this.validGender(user.gender),
      orderSuspension: this.orderSuspension(user),
      referralCode: user.referral_code, feeExemptOrders, fareCreditBalance: user.fare_credit_balance || 0, consent, captainDocumentUploadsEnabled: this.captainDocumentUploadsEnabled(),
      createdAt: user.created_at, stats, trust, activityRank: activityRank(stats, statsRole),
      rankingScore: statsRole === 'captain' ? captainScore(stats) : trust.score,
      rankingEligible: statsRole === 'captain' && (stats.effectiveCompletedOrders ?? stats.completedOrders) >= RANKING_MIN_COMPLETED,
      capabilities, banUntil: user.ban_until || null, banReason: user.ban_reason || null, closedAt: user.closed_at || null, forceProfileCompletion: Boolean(user.force_profile_completion),
    };
  }

  couponView(c) { return c ? { id:c.id, code:c.code, title:c.title, audience:c.audience, rewardType:c.reward_type, amount:c.amount, maxRedemptions:c.max_redemptions, perUserLimit:c.per_user_limit, startsAt:c.starts_at, expiresAt:c.expires_at, active:Boolean(c.active), redemptionCount:c.redemption_count, createdBy:c.created_by, createdAt:c.created_at, updatedAt:c.updated_at } : null; }
  couponInput(body, existing = {}) {
    const code = String(body.code ?? existing.code ?? '').trim().toUpperCase();
    const title = String(body.title ?? existing.title ?? '').trim();
    const audience = String(body.audience ?? existing.audience ?? 'both');
    const rewardType = String(body.rewardType ?? body.reward_type ?? existing.reward_type ?? '');
    const amount = Number(body.amount ?? existing.amount);
    const maxRedemptions = body.maxRedemptions === undefined && body.max_redemptions === undefined ? (existing.max_redemptions ?? null) : (body.maxRedemptions ?? body.max_redemptions);
    const perUserLimit = Number(body.perUserLimit ?? body.per_user_limit ?? existing.per_user_limit ?? 1);
    const startsAt = body.startsAt ?? body.starts_at ?? existing.starts_at ?? null;
    const expiresAt = body.expiresAt ?? body.expires_at ?? existing.expires_at ?? null;
    const active = body.active === undefined ? (existing.active ?? 1) : (body.active ? 1 : 0);
    if (!/^[A-Z0-9][A-Z0-9_-]{2,39}$/.test(code)) throw httpError(422, 'كود الكوبون من 3 إلى 40 حرفًا أو رقمًا');
    if (title.length < 2 || title.length > 120) throw httpError(422, 'اكتب عنوانًا واضحًا للكوبون');
    if (!['customer','captain','both'].includes(audience)) throw httpError(422, 'جمهور الكوبون غير صحيح');
    if (!['fee_exempt_orders','negotiation_points','fare_credit'].includes(rewardType)) throw httpError(422, 'نوع مكافأة الكوبون غير صحيح');
    if (!Number.isFinite(amount) || amount <= 0 || amount > 100000 || (rewardType !== 'fare_credit' && !Number.isInteger(amount))) throw httpError(422, 'قيمة مكافأة الكوبون غير صحيحة');
    if (maxRedemptions !== null && maxRedemptions !== '' && (!Number.isInteger(Number(maxRedemptions)) || Number(maxRedemptions) < 1)) throw httpError(422, 'الحد الأقصى للاستخدام غير صحيح');
    if (!Number.isInteger(perUserLimit) || perUserLimit < 1 || perUserLimit > 100) throw httpError(422, 'حد الاستخدام لكل حساب غير صحيح');
    for (const value of [startsAt, expiresAt]) if (value && Number.isNaN(Date.parse(value))) throw httpError(422, 'تاريخ الكوبون غير صحيح');
    if (startsAt && expiresAt && Date.parse(expiresAt) <= Date.parse(startsAt)) throw httpError(422, 'انتهاء الكوبون لازم يكون بعد بدايته');
    return { code, title, audience, rewardType, amount: rewardType === 'fare_credit' ? money(amount) : amount, maxRedemptions: maxRedemptions === '' || maxRedemptions === null ? null : Number(maxRedemptions), perUserLimit, startsAt: startsAt || null, expiresAt: expiresAt || null, active };
  }
  async myCoupons(userId) {
    const [u, rows] = await Promise.all([
      this.db.one('SELECT id, fare_credit_balance, fee_exempt_orders FROM users WHERE id=?', userId),
      this.db.all(`SELECT r.id,r.reward_type,r.amount,r.created_at,c.code,c.title FROM coupon_redemptions r JOIN coupons c ON c.id=r.coupon_id WHERE r.user_id=? ORDER BY r.created_at DESC LIMIT 100`, userId),
    ]);
    return { fareCreditBalance: u?.fare_credit_balance || 0, feeExemptOrders: await this.feeExemptOrdersTotal(u),
      redemptions: rows.map((r) => ({ id:r.id, code:r.code, title:r.title, rewardType:r.reward_type, amount:r.amount, createdAt:r.created_at })) };
  }
  async pointState(captainId) {
    const dateKey = cairoDateKey();
    const [usageRow, walletRow] = await Promise.all([
      this.db.one('SELECT * FROM negotiation_usage WHERE captain_id=? AND date_key=?', captainId, dateKey),
      this.db.one('SELECT balance FROM point_wallets WHERE captain_id=?', captainId),
    ]);
    const usage = usageRow || { free_used: 0, paid_used: 0 };
    const wallet = walletRow || { balance: 0 };
    return {
      dateKey, timezone: 'Africa/Cairo',
      freeTotal: FREE_NEGOTIATIONS_PER_DAY,
      freeUsed: usage.free_used,
      freeRemaining: Math.max(0, FREE_NEGOTIATIONS_PER_DAY - usage.free_used),
      paidUsedToday: usage.paid_used, paidBalance: wallet.balance,
      extraPointPrice: EXTRA_NEGOTIATION_PRICE,
    };
  }

  async exportRows(sql, ...params) {
    const pageSize = 1000; const rows = [];
    for (let offset = 0; ; offset += pageSize) {
      const page = await this.db.all(`${sql} LIMIT ? OFFSET ?`, ...params, pageSize, offset);
      rows.push(...page);
      if (page.length < pageSize) return rows;
    }
  }
  async exportOrderView(order, user) {
    const view = await this.orderView(order, user);
    const party = (id, role) => id ? { role, isSelf: id === user.id } : null;
    return { ...view, customer: party(order.customer_id, 'customer'), captain: party(order.captain_id, 'captain'),
      passengerName: order.customer_id === user.id ? view.passengerName : null,
      passengerPhone: order.customer_id === user.id ? view.passengerPhone : null,
      recipientName: order.customer_id === user.id ? view.recipientName : null,
      recipientPhone: order.customer_id === user.id ? view.recipientPhone : null,
      offers: (view.offers || []).map((offer) => ({ id: offer.id, orderId: offer.orderId,
        captain: { role: 'captain', isSelf: offer.captainId === user.id }, kind: offer.kind, fare: offer.fare,
        status: offer.status, platformFee: offer.platformFee, captainNet: offer.captainNet,
        feeNeedsAdminConfig: offer.feeNeedsAdminConfig, createdAt: offer.createdAt })),
      deliveryConfirmation: view.deliveryConfirmation ? { required: view.deliveryConfirmation.required,
        status: view.deliveryConfirmation.status, expiresAt: view.deliveryConfirmation.expiresAt,
        attemptsRemaining: view.deliveryConfirmation.attemptsRemaining, locked: view.deliveryConfirmation.locked } : null };
  }
  async accountExport(user) {
    const orderRows = await this.exportRows('SELECT * FROM orders WHERE customer_id=? OR captain_id=? ORDER BY created_at DESC,id DESC', user.id, user.id);
    const collections = {
      consentRecords: await this.exportRows('SELECT document,version,source,accepted_at FROM consent_records WHERE user_id=? ORDER BY accepted_at,id', user.id),
      orders: await Promise.all(orderRows.map((o) => this.exportOrderView(o, user))),
      offers: await this.exportRows('SELECT id,order_id,kind,fare,status,created_at,updated_at FROM offers WHERE captain_id=? ORDER BY created_at DESC,id DESC', user.id),
      complaints: (await this.exportRows('SELECT id,order_id,reporter_id,against_id,category,details,status,resolution_note,resolution_outcome,sla_due_at,first_response_at,created_at,updated_at,resolved_at FROM complaints WHERE reporter_id=? OR against_id=? ORDER BY created_at DESC,id DESC', user.id, user.id))
        .map((c) => ({ id:c.id, orderId:c.order_id, direction:c.reporter_id===user.id?'reported_by_me':'against_me', category:c.category, details:c.details, status:c.status, resolutionNote:c.resolution_note, resolutionOutcome:c.resolution_outcome, slaDueAt:c.sla_due_at, firstResponseAt:c.first_response_at, createdAt:c.created_at, updatedAt:c.updated_at, resolvedAt:c.resolved_at })),
      ratings: (await this.exportRows('SELECT id,order_id,rater_id,ratee_id,stars,tags,comment,created_at FROM ratings WHERE rater_id=? OR ratee_id=? ORDER BY created_at DESC,id DESC', user.id, user.id))
        .map((r) => ({ id:r.id, orderId:r.order_id, direction:r.rater_id===user.id?'given_by_me':'received_by_me', stars:r.stars, tags:r.tags, comment:r.comment, createdAt:r.created_at })),
      trustIncidents: await this.exportRows('SELECT id,order_id,complaint_id,type,severity,status,details,evidence_note,review_note,reviewed_at,probation_until,restriction,created_at,updated_at FROM trust_incidents WHERE user_id=? OR reporter_id=? ORDER BY created_at DESC,id DESC', user.id, user.id),
      notifications: await this.exportRows('SELECT id,title,body,order_id,is_read,read_at,created_at FROM notifications WHERE user_id=? ORDER BY created_at DESC,id DESC', user.id),
      savedPassengers: await this.exportRows('SELECT id,name,relationship,gender,phone,created_at,updated_at FROM saved_passengers WHERE owner_id=? ORDER BY created_at,id', user.id),
      savedAddresses: await this.exportRows('SELECT id,label,kind,address,lat,lng,pin_confirmed,notes,is_default,created_at,updated_at FROM saved_addresses WHERE owner_id=? ORDER BY is_default DESC,updated_at DESC,id', user.id),
      ledger: await this.exportRows('SELECT id,order_id,type,amount,reference,created_at FROM ledger WHERE user_id=? ORDER BY created_at DESC,id DESC', user.id),
      couponRedemptions: (await this.exportRows('SELECT r.id,r.reward_type,r.amount,r.created_at,c.code,c.title FROM coupon_redemptions r JOIN coupons c ON c.id=r.coupon_id WHERE r.user_id=? ORDER BY r.created_at DESC,r.id DESC', user.id))
        .map((r) => ({ id:r.id, code:r.code, title:r.title, rewardType:r.reward_type, amount:r.amount, createdAt:r.created_at })),
      captainDocuments: await this.exportRows('SELECT id,document_type,file_name,mime_type,size_bytes,sha256,status,review_note,reviewed_at,expires_at,superseded_at,image_width,image_height,created_at,updated_at FROM captain_documents WHERE captain_id=? ORDER BY created_at,id', user.id),
      authIdentities: await this.exportRows('SELECT provider,email,created_at,updated_at FROM auth_identities WHERE user_id=? ORDER BY created_at,provider', user.id),
      sessions: await this.exportRows('SELECT created_at,expires_at FROM sessions WHERE user_id=? ORDER BY created_at DESC,expires_at DESC', user.id),
      pointPurchases: await this.exportRows('SELECT id,points,amount,currency,status,provider,provider_status,expires_at,confirmed_at,created_at,updated_at FROM point_purchases WHERE captain_id=? ORDER BY created_at DESC,id DESC', user.id),
      negotiationUsage: await this.exportRows('SELECT date_key,free_used,paid_used FROM negotiation_usage WHERE captain_id=? ORDER BY date_key DESC', user.id),
      referralRewards: (await this.exportRows('SELECT id,referrer_id,referred_id,exempt_orders,status,created_at FROM referral_rewards WHERE referrer_id=? OR referred_id=? ORDER BY created_at DESC,id DESC', user.id, user.id))
        .map((r) => ({ id:r.id, direction:r.referrer_id===user.id?'referrer':'referred', exemptOrders:r.exempt_orders, status:r.status, createdAt:r.created_at })),
      safetyViolations: await this.exportRows('SELECT id,order_id,type,reason,suspended_until,created_at FROM safety_violations WHERE captain_id=? ORDER BY created_at DESC,id DESC', user.id),
      fraudFlags: await this.exportRows('SELECT id,order_id,reason,severity,status,created_at FROM fraud_flags WHERE user_id=? ORDER BY created_at DESC,id DESC', user.id),
      deliveryConfirmationCodes: await this.exportRows('SELECT id,order_id,status,attempts,max_attempts,expires_at,consumed_at,locked_at,created_at,updated_at FROM delivery_confirmation_codes WHERE customer_id=? OR captain_id=? ORDER BY created_at DESC,id DESC', user.id, user.id),
      pushDevices: await this.exportRows('SELECT id,provider,platform,status,last_seen_at,created_at,updated_at FROM push_devices WHERE user_id=? ORDER BY created_at DESC,id DESC', user.id),
      notificationDeliveries: await this.exportRows('SELECT id,notification_id,channel,status,attempts,next_attempt_at,created_at,updated_at FROM notification_deliveries WHERE user_id=? ORDER BY created_at DESC,id DESC', user.id),
      auditLog: await this.exportRows('SELECT id,entity,entity_id,action,created_at FROM audit_log WHERE actor_id=? ORDER BY created_at DESC,id DESC', user.id),
    };
    const supportThreadRows = await this.exportRows('SELECT id,order_id,subject,category,status,first_response_at,last_message_at,closed_at,created_at,updated_at FROM support_threads WHERE user_id=? ORDER BY created_at DESC,id DESC', user.id);
    collections.supportThreads = [];
    for (const t of supportThreadRows) {
      const msgs = await this.exportRows('SELECT sender_id,sender_role,body,created_at FROM support_messages WHERE thread_id=? AND is_internal=0 ORDER BY created_at,id', t.id);
      collections.supportThreads.push({ id:t.id, orderId:t.order_id, subject:t.subject, category:t.category, status:t.status,
        firstResponseAt:t.first_response_at, lastMessageAt:t.last_message_at, closedAt:t.closed_at, createdAt:t.created_at, updatedAt:t.updated_at,
        messages: msgs.map((m) => ({ direction:m.sender_id===user.id?'sent_by_me':'support', senderRole:m.sender_role, body:m.body, createdAt:m.created_at })) });
    }
    collections.supportMessagesSent = (await this.exportRows(`SELECT m.id,m.thread_id,m.sender_role,m.body,m.is_internal,m.created_at FROM support_messages m
      JOIN support_threads t ON t.id=m.thread_id WHERE m.sender_id=? AND t.user_id<>? ORDER BY m.created_at DESC,m.id DESC`, user.id, user.id))
      .map((m) => ({ id:m.id, threadId:m.thread_id, senderRole:m.sender_role, body:m.body, internal:Boolean(m.is_internal), createdAt:m.created_at }));
    const balances = await this.db.one('SELECT fare_credit_balance,fee_exempt_orders FROM users WHERE id=?', user.id) || {};
    const wallet = await this.db.one('SELECT balance FROM point_wallets WHERE captain_id=?', user.id);
    return { exportedAt: nowIso(), account: await this.publicUser(user),
      balances: { fareCreditBalance: balances.fare_credit_balance || 0, feeExemptOrders: await this.feeExemptOrdersTotal({ id: user.id, fee_exempt_orders: balances.fee_exempt_orders }), negotiationPoints: wallet?.balance || 0 },
      ...collections,
      exportMeta: { complete: true, truncated: false, pageSize: 1000,
        counts: Object.fromEntries(Object.entries(collections).map(([k, v]) => [k, v.length])),
        excluded: ['counterparty personal data', 'document images', 'password/session/push tokens', 'delivery code values and hashes', 'payment checkout references', 'internal support notes written by others', 'support thread owner/staff identities'] } };
  }
  async deletionBlockers(user) {
    const blockers = [];
    if ((await this.db.one("SELECT COUNT(*) c FROM orders WHERE (customer_id=? OR captain_id=?) AND status NOT IN ('completed','cancelled')", user.id, user.id)).c)
      blockers.push({ code:'active_order', message:'لا يمكن حذف الحساب أثناء وجود طلب نشط أو نزاع مفتوح' });
    if ((await this.db.one("SELECT COUNT(*) c FROM complaints WHERE (reporter_id=? OR against_id=?) AND status NOT IN ('proven','rejected','resolved')", user.id, user.id)).c)
      blockers.push({ code:'open_complaint', message:'لا يمكن حذف الحساب أثناء وجود شكوى مفتوحة؛ انتظر قرارها أو تواصل مع الدعم' });
    if ((await this.db.one("SELECT COUNT(*) c FROM support_threads WHERE user_id=? AND status<>'closed'", user.id)).c)
      blockers.push({ code:'open_support_thread', message:'لا يمكن حذف الحساب أثناء وجود محادثة دعم مفتوحة؛ انتظر إغلاقها أو اطلب إغلاقها من خدمة العملاء' });
    if ((await this.db.one("SELECT COUNT(*) c FROM point_purchases WHERE captain_id=? AND status IN ('pending','disputed')", user.id)).c)
      blockers.push({ code:'pending_point_purchase', message:'لا يمكن حذف الحساب أثناء وجود عملية شراء نقاط معلقة' });
    const balances = await this.db.one('SELECT fare_credit_balance,fee_exempt_orders FROM users WHERE id=?', user.id) || {};
    const wallet = await this.db.one('SELECT balance FROM point_wallets WHERE captain_id=?', user.id);
    if (Number(balances.fare_credit_balance || 0) > 0 || await this.feeExemptOrdersTotal({ id: user.id, fee_exempt_orders: balances.fee_exempt_orders }) > 0 || Number(wallet?.balance || 0) > 0)
      blockers.push({ code:'positive_balance', message:'لا يمكن حذف الحساب ولديك رصيد أو نقاط أو إعفاءات متبقية؛ استخدمها أو تواصل مع الدعم' });
    return blockers;
  }
  async offerView(offer) {
    const captain = await this.db.one('SELECT * FROM users WHERE id=?', offer.captain_id);
    const fee = feeForFare(offer.fare, await this.feeTiers());
    const stats = captain ? await this.userStats(captain.id, 'captain') : null;
    return {
      id: offer.id, orderId: offer.order_id, captainId: offer.captain_id,
      captain: captain ? {
        id: captain.id, name: captain.name, vehicleType: captain.vehicle_type,
        vehiclePlate: captain.vehicle_plate, verificationStatus: captain.verification_status,
        stats, trust: this.trustForUser(captain, stats), activityRank: activityRank(stats, 'captain'), rankingEligible: (stats.effectiveCompletedOrders ?? stats.completedOrders) >= RANKING_MIN_COMPLETED,
      } : null,
      kind: offer.kind, fare: offer.fare, status: offer.status,
      platformFee: fee, captainNet: fee === null ? null : money(offer.fare - fee),
      feeNeedsAdminConfig: fee === null, createdAt: offer.created_at,
    };
  }
  async orderView(order, viewer = null) {
    const [customer, captain, offerRows] = await Promise.all([
      this.db.one('SELECT * FROM users WHERE id=?', order.customer_id),
      order.captain_id ? this.db.one('SELECT * FROM users WHERE id=?', order.captain_id) : null,
      this.db.all('SELECT * FROM offers WHERE order_id=? ORDER BY created_at', order.id),
    ]);
    const activeCaptainStages = ['captain_selected','en_route_pickup','arrived_pickup','awaiting_price_approval','purchased_or_received','en_route_customer','delivered'];
    const exactLocation = Boolean(viewer && (viewer.id === order.customer_id
      || await this.hasCap('orders.view', viewer)
      || (viewer.id === order.captain_id && activeCaptainStages.includes(order.status))));
    const pickupArea = approximateArea(order.pickup_address, 'منطقة الاستلام تقريبًا');
    const dropoffArea = approximateArea(order.dropoff_address, 'منطقة التوصيل تقريبًا');
    const [customerStats, captainStats, offers] = await Promise.all([
      customer ? this.userStats(customer.id, 'customer') : null,
      captain ? this.userStats(captain.id, 'captain') : null,
      Promise.all(offerRows.map((offer) => this.offerView(offer))),
    ]);
    return {
      id: order.id, type: order.type, status: order.status,
      customer: customer ? {
        id: customer.id, name: customer.name,
        phone: viewer && (viewer.id === customer.id || viewer.id === order.captain_id || viewer.role === 'admin') ? (String(customer.phone || '').startsWith('google:') ? '' : customer.phone) : undefined,
        stats: customerStats, trust: this.trustForUser(customer, customerStats), activityRank: activityRank(customerStats, 'customer'),
      } : null,
      captain: captain ? {
        id: captain.id, name: captain.name,
        phone: viewer && (viewer.id === captain.id || viewer.id === order.customer_id || viewer.role === 'admin') ? (String(captain.phone || '').startsWith('google:') ? '' : captain.phone) : undefined,
        vehicleType: captain.vehicle_type,
        vehiclePlate: captain.vehicle_plate, verificationStatus: captain.verification_status, stats: captainStats, trust: this.trustForUser(captain, captainStats), activityRank: activityRank(captainStats, 'captain'),
      } : null,
      placeName: exactLocation ? order.place_name : pickupArea,
      pickupAddress: exactLocation ? order.pickup_address : pickupArea,
      dropoffAddress: exactLocation ? order.dropoff_address : dropoffArea,
      pickupArea, dropoffArea, locationExact: exactLocation,
      ...(() => {
        const mask = (v) => (v === null || v === undefined ? null : Math.round(Number(v) * 100) / 100);
        return exactLocation
          ? { pickupLat: order.pickup_lat, pickupLng: order.pickup_lng, dropoffLat: order.dropoff_lat, dropoffLng: order.dropoff_lng, pickupAccuracy: order.pickup_accuracy ?? null, dropoffAccuracy: order.dropoff_accuracy ?? null, coordinatesExact: true }
          : { pickupLat: mask(order.pickup_lat), pickupLng: mask(order.pickup_lng), dropoffLat: mask(order.dropoff_lat), dropoffLng: mask(order.dropoff_lng), pickupAccuracy: null, dropoffAccuracy: null, coordinatesExact: false };
      })(),
      pickupPinConfirmed: Boolean(order.pickup_pin_confirmed), dropoffPinConfirmed: Boolean(order.dropoff_pin_confirmed),
      distanceKm: haversineKm(order.pickup_lat, order.pickup_lng, order.dropoff_lat, order.dropoff_lng),
      distanceKind: haversineKm(order.pickup_lat, order.pickup_lng, order.dropoff_lat, order.dropoff_lng) === null ? null : 'straight_line_estimate',
      distanceLabel: haversineKm(order.pickup_lat, order.pickup_lng, order.dropoff_lat, order.dropoff_lng) === null ? null : 'مسافة مستقيمة تقريبية، ليست مسافة الطريق أو وقت الوصول',
      details: order.details, quantity: order.quantity, notes: order.notes,
      passengerCount: order.passenger_count, vehiclePreference: order.vehicle_preference,
      vehicleType: order.ride_vehicle_type || (order.type === 'ride' ? 'taxi' : null), preferredCaptainGender: order.preferred_captain_gender || 'any',
      passengerGender: order.type === 'ride' && ((order.ride_vehicle_type || 'taxi') === 'motorcycle' || (viewer && (viewer.id === order.customer_id || viewer.id === order.captain_id || viewer.role === 'admin'))) ? this.passengerGenderOf(order, customer) : null,
      passengerRelationship: viewer && (viewer.id === order.customer_id || viewer.id === order.captain_id || viewer.role === 'admin') ? order.passenger_relationship : null,
      passengerName: viewer && (viewer.id === order.customer_id || viewer.id === order.captain_id || viewer.role === 'admin') ? order.passenger_name : null,
      passengerPhone: viewer && (viewer.id === order.customer_id || viewer.id === order.captain_id || viewer.role === 'admin') ? order.passenger_phone : null,
      recipientName: viewer && (viewer.id === order.customer_id || viewer.id === order.captain_id || viewer.role === 'admin') ? order.recipient_name : null,
      recipientPhone: viewer && (viewer.id === order.customer_id || viewer.id === order.captain_id || viewer.role === 'admin') ? order.recipient_phone : null,
      stops: exactLocation ? order.stops : null,
      purchaseEstimate: order.purchase_estimate, proposedFare: order.proposed_fare, finalFare: order.final_fare,
      actualPurchaseAmount: order.actual_purchase_amount, invoiceData: order.invoice_data,
      substituteText: order.substitute_text, priceApprovalStatus: order.price_approval_status,
      platformFee: order.platform_fee, standardPlatformFee: order.standard_platform_fee,
      feeExemptApplied: Boolean(order.fee_exempt_applied), fareCreditApplied: order.fare_credit_applied || 0,
      estimatedCustomerTotal: money((order.type === 'ride' ? 0 : order.purchase_estimate) + (order.final_fare || order.proposed_fare)),
      customerDueTotal: money((order.type === 'ride' ? 0 : (order.actual_purchase_amount ?? order.purchase_estimate)) + (order.final_fare || order.proposed_fare) - (order.fare_credit_applied || 0)),
      deliveryConfirmation: await this.deliveryConfirmationView(order, viewer),
      offers, createdAt: order.created_at, updatedAt: order.updated_at, completedAt: order.completed_at,
    };
  }
  async capabilitiesFor(user = this.user) {
    if (!user || !PRIVILEGED_ROLES.includes(user.role)) return [];
    const caps = new Set(ROLE_CAPABILITY_DEFAULTS[user.role] || []);
    const grants = await this.db.all(`SELECT * FROM capability_grants WHERE revoked_at IS NULL
      AND expires_at IS NOT NULL AND expires_at>? AND julianday(expires_at)-julianday(created_at)<=90.000001
      AND ((subject_type='role' AND subject_id=?) OR (subject_type='user' AND subject_id=?))`, nowIso(), user.role, user.id);
    for (const g of grants) if (CAPABILITY_KEYS.includes(g.capability)) caps.add(g.capability);
    if (user.role === 'support') { caps.delete('coupons.view'); caps.delete('coupons.manage'); }
    return [...caps];
  }
  async hasCap(cap, user = this.user) { return Boolean(user && (await this.capabilitiesFor(user)).includes(cap)); }
  async requireCap(cap) {
    this.requireRole(PRIVILEGED_ROLES);
    if (!(await this.hasCap(cap))) { const e = httpError(403, 'هذا الإجراء خارج صلاحياتك الممنوحة'); e.code = 'capability_required'; throw e; }
  }
  async feeReliefTotal(orderId) {
    const row = await this.db.one(`SELECT COALESCE(SUM(amount),0) total FROM ledger WHERE order_id=?
      AND type IN (${FEE_RELIEF_LEDGER_TYPES.map(() => '?').join(',')})`, orderId, ...FEE_RELIEF_LEDGER_TYPES);
    return Number(row?.total || 0);
  }
  async feeCapPlan(order, currentFee) {
    const priorRelief = await this.feeReliefTotal(order.id);
    const originalFee = money(order.standard_platform_fee ?? (currentFee + priorRelief));
    const supportFloor = Math.ceil(originalFee * 50) / 100;
    return { priorRelief, originalFee, supportFloor, supportMaxRelief: money(originalFee - supportFloor) };
  }
  assertFeeReductionWithinCap(user, plan, currentFee, reduction) {
    if (user.role === 'support') {
      if (reduction > plan.supportMaxRelief + 0.001 || plan.priorRelief + reduction > plan.supportMaxRelief + 0.001
        || currentFee - reduction < plan.supportFloor - 0.001) {
        throw httpError(403, 'خصم خدمة العملاء تراكميًا بحد أقصى 50% من رسوم المنصة الأصلية، والأكتر يحتاج مدير أو مطور', 'support_fee_discount_limit');
      }
    } else if (plan.priorRelief + reduction > plan.originalFee + 0.001) {
      throw httpError(409, 'تعديل الرسوم يتعارض مع تخفيضات مسجلة سابقة على الطلب', 'fee_adjustment_conflict');
    }
  }
  isSuperAccount(target) { return Boolean(target && (baseRole(target) === 'developer' || grantedRoles(target).includes('developer'))); }
  cleanReason(body, required = true) {
    const reason = String(body?.reason || body?.note || '').trim().slice(0, 500);
    if (required && reason.length < 3) throw httpError(422, 'اكتب سببًا واضحًا للإجراء', 'reason_required');
    return reason || null;
  }
  supportPreviewText(value) {
    const text = String(value || '').replace(/\s+/g, ' ').trim();
    return text.length > 120 ? `${text.slice(0, 119)}…` : text;
  }
  async supportThreadView(t, viewer = this.user) {
    if (!t) return null;
    const isOwner = viewer && viewer.id === t.user_id;
    const staffViewer = viewer && PRIVILEGED_ROLES.includes(viewer.role) && !isOwner;
    // List queries JOIN owner/assignee (owner_* / assignee_*) so an inbox
    // page is one query, not two per thread; single-thread callers fall back.
    const owner = !staffViewer ? null
      : t.owner_id !== undefined ? (t.owner_id ? { id: t.owner_id, name: t.owner_name, role: t.owner_role, status: t.owner_status, verification_status: t.owner_verification_status } : null)
      : await this.db.one('SELECT id,name,role,status,verification_status FROM users WHERE id=?', t.user_id);
    const assignee = !staffViewer || !t.assigned_to ? null
      : t.assignee_id !== undefined ? (t.assignee_id ? { id: t.assignee_id, name: t.assignee_name, role: t.assignee_role } : null)
      : await this.db.one('SELECT id,name,role FROM users WHERE id=?', t.assigned_to);
    const ordinarySupport = staffViewer && viewer.role === 'support';
    // Preview privacy (Node parity): latest PUBLIC message only,
    // truncated, for every viewer; internal notes never preview.
    const previewRow = t.last_message_preview !== undefined
      ? { body: t.last_message_preview, created_at: t.last_message_preview_at, sender_role: t.last_message_preview_role }
      : await this.db.one(`SELECT body,created_at,sender_role FROM support_messages
          WHERE thread_id=? AND is_internal=0 ORDER BY created_at DESC, id DESC LIMIT 1`, t.id);
    const lastMessage = this.supportPreviewText(previewRow?.body);
    return { id: t.id, userId: isOwner || (staffViewer && !ordinarySupport) ? t.user_id : null,
      user: owner ? (ordinarySupport
        ? { name: owner.name, role: owner.role, status: owner.status }
        : { id: owner.id, name: owner.name, role: owner.role, status: owner.status, verificationStatus: owner.verification_status }) : null,
      orderId: t.order_id, subject: t.subject, category: t.category, status: t.status,
      assignedTo: staffViewer ? t.assigned_to : null,
      assignee: assignee ? { id: assignee.id, name: assignee.name, role: assignee.role } : null,
      assigneeName: assignee?.name || null,
      slaDueAt: t.sla_due_at, firstResponseAt: t.first_response_at,
      lastMessage, preview: lastMessage,
      lastMessageAt: previewRow?.created_at || t.last_message_at,
      lastMessageSenderRole: previewRow?.sender_role || null,
      unread: isOwner ? t.user_unread : t.staff_unread,
      closedAt: t.closed_at, createdAt: t.created_at, updatedAt: t.updated_at };
  }
  // captain_net_fare is already fare minus the charged platform fee. The
  // platform_fee and fee_exemption_applied rows are explanatory breakdowns of
  // that same net amount, so counting them in a user balance/statement would
  // deduct (or credit) the fee a second time.
  ledgerBalanceSql() { return "type NOT IN ('platform_fee','fee_exemption_applied')"; }
  async feeExemptOrdersTotal(user) {
    if (!user) return 0;
    const stamp = nowIso();
    const granted = await this.db.one(`SELECT COALESCE(SUM(orders_remaining),0) total FROM fee_exemptions
      WHERE user_id=? AND kind='orders' AND status='active' AND orders_remaining>0
        AND (starts_at IS NULL OR starts_at<=?) AND (expires_at IS NULL OR expires_at>?)`, user.id, stamp, stamp);
    return Number(user.fee_exempt_orders || 0) + Number(granted?.total || 0);
  }
  async accountingSummary(from = null, to = null, userId = null) {
    const where = ['1=1']; const params = [];
    if (from) { where.push('created_at>=?'); params.push(from); }
    if (to) { where.push('created_at<=?'); params.push(to); }
    if (userId) { where.push('user_id=?'); params.push(userId); }
    const w = where.join(' AND ');
    const byType = await this.db.all(`SELECT type, COUNT(*) c, COALESCE(SUM(amount),0) total FROM ledger WHERE ${w} GROUP BY type ORDER BY type`, ...params);
    const get = (types) => byType.filter((r) => types.includes(r.type)).reduce((a, r) => a + Number(r.total || 0), 0);
    // exemptionsGranted follows the same user/date filters as the rest of
    // the summary and counts only grants in force now (Node parity).
    const stamp = nowIso();
    const exWhere = ["status='active'", '(starts_at IS NULL OR starts_at<=?)', '(expires_at IS NULL OR expires_at>?)'];
    const exParams = [stamp, stamp];
    if (userId) { exWhere.push('user_id=?'); exParams.push(userId); }
    if (from) { exWhere.push('created_at>=?'); exParams.push(from); }
    if (to) { exWhere.push('created_at<=?'); exParams.push(to); }
    const [daily, monthly, balances, exemptions] = await Promise.all([
      this.db.all(`SELECT substr(created_at,1,10) period, COUNT(*) c, COALESCE(SUM(amount),0) total FROM ledger WHERE ${w} AND ${this.ledgerBalanceSql()} GROUP BY period ORDER BY period DESC LIMIT 62`, ...params),
      this.db.all(`SELECT substr(created_at,1,7) period, COUNT(*) c, COALESCE(SUM(amount),0) total FROM ledger WHERE ${w} AND ${this.ledgerBalanceSql()} GROUP BY period ORDER BY period DESC LIMIT 24`, ...params),
      this.db.all(`SELECT user_id, COALESCE(SUM(amount),0) balance, COUNT(*) entries FROM ledger WHERE ${w} AND ${this.ledgerBalanceSql()} AND user_id IS NOT NULL GROUP BY user_id ORDER BY ABS(balance) DESC LIMIT 200`, ...params),
      this.db.one(`SELECT COUNT(*) c FROM fee_exemptions WHERE ${exWhere.join(' AND ')}`, ...exParams),
    ]);
    return { byType, daily, monthly, balances, platformFees: -get(['platform_fee']),
      feeAdjustments: get(['fee_waiver','fee_reduction','fee_refund','fee_adjustment']),
      fareCredits: -get(['coupon_fare_credit_applied']), pointPurchases: get(['negotiation_points_purchase']),
      pointRefunds: get(['negotiation_points_refund']),
      couponCosts: get(byType.map((r) => r.type).filter((t) => t.startsWith('coupon_'))),
      exemptionsGranted: exemptions.c, totalLedger: byType.filter((r) => !['platform_fee','fee_exemption_applied'].includes(r.type)).reduce((a, r) => a + Number(r.total || 0), 0) };
  }

  parseLedgerMetadata(row) { try { return JSON.parse(row?.metadata || '{}') || {}; } catch { return {}; } }
  async accountingFilters(url) {
    const filters = { userId: url.searchParams.get('userId') || null, type: url.searchParams.get('type') || null,
      from: url.searchParams.get('from') || null, to: url.searchParams.get('to') || null };
    for (const key of ['from','to']) if (filters[key] && Number.isNaN(Date.parse(filters[key])))
      throw httpError(422, 'تاريخ التصفية غير صحيح', 'invalid_accounting_date');
    if (filters.from && filters.to && Date.parse(filters.from) > Date.parse(filters.to))
      throw httpError(422, 'نطاق تاريخ المحاسبة غير صحيح', 'invalid_accounting_date_range');
    if (filters.userId && !(await this.db.one('SELECT id FROM users WHERE id=?', filters.userId)))
      throw httpError(404, 'الحساب غير موجود', 'accounting_user_not_found');
    return filters;
  }
  async accountingLedgerPage(url, { defaultLimit = 500, maxLimit = 500 } = {}) {
    const filters = await this.accountingFilters(url);
    const { limit, cursor } = pageParams(url, { defaultLimit, maxLimit });
    const where = ['1=1']; const params = [];
    if (filters.userId) { where.push('user_id=?'); params.push(filters.userId); }
    if (filters.type) { where.push('type=?'); params.push(filters.type); }
    if (filters.from) { where.push('created_at>=?'); params.push(filters.from); }
    if (filters.to) { where.push('created_at<=?'); params.push(filters.to); }
    if (cursor) { where.push('(created_at<? OR (created_at=? AND id<?))'); params.push(cursor[0], cursor[0], cursor[1]); }
    const fetched = await this.db.all(`SELECT * FROM ledger WHERE ${where.join(' AND ')} ORDER BY created_at DESC, id DESC LIMIT ?`, ...params, limit + 1);
    const { page, pagination } = pageSlice(fetched, limit, (row) => [row.created_at, row.id]);
    return { filters, rows: page, pagination: { ...pagination, rowCount: page.length,
      isComplete: !pagination.hasMore, cursor: url.searchParams.get('cursor') || null } };
  }
  async accountingLegacyReport() {
    const stamp = nowIso();
    const [possibleDoubleExemptions, orphanUser, orphanOrder, unrelated, reversals, informational] = await Promise.all([
      this.db.all(`SELECT u.id user_id, u.fee_exempt_orders counter_orders,
          COALESCE(SUM(f.orders_remaining),0) active_grant_orders, COUNT(f.id) active_grants
        FROM users u JOIN fee_exemptions f ON f.user_id=u.id AND f.kind='orders' AND f.status='active'
          AND f.orders_remaining>0 AND (f.starts_at IS NULL OR f.starts_at<=?) AND (f.expires_at IS NULL OR f.expires_at>?)
        WHERE u.fee_exempt_orders>0 GROUP BY u.id,u.fee_exempt_orders ORDER BY u.id LIMIT 501`, stamp, stamp),
      this.db.all(`SELECT l.id,l.user_id,l.order_id,l.type,l.amount,l.reference,l.created_at FROM ledger l
        LEFT JOIN users u ON u.id=l.user_id WHERE l.user_id IS NOT NULL AND u.id IS NULL ORDER BY l.created_at DESC,l.id DESC LIMIT 501`),
      this.db.all(`SELECT l.id,l.user_id,l.order_id,l.type,l.amount,l.reference,l.created_at FROM ledger l
        LEFT JOIN orders o ON o.id=l.order_id WHERE l.order_id IS NOT NULL AND o.id IS NULL ORDER BY l.created_at DESC,l.id DESC LIMIT 501`),
      this.db.all(`SELECT l.id,l.user_id,l.order_id,l.type,l.amount,l.reference,l.created_at FROM ledger l
        JOIN orders o ON o.id=l.order_id WHERE l.user_id IS NOT NULL AND l.user_id<>o.customer_id
          AND (o.captain_id IS NULL OR l.user_id<>o.captain_id) ORDER BY l.created_at DESC,l.id DESC LIMIT 501`),
      this.db.all("SELECT * FROM ledger WHERE type='reversal' ORDER BY created_at DESC,id DESC LIMIT 5001"),
      this.db.one(`SELECT COUNT(*) entries, COALESCE(SUM(amount),0) total FROM ledger WHERE type IN ('platform_fee','fee_exemption_applied')`),
    ]);
    const reversalIssues = []; const seenOriginals = new Map();
    for (const row of reversals) {
      const meta = this.parseLedgerMetadata(row); const originalReference = meta.reversesReference || null;
      const original = originalReference ? await this.db.one('SELECT * FROM ledger WHERE reference=?', originalReference) : null;
      const issues = [];
      if (!originalReference) issues.push('missing_original_reference');
      else if (!original) issues.push('original_not_found');
      else {
        if (seenOriginals.has(originalReference)) issues.push('duplicate_reversal');
        seenOriginals.set(originalReference, row.id);
        if (Math.abs(Number(row.amount) + Number(original.amount)) > 0.005) issues.push('amount_mismatch');
        if ((row.user_id || null) !== (original.user_id || null)) issues.push('user_mismatch');
        if ((row.order_id || null) !== (original.order_id || null)) issues.push('order_mismatch');
        if (original.type === 'reversal') issues.push('reverses_reversal');
        if (['platform_fee','fee_exemption_applied'].includes(original.type)) issues.push('reverses_informational_entry');
      }
      if (issues.length) reversalIssues.push({ id: row.id, reference: row.reference, reversesReference: originalReference, issues });
    }
    const sections = { possibleDoubleOrdersExemptions: possibleDoubleExemptions.slice(0, 500),
      orphanUserLedger: orphanUser.slice(0, 500), orphanOrderLedger: orphanOrder.slice(0, 500),
      unrelatedUserOrderLedger: unrelated.slice(0, 500), reversalIssues: reversalIssues.slice(0, 500) };
    const truncated = possibleDoubleExemptions.length > 500 || orphanUser.length > 500 || orphanOrder.length > 500
      || unrelated.length > 500 || reversalIssues.length > 500 || reversals.length > 5000;
    return { readOnly: true, productionSettlementPerformed: false, generatedAt: stamp,
      requiresOwnerApprovalBeforeSettlement: true,
      note: 'تقرير فحص فقط؛ لم يتم تعديل أي رصيد أو إعفاء أو قيد.',
      summary: { possibleDoubleOrdersExemptions: sections.possibleDoubleOrdersExemptions.length,
        orphanUserLedger: sections.orphanUserLedger.length, orphanOrderLedger: sections.orphanOrderLedger.length,
        unrelatedUserOrderLedger: sections.unrelatedUserOrderLedger.length, reversalIssues: sections.reversalIssues.length,
        informationalEntries: informational.entries, informationalTotal: informational.total },
      ...sections, metadata: { rowLimitPerSection: 500, isComplete: !truncated, truncated } };
  }
  async validateAccountingSettlement(actor, body, rawAmount) {
    const types = ['adjustment_credit','adjustment_debit','fee_waiver','fee_reduction','fee_refund','fee_adjustment','reversal'];
    const type = String(body.type || 'adjustment_credit');
    if (!types.includes(type)) throw httpError(422, 'نوع التسوية غير صحيح', 'invalid_accounting_type');
    if (actor.role === 'support' && type.startsWith('fee_'))
      throw httpError(403, 'تخفيض رسوم خدمة العملاء من تعديل رسوم الطلب فقط حتى 50% تراكميًا وبملاحظة للمدير', 'support_fee_discount_limit');
    let userId = body.userId ? String(body.userId) : null;
    let orderId = body.orderId ? String(body.orderId) : null;
    let amount = rawAmount; let original = null; let reversesReference = null;
    if (type === 'reversal') {
      reversesReference = String(body.reversesReference || '').trim() || null;
      const reversesEntryId = String(body.reversesEntryId || '').trim() || null;
      if (!reversesReference && !reversesEntryId)
        throw httpError(422, 'حدد مرجع القيد الأصلي للعكس', 'reversal_original_required');
      original = reversesEntryId ? await this.db.one('SELECT * FROM ledger WHERE id=?', reversesEntryId)
        : await this.db.one('SELECT * FROM ledger WHERE reference=?', reversesReference);
      if (!original) throw httpError(404, 'القيد الأصلي غير موجود', 'reversal_original_not_found');
      if (reversesReference && original.reference !== reversesReference)
        throw httpError(409, 'مرجع القيد الأصلي لا يطابق القيد المحدد', 'reversal_original_mismatch');
      reversesReference = original.reference;
      if (original.type === 'reversal') throw httpError(409, 'لا يمكن عكس قيد عكس', 'reversal_of_reversal_forbidden');
      if (['platform_fee','fee_exemption_applied'].includes(original.type))
        throw httpError(409, 'هذا قيد توضيحي للرسوم ولا يُعكس كتسوية رصيد', 'reversal_informational_forbidden');
      if (actor.role === 'support' && original.type.startsWith('fee_'))
        throw httpError(403, 'عكس قيود الرسوم للمدير والمطور فقط', 'support_fee_discount_limit');
      if (amount !== null && amount !== undefined && Math.abs(Math.abs(amount) - Math.abs(Number(original.amount))) > 0.005)
        throw httpError(422, 'قيمة العكس يجب أن تساوي قيمة القيد الأصلي', 'reversal_amount_mismatch');
      if (userId && userId !== (original.user_id || null))
        throw httpError(422, 'حساب العكس لا يطابق حساب القيد الأصلي', 'reversal_user_mismatch');
      if (orderId && orderId !== (original.order_id || null))
        throw httpError(422, 'طلب العكس لا يطابق طلب القيد الأصلي', 'reversal_order_mismatch');
      userId = original.user_id || null; orderId = original.order_id || null;
      amount = money(-Number(original.amount));
      const priorRows = await this.db.all("SELECT * FROM ledger WHERE type='reversal'");
      const prior = priorRows.find((row) => this.parseLedgerMetadata(row).reversesReference === reversesReference);
      if (prior) return { type, userId, orderId, amount, original, reversesReference,
        priorReversal: prior, priorIdempotencyKey: this.parseLedgerMetadata(prior).idempotencyKey || null };
    } else {
      if (amount === null || amount === undefined || !(amount > 0))
        throw httpError(422, 'مبلغ التسوية يجب أن يكون أكبر من صفر', 'invalid_accounting_amount');
      amount = type === 'adjustment_debit' ? -Math.abs(amount) : Math.abs(amount);
    }
    if (userId) {
      const target = await this.db.one('SELECT id,status FROM users WHERE id=?', userId);
      if (!target) throw httpError(404, 'الحساب غير موجود', 'accounting_user_not_found');
      if (target.status === 'deleted') throw httpError(409, 'لا يمكن تسوية حساب محذوف', 'accounting_user_deleted');
    }
    if (orderId) {
      const order = await this.db.one('SELECT id,customer_id,captain_id FROM orders WHERE id=?', orderId);
      if (!order) throw httpError(404, 'الطلب غير موجود', 'accounting_order_not_found');
      if (userId && userId !== order.customer_id && userId !== order.captain_id)
        throw httpError(422, 'الحساب لا يخص هذا الطلب', 'accounting_user_order_mismatch');
    }
    if (type.startsWith('fee_') && (!userId || !orderId))
      throw httpError(422, 'تسوية الرسوم تحتاج حسابًا وطلبًا مرتبطين', 'accounting_fee_target_required');
    return { type, userId, orderId, amount, original, reversesReference, priorReversal: null };
  }
  accountingIdempotencyMatches(existing, plan, key, reason) {
    const meta = this.parseLedgerMetadata(existing);
    return existing.type === plan.type && Math.abs(Number(existing.amount) - Number(plan.amount)) <= 0.005
      && (existing.user_id || null) === (plan.userId || null) && (existing.order_id || null) === (plan.orderId || null)
      && meta.reason === reason && (meta.idempotencyKey === key || existing.reference === `accounting_adjustment:${key}`)
      && (meta.reversesReference || null) === (plan.reversesReference || null);
  }
  // Fee-adjustment / refund_fee idempotency: the key is bound to the exact
  // operation (endpoint, mode, percent/amount INPUT, order, ledger type,
  // reason, manager note, executor). Reusing the key for anything else is a
  // 409 conflict, never a false duplicatePrevented success. Inputs (not the
  // derived reduction) are compared so an exact retry still matches after
  // platform_fee has moved. Legacy rows written before the fingerprint was
  // stored are matched from the fields they do carry (mode/reason/note/by
  // plus the amount the recorded base fee implies for that input).
  feeAdjustmentIdempotencyMatches(existing, op) {
    const meta = this.parseLedgerMetadata(existing);
    const normNote = (v) => { const text = String(v || '').trim(); return text || null; };
    const numEq = (a, b) => (a == null && b == null)
      || (a != null && b != null && Math.abs(Number(a) - Number(b)) <= 0.005);
    if ((existing.order_id || null) !== op.orderId || existing.type !== op.type) return false;
    if (meta.reason !== op.reason || normNote(meta.managerNote) !== normNote(op.managerNote)) return false;
    if (meta.by && meta.by !== op.by) return false;
    if (meta.operation) {
      return meta.operation === op.operation && (meta.mode || null) === (op.mode || null)
        && numEq(meta.percent ?? null, op.percent) && numEq(meta.amount ?? null, op.amount);
    }
    const legacyMode = meta.mode || 'refund_fee';
    if (legacyMode !== op.mode) return false;
    const amount = Number(existing.amount);
    if (op.mode === 'percent' || op.mode === 'refund_fee') {
      const base = meta.byRole === 'support' ? Number(meta.originalFee)
        : op.mode === 'percent' ? Number(meta.currentFee)
        : Number(meta.originalFee) - Number(meta.priorRelief || 0);
      if (!Number.isFinite(base)) return false;
      return Math.abs(amount - money(base * Number(op.percent || 0) / 100)) <= 0.005;
    }
    if (op.mode === 'reduce' || op.mode === 'fixed') {
      // Landed amount was min(amountInput, fee then); a larger input only
      // matches when the fee itself capped it.
      if (Number(op.amount) < amount - 0.005) return false;
      return Number(op.amount) <= amount + 0.005 || Number(meta.currentFee) <= amount + 0.005;
    }
    return true; // waive/refund: mode+order+reason+note+executor is the operation
  }
  assertFeeAdjustmentIdempotency(existing, op) {
    if (existing && !this.feeAdjustmentIdempotencyMatches(existing, op))
      throw httpError(409, 'مفتاح منع التكرار مستخدم لتعديل رسوم مختلف', 'idempotency_conflict');
    return Boolean(existing);
  }
  // Fee-exemption grant idempotency (Node parity): the key is bound to the
  // exact grant operation (user, kind, amount/orders inputs, starts/expires,
  // reason). The input fingerprint lives in the grant ledger metadata;
  // grants made before it existed are matched from the stored row itself.
  // Reusing the key for a different grant is a 409, never a false duplicate.
  feeExemptionDate(value) {
    if (value === undefined || value === null || value === '') return null;
    const text = String(value).trim();
    if (!text) return null;
    const parsed = Date.parse(text);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : text;
  }
  feeExemptionOperation(body, kind, reason) {
    const inputNumber = (value, floor = false) => {
      if (value === undefined || value === null || value === '') return null;
      const number = Number(value);
      return floor && Number.isFinite(number) ? Math.floor(number) : number;
    };
    const amountInput = inputNumber(body.amount);
    const ordersInput = inputNumber(body.orders, true);
    const orders = Math.floor(Number(body.orders || body.amount || 0));
    return {
      userId: String(body.userId || ''), kind, reason,
      amountInput, ordersInput,
      amount: kind === 'orders' ? orders : (amountInput ?? 0),
      orders: kind === 'orders' ? orders : 0,
      startsAt: this.feeExemptionDate(body.startsAt), expiresAt: this.feeExemptionDate(body.expiresAt),
    };
  }
  feeExemptionIdempotencyMatches(existing, ledgerRow, op) {
    const numEq = (a, b) => (a == null && b == null)
      || (a != null && b != null && Number.isFinite(Number(a)) && Number.isFinite(Number(b))
        && Math.abs(Number(a) - Number(b)) <= 0.005);
    if (!existing || existing.user_id !== op.userId || existing.kind !== op.kind
      || !numEq(existing.amount, op.amount) || Number(existing.orders_total) !== op.orders
      || this.feeExemptionDate(existing.starts_at) !== op.startsAt
      || this.feeExemptionDate(existing.expires_at) !== op.expiresAt
      || existing.reason !== op.reason) return false;
    const meta = this.parseLedgerMetadata(ledgerRow);
    if (meta.operation !== 'fee_exemption_grant') return true; // legacy grant
    return meta.userId === op.userId && meta.kind === op.kind
      && numEq(meta.amountInput ?? null, op.amountInput)
      && numEq(meta.ordersInput ?? null, op.ordersInput)
      && this.feeExemptionDate(meta.startsAt) === op.startsAt
      && this.feeExemptionDate(meta.expiresAt) === op.expiresAt
      && meta.reason === op.reason;
  }
  async assertFeeExemptionIdempotency(existing, op) {
    if (!existing) return false;
    const ledgerRow = await this.db.one('SELECT * FROM ledger WHERE reference=?', `fee_exemption:${existing.id}`);
    if (!this.feeExemptionIdempotencyMatches(existing, ledgerRow, op))
      throw httpError(409, 'مفتاح منع التكرار مستخدم لمنح إعفاء رسوم مختلف', 'idempotency_conflict');
    return true;
  }
  async issueSession(user) {
    const token = base64Url(crypto.getRandomValues(new Uint8Array(32)));
    const refreshToken = base64Url(crypto.getRandomValues(new Uint8Array(48)));
    const createdAt = nowIso();
    const absolute = Date.parse(createdAt) + SESSION_ABSOLUTE_MS;
    await this.db.run(`INSERT INTO sessions(token_hash,user_id,expires_at,created_at,active_role,last_seen_at,refresh_hash,prev_refresh_hash,refresh_expires_at,device_label)
      VALUES(?,?,?,?,?,?,?,?,?,?)`, await sha256Hex(token), user.id,
      new Date(Math.min(Date.now() + SESSION_IDLE_MS, absolute)).toISOString(), createdAt, user.role, nowIso(),
      await sha256Hex(refreshToken), null, new Date(absolute).toISOString(),
      String(this.request.headers.get('x-device-label') || this.request.headers.get('user-agent') || 'جهاز').slice(0, 120));
    return { token, refreshToken };
  }
  // Atomic compare-and-swap rotation of one device session (Node parity):
  // a single conditional UPDATE, so concurrent refresh/role-switch cannot
  // fork the session. The loser gets a retryable 409 and stays signed in.
  async rotateSession(user, existing) {
    if (!existing) throw httpError(409, 'جاري تحديث الجلسة، حاول مرة أخرى', 'session_rotation_conflict');
    const token = base64Url(crypto.getRandomValues(new Uint8Array(32)));
    const refreshToken = base64Url(crypto.getRandomValues(new Uint8Array(48)));
    const absolute = Date.parse(existing.created_at) + SESSION_ABSOLUTE_MS;
    const changed = await this.db.run(`UPDATE sessions SET token_hash=?, refresh_hash=?, prev_refresh_hash=refresh_hash,
        expires_at=?, last_seen_at=?, active_role=?, refresh_expires_at=?
      WHERE token_hash=? AND refresh_hash IS ? AND user_id=?`,
      await sha256Hex(token), await sha256Hex(refreshToken),
      new Date(Math.min(Date.now() + SESSION_IDLE_MS, absolute)).toISOString(), nowIso(), user.role,
      new Date(absolute).toISOString(), existing.token_hash, existing.refresh_hash || null, user.id);
    if (!changesOf(changed)) throw httpError(409, 'جاري تحديث الجلسة، حاول مرة أخرى', 'session_rotation_conflict');
    return { token, refreshToken };
  }
  requireRole(roles) {
    if (!this.user) throw httpError(401, 'سجّل الدخول أولًا');
    if (!roles.includes(this.user.role)) throw httpError(403, 'ليس لديك صلاحية لهذا الإجراء');
    if (this.user.status !== 'active') throw httpError(403, 'الحساب موقوف');
  }
  async getOrder(orderId) {
    const order = await this.db.one('SELECT * FROM orders WHERE id=?', orderId);
    if (!order) throw httpError(404, 'الطلب غير موجود');
    return order;
  }
  async setOrderStatus(order, status, actorId, metadata = {}) {
    await this.db.run('UPDATE orders SET status=?, updated_at=? WHERE id=?', status, nowIso(), order.id);
    await this.audit(actorId, 'order', order.id, `status:${order.status}->${status}`, metadata);
    return this.getOrder(order.id);
  }
  isProductionEnv() {
    // The Worker is the production API: an unset ENVIRONMENT is production.
    // Only an explicit development/dev/test/local value enables fallbacks.
    return !['development','dev','test','local'].includes(String(this.env.ENVIRONMENT || 'production').toLowerCase());
  }
  deliveryCodeSecret() {
    return this.isProductionEnv()
      ? String(this.env.DELIVERY_CODE_SECRET || '')
      : String(this.env.DELIVERY_CODE_SECRET || this.env.SESSION_SECRET || '');
  }
  deliveryCodeConfigured() { return !this.isProductionEnv() || this.deliveryCodeSecret().length >= 16; }
  requireDeliveryCodeSecret() {
    if (this.deliveryCodeConfigured()) return;
    const error = httpError(503, 'إعداد كود التسليم غير مكتمل في الإنتاج: عيّن DELIVERY_CODE_SECRET بقيمة قوية لا تقل عن 16 حرفًا في مخزن الأسرار.', 'delivery_code_secret_not_configured');
    error.config = 'DELIVERY_CODE_SECRET';
    throw error;
  }
  async deliveryCodeHash(orderId, salt, code, algo) {
    if (algo === 'hmac-sha256') {
      const key = await crypto.subtle.importKey('raw', encoder.encode(this.deliveryCodeSecret()), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
      return bytesToHex(await crypto.subtle.sign('HMAC', key, encoder.encode(`${orderId}:${salt}:${code}`)));
    }
    const key = await crypto.subtle.importKey('raw', encoder.encode(String(code)), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', hash: 'SHA-256', salt: encoder.encode(`${orderId}:${salt}`), iterations: 100_000 }, key, 256);
    return bytesToHex(bits);
  }
  async deliveryCodeKey() {
    const digest = await crypto.subtle.digest('SHA-256', encoder.encode(this.deliveryCodeSecret()));
    return crypto.subtle.importKey('raw', digest, 'AES-GCM', false, ['encrypt', 'decrypt']);
  }
  async encryptDeliveryCode(code) {
    if (!this.deliveryCodeSecret()) return null;
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await this.deliveryCodeKey(), encoder.encode(String(code)));
    return `${base64Url(iv)}.${base64Url(data)}`;
  }
  async decryptDeliveryCode(ciphertext) {
    if (!this.deliveryCodeSecret() || !ciphertext) return null;
    try {
      const [iv, data] = String(ciphertext).split('.').map(base64UrlToBytes);
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await this.deliveryCodeKey(), data);
      return new TextDecoder().decode(plain);
    } catch { return null; }
  }
  async latestDeliveryCode(orderId) {
    return this.db.one('SELECT * FROM delivery_confirmation_codes WHERE order_id=? ORDER BY created_at DESC, rowid DESC LIMIT 1', orderId);
  }
  async expireDeliveryCode(row) {
    if (row && row.status === 'active' && Date.parse(row.expires_at) <= Date.now()) {
      await this.db.run("UPDATE delivery_confirmation_codes SET status='expired', updated_at=? WHERE id=? AND status='active'", nowIso(), row.id);
      return { ...row, status: 'expired' };
    }
    return row;
  }
  async deliveryConfirmationView(order, viewer) {
    if (!viewer || (viewer.id !== order.customer_id && viewer.id !== order.captain_id && !viewer.role === 'admin')) return null;
    const row = await this.expireDeliveryCode(await this.latestDeliveryCode(order.id));
    if (!row && order.status !== 'delivered') return null;
    return {
      required: order.status === 'delivered',
      status: row?.status || 'pending',
      expiresAt: row?.expires_at || null,
      attemptsRemaining: row ? Math.max(0, row.max_attempts - row.attempts) : 5,
      locked: row?.status === 'locked',
      supportReview: row?.status === 'locked' || order.status === 'disputed',
    };
  }
  async createDeliveryCode(order, actorId, reason) {
    this.requireDeliveryCodeSecret();
    const random = crypto.getRandomValues(new Uint32Array(1))[0] % 10000;
    const code = String(random).padStart(4, '0');
    const salt = bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
    const algo = this.deliveryCodeSecret() ? 'hmac-sha256' : 'pbkdf2-sha256';
    const stamp = nowIso(); const rowId = newId('dcc');
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    await this.db.batch([
      ["UPDATE delivery_confirmation_codes SET status='superseded', updated_at=? WHERE order_id=? AND status IN ('active','locked','frozen','expired')", [stamp, order.id]],
      [`INSERT INTO delivery_confirmation_codes
        (id,order_id,customer_id,captain_id,code_hash,code_salt,hash_algo,code_ciphertext,status,attempts,max_attempts,expires_at,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,'active',0,5,?,?,?)`,
        [rowId, order.id, order.customer_id, order.captain_id,
          await this.deliveryCodeHash(order.id, salt, code, algo), salt, algo,
          await this.encryptDeliveryCode(code), expiresAt, stamp, stamp]],
    ]);
    await this.audit(actorId, 'order', order.id, 'delivery_code_created', { reason, expiresInMinutes: 30 });
    return { code, row: await this.db.one('SELECT * FROM delivery_confirmation_codes WHERE id=?', rowId) };
  }
  async freezeDeliveryCode(orderId, actorId, reason) {
    const changed = await this.db.run("UPDATE delivery_confirmation_codes SET status='frozen', updated_at=? WHERE order_id=? AND status IN ('active','locked')", nowIso(), orderId);
    if (changesOf(changed)) await this.audit(actorId, 'order', orderId, 'delivery_code_frozen', { reason });
    return changesOf(changed);
  }
  async repairCompletedOrderFinancials(order, actorId) {
    // Legacy/partial completions (pre-atomic-batch) can be completed with no
    // ledger. Repair from the order's stored fee/credit fields only: balances
    // were already debited by the old flow, so never debit them again here.
    const standardFee = order.standard_platform_fee ?? feeForFare(order.final_fare, await this.feeTiers());
    if (standardFee === null) throw httpError(422, 'شريحة رسوم هذه الأجرة غير مهيأة إداريًا');
    const stamp = nowIso();
    const feeLedgerId = newId('led'); const netLedgerId = newId('led'); const creditLedgerId = newId('led');
    const results = await this.db.batch([
      [`UPDATE orders SET platform_fee=COALESCE(platform_fee, ?),
         standard_platform_fee=COALESCE(standard_platform_fee, ?),
         completed_at=COALESCE(completed_at, ?), updated_at=?
         WHERE id=? AND status='completed'`, [standardFee, standardFee, stamp, stamp, order.id]],
      [`INSERT OR IGNORE INTO ledger(id,user_id,order_id,type,amount,reference,metadata,created_at)
        SELECT ?,captain_id,id,'platform_fee',-platform_fee,?,
          json_object('finalFare',final_fare,'standardFee',standard_platform_fee,'exemptApplied',fee_exempt_applied,'repaired',json('true')),?
        FROM orders WHERE id=? AND status='completed'`,
        [feeLedgerId, `order:${order.id}:platform_fee`, stamp, order.id]],
      [`INSERT OR IGNORE INTO ledger(id,user_id,order_id,type,amount,reference,metadata,created_at)
        SELECT ?,captain_id,id,'captain_net_fare',final_fare-platform_fee,?,
          json_object('finalFare',final_fare,'chargedFee',platform_fee,'repaired',json('true')),?
        FROM orders WHERE id=? AND status='completed'`,
        [netLedgerId, `order:${order.id}:captain_net`, stamp, order.id]],
      [`INSERT OR IGNORE INTO ledger(id,user_id,order_id,type,amount,reference,metadata,created_at)
        SELECT ?,customer_id,id,'coupon_fare_credit_applied',-fare_credit_applied,?,
          json_object('finalFare',final_fare,'platformFunded',json('true'),'captainFareUnchanged',json('true'),'repaired',json('true')),?
        FROM orders WHERE id=? AND status='completed' AND fare_credit_applied>0`,
        [creditLedgerId, `order:${order.id}:fare_credit`, stamp, order.id]],
      [`INSERT INTO audit_log(id,actor_id,entity,entity_id,action,metadata,created_at)
        SELECT ?,?,'order',?,'completed_financials_repaired',json_object('deliveryCodeVerified',json('true')),?
        WHERE EXISTS (SELECT 1 FROM ledger WHERE id IN (?,?,?))`,
        [newId('aud'), actorId, order.id, stamp, feeLedgerId, netLedgerId, creditLedgerId]],
    ]);
    const repaired = changesOf(results[1]) + changesOf(results[2]) + changesOf(results[3]);
    if (repaired > 0) {
      const fresh = await this.getOrder(order.id);
      await this.notify(fresh.captain_id, 'اكتمل الطلب', `صافي أجرتك ${money(fresh.final_fare - fresh.platform_fee)} جنيهًا بعد رسوم المنصة.`, order.id);
      await this.notify(fresh.customer_id, 'اكتمل الطلب', 'تم تأكيد التسليم بالكود واكتمل الطلب.', order.id);
    }
    await this.maybeGrantReferral(order.captain_id);
    return this.getOrder(order.id);
  }
  async completeOrderWithDeliveryCode(order, actorId, deliveryCodeId = null) {
    const fresh = await this.getOrder(order.id);
    if (fresh.status === 'completed') return this.repairCompletedOrderFinancials(fresh, actorId);
    if (fresh.status !== 'delivered') throw httpError(409, 'لا يمكن إكمال الطلب الآن');
    const standardFee = feeForFare(fresh.final_fare, await this.feeTiers());
    if (standardFee === null) throw httpError(422, 'شريحة رسوم هذه الأجرة غير مهيأة إداريًا');
    const stamp = nowIso();
    const captainRow = await this.db.one('SELECT fee_exempt_orders FROM users WHERE id=?', fresh.captain_id);
    let chargedFee = standardFee; let feeGrant = null;
    if (standardFee > 0 && !(captainRow?.fee_exempt_orders > 0)) {
      feeGrant = await this.db.one(`SELECT * FROM fee_exemptions WHERE user_id=? AND status='active'
        AND (starts_at IS NULL OR starts_at<=?) AND (expires_at IS NULL OR expires_at>?)
        AND (kind<>'orders' OR orders_remaining>0) ORDER BY created_at ASC LIMIT 1`, fresh.captain_id, stamp, stamp);
      if (feeGrant) {
        if (feeGrant.kind === 'orders' || feeGrant.kind === 'time') chargedFee = 0;
        else if (feeGrant.kind === 'percent') chargedFee = money(chargedFee * Math.max(0, 100 - Math.min(100, feeGrant.amount)) / 100);
        else if (feeGrant.kind === 'fixed') chargedFee = money(Math.max(0, chargedFee - feeGrant.amount));
      }
    }
    const exemptCase = `CASE WHEN ? > 0 AND EXISTS (
      SELECT 1 FROM users WHERE id=orders.captain_id AND fee_exempt_orders > 0) THEN 1 ELSE 0 END`;
    const statements = [];
    if (deliveryCodeId) {
      statements.push([
        `UPDATE delivery_confirmation_codes SET status='consumed', consumed_at=?, updated_at=?
         WHERE id=? AND order_id=? AND status='active' AND attempts<max_attempts AND expires_at>?
           AND EXISTS (SELECT 1 FROM orders WHERE id=? AND status='delivered')`,
        [stamp, stamp, deliveryCodeId, fresh.id, stamp, fresh.id],
      ]);
    }
    const claimIndex = statements.length;
    statements.push([
      `UPDATE orders SET status='completed', standard_platform_fee=?,
         fee_exempt_applied=${exemptCase},
         platform_fee=CASE WHEN ${exemptCase} = 1 THEN 0 ELSE ? END,
         fare_credit_applied=COALESCE((SELECT MAX(0, MIN(fare_credit_balance, orders.final_fare))
           FROM users WHERE id=orders.customer_id), 0),
         completed_at=?, updated_at=?
       WHERE id=? AND status='delivered'
         AND (? IS NULL OR EXISTS (SELECT 1 FROM delivery_confirmation_codes
           WHERE id=? AND order_id=orders.id AND status='consumed' AND consumed_at=?))`,
      [standardFee, standardFee, standardFee, chargedFee, stamp, stamp, fresh.id,
        deliveryCodeId, deliveryCodeId, stamp],
    ]);
    const completedByThisBatch = `EXISTS (SELECT 1 FROM orders
      WHERE id=? AND status='completed' AND completed_at=?)`;
    statements.push(
      [`UPDATE users SET fee_exempt_orders=fee_exempt_orders-1
        WHERE id=? AND fee_exempt_orders>0 AND EXISTS (SELECT 1 FROM orders
          WHERE id=? AND status='completed' AND completed_at=? AND fee_exempt_applied=1)`,
        [fresh.captain_id, fresh.id, stamp]],
      ...(feeGrant && chargedFee < standardFee ? [
        ...(feeGrant.kind === 'orders' ? [[`UPDATE fee_exemptions SET orders_remaining=orders_remaining-1,
          status=CASE WHEN orders_remaining-1<=0 THEN 'exhausted' ELSE status END, updated_at=?
          WHERE id=? AND status='active' AND orders_remaining>0
            AND EXISTS (SELECT 1 FROM orders WHERE id=? AND status='completed' AND completed_at=?)`,
          [stamp, feeGrant.id, fresh.id, stamp]]] : []),
        [`INSERT OR IGNORE INTO ledger(id,user_id,order_id,type,amount,reference,metadata,created_at)
          SELECT ?,captain_id,id,'fee_exemption_applied',?-platform_fee,?,json_object('exemptionId',?,'kind',?,'standardFee',?,'chargedFee',platform_fee),?
          FROM orders WHERE id=? AND status='completed' AND completed_at=?`,
          [newId('led'), standardFee, `order:${fresh.id}:fee_exemption:${feeGrant.id}`, feeGrant.id, feeGrant.kind, standardFee, stamp, fresh.id, stamp]],
      ] : []),
      [`UPDATE users SET fare_credit_balance=fare_credit_balance -
          (SELECT fare_credit_applied FROM orders WHERE id=?)
        WHERE id=? AND fare_credit_balance >= (SELECT fare_credit_applied FROM orders WHERE id=?)
          AND EXISTS (SELECT 1 FROM orders WHERE id=? AND status='completed'
            AND completed_at=? AND fare_credit_applied>0)`,
        [fresh.id, fresh.customer_id, fresh.id, fresh.id, stamp]],
      [`INSERT OR IGNORE INTO ledger(id,user_id,order_id,type,amount,reference,metadata,created_at)
        SELECT ?,captain_id,id,'platform_fee',-platform_fee,?,
          json_object('finalFare',final_fare,'standardFee',standard_platform_fee,'exemptApplied',fee_exempt_applied),?
        FROM orders WHERE id=? AND status='completed' AND completed_at=?`,
        [newId('led'), `order:${fresh.id}:platform_fee`, stamp, fresh.id, stamp]],
      [`INSERT OR IGNORE INTO ledger(id,user_id,order_id,type,amount,reference,metadata,created_at)
        SELECT ?,captain_id,id,'captain_net_fare',final_fare-platform_fee,?,
          json_object('finalFare',final_fare,'chargedFee',platform_fee),?
        FROM orders WHERE id=? AND status='completed' AND completed_at=?`,
        [newId('led'), `order:${fresh.id}:captain_net`, stamp, fresh.id, stamp]],
      [`INSERT OR IGNORE INTO ledger(id,user_id,order_id,type,amount,reference,metadata,created_at)
        SELECT ?,customer_id,id,'coupon_fare_credit_applied',-fare_credit_applied,?,
          json_object('finalFare',final_fare,'platformFunded',json('true'),'captainFareUnchanged',json('true')),?
        FROM orders WHERE id=? AND status='completed' AND completed_at=? AND fare_credit_applied>0`,
        [newId('led'), `order:${fresh.id}:fare_credit`, stamp, fresh.id, stamp]],
    );
    if (deliveryCodeId) {
      statements.push([`INSERT INTO audit_log(id,actor_id,entity,entity_id,action,metadata,created_at)
        SELECT ?,?,'order',?,'delivery_code_verified',json_object('attempts',
          (SELECT attempts FROM delivery_confirmation_codes WHERE id=?)),?
        WHERE ${completedByThisBatch}`,
        [newId('aud'), actorId, fresh.id, deliveryCodeId, stamp, fresh.id, stamp]]);
    }
    statements.push(
      [`INSERT INTO audit_log(id,actor_id,entity,entity_id,action,metadata,created_at)
        SELECT ?,?,'order',id,'completed',
          json_object('finalFare',final_fare,'standardFee',standard_platform_fee,'chargedFee',platform_fee,
            'exemptApplied',fee_exempt_applied,'fareCreditApplied',fare_credit_applied,
            'deliveryCodeVerified',json('true')),?
        FROM orders WHERE id=? AND status='completed' AND completed_at=?`,
        [newId('aud'), actorId, stamp, fresh.id, stamp]],
      [`INSERT INTO notifications(id,user_id,title,body,order_id,is_read,created_at)
        SELECT ?,captain_id,'اكتمل الطلب',
          'صافي أجرتك ' || printf('%g', final_fare-platform_fee) || ' جنيهًا بعد رسوم المنصة.',id,0,?
        FROM orders WHERE id=? AND status='completed' AND completed_at=?`,
        [newId('ntf'), stamp, fresh.id, stamp]],
      [`INSERT INTO notifications(id,user_id,title,body,order_id,is_read,created_at)
        SELECT ?,customer_id,'اكتمل الطلب','تم تأكيد التسليم بالكود واكتمل الطلب.',id,0,?
        FROM orders WHERE id=? AND status='completed' AND completed_at=?`,
        [newId('ntf'), stamp, fresh.id, stamp]],
    );
    // One D1 batch = one transaction: code consumption, completion, balance
    // debits, ledger, audit and notifications land together or not at all.
    // A failed batch leaves the order delivered and the code active for retry.
    const results = await this.db.batch(statements);
    if (!changesOf(results[claimIndex])) {
      const current = await this.getOrder(fresh.id);
      if (current.status === 'completed') return this.repairCompletedOrderFinancials(current, actorId);
      throw httpError(409, 'الكود لم يعد متاحًا');
    }
    await this.maybeGrantReferral(fresh.captain_id);
    return this.getOrder(fresh.id);
  }
  async maybeGrantReferral(captainId) {
    const captain = await this.db.one('SELECT * FROM users WHERE id=?', captainId);
    if (!captain || !captain.referred_by || captain.verification_status !== 'verified') return false;
    if (await this.db.one('SELECT id FROM referral_rewards WHERE referred_id=?', captainId)) return false;
    const completed = await this.db.one(
      "SELECT COUNT(*) c FROM orders WHERE captain_id=? AND status='completed'", captainId,
    );
    if (completed.c < 1) return false;
    const referrerRow = await this.db.one('SELECT * FROM users WHERE id=?', captain.referred_by);
    const referrer = referrerRow && hasGrantedRole(referrerRow, 'captain') ? referrerRow : null;
    if (!referrer || referrer.id === captain.id) return false;
    const inserted = await this.db.run(
      'INSERT OR IGNORE INTO referral_rewards VALUES(?,?,?,?,?,?)',
      newId('ref'), referrer.id, captain.id, REFERRAL_EXEMPT_ORDERS, 'granted', nowIso(),
    );
    if (!changesOf(inserted)) return false;
    await this.db.run(
      'UPDATE users SET fee_exempt_orders=fee_exempt_orders+? WHERE id IN (?,?)',
      REFERRAL_EXEMPT_ORDERS, referrer.id, captain.id,
    );
    await this.audit(captain.id, 'referral', captain.id, 'reward_granted', {
      referrerId: referrer.id, exemptOrders: REFERRAL_EXEMPT_ORDERS,
    });
    await this.notify(referrer.id, 'مكافأة دعوة كابتن', 'حصلت على إعفاء رسوم 15 طلبًا.');
    await this.notify(captain.id, 'مكافأة دعوة كابتن', 'حصلت على إعفاء رسوم 15 طلبًا.');
    return true;
  }
  // Expired temporary role grants are pruned on first authenticated use
  // (Node parity): granted_roles/active_role fall back and every device
  // session in an expired role is demoted in place, never signed out.
  async pruneExpiredRoleGrants(account) {
    if (!account) return account;
    const expired = expiredGrantedRoles(account);
    if (!expired.length) return account;
    const remaining = grantedRoles(account);
    const fallback = remaining.includes(account.active_role) ? account.active_role : baseRole(account);
    const expiries = activeRoleGrantExpiries(account, remaining);
    await this.db.batch([
      ['UPDATE users SET granted_roles=?, granted_role_expiries=?, active_role=?, multi_role_enabled=? WHERE id=?',
        [remaining.length ? JSON.stringify(remaining) : null,
         Object.keys(expiries).length ? JSON.stringify(expiries) : null,
         fallback, remaining.length ? 1 : 0, account.id]],
      [`UPDATE sessions SET active_role=? WHERE user_id=? AND active_role IN (${expired.map(() => '?').join(',')})`,
        [fallback, account.id, ...expired]],
      ['INSERT INTO audit_log VALUES(?,?,?,?,?,?,?)',
        [newId('aud'), account.id, 'user', account.id, 'role_grant_expired',
         JSON.stringify({ roles: expired, fallbackRole: fallback }), nowIso()]],
    ]);
    return this.db.one('SELECT * FROM users WHERE id=?', account.id);
  }
  async authenticate() {
    const token = sessionToken(this.request);
    if (!token) return null;
    const tokenHash = await sha256Hex(token);
    const row = await this.db.one(
      `SELECT u.*, s.active_role AS session_active_role, s.created_at AS session_created_at,
              s.expires_at AS session_expires_at, s.last_seen_at AS session_last_seen_at, s.revoked_at AS session_revoked_at
       FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?`, tokenHash,
    );
    if (!row || row.session_revoked_at) return null;
    const now = Date.now();
    const absoluteExpiry = Date.parse(row.session_created_at) + SESSION_ABSOLUTE_MS;
    if (absoluteExpiry <= now) { await this.db.run('DELETE FROM sessions WHERE token_hash=?', tokenHash); return null; }
    // Access expiry + 30-day idle enforced (Node parity): the client then
    // silently rotates via refresh cookie/Keystore; the row survives access
    // expiry so refresh can rotate, and refresh enforces idle + absolute.
    const accessExpiry = Date.parse(row.session_expires_at || row.session_last_seen_at || row.session_created_at);
    if (!(accessExpiry > now)) return null;
    if (now - Date.parse(row.session_last_seen_at || row.session_created_at) > SESSION_IDLE_MS) return null;
    if (row.status === 'suspended' && row.ban_until && Date.parse(row.ban_until) <= now && !row.closed_at) {
      await this.db.run("UPDATE users SET status='active', ban_until=NULL, ban_reason=NULL WHERE id=?", row.id);
      row.status = 'active'; row.ban_until = null; row.ban_reason = null;
    }
    if (row.status !== 'active' || row.deleted_at || row.closed_at) {
      await this.db.run('DELETE FROM sessions WHERE token_hash=?', tokenHash);
      return null;
    }
    if (!row.session_last_seen_at || now - Date.parse(row.session_last_seen_at) > 60 * 60 * 1000) {
      await this.db.run('UPDATE sessions SET last_seen_at=?, expires_at=? WHERE token_hash=?',
        nowIso(), new Date(Math.min(now + SESSION_IDLE_MS, absoluteExpiry)).toISOString(), tokenHash);
    }
    const { session_active_role, session_created_at, session_expires_at, session_last_seen_at, session_revoked_at, ...rawAccount } = row;
    const account = await this.pruneExpiredRoleGrants(rawAccount);
    this.user = withEffectiveRole(account, session_active_role);
    this.user.sessionId = tokenHash.slice(0, 16);
    return this.user;
  }
  async sendAuth(rawUser, status) {
    const user = withEffectiveRole(await this.pruneExpiredRoleGrants(rawUser));
    const issued = await this.issueSession(user);
    const [publicUser, points] = await Promise.all([
      this.publicUser(user),
      user.role === 'captain' ? this.pointState(user.id) : null,
    ]);
    return json(this.request, status, authPayload(this.request, publicUser, issued.token, issued.refreshToken, points),
      { 'Set-Cookie': [sessionCookie(this.request, issued.token), refreshCookie(this.request, issued.refreshToken)] });
  }
}

export async function handleRequest(request, env = {}) {
  const suppliedRequestId = request.headers.get('X-Request-Id') || '';
  requestEnvs.set(request, env);
  requestIds.set(request, /^[A-Za-z0-9._-]{8,80}$/.test(suppliedRequestId)
    ? suppliedRequestId : crypto.randomUUID());
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method.toUpperCase();

  if (method === 'OPTIONS') {
    const origin = request.headers.get('Origin');
    if (origin && !allowedCorsOrigin(origin, env)) {
      return json(request, 403, { error: 'مصدر الطلب غير مسموح', code: 'origin_not_allowed' }, {}, env);
    }
    return new Response(null, { status: 204, headers: corsHeaders(request, env) });
  }
  if (!mutationOriginAllowed(method, pathname, request.headers.get('Origin'), env)) {
    return json(request, 403, { error: 'مصدر الطلب غير مسموح', code: 'origin_not_allowed' }, {}, env);
  }
  if (!pathname.startsWith('/api/')) {
    return json(request, 404, { error: 'المسار غير موجود' });
  }

  const ctx = new ApiContext(request, env);
  if (method === 'GET' && (pathname === '/api/health' || pathname === '/api/version' || pathname === '/api/readiness')) {
    const started = Date.now();
    let database = 'ok'; let schema = 'ok';
    try { await ctx.db.one('SELECT 1 AS ok'); } catch { database = 'error'; }
    if (pathname === '/api/readiness' && database === 'ok') {
      try {
        for (const table of ['capability_grants','support_threads','support_messages','fee_exemptions','system_settings','rate_limit_counters']) {
          const row = await ctx.db.one("SELECT name FROM sqlite_master WHERE type='table' AND name=?", table);
          if (!row) { schema = 'missing'; break; }
        }
        if (schema === 'ok') {
          const sessionCols = new Set((await ctx.db.all("SELECT name FROM pragma_table_info('sessions')")).map((r) => r.name));
          const userCols = new Set((await ctx.db.all("SELECT name FROM pragma_table_info('users')")).map((r) => r.name));
          if (!['active_role','last_seen_at','refresh_hash','prev_refresh_hash','refresh_expires_at','device_label','revoked_at'].every((c) => sessionCols.has(c))
            || !['ban_until','ban_reason','closed_at','force_profile_completion','granted_role_expiries'].every((c) => userCols.has(c))) schema = 'missing';
        }
      } catch { schema = 'error'; }
    }
    const ready = database === 'ok' && schema === 'ok';
    return json(request, ready ? 200 : 503, {
      ok: ready, status: ready ? 'ok' : 'degraded',
      app: 'انجوبيا', version: env.APP_VERSION || APP_VERSION,
      build: env.BUILD_SHA || env.GIT_SHA || null,
      environment: env.ENVIRONMENT || 'production',
      database, ...(pathname === '/api/readiness' ? { schema, deliveryCodeConfigured: ctx.deliveryCodeConfigured() } : {}),
      databaseLatencyMs: Date.now() - started,
      time: nowIso(), timezone: 'Africa/Cairo', requestId: requestIds.get(request),
    }, {}, env);
  }
  await ensureSeedData(ctx.db, ctx.env);
  const rawBody = ['POST', 'PUT', 'PATCH'].includes(method) ? await readRawBody(request) : '';
  let body = parseJsonBody(rawBody);
  await ctx.authenticate();
  const user = ctx.user;
  if (method === 'GET' && pathname === '/api/config') {
    const tiers = await ctx.feeTiers();
    return json(request, 200, {
      appName: 'انجوبيا', version: env.APP_VERSION || APP_VERSION, build: env.BUILD_SHA || env.GIT_SHA || null, androidApp: androidAppConfig(env),
      minCaptainFare: MIN_CAPTAIN_FARE,
      freeNegotiationsPerDay: FREE_NEGOTIATIONS_PER_DAY,
      extraNegotiationPrice: EXTRA_NEGOTIATION_PRICE,
      feeTiers: tiers,
      feeAbove200Configured: tiers.some((t) => t.minFare > 200 || t.maxFare === null || t.maxFare > 200),
      mapsProvider: env.GOOGLE_MAPS_API_KEY ? 'google-configured' : 'openstreetmap-manual-fallback',
      paymentProviderConfigured: ctx.providers.payment.configured,
      phoneVerificationConfigured: ctx.providers.phoneVerification.configured,
      pushConfigured: ctx.providers.push.configured,
      providers: ctx.providers,
      googleSignInConfigured: true, deliveryCodeConfigured: ctx.deliveryCodeConfigured(), legalDocuments: LEGAL_DOCUMENTS, complaintSlaHours: COMPLAINT_SLA_HOURS, captainDocumentUploadsEnabled: ctx.captainDocumentUploadsEnabled(),
      trust: { newUserCompletedOrders: TRUST_NEW_COMPLETED, newCompletedOrders: TRUST_NEW_COMPLETED, rankingMinCompletedOrders: RANKING_MIN_COMPLETED, limitedPurchaseEgp: TRUST_LIMITED_PURCHASE_EGP, purchasedPointsExcluded: true, explanation: 'الثقة من طلبات مكتملة وتقييم وإلغاء ووقت وتحقق ووقائع مثبتة فقط؛ شراء نقاط التفاوض لا يرفعها.' }, activityRank: { levels: ACTIVITY_RANK_LEVELS, retained: true, purchasable: false, affectsFare: false, affectsFees: false, affectsPriority: false, affectsTrust: false, explanation: 'مستوى نشاط مستقل من طلبات حقيقية مكتملة، لا يُشترى ولا يؤثر في الأجرة أو الرسوم أو الأولوية أو الثقة.' },
    }, { 'Cache-Control': 'private, max-age=60, stale-while-revalidate=300' });
  }


  const paymentWebhook = pathname.match(/^\/api\/webhooks\/payment\/([a-z0-9_-]+)$/i);
  if (method === 'POST' && paymentWebhook) {
    await rateLimit(ctx, request, 'webhook', paymentWebhook[1].toLowerCase());
    const provider = paymentWebhook[1].toLowerCase();
    const status = ctx.providers.payment;
    if (!status.configured || status.provider !== provider) {
      const error = httpError(503, 'بوابة الدفع غير مفعلة'); error.code = 'provider_not_configured'; throw error;
    }
    if (!await verifyHmacWebhook({ rawBody,
      signature: request.headers.get('x-ingobia-signature') || request.headers.get('x-payment-signature'),
      timestamp: request.headers.get('x-ingobia-timestamp') || request.headers.get('x-payment-timestamp'),
      secret: env.PAYMENT_WEBHOOK_SECRET })) {
      const error = httpError(401, 'توقيع إشعار الدفع غير صحيح'); error.code = 'invalid_webhook_signature'; throw error;
    }
    const event = normalizePaymentWebhookEvent(body);
    if (!event.eventId || !event.status) throw httpError(422, 'حدث دفع غير مكتمل');
    const existingEvent = await ctx.db.one('SELECT * FROM provider_events WHERE provider=? AND event_id=?', provider, event.eventId);
    if (existingEvent) return json(request, 200, { ok: true, duplicate: true, status: existingEvent.status });
    const purchase = event.purchaseId ? await ctx.db.one('SELECT * FROM point_purchases WHERE id=?', event.purchaseId)
      : event.providerCheckoutId ? await ctx.db.one('SELECT * FROM point_purchases WHERE provider=? AND provider_checkout_id=?', provider, event.providerCheckoutId) : null;
    const eventRowId = newId('evt');
    try {
      await ctx.db.run(`INSERT INTO provider_events (id,provider,event_id,event_type,entity_type,entity_id,payload_hash,status,received_at)
        VALUES(?,?,?,?, 'point_purchase', ?, ?, 'received', ?)`,
        eventRowId, provider, event.eventId, event.type, purchase?.id || null, await sha256Hex(rawBody), nowIso());
    } catch {
      const duplicate = await ctx.db.one('SELECT * FROM provider_events WHERE provider=? AND event_id=?', provider, event.eventId);
      if (duplicate) return json(request, 200, { ok: true, duplicate: true, status: duplicate.status });
      throw httpError(500, 'تعذر تسجيل حدث الدفع');
    }
    let outcome = 'ignored';
    if (purchase) {
      await ctx.expirePointPurchases(purchase.id);
      const current = await ctx.db.one('SELECT * FROM point_purchases WHERE id=?', purchase.id);
      const checkoutMatches = Boolean(current.provider_checkout_id && event.providerCheckoutId
        && current.provider === provider && current.provider_checkout_id === event.providerCheckoutId);
      const amountMatches = event.amount !== null && Math.abs(event.amount - current.amount) < 0.005;
      const currencyMatches = event.currency === (current.currency || 'EGP');
      if (!checkoutMatches || !amountMatches || !currencyMatches) {
        outcome = 'rejected_mismatch';
        await ctx.flag(current.captain_id, null, 'Payment webhook checkout/amount/currency mismatch', 'high');
      } else if (event.status === 'confirmed') {
        try {
          outcome = await ctx.confirmPointPurchase(current, null, 'provider_webhook', event.providerCheckoutId) ? 'processed' : 'ignored';
        } catch (error) {
          if (error.code !== 'account_not_active') throw error;
          outcome = 'ignored_account_not_active';
        }
      } else if (['rejected', 'failed', 'expired', 'disputed', 'refunded'].includes(event.status)) {
        const action = { rejected: 'reject', failed: 'fail', expired: 'expire', disputed: 'dispute', refunded: 'refund' }[event.status];
        const transition = await ctx.transitionPointPurchase(current, null, action, {
          reason: `provider_${event.status}`, method: 'provider_webhook',
        });
        outcome = transition.changed ? 'processed' : 'ignored';
      } else if (event.status === 'pending' && current.status === 'pending') {
        await ctx.db.run("UPDATE point_purchases SET provider_status='pending_provider', updated_at=? WHERE id=? AND status='pending'", nowIso(), current.id);
        outcome = 'processed';
      }
    }
    await ctx.db.run('UPDATE provider_events SET status=?, processed_at=? WHERE id=?', outcome, nowIso(), eventRowId);
    await ctx.audit(null, 'provider_event', eventRowId, `payment_webhook_${outcome}`, { provider, eventId: event.eventId, purchaseId: purchase?.id || null, status: event.status });
    return json(request, 200, { ok: true, duplicate: false, status: outcome, purchaseId: purchase?.id || null });
  }

  if (method === 'POST' && pathname === '/api/auth/register') {
    await rateLimit(ctx, request, 'register');
    const role = body.role;
    if (!['customer', 'captain'].includes(role)) throw httpError(422, 'اختر عميل أو كابتن', 'google_role_invalid');
    const name = String(body.name || '').trim();
    const phone = String(body.phone || '').replace(/[\s-]/g, '');
    const email = body.email ? String(body.email).trim().toLowerCase() : null;
    if (name.length < 2) throw httpError(422, 'الاسم مطلوب');
    if (!/^\+?\d{10,15}$/.test(phone)) throw httpError(422, 'رقم الهاتف غير صحيح');
    if (String(body.password || '').length < 8) throw httpError(422, 'كلمة المرور 8 أحرف على الأقل');
    const gender = ctx.validGender(body.gender);
    if (!gender) throw httpError(422, 'اختر النوع لإتمام التسجيل');
    if (await ctx.db.one('SELECT id FROM users WHERE phone=? OR (? IS NOT NULL AND email=?)', phone, email, email)) {
      throw httpError(409, 'رقم الهاتف أو البريد مسجل بالفعل');
    }
    let referredBy = null;
    if (role === 'captain' && body.referralCode) {
      const referrer = await ctx.db.one(
        'SELECT * FROM users WHERE referral_code=? AND role=?',
        String(body.referralCode).trim().toUpperCase(), 'captain',
      );
      if (!referrer) throw httpError(422, 'كود الدعوة غير صحيح', 'google_referral_invalid');
      referredBy = referrer.id;
    }
    const userId = newId('usr');
    const passwordHash = await hashPassword(body.password);
    const statements = [[
      `INSERT INTO users(id,role,name,phone,email,password_hash,status,verification_status,
        vehicle_type,vehicle_plate,gender,referral_code,referred_by,created_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [userId, role, name, phone, email, passwordHash, 'active',
        role === 'captain' ? 'pending' : 'not_required', body.vehicleType || null,
        body.vehiclePlate || null, gender, referralCode(), referredBy, nowIso()],
    ]];
    if (role === 'captain') statements.push(['INSERT INTO point_wallets VALUES(?,0)', [userId]]);
    try {
      await ctx.db.batch(statements);
    } catch (error) {
      if (String(error.message || error).toLowerCase().includes('unique')) {
        throw httpError(409, 'رقم الهاتف أو البريد مسجل بالفعل');
      }
      throw error;
    }
    await ctx.recordConsent(userId,role,'register'); await ctx.audit(userId, 'user', userId, 'registered', { role, referredBy, legalVersions:LEGAL_DOCUMENTS });
    return ctx.sendAuth(await ctx.db.one('SELECT * FROM users WHERE id=?', userId), 201);
  }

  if (method === 'POST' && pathname === '/api/auth/login') {
    await rateLimit(ctx, request, 'login');
    const identifier = String(body.identifier || body.phone || body.email || '').trim();
    await rateLimit(ctx, request, 'login-identity', (await sha256Hex(identifier.toLowerCase())).slice(0, 24));
    const found = await ctx.db.one(
      'SELECT * FROM users WHERE phone=? OR email=?',
      identifier.replace(/[\s-]/g, ''), identifier.toLowerCase(),
    );
    if (!found || !(await verifyPassword(body.password || '', found.password_hash))) {
      if (found) await ctx.audit(found.id, 'user', found.id, 'login_failed', { method: 'password' });
      throw httpError(401, 'بيانات الدخول غير صحيحة');
    }
    if (found.status !== 'active') throw httpError(403, 'الحساب موقوف');
    await ctx.audit(found.id, 'user', found.id, 'login_success', { method: 'password' });
    return ctx.sendAuth(found, 200);
  }
  if (method === 'POST' && pathname === '/api/auth/google') {
    await rateLimit(ctx, request, 'google');
    const identity = await verifyFirebaseGoogleIdToken(body.idToken, {
      projectId: env.FIREBASE_PROJECT_ID || 'captain-ingobia',
      jwks: env.FIREBASE_JWKS || null,
      fetchImpl: env.FIREBASE_JWKS_FETCH || undefined,
    });
    const linked = await ctx.db.one(
      `SELECT a.*, u.id AS linked_user_id, u.role, u.name, u.phone, u.email AS user_email,
              u.password_hash, u.status, u.verification_status, u.vehicle_type, u.vehicle_plate,
              u.gender, u.referral_code, u.referred_by, u.fee_exempt_orders, u.created_at AS user_created_at,
              u.order_suspended_until, u.suspension_reason, u.phone_verified_at, u.phone_verification_status,
              u.verification_document_reference, u.verification_note, u.verification_reviewed_at,
              u.verification_reviewed_by, u.deleted_at, u.trust_probation_until, u.trust_restriction,
              u.trust_restriction_reason, u.multi_role_enabled, u.granted_roles, u.active_role
       FROM auth_identities a LEFT JOIN users u ON u.id=a.user_id
       WHERE a.provider=? AND a.subject=?`, 'google', identity.subject,
    );
    if (user) {
      if (linked && linked.user_id !== user.id) throw httpError(409, 'حساب Google مرتبط بحساب آخر', 'google_identity_conflict');
      if (user.email && user.email.toLowerCase() !== identity.email) {
        throw httpError(409, 'بريد Google مختلف عن بريد حسابك الحالي', 'google_email_mismatch');
      }
      const statements = [];
      if (!linked) statements.push([
        'INSERT INTO auth_identities VALUES(?,?,?,?,?,?)',
        ['google', identity.subject, user.id, identity.email, nowIso(), nowIso()],
      ]);
      if (!user.email) statements.push(['UPDATE users SET email=? WHERE id=?', [identity.email, user.id]]);
      statements.push(['INSERT INTO audit_log VALUES(?,?,?,?,?,?,?)',
        [newId('aud'), user.id, 'user', user.id, 'google_linked', '{}', nowIso()]]);
      try { await ctx.db.batch(statements); } catch (error) {
        if (!/unique|constraint/i.test(String(error.message || error))) throw error;
        const raced = await ctx.db.one('SELECT * FROM auth_identities WHERE provider=? AND subject=?', 'google', identity.subject);
        if (!raced || raced.user_id !== user.id) throw httpError(409, 'حساب Google مرتبط بحساب آخر', 'google_identity_conflict');
      }
      return ctx.sendAuth(await ctx.db.one('SELECT * FROM users WHERE id=?', user.id), 200);
    }
    if (linked) {
      if (!linked.linked_user_id || linked.status !== 'active') throw httpError(403, 'الحساب موقوف', 'google_account_suspended');
      const found = {
        id: linked.linked_user_id, role: linked.role, name: linked.name, phone: linked.phone,
        email: linked.user_email, password_hash: linked.password_hash, status: linked.status,
        verification_status: linked.verification_status, vehicle_type: linked.vehicle_type,
        vehicle_plate: linked.vehicle_plate, gender: linked.gender, referral_code: linked.referral_code,
        referred_by: linked.referred_by, fee_exempt_orders: linked.fee_exempt_orders,
        created_at: linked.user_created_at, order_suspended_until: linked.order_suspended_until,
        suspension_reason: linked.suspension_reason, phone_verified_at: linked.phone_verified_at,
        phone_verification_status: linked.phone_verification_status,
        verification_document_reference: linked.verification_document_reference,
        verification_note: linked.verification_note, verification_reviewed_at: linked.verification_reviewed_at,
        verification_reviewed_by: linked.verification_reviewed_by, deleted_at: linked.deleted_at,
        trust_probation_until: linked.trust_probation_until, trust_restriction: linked.trust_restriction,
        trust_restriction_reason: linked.trust_restriction_reason,
        multi_role_enabled: linked.multi_role_enabled, granted_roles: linked.granted_roles,
        active_role: linked.active_role,
      };
      if (linked.email !== identity.email) {
        await ctx.db.run(
          'UPDATE auth_identities SET email=?, updated_at=? WHERE provider=? AND subject=?',
          identity.email, nowIso(), 'google', identity.subject,
        );
      }
      return ctx.sendAuth(found, 200);
    }
    if (await ctx.db.one('SELECT id FROM users WHERE email=?', identity.email)) {
      const error = httpError(409, 'البريد ده مسجل بحساب تاني. جرّب حساب Google مختلف.');
      error.code = 'google_account_exists';
      throw error;
    }
    const role = body.role || 'customer';
    if (!['customer', 'captain'].includes(role)) throw httpError(422, 'اختر عميل أو كابتن', 'google_role_invalid');
    let referredBy = null;
    if (role === 'captain' && body.referralCode) {
      const referrer = await ctx.db.one(
        'SELECT * FROM users WHERE referral_code=? AND role=?',
        String(body.referralCode).trim().toUpperCase(), 'captain',
      );
      if (!referrer) throw httpError(422, 'كود الدعوة غير صحيح', 'google_referral_invalid');
      referredBy = referrer.id;
    }
    const userId = newId('usr');
    const name = identity.name.length >= 2 ? identity.name : identity.email.split('@')[0];
    const statements = [[
      `INSERT INTO users(id,role,name,phone,email,password_hash,status,verification_status,
        vehicle_type,vehicle_plate,gender,referral_code,referred_by,created_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [userId, role, name, `google:${await sha256Hex(identity.subject)}`, identity.email,
        `google-only:${bytesToHex(crypto.getRandomValues(new Uint8Array(24)))}`, 'active',
        role === 'captain' ? 'pending' : 'not_required', body.vehicleType || null,
        body.vehiclePlate || null, ctx.validGender(body.gender), referralCode(), referredBy, nowIso()],
    ], [
      'INSERT INTO auth_identities VALUES(?,?,?,?,?,?)',
      ['google', identity.subject, userId, identity.email, nowIso(), nowIso()],
    ]];
    if (role === 'captain') statements.push(['INSERT INTO point_wallets VALUES(?,0)', [userId]]);
    for (const doc of (role === 'captain' ? ['privacy', 'captainGuide'] : ['privacy', 'customerTerms'])) {
      statements.push(['INSERT OR IGNORE INTO consent_records VALUES(?,?,?,?,?,?)',
        [newId('con'), userId, doc, LEGAL_DOCUMENTS[doc].version, 'google_register', nowIso()]]);
    }
    statements.push(['INSERT INTO audit_log VALUES(?,?,?,?,?,?,?)',
      [newId('aud'), userId, 'user', userId, 'registered_google',
        JSON.stringify({ role, referredBy, legalVersions: LEGAL_DOCUMENTS }), nowIso()]]);
    try { await ctx.db.batch(statements); } catch (error) {
      // Duplicate popup/redirect exchanges can race account creation.
      // Resolve to the already-created linked account instead of a 500
      // that sends the user around the sign-in loop again. Consent/audit
      // are in the same batch, so a created account cannot fail afterwards.
      if (!/unique|constraint/i.test(String(error.message || error))) throw error;
      const raced = await ctx.db.one('SELECT * FROM auth_identities WHERE provider=? AND subject=?', 'google', identity.subject);
      if (raced) {
        const found = await ctx.db.one('SELECT * FROM users WHERE id=?', raced.user_id);
        if (!found || found.status !== 'active') throw httpError(403, 'الحساب موقوف', 'google_account_suspended');
        return ctx.sendAuth(found, 200);
      }
      if (await ctx.db.one('SELECT id FROM users WHERE email=?', identity.email)) {
        throw httpError(409, 'البريد ده مسجل بحساب تاني. جرّب حساب Google مختلف.', 'google_account_exists');
      }
      throw httpError(503, 'تعذر إكمال الدخول دلوقتي. جرّب بعد لحظات.', 'google_backend_unavailable');
    }
    return ctx.sendAuth(await ctx.db.one('SELECT * FROM users WHERE id=?', userId), 201);
  }
  if ((method === 'PATCH' || method === 'POST') && ['/api/me/phone', '/api/me/profile'].includes(pathname)) {
    ctx.requireRole(SWITCHABLE_ROLES);
    const phone = body.phone ? String(body.phone).replace(/[\s-]/g, '') : user.phone;
    if (body.phone && !/^\+?\d{10,15}$/.test(phone)) throw httpError(422, 'رقم الهاتف غير صحيح');
    if (body.phone && await ctx.db.one('SELECT id FROM users WHERE phone=? AND id<>?', phone, user.id)) {
      throw httpError(409, 'رقم الهاتف مسجل بالفعل');
    }
    const gender = body.gender === undefined ? user.gender : ctx.validGender(body.gender);
    if (body.gender !== undefined && !gender) throw httpError(422, 'اختر النوع');
    const name = body.name === undefined ? user.name : String(body.name || '').trim();
    if (name.length < 2 || name.length > 80) throw httpError(422, 'اكتب اسمك بالكامل');
    const phoneChanged = phone !== user.phone;
    await ctx.db.run(`UPDATE users SET name=?, phone=?, gender=?,
      phone_verified_at=CASE WHEN ? THEN NULL ELSE phone_verified_at END,
      phone_verification_status=CASE WHEN ? THEN 'unverified' ELSE phone_verification_status END
      WHERE id=?`, name, phone, gender, phoneChanged ? 1 : 0, phoneChanged ? 1 : 0, user.id);
    await ctx.audit(user.id, 'user', user.id, 'profile_updated', {});
    return json(request, 200, {
      user: await ctx.publicUser(await ctx.db.one('SELECT * FROM users WHERE id=?', user.id)),
    });
  }
  if (method === 'POST' && pathname === '/api/auth/logout') {
    if (user && body.pushToken) {
      const device = await validatePushDevice({ token: body.pushToken, platform: body.platform || 'android' });
      if (device.ok) {
        const existing = await ctx.db.one('SELECT * FROM push_devices WHERE token_hash=? AND user_id=?', device.tokenHash, user.id);
        if (existing) await ctx.db.batch([
          [`UPDATE notification_deliveries SET status='cancelled', next_attempt_at=NULL,
            last_error='logout', updated_at=? WHERE device_id=? AND user_id=?
            AND status IN ('pending','pending_provider')`, [nowIso(), existing.id, user.id]],
          ["UPDATE push_devices SET status='disabled', updated_at=? WHERE id=? AND user_id=?", [nowIso(), existing.id, user.id]],
        ]);
      }
    }
    const token = sessionToken(request);
    if (token) await ctx.db.run('DELETE FROM sessions WHERE token_hash=?', await sha256Hex(token));
    const refresh = (nativeTokenClient(request) ? body.refreshToken : null) || refreshCookieValue(request);
    if (refresh) await ctx.db.run('DELETE FROM sessions WHERE refresh_hash=?', await sha256Hex(refresh));
    if (user) await ctx.audit(user.id, 'user', user.id, 'logout', {});
    return json(request, 200, { ok: true }, { 'Set-Cookie': clearSessionCookies(request) });
  }
  if (method === 'POST' && pathname === '/api/me/active-role') {
    ctx.requireRole(SWITCHABLE_ROLES);
    const nextRole = String(body.role || '').trim();
    const granted = grantedRoles(user);
    if (!SWITCHABLE_ROLES.includes(nextRole) || !granted.includes(nextRole)) {
      const error = httpError(403, 'هذا الدور غير ممنوح لحسابك');
      error.code = 'role_switch_not_granted';
      throw error;
    }
    const previousRole = user.role;
    const currentHash = await sha256Hex(sessionToken(request) || '');
    const current = await ctx.db.one('SELECT * FROM sessions WHERE token_hash=?', currentHash);
    // Atomic CAS rotation first; a concurrent rotation fails retryable.
    const issued = await ctx.rotateSession({ ...user, role: nextRole }, current);
    const statements = [['UPDATE users SET active_role=? WHERE id=?', [nextRole, user.id]]];
    if (nextRole === 'captain') {
      statements.push(['INSERT OR IGNORE INTO point_wallets VALUES(?,0)', [user.id]]);
      statements.push(["UPDATE users SET verification_status='pending' WHERE id=? AND verification_status='not_required'", [user.id]]);
    }
    statements.push(['INSERT INTO audit_log VALUES(?,?,?,?,?,?,?)',
      [newId('aud'), user.id, 'user', user.id, 'role_switched',
        JSON.stringify({ from: previousRole, to: nextRole, baseRole: baseRole(user) }), nowIso()]]);
    await ctx.db.batch(statements);
    const updated = withEffectiveRole(await ctx.db.one('SELECT * FROM users WHERE id=?', user.id), nextRole);
    ctx.user = updated;
    return json(request, 200,
      authPayload(request, await ctx.publicUser(updated), issued.token, issued.refreshToken,
        updated.role === 'captain' ? await ctx.pointState(updated.id) : null),
      { 'Set-Cookie': [sessionCookie(request, issued.token), refreshCookie(request, issued.refreshToken)] });
  }
  if (method === 'GET' && pathname === '/api/me') {
    ctx.requireRole(SWITCHABLE_ROLES);
    return json(request, 200, {
      user: await ctx.publicUser(user),
      points: user.role === 'captain' ? await ctx.pointState(user.id) : null,
      notifications: await ctx.db.all(
        'SELECT * FROM notifications WHERE user_id=? ORDER BY created_at DESC LIMIT 30', user.id,
      ),
      unreadNotifications: (await ctx.db.one('SELECT COUNT(*) c FROM notifications WHERE user_id=? AND is_read=0', user.id)).c,
    });
  }


  if (method === 'GET' && pathname === '/api/me/coupons') {
    ctx.requireRole(['customer','captain']);
    return json(request, 200, await ctx.myCoupons(user.id));
  }
  if (method === 'POST' && pathname === '/api/me/coupons/redeem') {
    ctx.requireRole(['customer','captain']);
    await rateLimit(ctx, request, 'coupon-redeem', user.id);
    const code = String(body.code || '').trim().toUpperCase();
    const idempotencyKey = String(request.headers.get('Idempotency-Key') || body.idempotencyKey || '').trim() || null;
    if (idempotencyKey && !/^[A-Za-z0-9._:-]{8,160}$/.test(idempotencyKey)) throw httpError(422, 'مفتاح منع تكرار تفعيل الكوبون غير صحيح', 'idempotency_key_invalid');
    const redeemResponse = async (redemptionId, duplicatePrevented, couponId) => {
      const fresh = await ctx.db.one('SELECT * FROM users WHERE id=?', user.id);
      return json(request, 200, { coupon: ctx.couponView(await ctx.db.one('SELECT * FROM coupons WHERE id=?', couponId)), redemptionId, duplicatePrevented,
        ...(await ctx.myCoupons(user.id)), user: await ctx.publicUser(fresh), points: user.role === 'captain' ? await ctx.pointState(user.id) : null });
    };
    const existingRedemption = async () => idempotencyKey ? ctx.db.one(`SELECT r.id, r.coupon_id, c.code FROM coupon_redemptions r
      JOIN coupons c ON c.id=r.coupon_id WHERE r.user_id=? AND r.idempotency_key=?`, user.id, idempotencyKey) : null;
    const prior = await existingRedemption();
    if (prior) {
      if (prior.code !== code) throw httpError(409, 'مفتاح منع التكرار مستخدم مع كوبون مختلف', 'idempotency_key_conflict');
      return redeemResponse(prior.id, true, prior.coupon_id);
    }
    const coupon = await ctx.db.one('SELECT * FROM coupons WHERE code=?', code);
    const now = Date.now();
    if (!coupon || !coupon.active || (coupon.starts_at && Date.parse(coupon.starts_at) > now) || (coupon.expires_at && Date.parse(coupon.expires_at) <= now)) throw httpError(404, 'الكوبون غير متاح');
    if (coupon.audience !== 'both' && coupon.audience !== user.role) throw httpError(403, 'الكوبون ده مش مخصص لنوع حسابك');
    const redemptionId = newId('coupon_redemption');
    const stamp = nowIso();
    // Atomic guard inside the INSERT ... SELECT itself (not only the JS
    // pre-check above): if the coupon is deactivated, edited to start later,
    // expires, or its audience changes between the pre-check and this D1
    // batch, the redemption row simply does not land and every reward
    // statement below (guarded on that row, amounts read from it) is a no-op.
    const statements = [[
      `INSERT INTO coupon_redemptions(id,coupon_id,user_id,reward_type,amount,idempotency_key,created_at)
       SELECT ?, id, ?, reward_type, amount, ?, ? FROM coupons
       WHERE id=? AND active=1
         AND (starts_at IS NULL OR starts_at <= ?)
         AND (expires_at IS NULL OR expires_at > ?)
         AND (audience='both' OR audience=?)
         AND (max_redemptions IS NULL OR redemption_count < max_redemptions)
         AND (SELECT COUNT(*) FROM coupon_redemptions WHERE coupon_id=? AND user_id=?) < per_user_limit
         AND (? IS NULL OR NOT EXISTS (SELECT 1 FROM coupon_redemptions WHERE user_id=? AND idempotency_key=?))`,
      [redemptionId, user.id, idempotencyKey, stamp, coupon.id, stamp, stamp, user.role, coupon.id, user.id, idempotencyKey, user.id, idempotencyKey],
    ], [
      `UPDATE coupons SET redemption_count=redemption_count+1, updated_at=? WHERE id=? AND EXISTS (SELECT 1 FROM coupon_redemptions WHERE id=?)`,
      [stamp, coupon.id, redemptionId],
    ],
    [`UPDATE users SET fee_exempt_orders=fee_exempt_orders+(SELECT amount FROM coupon_redemptions WHERE id=?)
      WHERE id=? AND EXISTS (SELECT 1 FROM coupon_redemptions WHERE id=? AND reward_type='fee_exempt_orders')`,
      [redemptionId, user.id, redemptionId]],
    [`INSERT INTO point_wallets(captain_id,balance)
      SELECT ?, amount FROM coupon_redemptions WHERE id=? AND reward_type='negotiation_points'
      ON CONFLICT(captain_id) DO UPDATE SET balance=balance+excluded.balance`,
      [user.id, redemptionId]],
    [`UPDATE users SET fare_credit_balance=fare_credit_balance+(SELECT amount FROM coupon_redemptions WHERE id=?)
      WHERE id=? AND EXISTS (SELECT 1 FROM coupon_redemptions WHERE id=? AND reward_type='fare_credit')`,
      [redemptionId, user.id, redemptionId]],
    [`INSERT INTO ledger(id,user_id,order_id,type,amount,reference,metadata,created_at)
      SELECT ?,?,NULL,'coupon_'||reward_type,amount,?,
        json_object('couponId',coupon_id,'code',?,'platformFunded',CASE WHEN reward_type='fare_credit' THEN json('true') ELSE json('false') END),?
      FROM coupon_redemptions WHERE id=?`,
      [newId('led'), user.id, `coupon_redemption:${redemptionId}`, coupon.code, stamp, redemptionId]],
    [`INSERT INTO audit_log(id,actor_id,entity,entity_id,action,metadata,created_at)
      SELECT ?,?,'coupon',coupon_id,'redeemed',
        json_object('redemptionId',id,'rewardType',reward_type,'amount',amount),?
      FROM coupon_redemptions WHERE id=?`,
      [newId('aud'), user.id, stamp, redemptionId]]];
    let results;
    try { results = await ctx.db.batch(statements); } catch (error) {
      const raced = await existingRedemption();
      if (raced?.code === code) return redeemResponse(raced.id, true, raced.coupon_id);
      if (raced) throw httpError(409, 'مفتاح منع التكرار مستخدم مع كوبون مختلف', 'idempotency_key_conflict');
      throw error;
    }
    if (!changesOf(results[0])) {
      const raced = await existingRedemption();
      if (raced?.code === code) return redeemResponse(raced.id, true, raced.coupon_id);
      if (raced) throw httpError(409, 'مفتاح منع التكرار مستخدم مع كوبون مختلف', 'idempotency_key_conflict');
      // The atomic guard rejected the insert: classify from the fresh row
      // (expiry/start/audience may have changed after the pre-check).
      const fresh = await ctx.db.one('SELECT * FROM coupons WHERE id=?', coupon.id);
      const failNow = Date.now();
      if (!fresh || !fresh.active || (fresh.starts_at && Date.parse(fresh.starts_at) > failNow)
        || (fresh.expires_at && Date.parse(fresh.expires_at) <= failNow)) throw httpError(404, 'الكوبون غير متاح');
      if (fresh.audience !== 'both' && fresh.audience !== user.role) throw httpError(403, 'الكوبون ده مش مخصص لنوع حسابك');
      const mine = await ctx.db.one('SELECT COUNT(*) c FROM coupon_redemptions WHERE coupon_id=? AND user_id=?', coupon.id, user.id);
      throw httpError(409, mine.c >= fresh.per_user_limit ? 'استخدمت الكوبون ده قبل كده' : 'خلصت مرات استخدام الكوبون');
    }
    await ctx.notify(user.id, 'تم تفعيل الكوبون', coupon.title);
    return redeemResponse(redemptionId, false, coupon.id);
  }
  if(method==='POST'&&pathname==='/api/me/consent'){ctx.requireRole(['customer','captain']);const versions=body.versions||{};const before=await ctx.consentState(user);for(const d of before.required)if(versions[d]!==LEGAL_DOCUMENTS[d].version)throw httpError(409,'تغيرت نسخة البنود، راجعها ثم وافق على النسخة الحالية');await ctx.recordConsent(user.id,user.role,'profile');await ctx.audit(user.id,'consent',user.id,'accepted_current_versions',{versions});return json(request,200,{consent:await ctx.consentState(user)});}
  if(method==='GET'&&pathname==='/api/me/complaints'){ctx.requireRole(SWITCHABLE_ROLES);const rows=await ctx.db.all('SELECT * FROM complaints WHERE reporter_id=? ORDER BY created_at DESC LIMIT 100',user.id);return json(request,200,{complaints:rows.map(c=>ctx.complaintView(c))});}
  if(method==='GET'&&pathname==='/api/me/export'){ctx.requireRole(SWITCHABLE_ROLES);await rateLimit(ctx, request,'export',user.id);const payload=await ctx.accountExport(user);await ctx.audit(user.id,'user',user.id,'data_exported',{orders:payload.orders.length,complete:true});return json(request,200,payload,{'Content-Disposition':'attachment; filename="ingobia-my-data.json"','Cache-Control':'no-store'});}
  if(method==='POST'&&pathname==='/api/me/delete-account'){ctx.requireRole(['customer','captain']);if(String(body.confirmation||'')!=='حذف حسابي')throw httpError(422,'اكتب «حذف حسابي» للتأكيد');const blockers=await ctx.deletionBlockers(user);if(blockers.length){const e=httpError(409,blockers[0].message,blockers[0].code);e.blockers=blockers;throw e;}await ctx.db.batch([['DELETE FROM notification_deliveries WHERE user_id=? OR device_id IN (SELECT id FROM push_devices WHERE user_id=?) OR notification_id IN (SELECT id FROM notifications WHERE user_id=?)',[user.id,user.id,user.id]],['DELETE FROM notifications WHERE user_id=?',[user.id]],['DELETE FROM push_devices WHERE user_id=?',[user.id]],['DELETE FROM sessions WHERE user_id=?',[user.id]],['DELETE FROM support_messages WHERE thread_id IN (SELECT id FROM support_threads WHERE user_id=?)',[user.id]],['DELETE FROM support_threads WHERE user_id=?',[user.id]],["UPDATE support_messages SET sender_id='deleted-account', sender_role='deleted', body='[رسالة من حساب محذوف]' WHERE sender_id=?",[user.id]],['UPDATE support_threads SET assigned_to=NULL, assigned_at=NULL WHERE assigned_to=?',[user.id]],['DELETE FROM auth_identities WHERE user_id=?',[user.id]],['DELETE FROM saved_passengers WHERE owner_id=?',[user.id]],['DELETE FROM saved_addresses WHERE owner_id=?',[user.id]],['DELETE FROM captain_documents WHERE captain_id=?',[user.id]],['DELETE FROM phone_verification_challenges WHERE user_id=?',[user.id]],['DELETE FROM point_wallets WHERE captain_id=? AND balance=0',[user.id]],['UPDATE orders SET passenger_name=NULL,passenger_phone=NULL,recipient_name=NULL,recipient_phone=NULL,invoice_data=NULL WHERE customer_id=? OR captain_id=?',[user.id,user.id]],[`UPDATE users SET name='حساب محذوف',phone=?,email=NULL,password_hash=?,status='deleted',deleted_at=?,vehicle_type=NULL,vehicle_plate=NULL,gender=NULL,verification_document_reference=NULL,verification_note=NULL,verification_reviewed_at=NULL,verification_reviewed_by=NULL,referral_code=NULL,referred_by=NULL,order_suspended_until=NULL,suspension_reason=NULL,trust_probation_until=NULL,trust_restriction='none',trust_restriction_reason=NULL,phone_verified_at=NULL,phone_verification_status='unverified',multi_role_enabled=0,granted_roles=NULL,granted_role_expiries=NULL,active_role=NULL WHERE id=?`,[`deleted:${user.id}`,`deleted:${bytesToHex(crypto.getRandomValues(new Uint8Array(24)))}`,nowIso(),user.id]]]);await ctx.audit(user.id,'user',user.id,'account_deleted_anonymized',{retained:'order_financial_audit_records'});return json(request,200,{ok:true,deleted:true},{'Set-Cookie':clearSessionCookies(request),'Cache-Control':'no-store'});}
  if(pathname==='/api/me/documents'&&method==='GET'){
    ctx.requireRole(['captain']);
    const state=await ctx.captainDocumentState(user);
    const rows=await ctx.db.all('SELECT * FROM captain_documents WHERE captain_id=? ORDER BY created_at DESC,id DESC',user.id);
    return json(request,200,{uploadsEnabled:ctx.captainDocumentUploadsEnabled(),requiredDocuments:state.required,missingDocuments:state.missing,documentStatuses:state.statuses,documentsComplete:state.complete,documents:rows.map(d=>ctx.captainDocumentView(d))});
  }
  if(pathname==='/api/me/documents'&&method==='POST'){
    ctx.requireRole(['captain']);
    if(!ctx.captainDocumentUploadsEnabled()){const e=httpError(503,'رفع صور المستندات غير مفعل بعد');e.code='document_uploads_not_enabled';throw e;}
    await rateLimit(ctx, request,'captain-document-upload',user.id);
    const doc=await ctx.validateCaptainDocument(body);const docId=newId('doc');
    await ctx.expireCaptainDocuments(user.id);
    const quota=await ctx.db.one('SELECT COUNT(*) c,COALESCE(SUM(size_bytes),0) bytes FROM captain_documents WHERE captain_id=?',user.id);
    if(quota.c>=24||quota.bytes+doc.sizeBytes>16000000){
      const e=httpError(413,'وصلت لحد صور المستندات المحفوظة؛ تواصل مع الدعم قبل رفع صور إضافية');
      e.code='captain_document_quota_exceeded';throw e;
    }
    const replaced=await ctx.db.all("SELECT id,status FROM captain_documents WHERE captain_id=? AND document_type=? AND status<>'superseded'",user.id,doc.type);
    await ctx.db.batch([
      ["UPDATE captain_documents SET status='superseded',superseded_at=?,updated_at=? WHERE captain_id=? AND document_type=? AND status<>'superseded'",[nowIso(),nowIso(),user.id,doc.type]],
      [`INSERT INTO captain_documents(id,captain_id,document_type,file_name,mime_type,size_bytes,sha256,data_url,status,image_width,image_height,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,'pending',?,?,?,?)`,[docId,user.id,doc.type,doc.fileName,doc.mimeType,doc.sizeBytes,doc.sha256,doc.dataUrl,doc.width,doc.height,nowIso(),nowIso()]],
      ["UPDATE users SET verification_status='pending',verification_note=NULL,verification_reviewed_at=NULL,verification_reviewed_by=NULL WHERE id=?",[user.id]],
    ]);
    await ctx.audit(user.id,'captain_document',docId,'uploaded',{documentType:doc.type,sizeBytes:doc.sizeBytes,sha256:doc.sha256,imageWidth:doc.width,imageHeight:doc.height,supersededDocumentIds:replaced.map(row=>row.id),supersededStatuses:replaced.map(row=>row.status)});
    const state=await ctx.captainDocumentState(await ctx.db.one('SELECT * FROM users WHERE id=?',user.id));
    return json(request,201,{document:ctx.captainDocumentView(await ctx.db.one('SELECT * FROM captain_documents WHERE id=?',docId)),requiredDocuments:state.required,missingDocuments:state.missing,documentStatuses:state.statuses,documentsComplete:state.complete});
  }
  const ownDocument=pathname.match(/^\/api\/me\/documents\/([^/]+)$/);
  if(ownDocument&&method==='DELETE'){
    ctx.requireRole(['captain']);
    await ctx.expireCaptainDocuments(user.id);
    const doc=await ctx.db.one('SELECT * FROM captain_documents WHERE id=? AND captain_id=?',ownDocument[1],user.id);
    if(!doc)throw httpError(404,'المستند غير موجود');
    const statements=[['DELETE FROM captain_documents WHERE id=? AND captain_id=?',[doc.id,user.id]]];
    if(['approved','pending'].includes(doc.status))statements.push(["UPDATE users SET verification_status='pending',verification_note=NULL,verification_reviewed_at=NULL,verification_reviewed_by=NULL WHERE id=?",[user.id]]);
    await ctx.db.batch(statements);
    await ctx.audit(user.id,'captain_document',doc.id,'deleted_by_owner',{documentType:doc.document_type,previousStatus:doc.status});
    return json(request,200,{ok:true});
  }
  if (pathname === '/api/me/notifications' && method === 'GET') {
    ctx.requireRole(SWITCHABLE_ROLES);
    const unreadOnly = url.searchParams.get('unread') === '1';
    const rows = await ctx.db.all(`SELECT * FROM notifications WHERE user_id=? ${unreadOnly ? 'AND is_read=0' : ''} ORDER BY created_at DESC LIMIT 100`, user.id);
    return json(request, 200, { notifications: rows, unreadNotifications: (await ctx.db.one('SELECT COUNT(*) c FROM notifications WHERE user_id=? AND is_read=0', user.id)).c });
  }
  if (pathname === '/api/me/notifications/read-all' && method === 'POST') {
    ctx.requireRole(SWITCHABLE_ROLES);
    await ctx.db.run('UPDATE notifications SET is_read=1, read_at=COALESCE(read_at,?) WHERE user_id=? AND is_read=0', nowIso(), user.id);
    return json(request, 200, { ok: true, unreadNotifications: 0 });
  }
  const notificationRead = pathname.match(/^\/api\/me\/notifications\/([^/]+)\/read$/);
  if (notificationRead && method === 'POST') {
    ctx.requireRole(SWITCHABLE_ROLES);
    const row = await ctx.db.one('SELECT * FROM notifications WHERE id=? AND user_id=?', notificationRead[1], user.id);
    if (!row) throw httpError(404, 'الإشعار غير موجود');
    await ctx.db.run('UPDATE notifications SET is_read=1, read_at=COALESCE(read_at,?) WHERE id=?', nowIso(), row.id);
    return json(request, 200, { ok: true, unreadNotifications: (await ctx.db.one('SELECT COUNT(*) c FROM notifications WHERE user_id=? AND is_read=0', user.id)).c });
  }

  if (method === 'POST' && pathname === '/api/me/phone/verification/start') {
    ctx.requireRole(SWITCHABLE_ROLES); await rateLimit(ctx, request, 'phone-verification', user.id);
    const phoneE164 = normalizeEgyptPhone(body.phone || user.phone);
    if (!phoneE164) throw httpError(422, 'اكتب رقم هاتف مصري صحيح');
    const status = ctx.providers.phoneVerification;
    const challengeId = newId('phv');
    const expiresAt = new Date(Date.now() + status.codeTtlSeconds * 1000).toISOString();
    await ctx.db.batch([
      ["UPDATE phone_verification_challenges SET status='expired', updated_at=? WHERE user_id=? AND status IN ('pending','pending_provider')", [nowIso(), user.id]],
      [`INSERT INTO phone_verification_challenges
        (id,user_id,phone_e164,phone_hash,code_hash,provider,status,attempts,max_attempts,expires_at,created_at,updated_at)
        VALUES(?,?,?,?,NULL,?,'pending_provider',0,?,?,?,?)`,
        [challengeId, user.id, phoneE164, await sha256Hex(`${env.PHONE_VERIFICATION_PEPPER || ''}:${phoneE164}`),
          status.provider, status.maxAttempts, expiresAt, nowIso(), nowIso()]],
      ["UPDATE users SET phone_verification_status='pending_provider' WHERE id=?", [user.id]],
    ]);
    await ctx.audit(user.id, 'phone_verification', challengeId, 'created_pending_provider', { provider: status.provider, configured: status.configured });
    return json(request, 202, { challenge: { id: challengeId, status: 'pending_provider', expiresAt, provider: status.provider },
      message: status.configured ? 'طلب التحقق مسجل بانتظار تفعيل مزود الرسائل.' : 'طلب التحقق مسجل بانتظار مراجعة الإدارة؛ لم يُرسل رمز بعد.' });
  }
  if (method === 'POST' && pathname === '/api/me/phone/verification/verify') {
    ctx.requireRole(SWITCHABLE_ROLES); await rateLimit(ctx, request, 'phone-verification', user.id);
    const challenge = await ctx.db.one('SELECT * FROM phone_verification_challenges WHERE id=? AND user_id=?', String(body.challengeId || ''), user.id);
    if (!challenge) throw httpError(404, 'طلب التحقق غير موجود');
    if (challenge.status === 'verified') return json(request, 200, { ok: true, status: 'verified' });
    if (!challenge.code_hash) { const e = httpError(409, 'لم يُرسل رمز تحقق بعد'); e.code = 'verification_not_sent'; throw e; }
    if (new Date(challenge.expires_at) <= new Date()) {
      await ctx.db.run("UPDATE phone_verification_challenges SET status='expired', updated_at=? WHERE id=?", nowIso(), challenge.id);
      throw httpError(410, 'انتهت صلاحية رمز التحقق');
    }
    if (challenge.attempts >= challenge.max_attempts) throw httpError(429, 'تجاوزت محاولات التحقق');
    const expected = await sha256Hex(`${env.PHONE_VERIFICATION_PEPPER || ''}:${challenge.id}:${challenge.phone_e164}:${String(body.code || '').trim()}`);
    if (expected !== challenge.code_hash) {
      const attempts = challenge.attempts + 1;
      await ctx.db.run('UPDATE phone_verification_challenges SET attempts=?, status=?, updated_at=? WHERE id=?',
        attempts, attempts >= challenge.max_attempts ? 'failed' : challenge.status, nowIso(), challenge.id);
      throw httpError(422, 'رمز التحقق غير صحيح');
    }
    await ctx.db.batch([
      ["UPDATE phone_verification_challenges SET status='verified', verified_at=?, updated_at=? WHERE id=?", [nowIso(), nowIso(), challenge.id]],
      ["UPDATE users SET phone=?, phone_verified_at=?, phone_verification_status='verified' WHERE id=?", [challenge.phone_e164, nowIso(), user.id]],
    ]);
    await ctx.audit(user.id, 'phone_verification', challenge.id, 'verified', { method: 'otp' });
    return json(request, 200, { ok: true, status: 'verified', user: await ctx.publicUser(await ctx.db.one('SELECT * FROM users WHERE id=?', user.id)) });
  }
  if (method === 'POST' && pathname === '/api/me/push-devices') {
    ctx.requireRole(SWITCHABLE_ROLES);
    const device = await validatePushDevice(body);
    if (!device.ok) throw httpError(422, device.error);
    await rateLimit(ctx, request, 'fcm-device', `${user.id}:${device.tokenHash}`);
    const existing = await ctx.db.one('SELECT * FROM push_devices WHERE token_hash=?', device.tokenHash);
    const deviceId = existing?.id || newId('dev');
    if (existing && existing.user_id !== user.id) {
      // Token rebind (shared device / account switch): prior owner's queued
      // pushes must never reach this device under the new account.
      await ctx.db.batch([
        [`UPDATE notification_deliveries SET status='cancelled', next_attempt_at=NULL,
          last_error='device_rebound', updated_at=? WHERE device_id=? AND user_id<>?
          AND status IN ('pending','pending_provider')`, [nowIso(), deviceId, user.id]],
        ["UPDATE push_devices SET user_id=?, platform=?, token=?, status='active', last_seen_at=?, updated_at=? WHERE id=?",
          [user.id, device.platform, device.token, nowIso(), nowIso(), deviceId]],
      ]);
    } else if (existing) await ctx.db.run("UPDATE push_devices SET user_id=?, platform=?, token=?, status='active', last_seen_at=?, updated_at=? WHERE id=?",
      user.id, device.platform, device.token, nowIso(), nowIso(), deviceId);
    else await ctx.db.run(`INSERT INTO push_devices (id,user_id,provider,platform,token,token_hash,status,last_seen_at,created_at,updated_at)
      VALUES(?,?,'fcm',?,?,?,'active',?,?,?)`, deviceId, user.id, device.platform, device.token, device.tokenHash, nowIso(), nowIso(), nowIso());
    await ctx.audit(user.id, 'push_device', deviceId, existing ? 'refreshed' : 'registered', { platform: device.platform });
    return json(request, existing ? 200 : 201, { device: { id: deviceId, provider: 'fcm', platform: device.platform, status: 'active' }, push: ctx.providers.push });
  }
  if (method === 'POST' && pathname === '/api/me/push-devices/unregister') {
    ctx.requireRole(SWITCHABLE_ROLES);
    const device = await validatePushDevice(body);
    if (!device.ok) throw httpError(422, device.error);
    await rateLimit(ctx, request, 'fcm-device', `${user.id}:${device.tokenHash}`);
    const existing = await ctx.db.one('SELECT * FROM push_devices WHERE token_hash=? AND user_id=?', device.tokenHash, user.id);
    if (existing) await ctx.db.batch([
      [`UPDATE notification_deliveries SET status='cancelled', next_attempt_at=NULL,
        last_error='device_unregistered', updated_at=? WHERE device_id=? AND user_id=?
        AND status IN ('pending','pending_provider')`, [nowIso(), existing.id, user.id]],
      ["UPDATE push_devices SET status='disabled', updated_at=? WHERE id=? AND user_id=?", [nowIso(), existing.id, user.id]],
    ]);
    if (existing) await ctx.audit(user.id, 'push_device', existing.id, 'unregistered', {});
    return json(request, 200, { ok: true, unregistered: Boolean(existing) });
  }
  const pushDeviceMatch = pathname.match(/^\/api\/me\/push-devices\/([^/]+)$/);
  if (method === 'DELETE' && pushDeviceMatch) {
    ctx.requireRole(SWITCHABLE_ROLES);
    await rateLimit(ctx, request, 'fcm-device', `${user.id}:${pushDeviceMatch[1]}`);
    const changed = await ctx.db.run("UPDATE push_devices SET status='disabled', updated_at=? WHERE id=? AND user_id=?", nowIso(), pushDeviceMatch[1], user.id);
    if (!changesOf(changed)) throw httpError(404, 'جهاز الإشعارات غير موجود');
    await ctx.db.run(`UPDATE notification_deliveries SET status='cancelled', next_attempt_at=NULL,
      last_error='device_unregistered', updated_at=? WHERE device_id=? AND user_id=?
      AND status IN ('pending','pending_provider')`, nowIso(), pushDeviceMatch[1], user.id);
    await ctx.audit(user.id, 'push_device', pushDeviceMatch[1], 'disabled', {});
    return json(request, 200, { ok: true });
  }

  if (pathname === '/api/me/addresses' && method === 'GET') {
    ctx.requireRole(['customer']);
    const rows = await ctx.db.all('SELECT * FROM saved_addresses WHERE owner_id=? ORDER BY is_default DESC, updated_at DESC', user.id);
    return json(request, 200, { addresses: rows.map((row) => ctx.savedAddressView(row)) });
  }
  if (pathname === '/api/me/addresses' && method === 'POST') {
    ctx.requireRole(['customer']);
    const data = validateSavedAddress(body);
    if (!data.ok) throw httpError(422, data.errors.join('، '));
    const count = (await ctx.db.one('SELECT COUNT(*) c FROM saved_addresses WHERE owner_id=?', user.id)).c;
    if (count >= 20) throw httpError(422, 'وصلت لحد العناوين المحفوظة. احذف عنوانًا قديمًا أولًا');
    const addressId = newId('adr');
    const makeDefault = data.isDefault || count === 0;
    const stamp = nowIso();
    const statements = [];
    if (makeDefault) statements.push(['UPDATE saved_addresses SET is_default=0 WHERE owner_id=?', [user.id]]);
    statements.push([`INSERT INTO saved_addresses(id,owner_id,label,kind,address,lat,lng,pin_confirmed,notes,is_default,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`, [addressId, user.id, data.label, data.kind, data.address, data.lat, data.lng, data.pinConfirmed ? 1 : 0, data.notes, makeDefault ? 1 : 0, stamp, stamp]]);
    await ctx.db.batch(statements);
    await ctx.audit(user.id, 'saved_address', addressId, 'created', { kind: data.kind, hasPin: data.lat !== null, isDefault: makeDefault });
    return json(request, 201, { address: ctx.savedAddressView(await ctx.db.one('SELECT * FROM saved_addresses WHERE id=?', addressId)) });
  }
  const savedAddressDefaultMatch = pathname.match(/^\/api\/me\/addresses\/([^/]+)\/default$/);
  if (savedAddressDefaultMatch && method === 'POST') {
    ctx.requireRole(['customer']);
    const row = await ctx.db.one('SELECT * FROM saved_addresses WHERE id=? AND owner_id=?', savedAddressDefaultMatch[1], user.id);
    if (!row) throw httpError(404, 'العنوان المحفوظ غير موجود');
    await ctx.db.batch([
      ['UPDATE saved_addresses SET is_default=0 WHERE owner_id=?', [user.id]],
      ['UPDATE saved_addresses SET is_default=1, updated_at=? WHERE id=?', [nowIso(), row.id]],
    ]);
    await ctx.audit(user.id, 'saved_address', row.id, 'made_default', { kind: row.kind });
    return json(request, 200, { address: ctx.savedAddressView(await ctx.db.one('SELECT * FROM saved_addresses WHERE id=?', row.id)) });
  }
  const savedAddressMatch = pathname.match(/^\/api\/me\/addresses\/([^/]+)$/);
  if (savedAddressMatch && method === 'DELETE') {
    ctx.requireRole(['customer']);
    const row = await ctx.db.one('SELECT * FROM saved_addresses WHERE id=? AND owner_id=?', savedAddressMatch[1], user.id);
    if (!row) throw httpError(404, 'العنوان المحفوظ غير موجود');
    await ctx.db.run('DELETE FROM saved_addresses WHERE id=?', row.id);
    await ctx.audit(user.id, 'saved_address', row.id, 'deleted', { kind: row.kind });
    return json(request, 200, { ok: true });
  }
  if (pathname === '/api/me/recent-places' && method === 'GET') {
    ctx.requireRole(['customer']);
    const rows = await ctx.db.all("SELECT * FROM orders WHERE customer_id=? AND status<>'cancelled' ORDER BY created_at DESC LIMIT 100", user.id);
    return json(request, 200, { places: ctx.recentPlacesFromOrders(rows, url.searchParams.get('limit')), source: 'customer_orders' });
  }
  if (pathname === '/api/me/passengers' && method === 'GET') {
    ctx.requireRole(['customer', 'admin']);
    const rows = PRIVILEGED_ROLES.includes(user.role)
      ? await ctx.db.all('SELECT * FROM saved_passengers ORDER BY created_at DESC LIMIT 200')
      : await ctx.db.all('SELECT * FROM saved_passengers WHERE owner_id=? ORDER BY created_at DESC', user.id);
    return json(request, 200, { passengers: rows.map((row) => ctx.savedPassengerView(row)) });
  }
  if (pathname === '/api/me/passengers' && method === 'POST') {
    ctx.requireRole(['customer']);
    const data = ctx.validateSavedPassenger(body);
    const passengerId = newId('pas');
    await ctx.db.run('INSERT INTO saved_passengers VALUES(?,?,?,?,?,?,?,?)', passengerId, user.id, data.name, data.relationship, data.gender, data.phone, nowIso(), nowIso());
    await ctx.audit(user.id, 'saved_passenger', passengerId, 'created', { relationship: data.relationship });
    return json(request, 201, { passenger: ctx.savedPassengerView(await ctx.db.one('SELECT * FROM saved_passengers WHERE id=?', passengerId)) });
  }
  const savedPassengerMatch = pathname.match(/^\/api\/me\/passengers\/([^/]+)$/);
  if (savedPassengerMatch && method === 'DELETE') {
    ctx.requireRole(['customer', 'admin']);
    const row = await ctx.db.one('SELECT * FROM saved_passengers WHERE id=?', savedPassengerMatch[1]);
    if (!row || (user.role !== 'admin' && row.owner_id !== user.id)) throw httpError(404, 'الراكب المحفوظ غير موجود');
    await ctx.db.run('DELETE FROM saved_passengers WHERE id=?', row.id);
    await ctx.audit(user.id, 'saved_passenger', row.id, 'deleted', {});
    return json(request, 200, { ok: true });
  }
  if (method === 'POST' && pathname === '/api/me/verification') {
    ctx.requireRole(['captain']);
    if (body.phone) {
      const phone = String(body.phone).replace(/[\s-]/g, '');
      if (!/^\+?\d{10,15}$/.test(phone)) throw httpError(422, 'رقم الهاتف غير صحيح');
      if (await ctx.db.one('SELECT id FROM users WHERE phone=? AND id<>?', phone, user.id)) {
        throw httpError(409, 'رقم الهاتف مسجل بالفعل');
      }
      await ctx.db.run('UPDATE users SET phone=? WHERE id=?', phone, user.id);
    }
    const current = await ctx.db.one('SELECT phone FROM users WHERE id=?', user.id);
    if (String(current.phone).startsWith('google:')) throw httpError(422, 'أضف رقم هاتفك لإتمام التحقق');
    const gender = body.gender === undefined ? user.gender : ctx.validGender(body.gender);
    if (!gender) throw httpError(422, 'اختر النوع لإتمام التحقق');
    const documentReference = String(body.documentReference || '').trim().slice(0, 120) || null;
    await ctx.db.run(
      `UPDATE users SET vehicle_type=COALESCE(?,vehicle_type), vehicle_plate=COALESCE(?,vehicle_plate), gender=?,
       verification_status='pending', verification_document_reference=COALESCE(?,verification_document_reference),
       verification_note=NULL, verification_reviewed_at=NULL, verification_reviewed_by=NULL WHERE id=?`,
      body.vehicleType || null, body.vehiclePlate || null, gender, documentReference, user.id,
    );
    await ctx.audit(user.id, 'user', user.id, 'verification_submitted', {
      hasDocumentReference: Boolean(body.documentReference),
    });
    return json(request, 200, {
      user: await ctx.publicUser(await ctx.db.one('SELECT * FROM users WHERE id=?', user.id)),
      message: 'تم إرسال طلب التحقق للإدارة',
    });
  }

  if (method === 'POST' && pathname === '/api/orders') {
    ctx.requireRole(['customer']);
    await rateLimit(ctx, request, 'orders', user.id);
    if (String(user.phone || '').startsWith('google:')) {
      throw httpError(422, 'أضف رقم هاتفك قبل إرسال الطلب');
    }
    if (!ctx.validGender(user.gender)) throw httpError(422, 'اختر النوع قبل إرسال الطلب');
    if (ctx.providers.phoneVerification.required && !user.phone_verified_at) throw httpError(422, 'وثّق رقم هاتفك قبل إرسال الطلب');
    if (body.type === 'ride' && body.savedPassengerId) {
      const saved = await ctx.db.one('SELECT * FROM saved_passengers WHERE id=? AND owner_id=?', body.savedPassengerId, user.id);
      if (!saved) throw httpError(404, 'الراكب المحفوظ غير موجود');
      body = { ...body, passengerGender: body.passengerGender || saved.gender, passengerRelationship: body.passengerRelationship || saved.relationship, passengerName: body.passengerName || saved.name, passengerPhone: body.passengerPhone || saved.phone || '' };
    }
    for (const [idKey, prefix] of [['pickupSavedAddressId', 'pickup'], ['dropoffSavedAddressId', 'dropoff']]) {
      if (!body[idKey]) continue;
      const saved = await ctx.db.one('SELECT * FROM saved_addresses WHERE id=? AND owner_id=?', body[idKey], user.id);
      if (!saved) throw httpError(404, 'العنوان المحفوظ غير موجود');
      body = {
        ...body,
        [`${prefix}Address`]: body[`${prefix}Address`] || saved.address,
        [`${prefix}Lat`]: body[`${prefix}Lat`] === '' || body[`${prefix}Lat`] === undefined ? saved.lat : body[`${prefix}Lat`],
        [`${prefix}Lng`]: body[`${prefix}Lng`] === '' || body[`${prefix}Lng`] === undefined ? saved.lng : body[`${prefix}Lng`],
        [`${prefix}PinConfirmed`]: body[`${prefix}PinConfirmed`] ?? Boolean(saved.pin_confirmed),
        [`${prefix}Accuracy`]: body[`${prefix}Lat`] === '' || body[`${prefix}Lat`] === undefined || body[`${prefix}Lng`] === '' || body[`${prefix}Lng`] === undefined ? '' : body[`${prefix}Accuracy`],
      };
    }
    const validation = validateOrderInput(body);
    if (!validation.ok) throw httpError(422, validation.errors.join('، '));
    ctx.assertTrustAllowsOrderValue(user, validation.purchaseEstimate, 'حسابك');
    const prohibited = /(سلاح|مخدر|حشيش|هيروين|كوكايين|خمر|كحول|weapon|drug|cocaine|heroin|alcohol)/i;
    if (prohibited.test(`${body.details} ${body.notes || ''}`)) {
      throw httpError(422, 'هذا النوع من الطلبات غير مسموح');
    }
    const orderId = newId('ord');
    const num = (v) => (v === '' || v === null || v === undefined ? null : Number(v));
    const stamp = nowIso();
    const isRide = body.type === 'ride';
    await ctx.db.run(
      `INSERT INTO orders(id,customer_id,type,place_name,pickup_address,dropoff_address,
        pickup_lat,pickup_lng,dropoff_lat,dropoff_lng,pickup_pin_confirmed,dropoff_pin_confirmed,pickup_accuracy,dropoff_accuracy,details,quantity,notes,
        purchase_estimate,proposed_fare,passenger_count,vehicle_preference,ride_vehicle_type,preferred_captain_gender,passenger_gender,passenger_relationship,passenger_name,passenger_phone,recipient_name,recipient_phone,stops,
        status,promised_minutes,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      orderId, user.id, body.type,
      isRide ? String(body.placeName || body.pickupAddress).trim() : String(body.placeName).trim(),
      String(body.pickupAddress).trim(), String(body.dropoffAddress).trim(),
      validation.pickupLat, validation.pickupLng, validation.dropoffLat, validation.dropoffLng, validation.pickupPinConfirmed ? 1 : 0, validation.dropoffPinConfirmed ? 1 : 0, validation.pickupAccuracy, validation.dropoffAccuracy,
      isRide
        ? String(body.details || `وصلني · ${validation.passengerCount} راكب`).trim()
        : String(body.details).trim(),
      isRide ? null : body.quantity || null, body.notes || null,
      validation.purchaseEstimate, validation.proposedFare,
      validation.passengerCount, validation.vehiclePreference, validation.vehicleType, validation.preferredCaptainGender, validation.passengerGender, validation.passengerRelationship, validation.passengerName, validation.passengerPhone, validation.recipientName, validation.recipientPhone, validation.stops, 'published',
      body.promisedMinutes ? Math.max(1, Number(body.promisedMinutes)) : null, stamp, stamp,
    );
    await ctx.audit(user.id, 'order', orderId, 'created', {
      proposedFare: validation.proposedFare, purchaseEstimate: validation.purchaseEstimate,
    });
    const recent = await ctx.db.one(
      "SELECT COUNT(*) c FROM orders WHERE customer_id=? AND created_at>=datetime('now','-1 hour')", user.id,
    );
    if (recent.c > 5) await ctx.flag(user.id, orderId, 'عدد طلبات مرتفع خلال ساعة');
    return json(request, 201, { order: await ctx.orderView(await ctx.getOrder(orderId), user) });
  }

  if (method === 'GET' && pathname === '/api/orders/mine') {
    ctx.requireRole(SWITCHABLE_ROLES);
    const { limit, cursor } = pageParams(url);
    const where = []; const params = [];
    if (user.role === 'customer') { where.push('customer_id=?'); params.push(user.id); }
    else if (user.role !== 'admin') {
      // Indexed UNION of own + offered ids; EXPLAIN showed the old
      // correlated EXISTS form SCANs all orders (Node parity).
      where.push('id IN (SELECT id FROM orders WHERE captain_id=? UNION SELECT order_id FROM offers WHERE captain_id=?)');
      params.push(user.id, user.id);
    }
    if (cursor) { where.push('(created_at<? OR (created_at=? AND id<?))'); params.push(cursor[0], cursor[0], cursor[1]); }
    const rows = await ctx.db.all(`SELECT * FROM orders ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY created_at DESC, id DESC LIMIT ?`, ...params, limit + 1);
    const { page, pagination } = pageSlice(rows, limit, (o) => [o.created_at, o.id]);
    const summary = user.role === 'captain' ? await (async () => {
      const agg = await ctx.db.one(`SELECT COUNT(*) c, COALESCE(SUM(final_fare),0) gross,
        COALESCE(SUM(platform_fee),0) fees FROM orders WHERE captain_id=? AND status='completed'`, user.id);
      return { completedOrders: agg.c, grossFare: agg.gross, platformFees: agg.fees,
        netEarnings: money(agg.gross - agg.fees) };
    })() : null;
    return json(request, 200, {
      orders: await Promise.all(page.map((order) => ctx.orderView(order, user))),
      pagination, summary, nextCursor: pagination.nextCursor, hasMore: pagination.hasMore,
    });
  }

  if (method === 'GET' && pathname === '/api/orders/open') {
    ctx.requireRole(['captain']);
    if (user.verification_status !== 'verified') {
      throw httpError(403, 'حساب الكابتن بانتظار التحقق من الهوية');
    }
    const suspension = ctx.orderSuspension(user);
    const trustRestriction = ctx.activeTrustRestriction(user);
    if (suspension || trustRestriction?.restriction === 'orders_paused') {
      return json(request, 200, { orders: [], points: await ctx.pointState(user.id), orderSuspension: suspension, trustRestriction, pagination: { limit: 0, hasMore: false, nextCursor: null } });
    }
    const lat = url.searchParams.get('lat');
    const lng = url.searchParams.get('lng');
    const { limit, cursor } = pageParams(url);
    // Gender/vehicle/trust eligibility filtered in SQL with the customer
    // JOINed once — no per-order gender lookup (N+1), and pages contain
    // only eligible orders. Effective preference mirrors
    // captainMatchesPreference/isProhibitedMotorcycleRide (Node parity).
    const passengerGenderSql = `CASE WHEN o.passenger_gender IN ('male','female') THEN o.passenger_gender
      WHEN customer.gender IN ('male','female') THEN customer.gender END`;
    const effectivePrefSql = `CASE WHEN o.type='ride' AND COALESCE(o.ride_vehicle_type,'taxi')='motorcycle'
        AND (${passengerGenderSql}) IS NOT NULL THEN (${passengerGenderSql})
      ELSE COALESCE(NULLIF(o.preferred_captain_gender,''),'any') END`;
    const where = [`o.status IN ('published','offers_available','negotiating')`, 'o.customer_id<>?',
      `((${effectivePrefSql})='any' OR (${effectivePrefSql})=?)`];
    const params = [user.id, ctx.validGender(user.gender)];
    if (!user.vehicle_type || !user.vehicle_plate || !ctx.validGender(user.gender)) where.push(`o.type<>'ride'`);
    else {
      const captainVehicle = ctx.normalizeCaptainVehicle(user.vehicle_type);
      if (captainVehicle) { where.push(`(o.type<>'ride' OR COALESCE(o.ride_vehicle_type,'taxi')=?)`); params.push(captainVehicle); }
    }
    if (trustRestriction?.restriction === 'limited_value') {
      where.push('COALESCE(o.purchase_estimate,0)<=?'); params.push(TRUST_LIMITED_PURCHASE_EGP);
    }
    if (cursor) { where.push('(o.created_at<? OR (o.created_at=? AND o.id<?))'); params.push(cursor[0], cursor[0], cursor[1]); }
    const rows = await ctx.db.all(`SELECT o.* FROM orders o JOIN users customer ON customer.id=o.customer_id
      WHERE ${where.join(' AND ')} ORDER BY o.created_at DESC, o.id DESC LIMIT ?`, ...params, limit + 1);
    const { page, pagination } = pageSlice(rows, limit, (o) => [o.created_at, o.id]);
    let orders = await Promise.all(page.map(async (order) => {
      const view = await ctx.orderView(order, user);
      view.distanceFromCaptainKm = haversineKm(lat, lng, order.pickup_lat, order.pickup_lng);
      view.distanceFromCaptainKind = view.distanceFromCaptainKm === null ? null : 'straight_line_estimate';
      view.distanceFromCaptainLabel = view.distanceFromCaptainKm === null ? null : 'مسافة مستقيمة تقريبية من موقعك، ليست وقت وصول';
      return view;
    }));
    // Distance ordering is within the page; cursor stays (created_at,id).
    if (lat && lng) orders = orders.sort((a, b) => (a.distanceFromCaptainKm ?? 9999) - (b.distanceFromCaptainKm ?? 9999));
    return json(request, 200, { orders, points: await ctx.pointState(user.id), trustRestriction, pagination,
      nextCursor: pagination.nextCursor, hasMore: pagination.hasMore });
  }

  const orderMatch = pathname.match(/^\/api\/orders\/([^/]+)(?:\/([^/]+))?$/);
  if (orderMatch) {
    const [, orderId, action] = orderMatch;
    if (method === 'GET' && !action) {
      ctx.requireRole(SWITCHABLE_ROLES);
      const order = await ctx.getOrder(orderId);
      const canView = await ctx.hasCap('orders.view') || user.role === 'admin' || order.customer_id === user.id
        || order.captain_id === user.id
        || (user.role === 'captain' && ['published', 'offers_available', 'negotiating'].includes(order.status));
      if (!canView) throw httpError(403, 'لا يمكنك عرض هذا الطلب');
      return json(request, 200, { order: await ctx.orderView(order, user) });
    }

    if (method === 'POST' && action === 'offers') {
      ctx.requireRole(['captain']);
      await rateLimit(ctx, request, 'offers', user.id);
      if (user.verification_status !== 'verified') {
        throw httpError(403, 'حساب الكابتن بانتظار التحقق من الهوية');
      }
      const kind = body.kind;
      if (!['accept', 'negotiate'].includes(kind)) throw httpError(422, 'نوع العرض غير صحيح');
      const idempotencyKey = String(body.idempotencyKey || '').trim();
      if (idempotencyKey.length < 8) throw httpError(422, 'مفتاح منع التكرار مطلوب');
      const existing = await ctx.db.one(
        'SELECT * FROM offers WHERE idempotency_key=?', idempotencyKey,
      );
      if (existing) {
        if (existing.captain_id !== user.id || existing.order_id !== orderId) {
          throw httpError(409, 'مفتاح منع التكرار مستخدم في عملية أخرى');
        }
        return json(request, 200, {
          offer: await ctx.offerView(existing),
          points: await ctx.pointState(user.id),
          duplicatePrevented: true,
        });
      }

      const order = await ctx.getOrder(orderId);
      if (!['published', 'offers_available', 'negotiating'].includes(order.status)) {
        throw httpError(409, 'الطلب لم يعد متاحًا للعروض');
      }
      if (order.customer_id === user.id) throw httpError(422, 'لا يمكنك تقديم عرض على طلبك');
      const orderCustomer = await ctx.db.one('SELECT * FROM users WHERE id=?', order.customer_id);
      if (ctx.isProhibitedMotorcycleRide(order, orderCustomer, user)) {
        const suspension = await ctx.recordSafetyViolation(user, order, 'prohibited_motorcycle_offer_attempt');
        const error = httpError(403, `${WASLNY_SAFETY_REASON}. تم إيقاف استقبال الطلبات أسبوعًا حتى ${suspension.until}.`);
        error.code = 'waslny_motorcycle_prohibited'; error.orderSuspension = suspension; throw error;
      }
      const suspension = ctx.orderSuspension(user);
      if (suspension) throw httpError(403, `حسابك موقوف عن استقبال الطلبات حتى ${suspension.until}. ${suspension.reason || ''}`);
      ctx.assertTrustAllowsOrderValue(user, order.purchase_estimate, 'حسابك');
      if (!ctx.captainMatchesPreference(order, orderCustomer, user)) {
        const error = httpError(403, 'العميل اختار نوع كابتن مختلف لهذا الطلب');
        error.code = 'captain_gender_preference_mismatch'; throw error;
      }
      if (order.type === 'ride' && (!user.vehicle_type || !user.vehicle_plate)) {
        throw httpError(403, 'أضف بيانات مركبتك ورقم اللوحة قبل قبول وصلني');
      }
      if (order.type === 'ride' && !ctx.validGender(user.gender)) throw httpError(422, 'أكمل النوع في حسابك قبل قبول وصلني');
      if (order.type === 'ride') {
        const captainVehicle = ctx.normalizeCaptainVehicle(user.vehicle_type);
        if (captainVehicle && captainVehicle !== (order.ride_vehicle_type || 'taxi')) {
          throw httpError(403, 'نوع مركبتك لا يطابق نوع المركبة المطلوب في وصلني');
        }
      }
      const pending = await ctx.db.one(
        "SELECT * FROM offers WHERE order_id=? AND captain_id=? AND status='pending'", orderId, user.id,
      );
      if (pending) throw httpError(409, 'لديك عرض قائم على هذا الطلب بالفعل');
      const fare = kind === 'accept' ? order.proposed_fare : money(body.fare);
      if (fare === null || fare < MIN_CAPTAIN_FARE) {
        throw httpError(422, `الحد الأدنى لأجرة الكابتن ${MIN_CAPTAIN_FARE} جنيهًا`);
      }

      let pointSource = 'none';
      const dateKey = cairoDateKey();
      if (kind === 'negotiate') {
        await ctx.db.run(
          `INSERT INTO negotiation_usage(captain_id,date_key,free_used,paid_used) VALUES(?,?,0,0)
           ON CONFLICT(captain_id,date_key) DO NOTHING`, user.id, dateKey,
        );
        const free = await ctx.db.run(
          `UPDATE negotiation_usage SET free_used=free_used+1
           WHERE captain_id=? AND date_key=? AND free_used<?`,
          user.id, dateKey, FREE_NEGOTIATIONS_PER_DAY,
        );
        if (changesOf(free)) {
          pointSource = 'free';
        } else {
          const paid = await ctx.db.run(
            'UPDATE point_wallets SET balance=balance-1 WHERE captain_id=? AND balance>0', user.id,
          );
          if (!changesOf(paid)) {
            throw httpError(402, 'انتهت مفاوضاتك المجانية اليوم. اشترِ نقطة إضافية بـ5 جنيهات أو اقبل أجرة العميل مباشرة.');
          }
          await ctx.db.run(
            'UPDATE negotiation_usage SET paid_used=paid_used+1 WHERE captain_id=? AND date_key=?',
            user.id, dateKey,
          );
          pointSource = 'paid';
        }
      }

      const offerId = newId('off');
      const stamp = nowIso();
      try {
        await ctx.db.run(
          'INSERT INTO offers VALUES(?,?,?,?,?,?,?,?,?)',
          offerId, orderId, user.id, kind, fare, 'pending', idempotencyKey, stamp, stamp,
        );
      } catch (error) {
        // Refund the negotiation point if the offer could not be recorded.
        if (pointSource === 'free') {
          await ctx.db.run(
            `UPDATE negotiation_usage SET free_used=MAX(free_used-1,0)
             WHERE captain_id=? AND date_key=?`, user.id, dateKey,
          );
        } else if (pointSource === 'paid') {
          await ctx.db.batch([
            ['UPDATE point_wallets SET balance=balance+1 WHERE captain_id=?', [user.id]],
            [`UPDATE negotiation_usage SET paid_used=MAX(paid_used-1,0)
              WHERE captain_id=? AND date_key=?`, [user.id, dateKey]],
          ]);
        }
        const duplicate = await ctx.db.one(
          'SELECT * FROM offers WHERE idempotency_key=?', idempotencyKey,
        );
        if (duplicate && duplicate.captain_id === user.id && duplicate.order_id === orderId) {
          return json(request, 200, {
            offer: await ctx.offerView(duplicate),
            points: await ctx.pointState(user.id),
            duplicatePrevented: true,
          });
        }
        if (String(error.message || error).toLowerCase().includes('unique')) {
          throw httpError(409, 'لديك عرض قائم على هذا الطلب بالفعل');
        }
        throw error;
      }
      const nextStatus = kind === 'negotiate' ? 'negotiating' : 'offers_available';
      await ctx.db.run(
        `UPDATE orders SET status=?, updated_at=? WHERE id=?
         AND status IN ('published','offers_available','negotiating')`,
        nextStatus, nowIso(), orderId,
      );
      await ctx.audit(user.id, 'offer', offerId, kind === 'accept' ? 'direct_accept_offer' : 'negotiation_offer', {
        orderId, fare, pointSource,
      });
      await ctx.notify(
        order.customer_id, 'عرض جديد على طلبك',
        kind === 'accept' ? `كابتن قبل أجرتك ${fare} جنيهًا.` : `كابتن عرض أجرة ${fare} جنيهًا.`,
        orderId,
      );
      const offer = await ctx.db.one('SELECT * FROM offers WHERE id=?', offerId);
      return json(request, 201, {
        offer: await ctx.offerView(offer),
        points: await ctx.pointState(user.id),
      });
    }

    if (method === 'POST' && action === 'accept-offer') {
      ctx.requireRole(['customer']);
      const order = await ctx.getOrder(orderId);
      if (order.customer_id !== user.id) throw httpError(403, 'هذا ليس طلبك');
      if (!['published', 'offers_available', 'negotiating'].includes(order.status)) {
        throw httpError(409, 'تم اختيار كابتن بالفعل أو أُغلق الطلب');
      }
      const offer = await ctx.db.one(
        "SELECT * FROM offers WHERE id=? AND order_id=? AND status='pending'", body.offerId, orderId,
      );
      if (!offer) throw httpError(404, 'العرض غير متاح');
      const offerCaptain = await ctx.db.one('SELECT * FROM users WHERE id=?', offer.captain_id);
      if (ctx.isProhibitedMotorcycleRide(order, user, offerCaptain)) {
        await ctx.db.run("UPDATE offers SET status='rejected', updated_at=? WHERE id=?", nowIso(), offer.id);
        await ctx.recordSafetyViolation(offerCaptain, order, 'prohibited_motorcycle_offer_selected');
        throw httpError(403, WASLNY_SAFETY_REASON);
      }
      if (ctx.orderSuspension(offerCaptain)) throw httpError(403, 'هذا الكابتن موقوف مؤقتًا عن استقبال الطلبات');
      ctx.assertTrustAllowsOrderValue(offerCaptain, order.purchase_estimate, 'هذا الكابتن');
      if (!ctx.captainMatchesPreference(order, user, offerCaptain)) {
        await ctx.db.run("UPDATE offers SET status='rejected', updated_at=? WHERE id=?", nowIso(), offer.id);
        const error = httpError(403, 'هذا العرض لا يطابق نوع الكابتن الذي اخترته');
        error.code = 'captain_gender_preference_mismatch'; throw error;
      }
      const fee = feeForFare(offer.fare, await ctx.feeTiers());
      if (fee === null) {
        throw httpError(422, 'أجرة أعلى من 200 جنيه تحتاج إعداد شريحة رسوم من الإدارة قبل التفعيل');
      }
      const stamp = nowIso();
      const claimed = await ctx.db.run(
        `UPDATE orders SET captain_id=?, final_fare=?, status='captain_selected', updated_at=?
         WHERE id=? AND status IN ('published','offers_available','negotiating')`,
        offer.captain_id, offer.fare, stamp, orderId,
      );
      if (!changesOf(claimed)) throw httpError(409, 'تم اختيار كابتن بالفعل أو أُغلق الطلب');
      await ctx.db.batch([
        ["UPDATE offers SET status='accepted', updated_at=? WHERE id=?", [stamp, offer.id]],
        [`UPDATE offers SET status='rejected', updated_at=?
          WHERE order_id=? AND id<>? AND status='pending'`, [stamp, orderId, offer.id]],
      ]);
      await ctx.audit(user.id, 'order', orderId, 'offer_accepted', {
        offerId: offer.id, captainId: offer.captain_id, finalFare: offer.fare,
      });
      await ctx.notify(offer.captain_id, 'تم اختيارك لتنفيذ طلب', `الأجرة النهائية ${offer.fare} جنيهًا.`, orderId);
      return json(request, 200, { order: await ctx.orderView(await ctx.getOrder(orderId), user) });
    }

    if (method === 'POST' && action === 'reject-offer') {
      ctx.requireRole(['customer']);
      const order = await ctx.getOrder(orderId);
      if (order.customer_id !== user.id) throw httpError(403, 'هذا ليس طلبك');
      const changed = await ctx.db.run(
        "UPDATE offers SET status='rejected', updated_at=? WHERE id=? AND order_id=? AND status='pending'",
        nowIso(), body.offerId, orderId,
      );
      if (!changesOf(changed)) throw httpError(404, 'العرض غير متاح');
      await ctx.audit(user.id, 'offer', body.offerId, 'rejected_by_customer', { orderId });
      return json(request, 200, { order: await ctx.orderView(await ctx.getOrder(orderId), user) });
    }

    if (method === 'POST' && action === 'transition') {
      ctx.requireRole(['captain']);
      const transitions = {
        en_route_pickup: ['captain_selected'],
        arrived_pickup: ['en_route_pickup'],
        purchased_or_received: ['arrived_pickup'],
        en_route_customer: ['purchased_or_received'],
        delivered: ['en_route_customer'],
      };
      const next = body.status;
      if (!transitions[next]) throw httpError(422, 'مرحلة غير صحيحة');
      const order = await ctx.getOrder(orderId);
      if (order.captain_id !== user.id) throw httpError(403, 'هذا الطلب ليس مسندًا إليك');
      const rideCustomer = await ctx.db.one('SELECT * FROM users WHERE id=?', order.customer_id);
      if (ctx.isProhibitedMotorcycleRide(order, rideCustomer, user)) {
        await ctx.recordSafetyViolation(user, order, 'prohibited_motorcycle_transition_attempt');
        await ctx.db.batch([
          ["UPDATE orders SET status='cancelled', cancelled_by=?, updated_at=? WHERE id=?", [user.id, nowIso(), orderId]],
          ["UPDATE offers SET status='rejected', updated_at=? WHERE order_id=? AND status='pending'", [nowIso(), orderId]],
        ]);
        await ctx.audit(user.id, 'order', orderId, 'cancelled_waslny_safety', {});
        throw httpError(403, WASLNY_SAFETY_REASON);
      }
      if (next === 'purchased_or_received' && order.type !== 'ride') {
        throw httpError(422, 'مرحلة غير صحيحة');
      }
      if (!transitions[next].includes(order.status)) {
        throw httpError(409, 'لا يمكن الانتقال لهذه المرحلة الآن');
      }
      if (next === 'delivered') ctx.requireDeliveryCodeSecret();
      const changed = await ctx.db.run(
        'UPDATE orders SET status=?, updated_at=? WHERE id=? AND status=?',
        next, nowIso(), orderId, order.status,
      );
      if (!changesOf(changed)) throw httpError(409, 'لا يمكن الانتقال لهذه المرحلة الآن');
      await ctx.audit(user.id, 'order', orderId, `status:${order.status}->${next}`, {});
      if (next === 'delivered') await ctx.createDeliveryCode(await ctx.getOrder(orderId), user.id, 'captain_marked_delivered');
      await ctx.notify(order.customer_id, next === 'delivered' ? 'الكابتن وصل' : 'تحديث حالة الطلب',
        next === 'delivered' ? 'افتح طلبك وادّي الكابتن كود التأكيد المكوّن من 4 أرقام.' : `الحالة الآن: ${next}`, orderId);
      return json(request, 200, { order: await ctx.orderView(await ctx.getOrder(orderId), user) });
    }

    if (method === 'POST' && action === 'purchase') {
      ctx.requireRole(['captain']);
      const order = await ctx.getOrder(orderId);
      if (order.captain_id !== user.id) throw httpError(403, 'هذا الطلب ليس مسندًا إليك');
      if (order.type === 'ride') throw httpError(422, 'تسجيل المشتريات لا ينطبق على المشاوير');
      if (order.status !== 'arrived_pickup') throw httpError(409, 'سجّل الوصول لمكان الاستلام أولًا');
      const actual = money(body.actualPurchaseAmount);
      if (actual === null || actual < 0) throw httpError(422, 'القيمة الفعلية غير صحيحة');
      if (body.invoiceData && String(body.invoiceData).length > 2_800_000) {
        throw httpError(413, 'صورة الفاتورة كبيرة جدًا');
      }
      const needsApproval = actual > order.purchase_estimate
        || Boolean(String(body.substituteText || '').trim());
      const changed = await ctx.db.run(
        `UPDATE orders SET actual_purchase_amount=?, invoice_data=?, substitute_text=?,
         price_approval_status=?, status=?, updated_at=?
         WHERE id=? AND status='arrived_pickup'`,
        actual, body.invoiceData || null, body.substituteText || null,
        needsApproval ? 'pending' : 'approved',
        needsApproval ? 'awaiting_price_approval' : 'purchased_or_received',
        nowIso(), orderId,
      );
      if (!changesOf(changed)) throw httpError(409, 'سجّل الوصول لمكان الاستلام أولًا');
      await ctx.audit(user.id, 'order', orderId, needsApproval ? 'price_approval_requested' : 'purchase_recorded', {
        actualPurchaseAmount: actual, estimate: order.purchase_estimate,
        substitute: body.substituteText || null,
      });
      await ctx.notify(
        order.customer_id,
        needsApproval ? 'موافقة مطلوبة على فرق السعر' : 'تم الشراء أو الاستلام',
        needsApproval
          ? `القيمة الفعلية ${actual} جنيهًا مقابل تقدير ${order.purchase_estimate}.`
          : 'الكابتن أكمل الشراء أو الاستلام.',
        orderId,
      );
      return json(request, 200, {
        order: await ctx.orderView(await ctx.getOrder(orderId), user),
        needsApproval,
      });
    }

    if (method === 'POST' && action === 'price-approval') {
      ctx.requireRole(['customer']);
      const order = await ctx.getOrder(orderId);
      if (order.customer_id !== user.id) throw httpError(403, 'هذا ليس طلبك');
      if (order.status !== 'awaiting_price_approval') throw httpError(409, 'لا توجد موافقة سعر معلقة');
      const approved = body.approved === true;
      const changed = await ctx.db.run(
        `UPDATE orders SET price_approval_status=?, status=?, updated_at=?
         WHERE id=? AND status='awaiting_price_approval'`,
        approved ? 'approved' : 'rejected',
        approved ? 'purchased_or_received' : 'arrived_pickup',
        nowIso(), orderId,
      );
      if (!changesOf(changed)) throw httpError(409, 'لا توجد موافقة سعر معلقة');
      await ctx.audit(user.id, 'order', orderId, approved ? 'price_approved' : 'price_rejected', {
        actual: order.actual_purchase_amount,
      });
      await ctx.notify(order.captain_id, approved ? 'العميل وافق على السعر' : 'العميل رفض فرق السعر', '', orderId);
      return json(request, 200, { order: await ctx.orderView(await ctx.getOrder(orderId), user) });
    }

    if (method === 'POST' && (action === 'confirm-receipt' || action === 'delivery-code')) {
      ctx.requireRole(['customer']);
      await rateLimit(ctx, request, 'delivery-code', `${user.id}:${orderId}`);
      const requested = String(body.action || 'display');
      if (!['display', 'renew', 'support'].includes(requested)) throw httpError(422, 'إجراء كود التأكيد غير صحيح');
      const order = await ctx.getOrder(orderId);
      if (order.customer_id !== user.id) throw httpError(403, 'هذا ليس طلبك');
      if (order.status === 'completed') return json(request, 200, { order: await ctx.orderView(order, user), deliveryConfirmation: await ctx.deliveryConfirmationView(order, user) });
      if (order.status === 'disputed') {
        const error = httpError(409, 'الكود متوقف أثناء مراجعة الدعم للنزاع'); error.code = 'delivery_code_frozen'; throw error;
      }
      if (order.status !== 'delivered') throw httpError(409, 'كود التأكيد يظهر بعد وصول الكابتن');
      const captain = await ctx.db.one('SELECT * FROM users WHERE id=?', order.captain_id);
      if (ctx.isProhibitedMotorcycleRide(order, user, captain)) {
        await ctx.recordSafetyViolation(captain, order, 'prohibited_motorcycle_completion_attempt');
        await ctx.freezeDeliveryCode(orderId, user.id, 'waslny_safety');
        await ctx.db.run("UPDATE orders SET pre_dispute_status='delivered', status='disputed', updated_at=? WHERE id=?", nowIso(), orderId);
        throw httpError(403, WASLNY_SAFETY_REASON);
      }
      if (requested !== 'support') ctx.requireDeliveryCodeSecret();
      if (requested === 'support') {
        await rateLimit(ctx, request, 'complaint', `${user.id}:${orderId}`);
        await ctx.freezeDeliveryCode(orderId, user.id, 'owner_support_exception');
        await ctx.db.run("UPDATE orders SET pre_dispute_status='delivered', status='disputed', updated_at=? WHERE id=? AND status='delivered'", nowIso(), orderId);
        const complaintId = newId('cmp');
        await ctx.db.run('INSERT INTO complaints(id,order_id,reporter_id,against_id,category,details,status,sla_due_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
          complaintId, orderId, user.id, order.captain_id, 'dispute',
          String(body.reason || 'طلب مراجعة دعم لإتمام التسليم بدون كود').slice(0, 2000), 'open',
          new Date(Date.now() + COMPLAINT_SLA_HOURS * 3600000).toISOString(), nowIso(), nowIso());
        await ctx.createTrustIncidentFromComplaint(await ctx.db.one('SELECT * FROM complaints WHERE id=?', complaintId));
        await ctx.audit(user.id, 'order', orderId, 'delivery_code_support_exception', { complaintId });
        await ctx.notify(order.captain_id, 'مراجعة دعم على التسليم', 'توقف كود التأكيد مؤقتًا لمراجعة الدعم.', orderId);
        return json(request, 200, { order: await ctx.orderView(await ctx.getOrder(orderId), user), complaintId, supportReview: true });
      }
      let row = await ctx.expireDeliveryCode(await ctx.latestDeliveryCode(orderId));
      if (row?.status === 'locked') {
        const error = httpError(423, 'الكود اتقفل بعد محاولات كتير. اطلب مراجعة الدعم من الطلب.');
        error.code = 'delivery_code_locked'; throw error;
      }
      if (requested === 'display' && row?.status === 'active') {
        const existing = await ctx.decryptDeliveryCode(row.code_ciphertext);
        if (existing) {
          await ctx.audit(user.id, 'order', orderId, 'delivery_code_displayed', { renewed: false });
          return json(request, 200, { order: await ctx.orderView(order, user), deliveryCode: existing,
            deliveryConfirmation: { ...(await ctx.deliveryConfirmationView(order, user)), expiresAt: row.expires_at } });
        }
      }
      const created = await ctx.createDeliveryCode(order, user.id, requested === 'renew' ? 'owner_renewal' : 'owner_display');
      await ctx.audit(user.id, 'order', orderId, 'delivery_code_displayed', { renewed: true });
      return json(request, 200, { order: await ctx.orderView(order, user), deliveryCode: created.code,
        deliveryConfirmation: { ...(await ctx.deliveryConfirmationView(order, user)), expiresAt: created.row.expires_at } });
    }

    if (method === 'POST' && action === 'delivery-code-verify') {
      ctx.requireRole(['captain']);
      await rateLimit(ctx, request, 'delivery-code-verify', `${user.id}:${orderId}`);
      const submitted = String(body.code || '').trim();
      if (!/^\d{4}$/.test(submitted)) throw httpError(422, 'اكتب كود التأكيد المكوّن من 4 أرقام');
      const order = await ctx.getOrder(orderId);
      if (order.captain_id !== user.id) throw httpError(403, 'هذا الطلب ليس مسندًا إليك');
      if (order.status === 'completed') { const repaired = await ctx.completeOrderWithDeliveryCode(order, user.id); return json(request, 200, { order: await ctx.orderView(repaired, user), alreadyCompleted: true, duplicatePrevented: true }); }
      ctx.requireDeliveryCodeSecret();
      const rideCustomer = await ctx.db.one('SELECT * FROM users WHERE id=?', order.customer_id);
      if (ctx.isProhibitedMotorcycleRide(order, rideCustomer, user)) {
        await ctx.recordSafetyViolation(user, order, 'prohibited_motorcycle_completion_attempt');
        await ctx.freezeDeliveryCode(orderId, user.id, 'waslny_safety');
        await ctx.db.run("UPDATE orders SET pre_dispute_status=?, status='disputed', updated_at=? WHERE id=?", order.status, nowIso(), orderId);
        throw httpError(403, WASLNY_SAFETY_REASON);
      }
      if (order.status === 'disputed' || order.status === 'cancelled') {
        const error = httpError(409, 'الكود متوقف لأن الطلب في نزاع أو ملغي'); error.code = 'delivery_code_frozen'; throw error;
      }
      if (order.status !== 'delivered') throw httpError(409, 'الكود يتأكد بعد الوصول فقط');
      const row = await ctx.expireDeliveryCode(await ctx.latestDeliveryCode(orderId));
      if (!row || ['expired', 'superseded', 'consumed'].includes(row.status)) {
        const error = httpError(410, 'الكود انتهى أو اتبدل. اطلب من العميل يعرض كودًا جديدًا.'); error.code = 'delivery_code_expired'; throw error;
      }
      if (row.status === 'locked') {
        const error = httpError(423, 'الكود اتقفل ومراجعة الدعم مطلوبة.'); error.code = 'delivery_code_locked'; throw error;
      }
      if (row.status !== 'active') {
        const error = httpError(409, 'الكود متوقف مؤقتًا.'); error.code = 'delivery_code_frozen'; throw error;
      }
      const actual = hexToBytes(await ctx.deliveryCodeHash(orderId, row.code_salt, submitted, row.hash_algo));
      const expected = hexToBytes(row.code_hash);
      let diff = actual.length === expected.length ? 0 : 1;
      for (let i = 0; i < Math.min(actual.length, expected.length); i++) diff |= actual[i] ^ expected[i];
      if (diff !== 0) {
        const attempts = row.attempts + 1;
        const locked = attempts >= row.max_attempts;
        const changed = await ctx.db.run(
          `UPDATE delivery_confirmation_codes SET attempts=?, status=?, locked_at=?, updated_at=?
           WHERE id=? AND status='active' AND attempts=?`,
          attempts, locked ? 'locked' : 'active', locked ? nowIso() : null, nowIso(), row.id, row.attempts);
        if (!changesOf(changed)) throw httpError(409, 'الكود اتغير، اطلب الكود الحالي من العميل');
        await ctx.audit(user.id, 'order', orderId, locked ? 'delivery_code_locked' : 'delivery_code_rejected',
          { attempts, attemptsRemaining: Math.max(0, row.max_attempts - attempts) });
        if (locked) await ctx.notify(order.customer_id, 'كود التأكيد اتقفل', 'اطلب مراجعة الدعم من الطلب لإتمام التسليم.', orderId);
        const error = httpError(locked ? 423 : 422,
          locked ? 'الكود اتقفل بعد 5 محاولات. مراجعة الدعم مطلوبة.' : `الكود غير صحيح. باقي ${Math.max(0, row.max_attempts - attempts)} محاولة.`);
        error.code = locked ? 'delivery_code_locked' : 'delivery_code_invalid';
        error.attemptsRemaining = Math.max(0, row.max_attempts - attempts);
        error.deliveryConfirmation = { required: true, status: locked ? 'locked' : 'active', attemptsRemaining: error.attemptsRemaining, locked, supportReview: locked };
        throw error;
      }
      const updated = await ctx.completeOrderWithDeliveryCode(order, user.id, row.id);
      return json(request, 200, { order: await ctx.orderView(updated, user) });
    }

    if (method === 'POST' && action === 'cancel') {
      ctx.requireRole(SWITCHABLE_ROLES);
      const order = await ctx.getOrder(orderId);
      if (user.role !== 'admin' && order.customer_id !== user.id && order.captain_id !== user.id) {
        throw httpError(403, 'لا يمكنك إلغاء هذا الطلب');
      }
      if (['completed', 'cancelled', 'purchased_or_received', 'en_route_customer', 'delivered'].includes(order.status)) {
        throw httpError(409, 'لا يمكن الإلغاء في هذه المرحلة؛ افتح نزاعًا عند الحاجة');
      }
      const stamp = nowIso();
      const changed = await ctx.db.run(
        `UPDATE orders SET status='cancelled', cancelled_by=?, updated_at=?
         WHERE id=? AND status=?`, user.id, stamp, orderId, order.status,
      );
      if (!changesOf(changed)) throw httpError(409, 'لا يمكن الإلغاء في هذه المرحلة؛ افتح نزاعًا عند الحاجة');
      await ctx.db.run(
        "UPDATE offers SET status='rejected', updated_at=? WHERE order_id=? AND status='pending'",
        stamp, orderId,
      );
      await ctx.freezeDeliveryCode(orderId, user.id, 'order_cancelled');
      await ctx.audit(user.id, 'order', orderId, 'cancelled', { reason: body.reason || null });
      return json(request, 200, { order: await ctx.orderView(await ctx.getOrder(orderId), user) });
    }

    if (method === 'POST' && action === 'dispute') {
      ctx.requireRole(['customer', 'captain']);
      const order = await ctx.getOrder(orderId);
      if (order.customer_id !== user.id && order.captain_id !== user.id) {
        throw httpError(403, 'لست طرفًا في هذا الطلب');
      }
      await rateLimit(ctx, request, 'complaint', `${user.id}:${orderId}`);
      if (['completed','cancelled','disputed'].includes(order.status)) throw httpError(409, 'لا يمكن فتح نزاع على طلب منتهي أو متنازع عليه بالفعل');
      await ctx.db.run('UPDATE orders SET pre_dispute_status=? WHERE id=?', order.status, orderId);
      const updated = await ctx.setOrderStatus(order, 'disputed', user.id, { reason: body.reason || null });
      await ctx.freezeDeliveryCode(orderId, user.id, 'order_disputed');
      const complaintId = newId('cmp');
      const againstId = user.id === order.customer_id ? order.captain_id : order.customer_id;
      const category = TRUST_INCIDENT_TYPES.includes(body.category) ? body.category : 'dispute';
      await ctx.db.run(
        'INSERT INTO complaints(id,order_id,reporter_id,against_id,category,details,status,sla_due_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
        complaintId, orderId, user.id, againstId,
        category, String(body.reason || 'نزاع على الطلب'), 'open', new Date(Date.now()+COMPLAINT_SLA_HOURS*3600000).toISOString(), nowIso(), nowIso(),
      );
      const incident = againstId ? await ctx.createTrustIncidentFromComplaint(await ctx.db.one('SELECT * FROM complaints WHERE id=?', complaintId)) : null;
      return json(request, 200, { order: await ctx.orderView(updated, user), complaintId, trustIncidentId: incident?.id || null });
    }

    if (method === 'POST' && action === 'rating') {
      ctx.requireRole(['customer', 'captain']);
      const order = await ctx.getOrder(orderId);
      if (order.status !== 'completed') throw httpError(409, 'التقييم بعد اكتمال الطلب فقط');
      if (order.customer_id !== user.id && order.captain_id !== user.id) {
        throw httpError(403, 'لست طرفًا في هذا الطلب');
      }
      const stars = Number(body.stars);
      if (!Number.isInteger(stars) || stars < 1 || stars > 5) {
        throw httpError(422, 'التقييم من 1 إلى 5 نجوم');
      }
      const rateeId = user.id === order.customer_id ? order.captain_id : order.customer_id;
      try {
        await ctx.db.run(
          'INSERT INTO ratings VALUES(?,?,?,?,?,?,?,?)',
          newId('rat'), orderId, user.id, rateeId, stars,
          JSON.stringify(Array.isArray(body.tags) ? body.tags.slice(0, 8) : []),
          body.comment || null, nowIso(),
        );
      } catch {
        throw httpError(409, 'قيّمت هذا الطلب بالفعل');
      }
      await ctx.audit(user.id, 'rating', orderId, 'created', { rateeId, stars });
      return json(request, 201, { ok: true });
    }

    if (method === 'POST' && action === 'complaint') {
      ctx.requireRole(['customer', 'captain']);
      const order = await ctx.getOrder(orderId);
      if (order.customer_id !== user.id && order.captain_id !== user.id) {
        throw httpError(403, 'لست طرفًا في هذا الطلب');
      }
      await rateLimit(ctx, request, 'complaint', `${user.id}:${orderId}`);
      const category = String(body.category || 'general');
      if (![...TRUST_INCIDENT_TYPES, 'general', 'dispute', 'price', 'behavior'].includes(category)) throw httpError(422, 'نوع الشكوى غير صحيح');
      const details = String(body.details || '').trim();
      if (details.length < 3 || details.length > 2000) throw httpError(422, 'اكتب تفاصيل الشكوى من 3 إلى 2000 حرف');
      const complaintId = newId('cmp');
      const againstId = user.id === order.customer_id ? order.captain_id : order.customer_id;
      await ctx.db.run(
        'INSERT INTO complaints(id,order_id,reporter_id,against_id,category,details,status,sla_due_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
        complaintId, orderId, user.id, againstId, category, details,
        'open', new Date(Date.now()+COMPLAINT_SLA_HOURS*3600000).toISOString(), nowIso(), nowIso(),
      );
      const incident = againstId ? await ctx.createTrustIncidentFromComplaint(await ctx.db.one('SELECT * FROM complaints WHERE id=?', complaintId)) : null;
      await ctx.audit(user.id, 'complaint', complaintId, 'created', { orderId, category, trustIncidentId: incident?.id || null });
      return json(request, 201, { complaintId, trustIncidentId: incident?.id || null, message: 'وصلت الشكوى. لا تؤثر في الثقة إلا إذا ثبتت بعد مراجعة الإدارة.' });
    }
  }

  if (method === 'GET' && pathname === '/api/captain/points') {
    ctx.requireRole(['captain']);
    await ctx.expirePointPurchases();
    return json(request, 200, {
      points: await ctx.pointState(user.id),
      purchases: (await ctx.db.all(
        'SELECT * FROM point_purchases WHERE captain_id=? ORDER BY created_at DESC', user.id,
      )).map((row) => ctx.purchaseView(row)),
      ledger: await ctx.db.all(
        'SELECT * FROM ledger WHERE user_id=? ORDER BY created_at DESC LIMIT 100', user.id,
      ),
    });
  }
  if (method === 'POST' && pathname === '/api/captain/points/purchase') {
    ctx.requireRole(['captain']);
    await rateLimit(ctx, request, 'point-purchase', user.id);
    const points = Number(body.points || 1);
    if (!Number.isInteger(points) || points < 1 || points > 100) {
      throw httpError(422, 'عدد النقاط من 1 إلى 100');
    }
    const amount = points * EXTRA_NEGOTIATION_PRICE;
    const idempotencyKey = String(request.headers.get('Idempotency-Key') || body.idempotencyKey || '').trim();
    if (!/^[A-Za-z0-9._:-]{8,160}$/.test(idempotencyKey)) {
      throw httpError(422, 'مفتاح عدم التكرار مطلوب لشراء النقاط', 'idempotency_key_required');
    }
    const paymentReference = ctx.cleanPurchaseReference(body.paymentReference || body.transferReference);
    if (paymentReference && !ctx.validPurchaseReference(paymentReference)) {
      throw httpError(422, 'مرجع التحويل غير صحيح', 'transfer_reference_invalid');
    }
    const existing = await ctx.db.one('SELECT * FROM point_purchases WHERE idempotency_key=?', idempotencyKey);
    if (existing) {
      if (existing.captain_id !== user.id || existing.points !== points
        || (paymentReference && ctx.cleanPurchaseReference(existing.payment_reference) !== paymentReference)) {
        throw httpError(409, 'مفتاح عدم التكرار مستخدم لطلب مختلف', 'idempotency_key_conflict');
      }
      await ctx.expirePointPurchases(existing.id);
      return json(request, 200, {
        purchase: ctx.purchaseView(await ctx.db.one('SELECT * FROM point_purchases WHERE id=?', existing.id)),
        duplicatePrevented: true, message: 'طلب الشراء مسجل بالفعل.',
      });
    }
    const purchaseId = newId('pay');
    const stamp = nowIso();
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const payment = ctx.providers.payment;
    const providerStatus = payment.configured ? 'pending_provider' : 'pending_manual_review';
    try {
      await ctx.db.batch([
        [`INSERT INTO point_purchases
          (id,captain_id,points,amount,status,payment_reference,provider,provider_status,currency,idempotency_key,expires_at,created_at,updated_at)
         VALUES(?,?,?,?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?)`,
          [purchaseId, user.id, points, amount, paymentReference || null,
            payment.provider, providerStatus, payment.currency, idempotencyKey, expiresAt, stamp, stamp]],
        ['INSERT INTO audit_log VALUES(?,?,?,?,?,?,?)',
          [newId('aud'), user.id, 'point_purchase', purchaseId, 'created_pending_payment',
            JSON.stringify({ points, amount, provider: payment.provider, providerStatus, expiresAt }), stamp]],
      ]);
    } catch (error) {
      const duplicate = await ctx.db.one('SELECT * FROM point_purchases WHERE idempotency_key=?', idempotencyKey);
      if (duplicate && duplicate.captain_id === user.id && duplicate.points === points) {
        return json(request, 200, { purchase: ctx.purchaseView(duplicate), duplicatePrevented: true, message: 'طلب الشراء مسجل بالفعل.' });
      }
      if (duplicate) throw httpError(409, 'مفتاح عدم التكرار مستخدم لطلب مختلف', 'idempotency_key_conflict');
      throw error;
    }
    return json(request, 201, {
      purchase: ctx.purchaseView(await ctx.db.one('SELECT * FROM point_purchases WHERE id=?', purchaseId)),
      message: payment.configured ? 'تم إنشاء طلب الشراء بانتظار تأكيد بوابة الدفع.'
        : 'تم تسجيل طلب شراء النقاط. ستُضاف النقاط بعد تأكيد الدفع أو مراجعة الإدارة.',
    });
  }

  if (method === 'GET' && pathname === '/api/rankings/captains') {
    const rows = await ctx.db.all("SELECT * FROM users WHERE status='active' AND (role='captain' OR (multi_role_enabled=1 AND (granted_roles LIKE '%\"captain\"%' AND (CASE WHEN granted_role_expiries IS NULL OR NOT json_valid(granted_role_expiries) THEN 1 WHEN json_extract(granted_role_expiries,'$.captain') IS NULL THEN 1 WHEN json_extract(granted_role_expiries,'$.captain') > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1)))");
    const captains = (await Promise.all(rows.map((row) => ctx.publicUser(row, { roleOverride: 'captain' }))))
      .map(({ gender, needsGender, orderSuspension, verificationNote, verificationDocumentReference, verificationReviewedAt, phoneVerified, phoneVerificationStatus, phoneVerifiedAt, consent, captainDocumentUploadsEnabled, email, phone, referralCode, feeExemptOrders, fareCreditBalance, baseRole, activeRole, multiRoleEnabled, grantedRoles, grantedRoleExpiries, ...captain }) => captain).filter((captain) => captain.rankingEligible)
      .sort((a, b) => b.rankingScore - a.rankingScore)
      .slice(0, 100);
    return json(request, 200, { captains, minimumCompletedOrders: RANKING_MIN_COMPLETED, minimumEffectiveCompletedOrders: RANKING_MIN_COMPLETED }, { 'Cache-Control': 'private, max-age=30, stale-while-revalidate=120' });
  }
  if (method === 'GET' && pathname === '/api/rankings/customers') {
    const rows = await ctx.db.all("SELECT * FROM users WHERE role='customer' AND status='active'");
    const customers = (await Promise.all(rows.map((row) => ctx.publicUser(row, { roleOverride: 'customer' }))))
      .map(({ gender, needsGender, orderSuspension, verificationNote, verificationDocumentReference, verificationReviewedAt, phoneVerified, phoneVerificationStatus, phoneVerifiedAt, consent, captainDocumentUploadsEnabled, email, phone, referralCode, feeExemptOrders, fareCreditBalance, baseRole, activeRole, multiRoleEnabled, grantedRoles, grantedRoleExpiries, ...customer }) => customer).filter((customer) => customer.stats.customerCompletedOrders >= TRUST_NEW_COMPLETED && customer.trust.score !== null)
      .sort((a, b) => b.rankingScore - a.rankingScore)
      .slice(0, 100);
    return json(request, 200, { customers, minimumCompletedOrders: TRUST_NEW_COMPLETED });
  }
  if (method === 'GET' && pathname === '/api/places/search') {
    ctx.requireRole(SWITCHABLE_ROLES);
    await rateLimit(ctx, request, 'places', user.id);
    const q = String(url.searchParams.get('q') || '').trim();
    if (q.length < 2 || q.length > 120) throw httpError(422, 'اكتب اسم المكان');
    const bias = validatePin({ biasLat: url.searchParams.get('lat'), biasLng: url.searchParams.get('lng'), biasPinConfirmed: true }, 'bias', 'موقع البحث', []);
    const cacheKey = `search:${q.toLocaleLowerCase('ar-EG')}:${bias.lat === null ? 'eg' : `${bias.lat.toFixed(2)},${bias.lng.toFixed(2)}`}`;
    const cachedSearch = await ctx.nominatimCacheGet(cacheKey);
    if (cachedSearch) return json(request, 200, { ...ctx.withSearchDistances(cachedSearch, bias), cached: true });
    if (!(await ctx.claimNominatimGate())) return json(request, 200, { places: [], fallback: 'manual', fallbackReason: 'rate_limited', attribution: '© OpenStreetMap contributors' });
    const params = new URLSearchParams({ format: 'jsonv2', limit: '6', 'accept-language': 'ar', countrycodes: 'eg', q });
    if (bias.lat !== null) params.set('viewbox', `${bias.lng - 0.35},${bias.lat + 0.35},${bias.lng + 0.35},${bias.lat - 0.35}`);
    const response = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
      headers: { 'User-Agent': 'CaptainIngobia/0.1 (https://ingobia.pages.dev)' },
      signal: AbortSignal.timeout(6000),
    }).catch(() => null);
    if (!response || !response.ok) return json(request, 200, { places: [], fallback: 'manual', fallbackReason: 'place_search_unavailable' });
    const seen = new Set();
    const places = (await response.json()).map((place) => ({
      name: place.display_name, shortName: String(place.display_name || '').split(',')[0].trim(),
      lat: Number(place.lat), lng: Number(place.lon), provider: 'OpenStreetMap',
    })).filter((place) => {
      const key = `${place.name}|${place.lat}|${place.lng}`;
      if (!place.name || !Number.isFinite(place.lat) || !Number.isFinite(place.lng) || seen.has(key)) return false;
      seen.add(key); return true;
    });
    const payload = { places, attribution: '© OpenStreetMap contributors', fallback: places.length ? null : 'manual' };
    await ctx.nominatimCacheSet(cacheKey, payload);
    return json(request, 200, ctx.withSearchDistances(payload, bias));
  }

  if (method === 'GET' && pathname === '/api/places/reverse') {
    ctx.requireRole(SWITCHABLE_ROLES);
    await rateLimit(ctx, request, 'places-reverse', user.id);
    const lat = Number(url.searchParams.get('lat')); const lng = Number(url.searchParams.get('lng'));
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) throw httpError(422, 'إحداثيات الموقع غير صحيحة');
    const cacheKey = await ctx.reverseCacheKey(user.id, lat, lng);
    const cached = await ctx.nominatimCacheGet(cacheKey);
    // The stored value holds no coordinates; echo this request's own.
    if (cached) return json(request, 200, { address: cached.address || null, lat, lng,
      provider: cached.provider || 'OpenStreetMap', cached: true, attribution: '© OpenStreetMap contributors' });
    if (!(await ctx.claimNominatimGate())) {
      return json(request, 200, { address: null, fallback: 'manual', fallbackReason: 'rate_limited', attribution: '© OpenStreetMap contributors' });
    }
    const params = new URLSearchParams({ format: 'jsonv2', lat: String(lat), lon: String(lng), 'accept-language': 'ar', zoom: '18' });
    const response = await fetch(`https://nominatim.openstreetmap.org/reverse?${params}`, {
      headers: { 'User-Agent': 'CaptainIngobia/0.1 (https://ingobia.pages.dev)' },
      signal: AbortSignal.timeout(6000),
    }).catch(() => null);
    if (!response || !response.ok) return json(request, 200, { address: null, fallback: 'manual', fallbackReason: 'reverse_unavailable', attribution: '© OpenStreetMap contributors' });
    const data = await response.json().catch(() => ({}));
    const payload = { address: data.display_name || null, lat, lng, provider: 'OpenStreetMap' };
    // Cache the address only: precise coordinates are never persisted.
    if (payload.address) await ctx.nominatimCacheSet(cacheKey, { address: payload.address, provider: payload.provider });
    return json(request, 200, { ...payload, attribution: '© OpenStreetMap contributors', fallback: payload.address ? null : 'manual' });
  }
  if (method === 'POST' && pathname === '/api/auth/refresh') {
    await rateLimit(ctx, request, 'refresh');
    if (String(request.headers.get('sec-fetch-site') || '') === 'cross-site') {
      throw httpError(403, 'مصدر الطلب غير مسموح', 'origin_not_allowed');
    }
    // Browsers refresh from the HttpOnly cookie only (Node parity).
    const presented = String((nativeTokenClient(request) ? body.refreshToken : null) || refreshCookieValue(request) || '');
    if (!presented) throw httpError(401, 'انتهت الجلسة، سجّل الدخول مرة أخرى', 'session_expired');
    const hash = await sha256Hex(presented);
    const session = await ctx.db.one('SELECT * FROM sessions WHERE refresh_hash=?', hash);
    if (!session) {
      const reused = await ctx.db.one('SELECT * FROM sessions WHERE prev_refresh_hash=?', hash);
      if (reused) {
        if (Date.now() - Date.parse(reused.last_seen_at || reused.created_at) <= REFRESH_REUSE_GRACE_MS) {
          throw httpError(409, 'جاري تحديث الجلسة، حاول مرة أخرى', 'session_rotation_conflict');
        }
        // Theft signal: revoke only this device session, never all sessions.
        await ctx.db.run('DELETE FROM sessions WHERE token_hash=?', reused.token_hash);
        await ctx.audit(reused.user_id, 'user', reused.user_id, 'refresh_reuse_detected', { session: reused.token_hash.slice(0, 16) });
      }
      throw httpError(401, 'انتهت الجلسة، سجّل الدخول مرة أخرى', 'session_revoked');
    }
    if (Date.parse(session.refresh_expires_at || session.created_at) <= Date.now()
      || Date.parse(session.created_at) + SESSION_ABSOLUTE_MS <= Date.now()
      || Date.now() - Date.parse(session.last_seen_at || session.created_at) > SESSION_IDLE_MS) {
      await ctx.db.run('DELETE FROM sessions WHERE token_hash=?', session.token_hash);
      throw httpError(401, 'انتهت الجلسة، سجّل الدخول مرة أخرى', 'session_expired');
    }
    let account = await ctx.db.one('SELECT * FROM users WHERE id=?', session.user_id);
    if (account?.status === 'suspended' && account.ban_until && Date.parse(account.ban_until) <= Date.now() && !account.closed_at) {
      await ctx.db.run("UPDATE users SET status='active', ban_until=NULL, ban_reason=NULL WHERE id=?", account.id);
      account = await ctx.db.one('SELECT * FROM users WHERE id=?', session.user_id);
    }
    if (!account || account.status !== 'active' || account.deleted_at || account.closed_at) {
      await ctx.db.run('DELETE FROM sessions WHERE token_hash=?', session.token_hash);
      throw httpError(403, 'الحساب موقوف أو مغلق', 'account_banned');
    }
    account = await ctx.pruneExpiredRoleGrants(account);
    const authed = withEffectiveRole(account, session.active_role);
    const issued = await ctx.rotateSession(authed, session);
    return json(request, 200,
      authPayload(request, await ctx.publicUser(authed), issued.token, issued.refreshToken,
        authed.role === 'captain' ? await ctx.pointState(authed.id) : null),
      { 'Set-Cookie': [sessionCookie(request, issued.token), refreshCookie(request, issued.refreshToken)] });
  }
  if (pathname === '/api/me/sessions' && method === 'GET') {
    ctx.requireRole(SWITCHABLE_ROLES);
    const currentHash = await sha256Hex(sessionToken(request) || '');
    const rows = await ctx.db.all('SELECT * FROM sessions WHERE user_id=? ORDER BY last_seen_at DESC', user.id);
    return json(request, 200, { sessions: rows.map((s) => ({ id: s.token_hash.slice(0, 16),
      deviceLabel: s.device_label || 'جهاز', activeRole: s.active_role, createdAt: s.created_at,
      lastSeenAt: s.last_seen_at, expiresAt: s.expires_at, refreshExpiresAt: s.refresh_expires_at,
      current: s.token_hash === currentHash })) });
  }
  if (pathname === '/api/me/sessions/revoke-others' && method === 'POST') {
    ctx.requireRole(SWITCHABLE_ROLES);
    const currentHash = await sha256Hex(sessionToken(request) || '');
    const changed = await ctx.db.run('DELETE FROM sessions WHERE user_id=? AND token_hash<>?', user.id, currentHash);
    await ctx.audit(user.id, 'user', user.id, 'sessions_revoked_others', { count: changesOf(changed) });
    return json(request, 200, { ok: true, revoked: changesOf(changed) });
  }
  const ownSession = pathname.match(/^\/api\/me\/sessions\/([a-f0-9]{16})$/);
  if (ownSession && method === 'DELETE') {
    ctx.requireRole(SWITCHABLE_ROLES);
    const rows = await ctx.db.all('SELECT * FROM sessions WHERE user_id=?', user.id);
    const target = rows.find((s) => s.token_hash.startsWith(ownSession[1]));
    if (!target) throw httpError(404, 'الجلسة غير موجودة');
    await ctx.db.run('DELETE FROM sessions WHERE token_hash=?', target.token_hash);
    await ctx.audit(user.id, 'user', user.id, 'session_revoked', { session: ownSession[1] });
    return json(request, 200, { ok: true });
  }
  if (method === 'POST' && pathname === '/api/support/appeal') {
    await rateLimit(ctx, request, 'support-chat', String(body.identifier || '').slice(0, 80));
    const identifier = String(body.identifier || '').trim();
    const text = supportText(body.body || body.message, { min: 5 });
    if (!identifier) throw httpError(422, 'اكتب بريدك أو رقمك وسبب الاعتراض');
    const target = await ctx.db.one('SELECT * FROM users WHERE email=? OR phone=?', identifier.toLowerCase(), identifier.replace(/[\s-]/g, ''));
    if (target && ['suspended','closed'].includes(target.status)) {
      const threadId = newId('sup'); const stamp = nowIso();
      const mgrs = await ctx.db.all("SELECT id FROM users WHERE status='active' AND (role IN ('admin','support') OR (multi_role_enabled=1 AND (granted_roles LIKE '%\"support\"%' AND (CASE WHEN granted_role_expiries IS NULL OR NOT json_valid(granted_role_expiries) THEN 1 WHEN json_extract(granted_role_expiries,'$.support') IS NULL THEN 1 WHEN json_extract(granted_role_expiries,'$.support') > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1))) LIMIT 50");
      const statements = [
        [`INSERT INTO support_threads(id,user_id,subject,category,status,sla_due_at,last_message_at,staff_unread,created_at,updated_at)
          VALUES(?,?,'اعتراض على إيقاف الحساب','appeal','open',?,?,?,?,?)`, [threadId, target.id,
          new Date(Date.now() + 24 * 3600 * 1000).toISOString(), stamp, 1, stamp, stamp]],
        ['INSERT INTO support_messages VALUES(?,?,?,?,?,?,?)', [newId('msg'), threadId, target.id, baseRole(target), text, 0, stamp]],
        ctx.auditStatement(target.id, 'support_thread', threadId, 'ban_appeal_created', { banUntil: target.ban_until || null }),
      ];
      for (const mgr of mgrs) statements.push(...await ctx.notifyStatements(mgr.id, 'محادثة دعم جديدة', SUPPORT_NOTIFY_BODY));
      await ctx.db.batch(statements);
    }
    return json(request, 200, { ok: true, message: 'لو الحساب موقوف، الاعتراض وصل لفريق الدعم للمراجعة.' });
  }
  if (pathname === '/api/support/threads' && method === 'GET') {
    ctx.requireRole(SWITCHABLE_ROLES);
    const staff = PRIVILEGED_ROLES.includes(user.role) && await ctx.hasCap('support.view');
    const { limit } = pageParams(url, { arity: null });
    // Stable snapshot keyset (Node parity): cursor carries the first
    // page's snapshot instant; later pages only see threads created/
    // updated at or before it. Legacy 3-part cursors still accepted.
    let cursor = null;
    const rawCursor = url.searchParams.get('cursor');
    if (rawCursor) {
      try { cursor = decodeCursor(rawCursor, 4); } catch { cursor = [...decodeCursor(rawCursor, 3), nowIso()]; }
      if (![0, 1, 2].includes(cursor[0]) || !Number.isFinite(Date.parse(cursor[1]))
        || !String(cursor[2] || '') || !Number.isFinite(Date.parse(cursor[3]))) {
        throw httpError(422, 'مؤشر الصفحة غير صحيح', 'invalid_cursor');
      }
    }
    const snapshotAt = cursor ? cursor[3] : nowIso();
    const prioritySql = `CASE t.status WHEN 'open' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END`;
    // Ordinary support: three indexed branches + UNION instead of an
    // index-defeating OR (assigned / user / priority indexes).
    const accessBranches = staff && user.role === 'support'
      ? [['t.assigned_to IS NULL', []], ['t.assigned_to=?', [user.id]], ['t.user_id=?', [user.id]]]
      : !staff ? [['t.user_id=?', [user.id]]] : [['1=1', []]];
    const branchParams = [];
    const branches = accessBranches.map(([access, accessParams]) => {
      const where = [access, 't.created_at<=?', 't.updated_at<=?'];
      branchParams.push(...accessParams, snapshotAt, snapshotAt);
      if (cursor) {
        where.push(`((${prioritySql})>? OR ((${prioritySql})=? AND (t.updated_at<? OR (t.updated_at=? AND t.id<?))))`);
        branchParams.push(cursor[0], cursor[0], cursor[1], cursor[1], cursor[2]);
      }
      branchParams.push(limit + 1);
      return `SELECT * FROM (SELECT t.*, ${prioritySql} AS _priority FROM support_threads t
        WHERE ${where.join(' AND ')} ORDER BY _priority ASC, t.updated_at DESC, t.id DESC LIMIT ?)`;
    });
    const rows = await ctx.db.all(`SELECT page.*,
        owner.id AS owner_id, owner.name AS owner_name, owner.role AS owner_role,
        owner.status AS owner_status, owner.verification_status AS owner_verification_status,
        assignee.id AS assignee_id, assignee.name AS assignee_name, assignee.role AS assignee_role,
        (SELECT m.body FROM support_messages m WHERE m.thread_id=page.id AND m.is_internal=0
          ORDER BY m.created_at DESC, m.id DESC LIMIT 1) AS last_message_preview,
        (SELECT m.created_at FROM support_messages m WHERE m.thread_id=page.id AND m.is_internal=0
          ORDER BY m.created_at DESC, m.id DESC LIMIT 1) AS last_message_preview_at,
        (SELECT m.sender_role FROM support_messages m WHERE m.thread_id=page.id AND m.is_internal=0
          ORDER BY m.created_at DESC, m.id DESC LIMIT 1) AS last_message_preview_role
      FROM (SELECT * FROM (${branches.join(' UNION ')})
        ORDER BY _priority ASC, updated_at DESC, id DESC LIMIT ?) page
      LEFT JOIN users owner ON owner.id=page.user_id
      LEFT JOIN users assignee ON assignee.id=page.assigned_to
      ORDER BY page._priority ASC, page.updated_at DESC, page.id DESC`, ...branchParams, limit + 1);
    const { page, pagination } = pageSlice(rows, limit, (t) => [t._priority, t.updated_at, t.id, snapshotAt]);
    return json(request, 200, { threads: await Promise.all(page.map((t) => ctx.supportThreadView(t, user))),
      pagination, nextCursor: pagination.nextCursor, hasMore: pagination.hasMore,
      cannedReplies: staff ? ['أهلًا بيك، بنراجع طلبك دلوقتي.', 'محتاجين توضيح أكتر عشان نقدر نساعدك.', 'تم حل المشكلة، لو احتجت حاجة تانية احنا موجودين.'] : [] });
  }
  if (pathname === '/api/support/threads' && method === 'POST') {
    ctx.requireRole(SWITCHABLE_ROLES);
    await rateLimit(ctx, request, 'support-chat', user.id);
    const subject = String(body.subject || '').trim();
    if (subject.length > SUPPORT_SUBJECT_MAX) throw httpError(422, `العنوان أطول من الحد المسموح (${SUPPORT_SUBJECT_MAX} حرف)`, 'support_subject_too_long');
    const text = supportText(body.body || body.message, { min: 2 });
    if (subject.length < 3) throw httpError(422, 'اكتب عنوانًا ورسالتك لخدمة العملاء');
    let ownerId = user.id; let proactive = false;
    if (body.userId && body.userId !== user.id) {
      await ctx.requireCap('support.contact');
      if (!(await ctx.db.one('SELECT id FROM users WHERE id=?', body.userId))) throw httpError(404, 'المستخدم غير موجود');
      ownerId = body.userId; proactive = true;
    }
    const orderId = body.orderId || null;
    if (orderId) { const o = await ctx.getOrder(orderId); if (![o.customer_id, o.captain_id].includes(ownerId)) throw httpError(403, 'الطلب ده مش مرتبط بصاحب المحادثة'); }
    const threadId = newId('sup'); const stamp = nowIso();
    const statements = [
      [`INSERT INTO support_threads(id,user_id,order_id,subject,category,status,assigned_to,sla_due_at,last_message_at,user_unread,staff_unread,created_at,updated_at)
        VALUES(?,?,?,?,?,'open',?,?,?,?,?,?,?)`, [threadId, ownerId, orderId, subject, String(body.category || 'general').slice(0, 40),
        proactive ? user.id : null, new Date(Date.now() + 24 * 3600 * 1000).toISOString(), stamp, proactive ? 1 : 0, proactive ? 0 : 1, stamp, stamp]],
      ['INSERT INTO support_messages VALUES(?,?,?,?,?,?,?)', [newId('msg'), threadId, user.id, user.role, text, 0, stamp]],
      ctx.auditStatement(user.id, 'support_thread', threadId, 'created', { orderId, proactive, ownerId }),
    ];
    if (proactive) {
      statements.push(...await ctx.notifyStatements(ownerId, 'رسالة من خدمة العملاء', SUPPORT_NOTIFY_BODY));
    } else {
      const staffRows = await ctx.db.all("SELECT id FROM users WHERE status='active' AND (role IN ('admin','support','developer') OR (multi_role_enabled=1 AND ((granted_roles LIKE '%\"support\"%' AND (CASE WHEN granted_role_expiries IS NULL OR NOT json_valid(granted_role_expiries) THEN 1 WHEN json_extract(granted_role_expiries,'$.support') IS NULL THEN 1 WHEN json_extract(granted_role_expiries,'$.support') > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1) OR (granted_roles LIKE '%\"admin\"%' AND (CASE WHEN granted_role_expiries IS NULL OR NOT json_valid(granted_role_expiries) THEN 1 WHEN json_extract(granted_role_expiries,'$.admin') IS NULL THEN 1 WHEN json_extract(granted_role_expiries,'$.admin') > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1) OR (granted_roles LIKE '%\"developer\"%' AND (CASE WHEN granted_role_expiries IS NULL OR NOT json_valid(granted_role_expiries) THEN 1 WHEN json_extract(granted_role_expiries,'$.developer') IS NULL THEN 1 WHEN json_extract(granted_role_expiries,'$.developer') > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1)))) LIMIT 50");
      for (const staffRow of staffRows) {
        if (staffRow.id !== user.id) statements.push(...await ctx.notifyStatements(staffRow.id, 'محادثة دعم جديدة', SUPPORT_NOTIFY_BODY));
      }
    }
    await ctx.db.batch(statements);
    return json(request, 201, { thread: await ctx.supportThreadView(await ctx.db.one('SELECT * FROM support_threads WHERE id=?', threadId), user) });
  }
  const supportThreadMatch = pathname.match(/^\/api\/support\/threads\/([^/]+)(?:\/(messages|claim|transfer|status|read))?$/);
  if (supportThreadMatch) {
    ctx.requireRole(SWITCHABLE_ROLES);
    const [, threadId, action] = supportThreadMatch;
    const thread = await ctx.db.one('SELECT * FROM support_threads WHERE id=?', threadId);
    if (!thread) throw httpError(404, 'المحادثة غير موجودة');
    const staff = PRIVILEGED_ROLES.includes(user.role) && await ctx.hasCap('support.view');
    if (!supportCanAccess(user, thread, staff)) throw httpError(403, 'المحادثة دي مش متاحة لحسابك', 'support_thread_forbidden');
    const asStaff = staff && thread.user_id !== user.id;
    if (!action && method === 'GET') {
      // Light polling (Node parity): ?after=<cursor> = only newer messages;
      // default = latest page oldest-first; ?before=<cursor> pages back.
      const msgLimit = pageParams(url, { limitParam: 'messagesLimit', defaultLimit: 100 }).limit;
      const after = decodeCursor(url.searchParams.get('after'), 2);
      const before = decodeCursor(url.searchParams.get('before'), 2);
      // Reading internal notes needs support.notes (Node parity);
      // support.view alone never exposes them, nor does owning it.
      const canViewInternalNotes = asStaff && await ctx.hasCap('support.notes');
      const visibleSql = canViewInternalNotes ? '' : ' AND is_internal=0';
      let rows; let hasOlder = false; let hasNewer = false;
      if (after) {
        rows = await ctx.db.all(`SELECT * FROM support_messages WHERE thread_id=?${visibleSql}
          AND (created_at>? OR (created_at=? AND id>?)) ORDER BY created_at ASC, id ASC LIMIT ?`,
          threadId, after[0], after[0], after[1], msgLimit + 1);
        hasNewer = rows.length > msgLimit;
        if (hasNewer) rows = rows.slice(0, msgLimit);
      } else {
        const beforeSql = before ? ' AND (created_at<? OR (created_at=? AND id<?))' : '';
        const beforeParams = before ? [before[0], before[0], before[1]] : [];
        rows = await ctx.db.all(`SELECT * FROM support_messages WHERE thread_id=?${visibleSql}${beforeSql}
          ORDER BY created_at DESC, id DESC LIMIT ?`, threadId, ...beforeParams, msgLimit + 1);
        hasOlder = rows.length > msgLimit;
        rows = rows.slice(0, msgLimit).reverse();
      }
      const messages = rows.map((m) => ({ id: m.id, mine: m.sender_id === user.id, senderRole: m.sender_role, body: m.body, internal: Boolean(m.is_internal), createdAt: m.created_at }));
      const order = thread.order_id ? await ctx.db.one('SELECT * FROM orders WHERE id=?', thread.order_id) : null;
      return json(request, 200, { thread: await ctx.supportThreadView(thread, user), messages,
        messagesPagination: { limit: msgLimit, hasOlder, hasNewer, canViewInternalNotes,
          olderCursor: hasOlder && rows.length ? encodeCursor([rows[0].created_at, rows[0].id]) : null,
          latestCursor: rows.length ? encodeCursor([rows[rows.length - 1].created_at, rows[rows.length - 1].id]) : (url.searchParams.get('after') || null) },
        order: order ? (asStaff ? ctx.supportOrderView(order) : await ctx.orderView(order, user)) : null,
        cannedReplies: asStaff ? ['أهلًا بيك، بنراجع طلبك دلوقتي.', 'محتاجين توضيح أكتر عشان نقدر نساعدك.', 'تم حل المشكلة، لو احتجت حاجة تانية احنا موجودين.'] : [] });
    }
    if (action === 'messages' && method === 'POST') {
      await rateLimit(ctx, request, 'support-chat', user.id);
      const text = supportText(body.body || body.message);
      const internal = Boolean(body.internal);
      if (internal && !(asStaff && await ctx.hasCap('support.notes'))) throw httpError(403, 'الملاحظات الداخلية لفريق الدعم فقط');
      // Closed: public replies never silently reopen; staff must reopen
      // explicitly via status. Internal notes stay allowed after close
      // for the audit trail and never reopen or notify the owner.
      if (!internal && thread.status === 'closed') throw httpError(409, 'المحادثة مغلقة، افتح محادثة جديدة أو اطلب إعادة فتحها', 'support_thread_closed');
      if (asStaff && !internal) await ctx.requireCap('support.reply');
      const stamp = nowIso();
      // Conditional insert re-checks assignment/status inside the same D1
      // batch, so a concurrent transfer/close cannot slip a message in.
      const guard = user.role === 'support' && asStaff
        ? 'EXISTS (SELECT 1 FROM support_threads WHERE id=? AND (assigned_to IS NULL OR assigned_to=?))'
        : 'EXISTS (SELECT 1 FROM support_threads WHERE id=?)';
      const guardParams = user.role === 'support' && asStaff ? [threadId, user.id] : [threadId];
      const messageId = newId('msg');
      const statements = [
        [`INSERT INTO support_messages SELECT ?,?,?,?,?,?,? WHERE ${guard}${internal ? '' : " AND EXISTS (SELECT 1 FROM support_threads WHERE id=? AND status<>'closed')"}`,
          [messageId, threadId, user.id, user.role, text, internal ? 1 : 0, stamp, ...guardParams, ...(internal ? [] : [threadId])]],
      ];
      if (asStaff && !internal) {
        statements.push([`UPDATE support_threads SET status='pending',
          first_response_at=COALESCE(first_response_at,?), assigned_to=COALESCE(assigned_to,?),
          user_unread=user_unread+1, last_message_at=?, updated_at=? WHERE id=? AND EXISTS (SELECT 1 FROM support_messages WHERE id=?)`,
          [stamp, user.id, stamp, stamp, threadId, messageId]]);
        if (thread.user_id !== user.id) statements.push(...await ctx.notifyStatements(thread.user_id, 'رد من خدمة العملاء', SUPPORT_NOTIFY_BODY, null, { sql: 'EXISTS (SELECT 1 FROM support_messages WHERE id=?)', params: [messageId] }));
      } else if (!asStaff) {
        statements.push([`UPDATE support_threads SET status='open', staff_unread=staff_unread+1, last_message_at=?, updated_at=?
          WHERE id=? AND EXISTS (SELECT 1 FROM support_messages WHERE id=?)`, [stamp, stamp, threadId, messageId]]);
        if (thread.assigned_to && thread.assigned_to !== user.id) statements.push(...await ctx.notifyStatements(thread.assigned_to, 'رسالة دعم جديدة', SUPPORT_NOTIFY_BODY, null, { sql: 'EXISTS (SELECT 1 FROM support_messages WHERE id=?)', params: [messageId] }));
      } else {
        statements.push([`UPDATE support_threads SET updated_at=? WHERE id=? AND EXISTS (SELECT 1 FROM support_messages WHERE id=?)`,
          [stamp, threadId, messageId]]);
      }
      statements.push([`INSERT INTO audit_log SELECT ?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM support_messages WHERE id=?)`,
        [newId('aud'), user.id, 'support_thread', threadId, internal ? 'internal_note' : 'message', JSON.stringify({}), stamp, messageId]]);
      const results = await ctx.db.batch(statements);
      if (!changesOf(results?.[0])) throw httpError(409, 'المحادثة اتغيرت، حدّث الصفحة وحاول تاني', 'support_thread_changed');
      return json(request, 201, { ok: true, thread: await ctx.supportThreadView(await ctx.db.one('SELECT * FROM support_threads WHERE id=?', threadId), user) });
    }
    if (action === 'read' && method === 'POST') {
      if (thread.user_id === user.id) await ctx.db.run('UPDATE support_threads SET user_unread=0 WHERE id=?', threadId);
      else if (asStaff) await ctx.db.run('UPDATE support_threads SET staff_unread=0 WHERE id=?', threadId);
      return json(request, 200, { ok: true });
    }
    if (['claim','transfer','status'].includes(action) && method === 'POST') {
      if (!asStaff) throw httpError(403, 'الإجراء ده لفريق الدعم');
      const stamp = nowIso();
      const barrier = user.role === 'support' ? ' AND (assigned_to IS NULL OR assigned_to=?)' : '';
      const barrierParams = user.role === 'support' ? [user.id] : [];
      let statements;
      if (action === 'claim') {
        await ctx.requireCap('support.assign');
        statements = [[`UPDATE support_threads SET assigned_to=?, assigned_at=?, status=CASE WHEN status='closed' THEN 'open' ELSE status END, updated_at=? WHERE id=?${barrier}`,
          [user.id, stamp, stamp, threadId, ...barrierParams]]];
      } else if (action === 'transfer') {
        await ctx.requireCap('support.assign');
        const assignee = await ctx.db.one("SELECT * FROM users WHERE id=? AND status='active'", String(body.assigneeId || ''));
        if (!assignee || !(PRIVILEGED_ROLES.includes(baseRole(assignee)) || grantedRoles(assignee).some((r) => PRIVILEGED_ROLES.includes(r)))) throw httpError(422, 'اختر عضو فريق صحيح');
        statements = [[`UPDATE support_threads SET assigned_to=?, assigned_at=?, updated_at=? WHERE id=?${barrier}`,
          [assignee.id, stamp, stamp, threadId, ...barrierParams]],
          ...await ctx.notifyStatements(assignee.id, 'اتحولت ليك محادثة دعم', SUPPORT_NOTIFY_BODY, null, { sql: 'EXISTS (SELECT 1 FROM support_threads WHERE id=? AND assigned_to=?)', params: [threadId, assignee.id] })];
      } else {
        await ctx.requireCap('support.manage');
        const status = String(body.status || '');
        if (!['open','pending','closed'].includes(status)) throw httpError(422, 'حالة المحادثة غير صحيحة');
        statements = [[`UPDATE support_threads SET status=?, closed_at=?, updated_at=? WHERE id=?${barrier}`,
          [status, status === 'closed' ? stamp : null, stamp, threadId, ...barrierParams]]];
        if (thread.user_id !== user.id) statements.push(...await ctx.notifyStatements(thread.user_id, status === 'closed' ? 'اتقفلت محادثة الدعم' : 'اتفتحت محادثة الدعم تاني', SUPPORT_NOTIFY_BODY, null, { sql: 'EXISTS (SELECT 1 FROM support_threads WHERE id=? AND status=?)', params: [threadId, status] }));
      }
      const auditGuard = action === 'claim' ? ['EXISTS (SELECT 1 FROM support_threads WHERE id=? AND assigned_to=?)', [threadId, user.id]]
        : action === 'transfer' ? ['EXISTS (SELECT 1 FROM support_threads WHERE id=? AND assigned_to=?)', [threadId, String(body.assigneeId || '')]]
        : ['EXISTS (SELECT 1 FROM support_threads WHERE id=? AND status=?)', [threadId, String(body.status || '')]];
      statements.push([`INSERT INTO audit_log SELECT ?,?,?,?,?,?,? WHERE ${auditGuard[0]}`,
        [newId('aud'), user.id, 'support_thread', threadId, action, JSON.stringify({ status: body.status || null, assigneeId: body.assigneeId || null }), stamp, ...auditGuard[1]]]);
      const results = await ctx.db.batch(statements);
      if (!changesOf(results?.[0])) throw httpError(409, 'المحادثة اتسندت لزميل تاني', 'support_thread_assigned');
      return json(request, 200, { ok: true, thread: await ctx.supportThreadView(await ctx.db.one('SELECT * FROM support_threads WHERE id=?', threadId), user) });
    }
  }
  if (pathname.startsWith('/api/admin/power/')) {
    ctx.requireRole(PRIVILEGED_ROLES);
    await rateLimit(ctx, request, 'admin', user.id);
    if (method === 'GET' && pathname === '/api/admin/power/overview') {
      await ctx.requireCap('dashboard.view');
      const section = url.searchParams.get('section');
      const POWER_SECTION_SLICES = {
        overview: ['support', 'audit'],
        users: ['users'], orders: ['users'], support: ['users', 'support'],
        capabilities: ['capabilities', 'grants', 'users'],
        accounting: ['users'], exemptions: ['users', 'feeExemptions'],
      };
      if (section && !POWER_SECTION_SLICES[section]) throw httpError(422, 'قسم الإدارة غير صحيح', 'invalid_admin_section');
      const want = (slice) => !section || POWER_SECTION_SLICES[section].includes(slice);
      const caps = await ctx.capabilitiesFor(user);
      const canUsers = want('users') && (caps.includes('users.view') || caps.includes('users.view_limited'));
      const powerUsersParams = pageParams(url, { limitParam: 'usersLimit', cursorParam: 'usersCursor' });
      const powerUsersPage = pageSlice(canUsers ? await ctx.db.all(`SELECT * FROM users
        ${powerUsersParams.cursor ? 'WHERE (created_at<? OR (created_at=? AND id<?))' : ''}
        ORDER BY created_at DESC, id DESC LIMIT ?`,
        ...(powerUsersParams.cursor ? [powerUsersParams.cursor[0], powerUsersParams.cursor[0], powerUsersParams.cursor[1]] : []),
        powerUsersParams.limit + 1) : [], powerUsersParams.limit, (u) => [u.created_at, u.id]);
      const userRows = powerUsersPage.page;
      const payload = { section: section || 'all', myCapabilities: caps };
      if (want('capabilities')) payload.capabilities = CAPABILITY_CATALOG.map(([key, label, group]) => ({ key, label, group }));
      if (want('grants')) payload.grants = caps.includes('capabilities.manage') || user.role === 'admin'
        ? await ctx.db.all('SELECT * FROM capability_grants ORDER BY updated_at DESC LIMIT 500') : [];
      if (want('users')) {
        payload.users = caps.includes('users.view')
          ? await Promise.all(userRows.map((u) => ctx.publicUser(u)))
          : userRows.map((u) => ctx.supportUserView(u));
        payload.pagination = { users: canUsers ? powerUsersPage.pagination : null };
      }
      if (!section) {
        payload.accounting = caps.includes('accounting.view')
          ? await ctx.accountingSummary(url.searchParams.get('from'), url.searchParams.get('to'), url.searchParams.get('userId')) : null;
        payload.ledger = caps.includes('accounting.view') ? await ctx.db.all('SELECT * FROM ledger ORDER BY created_at DESC LIMIT 200') : [];
        payload.settings = caps.includes('settings.view') ? await ctx.db.all("SELECT * FROM system_settings WHERE key NOT LIKE 'reverse:%' AND key NOT LIKE 'search:%' AND key NOT IN ('nominatim:gate','nominatim:last_call') ORDER BY key") : [];
      }
      if (want('feeExemptions')) payload.feeExemptions = caps.includes('fees.view') || caps.includes('fees.exempt')
        ? await ctx.db.all('SELECT * FROM fee_exemptions ORDER BY created_at DESC LIMIT 200') : [];
      if (want('support')) {
        const [open, pending, unassigned] = await Promise.all([
          ctx.db.one("SELECT COUNT(*) c FROM support_threads WHERE status='open'"),
          ctx.db.one("SELECT COUNT(*) c FROM support_threads WHERE status='pending'"),
          ctx.db.one("SELECT COUNT(*) c FROM support_threads WHERE assigned_to IS NULL AND status<>'closed'"),
        ]);
        payload.support = { open: open.c, pending: pending.c, unassigned: unassigned.c };
      }
      if (want('audit')) payload.audit = caps.includes('audit.view') ? await ctx.db.all('SELECT * FROM audit_log ORDER BY created_at DESC LIMIT 100') : [];
      return json(request, 200, payload);
    }
    if (method === 'POST' && pathname === '/api/admin/power/capabilities') {
      await ctx.requireCap('capabilities.manage');
      const subjectType = String(body.subjectType || ''); const subjectId = String(body.subjectId || '');
      const capability = String(body.capability || ''); const action = String(body.action || 'grant');
      const reason = ctx.cleanReason(body);
      if (!['role','user'].includes(subjectType) || !CAPABILITY_KEYS.includes(capability) || !['grant','revoke'].includes(action)) throw httpError(422, 'بيانات الصلاحية غير صحيحة');
      if (subjectType === 'role' && !PRIVILEGED_ROLES.includes(subjectId)) throw httpError(422, 'الدور غير صحيح');
      const subjectUser = subjectType === 'user' ? await ctx.db.one('SELECT * FROM users WHERE id=?', subjectId) : null;
      if (subjectType === 'user' && !subjectUser) throw httpError(404, 'المستخدم غير موجود');
      if (action === 'grant' && capability.startsWith('coupons.') && ((subjectType === 'role' && subjectId === 'support')
        || (subjectUser && [baseRole(subjectUser), ...grantedRoles(subjectUser)].includes('support')
          && ![baseRole(subjectUser), ...grantedRoles(subjectUser)].some((role) => ['admin','developer'].includes(role))))) {
        throw httpError(403, 'الكوبونات للمطور والمدير فقط', 'coupon_support_forbidden');
      }
      if (user.role !== 'developer' && !(await ctx.hasCap(capability))) throw httpError(403, 'لا يمكنك منح صلاحية لا تملكها');
      if (action === 'grant' && user.role !== 'developer') {
        const ownRoles = new Set([user.role, baseRole(user), ...grantedRoles(user)]);
        if (capability === 'capabilities.manage' || (subjectType === 'user' && subjectId === user.id)
          || (subjectType === 'role' && ownRoles.has(subjectId))) {
          throw httpError(403, 'لا يمكنك منح نفسك أو دورك صلاحيات، ومنح إدارة الصلاحيات للمطور فقط', 'capability_self_grant_forbidden');
        }
      }
      const expiresAt = action === 'grant' ? (body.expiresAt || null) : null;
      if (action === 'grant' && !expiresAt) throw httpError(422, 'تاريخ انتهاء المنح الاستثنائي إلزامي', 'capability_expiry_required');
      if (expiresAt && !(Date.parse(expiresAt) > Date.now())) throw httpError(422, 'تاريخ انتهاء الصلاحية غير صحيح', 'capability_expiry_invalid');
      if (expiresAt && Date.parse(expiresAt) > Date.now() + CAPABILITY_GRANT_MAX_MS) throw httpError(422, 'المنح الاستثنائي بحد أقصى 90 يومًا', 'capability_expiry_too_long');
      if (action === 'grant') await ctx.db.run(`INSERT INTO capability_grants(id,subject_type,subject_id,capability,granted_by,reason,expires_at,revoked_at,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,NULL,?,?) ON CONFLICT(subject_type,subject_id,capability)
        DO UPDATE SET granted_by=excluded.granted_by, reason=excluded.reason, expires_at=excluded.expires_at, revoked_at=NULL, created_at=excluded.created_at, updated_at=excluded.updated_at`,
        newId('cap'), subjectType, subjectId, capability, user.id, reason, expiresAt, nowIso(), nowIso());
      else await ctx.db.run('UPDATE capability_grants SET revoked_at=?, reason=?, updated_at=? WHERE subject_type=? AND subject_id=? AND capability=?', nowIso(), reason, nowIso(), subjectType, subjectId, capability);
      await ctx.audit(user.id, 'capability', `${subjectType}:${subjectId}`, action, { capability, reason, expiresAt, grantedByRole: user.role, subjectType, subjectId });
      if (subjectType === 'user') await ctx.notify(subjectId, 'تحديث صلاحيات حسابك', action === 'grant' ? 'اتضافت ليك صلاحية جديدة.' : 'اتسحبت منك صلاحية.');
      return json(request, 200, { ok: true, grants: await ctx.db.all('SELECT * FROM capability_grants ORDER BY updated_at DESC LIMIT 500') });
    }
    const powerUser = pathname.match(/^\/api\/admin\/power\/users\/([^/]+)\/action$/);
    if (method === 'POST' && powerUser) {
      const target = await ctx.db.one('SELECT * FROM users WHERE id=?', powerUser[1]);
      if (!target) throw httpError(404, 'المستخدم غير موجود');
      const action = String(body.action || ''); const reason = ctx.cleanReason(body);
      const capFor = { mode: 'users.mode', ban: 'users.ban', close: 'users.ban', reactivate: 'users.ban', revoke_sessions: 'users.sessions', force_profile: 'users.manage' }[action];
      if (!capFor) throw httpError(422, 'الإجراء غير صحيح');
      await ctx.requireCap(capFor);
      if (['ban','close'].includes(action) && ctx.isSuperAccount(target) && target.id !== user.id) throw httpError(403, 'حساب المطور محمي من الحظر والإغلاق', 'super_account_protected');
      if (target.id === user.id && ['ban','close'].includes(action)) throw httpError(403, 'لا يمكنك حظر أو إغلاق حسابك بنفسك');
      const statements = [];
      if (action === 'mode') {
        const roles = [...new Set((Array.isArray(body.roles) ? body.roles : [body.activeRole || body.role]).filter((r) => SWITCHABLE_ROLES.includes(r)))];
        if (!roles.length) throw httpError(422, 'اختر وضع الحساب');
        if (roles.includes('developer') && user.role !== 'developer') throw httpError(403, 'منح وضع المطور للمطور فقط', 'developer_grant_forbidden');
        if (roles.includes('admin') && !['admin','developer'].includes(user.role)) throw httpError(403, 'منح وضع المدير للمدير والمطور فقط', 'admin_grant_forbidden');
        // Mode scope (Node parity): no self-escalation through the power
        // action; only a developer reshapes an admin/developer account.
        const targetRoles = grantedRoles(target);
        if (target.id === user.id && roles.some((r) => PRIVILEGED_ROLES.includes(r) && !targetRoles.includes(r) && baseRole(target) !== r)) {
          throw httpError(403, 'لا يمكنك منح نفسك وضعًا إداريًا', 'mode_self_escalation_forbidden');
        }
        if (target.id !== user.id && user.role !== 'developer'
          && (targetRoles.includes('developer') || targetRoles.includes('admin') || ['developer','admin'].includes(baseRole(target)))) {
          throw httpError(403, 'تعديل وضع حساب إداري للمطور فقط', 'mode_admin_target_forbidden');
        }
        const activeRole = roles.includes(body.activeRole) ? body.activeRole : roles[0];
        const expiryPlan = roleGrantExpiryPlan(body, target, roles, baseRole(target), user.role);
        const temporaryRoles = expiryPlan ? Object.keys(JSON.parse(expiryPlan)) : [];
        // A temporary role must never become the permanent base role.
        const base = ['customer','captain','admin'].includes(roles[0]) && !temporaryRoles.includes(roles[0]) ? roles[0] : baseRole(target);
        statements.push(['UPDATE users SET role=?, multi_role_enabled=?, granted_roles=?, granted_role_expiries=?, active_role=?, verification_status=CASE WHEN ? THEN (CASE WHEN verification_status=\'not_required\' THEN \'pending\' ELSE verification_status END) ELSE verification_status END WHERE id=?',
          [base, roles.length > 1 || PRIVILEGED_ROLES.includes(activeRole) || temporaryRoles.length ? 1 : 0, JSON.stringify(roles), expiryPlan, activeRole, roles.includes('captain') ? 1 : 0, target.id]]);
        if (roles.includes('captain')) statements.push(['INSERT OR IGNORE INTO point_wallets VALUES(?,0)', [target.id]]);
        // Privilege reshape revokes device sessions; live tokens never
        // silently gain or keep a changed mode.
        statements.push(['DELETE FROM sessions WHERE user_id=?', [target.id]]);
      } else if (action === 'ban') {
        const permanent = Boolean(body.permanent); const hours = Number(body.durationHours || 0);
        if (!permanent && !(hours > 0 && hours <= 24 * 365)) throw httpError(422, 'حدد مدة الحظر بالساعات أو اختر دائم');
        statements.push(["UPDATE users SET status='suspended', ban_until=?, ban_reason=?, suspension_reason=? WHERE id=?",
          [permanent ? null : new Date(Date.now() + hours * 3600 * 1000).toISOString(), reason, reason, target.id]]);
        statements.push(['DELETE FROM sessions WHERE user_id=?', [target.id]]);
      } else if (action === 'close') {
        statements.push(["UPDATE users SET status='closed', closed_at=?, ban_reason=? WHERE id=?", [nowIso(), reason, target.id]]);
        statements.push(['DELETE FROM sessions WHERE user_id=?', [target.id]]);
      } else if (action === 'reactivate') {
        statements.push(["UPDATE users SET status='active', ban_until=NULL, ban_reason=NULL, closed_at=NULL, suspension_reason=NULL WHERE id=?", [target.id]]);
      } else if (action === 'revoke_sessions') {
        statements.push(['DELETE FROM sessions WHERE user_id=?', [target.id]]);
      } else if (action === 'force_profile') {
        statements.push(['UPDATE users SET force_profile_completion=? WHERE id=?', [body.enabled === false ? 0 : 1, target.id]]);
      }
      await ctx.db.batch(statements);
      await ctx.audit(user.id, 'user', target.id, `power_${action}`, { reason, roles: body.roles || null, activeRole: body.activeRole || null, roleExpiresAt: action === 'mode' ? roleGrantExpiries(await ctx.db.one('SELECT granted_role_expiries FROM users WHERE id=?', target.id)) : null, durationHours: body.durationHours || null, permanent: Boolean(body.permanent) });
      if (target.id !== user.id) await ctx.notify(target.id, 'تحديث على حسابك', { mode: 'اتغير وضع حسابك.', ban: 'اتوقف حسابك مؤقتًا. تواصل مع خدمة العملاء للمراجعة.', close: 'اتقفل حسابك. تواصل مع خدمة العملاء للمراجعة.', reactivate: 'رجع حسابك نشطًا.', revoke_sessions: 'اتقفلت جلسات حسابك على الأجهزة.', force_profile: 'محتاج تكمل بيانات حسابك.' }[action]);
      return json(request, 200, { ok: true, user: await ctx.publicUser(await ctx.db.one('SELECT * FROM users WHERE id=?', target.id)) });
    }
    if (method === 'POST' && pathname === '/api/admin/power/fee-exemptions') {
      await ctx.requireCap('fees.exempt');
      if (user.role === 'support') throw httpError(403, 'إعفاءات الرسوم للمدير والمطور فقط؛ خدمة العملاء تخفض رسوم طلب محدد حتى 50% بملاحظة للمدير', 'support_fee_discount_limit');
      const kind = String(body.kind || 'orders'); const reason = ctx.cleanReason(body);
      if (!['orders','time','percent','fixed'].includes(kind)) throw httpError(422, 'نوع الإعفاء غير صحيح');
      const op = ctx.feeExemptionOperation(body, kind, reason);
      const orders = op.orders; const amount = op.amount;
      if ((op.amountInput !== null && !Number.isFinite(op.amountInput))
        || (op.ordersInput !== null && !Number.isFinite(op.ordersInput)))
        throw httpError(422, 'قيم الإعفاء غير صحيحة');
      if (kind === 'orders' && !(orders > 0 && orders <= 10000)) throw httpError(422, 'عدد طلبات الإعفاء غير صحيح');
      if (kind === 'percent' && !(amount > 0 && amount <= 100)) throw httpError(422, 'نسبة الإعفاء من 1 إلى 100');
      if (kind === 'fixed' && !(amount > 0)) throw httpError(422, 'مبلغ الإعفاء غير صحيح');
      const key = String(request.headers.get('Idempotency-Key') || body.idempotencyKey || '').trim() || null;
      // Exact retry wins over target/expiry re-validation; a different
      // operation under the same key is a 409, never a false duplicate.
      if (key) {
        const existing = await ctx.db.one('SELECT * FROM fee_exemptions WHERE idempotency_key=?', key);
        if (await ctx.assertFeeExemptionIdempotency(existing, op))
          return json(request, 200, { ok: true, exemption: existing, duplicatePrevented: true });
      }
      const target = await ctx.db.one('SELECT * FROM users WHERE id=?', op.userId);
      if (!target) throw httpError(404, 'المستخدم غير موجود');
      if (kind === 'time' && !(op.expiresAt && Date.parse(op.expiresAt) > Date.now())) throw httpError(422, 'حدد تاريخ انتهاء الإعفاء');
      const exemptionId = newId('feeex');
      const grantGuard = { sql: 'EXISTS (SELECT 1 FROM fee_exemptions WHERE id=?)', params: [exemptionId] };
      // One atomic D1 batch: the grant insert is guarded by the idempotency
      // key, and ledger/audit/notification only land if this grant landed.
      // A concurrent same-key grant therefore yields exactly one grant; the
      // loser is classified below as an exact duplicate or a 409 conflict.
      const statements = [
        [`INSERT INTO fee_exemptions(id,user_id,kind,amount,orders_total,orders_remaining,starts_at,expires_at,status,reason,created_by,idempotency_key,created_at,updated_at)
          SELECT ?,?,?,?,?,?,?,?, 'active',?,?,?,?,?
          WHERE ? IS NULL OR NOT EXISTS (SELECT 1 FROM fee_exemptions WHERE idempotency_key=?)`,
          [exemptionId, target.id, kind, amount, orders, orders, op.startsAt, op.expiresAt,
            reason, user.id, key, nowIso(), nowIso(), key, key]],
        [`INSERT INTO ledger SELECT ?,?,?,?,?,?,?,? WHERE ${grantGuard.sql}`,
          [newId('led'), target.id, null, 'fee_exemption_granted', 0, `fee_exemption:${exemptionId}`,
            JSON.stringify({ operation: 'fee_exemption_grant', idempotencyKey: key, userId: target.id, kind,
              amountInput: op.amountInput, ordersInput: op.ordersInput, amount, orders,
              startsAt: op.startsAt, expiresAt: op.expiresAt, reason }), nowIso(), exemptionId]],
        ctx.auditStatement(user.id, 'fee_exemption', exemptionId, 'granted',
          { userId: target.id, kind, amount, orders, startsAt: op.startsAt, expiresAt: op.expiresAt, reason }, grantGuard),
        ...await ctx.notifyStatements(target.id, 'إعفاء من رسوم المنصة',
          kind === 'orders' ? `حصلت على إعفاء رسوم ${orders} طلب.` : 'حصلت على إعفاء من رسوم المنصة لفترة محددة.', null, grantGuard),
      ];
      await ctx.db.batch(statements);
      const created = await ctx.db.one('SELECT * FROM fee_exemptions WHERE id=?', exemptionId);
      if (created) return json(request, 201, { ok: true, exemption: created });
      const raced = key ? await ctx.db.one('SELECT * FROM fee_exemptions WHERE idempotency_key=?', key) : null;
      if (await ctx.assertFeeExemptionIdempotency(raced, op))
        return json(request, 200, { ok: true, exemption: raced, duplicatePrevented: true });
      throw httpError(409, 'مفتاح منع التكرار مستخدم لمنح إعفاء رسوم مختلف', 'idempotency_conflict');
    }
    const feeExRevoke = pathname.match(/^\/api\/admin\/power\/fee-exemptions\/([^/]+)\/revoke$/);
    if (method === 'POST' && feeExRevoke) {
      await ctx.requireCap('fees.exempt');
      const grant = await ctx.db.one('SELECT * FROM fee_exemptions WHERE id=?', feeExRevoke[1]);
      if (!grant) throw httpError(404, 'الإعفاء غير موجود');
      const reason = ctx.cleanReason(body);
      const statements = [["UPDATE fee_exemptions SET status='revoked', revoked_by=?, revoked_at=?, updated_at=? WHERE id=? AND status='active'", [user.id, nowIso(), nowIso(), grant.id]]];
      await ctx.db.batch(statements);
      await ctx.audit(user.id, 'fee_exemption', grant.id, 'revoked', { reason });
      return json(request, 200, { ok: true, exemption: await ctx.db.one('SELECT * FROM fee_exemptions WHERE id=?', grant.id) });
    }
    const feeAdjust = pathname.match(/^\/api\/admin\/power\/orders\/([^/]+)\/fee-adjustment$/);
    if (method === 'POST' && feeAdjust) {
      await ctx.requireCap('fees.adjust');
      const order = await ctx.getOrder(feeAdjust[1]);
      const mode = String(body.mode || 'waive'); const reason = ctx.cleanReason(body);
      if (!['waive','reduce','refund','percent','fixed'].includes(mode)) throw httpError(422, 'نوع تعديل الرسوم غير صحيح');
      const currentFee = Number(order.platform_fee ?? feeForFare(order.final_fare || order.proposed_fare, await ctx.feeTiers()) ?? 0);
      const plan = await ctx.feeCapPlan(order, currentFee);
      const percent = Math.min(100, Math.max(0, Number(body.percent || body.amount || 0)));
      let reduction = currentFee;
      if (mode === 'percent') reduction = money((user.role === 'support' ? plan.originalFee : currentFee) * percent / 100);
      if (['reduce','fixed'].includes(mode)) reduction = money(Math.min(currentFee, Math.max(0, Number(body.amount || 0))));
      const managerNote = String(body.managerNote || '').trim().slice(0, 500);
      if (user.role === 'support') {
        if (mode === 'percent' && percent > 50) throw httpError(403, 'خصم خدمة العملاء بحد أقصى 50% من رسوم المنصة الأصلية، والأكتر يحتاج مدير أو مطور', 'support_fee_discount_limit');
        if (managerNote.length < 3) throw httpError(422, 'ملاحظة للمدير إلزامية مع خصم خدمة العملاء', 'manager_note_required');
      }
      const key = String(request.headers.get('Idempotency-Key') || body.idempotencyKey || '').trim();
      if (!key) throw httpError(422, 'مفتاح منع التكرار مطلوب', 'idempotency_key_required');
      const reference = `fee_adjustment:${key}`;
      const operation = { operation: 'fee_adjustment', mode,
        percent: mode === 'percent' ? percent : null,
        amount: ['reduce','fixed'].includes(mode) ? Number(body.amount || 0) : null,
        reason, managerNote: managerNote || null, by: user.id, orderId: order.id,
        type: mode === 'refund' ? 'fee_refund' : mode === 'waive' ? 'fee_waiver' : 'fee_reduction' };
      if (ctx.assertFeeAdjustmentIdempotency(await ctx.db.one('SELECT * FROM ledger WHERE reference=?', reference), operation))
        return json(request, 200, { ok: true, duplicatePrevented: true, order: await ctx.orderView(await ctx.getOrder(order.id), user) });
      if (!(reduction > 0)) throw httpError(422, 'قيمة تعديل الرسوم غير صحيحة');
      ctx.assertFeeReductionWithinCap(user, plan, currentFee, reduction);
      const floor = user.role === 'support' ? plan.supportFloor : 0;
      const reliefCap = user.role === 'support' ? plan.supportMaxRelief : plan.originalFee;
      const stamp = nowIso();
      const expectedFee = money(currentFee - reduction);
      const results = await ctx.db.batch([
        [`UPDATE orders SET platform_fee=COALESCE(platform_fee,?)-?, updated_at=? WHERE id=?
          AND COALESCE(platform_fee,?)>=? AND COALESCE(platform_fee,?)-?>=?-0.001
          AND NOT EXISTS (SELECT 1 FROM ledger WHERE reference=?)`,
          [currentFee, reduction, stamp, order.id, currentFee, reduction, currentFee, reduction, floor, reference]],
        [`INSERT INTO ledger(id,user_id,order_id,type,amount,reference,metadata,created_at)
          SELECT ?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM orders WHERE id=? AND updated_at=? AND ABS(COALESCE(platform_fee,0)-?)<0.001)
          AND NOT EXISTS (SELECT 1 FROM ledger WHERE reference=?)
          AND (SELECT COALESCE(SUM(amount),0) FROM ledger WHERE order_id=? AND type IN (${FEE_RELIEF_LEDGER_TYPES.map(() => '?').join(',')})) + ? <= ? + 0.001`,
          [newId('led'), order.captain_id, order.id,
            operation.type, reduction, reference,
            JSON.stringify({ operation: operation.operation, mode, percent: operation.percent, amount: operation.amount, idempotencyKey: key, currentFee, originalFee: plan.originalFee, priorRelief: plan.priorRelief, cumulativeRelief: money(plan.priorRelief + reduction), reduction, reason, managerNote: managerNote || null, by: user.id, byRole: user.role }), stamp,
            order.id, stamp, expectedFee, reference, order.id, ...FEE_RELIEF_LEDGER_TYPES, reduction, reliefCap]],
      ]);
      if (!changesOf(results?.[0]) || !changesOf(results?.[1])) {
        if (ctx.assertFeeAdjustmentIdempotency(await ctx.db.one('SELECT * FROM ledger WHERE reference=?', reference), operation))
          return json(request, 200, { ok: true, duplicatePrevented: true, order: await ctx.orderView(await ctx.getOrder(order.id), user) });
        if (user.role === 'support') throw httpError(403, 'خصم خدمة العملاء تراكميًا بحد أقصى 50% من رسوم المنصة الأصلية، والأكتر يحتاج مدير أو مطور', 'support_fee_discount_limit');
        throw httpError(409, 'رسوم الطلب اتغيرت، راجعها وحاول تاني', 'fee_adjustment_conflict');
      }
      await ctx.audit(user.id, 'order', order.id, 'fee_adjustment', { mode, reduction, originalFee: plan.originalFee, priorRelief: plan.priorRelief, cumulativeRelief: money(plan.priorRelief + reduction), reason, managerNote: managerNote || null });
      if (user.role === 'support') {
        const mgrs = await ctx.db.all("SELECT id FROM users WHERE status='active' AND (role='admin' OR (multi_role_enabled=1 AND ((granted_roles LIKE '%\"admin\"%' AND (CASE WHEN granted_role_expiries IS NULL OR NOT json_valid(granted_role_expiries) THEN 1 WHEN json_extract(granted_role_expiries,'$.admin') IS NULL THEN 1 WHEN json_extract(granted_role_expiries,'$.admin') > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1) OR (granted_roles LIKE '%\"developer\"%' AND (CASE WHEN granted_role_expiries IS NULL OR NOT json_valid(granted_role_expiries) THEN 1 WHEN json_extract(granted_role_expiries,'$.developer') IS NULL THEN 1 WHEN json_extract(granted_role_expiries,'$.developer') > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1) ))) LIMIT 50");
        for (const mgr of mgrs) if (mgr.id !== user.id) await ctx.notify(mgr.id, 'خصم رسوم من خدمة العملاء', `خصم ${reduction} جنيه على طلب. ملاحظة: ${managerNote}`, order.id);
      }
      if (order.captain_id) await ctx.notify(order.captain_id, 'تعديل رسوم طلب', `اتعدلت رسوم طلب بمقدار ${reduction} جنيه.`);
      return json(request, 200, { ok: true, reduction, order: await ctx.orderView(await ctx.getOrder(order.id), user) });
    }
    const powerOrder = pathname.match(/^\/api\/admin\/power\/orders\/([^/]+)\/action$/);
    if (method === 'POST' && powerOrder) {
      await ctx.requireCap('orders.manage');
      const order = await ctx.getOrder(powerOrder[1]);
      const action = String(body.action || ''); const reason = ctx.cleanReason(body);
      if (!['cancel','reassign','escalate','refund_fee'].includes(action)) throw httpError(422, 'إجراء الطلب غير صحيح');
      if (action === 'escalate') await ctx.requireCap('support.escalate');
      const statements = [];
      let duplicatePrevented = false;
      let feeRefundGuard = null;
      if (action === 'cancel') {
        if (['completed','cancelled'].includes(order.status)) throw httpError(409, 'لا يمكن إلغاء طلب مكتمل أو ملغي');
        statements.push(["UPDATE orders SET status='cancelled', cancelled_by=?, updated_at=? WHERE id=?", [user.id, nowIso(), order.id]]);
        statements.push(["UPDATE offers SET status='rejected', updated_at=? WHERE order_id=? AND status='pending'", [nowIso(), order.id]]);
        statements.push(["UPDATE delivery_confirmation_codes SET status='superseded', updated_at=? WHERE order_id=? AND status IN ('active','locked','frozen')", [nowIso(), order.id]]);
      } else if (action === 'reassign') {
        const captain = await ctx.db.one('SELECT * FROM users WHERE id=?', String(body.captainId || ''));
        if (!captain || !hasGrantedRole(captain, 'captain') || captain.verification_status !== 'verified') throw httpError(422, 'اختر كابتن موثق لإعادة التعيين');
        if (['completed','cancelled'].includes(order.status)) throw httpError(409, 'لا يمكن إعادة تعيين طلب منتهي');
        statements.push(["UPDATE orders SET captain_id=?, status='captain_selected', updated_at=? WHERE id=?", [captain.id, nowIso(), order.id]]);
        await ctx.notify(captain.id, 'اتعينت على طلب من خدمة العملاء', reason, order.id);
      } else if (action === 'escalate') {
        const mgrs = await ctx.db.all("SELECT id FROM users WHERE status='active' AND (role='admin' OR (multi_role_enabled=1 AND ((granted_roles LIKE '%\"admin\"%' AND (CASE WHEN granted_role_expiries IS NULL OR NOT json_valid(granted_role_expiries) THEN 1 WHEN json_extract(granted_role_expiries,'$.admin') IS NULL THEN 1 WHEN json_extract(granted_role_expiries,'$.admin') > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1) OR (granted_roles LIKE '%\"developer\"%' AND (CASE WHEN granted_role_expiries IS NULL OR NOT json_valid(granted_role_expiries) THEN 1 WHEN json_extract(granted_role_expiries,'$.developer') IS NULL THEN 1 WHEN json_extract(granted_role_expiries,'$.developer') > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1) ))) LIMIT 50");
        for (const mgr of mgrs) if (mgr.id !== user.id) await ctx.notify(mgr.id, 'تصعيد طلب للمدير', reason, order.id);
      } else if (action === 'refund_fee') {
        const fee = Number(order.platform_fee || 0);
        const plan = await ctx.feeCapPlan(order, fee);
        const rawPercent = Number(body.percent ?? (user.role === 'support' ? 50 : 100));
        if (user.role === 'support' && rawPercent > 50) throw httpError(403, 'خصم خدمة العملاء بحد أقصى 50% من رسوم المنصة الأصلية', 'support_fee_discount_limit');
        const managerNote = String(body.managerNote || '').trim().slice(0, 500);
        if (user.role === 'support' && managerNote.length < 3) throw httpError(422, 'ملاحظة للمدير إلزامية', 'manager_note_required');
        const pct = Math.min(user.role === 'support' ? 50 : 100, Math.max(0, rawPercent));
        const reduction = money((user.role === 'support' ? plan.originalFee : fee) * pct / 100);
        const key = String(body.idempotencyKey || '').trim();
        if (!key) throw httpError(422, 'مفتاح منع التكرار مطلوب', 'idempotency_key_required');
        const reference = `fee_adjustment:${key}`;
        const operation = { operation: 'refund_fee', mode: 'refund_fee', percent: rawPercent, amount: null,
          reason, managerNote: managerNote || null, by: user.id, orderId: order.id, type: 'fee_refund' };
        if (ctx.assertFeeAdjustmentIdempotency(await ctx.db.one('SELECT * FROM ledger WHERE reference=?', reference), operation)) {
          duplicatePrevented = true;
        } else {
          if (!(reduction > 0)) throw httpError(422, 'لا توجد رسوم لاستردادها');
          ctx.assertFeeReductionWithinCap(user, plan, fee, reduction);
          const floor = user.role === 'support' ? plan.supportFloor : 0;
          const reliefCap = user.role === 'support' ? plan.supportMaxRelief : plan.originalFee;
          const stamp = nowIso();
          const expectedFee = money(fee - reduction);
          feeRefundGuard = { reference, stamp, expectedFee, managerNote, reduction, operation };
          statements.push([`UPDATE orders SET platform_fee=platform_fee-?, updated_at=? WHERE id=?
            AND platform_fee>=? AND platform_fee-?>=?-0.001
            AND NOT EXISTS (SELECT 1 FROM ledger WHERE reference=?)`,
            [reduction, stamp, order.id, reduction, reduction, floor, reference]]);
          statements.push([`INSERT INTO ledger(id,user_id,order_id,type,amount,reference,metadata,created_at)
            SELECT ?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM orders WHERE id=? AND updated_at=? AND ABS(COALESCE(platform_fee,0)-?)<0.001)
            AND NOT EXISTS (SELECT 1 FROM ledger WHERE reference=?)
            AND (SELECT COALESCE(SUM(amount),0) FROM ledger WHERE order_id=? AND type IN (${FEE_RELIEF_LEDGER_TYPES.map(() => '?').join(',')})) + ? <= ? + 0.001`,
            [newId('led'), order.captain_id, order.id, 'fee_refund', reduction, reference,
              JSON.stringify({ operation: operation.operation, mode: operation.mode, percent: operation.percent, amount: null, idempotencyKey: key, reason, managerNote: managerNote || null, originalFee: plan.originalFee, priorRelief: plan.priorRelief, cumulativeRelief: money(plan.priorRelief + reduction), by: user.id, byRole: user.role }), stamp,
              order.id, stamp, expectedFee, reference, order.id, ...FEE_RELIEF_LEDGER_TYPES, reduction, reliefCap]]);
        }
      }
      const results = statements.length ? await ctx.db.batch(statements) : [];
      if (feeRefundGuard && (!changesOf(results?.[0]) || !changesOf(results?.[1]))) {
        if (ctx.assertFeeAdjustmentIdempotency(await ctx.db.one('SELECT * FROM ledger WHERE reference=?', feeRefundGuard.reference), feeRefundGuard.operation)) duplicatePrevented = true;
        else if (user.role === 'support') throw httpError(403, 'خصم خدمة العملاء تراكميًا بحد أقصى 50% من رسوم المنصة الأصلية', 'support_fee_discount_limit');
        else throw httpError(409, 'رسوم الطلب اتغيرت، راجعها وحاول تاني', 'fee_adjustment_conflict');
      }
      if (!duplicatePrevented) {
        if (feeRefundGuard && user.role === 'support') {
          const mgrs = await ctx.db.all("SELECT id FROM users WHERE status='active' AND role='admin' LIMIT 50");
          for (const mgr of mgrs) await ctx.notify(mgr.id, 'استرداد رسوم من خدمة العملاء', feeRefundGuard.managerNote, order.id);
        }
        await ctx.audit(user.id, 'order', order.id, `power_${action}`, { reason, captainId: body.captainId || null });
        if (order.customer_id !== user.id) await ctx.notify(order.customer_id, 'تحديث على طلبك من خدمة العملاء', reason, order.id);
        if (order.captain_id && order.captain_id !== user.id) await ctx.notify(order.captain_id, 'تحديث على طلبك من خدمة العملاء', reason, order.id);
      }
      return json(request, 200, { ok: true, duplicatePrevented, order: await ctx.orderView(await ctx.getOrder(order.id), user) });
    }
    if (method === 'GET' && pathname === '/api/admin/power/accounting/legacy-report') {
      await ctx.requireCap('accounting.view');
      return json(request, 200, { report: await ctx.accountingLegacyReport() });
    }
    if (method === 'GET' && pathname === '/api/admin/power/accounting') {
      await ctx.requireCap('accounting.view');
      const { filters, rows, pagination } = await ctx.accountingLedgerPage(url);
      const statementBalance = filters.userId ? (await ctx.db.one(`SELECT COALESCE(SUM(amount),0) balance FROM ledger
        WHERE user_id=? AND ${ctx.ledgerBalanceSql()}
          AND (? IS NULL OR type=?) AND (? IS NULL OR created_at>=?) AND (? IS NULL OR created_at<=?)`,
        filters.userId, filters.type, filters.type, filters.from, filters.from, filters.to, filters.to)).balance : 0;
      return json(request, 200, { summary: await ctx.accountingSummary(filters.from, filters.to, filters.userId), ledger: rows,
        pagination, metadata: { generatedAt: nowIso(), filters, rowCount: rows.length,
          isComplete: pagination.isComplete, nextCursor: pagination.nextCursor },
        statement: filters.userId ? { user: await ctx.publicUser(await ctx.db.one('SELECT * FROM users WHERE id=?', filters.userId)), balance: statementBalance } : null });
    }
    if (method === 'GET' && pathname === '/api/admin/power/accounting/export.csv') {
      await ctx.requireCap('accounting.export');
      await rateLimit(ctx, request, 'admin-export', `${user.id}:accounting`);
      const { filters, rows, pagination } = await ctx.accountingLedgerPage(url, { defaultLimit: 1000, maxLimit: 5000 });
      const generatedAt = nowIso();
      await ctx.audit(user.id, 'ledger', 'export', 'accounting_exported', { rows: rows.length, filters,
        cursor: pagination.cursor, nextCursor: pagination.nextCursor, isComplete: pagination.isComplete });
      const headers = { ...corsHeaders(request, env), 'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="ingobia-accounting.csv"', 'Cache-Control': 'no-store',
        'X-Accounting-Export-Generated-At': generatedAt, 'X-Accounting-Export-Row-Count': String(rows.length),
        'X-Accounting-Export-Is-Complete': String(pagination.isComplete),
        'Access-Control-Expose-Headers': 'X-Accounting-Export-Generated-At,X-Accounting-Export-Row-Count,X-Accounting-Export-Is-Complete,X-Accounting-Export-Next-Cursor' };
      if (pagination.nextCursor) headers['X-Accounting-Export-Next-Cursor'] = pagination.nextCursor;
      return new Response(`\ufeff${ctx.toCsv(rows, ['id','user_id','order_id','type','amount','reference','created_at'])}`, { status: 200, headers });
    }
    if (method === 'POST' && pathname === '/api/admin/power/accounting/adjustments') {
      await ctx.requireCap('accounting.adjust');
      const reason = ctx.cleanReason(body);
      const key = String(request.headers.get('Idempotency-Key') || body.idempotencyKey || '').trim();
      if (!key || key.length > 200) throw httpError(422, 'مفتاح منع التكرار مطلوب', 'idempotency_key_required');
      const rawAmount = body.amount === '' || body.amount === null || body.amount === undefined ? null : money(body.amount);
      const plan = await ctx.validateAccountingSettlement(user, body, rawAmount);
      const reference = `accounting_adjustment:${key}`;
      const existing = await ctx.db.one('SELECT * FROM ledger WHERE reference=?', reference);
      if (existing) {
        if (!ctx.accountingIdempotencyMatches(existing, plan, key, reason))
          throw httpError(409, 'مفتاح منع التكرار مستخدم لتسوية مختلفة', 'idempotency_conflict');
        return json(request, 200, { ok: true, duplicatePrevented: true, entry: existing, summary: await ctx.accountingSummary() });
      }
      if (plan.priorReversal) {
        if (plan.priorIdempotencyKey === key && ctx.accountingIdempotencyMatches(plan.priorReversal, plan, key, reason))
          return json(request, 200, { ok: true, duplicatePrevented: true, entry: plan.priorReversal, summary: await ctx.accountingSummary() });
        throw httpError(409, 'القيد الأصلي تم عكسه بالفعل', 'reversal_already_exists');
      }
      const entryId = newId('led'); const stamp = nowIso();
      const metadata = JSON.stringify({ reason, by: user.id, byRole: user.role, idempotencyKey: key,
        reversesReference: plan.reversesReference || null, reversesEntryId: plan.original?.id || null });
      // One D1 batch: guarded ledger insert + audit + notification/outbox.
      // The insert re-checks reference absence, user/order existence and
      // relationship, and (for reversal) original identity/value/target and
      // no prior reversal, so a concurrent settlement cannot slip between
      // validation and write. Audit/notify only fire if this entry landed.
      const guards = ['NOT EXISTS (SELECT 1 FROM ledger WHERE reference=?)'];
      const guardParams = [reference];
      if (plan.userId) { guards.push("EXISTS (SELECT 1 FROM users WHERE id=? AND status<>'deleted')"); guardParams.push(plan.userId); }
      if (plan.orderId) {
        guards.push(plan.userId
          ? 'EXISTS (SELECT 1 FROM orders WHERE id=? AND (customer_id=? OR captain_id=?))'
          : 'EXISTS (SELECT 1 FROM orders WHERE id=?)');
        guardParams.push(plan.orderId, ...(plan.userId ? [plan.userId, plan.userId] : []));
      }
      if (plan.type === 'reversal') {
        guards.push(`EXISTS (SELECT 1 FROM ledger original WHERE original.id=? AND original.reference=?
          AND original.type NOT IN ('reversal','platform_fee','fee_exemption_applied')
          AND ABS(original.amount + ?) <= 0.005
          AND COALESCE(original.user_id,'')=COALESCE(?,'') AND COALESCE(original.order_id,'')=COALESCE(?,'')
          AND NOT EXISTS (SELECT 1 FROM ledger prior WHERE prior.type='reversal'
            AND json_extract(prior.metadata,'$.reversesReference')=original.reference))`);
        guardParams.push(plan.original.id, plan.reversesReference, plan.amount, plan.userId, plan.orderId);
      }
      const statements = [[`INSERT INTO ledger(id,user_id,order_id,type,amount,reference,metadata,created_at)
          SELECT ?,?,?,?,?,?,?,? WHERE ${guards.join(' AND ')}`,
        [entryId, plan.userId, plan.orderId, plan.type, plan.amount, reference, metadata, stamp, ...guardParams]]];
      const auditStmt = ctx.auditStatement(user.id, 'ledger', entryId, 'accounting_adjustment',
        { type: plan.type, amount: plan.amount, reason, userId: plan.userId, orderId: plan.orderId,
          reversesReference: plan.reversesReference || null });
      statements.push([`${auditStmt[0].replace('VALUES(?,?,?,?,?,?,?)', 'SELECT ?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM ledger WHERE id=?)')}`,
        [...auditStmt[1], entryId]]);
      if (plan.userId) statements.push(...await ctx.notifyStatements(plan.userId, 'تسوية على حسابك',
        'اتسجلت تسوية محاسبية على حسابك، راجع كشف حسابك أو كلم خدمة العملاء.', plan.orderId,
        { sql: 'EXISTS (SELECT 1 FROM ledger WHERE id=?)', params: [entryId] }));
      const results = await ctx.db.batch(statements);
      if (!changesOf(results[0])) {
        const raced = await ctx.db.one('SELECT * FROM ledger WHERE reference=?', reference);
        if (raced && ctx.accountingIdempotencyMatches(raced, plan, key, reason))
          return json(request, 200, { ok: true, duplicatePrevented: true, entry: raced, summary: await ctx.accountingSummary() });
        if (raced) throw httpError(409, 'مفتاح منع التكرار مستخدم لتسوية مختلفة', 'idempotency_conflict');
        if (plan.type === 'reversal') {
          const priorRows = await ctx.db.all("SELECT * FROM ledger WHERE type='reversal'");
          const prior = priorRows.find((row) => ctx.parseLedgerMetadata(row).reversesReference === plan.reversesReference);
          if (prior) throw httpError(409, 'القيد الأصلي تم عكسه بالفعل', 'reversal_already_exists');
        }
        // Target state changed during the batch; surface the precise reason.
        await ctx.validateAccountingSettlement(user, body, rawAmount);
        throw httpError(409, 'تعذر تسجيل التسوية بسبب تغيير متزامن، راجع البيانات وحاول مرة أخرى', 'accounting_settlement_conflict');
      }
      return json(request, 201, { ok: true, duplicatePrevented: false,
        entry: await ctx.db.one('SELECT * FROM ledger WHERE id=?', entryId), summary: await ctx.accountingSummary() });
    }
    if (method === 'POST' && pathname === '/api/admin/power/settings') {
      await ctx.requireCap('settings.manage');
      const key = String(body.key || '').trim().slice(0, 80);
      if (!/^[a-z0-9_.-]+$/i.test(key) || key.startsWith('reverse:') || key.startsWith('search:') || key.startsWith('nominatim:')) throw httpError(422, 'اسم الإعداد غير صحيح');
      await ctx.db.run(`INSERT INTO system_settings VALUES(?,?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_by=excluded.updated_by, updated_at=excluded.updated_at`,
        key, JSON.stringify(body.value ?? null), user.id, nowIso());
      await ctx.audit(user.id, 'system_setting', key, 'updated', { reason: ctx.cleanReason(body, false) });
      return json(request, 200, { ok: true, settings: await ctx.db.all("SELECT * FROM system_settings WHERE key NOT LIKE 'reverse:%' AND key NOT LIKE 'search:%' AND key NOT IN ('nominatim:gate','nominatim:last_call') ORDER BY key") });
    }
    throw httpError(404, 'المسار غير موجود');
  }
  if (pathname.startsWith('/api/admin/')) {
    ctx.requireRole(PRIVILEGED_ROLES);
    await rateLimit(ctx, request, 'admin', user.id);
    const capNeeded = pathname === '/api/admin/dashboard' ? 'dashboard.view'
      : pathname.startsWith('/api/admin/coupons') ? (method === 'GET' ? 'coupons.view' : 'coupons.manage')
      : pathname.startsWith('/api/admin/export/') ? `exports.${pathname.split('/').pop().replace('.csv','')}`
      : /\/multi-role$/.test(pathname) ? 'users.mode'
      : /\/documents\/[^/]+\/review$/.test(pathname) ? 'documents.review'
      : pathname.startsWith('/api/admin/documents') ? 'documents.view'
      : pathname.startsWith('/api/admin/point-purchases') ? 'points.manage'
      : pathname.startsWith('/api/admin/fee-tiers') ? 'fees.tiers'
      : pathname.startsWith('/api/admin/incidents') ? 'trust.manage'
      : pathname.startsWith('/api/admin/complaints') ? 'complaints.manage'
      : /\/(verify|reject-verification|request-verification-changes)$/.test(pathname) ? 'verification.review'
      : /\/(suspend|activate|lift-order-suspension|lift-trust-probation)$/.test(pathname) ? 'users.ban'
      : pathname.includes('/phone-verification/') ? 'verification.review'
      : 'dashboard.view';
    if (pathname.startsWith('/api/admin/coupons') && !['admin','developer'].includes(user.role)) {
      throw httpError(403, 'الكوبونات للمطور والمدير فقط', 'coupon_support_forbidden');
    }
    await ctx.requireCap(capNeeded);
    const multiRoleGrant = pathname.match(/^\/api\/admin\/users\/([^/]+)\/multi-role$/);
    if (method === 'POST' && multiRoleGrant) {
      if (!['admin','developer'].includes(user.role)) throw httpError(403, 'منح الأدوار للإدارة والمطور فقط');
      const target = await ctx.db.one('SELECT * FROM users WHERE id=?', multiRoleGrant[1]);
      if (!target) throw httpError(404, 'المستخدم غير موجود');
      const enabled = body.enabled !== false;
      const requested = Array.isArray(body.roles) ? body.roles : [];
      const roles = [...new Set([baseRole(target), ...requested.filter((role) => SWITCHABLE_ROLES.includes(role))])];
      const removedRoles = grantedRoles(target).filter((role) => !enabled || !roles.includes(role));
      // Legacy multi-role must not bypass mode scope: only a developer
      // grants developer, and only a developer reshapes another account
      // that already holds admin/developer.
      if (enabled && roles.includes('developer') && user.role !== 'developer') {
        throw httpError(403, 'منح وضع المطور للمطور فقط', 'developer_grant_forbidden');
      }
      if (target.id !== user.id && user.role !== 'developer'
        && (grantedRoles(target).includes('developer') || grantedRoles(target).includes('admin')
          || ['developer','admin'].includes(baseRole(target)))) {
        throw httpError(403, 'تعديل وضع حساب إداري للمطور فقط', 'mode_admin_target_forbidden');
      }
      if (enabled && roles.length < 2) throw httpError(422, 'اختر دورًا إضافيًا واحدًا على الأقل');
      const expiryPlan = enabled ? roleGrantExpiryPlan(body, target, roles, baseRole(target), user.role) : null;
      const nextActiveRole = roles.includes(target.active_role) ? target.active_role : baseRole(target);
      const statements = [];
      if (enabled) {
        statements.push(['UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=?, active_role=? WHERE id=?',
          [JSON.stringify(roles), expiryPlan, nextActiveRole, target.id]]);
        if (roles.includes('captain')) {
          statements.push(['INSERT OR IGNORE INTO point_wallets VALUES(?,0)', [target.id]]);
          statements.push(["UPDATE users SET verification_status='pending' WHERE id=? AND verification_status='not_required'", [target.id]]);
        }
      } else {
        statements.push(['UPDATE users SET multi_role_enabled=0, granted_roles=NULL, granted_role_expiries=NULL, active_role=NULL WHERE id=?', [target.id]]);
      }
      if (removedRoles.length) statements.push(['DELETE FROM sessions WHERE user_id=?', [target.id]]);
      statements.push(['INSERT INTO audit_log VALUES(?,?,?,?,?,?,?)',
        [newId('aud'), user.id, 'user', target.id, enabled ? 'multi_role_granted' : 'multi_role_revoked',
          JSON.stringify({ roles: enabled ? roles : [], roleExpiresAt: expiryPlan ? JSON.parse(expiryPlan) : null }), nowIso()]]);
      await ctx.db.batch(statements);
      return json(request, 200, {
        user: await ctx.publicUser(await ctx.db.one('SELECT * FROM users WHERE id=?', target.id)),
      });
    }
    const adminExport = pathname.match(/^\/api\/admin\/export\/(orders|users|ledger|complaints)\.csv$/);
    if (method === 'GET' && adminExport) {
      await rateLimit(ctx, request, 'admin-export', `${user.id}:${adminExport[1]}`);
      if (adminExport[1] === 'ledger') {
        // Legacy ledger export: same keyset cursor + completeness contract
        // as /api/admin/power/accounting/export.csv, never a silent cut.
        const { filters, rows, pagination } = await ctx.accountingLedgerPage(url, { defaultLimit: 5000, maxLimit: 5000 });
        const generatedAt = nowIso();
        await ctx.audit(user.id, 'export', 'ledger', 'csv_exported', { rows: rows.length, filters,
          cursor: pagination.cursor, nextCursor: pagination.nextCursor, isComplete: pagination.isComplete });
        const headers = { ...corsHeaders(request, env), 'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="ingobia-ledger.csv"', 'Cache-Control': 'no-store',
          'X-Accounting-Export-Generated-At': generatedAt, 'X-Accounting-Export-Row-Count': String(rows.length),
          'X-Accounting-Export-Is-Complete': String(pagination.isComplete),
          'Access-Control-Expose-Headers': 'X-Accounting-Export-Generated-At,X-Accounting-Export-Row-Count,X-Accounting-Export-Is-Complete,X-Accounting-Export-Next-Cursor' };
        if (pagination.nextCursor) headers['X-Accounting-Export-Next-Cursor'] = pagination.nextCursor;
        return new Response(`\ufeff${ctx.toCsv(rows, ['id','user_id','order_id','type','amount','reference','created_at'])}`, { status: 200, headers });
      }
      const datasets = {
        orders: ['SELECT id,customer_id,captain_id,type,status,purchase_estimate,proposed_fare,final_fare,platform_fee,created_at,completed_at FROM orders ORDER BY created_at DESC LIMIT 5000', ['id','customer_id','captain_id','type','status','purchase_estimate','proposed_fare','final_fare','platform_fee','created_at','completed_at']],
        users: ['SELECT id,role,active_role,multi_role_enabled,granted_roles,granted_role_expiries,name,phone,email,status,verification_status,vehicle_type,vehicle_plate,fee_exempt_orders,created_at FROM users ORDER BY created_at DESC LIMIT 5000', ['id','role','active_role','multi_role_enabled','granted_roles','granted_role_expiries','name','phone','email','status','verification_status','vehicle_type','vehicle_plate','fee_exempt_orders','created_at']],
        complaints: ['SELECT id,order_id,reporter_id,against_id,category,details,status,resolution_note,resolution_outcome,created_at,updated_at,resolved_at FROM complaints ORDER BY created_at DESC LIMIT 5000', ['id','order_id','reporter_id','against_id','category','details','status','resolution_note','resolution_outcome','created_at','updated_at','resolved_at']],
      };
      const [sql, columns] = datasets[adminExport[1]];
      const rows = await ctx.db.all(sql);
      await ctx.audit(user.id, 'export', adminExport[1], 'csv_exported', { rows: rows.length });
      return new Response(`\ufeff${ctx.toCsv(rows, columns)}`, { status: 200, headers: {
        ...corsHeaders(request, env), 'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="ingobia-${adminExport[1]}.csv"`, 'Cache-Control': 'no-store',
      } });
    }

    if (pathname === '/api/admin/coupons' || /^\/api\/admin\/coupons\/[^/]+$/.test(pathname)) {
      if (!['admin','developer'].includes(user.role)) throw httpError(403, 'إدارة الكوبونات للمدير والمطور فقط');
      const couponId = pathname.split('/')[4] || null;
      if (method === 'GET' && !couponId) return json(request, 200, { coupons: (await ctx.db.all('SELECT * FROM coupons ORDER BY created_at DESC LIMIT 200')).map((c) => ctx.couponView(c)) });
      if (method === 'POST' && !couponId) {
        const input = ctx.couponInput(body); const newCouponId = newId('coupon');
        try { await ctx.db.batch([
          ['INSERT INTO coupons VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', [newCouponId, input.code, input.title, input.audience, input.rewardType, input.amount, input.maxRedemptions, input.perUserLimit, input.startsAt, input.expiresAt, input.active, 0, user.id, nowIso(), nowIso()]],
          ['INSERT INTO audit_log VALUES(?,?,?,?,?,?,?)', [newId('aud'), user.id, 'coupon', newCouponId, 'created', JSON.stringify(input), nowIso()]],
        ]); } catch (e) { if (String(e.message).includes('UNIQUE')) throw httpError(409, 'كود الكوبون مستخدم قبل كده'); throw e; }
        return json(request, 201, { coupon: ctx.couponView(await ctx.db.one('SELECT * FROM coupons WHERE id=?', newCouponId)) });
      }
      const existing = couponId ? await ctx.db.one('SELECT * FROM coupons WHERE id=?', couponId) : null;
      if (!existing) throw httpError(404, 'الكوبون غير موجود');
      if (method === 'PATCH') {
        const input = ctx.couponInput(body, existing);
        if (input.maxRedemptions !== null && input.maxRedemptions < existing.redemption_count) throw httpError(422, 'الحد الأقصى أقل من مرات الاستخدام الحالية');
        try { await ctx.db.batch([
          ['UPDATE coupons SET code=?,title=?,audience=?,reward_type=?,amount=?,max_redemptions=?,per_user_limit=?,starts_at=?,expires_at=?,active=?,updated_at=? WHERE id=?',
            [input.code, input.title, input.audience, input.rewardType, input.amount, input.maxRedemptions, input.perUserLimit, input.startsAt, input.expiresAt, input.active, nowIso(), couponId]],
          ['INSERT INTO audit_log VALUES(?,?,?,?,?,?,?)', [newId('aud'), user.id, 'coupon', couponId, 'updated', JSON.stringify(input), nowIso()]],
        ]); } catch (e) { if (String(e.message).includes('UNIQUE')) throw httpError(409, 'كود الكوبون مستخدم قبل كده'); throw e; }
        return json(request, 200, { coupon: ctx.couponView(await ctx.db.one('SELECT * FROM coupons WHERE id=?', couponId)) });
      }
      if (method === 'DELETE') {
        await ctx.db.batch([
          existing.redemption_count > 0
            ? ['UPDATE coupons SET active=0, updated_at=? WHERE id=?', [nowIso(), couponId]]
            : ['DELETE FROM coupons WHERE id=?', [couponId]],
          ['INSERT INTO audit_log VALUES(?,?,?,?,?,?,?)', [newId('aud'), user.id, 'coupon', couponId, existing.redemption_count > 0 ? 'deactivated' : 'deleted', JSON.stringify({ code: existing.code }), nowIso()]],
        ]);
        return json(request, 200, { ok: true, deactivated: existing.redemption_count > 0 });
      }
      throw httpError(405, 'طريقة غير مدعومة');
    }
    if (method === 'GET' && pathname === '/api/admin/dashboard') {
      const ordersPage = pageParams(url, { limitParam: 'ordersLimit', cursorParam: 'ordersCursor' });
      const usersPage = pageParams(url, { limitParam: 'usersLimit', cursorParam: 'usersCursor' });
      // Section-scoped (Node parity): home=stat cards, users/orders=
      // that list only; overview/no-section falls through to full.
      const dashSection = url.searchParams.get('section');
      if (dashSection && !['home', 'overview', 'users', 'orders'].includes(dashSection)) {
        throw httpError(422, 'قسم الإدارة غير صحيح', 'invalid_admin_section');
      }
      if (dashSection && dashSection !== 'overview') {
        const payload = { section: dashSection, stats: {}, pagination: {} };
        if (dashSection === 'home') {
          const [pendingCaptains, ordersCount, openComplaints] = await Promise.all([
            ctx.db.one("SELECT COUNT(*) c FROM users WHERE verification_status='pending' AND (role='captain' OR (multi_role_enabled=1 AND (granted_roles LIKE '%\"captain\"%' AND (CASE WHEN granted_role_expiries IS NULL OR NOT json_valid(granted_role_expiries) THEN 1 WHEN json_extract(granted_role_expiries,'$.captain') IS NULL THEN 1 WHEN json_extract(granted_role_expiries,'$.captain') > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1)))"),
            ctx.db.one('SELECT COUNT(*) c FROM orders'),
            ctx.db.one("SELECT COUNT(*) c FROM complaints WHERE status IN ('open','reviewing')"),
          ]);
          payload.stats = { pendingCaptains: pendingCaptains.c, orders: ordersCount.c, openComplaints: openComplaints.c };
        } else if (dashSection === 'users') {
          const rows = await ctx.db.all(`SELECT * FROM users ${usersPage.cursor ? 'WHERE (created_at<? OR (created_at=? AND id<?))' : ''}
            ORDER BY created_at DESC, id DESC LIMIT ?`,
            ...(usersPage.cursor ? [usersPage.cursor[0], usersPage.cursor[0], usersPage.cursor[1]] : []), usersPage.limit + 1);
          const sliced = pageSlice(rows, usersPage.limit, (u) => [u.created_at, u.id]);
          payload.users = user.role === 'support' && !(await ctx.hasCap('accounting.view'))
            ? sliced.page.map((u) => ctx.supportUserView(u))
            : await Promise.all(sliced.page.map((u) => ctx.publicUser(u)));
          payload.pagination = { users: sliced.pagination };
          if (user.role === 'developer' && !(await ctx.hasCap('users.view'))) { delete payload.users; payload.pagination = {}; }
        } else {
          const rows = await ctx.db.all(`SELECT * FROM orders ${ordersPage.cursor ? 'WHERE (created_at<? OR (created_at=? AND id<?))' : ''}
            ORDER BY created_at DESC, id DESC LIMIT ?`,
            ...(ordersPage.cursor ? [ordersPage.cursor[0], ordersPage.cursor[0], ordersPage.cursor[1]] : []), ordersPage.limit + 1);
          const sliced = pageSlice(rows, ordersPage.limit, (o) => [o.created_at, o.id]);
          payload.orders = user.role === 'support' && !(await ctx.hasCap('accounting.view'))
            ? sliced.page.map((o) => ctx.supportOrderView(o))
            : await Promise.all(sliced.page.map((o) => ctx.orderView(o, user)));
          payload.pagination = { orders: sliced.pagination };
          if (user.role === 'developer' && !(await ctx.hasCap('users.view'))) { delete payload.orders; payload.pagination = {}; }
        }
        return json(request, 200, payload);
      }
      const [
        customers, captains, pendingCaptains, ordersCount, completedOrders,
        openComplaints, platformFees, pendingPointPurchases, disputedOrders, verificationChangesRequested, verificationRejected, openFraudFlags,
        userRows, orderRows, complaints, fraudFlags, safetyViolations, pointPurchases, audit, ledger,
      ] = await Promise.all([
        ctx.db.one("SELECT COUNT(*) c FROM users WHERE role='customer'"),
        ctx.db.one("SELECT COUNT(*) c FROM users WHERE role='captain' OR (multi_role_enabled=1 AND (granted_roles LIKE '%\"captain\"%' AND (CASE WHEN granted_role_expiries IS NULL OR NOT json_valid(granted_role_expiries) THEN 1 WHEN json_extract(granted_role_expiries,'$.captain') IS NULL THEN 1 WHEN json_extract(granted_role_expiries,'$.captain') > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1))"),
        ctx.db.one("SELECT COUNT(*) c FROM users WHERE verification_status='pending' AND (role='captain' OR (multi_role_enabled=1 AND (granted_roles LIKE '%\"captain\"%' AND (CASE WHEN granted_role_expiries IS NULL OR NOT json_valid(granted_role_expiries) THEN 1 WHEN json_extract(granted_role_expiries,'$.captain') IS NULL THEN 1 WHEN json_extract(granted_role_expiries,'$.captain') > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1)))"),
        ctx.db.one('SELECT COUNT(*) c FROM orders'),
        ctx.db.one("SELECT COUNT(*) c FROM orders WHERE status='completed'"),
        ctx.db.one("SELECT COUNT(*) c FROM complaints WHERE status IN ('open','reviewing')"),
        ctx.db.one("SELECT COALESCE(SUM(-amount),0) s FROM ledger WHERE type='platform_fee'"),
        ctx.db.one("SELECT COUNT(*) c FROM point_purchases WHERE status IN ('pending','disputed')"),
        ctx.db.one("SELECT COUNT(*) c FROM orders WHERE status='disputed'"),
        ctx.db.one("SELECT COUNT(*) c FROM users WHERE verification_status='changes_requested' AND (role='captain' OR (multi_role_enabled=1 AND (granted_roles LIKE '%\"captain\"%' AND (CASE WHEN granted_role_expiries IS NULL OR NOT json_valid(granted_role_expiries) THEN 1 WHEN json_extract(granted_role_expiries,'$.captain') IS NULL THEN 1 WHEN json_extract(granted_role_expiries,'$.captain') > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1)))"),
        ctx.db.one("SELECT COUNT(*) c FROM users WHERE verification_status='rejected' AND (role='captain' OR (multi_role_enabled=1 AND (granted_roles LIKE '%\"captain\"%' AND (CASE WHEN granted_role_expiries IS NULL OR NOT json_valid(granted_role_expiries) THEN 1 WHEN json_extract(granted_role_expiries,'$.captain') IS NULL THEN 1 WHEN json_extract(granted_role_expiries,'$.captain') > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1)))"),
        ctx.db.one("SELECT COUNT(*) c FROM fraud_flags WHERE status='open'"),
        ctx.db.all(`SELECT * FROM users ${usersPage.cursor ? 'WHERE (created_at<? OR (created_at=? AND id<?))' : ''}
          ORDER BY created_at DESC, id DESC LIMIT ?`,
          ...(usersPage.cursor ? [usersPage.cursor[0], usersPage.cursor[0], usersPage.cursor[1]] : []), usersPage.limit + 1),
        ctx.db.all(`SELECT * FROM orders ${ordersPage.cursor ? 'WHERE (created_at<? OR (created_at=? AND id<?))' : ''}
          ORDER BY created_at DESC, id DESC LIMIT ?`,
          ...(ordersPage.cursor ? [ordersPage.cursor[0], ordersPage.cursor[0], ordersPage.cursor[1]] : []), ordersPage.limit + 1),
        ctx.db.all("SELECT * FROM complaints ORDER BY CASE WHEN status IN ('open','reviewing') THEN 0 ELSE 1 END, COALESCE(sla_due_at,created_at) ASC LIMIT 100"),
        ctx.db.all('SELECT * FROM fraud_flags ORDER BY created_at DESC LIMIT 100'),
        ctx.db.all('SELECT * FROM safety_violations ORDER BY created_at DESC LIMIT 100'),
        ctx.db.all('SELECT * FROM point_purchases ORDER BY created_at DESC LIMIT 100'),
        ctx.db.all('SELECT * FROM audit_log ORDER BY created_at DESC LIMIT 100'),
        ctx.db.all('SELECT * FROM ledger ORDER BY created_at DESC LIMIT 100'),
      ]);
      const [providerEvents, phoneVerificationChallenges, notificationDeliveries] = await Promise.all([
        ctx.db.all('SELECT id,provider,event_id,event_type,entity_type,entity_id,status,received_at,processed_at FROM provider_events ORDER BY received_at DESC LIMIT 100'),
        ctx.db.all('SELECT id,user_id,phone_e164,provider,status,attempts,max_attempts,expires_at,verified_at,created_at FROM phone_verification_challenges ORDER BY created_at DESC LIMIT 100'),
        ctx.db.all('SELECT id,notification_id,user_id,device_id,channel,status,attempts,next_attempt_at,last_error,created_at,updated_at FROM notification_deliveries ORDER BY created_at DESC LIMIT 100'),
      ]);
      await ctx.expireCaptainDocuments();
      const [overdueComplaints,captainDocumentRows]=await Promise.all([ctx.db.one("SELECT COUNT(*) c FROM complaints WHERE status IN ('open','reviewing') AND COALESCE(sla_due_at, datetime(created_at,'+72 hours')) < datetime('now')"),ctx.db.all('SELECT * FROM captain_documents ORDER BY created_at DESC,id DESC LIMIT 100')]);
      const [openTrustIncidents, probationUsers, trustIncidentRows] = await Promise.all([
        ctx.db.one("SELECT COUNT(*) c FROM trust_incidents WHERE status IN ('reported','under_review')"),
        ctx.db.one("SELECT COUNT(*) c FROM users WHERE trust_probation_until IS NOT NULL AND trust_probation_until > datetime('now')"),
        ctx.db.all("SELECT * FROM trust_incidents ORDER BY CASE WHEN status IN ('reported','under_review') THEN 0 ELSE 1 END, created_at DESC LIMIT 100"),
      ]);
      const dashboardPayload = {
        stats: {
          customers: customers.c,
          captains: captains.c,
          pendingCaptains: pendingCaptains.c,
          orders: ordersCount.c,
          completedOrders: completedOrders.c,
          openComplaints: openComplaints.c, overdueComplaints: overdueComplaints.c,
          platformFees: platformFees.s,
          pendingPointPurchases: pendingPointPurchases.c,
          disputedOrders: disputedOrders.c,
          verificationChangesRequested: verificationChangesRequested.c,
          verificationRejected: verificationRejected.c,
          openFraudFlags: openFraudFlags.c,
          openTrustIncidents: openTrustIncidents.c,
          probationUsers: probationUsers.c,
        },
        users: await Promise.all(pageSlice(userRows, usersPage.limit, (u) => [u.created_at, u.id]).page.map((row) => ctx.publicUser(row))),
        orders: await Promise.all(pageSlice(orderRows, ordersPage.limit, (o) => [o.created_at, o.id]).page.map((row) => ctx.orderView(row, user))),
        pagination: { users: pageSlice(userRows, usersPage.limit, (u) => [u.created_at, u.id]).pagination,
          orders: pageSlice(orderRows, ordersPage.limit, (o) => [o.created_at, o.id]).pagination },
        complaints: complaints.map(c=>ctx.complaintView(c)), captainDocuments: captainDocumentRows.map(d=>ctx.captainDocumentView(d)),
        trustIncidents: trustIncidentRows.map((row) => ctx.trustIncidentView(row)),
        fraudFlags,
        safetyViolations,
        pointPurchases: pointPurchases.map((row) => ctx.purchaseView(row)),
        providers: ctx.providers,
        providerEvents,
        phoneVerificationChallenges,
        notificationDeliveries,
        feeTiers: await ctx.feeTiers(), coupons: (await ctx.db.all('SELECT * FROM coupons ORDER BY created_at DESC LIMIT 200')).map((c) => ctx.couponView(c)),
        audit,
        ledger,
      };
      if (user.role === 'support') delete dashboardPayload.coupons;
      if (user.role === 'support' && !(await ctx.hasCap('accounting.view'))) {
        delete dashboardPayload.stats.platformFees;
        delete dashboardPayload.stats.pendingPointPurchases;
        for (const key of ['captainDocuments','pointPurchases','providers','providerEvents','phoneVerificationChallenges','notificationDeliveries','feeTiers','coupons','audit','ledger','fraudFlags','trustIncidents','safetyViolations']) delete dashboardPayload[key];
        const visibleComplaints = await ctx.db.all("SELECT * FROM complaints WHERE assigned_to=? OR (assigned_to IS NULL AND status IN ('open','reviewing')) ORDER BY COALESCE(sla_due_at,created_at) ASC LIMIT 100", user.id);
        const orderIds = [...new Set(visibleComplaints.map((c) => c.order_id).filter(Boolean))];
        const partyIds = [...new Set(visibleComplaints.flatMap((c) => [c.reporter_id, c.against_id]).filter(Boolean))];
        dashboardPayload.complaints = visibleComplaints.map((c) => ctx.supportComplaintView(c));
        dashboardPayload.orders = orderIds.length ? (await ctx.db.all(`SELECT * FROM orders WHERE id IN (${orderIds.map(() => '?').join(',')})`, ...orderIds)).map((o) => ctx.supportOrderView(o)) : [];
        dashboardPayload.users = partyIds.length ? (await ctx.db.all(`SELECT * FROM users WHERE id IN (${partyIds.map(() => '?').join(',')})`, ...partyIds)).map((u) => ctx.supportUserView(u)) : [];
        dashboardPayload.pagination = {};
      }
      if (user.role === 'developer' && !(await ctx.hasCap('users.view'))) {
        delete dashboardPayload.stats.platformFees;
        delete dashboardPayload.stats.pendingPointPurchases;
        for (const key of ['users','orders','complaints','captainDocuments','pointPurchases','feeTiers','ledger','fraudFlags','trustIncidents','safetyViolations']) delete dashboardPayload[key];
        dashboardPayload.pagination = {};
        dashboardPayload.audit = (dashboardPayload.audit || []).map((a) => ({ created_at: a.created_at, entity: a.entity, action: a.action }));
        dashboardPayload.providerEvents = (dashboardPayload.providerEvents || []).map((e) => ({ provider: e.provider, event_type: e.event_type, status: e.status, received_at: e.received_at, processed_at: e.processed_at }));
        dashboardPayload.phoneVerificationChallenges = (dashboardPayload.phoneVerificationChallenges || []).map((e) => ({ provider: e.provider, status: e.status, attempts: e.attempts, created_at: e.created_at }));
        dashboardPayload.notificationDeliveries = (dashboardPayload.notificationDeliveries || []).map((e) => ({ channel: e.channel, status: e.status, attempts: e.attempts, created_at: e.created_at }));
      }
      return json(request, 200, dashboardPayload);
    }

    const adminUser = pathname.match(/^\/api\/admin\/users\/([^/]+)\/(verify|reject-verification|request-verification-changes|suspend|activate|lift-order-suspension|lift-trust-probation)$/);
    if (method === 'POST' && adminUser) {
      const [, userId, action] = adminUser;
      const target = await ctx.db.one('SELECT * FROM users WHERE id=?', userId);
      if (!target) throw httpError(404, 'المستخدم غير موجود');
      if (['verify','reject-verification','request-verification-changes'].includes(action)) {
        if (target.id === user.id) { const e=httpError(403,'لا يمكن مراجعة تحقق حسابك بنفسك'); e.code='self_review_forbidden'; throw e; }
        if (!hasGrantedRole(target, 'captain')) throw httpError(422, 'التحقق للكباتن فقط');
        if (target.verification_status !== 'pending') throw httpError(409, 'لا يوجد طلب تحقق بانتظار المراجعة');
        if (action === 'verify') await ctx.assertCaptainDocumentsApproved(target);
        const note = String(body.note || '').trim().slice(0, 500);
        if (action !== 'verify' && note.length < 3) throw httpError(422, 'اكتب سبب الرفض أو التعديل المطلوب');
        const next = action === 'verify' ? 'verified' : action === 'reject-verification' ? 'rejected' : 'changes_requested';
        const changed = await ctx.db.run(
          `UPDATE users SET verification_status=?, verification_note=?, verification_reviewed_at=?, verification_reviewed_by=?
           WHERE id=? AND verification_status='pending'`, next, note || null, nowIso(), user.id, userId);
        if (!changesOf(changed)) throw httpError(409, 'لا يوجد طلب تحقق بانتظار المراجعة');
        await ctx.notify(userId, next === 'verified' ? 'تم اعتماد حسابك ككابتن' : next === 'rejected' ? 'لم يتم اعتماد التحقق' : 'مطلوب تعديل بيانات التحقق', note || 'يمكنك الآن استقبال الطلبات.');
        if (next === 'verified') await ctx.maybeGrantReferral(userId);
      }
      if (action === 'suspend') {
        if (PRIVILEGED_ROLES.includes(baseRole(target)) || grantedRoles(target).some((role) => PRIVILEGED_ROLES.includes(role))) {
          throw httpError(422, 'لا يمكن إيقاف حساب له صلاحيات إدارية من هنا');
        }
        await ctx.db.batch([
          ["UPDATE users SET status='suspended' WHERE id=? AND role<>'admin'", [userId]],
          ['DELETE FROM sessions WHERE user_id=?', [userId]],
        ]);
      }
      if (action === 'activate') {
        await ctx.db.run("UPDATE users SET status='active' WHERE id=?", userId);
      }
      if (action === 'lift-order-suspension') {
        await ctx.db.run('UPDATE users SET order_suspended_until=NULL, suspension_reason=NULL WHERE id=?', userId);
      }
      if (action === 'lift-trust-probation') {
        const note = String(body.note || '').trim().slice(0, 500);
        if (note.length < 3) throw httpError(422, 'اكتب سبب رفع المتابعة');
        await ctx.db.batch([
          ['UPDATE users SET trust_probation_until=NULL, trust_restriction=?, trust_restriction_reason=NULL WHERE id=?', ['none', userId]],
          ["UPDATE trust_incidents SET probation_until=NULL, restriction='none', updated_at=? WHERE user_id=? AND status='proven'", [nowIso(), userId]],
        ]);
        await ctx.notify(userId, 'تم رفع متابعة الثقة', note);
      }
      await ctx.audit(user.id, 'user', userId, `admin_${action}`, { note: String(body.note || '').trim().slice(0, 500) || null });
      return json(request, 200, {
        user: await ctx.publicUser(await ctx.db.one('SELECT * FROM users WHERE id=?', userId)),
      });
    }


    const adminPhone = pathname.match(/^\/api\/admin\/users\/([^/]+)\/phone-verification\/(confirm|reject)$/);
    if (method === 'POST' && adminPhone) {
      const [, userId, action] = adminPhone;
      const target = await ctx.db.one('SELECT * FROM users WHERE id=?', userId);
      if (!target) throw httpError(404, 'المستخدم غير موجود');
      const phoneE164 = normalizeEgyptPhone(body.phone || target.phone);
      if (!phoneE164) throw httpError(422, 'رقم هاتف مصري صحيح مطلوب للتأكيد اليدوي');
      const note = String(body.note || '').trim().slice(0, 500);
      if (note.length < 3) throw httpError(422, 'اكتب سبب التأكيد أو الرفض اليدوي');
      if (action === 'confirm') {
        await ctx.db.batch([
          ["UPDATE users SET phone=?, phone_verified_at=?, phone_verification_status='verified' WHERE id=?", [phoneE164, nowIso(), userId]],
          ["UPDATE phone_verification_challenges SET status='verified', verified_at=?, updated_at=? WHERE user_id=? AND status IN ('pending','pending_provider')", [nowIso(), nowIso(), userId]],
        ]);
      } else {
        await ctx.db.batch([
          ["UPDATE users SET phone_verified_at=NULL, phone_verification_status='failed' WHERE id=?", [userId]],
          ["UPDATE phone_verification_challenges SET status='failed', updated_at=? WHERE user_id=? AND status IN ('pending','pending_provider')", [nowIso(), userId]],
        ]);
      }
      await ctx.audit(user.id, 'phone_verification', userId, `admin_${action}`, { note, method: 'manual_admin_fallback' });
      await ctx.notify(userId, action === 'confirm' ? 'تم توثيق رقم هاتفك' : 'لم يتم توثيق رقم هاتفك', note);
      return json(request, 200, { user: await ctx.publicUser(await ctx.db.one('SELECT * FROM users WHERE id=?', userId)) });
    }

    const adminPurchase = pathname.match(/^\/api\/admin\/point-purchases\/([^/]+)\/(confirm|reject|fail|expire|refund|dispute)$/);
    if (method === 'POST' && adminPurchase) {
      const [, purchaseId, action] = adminPurchase;
      await ctx.expirePointPurchases(purchaseId);
      const purchase = await ctx.db.one('SELECT * FROM point_purchases WHERE id=?', purchaseId);
      if (!purchase) throw httpError(404, 'طلب الشراء غير موجود');
      if (purchase.captain_id === user.id) {
        throw httpError(403, 'لا يمكنك تأكيد أو مراجعة شراء نقاطك بنفسك', 'self_purchase_review_forbidden');
      }
      const note = String(body.note || '').trim().slice(0, 500);
      const reference = body.transferReference || body.paymentReference || null;
      let changed = false;
      if (action === 'confirm') {
        if (purchase.status === 'confirmed') {
          const transferReference = ctx.cleanPurchaseReference(reference);
          if (!ctx.validPurchaseReference(transferReference)) throw httpError(422, 'مرجع التحويل مطلوب لتأكيد الشراء يدويًا', 'transfer_reference_required');
          if (purchase.transfer_reference && purchase.transfer_reference !== transferReference) throw httpError(409, 'مرجع التحويل لا يطابق التأكيد السابق', 'transfer_reference_mismatch');
        } else changed = await ctx.confirmPointPurchase(purchase, user.id, 'manual_admin_fallback', reference);
      } else {
        if (['reject', 'fail', 'dispute', 'refund'].includes(action) && note.length < 3) {
          throw httpError(422, 'اكتب سبب الإجراء', 'purchase_action_reason_required');
        }
        changed = (await ctx.transitionPointPurchase(purchase, user.id, action, { reason: note, reference })).changed;
      }
      if (changed) await ctx.audit(user.id, 'point_purchase', purchaseId, `admin_${action}`, {
        points: purchase.points, amount: purchase.amount, method: 'manual_admin_fallback', note: note || null,
      });
      return json(request, 200, {
        purchase: ctx.purchaseView(await ctx.db.one('SELECT * FROM point_purchases WHERE id=?', purchaseId)),
      });
    }

    if (method === 'POST' && pathname === '/api/admin/fee-tiers') {
      const minFare = money(body.minFare);
      const maxFare = body.maxFare === null || body.maxFare === '' || body.maxFare === undefined
        ? null : money(body.maxFare);
      const fee = money(body.fee);
      if (minFare === null || fee === null || minFare < MIN_CAPTAIN_FARE || fee < 0
        || (maxFare !== null && maxFare < minFare)) {
        throw httpError(422, 'بيانات شريحة الرسوم غير صحيحة');
      }
      const tiers = await ctx.feeTiers();
      const overlap = tiers.some(
        (t) => minFare <= (t.maxFare ?? Infinity) && (maxFare ?? Infinity) >= t.minFare,
      );
      if (overlap) throw httpError(409, 'الشريحة تتداخل مع شريحة نشطة');
      const tierId = newId('tier');
      await ctx.db.run(
        'INSERT INTO fee_tiers VALUES(?,?,?,?,1,?,?)',
        tierId, minFare, maxFare, fee, user.id, nowIso(),
      );
      ctx._feeTiers = null;
      await ctx.audit(user.id, 'fee_tier', tierId, 'created', { minFare, maxFare, fee });
      return json(request, 201, { feeTiers: await ctx.feeTiers() });
    }

    const adminFeeTier = pathname.match(/^\/api\/admin\/fee-tiers\/([^/]+)\/deactivate$/);
    if (method === 'POST' && adminFeeTier) {
      const tier = await ctx.db.one('SELECT * FROM fee_tiers WHERE id=? AND active=1', adminFeeTier[1]);
      if (!tier) throw httpError(404, 'شريحة الرسوم غير موجودة أو غير نشطة');
      await ctx.db.run('UPDATE fee_tiers SET active=0 WHERE id=? AND active=1', tier.id);
      ctx._feeTiers = null;
      await ctx.audit(user.id, 'fee_tier', tier.id, 'deactivated', { minFare: tier.min_fare, maxFare: tier.max_fare, fee: tier.fee });
      return json(request, 200, { feeTiers: await ctx.feeTiers() });
    }

    const adminDocument=pathname.match(/^\/api\/admin\/documents\/([^/]+)$/);
    if(adminDocument&&method==='GET'){
      let doc=await ctx.db.one('SELECT * FROM captain_documents WHERE id=?',adminDocument[1]);
      if(!doc)throw httpError(404,'المستند غير موجود');
      if(doc.captain_id===user.id){const e=httpError(403,'لا يمكن مراجعة مستندات حسابك بنفسك');e.code='self_review_forbidden';throw e;}
      await ctx.expireCaptainDocuments(doc.captain_id);
      doc=await ctx.db.one('SELECT * FROM captain_documents WHERE id=?',doc.id);
      await ctx.audit(user.id,'captain_document',doc.id,'viewed_by_admin',{captainId:doc.captain_id,documentType:doc.document_type,status:doc.status});
      return json(request,200,{document:{...ctx.captainDocumentView(doc),dataUrl:doc.data_url}});
    }
    const adminDocumentReview=pathname.match(/^\/api\/admin\/documents\/([^/]+)\/review$/);
    if(adminDocumentReview&&method==='POST'){
      let doc=await ctx.db.one('SELECT * FROM captain_documents WHERE id=?',adminDocumentReview[1]);
      if(!doc)throw httpError(404,'المستند غير موجود');
      if(doc.captain_id===user.id){const e=httpError(403,'لا يمكن مراجعة مستندات حسابك بنفسك');e.code='self_review_forbidden';throw e;}
      await ctx.expireCaptainDocuments(doc.captain_id);
      doc=await ctx.db.one('SELECT * FROM captain_documents WHERE id=?',doc.id);
      if(doc.status!=='pending'){const e=httpError(409,'هذا المستند لم يعد بانتظار المراجعة');e.code='document_not_pending';throw e;}
      const status=String(body.status||'');
      if(!['approved','rejected'].includes(status))throw httpError(422,'حالة مراجعة المستند غير صحيحة');
      const note=String(body.note||'').trim().slice(0,500)||null;
      if(status==='rejected'&&!note)throw httpError(422,'اكتب سبب رفض المستند');
      let expiresAt=null;
      if(body.expiresAt!==undefined&&body.expiresAt!==null&&body.expiresAt!==''){
        const parsed=new Date(body.expiresAt);
        if(!Number.isFinite(parsed.getTime())||parsed.getTime()<=Date.now())throw httpError(422,'تاريخ انتهاء المستند يجب أن يكون في المستقبل');
        expiresAt=parsed.toISOString();
      }
      if(status==='rejected')expiresAt=null;
      const changed=await ctx.db.run("UPDATE captain_documents SET status=?,review_note=?,reviewed_by=?,reviewed_at=?,expires_at=?,updated_at=? WHERE id=? AND status='pending'",status,note,user.id,nowIso(),expiresAt,nowIso(),doc.id);
      if(!changesOf(changed)){const e=httpError(409,'هذا المستند لم يعد بانتظار المراجعة');e.code='document_not_pending';throw e;}
      await ctx.audit(user.id,'captain_document',doc.id,`review:${status}`,{captainId:doc.captain_id,documentType:doc.document_type,previousStatus:'pending',note,expiresAt});
      await ctx.notify(doc.captain_id,'مراجعة مستند التحقق',status==='approved'?'تم قبول مستند التحقق.':`تم رفض مستند التحقق: ${note}`);
      return json(request,200,{document:ctx.captainDocumentView(await ctx.db.one('SELECT * FROM captain_documents WHERE id=?',doc.id))});
    }
    if (method === 'POST' && pathname === '/api/admin/incidents') {
      const target = await ctx.db.one('SELECT * FROM users WHERE id=?', body.userId);
      if (!target || PRIVILEGED_ROLES.includes(baseRole(target)) || grantedRoles(target).some((role) => PRIVILEGED_ROLES.includes(role))) throw httpError(422, 'اختر عميلًا أو كابتنًا صحيحًا');
      const type = String(body.type || 'other');
      const severity = String(body.severity || trustIncidentClassification(type).severity);
      if (!TRUST_INCIDENT_TYPES.includes(type)) throw httpError(422, 'نوع الواقعة غير صحيح');
      if (!TRUST_SEVERITIES.includes(severity)) throw httpError(422, 'خطورة الواقعة غير صحيحة');
      const details = String(body.details || '').trim();
      if (details.length < 3 || details.length > 2000) throw httpError(422, 'اكتب تفاصيل الواقعة من 3 إلى 2000 حرف');
      let orderId = body.orderId || null;
      if (orderId) {
        const order = await ctx.db.one('SELECT id FROM orders WHERE id=?', orderId);
        if (!order) throw httpError(404, 'الطلب غير موجود');
      }
      const incidentId = newId('inc');
      const stamp = nowIso();
      await ctx.db.run(
        `INSERT INTO trust_incidents(id,user_id,reporter_id,order_id,complaint_id,type,severity,status,details,evidence_note,created_at,updated_at)
         VALUES(?,?,?,?,NULL,?,?,'reported',?,?,?,?)`,
        incidentId, target.id, user.id, orderId, type, severity, details,
        String(body.evidenceNote || '').trim().slice(0, 1000) || null, stamp, stamp,
      );
      await ctx.audit(user.id, 'trust_incident', incidentId, 'created_by_admin', { userId: target.id, type, severity, orderId });
      let incident = await ctx.db.one('SELECT * FROM trust_incidents WHERE id=?', incidentId);
      if (body.decision === 'proven') {
        incident = await ctx.applyTrustIncidentDecision(incident, user, 'proven', body);
      }
      return json(request, 201, {
        incident: incident.user_id ? ctx.trustIncidentView(incident) : incident,
        user: await ctx.publicUser(await ctx.db.one('SELECT * FROM users WHERE id=?', target.id), { includeTrustReason: true }),
      });
    }
    const adminIncidentReview = pathname.match(/^\/api\/admin\/incidents\/([^/]+)\/review$/);
    if (method === 'POST' && adminIncidentReview) {
      const incident = await ctx.db.one('SELECT * FROM trust_incidents WHERE id=?', adminIncidentReview[1]);
      if (!incident) throw httpError(404, 'الواقعة غير موجودة');
      const decision = String(body.decision || '');
      if (!['under_review', 'proven', 'rejected', 'resolved'].includes(decision)) throw httpError(422, 'قرار مراجعة الواقعة غير صحيح');
      const updated = await ctx.applyTrustIncidentDecision(incident, user, decision, body);
      if (incident.complaint_id) {
        const terminal = ['proven', 'rejected', 'resolved'].includes(decision);
        await ctx.db.run(
          `UPDATE complaints SET status=?, resolution_note=?, resolved_by=?, resolved_at=?, first_response_at=COALESCE(first_response_at,?), updated_at=? WHERE id=?`,
          terminal ? decision : 'reviewing',
          terminal ? String(body.note || '').trim().slice(0, 1000) : null,
          terminal ? user.id : null, terminal ? nowIso() : null, nowIso(), nowIso(), incident.complaint_id,
        );
      }
      return json(request, 200, {
        incident: updated,
        user: await ctx.publicUser(await ctx.db.one('SELECT * FROM users WHERE id=?', incident.user_id), { includeTrustReason: true }),
      });
    }
    const adminComplaint = pathname.match(/^\/api\/admin\/complaints\/([^/]+)\/status$/);
    if (method === 'POST' && adminComplaint) {
      const status = body.status;
      if (!['open', 'reviewing', 'proven', 'rejected', 'resolved'].includes(status)) {
        throw httpError(422, 'حالة شكوى غير صحيحة');
      }
      const complaint = await ctx.db.one('SELECT * FROM complaints WHERE id=?', adminComplaint[1]);
      if (!complaint) throw httpError(404, 'الشكوى غير موجودة');
      if (user.role === 'support' && !(await ctx.hasCap('trust.manage')) && (status !== 'reviewing' || body.outcome)) throw httpError(403, 'خدمة العملاء تراجع الشكوى فقط، والقرار النهائي للإدارة');
      if (user.role === 'support' && complaint.assigned_to && complaint.assigned_to !== user.id) throw httpError(403, 'الشكوى مسندة لموظف دعم آخر');
      const terminal = ['proven','rejected','resolved'].includes(status);
      const note = String(body.note || '').trim().slice(0, 1000);
      if (terminal && note.length < 3) throw httpError(422, 'اكتب ملخص قرار الإدارة');
      const outcome = body.outcome || null;
      if (outcome && !['resume','cancel'].includes(outcome)) throw httpError(422, 'نتيجة النزاع غير صحيحة');
      await ctx.db.run(
        `UPDATE complaints SET status=?, resolution_note=?, resolution_outcome=?, resolved_by=?, resolved_at=?, first_response_at=COALESCE(first_response_at,?), assigned_to=COALESCE(assigned_to,?), assigned_at=COALESCE(assigned_at,?), updated_at=? WHERE id=?`,
        status, terminal ? note : complaint.resolution_note, outcome, terminal ? user.id : complaint.resolved_by,
        terminal ? nowIso() : complaint.resolved_at, nowIso(), user.role === 'support' ? user.id : complaint.assigned_to,
        user.role === 'support' ? nowIso() : complaint.assigned_at, nowIso(), complaint.id);
      let order = complaint.order_id ? await ctx.db.one('SELECT * FROM orders WHERE id=?', complaint.order_id) : null;
      if (terminal && complaint.category === 'dispute' && order?.status === 'disputed') {
        const nextStatus = outcome === 'cancel' ? 'cancelled' : (order.pre_dispute_status || (order.captain_id ? 'captain_selected' : 'published'));
        await ctx.db.run('UPDATE orders SET status=?, cancelled_by=?, pre_dispute_status=NULL, updated_at=? WHERE id=? AND status=?',
          nextStatus, nextStatus === 'cancelled' ? user.id : order.cancelled_by, nowIso(), order.id, 'disputed');
        if (nextStatus === 'cancelled') await ctx.db.run("UPDATE offers SET status='rejected', updated_at=? WHERE order_id=? AND status='pending'", nowIso(), order.id);
        await ctx.db.run("UPDATE delivery_confirmation_codes SET status='superseded', updated_at=? WHERE order_id=? AND status IN ('frozen','locked')", nowIso(), order.id);
        await ctx.audit(user.id, 'order', order.id, 'dispute_resolved', { complaintId: complaint.id, status, outcome: outcome || 'resume', nextStatus, note });
        order = await ctx.db.one('SELECT * FROM orders WHERE id=?', order.id);
      }
      await ctx.audit(user.id, 'complaint', complaint.id, `status:${status}`, { note: note || null, outcome });
      if(status==='reviewing')await ctx.notify(complaint.reporter_id,'بدأت مراجعة الشكوى','شكواك قيد المراجعة الآن.',complaint.order_id);
      if (terminal) {
        await ctx.notify(complaint.reporter_id, 'قرار الإدارة في الشكوى', note, complaint.order_id);
        if (complaint.against_id && complaint.against_id !== complaint.reporter_id) await ctx.notify(complaint.against_id, 'قرار الإدارة في الشكوى', note, complaint.order_id);
      }
      let trustIncident = null;
      if (user.role !== 'support' && complaint.against_id) {
        trustIncident = await ctx.createTrustIncidentFromComplaint(await ctx.db.one('SELECT * FROM complaints WHERE id=?', complaint.id));
        if (trustIncident && status === 'reviewing' && trustIncident.status === 'reported') {
          trustIncident = await ctx.applyTrustIncidentDecision(trustIncident, user, 'under_review', { note: note || 'بدأت مراجعة الشكوى' });
        } else if (trustIncident && terminal && trustIncident.status !== status) {
          trustIncident = await ctx.applyTrustIncidentDecision(trustIncident, user, status, { ...body, note });
        }
      }
      return json(request, 200, user.role === 'support' ? { ok: true, complaint: ctx.supportComplaintView(await ctx.db.one('SELECT * FROM complaints WHERE id=?', complaint.id)), order: order ? ctx.supportOrderView(order) : null } : { ok: true, complaint: ctx.complaintView(await ctx.db.one('SELECT * FROM complaints WHERE id=?', complaint.id)), trustIncident: trustIncident ? (trustIncident.user_id ? ctx.trustIncidentView(trustIncident) : trustIncident) : null, order: order ? await ctx.orderView(order, user) : null });
    }
  }

  throw httpError(404, 'المسار غير موجود');
}

export default {
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(processNominatimCacheCleanup(env).catch((error) => {
      console.error(JSON.stringify({ level: 'error', code: error?.code || 'nominatim_cache_cleanup_failed',
        error: 'Nominatim cache cleanup failed' }));
    }));
    ctx.waitUntil(processPointPurchaseExpiry(env).catch((error) => {
      console.error(JSON.stringify({ level: 'error', code: error?.code || 'point_purchase_expiry_failed',
        error: 'Point purchase expiry failed' }));
    }));
    ctx.waitUntil(processNotificationDeliveries(env).catch((error) => {
      console.error(JSON.stringify({ level: 'error', code: error?.code || 'fcm_worker_failed',
        error: 'FCM outbox processing failed' }));
    }));
  },
  async fetch(request, env) {
    try {
      return await handleRequest(request, env);
    } catch (error) {
      const status = error.status || 500;
      const requestId = requestIds.get(request) || crypto.randomUUID();
      if (status >= 500) console.error(JSON.stringify({
        level: 'error', requestId, method: request.method,
        path: new URL(request.url).pathname, status, code: error.code || 'internal_error', error: error.message,
      }));
      const headers = {};
      if (error.retryAfter) headers['Retry-After'] = String(error.retryAfter);
      if (error.rateLimit) {
        headers['X-RateLimit-Limit'] = String(error.rateLimit.limit);
        headers['X-RateLimit-Remaining'] = String(error.rateLimit.remaining);
        headers['X-RateLimit-Reset'] = String(error.rateLimit.reset);
      }
      return json(request, status, {
        error: publicErrorMessage(error, status), requestId,
        ...(error.code ? { code: error.code } : {}), ...(error.orderSuspension ? { orderSuspension: error.orderSuspension } : {}), ...(error.deliveryConfirmation ? { deliveryConfirmation: error.deliveryConfirmation } : {}), ...(error.config ? { config: error.config } : {}), ...(error.blockers ? { blockers: error.blockers } : {}), ...(error.missingDocuments ? { missingDocuments: error.missingDocuments, documentStatuses: error.documentStatuses } : {}),
      }, headers, env);
    }
  },
};

// deploy trigger 2026-12-30
