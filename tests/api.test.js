'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { approveCaptainDocuments } = require('./helpers/captain-documents');
const { createApp } = require('../src/server');

let server; let base; let adminToken; let customer; let captain;
let phoneSeq = 10000000;
const nextPhone = () => `011${String(phoneSeq++).padStart(8, '0')}`;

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
    role, name: role === 'customer' ? 'عميل اختبار' : 'كابتن اختبار', phone: nextPhone(), password: 'password123', gender: 'male', ...extra,
  }});
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result.data;
}
async function makeOrder(fare = 50, purchaseEstimate = 200) {
  const result = await req('/api/orders', { method: 'POST', token: customer.token, body: {
    type: 'purchase', placeName: 'محل اختبار', pickupAddress: 'الزقازيق', dropoffAddress: 'القاهرة',
    pickupLat: 30.5877, pickupLng: 31.502, pickupPinConfirmed: true, dropoffLat: 30.0444, dropoffLng: 31.2357, dropoffPinConfirmed: true,
    details: 'غرض اختبار', quantity: '1', purchaseEstimate, proposedFare: fare,
    platformFee: 0, finalFare: 1, // client tampering must be ignored by server
  }});
  assert.equal(result.status, 201, JSON.stringify(result.data));
  assert.equal(result.data.order.platformFee, null);
  assert.equal(result.data.order.finalFare, null);
  return result.data.order;
}
async function completeOrder(order, captainAccount, actual = order.purchaseEstimate) {
  let result = await req(`/api/orders/${order.id}/offers`, { method: 'POST', token: captainAccount.token,
    body: { kind: 'accept', idempotencyKey: `accept-${order.id}` } });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  const offerId = result.data.offer.id;
  result = await req(`/api/orders/${order.id}/accept-offer`, { method: 'POST', token: customer.token, body: { offerId } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  for (const status of ['en_route_pickup', 'arrived_pickup']) {
    result = await req(`/api/orders/${order.id}/transition`, { method: 'POST', token: captainAccount.token, body: { status } });
    assert.equal(result.status, 200, JSON.stringify(result.data));
  }
  result = await req(`/api/orders/${order.id}/purchase`, { method: 'POST', token: captainAccount.token,
    body: { actualPurchaseAmount: actual, invoiceData: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=' } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  if (result.data.needsApproval) {
    result = await req(`/api/orders/${order.id}/price-approval`, { method: 'POST', token: customer.token, body: { approved: true } });
    assert.equal(result.status, 200, JSON.stringify(result.data));
    assert.equal(result.data.order.status, 'arrived_pickup');
    result = await req(`/api/orders/${order.id}/purchase`, { method: 'POST', token: captainAccount.token,
      body: { actualPurchaseAmount: actual, invoiceData: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=' } });
    assert.equal(result.status, 200, JSON.stringify(result.data));
    assert.equal(result.data.needsApproval, false);
  }
  for (const status of ['en_route_customer', 'delivered']) {
    result = await req(`/api/orders/${order.id}/transition`, { method: 'POST', token: captainAccount.token, body: { status } });
    assert.equal(result.status, 200, JSON.stringify(result.data));
  }
  result = await req(`/api/orders/${order.id}/confirm-receipt`, { method: 'POST', token: customer.token, body: { action: 'display' } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.match(result.data.deliveryCode, /^\d{4}$/);
  result = await req(`/api/orders/${order.id}/delivery-code-verify`, { method: 'POST', token: captainAccount.token, body: { code: result.data.deliveryCode } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  return result.data.order;
}

test.before(async () => {
  server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true, captainDocumentUploadsEnabled: true, env: { CAPTAIN_DAILY_FREE_FEE_ORDERS: '0' } });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  const admin = await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } });
  assert.equal(admin.status, 200, JSON.stringify(admin.data));
  adminToken = admin.data.token;
  customer = await register('customer');
  captain = await register('captain', { vehicleType: 'موتوسيكل' });
});
test.after(async () => { await new Promise((resolve) => server.close(resolve)); });

test('captain must be verified before seeing open orders', async () => {
  const blocked = await req('/api/orders/open', { token: captain.token });
  assert.equal(blocked.status, 403);
  await approveCaptainDocuments(req, captain.token, adminToken);
  const verified = await req(`/api/admin/users/${captain.user.id}/verify`, { method: 'POST', token: adminToken, body: {} });
  assert.equal(verified.status, 200);
  assert.equal(verified.data.user.verificationStatus, 'verified');
});

test('rejects fare below 30', async () => {
  const result = await req('/api/orders', { method: 'POST', token: customer.token, body: {
    type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب', details: 'طلب', purchaseEstimate: 10, proposedFare: 29,
  }});
  assert.equal(result.status, 422);
});

test('direct accept consumes no point, price increase needs approval, fee charged once, mutual rating once', async () => {
  const before = await req('/api/captain/points', { token: captain.token });
  const order = await makeOrder(50, 200);
  const completed = await completeOrder(order, captain, 230);
  assert.equal(completed.status, 'completed');
  assert.equal(completed.platformFee, 10);
  const after = await req('/api/captain/points', { token: captain.token });
  assert.equal(after.data.points.freeRemaining, before.data.points.freeRemaining);
  const duplicateConfirm = await req(`/api/orders/${order.id}/confirm-receipt`, { method: 'POST', token: customer.token, body: {} });
  assert.equal(duplicateConfirm.status, 200);
  assert.equal(duplicateConfirm.data.deliveryCode, undefined); // display cannot bypass/re-complete
  const dashboard = await req('/api/admin/dashboard', { token: adminToken });
  assert.equal(dashboard.data.stats.platformFees, 10);
  const rating = await req(`/api/orders/${order.id}/rating`, { method: 'POST', token: customer.token, body: { stars: 5, tags: ['الالتزام'] } });
  assert.equal(rating.status, 201);
  const duplicateRating = await req(`/api/orders/${order.id}/rating`, { method: 'POST', token: customer.token, body: { stars: 1 } });
  assert.equal(duplicateRating.status, 409);
  const captainRating = await req(`/api/orders/${order.id}/rating`, { method: 'POST', token: captain.token, body: { stars: 5, tags: ['وضوح التفاصيل'] } });
  assert.equal(captainRating.status, 201);
});

test('three free negotiations, fourth blocked, paid point costs 5 and duplicate key does not double-charge', async () => {
  for (let i = 0; i < 3; i++) {
    const order = await makeOrder(50, 0);
    const offer = await req(`/api/orders/${order.id}/offers`, { method: 'POST', token: captain.token,
      body: { kind: 'negotiate', fare: 60 + i, idempotencyKey: `free-neg-${i}` } });
    assert.equal(offer.status, 201, JSON.stringify(offer.data));
    assert.equal(offer.data.points.freeRemaining, 2 - i);
  }
  const fourthOrder = await makeOrder(50, 0);
  const blocked = await req(`/api/orders/${fourthOrder.id}/offers`, { method: 'POST', token: captain.token,
    body: { kind: 'negotiate', fare: 70, idempotencyKey: 'blocked-neg' } });
  assert.equal(blocked.status, 402);
  const purchase = await req('/api/captain/points/purchase', { method: 'POST', token: captain.token, body: { points: 1, idempotencyKey: 'api-point-purchase-1', paymentReference: 'TRX-API-1' } });
  assert.equal(purchase.status, 201);
  assert.equal(purchase.data.purchase.amount, 5);
  assert.equal(purchase.data.purchase.status, 'pending');
  const confirmed = await req(`/api/admin/point-purchases/${purchase.data.purchase.id}/confirm`, { method: 'POST', token: adminToken, body: { transferReference: 'TRX-API-1' } });
  assert.equal(confirmed.status, 200);
  const paidOffer = await req(`/api/orders/${fourthOrder.id}/offers`, { method: 'POST', token: captain.token,
    body: { kind: 'negotiate', fare: 70, idempotencyKey: 'paid-neg' } });
  assert.equal(paidOffer.status, 201, JSON.stringify(paidOffer.data));
  assert.equal(paidOffer.data.points.paidBalance, 0);
  const duplicate = await req(`/api/orders/${fourthOrder.id}/offers`, { method: 'POST', token: captain.token,
    body: { kind: 'negotiate', fare: 70, idempotencyKey: 'paid-neg' } });
  assert.equal(duplicate.status, 200);
  assert.equal(duplicate.data.duplicatePrevented, true);
  assert.equal(duplicate.data.points.paidBalance, 0);
});

test('fare 30-49 is fully exempt from platform fee', async () => {
  const order = await makeOrder(40, 0);
  const completed = await completeOrder(order, captain, 0);
  assert.equal(completed.standardPlatformFee, 0);
  assert.equal(completed.platformFee, 0);
});

test('fare above 200 needs explicit admin fee tier before activation', async () => {
  // M-01: without an admin tier the fare is refused clearly at order
  // creation and at negotiation (before any point can burn), never
  // published as an order no captain can be assigned to.
  const blockedOrder = await req('/api/orders', { method: 'POST', token: customer.token, body: {
    type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب',
    details: 'طلب', purchaseEstimate: 0, proposedFare: 250,
  }});
  assert.equal(blockedOrder.status, 422, JSON.stringify(blockedOrder.data));
  assert.match(blockedOrder.data.error, /أعلى من 200 جنيه تحتاج إعداد شريحة رسوم/);
  const openOrder = await makeOrder(50, 0);
  const blockedOffer = await req(`/api/orders/${openOrder.id}/offers`, { method: 'POST', token: captain.token,
    body: { kind: 'negotiate', fare: 250, idempotencyKey: 'above-200-negotiate' } });
  assert.equal(blockedOffer.status, 422, JSON.stringify(blockedOffer.data));
  assert.equal(blockedOffer.data.code, 'fare_fee_tier_unconfigured');
  assert.match(blockedOffer.data.error, /ما اتخصمتش نقطة/);
  const tier = await req('/api/admin/fee-tiers', { method: 'POST', token: adminToken, body: { minFare: 201, maxFare: 500, fee: 25, reason: 'تغطية أجرة فوق 200' } });
  assert.equal(tier.status, 201, JSON.stringify(tier.data));
  const order = await makeOrder(250, 0);
  const offer = await req(`/api/orders/${order.id}/offers`, { method: 'POST', token: captain.token,
    body: { kind: 'accept', idempotencyKey: 'above-200-accept' } });
  assert.equal(offer.status, 201, JSON.stringify(offer.data));
  assert.equal(offer.data.offer.feeNeedsAdminConfig, false);
  const accepted = await req(`/api/orders/${order.id}/accept-offer`, { method: 'POST', token: customer.token, body: { offerId: offer.data.offer.id } });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
  assert.equal(accepted.data.order.standardPlatformFee, null, 'customer never receives the captain fee');
  const captainView = await req(`/api/orders/${order.id}`, { token: captain.token });
  assert.equal(captainView.data.order.standardPlatformFee, 25);
});

test('captain referral grants 15 fee-exempt orders to both after verification and first completed order', async () => {
  const referrerMe = await req('/api/me', { token: captain.token });
  const invited = await register('captain', { vehicleType: 'سيارة', referralCode: referrerMe.data.user.referralCode });
  await approveCaptainDocuments(req, invited.token, adminToken);
  await req(`/api/admin/users/${invited.user.id}/verify`, { method: 'POST', token: adminToken, body: {} });
  const order = await makeOrder(60, 0);
  const completed = await completeOrder(order, invited, 0);
  assert.equal(completed.platformFee, 10); // reward is granted after first completion, not retroactively
  const invitedMe = await req('/api/me', { token: invited.token });
  const referrerAfter = await req('/api/me', { token: captain.token });
  assert.equal(invitedMe.data.user.feeExemptOrders, 15);
  assert.equal(referrerAfter.data.user.feeExemptOrders, 15);
});
