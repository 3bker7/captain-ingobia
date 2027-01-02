'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const domain = require('../src/domain');
const { approveCaptainDocuments } = require('./helpers/captain-documents');
const root = path.join(__dirname, '..');
let seq = 77000000;
const phone = () => `011${String(seq++).slice(-8)}`;

async function scenario(req, admin, register, label) {
  const customer = await register('customer');
  const captain = await register('captain', { vehicleType: 'taxi', vehiclePlate: 'د 1' });
  await approveCaptainDocuments(req, captain.token, admin.token);
  await req(`/api/admin/users/${captain.user.id}/verify`, { method: 'POST', token: admin.token, body: {} });

  // A shipment value sent by a legacy/confused client is ignored, never stored.
  const created = await req('/api/orders', { method: 'POST', token: customer.token, body: {
    type: 'pickup_delivery', placeName: 'أحمد', pickupAddress: 'الزقازيق', dropoffAddress: 'القاهرة',
    details: 'ظرف أوراق', purchaseEstimate: 500, proposedFare: 50,
    recipientName: 'سارة', recipientPhone: '01012345678',
  } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const order = created.data.order;
  assert.equal(order.purchaseEstimate, 0, `${label}: no shipment value`);
  assert.equal(order.actualPurchaseAmount, null);
  assert.equal(order.invoiceData, null);
  assert.equal(order.substituteText, null);
  assert.equal(order.priceApprovalStatus, null);
  assert.equal(order.estimatedCustomerTotal, 50, `${label}: fare only`);
  assert.equal(order.customerDueTotal, 50);

  const offer = await req(`/api/orders/${order.id}/offers`, { method: 'POST', token: captain.token,
    body: { kind: 'accept', idempotencyKey: `pickup-${label}-${order.id}` } });
  assert.equal(offer.status, 201, JSON.stringify(offer.data));
  const accepted = await req(`/api/orders/${order.id}/accept-offer`, { method: 'POST', token: customer.token,
    body: { offerId: offer.data.offer.id } });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
  for (const status of ['en_route_pickup', 'arrived_pickup']) {
    const moved = await req(`/api/orders/${order.id}/transition`, { method: 'POST', token: captain.token, body: { status } });
    assert.equal(moved.status, 200, JSON.stringify(moved.data));
  }
  // No invoice / actual amount / substitute / price approval for delivery.
  const purchase = await req(`/api/orders/${order.id}/purchase`, { method: 'POST', token: captain.token,
    body: { actualPurchaseAmount: 500, substituteText: 'بديل', invoiceData: 'data:image/png;base64,x' } });
  assert.equal(purchase.status, 422, JSON.stringify(purchase.data));
  const approval = await req(`/api/orders/${order.id}/price-approval`, { method: 'POST', token: customer.token, body: { approved: true } });
  assert.equal(approval.status, 422, JSON.stringify(approval.data));

  const received = await req(`/api/orders/${order.id}/transition`, { method: 'POST', token: captain.token,
    body: { status: 'purchased_or_received' } });
  assert.equal(received.status, 200, JSON.stringify(received.data));
  assert.equal(received.data.order.status, 'purchased_or_received');
  assert.equal(received.data.order.customerDueTotal, 50);
  for (const status of ['en_route_customer', 'delivered']) {
    const moved = await req(`/api/orders/${order.id}/transition`, { method: 'POST', token: captain.token, body: { status } });
    assert.equal(moved.status, 200, JSON.stringify(moved.data));
  }
  const shown = await req(`/api/orders/${order.id}/confirm-receipt`, { method: 'POST', token: customer.token, body: { action: 'display' } });
  assert.equal(shown.status, 200, JSON.stringify(shown.data));
  const completed = await req(`/api/orders/${order.id}/delivery-code-verify`, { method: 'POST', token: captain.token,
    body: { code: shown.data.deliveryCode } });
  assert.equal(completed.status, 200, JSON.stringify(completed.data));
  assert.equal(completed.data.order.status, 'completed');
  assert.equal(completed.data.order.purchaseEstimate, 0);
  assert.equal(completed.data.order.customerDueTotal, 50, `${label}: customer pays fare only`);
  assert.equal(completed.data.order.platformFee, 10);
}

test('domain: pickup_delivery estimate forced to zero, purchase keeps estimate', () => {
  const base = { placeName: 'أ', pickupAddress: 'ب', dropoffAddress: 'ج', details: 'ظرف', proposedFare: 50 };
  assert.equal(domain.validateOrderInput({ ...base, type: 'pickup_delivery', purchaseEstimate: 500 }).purchaseEstimate, 0);
  assert.equal(domain.validateOrderInput({ ...base, type: 'pickup_delivery' }).ok, true);
  assert.equal(domain.validateOrderInput({ ...base, type: 'purchase', purchaseEstimate: 500 }).purchaseEstimate, 500);
});

test('Node pickup_delivery E2E: fare only, received shipment, no invoice/approval', async (t) => {
  const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true,
    captainDocumentUploadsEnabled: true, env: { CAPTAIN_DAILY_FREE_FEE_ORDERS: '0', DELIVERY_CODE_SECRET: 'node-pickup-secret' } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await fetch(`${base}${pathname}`, { method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json() };
  };
  const admin = (await req('/api/auth/login', { method: 'POST',
    body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } })).data;
  const register = async (role, extra = {}) => {
    const r = await req('/api/auth/register', { method: 'POST',
      body: { role, name: role, phone: phone(), password: 'password123', gender: 'male', ...extra } });
    assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data;
  };
  await scenario(req, admin, register, 'node');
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

test('Worker pickup_delivery E2E parity', async () => {
  const worker = await import('../worker/src/index.js');
  const env = { DB: createFakeD1(), ADMIN_EMAIL: 'admin@pickup.test', ADMIN_PASSWORD: 'admin-password-123',
    CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1', CAPTAIN_DAILY_FREE_FEE_ORDERS: '0', DELIVERY_CODE_SECRET: 'worker-pickup-secret' };
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method, headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
        ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined }), env);
    return { status: response.status, data: await response.json() };
  };
  const admin = (await req('/api/auth/login', { method: 'POST',
    body: { identifier: 'admin@pickup.test', password: 'admin-password-123' } })).data;
  const register = async (role, extra = {}) => {
    const r = await req('/api/auth/register', { method: 'POST',
      body: { role, name: role, phone: phone(), password: 'password123', gender: 'male', ...extra } });
    assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data;
  };
  await scenario(req, admin, register, 'worker');
  assert.equal(worker.validateOrderInput({ type: 'pickup_delivery', placeName: 'أ', pickupAddress: 'ب',
    dropoffAddress: 'ج', details: 'ظرف', purchaseEstimate: 500, proposedFare: 50 }).purchaseEstimate, 0);
});

test('frontend guards: no shipment value/invoice for delivery, unified cancellation copy', () => {
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  assert.doesNotMatch(app, /قيمة الشحنة/);
  assert.doesNotMatch(app, /إلغاء قبل القبول/);
  assert.match(app, /إلغاء بسبب حقيقي قبل الشراء أو الاستلام أو الركوب/);
  assert.match(app, /arrived_pickup: \['purchased_or_received', 'استلمت الشحنة'\]/);
  assert.match(app, /order\.type === 'purchase' && order\.status === 'arrived_pickup'/);
  assert.match(app, /startCreate\(\{ type: 'pickup_delivery', purchaseEstimate: '0' \}\)/);
  assert.match(app, /الإجمالي أجرة التوصيل فقط/);
});
