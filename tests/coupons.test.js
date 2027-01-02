'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { approveCaptainDocuments } = require('./helpers/captain-documents');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');
const ALL_ROLES = ['customer', 'captain', 'admin', 'support', 'developer'];

async function setupNode(t) {
  const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true, captainDocumentUploadsEnabled: true, env: { CAPTAIN_DAILY_FREE_FEE_ORDERS: '0' } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await fetch(`${base}${pathname}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json() };
  };
  const admin = await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } });
  const register = async (role, phone) => {
    const r = await req('/api/auth/register', { method: 'POST', body: { role, name: role, phone, password: 'password123', gender: 'male', vehicleType: 'taxi' } });
    assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data;
  };
  return { server, req, admin: admin.data, register };
}

test('Node coupons: admin/developer CRUD only, support denied, redeem limits and rewards', async (t) => {
  const { server, req, admin, register } = await setupNode(t);
  const owner = await register('customer', '01077770001');
  const captain = await register('captain', '01077770002');
  server.db.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role='customer' WHERE id=?")
    .run(JSON.stringify(ALL_ROLES), owner.user.id);
  await approveCaptainDocuments(req, captain.token, admin.token);
  await req(`/api/admin/users/${captain.user.id}/verify`, { method: 'POST', token: admin.token, body: {} });

  const created = await req('/api/admin/coupons', { method: 'POST', token: admin.token, body: {
    code: 'welcome50', title: 'هدية أول طلب', audience: 'customer', rewardType: 'fare_credit', amount: 50, maxRedemptions: 2, perUserLimit: 1,
  } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(created.data.coupon.code, 'WELCOME50');

  owner.token = (await req('/api/me/active-role', { method: 'POST', token: owner.token, body: { role: 'support' } })).data.token;
  assert.equal((await req('/api/admin/coupons', { method: 'POST', token: owner.token, body: { code: 'SUPPORT1', title: 'لا', audience: 'both', rewardType: 'fare_credit', amount: 1 } })).status, 403);
  assert.equal((await req(`/api/admin/coupons/${created.data.coupon.id}`, { method: 'PATCH', token: owner.token, body: { amount: 60 } })).status, 403);
  const supportDash = await req('/api/admin/dashboard', { token: owner.token });
  assert.equal(supportDash.data.coupons, undefined);

  owner.token = (await req('/api/me/active-role', { method: 'POST', token: owner.token, body: { role: 'developer' } })).data.token;
  const edited = await req(`/api/admin/coupons/${created.data.coupon.id}`, { method: 'PATCH', token: owner.token, body: { amount: 40 } });
  assert.equal(edited.status, 200, JSON.stringify(edited.data));
  assert.equal(edited.data.coupon.amount, 40);
  const devCoupon = await req('/api/admin/coupons', { method: 'POST', token: owner.token, body: {
    code: 'CAPTAIN10', title: 'نقاط كابتن', audience: 'captain', rewardType: 'negotiation_points', amount: 10,
  } });
  assert.equal(devCoupon.status, 201, JSON.stringify(devCoupon.data));

  owner.token = (await req('/api/me/active-role', { method: 'POST', token: owner.token, body: { role: 'customer' } })).data.token;
  const redeemed = await req('/api/me/coupons/redeem', { method: 'POST', token: owner.token, body: { code: 'welcome50' } });
  assert.equal(redeemed.status, 200, JSON.stringify(redeemed.data));
  assert.equal(redeemed.data.fareCreditBalance, 40);
  assert.equal(redeemed.data.redemptions.length, 1);
  assert.equal((await req('/api/me/coupons/redeem', { method: 'POST', token: owner.token, body: { code: 'WELCOME50' } })).status, 409);
  assert.equal((await req('/api/me/coupons/redeem', { method: 'POST', token: captain.token, body: { code: 'WELCOME50' } })).status, 403);

  const points = await req('/api/me/coupons/redeem', { method: 'POST', token: captain.token, body: { code: 'CAPTAIN10' } });
  assert.equal(points.status, 200, JSON.stringify(points.data));
  assert.equal(points.data.points.paidBalance, 10);

  const order = await req('/api/orders', { method: 'POST', token: owner.token, body: {
    type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب', details: 'غرض', purchaseEstimate: 200, proposedFare: 50,
  } });
  const offer = await req(`/api/orders/${order.data.order.id}/offers`, { method: 'POST', token: captain.token, body: { kind: 'accept', idempotencyKey: 'coupon-accept' } });
  await req(`/api/orders/${order.data.order.id}/accept-offer`, { method: 'POST', token: owner.token, body: { offerId: offer.data.offer.id } });
  for (const status of ['en_route_pickup', 'arrived_pickup']) await req(`/api/orders/${order.data.order.id}/transition`, { method: 'POST', token: captain.token, body: { status } });
  await req(`/api/orders/${order.data.order.id}/purchase`, { method: 'POST', token: captain.token, body: { actualPurchaseAmount: 200 } });
  for (const status of ['en_route_customer', 'delivered']) await req(`/api/orders/${order.data.order.id}/transition`, { method: 'POST', token: captain.token, body: { status } });
  const shown = await req(`/api/orders/${order.data.order.id}/confirm-receipt`, { method: 'POST', token: owner.token, body: {} });
  assert.match(shown.data.deliveryCode, /^\d{4}$/, JSON.stringify(shown.data));
  const completed = await req(`/api/orders/${order.data.order.id}/delivery-code-verify`, { method: 'POST', token: captain.token, body: { code: shown.data.deliveryCode } });
  assert.equal(completed.data.order.finalFare, 50, 'captain fare unchanged');
  assert.equal(completed.data.order.fareCreditApplied, 40);
  assert.equal(completed.data.order.customerDueTotal, 210);
  assert.equal(completed.data.order.platformFee, 10);
  const mine = await req('/api/me/coupons', { token: owner.token });
  assert.equal(mine.data.fareCreditBalance, 0);
  const dash = await req('/api/admin/dashboard', { token: admin.token });
  assert.ok(dash.data.ledger.some((r) => r.type === 'coupon_fare_credit_applied' && r.amount === -40));
  assert.ok(dash.data.audit.some((r) => r.entity === 'coupon' && r.action === 'created'));
  assert.ok(dash.data.audit.some((r) => r.entity === 'coupon' && r.action === 'redeemed'));
});

function createFakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8'));
  function prepare(sql) {
    let params = [];
    const statement = {
      bind(...values) { params = values.map((v) => (v === undefined ? null : v)); return statement; },
      async first() { return sqlite.prepare(sql).get(...params) || null; },
      async all() { return { results: sqlite.prepare(sql).all(...params) }; },
      async run() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
      _runSync() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
    };
    return statement;
  }
  return { sqlite, prepare, async batch(statements) {
    sqlite.exec('BEGIN IMMEDIATE');
    try { const results = statements.map((s) => s._runSync()); sqlite.exec('COMMIT'); return results; }
    catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  } };
}

test('Worker coupons parity: developer CRUD, support denied, atomic redeem and fee exemption', async () => {
  const worker = await import('../worker/src/index.js');
  const db = createFakeD1();
  const env = { DB: db, ADMIN_EMAIL: 'admin@coupon.test', ADMIN_PASSWORD: 'admin-password-123', CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1', CAPTAIN_DAILY_FREE_FEE_ORDERS: '0' };
  const wreq = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method, headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }), env);
    return { status: response.status, data: await response.json() };
  };
  const admin = await wreq('/api/auth/login', { method: 'POST', body: { identifier: 'admin@coupon.test', password: 'admin-password-123' } });
  const owner = await wreq('/api/auth/register', { method: 'POST', body: { role: 'customer', name: 'owner', phone: '01077770003', password: 'password123', gender: 'male' } });
  const captain = await wreq('/api/auth/register', { method: 'POST', body: { role: 'captain', name: 'captain', phone: '01077770004', password: 'password123', gender: 'male', vehicleType: 'taxi' } });
  db.sqlite.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role='customer' WHERE id=?")
    .run(JSON.stringify(ALL_ROLES), owner.data.user.id);

  owner.data.token = (await wreq('/api/me/active-role', { method: 'POST', token: owner.data.token, body: { role: 'support' } })).data.token;
  assert.equal((await wreq('/api/admin/coupons', { method: 'POST', token: owner.data.token, body: { code: 'NOPE1', title: 'لا', audience: 'both', rewardType: 'fare_credit', amount: 1 } })).status, 403);
  owner.data.token = (await wreq('/api/me/active-role', { method: 'POST', token: owner.data.token, body: { role: 'developer' } })).data.token;
  const created = await wreq('/api/admin/coupons', { method: 'POST', token: owner.data.token, body: {
    code: 'FREE15', title: 'إعفاء رسوم', audience: 'captain', rewardType: 'fee_exempt_orders', amount: 15, maxRedemptions: 1,
  } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const edited = await wreq(`/api/admin/coupons/${created.data.coupon.id}`, { method: 'PATCH', token: owner.data.token, body: { title: 'إعفاء رسوم الكابتن' } });
  assert.equal(edited.status, 200, JSON.stringify(edited.data));

  const redeemed = await wreq('/api/me/coupons/redeem', { method: 'POST', token: captain.data.token, body: { code: 'free15' } });
  assert.equal(redeemed.status, 200, JSON.stringify(redeemed.data));
  assert.equal(redeemed.data.feeExemptOrders, 15);
  assert.equal((await wreq('/api/me/coupons/redeem', { method: 'POST', token: captain.data.token, body: { code: 'FREE15' } })).status, 409);
  const deleted = await wreq(`/api/admin/coupons/${created.data.coupon.id}`, { method: 'DELETE', token: owner.data.token });
  assert.equal(deleted.data.deactivated, true);
});

test('coupon UI, schemas and migration are present', () => {
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  for (const text of ['الكوبونات', 'فعّل الكوبون', 'إنشاء كوبون جديد', 'للمدير والمطور فقط', 'لا ينقص أجرة الكابتن', '/api/me/coupons/redeem', '/api/admin/coupons']) {
    assert.ok(app.includes(text), `missing ${text}`);
  }
  for (const file of ['worker/schema.sql', 'db/schema.sql', 'worker/migrations/0011_coupons.sql']) {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    assert.match(text, /CREATE TABLE IF NOT EXISTS coupons/);
    assert.match(text, /coupon_redemptions/);
    assert.match(text, /fare_credit_balance/);
    assert.match(text, /fare_credit_applied/);
  }
});
