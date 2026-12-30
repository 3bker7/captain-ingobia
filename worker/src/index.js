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
export const DEFAULT_FEE_TIERS = [
  { minFare: 30, maxFare: 49, fee: 0 },
  { minFare: 50, maxFare: 100, fee: 10 },
  { minFare: 101, maxFare: 200, fee: 15 },
];
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30;
const MAX_JSON_BYTES = 3_500_000;
const rateBuckets = new Map();
export const APP_VERSION = '0.1.0';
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
};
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
  for (const key of ['pickupLat', 'pickupLng', 'dropoffLat', 'dropoffLng']) {
    if (input[key] !== undefined && input[key] !== null && input[key] !== ''
      && !Number.isFinite(Number(input[key]))) {
      errors.push('إحداثيات الموقع غير صحيحة');
      break;
    }
  }
  return {
    ok: errors.length === 0, errors, purchaseEstimate, proposedFare,
    passengerCount, vehiclePreference, vehicleType, stops, passengerGender, passengerRelationship, passengerName, passengerPhone, recipientName, recipientPhone,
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
  if (nums.some((n) => !Number.isFinite(n))) return null;
  const [lat1, lng1, lat2, lng2] = nums;
  const rad = (deg) => (deg * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(6371 * 2 * Math.asin(Math.sqrt(h)) * 100) / 100;
}
export function captainScore(stats = {}) {
  const completed = Number(stats.completedOrders || 0);
  if (completed < RANKING_MIN_COMPLETED) return null;
  return Math.round((
    Math.min(completed, 500) * 0.35
    + Number(stats.averageRating || 0) * 18
    + (stats.onTimeRate === undefined ? 1 : Number(stats.onTimeRate)) * 20
    - Number(stats.cancellationRate || 0) * 35
    - Number(stats.provenComplaints || 0) * 8
  ) * 100) / 100;
}
export function customerScore(stats = {}) {
  return Math.round((
    Math.min(Number(stats.completedOrders || 0), 300) * 0.3
    + Number(stats.averageRating || 0) * 16
    - Number(stats.cancellationRate || 0) * 30
    - Number(stats.provenComplaints || 0) * 8
  ) * 100) / 100;
}
export function allowedCorsOrigin(origin, env = {}) {
  if (!origin) return null;
  const configured = String(env.CORS_ALLOWED_ORIGINS || '').split(',').map((v) => v.trim()).filter(Boolean);
  if (origin === 'https://ingobia.pages.dev' || configured.includes(origin)) return origin;
  try {
    const url = new URL(origin);
    if ((url.hostname === 'localhost' || url.hostname === '127.0.0.1')
      && (url.protocol === 'http:' || url.protocol === 'https:')) return origin;
  } catch { /* invalid origin */ }
  return null;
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
async function fetchFirebaseJwks(fetchImpl = fetch) {
  if (firebaseJwksCache.keys && Date.now() < firebaseJwksCache.expiresAt) return firebaseJwksCache.keys;
  const response = await fetchImpl(FIREBASE_JWKS_URL, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw googleAuthError('تعذر التحقق من حساب Google الآن');
  const body = await response.json();
  if (!Array.isArray(body.keys)) throw googleAuthError();
  const maxAge = Number(String(response.headers.get('cache-control') || '').match(/max-age=(\d+)/)?.[1] || 3600);
  firebaseJwksCache = { keys: body.keys, expiresAt: Date.now() + Math.max(60, maxAge) * 1000 };
  return body.keys;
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
  const keys = options.jwks || await fetchFirebaseJwks(options.fetchImpl);
  const jwk = keys.find((key) => key.kid === header.kid && key.kty === 'RSA');
  if (!jwk) throw googleAuthError();
  let valid = false;
  try {
    const publicKey = await crypto.subtle.importKey(
      'jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify'],
    );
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

// Provider-ready boundaries. Mirrors src/providers.js; no vendor calls or
// fake success until a real adapter + account credentials exist.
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
      adapterImplemented: false, mode: pushConfigured ? 'provider_pending_adapter' : 'in_app_notifications_only',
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
    : ['failed','cancelled','canceled','rejected','declined'].includes(rawStatus) ? 'rejected'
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

const newId = (prefix) => `${prefix}_${crypto.randomUUID()}`;
const referralCode = () => `ING-${bytesToHex(crypto.getRandomValues(new Uint8Array(4))).toUpperCase()}`;
function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}
const cleanParams = (params) => params.map((value) => (value === undefined ? null : value));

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

async function ensureSeedData(db, env) {
  const tiers = [
    ['tier_default_30_49', 30, 49, 0],
    ['tier_default_50_100', 50, 100, 10],
    ['tier_default_101_200', 101, 200, 15],
  ];
  await db.run(`CREATE TABLE IF NOT EXISTS auth_identities (
    provider TEXT NOT NULL, subject TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id), email TEXT NOT NULL,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    PRIMARY KEY(provider, subject), UNIQUE(provider, user_id)
  )`);
  await db.run(`CREATE TABLE IF NOT EXISTS safety_violations (
    id TEXT PRIMARY KEY, captain_id TEXT NOT NULL REFERENCES users(id), order_id TEXT REFERENCES orders(id),
    type TEXT NOT NULL, reason TEXT NOT NULL, suspended_until TEXT NOT NULL, created_at TEXT NOT NULL
  )`);
  await db.run(`CREATE TABLE IF NOT EXISTS provider_events (
    id TEXT PRIMARY KEY, provider TEXT NOT NULL, event_id TEXT NOT NULL,
    event_type TEXT NOT NULL, entity_type TEXT, entity_id TEXT,
    payload_hash TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'received',
    received_at TEXT NOT NULL, processed_at TEXT, UNIQUE(provider,event_id))`);
  await db.run(`CREATE TABLE IF NOT EXISTS phone_verification_challenges (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
    phone_e164 TEXT NOT NULL, phone_hash TEXT NOT NULL, code_hash TEXT,
    provider TEXT, provider_message_id TEXT, status TEXT NOT NULL DEFAULT 'pending_provider',
    attempts INTEGER NOT NULL DEFAULT 0, max_attempts INTEGER NOT NULL DEFAULT 5,
    expires_at TEXT NOT NULL, verified_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
  await db.run(`CREATE TABLE IF NOT EXISTS push_devices (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
    provider TEXT NOT NULL DEFAULT 'fcm', platform TEXT NOT NULL,
    token TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, status TEXT NOT NULL DEFAULT 'active',
    last_seen_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
  await db.run(`CREATE TABLE IF NOT EXISTS notification_deliveries (
    id TEXT PRIMARY KEY, notification_id TEXT NOT NULL REFERENCES notifications(id),
    user_id TEXT NOT NULL REFERENCES users(id), device_id TEXT REFERENCES push_devices(id),
    channel TEXT NOT NULL DEFAULT 'fcm', status TEXT NOT NULL DEFAULT 'pending_provider',
    provider_message_id TEXT, attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at TEXT, last_error TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(notification_id,device_id,channel))`);
  await db.run(`CREATE TABLE IF NOT EXISTS saved_passengers (
    id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id), name TEXT NOT NULL,
    relationship TEXT NOT NULL, gender TEXT NOT NULL, phone TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`);
  for (const [table, column, definition] of [
    ['users', 'gender', 'TEXT'], ['users', 'order_suspended_until', 'TEXT'],
    ['users', 'suspension_reason', 'TEXT'], ['users','phone_verified_at','TEXT'],
    ['users','phone_verification_status',"TEXT NOT NULL DEFAULT 'unverified'"],
    ['point_purchases','provider','TEXT'], ['point_purchases','provider_checkout_id','TEXT'],
    ['point_purchases','provider_status','TEXT'], ['point_purchases','currency',"TEXT NOT NULL DEFAULT 'EGP'"],
    ['point_purchases','idempotency_key','TEXT'], ['point_purchases','checkout_url','TEXT'],
    ['point_purchases','expires_at','TEXT'], ['point_purchases','confirmed_at','TEXT'],
    ['orders', 'ride_vehicle_type', 'TEXT'],
    ['orders', 'preferred_captain_gender', "TEXT DEFAULT 'any'"], ['orders','passenger_gender','TEXT'], ['orders','passenger_relationship','TEXT'], ['orders','passenger_name','TEXT'], ['orders','passenger_phone','TEXT'], ['orders','recipient_name','TEXT'], ['orders','recipient_phone','TEXT'], ['orders','pre_dispute_status','TEXT'],
    ['users','verification_document_reference','TEXT'], ['users','verification_note','TEXT'],
    ['users','verification_reviewed_at','TEXT'], ['users','verification_reviewed_by','TEXT'],
    ['notifications','read_at','TEXT'], ['complaints','resolution_note','TEXT'],
    ['complaints','resolution_outcome','TEXT'], ['complaints','resolved_by','TEXT'], ['complaints','resolved_at','TEXT'],
  ]) {
    const columns = await db.all(`PRAGMA table_info(${table})`);
    if (!columns.some((c) => c.name === column)) {
      await db.run(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  }
  await db.batch([
    ['CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at)', []],
    ['CREATE INDEX IF NOT EXISTS idx_audit_entity_created ON audit_log(entity, entity_id, created_at DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_orders_customer_created ON orders(customer_id, created_at DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_orders_captain_created ON orders(captain_id, created_at DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_orders_status_created ON orders(status, created_at DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_notifications_user_created ON notifications(user_id, created_at DESC)', []],
    ['CREATE UNIQUE INDEX IF NOT EXISTS idx_point_purchases_idempotency ON point_purchases(idempotency_key) WHERE idempotency_key IS NOT NULL', []],
    ['CREATE INDEX IF NOT EXISTS idx_provider_events_entity ON provider_events(entity_type,entity_id,received_at DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_phone_challenges_user ON phone_verification_challenges(user_id,created_at DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_push_devices_user ON push_devices(user_id,status)', []],
    ['CREATE INDEX IF NOT EXISTS idx_notification_deliveries_status ON notification_deliveries(status,next_attempt_at)', []],
  ]);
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
    headers['Access-Control-Allow-Headers'] = 'Content-Type, Authorization, X-Request-Id, Idempotency-Key';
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
  try { return JSON.parse(text); } catch { throw httpError(400, 'JSON غير صحيح'); }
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
function rateLimit(request, bucket, subject = '') {
  // Best effort only: Workers isolates are ephemeral and distributed. Use
  // Cloudflare WAF/rate-limit rules for a global production limit.
  const config = RATE_LIMITS[bucket] || { limit: 100, windowMs: 15 * 60 * 1000 };
  const ip = request.headers.get('CF-Connecting-IP')
    || request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim()
    || 'local';
  const key = `${bucket}:${ip}:${subject}`;
  const now = Date.now();
  const current = rateBuckets.get(key) || { count: 0, reset: now + config.windowMs };
  if (now > current.reset) {
    current.count = 0;
    current.reset = now + config.windowMs;
  }
  current.count += 1;
  rateBuckets.set(key, current);
  if (rateBuckets.size > 10_000) {
    for (const [candidate, value] of rateBuckets) if (now > value.reset) rateBuckets.delete(candidate);
    if (rateBuckets.size > 10_000) rateBuckets.clear();
  }
  const info = {
    limit: config.limit,
    remaining: Math.max(0, config.limit - current.count),
    reset: Math.ceil(current.reset / 1000),
  };
  if (current.count > config.limit) {
    const error = httpError(429, 'محاولات كثيرة، حاول لاحقًا');
    error.code = 'rate_limited';
    error.retryAfter = Math.max(1, Math.ceil((current.reset - now) / 1000));
    error.rateLimit = info;
    throw error;
  }
  return info;
}

class ApiContext {
  constructor(request, env) {
    this.request = request;
    this.env = env || {};
    this.db = new Db(this.env.DB);
    this.user = null;
    this._feeTiers = null;
    this.providers = providerStatus(this.env);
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
      nextAction: purchase.status !== 'pending' ? 'none' : purchase.checkout_url ? 'redirect_to_provider' : 'awaiting_confirmation',
    } };
  }
  async confirmPointPurchase(purchase, actorId, method, reference = null) {
    const changed = await this.db.run(`UPDATE point_purchases
      SET status='confirmed', confirmed_by=?, payment_reference=COALESCE(?,payment_reference),
          provider_status=?, confirmed_at=?, updated_at=? WHERE id=? AND status='pending'`,
      actorId, reference, method, nowIso(), nowIso(), purchase.id);
    if (!changesOf(changed)) return false;
    await this.db.batch([
      [`INSERT INTO point_wallets VALUES(?,?) ON CONFLICT(captain_id) DO UPDATE SET balance=balance+excluded.balance`,
        [purchase.captain_id, purchase.points]],
      [`INSERT OR IGNORE INTO ledger VALUES(?,?,?,?,?,?,?,?)`,
        [newId('led'), purchase.captain_id, null, 'negotiation_points_purchase', purchase.amount,
          `point_purchase:${purchase.id}`, JSON.stringify({ points: purchase.points, method }), nowIso()]],
    ]);
    await this.notify(purchase.captain_id, 'تمت إضافة نقاط التفاوض', `أُضيفت ${purchase.points} نقطة إلى رصيدك.`);
    return true;
  }
  async flag(userId, orderId, reason, severity = 'medium') {
    await this.db.run(
      'INSERT INTO fraud_flags VALUES(?,?,?,?,?,?,?)',
      newId('flg'), userId, orderId, reason, severity, 'open', nowIso(),
    );
  }
  csvCell(value) {
    let text = value === null || value === undefined ? '' : String(value);
    if (/^[=+\-@]/.test(text)) text = `'${text}`;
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
  async userStats(userId) {
    const [completed, customerCompleted, assigned, cancelled, rating, proven, timed] = await Promise.all([
      this.db.one("SELECT COUNT(*) c FROM orders WHERE captain_id=? AND status='completed'", userId),
      this.db.one("SELECT COUNT(*) c FROM orders WHERE customer_id=? AND status='completed'", userId),
      this.db.one('SELECT COUNT(*) c FROM orders WHERE captain_id=?', userId),
      this.db.one("SELECT COUNT(*) c FROM orders WHERE captain_id=? AND status='cancelled'", userId),
      this.db.one('SELECT AVG(stars) a, COUNT(*) c FROM ratings WHERE ratee_id=?', userId),
      this.db.one("SELECT COUNT(*) c FROM complaints WHERE against_id=? AND status='proven'", userId),
      this.db.all(`SELECT promised_minutes, created_at, completed_at FROM orders
        WHERE captain_id=? AND status='completed' AND promised_minutes IS NOT NULL AND completed_at IS NOT NULL`, userId),
    ]);
    const onTimeRate = timed.length
      ? timed.filter((o) => (new Date(o.completed_at) - new Date(o.created_at)) / 60000 <= o.promised_minutes).length / timed.length
      : 1;
    return {
      completedOrders: completed.c,
      customerCompletedOrders: customerCompleted.c,
      averageRating: rating.a ? Math.round(rating.a * 100) / 100 : 0,
      ratingsCount: rating.c,
      cancellationRate: assigned.c ? cancelled.c / assigned.c : 0,
      onTimeRate,
      provenComplaints: proven.c,
    };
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
  async publicUser(user) {
    if (!user) return null;
    const stats = await this.userStats(user.id);
    return {
      id: user.id, role: user.role, name: user.name,
      phone: String(user.phone || '').startsWith('google:') ? '' : user.phone,
      needsPhone: String(user.phone || '').startsWith('google:'),
      phoneVerified: Boolean(user.phone_verified_at),
      phoneVerificationStatus: user.phone_verification_status || 'unverified',
      phoneVerifiedAt: user.phone_verified_at || null,
      authProvider: (await this.db.one(
        'SELECT provider FROM auth_identities WHERE user_id=?', user.id,
      ))?.provider || 'password',
      email: user.email,
      status: user.status, verificationStatus: user.verification_status, verificationNote: user.verification_note || null, verificationDocumentReference: user.verification_document_reference || null, verificationReviewedAt: user.verification_reviewed_at || null,
      vehicleType: user.vehicle_type, vehiclePlate: user.vehicle_plate,
      gender: user.gender || null, needsGender: !this.validGender(user.gender),
      orderSuspension: this.orderSuspension(user),
      referralCode: user.referral_code, feeExemptOrders: user.fee_exempt_orders,
      createdAt: user.created_at, stats,
      rankingScore: user.role === 'captain' ? captainScore(stats) : customerScore(stats),
      rankingEligible: user.role === 'captain' && stats.completedOrders >= RANKING_MIN_COMPLETED,
    };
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
  async offerView(offer) {
    const captain = await this.db.one('SELECT * FROM users WHERE id=?', offer.captain_id);
    const fee = feeForFare(offer.fare, await this.feeTiers());
    const stats = captain ? await this.userStats(captain.id) : null;
    return {
      id: offer.id, orderId: offer.order_id, captainId: offer.captain_id,
      captain: captain ? {
        id: captain.id, name: captain.name, vehicleType: captain.vehicle_type,
        vehiclePlate: captain.vehicle_plate,
        stats, rankingEligible: stats.completedOrders >= RANKING_MIN_COMPLETED,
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
    const [customerStats, captainStats, offers] = await Promise.all([
      customer ? this.userStats(customer.id) : null,
      captain ? this.userStats(captain.id) : null,
      Promise.all(offerRows.map((offer) => this.offerView(offer))),
    ]);
    return {
      id: order.id, type: order.type, status: order.status,
      customer: customer ? {
        id: customer.id, name: customer.name,
        phone: viewer && (viewer.id === customer.id || viewer.id === order.captain_id || viewer.role === 'admin') ? (String(customer.phone || '').startsWith('google:') ? '' : customer.phone) : undefined,
        stats: customerStats,
      } : null,
      captain: captain ? {
        id: captain.id, name: captain.name,
        phone: viewer && (viewer.id === captain.id || viewer.id === order.customer_id || viewer.role === 'admin') ? (String(captain.phone || '').startsWith('google:') ? '' : captain.phone) : undefined,
        vehicleType: captain.vehicle_type,
        vehiclePlate: captain.vehicle_plate, vehiclePlate: captain.vehicle_plate, stats: captainStats,
      } : null,
      placeName: order.place_name, pickupAddress: order.pickup_address, dropoffAddress: order.dropoff_address,
      pickupLat: order.pickup_lat, pickupLng: order.pickup_lng,
      dropoffLat: order.dropoff_lat, dropoffLng: order.dropoff_lng,
      distanceKm: haversineKm(order.pickup_lat, order.pickup_lng, order.dropoff_lat, order.dropoff_lng),
      details: order.details, quantity: order.quantity, notes: order.notes,
      passengerCount: order.passenger_count, vehiclePreference: order.vehicle_preference,
      vehicleType: order.ride_vehicle_type || (order.type === 'ride' ? 'taxi' : null), preferredCaptainGender: order.preferred_captain_gender || 'any',
      passengerGender: order.type === 'ride' && ((order.ride_vehicle_type || 'taxi') === 'motorcycle' || (viewer && (viewer.id === order.customer_id || viewer.id === order.captain_id || viewer.role === 'admin'))) ? this.passengerGenderOf(order, customer) : null,
      passengerRelationship: viewer && (viewer.id === order.customer_id || viewer.id === order.captain_id || viewer.role === 'admin') ? order.passenger_relationship : null,
      passengerName: viewer && (viewer.id === order.customer_id || viewer.id === order.captain_id || viewer.role === 'admin') ? order.passenger_name : null,
      passengerPhone: viewer && (viewer.id === order.customer_id || viewer.id === order.captain_id || viewer.role === 'admin') ? order.passenger_phone : null,
      recipientName: viewer && (viewer.id === order.customer_id || viewer.id === order.captain_id || viewer.role === 'admin') ? order.recipient_name : null,
      recipientPhone: viewer && (viewer.id === order.customer_id || viewer.id === order.captain_id || viewer.role === 'admin') ? order.recipient_phone : null,
      stops: order.stops,
      purchaseEstimate: order.purchase_estimate, proposedFare: order.proposed_fare, finalFare: order.final_fare,
      actualPurchaseAmount: order.actual_purchase_amount, invoiceData: order.invoice_data,
      substituteText: order.substitute_text, priceApprovalStatus: order.price_approval_status,
      platformFee: order.platform_fee, standardPlatformFee: order.standard_platform_fee,
      feeExemptApplied: Boolean(order.fee_exempt_applied),
      estimatedCustomerTotal: money((order.type === 'ride' ? 0 : order.purchase_estimate) + (order.final_fare || order.proposed_fare)),
      offers, createdAt: order.created_at, updatedAt: order.updated_at, completedAt: order.completed_at,
    };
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
  async maybeGrantReferral(captainId) {
    const captain = await this.db.one('SELECT * FROM users WHERE id=?', captainId);
    if (!captain || !captain.referred_by || captain.verification_status !== 'verified') return false;
    if (await this.db.one('SELECT id FROM referral_rewards WHERE referred_id=?', captainId)) return false;
    const completed = await this.db.one(
      "SELECT COUNT(*) c FROM orders WHERE captain_id=? AND status='completed'", captainId,
    );
    if (completed.c < 1) return false;
    const referrer = await this.db.one(
      'SELECT * FROM users WHERE id=? AND role=?', captain.referred_by, 'captain',
    );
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
  async authenticate() {
    const token = bearerToken(this.request) || cookieValue(this.request, 'ingobia_session');
    if (!token) return null;
    const session = await this.db.one(
      'SELECT * FROM sessions WHERE token_hash=? AND expires_at>?', await sha256Hex(token), nowIso(),
    );
    this.user = session ? await this.db.one('SELECT * FROM users WHERE id=?', session.user_id) : null;
    return this.user;
  }
  async sendAuth(user, status) {
    const token = base64Url(crypto.getRandomValues(new Uint8Array(32)));
    const expires = new Date(Date.now() + SESSION_TTL_MS).toISOString();
    await this.db.run(
      'INSERT INTO sessions VALUES(?,?,?,?)', await sha256Hex(token), user.id, expires, nowIso(),
    );
    const secure = new URL(this.request.url).protocol === 'https:' ? '; Secure' : '';
    return json(this.request, status, {
      user: await this.publicUser(user),
      token,
      points: user.role === 'captain' ? await this.pointState(user.id) : null,
    }, {
      'Set-Cookie': `ingobia_session=${token}; HttpOnly; Path=/; Max-Age=${SESSION_TTL_MS / 1000}; SameSite=Lax${secure}`,
    });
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
    return new Response(null, { status: 204, headers: corsHeaders(request, env) });
  }
  if (!pathname.startsWith('/api/')) {
    return json(request, 404, { error: 'المسار غير موجود' });
  }

  const ctx = new ApiContext(request, env);
  await ensureSeedData(ctx.db, ctx.env);
  const rawBody = ['POST', 'PUT', 'PATCH'].includes(method) ? await readRawBody(request) : '';
  let body = parseJsonBody(rawBody);
  await ctx.authenticate();
  const user = ctx.user;

  if (method === 'GET' && (pathname === '/api/health' || pathname === '/api/version')) {
    const started = Date.now();
    let database = 'ok';
    try { await ctx.db.one('SELECT 1 AS ok'); } catch { database = 'error'; }
    return json(request, database === 'ok' ? 200 : 503, {
      ok: database === 'ok', status: database === 'ok' ? 'ok' : 'degraded',
      app: 'انجوبيا', version: env.APP_VERSION || APP_VERSION,
      build: env.BUILD_SHA || env.GIT_SHA || null,
      environment: env.ENVIRONMENT || 'production',
      database, databaseLatencyMs: Date.now() - started,
      time: nowIso(), timezone: 'Africa/Cairo', requestId: requestIds.get(request),
    }, {}, env);
  }
  if (method === 'GET' && pathname === '/api/config') {
    const tiers = await ctx.feeTiers();
    return json(request, 200, {
      appName: 'انجوبيا', version: env.APP_VERSION || APP_VERSION, build: env.BUILD_SHA || env.GIT_SHA || null,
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
      googleSignInConfigured: true,
    });
  }


  const paymentWebhook = pathname.match(/^\/api\/webhooks\/payment\/([a-z0-9_-]+)$/i);
  if (method === 'POST' && paymentWebhook) {
    rateLimit(request, 'webhook', paymentWebhook[1].toLowerCase());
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
    if (purchase && purchase.status === 'pending') {
      const amountMatches = event.amount !== null && Math.abs(event.amount - purchase.amount) < 0.005;
      const currencyMatches = event.currency === (purchase.currency || 'EGP');
      if (event.status === 'confirmed' && amountMatches && currencyMatches) {
        outcome = await ctx.confirmPointPurchase(purchase, null, 'provider_webhook', event.providerCheckoutId) ? 'processed' : 'ignored';
      } else if (event.status === 'rejected') {
        const changed = await ctx.db.run("UPDATE point_purchases SET status='rejected', provider_status='provider_rejected', updated_at=? WHERE id=? AND status='pending'", nowIso(), purchase.id);
        outcome = changesOf(changed) ? 'processed' : 'ignored';
      } else if (event.status === 'pending') {
        await ctx.db.run("UPDATE point_purchases SET provider_status='pending_provider', updated_at=? WHERE id=? AND status='pending'", nowIso(), purchase.id);
        outcome = 'processed';
      } else { outcome = 'rejected_mismatch'; await ctx.flag(purchase.captain_id, null, 'Payment webhook amount/currency mismatch', 'high'); }
    }
    await ctx.db.run('UPDATE provider_events SET status=?, processed_at=? WHERE id=?', outcome, nowIso(), eventRowId);
    await ctx.audit(null, 'provider_event', eventRowId, `payment_webhook_${outcome}`, { provider, eventId: event.eventId, purchaseId: purchase?.id || null, status: event.status });
    return json(request, 200, { ok: true, duplicate: false, status: outcome, purchaseId: purchase?.id || null });
  }

  if (method === 'POST' && pathname === '/api/auth/register') {
    rateLimit(request, 'register');
    const role = body.role;
    if (!['customer', 'captain'].includes(role)) throw httpError(422, 'اختر عميل أو كابتن');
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
      if (!referrer) throw httpError(422, 'كود الدعوة غير صحيح');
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
    await ctx.audit(userId, 'user', userId, 'registered', { role, referredBy });
    return ctx.sendAuth(await ctx.db.one('SELECT * FROM users WHERE id=?', userId), 201);
  }

  if (method === 'POST' && pathname === '/api/auth/login') {
    rateLimit(request, 'login');
    const identifier = String(body.identifier || body.phone || body.email || '').trim();
    rateLimit(request, 'login-identity', (await sha256Hex(identifier.toLowerCase())).slice(0, 24));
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
    rateLimit(request, 'google');
    const identity = await verifyFirebaseGoogleIdToken(body.idToken, {
      projectId: env.FIREBASE_PROJECT_ID || 'captain-ingobia',
      jwks: env.FIREBASE_JWKS || null,
      fetchImpl: env.FIREBASE_JWKS_FETCH || undefined,
    });
    const linked = await ctx.db.one(
      'SELECT * FROM auth_identities WHERE provider=? AND subject=?', 'google', identity.subject,
    );
    if (user) {
      if (linked && linked.user_id !== user.id) throw httpError(409, 'حساب Google مرتبط بحساب آخر');
      if (user.email && user.email.toLowerCase() !== identity.email) {
        throw httpError(409, 'بريد Google مختلف عن بريد حسابك الحالي');
      }
      const statements = [];
      if (!linked) statements.push([
        'INSERT INTO auth_identities VALUES(?,?,?,?,?,?)',
        ['google', identity.subject, user.id, identity.email, nowIso(), nowIso()],
      ]);
      if (!user.email) statements.push(['UPDATE users SET email=? WHERE id=?', [identity.email, user.id]]);
      if (statements.length) await ctx.db.batch(statements);
      await ctx.audit(user.id, 'user', user.id, 'google_linked', {});
      return ctx.sendAuth(await ctx.db.one('SELECT * FROM users WHERE id=?', user.id), 200);
    }
    if (linked) {
      const found = await ctx.db.one('SELECT * FROM users WHERE id=?', linked.user_id);
      if (!found || found.status !== 'active') throw httpError(403, 'الحساب موقوف');
      await ctx.db.run(
        'UPDATE auth_identities SET email=?, updated_at=? WHERE provider=? AND subject=?',
        identity.email, nowIso(), 'google', identity.subject,
      );
      return ctx.sendAuth(found, 200);
    }
    if (await ctx.db.one('SELECT id FROM users WHERE email=?', identity.email)) {
      const error = httpError(409, 'لديك حساب بهذا البريد. سجّل الدخول أولًا ثم اربط Google من حسابك.');
      error.code = 'account_exists';
      throw error;
    }
    const role = body.role || 'customer';
    if (!['customer', 'captain'].includes(role)) throw httpError(422, 'اختر عميل أو كابتن');
    let referredBy = null;
    if (role === 'captain' && body.referralCode) {
      const referrer = await ctx.db.one(
        'SELECT * FROM users WHERE referral_code=? AND role=?',
        String(body.referralCode).trim().toUpperCase(), 'captain',
      );
      if (!referrer) throw httpError(422, 'كود الدعوة غير صحيح');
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
    await ctx.db.batch(statements);
    await ctx.audit(userId, 'user', userId, 'registered_google', { role, referredBy });
    return ctx.sendAuth(await ctx.db.one('SELECT * FROM users WHERE id=?', userId), 201);
  }
  if ((method === 'PATCH' || method === 'POST') && ['/api/me/phone', '/api/me/profile'].includes(pathname)) {
    ctx.requireRole(['customer', 'captain', 'admin']);
    const phone = body.phone ? String(body.phone).replace(/[\s-]/g, '') : user.phone;
    if (body.phone && !/^\+?\d{10,15}$/.test(phone)) throw httpError(422, 'رقم الهاتف غير صحيح');
    if (body.phone && await ctx.db.one('SELECT id FROM users WHERE phone=? AND id<>?', phone, user.id)) {
      throw httpError(409, 'رقم الهاتف مسجل بالفعل');
    }
    const gender = body.gender === undefined ? user.gender : ctx.validGender(body.gender);
    if (body.gender !== undefined && !gender) throw httpError(422, 'اختر النوع');
    const phoneChanged = phone !== user.phone;
    await ctx.db.run(`UPDATE users SET phone=?, gender=?,
      phone_verified_at=CASE WHEN ? THEN NULL ELSE phone_verified_at END,
      phone_verification_status=CASE WHEN ? THEN 'unverified' ELSE phone_verification_status END
      WHERE id=?`, phone, gender, phoneChanged ? 1 : 0, phoneChanged ? 1 : 0, user.id);
    await ctx.audit(user.id, 'user', user.id, 'phone_updated', {});
    return json(request, 200, {
      user: await ctx.publicUser(await ctx.db.one('SELECT * FROM users WHERE id=?', user.id)),
    });
  }
  if (method === 'POST' && pathname === '/api/auth/logout') {
    const token = bearerToken(request) || cookieValue(request, 'ingobia_session');
    if (token) await ctx.db.run('DELETE FROM sessions WHERE token_hash=?', await sha256Hex(token));
    if (user) await ctx.audit(user.id, 'user', user.id, 'logout', {});
    return json(request, 200, { ok: true }, {
      'Set-Cookie': 'ingobia_session=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax',
    });
  }
  if (method === 'GET' && pathname === '/api/me') {
    ctx.requireRole(['customer', 'captain', 'admin']);
    return json(request, 200, {
      user: await ctx.publicUser(user),
      points: user.role === 'captain' ? await ctx.pointState(user.id) : null,
      notifications: await ctx.db.all(
        'SELECT * FROM notifications WHERE user_id=? ORDER BY created_at DESC LIMIT 30', user.id,
      ),
      unreadNotifications: (await ctx.db.one('SELECT COUNT(*) c FROM notifications WHERE user_id=? AND is_read=0', user.id)).c,
    });
  }
  if (pathname === '/api/me/notifications' && method === 'GET') {
    ctx.requireRole(['customer', 'captain', 'admin']);
    const unreadOnly = url.searchParams.get('unread') === '1';
    const rows = await ctx.db.all(`SELECT * FROM notifications WHERE user_id=? ${unreadOnly ? 'AND is_read=0' : ''} ORDER BY created_at DESC LIMIT 100`, user.id);
    return json(request, 200, { notifications: rows, unreadNotifications: (await ctx.db.one('SELECT COUNT(*) c FROM notifications WHERE user_id=? AND is_read=0', user.id)).c });
  }
  if (pathname === '/api/me/notifications/read-all' && method === 'POST') {
    ctx.requireRole(['customer', 'captain', 'admin']);
    await ctx.db.run('UPDATE notifications SET is_read=1, read_at=COALESCE(read_at,?) WHERE user_id=? AND is_read=0', nowIso(), user.id);
    return json(request, 200, { ok: true, unreadNotifications: 0 });
  }
  const notificationRead = pathname.match(/^\/api\/me\/notifications\/([^/]+)\/read$/);
  if (notificationRead && method === 'POST') {
    ctx.requireRole(['customer', 'captain', 'admin']);
    const row = await ctx.db.one('SELECT * FROM notifications WHERE id=? AND user_id=?', notificationRead[1], user.id);
    if (!row) throw httpError(404, 'الإشعار غير موجود');
    await ctx.db.run('UPDATE notifications SET is_read=1, read_at=COALESCE(read_at,?) WHERE id=?', nowIso(), row.id);
    return json(request, 200, { ok: true, unreadNotifications: (await ctx.db.one('SELECT COUNT(*) c FROM notifications WHERE user_id=? AND is_read=0', user.id)).c });
  }

  if (method === 'POST' && pathname === '/api/me/phone/verification/start') {
    ctx.requireRole(['customer', 'captain', 'admin']); rateLimit(request, 'phone-verification', user.id);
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
    ctx.requireRole(['customer', 'captain', 'admin']); rateLimit(request, 'phone-verification', user.id);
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
    ctx.requireRole(['customer', 'captain', 'admin']);
    const device = await validatePushDevice(body);
    if (!device.ok) throw httpError(422, device.error);
    const existing = await ctx.db.one('SELECT * FROM push_devices WHERE token_hash=?', device.tokenHash);
    const deviceId = existing?.id || newId('dev');
    if (existing) await ctx.db.run("UPDATE push_devices SET user_id=?, platform=?, token=?, status='active', last_seen_at=?, updated_at=? WHERE id=?",
      user.id, device.platform, device.token, nowIso(), nowIso(), deviceId);
    else await ctx.db.run(`INSERT INTO push_devices (id,user_id,provider,platform,token,token_hash,status,last_seen_at,created_at,updated_at)
      VALUES(?,?,'fcm',?,?,?,'active',?,?,?)`, deviceId, user.id, device.platform, device.token, device.tokenHash, nowIso(), nowIso(), nowIso());
    await ctx.audit(user.id, 'push_device', deviceId, existing ? 'refreshed' : 'registered', { platform: device.platform });
    return json(request, existing ? 200 : 201, { device: { id: deviceId, provider: 'fcm', platform: device.platform, status: 'active' }, push: ctx.providers.push });
  }
  const pushDeviceMatch = pathname.match(/^\/api\/me\/push-devices\/([^/]+)$/);
  if (method === 'DELETE' && pushDeviceMatch) {
    ctx.requireRole(['customer', 'captain', 'admin']);
    const changed = await ctx.db.run("UPDATE push_devices SET status='disabled', updated_at=? WHERE id=? AND user_id=?", nowIso(), pushDeviceMatch[1], user.id);
    if (!changesOf(changed)) throw httpError(404, 'جهاز الإشعارات غير موجود');
    await ctx.audit(user.id, 'push_device', pushDeviceMatch[1], 'disabled', {});
    return json(request, 200, { ok: true });
  }

  if (pathname === '/api/me/passengers' && method === 'GET') {
    ctx.requireRole(['customer', 'admin']);
    const rows = user.role === 'admin'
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
    rateLimit(request, 'orders', user.id);
    if (String(user.phone || '').startsWith('google:')) {
      throw httpError(422, 'أضف رقم هاتفك قبل إرسال الطلب')
    if (ctx.providers.phoneVerification.required && !user.phone_verified_at) throw httpError(422, 'وثّق رقم هاتفك قبل إرسال الطلب');
    }
    if (body.type === 'ride' && body.savedPassengerId) {
      const saved = await ctx.db.one('SELECT * FROM saved_passengers WHERE id=? AND owner_id=?', body.savedPassengerId, user.id);
      if (!saved) throw httpError(404, 'الراكب المحفوظ غير موجود');
      body = { ...body, passengerGender: body.passengerGender || saved.gender, passengerRelationship: body.passengerRelationship || saved.relationship, passengerName: body.passengerName || saved.name, passengerPhone: body.passengerPhone || saved.phone || '' };
    }
    const validation = validateOrderInput(body);
    if (!validation.ok) throw httpError(422, validation.errors.join('، '));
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
        pickup_lat,pickup_lng,dropoff_lat,dropoff_lng,details,quantity,notes,
        purchase_estimate,proposed_fare,passenger_count,vehicle_preference,ride_vehicle_type,preferred_captain_gender,passenger_gender,passenger_relationship,passenger_name,passenger_phone,recipient_name,recipient_phone,stops,
        status,promised_minutes,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      orderId, user.id, body.type,
      isRide ? String(body.placeName || body.pickupAddress).trim() : String(body.placeName).trim(),
      String(body.pickupAddress).trim(), String(body.dropoffAddress).trim(),
      num(body.pickupLat), num(body.pickupLng), num(body.dropoffLat), num(body.dropoffLng),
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
    ctx.requireRole(['customer', 'captain', 'admin']);
    const rows = user.role === 'admin'
      ? await ctx.db.all('SELECT * FROM orders ORDER BY created_at DESC LIMIT 200')
      : user.role === 'customer'
        ? await ctx.db.all('SELECT * FROM orders WHERE customer_id=? ORDER BY created_at DESC', user.id)
        : await ctx.db.all(
          `SELECT * FROM orders WHERE captain_id=?
           OR id IN (SELECT order_id FROM offers WHERE captain_id=?) ORDER BY created_at DESC`,
          user.id, user.id,
        );
    return json(request, 200, {
      orders: await Promise.all(rows.map((order) => ctx.orderView(order, user))),
    });
  }

  if (method === 'GET' && pathname === '/api/orders/open') {
    ctx.requireRole(['captain']);
    if (user.verification_status !== 'verified') {
      throw httpError(403, 'حساب الكابتن بانتظار التحقق من الهوية');
    }
    const suspension = ctx.orderSuspension(user);
    if (suspension) return json(request, 200, { orders: [], points: await ctx.pointState(user.id), orderSuspension: suspension });
    const lat = url.searchParams.get('lat');
    const lng = url.searchParams.get('lng');
    const rows = await ctx.db.all(
      `SELECT * FROM orders WHERE status IN ('published','offers_available','negotiating')
       AND customer_id<>? ORDER BY created_at DESC LIMIT 100`, user.id,
    );
    let orders = await Promise.all(rows.map(async (order) => {
      const view = await ctx.orderView(order, user);
      view.distanceFromCaptainKm = haversineKm(lat, lng, order.pickup_lat, order.pickup_lng);
      return view;
    }));
    if (!user.vehicle_type || !user.vehicle_plate || !ctx.validGender(user.gender)) {
      orders = orders.filter((order) => order.type !== 'ride');
    }
    const filtered = [];
    for (const order of orders) {
      const customer = await ctx.db.one('SELECT gender FROM users WHERE id=?', order.customer.id);
      if (!ctx.captainMatchesPreference({ type: order.type, ride_vehicle_type: order.vehicleType, preferredCaptainGender: order.preferredCaptainGender, passengerGender: order.passengerGender }, customer, user)) continue;
      if (order.type !== 'ride') { filtered.push(order); continue; }
      if (ctx.isProhibitedMotorcycleRide({ type: order.type, ride_vehicle_type: order.vehicleType, passengerGender: order.passengerGender }, customer, user)) continue;
      const captainVehicle = ctx.normalizeCaptainVehicle(user.vehicle_type);
      if (!captainVehicle || captainVehicle === order.vehicleType) filtered.push(order);
    }
    orders = filtered;
    if (lat && lng) {
      orders = orders.sort((a, b) => (a.distanceFromCaptainKm ?? 9999) - (b.distanceFromCaptainKm ?? 9999));
    }
    return json(request, 200, { orders, points: await ctx.pointState(user.id) });
  }

  const orderMatch = pathname.match(/^\/api\/orders\/([^/]+)(?:\/([^/]+))?$/);
  if (orderMatch) {
    const [, orderId, action] = orderMatch;
    if (method === 'GET' && !action) {
      ctx.requireRole(['customer', 'captain', 'admin']);
      const order = await ctx.getOrder(orderId);
      const canView = user.role === 'admin' || order.customer_id === user.id
        || order.captain_id === user.id
        || (user.role === 'captain' && ['published', 'offers_available', 'negotiating'].includes(order.status));
      if (!canView) throw httpError(403, 'لا يمكنك عرض هذا الطلب');
      return json(request, 200, { order: await ctx.orderView(order, user) });
    }

    if (method === 'POST' && action === 'offers') {
      ctx.requireRole(['captain']);
      rateLimit(request, 'offers', user.id);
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
      const changed = await ctx.db.run(
        'UPDATE orders SET status=?, updated_at=? WHERE id=? AND status=?',
        next, nowIso(), orderId, order.status,
      );
      if (!changesOf(changed)) throw httpError(409, 'لا يمكن الانتقال لهذه المرحلة الآن');
      await ctx.audit(user.id, 'order', orderId, `status:${order.status}->${next}`, {});
      await ctx.notify(order.customer_id, 'تحديث حالة الطلب', `الحالة الآن: ${next}`, orderId);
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

    if (method === 'POST' && action === 'confirm-receipt') {
      ctx.requireRole(['customer']);
      const order = await ctx.getOrder(orderId);
      if (order.customer_id !== user.id) throw httpError(403, 'هذا ليس طلبك');
      if (order.status === 'completed') {
        return json(request, 200, { order: await ctx.orderView(order, user) });
      }
      const receiptCaptain = await ctx.db.one('SELECT * FROM users WHERE id=?', order.captain_id);
      if (ctx.isProhibitedMotorcycleRide(order, user, receiptCaptain)) {
        await ctx.recordSafetyViolation(receiptCaptain, order, 'prohibited_motorcycle_completion_attempt');
        await ctx.db.run("UPDATE orders SET status='disputed', updated_at=? WHERE id=?", nowIso(), orderId);
        throw httpError(403, WASLNY_SAFETY_REASON);
      }
      if (order.status !== 'delivered') throw httpError(409, 'لا يمكن تأكيد الاستلام قبل التسليم');
      const standardFee = feeForFare(order.final_fare, await ctx.feeTiers());
      if (standardFee === null) throw httpError(422, 'شريحة رسوم هذه الأجرة غير مهيأة إداريًا');

      const stamp = nowIso();
      // Claim completion first so a concurrent duplicate cannot consume an
      // exemption or write a second fee.
      const claimed = await ctx.db.run(
        `UPDATE orders SET status='completed', platform_fee=?, standard_platform_fee=?,
         fee_exempt_applied=0, completed_at=?, updated_at=?
         WHERE id=? AND status='delivered'`,
        standardFee, standardFee, stamp, stamp, orderId,
      );
      if (!changesOf(claimed)) {
        const current = await ctx.getOrder(orderId);
        if (current.status === 'completed') {
          return json(request, 200, { order: await ctx.orderView(current, user) });
        }
        throw httpError(409, 'لا يمكن تأكيد الاستلام قبل التسليم');
      }

      let chargedFee = standardFee;
      let exemptApplied = 0;
      if (standardFee > 0) {
        const exempt = await ctx.db.run(
          `UPDATE users SET fee_exempt_orders=fee_exempt_orders-1
           WHERE id=? AND fee_exempt_orders>0`, order.captain_id,
        );
        if (changesOf(exempt)) {
          chargedFee = 0;
          exemptApplied = 1;
          await ctx.db.run(
            'UPDATE orders SET platform_fee=0, fee_exempt_applied=1, updated_at=? WHERE id=?',
            nowIso(), orderId,
          );
        }
      }
      await ctx.db.batch([
        [`INSERT OR IGNORE INTO ledger VALUES(?,?,?,?,?,?,?,?)`, [
          newId('led'), order.captain_id, orderId, 'platform_fee', -chargedFee,
          `order:${orderId}:platform_fee`,
          JSON.stringify({ finalFare: order.final_fare, standardFee, exemptApplied }), nowIso(),
        ]],
        [`INSERT OR IGNORE INTO ledger VALUES(?,?,?,?,?,?,?,?)`, [
          newId('led'), order.captain_id, orderId, 'captain_net_fare',
          money(order.final_fare - chargedFee), `order:${orderId}:captain_net`,
          JSON.stringify({ finalFare: order.final_fare, chargedFee }), nowIso(),
        ]],
      ]);
      await ctx.audit(user.id, 'order', orderId, 'completed', {
        finalFare: order.final_fare, standardFee, chargedFee, exemptApplied,
      });
      await ctx.notify(
        order.captain_id, 'اكتمل الطلب',
        `صافي أجرتك ${money(order.final_fare - chargedFee)} جنيهًا بعد رسوم المنصة.`, orderId,
      );
      await ctx.maybeGrantReferral(order.captain_id);
      return json(request, 200, { order: await ctx.orderView(await ctx.getOrder(orderId), user) });
    }

    if (method === 'POST' && action === 'cancel') {
      ctx.requireRole(['customer', 'captain', 'admin']);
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
      await ctx.audit(user.id, 'order', orderId, 'cancelled', { reason: body.reason || null });
      return json(request, 200, { order: await ctx.orderView(await ctx.getOrder(orderId), user) });
    }

    if (method === 'POST' && action === 'dispute') {
      ctx.requireRole(['customer', 'captain']);
      const order = await ctx.getOrder(orderId);
      if (order.customer_id !== user.id && order.captain_id !== user.id) {
        throw httpError(403, 'لست طرفًا في هذا الطلب');
      }
      if (['completed','cancelled','disputed'].includes(order.status)) throw httpError(409, 'لا يمكن فتح نزاع على طلب منتهي أو متنازع عليه بالفعل');
      await ctx.db.run('UPDATE orders SET pre_dispute_status=? WHERE id=?', order.status, orderId);
      const updated = await ctx.setOrderStatus(order, 'disputed', user.id, { reason: body.reason || null });
      await ctx.db.run(
        'INSERT INTO complaints(id,order_id,reporter_id,against_id,category,details,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)',
        newId('cmp'), orderId, user.id,
        user.id === order.customer_id ? order.captain_id : order.customer_id,
        'dispute', String(body.reason || 'نزاع على الطلب'), 'open', nowIso(), nowIso(),
      );
      return json(request, 200, { order: await ctx.orderView(updated, user) });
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
      const complaintId = newId('cmp');
      await ctx.db.run(
        'INSERT INTO complaints(id,order_id,reporter_id,against_id,category,details,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)',
        complaintId, orderId, user.id,
        user.id === order.customer_id ? order.captain_id : order.customer_id,
        String(body.category || 'general'),
        String(body.details || '').trim() || 'بدون تفاصيل',
        'open', nowIso(), nowIso(),
      );
      await ctx.audit(user.id, 'complaint', complaintId, 'created', { orderId });
      return json(request, 201, { complaintId });
    }
  }

  if (method === 'GET' && pathname === '/api/captain/points') {
    ctx.requireRole(['captain']);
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
    rateLimit(request, 'point-purchase', user.id);
    const points = Number(body.points || 1);
    if (!Number.isInteger(points) || points < 1 || points > 100) {
      throw httpError(422, 'عدد النقاط من 1 إلى 100');
    }
    const amount = points * EXTRA_NEGOTIATION_PRICE;
    const idempotencyKey = String(request.headers.get('Idempotency-Key') || body.idempotencyKey || '').trim().slice(0, 160) || null;
    if (idempotencyKey) {
      const existing = await ctx.db.one('SELECT * FROM point_purchases WHERE idempotency_key=?', idempotencyKey);
      if (existing) {
        if (existing.captain_id !== user.id || existing.points !== points) throw httpError(409, 'مفتاح عدم التكرار مستخدم لطلب مختلف');
        return json(request, 200, { purchase: ctx.purchaseView(existing), duplicatePrevented: true, message: 'طلب الشراء مسجل بالفعل بانتظار التأكيد.' });
      }
    }
    const purchaseId = newId('pay');
    const stamp = nowIso();
    const payment = ctx.providers.payment;
    const providerStatus = payment.configured ? 'pending_provider' : 'pending_manual_review';
    await ctx.db.run(
      `INSERT INTO point_purchases
        (id,captain_id,points,amount,status,payment_reference,provider,provider_status,currency,idempotency_key,created_at,updated_at)
       VALUES(?,?,?,?, 'pending', ?, ?, ?, ?, ?, ?, ?)`,
      purchaseId, user.id, points, amount, body.paymentReference || null,
      payment.provider, providerStatus, payment.currency, idempotencyKey, stamp, stamp,
    );
    await ctx.audit(user.id, 'point_purchase', purchaseId, 'created_pending_payment', { points, amount, provider: payment.provider, providerStatus });
    return json(request, 201, {
      purchase: ctx.purchaseView(await ctx.db.one('SELECT * FROM point_purchases WHERE id=?', purchaseId)),
      message: payment.configured ? 'تم إنشاء طلب الشراء بانتظار تأكيد بوابة الدفع.'
        : 'تم تسجيل طلب شراء النقاط. ستُضاف النقاط بعد تأكيد الدفع أو مراجعة الإدارة.',
    });
  }

  if (method === 'GET' && pathname === '/api/rankings/captains') {
    const rows = await ctx.db.all("SELECT * FROM users WHERE role='captain' AND status='active'");
    const captains = (await Promise.all(rows.map((row) => ctx.publicUser(row))))
      .map(({ gender, needsGender, orderSuspension, verificationNote, verificationDocumentReference, verificationReviewedAt, phoneVerified, phoneVerificationStatus, phoneVerifiedAt, ...captain }) => captain).filter((captain) => captain.rankingEligible)
      .sort((a, b) => b.rankingScore - a.rankingScore)
      .slice(0, 100);
    return json(request, 200, { captains, minimumCompletedOrders: RANKING_MIN_COMPLETED });
  }
  if (method === 'GET' && pathname === '/api/rankings/customers') {
    const rows = await ctx.db.all("SELECT * FROM users WHERE role='customer' AND status='active'");
    const customers = (await Promise.all(rows.map((row) => ctx.publicUser(row))))
      .map(({ gender, needsGender, orderSuspension, verificationNote, verificationDocumentReference, verificationReviewedAt, phoneVerified, phoneVerificationStatus, phoneVerifiedAt, ...customer }) => customer).filter((customer) => customer.stats.customerCompletedOrders > 0)
      .sort((a, b) => b.rankingScore - a.rankingScore)
      .slice(0, 100);
    return json(request, 200, { customers });
  }
  if (method === 'GET' && pathname === '/api/places/search') {
    ctx.requireRole(['customer', 'captain', 'admin']);
    rateLimit(request, 'places', user.id);
    const q = String(url.searchParams.get('q') || '').trim();
    if (q.length < 2) throw httpError(422, 'اكتب اسم المكان');
    const response = await fetch(
      `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&accept-language=ar&q=${encodeURIComponent(q)}`,
      { headers: { 'User-Agent': 'CaptainIngobia/0.1 (https://ingobia.pages.dev)' } },
    ).catch(() => null);
    if (!response || !response.ok) {
      return json(request, 200, { places: [], fallback: 'manual' });
    }
    const places = (await response.json()).map((place) => ({
      name: place.display_name, lat: Number(place.lat), lng: Number(place.lon), provider: 'OpenStreetMap',
    }));
    return json(request, 200, { places, attribution: '© OpenStreetMap contributors' });
  }

  if (pathname.startsWith('/api/admin/')) {
    ctx.requireRole(['admin']);
    rateLimit(request, 'admin', user.id);
    const adminExport = pathname.match(/^\/api\/admin\/export\/(orders|users|ledger|complaints)\.csv$/);
    if (method === 'GET' && adminExport) {
      const datasets = {
        orders: ['SELECT id,customer_id,captain_id,type,status,purchase_estimate,proposed_fare,final_fare,platform_fee,created_at,completed_at FROM orders ORDER BY created_at DESC LIMIT 5000', ['id','customer_id','captain_id','type','status','purchase_estimate','proposed_fare','final_fare','platform_fee','created_at','completed_at']],
        users: ['SELECT id,role,name,phone,email,status,verification_status,vehicle_type,vehicle_plate,fee_exempt_orders,created_at FROM users ORDER BY created_at DESC LIMIT 5000', ['id','role','name','phone','email','status','verification_status','vehicle_type','vehicle_plate','fee_exempt_orders','created_at']],
        ledger: ['SELECT id,user_id,order_id,type,amount,reference,created_at FROM ledger ORDER BY created_at DESC LIMIT 5000', ['id','user_id','order_id','type','amount','reference','created_at']],
        complaints: ['SELECT id,order_id,reporter_id,against_id,category,details,status,resolution_note,resolution_outcome,created_at,updated_at,resolved_at FROM complaints ORDER BY created_at DESC LIMIT 5000', ['id','order_id','reporter_id','against_id','category','details','status','resolution_note','resolution_outcome','created_at','updated_at','resolved_at']],
      };
      const [sql, columns] = datasets[adminExport[1]];
      const rows = await ctx.db.all(sql);
      await ctx.audit(user.id, 'export', adminExport[1], 'csv_exported', { rows: rows.length });
      return new Response(`\ufeff${ctx.toCsv(rows, columns)}`, { status: 200, headers: {
        ...corsHeaders(request, env), 'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="ingobia-${adminExport[1]}.csv"`,
      } });
    }
    if (method === 'GET' && pathname === '/api/admin/dashboard') {
      const [
        customers, captains, pendingCaptains, ordersCount, completedOrders,
        openComplaints, platformFees, pendingPointPurchases, disputedOrders, verificationChangesRequested, verificationRejected, openFraudFlags,
        userRows, orderRows, complaints, fraudFlags, safetyViolations, pointPurchases, audit, ledger,
      ] = await Promise.all([
        ctx.db.one("SELECT COUNT(*) c FROM users WHERE role='customer'"),
        ctx.db.one("SELECT COUNT(*) c FROM users WHERE role='captain'"),
        ctx.db.one("SELECT COUNT(*) c FROM users WHERE role='captain' AND verification_status='pending'"),
        ctx.db.one('SELECT COUNT(*) c FROM orders'),
        ctx.db.one("SELECT COUNT(*) c FROM orders WHERE status='completed'"),
        ctx.db.one("SELECT COUNT(*) c FROM complaints WHERE status='open'"),
        ctx.db.one("SELECT COALESCE(SUM(-amount),0) s FROM ledger WHERE type='platform_fee'"),
        ctx.db.one("SELECT COUNT(*) c FROM point_purchases WHERE status='pending'"),
        ctx.db.one("SELECT COUNT(*) c FROM orders WHERE status='disputed'"),
        ctx.db.one("SELECT COUNT(*) c FROM users WHERE role='captain' AND verification_status='changes_requested'"),
        ctx.db.one("SELECT COUNT(*) c FROM users WHERE role='captain' AND verification_status='rejected'"),
        ctx.db.one("SELECT COUNT(*) c FROM fraud_flags WHERE status='open'"),
        ctx.db.all('SELECT * FROM users ORDER BY created_at DESC LIMIT 200'),
        ctx.db.all('SELECT * FROM orders ORDER BY created_at DESC LIMIT 200'),
        ctx.db.all('SELECT * FROM complaints ORDER BY created_at DESC LIMIT 100'),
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
      return json(request, 200, {
        stats: {
          customers: customers.c,
          captains: captains.c,
          pendingCaptains: pendingCaptains.c,
          orders: ordersCount.c,
          completedOrders: completedOrders.c,
          openComplaints: openComplaints.c,
          platformFees: platformFees.s,
          pendingPointPurchases: pendingPointPurchases.c,
          disputedOrders: disputedOrders.c,
          verificationChangesRequested: verificationChangesRequested.c,
          verificationRejected: verificationRejected.c,
          openFraudFlags: openFraudFlags.c,
        },
        users: await Promise.all(userRows.map((row) => ctx.publicUser(row))),
        orders: await Promise.all(orderRows.map((row) => ctx.orderView(row, user))),
        complaints,
        fraudFlags,
        safetyViolations,
        pointPurchases: pointPurchases.map((row) => ctx.purchaseView(row)),
        providers: ctx.providers,
        providerEvents,
        phoneVerificationChallenges,
        notificationDeliveries,
        feeTiers: await ctx.feeTiers(),
        audit,
        ledger,
      });
    }

    const adminUser = pathname.match(/^\/api\/admin\/users\/([^/]+)\/(verify|reject-verification|request-verification-changes|suspend|activate|lift-order-suspension)$/);
    if (method === 'POST' && adminUser) {
      const [, userId, action] = adminUser;
      const target = await ctx.db.one('SELECT * FROM users WHERE id=?', userId);
      if (!target) throw httpError(404, 'المستخدم غير موجود');
      if (['verify','reject-verification','request-verification-changes'].includes(action)) {
        if (target.role !== 'captain') throw httpError(422, 'التحقق للكباتن فقط');
        if (target.verification_status !== 'pending') throw httpError(409, 'لا يوجد طلب تحقق بانتظار المراجعة');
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
        await ctx.db.run("UPDATE users SET status='suspended' WHERE id=? AND role<>'admin'", userId);
      }
      if (action === 'activate') {
        await ctx.db.run("UPDATE users SET status='active' WHERE id=?", userId);
      }
      if (action === 'lift-order-suspension') {
        await ctx.db.run('UPDATE users SET order_suspended_until=NULL, suspension_reason=NULL WHERE id=?', userId);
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

    const adminPurchase = pathname.match(/^\/api\/admin\/point-purchases\/([^/]+)\/(confirm|reject)$/);
    if (method === 'POST' && adminPurchase) {
      const [, purchaseId, action] = adminPurchase;
      const purchase = await ctx.db.one('SELECT * FROM point_purchases WHERE id=?', purchaseId);
      if (!purchase) throw httpError(404, 'طلب الشراء غير موجود');
      if (purchase.status === 'pending') {
        let changed = false;
        if (action === 'confirm') {
          changed = await ctx.confirmPointPurchase(purchase, user.id, 'manual_admin_fallback', body.paymentReference || null);
        } else {
          const result = await ctx.db.run(
            "UPDATE point_purchases SET status='rejected', confirmed_by=?, provider_status='admin_rejected', updated_at=? WHERE id=? AND status='pending'",
            user.id, nowIso(), purchaseId,
          );
          changed = changesOf(result) > 0;
        }
        if (changed) await ctx.audit(user.id, 'point_purchase', purchaseId, `admin_${action}`, {
          points: purchase.points, amount: purchase.amount, method: 'manual_admin_fallback',
          note: String(body.note || '').trim().slice(0, 500) || null,
        });
      }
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
    const adminComplaint = pathname.match(/^\/api\/admin\/complaints\/([^/]+)\/status$/);
    if (method === 'POST' && adminComplaint) {
      const status = body.status;
      if (!['open', 'reviewing', 'proven', 'rejected', 'resolved'].includes(status)) {
        throw httpError(422, 'حالة شكوى غير صحيحة');
      }
      const complaint = await ctx.db.one('SELECT * FROM complaints WHERE id=?', adminComplaint[1]);
      if (!complaint) throw httpError(404, 'الشكوى غير موجودة');
      const terminal = ['proven','rejected','resolved'].includes(status);
      const note = String(body.note || '').trim().slice(0, 1000);
      if (terminal && note.length < 3) throw httpError(422, 'اكتب ملخص قرار الإدارة');
      const outcome = body.outcome || null;
      if (outcome && !['resume','cancel'].includes(outcome)) throw httpError(422, 'نتيجة النزاع غير صحيحة');
      await ctx.db.run(
        `UPDATE complaints SET status=?, resolution_note=?, resolution_outcome=?, resolved_by=?, resolved_at=?, updated_at=? WHERE id=?`,
        status, terminal ? note : complaint.resolution_note, outcome, terminal ? user.id : complaint.resolved_by,
        terminal ? nowIso() : complaint.resolved_at, nowIso(), complaint.id);
      let order = complaint.order_id ? await ctx.db.one('SELECT * FROM orders WHERE id=?', complaint.order_id) : null;
      if (terminal && complaint.category === 'dispute' && order?.status === 'disputed') {
        const nextStatus = outcome === 'cancel' ? 'cancelled' : (order.pre_dispute_status || (order.captain_id ? 'captain_selected' : 'published'));
        await ctx.db.run('UPDATE orders SET status=?, cancelled_by=?, pre_dispute_status=NULL, updated_at=? WHERE id=? AND status=?',
          nextStatus, nextStatus === 'cancelled' ? user.id : order.cancelled_by, nowIso(), order.id, 'disputed');
        if (nextStatus === 'cancelled') await ctx.db.run("UPDATE offers SET status='rejected', updated_at=? WHERE order_id=? AND status='pending'", nowIso(), order.id);
        await ctx.audit(user.id, 'order', order.id, 'dispute_resolved', { complaintId: complaint.id, status, outcome: outcome || 'resume', nextStatus, note });
        order = await ctx.db.one('SELECT * FROM orders WHERE id=?', order.id);
      }
      await ctx.audit(user.id, 'complaint', complaint.id, `status:${status}`, { note: note || null, outcome });
      if (terminal) {
        await ctx.notify(complaint.reporter_id, 'قرار الإدارة في الشكوى', note, complaint.order_id);
        if (complaint.against_id && complaint.against_id !== complaint.reporter_id) await ctx.notify(complaint.against_id, 'قرار الإدارة في الشكوى', note, complaint.order_id);
      }
      return json(request, 200, { ok: true, complaint: await ctx.db.one('SELECT * FROM complaints WHERE id=?', complaint.id), order: order ? await ctx.orderView(order, user) : null });
    }
  }

  throw httpError(404, 'المسار غير موجود');
}

export default {
  async fetch(request, env) {
    try {
      return await handleRequest(request, env);
    } catch (error) {
      const status = error.status || 500;
      const requestId = requestIds.get(request) || crypto.randomUUID();
      if (status >= 500) console.error(JSON.stringify({
        level: 'error', requestId, method: request.method,
        path: new URL(request.url).pathname, status, error: error.message,
      }));
      const headers = {};
      if (error.retryAfter) headers['Retry-After'] = String(error.retryAfter);
      if (error.rateLimit) {
        headers['X-RateLimit-Limit'] = String(error.rateLimit.limit);
        headers['X-RateLimit-Remaining'] = String(error.rateLimit.remaining);
        headers['X-RateLimit-Reset'] = String(error.rateLimit.reset);
      }
      return json(request, status, {
        error: error.message || 'حدث خطأ غير متوقع', requestId,
        ...(error.code ? { code: error.code } : {}), ...(error.orderSuspension ? { orderSuspension: error.orderSuspension } : {}),
      }, headers, env);
    }
  },
};

// deploy trigger 2026-12-30
