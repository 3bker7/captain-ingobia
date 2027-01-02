'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { approveCaptainDocuments } = require('./helpers/captain-documents');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const root = path.join(__dirname, '..');
const schema = fs.readFileSync(path.join(root, 'worker', 'schema.sql'), 'utf8');

function createFakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(schema);

  function prepare(sql) {
    let params = [];
    const statement = {
      bind(...values) {
        params = values.map((value) => (value === undefined ? null : value));
        return statement;
      },
      async first() {
        return sqlite.prepare(sql).get(...params) || null;
      },
      async all() {
        return { results: sqlite.prepare(sql).all(...params) };
      },
      async run() {
        const result = sqlite.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(result.changes || 0) } };
      },
      _runSync() {
        const result = sqlite.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(result.changes || 0) } };
      },
    };
    return statement;
  }

  return {
    sqlite,
    prepare,
    async batch(statements) {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const results = statements.map((statement) => statement._runSync());
        sqlite.exec('COMMIT');
        return results;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

let worker;
let env;
let db;

async function req(pathname, { method = 'GET', token, body, origin = 'https://ingobia.pages.dev' } = {}) {
  const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Origin: origin,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  }), env);
  return {
    status: response.status,
    headers: response.headers,
    data: await response.json(),
  };
}

test.before(async () => {
  worker = await import('../worker/src/index.js');
  db = createFakeD1();
  env = {
    DB: db,
    ADMIN_EMAIL: 'admin@ingobia.test',
    CAPTAIN_DAILY_FREE_FEE_ORDERS: '0', DELIVERY_CODE_SECRET: 'worker-test-delivery-code-secret',
    ADMIN_PASSWORD: 'admin-password-123', CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1',
  };
});

test('exported helpers preserve domain rules and CORS allowlist', async () => {
  assert.equal(worker.feeForFare(40), 0);
  assert.equal(worker.feeForFare(50), 10);
  assert.equal(worker.feeForFare(250), null);
  assert.equal(worker.validateOrderInput({
    type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب',
    details: 'طلب', purchaseEstimate: 200, proposedFare: 29,
  }).ok, false);
  assert.equal(worker.allowedCorsOrigin('https://ingobia.pages.dev'), 'https://ingobia.pages.dev');
  assert.equal(worker.allowedCorsOrigin('http://localhost:3000'), null, 'http localhost is dev-only');
  assert.equal(worker.allowedCorsOrigin('http://localhost:3000', { ENVIRONMENT: 'development' }), 'http://localhost:3000');
  assert.equal(worker.allowedCorsOrigin('https://localhost'), 'https://localhost', 'Capacitor Android');
  assert.equal(worker.allowedCorsOrigin('https://preview.ingobia.pages.dev'), null, 'no preview wildcard');
  assert.equal(worker.allowedCorsOrigin('https://evil.example'), null);
  const hash = await worker.hashPassword('password123');
  assert.match(hash, /^pbkdf2-sha256:/);
  assert.equal(await worker.verifyPassword('password123', hash), true);
  assert.equal(await worker.verifyPassword('wrong-password', hash), false);
});

