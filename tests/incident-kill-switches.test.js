'use strict';
// Incident kill switches (docs/security-audit-2026-12-31/incident-response.md):
// developer-only partial shutdown for money/coupons/notifications/new orders,
// effective on the next request without a deploy, audit + Arabic message,
// safety actions and exact duplicates stay open, corrupt setting fails closed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');
let seq = 88000000;
const phone = () => `010${String(seq++).slice(-8)}`;
const inDays = (days) => new Date(Date.now() + days * 86400000).toISOString();
const orderBody = (key) => ({ type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب',
  details: 'غرض', purchaseEstimate: 200, proposedFare: 50, idempotencyKey: key });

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
    try { const results = statements.map((s) => s._runSync()); sqlite.exec('COMMIT'); return results; }
    catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  } };
}

async function setup(kind, t) {
  let req; let admin; let sqlite; let server = null; let worker = null; let env = null;
  if (kind === 'node') {
    server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(() => new Promise((r) => server.close(r)));
    const base = `http://127.0.0.1:${server.address().port}`;
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await fetch(`${base}${pathname}`, { method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined });
      return { status: response.status, data: await response.json() };
    };
    admin = (await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } })).data;
    sqlite = server.db;
  } else {
    worker = await import('../worker/src/index.js');
    const db = fakeD1(); sqlite = db.sqlite;
    env = { DB: db, ADMIN_EMAIL: 'admin@incident.test', ADMIN_PASSWORD: 'admin-password-123', DELIVERY_CODE_SECRET: 'incident-worker-secret' };
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
        method, headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined }), env);
      return { status: response.status, data: await response.json() };
    };
    admin = (await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@incident.test', password: 'admin-password-123' } })).data;
  }
  const register = async (role = 'customer') => {
    const p = phone();
    const r = await req('/api/auth/register', { method: 'POST', body: { role, name: 'مستخدم', phone: p, password: 'password123', gender: 'male', vehicleType: 'taxi' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return { ...r.data, phone: p };
  };
  const makeRole = async (account, role) => {
    const r = await req(`/api/admin/power/users/${account.user.id}/action`, { method: 'POST', token: admin.token,
      body: { action: 'mode', roles: ['customer', role], activeRole: role, reason: 'تعيين اختبار', expiresAt: inDays(30) } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const login = (await req('/api/auth/login', { method: 'POST', body: { identifier: account.phone, password: 'password123' } })).data;
    assert.equal(login.user.role, role);
    return login;
  };
  sqlite.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role='admin' WHERE id=?")
    .run(JSON.stringify(['customer', 'admin', 'developer']), admin.user.id);
  const dev = (await req('/api/me/active-role', { method: 'POST', token: admin.token, body: { role: 'developer' } })).data;
  admin.token = dev.token;
  const setSwitch = (name, paused, reason = 'حادثة اختبار') => req('/api/admin/power/incident-switches',
    { method: 'POST', token: dev.token, body: { name, paused, reason } });
  return { req, admin, dev, sqlite, register, makeRole, setSwitch, server, worker, env };
}

for (const kind of ['node', 'worker']) {
  test(`${kind} incident switches: developer-only, reason+audit, each switch blocks only its path`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register();
    const captain = await s.register('captain');
    s.sqlite.prepare("UPDATE users SET verification_status='verified' WHERE id=?").run(captain.user.id);
    const support = await s.makeRole(await s.register(), 'support');
    const otherAdmin = await s.makeRole(await s.register(), 'admin');

    // Only the developer sees or flips switches; reason is mandatory.
    for (const actor of [customer, support, otherAdmin]) {
      assert.equal((await s.req('/api/admin/power/incident-switches', { token: actor.token })).status, 403);
      assert.equal((await s.req('/api/admin/power/incident-switches', { method: 'POST', token: actor.token,
        body: { name: 'money', paused: true, reason: 'محاولة' } })).status, 403);
    }
    let r = await s.req('/api/admin/power/incident-switches', { token: s.dev.token });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(r.data.incidentSwitches.map((x) => [x.name, x.paused]),
      [['money', false], ['coupons', false], ['notifications', false], ['newOrders', false]]);
    r = await s.req('/api/admin/power/incident-switches', { method: 'POST', token: s.dev.token,
      body: { name: 'money', paused: true } });
    assert.equal(r.status, 422);
    // The generic settings endpoint cannot bypass the developer-only path.
    r = await s.req('/api/admin/power/settings', { method: 'POST', token: s.dev.token,
      body: { key: 'incident.kill.money', value: { paused: false }, reason: 'تجاوز' } });
    assert.equal(r.status, 403); assert.equal(r.data.code, 'incident_switch_developer_only');

    // New orders: genuinely new creation stops, exact duplicate still answers.
    const first = await s.req('/api/orders', { method: 'POST', token: customer.token, body: orderBody('incident-order-1') });
    assert.equal(first.status, 201, JSON.stringify(first.data));
    assert.equal((await s.setSwitch('newOrders', true)).status, 200);
    r = await s.req('/api/orders', { method: 'POST', token: customer.token, body: orderBody('incident-order-2') });
    assert.equal(r.status, 503); assert.equal(r.data.code, 'incident_newOrders_paused');
    assert.match(r.data.error, /استقبال طلبات جديدة متوقف مؤقتًا/);
    r = await s.req('/api/orders', { method: 'POST', token: customer.token, body: orderBody('incident-order-1') });
    assert.equal(r.status, 200); assert.equal(r.data.duplicatePrevented, true);
    assert.equal(s.sqlite.prepare('SELECT COUNT(*) c FROM orders').get().c, 1);
    assert.equal((await s.setSwitch('newOrders', false, 'انتهت الحادثة')).status, 200);
    const second = await s.req('/api/orders', { method: 'POST', token: customer.token, body: orderBody('incident-order-2') });
    assert.equal(second.status, 201, JSON.stringify(second.data));

    // Coupons: redeem/create stop with no reward; deactivation stays open.
    for (const code of ['INCIDENT10', 'INCIDENT20']) {
      r = await s.req('/api/admin/coupons', { method: 'POST', token: s.dev.token, body: {
        code, title: 'اختبار', audience: 'customer', rewardType: 'fare_credit', amount: 10 } });
      assert.equal(r.status, 201, JSON.stringify(r.data));
    }
    assert.equal((await s.setSwitch('coupons', true)).status, 200);
    r = await s.req('/api/me/coupons/redeem', { method: 'POST', token: customer.token, body: { code: 'INCIDENT10' } });
    assert.equal(r.status, 503); assert.equal(r.data.code, 'incident_coupons_paused');
    assert.equal(s.sqlite.prepare('SELECT COUNT(*) c FROM coupon_redemptions').get().c, 0);
    assert.equal(Number(s.sqlite.prepare('SELECT fare_credit_balance FROM users WHERE id=?').get(customer.user.id).fare_credit_balance), 0);
    r = await s.req('/api/admin/coupons', { method: 'POST', token: s.dev.token, body: {
      code: 'INCIDENT30', title: 'لا', audience: 'customer', rewardType: 'fare_credit', amount: 10 } });
    assert.equal(r.status, 503);
    const coupon10 = s.sqlite.prepare("SELECT id FROM coupons WHERE code='INCIDENT10'").get();
    r = await s.req(`/api/admin/coupons/${coupon10.id}`, { method: 'DELETE', token: s.dev.token });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal((await s.setSwitch('coupons', false, 'انتهت الحادثة')).status, 200);
    r = await s.req('/api/me/coupons/redeem', { method: 'POST', token: customer.token, body: { code: 'INCIDENT20' } });
    assert.equal(r.status, 200, JSON.stringify(r.data));

    // Money: grants/purchases/negotiation stop; direct accept stays open.
    assert.equal((await s.setSwitch('money', true)).status, 200);
    r = await s.req('/api/admin/power/fee-exemptions', { method: 'POST', token: s.dev.token,
      body: { userId: captain.user.id, kind: 'orders', orders: 3, reason: 'منح اختبار', idempotencyKey: 'incident-exemption-1' } });
    assert.equal(r.status, 503); assert.equal(r.data.code, 'incident_money_paused');
    assert.equal(s.sqlite.prepare('SELECT COUNT(*) c FROM fee_exemptions').get().c, 0);
    r = await s.req('/api/captain/points/purchase', { method: 'POST', token: captain.token,
      body: { points: 1, idempotencyKey: 'incident-purchase-1' } });
    assert.equal(r.status, 503);
    assert.equal(s.sqlite.prepare('SELECT COUNT(*) c FROM point_purchases').get().c, 0);
    r = await s.req(`/api/orders/${first.data.order.id}/offers`, { method: 'POST', token: captain.token,
      body: { kind: 'negotiate', fare: 60, idempotencyKey: 'incident-negotiate-1' } });
    assert.equal(r.status, 503);
    assert.equal(s.sqlite.prepare('SELECT COUNT(*) c FROM negotiation_point_uses').get().c, 0);
    r = await s.req(`/api/orders/${first.data.order.id}/offers`, { method: 'POST', token: captain.token,
      body: { kind: 'accept', idempotencyKey: 'incident-accept-1' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal((await s.setSwitch('money', false, 'انتهت الحادثة')).status, 200);

    // Notifications: sender stops, queue row is retained untouched, manual
    // send stops; in-app notifications already stored remain readable.
    const stamp = new Date().toISOString();
    s.sqlite.prepare('INSERT INTO notifications(id,user_id,title,body,order_id,category,is_read,created_at) VALUES(?,?,?,?,NULL,?,0,?)')
      .run('ntf_incident', customer.user.id, 'اختبار', 'نص', 'account', stamp);
    s.sqlite.prepare("INSERT INTO push_devices(id,user_id,token,token_hash,platform,status,last_seen_at,created_at,updated_at) VALUES(?,?,?,'hash-incident','android','active',?,?,?)")
      .run('dev_incident', customer.user.id, 'token-incident', stamp, stamp, stamp);
    s.sqlite.prepare(`INSERT INTO notification_deliveries(id,notification_id,user_id,device_id,channel,status,attempts,next_attempt_at,last_error,created_at,updated_at)
      VALUES('dlv_incident','ntf_incident',?,'dev_incident','fcm','pending',0,NULL,NULL,?,?)`)
      .run(customer.user.id, stamp, stamp);
    assert.equal((await s.setSwitch('notifications', true)).status, 200);
    const processed = kind === 'node'
      ? await s.server.processNotificationDeliveries()
      : await s.worker.processNotificationDeliveries(s.env, { fetchImpl: async () => { throw new Error('must not send'); } });
    assert.equal(processed.paused, true); assert.equal(processed.sent, 0); assert.equal(processed.claimed, 0);
    const delivery = s.sqlite.prepare("SELECT status,attempts FROM notification_deliveries WHERE id='dlv_incident'").get();
    assert.equal(delivery.status, 'pending'); assert.equal(delivery.attempts, 0);
    const beforeManual = s.sqlite.prepare('SELECT COUNT(*) c FROM notifications').get().c;
    r = await s.req('/api/admin/power/notifications/send', { method: 'POST', token: s.dev.token,
      body: { userId: customer.user.id, body: 'رسالة اختبار', reason: 'اختبار' } });
    assert.equal(r.status, 503); assert.equal(r.data.code, 'incident_notifications_paused');
    assert.equal(s.sqlite.prepare('SELECT COUNT(*) c FROM notifications').get().c, beforeManual);
    assert.equal((await s.setSwitch('notifications', false, 'انتهت الحادثة')).status, 200);

    // Corrupt setting fails closed and the developer resume repairs it.
    s.sqlite.prepare(`INSERT INTO system_settings VALUES('incident.kill.money','corrupt',?,?)
      ON CONFLICT(key) DO UPDATE SET value='corrupt'`).run(s.dev.user.id, stamp);
    r = await s.req('/api/admin/power/incident-switches', { token: s.dev.token });
    const money = r.data.incidentSwitches.find((x) => x.name === 'money');
    assert.equal(money.paused, true); assert.equal(money.corrupt, true);
    r = await s.req('/api/captain/points/purchase', { method: 'POST', token: captain.token,
      body: { points: 1, idempotencyKey: 'incident-purchase-2' } });
    assert.equal(r.status, 503);
    assert.equal((await s.setSwitch('money', false, 'إصلاح إعداد تالف')).status, 200);

    // Every flip was audited with its reason.
    const audits = s.sqlite.prepare("SELECT action,metadata FROM audit_log WHERE entity='incident_switch' ORDER BY created_at,rowid").all();
    assert.ok(audits.length >= 9, JSON.stringify(audits));
    assert.ok(audits.every((row) => JSON.parse(row.metadata).reason));
  });
}
