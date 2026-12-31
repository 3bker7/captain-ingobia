'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { approveCaptainDocuments } = require('./helpers/captain-documents');
const { createApp, RATE_LIMITS } = require('../src/server');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
let seq = 31000000;
const nextPhone = () => `010${String(seq++).slice(-8)}`;

function fakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(read('worker/schema.sql'));
  const prepare = (sql) => {
    let params = [];
    const statement = {
      bind(...values) { params = values.map((v) => (v === undefined ? null : v)); return statement; },
      async first() { return sqlite.prepare(sql).get(...params) || null; },
      async all() { return { results: sqlite.prepare(sql).all(...params) }; },
      async run() {
        const r = sqlite.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(r.changes || 0) } };
      },
      _runSync() {
        const r = sqlite.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(r.changes || 0) } };
      },
    };
    return statement;
  };
  return { sqlite, prepare, async batch(list) {
    sqlite.exec('BEGIN IMMEDIATE');
    try {
      const results = list.map((s) => s._runSync());
      sqlite.exec('COMMIT');
      return results;
    } catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  } };
}

async function setup(kind, t) {
  let req; let sqlite; let admin;
  if (kind === 'node') {
    const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true,
      captainDocumentUploadsEnabled: true, env: { DELIVERY_CODE_SECRET: 'abuse-node-secret' } });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(async () => { await new Promise((r) => server.close(r)); });
    const base = `http://127.0.0.1:${server.address().port}`;
    req = async (pathname, { method = 'GET', token, body, ip, headers = {} } = {}) => {
      const res = await fetch(base + pathname, { method,
        headers: { 'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(ip ? { 'X-Forwarded-For': ip } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined });
      return { status: res.status, headers: res.headers, data: await res.json().catch(() => ({})) };
    };
    sqlite = server.db;
    admin = (await req('/api/auth/login', { method: 'POST',
      body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } })).data;
  } else {
    const worker = await import('../worker/src/index.js');
    const db = fakeD1();
    sqlite = db.sqlite;
    const env = { DB: db, ADMIN_EMAIL: 'admin@abuse.test', ADMIN_PASSWORD: 'admin-password-123',
      CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1', DELIVERY_CODE_SECRET: 'abuse-worker-secret' };
    req = async (pathname, { method = 'GET', token, body, ip, headers = {} } = {}) => {
      const res = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
        method,
        headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(ip ? { 'CF-Connecting-IP': ip } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined }), env);
      return { status: res.status, headers: res.headers, data: await res.json().catch(() => ({})) };
    };
    admin = (await req('/api/auth/login', { method: 'POST',
      body: { identifier: 'admin@abuse.test', password: 'admin-password-123' } })).data;
  }
  assert.ok(admin.token, JSON.stringify(admin));
  const register = async (role, extra = {}, opts = {}) => {
    const r = await req('/api/auth/register', { method: 'POST', ...opts, body: {
      role, name: role, phone: nextPhone(), password: 'password123', gender: 'male', ...extra } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  };
  const makeCaptain = async (extra = {}, opts = {}) => {
    const captain = await register('captain', { vehicleType: 'taxi', ...extra }, opts);
    await approveCaptainDocuments(req, captain.token, admin.token);
    const verified = await req(`/api/admin/users/${captain.user.id}/verify`,
      { method: 'POST', token: admin.token, body: {}, ...opts });
    assert.equal(verified.status, 200, JSON.stringify(verified.data));
    return captain;
  };
  const completeOrder = async (customer, captain, opts = {}) => {
    const created = await req('/api/orders', { method: 'POST', token: customer.token, ...opts, body: {
      type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب',
      details: 'غرض', purchaseEstimate: 200, proposedFare: 50 } });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const order = created.data.order;
    const offer = await req(`/api/orders/${order.id}/offers`, { method: 'POST',
      token: captain.token, ...opts, body: { kind: 'accept', idempotencyKey: `abuse-${order.id}` } });
    assert.equal(offer.status, 201, JSON.stringify(offer.data));
    await req(`/api/orders/${order.id}/accept-offer`, { method: 'POST',
      token: customer.token, ...opts, body: { offerId: offer.data.offer.id } });
    for (const status of ['en_route_pickup', 'arrived_pickup']) {
      await req(`/api/orders/${order.id}/transition`, { method: 'POST',
        token: captain.token, ...opts, body: { status } });
    }
    await req(`/api/orders/${order.id}/purchase`, { method: 'POST',
      token: captain.token, ...opts, body: { actualPurchaseAmount: 200 } });
    for (const status of ['en_route_customer', 'delivered']) {
      await req(`/api/orders/${order.id}/transition`, { method: 'POST',
        token: captain.token, ...opts, body: { status } });
    }
    const shown = await req(`/api/orders/${order.id}/confirm-receipt`,
      { method: 'POST', token: customer.token, ...opts, body: { action: 'display' } });
    assert.match(shown.data.deliveryCode, /^\d{4}$/);
    const verify = () => req(`/api/orders/${order.id}/delivery-code-verify`,
      { method: 'POST', token: captain.token, ...opts, body: { code: shown.data.deliveryCode } });
    const completed = await verify();
    assert.equal(completed.status, 200, JSON.stringify(completed.data));
    return { order, verify };
  };
  return { req, sqlite, admin, register, makeCaptain, completeOrder };
}

test('abuse rate-limit buckets exist with Node/Worker parity', async () => {
  assert.deepEqual(RATE_LIMITS['register-phone'], { limit: 3, windowMs: 86400000 });
  assert.deepEqual(RATE_LIMITS['phone-verification-target'], { limit: 3, windowMs: 3600000 });
  assert.deepEqual(RATE_LIMITS['phone-verification-target-daily'], { limit: 10, windowMs: 86400000 });
  const worker = await import('../worker/src/index.js');
  assert.deepEqual(worker.RATE_LIMITS, RATE_LIMITS);
  assert.equal(worker.normalizeAccountPhone('010 1234-5678'), '+201012345678');
  assert.equal(worker.normalizeAccountPhone('00201012345678'), '+201012345678');
  assert.deepEqual(worker.accountPhoneVariants('+201012345678').sort(),
    ['+201012345678', '00201012345678', '01012345678', '1012345678', '201012345678'].sort());
});

for (const kind of ['node', 'worker']) {
  test(`${kind}: register limit follows the normalized phone across spellings and IPs`, async (t) => {
    const s = await setup(kind, t);
    const body = (phone, email) => ({ role: 'customer', name: 'عميل', phone, email,
      password: 'password123', gender: 'male' });
    const first = await s.req('/api/auth/register', { method: 'POST',
      body: body('01012345678', `first-${kind}@example.test`), ip: '198.51.100.1' });
    assert.equal(first.status, 201, JSON.stringify(first.data));
    assert.equal(first.data.user.phone, '+201012345678');
    // Same number, other spellings, other networks: duplicates, not new
    // accounts — and each attempt spends the per-number budget.
    for (const [phone, ip] of [['+201012345678', '198.51.100.2'], ['00201012345678', '198.51.100.3']]) {
      const dup = await s.req('/api/auth/register', { method: 'POST',
        body: body(phone, `dup-${ip}@example.test`), ip });
      assert.equal(dup.status, 409, JSON.stringify(dup.data));
    }
    const limited = await s.req('/api/auth/register', { method: 'POST',
      body: body('010 1234-5678', `limited-${kind}@example.test`), ip: '198.51.100.4' });
    assert.equal(limited.status, 429, JSON.stringify(limited.data));
    assert.equal(limited.data.code, 'rate_limited');
    assert.equal(s.sqlite.prepare(
      "SELECT MAX(count) c FROM rate_limit_counters WHERE bucket='register-phone'").get().c, 4);
    // The raw number is never stored in the counter keys.
    const rows = s.sqlite.prepare(
      "SELECT key_hash FROM rate_limit_counters WHERE bucket='register-phone'").all();
    assert.equal(JSON.stringify(rows).includes('01012345678'), false);
    // A different number is unaffected, and login accepts the local form.
    const other = await s.req('/api/auth/register', { method: 'POST',
      body: body(nextPhone(), `other-${kind}@example.test`), ip: '198.51.100.4' });
    assert.equal(other.status, 201, JSON.stringify(other.data));
    const login = await s.req('/api/auth/login', { method: 'POST',
      body: { identifier: '01012345678', password: 'password123' } });
    assert.equal(login.status, 200, JSON.stringify(login.data));
  });

  test(`${kind}: phone-verification limit follows the target number across accounts`, async (t) => {
    const s = await setup(kind, t);
    const target = '01112345678';
    const users = [];
    for (let i = 0; i < 4; i++) users.push(await s.register('customer'));
    for (let i = 0; i < 3; i++) {
      const started = await s.req('/api/me/phone/verification/start', { method: 'POST',
        token: users[i].token, body: { phone: target }, ip: `198.51.100.${10 + i}` });
      assert.equal(started.status, 202, JSON.stringify(started.data));
    }
    // A fourth account, a fourth network, the +20 spelling: still limited
    // because the TARGET number is what is being protected.
    const limited = await s.req('/api/me/phone/verification/start', { method: 'POST',
      token: users[3].token, body: { phone: '+201112345678' }, ip: '198.51.100.99' });
    assert.equal(limited.status, 429, JSON.stringify(limited.data));
    assert.equal(s.sqlite.prepare(
      "SELECT MAX(count) c FROM rate_limit_counters WHERE bucket='phone-verification-target'").get().c, 4);
    // The same account can still verify a different number.
    const other = await s.req('/api/me/phone/verification/start', { method: 'POST',
      token: users[3].token, body: { phone: '01212345678' } });
    assert.equal(other.status, 202, JSON.stringify(other.data));
  });

  test(`${kind}: linked referral waits for human review, approval grants exactly once`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register('customer');
    const referrer = await s.makeCaptain();
    const code = s.sqlite.prepare('SELECT referral_code FROM users WHERE id=?')
      .get(referrer.user.id).referral_code;
    const invited = await s.makeCaptain({ referralCode: code });
    // Strong identity link: both captains verified with the same document
    // reference. No shared IP/device is involved anywhere in this test.
    s.sqlite.prepare('UPDATE users SET verification_document_reference=? WHERE id IN (?,?)')
      .run('NID-SHARED-123', referrer.user.id, invited.user.id);
    const { verify } = await s.completeOrder(customer, invited);
    const reward = () => s.sqlite.prepare('SELECT * FROM referral_rewards WHERE referred_id=?')
      .get(invited.user.id);
    const balances = () => [referrer, invited].map((u) => s.sqlite.prepare(
      'SELECT fee_exempt_orders FROM users WHERE id=?').get(u.user.id).fee_exempt_orders);
    assert.equal(reward().status, 'pending');
    assert.equal(reward().risk_review_status, 'pending_review');
    assert.deepEqual(JSON.parse(reward().risk_reasons), ['shared_verification_reference']);
    assert.deepEqual(balances(), [0, 0]);
    // A signal is not a ban: both accounts stay active.
    assert.deepEqual(s.sqlite.prepare('SELECT status FROM users WHERE id IN (?,?) ORDER BY id')
      .all(referrer.user.id, invited.user.id).map((r) => r.status), ['active', 'active']);
    const signals = s.sqlite.prepare('SELECT * FROM account_risk_signals').all();
    assert.equal(signals.length, 1);
    assert.equal(signals[0].status, 'open');
    assert.match(signals[0].signal_hash, /^[0-9a-f]{64}$/);
    assert.equal(JSON.stringify(signals).includes('NID-SHARED-123'), false);
    // Retry does not grant or duplicate the signal while review is open.
    await verify();
    assert.deepEqual(balances(), [0, 0]);
    assert.equal(s.sqlite.prepare('SELECT COUNT(*) c FROM account_risk_signals').get().c, 1);
    // Admin sees the review with its evidence, then approves with a reason.
    const list = await s.req('/api/admin/power/referral-reviews', { token: s.admin.token });
    assert.equal(list.status, 200, JSON.stringify(list.data));
    assert.equal(list.data.reviews.length, 1);
    assert.equal(list.data.reviews[0].signals[0].signal_type, 'shared_verification_reference');
    const noReason = await s.req(
      `/api/admin/power/referral-reviews/${reward().id}/review`,
      { method: 'POST', token: s.admin.token, body: { decision: 'approve' } });
    assert.equal(noReason.status, 422, JSON.stringify(noReason.data));
    const approved = await s.req(
      `/api/admin/power/referral-reviews/${reward().id}/review`,
      { method: 'POST', token: s.admin.token,
        body: { decision: 'approve', reason: 'مستندات مختلفة بعد الفحص اليدوي' } });
    assert.equal(approved.status, 200, JSON.stringify(approved.data));
    assert.equal(approved.data.granted, true);
    assert.equal(reward().status, 'granted');
    assert.equal(reward().risk_review_status, 'approved');
    assert.deepEqual(balances(), [15, 15]);
    assert.equal(s.sqlite.prepare('SELECT status FROM account_risk_signals').get().status, 'dismissed');
    await verify();
    assert.deepEqual(balances(), [15, 15]);
  });

  test(`${kind}: shared network/device alone never pauses a referral`, async (t) => {
    const s = await setup(kind, t);
    // Same egress IP and same device User-Agent for registration,
    // verification and the invited captain's first completed order.
    // Distinct phones/emails/documents: no strong identity signal exists,
    // so the 15+15 reward must grant with no risk review at all.
    const shared = { ip: '203.0.113.77',
      headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 14; SharedFamilyPhone)' } };
    const customer = await s.register('customer', {}, shared);
    const referrer = await s.makeCaptain({ email: `shared-net-referrer-${kind}@example.test` }, shared);
    const code = s.sqlite.prepare('SELECT referral_code FROM users WHERE id=?')
      .get(referrer.user.id).referral_code;
    const invited = await s.makeCaptain(
      { referralCode: code, email: `shared-net-invited-${kind}@example.test` }, shared);
    await s.completeOrder(customer, invited, shared);
    const reward = s.sqlite.prepare('SELECT * FROM referral_rewards WHERE referred_id=?')
      .get(invited.user.id);
    assert.equal(reward.status, 'granted');
    assert.equal(reward.risk_review_status, 'clear');
    assert.equal(s.sqlite.prepare('SELECT COUNT(*) c FROM account_risk_signals').get().c, 0);
    assert.deepEqual([referrer, invited].map((u) => s.sqlite.prepare(
      'SELECT fee_exempt_orders FROM users WHERE id=?').get(u.user.id).fee_exempt_orders), [15, 15]);
  });

  test(`${kind}: rejected referral review never grants, even on retry`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register('customer');
    // Gmail dot/plus variants of one mailbox on both sides of the referral.
    const referrer = await s.makeCaptain({ email: `abuse.link.${kind}@gmail.com` });
    const code = s.sqlite.prepare('SELECT referral_code FROM users WHERE id=?')
      .get(referrer.user.id).referral_code;
    const invited = await s.makeCaptain({ referralCode: code,
      email: `abuselink${kind}+captain@googlemail.com` });
    const { verify } = await s.completeOrder(customer, invited);
    const reward = s.sqlite.prepare('SELECT * FROM referral_rewards WHERE referred_id=?')
      .get(invited.user.id);
    assert.equal(reward.risk_review_status, 'pending_review');
    assert.deepEqual(JSON.parse(reward.risk_reasons), ['shared_email_variant']);
    const rejected = await s.req(
      `/api/admin/power/referral-reviews/${reward.id}/review`,
      { method: 'POST', token: s.admin.token,
        body: { decision: 'reject', reason: 'نفس البريد بصيغ مختلفة' } });
    assert.equal(rejected.status, 200, JSON.stringify(rejected.data));
    assert.equal(rejected.data.granted, false);
    await verify();
    const after = s.sqlite.prepare('SELECT * FROM referral_rewards WHERE id=?').get(reward.id);
    assert.equal(after.status, 'pending');
    assert.equal(after.risk_review_status, 'rejected');
    assert.deepEqual([referrer, invited].map((u) => s.sqlite.prepare(
      'SELECT fee_exempt_orders FROM users WHERE id=?').get(u.user.id).fee_exempt_orders), [0, 0]);
    assert.equal(s.sqlite.prepare('SELECT status FROM account_risk_signals').get().status, 'confirmed');
    // A decided review cannot be decided again.
    const again = await s.req(`/api/admin/power/referral-reviews/${reward.id}/review`,
      { method: 'POST', token: s.admin.token,
        body: { decision: 'approve', reason: 'محاولة تانية' } });
    assert.equal(again.status, 409, JSON.stringify(again.data));
  });
}

test('migration 0033 and schema parity for account risk signals', () => {
  const migration = read('worker/migrations/0033_account_risk_referral_review.sql');
  assert.match(migration, /CREATE TABLE IF NOT EXISTS account_risk_signals/);
  assert.match(migration, /UNIQUE\(user_id, related_user_id, signal_type, signal_hash\)/);
  assert.match(migration, /ALTER TABLE referral_rewards ADD COLUMN risk_review_status/);
  for (const file of ['src/server.js', 'worker/src/index.js', 'worker/schema.sql', 'db/schema.sql']) {
    const src = read(file);
    assert.match(src, /account_risk_signals/, file);
    assert.match(src, /risk_review_status/, file);
    assert.match(src, /idx_account_risk_signals_status_created/, file);
    assert.match(src, /idx_account_risk_signals_pair/, file);
  }
  for (const file of ['src/server.js', 'worker/src/index.js']) {
    const src = read(file);
    assert.match(src, /register-phone/, file);
    assert.match(src, /phone-verification-target/, file);
    assert.match(src, /referral-reviews/, file);
    // No IP/device-based account-link signal may creep in.
    assert.equal(/signal_type[^\\n]*(ip|device|network)/i.test(src), false, file);
  }
});