test('full fake-D1 flow: register, verify, direct accept, stages, completion and one fee ledger entry', async () => {
  const health = await req('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.headers.get('access-control-allow-origin'), 'https://ingobia.pages.dev');

  const admin = await req('/api/auth/login', {
    method: 'POST',
    body: { identifier: 'admin@ingobia.test', password: 'admin-password-123' },
  });
  assert.equal(admin.status, 200, JSON.stringify(admin.data));
  assert.equal(admin.data.user.role, 'admin');

  const customer = await req('/api/auth/register', {
    method: 'POST',
    body: {
      role: 'customer', name: 'عميل Worker', phone: '01111111111', password: 'password123', gender: 'male',
    },
  });
  assert.equal(customer.status, 201, JSON.stringify(customer.data));

  const captain = await req('/api/auth/register', {
    method: 'POST',
    body: {
      role: 'captain', name: 'كابتن Worker', phone: '01222222222', gender: 'male',
      password: 'password123', vehicleType: 'موتوسيكل',
    },
  });
  assert.equal(captain.status, 201, JSON.stringify(captain.data));
  assert.equal(captain.data.points.freeRemaining, 3);

  const blocked = await req('/api/orders/open', { token: captain.data.token });
  assert.equal(blocked.status, 403);

  await approveCaptainDocuments(req, captain.data.token, admin.data.token);
  const verified = await req(`/api/admin/users/${captain.data.user.id}/verify`, {
    method: 'POST', token: admin.data.token, body: {},
  });
  assert.equal(verified.status, 200, JSON.stringify(verified.data));
  assert.equal(verified.data.user.verificationStatus, 'verified');

  const created = await req('/api/orders', {
    method: 'POST',
    token: customer.data.token,
    body: {
      type: 'purchase', placeName: 'محل اختبار', pickupAddress: 'الزقازيق',
      dropoffAddress: 'القاهرة', details: 'غرض اختبار', quantity: '1',
      purchaseEstimate: 200, proposedFare: 50, platformFee: 0, finalFare: 1,
    },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(created.data.order.platformFee, null);
  assert.equal(created.data.order.finalFare, null);
  const orderId = created.data.order.id;

  const open = await req('/api/orders/open', { token: captain.data.token });
  assert.equal(open.status, 200);
  assert.equal(open.data.orders.length, 1);

  const offer = await req(`/api/orders/${orderId}/offers`, {
    method: 'POST',
    token: captain.data.token,
    body: { kind: 'accept', idempotencyKey: 'worker-direct-accept' },
  });
  assert.equal(offer.status, 201, JSON.stringify(offer.data));
  assert.equal(offer.data.points.freeRemaining, 3, 'direct accept must not consume a point');

  const duplicateOffer = await req(`/api/orders/${orderId}/offers`, {
    method: 'POST',
    token: captain.data.token,
    body: { kind: 'accept', idempotencyKey: 'worker-direct-accept' },
  });
  assert.equal(duplicateOffer.status, 200);
  assert.equal(duplicateOffer.data.duplicatePrevented, true);

  const accepted = await req(`/api/orders/${orderId}/accept-offer`, {
    method: 'POST', token: customer.data.token, body: { offerId: offer.data.offer.id },
  });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
  assert.equal(accepted.data.order.finalFare, 50);

  for (const status of ['en_route_pickup', 'arrived_pickup']) {
    const transition = await req(`/api/orders/${orderId}/transition`, {
      method: 'POST', token: captain.data.token, body: { status },
    });
    assert.equal(transition.status, 200, JSON.stringify(transition.data));
  }

  const purchase = await req(`/api/orders/${orderId}/purchase`, {
    method: 'POST',
    token: captain.data.token,
    body: {
      actualPurchaseAmount: 230,
      invoiceData: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=',
    },
  });
  assert.equal(purchase.status, 200, JSON.stringify(purchase.data));
  assert.equal(purchase.data.needsApproval, true);

  const approval = await req(`/api/orders/${orderId}/price-approval`, {
    method: 'POST', token: customer.data.token, body: { approved: true },
  });
  assert.equal(approval.status, 200, JSON.stringify(approval.data));
  assert.equal(approval.data.order.status, 'arrived_pickup');
  const finalPurchase = await req(`/api/orders/${orderId}/purchase`, {
    method: 'POST', token: captain.data.token,
    body: { actualPurchaseAmount: 230, invoiceData: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=' },
  });
  assert.equal(finalPurchase.status, 200, JSON.stringify(finalPurchase.data));
  assert.equal(finalPurchase.data.needsApproval, false);

  for (const status of ['en_route_customer', 'delivered']) {
    const transition = await req(`/api/orders/${orderId}/transition`, {
      method: 'POST', token: captain.data.token, body: { status },
    });
    assert.equal(transition.status, 200, JSON.stringify(transition.data));
  }

  const shown = await req(`/api/orders/${orderId}/confirm-receipt`, {
    method: 'POST', token: customer.data.token, body: { action: 'display' },
  });
  assert.equal(shown.status, 200, JSON.stringify(shown.data));
  assert.equal(shown.data.order.status, 'delivered');
  const completed = await req(`/api/orders/${orderId}/delivery-code-verify`, {
    method: 'POST', token: captain.data.token, body: { code: shown.data.deliveryCode },
  });
  assert.equal(completed.status, 200, JSON.stringify(completed.data));
  assert.equal(completed.data.order.status, 'completed');
  assert.equal(completed.data.order.standardPlatformFee, 10);
  assert.equal(completed.data.order.platformFee, 10);

  const duplicateConfirm = await req(`/api/orders/${orderId}/delivery-code-verify`, {
    method: 'POST', token: captain.data.token, body: { code: shown.data.deliveryCode },
  });
  assert.equal(duplicateConfirm.status, 200);
  assert.equal(duplicateConfirm.data.order.platformFee, 10);

  const feeRows = db.sqlite.prepare(
    "SELECT * FROM ledger WHERE order_id=? AND type='platform_fee'",
  ).all(orderId);
  assert.equal(feeRows.length, 1);
  assert.equal(feeRows[0].amount, -10);

  const dashboard = await req('/api/admin/dashboard', { token: admin.data.token });
  assert.equal(dashboard.status, 200, JSON.stringify(dashboard.data));
  assert.equal(dashboard.data.stats.platformFees, 10);
  assert.equal(dashboard.data.stats.completedOrders, 1);
});

test('worker ride: purchase estimate ignored, vehicle gate, lifecycle and fee', async () => {
  const admin = await req('/api/auth/login', {
    method: 'POST', body: { identifier: 'admin@ingobia.test', password: 'admin-password-123' },
  });
  const customer = await req('/api/auth/register', {
    method: 'POST',
    body: { role: 'customer', name: 'راكب Worker', phone: '01333333333', password: 'password123', gender: 'male' },
  });
  assert.equal(customer.status, 201, JSON.stringify(customer.data));
  const driver = await req('/api/auth/register', {
    method: 'POST',
    body: {
      role: 'captain', name: 'سائق Worker', phone: '01444444444', password: 'password123', gender: 'male',
      vehicleType: 'عربية', vehiclePlate: 'أ ب ج 123',
    },
  });
  assert.equal(driver.status, 201, JSON.stringify(driver.data));
  await approveCaptainDocuments(req, driver.data.token, admin.data.token);
  await req(`/api/admin/users/${driver.data.user.id}/verify`, {
    method: 'POST', token: admin.data.token, body: {},
  });
  const noVehicle = await req('/api/auth/register', {
    method: 'POST',
    body: { role: 'captain', name: 'بدون سيارة', phone: '01555555555', password: 'password123', gender: 'male' },
  });
  await approveCaptainDocuments(req, noVehicle.data.token, admin.data.token);
  await req(`/api/admin/users/${noVehicle.data.user.id}/verify`, {
    method: 'POST', token: admin.data.token, body: {},
  });
  const created = await req('/api/orders', {
    method: 'POST', token: customer.data.token,
    body: {
      type: 'ride', pickupAddress: 'الزقازيق', dropoffAddress: 'القاهرة',
      passengerCount: 2, vehicleType: 'private_car', vehiclePreference: 'standard', purchaseEstimate: 999, proposedFare: 60,
    },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(created.data.order.purchaseEstimate, 0);
  assert.equal(created.data.order.estimatedCustomerTotal, 60);
  const rideId = created.data.order.id;
  const blocked = await req(`/api/orders/${rideId}/offers`, {
    method: 'POST', token: noVehicle.data.token,
    body: { kind: 'accept', idempotencyKey: 'worker-ride-novehicle' },
  });
  assert.equal(blocked.status, 403);
  const offer = await req(`/api/orders/${rideId}/offers`, {
    method: 'POST', token: driver.data.token,
    body: { kind: 'negotiate', fare: 70, idempotencyKey: 'worker-ride-negotiate' },
  });
  assert.equal(offer.status, 201, JSON.stringify(offer.data));
  assert.equal(offer.data.offer.captain.vehiclePlate, 'أ ب ج 123');
  assert.equal(offer.data.points.freeRemaining, 2);
  await req(`/api/orders/${rideId}/accept-offer`, {
    method: 'POST', token: customer.data.token, body: { offerId: offer.data.offer.id },
  });
  for (const status of ['en_route_pickup', 'arrived_pickup', 'purchased_or_received', 'en_route_customer', 'delivered']) {
    const transition = await req(`/api/orders/${rideId}/transition`, {
      method: 'POST', token: driver.data.token, body: { status },
    });
    assert.equal(transition.status, 200, `${status}: ${JSON.stringify(transition.data)}`);
  }
  const shownRide = await req(`/api/orders/${rideId}/confirm-receipt`, {
    method: 'POST', token: customer.data.token, body: { action: 'display' },
  });
  assert.equal(shownRide.data.order.status, 'delivered');
  const completed = await req(`/api/orders/${rideId}/delivery-code-verify`, {
    method: 'POST', token: driver.data.token, body: { code: shownRide.data.deliveryCode },
  });
  assert.equal(completed.data.order.status, 'completed');
  assert.equal(completed.data.order.platformFee, 10);
});
