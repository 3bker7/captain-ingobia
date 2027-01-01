'use strict';
// ChatGPT money review 2027-01-01: (1) admin fee tiers accepted a
// fractional platform fee (10.50) via money(); platform fee tiers are
// whole pounds only, and a stored fractional tier must never price an
// order. Support discount up to 50% may still leave 7.50 of 15.
// (2) refund_fee manager notification in Worker reached base admins
// only, and both engines missed base developers; recipients are
// active admin/developer (base or effectively granted), never actor.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const domain = require('../src/domain');
const root = path.join(__dirname, '..');
let seq = 88000000;
const phone = () => `010${String(seq++).slice(-8)}`;

function fakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8'));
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
  return { sqlite, prepare, async batch(statements) {
    sqlite.exec('BEGIN IMMEDIATE');
    try { const r = statements.map((s) => s._runSync()); sqlite.exec('COMMIT'); return r; }
    catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  } };
}

async function setup(kind, t) {
  let req; let sqlite; let adminLogin;
  if (kind === 'node') {
    const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(async () => { await new Promise((r) => server.close(r)); });
    const base = `http://127.0.0.1:${server.address().port}`;
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await fetch(`${base}${pathname}`, { method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined });
      return { status: response.status, data: await response.json() };
    };
    sqlite = server.db;
    adminLogin = { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' };
  } else {
    const worker = await import('../worker/src/index.js');
    const db = fakeD1(); sqlite = db.sqlite;
    const env = { DB: db, ADMIN_EMAIL: 'admin@fee-tier.test', ADMIN_PASSWORD: 'admin-password-123', DELIVERY_CODE_SECRET: 'fee-tier-secret' };
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, { method,
        headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined }), env);
      return { status: response.status, data: await response.json() };
    };
    adminLogin = { identifier: 'admin@fee-tier.test', password: 'admin-password-123' };
  }
  const register = async (name) => {
    const p = phone();
    const r = await req('/api/auth/register', { method: 'POST',
      body: { role: 'customer', name, phone: p, password: 'password123', gender: 'male' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return { ...r.data, phone: p };
  };
  const admin = (await req('/api/auth/login', { method: 'POST', body: adminLogin })).data;
  return { req, sqlite, register, admin };
}

test('feeForFare ignores a stored fractional-fee tier in both engines', async () => {
  const worker = await import('../worker/src/index.js');
  const fractional = [{ minFare: 201, maxFare: 300, fee: 10.5 }];
  const whole = [{ minFare: 201, maxFare: 300, fee: 20 }];
  for (const feeForFare of [domain.feeForFare, worker.feeForFare]) {
    assert.equal(feeForFare(250, fractional), null);
    assert.equal(feeForFare(250, whole), 20);
    assert.equal(feeForFare(60), 10);
  }
});

for (const kind of ['node', 'worker']) {
  test(`${kind}: fractional tier refused; refund_fee notifies admin+developer, not actor/expired`, async (t) => {
    const s = await setup(kind, t);

    let r = await s.req('/api/admin/fee-tiers', { method: 'POST', token: s.admin.token,
      body: { minFare: 201, maxFare: 300, fee: 10.5, reason: 'شريحة كسرية' } });
    assert.equal(r.status, 422, JSON.stringify(r.data));
    assert.equal(s.sqlite.prepare('SELECT COUNT(*) c FROM fee_tiers WHERE fee=10.5').get().c, 0);
    r = await s.req('/api/admin/fee-tiers', { method: 'POST', token: s.admin.token,
      body: { minFare: 201, maxFare: 300, fee: 20, reason: 'شريحة صحيحة' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));

    const customer = await s.register('عميل');
    const captain = await s.register('كابتن');
    const dev = await s.register('مطور');
    // developer/support exist only as granted roles (base role CHECK is
    // customer/captain/admin); an effective grant must be notified.
    s.sqlite.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL WHERE id=?")
      .run(JSON.stringify(['developer']), dev.user.id);
    const grantedAdmin = await s.register('مدير ممنوح');
    s.sqlite.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL WHERE id=?")
      .run(JSON.stringify(['admin']), grantedAdmin.user.id);
    const expiredDev = await s.register('مطور منتهي');
    s.sqlite.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=? WHERE id=?")
      .run(JSON.stringify(['developer']),
        JSON.stringify({ developer: new Date(Date.now() - 3600e3).toISOString() }), expiredDev.user.id);
    const supportUser = await s.register('دعم');
    s.sqlite.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role='support' WHERE id=?")
      .run(JSON.stringify(['support', 'admin']), supportUser.user.id);
    const support = (await s.req('/api/auth/login', { method: 'POST',
      body: { identifier: supportUser.phone, password: 'password123' } })).data;
    assert.equal(support.user.role, 'support');

    const stamp = new Date().toISOString();
    const insertOrder = (id, fare, fee) => s.sqlite.prepare(
      `INSERT INTO orders(id,customer_id,captain_id,type,place_name,pickup_address,dropoff_address,details,purchase_estimate,proposed_fare,final_fare,platform_fee,standard_platform_fee,status,created_at,updated_at)
       VALUES(?,?,?,'purchase','مكان','أ','ب','غرض',100,?,?,?,?,'completed',?,?)`)
      .run(id, customer.user.id, captain.user.id, fare, fare, fee, fee, stamp, stamp);
    insertOrder(`ord_ft_${kind}_1`, 60, 10);
    insertOrder(`ord_ft_${kind}_2`, 150, 15);
    for (const n of [1, 2]) {
      r = await s.req(`/api/admin/power/orders/ord_ft_${kind}_${n}/action`, { method: 'POST', token: support.token,
        body: { action: 'refund_fee', percent: 50, reason: 'تعويض تأخير',
          managerNote: 'راجعنا التأخير مع الكابتن', idempotencyKey: `${kind}-ft-${n}` } });
      assert.equal(r.status, 200, JSON.stringify(r.data));
    }
    assert.equal(s.sqlite.prepare('SELECT platform_fee FROM orders WHERE id=?').get(`ord_ft_${kind}_1`).platform_fee, 5);
    // Support discount may leave a fractional remainder: 15 -> 7.50.
    assert.equal(s.sqlite.prepare('SELECT platform_fee FROM orders WHERE id=?').get(`ord_ft_${kind}_2`).platform_fee, 7.5);

    const notes = (id) => s.sqlite.prepare(
      "SELECT COUNT(*) c FROM notifications WHERE user_id=? AND title='استرداد رسوم من خدمة العملاء'").get(id).c;
    assert.equal(notes(s.admin.user.id), 2, 'base admin notified');
    assert.equal(notes(dev.user.id), 2, 'granted developer notified');
    assert.equal(notes(grantedAdmin.user.id), 2, 'granted admin notified');
    assert.equal(notes(expiredDev.user.id), 0, 'expired grant not notified');
    assert.equal(notes(supportUser.user.id), 0, 'actor never notifies self');
  });
}
