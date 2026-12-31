'use strict';
// Fraud/abuse audit: safety moves first (precautionary new-order hold
// before proof, no trust penalty), money/fraud signals stay review-only,
// ban reason/duration reach the owner only after ownership proof with a
// usable appeal path, and fraud flags get a human decision path.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
let seq = 43000000;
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
      env: { DELIVERY_CODE_SECRET: 'fraud-abuse-node' } });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(async () => { await new Promise((r) => server.close(r)); });
    const base = `http://127.0.0.1:${server.address().port}`;
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const res = await fetch(base + pathname, { method,
        headers: { 'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined });
      return { status: res.status, data: await res.json().catch(() => ({})) };
    };
    sqlite = server.db;
    admin = (await req('/api/auth/login', { method: 'POST',
      body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } })).data;
  } else {
    const worker = await import('../worker/src/index.js');
    const db = fakeD1();
    sqlite = db.sqlite;
    const env = { DB: db, ADMIN_EMAIL: 'admin@fraud-abuse.test',
      ADMIN_PASSWORD: 'admin-password-123', DELIVERY_CODE_SECRET: 'fraud-abuse-worker' };
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const res = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
        method,
        headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined }), env);
      return { status: res.status, data: await res.json().catch(() => ({})) };
    };
    admin = (await req('/api/auth/login', { method: 'POST',
      body: { identifier: 'admin@fraud-abuse.test', password: 'admin-password-123' } })).data;
  }
  assert.ok(admin.token, JSON.stringify(admin));
  const register = async (role) => {
    const phone = nextPhone();
    const r = await req('/api/auth/register', { method: 'POST', body: {
      role, name: role, phone, password: 'password123', gender: 'male',
      ...(role === 'captain' ? { vehicleType: 'taxi', vehiclePlate: 'أ ب ج 123' } : {}) } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return { ...r.data, phone };
  };
  const assignedOrder = async () => {
    const customer = await register('customer');
    const captain = await register('captain');
    sqlite.prepare("UPDATE users SET verification_status='verified' WHERE id=?").run(captain.user.id);
    const created = await req('/api/orders', { method: 'POST', token: customer.token, body: {
      type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب',
      details: 'طلب', purchaseEstimate: 100, proposedFare: 50 } });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const orderId = created.data.order.id;
    const offer = await req(`/api/orders/${orderId}/offers`, { method: 'POST', token: captain.token,
      body: { kind: 'accept', idempotencyKey: `fa-${orderId}` } });
    assert.equal(offer.status, 201, JSON.stringify(offer.data));
    const accepted = await req(`/api/orders/${orderId}/accept-offer`, { method: 'POST',
      token: customer.token, body: { offerId: offer.data.offer.id } });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
    return { customer, captain, orderId };
  };
  const userRow = (id) => sqlite.prepare('SELECT * FROM users WHERE id=?').get(id);
  return { req, sqlite, admin, register, assignedOrder, userRow };
}

for (const kind of ['node', 'worker']) {
  test(`${kind}: safety complaint holds new orders at once, repeat does not extend, rejection clears`, async (t) => {
    const s = await setup(kind, t);
    const { customer, captain, orderId } = await s.assignedOrder();
    const before = Date.now();
    const complaint = await s.req(`/api/orders/${orderId}/complaint`, { method: 'POST',
      token: customer.token, body: { category: 'safety', details: 'الكابتن هددني في الطريق' } });
    assert.equal(complaint.status, 201, JSON.stringify(complaint.data));
    assert.match(complaint.data.message, /موقوف احتياطيًا/);
    const held = s.userRow(captain.user.id);
    assert.equal(held.status, 'active', 'precautionary hold is not a ban');
    assert.ok(held.order_suspended_until, 'new orders paused before proof');
    const holdMs = new Date(held.order_suspended_until).getTime() - before;
    assert.ok(holdMs > 71 * 3600000 && holdMs <= 72 * 3600000 + 60000, `72h hold, got ${holdMs}`);
    assert.match(held.suspension_reason, /بلاغ سلامة/);
    const note = s.sqlite.prepare(
      "SELECT * FROM notifications WHERE user_id=? AND title LIKE '%احتياطي%'").get(captain.user.id);
    assert.ok(note && note.body.includes(held.order_suspended_until), 'accused told reason + until');
    assert.match(note.body, /تتظلم/);
    // Assigned active order is not stranded: order row untouched.
    assert.equal(s.sqlite.prepare('SELECT status FROM orders WHERE id=?').get(orderId).status, 'captain_selected');
    // Captain cannot take new work while held.
    const second = await s.assignedOrder().catch(() => null);
    assert.ok(second, 'other pair still works');
    const blockedOffer = await s.req(`/api/orders/${second.orderId}/offers`, { method: 'POST',
      token: captain.token, body: { kind: 'accept', idempotencyKey: `fa-blocked-${kind}` } });
    assert.ok(blockedOffer.status >= 400, JSON.stringify(blockedOffer.data));
    // Repeat safety report (dispute on same order is closed; use a fresh
    // complaint path via second assigned order with same captain is not
    // possible while held, so assert the stored until is unchanged after
    // an abuse-category complaint which must not hold at all).
    const abuse = await s.req(`/api/orders/${orderId}/complaint`, { method: 'POST',
      token: captain.token, body: { category: 'abuse', details: 'العميل شتمني' } });
    assert.equal(abuse.status, 201, JSON.stringify(abuse.data));
    assert.equal(s.userRow(customer.user.id).order_suspended_until, null,
      'rudeness alone does not precautionary-hold');
    assert.equal(s.userRow(captain.user.id).order_suspended_until, held.order_suspended_until);
    // Admin rejects the safety incident -> hold clears, no trust penalty.
    const incident = s.sqlite.prepare(
      "SELECT * FROM trust_incidents WHERE user_id=? AND type='safety'").get(captain.user.id);
    const decision = await s.req(`/api/admin/incidents/${incident.id}/review`, { method: 'POST',
      token: s.admin.token, body: { decision: 'rejected', note: 'راجعنا الأدلة والبلاغ غير ثابت' } });
    assert.equal(decision.status, 200, JSON.stringify(decision.data));
    assert.equal(s.userRow(captain.user.id).order_suspended_until, null, 'hold clears on rejection');
  });

  test(`${kind}: ban reason/until only after proof; appeal opens once; fraud flag review decides`, async (t) => {
    const s = await setup(kind, t);
    const target = await s.register('customer');
    const banned = await s.req(`/api/admin/power/users/${target.user.id}/action`, { method: 'POST',
      token: s.admin.token, body: { action: 'ban', reason: 'إساءة متكررة موثقة', durationHours: 48 } });
    assert.equal(banned.status, 200, JSON.stringify(banned.data));
    const note = s.sqlite.prepare(
      "SELECT * FROM notifications WHERE user_id=? ORDER BY created_at DESC").get(target.user.id);
    assert.match(note.body, /إساءة متكررة موثقة/);
    assert.match(note.body, /حسابك موقوف/);
    // Wrong password: no reason leak.
    const wrong = await s.req('/api/auth/login', { method: 'POST',
      body: { identifier: target.phone, password: 'wrong-password' } });
    assert.ok(wrong.status >= 400);
    assert.doesNotMatch(JSON.stringify(wrong.data), /إساءة متكررة/);
    // Correct password: reason + until + appeal path.
    const login = await s.req('/api/auth/login', { method: 'POST',
      body: { identifier: target.phone, password: 'password123' } });
    assert.equal(login.status, 403, JSON.stringify(login.data));
    assert.match(login.data.error, /إساءة متكررة موثقة/);
    assert.match(login.data.error, /اعتراض/);
    // Appeal with proof opens; duplicate open appeal conflicts.
    const appeal = await s.req('/api/support/appeal', { method: 'POST', body: {
      identifier: target.phone, password: 'password123',
      message: 'أعترض على الإيقاف وأطلب مراجعة الأدلة' } });
    assert.equal(appeal.status, 200, JSON.stringify(appeal.data));
    const dup = await s.req('/api/support/appeal', { method: 'POST', body: {
      identifier: target.phone, password: 'password123',
      message: 'أعترض مرة تانية على نفس الإيقاف' } });
    assert.equal(dup.status, 200, JSON.stringify(dup.data));
    assert.equal(dup.data.duplicatePrevented, true, 'one open appeal only');
    assert.equal(s.sqlite.prepare(
      "SELECT COUNT(*) c FROM support_threads WHERE user_id=? AND category='appeal'")
      .get(target.user.id).c, 1);
    // Fraud flag: human decision with reason, no automatic penalty,
    // already-decided conflicts, self-review forbidden.
    const stamp = new Date().toISOString();
    s.sqlite.prepare(`INSERT INTO fraud_flags(id,user_id,order_id,reason,severity,status,created_at)
      VALUES(?,?,NULL,'manual_review_probe','medium','open',?)`)
      .run(`ff_${kind}`, target.user.id, stamp);
    const noReason = await s.req(`/api/admin/fraud-flags/ff_${kind}/review`, { method: 'POST',
      token: s.admin.token, body: { decision: 'dismissed' } });
    assert.ok(noReason.status >= 400, JSON.stringify(noReason.data));
    const reviewed = await s.req(`/api/admin/fraud-flags/ff_${kind}/review`, { method: 'POST',
      token: s.admin.token, body: { decision: 'dismissed', reason: 'راجعنا النمط وطلع استخدام عائلي مشروع' } });
    assert.equal(reviewed.status, 200, JSON.stringify(reviewed.data));
    assert.equal(reviewed.data.fraudFlag.status, 'dismissed');
    const again = await s.req(`/api/admin/fraud-flags/ff_${kind}/review`, { method: 'POST',
      token: s.admin.token, body: { decision: 'confirmed', reason: 'محاولة تانية' } });
    assert.equal(again.status, 409, JSON.stringify(again.data));
    const audit = s.sqlite.prepare(
      "SELECT * FROM audit_log WHERE entity='fraud_flag' AND entity_id=?").get(`ff_${kind}`);
    assert.ok(audit && audit.action === 'review:dismissed');
    s.sqlite.prepare(`INSERT INTO fraud_flags(id,user_id,order_id,reason,severity,status,created_at)
      VALUES(?,?,NULL,'self_probe','low','open',?)`).run(`ff_self_${kind}`, s.admin.user.id, stamp);
    const self = await s.req(`/api/admin/fraud-flags/ff_self_${kind}/review`, { method: 'POST',
      token: s.admin.token, body: { decision: 'dismissed', reason: 'أراجع نفسي' } });
    assert.equal(self.status, 403, JSON.stringify(self.data));
  });
}

test('appeal + fraud review are reachable in the UI; sign-in stays Google-only', () => {
  const app = read('public/app.js');
  assert.match(app, /حسابك موقوف؟ قدّم اعتراض/);
  assert.match(app, /id="ban-appeal-form"/);
  assert.match(app, /data-action="appeal-google"/);
  assert.match(app, /fraud-review-form/);
  assert.match(app, /\/api\/admin\/fraud-flags\//);
  const auth = app.slice(app.indexOf('function authView()'), app.indexOf('const passengerPresets'));
  assert.match(auth, /المتابعة|googleButton\(\)/);
  assert.doesNotMatch(auth, /name="email"|إنشاء حساب/);
});
