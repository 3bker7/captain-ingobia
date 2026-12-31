'use strict';

/*
 * Dead-end / promise audit (2026-12-31): real app.js in the mini-DOM
 * harness against the real local API. Confirmed gaps fixed here were
 * customer waiting with no explanation/action, captain locked delivery
 * code with no support route, fee-tier >200 discoverability/status, and
 * developer schema/system status never rendered. Support escalation and
 * the no-cart/no-nearest/no-invented-numbers promises are re-proven.
 * This is not a phone/browser proof; احمد's phone remains the closure.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createApp } = require('../src/server');
const { approveCaptainDocuments } = require('./helpers/captain-documents');
const { launchApp } = require('./helpers/e2e-harness');

const root = path.join(__dirname, '..');
const appSource = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');

let server; let base;
let admin; let customer; let fareCustomer; let captain; let support; let developer;
let waitingOrder; let lockedOrder;

async function req(pathname, { method = 'GET', token, body } = {}) {
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, data: await response.json().catch(() => ({})) };
}

async function register(role, phone, extra = {}) {
  const result = await req('/api/auth/register', {
    method: 'POST',
    body: { role, name: `${role} dead-end`, phone, password: 'password123', gender: 'male', ...extra },
  });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result.data;
}

async function boot(token) {
  const ui = launchApp({ base, token, width: 320 });
  await ui.waitFor('signed-in boot', () => (
    ui.requests.some((row) => row.path === '/api/me' && row.status === 200)
    && ui.document.querySelector('.bottom-nav')
  ));
  await ui.settle(300);
  assert.deepEqual(ui.audit('dead-ends/home'), []);
  return ui;
}

async function createPurchase(customerAccount, details) {
  const created = await req('/api/orders', {
    method: 'POST', token: customerAccount.token,
    body: {
      type: 'purchase', placeName: 'محل', pickupAddress: 'شارع أ', dropoffAddress: 'شارع ب',
      details, purchaseEstimate: 200, proposedFare: 50,
    },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  return created.data.order;
}

test.before(async () => {
  server = createApp({
    dbPath: ':memory:', allowDevAdminBootstrap: true,
    captainDocumentUploadsEnabled: true,
    env: { DELIVERY_CODE_SECRET: 'dead-end-test-secret' },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;

  admin = (await req('/api/auth/login', {
    method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' },
  })).data;
  assert.ok(admin.token);

  customer = await register('customer', '01088882001');
  fareCustomer = await register('customer', '01088882005');
  captain = await register('captain', '01088882002', { vehicleType: 'سيارة' });
  const verification = await req('/api/me/verification', {
    method: 'POST', token: captain.token,
    body: {
      phone: '01088882002', gender: 'male', vehicleType: 'taxi',
      vehiclePlate: 'أ ب ج 654', documentReference: 'DEAD-END-CAPTAIN-1',
    },
  });
  assert.equal(verification.status, 200, JSON.stringify(verification.data));
  await approveCaptainDocuments(req, captain.token, admin.token);
  const verified = await req(`/api/admin/users/${captain.user.id}/verify`, {
    method: 'POST', token: admin.token, body: {},
  });
  assert.equal(verified.status, 200, JSON.stringify(verified.data));

  const supportAccount = await register('customer', '01088882003');
  const grantSupport = await req(`/api/admin/power/users/${supportAccount.user.id}/action`, {
    method: 'POST', token: admin.token,
    body: {
      action: 'mode', roles: ['customer', 'support'], activeRole: 'support',
      reason: 'تعيين دعم لاختبار الطرق المسدودة',
      expiresAt: new Date(Date.now() + 30 * 86400000).toISOString(),
    },
  });
  assert.equal(grantSupport.status, 200, JSON.stringify(grantSupport.data));
  support = (await req('/api/auth/login', {
    method: 'POST', body: { identifier: '01088882003', password: 'password123' },
  })).data;
  assert.equal(support.user.role, 'support');

  const developerAccount = await register('customer', '01088882004');
  server.db.prepare(
    "UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role='developer' WHERE id=?",
  ).run(JSON.stringify(['customer', 'developer']), developerAccount.user.id);
  developer = (await req('/api/auth/login', {
    method: 'POST', body: { identifier: '01088882004', password: 'password123' },
  })).data;
  assert.equal(developer.user.role, 'developer');

  waitingOrder = await createPurchase(customer, 'طلب مستني عروض');

  lockedOrder = await createPurchase(customer, 'طلب كود مقفول');
  const offer = await req(`/api/orders/${lockedOrder.id}/offers`, {
    method: 'POST', token: captain.token, body: { kind: 'accept', idempotencyKey: 'dead-end-accept' },
  });
  assert.equal(offer.status, 201, JSON.stringify(offer.data));
  await req(`/api/orders/${lockedOrder.id}/accept-offer`, {
    method: 'POST', token: customer.token, body: { offerId: offer.data.offer.id },
  });
  for (const status of ['en_route_pickup', 'arrived_pickup']) {
    await req(`/api/orders/${lockedOrder.id}/transition`, {
      method: 'POST', token: captain.token, body: { status },
    });
  }
  await req(`/api/orders/${lockedOrder.id}/purchase`, {
    method: 'POST', token: captain.token, body: { actualPurchaseAmount: 200 },
  });
  await req(`/api/orders/${lockedOrder.id}/transition`, {
    method: 'POST', token: captain.token, body: { status: 'en_route_customer' },
  });
  const delivered = await req(`/api/orders/${lockedOrder.id}/transition`, {
    method: 'POST', token: captain.token, body: { status: 'delivered' },
  });
  assert.equal(delivered.status, 200, JSON.stringify(delivered.data));
  const shown = await req(`/api/orders/${lockedOrder.id}/confirm-receipt`, {
    method: 'POST', token: customer.token, body: { action: 'display' },
  });
  assert.equal(shown.status, 200, JSON.stringify(shown.data));
  const wrong = shown.data.deliveryCode === '0000' ? '0001' : '0000';
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await req(`/api/orders/${lockedOrder.id}/delivery-code-verify`, {
      method: 'POST', token: captain.token, body: { code: wrong },
    });
  }
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

test('customer with no offers sees why and can refresh or open linked support', async () => {
  const ui = await boot(customer.token);
  await ui.clickView('orders');
  await ui.waitFor('waiting explanation', () => ui.text().includes('لسه مفيش عروض على طلبك'));
  assert.match(ui.text(), /مش إن الطلب ضاع/);
  assert.match(ui.text(), /تراجع العنوان والتفاصيل والأجرة وتلغي وتعمل طلب جديد/);
  assert.ok(ui.document.querySelector('[data-action="orders-refresh"]'));
  const supportButton = [...ui.document.querySelectorAll('[data-action="support-for-order"]')]
    .find((el) => el.dataset.order === waitingOrder.id);
  assert.ok(supportButton, 'linked support action for waiting order');
  assert.deepEqual(ui.audit('dead-ends/customer-orders'), []);
  supportButton.click();
  await ui.waitFor('support composer', () => ui.document.querySelector('#support-new-body'));
  assert.equal(ui.document.querySelector('#support-new-order').value, waitingOrder.id);
  assert.match(ui.document.querySelector('#support-new-body').value, /لسه مفيش عروض/);
  assert.deepEqual(ui.audit('dead-ends/customer-support'), []);
});

test('captain locked delivery code opens linked support instead of stopping', async () => {
  const ui = await boot(captain.token);
  await ui.clickView('orders');
  await ui.waitFor('locked code', () => ui.text().includes('كود التأكيد اتقفل'));
  assert.match(ui.text(), /الطلب مش هيكمل ولا الرسوم هتتحسب قبل قرار الدعم/);
  const supportButton = [...ui.document.querySelectorAll('[data-action="support-for-order"]')]
    .find((el) => el.dataset.order === lockedOrder.id);
  assert.ok(supportButton, 'linked support action for locked code');
  assert.deepEqual(ui.audit('dead-ends/captain-orders'), []);
  supportButton.click();
  await ui.waitFor('captain support composer', () => ui.document.querySelector('#support-new-body'));
  assert.equal(ui.document.querySelector('#support-new-order').value, lockedOrder.id);
  assert.match(ui.document.querySelector('#support-new-body').value, /كود التأكيد اتقفل/);
});

test('fare above 200 is explained before submit and in captain fee list', async () => {
  const customerUi = await boot(fareCustomer.token);
  await customerUi.click('[data-action="start-purchase"]', 'start purchase');
  customerUi.setValue('#order-details', 'غرض اختبار');
  await customerUi.click('[data-action="create-next"]', 'create next 1');
  customerUi.setValue('#place-name', 'محل');
  customerUi.setValue('#pickup-address', 'شارع أ');
  customerUi.setValue('#dropoff-address', 'شارع ب');
  await customerUi.click('[data-action="create-next"]', 'create next 2');
  customerUi.setValue('#purchase-estimate', '200');
  customerUi.setValue('#proposed-fare', '201');
  await customerUi.waitFor('fare above 200 hint', () => (
    customerUi.document.querySelector('#fare-hint')?.textContent.includes('فوق 200 ج مش مفعّلة')
  ));
  assert.match(customerUi.document.querySelector('#fare-hint').textContent, /اختر 200 ج أو أقل/);

  const captainUi = await boot(captain.token);
  await captainUi.clickView('points');
  await captainUi.waitFor('captain fee tiers', () => captainUi.text().includes('أجرة 201 ج'));
  assert.match(captainUi.text(), /مش مغطاة بشريحة رسوم حاليًا/);
});

test('support escalation is reachable and recorded from the thread UI', async () => {
  const created = await req('/api/support/threads', {
    method: 'POST', token: customer.token,
    body: {
      subject: 'مشكلة محتاجة تصعيد', body: 'المشكلة محتاجة مراجعة مدير.',
      category: 'order', orderId: waitingOrder.id,
    },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const threadId = created.data.thread.id;

  const ui = await boot(support.token);
  await ui.clickView('admin');
  await ui.click('[data-action="power-section"][data-section="support"]', 'support section');
  await ui.waitFor('support thread row', () => ui.text().includes('مشكلة محتاجة تصعيد'));
  const open = [...ui.document.querySelectorAll('[data-action="open-support-thread"]')]
    .find((el) => el.dataset.id === threadId);
  assert.ok(open, 'open support thread button');
  open.click();
  await ui.waitFor('escalate form', () => ui.document.querySelector('#support-escalate-form'));
  ui.setValue('#support-escalate-reason', 'محتاج قرار مدير');
  ui.document.querySelector('#support-escalate-form button').click();
  await ui.waitFor('escalate request', () => ui.requests.some((row) => (
    row.method === 'POST' && row.path === `/api/support/threads/${threadId}/escalate` && row.status === 200
  )));
  const audit = server.db.prepare(
    "SELECT COUNT(*) AS c FROM audit_log WHERE entity='support_thread' AND entity_id=? AND action='support_escalated'",
  ).get(threadId);
  assert.equal(audit.c, 1);
  assert.deepEqual(ui.audit('dead-ends/support-thread'), []);
});

test('admin search reaches fee tiers and states the above-200 gap', async () => {
  const ui = await boot(admin.token);
  await ui.clickView('admin');
  await ui.waitFor('admin search', () => ui.document.querySelector('#admin-action-search'));
  ui.setValue('#admin-action-search', 'شرائح فوق 200');
  await ui.waitFor('fee tier action', () => ui.document.querySelector('[data-action="admin-action-open"][data-id="fee-tiers"]'));
  await ui.click('[data-action="admin-action-open"][data-id="fee-tiers"]', 'open fee tiers');
  await ui.waitFor('fee tier card', () => ui.document.querySelector('#admin-fee-tiers'));
  assert.match(ui.text(), /أجرة 201 ج مش مغطاة بشريحة رسوم/);
  assert.ok(ui.document.querySelector('#fee-tier-form'));
  assert.deepEqual(ui.audit('dead-ends/admin-fee-tiers'), []);
});

test('developer sees schema/system status and fee-tier operations', async () => {
  const ui = await boot(developer.token);
  await ui.clickView('admin');
  await ui.waitFor('system status', () => (
    ui.document.querySelector('#developer-system-status')
    && ui.text().includes('المخطط كامل للكود الحالي')
  ));
  assert.match(ui.text(), /مش قائمة ترحيلات قاعدة بيانات مطبقة/);
  assert.match(ui.text(), /سر كود التسليم/);
  assert.match(ui.text(), /مفيش تغطية معلنة فوق 200/);
  assert.ok(ui.document.querySelector('[data-action="system-status-refresh"]'));
  const operations = [...ui.document.querySelectorAll('[data-action="admin-load-lists"]')]
    .find((el) => el.textContent.includes('الرسوم والكوبونات'));
  assert.ok(operations, 'developer fee operations button');
  assert.match(operations.dataset.sections, /fee-tiers/);
  operations.click();
  await ui.waitFor('developer fee tier card', () => ui.document.querySelector('#admin-fee-tiers'));
  assert.match(ui.text(), /أجرة 201 ج مش مغطاة بشريحة رسوم/);
  assert.deepEqual(ui.audit('dead-ends/developer-overview'), []);
});

test('promise guard: no cart, nearest, live tracking or invented statistics', () => {
  assert.doesNotMatch(appSource, /سلة الشراء|أضف للسلة|منيو المطعم|أقرب كابتن|الأقرب لك|مطابقة الأقرب|أولوية مسافة/);
  assert.doesNotMatch(appSource, /تتبع مباشر|موقع الكابتن المباشر|هيوصل خلال \d+ دقيقة|(?<!مش وقت )وصول مضمون|آمن 100%|أمان مضمون|رد فوري/);
  assert.doesNotMatch(appSource, /آلاف الكباتن|98%|٩٨٪|98٪|رضا العملاء \d/);
  assert.match(appSource, /ليست مسافة الطريق أو وقت الوصول/);
  assert.match(appSource, /مش وقت وصول مضمون ولا وعد من الكابتن/);
});
