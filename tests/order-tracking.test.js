'use strict';

/*
 * Order-tracking honesty (2026-12-31): real app.js in the mini-DOM
 * harness against the real local API. Legacy awaiting_customer_approval
 * on a ride must render as the customer's decision (never the unknown
 * label or the raw English status), cancelled must show its recorded
 * reason plus a next step, and disputed must explain the freeze and
 * offer linked support. No ETA or live-location claim may appear.
 * This is not a phone/browser proof; احمد's phone remains the closure.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/server');
const { launchApp } = require('./helpers/e2e-harness');

let server; let base; let customer; let captain;
let approvalOrder; let cancelledOrder; let disputedOrder;

async function req(pathname, { method = 'GET', token, body } = {}) {
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, data: await response.json().catch(() => ({})) };
}

async function register(role, phone) {
  const result = await req('/api/auth/register', {
    method: 'POST',
    body: { role, name: `${role} tracking`, phone, password: 'password123', gender: 'male' },
  });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result.data;
}

async function createOrder(body) {
  const created = await req('/api/orders', { method: 'POST', token: customer.token, body });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  return created.data.order;
}

test.before(async () => {
  server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true, env: {} });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  customer = await register('customer', '01088883001');
  captain = await register('captain', '01088883002');

  approvalOrder = await createOrder({
    type: 'ride', pickupAddress: 'شارع أ', dropoffAddress: 'شارع ب',
    details: 'مشوار مستني قرار العميل', proposedFare: 50, passengerCount: 1,
    vehicleType: 'taxi', passengerGender: 'male', passengerRelationship: 'self',
  });
  cancelledOrder = await createOrder({
    type: 'purchase', placeName: 'محل', pickupAddress: 'شارع أ', dropoffAddress: 'شارع ب',
    details: 'طلب اتلغى بسبب واضح', purchaseEstimate: 200, proposedFare: 50,
  });
  disputedOrder = await createOrder({
    type: 'pickup_delivery', placeName: 'نقطة استلام', pickupAddress: 'شارع أ', dropoffAddress: 'شارع ب',
    details: 'شحنة عليها نزاع', proposedFare: 50,
  });

  const now = new Date().toISOString();
  // Legacy/seeded states: awaiting_customer_approval is defined and
  // customer-decidable but no current route sets it, so seed it with a
  // live pending offer exactly as a legacy row would present.
  server.db.prepare("UPDATE orders SET status='awaiting_customer_approval', updated_at=? WHERE id=?")
    .run(now, approvalOrder.id);
  server.db.prepare(`INSERT INTO offers
    (id,order_id,captain_id,kind,fare,status,idempotency_key,created_at,updated_at,expires_at)
    VALUES(?,?,?,?,?,'pending',?,?,?,?)`)
    .run('off_tracking_approval', approvalOrder.id, captain.user.id, 'negotiate', 60,
      'tracking-approval-offer', now, now, new Date(Date.now() + 10 * 60000).toISOString());
  server.db.prepare(`UPDATE orders SET status='cancelled', captain_id=?,
    cancelled_by=?, cancellation_reason='العنوان كان غلط',
    cancellation_category='wrong_details',
    cancelled_at=?, updated_at=? WHERE id=?`)
    .run(captain.user.id, customer.user.id, now, now, cancelledOrder.id);
  server.db.prepare(`UPDATE orders SET status='disputed', captain_id=?,
    pre_dispute_status='captain_selected', updated_at=? WHERE id=?`)
    .run(captain.user.id, now, disputedOrder.id);
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

test('approval, cancelled and disputed render Arabic state, reason and next step', async () => {
  const ui = launchApp({ base, token: customer.token, width: 320 });
  await ui.waitFor('signed-in boot', () => (
    ui.requests.some((row) => row.path === '/api/me' && row.status === 200)
    && ui.document.querySelector('.bottom-nav')
  ));
  await ui.settle(300);
  // Home active card: ride approval is the customer's decision, not unknown.
  assert.match(ui.text(), /مستني موافقتك/);
  assert.match(ui.text(), /قرارك مطلوب قبل ما الطلب يكمل/);
  assert.match(ui.text(), /شوف العروض وقرر/);

  await ui.clickView('orders');
  await ui.waitFor('tracking cards', () => ui.text().includes('النزاع مفتوح والطلب واقف'));
  let text = ui.text();
  assert.match(text, /محتاج قرارك · مستني موافقتك/);
  assert.match(text, /راجع العروض الظاهرة تحت واختار الكابتن المناسب أو ارفض العرض/);
  assert.match(text, /الإدارة بتراجع سبب النزاع/);
  assert.match(text, /مفيش تنفيذ أو رسوم جديدة قبل القرار/);
  assert.match(text, /الخطوة الجاية: استنى قرار الإدارة هنا/);
  assert.ok([...ui.document.querySelectorAll('[data-action="support-for-order"]')]
    .some((el) => el.dataset.order === disputedOrder.id), 'linked support for disputed order');

  await ui.click('[data-orders-filter="all"]', 'all orders tab');
  await ui.waitFor('cancelled card', () => ui.text().includes('الطلب اتلغى'));
  text = ui.text();
  assert.match(text, /اتلغى بسبب: العنوان كان غلط \(تفاصيل غلط\)/);
  assert.match(text, /الخطوة الجاية: تقدر تطلب تاني/);
  assert.ok([...ui.document.querySelectorAll('[data-action="support-for-order"]')]
    .some((el) => el.dataset.order === cancelledOrder.id), 'linked support for cancelled order');
  // No raw English status, invented ETA or live-location claim.
  assert.doesNotMatch(text, /awaiting_customer_approval|awaiting_price_approval|cancelled|disputed/);
  assert.doesNotMatch(text, /وقت الوصول المتوقع|موقع الكابتن المباشر|تتبع مباشر|هيوصل خلال \d+ دقيقة/);
  assert.doesNotMatch(text, /بنتأكد من حالة الطلب/);
  assert.deepEqual(ui.audit('order-tracking/customer-orders'), []);
});
