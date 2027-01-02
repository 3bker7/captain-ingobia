'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { approveCaptainDocuments } = require('./helpers/captain-documents');
const { createApp } = require('../src/server');
const domain = require('../src/domain');

let server; let base; let adminToken;
let phoneSeq = 30000000;
const nextPhone = () => `012${String(phoneSeq++).padStart(8, '0')}`;

async function req(path, { method = 'GET', token, body } = {}) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, data: await response.json() };
}
async function register(role, extra = {}) {
  const result = await req('/api/auth/register', { method: 'POST', body: {
    role, name: role === 'customer' ? 'راكب اختبار' : 'سائق اختبار',
    phone: nextPhone(), password: 'password123', gender: 'male', ...extra,
  }});
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result.data;
}
async function verify(captain) {
  await approveCaptainDocuments(req, captain.token, adminToken);
  const result = await req(`/api/admin/users/${captain.user.id}/verify`, { method: 'POST', token: adminToken, body: {} });
  assert.equal(result.status, 200, JSON.stringify(result.data));
}
async function makeRide(customer, extra = {}) {
  const result = await req('/api/orders', { method: 'POST', token: customer.token, body: {
    type: 'ride', pickupAddress: 'محطة الزقازيق', dropoffAddress: 'جامعة الزقازيق',
    passengerCount: 2, vehicleType: 'private_car', vehiclePreference: 'comfort', stops: 'وقفة قصيرة',
    purchaseEstimate: 999, proposedFare: 60, ...extra,
  }});
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result.data.order;
}

test.before(async () => {
  server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true, captainDocumentUploadsEnabled: true, env: { CAPTAIN_DAILY_FREE_FEE_ORDERS: '0' } });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  const login = await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } });
  assert.equal(login.status, 200, JSON.stringify(login.data));
  adminToken = login.data.token;
});
test.after(() => server.close());

test('ride validation: fare min, route, passenger bounds, purchase estimate ignored', () => {
  const baseRide = { type: 'ride', pickupAddress: 'أ', dropoffAddress: 'ب', proposedFare: 60, passengerCount: 2 };
  assert.equal(domain.validateOrderInput({ ...baseRide, purchaseEstimate: 500 }).purchaseEstimate, 0);
  assert.equal(domain.validateOrderInput({ ...baseRide, proposedFare: 29 }).ok, false);
  assert.equal(domain.validateOrderInput({ ...baseRide, pickupAddress: '' }).ok, false);
  assert.equal(domain.validateOrderInput({ ...baseRide, dropoffAddress: '' }).ok, false);
  assert.equal(domain.validateOrderInput({ ...baseRide, passengerCount: 0 }).ok, false);
  assert.equal(domain.validateOrderInput({ ...baseRide, passengerCount: 9 }).ok, false);
  assert.equal(domain.validateOrderInput({ ...baseRide, passengerCount: 1.5 }).ok, false);
});

test('ride creation ignores purchase estimate and totals fare only', async () => {
  const customer = await register('customer');
  const ride = await makeRide(customer);
  assert.equal(ride.type, 'ride');
  assert.equal(ride.purchaseEstimate, 0);
  assert.equal(ride.estimatedCustomerTotal, 60);
  assert.equal(ride.passengerCount, 2);
  assert.equal(ride.vehiclePreference, 'comfort');
  assert.equal(ride.stops, 'وقفة قصيرة');
});

test('unverified and no-vehicle captains cannot take rides', async () => {
  const customer = await register('customer');
  const ride = await makeRide(customer);
  const unverified = await register('captain', { vehicleType: 'عربية', vehiclePlate: 'أ ب ج 123' });
  let result = await req(`/api/orders/${ride.id}/offers`, { method: 'POST', token: unverified.token,
    body: { kind: 'accept', idempotencyKey: `ride-unverified-${ride.id}` } });
  assert.equal(result.status, 403);

  const noVehicle = await register('captain');
  await verify(noVehicle);
  const open = await req('/api/orders/open', { token: noVehicle.token });
  assert.equal(open.status, 200);
  assert.equal(open.data.orders.some((o) => o.id === ride.id), false);
  result = await req(`/api/orders/${ride.id}/offers`, { method: 'POST', token: noVehicle.token,
    body: { kind: 'accept', idempotencyKey: `ride-novehicle-${ride.id}` } });
  assert.equal(result.status, 403);
});

test('ride direct accept, lifecycle, completion charges fee once, rating works', async () => {
  const customer = await register('customer');
  const driver = await register('captain', { vehicleType: 'عربية', vehiclePlate: 'س ص ع 456' });
  await verify(driver);
  const ride = await makeRide(customer);
  let result = await req(`/api/orders/${ride.id}/offers`, { method: 'POST', token: driver.token,
    body: { kind: 'accept', idempotencyKey: `ride-accept-${ride.id}` } });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  assert.equal(result.data.offer.captain.vehiclePlate, 'س ص ع 456');
  assert.equal(result.data.points.freeRemaining, 3);
  const offerId = result.data.offer.id;
  result = await req(`/api/orders/${ride.id}/accept-offer`, { method: 'POST', token: customer.token, body: { offerId } });
  assert.equal(result.status, 200);
  for (const status of ['en_route_pickup', 'arrived_pickup', 'purchased_or_received', 'en_route_customer', 'delivered']) {
    result = await req(`/api/orders/${ride.id}/transition`, { method: 'POST', token: driver.token, body: { status } });
    assert.equal(result.status, 200, `${status}: ${JSON.stringify(result.data)}`);
  }
  // Purchase recording must not apply to rides.
  result = await req(`/api/orders/${ride.id}/purchase`, { method: 'POST', token: driver.token, body: { actualPurchaseAmount: 10 } });
  assert.equal(result.status, 422);
  result = await req(`/api/orders/${ride.id}/confirm-receipt`, { method: 'POST', token: customer.token, body: { action: 'display' } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.equal(result.data.order.status, 'delivered'); // display alone never completes
  const rideCode = result.data.deliveryCode;
  result = await req(`/api/orders/${ride.id}/delivery-code-verify`, { method: 'POST', token: driver.token, body: { code: rideCode } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.equal(result.data.order.status, 'completed');
  assert.equal(result.data.order.platformFee, 10);
  result = await req(`/api/orders/${ride.id}/delivery-code-verify`, { method: 'POST', token: driver.token, body: { code: rideCode } });
  assert.equal(result.status, 200);
  assert.equal(result.data.order.platformFee, 10);
  result = await req(`/api/orders/${ride.id}/rating`, { method: 'POST', token: customer.token, body: { stars: 5, tags: ['الالتزام'] } });
  assert.equal(result.status, 201, JSON.stringify(result.data));
});

test('ride negotiation consumes one point and customer chooses fare', async () => {
  const customer = await register('customer');
  const driver = await register('captain', { vehicleType: 'عربية', vehiclePlate: 'ن م ل 789' });
  await verify(driver);
  const ride = await makeRide(customer);
  const result = await req(`/api/orders/${ride.id}/offers`, { method: 'POST', token: driver.token,
    body: { kind: 'negotiate', fare: 75, idempotencyKey: `ride-negotiate-${ride.id}` } });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  assert.equal(result.data.offer.fare, 75);
  assert.equal(result.data.points.freeRemaining, 2);
  const accepted = await req(`/api/orders/${ride.id}/accept-offer`, { method: 'POST', token: customer.token,
    body: { offerId: result.data.offer.id } });
  assert.equal(accepted.data.order.finalFare, 75);
  assert.equal(accepted.data.order.estimatedCustomerTotal, 75);
});
