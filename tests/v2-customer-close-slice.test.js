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
const html = fs.readFileSync(path.join(root, 'public/v2/index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/v2/styles.css'), 'utf8');
const parity = fs.readFileSync(path.join(root, 'docs/V2-PARITY-AUDIT-AR.md'), 'utf8');

test('v2 customer close: cancel/dispute with reason, code owner-only, rating, reorder', () => {
  for (const route of ['/cancel', '/dispute', '/confirm-receipt', '/rating', '/complaint']) {
    assert.ok(app.includes(route), route);
  }
  assert.match(app, /isOwnCustomerOrder/);
  assert.match(app, /action: s\.code \? 'renew' : 'display'/);
  assert.match(app, /action: 'support'/);
  // Reorder is a fresh draft: old fare and purchase limit never carry over.
  const reorder = app.slice(app.indexOf('function reorderFrom'),
    app.indexOf('function bindCloseActions'));
  assert.match(reorder, /draft\.proposedFare = ''/);
  assert.match(reorder, /draft\.purchaseEstimate = ''/);
  assert.ok(!reorder.includes('passengerName'));
  assert.ok(!reorder.includes('recipientPhone'));
  assert.match(copy['close.cancelNoCaptain'], /مفيش أجرة ولا رسوم/);
  assert.match(copy['close.codeValid'], /30 دقيقة/);
  assert.match(copy['close.ratingHint'], /بعد 3 تقييمات/);
  assert.match(copy['close.disputeNoPromise'], /مفيش وعد بموعد/);
});

