'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const domain = require('./domain');
const { verifyFirebaseGoogleIdToken } = require('./firebase-auth');

const ROOT = path.join(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const nowIso = () => new Date().toISOString();
const id = (prefix) => `${prefix}_${crypto.randomUUID()}`;
const sha256 = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');
const APP_VERSION = process.env.APP_VERSION || require('../package.json').version || '0.1.0';
const BUILD_SHA = process.env.BUILD_SHA || process.env.GIT_SHA || process.env.CF_PAGES_COMMIT_SHA || null;
const RATE_LIMITS = {
  register: { limit: 30, windowMs: 15 * 60 * 1000 },
  login: { limit: 20, windowMs: 15 * 60 * 1000 },
  'login-identity': { limit: 10, windowMs: 15 * 60 * 1000 },
  google: { limit: 30, windowMs: 15 * 60 * 1000 },
  orders: { limit: 30, windowMs: 60 * 60 * 1000 },
  offers: { limit: 120, windowMs: 60 * 60 * 1000 },
  'point-purchase': { limit: 20, windowMs: 60 * 60 * 1000 },
  places: { limit: 60, windowMs: 15 * 60 * 1000 },
  admin: { limit: 300, windowMs: 15 * 60 * 1000 },
};
const API_CSP = "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const WEB_CSP = [
  "default-src 'self'", "base-uri 'self'", "object-src 'none'", "frame-ancestors 'none'",
  "form-action 'self'",
  "script-src 'self' https://www.gstatic.com 'sha256-S5K8f2MNWKCbAHE6XC3vZAFjs7KfkUfeZdYgbCLH37g='",
  "style-src 'self' https://fonts.googleapis.com 'unsafe-inline'",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob:",
  "connect-src 'self' https://captain-ingobia-api.a7med3bker.workers.dev https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.googleapis.com",
  "frame-src https://accounts.google.com https://captain-ingobia.firebaseapp.com",
  "worker-src 'self'", "manifest-src 'self'",
].join('; ');
function allowedCorsOrigin(origin) {
  if (!origin) return null;
  const configured = String(process.env.CORS_ALLOWED_ORIGINS || '').split(',').map((v) => v.trim()).filter(Boolean);
  if (origin === 'https://ingobia.pages.dev' || configured.includes(origin)) return origin;
  try {
    const url = new URL(origin);
    if ((url.hostname === 'localhost' || url.hostname === '127.0.0.1')
      && (url.protocol === 'http:' || url.protocol === 'https:')) return origin;
  } catch { /* invalid origin */ }
  return null;
}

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
      vehicle_type TEXT, vehicle_plate TEXT, gender TEXT, order_suspended_until TEXT, suspension_reason TEXT, referral_code TEXT UNIQUE, referred_by TEXT,
      fee_exempt_orders INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS auth_identities (
      provider TEXT NOT NULL, subject TEXT NOT NULL,
      user_id TEXT NOT NULL REFERENCES users(id), email TEXT NOT NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      PRIMARY KEY(provider, subject), UNIQUE(provider, user_id)
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
      expires_at TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY, customer_id TEXT NOT NULL REFERENCES users(id), captain_id TEXT REFERENCES users(id),
      type TEXT NOT NULL, place_name TEXT NOT NULL, pickup_address TEXT NOT NULL, dropoff_address TEXT NOT NULL,
      pickup_lat REAL, pickup_lng REAL, dropoff_lat REAL, dropoff_lng REAL,
      details TEXT NOT NULL, quantity TEXT, notes TEXT,
      purchase_estimate REAL NOT NULL, proposed_fare REAL NOT NULL, final_fare REAL,
      actual_purchase_amount REAL, invoice_data TEXT, substitute_text TEXT,
      price_approval_status TEXT NOT NULL DEFAULT 'not_needed',
      status TEXT NOT NULL DEFAULT 'published', promised_minutes INTEGER,
      passenger_count INTEGER, vehicle_preference TEXT, ride_vehicle_type TEXT, preferred_captain_gender TEXT DEFAULT 'any', passenger_gender TEXT, passenger_relationship TEXT, passenger_name TEXT, passenger_phone TEXT, recipient_name TEXT, recipient_phone TEXT, stops TEXT,
      platform_fee REAL, standard_platform_fee REAL, fee_exempt_applied INTEGER NOT NULL DEFAULT 0,
      cancelled_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, completed_at TEXT
    );
    CREATE TABLE IF NOT EXISTS saved_passengers (
      id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id), name TEXT NOT NULL,
      relationship TEXT NOT NULL, gender TEXT NOT NULL, phone TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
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
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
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
      order_id TEXT, is_read INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ratings (
      id TEXT PRIMARY KEY, order_id TEXT NOT NULL, rater_id TEXT NOT NULL, ratee_id TEXT NOT NULL,
      stars INTEGER NOT NULL CHECK(stars BETWEEN 1 AND 5), tags TEXT, comment TEXT,
      created_at TEXT NOT NULL, UNIQUE(order_id,rater_id)
    );
    CREATE TABLE IF NOT EXISTS complaints (
      id TEXT PRIMARY KEY, order_id TEXT, reporter_id TEXT NOT NULL, against_id TEXT,
      category TEXT NOT NULL, details TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open',
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS fee_tiers (
      id TEXT PRIMARY KEY, min_fare REAL NOT NULL, max_fare REAL, fee REAL NOT NULL,
      active INTEGER NOT NULL DEFAULT 1, created_by TEXT, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS referral_rewards (
      id TEXT PRIMARY KEY, referrer_id TEXT NOT NULL, referred_id TEXT NOT NULL UNIQUE,
      exempt_orders INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'granted', created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS fraud_flags (
      id TEXT PRIMARY KEY, user_id TEXT, order_id TEXT, reason TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'medium', status TEXT NOT NULL DEFAULT 'open', created_at TEXT NOT NULL
    );
  `);

  const orderColumns = db.prepare('PRAGMA table_info(orders)').all().map((c) => c.name);
  for (const [name, definition] of [
    ['passenger_count', 'INTEGER'], ['vehicle_preference', 'TEXT'], ['ride_vehicle_type', 'TEXT'], ['preferred_captain_gender', "TEXT DEFAULT 'any'"], ['passenger_gender','TEXT'], ['passenger_relationship','TEXT'], ['passenger_name','TEXT'], ['passenger_phone','TEXT'], ['recipient_name','TEXT'], ['recipient_phone','TEXT'], ['stops', 'TEXT'],
  ]) {
    if (!orderColumns.includes(name)) db.exec(`ALTER TABLE orders ADD COLUMN ${name} ${definition}`);
  }
  const userColumns = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
  for (const [name, definition] of [
    ['gender', 'TEXT'], ['order_suspended_until', 'TEXT'], ['suspension_reason', 'TEXT'],
  ]) {
    if (!userColumns.includes(name)) db.exec(`ALTER TABLE users ADD COLUMN ${name} ${definition}`);
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
    CREATE INDEX IF NOT EXISTS idx_audit_entity_created ON audit_log(entity, entity_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_orders_customer_created ON orders(customer_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_orders_captain_created ON orders(captain_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_orders_status_created ON orders(status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_notifications_user_created ON notifications(user_id, created_at DESC);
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
  const dbPath = options.dbPath || process.env.DATABASE_PATH || path.join(ROOT, 'data', 'ingobia.sqlite');
  const db = initDb(dbPath === ':memory:' ? ':memory:' : path.resolve(ROOT, dbPath), options);
  const authAttempts = new Map();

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
    if (userId) run('INSERT INTO notifications VALUES(?,?,?,?,?,0,?)', id('ntf'), userId, title, body, orderId, nowIso());
  };
  const flag = (userId, orderId, reason, severity = 'medium') =>
    run('INSERT INTO fraud_flags VALUES(?,?,?,?,?,?,?)', id('flg'), userId, orderId, reason, severity, 'open', nowIso());

  function feeTiers() {
    return all('SELECT * FROM fee_tiers WHERE active=1 ORDER BY min_fare').map((t) => ({
      id: t.id, minFare: t.min_fare, maxFare: t.max_fare, fee: t.fee, createdAt: t.created_at,
    }));
  }
  function userStats(userId) {
    const completed = one("SELECT COUNT(*) c FROM orders WHERE captain_id=? AND status='completed'", userId).c;
    const customerCompleted = one("SELECT COUNT(*) c FROM orders WHERE customer_id=? AND status='completed'", userId).c;
    const assigned = one('SELECT COUNT(*) c FROM orders WHERE captain_id=?', userId).c;
    const cancelled = one("SELECT COUNT(*) c FROM orders WHERE captain_id=? AND status='cancelled'", userId).c;
    const rating = one('SELECT AVG(stars) a, COUNT(*) c FROM ratings WHERE ratee_id=?', userId);
    const provenComplaints = one("SELECT COUNT(*) c FROM complaints WHERE against_id=? AND status='proven'", userId).c;
    const timed = all(`SELECT promised_minutes, created_at, completed_at FROM orders
      WHERE captain_id=? AND status='completed' AND promised_minutes IS NOT NULL AND completed_at IS NOT NULL`, userId);
    const onTimeRate = timed.length
      ? timed.filter((o) => (new Date(o.completed_at) - new Date(o.created_at)) / 60000 <= o.promised_minutes).length / timed.length
      : 1;
    return {
      completedOrders: completed, customerCompletedOrders: customerCompleted,
      averageRating: rating.a ? Math.round(rating.a * 100) / 100 : 0, ratingsCount: rating.c,
      cancellationRate: assigned ? cancelled / assigned : 0, onTimeRate, provenComplaints,
    };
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
  function publicUser(user) {
    if (!user) return null;
    const stats = userStats(user.id);
    return {
      id: user.id, role: user.role, name: user.name,
      phone: String(user.phone || '').startsWith('google:') ? '' : user.phone,
      needsPhone: String(user.phone || '').startsWith('google:'),
      authProvider: one("SELECT provider FROM auth_identities WHERE user_id=?", user.id)?.provider || 'password',
      email: user.email,
      status: user.status, verificationStatus: user.verification_status,
      vehicleType: user.vehicle_type, vehiclePlate: user.vehicle_plate,
      gender: user.gender || null, needsGender: !validGender(user.gender),
      orderSuspension: orderSuspension(user),
      referralCode: user.referral_code, feeExemptOrders: user.fee_exempt_orders,
      createdAt: user.created_at, stats,
      rankingScore: user.role === 'captain' ? domain.captainScore(stats) : domain.customerScore(stats),
      rankingEligible: user.role === 'captain' && stats.completedOrders >= domain.RANKING_MIN_COMPLETED,
    };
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
      captain: captain ? { id: captain.id, name: captain.name, vehicleType: captain.vehicle_type, vehiclePlate: captain.vehicle_plate, stats: userStats(captain.id), rankingEligible: userStats(captain.id).completedOrders >= 50 } : null,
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
    const passengerGender = passengerGenderOf(order, customer);
    return {
      id: order.id, type: order.type, status: order.status,
      customer: customer ? { id: customer.id, name: customer.name, phone: viewer && (viewer.id === customer.id || viewer.id === order.captain_id || viewer.role === 'admin') ? (String(customer.phone||'').startsWith('google:') ? '' : customer.phone) : undefined, stats: userStats(customer.id) } : null,
      captain: captain ? { id: captain.id, name: captain.name, phone: viewer && (viewer.id === captain.id || viewer.id === order.customer_id || viewer.role === 'admin') ? (String(captain.phone||'').startsWith('google:') ? '' : captain.phone) : undefined, vehicleType: captain.vehicle_type, vehiclePlate: captain.vehicle_plate, stats: userStats(captain.id) } : null,
      placeName: order.place_name, pickupAddress: order.pickup_address, dropoffAddress: order.dropoff_address,
      pickupLat: order.pickup_lat, pickupLng: order.pickup_lng, dropoffLat: order.dropoff_lat, dropoffLng: order.dropoff_lng,
      distanceKm, details: order.details, quantity: order.quantity, notes: order.notes,
      passengerCount: order.passenger_count, vehiclePreference: order.vehicle_preference, vehicleType: order.ride_vehicle_type || (order.type === 'ride' ? 'taxi' : null), preferredCaptainGender: order.preferred_captain_gender || 'any',
      passengerGender: order.type === 'ride' && ((order.ride_vehicle_type || 'taxi') === 'motorcycle' || canSeePassengerDetails) ? passengerGender : null,
      passengerRelationship: canSeePassengerDetails ? order.passenger_relationship : null,
      passengerName: canSeePassengerDetails ? order.passenger_name : null,
      passengerPhone: canSeePassengerDetails ? order.passenger_phone : null,
      recipientName: canSeePassengerDetails ? order.recipient_name : null,
      recipientPhone: canSeePassengerDetails ? order.recipient_phone : null, stops: order.stops,
      purchaseEstimate: order.purchase_estimate, proposedFare: order.proposed_fare, finalFare: order.final_fare,
      actualPurchaseAmount: order.actual_purchase_amount, invoiceData: order.invoice_data,
      substituteText: order.substitute_text, priceApprovalStatus: order.price_approval_status,
      platformFee: order.platform_fee, standardPlatformFee: order.standard_platform_fee,
      feeExemptApplied: Boolean(order.fee_exempt_applied),
      estimatedCustomerTotal: domain.money((order.type === 'ride' ? 0 : order.purchase_estimate) + (order.final_fare || order.proposed_fare)),
      offers, createdAt: order.created_at, updatedAt: order.updated_at, completedAt: order.completed_at,
    };
  }
  function requireRole(user, roles) {
    if (!user) throw httpError(401, 'سجّل الدخول أولًا');
    if (!roles.includes(user.role)) throw httpError(403, 'ليس لديك صلاحية لهذا الإجراء');
    if (user.status !== 'active') throw httpError(403, 'الحساب موقوف');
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
  function maybeGrantReferral(captainId) {
    const captain = one('SELECT * FROM users WHERE id=?', captainId);
    if (!captain || !captain.referred_by || captain.verification_status !== 'verified') return false;
    if (one('SELECT id FROM referral_rewards WHERE referred_id=?', captainId)) return false;
    const completed = one("SELECT COUNT(*) c FROM orders WHERE captain_id=? AND status='completed'", captainId).c;
    if (completed < 1) return false;
    const referrer = one('SELECT * FROM users WHERE id=? AND role=?', captain.referred_by, 'captain');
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

  async function handleApi(req, res, url) {
    const method = req.method;
    const pathname = url.pathname;
    let body = ['POST', 'PUT', 'PATCH'].includes(method) ? await readJson(req) : {};
    const user = authenticate(req);

    if (method === 'GET' && (pathname === '/api/health' || pathname === '/api/version')) {
      const started = Date.now();
      let database = 'ok';
      try { one('SELECT 1 AS ok'); } catch { database = 'error'; }
      const payload = {
        ok: database === 'ok', status: database === 'ok' ? 'ok' : 'degraded',
        app: 'انجوبيا', version: APP_VERSION, build: BUILD_SHA,
        environment: process.env.NODE_ENV || 'development',
        database, databaseLatencyMs: Date.now() - started,
        time: nowIso(), timezone: 'Africa/Cairo', requestId: req.requestId,
      };
      return sendJson(res, database === 'ok' ? 200 : 503, payload);
    }
    if (method === 'GET' && pathname === '/api/config') {
      return sendJson(res, 200, {
        appName: 'انجوبيا', version: APP_VERSION, build: BUILD_SHA, minCaptainFare: domain.MIN_CAPTAIN_FARE,
        freeNegotiationsPerDay: domain.FREE_NEGOTIATIONS_PER_DAY,
        extraNegotiationPrice: domain.EXTRA_NEGOTIATION_PRICE,
        feeTiers: feeTiers(), feeAbove200Configured: feeTiers().some((t) => t.minFare > 200 || t.maxFare === null || t.maxFare > 200),
        mapsProvider: process.env.GOOGLE_MAPS_API_KEY ? 'google-configured' : 'openstreetmap-manual-fallback',
        paymentProviderConfigured: Boolean(process.env.PAYMENT_PROVIDER && process.env.PAYMENT_API_KEY),
        pushConfigured: Boolean(process.env.FCM_SERVER_KEY),
        googleSignInConfigured: true,
      });
    }

    if (method === 'POST' && pathname === '/api/auth/register') {
      rateLimit(req, 'register');
      const role = body.role;
      if (!['customer', 'captain'].includes(role)) throw httpError(422, 'اختر عميل أو كابتن');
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
        if (!referrer) throw httpError(422, 'كود الدعوة غير صحيح');
        referredBy = referrer.id;
      }
      const userId = id('usr');
      tx(() => {
        run(`INSERT INTO users(id,role,name,phone,email,password_hash,status,verification_status,vehicle_type,vehicle_plate,gender,referral_code,referred_by,created_at)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, userId, role, name, phone, email, hashPassword(body.password), 'active',
          role === 'captain' ? 'pending' : 'not_required', body.vehicleType || null, body.vehiclePlate || null, gender,
          referralCode(), referredBy, nowIso());
        if (role === 'captain') run('INSERT INTO point_wallets VALUES(?,0)', userId);
        audit(userId, 'user', userId, 'registered', { role, referredBy });
      });
      return sendAuth(res, one('SELECT * FROM users WHERE id=?', userId), 201);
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
      return sendAuth(res, found, 200);
    }
    if (method === 'POST' && pathname === '/api/auth/google') {
      rateLimit(req, 'google');
      const identity = await (options.verifyGoogleIdToken || verifyFirebaseGoogleIdToken)(body.idToken, {
        projectId: options.firebaseProjectId || process.env.FIREBASE_PROJECT_ID || 'captain-ingobia',
        jwks: options.firebaseJwks,
      });
      const linked = one('SELECT * FROM auth_identities WHERE provider=? AND subject=?', 'google', identity.subject);
      if (user) {
        if (linked && linked.user_id !== user.id) throw httpError(409, 'حساب Google مرتبط بحساب آخر');
        if (user.email && user.email.toLowerCase() !== identity.email) {
          throw httpError(409, 'بريد Google مختلف عن بريد حسابك الحالي');
        }
        tx(() => {
          if (!linked) run('INSERT INTO auth_identities VALUES(?,?,?,?,?,?)',
            'google', identity.subject, user.id, identity.email, nowIso(), nowIso());
          if (!user.email) run('UPDATE users SET email=? WHERE id=?', identity.email, user.id);
          audit(user.id, 'user', user.id, 'google_linked', {});
        });
        return sendAuth(res, one('SELECT * FROM users WHERE id=?', user.id), 200);
      }
      if (linked) {
        const found = one('SELECT * FROM users WHERE id=?', linked.user_id);
        if (!found || found.status !== 'active') throw httpError(403, 'الحساب موقوف');
        run('UPDATE auth_identities SET email=?, updated_at=? WHERE provider=? AND subject=?',
          identity.email, nowIso(), 'google', identity.subject);
        return sendAuth(res, found, 200);
      }
      if (one('SELECT id FROM users WHERE email=?', identity.email)) {
        const error = httpError(409, 'لديك حساب بهذا البريد. سجّل الدخول أولًا ثم اربط Google من حسابك.');
        error.code = 'account_exists';
        throw error;
      }
      const role = body.role || 'customer';
      if (!['customer', 'captain'].includes(role)) throw httpError(422, 'اختر عميل أو كابتن');
      let referredBy = null;
      if (role === 'captain' && body.referralCode) {
        const referrer = one('SELECT * FROM users WHERE referral_code=? AND role=?',
          String(body.referralCode).trim().toUpperCase(), 'captain');
        if (!referrer) throw httpError(422, 'كود الدعوة غير صحيح');
        referredBy = referrer.id;
      }
      const userId = id('usr');
      const name = identity.name.length >= 2 ? identity.name : identity.email.split('@')[0];
      tx(() => {
        run(`INSERT INTO users(id,role,name,phone,email,password_hash,status,verification_status,vehicle_type,vehicle_plate,gender,referral_code,referred_by,created_at)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, userId, role, name,
          `google:${sha256(identity.subject)}`, identity.email,
          `google-only:${crypto.randomBytes(24).toString('hex')}`, 'active',
          role === 'captain' ? 'pending' : 'not_required',
          body.vehicleType || null, body.vehiclePlate || null, validGender(body.gender), referralCode(), referredBy, nowIso());
        run('INSERT INTO auth_identities VALUES(?,?,?,?,?,?)',
          'google', identity.subject, userId, identity.email, nowIso(), nowIso());
        if (role === 'captain') run('INSERT INTO point_wallets VALUES(?,0)', userId);
        audit(userId, 'user', userId, 'registered_google', { role, referredBy });
      });
      return sendAuth(res, one('SELECT * FROM users WHERE id=?', userId), 201);
    }
    if ((method === 'PATCH' || method === 'POST') && ['/api/me/phone', '/api/me/profile'].includes(pathname)) {
      requireRole(user, ['customer', 'captain', 'admin']);
      const phone = body.phone ? String(body.phone).replace(/[\s-]/g, '') : user.phone;
      if (body.phone && !/^\+?\d{10,15}$/.test(phone)) throw httpError(422, 'رقم الهاتف غير صحيح');
      if (body.phone && one('SELECT id FROM users WHERE phone=? AND id<>?', phone, user.id)) {
        throw httpError(409, 'رقم الهاتف مسجل بالفعل');
      }
      const gender = body.gender === undefined ? user.gender : validGender(body.gender);
      if (body.gender !== undefined && !gender) throw httpError(422, 'اختر النوع');
      run('UPDATE users SET phone=?, gender=? WHERE id=?', phone, gender, user.id);
      audit(user.id, 'user', user.id, 'phone_updated', {});
      return sendJson(res, 200, { user: publicUser(one('SELECT * FROM users WHERE id=?', user.id)) });
    }
    if (method === 'POST' && pathname === '/api/auth/logout') {
      const token = bearerToken(req) || cookieValue(req, 'ingobia_session');
      if (token) run('DELETE FROM sessions WHERE token_hash=?', sha256(token));
      if (user) audit(user.id, 'user', user.id, 'logout', {});
      res.setHeader('Set-Cookie', 'ingobia_session=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax');
      return sendJson(res, 200, { ok: true });
    }
    if (method === 'GET' && pathname === '/api/me') {
      requireRole(user, ['customer', 'captain', 'admin']);
      return sendJson(res, 200, {
        user: publicUser(user),
        points: user.role === 'captain' ? pointState(user.id) : null,
        notifications: all('SELECT * FROM notifications WHERE user_id=? ORDER BY created_at DESC LIMIT 30', user.id),
      });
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
      run('UPDATE users SET vehicle_type=COALESCE(?,vehicle_type), vehicle_plate=COALESCE(?,vehicle_plate), gender=?, verification_status=? WHERE id=?',
        body.vehicleType || null, body.vehiclePlate || null, gender, 'pending', user.id);
      audit(user.id, 'user', user.id, 'verification_submitted', { hasDocumentReference: Boolean(body.documentReference) });
      return sendJson(res, 200, { user: publicUser(one('SELECT * FROM users WHERE id=?', user.id)), message: 'تم إرسال طلب التحقق للإدارة' });
    }

    if (method === 'POST' && pathname === '/api/orders') {
      requireRole(user, ['customer']);
      rateLimit(req, 'orders', user.id);
      if (String(user.phone || '').startsWith('google:')) throw httpError(422, 'أضف رقم هاتفك قبل إرسال الطلب');
      if (body.type === 'ride' && body.savedPassengerId) {
        const saved = one('SELECT * FROM saved_passengers WHERE id=? AND owner_id=?', body.savedPassengerId, user.id);
        if (!saved) throw httpError(404, 'الراكب المحفوظ غير موجود');
        body = { ...body, passengerGender: body.passengerGender || saved.gender, passengerRelationship: body.passengerRelationship || saved.relationship, passengerName: body.passengerName || saved.name, passengerPhone: body.passengerPhone || saved.phone || '' };
      }
      const validation = domain.validateOrderInput(body);
      if (!validation.ok) throw httpError(422, validation.errors.join('، '));
      const prohibited = /(سلاح|مخدر|حشيش|هيروين|كوكايين|خمر|كحول|weapon|drug|cocaine|heroin|alcohol)/i;
      if (prohibited.test(`${body.details} ${body.notes || ''}`)) throw httpError(422, 'هذا النوع من الطلبات غير مسموح');
      const orderId = id('ord');
      const num = (v) => (v === '' || v === null || v === undefined ? null : Number(v));
      tx(() => {
        const isRide = body.type === 'ride';
        run(`INSERT INTO orders(id,customer_id,type,place_name,pickup_address,dropoff_address,pickup_lat,pickup_lng,dropoff_lat,dropoff_lng,details,quantity,notes,purchase_estimate,proposed_fare,passenger_count,vehicle_preference,ride_vehicle_type,preferred_captain_gender,passenger_gender,passenger_relationship,passenger_name,passenger_phone,recipient_name,recipient_phone,stops,status,promised_minutes,created_at,updated_at)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, orderId, user.id, body.type,
          isRide ? String(body.placeName || body.pickupAddress).trim() : String(body.placeName).trim(),
          String(body.pickupAddress).trim(), String(body.dropoffAddress).trim(), num(body.pickupLat), num(body.pickupLng),
          num(body.dropoffLat), num(body.dropoffLng),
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
      requireRole(user, ['customer', 'captain', 'admin']);
      const rows = user.role === 'admin'
        ? all('SELECT * FROM orders ORDER BY created_at DESC LIMIT 200')
        : user.role === 'customer'
          ? all('SELECT * FROM orders WHERE customer_id=? ORDER BY created_at DESC', user.id)
          : all('SELECT * FROM orders WHERE captain_id=? OR id IN (SELECT order_id FROM offers WHERE captain_id=?) ORDER BY created_at DESC', user.id, user.id);
      return sendJson(res, 200, { orders: rows.map((o) => orderView(o, user)) });
    }

    if (method === 'GET' && pathname === '/api/orders/open') {
      requireRole(user, ['captain']);
      if (user.verification_status !== 'verified') throw httpError(403, 'حساب الكابتن بانتظار التحقق من الهوية');
      const suspension = orderSuspension(user);
      if (suspension) return sendJson(res, 200, { orders: [], points: pointState(user.id), orderSuspension: suspension });
      const lat = url.searchParams.get('lat'); const lng = url.searchParams.get('lng');
      let orders = all(`SELECT * FROM orders WHERE status IN ('published','offers_available','negotiating')
        AND customer_id<>? ORDER BY created_at DESC LIMIT 100`, user.id).map((o) => {
          const view = orderView(o, user);
          view.distanceFromCaptainKm = domain.haversineKm(lat, lng, o.pickup_lat, o.pickup_lng);
          return view;
        });
      if (!user.vehicle_type || !user.vehicle_plate || !validGender(user.gender)) orders = orders.filter((o) => o.type !== 'ride');
      orders = orders.filter((o) => {
        const customer = one('SELECT gender FROM users WHERE id=?', o.customer.id);
        if (!captainMatchesPreference({ type: o.type, ride_vehicle_type: o.vehicleType, preferredCaptainGender: o.preferredCaptainGender, passengerGender: o.passengerGender }, customer, user)) return false;
        if (o.type !== 'ride') return true;
        if (isProhibitedMotorcycleRide({ type: o.type, ride_vehicle_type: o.vehicleType, passengerGender: o.passengerGender }, customer, user)) return false;
        const captainVehicle = normalizeCaptainVehicle(user.vehicle_type);
        return !captainVehicle || captainVehicle === o.vehicleType;
      });
      if (lat && lng) orders.sort((a, b) => (a.distanceFromCaptainKm ?? 9999) - (b.distanceFromCaptainKm ?? 9999));
      return sendJson(res, 200, { orders, points: pointState(user.id) });
    }

    const orderMatch = pathname.match(/^\/api\/orders\/([^/]+)(?:\/([^/]+))?$/);
    if (orderMatch) {
      const [, orderId, action] = orderMatch;
      if (method === 'GET' && !action) {
        requireRole(user, ['customer', 'captain', 'admin']);
        const order = getOrder(orderId);
        const canView = user.role === 'admin' || order.customer_id === user.id || order.captain_id === user.id ||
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
        const updated = setOrderStatus(order, next, user.id);
        notify(order.customer_id, 'تحديث حالة الطلب', `الحالة الآن: ${next}`, orderId);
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

      if (method === 'POST' && action === 'confirm-receipt') {
        requireRole(user, ['customer']);
        const preOrder = getOrder(orderId);
        if (preOrder.customer_id === user.id && preOrder.status !== 'completed') {
          const preCaptain = one('SELECT * FROM users WHERE id=?', preOrder.captain_id);
          if (isProhibitedMotorcycleRide(preOrder, user, preCaptain)) {
            recordSafetyViolation(preCaptain, preOrder, 'prohibited_motorcycle_completion_attempt');
            run("UPDATE orders SET status='disputed', updated_at=? WHERE id=?", nowIso(), orderId);
            throw httpError(403, domain.WASLNY_SAFETY_REASON);
          }
        }
        const updated = tx(() => {
          const order = getOrder(orderId);
          if (order.customer_id !== user.id) throw httpError(403, 'هذا ليس طلبك');
          if (order.status === 'completed') return order;
          if (order.status !== 'delivered') throw httpError(409, 'لا يمكن تأكيد الاستلام قبل التسليم');
          const standardFee = domain.feeForFare(order.final_fare, feeTiers());
          if (standardFee === null) throw httpError(422, 'شريحة رسوم هذه الأجرة غير مهيأة إداريًا');
          const captain = one('SELECT * FROM users WHERE id=?', order.captain_id);
          let chargedFee = standardFee;
          let exemptApplied = 0;
          if (standardFee > 0 && captain.fee_exempt_orders > 0) {
            chargedFee = 0; exemptApplied = 1;
            run('UPDATE users SET fee_exempt_orders=fee_exempt_orders-1 WHERE id=? AND fee_exempt_orders>0', captain.id);
          }
          run(`UPDATE orders SET status='completed', platform_fee=?, standard_platform_fee=?, fee_exempt_applied=?, completed_at=?, updated_at=? WHERE id=?`,
            chargedFee, standardFee, exemptApplied, nowIso(), nowIso(), orderId);
          run('INSERT OR IGNORE INTO ledger VALUES(?,?,?,?,?,?,?,?)', id('led'), captain.id, orderId,
            'platform_fee', -chargedFee, `order:${orderId}:platform_fee`,
            JSON.stringify({ finalFare: order.final_fare, standardFee, exemptApplied }), nowIso());
          run('INSERT OR IGNORE INTO ledger VALUES(?,?,?,?,?,?,?,?)', id('led'), captain.id, orderId,
            'captain_net_fare', domain.money(order.final_fare - chargedFee), `order:${orderId}:captain_net`,
            JSON.stringify({ finalFare: order.final_fare, chargedFee }), nowIso());
          audit(user.id, 'order', orderId, 'completed', { finalFare: order.final_fare, standardFee, chargedFee, exemptApplied });
          notify(captain.id, 'اكتمل الطلب', `صافي أجرتك ${domain.money(order.final_fare - chargedFee)} جنيهًا بعد رسوم المنصة.`, orderId);
          maybeGrantReferral(captain.id);
          return getOrder(orderId);
        });
        return sendJson(res, 200, { order: orderView(updated, user) });
      }

      if (method === 'POST' && action === 'cancel') {
        requireRole(user, ['customer', 'captain', 'admin']);
        const order = getOrder(orderId);
        if (user.role !== 'admin' && order.customer_id !== user.id && order.captain_id !== user.id) throw httpError(403, 'لا يمكنك إلغاء هذا الطلب');
        if (['completed', 'cancelled', 'purchased_or_received', 'en_route_customer', 'delivered'].includes(order.status)) {
          throw httpError(409, 'لا يمكن الإلغاء في هذه المرحلة؛ افتح نزاعًا عند الحاجة');
        }
        const updated = tx(() => {
          run("UPDATE orders SET status='cancelled', cancelled_by=?, updated_at=? WHERE id=?", user.id, nowIso(), orderId);
          run("UPDATE offers SET status='rejected', updated_at=? WHERE order_id=? AND status='pending'", nowIso(), orderId);
          audit(user.id, 'order', orderId, 'cancelled', { reason: body.reason || null });
          return getOrder(orderId);
        });
        return sendJson(res, 200, { order: orderView(updated, user) });
      }

      if (method === 'POST' && action === 'dispute') {
        requireRole(user, ['customer', 'captain']);
        const order = getOrder(orderId);
        if (order.customer_id !== user.id && order.captain_id !== user.id) throw httpError(403, 'لست طرفًا في هذا الطلب');
        const updated = setOrderStatus(order, 'disputed', user.id, { reason: body.reason || null });
        run('INSERT INTO complaints VALUES(?,?,?,?,?,?,?,?,?)', id('cmp'), orderId, user.id,
          user.id === order.customer_id ? order.captain_id : order.customer_id,
          'dispute', String(body.reason || 'نزاع على الطلب'), 'open', nowIso(), nowIso());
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
        const complaintId = id('cmp');
        run('INSERT INTO complaints VALUES(?,?,?,?,?,?,?,?,?)', complaintId, orderId, user.id,
          user.id === order.customer_id ? order.captain_id : order.customer_id,
          String(body.category || 'general'), String(body.details || '').trim() || 'بدون تفاصيل', 'open', nowIso(), nowIso());
        audit(user.id, 'complaint', complaintId, 'created', { orderId });
        return sendJson(res, 201, { complaintId });
      }
    }

    if (method === 'GET' && pathname === '/api/captain/points') {
      requireRole(user, ['captain']);
      return sendJson(res, 200, {
        points: pointState(user.id),
        purchases: all('SELECT * FROM point_purchases WHERE captain_id=? ORDER BY created_at DESC', user.id),
        ledger: all('SELECT * FROM ledger WHERE user_id=? ORDER BY created_at DESC LIMIT 100', user.id),
      });
    }
    if (method === 'POST' && pathname === '/api/captain/points/purchase') {
      requireRole(user, ['captain']);
      rateLimit(req, 'point-purchase', user.id);
      const points = Number(body.points || 1);
      if (!Number.isInteger(points) || points < 1 || points > 100) throw httpError(422, 'عدد النقاط من 1 إلى 100');
      const purchaseId = id('pay');
      const amount = points * domain.EXTRA_NEGOTIATION_PRICE;
      run('INSERT INTO point_purchases VALUES(?,?,?,?,?,?,?,?,?)', purchaseId, user.id, points, amount,
        'pending', body.paymentReference || null, null, nowIso(), nowIso());
      audit(user.id, 'point_purchase', purchaseId, 'created_pending_payment', { points, amount });
      return sendJson(res, 201, {
        purchase: one('SELECT * FROM point_purchases WHERE id=?', purchaseId),
        message: process.env.PAYMENT_PROVIDER
          ? 'تم إنشاء طلب الشراء بانتظار تأكيد بوابة الدفع.'
          : 'تم تسجيل طلب شراء النقاط. ستُضاف النقاط بعد تأكيد الدفع.',
      });
    }

    if (method === 'GET' && pathname === '/api/rankings/captains') {
      const captains = all("SELECT * FROM users WHERE role='captain' AND status='active'").map(publicUser)
        .map(({ gender, needsGender, orderSuspension, ...c }) => c).filter((c) => c.rankingEligible).sort((a, b) => b.rankingScore - a.rankingScore).slice(0, 100);
      return sendJson(res, 200, { captains, minimumCompletedOrders: domain.RANKING_MIN_COMPLETED });
    }
    if (method === 'GET' && pathname === '/api/rankings/customers') {
      const customers = all("SELECT * FROM users WHERE role='customer' AND status='active'").map(publicUser).map(({ gender, needsGender, orderSuspension, ...c }) => c)
        .filter((c) => c.stats.customerCompletedOrders > 0).sort((a, b) => b.rankingScore - a.rankingScore).slice(0, 100);
      return sendJson(res, 200, { customers });
    }
    if (method === 'GET' && pathname === '/api/places/search') {
      requireRole(user, ['customer', 'captain', 'admin']);
      rateLimit(req, 'places', user.id);
      const q = String(url.searchParams.get('q') || '').trim();
      if (q.length < 2) throw httpError(422, 'اكتب اسم المكان');
      // Public OpenStreetMap fallback. Production should use a contracted provider and respect its policy/keys.
      const response = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&accept-language=ar&q=${encodeURIComponent(q)}`, {
        headers: { 'User-Agent': 'IngobiaDelivery/0.1 (local development)' },
      }).catch(() => null);
      if (!response || !response.ok) return sendJson(res, 200, { places: [], fallback: 'manual' });
      const places = (await response.json()).map((p) => ({
        name: p.display_name, lat: Number(p.lat), lng: Number(p.lon), provider: 'OpenStreetMap',
      }));
      return sendJson(res, 200, { places, attribution: '© OpenStreetMap contributors' });
    }

    if (pathname.startsWith('/api/admin/')) {
      requireRole(user, ['admin']);
      rateLimit(req, 'admin', user.id);
      if (method === 'GET' && pathname === '/api/admin/dashboard') {
        return sendJson(res, 200, {
          stats: {
            customers: one("SELECT COUNT(*) c FROM users WHERE role='customer'").c,
            captains: one("SELECT COUNT(*) c FROM users WHERE role='captain'").c,
            pendingCaptains: one("SELECT COUNT(*) c FROM users WHERE role='captain' AND verification_status='pending'").c,
            orders: one('SELECT COUNT(*) c FROM orders').c,
            completedOrders: one("SELECT COUNT(*) c FROM orders WHERE status='completed'").c,
            openComplaints: one("SELECT COUNT(*) c FROM complaints WHERE status='open'").c,
            platformFees: one("SELECT COALESCE(SUM(-amount),0) s FROM ledger WHERE type='platform_fee'").s,
            pendingPointPurchases: one("SELECT COUNT(*) c FROM point_purchases WHERE status='pending'").c,
          },
          users: all('SELECT * FROM users ORDER BY created_at DESC LIMIT 200').map(publicUser),
          orders: all('SELECT * FROM orders ORDER BY created_at DESC LIMIT 200').map((o) => orderView(o, user)),
          complaints: all('SELECT * FROM complaints ORDER BY created_at DESC LIMIT 100'),
          fraudFlags: all('SELECT * FROM fraud_flags ORDER BY created_at DESC LIMIT 100'),
          safetyViolations: all('SELECT * FROM safety_violations ORDER BY created_at DESC LIMIT 100'),
          pointPurchases: all('SELECT * FROM point_purchases ORDER BY created_at DESC LIMIT 100'),
          feeTiers: feeTiers(),
          audit: all('SELECT * FROM audit_log ORDER BY created_at DESC LIMIT 100'),
          ledger: all('SELECT * FROM ledger ORDER BY created_at DESC LIMIT 100'),
        });
      }
      const adminUser = pathname.match(/^\/api\/admin\/users\/([^/]+)\/(verify|suspend|activate|lift-order-suspension)$/);
      if (method === 'POST' && adminUser) {
        const [, userId, action] = adminUser;
        if (action === 'verify') {
          run("UPDATE users SET verification_status='verified' WHERE id=? AND role='captain'", userId);
          maybeGrantReferral(userId);
        }
        if (action === 'suspend') run("UPDATE users SET status='suspended' WHERE id=? AND role<>'admin'", userId);
        if (action === 'activate') run("UPDATE users SET status='active' WHERE id=?", userId);
        if (action === 'lift-order-suspension') run('UPDATE users SET order_suspended_until=NULL, suspension_reason=NULL WHERE id=?', userId);
        audit(user.id, 'user', userId, `admin_${action}`, {});
        return sendJson(res, 200, { user: publicUser(one('SELECT * FROM users WHERE id=?', userId)) });
      }
      const adminPurchase = pathname.match(/^\/api\/admin\/point-purchases\/([^/]+)\/(confirm|reject)$/);
      if (method === 'POST' && adminPurchase) {
        const [, purchaseId, action] = adminPurchase;
        const result = tx(() => {
          const purchase = one('SELECT * FROM point_purchases WHERE id=?', purchaseId);
          if (!purchase) throw httpError(404, 'طلب الشراء غير موجود');
          if (purchase.status !== 'pending') return purchase;
          if (action === 'confirm') {
            run("UPDATE point_purchases SET status='confirmed', confirmed_by=?, updated_at=? WHERE id=?", user.id, nowIso(), purchaseId);
            run('INSERT INTO point_wallets VALUES(?,?) ON CONFLICT(captain_id) DO UPDATE SET balance=balance+excluded.balance',
              purchase.captain_id, purchase.points);
            run('INSERT OR IGNORE INTO ledger VALUES(?,?,?,?,?,?,?,?)', id('led'), purchase.captain_id, null,
              'negotiation_points_purchase', purchase.amount, `point_purchase:${purchaseId}`,
              JSON.stringify({ points: purchase.points }), nowIso());
            notify(purchase.captain_id, 'تمت إضافة نقاط التفاوض', `أُضيفت ${purchase.points} نقطة إلى رصيدك.`);
          } else {
            run("UPDATE point_purchases SET status='rejected', confirmed_by=?, updated_at=? WHERE id=?", user.id, nowIso(), purchaseId);
          }
          audit(user.id, 'point_purchase', purchaseId, `admin_${action}`, { points: purchase.points, amount: purchase.amount });
          return one('SELECT * FROM point_purchases WHERE id=?', purchaseId);
        });
        return sendJson(res, 200, { purchase: result });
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
      const adminComplaint = pathname.match(/^\/api\/admin\/complaints\/([^/]+)\/status$/);
      if (method === 'POST' && adminComplaint) {
        const status = body.status;
        if (!['open', 'reviewing', 'proven', 'rejected', 'resolved'].includes(status)) throw httpError(422, 'حالة شكوى غير صحيحة');
        run('UPDATE complaints SET status=?, updated_at=? WHERE id=?', status, nowIso(), adminComplaint[1]);
        audit(user.id, 'complaint', adminComplaint[1], `status:${status}`, {});
        return sendJson(res, 200, { ok: true });
      }
    }

    throw httpError(404, 'المسار غير موجود');
  }

  function authenticate(req) {
    const token = bearerToken(req) || cookieValue(req, 'ingobia_session');
    if (!token) return null;
    const session = one('SELECT * FROM sessions WHERE token_hash=? AND expires_at>?', sha256(token), nowIso());
    return session ? one('SELECT * FROM users WHERE id=?', session.user_id) : null;
  }
  function sendAuth(res, user, status) {
    const token = crypto.randomBytes(32).toString('base64url');
    const expires = new Date(Date.now() + 1000 * 60 * 60 * 24 * 30).toISOString();
    run('INSERT INTO sessions VALUES(?,?,?,?)', sha256(token), user.id, expires, nowIso());
    res.setHeader('Set-Cookie', `ingobia_session=${token}; HttpOnly; Path=/; Max-Age=${60 * 60 * 24 * 30}; SameSite=Lax${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
    return sendJson(res, status, { user: publicUser(user), token, points: user.role === 'captain' ? pointState(user.id) : null });
  }
  function rateLimit(req, bucket, subject = '') {
    const config = RATE_LIMITS[bucket] || { limit: 100, windowMs: 15 * 60 * 1000 };
    const ip = (process.env.TRUST_PROXY === '1'
      ? req.headers['x-forwarded-for']?.split(',')[0]?.trim() : null)
      || req.socket.remoteAddress || 'local';
    const key = `${bucket}:${ip}:${subject}`;
    const now = Date.now();
    const current = authAttempts.get(key) || { count: 0, reset: now + config.windowMs };
    if (now > current.reset) { current.count = 0; current.reset = now + config.windowMs; }
    current.count += 1; authAttempts.set(key, current);
    if (authAttempts.size > 10_000) {
      for (const [candidate, value] of authAttempts) if (now > value.reset) authAttempts.delete(candidate);
      if (authAttempts.size > 10_000) authAttempts.clear();
    }
    req.rateLimit = {
      limit: config.limit,
      remaining: Math.max(0, config.limit - current.count),
      reset: Math.ceil(current.reset / 1000),
    };
    if (current.count > config.limit) {
      const error = httpError(429, 'محاولات كثيرة، حاول لاحقًا');
      error.code = 'rate_limited';
      error.retryAfter = Math.max(1, Math.ceil((current.reset - now) / 1000));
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
      if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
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
        durationMs: Date.now() - req.startedAt, error: error.message,
      }));
      return sendJson(res, status, { error: error.message || 'حدث خطأ غير متوقع', requestId: req.requestId, ...(error.code ? { code: error.code } : {}), ...(error.orderSuspension ? { orderSuspension: error.orderSuspension } : {}) });
    }
  });
  server.db = db;
  return server;
}

function httpError(status, message) { const error = new Error(message); error.status = status; return error; }
function bearerToken(req) {
  const header = req.headers.authorization || '';
  return header.startsWith('Bearer ') ? header.slice(7) : null;
}
function cookieValue(req, name) {
  const cookies = String(req.headers.cookie || '').split(';').map((c) => c.trim());
  const found = cookies.find((c) => c.startsWith(`${name}=`));
  return found ? decodeURIComponent(found.slice(name.length + 1)) : null;
}
function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 3_500_000) reject(httpError(413, 'حجم الطلب كبير جدًا'));
      else chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(httpError(400, 'JSON غير صحيح')); }
    });
    req.on('error', reject);
  });
}
function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' });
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
  const forwardedProto = process.env.TRUST_PROXY === '1' ? String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() : '';
  if (forwardedProto === 'https' || process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  const origin = allowedCorsOrigin(req.headers.origin);
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Request-Id');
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

module.exports = { createApp, initDb, verifyFirebaseGoogleIdToken, allowedCorsOrigin, APP_VERSION, RATE_LIMITS };
