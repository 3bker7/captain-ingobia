'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { approveCaptainDocuments } = require('./helpers/captain-documents');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');
let seq = 88000000;
const phone = () => `012${String(seq++).slice(-8)}`;
const wrongFor = (code) => code === '0000' ? '0001' : '0000';

async function setupNode(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-code-'));
  const dbPath = path.join(dir, 'test.sqlite');
  const server = createApp({ dbPath, allowDevAdminBootstrap: true, captainDocumentUploadsEnabled: true, env: { CAPTAIN_DAILY_FREE_FEE_ORDERS: '0', DELIVERY_CODE_SECRET: 'node-test-delivery-secret' } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(async () => { await new Promise((r) => server.close(r)); fs.rmSync(dir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await fetch(`${base}${pathname}`, { method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json() };
  };
  const admin = (await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } })).data;
  const register = async (role, extra = {}) => {
    const r = await req('/api/auth/register', { method: 'POST', body: { role, name: role, phone: phone(), password: 'password123', gender: 'male', ...extra } });
    assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data;
  };
  return { req, admin, register, dbPath };
}

async function deliveredPurchase(req, customer, captain, key) {
  const created = await req('/api/orders', { method: 'POST', token: customer.token, body: {
    type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب', details: 'غرض', purchaseEstimate: 200, proposedFare: 50 } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const order = created.data.order;
  const offer = await req(`/api/orders/${order.id}/offers`, { method: 'POST', token: captain.token, body: { kind: 'accept', idempotencyKey: key } });
  assert.equal(offer.status, 201, JSON.stringify(offer.data));
  await req(`/api/orders/${order.id}/accept-offer`, { method: 'POST', token: customer.token, body: { offerId: offer.data.offer.id } });
  for (const status of ['en_route_pickup', 'arrived_pickup']) await req(`/api/orders/${order.id}/transition`, { method: 'POST', token: captain.token, body: { status } });
  await req(`/api/orders/${order.id}/purchase`, { method: 'POST', token: captain.token, body: { actualPurchaseAmount: 200 } });
  await req(`/api/orders/${order.id}/transition`, { method: 'POST', token: captain.token, body: { status: 'en_route_customer' } });
  const delivered = await req(`/api/orders/${order.id}/transition`, { method: 'POST', token: captain.token, body: { status: 'delivered' } });
  assert.equal(delivered.status, 200, JSON.stringify(delivered.data));
  return { order, delivered };
}
const display = (req, customer, order, action = 'display') =>
  req(`/api/orders/${order.id}/confirm-receipt`, { method: 'POST', token: customer.token, body: { action } });
const verify = (req, captain, order, code) =>
  req(`/api/orders/${order.id}/delivery-code-verify`, { method: 'POST', token: captain.token, body: { code } });

test('Node delivery code: owner-only, lock after 5, support dispute, resume needs fresh code, fee once', async (t) => {
  const { req, admin, register } = await setupNode(t);
  const customer = await register('customer');
  const stranger = await register('customer');
  const captain = await register('captain', { vehicleType: 'taxi' });
  await approveCaptainDocuments(req, captain.token, admin.token);
  await req(`/api/admin/users/${captain.user.id}/verify`, { method: 'POST', token: admin.token, body: {} });
  const { order, delivered } = await deliveredPurchase(req, customer, captain, 'code-lock-accept');
  assert.equal(delivered.data.order.status, 'delivered');
  assert.equal(delivered.data.order.platformFee, null);
  assert.equal(delivered.data.deliveryCode, undefined);
  assert.equal(delivered.data.order.deliveryConfirmation.required, true);
  assert.equal((await display(req, stranger, order)).status, 403);
  assert.equal((await display(req, captain, order)).status, 403);
  const strangerView = await req(`/api/orders/${order.id}`, { token: stranger.token });
  assert.ok(strangerView.status === 403 || strangerView.data.order.deliveryConfirmation === null,
    'non-party must not receive delivery-code status');
  const adminView = await req(`/api/orders/${order.id}`, { token: admin.token });
  assert.equal(adminView.status, 200, JSON.stringify(adminView.data));
  assert.equal(adminView.data.order.deliveryConfirmation.required, true);
  let dash = await req('/api/admin/dashboard', { token: admin.token });
  assert.equal(dash.data.stats.platformFees, 0);
  assert.equal(dash.data.ledger.filter((r) => r.type === 'platform_fee').length, 0);

  const shown = await display(req, customer, order);
  assert.equal(shown.status, 200, JSON.stringify(shown.data));
  assert.match(shown.data.deliveryCode, /^\d{4}$/);
  assert.equal(shown.data.order.status, 'delivered');
  const again = await display(req, customer, order);
  assert.equal(again.data.deliveryCode, shown.data.deliveryCode, 'display redisplays same code with secret');
  const wrong = wrongFor(shown.data.deliveryCode);
  for (let i = 1; i <= 4; i++) {
    const r = await verify(req, captain, order, wrong);
    assert.equal(r.status, 422, JSON.stringify(r.data));
    assert.equal(r.data.deliveryConfirmation.attemptsRemaining, 5 - i);
  }
  const fifth = await verify(req, captain, order, wrong);
  assert.equal(fifth.status, 423);
  assert.equal(fifth.data.deliveryConfirmation.locked, true);
  assert.equal((await verify(req, captain, order, shown.data.deliveryCode)).status, 423);
  assert.equal((await display(req, customer, order)).status, 423);

  const support = await display(req, customer, order, 'support');
  assert.equal(support.status, 200, JSON.stringify(support.data));
  assert.equal(support.data.order.status, 'disputed');
  assert.ok(support.data.complaintId);
  dash = await req('/api/admin/dashboard', { token: admin.token });
  assert.equal(dash.data.stats.platformFees, 0);
  const auditText = JSON.stringify(dash.data.audit.filter((r) => String(r.action).includes('delivery_code')));
  assert.equal(auditText.includes(shown.data.deliveryCode), false, 'audit must not contain plaintext code');
  const resolved = await req(`/api/admin/complaints/${support.data.complaintId}/status`, {
    method: 'POST', token: admin.token, body: { status: 'resolved', outcome: 'resume', note: 'تم التحقق واستئناف التسليم' } });
  assert.equal(resolved.status, 200, JSON.stringify(resolved.data));
  const fresh = await display(req, customer, order);
  assert.equal(fresh.status, 200, JSON.stringify(fresh.data));
  const completed = await verify(req, captain, order, fresh.data.deliveryCode);
  assert.equal(completed.status, 200, JSON.stringify(completed.data));
  assert.equal(completed.data.order.status, 'completed');
  assert.equal(completed.data.order.platformFee, 10);
  const duplicate = await verify(req, captain, order, fresh.data.deliveryCode);
  assert.equal(duplicate.status, 200);
  assert.equal(duplicate.data.duplicatePrevented, true);
  dash = await req('/api/admin/dashboard', { token: admin.token });
  assert.equal(dash.data.ledger.filter((r) => r.type === 'platform_fee' && r.order_id === order.id).length, 1);
});

test('Node delivery code: renewal invalidates old, expiry renews, dispute freezes', async (t) => {
  const { req, admin, register, dbPath } = await setupNode(t);
  const customer = await register('customer');
  const captain = await register('captain', { vehicleType: 'taxi' });
  await approveCaptainDocuments(req, captain.token, admin.token);
  await req(`/api/admin/users/${captain.user.id}/verify`, { method: 'POST', token: admin.token, body: {} });

  const first = await deliveredPurchase(req, customer, captain, 'code-renew-accept');
  const oldShown = await display(req, customer, first.order);
  let renewed = await display(req, customer, first.order, 'renew');
  for (let i = 0; renewed.data.deliveryCode === oldShown.data.deliveryCode && i < 5; i++) {
    renewed = await display(req, customer, first.order, 'renew');
  }
  assert.notEqual(renewed.data.deliveryCode, oldShown.data.deliveryCode);
  assert.equal((await verify(req, captain, first.order, oldShown.data.deliveryCode)).status, 422);
  assert.equal((await verify(req, captain, first.order, renewed.data.deliveryCode)).data.order.status, 'completed');

  const second = await deliveredPurchase(req, customer, captain, 'code-expiry-accept');
  const expiredShown = await display(req, customer, second.order);
  const db = new DatabaseSync(dbPath);
  db.prepare("UPDATE delivery_confirmation_codes SET expires_at=? WHERE order_id=? AND status='active'")
    .run(new Date(Date.now() - 1000).toISOString(), second.order.id);
  db.close();
  assert.equal((await verify(req, captain, second.order, expiredShown.data.deliveryCode)).status, 410);
  const refreshed = await display(req, customer, second.order);
  assert.equal(refreshed.status, 200, JSON.stringify(refreshed.data));
  assert.equal((await verify(req, captain, second.order, refreshed.data.deliveryCode)).data.order.status, 'completed');

  const third = await deliveredPurchase(req, customer, captain, 'code-dispute-accept');
  const thirdShown = await display(req, customer, third.order);
  const dispute = await req(`/api/orders/${third.order.id}/dispute`, { method: 'POST', token: customer.token, body: { reason: 'مشكلة في التسليم' } });
  assert.equal(dispute.status, 200, JSON.stringify(dispute.data));
  assert.equal((await verify(req, captain, third.order, thirdShown.data.deliveryCode)).status, 409);
});

function createFakeD1() {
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

test('Worker delivery code parity: hashed storage, owner display, one-time verify, fee once', async () => {
  const worker = await import('../worker/src/index.js');
  const db = createFakeD1();
  const env = { DB: db, ADMIN_EMAIL: 'admin@code.test', ADMIN_PASSWORD: 'admin-password-123', CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1', CAPTAIN_DAILY_FREE_FEE_ORDERS: '0', DELIVERY_CODE_SECRET: 'worker-test-delivery-secret' };
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method, headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined }), env);
    return { status: response.status, data: await response.json() };
  };
  const admin = (await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@code.test', password: 'admin-password-123' } })).data;
  const register = async (role, extra = {}) => {
    const r = await req('/api/auth/register', { method: 'POST', body: { role, name: role, phone: phone(), password: 'password123', gender: 'male', ...extra } });
    assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data;
  };
  const customer = await register('customer');
  const stranger = await register('customer');
  const captain = await register('captain', { vehicleType: 'taxi' });
  await approveCaptainDocuments(req, captain.token, admin.token);
  await req(`/api/admin/users/${captain.user.id}/verify`, { method: 'POST', token: admin.token, body: {} });
  const { order, delivered } = await deliveredPurchase(req, customer, captain, 'worker-code-accept');
  const strangerView = await req(`/api/orders/${order.id}`, { token: stranger.token });
  assert.ok(strangerView.status === 403 || strangerView.data.order.deliveryConfirmation === null,
    'worker non-party must not receive delivery-code status');
  const adminView = await req(`/api/orders/${order.id}`, { token: admin.token });
  assert.equal(adminView.status, 200, JSON.stringify(adminView.data));
  assert.equal(adminView.data.order.deliveryConfirmation.required, true);
  assert.equal(delivered.data.deliveryCode, undefined);
  const shown = await display(req, customer, order);
  assert.equal(shown.status, 200, JSON.stringify(shown.data));
  assert.match(shown.data.deliveryCode, /^\d{4}$/);
  const row = db.sqlite.prepare("SELECT * FROM delivery_confirmation_codes WHERE order_id=? AND status='active'").get(order.id);
  assert.ok(row);
  assert.notEqual(row.code_hash, shown.data.deliveryCode);
  assert.equal(row.hash_algo, 'hmac-sha256');
  assert.ok(row.code_ciphertext && !row.code_ciphertext.includes(shown.data.deliveryCode));
  assert.equal((await verify(req, captain, order, wrongFor(shown.data.deliveryCode))).status, 422);
  const completed = await verify(req, captain, order, shown.data.deliveryCode);
  assert.equal(completed.data.order.status, 'completed');
  assert.equal(completed.data.order.platformFee, 10);
  assert.equal((await verify(req, captain, order, shown.data.deliveryCode)).data.duplicatePrevented, true);
  const fees = db.sqlite.prepare("SELECT * FROM ledger WHERE order_id=? AND type='platform_fee'").all(order.id);
  assert.equal(fees.length, 1);
  const audit = db.sqlite.prepare("SELECT metadata FROM audit_log WHERE action LIKE 'delivery_code%'").all();
  assert.equal(JSON.stringify(audit).includes(shown.data.deliveryCode), false);
});
