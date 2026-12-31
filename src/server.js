'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const domain = require('./domain');
const { verifyFirebaseGoogleIdToken } = require('./firebase-auth');
const providers = require('./providers');

const ROOT = path.join(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const nowIso = () => new Date().toISOString();
const id = (prefix) => `${prefix}_${crypto.randomUUID()}`;
const sha256 = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');
// Keyset (cursor) pagination: the cursor is the last row's sort key + id,
// so pages stay stable and index-backed while new rows arrive — no OFFSET
// scan and no skipped/duplicated rows between pages.
function encodeCursor(values) {
  return Buffer.from(JSON.stringify(values), 'utf8').toString('base64url');
}
function decodeCursor(raw, arity) {
  if (!raw) return null;
  try {
    const values = JSON.parse(Buffer.from(String(raw), 'base64url').toString('utf8'));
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
// Rows are fetched limit+1; the extra row only proves another page exists.
function pageSlice(rows, limit, keyOf) {
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  return { page, pagination: { limit, hasMore,
    nextCursor: hasMore && page.length ? encodeCursor(keyOf(page[page.length - 1])) : null } };
}
const APP_VERSION = process.env.APP_VERSION || require('../package.json').version || '0.1.0';
const BUILD_SHA = process.env.BUILD_SHA || process.env.GIT_SHA || process.env.CF_PAGES_COMMIT_SHA || null;
const androidAppConfig = () => ({
  latestVersionCode: Number(process.env.ANDROID_LATEST_VERSION_CODE || 4),
  latestVersionName: process.env.ANDROID_LATEST_VERSION_NAME || '1.3',
  downloadUrl: process.env.ANDROID_DOWNLOAD_URL || 'https://ingobia.pages.dev/download/captain-ingobia.apk',
});
const RATE_LIMITS = {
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
const API_CSP = "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const WEB_CSP = [
  "default-src 'self'", "base-uri 'self'", "object-src 'none'", "frame-ancestors 'none'",
  "form-action 'self' https://accounts.google.com https://captain-ingobia.firebaseapp.com",
  "script-src 'self' https://www.gstatic.com https://apis.google.com 'sha256-S5K8f2MNWKCbAHE6XC3vZAFjs7KfkUfeZdYgbCLH37g='",
  "style-src 'self' https://fonts.googleapis.com 'unsafe-inline'",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob:",
  "connect-src 'self' https://captain-ingobia-api.a7med3bker.workers.dev https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.googleapis.com https://apis.google.com https://captain-ingobia.firebaseapp.com",
  "frame-src 'self' https://accounts.google.com https://captain-ingobia.firebaseapp.com",
  "worker-src 'self'", "manifest-src 'self'",
].join('; ');
// Explicit origins only: no wildcard/preview-subdomain trust. Extra exact
// origins (e.g. a named preview) go in CORS_ALLOWED_ORIGINS, comma-separated.
// https://localhost + capacitor://localhost are the Capacitor Android/iOS
// WebView origins (Bearer auth); http://localhost:* is development only.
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
function allowedCorsOrigin(origin) {
  if (!origin || !isExactOrigin(origin)) return null;
  if (EXPLICIT_CORS_ORIGINS.has(origin)) return origin;
  const configured = String(process.env.CORS_ALLOWED_ORIGINS || '').split(',').map((v) => v.trim()).filter(Boolean);
  if (configured.includes(origin)) return origin;
  if (process.env.NODE_ENV !== 'production') {
    const url = new URL(origin);
    if (['localhost', '127.0.0.1'].includes(url.hostname)
      && ['http:', 'https:'].includes(url.protocol)) return origin;
  }
  return null;
}
// CSRF-style guard: a browser mutation carrying a disallowed Origin is
// rejected outright (CORS alone only hides the response). Requests without
// Origin (Android Bearer, server-to-server) and signed payment webhooks pass.
function mutationOriginAllowed(method, pathname, origin) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return true;
  if (!origin) return true;
  if (/^\/api\/webhooks\//.test(pathname)) return true;
  return Boolean(allowedCorsOrigin(origin));
}
// Refresh-token transport split: browsers only ever receive the refresh
// credential as an HttpOnly cookie (never JSON/localStorage, so XSS cannot
// read it). The Android app (Capacitor WebView origin, or a non-browser
// client declaring itself with no Origin to forge) uses the Bearer path and
// stores the refresh token in the Android Keystore. A browser fetch always
// carries its real Origin, so page script cannot impersonate the app by
// adding the header.
const NATIVE_CLIENT_ORIGINS = new Set(['https://localhost', 'capacitor://localhost']);
function isNativeTokenClient(origin, clientHeader) {
  return NATIVE_CLIENT_ORIGINS.has(origin) || (!origin && clientHeader === 'android');
}
function nativeTokenClient(req) {
  return isNativeTokenClient(req?.headers?.origin, req?.headers?.['x-ingobia-client']);
}
// A rotated-out refresh token replayed inside this window is treated as a
// concurrent-refresh race (two tabs/devices), not theft: the loser gets a
// retryable 409 and the device session survives. After the window it is a
// theft signal and only that device session is revoked.
const REFRESH_REUSE_GRACE_MS = 60 * 1000;
const SESSION_IDLE_MS = 1000 * 60 * 60 * 24 * 30;
const SESSION_ABSOLUTE_MS = 1000 * 60 * 60 * 24 * 180;
const REFRESH_ABSOLUTE_MS = SESSION_ABSOLUTE_MS;
const REFRESH_COOKIE = '__Host-ingobia_refresh';
const LEGACY_REFRESH_COOKIE = 'ingobia_refresh';
const CAPABILITY_CATALOG = [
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
const CAPABILITY_KEYS = CAPABILITY_CATALOG.map(([key]) => key);
const ROLE_CAPABILITY_DEFAULTS = {
  admin: CAPABILITY_KEYS.filter((k) => !['capabilities.manage','system.manage','settings.manage'].includes(k)),
  support: ['dashboard.view','users.view_limited','users.ban','orders.view_limited','orders.manage','complaints.view','complaints.manage','support.view','support.reply','support.assign','support.notes','support.manage','support.contact','support.escalate','fees.adjust','notifications.send','rank.view'],
  developer: CAPABILITY_KEYS,
};
const CAPABILITY_GRANT_MAX_MS = 90 * 24 * 60 * 60 * 1000;
const FEE_RELIEF_LEDGER_TYPES = ['fee_waiver','fee_reduction','fee_refund','fee_adjustment','fee_exemption_applied'];

const SESSION_COOKIE = '__Host-ingobia_session';
const LEGACY_SESSION_COOKIE = 'ingobia_session';

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt:${salt}:${hash}`;
}
function verifyPassword(password, stored) {
  const [, salt, expected] = String(stored || '').split(':');
  if (!salt || !expected) return false;
  const actual = crypto.scryptSync(String(password), salt, 64);
  return crypto.timingSafeEqual(actual, Buffer.from(expected, 'hex'));
}
function referralCode() {
  return `ING-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}
const SWITCHABLE_ROLES = ['customer', 'captain', 'admin', 'support', 'developer'];
const PRIVILEGED_ROLES = ['admin', 'support', 'developer'];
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
function grantedRoles(user, now = Date.now()) {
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
function baseRole(user) { return user?.base_role || user?.role || 'customer'; }
function effectiveRole(user, sessionRole) {
  if (!user) return null;
  const granted = grantedRoles(user);
  // Per-session role wins; it must still be granted (or the base role), so a
  // revoked grant demotes live sessions immediately instead of lingering.
  if (SWITCHABLE_ROLES.includes(sessionRole)
    && (sessionRole === baseRole(user) || granted.includes(sessionRole))) return sessionRole;
  return granted.includes(user.active_role) ? user.active_role : baseRole(user);
}
function withEffectiveRole(user, sessionRole) {
  if (!user) return null;
  const role = effectiveRole(user, sessionRole);
  return { ...user, base_role: baseRole(user), role, active_role: role };
}
function hasGrantedRole(user, role) {
  return baseRole(user) === role || grantedRoles(user).includes(role);
}

function initDb(dbPath, options = {}) {
  if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, role TEXT NOT NULL CHECK(role IN ('customer','captain','admin')),
      name TEXT NOT NULL, phone TEXT NOT NULL UNIQUE, email TEXT UNIQUE,
      password_hash TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active',
      verification_status TEXT NOT NULL DEFAULT 'not_required',
      vehicle_type TEXT, vehicle_plate TEXT, gender TEXT, order_suspended_until TEXT, suspension_reason TEXT, verification_document_reference TEXT, verification_note TEXT, verification_reviewed_at TEXT, verification_reviewed_by TEXT, referral_code TEXT UNIQUE, referred_by TEXT,
      fee_exempt_orders INTEGER NOT NULL DEFAULT 0, fare_credit_balance REAL NOT NULL DEFAULT 0,
      phone_verified_at TEXT, phone_verification_status TEXT NOT NULL DEFAULT 'unverified', deleted_at TEXT, trust_probation_until TEXT, trust_restriction TEXT NOT NULL DEFAULT 'none', trust_restriction_reason TEXT,
      multi_role_enabled INTEGER NOT NULL DEFAULT 0, granted_roles TEXT, granted_role_expiries TEXT, active_role TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS auth_identities (
      provider TEXT NOT NULL, subject TEXT NOT NULL,
      user_id TEXT NOT NULL REFERENCES users(id), email TEXT NOT NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      PRIMARY KEY(provider, subject), UNIQUE(provider, user_id)
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
      expires_at TEXT NOT NULL, created_at TEXT NOT NULL,
      active_role TEXT, last_seen_at TEXT
    );
    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY, customer_id TEXT NOT NULL REFERENCES users(id), captain_id TEXT REFERENCES users(id),
      type TEXT NOT NULL, place_name TEXT NOT NULL, pickup_address TEXT NOT NULL, dropoff_address TEXT NOT NULL,
      pickup_lat REAL, pickup_lng REAL, dropoff_lat REAL, dropoff_lng REAL,
      pickup_pin_confirmed INTEGER NOT NULL DEFAULT 0, dropoff_pin_confirmed INTEGER NOT NULL DEFAULT 0, pickup_accuracy REAL, dropoff_accuracy REAL,
      details TEXT NOT NULL, quantity TEXT, notes TEXT,
      purchase_estimate REAL NOT NULL, proposed_fare REAL NOT NULL, final_fare REAL,
      actual_purchase_amount REAL, invoice_data TEXT, substitute_text TEXT,
      price_approval_status TEXT NOT NULL DEFAULT 'not_needed',
      status TEXT NOT NULL DEFAULT 'published', promised_minutes INTEGER,
      passenger_count INTEGER, vehicle_preference TEXT, ride_vehicle_type TEXT, preferred_captain_gender TEXT DEFAULT 'any', passenger_gender TEXT, passenger_relationship TEXT, passenger_name TEXT, passenger_phone TEXT, recipient_name TEXT, recipient_phone TEXT, stops TEXT,
      platform_fee REAL, standard_platform_fee REAL, fee_exempt_applied INTEGER NOT NULL DEFAULT 0, fare_credit_applied REAL NOT NULL DEFAULT 0,
      cancelled_by TEXT, pre_dispute_status TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, completed_at TEXT
    );
    CREATE TABLE IF NOT EXISTS saved_passengers (
      id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id), name TEXT NOT NULL,
      relationship TEXT NOT NULL, gender TEXT NOT NULL, phone TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS saved_addresses (
      id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id),
      label TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'other' CHECK(kind IN ('home','work','other')),
      address TEXT NOT NULL, lat REAL, lng REAL,
      pin_confirmed INTEGER NOT NULL DEFAULT 0, notes TEXT,
      is_default INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_saved_addresses_owner ON saved_addresses(owner_id, is_default DESC, updated_at DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_saved_addresses_one_default ON saved_addresses(owner_id) WHERE is_default = 1;
    CREATE TABLE IF NOT EXISTS offers (
      id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id), captain_id TEXT NOT NULL REFERENCES users(id),
      kind TEXT NOT NULL CHECK(kind IN ('accept','negotiate')), fare REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending', idempotency_key TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS safety_violations (
      id TEXT PRIMARY KEY, captain_id TEXT NOT NULL REFERENCES users(id), order_id TEXT REFERENCES orders(id),
      type TEXT NOT NULL, reason TEXT NOT NULL, suspended_until TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS negotiation_usage (
      captain_id TEXT NOT NULL, date_key TEXT NOT NULL, free_used INTEGER NOT NULL DEFAULT 0,
      paid_used INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(captain_id,date_key)
    );
    CREATE TABLE IF NOT EXISTS point_wallets (
      captain_id TEXT PRIMARY KEY, balance INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS point_purchases (
      id TEXT PRIMARY KEY, captain_id TEXT NOT NULL, points INTEGER NOT NULL, amount REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending', payment_reference TEXT, confirmed_by TEXT,
      provider TEXT, provider_checkout_id TEXT, provider_status TEXT,
      currency TEXT NOT NULL DEFAULT 'EGP', idempotency_key TEXT UNIQUE,
      checkout_url TEXT, expires_at TEXT, confirmed_at TEXT,
      transfer_reference TEXT, status_reason TEXT, refunded_at TEXT, disputed_at TEXT, fulfillment_token TEXT,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS provider_events (
      id TEXT PRIMARY KEY, provider TEXT NOT NULL, event_id TEXT NOT NULL,
      event_type TEXT NOT NULL, entity_type TEXT, entity_id TEXT,
      payload_hash TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'received',
      received_at TEXT NOT NULL, processed_at TEXT, UNIQUE(provider,event_id)
    );
    CREATE TABLE IF NOT EXISTS phone_verification_challenges (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
      phone_e164 TEXT NOT NULL, phone_hash TEXT NOT NULL, code_hash TEXT,
      provider TEXT, provider_message_id TEXT,
      status TEXT NOT NULL DEFAULT 'pending_provider',
      attempts INTEGER NOT NULL DEFAULT 0, max_attempts INTEGER NOT NULL DEFAULT 5,
      expires_at TEXT NOT NULL, verified_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS push_devices (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
      provider TEXT NOT NULL DEFAULT 'fcm', platform TEXT NOT NULL,
      token TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'active', last_seen_at TEXT NOT NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS notification_deliveries (
      id TEXT PRIMARY KEY, notification_id TEXT NOT NULL REFERENCES notifications(id),
      user_id TEXT NOT NULL REFERENCES users(id), device_id TEXT REFERENCES push_devices(id),
      channel TEXT NOT NULL DEFAULT 'fcm', status TEXT NOT NULL DEFAULT 'pending_provider',
      provider_message_id TEXT, attempts INTEGER NOT NULL DEFAULT 0,
      next_attempt_at TEXT, last_error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      UNIQUE(notification_id,device_id,channel)
    );
    CREATE TABLE IF NOT EXISTS ledger (
      id TEXT PRIMARY KEY, user_id TEXT, order_id TEXT, type TEXT NOT NULL, amount REAL NOT NULL,
      reference TEXT NOT NULL UNIQUE, metadata TEXT, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS audit_log (
      id TEXT PRIMARY KEY, actor_id TEXT, entity TEXT NOT NULL, entity_id TEXT NOT NULL,
      action TEXT NOT NULL, metadata TEXT, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
      order_id TEXT, is_read INTEGER NOT NULL DEFAULT 0, read_at TEXT, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ratings (
      id TEXT PRIMARY KEY, order_id TEXT NOT NULL, rater_id TEXT NOT NULL, ratee_id TEXT NOT NULL,
      stars INTEGER NOT NULL CHECK(stars BETWEEN 1 AND 5), tags TEXT, comment TEXT,
      created_at TEXT NOT NULL, UNIQUE(order_id,rater_id)
    );
    CREATE TABLE IF NOT EXISTS complaints (
      id TEXT PRIMARY KEY, order_id TEXT, reporter_id TEXT NOT NULL, against_id TEXT,
      category TEXT NOT NULL, details TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', resolution_note TEXT, resolution_outcome TEXT, resolved_by TEXT, resolved_at TEXT, sla_due_at TEXT, first_response_at TEXT, assigned_to TEXT, assigned_at TEXT,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS consent_records (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), document TEXT NOT NULL,
      version TEXT NOT NULL, source TEXT NOT NULL, accepted_at TEXT NOT NULL,
      UNIQUE(user_id,document,version)
    );
    CREATE TABLE IF NOT EXISTS captain_documents (
      id TEXT PRIMARY KEY, captain_id TEXT NOT NULL REFERENCES users(id), document_type TEXT NOT NULL,
      file_name TEXT, mime_type TEXT NOT NULL, size_bytes INTEGER NOT NULL, sha256 TEXT NOT NULL,
      data_url TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', review_note TEXT,
      reviewed_by TEXT, reviewed_at TEXT, expires_at TEXT, superseded_at TEXT,
      image_width INTEGER, image_height INTEGER, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS fee_tiers (
      id TEXT PRIMARY KEY, min_fare REAL NOT NULL, max_fare REAL, fee REAL NOT NULL,
      active INTEGER NOT NULL DEFAULT 1, created_by TEXT, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS referral_rewards (
      id TEXT PRIMARY KEY, referrer_id TEXT NOT NULL, referred_id TEXT NOT NULL UNIQUE,
      exempt_orders INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'granted', created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS trust_incidents (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), reporter_id TEXT REFERENCES users(id),
      order_id TEXT REFERENCES orders(id), complaint_id TEXT UNIQUE REFERENCES complaints(id),
      type TEXT NOT NULL, severity TEXT NOT NULL DEFAULT 'minor', status TEXT NOT NULL DEFAULT 'reported',
      details TEXT NOT NULL, evidence_note TEXT, review_note TEXT, reviewed_by TEXT, reviewed_at TEXT,
      probation_until TEXT, restriction TEXT NOT NULL DEFAULT 'none', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS coupons (
      id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, title TEXT NOT NULL,
      audience TEXT NOT NULL CHECK(audience IN ('customer','captain','both')),
      reward_type TEXT NOT NULL CHECK(reward_type IN ('fee_exempt_orders','negotiation_points','fare_credit')),
      amount REAL NOT NULL CHECK(amount > 0), max_redemptions INTEGER, per_user_limit INTEGER NOT NULL DEFAULT 1,
      starts_at TEXT, expires_at TEXT, active INTEGER NOT NULL DEFAULT 1,
      redemption_count INTEGER NOT NULL DEFAULT 0, created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS coupon_redemptions (
      id TEXT PRIMARY KEY, coupon_id TEXT NOT NULL REFERENCES coupons(id), user_id TEXT NOT NULL REFERENCES users(id),
      reward_type TEXT NOT NULL, amount REAL NOT NULL, idempotency_key TEXT, created_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_coupon_redemptions_idempotency ON coupon_redemptions(user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_coupon_redemptions_user ON coupon_redemptions(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_coupon_redemptions_coupon_user ON coupon_redemptions(coupon_id, user_id);
    CREATE TABLE IF NOT EXISTS delivery_confirmation_codes (
      id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id),
      customer_id TEXT NOT NULL REFERENCES users(id), captain_id TEXT REFERENCES users(id),
      code_hash TEXT NOT NULL, code_salt TEXT NOT NULL, hash_algo TEXT NOT NULL, code_ciphertext TEXT,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','consumed','locked','expired','superseded','frozen')),
      attempts INTEGER NOT NULL DEFAULT 0, max_attempts INTEGER NOT NULL DEFAULT 5,
      expires_at TEXT NOT NULL, consumed_at TEXT, locked_at TEXT,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_delivery_codes_one_active ON delivery_confirmation_codes(order_id) WHERE status='active';
    CREATE INDEX IF NOT EXISTS idx_delivery_codes_order_created ON delivery_confirmation_codes(order_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS rate_limit_counters (
      bucket TEXT NOT NULL, key_hash TEXT NOT NULL,
      window_start INTEGER NOT NULL, count INTEGER NOT NULL DEFAULT 0,
      reset_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
      PRIMARY KEY(bucket, key_hash, window_start)
    );

    CREATE TABLE IF NOT EXISTS capability_grants (id TEXT PRIMARY KEY, subject_type TEXT NOT NULL, subject_id TEXT NOT NULL, capability TEXT NOT NULL, granted_by TEXT, reason TEXT, expires_at TEXT, revoked_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(subject_type,subject_id,capability));
    CREATE TABLE IF NOT EXISTS support_threads (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, order_id TEXT, subject TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'general', status TEXT NOT NULL DEFAULT 'open', assigned_to TEXT, assigned_at TEXT, sla_due_at TEXT, first_response_at TEXT, last_message_at TEXT, user_unread INTEGER NOT NULL DEFAULT 0, staff_unread INTEGER NOT NULL DEFAULT 0, closed_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS support_messages (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, sender_id TEXT NOT NULL, sender_role TEXT NOT NULL, body TEXT NOT NULL, is_internal INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS fee_exemptions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, kind TEXT NOT NULL, amount REAL NOT NULL DEFAULT 0, orders_total INTEGER NOT NULL DEFAULT 0, orders_remaining INTEGER NOT NULL DEFAULT 0, starts_at TEXT, expires_at TEXT, status TEXT NOT NULL DEFAULT 'active', reason TEXT NOT NULL, created_by TEXT, revoked_by TEXT, revoked_at TEXT, idempotency_key TEXT UNIQUE, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS system_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_by TEXT, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS fraud_flags (
      id TEXT PRIMARY KEY, user_id TEXT, order_id TEXT, reason TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'medium', status TEXT NOT NULL DEFAULT 'open', created_at TEXT NOT NULL
    );
  `);

  const orderColumns = db.prepare('PRAGMA table_info(orders)').all().map((c) => c.name);
  for (const [name, definition] of [
    ['passenger_count', 'INTEGER'], ['vehicle_preference', 'TEXT'], ['ride_vehicle_type', 'TEXT'], ['preferred_captain_gender', "TEXT DEFAULT 'any'"], ['passenger_gender','TEXT'], ['passenger_relationship','TEXT'], ['passenger_name','TEXT'], ['passenger_phone','TEXT'], ['recipient_name','TEXT'], ['recipient_phone','TEXT'], ['stops', 'TEXT'], ['pre_dispute_status','TEXT'], ['pickup_pin_confirmed',"INTEGER NOT NULL DEFAULT 0"], ['dropoff_pin_confirmed',"INTEGER NOT NULL DEFAULT 0"], ['pickup_accuracy','REAL'], ['dropoff_accuracy','REAL'], ['fare_credit_applied',"REAL NOT NULL DEFAULT 0"],
  ]) {
    if (!orderColumns.includes(name)) db.exec(`ALTER TABLE orders ADD COLUMN ${name} ${definition}`);
  }
  const userColumns = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
  for (const [name, definition] of [
    ['gender', 'TEXT'], ['order_suspended_until', 'TEXT'], ['suspension_reason', 'TEXT'], ['phone_verified_at','TEXT'], ['phone_verification_status',"TEXT NOT NULL DEFAULT 'unverified'"], ['verification_document_reference','TEXT'], ['verification_note','TEXT'], ['verification_reviewed_at','TEXT'], ['verification_reviewed_by','TEXT'], ['deleted_at','TEXT'], ['trust_probation_until','TEXT'], ['trust_restriction',"TEXT NOT NULL DEFAULT 'none'"], ['trust_restriction_reason','TEXT'], ['multi_role_enabled',"INTEGER NOT NULL DEFAULT 0"], ['granted_roles','TEXT'], ['granted_role_expiries','TEXT'], ['active_role','TEXT'], ['fare_credit_balance',"REAL NOT NULL DEFAULT 0"],
  ]) {
    if (!userColumns.includes(name)) db.exec(`ALTER TABLE users ADD COLUMN ${name} ${definition}`);
  }
  for (const [table, name, definition] of [
    ['notifications','read_at','TEXT'], ['complaints','resolution_note','TEXT'],
    ['complaints','resolution_outcome','TEXT'], ['complaints','resolved_by','TEXT'], ['complaints','resolved_at','TEXT'], ['complaints','sla_due_at','TEXT'], ['complaints','first_response_at','TEXT'], ['complaints','assigned_to','TEXT'], ['complaints','assigned_at','TEXT'],
    ['coupon_redemptions','idempotency_key','TEXT'],
    ['sessions','active_role','TEXT'], ['sessions','last_seen_at','TEXT'], ['sessions','refresh_hash','TEXT'], ['sessions','prev_refresh_hash','TEXT'], ['sessions','refresh_expires_at','TEXT'], ['sessions','device_label','TEXT'], ['sessions','revoked_at','TEXT'], ['users','ban_until','TEXT'], ['users','ban_reason','TEXT'], ['users','closed_at','TEXT'], ['users','force_profile_completion',"INTEGER NOT NULL DEFAULT 0"],
    ['captain_documents','expires_at','TEXT'], ['captain_documents','superseded_at','TEXT'],
    ['captain_documents','image_width','INTEGER'], ['captain_documents','image_height','INTEGER'],
  ]) {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
    if (!cols.includes(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
  }
  // Legacy sessions: idle clock starts at creation, idle expiry capped at
  // now+7d so pre-hardening 30-day tokens cannot outlive the new policy.
  db.prepare(`UPDATE sessions SET last_seen_at=COALESCE(last_seen_at,created_at),
    refresh_expires_at=COALESCE(refresh_expires_at,?) WHERE refresh_expires_at IS NULL OR last_seen_at IS NULL`)
    .run(new Date(Date.now() + REFRESH_ABSOLUTE_MS).toISOString());
  const purchaseColumns = db.prepare('PRAGMA table_info(point_purchases)').all().map((c) => c.name);
  for (const [name, definition] of [
    ['provider','TEXT'], ['provider_checkout_id','TEXT'], ['provider_status','TEXT'],
    ['currency',"TEXT NOT NULL DEFAULT 'EGP'"], ['idempotency_key','TEXT'],
    ['checkout_url','TEXT'], ['expires_at','TEXT'], ['confirmed_at','TEXT'],
    ['transfer_reference','TEXT'], ['status_reason','TEXT'], ['refunded_at','TEXT'], ['disputed_at','TEXT'], ['fulfillment_token','TEXT'],
  ]) if (!purchaseColumns.includes(name)) db.exec(`ALTER TABLE point_purchases ADD COLUMN ${name} ${definition}`);
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_point_purchases_idempotency ON point_purchases(idempotency_key) WHERE idempotency_key IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_point_purchases_transfer_reference ON point_purchases(transfer_reference) WHERE transfer_reference IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_point_purchases_provider_checkout ON point_purchases(provider, provider_checkout_id) WHERE provider IS NOT NULL AND provider_checkout_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_coupon_redemptions_idempotency ON coupon_redemptions(user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_provider_events_entity ON provider_events(entity_type,entity_id,received_at DESC);
    CREATE INDEX IF NOT EXISTS idx_phone_challenges_user ON phone_verification_challenges(user_id,created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_push_devices_user ON push_devices(user_id,status);
    CREATE INDEX IF NOT EXISTS idx_notification_deliveries_status ON notification_deliveries(status,next_attempt_at);
    CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
    CREATE INDEX IF NOT EXISTS idx_audit_entity_created ON audit_log(entity, entity_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_orders_customer_created ON orders(customer_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_orders_captain_created ON orders(captain_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_orders_status_created ON orders(status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_notifications_user_created ON notifications(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_consent_user ON consent_records(user_id,document,accepted_at DESC);
    CREATE INDEX IF NOT EXISTS idx_captain_documents_captain ON captain_documents(captain_id,status,created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_complaints_sla ON complaints(status,sla_due_at);
    CREATE INDEX IF NOT EXISTS idx_trust_incidents_user_status ON trust_incidents(user_id,status,created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_trust_incidents_status_created ON trust_incidents(status,created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_trust_incidents_order ON trust_incidents(order_id);
    CREATE INDEX IF NOT EXISTS idx_ratings_ratee_rater ON ratings(ratee_id,rater_id);
    CREATE INDEX IF NOT EXISTS idx_orders_cancelled_by ON orders(cancelled_by,status);
    CREATE INDEX IF NOT EXISTS idx_users_multi_role ON users(multi_role_enabled, active_role);
    CREATE INDEX IF NOT EXISTS idx_rate_limit_counters_reset ON rate_limit_counters(reset_at);
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id,last_seen_at DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_refresh ON sessions(refresh_hash) WHERE refresh_hash IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_capability_subject ON capability_grants(subject_type,subject_id,revoked_at,expires_at);
    CREATE INDEX IF NOT EXISTS idx_support_threads_user ON support_threads(user_id,updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_support_threads_status ON support_threads(status,assigned_to,updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_support_messages_thread ON support_messages(thread_id,created_at);
    CREATE INDEX IF NOT EXISTS idx_fee_exemptions_user ON fee_exemptions(user_id,status,expires_at);
    CREATE INDEX IF NOT EXISTS idx_orders_created_id ON orders(created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_users_created_id ON users(created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_offers_captain_order ON offers(captain_id, order_id);
    CREATE INDEX IF NOT EXISTS idx_support_threads_page ON support_threads(status, updated_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_support_messages_thread_page ON support_messages(thread_id, created_at, id);
    CREATE INDEX IF NOT EXISTS idx_orders_customer_created_id ON orders(customer_id, created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_orders_captain_created_id ON orders(captain_id, created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_orders_captain_earnings ON orders(captain_id, final_fare, platform_fee) WHERE status='completed';
    CREATE INDEX IF NOT EXISTS idx_support_threads_priority_page ON support_threads((CASE status WHEN 'open' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END), updated_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_support_threads_user_priority_page ON support_threads(user_id, (CASE status WHEN 'open' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END), updated_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_support_threads_assigned_priority_page ON support_threads(assigned_to, (CASE status WHEN 'open' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END), updated_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_support_messages_thread_visible_page ON support_messages(thread_id, is_internal, created_at, id);
    CREATE INDEX IF NOT EXISTS idx_support_threads_snapshot_page ON support_threads(updated_at DESC, id DESC);
  `);
  const tierCount = db.prepare('SELECT COUNT(*) AS c FROM fee_tiers WHERE active=1').get().c;
  if (!tierCount) {
    const insert = db.prepare('INSERT INTO fee_tiers(id,min_fare,max_fare,fee,active,created_by,created_at) VALUES(?,?,?,?,1,?,?)');
    for (const tier of domain.DEFAULT_FEE_TIERS) insert.run(id('tier'), tier.minFare, tier.maxFare, tier.fee, 'system', nowIso());
  }

  const adminExists = db.prepare("SELECT id FROM users WHERE role='admin' LIMIT 1").get();
  if (!adminExists) {
    const email = String(options.adminEmail || process.env.ADMIN_EMAIL || 'admin@ingobia.local').trim().toLowerCase();
    const configuredPassword = options.adminPassword || process.env.ADMIN_PASSWORD || '';
    const allowDevBootstrap = options.allowDevAdminBootstrap === true
      || process.env.INGOBIA_ALLOW_DEV_ADMIN === '1';
    const password = configuredPassword || (allowDevBootstrap && process.env.NODE_ENV !== 'production'
      ? 'ChangeMe123!' : '');
    if (password && password.length < 12) {
      console.warn('[انجوبيا] لم يتم إنشاء حساب إدارة: كلمة مرور الإدارة يجب أن تكون 12 حرفًا على الأقل.');
    } else if (password && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      console.warn('[انجوبيا] لم يتم إنشاء حساب إدارة: ADMIN_EMAIL غير صحيح.');
    } else if (password) {
      const existing = db.prepare('SELECT id, role FROM users WHERE email=? OR phone=?').get(email, `admin:${email}`);
      if (existing) {
        console.warn('[انجوبيا] لم يتم إنشاء حساب إدارة: البريد مستخدم لحساب قائم؛ رقِّ الحساب يدويًا بعد التحقق.');
      } else {
        const adminId = id('usr');
        db.prepare(`INSERT INTO users(id,role,name,phone,email,password_hash,status,verification_status,referral_code,created_at)
          VALUES(?,?,?,?,?,?,?,?,?,?)`).run(adminId, 'admin', 'إدارة انجوبيا', `admin:${email}`, email,
          hashPassword(password), 'active', 'verified', referralCode(), nowIso());
        db.prepare('INSERT INTO audit_log VALUES(?,?,?,?,?,?,?)').run(
          id('aud'), adminId, 'user', adminId, 'admin_bootstrapped',
          JSON.stringify({ method: configuredPassword ? 'configured_secret' : 'explicit_dev_bootstrap' }), nowIso());
      }
    } else {
      console.warn('[انجوبيا] لم يتم إنشاء حساب إدارة: عيّن ADMIN_PASSWORD قوية (12 حرفًا على الأقل) في بيئة التشغيل.');
    }
  }
  return db;
}

function createApp(options = {}) {
  const env = { ...process.env, ...(options.env || {}) };
  const providerAdapters = providers.createProviderAdapters(env, options.providerAdapters || {});
  const dbPath = options.dbPath || process.env.DATABASE_PATH || path.join(ROOT, 'data', 'ingobia.sqlite');
  const db = initDb(dbPath === ':memory:' ? ':memory:' : path.resolve(ROOT, dbPath), options);

  const one = (sql, ...params) => db.prepare(sql).get(...params);
  const all = (sql, ...params) => db.prepare(sql).all(...params);
  const run = (sql, ...params) => db.prepare(sql).run(...params);
  const tx = (fn) => {
    db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); db.exec('COMMIT'); return result; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  };
  const audit = (actorId, entity, entityId, action, metadata = {}) =>
    run('INSERT INTO audit_log VALUES(?,?,?,?,?,?,?)', id('aud'), actorId, entity, entityId, action, JSON.stringify(metadata), nowIso());
  const notify = (userId, title, body, orderId = null) => {
    if (!userId) return null;
    const notificationId = id('ntf');
    run('INSERT INTO notifications(id,user_id,title,body,order_id,is_read,created_at) VALUES(?,?,?,?,?,0,?)', notificationId, userId, title, body, orderId, nowIso());
    // FCM outbox: queue first; only the sender marks a row sent after FCM replies.
    const deliveryStatus = providerAdapters.status.push.configured ? 'pending_provider' : 'skipped_provider_not_configured';
    for (const device of all("SELECT id FROM push_devices WHERE user_id=? AND status='active'", userId)) {
      run(`INSERT OR IGNORE INTO notification_deliveries
        (id,notification_id,user_id,device_id,channel,status,attempts,created_at,updated_at)
        VALUES(?,?,?,?, 'fcm', ?,0,?,?)`, id('dlv'), notificationId, userId, device.id, deliveryStatus, nowIso(), nowIso());
    }
    return notificationId;
  };

  let pushWorkerRunning = false;
  const processNotificationDeliveries = async ({ limit = 50 } = {}) => {
    if (!providerAdapters.status.push.configured || pushWorkerRunning) {
      return { configured: providerAdapters.status.push.configured, claimed: 0, sent: 0, failed: 0, invalidToken: 0 };
    }
    pushWorkerRunning = true;
    const result = { configured: true, claimed: 0, sent: 0, failed: 0, invalidToken: 0 };
    try {
      const maxAttempts = Math.min(10, Math.max(1, Number(env.FCM_MAX_ATTEMPTS || 5) || 5));
      const rows = all(`SELECT d.*, p.token, p.platform
        FROM notification_deliveries d
        JOIN notifications n ON n.id=d.notification_id AND n.user_id=d.user_id
        JOIN push_devices p ON p.id=d.device_id AND p.status='active' AND d.user_id=p.user_id
        WHERE d.channel='fcm' AND d.status IN ('pending','pending_provider')
          AND (d.next_attempt_at IS NULL OR d.next_attempt_at<=?)
        ORDER BY d.created_at ASC LIMIT ?`, nowIso(), Math.min(200, Math.max(1, Number(limit) || 50)));
      for (const row of rows) {
        const leaseUntil = new Date(Date.now() + 5 * 60 * 1000).toISOString();
        const claimed = run(`UPDATE notification_deliveries
          SET attempts=attempts+1, next_attempt_at=?, updated_at=?
          WHERE id=? AND status IN ('pending','pending_provider')
            AND (next_attempt_at IS NULL OR next_attempt_at<=?)
            AND EXISTS (SELECT 1 FROM push_devices p WHERE p.id=notification_deliveries.device_id AND p.status='active' AND notification_deliveries.user_id=p.user_id)
            AND EXISTS (SELECT 1 FROM notifications n WHERE n.id=notification_deliveries.notification_id AND n.user_id=notification_deliveries.user_id)`,
          leaseUntil, nowIso(), row.id, nowIso());
        if (!claimed.changes) continue;
        result.claimed += 1;
        const attempt = Number(row.attempts || 0) + 1;
        try {
          const sent = await providerAdapters.push.send({
            token: row.token, platform: row.platform, data: { type: 'update' },
            idempotencyKey: row.id,
          });
          run(`UPDATE notification_deliveries SET status='sent', provider_message_id=?,
            next_attempt_at=NULL, last_error=NULL, updated_at=? WHERE id=? AND status IN ('pending','pending_provider') AND user_id=?`,
            sent.providerMessageId || null, nowIso(), row.id, row.user_id);
          run("UPDATE push_devices SET last_seen_at=?, updated_at=? WHERE id=? AND user_id=?", nowIso(), nowIso(), row.device_id, row.user_id);
          result.sent += 1;
        } catch (error) {
          const code = String(error?.code || 'fcm_send_failed').slice(0, 120);
          if (error?.invalidToken || code === 'UNREGISTERED') {
            run(`UPDATE notification_deliveries SET status='invalid_token', next_attempt_at=NULL,
              last_error=?, updated_at=? WHERE id=? AND status IN ('pending','pending_provider') AND user_id=?`, code, nowIso(), row.id, row.user_id);
            run("UPDATE push_devices SET status='disabled', updated_at=? WHERE id=? AND user_id=?", nowIso(), row.device_id, row.user_id);
            result.invalidToken += 1;
          } else if (error?.retryable && attempt < maxAttempts) {
            const backoffSeconds = Math.min(3600, Math.max(Number(error.retryAfterSeconds || 0), 30 * (2 ** (attempt - 1))));
            run(`UPDATE notification_deliveries SET status='pending_provider', next_attempt_at=?,
              last_error=?, updated_at=? WHERE id=? AND status IN ('pending','pending_provider') AND user_id=?`,
              new Date(Date.now() + backoffSeconds * 1000).toISOString(), code, nowIso(), row.id, row.user_id);
          } else {
            run(`UPDATE notification_deliveries SET status='failed', next_attempt_at=NULL,
              last_error=?, updated_at=? WHERE id=? AND status IN ('pending','pending_provider') AND user_id=?`, code, nowIso(), row.id, row.user_id);
            result.failed += 1;
          }
        }
      }
      return result;
    } finally {
      pushWorkerRunning = false;
    }
  };
  const purchaseView = (purchase) => purchase ? {
    ...purchase,
    checkout: {
      status: purchase.status === 'pending'
        ? (purchase.provider_status || (purchase.provider ? 'pending_provider' : 'pending_manual_review'))
        : purchase.status,
      provider: purchase.provider || null,
      providerCheckoutId: purchase.provider_checkout_id || null,
      checkoutUrl: purchase.checkout_url || null,
      currency: purchase.currency || 'EGP',
      expiresAt: purchase.expires_at || null,
      nextAction: purchase.status !== 'pending' ? 'none'
        : purchase.checkout_url ? 'redirect_to_provider' : 'awaiting_confirmation',
    },
  } : null;
  const cleanPurchaseReference = (value) => String(value || '').trim().replace(/\s+/g, ' ').slice(0, 120);
  const validPurchaseReference = (value) => value.length >= 4 && value.length <= 120 && !/[\u0000-\u001f\u007f]/.test(value);
  const expirePointPurchases = (purchaseId = null) => {
    const stamp = nowIso();
    const rows = purchaseId
      ? all("SELECT id,captain_id FROM point_purchases WHERE id=? AND status='pending' AND expires_at IS NOT NULL AND expires_at<=?", purchaseId, stamp)
      : all("SELECT id,captain_id FROM point_purchases WHERE status='pending' AND expires_at IS NOT NULL AND expires_at<=? LIMIT 200", stamp);
    for (const row of rows) {
      const changed = run(`UPDATE point_purchases SET status='expired', provider_status='expired',
        status_reason='purchase_expired', updated_at=? WHERE id=? AND status='pending' AND expires_at<=?`, stamp, row.id, stamp);
      if (changed.changes) {
        audit(null, 'point_purchase', row.id, 'expired', { reason: 'purchase_expired' });
        notify(row.captain_id, 'انتهى طلب شراء النقاط', 'انتهت مهلة طلب شراء النقاط دون تأكيد دفع، ولم تُضف نقاط.');
      }
    }
    return rows.length;
  };
  // Callers wrap fulfillment/transitions in tx(); the conditional claim plus
  // active-account and unique-reference guards make retries credit once only.
  const confirmPointPurchase = (purchase, actorId, method, reference = null) => {
    expirePointPurchases(purchase.id);
    const current = one('SELECT * FROM point_purchases WHERE id=?', purchase.id);
    if (!current || !['pending', 'disputed'].includes(current.status) || current.confirmed_at) return false;
    const transferReference = method === 'manual_admin_fallback' ? cleanPurchaseReference(reference) : null;
    if (method === 'manual_admin_fallback' && !validPurchaseReference(transferReference)) {
      throw httpError(422, 'مرجع التحويل مطلوب لتأكيد الشراء يدويًا', 'transfer_reference_required');
    }
    if (transferReference && current.payment_reference && cleanPurchaseReference(current.payment_reference) !== transferReference) {
      throw httpError(409, 'مرجع التحويل لا يطابق مرجع طلب الشراء', 'transfer_reference_mismatch');
    }
    const stamp = nowIso();
    const changed = run(`UPDATE point_purchases
      SET status='confirmed', confirmed_by=?, payment_reference=COALESCE(payment_reference,?),
          transfer_reference=COALESCE(?,transfer_reference), provider_status=?, confirmed_at=?, updated_at=?,
          status_reason=NULL, disputed_at=NULL, fulfillment_token=?
      WHERE id=? AND status IN ('pending','disputed') AND confirmed_at IS NULL
        AND (expires_at IS NULL OR expires_at>?)
        AND EXISTS (SELECT 1 FROM users WHERE id=point_purchases.captain_id AND status='active' AND deleted_at IS NULL)
        AND (? IS NULL OR NOT EXISTS (SELECT 1 FROM point_purchases other WHERE other.transfer_reference=? AND other.id<>point_purchases.id))`,
      actorId, transferReference || reference, transferReference, method, stamp, stamp, id('ful'),
      purchase.id, stamp, transferReference, transferReference);
    if (!changed.changes) {
      const captain = one('SELECT status,deleted_at FROM users WHERE id=?', current.captain_id);
      if (!captain || captain.status !== 'active' || captain.deleted_at) {
        throw httpError(403, 'لا يمكن إضافة نقاط لحساب غير نشط', 'account_not_active');
      }
      if (transferReference && one('SELECT id FROM point_purchases WHERE transfer_reference=? AND id<>?', transferReference, purchase.id)) {
        throw httpError(409, 'مرجع التحويل مستخدم في طلب شراء آخر', 'transfer_reference_reused');
      }
      return false;
    }
    run('INSERT INTO point_wallets VALUES(?,?) ON CONFLICT(captain_id) DO UPDATE SET balance=balance+excluded.balance', current.captain_id, current.points);
    run('INSERT INTO ledger VALUES(?,?,?,?,?,?,?,?)', id('led'), current.captain_id, null,
      'negotiation_points_purchase', current.amount, `point_purchase:${current.id}`,
      JSON.stringify({ points: current.points, method }), stamp);
    notify(current.captain_id, 'تمت إضافة نقاط التفاوض', `أُضيفت ${current.points} نقطة إلى رصيدك.`);
    return true;
  };
  const transitionPointPurchase = (purchase, actorId, action, { reason = null, reference = null, method = 'manual_admin_fallback' } = {}) => {
    expirePointPurchases(purchase.id);
    const current = one('SELECT * FROM point_purchases WHERE id=?', purchase.id);
    if (!current) return { changed: false, purchase: null };
    const stamp = nowIso();
    const cleanReason = String(reason || '').trim().slice(0, 500) || null;
    if (action === 'refund') {
      const transferReference = method === 'manual_admin_fallback' ? cleanPurchaseReference(reference) : null;
      if (method === 'manual_admin_fallback' && !validPurchaseReference(transferReference)) {
        throw httpError(422, 'مرجع تحويل الاسترداد مطلوب', 'transfer_reference_required');
      }
      if (!['confirmed', 'disputed'].includes(current.status) || !current.confirmed_at) return { changed: false, purchase: current };
      const wallet = one('SELECT balance FROM point_wallets WHERE captain_id=?', current.captain_id) || { balance: 0 };
      if (wallet.balance < current.points) {
        const changed = run(`UPDATE point_purchases SET status='disputed', provider_status='refund_disputed',
          status_reason='refund_points_already_spent', disputed_at=COALESCE(disputed_at,?), updated_at=?
          WHERE id=? AND status IN ('confirmed','disputed') AND confirmed_at IS NOT NULL`, stamp, stamp, current.id);
        if (changed.changes) notify(current.captain_id, 'مراجعة استرداد نقاط', 'تعذر خصم النقاط المستردة لأن جزءًا منها استُخدم، والطلب قيد المراجعة.');
        return { changed: Boolean(changed.changes), purchase: one('SELECT * FROM point_purchases WHERE id=?', current.id), disputed: true };
      }
      const changed = run(`UPDATE point_purchases SET status='refunded', provider_status=?,
        status_reason=?, refunded_at=?, updated_at=?, fulfillment_token=?
        WHERE id=? AND status IN ('confirmed','disputed') AND confirmed_at IS NOT NULL
          AND EXISTS (SELECT 1 FROM point_wallets WHERE captain_id=point_purchases.captain_id AND balance>=point_purchases.points)`,
        method === 'provider_webhook' ? 'provider_refunded' : 'manual_refunded', cleanReason, stamp, stamp, id('ful'), current.id);
      if (!changed.changes) return { changed: false, purchase: one('SELECT * FROM point_purchases WHERE id=?', current.id) };
      run('UPDATE point_wallets SET balance=balance-? WHERE captain_id=? AND balance>=?', current.points, current.captain_id, current.points);
      run('INSERT INTO ledger VALUES(?,?,?,?,?,?,?,?)', id('led'), current.captain_id, null,
        'negotiation_points_refund', -current.amount, `point_purchase_refund:${current.id}`,
        JSON.stringify({ points: current.points, method, transferReference }), stamp);
      notify(current.captain_id, 'تم استرداد شراء النقاط', `خُصمت ${current.points} نقطة بعد استرداد مبلغ الشراء.`);
      return { changed: true, purchase: one('SELECT * FROM point_purchases WHERE id=?', current.id) };
    }
    const rules = {
      reject: { from: ['pending', 'disputed'], credited: false, status: 'rejected', providerStatus: method === 'provider_webhook' ? 'provider_rejected' : 'admin_rejected' },
      fail: { from: ['pending', 'disputed'], credited: false, status: 'failed', providerStatus: method === 'provider_webhook' ? 'provider_failed' : 'admin_failed' },
      expire: { from: ['pending'], credited: false, status: 'expired', providerStatus: 'expired' },
      dispute: { from: ['pending', 'confirmed'], credited: null, status: 'disputed', providerStatus: method === 'provider_webhook' ? 'provider_disputed' : 'manual_disputed' },
    };
    const rule = rules[action];
    if (!rule || !rule.from.includes(current.status)) return { changed: false, purchase: current };
    if (rule.credited === false && current.confirmed_at) return { changed: false, purchase: current };
    const changed = run(`UPDATE point_purchases SET status=?, provider_status=?, status_reason=?,
      disputed_at=CASE WHEN ?='disputed' THEN COALESCE(disputed_at,?) ELSE disputed_at END, updated_at=?
      WHERE id=? AND status IN (${rule.from.map(() => '?').join(',')})
        AND (? IS NULL OR (?=0 AND confirmed_at IS NULL))`,
      rule.status, rule.providerStatus, cleanReason, rule.status, stamp, stamp, current.id,
      ...rule.from, rule.credited, rule.credited);
    if (changed.changes) {
      const messages = {
        rejected: ['رُفض طلب شراء النقاط', 'لم تُضف نقاط لأن طلب الشراء رُفض بعد المراجعة.'],
        failed: ['فشل شراء النقاط', 'لم يكتمل دفع نقاط التفاوض ولم تُضف نقاط.'],
        expired: ['انتهى طلب شراء النقاط', 'انتهت مهلة طلب شراء النقاط دون تأكيد دفع.'],
        disputed: ['مراجعة شراء النقاط', 'طلب شراء النقاط قيد المراجعة بسبب نزاع على الدفع.'],
      }[rule.status];
      notify(current.captain_id, messages[0], messages[1]);
    }
    return { changed: Boolean(changed.changes), purchase: one('SELECT * FROM point_purchases WHERE id=?', current.id) };
  };
  const flag = (userId, orderId, reason, severity = 'medium') =>
    run('INSERT INTO fraud_flags VALUES(?,?,?,?,?,?,?)', id('flg'), userId, orderId, reason, severity, 'open', nowIso());

  const csvCell = (value) => {
    let text = value === null || value === undefined ? '' : String(value);
    if (/^[\s\u0000-\u001f\u007f]*[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return `"${text.replaceAll('"', '""')}"`;
  };
  const toCsv = (rows, columns) => [columns.join(','), ...rows.map((row) => columns.map((c) => csvCell(row[c])).join(','))].join('\n');
  function feeTiers() {
    return all('SELECT * FROM fee_tiers WHERE active=1 ORDER BY min_fare').map((t) => ({
      id: t.id, minFare: t.min_fare, maxFare: t.max_fare, fee: t.fee, createdAt: t.created_at,
    }));
  }
  function userStats(userId, role = null) {
    const account = one('SELECT * FROM users WHERE id=?', userId) || {};
    const effectiveRole = role || account.role || 'customer';
    const completed = one("SELECT COUNT(*) c FROM orders WHERE captain_id=? AND status='completed'", userId).c;
    const customerCompleted = one("SELECT COUNT(*) c FROM orders WHERE customer_id=? AND status='completed'", userId).c;
    const roleCompletedOrders = effectiveRole === 'captain' ? completed : customerCompleted;
    const assigned = one('SELECT COUNT(*) c FROM orders WHERE captain_id=?', userId).c;
    const createdOrders = one('SELECT COUNT(*) c FROM orders WHERE customer_id=?', userId).c;
    const selfCancellations = one("SELECT COUNT(*) c FROM orders WHERE cancelled_by=? AND status='cancelled'", userId).c;
    const lateCancellations = one("SELECT COUNT(*) c FROM orders WHERE cancelled_by=? AND status='cancelled' AND captain_id IS NOT NULL", userId).c;
    const cancelled = one("SELECT COUNT(*) c FROM orders WHERE captain_id=? AND status='cancelled'", userId).c;
    const counterpartyRows = effectiveRole === 'captain'
      ? all("SELECT customer_id counterparty, COUNT(*) c FROM orders WHERE captain_id=? AND status='completed' GROUP BY customer_id", userId)
      : all("SELECT captain_id counterparty, COUNT(*) c FROM orders WHERE customer_id=? AND status='completed' AND captain_id IS NOT NULL GROUP BY captain_id", userId);
    // Anti-gaming: repeated work with one counterparty helps, but with a cap.
    const effectiveCompletedOrders = counterpartyRows.reduce((sum, row) =>
      sum + Math.min(row.c, 3) + Math.max(0, row.c - 3) * 0.25, 0);
    const recentActivity = one(`SELECT COUNT(*) c, MAX(completed_at) last_completed_at FROM orders
      WHERE ${effectiveRole === 'captain' ? 'captain_id' : 'customer_id'}=? AND status='completed'
      AND completed_at IS NOT NULL AND completed_at>=?`, userId, new Date(Date.now() - 90 * 86400000).toISOString());
    const ratingRows = all('SELECT rater_id, COUNT(*) c, SUM(stars) total FROM ratings WHERE ratee_id=? GROUP BY rater_id', userId);
    const ratingsCount = ratingRows.reduce((sum, row) => sum + row.c, 0);
    const rawRatingSum = ratingRows.reduce((sum, row) => sum + Number(row.total || 0), 0);
    const weightedRating = ratingRows.reduce((acc, row) => {
      const full = Math.min(row.c, 3); const extra = Math.max(0, row.c - 3);
      const average = row.c ? Number(row.total || 0) / row.c : 0;
      acc.sum += average * (full + extra * 0.25); acc.count += full + extra * 0.25; return acc;
    }, { sum: 0, count: 0 });
    const provenComplaints = one("SELECT COUNT(*) c FROM complaints WHERE against_id=? AND status='proven'", userId).c;
    const incidentRows = all("SELECT severity, COUNT(*) c FROM trust_incidents WHERE user_id=? AND status='proven' GROUP BY severity", userId);
    const provenIncidents = { minor: 0, medium: 0, serious: 0 };
    for (const row of incidentRows) if (Object.hasOwn(provenIncidents, row.severity)) provenIncidents[row.severity] = row.c;
    // Legacy proven complaints without an incident row still count, as medium.
    const incidentTotal = provenIncidents.minor + provenIncidents.medium + provenIncidents.serious;
    if (provenComplaints > incidentTotal) provenIncidents.medium += provenComplaints - incidentTotal;
    const pendingIncidents = one("SELECT COUNT(*) c FROM trust_incidents WHERE user_id=? AND status IN ('reported','under_review')", userId).c;
    const timed = effectiveRole === 'captain' ? all(`SELECT promised_minutes, created_at, completed_at FROM orders
      WHERE captain_id=? AND status='completed' AND promised_minutes IS NOT NULL AND completed_at IS NOT NULL`, userId) : [];
    const onTimeOrders = timed.filter((o) => (new Date(o.completed_at) - new Date(o.created_at)) / 60000 <= o.promised_minutes).length;
    const stageTransitions = effectiveRole === 'captain'
      ? one("SELECT COUNT(*) c FROM audit_log WHERE actor_id=? AND entity='order' AND action LIKE 'status:%'", userId).c : 0;
    const denominator = roleCompletedOrders + selfCancellations;
    return {
      completedOrders: completed, customerCompletedOrders: customerCompleted, roleCompletedOrders,
      effectiveCompletedOrders: Math.round(effectiveCompletedOrders * 100) / 100,
      distinctCounterparties: counterpartyRows.length,
      recentCompletedOrders90d: recentActivity.c, lastCompletedAt: recentActivity.last_completed_at || null,
      assignedOrders: assigned, createdOrders,
      averageRating: ratingsCount ? Math.round((rawRatingSum / ratingsCount) * 100) / 100 : 0,
      ratingsCount, effectiveRatingsCount: Math.round(weightedRating.count * 100) / 100,
      ratingSum: Math.round(weightedRating.sum * 100) / 100, distinctRaters: ratingRows.length,
      selfCancellations, lateCancellations,
      cancellationRate: denominator ? selfCancellations / denominator : 0,
      timedOrders: timed.length, onTimeOrders, lateOrders: timed.length - onTimeOrders,
      onTimeRate: timed.length ? onTimeOrders / timed.length : null, stageTransitions,
      provenComplaints, provenIncidents, pendingIncidents,
      verifiedIdentity: account.verification_status === 'verified',
      phoneVerified: Boolean(account.phone_verified_at),
      accountAgeDays: account.created_at ? Math.max(0, Math.floor((Date.now() - new Date(account.created_at)) / 86400000)) : 0,
      probationUntil: account.trust_probation_until || null,
      trustRestriction: account.trust_restriction || 'none',
      trustRestrictionReason: account.trust_restriction_reason || null,
      purchasedPointsExcluded: true,
    };
  }
  function trustForUser(user, stats = userStats(user.id, user.role), includeReason = false) {
    const trust = domain.trustProfile(stats, user.role);
    if (!includeReason && trust.probation.active) trust.probation.reason = null;
    return trust;
  }
  function activeTrustRestriction(user) {
    if (!user?.trust_probation_until || new Date(user.trust_probation_until) <= new Date()) return null;
    return { until: user.trust_probation_until, restriction: user.trust_restriction || 'monitoring',
      reason: user.trust_restriction_reason || null, limitedPurchaseEgp: domain.TRUST_LIMITED_PURCHASE_EGP };
  }
  function assertTrustAllowsOrderValue(user, purchaseEstimate, actorLabel = 'الحساب') {
    const restriction = activeTrustRestriction(user);
    if (!restriction) return;
    if (restriction.restriction === 'orders_paused') {
      const error = httpError(403, `${actorLabel} تحت المتابعة وموقوف مؤقتًا عن الطلبات حتى ${restriction.until}`);
      error.code = 'trust_orders_paused'; error.trustRestriction = restriction; throw error;
    }
    if (restriction.restriction === 'limited_value' && Number(purchaseEstimate || 0) > domain.TRUST_LIMITED_PURCHASE_EGP) {
      const error = httpError(403, `أثناء فترة المتابعة الحد الأقصى لقيمة المشتريات ${domain.TRUST_LIMITED_PURCHASE_EGP} جنيه حتى ${restriction.until}`);
      error.code = 'trust_limited_value'; error.trustRestriction = restriction; throw error;
    }
  }
  function trustIncidentView(row) {
    return row ? { id: row.id, userId: row.user_id, reporterId: row.reporter_id, orderId: row.order_id,
      complaintId: row.complaint_id, type: row.type, severity: row.severity, status: row.status,
      details: row.details, evidenceNote: row.evidence_note, reviewNote: row.review_note,
      reviewedBy: row.reviewed_by, reviewedAt: row.reviewed_at, probationUntil: row.probation_until,
      restriction: row.restriction, createdAt: row.created_at, updatedAt: row.updated_at } : null;
  }
  function createTrustIncidentFromComplaint(complaint) {
    if (!complaint?.against_id) return null;
    const existing = one('SELECT * FROM trust_incidents WHERE complaint_id=?', complaint.id);
    if (existing) return existing;
    const classified = domain.trustIncidentClassification(complaint.category);
    const incidentId = id('inc');
    run(`INSERT INTO trust_incidents(id,user_id,reporter_id,order_id,complaint_id,type,severity,status,details,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,'reported',?,?,?)`, incidentId, complaint.against_id, complaint.reporter_id,
      complaint.order_id || null, complaint.id, classified.type, classified.severity, complaint.details, nowIso(), nowIso());
    audit(complaint.reporter_id, 'trust_incident', incidentId, 'reported', { complaintId: complaint.id, type: classified.type, severity: classified.severity });
    return one('SELECT * FROM trust_incidents WHERE id=?', incidentId);
  }
  function recomputeTrustProbation(userId) {
    const rows = all(`SELECT * FROM trust_incidents WHERE user_id=? AND status='proven'
      AND probation_until IS NOT NULL AND probation_until>? ORDER BY probation_until DESC`, userId, nowIso());
    if (!rows.length) {
      run("UPDATE users SET trust_probation_until=NULL, trust_restriction='none', trust_restriction_reason=NULL WHERE id=?", userId);
      return null;
    }
    const rank = { monitoring: 1, limited_value: 2, orders_paused: 3 };
    const strongest = [...rows].sort((a, b) => (rank[b.restriction] || 0) - (rank[a.restriction] || 0))[0];
    const until = rows[0].probation_until;
    run('UPDATE users SET trust_probation_until=?, trust_restriction=?, trust_restriction_reason=? WHERE id=?',
      until, strongest.restriction, strongest.review_note || 'فترة متابعة بعد واقعة مثبتة', userId);
    return { until, restriction: strongest.restriction };
  }
  function applyTrustIncidentDecision(incident, admin, decision, body = {}) {
    const type = domain.TRUST_INCIDENT_TYPES.includes(body.type) ? body.type : incident.type;
    const severity = domain.TRUST_SEVERITIES.includes(body.severity) ? body.severity : incident.severity;
    const note = String(body.note || body.reviewNote || '').trim().slice(0, 1000);
    if (['proven','rejected','resolved'].includes(decision) && note.length < 3) throw httpError(422, 'اكتب ملخص مراجعة الواقعة');
    let probationUntil = null; let restriction = 'none';
    if (decision === 'proven') {
      const policy = domain.trustProbationPolicy(type, severity);
      const days = Number.isInteger(Number(body.probationDays)) && Number(body.probationDays) >= 0
        ? Math.min(365, Number(body.probationDays)) : policy.probationDays;
      restriction = ['monitoring','limited_value','orders_paused'].includes(body.restriction) ? body.restriction : policy.restriction;
      probationUntil = new Date(Date.now() + days * 86400000).toISOString();
      if (restriction === 'orders_paused') {
        const pauseDays = Number.isInteger(Number(body.pauseDays)) ? Math.min(90, Math.max(1, Number(body.pauseDays))) : policy.pauseDays || 30;
        const pauseUntil = new Date(Date.now() + pauseDays * 86400000).toISOString();
        const target = one('SELECT * FROM users WHERE id=?', incident.user_id);
        if (!target?.order_suspended_until || new Date(target.order_suspended_until) < new Date(pauseUntil)) {
          run('UPDATE users SET order_suspended_until=?, suspension_reason=? WHERE id=?', pauseUntil,
            'إيقاف مؤقت بعد واقعة ثقة خطيرة مثبتة ومراجعة إدارة', incident.user_id);
        }
      }
    }
    run(`UPDATE trust_incidents SET type=?, severity=?, status=?, evidence_note=COALESCE(?,evidence_note),
      review_note=?, reviewed_by=?, reviewed_at=?, probation_until=?, restriction=?, updated_at=? WHERE id=?`,
      type, severity, decision, String(body.evidenceNote || '').trim().slice(0, 1000) || null,
      note || null, admin.id, nowIso(), probationUntil, restriction, nowIso(), incident.id);
    const probation = recomputeTrustProbation(incident.user_id);
    audit(admin.id, 'trust_incident', incident.id, `review:${decision}`, { userId: incident.user_id, type, severity, note, probation });
    notify(incident.user_id, decision === 'proven' ? 'قرار مراجعة واقعة الثقة' : 'انتهت مراجعة واقعة الثقة',
      decision === 'proven' ? `${note} فترة المتابعة حتى ${probationUntil}.` : note, incident.order_id);
    if (incident.reporter_id && incident.reporter_id !== incident.user_id) {
      notify(incident.reporter_id, 'قرار مراجعة الشكوى', note, incident.order_id);
    }
    return trustIncidentView(one('SELECT * FROM trust_incidents WHERE id=?', incident.id));
  }
  const validGender = (value) => ['male', 'female'].includes(value) ? value : null;
  const orderSuspension = (captain) => captain?.order_suspended_until
    && new Date(captain.order_suspended_until) > new Date()
    ? { until: captain.order_suspended_until, reason: captain.suspension_reason } : null;
  const normalizeCaptainVehicle = (value) => {
    const text = String(value || '').trim().toLowerCase();
    if (Object.hasOwn(domain.RIDE_VEHICLE_CAPACITY, text)) return text;
    if (/موتوسيكل|موتسيكل|motorcycle|bike/.test(text)) return 'motorcycle';
    if (/ميكروباص|microbus|minibus/.test(text)) return 'microbus';
    if (/تاكسي|taxi/.test(text)) return 'taxi';
    if (/ملاكي|عربية|سيارة|private|car/.test(text)) return 'private_car';
    return null;
  };
  const passengerGenderOf = (order, customer) => validGender(order?.passenger_gender || order?.passengerGender) || validGender(customer?.gender);
  const isProhibitedMotorcycleRide = (order, customer, captain) => {
    const passengerGender = passengerGenderOf(order, customer);
    return order?.type === 'ride'
      && (order.ride_vehicle_type || order.vehicleType || 'taxi') === 'motorcycle'
      && passengerGender && validGender(captain?.gender) && captain.gender !== passengerGender;
  };
  const effectivePreferredGender = (order, customer) => (
    order?.type === 'ride' && (order.ride_vehicle_type || order.vehicleType || 'taxi') === 'motorcycle' && passengerGenderOf(order, customer)
      ? passengerGenderOf(order, customer) : (order?.preferred_captain_gender || order?.preferredCaptainGender || 'any'));
  const savedPassengerView = (row) => row ? { id: row.id, name: row.name, relationship: row.relationship, gender: row.gender, phone: row.phone || '', createdAt: row.created_at, updatedAt: row.updated_at } : null;
  const validateSavedPassenger = (body) => {
    const name = String(body.name || '').trim();
    const relationship = String(body.relationship || 'other').trim();
    const gender = validGender(body.gender);
    const phone = String(body.phone || '').replace(/[\s-]/g, '') || null;
    if (name.length < 2 || name.length > 80) throw httpError(422, 'اكتب اسم الراكب');
    if (!['self','son','daughter','husband','wife','relative','other'].includes(relationship)) throw httpError(422, 'صلة الراكب غير صحيحة');
    if (!gender) throw httpError(422, 'اختر نوع الراكب: راجل أو ست');
    if (phone && !/^\+?\d{10,15}$/.test(phone)) throw httpError(422, 'رقم هاتف الراكب غير صحيح');
    return { name, relationship, gender, phone };
  };
  const savedAddressView = (row) => row ? {
    id: row.id, label: row.label, kind: row.kind, address: row.address,
    lat: row.lat, lng: row.lng, pinConfirmed: Boolean(row.pin_confirmed),
    notes: row.notes || '', isDefault: Boolean(row.is_default),
    createdAt: row.created_at, updatedAt: row.updated_at,
  } : null;
  const recentPlacesFromOrders = (rows, limit = 8) => {
    const byKey = new Map();
    const add = (entry) => {
      if (!entry.address) return;
      const key = [entry.kind, entry.name, entry.address, entry.lat ?? '', entry.lng ?? ''].join('|').toLocaleLowerCase('ar-EG');
      const existing = byKey.get(key);
      if (existing) { existing.useCount += 1; return; }
      byKey.set(key, { ...entry, useCount: 1 });
    };
    for (const order of rows) {
      add({
        kind: 'pickup', name: order.type === 'ride' ? order.pickup_address : order.place_name,
        address: order.pickup_address, lat: order.pickup_lat, lng: order.pickup_lng,
        pinConfirmed: Boolean(order.pickup_pin_confirmed), accuracy: order.pickup_accuracy ?? null, orderId: order.id,
        orderType: order.type, lastUsedAt: order.created_at,
      });
      add({
        kind: 'dropoff', name: order.dropoff_address, address: order.dropoff_address,
        lat: order.dropoff_lat, lng: order.dropoff_lng,
        pinConfirmed: Boolean(order.dropoff_pin_confirmed), accuracy: order.dropoff_accuracy ?? null, orderId: order.id,
        orderType: order.type, lastUsedAt: order.created_at,
      });
    }
    return [...byKey.values()]
      .sort((a, b) => String(b.lastUsedAt).localeCompare(String(a.lastUsedAt)) || b.useCount - a.useCount)
      .slice(0, Math.max(1, Math.min(12, Number(limit) || 8)));
  };
  const captainMatchesPreference = (order, customer, captain) => {
    const pref = effectivePreferredGender(order, customer);
    return pref === 'any' || captain?.gender === pref;
  };
  function recordSafetyViolation(captain, order, action) {
    const existing = orderSuspension(captain);
    if (existing) return existing;
    const until = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const reason = domain.WASLNY_SAFETY_REASON;
    run('INSERT INTO safety_violations VALUES(?,?,?,?,?,?,?)', id('vio'), captain.id, order?.id || null,
      'waslny_motorcycle_gender', reason, until, nowIso());
    run('UPDATE users SET order_suspended_until=?, suspension_reason=? WHERE id=?', until, reason, captain.id);
    audit(captain.id, 'safety_violation', order?.id || captain.id, action, { reason, suspendedUntil: until });
    flag(captain.id, order?.id || null, reason, 'high');
    notify(captain.id, 'إيقاف استقبال الطلبات أسبوعًا', `${reason}. لن تستقبل أو تقبل أي طلب حتى ${until}.`, order?.id || null);
    return { until, reason };
  }

  const legalVersions = () => domain.LEGAL_DOCUMENTS;
  function consentState(user) {
    const required = user.role === 'captain' ? ['privacy','captainGuide'] : user.role === 'customer' ? ['privacy','customerTerms'] : [];
    const rows = all('SELECT document,version,accepted_at FROM consent_records WHERE user_id=? ORDER BY accepted_at DESC', user.id);
    const accepted = {};
    for (const row of rows) if (!accepted[row.document]) accepted[row.document] = { version: row.version, acceptedAt: row.accepted_at };
    const missing = required.filter((doc) => accepted[doc]?.version !== domain.LEGAL_DOCUMENTS[doc].version);
    return { required, accepted, missing, needsConsent: missing.length > 0, currentVersions: domain.LEGAL_DOCUMENTS };
  }
  function recordConsent(userId, role, source) {
    const docs = role === 'captain' ? ['privacy','captainGuide'] : role === 'customer' ? ['privacy','customerTerms'] : [];
    for (const doc of docs) run('INSERT OR IGNORE INTO consent_records VALUES(?,?,?,?,?,?)', id('con'), userId, doc, domain.LEGAL_DOCUMENTS[doc].version, source, nowIso());
  }
  function complaintView(c) {
    if (!c) return null;
    const terminal = ['proven','rejected','resolved'].includes(c.status);
    const due = c.sla_due_at || new Date(new Date(c.created_at).getTime() + domain.COMPLAINT_SLA_HOURS*3600000).toISOString();
    const ms = new Date(due).getTime() - Date.now();
    return { ...c, slaDueAt: due, firstResponseAt: c.first_response_at || null,
      slaState: terminal ? 'closed' : ms < 0 ? 'overdue' : ms <= 24*3600000 ? 'due_soon' : 'on_time' };
  }
  // Separate least-privilege DTOs: support/developer never receive the admin payload.
  function supportUserView(u) { return u ? { id: u.id, name: u.name, role: baseRole(u), status: u.status, verificationStatus: u.verification_status } : null; }
  const SUPPORT_MESSAGE_MAX = 4000;
  const SUPPORT_SUBJECT_MAX = 140;
  const SUPPORT_NOTIFY_BODY = 'افتح محادثة خدمة العملاء لعرض التفاصيل.';
  function supportText(value, { min = 1 } = {}) {
    const text = String(value || '').trim();
    if (text.length > SUPPORT_MESSAGE_MAX) throw httpError(422, `الرسالة أطول من الحد المسموح (${SUPPORT_MESSAGE_MAX} حرف)`, 'support_message_too_long');
    if (text.length < min) throw httpError(422, 'اكتب رسالتك', 'support_message_required');
    return text;
  }
  // Chat context is always least-privilege for staff, even admin/developer
  // with orders.view: no party ids/names/phones/addresses/details.
  // Free OpenStreetMap/Nominatim only: one atomic DB gate shared by search
  // and reverse for the whole app (<=1 upstream request/second), cache
  // first, identifying UA + attribution, no bulk/autocomplete/tracking.
  const NOMINATIM_GATE_MS = 1100;
  const NOMINATIM_CACHE_MS = 30 * 24 * 60 * 60 * 1000;
  const NOMINATIM_CACHE_CLEANUP_MS = 60 * 60 * 1000;
  let nominatimCacheCleanupAt = 0;
  // Bounded periodic purge: expired reverse/search rows are deleted, not
  // merely ignored. Legacy shared reverse keys (raw coordinates, comma in
  // the key) are purged at any age so precise locations cannot linger.
  function cleanupExpiredNominatimCache(force = false) {
    const now = Date.now();
    if (!force && now - nominatimCacheCleanupAt < NOMINATIM_CACHE_CLEANUP_MS) return 0;
    nominatimCacheCleanupAt = now;
    const cutoff = new Date(now - NOMINATIM_CACHE_MS).toISOString();
    const result = run(`WITH expired AS (
           SELECT key FROM system_settings
           WHERE ((key LIKE 'reverse:%' OR key LIKE 'search:%')
                  AND (updated_at IS NULL OR updated_at <= ?))
              OR key LIKE 'reverse:%,%'
           ORDER BY updated_at LIMIT 500)
         DELETE FROM system_settings WHERE key IN (SELECT key FROM expired)`, cutoff);
    return Number(result.changes || 0);
  }
  function nominatimCacheGet(key) {
    cleanupExpiredNominatimCache();
    const row = one('SELECT value,updated_at FROM system_settings WHERE key=?', key);
    if (!row) return null;
    const updatedAt = Date.parse(row.updated_at || '');
    if (!Number.isFinite(updatedAt) || Date.now() - updatedAt > NOMINATIM_CACHE_MS) {
      run('DELETE FROM system_settings WHERE key=?', key);
      return null;
    }
    try { return JSON.parse(row.value); } catch {
      run('DELETE FROM system_settings WHERE key=?', key);
      return null;
    }
  }
  function nominatimCacheSet(key, payload) {
    cleanupExpiredNominatimCache();
    run('INSERT INTO system_settings VALUES(?,?,NULL,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at',
      key, JSON.stringify(payload), nowIso());
  }
  // Reverse results are private to one account: the key is opaque hashes of
  // the user and the 4-decimal cell, never the raw user id or coordinates.
  function reverseCacheKey(userId, lat, lng) {
    return `reverse:${sha256(userId)}:${sha256(`${lat.toFixed(4)},${lng.toFixed(4)}`)}`;
  }
  // Search distances depend on this request's exact bias, while the cache
  // cell is only 2 decimals: never serve a stored distance. Cached places
  // carry no distance; every response recomputes it from the current bias.
  function withSearchDistances(payload, bias) {
    const places = Array.isArray(payload?.places) ? payload.places : [];
    return { ...payload, places: places.map((place) => ({
      ...place,
      distanceKm: bias.lat === null ? null : domain.haversineKm(bias.lat, bias.lng, place.lat, place.lng),
      distanceKind: bias.lat === null ? null : 'straight_line_estimate',
    })) };
  }
  function claimNominatimGate() {
    const now = Date.now();
    // Seed from the legacy reverse-only key once, then a single conditional
    // upsert is the atomic claim: concurrent search/reverse cannot both win.
    run("INSERT OR IGNORE INTO system_settings(key,value,updated_by,updated_at) SELECT 'nominatim:gate',value,NULL,updated_at FROM system_settings WHERE key='nominatim:last_call'");
    const claimed = one(`INSERT INTO system_settings(key,value,updated_by,updated_at) VALUES('nominatim:gate',?,NULL,?)
      ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at
      WHERE CAST(system_settings.value AS INTEGER) <= ? RETURNING value`,
      JSON.stringify(now), nowIso(), now - NOMINATIM_GATE_MS);
    return Boolean(claimed);
  }
  function supportOrderView(o) { return o ? { id: o.id, type: o.type, status: o.status, proposedFare: o.proposed_fare, finalFare: o.final_fare, platformFee: o.platform_fee, createdAt: o.created_at, updatedAt: o.updated_at } : null; }
  // Support sees only unassigned or own-assigned threads; admin/developer
  // oversight sees all. The thread owner always keeps access to their own.
  function supportCanAccess(user, thread, staff) {
    if (!thread) return false;
    if (thread.user_id === user.id) return true;
    if (!staff) return false;
    if (user.role === 'support') return !thread.assigned_to || thread.assigned_to === user.id;
    return true;
  }
  function supportComplaintView(c) { const v = complaintView(c); return v ? { id: v.id, orderId: v.order_id, reporterId: v.reporter_id, againstId: v.against_id, category: v.category, details: v.details, status: v.status, assignedTo: v.assigned_to || null, slaDueAt: v.slaDueAt, firstResponseAt: v.firstResponseAt, slaState: v.slaState, createdAt: v.created_at, updatedAt: v.updated_at } : null; }
  const CAPTAIN_DOCUMENT_MAX_RETAINED = 24;
  const CAPTAIN_DOCUMENT_MAX_RETAINED_BYTES = 16_000_000;
  function captainDocumentImageDimensions(bytes, mimeType) {
    const u16be = (o) => (bytes[o] << 8) | bytes[o + 1];
    const u32be = (o) => ((bytes[o] << 24) >>> 0) + (bytes[o + 1] << 16) + (bytes[o + 2] << 8) + bytes[o + 3];
    const u24le = (o) => bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16);
    const u16le = (o) => bytes[o] | (bytes[o + 1] << 8);
    if (mimeType === 'image/png') {
      // Structural PNG validation without a decoder dependency: signature,
      // a leading 13-byte IHDR, sane dimensions, and an IEND trailer.
      if (bytes.length < 45 || u32be(8) !== 13 || bytes.subarray(12, 16).toString() !== 'IHDR'
        || !bytes.subarray(bytes.length - 12).includes(Buffer.from('IEND'))) return null;
      return { width: u32be(16), height: u32be(20) };
    }
    if (mimeType === 'image/jpeg') {
      if (bytes.length < 4 || bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) return null;
      let offset = 2;
      while (offset + 9 < bytes.length) {
        if (bytes[offset] !== 0xff) return null;
        let marker = bytes[offset + 1];
        while (marker === 0xff && offset + 2 < bytes.length) { offset += 1; marker = bytes[offset + 1]; }
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue; }
        if (offset + 4 > bytes.length) return null;
        const length = u16be(offset + 2);
        if (length < 2 || offset + 2 + length > bytes.length) return null;
        if ([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)) {
          if (length < 7) return null;
          return { width: u16be(offset + 7), height: u16be(offset + 5) };
        }
        if (marker === 0xda) return null; // scan data before any frame header
        offset += 2 + length;
      }
      return null;
    }
    if (mimeType === 'image/webp') {
      if (bytes.length < 21) return null;
      const riffSize = bytes[4] | (bytes[5] << 8) | (bytes[6] << 16) | (bytes[7] << 24);
      if (riffSize + 8 > bytes.length) return null;
      const chunk = bytes.subarray(12, 16).toString();
      if (chunk === 'VP8X' && bytes.length >= 30) return { width: u24le(24) + 1, height: u24le(27) + 1 };
      if (chunk === 'VP8L' && bytes.length >= 25 && bytes[20] === 0x2f) {
        const bits = bytes[21] | (bytes[22] << 8) | (bytes[23] << 16) | (bytes[24] << 24);
        return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
      }
      if (chunk === 'VP8 ' && bytes.length >= 30 && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
        return { width: u16le(26) & 0x3fff, height: u16le(28) & 0x3fff };
      }
      return null;
    }
    return null;
  }
  function validateCaptainDocument(body) {
    const type = String(body.documentType || '');
    if (!domain.CAPTAIN_DOCUMENT_TYPES.includes(type)) throw httpError(422, 'نوع المستند غير صحيح');
    const dataUrl = String(body.dataUrl || '');
    const match = dataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
    if (!match) throw httpError(422, 'ارفع صورة JPG أو PNG أو WebP فقط');
    const bytes = Buffer.from(match[2], 'base64');
    if (!bytes.length || bytes.length > 2_000_000) throw httpError(413, 'حجم صورة المستند يجب ألا يتجاوز 2 ميجابايت');
    const magicOk = (match[1]==='image/jpeg' && bytes[0]===0xff && bytes[1]===0xd8)
      || (match[1]==='image/png' && bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))
      || (match[1]==='image/webp' && bytes.subarray(0,4).toString()==='RIFF' && bytes.subarray(8,12).toString()==='WEBP');
    if (!magicOk) throw httpError(422, 'محتوى الصورة لا يطابق نوعها');
    const dimensions = captainDocumentImageDimensions(bytes, match[1]);
    if (!dimensions || dimensions.width < 300 || dimensions.height < 200
      || dimensions.width > 8000 || dimensions.height > 8000
      || dimensions.width * dimensions.height > 20_000_000) {
      const e = httpError(422, 'الصورة غير صالحة أو أبعادها صغيرة؛ ارفع صورة واضحة لا تقل عن 300×200');
      e.code = 'invalid_document_image'; throw e;
    }
    return { type, dataUrl, mimeType: match[1], sizeBytes: bytes.length,
      width: dimensions.width, height: dimensions.height,
      fileName: String(body.fileName || '').replace(/[^\w.\- ]/g,'').slice(0,100) || null,
      sha256: crypto.createHash('sha256').update(bytes).digest('hex') };
  }
  const captainDocumentUploadsEnabled = () => options.captainDocumentUploadsEnabled === true || process.env.CAPTAIN_DOCUMENT_UPLOADS_ENABLED === '1';
  const captainDocumentView = (d) => d ? ({ id:d.id,captainId:d.captain_id,documentType:d.document_type,fileName:d.file_name,mimeType:d.mime_type,sizeBytes:d.size_bytes,sha256:d.sha256,status:d.status,reviewNote:d.review_note,reviewedBy:d.reviewed_by,reviewedAt:d.reviewed_at,expiresAt:d.expires_at||null,supersededAt:d.superseded_at||null,imageWidth:d.image_width||null,imageHeight:d.image_height||null,createdAt:d.created_at,updatedAt:d.updated_at }) : null;
  function requiredCaptainDocuments(vehicleType) {
    // Every ride vehicle needs identity, driving and vehicle licensing plus
    // a vehicle photo. Unknown vehicle is fail-closed with the same full set.
    const vehicle = normalizeCaptainVehicle(vehicleType);
    const byVehicle = {
      taxi: domain.CAPTAIN_DOCUMENT_TYPES,
      private_car: domain.CAPTAIN_DOCUMENT_TYPES,
      microbus: domain.CAPTAIN_DOCUMENT_TYPES,
      motorcycle: domain.CAPTAIN_DOCUMENT_TYPES,
    };
    return [...(byVehicle[vehicle] || domain.CAPTAIN_DOCUMENT_TYPES)];
  }
  function expireCaptainDocuments(captainId = null) {
    const now = nowIso();
    const rows = captainId
      ? all("SELECT * FROM captain_documents WHERE captain_id=? AND status IN ('pending','approved') AND expires_at IS NOT NULL AND expires_at<=?", captainId, now)
      : all("SELECT * FROM captain_documents WHERE status IN ('pending','approved') AND expires_at IS NOT NULL AND expires_at<=?", now);
    for (const doc of rows) {
      const changed = run("UPDATE captain_documents SET status='expired',updated_at=? WHERE id=? AND status IN ('pending','approved')", now, doc.id);
      if (!changed.changes) continue;
      audit(null, 'captain_document', doc.id, 'expired', { captainId: doc.captain_id, documentType: doc.document_type, expiresAt: doc.expires_at });
      const captain = one('SELECT verification_status FROM users WHERE id=?', doc.captain_id);
      if (captain?.verification_status === 'verified') {
        run("UPDATE users SET verification_status='pending',verification_note=?,verification_reviewed_at=NULL,verification_reviewed_by=NULL WHERE id=? AND verification_status='verified'",
          'انتهت صلاحية مستند تحقق مطلوب؛ ارفع نسخة حديثة للمراجعة', doc.captain_id);
      }
      notify(doc.captain_id, 'انتهت صلاحية مستند التحقق', 'ارفع نسخة حديثة من المستند المنتهي حتى تكتمل مراجعة حسابك.');
    }
    return rows.length;
  }
  function captainDocumentState(captain) {
    expireCaptainDocuments(captain.id);
    const required = requiredCaptainDocuments(captain.vehicle_type);
    const rows = all('SELECT * FROM captain_documents WHERE captain_id=? ORDER BY created_at DESC,id DESC', captain.id);
    const current = {};
    for (const row of rows) if (row.status !== 'superseded' && !current[row.document_type]) current[row.document_type] = row;
    const missing = required.filter((type) => current[type]?.status !== 'approved');
    return { required, current, missing, complete: missing.length === 0,
      statuses: Object.fromEntries(required.map((type) => [type, current[type]?.status || 'missing'])) };
  }
  function assertCaptainDocumentsApproved(captain) {
    const state = captainDocumentState(captain);
    if (!state.complete) {
      const e = httpError(409, 'لا يمكن اعتماد الكابتن قبل قبول كل مستندات التحقق المطلوبة وعدم انتهاء صلاحيتها');
      e.code = 'captain_documents_incomplete'; e.missingDocuments = state.missing; e.documentStatuses = state.statuses;
      throw e;
    }
    return state;
  }
  function publicUser(user, options = {}) {
    if (!user) return null;
    const accountBaseRole = baseRole(user);
    const activeRole = effectiveRole(user);
    const granted = grantedRoles(user);
    const statsRole = options.roleOverride || (['customer','captain'].includes(activeRole) ? activeRole : (['customer','captain'].includes(accountBaseRole) ? accountBaseRole : 'customer'));
    const stats = userStats(user.id, statsRole);
    const trust = trustForUser({ ...user, role: statsRole }, stats, options.includeTrustReason === true);
    return {
      id: user.id, role: options.roleOverride || activeRole, baseRole: accountBaseRole, activeRole,
      multiRoleEnabled: granted.length > 0, grantedRoles: granted, grantedRoleExpiries: activeRoleGrantExpiries(user, granted), name: user.name,
      phone: String(user.phone || '').startsWith('google:') ? '' : user.phone,
      needsPhone: String(user.phone || '').startsWith('google:'),
      phoneVerified: Boolean(user.phone_verified_at),
      phoneVerificationStatus: user.phone_verification_status || 'unverified',
      phoneVerifiedAt: user.phone_verified_at || null,
      authProvider: one("SELECT provider FROM auth_identities WHERE user_id=?", user.id)?.provider || 'password',
      email: user.email,
      status: user.status, verificationStatus: user.verification_status, verificationNote: user.verification_note || null, verificationDocumentReference: user.verification_document_reference || null, verificationReviewedAt: user.verification_reviewed_at || null,
      vehicleType: user.vehicle_type, vehiclePlate: user.vehicle_plate,
      gender: user.gender || null, needsGender: !validGender(user.gender),
      orderSuspension: orderSuspension(user),
      referralCode: user.referral_code, feeExemptOrders: feeExemptOrdersTotal(user), fareCreditBalance: user.fare_credit_balance || 0, consent: consentState({ ...user, role: activeRole }), captainDocumentUploadsEnabled: captainDocumentUploadsEnabled(),
      createdAt: user.created_at, stats, trust, activityRank: domain.activityRank(stats, statsRole),
      rankingScore: statsRole === 'captain' ? domain.captainScore(stats) : trust.score,
      rankingEligible: statsRole === 'captain' && (stats.effectiveCompletedOrders ?? stats.completedOrders) >= domain.RANKING_MIN_COMPLETED,
      capabilities: capabilitiesFor({ ...user, role: activeRole }), banUntil: user.ban_until || null, banReason: user.ban_reason || null, closedAt: user.closed_at || null, forceProfileCompletion: Boolean(user.force_profile_completion),
    };
  }

  function couponView(c) { return c ? { id:c.id, code:c.code, title:c.title, audience:c.audience, rewardType:c.reward_type, amount:c.amount, maxRedemptions:c.max_redemptions, perUserLimit:c.per_user_limit, startsAt:c.starts_at, expiresAt:c.expires_at, active:Boolean(c.active), redemptionCount:c.redemption_count, createdBy:c.created_by, createdAt:c.created_at, updatedAt:c.updated_at } : null; }
  function couponInput(body, existing = {}) {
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
    return { code, title, audience, rewardType, amount: rewardType === 'fare_credit' ? domain.money(amount) : amount, maxRedemptions: maxRedemptions === '' || maxRedemptions === null ? null : Number(maxRedemptions), perUserLimit, startsAt: startsAt || null, expiresAt: expiresAt || null, active };
  }
  function myCoupons(userId) {
    const u = one('SELECT id, fare_credit_balance, fee_exempt_orders FROM users WHERE id=?', userId);
    return { fareCreditBalance: u?.fare_credit_balance || 0, feeExemptOrders: feeExemptOrdersTotal(u),
      redemptions: all(`SELECT r.id,r.reward_type,r.amount,r.created_at,c.code,c.title FROM coupon_redemptions r JOIN coupons c ON c.id=r.coupon_id WHERE r.user_id=? ORDER BY r.created_at DESC LIMIT 100`, userId)
        .map((r) => ({ id:r.id, code:r.code, title:r.title, rewardType:r.reward_type, amount:r.amount, createdAt:r.created_at })) };
  }
  function pointState(captainId) {
    const dateKey = domain.cairoDateKey();
    const usage = one('SELECT * FROM negotiation_usage WHERE captain_id=? AND date_key=?', captainId, dateKey)
      || { free_used: 0, paid_used: 0 };
    const wallet = one('SELECT balance FROM point_wallets WHERE captain_id=?', captainId) || { balance: 0 };
    return {
      dateKey, timezone: 'Africa/Cairo',
      freeTotal: domain.FREE_NEGOTIATIONS_PER_DAY,
      freeUsed: usage.free_used,
      freeRemaining: Math.max(0, domain.FREE_NEGOTIATIONS_PER_DAY - usage.free_used),
      paidUsedToday: usage.paid_used, paidBalance: wallet.balance,
      extraPointPrice: domain.EXTRA_NEGOTIATION_PRICE,
    };
  }
  function offerView(offer) {
    const captain = one('SELECT * FROM users WHERE id=?', offer.captain_id);
    const fee = domain.feeForFare(offer.fare, feeTiers());
    return {
      id: offer.id, orderId: offer.order_id, captainId: offer.captain_id,
      captain: captain ? (() => { const stats = userStats(captain.id, 'captain'); return { id: captain.id, name: captain.name, vehicleType: captain.vehicle_type, vehiclePlate: captain.vehicle_plate, verificationStatus: captain.verification_status, stats, trust: trustForUser(captain, stats), activityRank: domain.activityRank(stats, 'captain'), rankingEligible: (stats.effectiveCompletedOrders ?? stats.completedOrders) >= domain.RANKING_MIN_COMPLETED }; })() : null,
      kind: offer.kind, fare: offer.fare, status: offer.status,
      platformFee: fee, captainNet: fee === null ? null : domain.money(offer.fare - fee),
      feeNeedsAdminConfig: fee === null, createdAt: offer.created_at,
    };
  }
  function orderView(order, viewer = null) {
    const customer = one('SELECT * FROM users WHERE id=?', order.customer_id);
    const captain = order.captain_id ? one('SELECT * FROM users WHERE id=?', order.captain_id) : null;
    const offers = all('SELECT * FROM offers WHERE order_id=? ORDER BY created_at', order.id).map(offerView);
    const distanceKm = domain.haversineKm(order.pickup_lat, order.pickup_lng, order.dropoff_lat, order.dropoff_lng);
    const canSeePassengerDetails = viewer && (viewer.id === order.customer_id || viewer.id === order.captain_id || viewer.role === 'admin');
    const activeCaptainStages = ['captain_selected','en_route_pickup','arrived_pickup','awaiting_price_approval','purchased_or_received','en_route_customer','delivered'];
    const exactLocation = Boolean(viewer && (viewer.id === order.customer_id
      || hasCap(viewer, 'orders.view')
      || (viewer.id === order.captain_id && activeCaptainStages.includes(order.status))));
    const pickupArea = domain.approximateArea(order.pickup_address, 'منطقة الاستلام تقريبًا');
    const dropoffArea = domain.approximateArea(order.dropoff_address, 'منطقة التوصيل تقريبًا');
    const passengerGender = passengerGenderOf(order, customer);
    return {
      id: order.id, type: order.type, status: order.status,
      customer: customer ? { id: customer.id, name: customer.name, phone: viewer && (viewer.id === customer.id || viewer.id === order.captain_id || viewer.role === 'admin') ? (String(customer.phone||'').startsWith('google:') ? '' : customer.phone) : undefined, stats: userStats(customer.id, 'customer'), trust: trustForUser(customer, userStats(customer.id, 'customer')), activityRank: domain.activityRank(userStats(customer.id, 'customer'), 'customer') } : null,
      captain: captain ? { id: captain.id, name: captain.name, phone: viewer && (viewer.id === captain.id || viewer.id === order.customer_id || viewer.role === 'admin') ? (String(captain.phone||'').startsWith('google:') ? '' : captain.phone) : undefined, vehicleType: captain.vehicle_type, vehiclePlate: captain.vehicle_plate, verificationStatus: captain.verification_status, stats: userStats(captain.id, 'captain'), trust: trustForUser(captain, userStats(captain.id, 'captain')), activityRank: domain.activityRank(userStats(captain.id, 'captain'), 'captain') } : null,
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
      distanceKm, distanceKind: distanceKm === null ? null : 'straight_line_estimate',
      distanceLabel: distanceKm === null ? null : 'مسافة مستقيمة تقريبية، ليست مسافة الطريق أو وقت الوصول', details: order.details, quantity: order.quantity, notes: order.notes,
      passengerCount: order.passenger_count, vehiclePreference: order.vehicle_preference, vehicleType: order.ride_vehicle_type || (order.type === 'ride' ? 'taxi' : null), preferredCaptainGender: order.preferred_captain_gender || 'any',
      passengerGender: order.type === 'ride' && ((order.ride_vehicle_type || 'taxi') === 'motorcycle' || canSeePassengerDetails) ? passengerGender : null,
      passengerRelationship: canSeePassengerDetails ? order.passenger_relationship : null,
      passengerName: canSeePassengerDetails ? order.passenger_name : null,
      passengerPhone: canSeePassengerDetails ? order.passenger_phone : null,
      recipientName: canSeePassengerDetails ? order.recipient_name : null,
      recipientPhone: canSeePassengerDetails ? order.recipient_phone : null, stops: exactLocation ? order.stops : null,
      purchaseEstimate: order.purchase_estimate, proposedFare: order.proposed_fare, finalFare: order.final_fare,
      actualPurchaseAmount: order.actual_purchase_amount, invoiceData: order.invoice_data,
      substituteText: order.substitute_text, priceApprovalStatus: order.price_approval_status,
      platformFee: order.platform_fee, standardPlatformFee: order.standard_platform_fee,
      feeExemptApplied: Boolean(order.fee_exempt_applied), fareCreditApplied: order.fare_credit_applied || 0,
      estimatedCustomerTotal: domain.money((order.type === 'ride' ? 0 : order.purchase_estimate) + (order.final_fare || order.proposed_fare)),
      customerDueTotal: domain.money((order.type === 'ride' ? 0 : (order.actual_purchase_amount ?? order.purchase_estimate)) + (order.final_fare || order.proposed_fare) - (order.fare_credit_applied || 0)),
      deliveryConfirmation: deliveryConfirmationView(order, viewer),
      offers, createdAt: order.created_at, updatedAt: order.updated_at, completedAt: order.completed_at,
    };
  }
  function requireRole(user, roles) {
    if (!user) throw httpError(401, 'سجّل الدخول أولًا');
    if (!roles.includes(user.role)) throw httpError(403, 'ليس لديك صلاحية لهذا الإجراء');
    if (user.status !== 'active') throw httpError(403, 'الحساب موقوف');
  }
  function capabilitiesFor(user) {
    if (!user || !PRIVILEGED_ROLES.includes(user.role)) return [];
    const caps = new Set(ROLE_CAPABILITY_DEFAULTS[user.role] || []);
    const grants = all(`SELECT * FROM capability_grants WHERE revoked_at IS NULL
      AND expires_at IS NOT NULL AND expires_at>? AND julianday(expires_at)-julianday(created_at)<=90.000001
      AND ((subject_type='role' AND subject_id=?) OR (subject_type='user' AND subject_id=?))`, nowIso(), user.role, user.id);
    for (const g of grants) if (CAPABILITY_KEYS.includes(g.capability)) caps.add(g.capability);
    // Ahmed rule: support never sees or creates/edits coupons, even via a grant.
    if (user.role === 'support') { caps.delete('coupons.view'); caps.delete('coupons.manage'); }
    return [...caps];
  }
  function hasCap(user, cap) { return Boolean(user && capabilitiesFor(user).includes(cap)); }
  function requireCap(user, cap) {
    requireRole(user, PRIVILEGED_ROLES);
    if (!hasCap(user, cap)) { const e = httpError(403, 'هذا الإجراء خارج صلاحياتك الممنوحة'); e.code = 'capability_required'; e.capability = cap; throw e; }
  }
  function feeReliefTotal(orderId) {
    return Number(one(`SELECT COALESCE(SUM(amount),0) total FROM ledger WHERE order_id=?
      AND type IN (${FEE_RELIEF_LEDGER_TYPES.map(() => '?').join(',')})`, orderId, ...FEE_RELIEF_LEDGER_TYPES)?.total || 0);
  }
  function feeCapPlan(order, currentFee) {
    const priorRelief = feeReliefTotal(order.id);
    const originalFee = domain.money(order.standard_platform_fee ?? (currentFee + priorRelief));
    const supportFloor = Math.ceil(originalFee * 50) / 100;
    return { priorRelief, originalFee, supportFloor, supportMaxRelief: domain.money(originalFee - supportFloor) };
  }
  function assertFeeReductionWithinCap(user, plan, currentFee, reduction) {
    if (user.role === 'support') {
      if (reduction > plan.supportMaxRelief + 0.001 || plan.priorRelief + reduction > plan.supportMaxRelief + 0.001
        || currentFee - reduction < plan.supportFloor - 0.001) {
        throw httpError(403, 'خصم خدمة العملاء تراكميًا بحد أقصى 50% من رسوم المنصة الأصلية، والأكتر يحتاج مدير أو مطور', 'support_fee_discount_limit');
      }
    } else if (plan.priorRelief + reduction > plan.originalFee + 0.001) {
      throw httpError(409, 'تعديل الرسوم يتعارض مع تخفيضات مسجلة سابقة على الطلب', 'fee_adjustment_conflict');
    }
  }
  function isSuperAccount(target) { return Boolean(target && (baseRole(target) === 'developer' || grantedRoles(target).includes('developer'))); }
  function cleanReason(body, required = true) {
    const reason = String(body?.reason || body?.note || '').trim().slice(0, 500);
    if (required && reason.length < 3) throw httpError(422, 'اكتب سببًا واضحًا للإجراء', 'reason_required');
    return reason || null;
  }
  function supportPreviewText(value) {
    const text = String(value || '').replace(/\s+/g, ' ').trim();
    return text.length > 120 ? `${text.slice(0, 119)}…` : text;
  }
  function supportThreadView(t, viewer) {
    if (!t) return null;
    const isOwner = viewer && viewer.id === t.user_id;
    const staffViewer = viewer && PRIVILEGED_ROLES.includes(viewer.role) && !isOwner;
    // List queries JOIN owner/assignee (owner_* / assignee_* columns) so an
    // inbox page costs one query, not two per thread; single-thread callers
    // without the JOIN fall back to the point lookups.
    const owner = !staffViewer ? null
      : t.owner_id !== undefined ? (t.owner_id ? { id: t.owner_id, name: t.owner_name, role: t.owner_role, status: t.owner_status, verification_status: t.owner_verification_status } : null)
      : one('SELECT id,name,role,status,verification_status FROM users WHERE id=?', t.user_id);
    const assignee = !staffViewer || !t.assigned_to ? null
      : t.assignee_id !== undefined ? (t.assignee_id ? { id: t.assignee_id, name: t.assignee_name, role: t.assignee_role } : null)
      : one('SELECT id,name,role FROM users WHERE id=?', t.assigned_to);
    const ordinarySupport = staffViewer && viewer.role === 'support';
    // Preview privacy: always the latest PUBLIC message, truncated, for
    // every viewer. Internal notes never surface in an inbox preview,
    // even for staff who may read them inside the thread.
    const previewRow = t.last_message_preview !== undefined
      ? { body: t.last_message_preview, created_at: t.last_message_preview_at, sender_role: t.last_message_preview_role }
      : one(`SELECT body,created_at,sender_role FROM support_messages
          WHERE thread_id=? AND is_internal=0 ORDER BY created_at DESC, id DESC LIMIT 1`, t.id);
    const lastMessage = supportPreviewText(previewRow?.body);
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
  const INFORMATIONAL_LEDGER_TYPES = ['platform_fee', 'fee_exemption_applied'];
  const ledgerBalanceSql = `type NOT IN (${INFORMATIONAL_LEDGER_TYPES.map((t) => `'${t}'`).join(',')})`;
  function feeExemptOrdersTotal(user) {
    if (!user) return 0;
    const stamp = nowIso();
    const granted = one(`SELECT COALESCE(SUM(orders_remaining),0) total FROM fee_exemptions
      WHERE user_id=? AND kind='orders' AND status='active' AND orders_remaining>0
        AND (starts_at IS NULL OR starts_at<=?) AND (expires_at IS NULL OR expires_at>?)`, user.id, stamp, stamp);
    return Number(user.fee_exempt_orders || 0) + Number(granted?.total || 0);
  }
  function accountingSummary(from = null, to = null, userId = null) {
    const where = ['1=1']; const params = [];
    if (from) { where.push('created_at>=?'); params.push(from); }
    if (to) { where.push('created_at<=?'); params.push(to); }
    if (userId) { where.push('user_id=?'); params.push(userId); }
    const w = where.join(' AND ');
    const byType = all(`SELECT type, COUNT(*) c, COALESCE(SUM(amount),0) total FROM ledger WHERE ${w} GROUP BY type ORDER BY type`, ...params);
    const get = (types) => byType.filter((r) => types.includes(r.type)).reduce((a, r) => a + Number(r.total || 0), 0);
    const day = all(`SELECT substr(created_at,1,10) period, COUNT(*) c, COALESCE(SUM(amount),0) total FROM ledger WHERE ${w} AND ${ledgerBalanceSql} GROUP BY period ORDER BY period DESC LIMIT 62`, ...params);
    const month = all(`SELECT substr(created_at,1,7) period, COUNT(*) c, COALESCE(SUM(amount),0) total FROM ledger WHERE ${w} AND ${ledgerBalanceSql} GROUP BY period ORDER BY period DESC LIMIT 24`, ...params);
    const balances = all(`SELECT user_id, COALESCE(SUM(amount),0) balance, COUNT(*) entries FROM ledger WHERE ${w} AND ${ledgerBalanceSql} AND user_id IS NOT NULL GROUP BY user_id ORDER BY ABS(balance) DESC LIMIT 200`, ...params);
    // exemptionsGranted follows the same user/date filters as the rest of
    // the summary and counts only grants in force now: a captain statement
    // must not show the whole platform's grants, nor expired/future ones.
    const stamp = nowIso();
    const exWhere = ["status='active'", '(starts_at IS NULL OR starts_at<=?)', '(expires_at IS NULL OR expires_at>?)'];
    const exParams = [stamp, stamp];
    if (userId) { exWhere.push('user_id=?'); exParams.push(userId); }
    if (from) { exWhere.push('created_at>=?'); exParams.push(from); }
    if (to) { exWhere.push('created_at<=?'); exParams.push(to); }
    const exemptionsGranted = one(`SELECT COUNT(*) c FROM fee_exemptions WHERE ${exWhere.join(' AND ')}`, ...exParams).c;
    return { byType, daily: day, monthly: month, balances,
      platformFees: -get(['platform_fee']), feeAdjustments: get(['fee_waiver','fee_reduction','fee_refund','fee_adjustment']),
      fareCredits: -get(['coupon_fare_credit_applied']), pointPurchases: get(['negotiation_points_purchase']),
      pointRefunds: get(['negotiation_points_refund']), couponCosts: get(byType.map((r) => r.type).filter((t) => t.startsWith('coupon_'))),
      exemptionsGranted,
      totalLedger: byType.filter((r) => !INFORMATIONAL_LEDGER_TYPES.includes(r.type)).reduce((a, r) => a + Number(r.total || 0), 0) };
  }

  const ACCOUNTING_SETTLEMENT_TYPES = ['adjustment_credit','adjustment_debit','fee_waiver','fee_reduction','fee_refund','fee_adjustment','reversal'];
  const parseLedgerMetadata = (row) => { try { return JSON.parse(row?.metadata || '{}') || {}; } catch { return {}; } };
  function accountingFilters(url) {
    const filters = { userId: url.searchParams.get('userId') || null, type: url.searchParams.get('type') || null,
      from: url.searchParams.get('from') || null, to: url.searchParams.get('to') || null };
    for (const key of ['from','to']) if (filters[key] && Number.isNaN(Date.parse(filters[key])))
      throw httpError(422, 'تاريخ التصفية غير صحيح', 'invalid_accounting_date');
    if (filters.from && filters.to && Date.parse(filters.from) > Date.parse(filters.to))
      throw httpError(422, 'نطاق تاريخ المحاسبة غير صحيح', 'invalid_accounting_date_range');
    if (filters.userId && !one('SELECT id FROM users WHERE id=?', filters.userId))
      throw httpError(404, 'الحساب غير موجود', 'accounting_user_not_found');
    return filters;
  }
  function accountingLedgerPage(url, { defaultLimit = 500, maxLimit = 500 } = {}) {
    const filters = accountingFilters(url);
    const { limit, cursor } = pageParams(url, { defaultLimit, maxLimit });
    const where = ['1=1']; const params = [];
    if (filters.userId) { where.push('user_id=?'); params.push(filters.userId); }
    if (filters.type) { where.push('type=?'); params.push(filters.type); }
    if (filters.from) { where.push('created_at>=?'); params.push(filters.from); }
    if (filters.to) { where.push('created_at<=?'); params.push(filters.to); }
    if (cursor) { where.push('(created_at<? OR (created_at=? AND id<?))'); params.push(cursor[0], cursor[0], cursor[1]); }
    const fetched = all(`SELECT * FROM ledger WHERE ${where.join(' AND ')} ORDER BY created_at DESC, id DESC LIMIT ?`, ...params, limit + 1);
    const { page, pagination } = pageSlice(fetched, limit, (row) => [row.created_at, row.id]);
    return { filters, rows: page, pagination: { ...pagination, rowCount: page.length,
      isComplete: !pagination.hasMore, cursor: url.searchParams.get('cursor') || null } };
  }
  function accountingLegacyReport() {
    const stamp = nowIso();
    const possibleDoubleExemptions = all(`SELECT u.id user_id, u.fee_exempt_orders counter_orders,
        COALESCE(SUM(f.orders_remaining),0) active_grant_orders, COUNT(f.id) active_grants
      FROM users u JOIN fee_exemptions f ON f.user_id=u.id AND f.kind='orders' AND f.status='active'
        AND f.orders_remaining>0 AND (f.starts_at IS NULL OR f.starts_at<=?) AND (f.expires_at IS NULL OR f.expires_at>?)
      WHERE u.fee_exempt_orders>0 GROUP BY u.id,u.fee_exempt_orders ORDER BY u.id LIMIT 501`, stamp, stamp);
    const orphanUser = all(`SELECT l.id,l.user_id,l.order_id,l.type,l.amount,l.reference,l.created_at FROM ledger l
      LEFT JOIN users u ON u.id=l.user_id WHERE l.user_id IS NOT NULL AND u.id IS NULL ORDER BY l.created_at DESC,l.id DESC LIMIT 501`);
    const orphanOrder = all(`SELECT l.id,l.user_id,l.order_id,l.type,l.amount,l.reference,l.created_at FROM ledger l
      LEFT JOIN orders o ON o.id=l.order_id WHERE l.order_id IS NOT NULL AND o.id IS NULL ORDER BY l.created_at DESC,l.id DESC LIMIT 501`);
    const unrelated = all(`SELECT l.id,l.user_id,l.order_id,l.type,l.amount,l.reference,l.created_at FROM ledger l
      JOIN orders o ON o.id=l.order_id WHERE l.user_id IS NOT NULL AND l.user_id<>o.customer_id
        AND (o.captain_id IS NULL OR l.user_id<>o.captain_id) ORDER BY l.created_at DESC,l.id DESC LIMIT 501`);
    const reversals = all("SELECT * FROM ledger WHERE type='reversal' ORDER BY created_at DESC,id DESC LIMIT 5001");
    const reversalIssues = []; const seenOriginals = new Map();
    for (const row of reversals) {
      const meta = parseLedgerMetadata(row); const originalReference = meta.reversesReference || null;
      const original = originalReference ? one('SELECT * FROM ledger WHERE reference=?', originalReference) : null;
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
        if (INFORMATIONAL_LEDGER_TYPES.includes(original.type)) issues.push('reverses_informational_entry');
      }
      if (issues.length) reversalIssues.push({ id: row.id, reference: row.reference, reversesReference: originalReference, issues });
    }
    const informational = one(`SELECT COUNT(*) entries, COALESCE(SUM(amount),0) total FROM ledger WHERE type IN ('platform_fee','fee_exemption_applied')`);
    const sections = {
      possibleDoubleOrdersExemptions: possibleDoubleExemptions.slice(0, 500),
      orphanUserLedger: orphanUser.slice(0, 500), orphanOrderLedger: orphanOrder.slice(0, 500),
      unrelatedUserOrderLedger: unrelated.slice(0, 500), reversalIssues: reversalIssues.slice(0, 500),
    };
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
  function validateAccountingSettlement(actor, body, reason, rawAmount) {
    const type = String(body.type || 'adjustment_credit');
    if (!ACCOUNTING_SETTLEMENT_TYPES.includes(type)) throw httpError(422, 'نوع التسوية غير صحيح', 'invalid_accounting_type');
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
      original = reversesEntryId ? one('SELECT * FROM ledger WHERE id=?', reversesEntryId)
        : one('SELECT * FROM ledger WHERE reference=?', reversesReference);
      if (!original) throw httpError(404, 'القيد الأصلي غير موجود', 'reversal_original_not_found');
      if (reversesReference && original.reference !== reversesReference)
        throw httpError(409, 'مرجع القيد الأصلي لا يطابق القيد المحدد', 'reversal_original_mismatch');
      reversesReference = original.reference;
      if (original.type === 'reversal') throw httpError(409, 'لا يمكن عكس قيد عكس', 'reversal_of_reversal_forbidden');
      if (INFORMATIONAL_LEDGER_TYPES.includes(original.type))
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
      amount = domain.money(-Number(original.amount));
      const prior = all("SELECT * FROM ledger WHERE type='reversal'").find((row) => parseLedgerMetadata(row).reversesReference === reversesReference);
      if (prior) {
        const meta = parseLedgerMetadata(prior);
        return { type, userId, orderId, amount, original, reversesReference, priorReversal: prior, priorIdempotencyKey: meta.idempotencyKey || null };
      }
    } else {
      if (amount === null || amount === undefined || !(amount > 0))
        throw httpError(422, 'مبلغ التسوية يجب أن يكون أكبر من صفر', 'invalid_accounting_amount');
      amount = type === 'adjustment_debit' ? -Math.abs(amount) : Math.abs(amount);
    }
    if (userId) {
      const target = one('SELECT id,status FROM users WHERE id=?', userId);
      if (!target) throw httpError(404, 'الحساب غير موجود', 'accounting_user_not_found');
      if (target.status === 'deleted') throw httpError(409, 'لا يمكن تسوية حساب محذوف', 'accounting_user_deleted');
    }
    if (orderId) {
      const order = one('SELECT id,customer_id,captain_id FROM orders WHERE id=?', orderId);
      if (!order) throw httpError(404, 'الطلب غير موجود', 'accounting_order_not_found');
      if (userId && userId !== order.customer_id && userId !== order.captain_id)
        throw httpError(422, 'الحساب لا يخص هذا الطلب', 'accounting_user_order_mismatch');
    }
    if (type.startsWith('fee_') && (!userId || !orderId))
      throw httpError(422, 'تسوية الرسوم تحتاج حسابًا وطلبًا مرتبطين', 'accounting_fee_target_required');
    return { type, userId, orderId, amount, original, reversesReference, priorReversal: null, reason };
  }
  function accountingIdempotencyMatches(existing, plan, key, reason) {
    const meta = parseLedgerMetadata(existing);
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
  function feeAdjustmentIdempotencyMatches(existing, op) {
    const meta = parseLedgerMetadata(existing);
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
      return Math.abs(amount - domain.money(base * Number(op.percent || 0) / 100)) <= 0.005;
    }
    if (op.mode === 'reduce' || op.mode === 'fixed') {
      // Landed amount was min(amountInput, fee then); a larger input only
      // matches when the fee itself capped it.
      if (Number(op.amount) < amount - 0.005) return false;
      return Number(op.amount) <= amount + 0.005 || Number(meta.currentFee) <= amount + 0.005;
    }
    return true; // waive/refund: mode+order+reason+note+executor is the operation
  }
  function assertFeeAdjustmentIdempotency(existing, op) {
    if (existing && !feeAdjustmentIdempotencyMatches(existing, op))
      throw httpError(409, 'مفتاح منع التكرار مستخدم لتعديل رسوم مختلف', 'idempotency_conflict');
    return Boolean(existing);
  }
  // Fee-exemption grant idempotency: the key is bound to the exact grant
  // operation (user, kind, amount/orders inputs, starts/expires, reason).
  // The input fingerprint lives in the grant ledger metadata; grants made
  // before it existed are matched from the stored row itself. Reusing the
  // key for a different grant is a 409, never a false duplicate success.
  function feeExemptionDate(value) {
    if (value === undefined || value === null || value === '') return null;
    const text = String(value).trim();
    if (!text) return null;
    const parsed = Date.parse(text);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : text;
  }
  function feeExemptionOperation(body, kind, reason) {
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
      startsAt: feeExemptionDate(body.startsAt), expiresAt: feeExemptionDate(body.expiresAt),
    };
  }
  function feeExemptionIdempotencyMatches(existing, ledgerRow, op) {
    const numEq = (a, b) => (a == null && b == null)
      || (a != null && b != null && Number.isFinite(Number(a)) && Number.isFinite(Number(b))
        && Math.abs(Number(a) - Number(b)) <= 0.005);
    if (!existing || existing.user_id !== op.userId || existing.kind !== op.kind
      || !numEq(existing.amount, op.amount) || Number(existing.orders_total) !== op.orders
      || feeExemptionDate(existing.starts_at) !== op.startsAt
      || feeExemptionDate(existing.expires_at) !== op.expiresAt
      || existing.reason !== op.reason) return false;
    const meta = parseLedgerMetadata(ledgerRow);
    if (meta.operation !== 'fee_exemption_grant') return true; // legacy grant
    return meta.userId === op.userId && meta.kind === op.kind
      && numEq(meta.amountInput ?? null, op.amountInput)
      && numEq(meta.ordersInput ?? null, op.ordersInput)
      && feeExemptionDate(meta.startsAt) === op.startsAt
      && feeExemptionDate(meta.expiresAt) === op.expiresAt
      && meta.reason === op.reason;
  }
  function assertFeeExemptionIdempotency(existing, op) {
    if (!existing) return false;
    const ledgerRow = one('SELECT * FROM ledger WHERE reference=?', `fee_exemption:${existing.id}`);
    if (!feeExemptionIdempotencyMatches(existing, ledgerRow, op))
      throw httpError(409, 'مفتاح منع التكرار مستخدم لمنح إعفاء رسوم مختلف', 'idempotency_conflict');
    return true;
  }
  function getOrder(orderId) {
    const order = one('SELECT * FROM orders WHERE id=?', orderId);
    if (!order) throw httpError(404, 'الطلب غير موجود');
    return order;
  }
  function setOrderStatus(order, status, actorId, metadata = {}) {
    run('UPDATE orders SET status=?, updated_at=? WHERE id=?', status, nowIso(), order.id);
    audit(actorId, 'order', order.id, `status:${order.status}->${status}`, metadata);
    return getOrder(order.id);
  }
  const DELIVERY_CODE_TTL_MS = 30 * 60 * 1000;
  const isProductionEnv = ['production','prod'].includes(String(env.NODE_ENV || env.ENVIRONMENT || '').toLowerCase());
  // Production must use its own delivery-code secret. SESSION_SECRET/scrypt are
  // local/test fallbacks only, so a missing production secret fails closed.
  const deliveryCodeSecret = () => isProductionEnv
    ? String(env.DELIVERY_CODE_SECRET || '')
    : String(env.DELIVERY_CODE_SECRET || env.SESSION_SECRET || '');
  const deliveryCodeConfigured = () => !isProductionEnv || deliveryCodeSecret().length >= 16;
  const requireDeliveryCodeSecret = () => {
    if (deliveryCodeConfigured()) return;
    const error = httpError(503, 'إعداد كود التسليم غير مكتمل في الإنتاج: عيّن DELIVERY_CODE_SECRET بقيمة قوية لا تقل عن 16 حرفًا في مخزن الأسرار.', 'delivery_code_secret_not_configured');
    error.config = 'DELIVERY_CODE_SECRET';
    throw error;
  };
  function deliveryCodeHash(orderId, salt, code, algo) {
    if (algo === 'hmac-sha256') return crypto.createHmac('sha256', deliveryCodeSecret()).update(`${orderId}:${salt}:${code}`).digest('hex');
    return crypto.scryptSync(String(code), `${orderId}:${salt}`, 64).toString('hex');
  }
  function encryptDeliveryCode(code) {
    const secret = deliveryCodeSecret(); if (!secret) return null;
    const key = crypto.createHash('sha256').update(secret).digest();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const data = Buffer.concat([cipher.update(String(code), 'utf8'), cipher.final()]);
    return [iv, cipher.getAuthTag(), data].map((b) => b.toString('base64url')).join('.');
  }
  function decryptDeliveryCode(ciphertext) {
    const secret = deliveryCodeSecret(); if (!secret || !ciphertext) return null;
    try {
      const [iv, tag, data] = String(ciphertext).split('.').map((v) => Buffer.from(v, 'base64url'));
      const key = crypto.createHash('sha256').update(secret).digest();
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
    } catch { return null; }
  }
  function latestDeliveryCode(orderId) {
    return one('SELECT * FROM delivery_confirmation_codes WHERE order_id=? ORDER BY created_at DESC, rowid DESC LIMIT 1', orderId);
  }
  function expireDeliveryCode(row) {
    if (row && row.status === 'active' && Date.parse(row.expires_at) <= Date.now()) {
      run("UPDATE delivery_confirmation_codes SET status='expired', updated_at=? WHERE id=? AND status='active'", nowIso(), row.id);
      return { ...row, status: 'expired' };
    }
    return row;
  }
  function deliveryConfirmationView(order, viewer) {
    if (!viewer || (viewer.id !== order.customer_id && viewer.id !== order.captain_id && !viewer.role === 'admin')) return null;
    const row = expireDeliveryCode(latestDeliveryCode(order.id));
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
  function createDeliveryCode(order, actorId, reason) {
    requireDeliveryCodeSecret();
    const code = String(crypto.randomInt(0, 10000)).padStart(4, '0');
    const salt = crypto.randomBytes(16).toString('hex');
    const algo = deliveryCodeSecret() ? 'hmac-sha256' : 'scrypt';
    const stamp = nowIso();
    run("UPDATE delivery_confirmation_codes SET status='superseded', updated_at=? WHERE order_id=? AND status IN ('active','locked','frozen','expired')", stamp, order.id);
    const rowId = id('dcc');
    run(`INSERT INTO delivery_confirmation_codes
      (id,order_id,customer_id,captain_id,code_hash,code_salt,hash_algo,code_ciphertext,status,attempts,max_attempts,expires_at,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,'active',0,5,?,?,?)`,
      rowId, order.id, order.customer_id, order.captain_id,
      deliveryCodeHash(order.id, salt, code, algo), salt, algo, encryptDeliveryCode(code),
      new Date(Date.now() + DELIVERY_CODE_TTL_MS).toISOString(), stamp, stamp);
    audit(actorId, 'order', order.id, 'delivery_code_created', { reason, expiresInMinutes: 30 });
    return { code, row: one('SELECT * FROM delivery_confirmation_codes WHERE id=?', rowId) };
  }
  function freezeDeliveryCode(orderId, actorId, reason) {
    const changed = run("UPDATE delivery_confirmation_codes SET status='frozen', updated_at=? WHERE order_id=? AND status IN ('active','locked')", nowIso(), orderId);
    if (changed.changes) audit(actorId, 'order', orderId, 'delivery_code_frozen', { reason });
    return changed.changes;
  }
  function completeOrderWithDeliveryCode(order, actorId) {
    const standardFee = domain.feeForFare(order.final_fare, feeTiers());
    if (standardFee === null) throw httpError(422, 'شريحة رسوم هذه الأجرة غير مهيأة إداريًا');
    const captain = one('SELECT * FROM users WHERE id=?', order.captain_id);
    let chargedFee = standardFee; let exemptApplied = 0;
    if (standardFee > 0 && captain.fee_exempt_orders > 0) {
      const exempt = run('UPDATE users SET fee_exempt_orders=fee_exempt_orders-1 WHERE id=? AND fee_exempt_orders>0', captain.id);
      if (exempt.changes) { chargedFee = 0; exemptApplied = 1; }
    }
    if (chargedFee > 0) {
      const grant = one(`SELECT * FROM fee_exemptions WHERE user_id=? AND status='active'
        AND (starts_at IS NULL OR starts_at<=?) AND (expires_at IS NULL OR expires_at>?)
        AND (kind<>'orders' OR orders_remaining>0) ORDER BY created_at ASC LIMIT 1`, captain.id, nowIso(), nowIso());
      if (grant) {
        if (grant.kind === 'orders') {
          const used = run("UPDATE fee_exemptions SET orders_remaining=orders_remaining-1, status=CASE WHEN orders_remaining-1<=0 THEN 'exhausted' ELSE status END, updated_at=? WHERE id=? AND status='active' AND orders_remaining>0", nowIso(), grant.id);
          if (used.changes) { chargedFee = 0; exemptApplied = 1; }
        } else if (grant.kind === 'time') { chargedFee = 0; exemptApplied = 1; }
        else if (grant.kind === 'percent') chargedFee = domain.money(chargedFee * Math.max(0, 100 - Math.min(100, grant.amount)) / 100);
        else if (grant.kind === 'fixed') chargedFee = domain.money(Math.max(0, chargedFee - grant.amount));
        if (chargedFee < standardFee) run('INSERT OR IGNORE INTO ledger VALUES(?,?,?,?,?,?,?,?)', id('led'), captain.id, order.id, 'fee_exemption_applied', domain.money(standardFee - chargedFee), `order:${order.id}:fee_exemption:${grant.id}`, JSON.stringify({ exemptionId: grant.id, kind: grant.kind, standardFee, chargedFee }), nowIso());
      }
    }
    const customer = one('SELECT * FROM users WHERE id=?', order.customer_id);
    const fareCreditApplied = domain.money(Math.min(customer.fare_credit_balance || 0, order.final_fare));
    if (fareCreditApplied > 0) run('UPDATE users SET fare_credit_balance=fare_credit_balance-? WHERE id=? AND fare_credit_balance>=?', fareCreditApplied, customer.id, fareCreditApplied);
    const claimed = run(`UPDATE orders SET status='completed', platform_fee=?, standard_platform_fee=?, fee_exempt_applied=?, fare_credit_applied=?, completed_at=?, updated_at=? WHERE id=? AND status='delivered'`,
      chargedFee, standardFee, exemptApplied, fareCreditApplied, nowIso(), nowIso(), order.id);
    if (!claimed.changes) throw httpError(409, 'لا يمكن إكمال الطلب الآن');
    if (fareCreditApplied > 0) run('INSERT OR IGNORE INTO ledger VALUES(?,?,?,?,?,?,?,?)', id('led'), customer.id, order.id,
      'coupon_fare_credit_applied', -fareCreditApplied, `order:${order.id}:fare_credit`,
      JSON.stringify({ finalFare: order.final_fare, platformFunded: true, captainFareUnchanged: true }), nowIso());
    run('INSERT OR IGNORE INTO ledger VALUES(?,?,?,?,?,?,?,?)', id('led'), captain.id, order.id,
      'platform_fee', -chargedFee, `order:${order.id}:platform_fee`,
      JSON.stringify({ finalFare: order.final_fare, standardFee, exemptApplied }), nowIso());
    run('INSERT OR IGNORE INTO ledger VALUES(?,?,?,?,?,?,?,?)', id('led'), captain.id, order.id,
      'captain_net_fare', domain.money(order.final_fare - chargedFee), `order:${order.id}:captain_net`,
      JSON.stringify({ finalFare: order.final_fare, chargedFee }), nowIso());
    audit(actorId, 'order', order.id, 'completed', { finalFare: order.final_fare, standardFee, chargedFee, exemptApplied, fareCreditApplied, deliveryCodeVerified: true });
    notify(captain.id, 'اكتمل الطلب', `صافي أجرتك ${domain.money(order.final_fare - chargedFee)} جنيهًا بعد رسوم المنصة.`, order.id);
    notify(customer.id, 'اكتمل الطلب', 'تم تأكيد التسليم بالكود واكتمل الطلب.', order.id);
    maybeGrantReferral(captain.id);
    return getOrder(order.id);
  }
  function maybeGrantReferral(captainId) {
    const captain = one('SELECT * FROM users WHERE id=?', captainId);
    if (!captain || !captain.referred_by || captain.verification_status !== 'verified') return false;
    if (one('SELECT id FROM referral_rewards WHERE referred_id=?', captainId)) return false;
    const completed = one("SELECT COUNT(*) c FROM orders WHERE captain_id=? AND status='completed'", captainId).c;
    if (completed < 1) return false;
    const referrerRow = one('SELECT * FROM users WHERE id=?', captain.referred_by);
    const referrer = referrerRow && hasGrantedRole(referrerRow, 'captain') ? referrerRow : null;
    if (!referrer || referrer.id === captain.id) return false;
    run('UPDATE users SET fee_exempt_orders=fee_exempt_orders+? WHERE id IN (?,?)',
      domain.REFERRAL_EXEMPT_ORDERS, referrer.id, captain.id);
    run('INSERT INTO referral_rewards VALUES(?,?,?,?,?,?)', id('ref'), referrer.id, captain.id,
      domain.REFERRAL_EXEMPT_ORDERS, 'granted', nowIso());
    audit(captain.id, 'referral', captain.id, 'reward_granted', { referrerId: referrer.id, exemptOrders: 15 });
    notify(referrer.id, 'مكافأة دعوة كابتن', 'حصلت على إعفاء رسوم 15 طلبًا.');
    notify(captain.id, 'مكافأة دعوة كابتن', 'حصلت على إعفاء رسوم 15 طلبًا.');
    return true;
  }


  const EXPORT_PAGE_SIZE = 1000;
  function exportRows(sql, ...params) {
    const rows = [];
    for (let offset = 0; ; offset += EXPORT_PAGE_SIZE) {
      const page = all(`${sql} LIMIT ? OFFSET ?`, ...params, EXPORT_PAGE_SIZE, offset);
      rows.push(...page);
      if (page.length < EXPORT_PAGE_SIZE) return rows;
    }
  }
  function exportOrderView(order, user) {
    const view = orderView(order, user);
    const party = (id, role) => id ? { role, isSelf: id === user.id } : null;
    return { ...view,
      customer: party(order.customer_id, 'customer'), captain: party(order.captain_id, 'captain'),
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
        attemptsRemaining: view.deliveryConfirmation.attemptsRemaining, locked: view.deliveryConfirmation.locked } : null,
    };
  }
  function accountExport(user) {
    const collections = {
      consentRecords: exportRows('SELECT document,version,source,accepted_at FROM consent_records WHERE user_id=? ORDER BY accepted_at,id', user.id),
      orders: exportRows('SELECT * FROM orders WHERE customer_id=? OR captain_id=? ORDER BY created_at DESC,id DESC', user.id, user.id).map((o) => exportOrderView(o, user)),
      offers: exportRows('SELECT id,order_id,kind,fare,status,created_at,updated_at FROM offers WHERE captain_id=? ORDER BY created_at DESC,id DESC', user.id),
      complaints: exportRows('SELECT id,order_id,reporter_id,against_id,category,details,status,resolution_note,resolution_outcome,sla_due_at,first_response_at,created_at,updated_at,resolved_at FROM complaints WHERE reporter_id=? OR against_id=? ORDER BY created_at DESC,id DESC', user.id, user.id)
        .map((c) => ({ id:c.id, orderId:c.order_id, direction:c.reporter_id===user.id?'reported_by_me':'against_me', category:c.category, details:c.details, status:c.status, resolutionNote:c.resolution_note, resolutionOutcome:c.resolution_outcome, slaDueAt:c.sla_due_at, firstResponseAt:c.first_response_at, createdAt:c.created_at, updatedAt:c.updated_at, resolvedAt:c.resolved_at })),
      ratings: exportRows('SELECT id,order_id,rater_id,ratee_id,stars,tags,comment,created_at FROM ratings WHERE rater_id=? OR ratee_id=? ORDER BY created_at DESC,id DESC', user.id, user.id)
        .map((r) => ({ id:r.id, orderId:r.order_id, direction:r.rater_id===user.id?'given_by_me':'received_by_me', stars:r.stars, tags:r.tags, comment:r.comment, createdAt:r.created_at })),
      trustIncidents: exportRows('SELECT id,order_id,complaint_id,type,severity,status,details,evidence_note,review_note,reviewed_at,probation_until,restriction,created_at,updated_at FROM trust_incidents WHERE user_id=? OR reporter_id=? ORDER BY created_at DESC,id DESC', user.id, user.id),
      notifications: exportRows('SELECT id,title,body,order_id,is_read,read_at,created_at FROM notifications WHERE user_id=? ORDER BY created_at DESC,id DESC', user.id),
      savedPassengers: exportRows('SELECT id,name,relationship,gender,phone,created_at,updated_at FROM saved_passengers WHERE owner_id=? ORDER BY created_at,id', user.id),
      savedAddresses: exportRows('SELECT id,label,kind,address,lat,lng,pin_confirmed,notes,is_default,created_at,updated_at FROM saved_addresses WHERE owner_id=? ORDER BY is_default DESC,updated_at DESC,id', user.id),
      ledger: exportRows('SELECT id,order_id,type,amount,reference,created_at FROM ledger WHERE user_id=? ORDER BY created_at DESC,id DESC', user.id),
      couponRedemptions: exportRows(`SELECT r.id,r.reward_type,r.amount,r.created_at,c.code,c.title FROM coupon_redemptions r JOIN coupons c ON c.id=r.coupon_id WHERE r.user_id=? ORDER BY r.created_at DESC,r.id DESC`, user.id)
        .map((r) => ({ id:r.id, code:r.code, title:r.title, rewardType:r.reward_type, amount:r.amount, createdAt:r.created_at })),
      captainDocuments: exportRows('SELECT id,document_type,file_name,mime_type,size_bytes,sha256,status,review_note,reviewed_at,expires_at,superseded_at,image_width,image_height,created_at,updated_at FROM captain_documents WHERE captain_id=? ORDER BY created_at,id', user.id),
      authIdentities: exportRows('SELECT provider,email,created_at,updated_at FROM auth_identities WHERE user_id=? ORDER BY created_at,provider', user.id),
      sessions: exportRows('SELECT created_at,expires_at FROM sessions WHERE user_id=? ORDER BY created_at DESC,expires_at DESC', user.id),
      pointPurchases: exportRows('SELECT id,points,amount,currency,status,provider,provider_status,expires_at,confirmed_at,created_at,updated_at FROM point_purchases WHERE captain_id=? ORDER BY created_at DESC,id DESC', user.id),
      negotiationUsage: exportRows('SELECT date_key,free_used,paid_used FROM negotiation_usage WHERE captain_id=? ORDER BY date_key DESC', user.id),
      referralRewards: exportRows('SELECT id,referrer_id,referred_id,exempt_orders,status,created_at FROM referral_rewards WHERE referrer_id=? OR referred_id=? ORDER BY created_at DESC,id DESC', user.id, user.id)
        .map((r) => ({ id:r.id, direction:r.referrer_id===user.id?'referrer':'referred', exemptOrders:r.exempt_orders, status:r.status, createdAt:r.created_at })),
      safetyViolations: exportRows('SELECT id,order_id,type,reason,suspended_until,created_at FROM safety_violations WHERE captain_id=? ORDER BY created_at DESC,id DESC', user.id),
      fraudFlags: exportRows('SELECT id,order_id,reason,severity,status,created_at FROM fraud_flags WHERE user_id=? ORDER BY created_at DESC,id DESC', user.id),
      deliveryConfirmationCodes: exportRows('SELECT id,order_id,status,attempts,max_attempts,expires_at,consumed_at,locked_at,created_at,updated_at FROM delivery_confirmation_codes WHERE customer_id=? OR captain_id=? ORDER BY created_at DESC,id DESC', user.id, user.id),
      pushDevices: exportRows('SELECT id,provider,platform,status,last_seen_at,created_at,updated_at FROM push_devices WHERE user_id=? ORDER BY created_at DESC,id DESC', user.id),
      notificationDeliveries: exportRows('SELECT id,notification_id,channel,status,attempts,next_attempt_at,created_at,updated_at FROM notification_deliveries WHERE user_id=? ORDER BY created_at DESC,id DESC', user.id),
      supportThreads: exportRows('SELECT id,order_id,subject,category,status,first_response_at,last_message_at,closed_at,created_at,updated_at FROM support_threads WHERE user_id=? ORDER BY created_at DESC,id DESC', user.id)
        .map((t) => ({ id:t.id, orderId:t.order_id, subject:t.subject, category:t.category, status:t.status,
          firstResponseAt:t.first_response_at, lastMessageAt:t.last_message_at, closedAt:t.closed_at, createdAt:t.created_at, updatedAt:t.updated_at,
          messages: exportRows('SELECT sender_id,sender_role,body,created_at FROM support_messages WHERE thread_id=? AND is_internal=0 ORDER BY created_at,id', t.id)
            .map((m) => ({ direction:m.sender_id===user.id?'sent_by_me':'support', senderRole:m.sender_role, body:m.body, createdAt:m.created_at })) })),
      supportMessagesSent: exportRows(`SELECT m.id,m.thread_id,m.sender_role,m.body,m.is_internal,m.created_at FROM support_messages m
        JOIN support_threads t ON t.id=m.thread_id WHERE m.sender_id=? AND t.user_id<>? ORDER BY m.created_at DESC,m.id DESC`, user.id, user.id)
        .map((m) => ({ id:m.id, threadId:m.thread_id, senderRole:m.sender_role, body:m.body, internal:Boolean(m.is_internal), createdAt:m.created_at })),
      auditLog: exportRows('SELECT id,entity,entity_id,action,created_at FROM audit_log WHERE actor_id=? ORDER BY created_at DESC,id DESC', user.id),
    };
    const balances = one('SELECT fare_credit_balance,fee_exempt_orders FROM users WHERE id=?', user.id) || {};
    const wallet = one('SELECT balance FROM point_wallets WHERE captain_id=?', user.id);
    return { exportedAt: nowIso(), account: publicUser(user),
      balances: { fareCreditBalance: balances.fare_credit_balance || 0, feeExemptOrders: feeExemptOrdersTotal({ id: user.id, fee_exempt_orders: balances.fee_exempt_orders }), negotiationPoints: wallet?.balance || 0 },
      ...collections,
      exportMeta: { complete: true, truncated: false, pageSize: EXPORT_PAGE_SIZE,
        counts: Object.fromEntries(Object.entries(collections).map(([k, v]) => [k, v.length])),
        excluded: ['counterparty personal data', 'document images', 'password/session/push tokens', 'delivery code values and hashes', 'payment checkout references', 'internal support notes written by others', 'support thread owner/staff identities'] } };
  }
  function deletionBlockers(user) {
    const blockers = [];
    if (one(`SELECT COUNT(*) c FROM orders WHERE (customer_id=? OR captain_id=?) AND status NOT IN ('completed','cancelled')`, user.id, user.id).c)
      blockers.push({ code:'active_order', message:'لا يمكن حذف الحساب أثناء وجود طلب نشط أو نزاع مفتوح' });
    if (one(`SELECT COUNT(*) c FROM complaints WHERE (reporter_id=? OR against_id=?) AND status NOT IN ('proven','rejected','resolved')`, user.id, user.id).c)
      blockers.push({ code:'open_complaint', message:'لا يمكن حذف الحساب أثناء وجود شكوى مفتوحة؛ انتظر قرارها أو تواصل مع الدعم' });
    if (one(`SELECT COUNT(*) c FROM support_threads WHERE user_id=? AND status<>'closed'`, user.id).c)
      blockers.push({ code:'open_support_thread', message:'لا يمكن حذف الحساب أثناء وجود محادثة دعم مفتوحة؛ انتظر إغلاقها أو اطلب إغلاقها من خدمة العملاء' });
    if (one(`SELECT COUNT(*) c FROM point_purchases WHERE captain_id=? AND status IN ('pending','disputed')`, user.id).c)
      blockers.push({ code:'pending_point_purchase', message:'لا يمكن حذف الحساب أثناء وجود عملية شراء نقاط معلقة' });
    const balances = one('SELECT fare_credit_balance,fee_exempt_orders FROM users WHERE id=?', user.id) || {};
    const wallet = one('SELECT balance FROM point_wallets WHERE captain_id=?', user.id);
    if (Number(balances.fare_credit_balance || 0) > 0 || feeExemptOrdersTotal({ id: user.id, fee_exempt_orders: balances.fee_exempt_orders }) > 0 || Number(wallet?.balance || 0) > 0)
      blockers.push({ code:'positive_balance', message:'لا يمكن حذف الحساب ولديك رصيد أو نقاط أو إعفاءات متبقية؛ استخدمها أو تواصل مع الدعم' });
    return blockers;
  }

  async function handleApi(req, res, url) {
    const method = req.method;
    const pathname = url.pathname;
    if (!mutationOriginAllowed(method, pathname, req.headers.origin)) {
      throw httpError(403, 'مصدر الطلب غير مسموح', 'origin_not_allowed');
    }
    const rawBody = ['POST', 'PUT', 'PATCH'].includes(method) ? await readRawBody(req) : '';
    let body = rawBody.trim() ? parseJsonBody(rawBody) : {};
    const user = authenticate(req);

    if (method === 'GET' && (pathname === '/api/health' || pathname === '/api/version' || pathname === '/api/readiness')) {
      const started = Date.now();
      let database = 'ok';
      try { one('SELECT 1 AS ok'); } catch { database = 'error'; }
      let schema = 'ok';
      if (pathname === '/api/readiness' && database === 'ok') {
        try {
          for (const table of ['capability_grants','support_threads','support_messages','fee_exemptions','system_settings','rate_limit_counters']) {
            if (!one("SELECT name FROM sqlite_master WHERE type='table' AND name=?", table)) { schema = 'missing'; break; }
          }
          if (schema === 'ok') {
            const sessionCols = new Set(all("SELECT name FROM pragma_table_info('sessions')").map((r) => r.name));
            const userCols = new Set(all("SELECT name FROM pragma_table_info('users')").map((r) => r.name));
            if (!['active_role','last_seen_at','refresh_hash','prev_refresh_hash','refresh_expires_at','device_label','revoked_at'].every((c) => sessionCols.has(c))
              || !['ban_until','ban_reason','closed_at','force_profile_completion','granted_role_expiries'].every((c) => userCols.has(c))) schema = 'missing';
          }
        } catch { schema = 'error'; }
      }
      const ready = database === 'ok' && schema === 'ok';
      const payload = {
        ok: ready, status: ready ? 'ok' : 'degraded',
        ...(pathname === '/api/readiness' ? { schema, deliveryCodeConfigured: deliveryCodeConfigured() } : {}),
        app: 'انجوبيا', version: APP_VERSION, build: BUILD_SHA,
        environment: process.env.NODE_ENV || 'development',
        database, databaseLatencyMs: Date.now() - started,
        time: nowIso(), timezone: 'Africa/Cairo', requestId: req.requestId,
      };
      return sendJson(res, ready ? 200 : 503, payload);
    }
    if (method === 'GET' && pathname === '/api/config') {
      return sendJson(res, 200, {
        appName: 'انجوبيا', version: APP_VERSION, build: BUILD_SHA, androidApp: androidAppConfig(), minCaptainFare: domain.MIN_CAPTAIN_FARE,
        freeNegotiationsPerDay: domain.FREE_NEGOTIATIONS_PER_DAY,
        extraNegotiationPrice: domain.EXTRA_NEGOTIATION_PRICE,
        feeTiers: feeTiers(), feeAbove200Configured: feeTiers().some((t) => t.minFare > 200 || t.maxFare === null || t.maxFare > 200),
        mapsProvider: process.env.GOOGLE_MAPS_API_KEY ? 'google-configured' : 'openstreetmap-manual-fallback',
        paymentProviderConfigured: providerAdapters.status.payment.configured,
        phoneVerificationConfigured: providerAdapters.status.phoneVerification.configured,
        pushConfigured: providerAdapters.status.push.configured,
        providers: providerAdapters.status,
        googleSignInConfigured: true, deliveryCodeConfigured: deliveryCodeConfigured(), legalDocuments: legalVersions(), complaintSlaHours: domain.COMPLAINT_SLA_HOURS, trust: { newCompletedOrders: domain.TRUST_NEW_COMPLETED, newUserCompletedOrders: domain.TRUST_NEW_COMPLETED, rankingMinCompletedOrders: domain.RANKING_MIN_COMPLETED, limitedPurchaseEgp: domain.TRUST_LIMITED_PURCHASE_EGP, purchasedPointsExcluded: true, explanation: 'الثقة من طلبات مكتملة وتقييم وإلغاء ووقت وتحقق ووقائع مثبتة فقط.' }, activityRank: { levels: domain.ACTIVITY_RANK_LEVELS, retained: true, purchasable: false, affectsFare: false, affectsFees: false, affectsPriority: false, affectsTrust: false, explanation: 'مستوى نشاط مستقل من طلبات حقيقية مكتملة، لا يُشترى ولا يؤثر في الأجرة أو الرسوم أو الأولوية أو الثقة.' }, captainDocumentUploadsEnabled: captainDocumentUploadsEnabled(),
      }, { 'Cache-Control': 'private, max-age=60, stale-while-revalidate=300' });
    }


    const paymentWebhook = pathname.match(/^\/api\/webhooks\/payment\/([a-z0-9_-]+)$/i);
    if (method === 'POST' && paymentWebhook) {
      rateLimit(req, 'webhook', paymentWebhook[1].toLowerCase());
      const provider = paymentWebhook[1].toLowerCase();
      const status = providerAdapters.status.payment;
      if (!status.configured || status.provider !== provider) {
        const error = httpError(503, 'بوابة الدفع غير مفعلة'); error.code = 'provider_not_configured'; throw error;
      }
      if (!providers.verifyHmacWebhook({ rawBody,
        signature: req.headers['x-ingobia-signature'] || req.headers['x-payment-signature'],
        timestamp: req.headers['x-ingobia-timestamp'] || req.headers['x-payment-timestamp'],
        secret: env.PAYMENT_WEBHOOK_SECRET })) {
        const error = httpError(401, 'توقيع إشعار الدفع غير صحيح'); error.code = 'invalid_webhook_signature'; throw error;
      }
      const event = providers.normalizePaymentWebhookEvent(body);
      if (!event.eventId || !event.status) throw httpError(422, 'حدث دفع غير مكتمل');
      const result = tx(() => {
        const existingEvent = one('SELECT * FROM provider_events WHERE provider=? AND event_id=?', provider, event.eventId);
        if (existingEvent) return { duplicate: true, status: existingEvent.status };
        const purchase = event.purchaseId ? one('SELECT * FROM point_purchases WHERE id=?', event.purchaseId)
          : event.providerCheckoutId ? one('SELECT * FROM point_purchases WHERE provider=? AND provider_checkout_id=?', provider, event.providerCheckoutId) : null;
        const eventRowId = id('evt');
        run(`INSERT INTO provider_events (id,provider,event_id,event_type,entity_type,entity_id,payload_hash,status,received_at)
          VALUES(?,?,?,?, 'point_purchase', ?, ?, 'received', ?)`,
          eventRowId, provider, event.eventId, event.type, purchase?.id || null, sha256(rawBody), nowIso());
        let outcome = 'ignored';
        if (purchase) {
          expirePointPurchases(purchase.id);
          const current = one('SELECT * FROM point_purchases WHERE id=?', purchase.id);
          const checkoutMatches = Boolean(current.provider_checkout_id && event.providerCheckoutId
            && current.provider === provider && current.provider_checkout_id === event.providerCheckoutId);
          const amountMatches = event.amount !== null && Math.abs(event.amount - current.amount) < 0.005;
          const currencyMatches = event.currency === (current.currency || 'EGP');
          if (!checkoutMatches || !amountMatches || !currencyMatches) {
            outcome = 'rejected_mismatch';
            flag(current.captain_id, null, 'Payment webhook checkout/amount/currency mismatch', 'high');
          } else if (event.status === 'confirmed') {
            try {
              outcome = confirmPointPurchase(current, null, 'provider_webhook', event.providerCheckoutId) ? 'processed' : 'ignored';
            } catch (error) {
              if (error.code !== 'account_not_active') throw error;
              outcome = 'ignored_account_not_active';
            }
          } else if (['rejected', 'failed', 'expired', 'disputed', 'refunded'].includes(event.status)) {
            const action = { rejected: 'reject', failed: 'fail', expired: 'expire', disputed: 'dispute', refunded: 'refund' }[event.status];
            const transition = transitionPointPurchase(current, null, action, {
              reason: `provider_${event.status}`, method: 'provider_webhook',
            });
            outcome = transition.changed ? 'processed' : 'ignored';
          } else if (event.status === 'pending' && current.status === 'pending') {
            run("UPDATE point_purchases SET provider_status='pending_provider', updated_at=? WHERE id=? AND status='pending'", nowIso(), current.id);
            outcome = 'processed';
          }
        }
        run('UPDATE provider_events SET status=?, processed_at=? WHERE id=?', outcome, nowIso(), eventRowId);
        audit(null, 'provider_event', eventRowId, `payment_webhook_${outcome}`, { provider, eventId: event.eventId, purchaseId: purchase?.id || null, status: event.status });
        return { duplicate: false, status: outcome, purchaseId: purchase?.id || null };
      });
      return sendJson(res, 200, { ok: true, ...result });
    }

    if (method === 'POST' && pathname === '/api/auth/register') {
      rateLimit(req, 'register');
      const role = body.role;
      if (!['customer', 'captain'].includes(role)) throw httpError(422, 'اختر عميل أو كابتن', 'google_role_invalid');
      const name = String(body.name || '').trim();
      const phone = String(body.phone || '').replace(/[\s-]/g, '');
      const email = body.email ? String(body.email).trim().toLowerCase() : null;
      if (name.length < 2) throw httpError(422, 'الاسم مطلوب');
      if (!/^\+?\d{10,15}$/.test(phone)) throw httpError(422, 'رقم الهاتف غير صحيح');
      if (String(body.password || '').length < 8) throw httpError(422, 'كلمة المرور 8 أحرف على الأقل');
      const gender = validGender(body.gender);
      if (!gender) throw httpError(422, 'اختر النوع لإتمام التسجيل');
      if (one('SELECT id FROM users WHERE phone=? OR (? IS NOT NULL AND email=?)', phone, email, email)) {
        throw httpError(409, 'رقم الهاتف أو البريد مسجل بالفعل');
      }
      let referredBy = null;
      if (role === 'captain' && body.referralCode) {
        const referrer = one('SELECT * FROM users WHERE referral_code=? AND role=?', String(body.referralCode).trim().toUpperCase(), 'captain');
        if (!referrer) throw httpError(422, 'كود الدعوة غير صحيح', 'google_referral_invalid');
        referredBy = referrer.id;
      }
      const userId = id('usr');
      tx(() => {
        run(`INSERT INTO users(id,role,name,phone,email,password_hash,status,verification_status,vehicle_type,vehicle_plate,gender,referral_code,referred_by,created_at)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, userId, role, name, phone, email, hashPassword(body.password), 'active',
          role === 'captain' ? 'pending' : 'not_required', body.vehicleType || null, body.vehiclePlate || null, gender,
          referralCode(), referredBy, nowIso());
        if (role === 'captain') run('INSERT INTO point_wallets VALUES(?,0)', userId);
        recordConsent(userId, role, 'register'); audit(userId, 'user', userId, 'registered', { role, referredBy, legalVersions: legalVersions() });
      });
      return sendAuth(res, one('SELECT * FROM users WHERE id=?', userId), 201, req);
    }

    if (method === 'POST' && pathname === '/api/auth/login') {
      rateLimit(req, 'login');
      const identifier = String(body.identifier || body.phone || body.email || '').trim();
      rateLimit(req, 'login-identity', sha256(identifier.toLowerCase()).slice(0, 24));
      const found = one('SELECT * FROM users WHERE phone=? OR email=?', identifier.replace(/[\s-]/g, ''), identifier.toLowerCase());
      if (!found || !verifyPassword(body.password || '', found.password_hash)) {
        if (found) audit(found.id, 'user', found.id, 'login_failed', { method: 'password' });
        throw httpError(401, 'بيانات الدخول غير صحيحة');
      }
      if (found.status !== 'active') throw httpError(403, 'الحساب موقوف');
      audit(found.id, 'user', found.id, 'login_success', { method: 'password' });
      return sendAuth(res, found, 200, req);
    }
    if (method === 'POST' && pathname === '/api/auth/google') {
      rateLimit(req, 'google');
      const identity = await (options.verifyGoogleIdToken || verifyFirebaseGoogleIdToken)(body.idToken, {
        projectId: options.firebaseProjectId || process.env.FIREBASE_PROJECT_ID || 'captain-ingobia',
        jwks: options.firebaseJwks,
      });
      const linked = one('SELECT * FROM auth_identities WHERE provider=? AND subject=?', 'google', identity.subject);
      if (user) {
        if (linked && linked.user_id !== user.id) throw httpError(409, 'حساب Google مرتبط بحساب آخر', 'google_identity_conflict');
        if (user.email && user.email.toLowerCase() !== identity.email) {
          throw httpError(409, 'بريد Google مختلف عن بريد حسابك الحالي', 'google_email_mismatch');
        }
        tx(() => {
          if (!linked) run('INSERT INTO auth_identities VALUES(?,?,?,?,?,?)',
            'google', identity.subject, user.id, identity.email, nowIso(), nowIso());
          if (!user.email) run('UPDATE users SET email=? WHERE id=?', identity.email, user.id);
          audit(user.id, 'user', user.id, 'google_linked', {});
        });
        return sendAuth(res, one('SELECT * FROM users WHERE id=?', user.id), 200, req);
      }
      if (linked) {
        const found = one('SELECT * FROM users WHERE id=?', linked.user_id);
        if (!found || found.status !== 'active') throw httpError(403, 'الحساب موقوف', 'google_account_suspended');
        run('UPDATE auth_identities SET email=?, updated_at=? WHERE provider=? AND subject=?',
          identity.email, nowIso(), 'google', identity.subject);
        return sendAuth(res, found, 200, req);
      }
      if (one('SELECT id FROM users WHERE email=?', identity.email)) {
        const error = httpError(409, 'البريد ده مسجل بحساب تاني. جرّب حساب Google مختلف.');
        error.code = 'google_account_exists';
        throw error;
      }
      const role = body.role || 'customer';
      if (!['customer', 'captain'].includes(role)) throw httpError(422, 'اختر عميل أو كابتن', 'google_role_invalid');
      let referredBy = null;
      if (role === 'captain' && body.referralCode) {
        const referrer = one('SELECT * FROM users WHERE referral_code=? AND role=?',
          String(body.referralCode).trim().toUpperCase(), 'captain');
        if (!referrer) throw httpError(422, 'كود الدعوة غير صحيح', 'google_referral_invalid');
        referredBy = referrer.id;
      }
      const userId = id('usr');
      const name = identity.name.length >= 2 ? identity.name : identity.email.split('@')[0];
      try { tx(() => {
        run(`INSERT INTO users(id,role,name,phone,email,password_hash,status,verification_status,vehicle_type,vehicle_plate,gender,referral_code,referred_by,created_at)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, userId, role, name,
          `google:${sha256(identity.subject)}`, identity.email,
          `google-only:${crypto.randomBytes(24).toString('hex')}`, 'active',
          role === 'captain' ? 'pending' : 'not_required',
          body.vehicleType || null, body.vehiclePlate || null, validGender(body.gender), referralCode(), referredBy, nowIso());
        run('INSERT INTO auth_identities VALUES(?,?,?,?,?,?)',
          'google', identity.subject, userId, identity.email, nowIso(), nowIso());
        if (role === 'captain') run('INSERT INTO point_wallets VALUES(?,0)', userId);
        recordConsent(userId, role, 'google_register'); audit(userId, 'user', userId, 'registered_google', { role, referredBy, legalVersions: legalVersions() });
      }); } catch (error) {
        // Duplicate popup/redirect exchanges can race account creation.
        // Resolve to the already-created linked account instead of a 500
        // that sends the user around the sign-in loop again.
        if (!/unique|constraint/i.test(String(error.message || error))) throw error;
        const raced = one('SELECT * FROM auth_identities WHERE provider=? AND subject=?', 'google', identity.subject);
        if (raced) {
          const found = one('SELECT * FROM users WHERE id=?', raced.user_id);
          if (!found || found.status !== 'active') throw httpError(403, 'الحساب موقوف', 'google_account_suspended');
          return sendAuth(res, found, 200, req);
        }
        if (one('SELECT id FROM users WHERE email=?', identity.email)) {
          throw httpError(409, 'البريد ده مسجل بحساب تاني. جرّب حساب Google مختلف.', 'google_account_exists');
        }
        throw httpError(503, 'تعذر إكمال الدخول دلوقتي. جرّب بعد لحظات.', 'google_backend_unavailable');
      }
      return sendAuth(res, one('SELECT * FROM users WHERE id=?', userId), 201, req);
    }
    if ((method === 'PATCH' || method === 'POST') && ['/api/me/phone', '/api/me/profile'].includes(pathname)) {
      requireRole(user, SWITCHABLE_ROLES);
      const phone = body.phone ? String(body.phone).replace(/[\s-]/g, '') : user.phone;
      if (body.phone && !/^\+?\d{10,15}$/.test(phone)) throw httpError(422, 'رقم الهاتف غير صحيح');
      if (body.phone && one('SELECT id FROM users WHERE phone=? AND id<>?', phone, user.id)) {
        throw httpError(409, 'رقم الهاتف مسجل بالفعل');
      }
      const gender = body.gender === undefined ? user.gender : validGender(body.gender);
      if (body.gender !== undefined && !gender) throw httpError(422, 'اختر النوع');
      const name = body.name === undefined ? user.name : String(body.name || '').trim();
      if (name.length < 2 || name.length > 80) throw httpError(422, 'اكتب اسمك بالكامل');
      const phoneChanged = phone !== user.phone;
      run(`UPDATE users SET name=?, phone=?, gender=?,
        phone_verified_at=CASE WHEN ? THEN NULL ELSE phone_verified_at END,
        phone_verification_status=CASE WHEN ? THEN 'unverified' ELSE phone_verification_status END
        WHERE id=?`, name, phone, gender, phoneChanged ? 1 : 0, phoneChanged ? 1 : 0, user.id);
      audit(user.id, 'user', user.id, 'profile_updated', {});
      return sendJson(res, 200, { user: publicUser(one('SELECT * FROM users WHERE id=?', user.id)) });
    }
    if (method === 'POST' && pathname === '/api/auth/logout') {
      if (user && body.pushToken) {
        const device = providers.validatePushDevice({ token: body.pushToken, platform: body.platform || 'android' });
        if (device.ok) {
          const existing = one('SELECT * FROM push_devices WHERE token_hash=? AND user_id=?', device.tokenHash, user.id);
          if (existing) tx(() => {
            run(`UPDATE notification_deliveries SET status='cancelled', next_attempt_at=NULL,
              last_error='logout', updated_at=? WHERE device_id=? AND user_id=?
              AND status IN ('pending','pending_provider')`, nowIso(), existing.id, user.id);
            run("UPDATE push_devices SET status='disabled', updated_at=? WHERE id=? AND user_id=?", nowIso(), existing.id, user.id);
          });
        }
      }
      const token = bearerToken(req) || sessionCookieValue(req);
      if (token) run('DELETE FROM sessions WHERE token_hash=?', sha256(token));
      const refresh = (nativeTokenClient(req) ? body.refreshToken : null) || refreshCookieValue(req);
      if (refresh) run('DELETE FROM sessions WHERE refresh_hash=?', sha256(refresh));
      if (user) audit(user.id, 'user', user.id, 'logout', {});
      res.setHeader('Set-Cookie', clearSessionCookies(req));
      return sendJson(res, 200, { ok: true });
    }
    if (method === 'POST' && pathname === '/api/me/active-role') {
      requireRole(user, SWITCHABLE_ROLES);
      const nextRole = String(body.role || '').trim();
      const granted = grantedRoles(user);
      if (!SWITCHABLE_ROLES.includes(nextRole) || !granted.includes(nextRole)) {
        const error = httpError(403, 'هذا الدور غير ممنوح لحسابك');
        error.code = 'role_switch_not_granted';
        throw error;
      }
      const previousRole = user.role;
      let issued;
      tx(() => {
        const current = one('SELECT * FROM sessions WHERE token_hash=?', sha256(sessionToken(req) || ''));
        // Atomic CAS rotation first: if a concurrent refresh/switch already
        // rotated this device session, fail retryable instead of forking it.
        issued = rotateSession({ ...user, role: nextRole }, req, current);
        run('UPDATE users SET active_role=? WHERE id=?', nextRole, user.id);
        if (nextRole === 'captain') {
          run('INSERT OR IGNORE INTO point_wallets VALUES(?,0)', user.id);
          run("UPDATE users SET verification_status='pending' WHERE id=? AND verification_status='not_required'", user.id);
        }
        audit(user.id, 'user', user.id, 'role_switched', { from: previousRole, to: nextRole, baseRole: baseRole(user) });
      });
      const updated = withEffectiveRole(one('SELECT * FROM users WHERE id=?', user.id), nextRole);
      res.setHeader('Set-Cookie', [sessionCookie(req, issued.token), refreshCookie(req, issued.refreshToken)]);
      return sendJson(res, 200, authPayload(req, publicUser(updated), issued.token, issued.refreshToken, updated.role === 'captain' ? pointState(updated.id) : null));
    }
    if (method === 'GET' && pathname === '/api/me') {
      requireRole(user, SWITCHABLE_ROLES);
      return sendJson(res, 200, {
        user: publicUser(user),
        points: user.role === 'captain' ? pointState(user.id) : null,
        notifications: all('SELECT * FROM notifications WHERE user_id=? ORDER BY created_at DESC LIMIT 30', user.id), unreadNotifications: one('SELECT COUNT(*) c FROM notifications WHERE user_id=? AND is_read=0', user.id).c,
      });
    }


    if (method === 'GET' && pathname === '/api/me/coupons') {
      requireRole(user, ['customer','captain']);
      return sendJson(res, 200, myCoupons(user.id));
    }
    if (method === 'POST' && pathname === '/api/me/coupons/redeem') {
      requireRole(user, ['customer','captain']);
      rateLimit(req, 'coupon-redeem', user.id);
      const code = String(body.code || '').trim().toUpperCase();
      const idempotencyKey = String(req.headers['idempotency-key'] || body.idempotencyKey || '').trim() || null;
      if (idempotencyKey && !/^[A-Za-z0-9._:-]{8,160}$/.test(idempotencyKey)) throw httpError(422, 'مفتاح منع تكرار تفعيل الكوبون غير صحيح', 'idempotency_key_invalid');
      const result = tx(() => {
        if (idempotencyKey) {
          const existing = one(`SELECT r.id, r.coupon_id, c.code FROM coupon_redemptions r
            JOIN coupons c ON c.id=r.coupon_id WHERE r.user_id=? AND r.idempotency_key=?`, user.id, idempotencyKey);
          if (existing) {
            if (existing.code !== code) throw httpError(409, 'مفتاح منع التكرار مستخدم مع كوبون مختلف', 'idempotency_key_conflict');
            return { coupon: couponView(one('SELECT * FROM coupons WHERE id=?', existing.coupon_id)), redemptionId: existing.id, duplicatePrevented: true };
          }
        }
        const coupon = one('SELECT * FROM coupons WHERE code=?', code);
        const now = Date.now();
        if (!coupon || !coupon.active || (coupon.starts_at && Date.parse(coupon.starts_at) > now) || (coupon.expires_at && Date.parse(coupon.expires_at) <= now)) throw httpError(404, 'الكوبون غير متاح');
        if (coupon.audience !== 'both' && coupon.audience !== user.role) throw httpError(403, 'الكوبون ده مش مخصص لنوع حسابك');
        if (coupon.max_redemptions !== null && coupon.redemption_count >= coupon.max_redemptions) throw httpError(409, 'خلصت مرات استخدام الكوبون');
        const mine = one('SELECT COUNT(*) c FROM coupon_redemptions WHERE coupon_id=? AND user_id=?', coupon.id, user.id).c;
        if (mine >= coupon.per_user_limit) throw httpError(409, 'استخدمت الكوبون ده قبل كده');
        const redemptionId = id('coupon_redemption');
        run('INSERT INTO coupon_redemptions(id,coupon_id,user_id,reward_type,amount,idempotency_key,created_at) VALUES(?,?,?,?,?,?,?)', redemptionId, coupon.id, user.id, coupon.reward_type, coupon.amount, idempotencyKey, nowIso());
        run('UPDATE coupons SET redemption_count=redemption_count+1, updated_at=? WHERE id=?', nowIso(), coupon.id);
        if (coupon.reward_type === 'fee_exempt_orders') run('UPDATE users SET fee_exempt_orders=fee_exempt_orders+? WHERE id=?', coupon.amount, user.id);
        if (coupon.reward_type === 'negotiation_points') run('INSERT INTO point_wallets VALUES(?,?) ON CONFLICT(captain_id) DO UPDATE SET balance=balance+excluded.balance', user.id, coupon.amount);
        if (coupon.reward_type === 'fare_credit') run('UPDATE users SET fare_credit_balance=fare_credit_balance+? WHERE id=?', coupon.amount, user.id);
        run('INSERT INTO ledger VALUES(?,?,?,?,?,?,?,?)', id('led'), user.id, null, `coupon_${coupon.reward_type}`, coupon.amount, `coupon_redemption:${redemptionId}`, JSON.stringify({ couponId: coupon.id, code: coupon.code, platformFunded: coupon.reward_type === 'fare_credit' }), nowIso());
        audit(user.id, 'coupon', coupon.id, 'redeemed', { redemptionId, rewardType: coupon.reward_type, amount: coupon.amount });
        notify(user.id, 'تم تفعيل الكوبون', coupon.title);
        return { coupon: couponView(one('SELECT * FROM coupons WHERE id=?', coupon.id)), redemptionId, duplicatePrevented: false };
      });
      return sendJson(res, 200, { ...result, ...myCoupons(user.id), user: publicUser(one('SELECT * FROM users WHERE id=?', user.id)), points: user.role === 'captain' ? pointState(user.id) : null });
    }
    if (method === 'POST' && pathname === '/api/me/consent') {
      requireRole(user, ['customer','captain']);
      const versions = body.versions || {};
      const stateBefore = consentState(user);
      for (const doc of stateBefore.required) {
        if (versions[doc] !== domain.LEGAL_DOCUMENTS[doc].version) throw httpError(409, 'تغيرت نسخة البنود، راجعها ثم وافق على النسخة الحالية');
      }
      tx(() => { recordConsent(user.id, user.role, 'profile'); audit(user.id,'consent',user.id,'accepted_current_versions',{versions}); });
      return sendJson(res,200,{ consent: consentState(user) });
    }
    if (method === 'GET' && pathname === '/api/me/complaints') {
      requireRole(user, SWITCHABLE_ROLES);
      const rows = all('SELECT * FROM complaints WHERE reporter_id=? ORDER BY created_at DESC LIMIT 100', user.id);
      return sendJson(res,200,{ complaints: rows.map(complaintView) });
    }
    if (method === 'GET' && pathname === '/api/me/export') {
      requireRole(user, SWITCHABLE_ROLES);
      rateLimit(req,'export',user.id);
      const payload = accountExport(user);
      audit(user.id,'user',user.id,'data_exported',{orders:payload.orders.length,complete:true});
      res.setHeader('Content-Disposition','attachment; filename="ingobia-my-data.json"');
      res.setHeader('Cache-Control','no-store');
      return sendJson(res,200,payload);
    }
    if (method === 'POST' && pathname === '/api/me/delete-account') {
      requireRole(user, ['customer','captain']);
      if (String(body.confirmation || '') !== 'حذف حسابي') throw httpError(422,'اكتب «حذف حسابي» للتأكيد');
      const blockers = deletionBlockers(user);
      if (blockers.length) { const e = httpError(409, blockers[0].message, blockers[0].code); e.blockers = blockers; throw e; }
      tx(() => {
        // FK order: deliveries reference notifications and push devices, so they go first.
        run('DELETE FROM notification_deliveries WHERE user_id=? OR device_id IN (SELECT id FROM push_devices WHERE user_id=?) OR notification_id IN (SELECT id FROM notifications WHERE user_id=?)',user.id,user.id,user.id);
        run('DELETE FROM notifications WHERE user_id=?',user.id);
        run('DELETE FROM push_devices WHERE user_id=?',user.id);
        run('DELETE FROM sessions WHERE user_id=?',user.id);
        run('DELETE FROM support_messages WHERE thread_id IN (SELECT id FROM support_threads WHERE user_id=?)',user.id);
        run('DELETE FROM support_threads WHERE user_id=?',user.id);
        run(`UPDATE support_messages SET sender_id='deleted-account', sender_role='deleted', body='[رسالة من حساب محذوف]' WHERE sender_id=?`,user.id);
        run('UPDATE support_threads SET assigned_to=NULL, assigned_at=NULL WHERE assigned_to=?',user.id);
        run('DELETE FROM auth_identities WHERE user_id=?',user.id);
        run('DELETE FROM saved_passengers WHERE owner_id=?',user.id);
        run('DELETE FROM saved_addresses WHERE owner_id=?',user.id);
        run('DELETE FROM captain_documents WHERE captain_id=?',user.id);
        run('DELETE FROM phone_verification_challenges WHERE user_id=?',user.id);
        run('DELETE FROM point_wallets WHERE captain_id=? AND balance=0',user.id);
        run(`UPDATE orders SET passenger_name=NULL,passenger_phone=NULL,recipient_name=NULL,recipient_phone=NULL,invoice_data=NULL WHERE customer_id=? OR captain_id=?`,user.id,user.id);
        run(`UPDATE users SET name='حساب محذوف',phone=?,email=NULL,password_hash=?,status='deleted',deleted_at=?,
          vehicle_type=NULL,vehicle_plate=NULL,gender=NULL,verification_document_reference=NULL,verification_note=NULL,
          verification_reviewed_at=NULL,verification_reviewed_by=NULL,referral_code=NULL,referred_by=NULL,
          order_suspended_until=NULL,suspension_reason=NULL,trust_probation_until=NULL,trust_restriction='none',trust_restriction_reason=NULL,
          phone_verified_at=NULL,phone_verification_status='unverified',multi_role_enabled=0,granted_roles=NULL,granted_role_expiries=NULL,active_role=NULL WHERE id=?`,
          `deleted:${user.id}`,`deleted:${crypto.randomBytes(24).toString('hex')}`,nowIso(),user.id);
        audit(user.id,'user',user.id,'account_deleted_anonymized',{retained:'order_financial_audit_records'});
      });
      res.setHeader('Set-Cookie', clearSessionCookies(req));
      return sendJson(res,200,{ok:true,deleted:true});
    }
    if (pathname === '/api/me/documents' && method === 'GET') {
      requireRole(user,['captain']);
      const state = captainDocumentState(user);
      return sendJson(res,200,{uploadsEnabled:captainDocumentUploadsEnabled(),requiredDocuments:state.required,missingDocuments:state.missing,documentStatuses:state.statuses,documentsComplete:state.complete,documents:all('SELECT * FROM captain_documents WHERE captain_id=? ORDER BY created_at DESC,id DESC',user.id).map(captainDocumentView)});
    }
    if (pathname === '/api/me/documents' && method === 'POST') {
      requireRole(user,['captain']);
      if (!captainDocumentUploadsEnabled()) { const e=httpError(503,'رفع صور المستندات غير مفعل بعد'); e.code='document_uploads_not_enabled'; throw e; }
      rateLimit(req, 'captain-document-upload', user.id);
      const doc=validateCaptainDocument(body); const docId=id('doc');
      expireCaptainDocuments(user.id);
      const quota = one('SELECT COUNT(*) c,COALESCE(SUM(size_bytes),0) bytes FROM captain_documents WHERE captain_id=?', user.id);
      if (quota.c >= CAPTAIN_DOCUMENT_MAX_RETAINED || quota.bytes + doc.sizeBytes > CAPTAIN_DOCUMENT_MAX_RETAINED_BYTES) {
        const e=httpError(413,'وصلت لحد صور المستندات المحفوظة؛ تواصل مع الدعم قبل رفع صور إضافية');
        e.code='captain_document_quota_exceeded'; throw e;
      }
      const replaced = all("SELECT id,status FROM captain_documents WHERE captain_id=? AND document_type=? AND status<>'superseded'", user.id, doc.type);
      tx(()=>{ 
        run("UPDATE captain_documents SET status='superseded',superseded_at=?,updated_at=? WHERE captain_id=? AND document_type=? AND status<>'superseded'", nowIso(), nowIso(), user.id, doc.type);
        run(`INSERT INTO captain_documents(id,captain_id,document_type,file_name,mime_type,size_bytes,sha256,data_url,status,image_width,image_height,created_at,updated_at)
             VALUES(?,?,?,?,?,?,?,?, 'pending',?,?,?,?)`,docId,user.id,doc.type,doc.fileName,doc.mimeType,doc.sizeBytes,doc.sha256,doc.dataUrl,doc.width,doc.height,nowIso(),nowIso());
        run("UPDATE users SET verification_status='pending',verification_note=NULL,verification_reviewed_at=NULL,verification_reviewed_by=NULL WHERE id=?",user.id);
        audit(user.id,'captain_document',docId,'uploaded',{documentType:doc.type,sizeBytes:doc.sizeBytes,sha256:doc.sha256,imageWidth:doc.width,imageHeight:doc.height,supersededDocumentIds:replaced.map((row)=>row.id),supersededStatuses:replaced.map((row)=>row.status)});
      });
      const state = captainDocumentState(one('SELECT * FROM users WHERE id=?',user.id));
      return sendJson(res,201,{document:captainDocumentView(one('SELECT * FROM captain_documents WHERE id=?',docId)),requiredDocuments:state.required,missingDocuments:state.missing,documentStatuses:state.statuses,documentsComplete:state.complete});
    }
    const ownDocument = pathname.match(/^\/api\/me\/documents\/([^/]+)$/);
    if (ownDocument && method === 'DELETE') {
      requireRole(user,['captain']);
      expireCaptainDocuments(user.id);
      const doc = one('SELECT * FROM captain_documents WHERE id=? AND captain_id=?',ownDocument[1],user.id);
      if(!doc) throw httpError(404,'المستند غير موجود');
      tx(()=>{
        run('DELETE FROM captain_documents WHERE id=? AND captain_id=?',doc.id,user.id);
        if (['approved','pending'].includes(doc.status)) {
          run("UPDATE users SET verification_status='pending',verification_note=NULL,verification_reviewed_at=NULL,verification_reviewed_by=NULL WHERE id=?",user.id);
        }
        audit(user.id,'captain_document',doc.id,'deleted_by_owner',{documentType:doc.document_type,previousStatus:doc.status});
      });
      return sendJson(res,200,{ok:true});
    }
    if (pathname === '/api/me/notifications' && method === 'GET') {
      requireRole(user, SWITCHABLE_ROLES);
      const unreadOnly = url.searchParams.get('unread') === '1';
      const rows = all(`SELECT * FROM notifications WHERE user_id=? ${unreadOnly ? 'AND is_read=0' : ''} ORDER BY created_at DESC LIMIT 100`, user.id);
      return sendJson(res, 200, { notifications: rows, unreadNotifications: one('SELECT COUNT(*) c FROM notifications WHERE user_id=? AND is_read=0', user.id).c });
    }
    if (pathname === '/api/me/notifications/read-all' && method === 'POST') {
      requireRole(user, SWITCHABLE_ROLES);
      run('UPDATE notifications SET is_read=1, read_at=COALESCE(read_at,?) WHERE user_id=? AND is_read=0', nowIso(), user.id);
      return sendJson(res, 200, { ok: true, unreadNotifications: 0 });
    }
    const notificationRead = pathname.match(/^\/api\/me\/notifications\/([^/]+)\/read$/);
    if (notificationRead && method === 'POST') {
      requireRole(user, SWITCHABLE_ROLES);
      const row = one('SELECT * FROM notifications WHERE id=? AND user_id=?', notificationRead[1], user.id);
      if (!row) throw httpError(404, 'الإشعار غير موجود');
      run('UPDATE notifications SET is_read=1, read_at=COALESCE(read_at,?) WHERE id=?', nowIso(), row.id);
      return sendJson(res, 200, { ok: true, unreadNotifications: one('SELECT COUNT(*) c FROM notifications WHERE user_id=? AND is_read=0', user.id).c });
    }

    if (method === 'POST' && pathname === '/api/me/phone/verification/start') {
      requireRole(user, SWITCHABLE_ROLES); rateLimit(req, 'phone-verification', user.id);
      const phoneE164 = providers.normalizeEgyptPhone(body.phone || user.phone);
      if (!phoneE164) throw httpError(422, 'اكتب رقم هاتف مصري صحيح');
      const status = providerAdapters.status.phoneVerification;
      const challengeId = id('phv');
      const expiresAt = new Date(Date.now() + status.codeTtlSeconds * 1000).toISOString();
      tx(() => {
        run("UPDATE phone_verification_challenges SET status='expired', updated_at=? WHERE user_id=? AND status IN ('pending','pending_provider')", nowIso(), user.id);
        run(`INSERT INTO phone_verification_challenges
          (id,user_id,phone_e164,phone_hash,code_hash,provider,status,attempts,max_attempts,expires_at,created_at,updated_at)
          VALUES(?,?,?,?,NULL,?,'pending_provider',0,?,?,?,?)`,
          challengeId, user.id, phoneE164, providers.hashSecretValue(phoneE164, env.PHONE_VERIFICATION_PEPPER || ''),
          status.provider, status.maxAttempts, expiresAt, nowIso(), nowIso());
        run("UPDATE users SET phone_verification_status='pending_provider' WHERE id=?", user.id);
        audit(user.id, 'phone_verification', challengeId, 'created_pending_provider', { provider: status.provider, configured: status.configured });
      });
      return sendJson(res, 202, { challenge: { id: challengeId, status: 'pending_provider', expiresAt, provider: status.provider },
        message: status.configured ? 'طلب التحقق مسجل بانتظار تفعيل مزود الرسائل.' : 'طلب التحقق مسجل بانتظار مراجعة الإدارة؛ لم يُرسل رمز بعد.' });
    }
    if (method === 'POST' && pathname === '/api/me/phone/verification/verify') {
      requireRole(user, SWITCHABLE_ROLES); rateLimit(req, 'phone-verification', user.id);
      const challenge = one('SELECT * FROM phone_verification_challenges WHERE id=? AND user_id=?', String(body.challengeId || ''), user.id);
      if (!challenge) throw httpError(404, 'طلب التحقق غير موجود');
      if (challenge.status === 'verified') return sendJson(res, 200, { ok: true, status: 'verified' });
      if (!challenge.code_hash) { const e = httpError(409, 'لم يُرسل رمز تحقق بعد'); e.code = 'verification_not_sent'; throw e; }
      if (new Date(challenge.expires_at) <= new Date()) {
        run("UPDATE phone_verification_challenges SET status='expired', updated_at=? WHERE id=?", nowIso(), challenge.id);
        throw httpError(410, 'انتهت صلاحية رمز التحقق');
      }
      if (challenge.attempts >= challenge.max_attempts) throw httpError(429, 'تجاوزت محاولات التحقق');
      const ok = providers.verifyPhoneCodeHash({ challengeId: challenge.id, phoneE164: challenge.phone_e164,
        code: body.code, expectedHash: challenge.code_hash, pepper: env.PHONE_VERIFICATION_PEPPER || '' });
      if (!ok) {
        const attempts = challenge.attempts + 1;
        run('UPDATE phone_verification_challenges SET attempts=?, status=?, updated_at=? WHERE id=?',
          attempts, attempts >= challenge.max_attempts ? 'failed' : challenge.status, nowIso(), challenge.id);
        throw httpError(422, 'رمز التحقق غير صحيح');
      }
      tx(() => {
        run("UPDATE phone_verification_challenges SET status='verified', verified_at=?, updated_at=? WHERE id=?", nowIso(), nowIso(), challenge.id);
        run("UPDATE users SET phone=?, phone_verified_at=?, phone_verification_status='verified' WHERE id=?", challenge.phone_e164, nowIso(), user.id);
        audit(user.id, 'phone_verification', challenge.id, 'verified', { method: 'otp' });
      });
      return sendJson(res, 200, { ok: true, status: 'verified', user: publicUser(one('SELECT * FROM users WHERE id=?', user.id)) });
    }
    if (method === 'POST' && pathname === '/api/me/push-devices') {
      requireRole(user, SWITCHABLE_ROLES);
      const device = providers.validatePushDevice(body);
      if (!device.ok) throw httpError(422, device.error);
      rateLimit(req, 'fcm-device', `${user.id}:${device.tokenHash}`);
      const existing = one('SELECT * FROM push_devices WHERE token_hash=?', device.tokenHash);
      const deviceId = existing?.id || id('dev');
      if (existing && existing.user_id !== user.id) {
        tx(() => {
          run(`UPDATE notification_deliveries SET status='cancelled', next_attempt_at=NULL,
            last_error='device_rebound', updated_at=? WHERE device_id=? AND user_id<>?
            AND status IN ('pending','pending_provider')`, nowIso(), deviceId, user.id);
          run("UPDATE push_devices SET user_id=?, platform=?, token=?, status='active', last_seen_at=?, updated_at=? WHERE id=?",
            user.id, device.platform, device.token, nowIso(), nowIso(), deviceId);
        });
      } else if (existing) run("UPDATE push_devices SET user_id=?, platform=?, token=?, status='active', last_seen_at=?, updated_at=? WHERE id=?",
        user.id, device.platform, device.token, nowIso(), nowIso(), deviceId);
      else run(`INSERT INTO push_devices (id,user_id,provider,platform,token,token_hash,status,last_seen_at,created_at,updated_at)
        VALUES(?,?,'fcm',?,?,?,'active',?,?,?)`, deviceId, user.id, device.platform, device.token, device.tokenHash, nowIso(), nowIso(), nowIso());
      audit(user.id, 'push_device', deviceId, existing ? 'refreshed' : 'registered', { platform: device.platform });
      return sendJson(res, existing ? 200 : 201, { device: { id: deviceId, provider: 'fcm', platform: device.platform, status: 'active' }, push: providerAdapters.status.push });
    }
    if (method === 'POST' && pathname === '/api/me/push-devices/unregister') {
      requireRole(user, SWITCHABLE_ROLES);
      const device = providers.validatePushDevice(body);
      if (!device.ok) throw httpError(422, device.error);
      rateLimit(req, 'fcm-device', `${user.id}:${device.tokenHash}`);
      const existing = one('SELECT * FROM push_devices WHERE token_hash=? AND user_id=?', device.tokenHash, user.id);
      if (existing) tx(() => {
        run(`UPDATE notification_deliveries SET status='cancelled', next_attempt_at=NULL,
          last_error='device_unregistered', updated_at=? WHERE device_id=? AND user_id=?
          AND status IN ('pending','pending_provider')`, nowIso(), existing.id, user.id);
        run("UPDATE push_devices SET status='disabled', updated_at=? WHERE id=? AND user_id=?", nowIso(), existing.id, user.id);
        audit(user.id, 'push_device', existing.id, 'unregistered', {});
      });
      return sendJson(res, 200, { ok: true, unregistered: Boolean(existing) });
    }
    const pushDeviceMatch = pathname.match(/^\/api\/me\/push-devices\/([^/]+)$/);
    if (method === 'DELETE' && pushDeviceMatch) {
      requireRole(user, SWITCHABLE_ROLES);
      rateLimit(req, 'fcm-device', `${user.id}:${pushDeviceMatch[1]}`);
      const changed = run("UPDATE push_devices SET status='disabled', updated_at=? WHERE id=? AND user_id=?", nowIso(), pushDeviceMatch[1], user.id);
      if (!changed.changes) throw httpError(404, 'جهاز الإشعارات غير موجود');
      run(`UPDATE notification_deliveries SET status='cancelled', next_attempt_at=NULL,
        last_error='device_unregistered', updated_at=? WHERE device_id=? AND user_id=?
        AND status IN ('pending','pending_provider')`, nowIso(), pushDeviceMatch[1], user.id);
      audit(user.id, 'push_device', pushDeviceMatch[1], 'disabled', {});
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/me/addresses' && method === 'GET') {
      requireRole(user, ['customer']);
      const rows = all('SELECT * FROM saved_addresses WHERE owner_id=? ORDER BY is_default DESC, updated_at DESC', user.id);
      return sendJson(res, 200, { addresses: rows.map(savedAddressView) });
    }
    if (pathname === '/api/me/addresses' && method === 'POST') {
      requireRole(user, ['customer']);
      const data = domain.validateSavedAddress(body);
      if (!data.ok) throw httpError(422, data.errors.join('، '));
      const count = one('SELECT COUNT(*) c FROM saved_addresses WHERE owner_id=?', user.id).c;
      if (count >= 20) throw httpError(422, 'وصلت لحد العناوين المحفوظة. احذف عنوانًا قديمًا أولًا');
      const addressId = id('adr');
      const makeDefault = data.isDefault || count === 0;
      tx(() => {
        if (makeDefault) run('UPDATE saved_addresses SET is_default=0 WHERE owner_id=?', user.id);
        run(`INSERT INTO saved_addresses(id,owner_id,label,kind,address,lat,lng,pin_confirmed,notes,is_default,created_at,updated_at)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`, addressId, user.id, data.label, data.kind, data.address,
          data.lat, data.lng, data.pinConfirmed ? 1 : 0, data.notes, makeDefault ? 1 : 0, nowIso(), nowIso());
        audit(user.id, 'saved_address', addressId, 'created', { kind: data.kind, hasPin: data.lat !== null, isDefault: makeDefault });
      });
      return sendJson(res, 201, { address: savedAddressView(one('SELECT * FROM saved_addresses WHERE id=?', addressId)) });
    }
    const savedAddressDefaultMatch = pathname.match(/^\/api\/me\/addresses\/([^/]+)\/default$/);
    if (savedAddressDefaultMatch && method === 'POST') {
      requireRole(user, ['customer']);
      const row = one('SELECT * FROM saved_addresses WHERE id=? AND owner_id=?', savedAddressDefaultMatch[1], user.id);
      if (!row) throw httpError(404, 'العنوان المحفوظ غير موجود');
      tx(() => {
        run('UPDATE saved_addresses SET is_default=0 WHERE owner_id=?', user.id);
        run('UPDATE saved_addresses SET is_default=1, updated_at=? WHERE id=?', nowIso(), row.id);
        audit(user.id, 'saved_address', row.id, 'made_default', { kind: row.kind });
      });
      return sendJson(res, 200, { address: savedAddressView(one('SELECT * FROM saved_addresses WHERE id=?', row.id)) });
    }
    const savedAddressMatch = pathname.match(/^\/api\/me\/addresses\/([^/]+)$/);
    if (savedAddressMatch && method === 'DELETE') {
      requireRole(user, ['customer']);
      const row = one('SELECT * FROM saved_addresses WHERE id=? AND owner_id=?', savedAddressMatch[1], user.id);
      if (!row) throw httpError(404, 'العنوان المحفوظ غير موجود');
      run('DELETE FROM saved_addresses WHERE id=?', row.id);
      audit(user.id, 'saved_address', row.id, 'deleted', { kind: row.kind });
      return sendJson(res, 200, { ok: true });
    }
    if (pathname === '/api/me/recent-places' && method === 'GET') {
      requireRole(user, ['customer']);
      const rows = all("SELECT * FROM orders WHERE customer_id=? AND status<>'cancelled' ORDER BY created_at DESC LIMIT 100", user.id);
      return sendJson(res, 200, { places: recentPlacesFromOrders(rows, url.searchParams.get('limit')), source: 'customer_orders' });
    }
    if (pathname === '/api/me/passengers' && method === 'GET') {
      requireRole(user, ['customer', 'admin']);
      const rows = user.role === 'admin' ? all('SELECT * FROM saved_passengers ORDER BY created_at DESC LIMIT 200') : all('SELECT * FROM saved_passengers WHERE owner_id=? ORDER BY created_at DESC', user.id);
      return sendJson(res, 200, { passengers: rows.map(savedPassengerView) });
    }
    if (pathname === '/api/me/passengers' && method === 'POST') {
      requireRole(user, ['customer']);
      const data = validateSavedPassenger(body);
      const passengerId = id('pas');
      run('INSERT INTO saved_passengers VALUES(?,?,?,?,?,?,?,?)', passengerId, user.id, data.name, data.relationship, data.gender, data.phone, nowIso(), nowIso());
      audit(user.id, 'saved_passenger', passengerId, 'created', { relationship: data.relationship });
      return sendJson(res, 201, { passenger: savedPassengerView(one('SELECT * FROM saved_passengers WHERE id=?', passengerId)) });
    }
    const savedPassengerMatch = pathname.match(/^\/api\/me\/passengers\/([^/]+)$/);
    if (savedPassengerMatch && method === 'DELETE') {
      requireRole(user, ['customer', 'admin']);
      const row = one('SELECT * FROM saved_passengers WHERE id=?', savedPassengerMatch[1]);
      if (!row || (user.role !== 'admin' && row.owner_id !== user.id)) throw httpError(404, 'الراكب المحفوظ غير موجود');
      run('DELETE FROM saved_passengers WHERE id=?', row.id);
      audit(user.id, 'saved_passenger', row.id, 'deleted', {});
      return sendJson(res, 200, { ok: true });
    }
    if (method === 'POST' && pathname === '/api/me/verification') {
      requireRole(user, ['captain']);
      if (body.phone) {
        const phone = String(body.phone).replace(/[\s-]/g, '');
        if (!/^\+?\d{10,15}$/.test(phone)) throw httpError(422, 'رقم الهاتف غير صحيح');
        if (one('SELECT id FROM users WHERE phone=? AND id<>?', phone, user.id)) throw httpError(409, 'رقم الهاتف مسجل بالفعل');
        run('UPDATE users SET phone=? WHERE id=?', phone, user.id);
      }
      if (String(one('SELECT phone FROM users WHERE id=?', user.id).phone).startsWith('google:')) {
        throw httpError(422, 'أضف رقم هاتفك لإتمام التحقق');
      }
      const gender = body.gender === undefined ? user.gender : validGender(body.gender);
      if (!gender) throw httpError(422, 'اختر النوع لإتمام التحقق');
      const documentReference = String(body.documentReference || '').trim().slice(0, 120) || null;
      run(`UPDATE users SET vehicle_type=COALESCE(?,vehicle_type), vehicle_plate=COALESCE(?,vehicle_plate), gender=?, verification_status='pending',
        verification_document_reference=COALESCE(?,verification_document_reference), verification_note=NULL, verification_reviewed_at=NULL, verification_reviewed_by=NULL WHERE id=?`,
        body.vehicleType || null, body.vehiclePlate || null, gender, documentReference, user.id);
      audit(user.id, 'user', user.id, 'verification_submitted', { hasDocumentReference: Boolean(body.documentReference) });
      return sendJson(res, 200, { user: publicUser(one('SELECT * FROM users WHERE id=?', user.id)), message: 'تم إرسال طلب التحقق للإدارة' });
    }

    if (method === 'POST' && pathname === '/api/orders') {
      requireRole(user, ['customer']);
      rateLimit(req, 'orders', user.id);
      if (String(user.phone || '').startsWith('google:')) throw httpError(422, 'أضف رقم هاتفك قبل إرسال الطلب');
      if (!validGender(user.gender)) throw httpError(422, 'اختر النوع قبل إرسال الطلب');
      if (providerAdapters.status.phoneVerification.required && !user.phone_verified_at) throw httpError(422, 'وثّق رقم هاتفك قبل إرسال الطلب');
      if (body.type === 'ride' && body.savedPassengerId) {
        const saved = one('SELECT * FROM saved_passengers WHERE id=? AND owner_id=?', body.savedPassengerId, user.id);
        if (!saved) throw httpError(404, 'الراكب المحفوظ غير موجود');
        body = { ...body, passengerGender: body.passengerGender || saved.gender, passengerRelationship: body.passengerRelationship || saved.relationship, passengerName: body.passengerName || saved.name, passengerPhone: body.passengerPhone || saved.phone || '' };
      }
      for (const [idKey, prefix] of [['pickupSavedAddressId', 'pickup'], ['dropoffSavedAddressId', 'dropoff']]) {
        if (!body[idKey]) continue;
        const saved = one('SELECT * FROM saved_addresses WHERE id=? AND owner_id=?', body[idKey], user.id);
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
      const validation = domain.validateOrderInput(body);
      if (!validation.ok) throw httpError(422, validation.errors.join('، '));
      assertTrustAllowsOrderValue(user, validation.purchaseEstimate, 'حسابك');
      const prohibited = /(سلاح|مخدر|حشيش|هيروين|كوكايين|خمر|كحول|weapon|drug|cocaine|heroin|alcohol)/i;
      if (prohibited.test(`${body.details} ${body.notes || ''}`)) throw httpError(422, 'هذا النوع من الطلبات غير مسموح');
      const orderId = id('ord');
      const num = (v) => (v === '' || v === null || v === undefined ? null : Number(v));
      tx(() => {
        const isRide = body.type === 'ride';
        run(`INSERT INTO orders(id,customer_id,type,place_name,pickup_address,dropoff_address,pickup_lat,pickup_lng,dropoff_lat,dropoff_lng,pickup_pin_confirmed,dropoff_pin_confirmed,pickup_accuracy,dropoff_accuracy,details,quantity,notes,purchase_estimate,proposed_fare,passenger_count,vehicle_preference,ride_vehicle_type,preferred_captain_gender,passenger_gender,passenger_relationship,passenger_name,passenger_phone,recipient_name,recipient_phone,stops,status,promised_minutes,created_at,updated_at)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, orderId, user.id, body.type,
          isRide ? String(body.placeName || body.pickupAddress).trim() : String(body.placeName).trim(),
          String(body.pickupAddress).trim(), String(body.dropoffAddress).trim(), validation.pickupLat, validation.pickupLng,
          validation.dropoffLat, validation.dropoffLng, validation.pickupPinConfirmed ? 1 : 0, validation.dropoffPinConfirmed ? 1 : 0, validation.pickupAccuracy, validation.dropoffAccuracy,
          isRide ? String(body.details || `وصلني · ${validation.passengerCount} راكب`).trim() : String(body.details).trim(),
          isRide ? null : body.quantity || null, body.notes || null,
          validation.purchaseEstimate, validation.proposedFare,
          validation.passengerCount, validation.vehiclePreference, validation.vehicleType, validation.preferredCaptainGender, validation.passengerGender, validation.passengerRelationship, validation.passengerName, validation.passengerPhone, validation.recipientName, validation.recipientPhone, validation.stops, 'published',
          body.promisedMinutes ? Math.max(1, Number(body.promisedMinutes)) : null, nowIso(), nowIso());
        audit(user.id, 'order', orderId, 'created', { proposedFare: validation.proposedFare, purchaseEstimate: validation.purchaseEstimate });
        const recent = one("SELECT COUNT(*) c FROM orders WHERE customer_id=? AND created_at>=datetime('now','-1 hour')", user.id).c;
        if (recent > 5) flag(user.id, orderId, 'عدد طلبات مرتفع خلال ساعة');
      });
      return sendJson(res, 201, { order: orderView(getOrder(orderId), user) });
    }

    if (method === 'GET' && pathname === '/api/orders/mine') {
      requireRole(user, SWITCHABLE_ROLES);
      const { limit, cursor } = pageParams(url);
      const where = []; const params = [];
      if (user.role === 'customer') { where.push('customer_id=?'); params.push(user.id); }
      else if (user.role !== 'admin') {
        // UNION of the captain's own + offered order ids (both indexed)
        // instead of scanning every order with a correlated EXISTS;
        // EXPLAIN showed the old form SCANs orders in created order.
        where.push('id IN (SELECT id FROM orders WHERE captain_id=? UNION SELECT order_id FROM offers WHERE captain_id=?)');
        params.push(user.id, user.id);
      }
      if (cursor) { where.push('(created_at<? OR (created_at=? AND id<?))'); params.push(cursor[0], cursor[0], cursor[1]); }
      const rows = all(`SELECT * FROM orders ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
        ORDER BY created_at DESC, id DESC LIMIT ?`, ...params, limit + 1);
      const { page, pagination } = pageSlice(rows, limit, (o) => [o.created_at, o.id]);
      // Captain earnings are a SQL aggregate over ALL completed orders, so
      // paging the list never understates the totals on home/points.
      const summary = user.role === 'captain' ? (() => {
        const agg = one(`SELECT COUNT(*) c, COALESCE(SUM(final_fare),0) gross,
          COALESCE(SUM(platform_fee),0) fees FROM orders WHERE captain_id=? AND status='completed'`, user.id);
        return { completedOrders: agg.c, grossFare: agg.gross, platformFees: agg.fees,
          netEarnings: domain.money(agg.gross - agg.fees) };
      })() : null;
      return sendJson(res, 200, { orders: page.map((o) => orderView(o, user)), pagination, summary,
        nextCursor: pagination.nextCursor, hasMore: pagination.hasMore });
    }

    if (method === 'GET' && pathname === '/api/orders/open') {
      requireRole(user, ['captain']);
      if (user.verification_status !== 'verified') throw httpError(403, 'حساب الكابتن بانتظار التحقق من الهوية');
      const suspension = orderSuspension(user);
      const trustRestriction = activeTrustRestriction(user);
      if (suspension || trustRestriction?.restriction === 'orders_paused') return sendJson(res, 200, { orders: [], points: pointState(user.id), orderSuspension: suspension, trustRestriction, pagination: { limit: 0, hasMore: false, nextCursor: null } });
      const lat = url.searchParams.get('lat'); const lng = url.searchParams.get('lng');
      const { limit, cursor } = pageParams(url);
      // Gender/vehicle/trust eligibility is filtered in SQL with the
      // customer JOINed once, so a page is full of eligible orders and no
      // per-order gender lookup (N+1) runs. The effective preference mirrors
      // captainMatchesPreference/isProhibitedMotorcycleRide: a motorcycle
      // ride follows the actual passenger's gender (passenger_gender, else
      // the account holder's), everything else follows the stated
      // preference; 'any' matches every captain.
      const passengerGenderSql = `CASE WHEN o.passenger_gender IN ('male','female') THEN o.passenger_gender
        WHEN customer.gender IN ('male','female') THEN customer.gender END`;
      const effectivePrefSql = `CASE WHEN o.type='ride' AND COALESCE(o.ride_vehicle_type,'taxi')='motorcycle'
          AND (${passengerGenderSql}) IS NOT NULL THEN (${passengerGenderSql})
        ELSE COALESCE(NULLIF(o.preferred_captain_gender,''),'any') END`;
      const where = [`o.status IN ('published','offers_available','negotiating')`, 'o.customer_id<>?',
        `((${effectivePrefSql})='any' OR (${effectivePrefSql})=?)`];
      const params = [user.id, validGender(user.gender)];
      if (!user.vehicle_type || !user.vehicle_plate || !validGender(user.gender)) where.push(`o.type<>'ride'`);
      else {
        const captainVehicle = normalizeCaptainVehicle(user.vehicle_type);
        if (captainVehicle) { where.push(`(o.type<>'ride' OR COALESCE(o.ride_vehicle_type,'taxi')=?)`); params.push(captainVehicle); }
      }
      if (trustRestriction?.restriction === 'limited_value') {
        where.push('COALESCE(o.purchase_estimate,0)<=?'); params.push(domain.TRUST_LIMITED_PURCHASE_EGP);
      }
      if (cursor) { where.push('(o.created_at<? OR (o.created_at=? AND o.id<?))'); params.push(cursor[0], cursor[0], cursor[1]); }
      const rows = all(`SELECT o.* FROM orders o JOIN users customer ON customer.id=o.customer_id
        WHERE ${where.join(' AND ')} ORDER BY o.created_at DESC, o.id DESC LIMIT ?`, ...params, limit + 1);
      const { page, pagination } = pageSlice(rows, limit, (o) => [o.created_at, o.id]);
      let orders = page.map((o) => {
        const view = orderView(o, user);
        view.distanceFromCaptainKm = domain.haversineKm(lat, lng, o.pickup_lat, o.pickup_lng);
        view.distanceFromCaptainKind = view.distanceFromCaptainKm === null ? null : 'straight_line_estimate';
        view.distanceFromCaptainLabel = view.distanceFromCaptainKm === null ? null : 'مسافة مستقيمة تقريبية من موقعك، ليست وقت وصول';
        return view;
      });
      // Distance ordering applies within the returned page; the cursor
      // itself stays on (created_at,id) so paging never skips or repeats.
      if (lat && lng) orders.sort((a, b) => (a.distanceFromCaptainKm ?? 9999) - (b.distanceFromCaptainKm ?? 9999));
      return sendJson(res, 200, { orders, points: pointState(user.id), trustRestriction, pagination,
        nextCursor: pagination.nextCursor, hasMore: pagination.hasMore });
    }

    const orderMatch = pathname.match(/^\/api\/orders\/([^/]+)(?:\/([^/]+))?$/);
    if (orderMatch) {
      const [, orderId, action] = orderMatch;
      if (method === 'GET' && !action) {
        requireRole(user, SWITCHABLE_ROLES);
        const order = getOrder(orderId);
        const canView = hasCap(user, 'orders.view') || user.role === 'admin' || order.customer_id === user.id || order.captain_id === user.id ||
          (user.role === 'captain' && ['published', 'offers_available', 'negotiating'].includes(order.status));
        if (!canView) throw httpError(403, 'لا يمكنك عرض هذا الطلب');
        return sendJson(res, 200, { order: orderView(order, user) });
      }

      if (method === 'POST' && action === 'offers') {
        requireRole(user, ['captain']);
        rateLimit(req, 'offers', user.id);
        if (user.verification_status !== 'verified') throw httpError(403, 'حساب الكابتن بانتظار التحقق من الهوية');
        const kind = body.kind;
        if (!['accept', 'negotiate'].includes(kind)) throw httpError(422, 'نوع العرض غير صحيح');
        const idempotencyKey = String(body.idempotencyKey || '').trim();
        if (idempotencyKey.length < 8) throw httpError(422, 'مفتاح منع التكرار مطلوب');
        const existing = one('SELECT * FROM offers WHERE idempotency_key=?', idempotencyKey);
        if (existing) {
          if (existing.captain_id !== user.id || existing.order_id !== orderId) throw httpError(409, 'مفتاح منع التكرار مستخدم في عملية أخرى');
          return sendJson(res, 200, { offer: offerView(existing), points: pointState(user.id), duplicatePrevented: true });
        }
        const preOrder = getOrder(orderId);
        const preCustomer = one('SELECT * FROM users WHERE id=?', preOrder.customer_id);
        if (isProhibitedMotorcycleRide(preOrder, preCustomer, user)) {
          const suspension = recordSafetyViolation(user, preOrder, 'prohibited_motorcycle_offer_attempt');
          const error = httpError(403, `${domain.WASLNY_SAFETY_REASON}. تم إيقاف استقبال الطلبات أسبوعًا حتى ${suspension.until}.`);
          error.code = 'waslny_motorcycle_prohibited'; error.orderSuspension = suspension; throw error;
        }
        const suspension = orderSuspension(user);
        if (suspension) throw httpError(403, `حسابك موقوف عن استقبال الطلبات حتى ${suspension.until}. ${suspension.reason || ''}`);
        assertTrustAllowsOrderValue(user, preOrder.purchase_estimate, 'حسابك');
        if (!captainMatchesPreference(preOrder, preCustomer, user)) {
          const error = httpError(403, 'العميل اختار نوع كابتن مختلف لهذا الطلب');
          error.code = 'captain_gender_preference_mismatch'; throw error;
        }
        const result = tx(() => {
          const order = getOrder(orderId);
          if (!['published', 'offers_available', 'negotiating'].includes(order.status)) throw httpError(409, 'الطلب لم يعد متاحًا للعروض');
          if (order.customer_id === user.id) throw httpError(422, 'لا يمكنك تقديم عرض على طلبك');
          if (order.type === 'ride' && (!user.vehicle_type || !user.vehicle_plate)) {
            throw httpError(403, 'أضف بيانات مركبتك ورقم اللوحة قبل قبول وصلني');
          }
          if (order.type === 'ride' && !validGender(user.gender)) throw httpError(422, 'أكمل النوع في حسابك قبل قبول وصلني');
          if (order.type === 'ride') {
            const captainVehicle = normalizeCaptainVehicle(user.vehicle_type);
            if (captainVehicle && captainVehicle !== (order.ride_vehicle_type || 'taxi')) {
              throw httpError(403, 'نوع مركبتك لا يطابق نوع المركبة المطلوب في وصلني');
            }
          }
          const pending = one("SELECT * FROM offers WHERE order_id=? AND captain_id=? AND status='pending'", orderId, user.id);
          if (pending) throw httpError(409, 'لديك عرض قائم على هذا الطلب بالفعل');
          const fare = kind === 'accept' ? order.proposed_fare : domain.money(body.fare);
          if (fare === null || fare < domain.MIN_CAPTAIN_FARE) throw httpError(422, `الحد الأدنى لأجرة الكابتن ${domain.MIN_CAPTAIN_FARE} جنيهًا`);
          let pointSource = 'none';
          if (kind === 'negotiate') {
            const state = pointState(user.id);
            run(`INSERT INTO negotiation_usage(captain_id,date_key,free_used,paid_used) VALUES(?,?,0,0)
              ON CONFLICT(captain_id,date_key) DO NOTHING`, user.id, state.dateKey);
            if (state.freeRemaining > 0) {
              run('UPDATE negotiation_usage SET free_used=free_used+1 WHERE captain_id=? AND date_key=?', user.id, state.dateKey);
              pointSource = 'free';
            } else if (state.paidBalance > 0) {
              run('UPDATE point_wallets SET balance=balance-1 WHERE captain_id=? AND balance>0', user.id);
              run('UPDATE negotiation_usage SET paid_used=paid_used+1 WHERE captain_id=? AND date_key=?', user.id, state.dateKey);
              pointSource = 'paid';
            } else {
              throw httpError(402, 'انتهت مفاوضاتك المجانية اليوم. اشترِ نقطة إضافية بـ5 جنيهات أو اقبل أجرة العميل مباشرة.');
            }
          }
          const offerId = id('off');
          run('INSERT INTO offers VALUES(?,?,?,?,?,?,?,?,?)', offerId, orderId, user.id, kind, fare, 'pending', idempotencyKey, nowIso(), nowIso());
          const nextStatus = kind === 'negotiate' ? 'negotiating' : 'offers_available';
          run('UPDATE orders SET status=?, updated_at=? WHERE id=?', nextStatus, nowIso(), orderId);
          audit(user.id, 'offer', offerId, kind === 'accept' ? 'direct_accept_offer' : 'negotiation_offer', { orderId, fare, pointSource });
          notify(order.customer_id, 'عرض جديد على طلبك', kind === 'accept' ? `كابتن قبل أجرتك ${fare} جنيهًا.` : `كابتن عرض أجرة ${fare} جنيهًا.`, orderId);
          return one('SELECT * FROM offers WHERE id=?', offerId);
        });
        return sendJson(res, 201, { offer: offerView(result), points: pointState(user.id) });
      }

      if (method === 'POST' && action === 'accept-offer') {
        requireRole(user, ['customer']);
        const preOrder = getOrder(orderId);
        const preOffer = one("SELECT * FROM offers WHERE id=? AND order_id=? AND status='pending'", body.offerId, orderId);
        if (preOrder.customer_id === user.id && preOffer) {
          const preCaptain = one('SELECT * FROM users WHERE id=?', preOffer.captain_id);
          if (isProhibitedMotorcycleRide(preOrder, user, preCaptain)) {
            run("UPDATE offers SET status='rejected', updated_at=? WHERE id=?", nowIso(), preOffer.id);
            recordSafetyViolation(preCaptain, preOrder, 'prohibited_motorcycle_offer_selected');
            throw httpError(403, domain.WASLNY_SAFETY_REASON);
          }
          if (orderSuspension(preCaptain)) throw httpError(403, 'هذا الكابتن موقوف مؤقتًا عن استقبال الطلبات');
          assertTrustAllowsOrderValue(preCaptain, preOrder.purchase_estimate, 'هذا الكابتن');
          if (!captainMatchesPreference(preOrder, user, preCaptain)) {
            run("UPDATE offers SET status='rejected', updated_at=? WHERE id=?", nowIso(), preOffer.id);
            const error = httpError(403, 'هذا العرض لا يطابق نوع الكابتن الذي اخترته');
            error.code = 'captain_gender_preference_mismatch'; throw error;
          }
        }
        const updated = tx(() => {
          const order = getOrder(orderId);
          if (order.customer_id !== user.id) throw httpError(403, 'هذا ليس طلبك');
          if (!['published', 'offers_available', 'negotiating'].includes(order.status)) throw httpError(409, 'تم اختيار كابتن بالفعل أو أُغلق الطلب');
          const offer = one("SELECT * FROM offers WHERE id=? AND order_id=? AND status='pending'", body.offerId, orderId);
          if (!offer) throw httpError(404, 'العرض غير متاح');
          const fee = domain.feeForFare(offer.fare, feeTiers());
          if (fee === null) throw httpError(422, 'أجرة أعلى من 200 جنيه تحتاج إعداد شريحة رسوم من الإدارة قبل التفعيل');
          run("UPDATE offers SET status='accepted', updated_at=? WHERE id=?", nowIso(), offer.id);
          run("UPDATE offers SET status='rejected', updated_at=? WHERE order_id=? AND id<>? AND status='pending'", nowIso(), orderId, offer.id);
          run('UPDATE orders SET captain_id=?, final_fare=?, status=?, updated_at=? WHERE id=?',
            offer.captain_id, offer.fare, 'captain_selected', nowIso(), orderId);
          audit(user.id, 'order', orderId, 'offer_accepted', { offerId: offer.id, captainId: offer.captain_id, finalFare: offer.fare });
          notify(offer.captain_id, 'تم اختيارك لتنفيذ طلب', `الأجرة النهائية ${offer.fare} جنيهًا.`, orderId);
          return getOrder(orderId);
        });
        return sendJson(res, 200, { order: orderView(updated, user) });
      }

      if (method === 'POST' && action === 'reject-offer') {
        requireRole(user, ['customer']);
        const order = getOrder(orderId);
        if (order.customer_id !== user.id) throw httpError(403, 'هذا ليس طلبك');
        const changed = run("UPDATE offers SET status='rejected', updated_at=? WHERE id=? AND order_id=? AND status='pending'", nowIso(), body.offerId, orderId);
        if (!changed.changes) throw httpError(404, 'العرض غير متاح');
        audit(user.id, 'offer', body.offerId, 'rejected_by_customer', { orderId });
        return sendJson(res, 200, { order: orderView(getOrder(orderId), user) });
      }

      if (method === 'POST' && action === 'transition') {
        requireRole(user, ['captain']);
        const transitions = {
          en_route_pickup: ['captain_selected'],
          arrived_pickup: ['en_route_pickup'],
          purchased_or_received: ['arrived_pickup'],
          en_route_customer: ['purchased_or_received'],
          delivered: ['en_route_customer'],
        };
        const next = body.status;
        if (!transitions[next]) throw httpError(422, 'مرحلة غير صحيحة');
        const order = getOrder(orderId);
        if (order.captain_id !== user.id) throw httpError(403, 'هذا الطلب ليس مسندًا إليك');
        const rideCustomer = one('SELECT * FROM users WHERE id=?', order.customer_id);
        if (isProhibitedMotorcycleRide(order, rideCustomer, user)) {
          recordSafetyViolation(user, order, 'prohibited_motorcycle_transition_attempt');
          run("UPDATE orders SET status='cancelled', cancelled_by=?, updated_at=? WHERE id=?", user.id, nowIso(), orderId);
          run("UPDATE offers SET status='rejected', updated_at=? WHERE order_id=? AND status='pending'", nowIso(), orderId);
          audit(user.id, 'order', orderId, 'cancelled_waslny_safety', {});
          throw httpError(403, domain.WASLNY_SAFETY_REASON);
        }
        if (next === 'purchased_or_received' && order.type !== 'ride') throw httpError(422, 'مرحلة غير صحيحة');
        if (!transitions[next].includes(order.status)) throw httpError(409, 'لا يمكن الانتقال لهذه المرحلة الآن');
        if (next === 'delivered') requireDeliveryCodeSecret();
        const updated = tx(() => {
          const moved = setOrderStatus(order, next, user.id);
          if (next === 'delivered') createDeliveryCode(moved, user.id, 'captain_marked_delivered');
          return moved;
        });
        notify(order.customer_id, next === 'delivered' ? 'الكابتن وصل' : 'تحديث حالة الطلب',
          next === 'delivered' ? 'افتح طلبك وادّي الكابتن كود التأكيد المكوّن من 4 أرقام.' : `الحالة الآن: ${next}`, orderId);
        return sendJson(res, 200, { order: orderView(updated, user) });
      }

      if (method === 'POST' && action === 'purchase') {
        requireRole(user, ['captain']);
        const order = getOrder(orderId);
        if (order.captain_id !== user.id) throw httpError(403, 'هذا الطلب ليس مسندًا إليك');
        if (order.type === 'ride') throw httpError(422, 'تسجيل المشتريات لا ينطبق على المشاوير');
        if (order.status !== 'arrived_pickup') throw httpError(409, 'سجّل الوصول لمكان الاستلام أولًا');
        const actual = domain.money(body.actualPurchaseAmount);
        if (actual === null || actual < 0) throw httpError(422, 'القيمة الفعلية غير صحيحة');
        if (body.invoiceData && String(body.invoiceData).length > 2_800_000) throw httpError(413, 'صورة الفاتورة كبيرة جدًا');
        const needsApproval = actual > order.purchase_estimate || Boolean(String(body.substituteText || '').trim());
        const updated = tx(() => {
          run(`UPDATE orders SET actual_purchase_amount=?, invoice_data=?, substitute_text=?, price_approval_status=?, status=?, updated_at=? WHERE id=?`,
            actual, body.invoiceData || null, body.substituteText || null, needsApproval ? 'pending' : 'approved',
            needsApproval ? 'awaiting_price_approval' : 'purchased_or_received', nowIso(), orderId);
          audit(user.id, 'order', orderId, needsApproval ? 'price_approval_requested' : 'purchase_recorded',
            { actualPurchaseAmount: actual, estimate: order.purchase_estimate, substitute: body.substituteText || null });
          notify(order.customer_id, needsApproval ? 'موافقة مطلوبة على فرق السعر' : 'تم الشراء أو الاستلام',
            needsApproval ? `القيمة الفعلية ${actual} جنيهًا مقابل تقدير ${order.purchase_estimate}.` : 'الكابتن أكمل الشراء أو الاستلام.', orderId);
          return getOrder(orderId);
        });
        return sendJson(res, 200, { order: orderView(updated, user), needsApproval });
      }

      if (method === 'POST' && action === 'price-approval') {
        requireRole(user, ['customer']);
        const order = getOrder(orderId);
        if (order.customer_id !== user.id) throw httpError(403, 'هذا ليس طلبك');
        if (order.status !== 'awaiting_price_approval') throw httpError(409, 'لا توجد موافقة سعر معلقة');
        const approved = body.approved === true;
        const updated = tx(() => {
          run('UPDATE orders SET price_approval_status=?, status=?, updated_at=? WHERE id=?',
            approved ? 'approved' : 'rejected', approved ? 'purchased_or_received' : 'arrived_pickup', nowIso(), orderId);
          audit(user.id, 'order', orderId, approved ? 'price_approved' : 'price_rejected', { actual: order.actual_purchase_amount });
          notify(order.captain_id, approved ? 'العميل وافق على السعر' : 'العميل رفض فرق السعر', '', orderId);
          return getOrder(orderId);
        });
        return sendJson(res, 200, { order: orderView(updated, user) });
      }

      if (method === 'POST' && (action === 'confirm-receipt' || action === 'delivery-code')) {
        requireRole(user, ['customer']);
        rateLimit(req, 'delivery-code', `${user.id}:${orderId}`);
        const requested = String(body.action || 'display');
        if (!['display', 'renew', 'support'].includes(requested)) throw httpError(422, 'إجراء كود التأكيد غير صحيح');
        const preOrder = getOrder(orderId);
        if (preOrder.customer_id !== user.id) throw httpError(403, 'هذا ليس طلبك');
        if (preOrder.status === 'completed') return sendJson(res, 200, { order: orderView(preOrder, user), deliveryConfirmation: deliveryConfirmationView(preOrder, user) });
        if (preOrder.status === 'disputed') {
          const error = httpError(409, 'الكود متوقف أثناء مراجعة الدعم للنزاع'); error.code = 'delivery_code_frozen'; throw error;
        }
        if (preOrder.status !== 'delivered') throw httpError(409, 'كود التأكيد يظهر بعد وصول الكابتن');
        const preCaptain = one('SELECT * FROM users WHERE id=?', preOrder.captain_id);
        if (isProhibitedMotorcycleRide(preOrder, user, preCaptain)) {
          tx(() => {
            recordSafetyViolation(preCaptain, preOrder, 'prohibited_motorcycle_completion_attempt');
            freezeDeliveryCode(orderId, user.id, 'waslny_safety');
            run("UPDATE orders SET pre_dispute_status='delivered', status='disputed', updated_at=? WHERE id=?", nowIso(), orderId);
          });
          throw httpError(403, domain.WASLNY_SAFETY_REASON);
        }
        if (requested !== 'support') requireDeliveryCodeSecret();
        if (requested === 'support') {
          rateLimit(req, 'complaint', `${user.id}:${orderId}`);
          const result = tx(() => {
            const order = getOrder(orderId);
            if (order.status !== 'delivered') throw httpError(409, 'لا يمكن فتح مراجعة دعم الآن');
            freezeDeliveryCode(orderId, user.id, 'owner_support_exception');
            run("UPDATE orders SET pre_dispute_status='delivered', status='disputed', updated_at=? WHERE id=?", nowIso(), orderId);
            const complaintId = id('cmp');
            run('INSERT INTO complaints(id,order_id,reporter_id,against_id,category,details,status,sla_due_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
              complaintId, orderId, user.id, order.captain_id, 'dispute',
              String(body.reason || 'طلب مراجعة دعم لإتمام التسليم بدون كود').slice(0, 2000), 'open',
              new Date(Date.now() + domain.COMPLAINT_SLA_HOURS * 3600000).toISOString(), nowIso(), nowIso());
            createTrustIncidentFromComplaint(one('SELECT * FROM complaints WHERE id=?', complaintId));
            audit(user.id, 'order', orderId, 'delivery_code_support_exception', { complaintId });
            notify(order.captain_id, 'مراجعة دعم على التسليم', 'توقف كود التأكيد مؤقتًا لمراجعة الدعم.', orderId);
            return { order: getOrder(orderId), complaintId };
          });
          return sendJson(res, 200, { order: orderView(result.order, user), complaintId: result.complaintId, supportReview: true });
        }
        const result = tx(() => {
          const order = getOrder(orderId);
          if (order.customer_id !== user.id || order.status !== 'delivered') throw httpError(409, 'كود التأكيد غير متاح الآن');
          let row = expireDeliveryCode(latestDeliveryCode(orderId));
          if (row?.status === 'locked') {
            const error = httpError(423, 'الكود اتقفل بعد محاولات كتير. اطلب مراجعة الدعم من الطلب.');
            error.code = 'delivery_code_locked'; throw error;
          }
          if (requested === 'display' && row?.status === 'active') {
            const existing = decryptDeliveryCode(row.code_ciphertext);
            if (existing) {
              audit(user.id, 'order', orderId, 'delivery_code_displayed', { renewed: false });
              return { order, code: existing, row };
            }
          }
          const created = createDeliveryCode(order, user.id, requested === 'renew' ? 'owner_renewal' : 'owner_display');
          audit(user.id, 'order', orderId, 'delivery_code_displayed', { renewed: true });
          return { order, code: created.code, row: created.row };
        });
        return sendJson(res, 200, {
          order: orderView(result.order, user),
          deliveryCode: result.code,
          deliveryConfirmation: { ...deliveryConfirmationView(result.order, user), expiresAt: result.row.expires_at },
        });
      }

      if (method === 'POST' && action === 'delivery-code-verify') {
        requireRole(user, ['captain']);
        rateLimit(req, 'delivery-code-verify', `${user.id}:${orderId}`);
        const submitted = String(body.code || '').trim();
        if (!/^\d{4}$/.test(submitted)) throw httpError(422, 'اكتب كود التأكيد المكوّن من 4 أرقام');
        const preOrder = getOrder(orderId);
        if (preOrder.captain_id !== user.id) throw httpError(403, 'هذا الطلب ليس مسندًا إليك');
        if (preOrder.status === 'completed') return sendJson(res, 200, { order: orderView(preOrder, user), alreadyCompleted: true, duplicatePrevented: true });
        requireDeliveryCodeSecret();
        const rideCustomer = one('SELECT * FROM users WHERE id=?', preOrder.customer_id);
        if (isProhibitedMotorcycleRide(preOrder, rideCustomer, user)) {
          tx(() => {
            recordSafetyViolation(user, preOrder, 'prohibited_motorcycle_completion_attempt');
            freezeDeliveryCode(orderId, user.id, 'waslny_safety');
            run("UPDATE orders SET pre_dispute_status=?, status='disputed', updated_at=? WHERE id=?", preOrder.status, nowIso(), orderId);
          });
          throw httpError(403, domain.WASLNY_SAFETY_REASON);
        }
        let failure = null;
        const updated = tx(() => {
          const order = getOrder(orderId);
          if (order.captain_id !== user.id) throw httpError(403, 'هذا الطلب ليس مسندًا إليك');
          if (order.status === 'completed') return order;
          if (order.status === 'disputed' || order.status === 'cancelled') {
            const error = httpError(409, 'الكود متوقف لأن الطلب في نزاع أو ملغي'); error.code = 'delivery_code_frozen'; throw error;
          }
          if (order.status !== 'delivered') throw httpError(409, 'الكود يتأكد بعد الوصول فقط');
          const row = expireDeliveryCode(latestDeliveryCode(orderId));
          if (!row || row.status === 'expired' || row.status === 'superseded' || row.status === 'consumed') {
            const error = httpError(410, 'الكود انتهى أو اتبدل. اطلب من العميل يعرض كودًا جديدًا.'); error.code = 'delivery_code_expired'; throw error;
          }
          if (row.status === 'locked') {
            const error = httpError(423, 'الكود اتقفل ومراجعة الدعم مطلوبة.'); error.code = 'delivery_code_locked'; throw error;
          }
          if (row.status !== 'active') {
            const error = httpError(409, 'الكود متوقف مؤقتًا.'); error.code = 'delivery_code_frozen'; throw error;
          }
          const actual = Buffer.from(deliveryCodeHash(orderId, row.code_salt, submitted, row.hash_algo), 'hex');
          const expected = Buffer.from(row.code_hash, 'hex');
          const matches = actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
          if (!matches) {
            const attempts = row.attempts + 1;
            const locked = attempts >= row.max_attempts;
            run(`UPDATE delivery_confirmation_codes SET attempts=?, status=?, locked_at=?, updated_at=? WHERE id=? AND status='active'`,
              attempts, locked ? 'locked' : 'active', locked ? nowIso() : null, nowIso(), row.id);
            audit(user.id, 'order', orderId, locked ? 'delivery_code_locked' : 'delivery_code_rejected', { attempts, attemptsRemaining: Math.max(0, row.max_attempts - attempts) });
            if (locked) notify(order.customer_id, 'كود التأكيد اتقفل', 'اطلب مراجعة الدعم من الطلب لإتمام التسليم.', orderId);
            failure = { attemptsRemaining: Math.max(0, row.max_attempts - attempts), locked };
            return null;
          }
          const consumed = run(`UPDATE delivery_confirmation_codes SET status='consumed', consumed_at=?, updated_at=?
            WHERE id=? AND status='active' AND attempts<? AND expires_at>?`, nowIso(), nowIso(), row.id, row.max_attempts, nowIso());
          if (!consumed.changes) throw httpError(409, 'الكود لم يعد متاحًا');
          audit(user.id, 'order', orderId, 'delivery_code_verified', { attempts: row.attempts });
          return completeOrderWithDeliveryCode(order, user.id);
        });
        if (failure) {
          const error = httpError(failure.locked ? 423 : 422,
            failure.locked ? 'الكود اتقفل بعد 5 محاولات. مراجعة الدعم مطلوبة.' : `الكود غير صحيح. باقي ${failure.attemptsRemaining} محاولة.`);
          error.code = failure.locked ? 'delivery_code_locked' : 'delivery_code_invalid';
          error.attemptsRemaining = failure.attemptsRemaining;
          error.deliveryConfirmation = { required: true, status: failure.locked ? 'locked' : 'active', attemptsRemaining: failure.attemptsRemaining, locked: failure.locked, supportReview: failure.locked };
          throw error;
        }
        return sendJson(res, 200, { order: orderView(updated, user) });
      }

      if (method === 'POST' && action === 'cancel') {
        requireRole(user, SWITCHABLE_ROLES);
        const order = getOrder(orderId);
        if (user.role !== 'admin' && order.customer_id !== user.id && order.captain_id !== user.id) throw httpError(403, 'لا يمكنك إلغاء هذا الطلب');
        if (['completed', 'cancelled', 'purchased_or_received', 'en_route_customer', 'delivered'].includes(order.status)) {
          throw httpError(409, 'لا يمكن الإلغاء في هذه المرحلة؛ افتح نزاعًا عند الحاجة');
        }
        const updated = tx(() => {
          run("UPDATE orders SET status='cancelled', cancelled_by=?, updated_at=? WHERE id=?", user.id, nowIso(), orderId);
          run("UPDATE offers SET status='rejected', updated_at=? WHERE order_id=? AND status='pending'", nowIso(), orderId);
          freezeDeliveryCode(orderId, user.id, 'order_cancelled');
          audit(user.id, 'order', orderId, 'cancelled', { reason: body.reason || null });
          return getOrder(orderId);
        });
        return sendJson(res, 200, { order: orderView(updated, user) });
      }

      if (method === 'POST' && action === 'dispute') {
        requireRole(user, ['customer', 'captain']);
        const order = getOrder(orderId);
        if (order.customer_id !== user.id && order.captain_id !== user.id) throw httpError(403, 'لست طرفًا في هذا الطلب');
        rateLimit(req, 'complaint', `${user.id}:${orderId}`);
        if (['completed','cancelled','disputed'].includes(order.status)) throw httpError(409, 'لا يمكن فتح نزاع على طلب منتهي أو متنازع عليه بالفعل');
        run('UPDATE orders SET pre_dispute_status=? WHERE id=?', order.status, orderId);
        const updated = tx(() => {
          const moved = setOrderStatus(order, 'disputed', user.id, { reason: body.reason || null });
          freezeDeliveryCode(orderId, user.id, 'order_disputed');
          return moved;
        });
        const disputeComplaintId = id('cmp');
        run('INSERT INTO complaints(id,order_id,reporter_id,against_id,category,details,status,sla_due_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)', disputeComplaintId, orderId, user.id,
          user.id === order.customer_id ? order.captain_id : order.customer_id,
          String(body.category || 'dispute'), String(body.reason || 'نزاع على الطلب'), 'open', new Date(Date.now()+domain.COMPLAINT_SLA_HOURS*3600000).toISOString(), nowIso(), nowIso());
        createTrustIncidentFromComplaint(one('SELECT * FROM complaints WHERE id=?', disputeComplaintId));
        return sendJson(res, 200, { order: orderView(updated, user) });
      }

      if (method === 'POST' && action === 'rating') {
        requireRole(user, ['customer', 'captain']);
        const order = getOrder(orderId);
        if (order.status !== 'completed') throw httpError(409, 'التقييم بعد اكتمال الطلب فقط');
        if (order.customer_id !== user.id && order.captain_id !== user.id) throw httpError(403, 'لست طرفًا في هذا الطلب');
        const stars = Number(body.stars);
        if (!Number.isInteger(stars) || stars < 1 || stars > 5) throw httpError(422, 'التقييم من 1 إلى 5 نجوم');
        const rateeId = user.id === order.customer_id ? order.captain_id : order.customer_id;
        try {
          run('INSERT INTO ratings VALUES(?,?,?,?,?,?,?,?)', id('rat'), orderId, user.id, rateeId, stars,
            JSON.stringify(Array.isArray(body.tags) ? body.tags.slice(0, 8) : []), body.comment || null, nowIso());
        } catch { throw httpError(409, 'قيّمت هذا الطلب بالفعل'); }
        audit(user.id, 'rating', orderId, 'created', { rateeId, stars });
        return sendJson(res, 201, { ok: true });
      }

      if (method === 'POST' && action === 'complaint') {
        requireRole(user, ['customer', 'captain']);
        const order = getOrder(orderId);
        if (order.customer_id !== user.id && order.captain_id !== user.id) throw httpError(403, 'لست طرفًا في هذا الطلب');
        rateLimit(req, 'complaint', `${user.id}:${orderId}`);
        const category = String(body.category || 'other').trim().toLowerCase();
        if (![...domain.TRUST_INCIDENT_TYPES, 'general','dispute','price','behavior','quality'].includes(category)) throw httpError(422, 'نوع المشكلة غير صحيح');
        const details = String(body.details || '').trim();
        if (details.length < 3 || details.length > 2000) throw httpError(422, 'احكي المشكلة باختصار');
        const complaintId = id('cmp');
        run('INSERT INTO complaints(id,order_id,reporter_id,against_id,category,details,status,sla_due_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)', complaintId, orderId, user.id,
          user.id === order.customer_id ? order.captain_id : order.customer_id,
          category, details, 'open', new Date(Date.now()+domain.COMPLAINT_SLA_HOURS*3600000).toISOString(), nowIso(), nowIso());
        const incident = createTrustIncidentFromComplaint(one('SELECT * FROM complaints WHERE id=?', complaintId));
        audit(user.id, 'complaint', complaintId, 'created', { orderId, category, trustIncidentId: incident?.id || null });
        return sendJson(res, 201, { complaintId, trustIncidentId: incident?.id || null, message: 'وصلت الشكوى للإدارة. لا تؤثر في الثقة إلا إذا ثبتت بعد المراجعة.' });
      }
    }

    if (method === 'GET' && pathname === '/api/captain/points') {
      requireRole(user, ['captain']);
      tx(() => expirePointPurchases());
      return sendJson(res, 200, {
        points: pointState(user.id),
        purchases: all('SELECT * FROM point_purchases WHERE captain_id=? ORDER BY created_at DESC', user.id).map(purchaseView),
        ledger: all('SELECT * FROM ledger WHERE user_id=? ORDER BY created_at DESC LIMIT 100', user.id),
      });
    }
    if (method === 'POST' && pathname === '/api/captain/points/purchase') {
      requireRole(user, ['captain']);
      rateLimit(req, 'point-purchase', user.id);
      const points = Number(body.points || 1);
      if (!Number.isInteger(points) || points < 1 || points > 100) throw httpError(422, 'عدد النقاط من 1 إلى 100');
      const amount = points * domain.EXTRA_NEGOTIATION_PRICE;
      const idempotencyKey = String(req.headers['idempotency-key'] || body.idempotencyKey || '').trim();
      if (!/^[A-Za-z0-9._:-]{8,160}$/.test(idempotencyKey)) {
        throw httpError(422, 'مفتاح عدم التكرار مطلوب لشراء النقاط', 'idempotency_key_required');
      }
      const paymentReference = cleanPurchaseReference(body.paymentReference || body.transferReference);
      if (paymentReference && !validPurchaseReference(paymentReference)) {
        throw httpError(422, 'مرجع التحويل غير صحيح', 'transfer_reference_invalid');
      }
      const existing = one('SELECT * FROM point_purchases WHERE idempotency_key=?', idempotencyKey);
      if (existing) {
        if (existing.captain_id !== user.id || existing.points !== points
          || (paymentReference && cleanPurchaseReference(existing.payment_reference) !== paymentReference)) {
          throw httpError(409, 'مفتاح عدم التكرار مستخدم لطلب مختلف', 'idempotency_key_conflict');
        }
        tx(() => expirePointPurchases(existing.id));
        return sendJson(res, 200, { purchase: purchaseView(one('SELECT * FROM point_purchases WHERE id=?', existing.id)), duplicatePrevented: true, message: 'طلب الشراء مسجل بالفعل.' });
      }
      const purchaseId = id('pay');
      const payment = providerAdapters.status.payment;
      const providerStatus = payment.configured ? 'pending_provider' : 'pending_manual_review';
      const stamp = nowIso();
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      tx(() => {
        run(`INSERT INTO point_purchases
          (id,captain_id,points,amount,status,payment_reference,provider,provider_status,currency,idempotency_key,expires_at,created_at,updated_at)
          VALUES(?,?,?,?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?)`,
          purchaseId, user.id, points, amount, paymentReference || null,
          payment.provider, providerStatus, payment.currency, idempotencyKey, expiresAt, stamp, stamp);
        audit(user.id, 'point_purchase', purchaseId, 'created_pending_payment', { points, amount, provider: payment.provider, providerStatus, expiresAt });
      });
      return sendJson(res, 201, { purchase: purchaseView(one('SELECT * FROM point_purchases WHERE id=?', purchaseId)),
        message: payment.configured ? 'تم إنشاء طلب الشراء بانتظار تأكيد بوابة الدفع.'
          : 'تم تسجيل طلب شراء النقاط. ستُضاف النقاط بعد تأكيد الدفع أو مراجعة الإدارة.' });
    }

    if (method === 'GET' && pathname === '/api/rankings/captains') {
      const captains = all("SELECT * FROM users WHERE status='active' AND (role='captain' OR (multi_role_enabled=1 AND (granted_roles LIKE '%\"captain\"%' AND (CASE WHEN granted_role_expiries IS NULL OR NOT json_valid(granted_role_expiries) THEN 1 WHEN json_extract(granted_role_expiries,'$.captain') IS NULL THEN 1 WHEN json_extract(granted_role_expiries,'$.captain') > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1)))")
        .map((row) => publicUser(row, { roleOverride: 'captain' }))
        .map(({ gender, needsGender, orderSuspension, verificationNote, verificationDocumentReference, verificationReviewedAt, phoneVerified, phoneVerificationStatus, phoneVerifiedAt, consent, captainDocumentUploadsEnabled, email, phone, referralCode, feeExemptOrders, fareCreditBalance, baseRole, activeRole, multiRoleEnabled, grantedRoles, grantedRoleExpiries, ...c }) => c).filter((c) => c.rankingEligible).sort((a, b) => b.rankingScore - a.rankingScore).slice(0, 100);
      return sendJson(res, 200, { captains, minimumCompletedOrders: domain.RANKING_MIN_COMPLETED, minimumEffectiveCompletedOrders: domain.RANKING_MIN_COMPLETED }, { 'Cache-Control': 'private, max-age=30, stale-while-revalidate=120' });
    }
    if (method === 'GET' && pathname === '/api/rankings/customers') {
      const customers = all("SELECT * FROM users WHERE role='customer' AND status='active'").map((row) => publicUser(row, { roleOverride: 'customer' })).map(({ gender, needsGender, orderSuspension, verificationNote, verificationDocumentReference, verificationReviewedAt, phoneVerified, phoneVerificationStatus, phoneVerifiedAt, consent, captainDocumentUploadsEnabled, email, phone, referralCode, feeExemptOrders, fareCreditBalance, baseRole, activeRole, multiRoleEnabled, grantedRoles, grantedRoleExpiries, ...c }) => c)
        .filter((c) => c.stats.customerCompletedOrders >= domain.TRUST_NEW_COMPLETED && c.trust.score !== null).sort((a, b) => b.rankingScore - a.rankingScore).slice(0, 100);
      return sendJson(res, 200, { customers });
    }
    if (method === 'GET' && pathname === '/api/places/search') {
      requireRole(user, SWITCHABLE_ROLES);
      rateLimit(req, 'places', user.id);
      const q = String(url.searchParams.get('q') || '').trim();
      if (q.length < 2 || q.length > 120) throw httpError(422, 'اكتب اسم المكان');
      const biasLat = url.searchParams.get('lat'); const biasLng = url.searchParams.get('lng');
      const bias = domain.validatePin({ biasLat, biasLng, biasPinConfirmed: true }, 'bias', 'موقع البحث', []);
      const cacheKey = `search:${q.toLocaleLowerCase('ar-EG')}:${bias.lat === null ? 'eg' : `${bias.lat.toFixed(2)},${bias.lng.toFixed(2)}`}`;
      const cachedSearch = nominatimCacheGet(cacheKey);
      if (cachedSearch) return sendJson(res, 200, { ...withSearchDistances(cachedSearch, bias), cached: true });
      if (!claimNominatimGate()) return sendJson(res, 200, { places: [], fallback: 'manual', fallbackReason: 'rate_limited', attribution: '© OpenStreetMap contributors' });
      const params = new URLSearchParams({ format: 'jsonv2', limit: '6', 'accept-language': 'ar', countrycodes: 'eg', q });
      if (bias.lat !== null) params.set('viewbox', `${bias.lng - 0.35},${bias.lat + 0.35},${bias.lng + 0.35},${bias.lat - 0.35}`);
      // Public OpenStreetMap fallback; no paid key and no invented places. Manual entry remains available.
      const response = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
        headers: { 'User-Agent': 'CaptainIngobia/0.1 (https://ingobia.pages.dev)' },
        signal: AbortSignal.timeout(6000),
      }).catch(() => null);
      if (!response || !response.ok) return sendJson(res, 200, { places: [], fallback: 'manual', fallbackReason: 'place_search_unavailable' });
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
      nominatimCacheSet(cacheKey, payload);
      return sendJson(res, 200, withSearchDistances(payload, bias));
    }

    if (method === 'GET' && pathname === '/api/places/reverse') {
      requireRole(user, SWITCHABLE_ROLES);
      rateLimit(req, 'places-reverse', user.id);
      const lat = Number(url.searchParams.get('lat')); const lng = Number(url.searchParams.get('lng'));
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) throw httpError(422, 'إحداثيات الموقع غير صحيحة');
      const cacheKey = reverseCacheKey(user.id, lat, lng);
      const cached = nominatimCacheGet(cacheKey);
      // The stored value holds no coordinates; echo this request's own.
      if (cached) return sendJson(res, 200, { address: cached.address || null, lat, lng,
        provider: cached.provider || 'OpenStreetMap', cached: true, attribution: '© OpenStreetMap contributors' });
      if (!claimNominatimGate()) {
        return sendJson(res, 200, { address: null, fallback: 'manual', fallbackReason: 'rate_limited', attribution: '© OpenStreetMap contributors' });
      }
      const params = new URLSearchParams({ format: 'jsonv2', lat: String(lat), lon: String(lng), 'accept-language': 'ar', zoom: '18' });
      const response = await fetch(`https://nominatim.openstreetmap.org/reverse?${params}`, {
        headers: { 'User-Agent': 'CaptainIngobia/0.1 (https://ingobia.pages.dev)' },
        signal: AbortSignal.timeout(6000),
      }).catch(() => null);
      if (!response || !response.ok) return sendJson(res, 200, { address: null, fallback: 'manual', fallbackReason: 'reverse_unavailable', attribution: '© OpenStreetMap contributors' });
      const data = await response.json().catch(() => ({}));
      const payload = { address: data.display_name || null, lat, lng, provider: 'OpenStreetMap' };
      // Cache the address only: precise coordinates are never persisted.
      if (payload.address) nominatimCacheSet(cacheKey, { address: payload.address, provider: payload.provider });
      return sendJson(res, 200, { ...payload, attribution: '© OpenStreetMap contributors', fallback: payload.address ? null : 'manual' });
    }
    if (method === 'POST' && pathname === '/api/auth/refresh') {
      rateLimit(req, 'refresh');
      // CSRF: a cross-site cookie refresh is rejected even though SameSite=Lax
      // already withholds the cookie; the Origin guard above covers browsers
      // that send Origin, Sec-Fetch-Site covers the rest.
      if (String(req.headers['sec-fetch-site'] || '') === 'cross-site') {
        throw httpError(403, 'مصدر الطلب غير مسموح', 'origin_not_allowed');
      }
      // Browsers refresh from the HttpOnly cookie only; a body token from a
      // browser is ignored so page script can never present a stolen one.
      const presented = String((nativeTokenClient(req) ? body.refreshToken : null) || refreshCookieValue(req) || '');
      if (!presented) throw httpError(401, 'انتهت الجلسة، سجّل الدخول مرة أخرى', 'session_expired');
      const hash = sha256(presented);
      const session = one('SELECT * FROM sessions WHERE refresh_hash=?', hash);
      if (!session) {
        const reused = one('SELECT * FROM sessions WHERE prev_refresh_hash=?', hash);
        if (reused) {
          // Concurrent-refresh race: the winner rotated moments ago and the
          // shared cookie jar / Keystore already holds the new credential.
          if (Date.now() - Date.parse(reused.last_seen_at || reused.created_at) <= REFRESH_REUSE_GRACE_MS) {
            throw httpError(409, 'جاري تحديث الجلسة، حاول مرة أخرى', 'session_rotation_conflict');
          }
          // Theft signal: revoke only this device session, never every
          // session the account holds on other devices.
          run('DELETE FROM sessions WHERE token_hash=?', reused.token_hash);
          audit(reused.user_id, 'user', reused.user_id, 'refresh_reuse_detected', { session: reused.token_hash.slice(0, 16) });
        }
        throw httpError(401, 'انتهت الجلسة، سجّل الدخول مرة أخرى', 'session_revoked');
      }
      if (Date.parse(session.refresh_expires_at || session.created_at) <= Date.now()
        || Date.parse(session.created_at) + SESSION_ABSOLUTE_MS <= Date.now()
        || Date.now() - Date.parse(session.last_seen_at || session.created_at) > SESSION_IDLE_MS) {
        run('DELETE FROM sessions WHERE token_hash=?', session.token_hash);
        throw httpError(401, 'انتهت الجلسة، سجّل الدخول مرة أخرى', 'session_expired');
      }
      let account = one('SELECT * FROM users WHERE id=?', session.user_id);
      if (account?.status === 'suspended' && account.ban_until && Date.parse(account.ban_until) <= Date.now() && !account.closed_at) {
        run("UPDATE users SET status='active', ban_until=NULL, ban_reason=NULL WHERE id=?", account.id);
        account = one('SELECT * FROM users WHERE id=?', session.user_id);
      }
      if (!account || account.status !== 'active' || account.deleted_at || account.closed_at) {
        run('DELETE FROM sessions WHERE token_hash=?', session.token_hash);
        throw httpError(403, 'الحساب موقوف أو مغلق', 'account_banned');
      }
      account = pruneExpiredRoleGrants(account);
      const authed = withEffectiveRole(account, session.active_role);
      const issued = tx(() => rotateSession(authed, req, session));
      res.setHeader('Set-Cookie', [sessionCookie(req, issued.token), refreshCookie(req, issued.refreshToken)]);
      return sendJson(res, 200, authPayload(req, publicUser(authed), issued.token, issued.refreshToken, authed.role === 'captain' ? pointState(authed.id) : null));
    }
    if (pathname === '/api/me/sessions' && method === 'GET') {
      requireRole(user, SWITCHABLE_ROLES);
      const currentHash = sha256(sessionToken(req) || '');
      return sendJson(res, 200, { sessions: all('SELECT * FROM sessions WHERE user_id=? ORDER BY last_seen_at DESC', user.id).map((s) => ({
        id: s.token_hash.slice(0, 16), deviceLabel: s.device_label || 'جهاز', activeRole: s.active_role,
        createdAt: s.created_at, lastSeenAt: s.last_seen_at, expiresAt: s.expires_at,
        refreshExpiresAt: s.refresh_expires_at, current: s.token_hash === currentHash })) });
    }
    if (pathname === '/api/me/sessions/revoke-others' && method === 'POST') {
      requireRole(user, SWITCHABLE_ROLES);
      const currentHash = sha256(sessionToken(req) || '');
      const changed = run('DELETE FROM sessions WHERE user_id=? AND token_hash<>?', user.id, currentHash);
      audit(user.id, 'user', user.id, 'sessions_revoked_others', { count: changed.changes });
      return sendJson(res, 200, { ok: true, revoked: changed.changes });
    }
    const ownSession = pathname.match(/^\/api\/me\/sessions\/([a-f0-9]{16})$/);
    if (ownSession && method === 'DELETE') {
      requireRole(user, SWITCHABLE_ROLES);
      const target = all('SELECT * FROM sessions WHERE user_id=?', user.id).find((s) => s.token_hash.startsWith(ownSession[1]));
      if (!target) throw httpError(404, 'الجلسة غير موجودة');
      run('DELETE FROM sessions WHERE token_hash=?', target.token_hash);
      audit(user.id, 'user', user.id, 'session_revoked', { session: ownSession[1] });
      return sendJson(res, 200, { ok: true });
    }
    // ---- Support chat ----
    if (method === 'POST' && pathname === '/api/support/appeal') {
      rateLimit(req, 'support-chat', String(body.identifier || '').slice(0, 80));
      const identifier = String(body.identifier || '').trim();
      const text = supportText(body.body || body.message, { min: 5 });
      if (!identifier) throw httpError(422, 'اكتب بريدك أو رقمك وسبب الاعتراض');
      const target = one('SELECT * FROM users WHERE email=? OR phone=?', identifier.toLowerCase(), identifier.replace(/[\s-]/g, ''));
      if (target && ['suspended','closed'].includes(target.status)) {
        const threadId = id('sup'); const stamp = nowIso();
        tx(() => {
          run(`INSERT INTO support_threads(id,user_id,subject,category,status,sla_due_at,last_message_at,staff_unread,created_at,updated_at)
            VALUES(?,?,'اعتراض على إيقاف الحساب','appeal','open',?,?,?,?,?)`, threadId, target.id,
            new Date(Date.now() + 24 * 3600 * 1000).toISOString(), stamp, 1, stamp, stamp);
          run('INSERT INTO support_messages VALUES(?,?,?,?,?,?,?)', id('msg'), threadId, target.id, baseRole(target), text, 0, stamp);
          audit(target.id, 'support_thread', threadId, 'ban_appeal_created', { banUntil: target.ban_until || null });
          for (const mgr of all("SELECT id FROM users WHERE status='active' AND (role IN ('admin','support') OR (multi_role_enabled=1 AND (granted_roles LIKE '%\"support\"%' AND (CASE WHEN granted_role_expiries IS NULL OR NOT json_valid(granted_role_expiries) THEN 1 WHEN json_extract(granted_role_expiries,'$.support') IS NULL THEN 1 WHEN json_extract(granted_role_expiries,'$.support') > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1))) LIMIT 50")) notify(mgr.id, 'محادثة دعم جديدة', SUPPORT_NOTIFY_BODY);
        });
      }
      return sendJson(res, 200, { ok: true, message: 'لو الحساب موقوف، الاعتراض وصل لفريق الدعم للمراجعة.' });
    }
    if (pathname === '/api/support/threads' && method === 'GET') {
      requireRole(user, SWITCHABLE_ROLES);
      const staff = PRIVILEGED_ROLES.includes(user.role) && hasCap(user, 'support.view');
      const { limit } = pageParams(url, { arity: null });
      // Stable snapshot keyset: the cursor carries the first page's
      // snapshot instant; later pages only see threads created/updated
      // at or before it, so a thread updated mid-pagination can neither
      // duplicate nor jump the queue (polling's first page surfaces it).
      // Legacy 3-part cursors are accepted with a fresh snapshot.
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
      // Ordinary support sees unassigned + own-assigned + own threads.
      // Three indexed branches (assigned / user / priority indexes)
      // instead of one OR that defeats every index; UNION de-duplicates.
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
      const rows = all(`SELECT page.*,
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
      return sendJson(res, 200, { threads: page.map((t) => supportThreadView(t, user)), pagination,
        nextCursor: pagination.nextCursor, hasMore: pagination.hasMore,
        cannedReplies: staff ? ['أهلًا بيك، بنراجع طلبك دلوقتي.', 'محتاجين توضيح أكتر عشان نقدر نساعدك.', 'تم حل المشكلة، لو احتجت حاجة تانية احنا موجودين.'] : [] });
    }
    if (pathname === '/api/support/threads' && method === 'POST') {
      requireRole(user, SWITCHABLE_ROLES);
      rateLimit(req, 'support-chat', user.id);
      const subject = String(body.subject || '').trim();
      if (subject.length > SUPPORT_SUBJECT_MAX) throw httpError(422, `العنوان أطول من الحد المسموح (${SUPPORT_SUBJECT_MAX} حرف)`, 'support_subject_too_long');
      const text = supportText(body.body || body.message, { min: 2 });
      if (subject.length < 3) throw httpError(422, 'اكتب عنوانًا ورسالتك لخدمة العملاء');
      let ownerId = user.id; let proactive = false;
      if (body.userId && body.userId !== user.id) {
        requireCap(user, 'support.contact');
        if (!one('SELECT id FROM users WHERE id=?', body.userId)) throw httpError(404, 'المستخدم غير موجود');
        ownerId = body.userId; proactive = true;
      }
      const orderId = body.orderId || null;
      if (orderId) { const o = getOrder(orderId); if (![o.customer_id, o.captain_id].includes(ownerId)) throw httpError(403, 'الطلب ده مش مرتبط بصاحب المحادثة'); }
      const threadId = id('sup'); const stamp = nowIso();
      tx(() => {
        run(`INSERT INTO support_threads(id,user_id,order_id,subject,category,status,assigned_to,sla_due_at,last_message_at,user_unread,staff_unread,created_at,updated_at)
          VALUES(?,?,?,?,?,'open',?,?,?,?,?,?,?)`, threadId, ownerId, orderId, subject, String(body.category || 'general').slice(0, 40),
          proactive ? user.id : null, new Date(Date.now() + 24 * 3600 * 1000).toISOString(), stamp, proactive ? 1 : 0, proactive ? 0 : 1, stamp, stamp);
        if (proactive) notify(ownerId, 'رسالة من خدمة العملاء', SUPPORT_NOTIFY_BODY);
        run('INSERT INTO support_messages VALUES(?,?,?,?,?,?,?)', id('msg'), threadId, user.id, user.role, text, 0, stamp);
        audit(user.id, 'support_thread', threadId, 'created', { orderId });
        if (!proactive) for (const staff of all("SELECT id FROM users WHERE status='active' AND (role IN ('admin','support','developer') OR (multi_role_enabled=1 AND ((granted_roles LIKE '%\"support\"%' AND (CASE WHEN granted_role_expiries IS NULL OR NOT json_valid(granted_role_expiries) THEN 1 WHEN json_extract(granted_role_expiries,'$.support') IS NULL THEN 1 WHEN json_extract(granted_role_expiries,'$.support') > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1) OR (granted_roles LIKE '%\"admin\"%' AND (CASE WHEN granted_role_expiries IS NULL OR NOT json_valid(granted_role_expiries) THEN 1 WHEN json_extract(granted_role_expiries,'$.admin') IS NULL THEN 1 WHEN json_extract(granted_role_expiries,'$.admin') > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1) OR (granted_roles LIKE '%\"developer\"%' AND (CASE WHEN granted_role_expiries IS NULL OR NOT json_valid(granted_role_expiries) THEN 1 WHEN json_extract(granted_role_expiries,'$.developer') IS NULL THEN 1 WHEN json_extract(granted_role_expiries,'$.developer') > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1)))) LIMIT 50")) {
          if (staff.id !== user.id) notify(staff.id, 'محادثة دعم جديدة', SUPPORT_NOTIFY_BODY);
        }
      });
      return sendJson(res, 201, { thread: supportThreadView(one('SELECT * FROM support_threads WHERE id=?', threadId), user) });
    }
    const supportThreadMatch = pathname.match(/^\/api\/support\/threads\/([^/]+)(?:\/(messages|claim|transfer|status|read))?$/);
    if (supportThreadMatch) {
      requireRole(user, SWITCHABLE_ROLES);
      const [, threadId, action] = supportThreadMatch;
      const thread = one('SELECT * FROM support_threads WHERE id=?', threadId);
      if (!thread) throw httpError(404, 'المحادثة غير موجودة');
      const staff = PRIVILEGED_ROLES.includes(user.role) && hasCap(user, 'support.view');
      if (!supportCanAccess(user, thread, staff)) throw httpError(403, 'المحادثة دي مش متاحة لحسابك', 'support_thread_forbidden');
      if (!action && method === 'GET') {
        // Light polling: ?after=<cursor> returns only messages newer than
        // the client's last one. Without it, the latest page (default 100)
        // is returned oldest-first; ?before=<cursor> pages further back.
        const msgLimit = pageParams(url, { limitParam: 'messagesLimit', defaultLimit: 100 }).limit;
        const after = decodeCursor(url.searchParams.get('after'), 2);
        const before = decodeCursor(url.searchParams.get('before'), 2);
        // Reading internal notes needs support.notes AND not being the
        // thread owner: support.view alone (or owning the thread while
        // holding a privileged role) never exposes them.
        const canViewInternalNotes = staff && thread.user_id !== user.id && hasCap(user, 'support.notes');
        const visibleSql = canViewInternalNotes ? '' : ' AND is_internal=0';
        let rows; let hasOlder = false; let hasNewer = false;
        if (after) {
          rows = all(`SELECT * FROM support_messages WHERE thread_id=?${visibleSql}
            AND (created_at>? OR (created_at=? AND id>?)) ORDER BY created_at ASC, id ASC LIMIT ?`,
            threadId, after[0], after[0], after[1], msgLimit + 1);
          hasOlder = false;
          hasNewer = rows.length > msgLimit;
          if (hasNewer) rows = rows.slice(0, msgLimit);
        } else {
          const beforeSql = before ? ' AND (created_at<? OR (created_at=? AND id<?))' : '';
          const beforeParams = before ? [before[0], before[0], before[1]] : [];
          rows = all(`SELECT * FROM support_messages WHERE thread_id=?${visibleSql}${beforeSql}
            ORDER BY created_at DESC, id DESC LIMIT ?`, threadId, ...beforeParams, msgLimit + 1);
          hasOlder = rows.length > msgLimit;
          rows = rows.slice(0, msgLimit).reverse();
        }
        const messages = rows.map((m) => ({ id: m.id, mine: m.sender_id === user.id, senderRole: m.sender_role, body: m.body, internal: Boolean(m.is_internal), createdAt: m.created_at }));
        const order = thread.order_id ? one('SELECT * FROM orders WHERE id=?', thread.order_id) : null;
        return sendJson(res, 200, { thread: supportThreadView(thread, user), messages,
          messagesPagination: { limit: msgLimit, hasOlder, hasNewer, canViewInternalNotes,
            olderCursor: hasOlder && rows.length ? encodeCursor([rows[0].created_at, rows[0].id]) : null,
            latestCursor: rows.length ? encodeCursor([rows[rows.length - 1].created_at, rows[rows.length - 1].id]) : (url.searchParams.get('after') || null) },
          order: order ? (staff && thread.user_id !== user.id ? supportOrderView(order) : orderView(order, user)) : null,
          cannedReplies: staff && thread.user_id !== user.id ? ['أهلًا بيك، بنراجع طلبك دلوقتي.', 'محتاجين توضيح أكتر عشان نقدر نساعدك.', 'تم حل المشكلة، لو احتجت حاجة تانية احنا موجودين.'] : [] });
      }
      if (action === 'messages' && method === 'POST') {
        rateLimit(req, 'support-chat', user.id);
        const text = supportText(body.body || body.message);
        const internal = Boolean(body.internal);
        const asStaff = staff && thread.user_id !== user.id;
        if (internal && !(asStaff && hasCap(user, 'support.notes'))) throw httpError(403, 'الملاحظات الداخلية لفريق الدعم فقط');
        // Closed: public replies never silently reopen; staff must reopen
        // explicitly via status. Internal notes stay allowed after close
        // for the audit trail and never reopen or notify the owner.
        if (!internal && thread.status === 'closed') throw httpError(409, 'المحادثة مغلقة، افتح محادثة جديدة أو اطلب إعادة فتحها', 'support_thread_closed');
        if (asStaff && !internal) requireCap(user, 'support.reply');
        const stamp = nowIso();
        tx(() => {
          // Re-check assignment/status inside the transaction: a concurrent
          // transfer/close after the pre-check must not let this message,
          // its audit row, or any notification land.
          const fresh = one('SELECT * FROM support_threads WHERE id=?', threadId);
          if (!fresh || !supportCanAccess(user, fresh, staff))
            throw httpError(403, 'المحادثة دي مش متاحة لحسابك', 'support_thread_forbidden');
          if (!internal && fresh.status === 'closed')
            throw httpError(409, 'المحادثة مغلقة، افتح محادثة جديدة أو اطلب إعادة فتحها', 'support_thread_closed');
          const barrier = asStaff && user.role === 'support' ? ' AND (assigned_to IS NULL OR assigned_to=?)' : '';
          const barrierParams = barrier ? [user.id] : [];
          let updated;
          if (asStaff && !internal) {
            updated = run(`UPDATE support_threads SET status='pending',
              first_response_at=COALESCE(first_response_at,?), assigned_to=COALESCE(assigned_to,?),
              user_unread=user_unread+1, last_message_at=?, updated_at=? WHERE id=?${barrier} AND status<>'closed'`, stamp, user.id, stamp, stamp, threadId, ...barrierParams);
          } else if (!asStaff) {
            updated = run(`UPDATE support_threads SET status='open', staff_unread=staff_unread+1, last_message_at=?, updated_at=? WHERE id=? AND user_id=? AND status<>'closed'`, stamp, stamp, threadId, user.id);
          } else {
            updated = run(`UPDATE support_threads SET updated_at=? WHERE id=?${barrier}`, stamp, threadId, ...barrierParams);
          }
          if (!updated.changes) throw httpError(409, 'المحادثة اتغيرت، حدّث الصفحة وحاول تاني', 'support_thread_changed');
          run('INSERT INTO support_messages VALUES(?,?,?,?,?,?,?)', id('msg'), threadId, user.id, user.role, text, internal ? 1 : 0, stamp);
          if (asStaff && !internal) {
            if (fresh.user_id !== user.id) notify(fresh.user_id, 'رد من خدمة العملاء', SUPPORT_NOTIFY_BODY);
          } else if (!asStaff) {
            if (fresh.assigned_to && fresh.assigned_to !== user.id) notify(fresh.assigned_to, 'رسالة دعم جديدة', SUPPORT_NOTIFY_BODY);
          }
          audit(user.id, 'support_thread', threadId, internal ? 'internal_note' : 'message', {});
        });
        return sendJson(res, 201, { ok: true, thread: supportThreadView(one('SELECT * FROM support_threads WHERE id=?', threadId), user) });
      }
      if (action === 'read' && method === 'POST') {
        if (thread.user_id === user.id) run('UPDATE support_threads SET user_unread=0 WHERE id=?', threadId);
        else if (staff) run('UPDATE support_threads SET staff_unread=0 WHERE id=?', threadId);
        return sendJson(res, 200, { ok: true });
      }
      if (['claim','transfer','status'].includes(action) && method === 'POST') {
        if (!staff) throw httpError(403, 'الإجراء ده لفريق الدعم');
        if (action === 'claim') {
          requireCap(user, 'support.assign');
          const claimed = user.role === 'support'
            ? run("UPDATE support_threads SET assigned_to=?, assigned_at=?, status=CASE WHEN status='closed' THEN 'open' ELSE status END, updated_at=? WHERE id=? AND (assigned_to IS NULL OR assigned_to=?)", user.id, nowIso(), nowIso(), threadId, user.id)
            : run("UPDATE support_threads SET assigned_to=?, assigned_at=?, status=CASE WHEN status='closed' THEN 'open' ELSE status END, updated_at=? WHERE id=?", user.id, nowIso(), nowIso(), threadId);
          if (!claimed.changes) throw httpError(409, 'المحادثة اتسندت لزميل تاني', 'support_thread_assigned');
        } else if (action === 'transfer') {
          requireCap(user, 'support.assign');
          const assignee = one('SELECT * FROM users WHERE id=? AND status=\'active\'', String(body.assigneeId || ''));
          if (!assignee || !(PRIVILEGED_ROLES.includes(baseRole(assignee)) || grantedRoles(assignee).some((r) => PRIVILEGED_ROLES.includes(r)))) throw httpError(422, 'اختر عضو فريق صحيح');
          tx(() => {
            const fresh = one('SELECT * FROM support_threads WHERE id=?', threadId);
            if (!fresh || !supportCanAccess(user, fresh, staff))
              throw httpError(403, 'المحادثة دي مش متاحة لحسابك', 'support_thread_forbidden');
            const barrier = user.role === 'support' ? ' AND (assigned_to IS NULL OR assigned_to=?)' : '';
            const updated = run(`UPDATE support_threads SET assigned_to=?, assigned_at=?, updated_at=? WHERE id=?${barrier}`,
              assignee.id, nowIso(), nowIso(), threadId, ...(barrier ? [user.id] : []));
            if (!updated.changes) throw httpError(409, 'المحادثة اتسندت لزميل تاني', 'support_thread_assigned');
            notify(assignee.id, 'اتحولت ليك محادثة دعم', SUPPORT_NOTIFY_BODY);
            audit(user.id, 'support_thread', threadId, action, { status: null, assigneeId: assignee.id });
          });
          return sendJson(res, 200, { ok: true, thread: supportThreadView(one('SELECT * FROM support_threads WHERE id=?', threadId), user) });
        } else {
          requireCap(user, 'support.manage');
          const status = String(body.status || '');
          if (!['open','pending','closed'].includes(status)) throw httpError(422, 'حالة المحادثة غير صحيحة');
          tx(() => {
            const fresh = one('SELECT * FROM support_threads WHERE id=?', threadId);
            if (!fresh || !supportCanAccess(user, fresh, staff))
              throw httpError(403, 'المحادثة دي مش متاحة لحسابك', 'support_thread_forbidden');
            const barrier = user.role === 'support' ? ' AND (assigned_to IS NULL OR assigned_to=?)' : '';
            const updated = run(`UPDATE support_threads SET status=?, closed_at=?, updated_at=? WHERE id=?${barrier}`,
              status, status === 'closed' ? nowIso() : null, nowIso(), threadId, ...(barrier ? [user.id] : []));
            if (!updated.changes) throw httpError(409, 'المحادثة اتسندت لزميل تاني', 'support_thread_assigned');
            if (fresh.user_id !== user.id) notify(fresh.user_id, status === 'closed' ? 'اتقفلت محادثة الدعم' : 'اتفتحت محادثة الدعم تاني', SUPPORT_NOTIFY_BODY);
            audit(user.id, 'support_thread', threadId, action, { status, assigneeId: null });
          });
          return sendJson(res, 200, { ok: true, thread: supportThreadView(one('SELECT * FROM support_threads WHERE id=?', threadId), user) });
        }
        audit(user.id, 'support_thread', threadId, action, { status: body.status || null, assigneeId: body.assigneeId || null });
        return sendJson(res, 200, { ok: true, thread: supportThreadView(one('SELECT * FROM support_threads WHERE id=?', threadId), user) });
      }
    }
    // ---- Power: capabilities / users / accounting / fees ----
    if (pathname.startsWith('/api/admin/power/')) {
      requireRole(user, PRIVILEGED_ROLES);
      rateLimit(req, 'admin', user.id);
      if (method === 'GET' && pathname === '/api/admin/power/overview') {
        requireCap(user, 'dashboard.view');
        // Section-scoped loading: ?section= returns only that admin
        // section's slice (queries for other sections never run).
        // No section = legacy full payload for compatibility.
        const section = url.searchParams.get('section');
        const POWER_SECTION_SLICES = {
          overview: ['support', 'audit'],
          users: ['users'], orders: ['users'], support: ['users', 'support'],
          capabilities: ['capabilities', 'grants', 'users'],
          accounting: ['users'], exemptions: ['users', 'feeExemptions'],
        };
        if (section && !POWER_SECTION_SLICES[section]) throw httpError(422, 'قسم الإدارة غير صحيح', 'invalid_admin_section');
        const want = (slice) => !section || POWER_SECTION_SLICES[section].includes(slice);
        const canUsers = want('users') && (hasCap(user, 'users.view') || hasCap(user, 'users.view_limited'));
        const powerUsersParams = pageParams(url, { limitParam: 'usersLimit', cursorParam: 'usersCursor' });
        const powerUsersPage = pageSlice(canUsers ? all(`SELECT * FROM users
          ${powerUsersParams.cursor ? 'WHERE (created_at<? OR (created_at=? AND id<?))' : ''}
          ORDER BY created_at DESC, id DESC LIMIT ?`,
          ...(powerUsersParams.cursor ? [powerUsersParams.cursor[0], powerUsersParams.cursor[0], powerUsersParams.cursor[1]] : []),
          powerUsersParams.limit + 1) : [], powerUsersParams.limit, (u) => [u.created_at, u.id]);
        const payload = { section: section || 'all', myCapabilities: capabilitiesFor(user) };
        if (want('capabilities')) payload.capabilities = CAPABILITY_CATALOG.map(([key, label, group]) => ({ key, label, group }));
        if (want('grants')) payload.grants = hasCap(user, 'capabilities.manage') || user.role === 'admin'
          ? all('SELECT * FROM capability_grants ORDER BY updated_at DESC LIMIT 500') : [];
        if (want('users')) {
          payload.users = canUsers ? powerUsersPage.page.map((u) => hasCap(user, 'users.view') ? publicUser(u) : supportUserView(u)) : [];
          payload.pagination = { users: canUsers ? powerUsersPage.pagination : null };
        }
        if (!section) {
          payload.accounting = hasCap(user, 'accounting.view') ? accountingSummary(url.searchParams.get('from'), url.searchParams.get('to'), url.searchParams.get('userId')) : null;
          payload.ledger = hasCap(user, 'accounting.view') ? all('SELECT * FROM ledger ORDER BY created_at DESC LIMIT 200') : [];
          payload.settings = hasCap(user, 'settings.view') ? all("SELECT * FROM system_settings WHERE key NOT LIKE 'reverse:%' AND key NOT LIKE 'search:%' AND key NOT IN ('nominatim:gate','nominatim:last_call') ORDER BY key") : [];
        }
        if (want('feeExemptions')) payload.feeExemptions = hasCap(user, 'fees.view') || hasCap(user, 'fees.exempt') ? all('SELECT * FROM fee_exemptions ORDER BY created_at DESC LIMIT 200') : [];
        if (want('support')) payload.support = { open: one("SELECT COUNT(*) c FROM support_threads WHERE status='open'").c, pending: one("SELECT COUNT(*) c FROM support_threads WHERE status='pending'").c, unassigned: one("SELECT COUNT(*) c FROM support_threads WHERE assigned_to IS NULL AND status<>'closed'").c };
        if (want('audit')) payload.audit = hasCap(user, 'audit.view') ? all('SELECT * FROM audit_log ORDER BY created_at DESC LIMIT 100') : [];
        return sendJson(res, 200, payload);
      }
      if (method === 'POST' && pathname === '/api/admin/power/capabilities') {
        requireCap(user, 'capabilities.manage');
        const subjectType = String(body.subjectType || ''); const subjectId = String(body.subjectId || '');
        const capability = String(body.capability || ''); const action = String(body.action || 'grant');
        const reason = cleanReason(body);
        if (!['role','user'].includes(subjectType) || !CAPABILITY_KEYS.includes(capability) || !['grant','revoke'].includes(action)) throw httpError(422, 'بيانات الصلاحية غير صحيحة');
        if (subjectType === 'role' && !PRIVILEGED_ROLES.includes(subjectId)) throw httpError(422, 'الدور غير صحيح');
        const subjectUser = subjectType === 'user' ? one('SELECT * FROM users WHERE id=?', subjectId) : null;
        if (subjectType === 'user' && !subjectUser) throw httpError(404, 'المستخدم غير موجود');
        if (action === 'grant' && capability.startsWith('coupons.') && ((subjectType === 'role' && subjectId === 'support')
          || (subjectUser && [baseRole(subjectUser), ...grantedRoles(subjectUser)].includes('support')
            && ![baseRole(subjectUser), ...grantedRoles(subjectUser)].some((role) => ['admin','developer'].includes(role))))) {
          throw httpError(403, 'الكوبونات للمطور والمدير فقط', 'coupon_support_forbidden');
        }
        if (user.role !== 'developer' && !hasCap(user, capability)) throw httpError(403, 'لا يمكنك منح صلاحية لا تملكها');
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
        tx(() => {
          if (action === 'grant') run(`INSERT INTO capability_grants(id,subject_type,subject_id,capability,granted_by,reason,expires_at,revoked_at,created_at,updated_at)
            VALUES(?,?,?,?,?,?,?,NULL,?,?) ON CONFLICT(subject_type,subject_id,capability)
            DO UPDATE SET granted_by=excluded.granted_by, reason=excluded.reason, expires_at=excluded.expires_at, revoked_at=NULL, created_at=excluded.created_at, updated_at=excluded.updated_at`,
            id('cap'), subjectType, subjectId, capability, user.id, reason, expiresAt, nowIso(), nowIso());
          else run('UPDATE capability_grants SET revoked_at=?, reason=?, updated_at=? WHERE subject_type=? AND subject_id=? AND capability=?', nowIso(), reason, nowIso(), subjectType, subjectId, capability);
          audit(user.id, 'capability', `${subjectType}:${subjectId}`, action, { capability, reason, expiresAt, grantedByRole: user.role, subjectType, subjectId });
          if (subjectType === 'user') notify(subjectId, 'تحديث صلاحيات حسابك', action === 'grant' ? 'اتضافت ليك صلاحية جديدة.' : 'اتسحبت منك صلاحية.');
        });
        return sendJson(res, 200, { ok: true, grants: all('SELECT * FROM capability_grants ORDER BY updated_at DESC LIMIT 500') });
      }
      const powerUser = pathname.match(/^\/api\/admin\/power\/users\/([^/]+)\/action$/);
      if (method === 'POST' && powerUser) {
        const target = one('SELECT * FROM users WHERE id=?', powerUser[1]);
        if (!target) throw httpError(404, 'المستخدم غير موجود');
        const action = String(body.action || ''); const reason = cleanReason(body);
        const capFor = { mode: 'users.mode', ban: 'users.ban', close: 'users.ban', reactivate: 'users.ban', revoke_sessions: 'users.sessions', force_profile: 'users.manage' }[action];
        if (!capFor) throw httpError(422, 'الإجراء غير صحيح');
        requireCap(user, capFor);
        if (['ban','close'].includes(action) && isSuperAccount(target) && target.id !== user.id) throw httpError(403, 'حساب المطور محمي من الحظر والإغلاق', 'super_account_protected');
        if (target.id === user.id && ['ban','close'].includes(action)) throw httpError(403, 'لا يمكنك حظر أو إغلاق حسابك بنفسك');
        tx(() => {
          if (action === 'mode') {
            const roles = [...new Set((Array.isArray(body.roles) ? body.roles : [body.activeRole || body.role]).filter((r) => SWITCHABLE_ROLES.includes(r)))];
            if (!roles.length) throw httpError(422, 'اختر وضع الحساب');
            if (roles.includes('developer') && user.role !== 'developer') throw httpError(403, 'منح وضع المطور للمطور فقط', 'developer_grant_forbidden');
            if (roles.includes('admin') && !['admin','developer'].includes(user.role)) throw httpError(403, 'منح وضع المدير للمدير والمطور فقط', 'admin_grant_forbidden');
            // Mode scope: nobody escalates their own account through the
            // power action, and only a developer may reshape an account that
            // already holds admin/developer modes (no demoting the owner
            // from a lesser privileged session).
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
            // A temporary role must never be promoted to the permanent base
            // role; expiry then falls back to the account's real base.
            const base = ['customer','captain','admin'].includes(roles[0]) && !temporaryRoles.includes(roles[0]) ? roles[0] : baseRole(target);
            run('UPDATE users SET role=?, multi_role_enabled=?, granted_roles=?, granted_role_expiries=?, active_role=?, verification_status=CASE WHEN ? THEN (CASE WHEN verification_status=\'not_required\' THEN \'pending\' ELSE verification_status END) ELSE verification_status END WHERE id=?',
              base, roles.length > 1 || PRIVILEGED_ROLES.includes(activeRole) || temporaryRoles.length ? 1 : 0, JSON.stringify(roles), expiryPlan, activeRole, roles.includes('captain') ? 1 : 0, target.id);
            if (roles.includes('captain')) run('INSERT OR IGNORE INTO point_wallets VALUES(?,0)', target.id);
            // Privilege reshape revokes the target's device sessions: live
            // tokens must never silently gain or keep a changed mode; the
            // next sign-in issues the new scope explicitly.
            run('DELETE FROM sessions WHERE user_id=?', target.id);
          } else if (action === 'ban') {
            const permanent = Boolean(body.permanent);
            const hours = Number(body.durationHours || 0);
            if (!permanent && !(hours > 0 && hours <= 24 * 365)) throw httpError(422, 'حدد مدة الحظر بالساعات أو اختر دائم');
            run("UPDATE users SET status='suspended', ban_until=?, ban_reason=?, suspension_reason=? WHERE id=?",
              permanent ? null : new Date(Date.now() + hours * 3600 * 1000).toISOString(), reason, reason, target.id);
            run('DELETE FROM sessions WHERE user_id=?', target.id);
          } else if (action === 'close') {
            run("UPDATE users SET status='closed', closed_at=?, ban_reason=? WHERE id=?", nowIso(), reason, target.id);
            run('DELETE FROM sessions WHERE user_id=?', target.id);
          } else if (action === 'reactivate') {
            run("UPDATE users SET status='active', ban_until=NULL, ban_reason=NULL, closed_at=NULL, suspension_reason=NULL WHERE id=?", target.id);
          } else if (action === 'revoke_sessions') {
            run('DELETE FROM sessions WHERE user_id=?', target.id);
          } else if (action === 'force_profile') {
            run('UPDATE users SET force_profile_completion=? WHERE id=?', body.enabled === false ? 0 : 1, target.id);
          }
          audit(user.id, 'user', target.id, `power_${action}`, { reason, roles: body.roles || null, activeRole: body.activeRole || null, roleExpiresAt: action === 'mode' ? roleGrantExpiries(one('SELECT granted_role_expiries FROM users WHERE id=?', target.id)) : null, durationHours: body.durationHours || null, permanent: Boolean(body.permanent) });
          if (target.id !== user.id) notify(target.id, 'تحديث على حسابك', { mode: 'اتغير وضع حسابك.', ban: 'اتوقف حسابك مؤقتًا. تواصل مع خدمة العملاء للمراجعة.', close: 'اتقفل حسابك. تواصل مع خدمة العملاء للمراجعة.', reactivate: 'رجع حسابك نشطًا.', revoke_sessions: 'اتقفلت جلسات حسابك على الأجهزة.', force_profile: 'محتاج تكمل بيانات حسابك.' }[action]);
        });
        return sendJson(res, 200, { ok: true, user: publicUser(one('SELECT * FROM users WHERE id=?', target.id)) });
      }
      if (method === 'POST' && pathname === '/api/admin/power/fee-exemptions') {
        requireCap(user, 'fees.exempt');
        if (user.role === 'support') throw httpError(403, 'إعفاءات الرسوم للمدير والمطور فقط؛ خدمة العملاء تخفض رسوم طلب محدد حتى 50% بملاحظة للمدير', 'support_fee_discount_limit');
        const kind = String(body.kind || 'orders'); const reason = cleanReason(body);
        if (!['orders','time','percent','fixed'].includes(kind)) throw httpError(422, 'نوع الإعفاء غير صحيح');
        const op = feeExemptionOperation(body, kind, reason);
        const orders = op.orders; const amount = op.amount;
        if ((op.amountInput !== null && !Number.isFinite(op.amountInput))
          || (op.ordersInput !== null && !Number.isFinite(op.ordersInput)))
          throw httpError(422, 'قيم الإعفاء غير صحيحة');
        if (kind === 'orders' && !(orders > 0 && orders <= 10000)) throw httpError(422, 'عدد طلبات الإعفاء غير صحيح');
        if (kind === 'percent' && !(amount > 0 && amount <= 100)) throw httpError(422, 'نسبة الإعفاء من 1 إلى 100');
        if (kind === 'fixed' && !(amount > 0)) throw httpError(422, 'مبلغ الإعفاء غير صحيح');
        const key = String(req.headers['idempotency-key'] || body.idempotencyKey || '').trim() || null;
        // Exact retry wins over target/expiry re-validation; a different
        // operation under the same key is a 409, never a false duplicate.
        if (key && assertFeeExemptionIdempotency(one('SELECT * FROM fee_exemptions WHERE idempotency_key=?', key), op))
          return sendJson(res, 200, { ok: true, exemption: one('SELECT * FROM fee_exemptions WHERE idempotency_key=?', key), duplicatePrevented: true });
        const target = one('SELECT * FROM users WHERE id=?', op.userId);
        if (!target) throw httpError(404, 'المستخدم غير موجود');
        if (kind === 'time' && !(op.expiresAt && Date.parse(op.expiresAt) > Date.now())) throw httpError(422, 'حدد تاريخ انتهاء الإعفاء');
        const exemptionId = id('feeex');
        // Recheck inside the immediate transaction: a concurrent grant with
        // the same key either matches exactly (duplicate, no second grant,
        // ledger, audit or notification) or conflicts with 409.
        const outcome = tx(() => {
          if (key) {
            const existing = one('SELECT * FROM fee_exemptions WHERE idempotency_key=?', key);
            if (assertFeeExemptionIdempotency(existing, op)) return { exemption: existing, duplicatePrevented: true };
          }
          run(`INSERT INTO fee_exemptions(id,user_id,kind,amount,orders_total,orders_remaining,starts_at,expires_at,status,reason,created_by,idempotency_key,created_at,updated_at)
            VALUES(?,?,?,?,?,?,?,?, 'active',?,?,?,?,?)`, exemptionId, target.id, kind, amount,
            orders, orders, op.startsAt, op.expiresAt, reason, user.id, key, nowIso(), nowIso());
          run('INSERT INTO ledger VALUES(?,?,?,?,?,?,?,?)', id('led'), target.id, null, 'fee_exemption_granted', 0, `fee_exemption:${exemptionId}`,
            JSON.stringify({ operation: 'fee_exemption_grant', idempotencyKey: key, userId: target.id, kind,
              amountInput: op.amountInput, ordersInput: op.ordersInput, amount, orders,
              startsAt: op.startsAt, expiresAt: op.expiresAt, reason }), nowIso());
          audit(user.id, 'fee_exemption', exemptionId, 'granted', { userId: target.id, kind, amount, orders, startsAt: op.startsAt, expiresAt: op.expiresAt, reason });
          notify(target.id, 'إعفاء من رسوم المنصة', kind === 'orders' ? `حصلت على إعفاء رسوم ${orders} طلب.` : 'حصلت على إعفاء من رسوم المنصة لفترة محددة.');
          return { exemption: one('SELECT * FROM fee_exemptions WHERE id=?', exemptionId), duplicatePrevented: false };
        });
        return sendJson(res, outcome.duplicatePrevented ? 200 : 201,
          { ok: true, exemption: outcome.exemption, ...(outcome.duplicatePrevented ? { duplicatePrevented: true } : {}) });
      }
      const feeExRevoke = pathname.match(/^\/api\/admin\/power\/fee-exemptions\/([^/]+)\/revoke$/);
      if (method === 'POST' && feeExRevoke) {
        requireCap(user, 'fees.exempt');
        const grant = one('SELECT * FROM fee_exemptions WHERE id=?', feeExRevoke[1]);
        if (!grant) throw httpError(404, 'الإعفاء غير موجود');
        const reason = cleanReason(body);
        tx(() => {
          const changed = run("UPDATE fee_exemptions SET status='revoked', revoked_by=?, revoked_at=?, updated_at=? WHERE id=? AND status='active'", user.id, nowIso(), nowIso(), grant.id);
          audit(user.id, 'fee_exemption', grant.id, 'revoked', { reason });
        });
        return sendJson(res, 200, { ok: true, exemption: one('SELECT * FROM fee_exemptions WHERE id=?', grant.id) });
      }
      const feeAdjust = pathname.match(/^\/api\/admin\/power\/orders\/([^/]+)\/fee-adjustment$/);
      if (method === 'POST' && feeAdjust) {
        requireCap(user, 'fees.adjust');
        const order = getOrder(feeAdjust[1]);
        const mode = String(body.mode || 'waive'); const reason = cleanReason(body);
        if (!['waive','reduce','refund','percent','fixed'].includes(mode)) throw httpError(422, 'نوع تعديل الرسوم غير صحيح');
        const currentFee = Number(order.platform_fee ?? domain.feeForFare(order.final_fare || order.proposed_fare, feeTiers()) ?? 0);
        const plan = feeCapPlan(order, currentFee);
        const percent = Math.min(100, Math.max(0, Number(body.percent || body.amount || 0)));
        let reduction = currentFee;
        if (mode === 'percent') reduction = domain.money((user.role === 'support' ? plan.originalFee : currentFee) * percent / 100);
        if (['reduce','fixed'].includes(mode)) reduction = domain.money(Math.min(currentFee, Math.max(0, Number(body.amount || 0))));
        const managerNote = String(body.managerNote || '').trim().slice(0, 500);
        if (user.role === 'support') {
          if (mode === 'percent' && percent > 50) throw httpError(403, 'خصم خدمة العملاء بحد أقصى 50% من رسوم المنصة الأصلية، والأكتر يحتاج مدير أو مطور', 'support_fee_discount_limit');
          if (managerNote.length < 3) throw httpError(422, 'ملاحظة للمدير إلزامية مع خصم خدمة العملاء', 'manager_note_required');
        }
        const key = String(req.headers['idempotency-key'] || body.idempotencyKey || '').trim();
        if (!key) throw httpError(422, 'مفتاح منع التكرار مطلوب', 'idempotency_key_required');
        const reference = `fee_adjustment:${key}`;
        const operation = { operation: 'fee_adjustment', mode,
          percent: mode === 'percent' ? percent : null,
          amount: ['reduce','fixed'].includes(mode) ? Number(body.amount || 0) : null,
          reason, managerNote: managerNote || null, by: user.id, orderId: order.id,
          type: mode === 'refund' ? 'fee_refund' : mode === 'waive' ? 'fee_waiver' : 'fee_reduction' };
        // Exact retry matches the landed operation (even when the fee is now
        // zero); the same key for a different operation is a 409 conflict.
        if (assertFeeAdjustmentIdempotency(one('SELECT * FROM ledger WHERE reference=?', reference), operation))
          return sendJson(res, 200, { ok: true, duplicatePrevented: true, order: orderView(getOrder(order.id), user) });
        if (!(reduction > 0)) throw httpError(422, 'قيمة تعديل الرسوم غير صحيحة');
        assertFeeReductionWithinCap(user, plan, currentFee, reduction);
        let duplicatePrevented = false;
        tx(() => {
          const floor = user.role === 'support' ? plan.supportFloor : 0;
          const changed = run(`UPDATE orders SET platform_fee=COALESCE(platform_fee,?)-?, updated_at=? WHERE id=?
            AND COALESCE(platform_fee,?)>=? AND COALESCE(platform_fee,?)-?>=?-0.001
            AND NOT EXISTS (SELECT 1 FROM ledger WHERE reference=?)`,
            currentFee, reduction, nowIso(), order.id, currentFee, reduction, currentFee, reduction, floor, reference);
          if (!changed.changes) {
            if (assertFeeAdjustmentIdempotency(one('SELECT * FROM ledger WHERE reference=?', reference), operation)) { duplicatePrevented = true; return; }
            if (user.role === 'support') throw httpError(403, 'خصم خدمة العملاء تراكميًا بحد أقصى 50% من رسوم المنصة الأصلية، والأكتر يحتاج مدير أو مطور', 'support_fee_discount_limit');
            throw httpError(409, 'رسوم الطلب اتغيرت، راجعها وحاول تاني', 'fee_adjustment_conflict');
          }
          run('INSERT INTO ledger VALUES(?,?,?,?,?,?,?,?)', id('led'), order.captain_id, order.id,
            operation.type, reduction, reference,
            JSON.stringify({ operation: operation.operation, mode, percent: operation.percent, amount: operation.amount, idempotencyKey: key, currentFee, originalFee: plan.originalFee, priorRelief: plan.priorRelief, cumulativeRelief: domain.money(plan.priorRelief + reduction), reduction, reason, managerNote: managerNote || null, by: user.id, byRole: user.role }), nowIso());
          audit(user.id, 'order', order.id, 'fee_adjustment', { mode, reduction, originalFee: plan.originalFee, priorRelief: plan.priorRelief, cumulativeRelief: domain.money(plan.priorRelief + reduction), reason, managerNote: managerNote || null });
          if (user.role === 'support') for (const mgr of all("SELECT id FROM users WHERE status='active' AND (role='admin' OR (multi_role_enabled=1 AND ((granted_roles LIKE '%\"admin\"%' AND (CASE WHEN granted_role_expiries IS NULL OR NOT json_valid(granted_role_expiries) THEN 1 WHEN json_extract(granted_role_expiries,'$.admin') IS NULL THEN 1 WHEN json_extract(granted_role_expiries,'$.admin') > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1) OR (granted_roles LIKE '%\"developer\"%' AND (CASE WHEN granted_role_expiries IS NULL OR NOT json_valid(granted_role_expiries) THEN 1 WHEN json_extract(granted_role_expiries,'$.developer') IS NULL THEN 1 WHEN json_extract(granted_role_expiries,'$.developer') > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1)))) LIMIT 50")) if (mgr.id !== user.id) notify(mgr.id, 'خصم رسوم من خدمة العملاء', `خصم ${reduction} جنيه على طلب. ملاحظة: ${managerNote}`, order.id);
          if (order.captain_id) notify(order.captain_id, 'تعديل رسوم طلب', `اتعدلت رسوم طلب بمقدار ${reduction} جنيه.`);
        });
        return sendJson(res, 200, { ok: true, duplicatePrevented, reduction: duplicatePrevented ? 0 : reduction, order: orderView(getOrder(order.id), user) });
      }
      const powerOrder = pathname.match(/^\/api\/admin\/power\/orders\/([^/]+)\/action$/);
      if (method === 'POST' && powerOrder) {
        requireCap(user, 'orders.manage');
        const order = getOrder(powerOrder[1]);
        const action = String(body.action || ''); const reason = cleanReason(body);
        if (!['cancel','reassign','escalate','refund_fee'].includes(action)) throw httpError(422, 'إجراء الطلب غير صحيح');
        if (action === 'escalate') requireCap(user, 'support.escalate');
        let duplicatePrevented = false;
        tx(() => {
          if (action === 'cancel') {
            if (['completed','cancelled'].includes(order.status)) throw httpError(409, 'لا يمكن إلغاء طلب مكتمل أو ملغي');
            run("UPDATE orders SET status='cancelled', cancelled_by=?, updated_at=? WHERE id=?", user.id, nowIso(), order.id);
            run("UPDATE offers SET status='rejected', updated_at=? WHERE order_id=? AND status='pending'", nowIso(), order.id);
            run("UPDATE delivery_confirmation_codes SET status='superseded', updated_at=? WHERE order_id=? AND status IN ('active','locked','frozen')", nowIso(), order.id);
          } else if (action === 'reassign') {
            const captain = one('SELECT * FROM users WHERE id=?', String(body.captainId || ''));
            if (!captain || !hasGrantedRole(captain, 'captain') || captain.verification_status !== 'verified') throw httpError(422, 'اختر كابتن موثق لإعادة التعيين');
            if (['completed','cancelled'].includes(order.status)) throw httpError(409, 'لا يمكن إعادة تعيين طلب منتهي');
            run("UPDATE orders SET captain_id=?, status='captain_selected', updated_at=? WHERE id=?", captain.id, nowIso(), order.id);
            notify(captain.id, 'اتعينت على طلب من خدمة العملاء', reason, order.id);
          } else if (action === 'escalate') {
            for (const mgr of all("SELECT id FROM users WHERE status='active' AND (role='admin' OR (multi_role_enabled=1 AND ((granted_roles LIKE '%\"admin\"%' AND (CASE WHEN granted_role_expiries IS NULL OR NOT json_valid(granted_role_expiries) THEN 1 WHEN json_extract(granted_role_expiries,'$.admin') IS NULL THEN 1 WHEN json_extract(granted_role_expiries,'$.admin') > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1) OR (granted_roles LIKE '%\"developer\"%' AND (CASE WHEN granted_role_expiries IS NULL OR NOT json_valid(granted_role_expiries) THEN 1 WHEN json_extract(granted_role_expiries,'$.developer') IS NULL THEN 1 WHEN json_extract(granted_role_expiries,'$.developer') > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1) ))) LIMIT 50")) {
              if (mgr.id !== user.id) notify(mgr.id, 'تصعيد طلب للمدير', reason, order.id);
            }
          } else if (action === 'refund_fee') {
            const fee = Number(order.platform_fee || 0);
            const plan = feeCapPlan(order, fee);
            const rawPercent = Number(body.percent ?? (user.role === 'support' ? 50 : 100));
            if (user.role === 'support' && rawPercent > 50) throw httpError(403, 'خصم خدمة العملاء بحد أقصى 50% من رسوم المنصة الأصلية', 'support_fee_discount_limit');
            const pct = Math.min(user.role === 'support' ? 50 : 100, Math.max(0, rawPercent));
            const managerNote = String(body.managerNote || '').trim().slice(0, 500);
            if (user.role === 'support' && managerNote.length < 3) throw httpError(422, 'ملاحظة للمدير إلزامية', 'manager_note_required');
            const reduction = domain.money((user.role === 'support' ? plan.originalFee : fee) * pct / 100);
            const key = String(body.idempotencyKey || '').trim();
            if (!key) throw httpError(422, 'مفتاح منع التكرار مطلوب', 'idempotency_key_required');
            const reference = `fee_adjustment:${key}`;
            const operation = { operation: 'refund_fee', mode: 'refund_fee', percent: rawPercent, amount: null,
              reason, managerNote: managerNote || null, by: user.id, orderId: order.id, type: 'fee_refund' };
            const existingFeeEntry = one('SELECT * FROM ledger WHERE reference=?', reference);
            if (assertFeeAdjustmentIdempotency(existingFeeEntry, operation)) {
              duplicatePrevented = true;
            } else {
              if (!(reduction > 0)) throw httpError(422, 'لا توجد رسوم لاستردادها');
              assertFeeReductionWithinCap(user, plan, fee, reduction);
              const floor = user.role === 'support' ? plan.supportFloor : 0;
              const changed = run(`UPDATE orders SET platform_fee=platform_fee-?, updated_at=? WHERE id=?
                AND platform_fee>=? AND platform_fee-?>=?-0.001
                AND NOT EXISTS (SELECT 1 FROM ledger WHERE reference=?)`,
                reduction, nowIso(), order.id, reduction, reduction, floor, reference);
              if (!changed.changes) {
                if (assertFeeAdjustmentIdempotency(one('SELECT * FROM ledger WHERE reference=?', reference), operation)) duplicatePrevented = true;
                else if (user.role === 'support') throw httpError(403, 'خصم خدمة العملاء تراكميًا بحد أقصى 50% من رسوم المنصة الأصلية', 'support_fee_discount_limit');
                else throw httpError(409, 'رسوم الطلب اتغيرت، راجعها وحاول تاني', 'fee_adjustment_conflict');
              } else {
                run('INSERT INTO ledger VALUES(?,?,?,?,?,?,?,?)', id('led'), order.captain_id, order.id, 'fee_refund', reduction, reference,
                  JSON.stringify({ operation: operation.operation, mode: operation.mode, percent: operation.percent, amount: null, idempotencyKey: key, reason, managerNote: managerNote || null, originalFee: plan.originalFee, priorRelief: plan.priorRelief, cumulativeRelief: domain.money(plan.priorRelief + reduction), by: user.id, byRole: user.role }), nowIso());
              if (user.role === 'support') for (const mgr of all("SELECT id FROM users WHERE status='active' AND role='admin' LIMIT 50")) notify(mgr.id, 'استرداد رسوم من خدمة العملاء', managerNote, order.id);
              }
            }
          }
          if (!duplicatePrevented) {
            audit(user.id, 'order', order.id, `power_${action}`, { reason, captainId: body.captainId || null });
            if (order.customer_id !== user.id) notify(order.customer_id, 'تحديث على طلبك من خدمة العملاء', reason, order.id);
            if (order.captain_id && order.captain_id !== user.id) notify(order.captain_id, 'تحديث على طلبك من خدمة العملاء', reason, order.id);
          }
        });
        return sendJson(res, 200, { ok: true, duplicatePrevented, order: orderView(getOrder(order.id), user) });
      }
      if (method === 'GET' && pathname === '/api/admin/power/accounting/legacy-report') {
        requireCap(user, 'accounting.view');
        return sendJson(res, 200, { report: accountingLegacyReport() });
      }
      if (method === 'GET' && pathname === '/api/admin/power/accounting') {
        requireCap(user, 'accounting.view');
        const { filters, rows, pagination } = accountingLedgerPage(url);
        const statementBalance = filters.userId ? one(`SELECT COALESCE(SUM(amount),0) balance FROM ledger
          WHERE user_id=? AND ${ledgerBalanceSql}
            AND (? IS NULL OR type=?) AND (? IS NULL OR created_at>=?) AND (? IS NULL OR created_at<=?)`,
          filters.userId, filters.type, filters.type, filters.from, filters.from, filters.to, filters.to).balance : 0;
        return sendJson(res, 200, { summary: accountingSummary(filters.from, filters.to, filters.userId), ledger: rows,
          pagination, metadata: { generatedAt: nowIso(), filters, rowCount: rows.length,
            isComplete: pagination.isComplete, nextCursor: pagination.nextCursor },
          statement: filters.userId ? { user: publicUser(one('SELECT * FROM users WHERE id=?', filters.userId)), balance: statementBalance } : null });
      }
      if (method === 'GET' && pathname === '/api/admin/power/accounting/export.csv') {
        requireCap(user, 'accounting.export');
        rateLimit(req, 'admin-export', `${user.id}:accounting`);
        const { filters, rows, pagination } = accountingLedgerPage(url, { defaultLimit: 1000, maxLimit: 5000 });
        const generatedAt = nowIso();
        audit(user.id, 'ledger', 'export', 'accounting_exported', { rows: rows.length, filters,
          cursor: pagination.cursor, nextCursor: pagination.nextCursor, isComplete: pagination.isComplete });
        const headers = { 'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="ingobia-accounting.csv"', 'Cache-Control': 'no-store',
          'X-Accounting-Export-Generated-At': generatedAt, 'X-Accounting-Export-Row-Count': String(rows.length),
          'X-Accounting-Export-Is-Complete': String(pagination.isComplete),
          'Access-Control-Expose-Headers': 'X-Accounting-Export-Generated-At,X-Accounting-Export-Row-Count,X-Accounting-Export-Is-Complete,X-Accounting-Export-Next-Cursor' };
        if (pagination.nextCursor) headers['X-Accounting-Export-Next-Cursor'] = pagination.nextCursor;
        res.writeHead(200, headers);
        return res.end('\ufeff' + toCsv(rows, ['id','user_id','order_id','type','amount','reference','created_at']));
      }
      if (method === 'POST' && pathname === '/api/admin/power/accounting/adjustments') {
        requireCap(user, 'accounting.adjust');
        const reason = cleanReason(body);
        const key = String(req.headers['idempotency-key'] || body.idempotencyKey || '').trim();
        if (!key || key.length > 200) throw httpError(422, 'مفتاح منع التكرار مطلوب', 'idempotency_key_required');
        const rawAmount = body.amount === '' || body.amount === null || body.amount === undefined ? null : domain.money(body.amount);
        const plan = validateAccountingSettlement(user, body, reason, rawAmount);
        const reference = `accounting_adjustment:${key}`;
        let entry = null; let duplicatePrevented = false;
        tx(() => {
          // Re-validate inside the write transaction so user/order/reversal
          // state cannot change between the check and the ledger insert.
          const freshPlan = validateAccountingSettlement(user, body, reason, rawAmount);
          const existing = one('SELECT * FROM ledger WHERE reference=?', reference);
          if (existing) {
            if (!accountingIdempotencyMatches(existing, freshPlan, key, reason))
              throw httpError(409, 'مفتاح منع التكرار مستخدم لتسوية مختلفة', 'idempotency_conflict');
            entry = existing; duplicatePrevented = true; return;
          }
          if (freshPlan.priorReversal) {
            if (freshPlan.priorIdempotencyKey === key && accountingIdempotencyMatches(freshPlan.priorReversal, freshPlan, key, reason)) {
              entry = freshPlan.priorReversal; duplicatePrevented = true; return;
            }
            throw httpError(409, 'القيد الأصلي تم عكسه بالفعل', 'reversal_already_exists');
          }
          const entryId = id('led');
          run('INSERT INTO ledger VALUES(?,?,?,?,?,?,?,?)', entryId, freshPlan.userId, freshPlan.orderId, freshPlan.type,
            freshPlan.amount, reference,
            JSON.stringify({ reason, by: user.id, byRole: user.role, idempotencyKey: key,
              reversesReference: freshPlan.reversesReference || null,
              reversesEntryId: freshPlan.original?.id || null }), nowIso());
          audit(user.id, 'ledger', entryId, 'accounting_adjustment', { type: freshPlan.type, amount: freshPlan.amount,
            reason, userId: freshPlan.userId, orderId: freshPlan.orderId, reversesReference: freshPlan.reversesReference || null });
          if (freshPlan.userId) notify(freshPlan.userId, 'تسوية على حسابك', 'اتسجلت تسوية محاسبية على حسابك، راجع كشف حسابك أو كلم خدمة العملاء.', freshPlan.orderId);
          entry = one('SELECT * FROM ledger WHERE id=?', entryId);
        });
        return sendJson(res, duplicatePrevented ? 200 : 201, { ok: true, duplicatePrevented, entry, summary: accountingSummary() });
      }
      if (method === 'POST' && pathname === '/api/admin/power/settings') {
        requireCap(user, 'settings.manage');
        const key = String(body.key || '').trim().slice(0, 80);
        if (!/^[a-z0-9_.-]+$/i.test(key) || key.startsWith('reverse:') || key.startsWith('search:') || key.startsWith('nominatim:')) throw httpError(422, 'اسم الإعداد غير صحيح');
        run(`INSERT INTO system_settings VALUES(?,?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_by=excluded.updated_by, updated_at=excluded.updated_at`,
          key, JSON.stringify(body.value ?? null), user.id, nowIso());
        audit(user.id, 'system_setting', key, 'updated', { reason: cleanReason(body, false) });
        return sendJson(res, 200, { ok: true, settings: all("SELECT * FROM system_settings WHERE key NOT LIKE 'reverse:%' AND key NOT LIKE 'search:%' AND key NOT IN ('nominatim:gate','nominatim:last_call') ORDER BY key") });
      }
      throw httpError(404, 'المسار غير موجود');
    }
    if (pathname.startsWith('/api/admin/')) {
      requireRole(user, PRIVILEGED_ROLES);
      rateLimit(req, 'admin', user.id);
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
      requireCap(user, capNeeded);
      const multiRoleGrant = pathname.match(/^\/api\/admin\/users\/([^/]+)\/multi-role$/);
      if (method === 'POST' && multiRoleGrant) {
        if (!['admin','developer'].includes(user.role)) throw httpError(403, 'منح الأدوار للإدارة والمطور فقط');
        const target = one('SELECT * FROM users WHERE id=?', multiRoleGrant[1]);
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
        tx(() => {
          if (enabled) {
            run('UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=?, active_role=? WHERE id=?',
              JSON.stringify(roles), expiryPlan, nextActiveRole, target.id);
            if (roles.includes('captain')) {
              run('INSERT OR IGNORE INTO point_wallets VALUES(?,0)', target.id);
              run("UPDATE users SET verification_status='pending' WHERE id=? AND verification_status='not_required'", target.id);
            }
          } else {
            run('UPDATE users SET multi_role_enabled=0, granted_roles=NULL, granted_role_expiries=NULL, active_role=NULL WHERE id=?', target.id);
          }
          // Role revocation kills existing sessions (force fresh sign-in);
          // pure additions keep sessions, demoted by grant check if needed.
          if (removedRoles.length) run('DELETE FROM sessions WHERE user_id=?', target.id);
          audit(user.id, 'user', target.id, enabled ? 'multi_role_granted' : 'multi_role_revoked', { roles: enabled ? roles : [], roleExpiresAt: expiryPlan ? JSON.parse(expiryPlan) : null });
        });
        return sendJson(res, 200, { user: publicUser(one('SELECT * FROM users WHERE id=?', target.id)) });
      }
      const adminExport = pathname.match(/^\/api\/admin\/export\/(orders|users|ledger|complaints)\.csv$/);
      if (method === 'GET' && adminExport) {
        rateLimit(req, 'admin-export', `${user.id}:${adminExport[1]}`);
        if (adminExport[1] === 'ledger') {
          // Legacy ledger export: same keyset cursor + completeness contract
          // as /api/admin/power/accounting/export.csv, never a silent cut.
          const { filters, rows, pagination } = accountingLedgerPage(url, { defaultLimit: 5000, maxLimit: 5000 });
          const generatedAt = nowIso();
          audit(user.id, 'export', 'ledger', 'csv_exported', { rows: rows.length, filters,
            cursor: pagination.cursor, nextCursor: pagination.nextCursor, isComplete: pagination.isComplete });
          const headers = { 'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': 'attachment; filename="ingobia-ledger.csv"', 'Cache-Control': 'no-store',
            'X-Accounting-Export-Generated-At': generatedAt, 'X-Accounting-Export-Row-Count': String(rows.length),
            'X-Accounting-Export-Is-Complete': String(pagination.isComplete),
            'Access-Control-Expose-Headers': 'X-Accounting-Export-Generated-At,X-Accounting-Export-Row-Count,X-Accounting-Export-Is-Complete,X-Accounting-Export-Next-Cursor' };
          if (pagination.nextCursor) headers['X-Accounting-Export-Next-Cursor'] = pagination.nextCursor;
          res.writeHead(200, headers);
          return res.end('\ufeff' + toCsv(rows, ['id','user_id','order_id','type','amount','reference','created_at']));
        }
        const datasets = {
          orders: ['SELECT id,customer_id,captain_id,type,status,purchase_estimate,proposed_fare,final_fare,platform_fee,created_at,completed_at FROM orders ORDER BY created_at DESC LIMIT 5000',
            ['id','customer_id','captain_id','type','status','purchase_estimate','proposed_fare','final_fare','platform_fee','created_at','completed_at']],
          users: ['SELECT id,role,active_role,multi_role_enabled,granted_roles,granted_role_expiries,name,phone,email,status,verification_status,vehicle_type,vehicle_plate,fee_exempt_orders,created_at FROM users ORDER BY created_at DESC LIMIT 5000',
            ['id','role','active_role','multi_role_enabled','granted_roles','granted_role_expiries','name','phone','email','status','verification_status','vehicle_type','vehicle_plate','fee_exempt_orders','created_at']],
          complaints: ['SELECT id,order_id,reporter_id,against_id,category,details,status,resolution_note,resolution_outcome,created_at,updated_at,resolved_at FROM complaints ORDER BY created_at DESC LIMIT 5000',
            ['id','order_id','reporter_id','against_id','category','details','status','resolution_note','resolution_outcome','created_at','updated_at','resolved_at']],
        };
        const [sql, columns] = datasets[adminExport[1]];
        const rows = all(sql);
        audit(user.id, 'export', adminExport[1], 'csv_exported', { rows: rows.length });
        res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="ingobia-${adminExport[1]}.csv"`, 'Cache-Control': 'no-store' });
        return res.end(`\ufeff${toCsv(rows, columns)}`);
      }

      if (pathname === '/api/admin/coupons' || /^\/api\/admin\/coupons\/[^/]+$/.test(pathname)) {
        if (!['admin','developer'].includes(user.role)) throw httpError(403, 'إدارة الكوبونات للمدير والمطور فقط');
        const couponId = pathname.split('/')[4] || null;
        if (method === 'GET' && !couponId) return sendJson(res, 200, { coupons: all('SELECT * FROM coupons ORDER BY created_at DESC LIMIT 200').map(couponView) });
        if (method === 'POST' && !couponId) {
          const input = couponInput(body); const newCouponId = id('coupon');
          try { tx(() => { run('INSERT INTO coupons VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', newCouponId, input.code, input.title, input.audience, input.rewardType, input.amount, input.maxRedemptions, input.perUserLimit, input.startsAt, input.expiresAt, input.active, 0, user.id, nowIso(), nowIso()); audit(user.id, 'coupon', newCouponId, 'created', input); }); }
          catch (e) { if (String(e.message).includes('UNIQUE')) throw httpError(409, 'كود الكوبون مستخدم قبل كده'); throw e; }
          return sendJson(res, 201, { coupon: couponView(one('SELECT * FROM coupons WHERE id=?', newCouponId)) });
        }
        const existing = couponId ? one('SELECT * FROM coupons WHERE id=?', couponId) : null;
        if (!existing) throw httpError(404, 'الكوبون غير موجود');
        if (method === 'PATCH') {
          const input = couponInput(body, existing);
          if (input.maxRedemptions !== null && input.maxRedemptions < existing.redemption_count) throw httpError(422, 'الحد الأقصى أقل من مرات الاستخدام الحالية');
          try { tx(() => { run('UPDATE coupons SET code=?,title=?,audience=?,reward_type=?,amount=?,max_redemptions=?,per_user_limit=?,starts_at=?,expires_at=?,active=?,updated_at=? WHERE id=?', input.code, input.title, input.audience, input.rewardType, input.amount, input.maxRedemptions, input.perUserLimit, input.startsAt, input.expiresAt, input.active, nowIso(), couponId); audit(user.id, 'coupon', couponId, 'updated', input); }); }
          catch (e) { if (String(e.message).includes('UNIQUE')) throw httpError(409, 'كود الكوبون مستخدم قبل كده'); throw e; }
          return sendJson(res, 200, { coupon: couponView(one('SELECT * FROM coupons WHERE id=?', couponId)) });
        }
        if (method === 'DELETE') {
          tx(() => {
            if (existing.redemption_count > 0) run('UPDATE coupons SET active=0, updated_at=? WHERE id=?', nowIso(), couponId);
            else run('DELETE FROM coupons WHERE id=?', couponId);
            audit(user.id, 'coupon', couponId, existing.redemption_count > 0 ? 'deactivated' : 'deleted', { code: existing.code });
          });
          return sendJson(res, 200, { ok: true, deactivated: existing.redemption_count > 0 });
        }
        throw httpError(405, 'طريقة غير مدعومة');
      }
      if (method === 'GET' && pathname === '/api/admin/dashboard') {
        // Section-scoped: home=stat cards only, users/orders=that list
        // only, overview/no-section=full legacy dashboard. Queries for
        // other sections never run.
        const dashSection = url.searchParams.get('section');
        if (dashSection && !['home', 'overview', 'users', 'orders'].includes(dashSection)) {
          throw httpError(422, 'قسم الإدارة غير صحيح', 'invalid_admin_section');
        }
        const dashFull = !dashSection || dashSection === 'overview';
        const dashWantUsers = dashFull || dashSection === 'users';
        const dashWantOrders = dashFull || dashSection === 'orders';
        const ordersPage = pageParams(url, { limitParam: 'ordersLimit', cursorParam: 'ordersCursor' });
        const usersPage = pageParams(url, { limitParam: 'usersLimit', cursorParam: 'usersCursor' });
        const dashboardUserRows = !dashWantUsers ? [] : all(`SELECT * FROM users
          ${usersPage.cursor ? 'WHERE (created_at<? OR (created_at=? AND id<?))' : ''}
          ORDER BY created_at DESC, id DESC LIMIT ?`,
          ...(usersPage.cursor ? [usersPage.cursor[0], usersPage.cursor[0], usersPage.cursor[1]] : []), usersPage.limit + 1);
        const dashboardOrderRows = !dashWantOrders ? [] : all(`SELECT * FROM orders
          ${ordersPage.cursor ? 'WHERE (created_at<? OR (created_at=? AND id<?))' : ''}
          ORDER BY created_at DESC, id DESC LIMIT ?`,
          ...(ordersPage.cursor ? [ordersPage.cursor[0], ordersPage.cursor[0], ordersPage.cursor[1]] : []), ordersPage.limit + 1);
        const dashboardUsers = pageSlice(dashboardUserRows, usersPage.limit, (u) => [u.created_at, u.id]);
        const dashboardOrders = pageSlice(dashboardOrderRows, ordersPage.limit, (o) => [o.created_at, o.id]);
        const dashboardPayload = {
          section: dashSection || 'all',
          stats: dashSection === 'users' || dashSection === 'orders' ? {} : dashSection === 'home' ? {
            pendingCaptains: one("SELECT COUNT(*) c FROM users WHERE verification_status='pending' AND (role='captain' OR (multi_role_enabled=1 AND (granted_roles LIKE '%\"captain\"%' AND (CASE WHEN granted_role_expiries IS NULL OR NOT json_valid(granted_role_expiries) THEN 1 WHEN json_extract(granted_role_expiries,'$.captain') IS NULL THEN 1 WHEN json_extract(granted_role_expiries,'$.captain') > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1)))").c,
            orders: one('SELECT COUNT(*) c FROM orders').c,
            openComplaints: one("SELECT COUNT(*) c FROM complaints WHERE status IN ('open','reviewing')").c,
          } : {
            customers: one("SELECT COUNT(*) c FROM users WHERE role='customer'").c,
            captains: one("SELECT COUNT(*) c FROM users WHERE role='captain' OR (multi_role_enabled=1 AND (granted_roles LIKE '%\"captain\"%' AND (CASE WHEN granted_role_expiries IS NULL OR NOT json_valid(granted_role_expiries) THEN 1 WHEN json_extract(granted_role_expiries,'$.captain') IS NULL THEN 1 WHEN json_extract(granted_role_expiries,'$.captain') > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1))").c,
            pendingCaptains: one("SELECT COUNT(*) c FROM users WHERE verification_status='pending' AND (role='captain' OR (multi_role_enabled=1 AND (granted_roles LIKE '%\"captain\"%' AND (CASE WHEN granted_role_expiries IS NULL OR NOT json_valid(granted_role_expiries) THEN 1 WHEN json_extract(granted_role_expiries,'$.captain') IS NULL THEN 1 WHEN json_extract(granted_role_expiries,'$.captain') > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1)))").c,
            orders: one('SELECT COUNT(*) c FROM orders').c,
            completedOrders: one("SELECT COUNT(*) c FROM orders WHERE status='completed'").c,
            openComplaints: one("SELECT COUNT(*) c FROM complaints WHERE status IN ('open','reviewing')").c, overdueComplaints: one("SELECT COUNT(*) c FROM complaints WHERE status IN ('open','reviewing') AND COALESCE(sla_due_at, datetime(created_at,'+72 hours')) < datetime('now')").c,
            platformFees: one("SELECT COALESCE(SUM(-amount),0) s FROM ledger WHERE type='platform_fee'").s,
            pendingPointPurchases: one("SELECT COUNT(*) c FROM point_purchases WHERE status IN ('pending','disputed')").c,
            disputedOrders: one("SELECT COUNT(*) c FROM orders WHERE status='disputed'").c,
            verificationChangesRequested: one("SELECT COUNT(*) c FROM users WHERE verification_status='changes_requested' AND (role='captain' OR (multi_role_enabled=1 AND (granted_roles LIKE '%\"captain\"%' AND (CASE WHEN granted_role_expiries IS NULL OR NOT json_valid(granted_role_expiries) THEN 1 WHEN json_extract(granted_role_expiries,'$.captain') IS NULL THEN 1 WHEN json_extract(granted_role_expiries,'$.captain') > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1)))").c,
            verificationRejected: one("SELECT COUNT(*) c FROM users WHERE verification_status='rejected' AND (role='captain' OR (multi_role_enabled=1 AND (granted_roles LIKE '%\"captain\"%' AND (CASE WHEN granted_role_expiries IS NULL OR NOT json_valid(granted_role_expiries) THEN 1 WHEN json_extract(granted_role_expiries,'$.captain') IS NULL THEN 1 WHEN json_extract(granted_role_expiries,'$.captain') > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1)))").c,
            openFraudFlags: one("SELECT COUNT(*) c FROM fraud_flags WHERE status='open'").c, openTrustIncidents: one("SELECT COUNT(*) c FROM trust_incidents WHERE status IN ('reported','under_review')").c, probationUsers: one("SELECT COUNT(*) c FROM users WHERE trust_probation_until>datetime('now')").c,
          },
          users: dashboardUsers.page.map(publicUser),
          orders: dashboardOrders.page.map((o) => orderView(o, user)),
          pagination: { users: dashboardUsers.pagination, orders: dashboardOrders.pagination },
          complaints: !dashFull ? [] : all('SELECT * FROM complaints ORDER BY CASE WHEN status IN (\'open\',\'reviewing\') THEN 0 ELSE 1 END, COALESCE(sla_due_at,created_at) ASC LIMIT 100').map(complaintView), captainDocuments: !dashFull ? [] : (expireCaptainDocuments(), all('SELECT * FROM captain_documents ORDER BY created_at DESC,id DESC LIMIT 100').map(captainDocumentView)),
          fraudFlags: !dashFull ? [] : all('SELECT * FROM fraud_flags ORDER BY created_at DESC LIMIT 100'), trustIncidents: !dashFull ? [] : all('SELECT * FROM trust_incidents ORDER BY CASE WHEN status IN (\'reported\',\'under_review\') THEN 0 ELSE 1 END, created_at DESC LIMIT 100').map(trustIncidentView),
          safetyViolations: !dashFull ? [] : all('SELECT * FROM safety_violations ORDER BY created_at DESC LIMIT 100'),
          pointPurchases: !dashFull ? [] : all('SELECT * FROM point_purchases ORDER BY created_at DESC LIMIT 100').map(purchaseView),
          providers: providerAdapters.status,
          providerEvents: !dashFull ? [] : all('SELECT id,provider,event_id,event_type,entity_type,entity_id,status,received_at,processed_at FROM provider_events ORDER BY received_at DESC LIMIT 100'),
          phoneVerificationChallenges: !dashFull ? [] : all(`SELECT id,user_id,phone_e164,provider,status,attempts,max_attempts,expires_at,verified_at,created_at FROM phone_verification_challenges ORDER BY created_at DESC LIMIT 100`),
          notificationDeliveries: !dashFull ? [] : all(`SELECT id,notification_id,user_id,device_id,channel,status,attempts,next_attempt_at,last_error,created_at,updated_at FROM notification_deliveries ORDER BY created_at DESC LIMIT 100`),
          feeTiers: dashFull ? feeTiers() : [], coupons: !dashFull ? [] : all('SELECT * FROM coupons ORDER BY created_at DESC LIMIT 200').map(couponView),
          audit: !dashFull ? [] : all('SELECT * FROM audit_log ORDER BY created_at DESC LIMIT 100'),
          ledger: all('SELECT * FROM ledger ORDER BY created_at DESC LIMIT 100'),
        };
        if (user.role === 'support') delete dashboardPayload.coupons;
        if (dashFull && !hasCap(user, 'accounting.view') && user.role === 'support') {
          delete dashboardPayload.stats.platformFees;
          delete dashboardPayload.stats.pendingPointPurchases;
          for (const key of ['captainDocuments','pointPurchases','providers','providerEvents','phoneVerificationChallenges','notificationDeliveries','feeTiers','coupons','audit','ledger','fraudFlags','trustIncidents','safetyViolations']) delete dashboardPayload[key];
          const visibleComplaints = all("SELECT * FROM complaints WHERE assigned_to=? OR (assigned_to IS NULL AND status IN ('open','reviewing')) ORDER BY COALESCE(sla_due_at,created_at) ASC LIMIT 100", user.id);
          const orderIds = [...new Set(visibleComplaints.map((c) => c.order_id).filter(Boolean))];
          const partyIds = [...new Set(visibleComplaints.flatMap((c) => [c.reporter_id, c.against_id]).filter(Boolean))];
          dashboardPayload.complaints = visibleComplaints.map(supportComplaintView);
          dashboardPayload.orders = orderIds.length ? all(`SELECT * FROM orders WHERE id IN (${orderIds.map(() => '?').join(',')})`, ...orderIds).map(supportOrderView) : [];
          dashboardPayload.users = partyIds.length ? all(`SELECT * FROM users WHERE id IN (${partyIds.map(() => '?').join(',')})`, ...partyIds).map(supportUserView) : [];
          dashboardPayload.pagination = {};
        }
        if (dashFull && !hasCap(user, 'users.view') && user.role === 'developer') {
          delete dashboardPayload.stats.platformFees;
          delete dashboardPayload.stats.pendingPointPurchases;
          for (const key of ['users','orders','complaints','captainDocuments','pointPurchases','feeTiers','ledger','fraudFlags','trustIncidents','safetyViolations']) delete dashboardPayload[key];
          dashboardPayload.pagination = {};
          dashboardPayload.audit = (dashboardPayload.audit || []).map((a) => ({ created_at: a.created_at, entity: a.entity, action: a.action }));
          dashboardPayload.providerEvents = (dashboardPayload.providerEvents || []).map((e) => ({ provider: e.provider, event_type: e.event_type, status: e.status, received_at: e.received_at, processed_at: e.processed_at }));
          dashboardPayload.phoneVerificationChallenges = (dashboardPayload.phoneVerificationChallenges || []).map((e) => ({ provider: e.provider, status: e.status, attempts: e.attempts, created_at: e.created_at }));
          dashboardPayload.notificationDeliveries = (dashboardPayload.notificationDeliveries || []).map((e) => ({ channel: e.channel, status: e.status, attempts: e.attempts, created_at: e.created_at }));
        }
        if (!dashFull) {
          for (const key of ['complaints','captainDocuments','fraudFlags','trustIncidents','safetyViolations','pointPurchases','providers','providerEvents','phoneVerificationChallenges','notificationDeliveries','feeTiers','coupons','audit','ledger']) delete dashboardPayload[key];
          if (!dashWantUsers) { delete dashboardPayload.users; delete dashboardPayload.pagination.users; }
          if (!dashWantOrders) { delete dashboardPayload.orders; delete dashboardPayload.pagination.orders; }
          // Role redactions still apply to section slices.
          if (user.role === 'support' && !hasCap(user, 'accounting.view')) {
            delete dashboardPayload.stats.platformFees; delete dashboardPayload.stats.pendingPointPurchases;
            if (dashboardPayload.users) dashboardPayload.users = dashboardPayload.users.map((u) => supportUserView(one('SELECT * FROM users WHERE id=?', u.id)));
            if (dashboardPayload.orders) dashboardPayload.orders = dashboardPayload.orders.map((o) => supportOrderView(getOrder(o.id)));
          }
          if (user.role === 'developer' && !hasCap(user, 'users.view')) {
            delete dashboardPayload.users; delete dashboardPayload.orders; dashboardPayload.pagination = {};
          }
        }
        return sendJson(res, 200, dashboardPayload);
      }
      const adminUser = pathname.match(/^\/api\/admin\/users\/([^/]+)\/(verify|reject-verification|request-verification-changes|suspend|activate|lift-order-suspension|lift-trust-probation)$/);
      if (method === 'POST' && adminUser) {
        const [, userId, action] = adminUser;
        const target = one('SELECT * FROM users WHERE id=?', userId);
        if (!target) throw httpError(404, 'المستخدم غير موجود');
        if (['verify','reject-verification','request-verification-changes'].includes(action)) {
          if (target.id === user.id) { const e=httpError(403,'لا يمكن مراجعة تحقق حسابك بنفسك'); e.code='self_review_forbidden'; throw e; }
          if (!hasGrantedRole(target, 'captain')) throw httpError(422, 'التحقق للكباتن فقط');
          if (target.verification_status !== 'pending') throw httpError(409, 'لا يوجد طلب تحقق بانتظار المراجعة');
          if (action === 'verify') assertCaptainDocumentsApproved(target);
          const note = String(body.note || '').trim().slice(0, 500);
          if (action !== 'verify' && note.length < 3) throw httpError(422, 'اكتب سبب الرفض أو التعديل المطلوب');
          const next = action === 'verify' ? 'verified' : action === 'reject-verification' ? 'rejected' : 'changes_requested';
          run('UPDATE users SET verification_status=?, verification_note=?, verification_reviewed_at=?, verification_reviewed_by=? WHERE id=?',
            next, note || null, nowIso(), user.id, userId);
          notify(userId, next === 'verified' ? 'تم اعتماد حسابك ككابتن' : next === 'rejected' ? 'لم يتم اعتماد التحقق' : 'مطلوب تعديل بيانات التحقق', note || 'يمكنك الآن استقبال الطلبات.');
          if (next === 'verified') maybeGrantReferral(userId);
        }
        if (action === 'suspend') {
          if (PRIVILEGED_ROLES.includes(baseRole(target)) || grantedRoles(target).some((role) => PRIVILEGED_ROLES.includes(role))) {
            throw httpError(422, 'لا يمكن إيقاف حساب له صلاحيات إدارية من هنا');
          }
          tx(() => {
            run("UPDATE users SET status='suspended' WHERE id=? AND role<>'admin'", userId);
            run('DELETE FROM sessions WHERE user_id=?', userId);
          });
        }
        if (action === 'activate') run("UPDATE users SET status='active' WHERE id=?", userId);
        if (action === 'lift-order-suspension') run('UPDATE users SET order_suspended_until=NULL, suspension_reason=NULL WHERE id=?', userId);
        if (action === 'lift-trust-probation') {
          const note = String(body.note || '').trim();
          if (note.length < 3) throw httpError(422, 'اكتب سبب رفع فترة المتابعة');
          run("UPDATE users SET trust_probation_until=NULL, trust_restriction='none', trust_restriction_reason=NULL WHERE id=?", userId);
          run("UPDATE trust_incidents SET probation_until=NULL, restriction='none', updated_at=? WHERE user_id=? AND status='proven'", nowIso(), userId);
        }
        audit(user.id, 'user', userId, `admin_${action}`, { note: String(body.note || '').trim().slice(0, 500) || null });
        return sendJson(res, 200, { user: publicUser(one('SELECT * FROM users WHERE id=?', userId)) });
      }

      const adminPhone = pathname.match(/^\/api\/admin\/users\/([^/]+)\/phone-verification\/(confirm|reject)$/);
      if (method === 'POST' && adminPhone) {
        const [, userId, action] = adminPhone;
        const target = one('SELECT * FROM users WHERE id=?', userId);
        if (!target) throw httpError(404, 'المستخدم غير موجود');
        const phoneE164 = providers.normalizeEgyptPhone(body.phone || target.phone);
        if (!phoneE164) throw httpError(422, 'رقم هاتف مصري صحيح مطلوب للتأكيد اليدوي');
        const note = String(body.note || '').trim().slice(0, 500);
        if (note.length < 3) throw httpError(422, 'اكتب سبب التأكيد أو الرفض اليدوي');
        tx(() => {
          if (action === 'confirm') {
            run("UPDATE users SET phone=?, phone_verified_at=?, phone_verification_status='verified' WHERE id=?", phoneE164, nowIso(), userId);
            run("UPDATE phone_verification_challenges SET status='verified', verified_at=?, updated_at=? WHERE user_id=? AND status IN ('pending','pending_provider')", nowIso(), nowIso(), userId);
          } else {
            run("UPDATE users SET phone_verified_at=NULL, phone_verification_status='failed' WHERE id=?", userId);
            run("UPDATE phone_verification_challenges SET status='failed', updated_at=? WHERE user_id=? AND status IN ('pending','pending_provider')", nowIso(), userId);
          }
          audit(user.id, 'phone_verification', userId, `admin_${action}`, { note, method: 'manual_admin_fallback' });
          notify(userId, action === 'confirm' ? 'تم توثيق رقم هاتفك' : 'لم يتم توثيق رقم هاتفك', note);
        });
        return sendJson(res, 200, { user: publicUser(one('SELECT * FROM users WHERE id=?', userId)) });
      }

      const adminPurchase = pathname.match(/^\/api\/admin\/point-purchases\/([^/]+)\/(confirm|reject|fail|expire|refund|dispute)$/);
      if (method === 'POST' && adminPurchase) {
        const [, purchaseId, action] = adminPurchase;
        const result = tx(() => {
          expirePointPurchases(purchaseId);
          const purchase = one('SELECT * FROM point_purchases WHERE id=?', purchaseId);
          if (!purchase) throw httpError(404, 'طلب الشراء غير موجود');
          if (purchase.captain_id === user.id) {
            throw httpError(403, 'لا يمكنك تأكيد أو مراجعة شراء نقاطك بنفسك', 'self_purchase_review_forbidden');
          }
          const note = String(body.note || '').trim().slice(0, 500);
          const reference = body.transferReference || body.paymentReference || null;
          let changed = false;
          if (action === 'confirm') {
            if (purchase.status === 'confirmed') {
              const transferReference = cleanPurchaseReference(reference);
              if (!validPurchaseReference(transferReference)) throw httpError(422, 'مرجع التحويل مطلوب لتأكيد الشراء يدويًا', 'transfer_reference_required');
              if (purchase.transfer_reference && purchase.transfer_reference !== transferReference) throw httpError(409, 'مرجع التحويل لا يطابق التأكيد السابق', 'transfer_reference_mismatch');
            } else changed = confirmPointPurchase(purchase, user.id, 'manual_admin_fallback', reference);
          } else {
            if (['reject', 'fail', 'dispute', 'refund'].includes(action) && note.length < 3) {
              throw httpError(422, 'اكتب سبب الإجراء', 'purchase_action_reason_required');
            }
            changed = transitionPointPurchase(purchase, user.id, action, { reason: note, reference }).changed;
          }
          if (changed) audit(user.id, 'point_purchase', purchaseId, `admin_${action}`, { points: purchase.points, amount: purchase.amount,
            method: 'manual_admin_fallback', note: note || null });
          return one('SELECT * FROM point_purchases WHERE id=?', purchaseId);
        });
        return sendJson(res, 200, { purchase: purchaseView(result) });
      }
      if (method === 'POST' && pathname === '/api/admin/fee-tiers') {
        const minFare = domain.money(body.minFare); const maxFare = body.maxFare === null || body.maxFare === '' ? null : domain.money(body.maxFare);
        const fee = domain.money(body.fee);
        if (minFare === null || fee === null || minFare < domain.MIN_CAPTAIN_FARE || fee < 0 || (maxFare !== null && maxFare < minFare)) {
          throw httpError(422, 'بيانات شريحة الرسوم غير صحيحة');
        }
        const overlap = feeTiers().some((t) => minFare <= (t.maxFare ?? Infinity) && (maxFare ?? Infinity) >= t.minFare);
        if (overlap) throw httpError(409, 'الشريحة تتداخل مع شريحة نشطة');
        const tierId = id('tier');
        run('INSERT INTO fee_tiers VALUES(?,?,?,?,1,?,?)', tierId, minFare, maxFare, fee, user.id, nowIso());
        audit(user.id, 'fee_tier', tierId, 'created', { minFare, maxFare, fee });
        return sendJson(res, 201, { feeTiers: feeTiers() });
      }
      const adminFeeTier = pathname.match(/^\/api\/admin\/fee-tiers\/([^/]+)\/deactivate$/);
      if (method === 'POST' && adminFeeTier) {
        const tier = one('SELECT * FROM fee_tiers WHERE id=? AND active=1', adminFeeTier[1]);
        if (!tier) throw httpError(404, 'شريحة الرسوم غير موجودة أو غير نشطة');
        run('UPDATE fee_tiers SET active=0 WHERE id=?', tier.id);
        audit(user.id, 'fee_tier', tier.id, 'deactivated', { minFare: tier.min_fare, maxFare: tier.max_fare, fee: tier.fee });
        return sendJson(res, 200, { feeTiers: feeTiers() });
      }

      const adminDocument = pathname.match(/^\/api\/admin\/documents\/([^/]+)$/);
      if (adminDocument && method === 'GET') {
        let doc = one('SELECT * FROM captain_documents WHERE id=?',adminDocument[1]);
        if (!doc) throw httpError(404,'المستند غير موجود');
        if (doc.captain_id === user.id) { const e=httpError(403,'لا يمكن مراجعة مستندات حسابك بنفسك'); e.code='self_review_forbidden'; throw e; }
        expireCaptainDocuments(doc.captain_id);
        doc = one('SELECT * FROM captain_documents WHERE id=?',doc.id);
        audit(user.id,'captain_document',doc.id,'viewed_by_admin',{captainId:doc.captain_id,documentType:doc.document_type,status:doc.status});
        return sendJson(res, 200, { document: { ...captainDocumentView(doc), dataUrl: doc.data_url } });
      }
      const adminDocumentReview = pathname.match(/^\/api\/admin\/documents\/([^/]+)\/review$/);
      if (adminDocumentReview && method === 'POST') {
        let doc = one('SELECT * FROM captain_documents WHERE id=?',adminDocumentReview[1]);
        if (!doc) throw httpError(404,'المستند غير موجود');
        if (doc.captain_id === user.id) { const e=httpError(403,'لا يمكن مراجعة مستندات حسابك بنفسك'); e.code='self_review_forbidden'; throw e; }
        expireCaptainDocuments(doc.captain_id);
        doc = one('SELECT * FROM captain_documents WHERE id=?',doc.id);
        if (doc.status !== 'pending') { const e=httpError(409,'هذا المستند لم يعد بانتظار المراجعة'); e.code='document_not_pending'; throw e; }
        const status = String(body.status || '');
        if (!['approved','rejected'].includes(status)) throw httpError(422,'حالة مراجعة المستند غير صحيحة');
        const note = String(body.note || '').trim().slice(0,500) || null;
        if (status==='rejected' && !note) throw httpError(422,'اكتب سبب رفض المستند');
        let expiresAt = null;
        if (body.expiresAt !== undefined && body.expiresAt !== null && body.expiresAt !== '') {
          const parsed = new Date(body.expiresAt);
          if (!Number.isFinite(parsed.getTime()) || parsed.getTime() <= Date.now()) throw httpError(422,'تاريخ انتهاء المستند يجب أن يكون في المستقبل');
          expiresAt = parsed.toISOString();
        }
        if (status === 'rejected') expiresAt = null;
        tx(()=>{ const changed=run("UPDATE captain_documents SET status=?,review_note=?,reviewed_by=?,reviewed_at=?,expires_at=?,updated_at=? WHERE id=? AND status='pending'",status,note,user.id,nowIso(),expiresAt,nowIso(),doc.id);
          if (!changed.changes) { const e=httpError(409,'هذا المستند لم يعد بانتظار المراجعة'); e.code='document_not_pending'; throw e; }
          audit(user.id,'captain_document',doc.id,`review:${status}`,{captainId:doc.captain_id,documentType:doc.document_type,previousStatus:'pending',note,expiresAt});
          notify(doc.captain_id,'مراجعة مستند التحقق',status==='approved'?'تم قبول مستند التحقق.':`تم رفض مستند التحقق: ${note}`); });
        return sendJson(res, 200, { document: captainDocumentView(one('SELECT * FROM captain_documents WHERE id=?',doc.id)) });
      }
      if (method === 'POST' && pathname === '/api/admin/incidents') {
        const target = one('SELECT * FROM users WHERE id=?', body.userId);
        if (!target || PRIVILEGED_ROLES.includes(baseRole(target)) || grantedRoles(target).some((role) => PRIVILEGED_ROLES.includes(role))) throw httpError(422, 'اختر عميلًا أو كابتنًا صحيحًا');
        const type = domain.TRUST_INCIDENT_TYPES.includes(body.type) ? body.type : null;
        const severity = domain.TRUST_SEVERITIES.includes(body.severity) ? body.severity : null;
        const details = String(body.details || '').trim();
        if (!type || !severity || details.length < 3 || details.length > 2000) throw httpError(422, 'بيانات الواقعة غير مكتملة');
        const order = body.orderId ? one('SELECT * FROM orders WHERE id=?', body.orderId) : null;
        if (body.orderId && !order) throw httpError(404, 'الطلب غير موجود');
        const incidentId = id('inc');
        const result = tx(() => {
          run(`INSERT INTO trust_incidents(id,user_id,reporter_id,order_id,type,severity,status,details,evidence_note,created_at,updated_at)
            VALUES(?,?,?,?,?,?,'reported',?,?,?,?)`, incidentId, target.id, user.id, body.orderId || null, type, severity,
            details, String(body.evidenceNote || '').trim().slice(0, 1000) || null, nowIso(), nowIso());
          audit(user.id, 'trust_incident', incidentId, 'created_by_admin', { userId: target.id, type, severity });
          const incident = one('SELECT * FROM trust_incidents WHERE id=?', incidentId);
          return body.decision === 'proven' ? applyTrustIncidentDecision(incident, user, 'proven', body) : trustIncidentView(incident);
        });
        return sendJson(res, 201, { incident: result, user: publicUser(one('SELECT * FROM users WHERE id=?', target.id), { includeTrustReason: true }) });
      }
      const adminIncidentReview = pathname.match(/^\/api\/admin\/incidents\/([^/]+)\/review$/);
      if (method === 'POST' && adminIncidentReview) {
        const incident = one('SELECT * FROM trust_incidents WHERE id=?', adminIncidentReview[1]);
        if (!incident) throw httpError(404, 'الواقعة غير موجودة');
        const decision = String(body.decision || body.status || '');
        if (!['under_review','proven','rejected','resolved'].includes(decision)) throw httpError(422, 'قرار مراجعة الواقعة غير صحيح');
        const result = tx(() => {
          const reviewed = applyTrustIncidentDecision(incident, user, decision, body);
          if (incident.complaint_id && ['proven','rejected','resolved'].includes(decision)) {
            run('UPDATE complaints SET status=?, resolution_note=?, resolved_by=?, resolved_at=?, updated_at=? WHERE id=?',
              decision, String(body.note || '').trim(), user.id, nowIso(), nowIso(), incident.complaint_id);
          }
          return reviewed;
        });
        return sendJson(res, 200, { incident: result, user: publicUser(one('SELECT * FROM users WHERE id=?', incident.user_id), { includeTrustReason: true }) });
      }
      const adminComplaint = pathname.match(/^\/api\/admin\/complaints\/([^/]+)\/status$/);
      if (method === 'POST' && adminComplaint) {
        const status = body.status;
        if (!['open', 'reviewing', 'proven', 'rejected', 'resolved'].includes(status)) throw httpError(422, 'حالة شكوى غير صحيحة');
        const complaint = one('SELECT * FROM complaints WHERE id=?', adminComplaint[1]);
        if (!complaint) throw httpError(404, 'الشكوى غير موجودة');
        if (user.role === 'support' && !(hasCap(user, 'trust.manage')) && (status !== 'reviewing' || body.outcome)) throw httpError(403, 'خدمة العملاء تراجع الشكوى فقط، والقرار النهائي للإدارة');
        if (user.role === 'support' && complaint.assigned_to && complaint.assigned_to !== user.id) throw httpError(403, 'الشكوى مسندة لموظف دعم آخر');
        const terminal = ['proven','rejected','resolved'].includes(status);
        const note = String(body.note || '').trim().slice(0, 1000);
        if (terminal && note.length < 3) throw httpError(422, 'اكتب ملخص قرار الإدارة');
        const outcome = body.outcome || null;
        if (outcome && !['resume','cancel'].includes(outcome)) throw httpError(422, 'نتيجة النزاع غير صحيحة');
        const result = tx(() => {
          run(`UPDATE complaints SET status=?, resolution_note=?, resolution_outcome=?, resolved_by=?, resolved_at=?, first_response_at=COALESCE(first_response_at,?), assigned_to=COALESCE(assigned_to,?), assigned_at=COALESCE(assigned_at,?), updated_at=? WHERE id=?`,
            status, terminal ? note : complaint.resolution_note, outcome, terminal ? user.id : complaint.resolved_by,
            terminal ? nowIso() : complaint.resolved_at, nowIso(), user.role === 'support' ? user.id : complaint.assigned_to,
            user.role === 'support' ? nowIso() : complaint.assigned_at, nowIso(), complaint.id);
          let order = complaint.order_id ? one('SELECT * FROM orders WHERE id=?', complaint.order_id) : null;
          if (terminal && complaint.category === 'dispute' && order?.status === 'disputed') {
            const nextStatus = outcome === 'cancel' ? 'cancelled' : (order.pre_dispute_status || (order.captain_id ? 'captain_selected' : 'published'));
            run('UPDATE orders SET status=?, cancelled_by=?, pre_dispute_status=NULL, updated_at=? WHERE id=?',
              nextStatus, nextStatus === 'cancelled' ? user.id : order.cancelled_by, nowIso(), order.id);
            if (nextStatus === 'cancelled') run("UPDATE offers SET status='rejected', updated_at=? WHERE order_id=? AND status='pending'", nowIso(), order.id);
            run("UPDATE delivery_confirmation_codes SET status='superseded', updated_at=? WHERE order_id=? AND status IN ('frozen','locked')", nowIso(), order.id);
            audit(user.id, 'order', order.id, 'dispute_resolved', { complaintId: complaint.id, status, outcome: outcome || 'resume', nextStatus, note });
            order = one('SELECT * FROM orders WHERE id=?', order.id);
          }
          audit(user.id, 'complaint', complaint.id, `status:${status}`, { note: note || null, outcome });
          if (user.role !== 'support' && complaint.against_id) {
            const incident = createTrustIncidentFromComplaint(complaint);
            if (incident && terminal) applyTrustIncidentDecision(incident, user, status, { ...body, note });
            else if (incident && status === 'reviewing') applyTrustIncidentDecision(incident, user, 'under_review', { ...body, note: note || 'قيد مراجعة الإدارة' });
          }
          if (status === 'reviewing') notify(complaint.reporter_id, 'بدأت مراجعة الشكوى', 'شكواك قيد المراجعة الآن.', complaint.order_id);
          if (terminal) {
            notify(complaint.reporter_id, 'قرار الإدارة في الشكوى', note, complaint.order_id);
            if (complaint.against_id && complaint.against_id !== complaint.reporter_id) notify(complaint.against_id, 'قرار الإدارة في الشكوى', note, complaint.order_id);
          }
          return user.role === 'support' ? { complaint: supportComplaintView(one('SELECT * FROM complaints WHERE id=?', complaint.id)), order: order ? supportOrderView(order) : null } : { complaint: complaintView(one('SELECT * FROM complaints WHERE id=?', complaint.id)), order: order ? orderView(order, user) : null };
        });
        return sendJson(res, 200, { ok: true, ...result });
      }
    }

    throw httpError(404, 'المسار غير موجود');
  }

  // Expired temporary role grants are pruned on first authenticated use:
  // granted_roles/active_role are rewritten to the fallback and every device
  // session sitting in an expired role is demoted in place (the account
  // stays signed in as its base role; persistent-session rule preserved).
  function pruneExpiredRoleGrants(account) {
    if (!account) return account;
    const expired = expiredGrantedRoles(account);
    if (!expired.length) return account;
    const remaining = grantedRoles(account);
    const fallback = remaining.includes(account.active_role) ? account.active_role : baseRole(account);
    const expiries = activeRoleGrantExpiries(account, remaining);
    tx(() => {
      run('UPDATE users SET granted_roles=?, granted_role_expiries=?, active_role=?, multi_role_enabled=? WHERE id=?',
        remaining.length ? JSON.stringify(remaining) : null,
        Object.keys(expiries).length ? JSON.stringify(expiries) : null,
        fallback, remaining.length ? 1 : 0, account.id);
      run(`UPDATE sessions SET active_role=? WHERE user_id=? AND active_role IN (${expired.map(() => '?').join(',')})`,
        fallback, account.id, ...expired);
      audit(account.id, 'user', account.id, 'role_grant_expired', { roles: expired, fallbackRole: fallback });
    });
    return one('SELECT * FROM users WHERE id=?', account.id);
  }
  function authenticate(req) {
    const token = sessionToken(req);
    if (!token) return null;
    const session = one('SELECT * FROM sessions WHERE token_hash=?', sha256(token));
    if (!session || session.revoked_at) return null;
    const now = Date.now();
    const absoluteExpiry = Date.parse(session.created_at) + SESSION_ABSOLUTE_MS;
    if (absoluteExpiry <= now) { run('DELETE FROM sessions WHERE token_hash=?', session.token_hash); return null; }
    // Access expiry and 30-day idle are enforced here: the access credential
    // stops working and the client silently rotates it via the refresh
    // cookie/Keystore. The row survives access expiry so refresh can rotate;
    // refresh itself enforces idle + absolute before issuing anything.
    const accessExpiry = Date.parse(session.expires_at || session.last_seen_at || session.created_at);
    if (!(accessExpiry > now)) return null;
    if (now - Date.parse(session.last_seen_at || session.created_at) > SESSION_IDLE_MS) return null;
    let account = one('SELECT * FROM users WHERE id=?', session.user_id);
    if (account && account.status === 'suspended' && account.ban_until && Date.parse(account.ban_until) <= now && !account.closed_at) {
      run("UPDATE users SET status='active', ban_until=NULL, ban_reason=NULL WHERE id=?", account.id);
      account = one('SELECT * FROM users WHERE id=?', session.user_id);
    }
    if (!account || account.status !== 'active' || account.deleted_at || account.closed_at) {
      run('DELETE FROM sessions WHERE token_hash=?', session.token_hash);
      return null;
    }
    account = pruneExpiredRoleGrants(account);
    if (!session.last_seen_at || now - Date.parse(session.last_seen_at) > 60 * 60 * 1000) {
      run('UPDATE sessions SET last_seen_at=?, expires_at=? WHERE token_hash=?',
        nowIso(), new Date(Math.min(now + SESSION_IDLE_MS, absoluteExpiry)).toISOString(), session.token_hash);
    }
    const authed = withEffectiveRole(account, session.active_role);
    authed.sessionId = session.token_hash.slice(0, 16);
    return authed;
  }
  function issueSession(user, req) {
    const token = crypto.randomBytes(32).toString('base64url');
    const refreshToken = crypto.randomBytes(48).toString('base64url');
    const createdAt = nowIso();
    const absolute = Date.parse(createdAt) + SESSION_ABSOLUTE_MS;
    const deviceLabel = String(req?.headers?.['x-device-label'] || req?.headers?.['user-agent'] || 'جهاز').slice(0, 120);
    run(`INSERT INTO sessions(token_hash,user_id,expires_at,created_at,active_role,last_seen_at,refresh_hash,prev_refresh_hash,refresh_expires_at,device_label)
      VALUES(?,?,?,?,?,?,?,?,?,?)`, sha256(token), user.id,
      new Date(Math.min(Date.now() + SESSION_IDLE_MS, absolute)).toISOString(), createdAt, user.role, nowIso(),
      sha256(refreshToken), null, new Date(absolute).toISOString(), deviceLabel);
    return { token, refreshToken };
  }
  // Atomic compare-and-swap rotation of one device session: the row only
  // changes if it still holds exactly the access+refresh pair the caller
  // presented, so concurrent refresh/role-switch cannot fork the session or
  // resurrect a revoked one. The loser gets a retryable 409; the account
  // stays signed in and the client retries with the winner's credential.
  function rotateSession(user, req, existing) {
    if (!existing) throw httpError(409, 'جاري تحديث الجلسة، حاول مرة أخرى', 'session_rotation_conflict');
    const token = crypto.randomBytes(32).toString('base64url');
    const refreshToken = crypto.randomBytes(48).toString('base64url');
    const absolute = Date.parse(existing.created_at) + SESSION_ABSOLUTE_MS;
    const changed = run(`UPDATE sessions SET token_hash=?, refresh_hash=?, prev_refresh_hash=refresh_hash,
        expires_at=?, last_seen_at=?, active_role=?, refresh_expires_at=?
      WHERE token_hash=? AND refresh_hash IS ? AND user_id=?`,
      sha256(token), sha256(refreshToken),
      new Date(Math.min(Date.now() + SESSION_IDLE_MS, absolute)).toISOString(), nowIso(), user.role,
      new Date(absolute).toISOString(), existing.token_hash, existing.refresh_hash || null, user.id);
    if (!changed.changes) throw httpError(409, 'جاري تحديث الجلسة، حاول مرة أخرى', 'session_rotation_conflict');
    return { token, refreshToken };
  }
  // Browser JSON never carries the refresh credential; only the native
  // Bearer/Keystore path receives it in the body.
  function authPayload(req, user, token, refreshToken, points) {
    return { user, token, ...(nativeTokenClient(req) ? { refreshToken } : {}), points };
  }
  function sendAuth(res, rawUser, status, req) {
    const user = withEffectiveRole(pruneExpiredRoleGrants(rawUser));
    const { token, refreshToken } = issueSession(user, req);
    res.setHeader('Set-Cookie', [sessionCookie(req, token), refreshCookie(req, refreshToken)]);
    return sendJson(res, status, authPayload(req, publicUser(user), token, refreshToken, user.role === 'captain' ? pointState(user.id) : null));
  }
  function rateLimit(req, bucket, subject = '') {
    const config = RATE_LIMITS[bucket] || { limit: 100, windowMs: 15 * 60 * 1000 };
    // Forwarded headers are never trusted: only the socket peer counts as
    // the network dimension, so X-Forwarded-For cannot mint fresh buckets.
    const ip = String(req.socket?.remoteAddress || 'unknown').replace(/^::ffff:/, '');
    const subjectText = String(subject || '').trim().slice(0, 200);
    // Composite dimensions, each enforced durably: the subject (user /
    // identity / provider / user:order / user:device) survives IP rotation,
    // and subject+network stops one network hammering many subjects.
    // Anonymous buckets have only the network dimension. Keys are hashed;
    // no raw IP or subject is stored.
    const dimensions = subjectText
      ? [`subject:${subjectText}`, `network:${ip}:${subjectText}`]
      : [`network:${ip}:anonymous`];
    const now = Date.now();
    const windowStart = Math.floor(now / config.windowMs) * config.windowMs;
    const resetAt = windowStart + config.windowMs;
    // Bounded expiry cleanup only; active counters are never cleared.
    run(`WITH expired AS (
           SELECT bucket, key_hash, window_start FROM rate_limit_counters
           WHERE reset_at <= ? ORDER BY reset_at LIMIT 100)
         DELETE FROM rate_limit_counters
         WHERE (bucket, key_hash, window_start) IN (SELECT bucket, key_hash, window_start FROM expired)`, now);
    let highest = 0;
    for (const dimension of dimensions) {
      const row = one(`INSERT INTO rate_limit_counters(bucket,key_hash,window_start,count,reset_at,updated_at)
        VALUES(?,?,?,1,?,?)
        ON CONFLICT(bucket,key_hash,window_start)
        DO UPDATE SET count=count+1, updated_at=excluded.updated_at
        RETURNING count`, bucket, sha256(`${bucket}:${dimension}`), windowStart, resetAt, now);
      highest = Math.max(highest, Number(row.count));
    }
    req.rateLimit = {
      limit: config.limit,
      remaining: Math.max(0, config.limit - highest),
      reset: Math.ceil(resetAt / 1000),
    };
    if (highest > config.limit) {
      const error = httpError(429, 'محاولات كثيرة، حاول لاحقًا');
      error.code = 'rate_limited';
      error.retryAfter = Math.max(1, Math.ceil((resetAt - now) / 1000));
      error.rateLimit = req.rateLimit;
      throw error;
    }
    return req.rateLimit;
  }

  const server = http.createServer(async (req, res) => {
    req.requestId = /^[A-Za-z0-9._-]{8,80}$/.test(String(req.headers['x-request-id'] || ''))
      ? String(req.headers['x-request-id']) : crypto.randomUUID();
    req.startedAt = Date.now();
    try {
      setSecurityHeaders(req, res);
      if (req.method === 'OPTIONS') {
        if (req.headers.origin && !allowedCorsOrigin(req.headers.origin)) return sendJson(res, 403, { error: 'مصدر الطلب غير مسموح', code: 'origin_not_allowed' });
        res.writeHead(204); return res.end();
      }
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
      return serveStatic(req, res, url.pathname);
    } catch (error) {
      const status = error.status || 500;
      if (error.retryAfter) res.setHeader('Retry-After', String(error.retryAfter));
      if (error.rateLimit) {
        res.setHeader('X-RateLimit-Limit', String(error.rateLimit.limit));
        res.setHeader('X-RateLimit-Remaining', String(error.rateLimit.remaining));
        res.setHeader('X-RateLimit-Reset', String(error.rateLimit.reset));
      }
      if (status >= 500) console.error(JSON.stringify({
        level: 'error', requestId: req.requestId, method: req.method,
        path: String(req.url || '').split('?')[0], status,
        durationMs: Date.now() - req.startedAt, code: error.code || 'internal_error', error: error.message,
      }));
      return sendJson(res, status, { error: publicErrorMessage(error, status), requestId: req.requestId, ...(error.code ? { code: error.code } : {}), ...(error.orderSuspension ? { orderSuspension: error.orderSuspension } : {}), ...(error.deliveryConfirmation ? { deliveryConfirmation: error.deliveryConfirmation } : {}), ...(error.config ? { config: error.config } : {}), ...(error.blockers ? { blockers: error.blockers } : {}), ...(error.missingDocuments ? { missingDocuments: error.missingDocuments, documentStatuses: error.documentStatuses } : {}) });
    }
  });
  server.db = db;
  server.cleanupExpiredNominatimCache = cleanupExpiredNominatimCache;
  server.processNotificationDeliveries = processNotificationDeliveries;
  const nominatimCleanupTimer = setInterval(() => {
    try { cleanupExpiredNominatimCache(true); } catch (error) {
      console.error(JSON.stringify({ level: 'error', code: error?.code || 'nominatim_cache_cleanup_failed',
        error: 'Nominatim cache cleanup failed' }));
    }
  }, NOMINATIM_CACHE_CLEANUP_MS);
  nominatimCleanupTimer.unref?.();
  server.once('close', () => clearInterval(nominatimCleanupTimer));
  const pushWorkerIntervalMs = Number(options.pushWorkerIntervalMs ?? env.FCM_WORKER_INTERVAL_MS ?? 60000);
  if (providerAdapters.status.push.configured && pushWorkerIntervalMs > 0) {
    const timer = setInterval(() => {
      processNotificationDeliveries().catch((error) => console.error(JSON.stringify({
        level: 'error', code: error?.code || 'fcm_worker_failed', error: 'FCM outbox processing failed',
      })));
    }, Math.max(5000, pushWorkerIntervalMs));
    timer.unref?.();
    server.once('close', () => clearInterval(timer));
  }
  return server;
}

function publicErrorMessage(error, status) {
  const text = String(error?.message || '').trim();
  const technical = /(auth\/|firebase|internal-error|typeerror|referenceerror|syntaxerror|failed to fetch|undefined|stack|sql|sqlite|exception|not-object|unexpected token)/i;
  if (status >= 500 || !text || technical.test(text) || !/[\u0600-\u06FF]/.test(text)) {
    return status >= 500 ? 'الخدمة مش متاحة دلوقتي. جرّب تاني بعد لحظات.' : 'حصلت مشكلة. جرّب تاني.';
  }
  return text.slice(0, 220);
}
function httpError(status, message, code) { const error = new Error(message); error.status = status; if (code) error.code = code; return error; }
function bearerToken(req) {
  const header = req.headers.authorization || '';
  return header.startsWith('Bearer ') ? header.slice(7) : null;
}
function cookieValue(req, name) {
  const cookies = String(req.headers.cookie || '').split(';').map((c) => c.trim());
  const found = cookies.find((c) => c.startsWith(`${name}=`));
  return found ? decodeURIComponent(found.slice(name.length + 1)) : null;
}
function sessionCookieValue(req) {
  return cookieValue(req, SESSION_COOKIE) || cookieValue(req, LEGACY_SESSION_COOKIE);
}
function sessionToken(req) { return bearerToken(req) || sessionCookieValue(req); }
function requestIsSecure(req) {
  // Forwarded proto headers are not trusted; production is HTTPS by policy.
  return process.env.NODE_ENV === 'production' || Boolean(req?.socket?.encrypted);
}
// __Host- prefix (Secure + Path=/ + no Domain) wherever the transport is
// HTTPS; plain name only for local HTTP development, where __Host- is
// rejected by browsers. Legacy cookie is still read once for migration.
function sessionCookie(req, token) {
  const secure = requestIsSecure(req);
  const name = secure ? SESSION_COOKIE : LEGACY_SESSION_COOKIE;
  return `${name}=${token}; HttpOnly; Path=/; Max-Age=${SESSION_ABSOLUTE_MS / 1000}; SameSite=Lax${secure ? '; Secure' : ''}`;
}
function refreshCookieValue(req) { return cookieValue(req, REFRESH_COOKIE) || cookieValue(req, LEGACY_REFRESH_COOKIE); }
function refreshCookie(req, token) {
  const secure = requestIsSecure(req);
  const name = secure ? REFRESH_COOKIE : LEGACY_REFRESH_COOKIE;
  return `${name}=${token}; HttpOnly; Path=/; Max-Age=${REFRESH_ABSOLUTE_MS / 1000}; SameSite=Lax${secure ? '; Secure' : ''}`;
}
function clearSessionCookies(req) {
  const secure = requestIsSecure(req);
  return [
    `${SESSION_COOKIE}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax; Secure`,
    `${LEGACY_SESSION_COOKIE}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax${secure ? '; Secure' : ''}`,
    `${REFRESH_COOKIE}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax; Secure`,
    `${LEGACY_REFRESH_COOKIE}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax${secure ? '; Secure' : ''}`,
  ];
}
function readRawBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = []; let rejected = false;
    req.on('data', (chunk) => {
      if (rejected) return;
      size += chunk.length;
      if (size > 3_500_000) { rejected = true; reject(httpError(413, 'حجم الطلب كبير جدًا')); }
      else chunks.push(chunk);
    });
    req.on('end', () => { if (!rejected) resolve(Buffer.concat(chunks).toString('utf8')); });
    req.on('error', reject);
  });
}
function parseJsonBody(rawBody) {
  try {
    const parsed = JSON.parse(rawBody);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not-object');
    return parsed;
  } catch { throw httpError(400, 'البيانات المرسلة غير صحيحة'); }
}
async function readRawBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = []; let rejected = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 3_500_000 && !rejected) { rejected = true; reject(httpError(413, 'حجم الطلب كبير جدًا')); }
      else if (!rejected) chunks.push(chunk);
    });
    req.on('end', () => { if (!rejected) resolve(Buffer.concat(chunks).toString('utf8')); });
    req.on('error', reject);
  });
}
function parseJsonBody(rawBody) {
  try { return JSON.parse(rawBody); } catch { throw httpError(400, 'البيانات المرسلة غير صحيحة'); }
}
function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store', ...extraHeaders });
  res.end(body);
}
function setSecurityHeaders(req, res) {
  const isApi = String(req.url || '').startsWith('/api/');
  res.setHeader('X-Request-Id', req.requestId || crypto.randomUUID());
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(self), camera=(self), microphone=(), payment=(), usb=()');
  res.setHeader('Content-Security-Policy', isApi ? API_CSP : WEB_CSP);
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  if (req.socket?.encrypted || process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  const origin = allowedCorsOrigin(req.headers.origin);
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Request-Id, Idempotency-Key, X-Ingobia-Client');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Expose-Headers', 'X-Request-Id, Retry-After, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset');
    res.setHeader('Vary', 'Origin');
  }
}

function serveStatic(req, res, pathname) {
  const clean = pathname === '/' ? '/index.html' : pathname;
  const filePath = path.normalize(path.join(PUBLIC_DIR, clean));
  if (!filePath.startsWith(PUBLIC_DIR)) return sendJson(res, 403, { error: 'ممنوع' });
  const target = fs.existsSync(filePath) && fs.statSync(filePath).isFile() ? filePath : path.join(PUBLIC_DIR, 'index.html');
  const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
  const content = fs.readFileSync(target);
  res.writeHead(200, { 'Content-Type': types[path.extname(target)] || 'application/octet-stream', 'Cache-Control': target.endsWith('index.html') || target.endsWith('sw.js') ? 'no-cache' : 'public, max-age=3600, stale-while-revalidate=86400' });
  res.end(req.method === 'HEAD' ? undefined : content);
}

if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '0.0.0.0';
  createApp().listen(port, host, () => console.log(`انجوبيا تعمل على http://${host}:${port}`));
}

module.exports = { createApp, initDb, verifyFirebaseGoogleIdToken, allowedCorsOrigin, mutationOriginAllowed, isNativeTokenClient, SESSION_IDLE_MS, SESSION_ABSOLUTE_MS, REFRESH_ABSOLUTE_MS, CAPABILITY_CATALOG, ROLE_CAPABILITY_DEFAULTS, APP_VERSION, RATE_LIMITS, providers };
