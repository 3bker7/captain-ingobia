'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const { approveCaptainDocuments } = require('./helpers/captain-documents');
const root = path.join(__dirname, '..');
const past = new Date(Date.now() - 86400000).toISOString();
const future = new Date(Date.now() + 86400000).toISOString();

test('Node coupons: expired/not-started/inactive are named, repeat blocked, pooled credit capped at fare', async (t) => {
  const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true, captainDocumentUploadsEnabled: true });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await fetch(`${base}${pathname}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json() };
  };
  const admin = (await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } })).data;
  const register = async (role, phone) => {
    const r = await req('/api/auth/register', { method: 'POST', body: { role, name: role, phone, password: 'password123', gender: 'male', vehicleType: 'taxi' } });
    assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data;
  };
  const customer = await register('customer', '01088880001');
  const captain = await register('captain', '01088880002');
  await approveCaptainDocuments(req, captain.token, admin.token);
  await req(`/api/admin/users/${captain.user.id}/verify`, { method: 'POST', token: admin.token, body: {} });
  const make = async (code, extra = {}) => {
    const r = await req('/api/admin/coupons', { method: 'POST', token: admin.token, body: { code, title: code, audience: 'customer', rewardType: 'fare_credit', amount: 50, ...extra } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
  };
  await make('OLD50', { expiresAt: past });
  await make('SOON50', { startsAt: future });
  await make('OFF50', { active: false });
  await make('GIFT50A');
  await make('GIFT50B');
  const redeem = (code, key) => req('/api/me/coupons/redeem', { method: 'POST', token: customer.token, body: { code, ...(key ? { idempotencyKey: key } : {}) } });

  const expired = await redeem('OLD50');
  assert.equal(expired.status, 409); assert.equal(expired.data.code, 'coupon_expired');
  const soon = await redeem('SOON50');
  assert.equal(soon.status, 409); assert.equal(soon.data.code, 'coupon_not_started');
  const off = await redeem('OFF50');
  assert.equal(off.status, 409); assert.equal(off.data.code, 'coupon_inactive');
  const missing = await redeem('NOPE50');
  assert.equal(missing.status, 404); assert.equal(missing.data.code, 'coupon_not_found');

  const first = await redeem('GIFT50A', 'gift-a-attempt-1');
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.equal(first.data.fareCreditBalance, 50);
  const retry = await redeem('GIFT50A', 'gift-a-attempt-1');
  assert.equal(retry.status, 200); assert.equal(retry.data.duplicatePrevented, true);
  assert.equal(retry.data.fareCreditBalance, 50, 'retry never grants twice');
  assert.equal((await redeem('GIFT50A')).status, 409, 'same coupon cannot repeat per account');
  const second = await redeem('GIFT50B');
  assert.equal(second.data.fareCreditBalance, 100, 'different gifts pool into one balance');

  // Pooled credit applies once per completed order, capped at the fare:
  // fare 30 with balance 100 applies 30, keeps 70, captain fare untouched.
  const order = await req('/api/orders', { method: 'POST', token: customer.token, body: {
    type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب', details: 'غرض', purchaseEstimate: 100, proposedFare: 30,
  } });
  const offer = await req(`/api/orders/${order.data.order.id}/offers`, { method: 'POST', token: captain.token, body: { kind: 'accept', idempotencyKey: 'coupon-cap-accept' } });
  await req(`/api/orders/${order.data.order.id}/accept-offer`, { method: 'POST', token: customer.token, body: { offerId: offer.data.offer.id } });
  for (const status of ['en_route_pickup', 'arrived_pickup']) await req(`/api/orders/${order.data.order.id}/transition`, { method: 'POST', token: captain.token, body: { status } });
  await req(`/api/orders/${order.data.order.id}/purchase`, { method: 'POST', token: captain.token, body: { actualPurchaseAmount: 100 } });
  for (const status of ['en_route_customer', 'delivered']) await req(`/api/orders/${order.data.order.id}/transition`, { method: 'POST', token: captain.token, body: { status } });
  const shown = await req(`/api/orders/${order.data.order.id}/confirm-receipt`, { method: 'POST', token: customer.token, body: {} });
  const completed = await req(`/api/orders/${order.data.order.id}/delivery-code-verify`, { method: 'POST', token: captain.token, body: { code: shown.data.deliveryCode } });
  assert.equal(completed.data.order.finalFare, 30, 'captain fare never reduced');
  assert.equal(completed.data.order.fareCreditApplied, 30, 'credit capped at fare, never negative due');
  assert.equal(completed.data.order.customerDueTotal, 100);
  assert.equal((await req('/api/me/coupons', { token: customer.token })).data.fareCreditBalance, 70, 'remainder stays in balance');
});

test('Worker coupons: expired/not-started/inactive named the same way', async () => {
  const worker = await import('../worker/src/index.js');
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
  const db = { prepare, async batch(statements) {
    sqlite.exec('BEGIN IMMEDIATE');
    try { const results = statements.map((s) => s._runSync()); sqlite.exec('COMMIT'); return results; }
    catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  } };
  const env = { DB: db, ADMIN_EMAIL: 'admin@coupon2.test', ADMIN_PASSWORD: 'admin-password-123' };
  const wreq = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method, headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }), env);
    return { status: response.status, data: await response.json() };
  };
  const admin = (await wreq('/api/auth/login', { method: 'POST', body: { identifier: 'admin@coupon2.test', password: 'admin-password-123' } })).data;
  const customerRes = await wreq('/api/auth/register', { method: 'POST', body: { role: 'customer', name: 'customer', phone: '01088880003', password: 'password123', gender: 'male' } });
  assert.equal(customerRes.status, 201, JSON.stringify(customerRes.data));
  const customer = customerRes.data;
  const make = async (code, extra = {}) => {
    const r = await wreq('/api/admin/coupons', { method: 'POST', token: admin.token, body: { code, title: code, audience: 'customer', rewardType: 'fare_credit', amount: 50, ...extra } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
  };
  await make('WOLD50', { expiresAt: past });
  await make('WSOON50', { startsAt: future });
  await make('WOFF50', { active: false });
  const redeem = (code) => wreq('/api/me/coupons/redeem', { method: 'POST', token: customer.token, body: { code } });
  const wExpired = await redeem('WOLD50'); assert.equal(wExpired.data.code, 'coupon_expired', JSON.stringify(wExpired));
  assert.equal((await redeem('WSOON50')).data.code, 'coupon_not_started');
  assert.equal((await redeem('WOFF50')).data.code, 'coupon_inactive');
  assert.equal((await redeem('WNOPE50')).data.code, 'coupon_not_found');
  assert.equal((await wreq('/api/me/coupons', { token: customer.token })).data.fareCreditBalance, 0, 'no fake credit shown');
});

test('coupon UI states the real reward, no cart or price-discount model', () => {
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  const view = app.slice(app.indexOf('function couponsView()'), app.indexOf('function adminCouponsCard'));
  for (const text of ['المكافأة الحقيقية واحدة من تلاتة', 'مفيش خصم من سعر حاجة ولا من أجرة الكابتن',
    'لو انتهى أو لسه ما بدأش مش هيتفعل', 'بحد أقصى أجرة الطلب نفسه', 'الطلب الملغي مش بيستهلك',
    'مش بيغيّر ترتيبك ولا أولويتك ولا تقييمك']) {
    assert.ok(view.includes(text), `missing ${text}`);
  }
  assert.doesNotMatch(view, /سلة|توصيل مجاني|خصم \d+%/);
});
