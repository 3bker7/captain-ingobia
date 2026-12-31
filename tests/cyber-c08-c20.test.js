'use strict';
// C-08 (phone identity / step-up / re-verification) and C-20 (deletion,
// export cap, session cap, malformed cookie) regressions, Node + Worker.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');

const root = path.join(__dirname, '..');
const sha256 = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');
const iso = (ms) => new Date(ms).toISOString();
const PASSWORD = 'password123';

async function makeNode(options = {}) {
  const dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-c08-')), 'test.sqlite');
  const server = createApp({ dbPath, allowDevAdminBootstrap: true, ...options });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (pathname, { method = 'GET', token, body, headers = {} } = {}) => {
    const response = await fetch(`${base}${pathname}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await response.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: response.status, headers: response.headers, data, text };
  };
  const db = new DatabaseSync(dbPath);
  return {
    req, db,
    adminLogin: () => req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } }),
    async close() { db.close(); await new Promise((resolve) => server.close(resolve)); },
  };
}

async function makeWorker() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker', 'schema.sql'), 'utf8'));
  const prepare = (sql) => {
    let params = [];
    const statement = {
      bind(...values) { params = values.map((v) => (v === undefined ? null : v)); return statement; },
      async first() { return sqlite.prepare(sql).get(...params) || null; },
      async all() { return { results: sqlite.prepare(sql).all(...params) }; },
      async run() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
      _runSync() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
    };
    return statement;
  };
  const db = {
    prepare,
    async batch(statements) {
      sqlite.exec('BEGIN IMMEDIATE');
      try { const out = statements.map((s) => s._runSync()); sqlite.exec('COMMIT'); return out; }
      catch (error) { sqlite.exec('ROLLBACK'); throw error; }
    },
  };
  const worker = await import('../worker/src/index.js');
  const env = { DB: db, ADMIN_EMAIL: 'admin@c08.test', ADMIN_PASSWORD: 'admin-password-123' };
  const req = async (pathname, { method = 'GET', token, body, headers = {} } = {}) => {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method,
      headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    }), env);
    const text = await response.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: response.status, headers: response.headers, data, text };
  };
  return {
    req, db: sqlite,
    adminLogin: () => req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@c08.test', password: 'admin-password-123' } }),
    async close() { sqlite.close(); },
  };
}

async function register(h, { role = 'customer', phone, email, gender = 'male', name = 'مستخدم اختبار' }) {
  const result = await h.req('/api/auth/register', {
    method: 'POST',
    body: { role, name, phone, email, password: PASSWORD, gender, ...(role === 'captain' ? { vehicleType: 'taxi', vehiclePlate: 'أ ب 123' } : {}) },
  });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result.data;
}

function backdateSession(h, userId) {
  h.db.prepare('UPDATE sessions SET created_at=? WHERE user_id=?').run(iso(Date.now() - 3600e3), userId);
}

function insertChallenge(h, { id, userId, phoneE164, code = '123456' }) {
  const now = iso(Date.now());
  h.db.prepare(`INSERT INTO phone_verification_challenges
    (id,user_id,phone_e164,phone_hash,code_hash,provider,status,attempts,max_attempts,expires_at,created_at,updated_at)
    VALUES(?,?,?,?,?,?,'pending',0,5,?,?,?)`)
    .run(id, userId, phoneE164, sha256(`:${phoneE164}`), sha256(`:${id}:${phoneE164}:${code}`),
      'test', iso(Date.now() + 600e3), now, now);
}

function insertOrder(h, { id, customerId, captainId, status = 'completed' }) {
  const now = iso(Date.now());
  h.db.prepare(`INSERT INTO orders(id,customer_id,captain_id,type,place_name,pickup_address,dropoff_address,
      pickup_lat,pickup_lng,details,purchase_estimate,proposed_fare,passenger_name,passenger_phone,
      recipient_name,recipient_phone,status,created_at,updated_at,completed_at)
    VALUES(?,?,?,'purchase','مكان خاص','عنوان العميل السري','عنوان التسليم السري',30.1,31.2,
      'تفاصيل خاصة جدا',100,50,'راكب خاص','01099999999','مستلم خاص','01088888888',?,?,?,?)`)
    .run(id, customerId, captainId, status, now, now, now);
}

async function runSuite(label, make, phonePrefix) {
  const h = await make();
  const P = (n) => `${phonePrefix}${String(n).padStart(8, '0')}`;
  try {
    // --- profile phone change: step-up, verified reset, duplicate variant
    const a = await register(h, { phone: P(1), email: `a-${label}@example.test` });
    const b = await register(h, { phone: P(2) });
    h.db.prepare("UPDATE users SET phone_verified_at=?, phone_verification_status='verified' WHERE id=?")
      .run(iso(Date.now()), a.user.id);
    backdateSession(h, a.user.id);
    let result = await h.req('/api/me/profile', {
      method: 'POST', token: a.token, body: { name: a.user.name, phone: P(3), gender: 'male' },
    });
    assert.equal(result.status, 401, `${label} old-session phone change: ${JSON.stringify(result.data)}`);
    assert.equal(result.data.code, 'step_up_required');
    result = await h.req('/api/me/profile', {
      method: 'POST', token: a.token,
      body: { name: a.user.name, phone: P(3), gender: 'male', password: PASSWORD },
    });
    assert.equal(result.status, 200, `${label} password step-up phone change: ${JSON.stringify(result.data)}`);
    let row = h.db.prepare('SELECT phone,phone_verified_at,phone_verification_status FROM users WHERE id=?').get(a.user.id);
    assert.equal(row.phone_verified_at, null, `${label} verified reset on phone change`);
    assert.equal(row.phone_verification_status, 'unverified');
    // duplicate in another spelling (+20…) of b's number
    result = await h.req('/api/me/profile', {
      method: 'POST', token: a.token,
      body: { name: a.user.name, phone: `+20${P(2).slice(1)}`, gender: 'male', password: PASSWORD },
    });
    assert.equal(result.status, 409, `${label} duplicate variant: ${JSON.stringify(result.data)}`);

    // --- gender change of a verified captain: pending + offers rejected
    const captain = await register(h, { role: 'captain', phone: P(4) });
    const customer = await register(h, { phone: P(5) });
    h.db.prepare("UPDATE users SET verification_status='verified' WHERE id=?").run(captain.user.id);
    insertOrder(h, { id: `${label}-ord1`, customerId: customer.user.id, captainId: captain.user.id, status: 'published' });
    const now = iso(Date.now());
    h.db.prepare(`INSERT INTO offers(id,order_id,captain_id,kind,fare,status,idempotency_key,created_at,updated_at)
      VALUES(?,?,?,'accept',50,'pending',?,?,?)`)
      .run(`${label}-off1`, `${label}-ord1`, captain.user.id, `${label}-off1-key`, now, now);
    result = await h.req('/api/me/profile', {
      method: 'POST', token: captain.token, body: { name: captain.user.name, phone: P(4), gender: 'female' },
    });
    assert.equal(result.status, 200, `${label} gender change: ${JSON.stringify(result.data)}`);
    row = h.db.prepare('SELECT verification_status FROM users WHERE id=?').get(captain.user.id);
    assert.equal(row.verification_status, 'pending', `${label} gender change re-verification`);
    assert.equal(h.db.prepare('SELECT status FROM offers WHERE id=?').get(`${label}-off1`).status, 'rejected',
      `${label} gender change invalidates offers`);

    // --- verification submission phone change resets phone-verified
    h.db.prepare("UPDATE users SET verification_status='verified',phone_verified_at=?,phone_verification_status='verified' WHERE id=?")
      .run(iso(Date.now()), captain.user.id);
    result = await h.req('/api/me/verification', {
      method: 'POST', token: captain.token,
      body: { phone: P(6), gender: 'female', vehicleType: 'taxi', vehiclePlate: 'أ ب 123' },
    });
    assert.equal(result.status, 200, `${label} verification phone change: ${JSON.stringify(result.data)}`);
    row = h.db.prepare('SELECT phone,phone_verified_at,verification_status FROM users WHERE id=?').get(captain.user.id);
    assert.equal(row.phone_verified_at, null, `${label} verification resets phone verified`);
    assert.equal(row.verification_status, 'pending');

    // --- admin confirm bound to challenge
    const admin = await h.adminLogin();
    assert.equal(admin.status, 200, `${label} admin login`);
    const noChallenge = await register(h, { phone: P(7) });
    result = await h.req(`/api/admin/users/${noChallenge.user.id}/phone-verification/confirm`, {
      method: 'POST', token: admin.data.token, body: { note: 'تأكيد يدوي', phone: P(8) },
    });
    assert.equal(result.status, 409, `${label} admin confirm without challenge: ${JSON.stringify(result.data)}`);
    assert.equal(result.data.code, 'phone_challenge_required');
    const started = await h.req('/api/me/phone/verification/start', {
      method: 'POST', token: noChallenge.token, body: { phone: P(8) },
    });
    assert.equal(started.status, 202, `${label} challenge start: ${JSON.stringify(started.data)}`);
    result = await h.req(`/api/admin/users/${noChallenge.user.id}/phone-verification/confirm`, {
      method: 'POST', token: admin.data.token,
      body: { note: 'تأكيد يدوي', challengeId: started.data.challenge.id, phone: P(9) },
    });
    assert.equal(result.status, 422, `${label} admin confirm mismatched phone: ${JSON.stringify(result.data)}`);
    assert.equal(result.data.code, 'phone_challenge_mismatch');
    result = await h.req(`/api/admin/users/${noChallenge.user.id}/phone-verification/confirm`, {
      method: 'POST', token: admin.data.token,
      body: { note: 'تأكيد يدوي', challengeId: started.data.challenge.id },
    });
    assert.equal(result.status, 200, `${label} admin confirm bound challenge: ${JSON.stringify(result.data)}`);
    row = h.db.prepare('SELECT phone,phone_verified_at FROM users WHERE id=?').get(noChallenge.user.id);
    assert.equal(row.phone, `+20${P(8).slice(1)}`);
    assert.ok(row.phone_verified_at);

    // --- OTP verify: number claimed by another account -> 409, stays pending
    const otpUser = await register(h, { phone: P(10) });
    insertChallenge(h, { id: `${label}-ch1`, userId: otpUser.user.id, phoneE164: `+20${P(2).slice(1)}` });
    result = await h.req('/api/me/phone/verification/verify', {
      method: 'POST', token: otpUser.token, body: { challengeId: `${label}-ch1`, code: '123456' },
    });
    assert.equal(result.status, 409, `${label} OTP duplicate number: ${JSON.stringify(result.data)}`);
    assert.equal(h.db.prepare('SELECT status FROM phone_verification_challenges WHERE id=?')
      .get(`${label}-ch1`).status, 'pending', `${label} OTP challenge survives conflict`);
    assert.notEqual(h.db.prepare('SELECT phone FROM users WHERE id=?').get(otpUser.user.id).phone,
      `+20${P(2).slice(1)}`);

    // --- export: step-up for old session, password header passes; cap
    const exporter = await register(h, { phone: P(11) });
    backdateSession(h, exporter.user.id);
    result = await h.req('/api/me/export', { token: exporter.token });
    assert.equal(result.status, 401, `${label} old-session export: ${result.status}`);
    assert.equal(result.data.code, 'step_up_required');
    result = await h.req('/api/me/export', {
      token: exporter.token, headers: { 'x-current-password': PASSWORD },
    });
    assert.equal(result.status, 200, `${label} password-header export: ${result.status}`);
    const capped = await register(h, { phone: P(12) });
    const insertNotification = h.db.prepare(
      "INSERT INTO notifications(id,user_id,title,body,category,is_read,created_at) VALUES(?,?, 't','b','account',0,?)");
    h.db.exec('BEGIN');
    for (let i = 0; i < 10005; i++) insertNotification.run(`${label}-n${i}`, capped.user.id, now);
    h.db.exec('COMMIT');
    result = await h.req('/api/me/export', { token: capped.token });
    assert.equal(result.status, 200, `${label} capped export status`);
    assert.equal(result.data.notifications.length, 10000, `${label} export per-collection cap`);
    assert.equal(result.data.exportMeta.truncated, true, `${label} export truncated flag`);
    assert.equal(result.data.exportMeta.complete, false, `${label} export complete=false when capped`);

    // --- delete: step-up, counterparty redaction, anti-abuse re-register
    const delCaptain = await register(h, { role: 'captain', phone: P(13), email: `del-${label}@example.test` });
    insertOrder(h, { id: `${label}-ord2`, customerId: customer.user.id, captainId: delCaptain.user.id });
    h.db.prepare('UPDATE users SET order_suspended_until=? WHERE id=?')
      .run(iso(Date.now() + 7 * 24 * 3600e3), delCaptain.user.id);
    backdateSession(h, delCaptain.user.id);
    result = await h.req('/api/me/delete-account', {
      method: 'POST', token: delCaptain.token, body: { confirmation: 'حذف حسابي' },
    });
    assert.equal(result.status, 401, `${label} old-session delete: ${JSON.stringify(result.data)}`);
    result = await h.req('/api/me/delete-account', {
      method: 'POST', token: delCaptain.token, body: { confirmation: 'حذف حسابي', password: PASSWORD },
    });
    assert.equal(result.status, 200, `${label} delete with password: ${JSON.stringify(result.data)}`);
    const order = h.db.prepare('SELECT * FROM orders WHERE id=?').get(`${label}-ord2`);
    assert.equal(order.pickup_address, '[محذوف]', `${label} captain deletion redacts customer address`);
    assert.equal(order.pickup_lat, null, `${label} captain deletion redacts customer GPS`);
    assert.equal(order.details, '[محذوف]', `${label} captain deletion redacts details`);
    assert.equal(order.passenger_phone, null, `${label} captain deletion redacts passenger phone`);
    assert.equal(order.recipient_phone, null, `${label} captain deletion redacts recipient phone`);
    result = await h.req('/api/auth/register', {
      method: 'POST',
      body: { role: 'customer', name: 'عودة موقوف', phone: P(13), password: PASSWORD, gender: 'male' },
    });
    assert.equal(result.status, 403, `${label} suspended re-register by phone: ${JSON.stringify(result.data)}`);
    assert.equal(result.data.code, 'account_reregistration_review');
    result = await h.req('/api/auth/register', {
      method: 'POST',
      body: { role: 'customer', name: 'عودة موقوف', phone: P(14), email: `del-${label}@example.test`, password: PASSWORD, gender: 'male' },
    });
    assert.equal(result.status, 403, `${label} suspended re-register by email: ${JSON.stringify(result.data)}`);
    const hashes = h.db.prepare('SELECT identity_hash FROM deleted_identity_hashes').all();
    assert.ok(hashes.length >= 2, `${label} anti-abuse hashes retained`);
    assert.ok(!JSON.stringify(hashes).includes(P(13)), `${label} no plaintext phone in hashes`);

    // --- session cap: register + 10 logins -> at most 10 sessions
    const sess = await register(h, { phone: P(15) });
    let lastToken = sess.token;
    for (let i = 0; i < 10; i++) {
      const login = await h.req('/api/auth/login', {
        method: 'POST', body: { identifier: P(15), password: PASSWORD },
      });
      assert.equal(login.status, 200, `${label} login ${i}: ${JSON.stringify(login.data)}`);
      lastToken = login.data.token;
    }
    const count = h.db.prepare('SELECT COUNT(*) c FROM sessions WHERE user_id=?').get(sess.user.id).c;
    assert.ok(count <= 10, `${label} session cap (got ${count})`);
    result = await h.req('/api/me', { token: lastToken });
    assert.equal(result.status, 200, `${label} newest session survives cap`);
    result = await h.req('/api/me', { token: sess.token });
    assert.equal(result.status, 401, `${label} oldest session pruned by cap`);

    // --- malformed cookie -> 401, never 500
    result = await h.req('/api/me', { headers: { Cookie: 'ingobia_session=%' } });
    assert.equal(result.status, 401, `${label} malformed cookie: ${result.status} ${result.text.slice(0, 200)}`);
    result = await h.req('/api/me', { headers: { Cookie: '__Host-ingobia_session=%zz; ingobia_refresh=%' } });
    assert.equal(result.status, 401, `${label} malformed host cookie: ${result.status}`);
  } finally {
    await h.close();
  }
}

test('C-08/C-20 Node: phone identity, step-up, deletion, export/session caps, cookie', async () => {
  await runSuite('node', makeNode, '010');
});

test('C-08/C-20 Worker: phone identity, step-up, deletion, export/session caps, cookie', async () => {
  await runSuite('worker', makeWorker, '011');
});

test('C-08 Node: recent Google auth_time satisfies step-up, stale does not', async () => {
  let authTime = Math.floor(Date.now() / 1000);
  const h = await makeNode({
    verifyGoogleIdToken: async () => ({
      subject: 'google-subject-1', email: 'gstep@example.test', name: 'G', authTime,
    }),
  });
  try {
    const user = await register(h, { phone: '01200000001', email: 'gstep@example.test' });
    backdateSession(h, user.user.id);
    let result = await h.req('/api/me/export', {
      token: user.token, headers: { 'x-google-id-token': 'token' },
    });
    assert.equal(result.status, 200, `recent google step-up: ${JSON.stringify(result.data).slice(0, 300)}`);
    authTime = Math.floor(Date.now() / 1000) - 3600;
    result = await h.req('/api/me/export', {
      token: user.token, headers: { 'x-google-id-token': 'token' },
    });
    assert.equal(result.status, 401, 'stale google auth_time rejected');
    assert.equal(result.data.code, 'step_up_required');
  } finally {
    await h.close();
  }
});
