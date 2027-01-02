'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { approveCaptainDocuments } = require('./helpers/captain-documents');
const { createApp } = require('../src/server');

const root = path.join(__dirname, '..');
const copy = require(path.join(root, 'public/v2/copy.js'));
const app = fs.readFileSync(path.join(root, 'public/v2/app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/v2/styles.css'), 'utf8');
const parity = fs.readFileSync(path.join(root, 'docs/V2-PARITY-AUDIT-AR.md'), 'utf8');

test('v2 invoice: finished own order, separate lines, app fee on customer', () => {
  const invoice = app.slice(app.indexOf('function invoiceHtml'),
    app.indexOf('function ratingHtml'));
  // Rendered only inside the owner-only close actions, completed only.
  assert.match(app, /if \(order\.status === 'completed'\) \{\s*html \+= invoiceHtml\(order\)/);
  assert.match(app, /function closeActionsHtml\(order\) \{\s*if \(!isOwnCustomerOrder\(order\)\) return '';/);
  // Server numbers as-is: fare, final purchase, credit, server total.
  for (const field of ['finalFare', 'finalPurchaseAmount', 'fareCreditApplied',
    'customerDueTotal', 'hasInvoice', 'invoiceData', 'completedAt']) {
    assert.ok(invoice.includes(field), field);
  }
  // The captain's own fee amount is never shown; the customer app fee is its own line.
  assert.ok(!invoice.includes('platformFee'));
  assert.match(copy['invoice.feeNote'], /رسوم التطبيق لو عليك داخلة في إجماليك/);
  // Honest missing states, no invented numbers.
  assert.match(copy['invoice.purchaseMissing'], /مش مسجل/);
  assert.match(copy['invoice.photoMissing'], /ما رفعش صورة فاتورة/);
  assert.match(copy['invoice.totalMissing'], /مش متاح/);
  // Only a strict raster data URL renders; load-on-demand with busy/error.
  assert.match(app, /data:image\\\/\(jpeg\|png\|webp\);base64/);
  assert.match(app, /invoiceLoadBtn/);
  assert.match(css, /\.invoice-load\{min-height:48px;/);
  assert.match(css, /@media \(max-width:360px\)\{\.invoice-total/);
  assert.match(parity, /فاتورة الطلب \| موجود/);
});

/* Functional: the exact order-detail contract the invoice card reads. */
let server; let base; let adminToken; let customer; let captain; let other;
let phoneSeq = 31000000;
const nextPhone = () => `012${String(phoneSeq++).padStart(8, '0')}`;
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';
async function req(pathname, { method = 'GET', token, body } = {}) {
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, data: await response.json().catch(() => ({})) };
}
async function register(role, extra = {}) {
  const result = await req('/api/auth/register', { method: 'POST', body: {
    role, name: role === 'customer' ? 'عميل فاتورة' : 'كابتن فاتورة',
    phone: nextPhone(), password: 'password123', gender: 'male', ...extra,
  } });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result.data;
}
async function assign(order) {
  let result = await req(`/api/orders/${order.id}/offers`, { method: 'POST',
    token: captain.token, body: { kind: 'accept', idempotencyKey: `invoice-${order.id}` } });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  result = await req(`/api/orders/${order.id}/accept-offer`, { method: 'POST',
    token: customer.token, body: { offerId: result.data.offer.id } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
}
async function transition(order, status) {
  const result = await req(`/api/orders/${order.id}/transition`, { method: 'POST',
    token: captain.token, body: { status } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  return result.data.order;
}
async function complete(order) {
  let result = await req(`/api/orders/${order.id}/confirm-receipt`, { method: 'POST',
    token: customer.token, body: { action: 'display' } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  result = await req(`/api/orders/${order.id}/delivery-code-verify`, { method: 'POST',
    token: captain.token, body: { code: result.data.deliveryCode } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.equal(result.data.order.status, 'completed');
  return result.data.order;
}
test.before(async () => {
  server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true, captainDocumentUploadsEnabled: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  const admin = await req('/api/auth/login', { method: 'POST',
    body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } });
  adminToken = admin.data.token;
  customer = await register('customer');
  other = await register('customer');
  captain = await register('captain', { vehicleType: 'عربية ملاكي' });
  await approveCaptainDocuments(req, captain.token, adminToken);
  const verified = await req(`/api/admin/users/${captain.user.id}/verify`,
    { method: 'POST', token: adminToken, body: {} });
  assert.equal(verified.status, 200, JSON.stringify(verified.data));
});
test.after(async () => { await new Promise((resolve) => server.close(resolve)); });

test('completed purchase invoice: fare + final purchase, fee excluded, photo owner-only', async () => {
  let result = await req('/api/orders', { method: 'POST', token: customer.token, body: {
    type: 'purchase', placeName: 'سوق', pickupAddress: 'الزقازيق',
    dropoffAddress: 'القاهرة', details: 'حاجة', purchaseEstimate: 200, proposedFare: 50,
  } });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  const order = result.data.order;
  await assign(order);
  await transition(order, 'en_route_pickup');
  await transition(order, 'arrived_pickup');
  result = await req(`/api/orders/${order.id}/purchase`, { method: 'POST',
    token: captain.token, body: { actualPurchaseAmount: 180, invoiceData: PNG } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  await transition(order, 'en_route_customer');
  await transition(order, 'delivered');
  await complete(order);

  result = await req(`/api/orders/${order.id}`, { token: customer.token });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  const done = result.data.order;
  assert.equal(done.finalFare, 50);
  assert.equal(done.finalPurchaseAmount, 180);
  assert.equal(done.customerDueTotal, 50 + 180 - (done.fareCreditApplied || 0));
  if (done.platformFee > 0) {
    assert.notEqual(done.customerDueTotal, 50 + 180 + done.platformFee);
  }
  assert.equal(done.hasInvoice, true);
  assert.ok(done.invoiceData && done.invoiceData.startsWith('data:image/'));
  assert.ok(done.completedAt);

  // List rows carry hasInvoice only; the raster loads from detail.
  result = await req('/api/orders/mine', { token: customer.token });
  const row = (result.data.orders || []).find((o) => String(o.id) === String(order.id));
  assert.ok(row, 'own list contains the order');
  assert.equal(row.hasInvoice, true);
  assert.equal(row.invoiceData, null);

  // Captain after completion and another customer never get the photo.
  result = await req(`/api/orders/${order.id}`, { token: captain.token });
  assert.ok(!result.data.order || !result.data.order.invoiceData);
  result = await req(`/api/orders/${order.id}`, { token: other.token });
  assert.ok(!result.data.order || !result.data.order.invoiceData);
});

test('completed delivery invoice: fare only, no purchase line invented', async () => {
  let result = await req('/api/orders', { method: 'POST', token: customer.token, body: {
    type: 'pickup_delivery', placeName: 'بيت', pickupAddress: 'الزقازيق',
    dropoffAddress: 'القاهرة', details: 'شنطة', purchaseEstimate: 0, proposedFare: 60,
  } });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  const order = result.data.order;
  await assign(order);
  for (const status of ['en_route_pickup', 'arrived_pickup', 'purchased_or_received',
    'en_route_customer', 'delivered']) {
    await transition(order, status);
  }
  await complete(order);
  result = await req(`/api/orders/${order.id}`, { token: customer.token });
  const done = result.data.order;
  assert.equal(done.finalPurchaseAmount, null);
  assert.equal(done.hasInvoice, false);
  assert.equal(done.customerDueTotal, 60 - (done.fareCreditApplied || 0));
});