test('v2 notifications and full account: bell, sessions, delete warning', () => {
  assert.match(html, /id="notifRegion"/);
  assert.match(html, /id="acctRegion"/);
  for (const route of ['/api/me/notifications', '/api/me/notifications/read-all',
    '/api/me/sessions', '/api/me/sessions/revoke-others',
    '/api/me/profile', '/api/me/delete-account']) {
    assert.ok(app.includes(route), route);
  }
  assert.match(copy['notif.loading'], /جاري التحميل، يرجى الانتظار/);
  assert.match(copy['notif.note'], /مش وعد بإشعار على موبايلك/);
  assert.match(copy['acct.deleteWarn'], /الحذف نهائي/);
  assert.equal(copy['acct.deletePhrase'], 'حذف حسابي');
  assert.match(app, /pickState\(\{\s*error: Boolean\(s\.error\) && !s\.rows/);
  assert.match(css, /\.close-actions button\{min-height:48px;/);
  assert.match(css, /@media \(max-width:360px\)\{\.close-card/);
});

test('v2 parity audit: customer journey closed, conversion still blocked', () => {
  assert.match(parity, /موجود — إغلاق رحلة العميل/);
  assert.match(parity, /لا تحويل ولا استبدال للنسخة الحالية قبل إثبات احمد/);
  assert.ok(!parity.includes('1. عميل بلا إلغاء'));
});

/* Functional: the exact contracts the v2 screens call, on a local server. */
let server; let base; let adminToken; let customer; let captain; let other;
let phoneSeq = 20000000;
const nextPhone = () => `012${String(phoneSeq++).padStart(8, '0')}`;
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
    role, name: role === 'customer' ? 'عميل إغلاق' : 'كابتن إغلاق',
    phone: nextPhone(), password: 'password123', gender: 'male', ...extra,
  } });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result.data;
}
async function makeOrder() {
  const result = await req('/api/orders', { method: 'POST', token: customer.token, body: {
    type: 'pickup_delivery', placeName: 'بيت', pickupAddress: 'الزقازيق',
    dropoffAddress: 'القاهرة', details: 'شنطة', purchaseEstimate: 0, proposedFare: 50,
  } });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result.data.order;
}
async function assign(order) {
  let result = await req(`/api/orders/${order.id}/offers`, { method: 'POST',
    token: captain.token, body: { kind: 'accept', idempotencyKey: `close-${order.id}` } });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  result = await req(`/api/orders/${order.id}/accept-offer`, { method: 'POST',
    token: customer.token, body: { offerId: result.data.offer.id } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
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

test('cancel with category+reason, dispute freezes, code owner-only then rating+complaint', async () => {
  const cancelled = await makeOrder();
  let result = await req(`/api/orders/${cancelled.id}/cancel`, { method: 'POST',
    token: customer.token, body: { reason: 'غيّرت رأيي خلاص', category: 'changed_mind' } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.equal(result.data.order.status, 'cancelled');

  const disputed = await makeOrder();
  await assign(disputed);
  result = await req(`/api/orders/${disputed.id}/dispute`, { method: 'POST',
    token: customer.token, body: { reason: 'الكابتن مش بيرد خالص' } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.equal(result.data.order.status, 'disputed');

  const order = await makeOrder();
  await assign(order);
  for (const status of ['en_route_pickup', 'arrived_pickup', 'purchased_or_received',
    'en_route_customer', 'delivered']) {
    result = await req(`/api/orders/${order.id}/transition`, { method: 'POST',
      token: captain.token, body: { status } });
    assert.equal(result.status, 200, JSON.stringify(result.data));
  }
  // Code is owner-only: another customer and the captain cannot display it.
  result = await req(`/api/orders/${order.id}/confirm-receipt`, { method: 'POST',
    token: other.token, body: { action: 'display' } });
  assert.equal(result.status, 403);
  result = await req(`/api/orders/${order.id}/confirm-receipt`, { method: 'POST',
    token: captain.token, body: { action: 'display' } });
  assert.equal(result.status, 403);
  result = await req(`/api/orders/${order.id}/confirm-receipt`, { method: 'POST',
    token: customer.token, body: { action: 'display' } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.match(result.data.deliveryCode, /^\d{4}$/);
  const firstCode = result.data.deliveryCode;
  result = await req(`/api/orders/${order.id}/confirm-receipt`, { method: 'POST',
    token: customer.token, body: { action: 'renew' } });
  assert.equal(result.status, 200);
  assert.match(result.data.deliveryCode, /^\d{4}$/);
  const renewed = result.data.deliveryCode;
  // Wrong attempts count down; the renewed code still completes once.
  const wrong = renewed === '0000' ? '1111' : '0000';
  result = await req(`/api/orders/${order.id}/delivery-code-verify`, { method: 'POST',
    token: captain.token, body: { code: wrong } });
  assert.notEqual(result.status, 200);
  result = await req(`/api/orders/${order.id}/delivery-code-verify`, { method: 'POST',
    token: captain.token, body: { code: renewed } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.equal(result.data.order.status, 'completed');
  assert.ok(firstCode);

  result = await req(`/api/orders/${order.id}/rating`, { method: 'POST',
    token: customer.token, body: { stars: 5, tags: [], comment: 'تمام' } });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  result = await req(`/api/orders/${order.id}`, { token: customer.token });
  assert.equal(result.data.order.myRatingSubmitted, true);
  result = await req(`/api/orders/${order.id}/complaint`, { method: 'POST',
    token: customer.token, body: { category: 'delay', details: 'اتأخر شوية بس وصل' } });
  assert.equal(result.status, 201, JSON.stringify(result.data));
});

test('notifications list/read/read-all, sessions, profile, delete guards', async () => {
  let result = await req('/api/me/notifications', { token: customer.token });
  assert.equal(result.status, 200);
  assert.ok(Array.isArray(result.data.notifications));
  assert.ok(result.data.unreadNotifications >= 1);
  const first = result.data.notifications[0];
  result = await req(`/api/me/notifications/${first.id}/read`,
    { method: 'POST', token: customer.token, body: {} });
  assert.equal(result.status, 200);
  result = await req('/api/me/notifications/read-all',
    { method: 'POST', token: customer.token, body: {} });
  assert.equal(result.status, 200);
  assert.equal(result.data.unreadNotifications, 0);

  result = await req('/api/me/sessions', { token: customer.token });
  assert.equal(result.status, 200);
  assert.ok(result.data.sessions.some((s) => s.current));
  result = await req('/api/me/sessions/revoke-others',
    { method: 'POST', token: customer.token, body: {} });
  assert.equal(result.status, 200);

  result = await req('/api/me/profile', { method: 'POST', token: customer.token,
    body: { name: 'عميل إغلاق محدث', phone: customer.user.phone, gender: 'male' } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.equal(result.data.user.name, 'عميل إغلاق محدث');

  // Delete needs the exact phrase; a wrong phrase deletes nothing.
  result = await req('/api/me/delete-account', { method: 'POST', token: other.token,
    body: { confirmation: 'احذف' } });
  assert.equal(result.status, 422);
  result = await req('/api/me', { token: other.token });
  assert.equal(result.status, 200);
});
