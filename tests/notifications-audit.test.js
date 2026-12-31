'use strict';
// Notifications audit 2026-12-31: per-order/support coalescing + cap,
// send-time preferences, deferred-burst batching, bounded retry (incl.
// crash-after-claim and manual re-queue), generic collapse keys, distinct
// daily counting across devices, Worker completion outbox parity.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const domain = require('../src/domain');
const providers = require('../src/providers');
const { createApp } = require('../src/server');
const { approveCaptainDocuments } = require('./helpers/captain-documents');
const root = path.join(__dirname, '..');
let seq = 94000000;
const phone = () => `010${String(seq++).slice(-8)}`;
const TOKEN = 'audit-device-token-abcdefghijklmnopqrstuvwxyz';

function fakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8'));
  const prepare = (sql) => {
    let params = [];
    const statement = {
      bind(...values) { params = values.map((v) => (v === undefined ? null : v)); return statement; },
      async first() { return sqlite.prepare(sql).get(...params) || null; },
      async all() { return { results: sqlite.prepare(sql).all(...params) }; },
      async run() {
        const r = sqlite.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(r.changes || 0) } };
      },
      _runSync() {
        const r = sqlite.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(r.changes || 0) } };
      },
    };
    return statement;
  };
  return { sqlite, prepare, async batch(list) {
    sqlite.exec('BEGIN IMMEDIATE');
    try { const r = list.map((s) => s._runSync()); sqlite.exec('COMMIT'); return r; }
    catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  } };
}

test('decision parity: order coalesce/cap, critical bypass, support coalesce', async () => {
  const worker = await import('../worker/src/index.js');
  const now = new Date('2026-12-31T10:00:00.000Z');
  const cases = [
    [{ category: 'orders', title: 'عرض جديد على طلبك', now,
      recentOrderPushAt: '2026-12-31T09:59:30.000Z', orderPushCount: 1 }, 'batch', 'order_coalesce'],
    [{ category: 'orders', title: 'عرض جديد على طلبك', now,
      recentOrderPushAt: '2026-12-31T09:58:00.000Z', orderPushCount: 1 }, 'send', 'essential'],
    [{ category: 'orders', title: 'عرض جديد على طلبك', now,
      orderPushCount: domain.NOTIFICATION_ORDER_PUSH_CAP }, 'suppress', 'order_cap'],
    [{ category: 'orders', title: 'اكتمل الطلب', now,
      recentOrderPushAt: '2026-12-31T09:59:59.000Z', orderPushCount: 99 }, 'send', 'essential_critical'],
    [{ category: 'orders', title: 'الكابتن وصل', now,
      recentOrderPushAt: '2026-12-31T09:59:59.000Z', orderPushCount: 99 }, 'send', 'essential_critical'],
    [{ category: 'support', preferences: {}, now,
      recentSupportPushAt: '2026-12-31T09:59:30.000Z' }, 'batch', 'support_coalesce'],
    [{ category: 'support', preferences: { support: false }, now }, 'suppress', 'opt_out'],
    [{ category: 'account', now }, 'send', 'essential'],
  ];
  for (const [input, action, reason] of cases) {
    for (const decide of [domain.notificationPushDecision, worker.notificationPushDecision]) {
      const decision = decide(input);
      assert.equal(decision.action, action, JSON.stringify(input));
      assert.equal(decision.reason, reason, JSON.stringify(input));
    }
  }
  assert.deepEqual(domain.NOTIFICATION_CRITICAL_ORDER_TITLES,
    worker.NOTIFICATION_CRITICAL_ORDER_TITLES);
});

test('FCM collapse/tag is category-only and carries no PII (Node + Worker)', async () => {
  const worker = await import('../worker/src/index.js');
  const input = { token: TOKEN, category: 'orders', title: 'سر العميل 0100',
    body: 'العنوان بالتفصيل', notificationId: 'ntf_secret', orderId: 'ord_secret' };
  for (const build of [providers.buildFcmHttpV1Message, worker.buildFcmHttpV1Message]) {
    const message = build(input).message;
    assert.equal(message.android.collapse_key, 'ingobia-orders');
    assert.equal(message.android.notification.tag, 'ingobia-orders');
    assert.equal(message.apns.headers['apns-collapse-id'], 'ingobia-orders');
    assert.equal(message.android.notification.visibility, 'PRIVATE');
    assert.deepEqual(message.data, { type: 'update', category: 'orders' });
    const text = JSON.stringify(message);
    for (const secret of ['سر', '0100', 'العنوان', 'ntf_secret', 'ord_secret']) {
      assert.equal(text.includes(secret), false, secret);
    }
    // Unknown/hostile category falls back to a fixed opaque key.
    assert.equal(build({ token: TOKEN, category: 'x"; DROP' }).message.android.collapse_key,
      'ingobia-account');
  }
});

async function setupNode(t, sent) {
  const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true,
    env: { FCM_PROJECT_ID: 'x', FCM_SERVICE_ACCOUNT_EMAIL: 'a@b.c',
      FCM_SERVICE_ACCOUNT_PRIVATE_KEY: 'x' },
    providerAdapters: { push: { async send(input) {
      sent.push(input); return { providerMessageId: `m${sent.length}`, status: 'sent' };
    } } } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(async () => { await new Promise((r) => server.close(r)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const res = await fetch(base + pathname, { method,
      headers: { 'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
  const register = async () => {
    const r = await req('/api/auth/register', { method: 'POST', body: {
      role: 'customer', name: 'عميل إشعارات', phone: phone(),
      password: 'password123', gender: 'male' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  };
  const admin = (await req('/api/auth/login', { method: 'POST',
    body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } })).data;
  return { server, req, register, admin };
}

function queue(sqlite, { id, userId, deviceId, category, title = 'عنوان', attempts = 0,
  status = 'pending_provider', updatedAt = new Date().toISOString() }) {
  sqlite.prepare(`INSERT INTO notifications(id,user_id,title,body,order_id,category,is_read,created_at)
    VALUES(?,?,?,?,NULL,?,0,?)`).run(`ntf_${id}`, userId, title, 'جسم', category, updatedAt);
  sqlite.prepare(`INSERT INTO notification_deliveries
    (id,notification_id,user_id,device_id,channel,status,attempts,created_at,updated_at)
    VALUES(?,?,?,?,'fcm',?,?,?,?)`)
    .run(`dlv_${id}`, `ntf_${id}`, userId, deviceId, status, attempts, updatedAt, updatedAt);
}

test('Node processor: opt-out after queue, deferred burst, exhausted claim, manual cap', async (t) => {
  const sent = [];
  const { server, req, register, admin } = await setupNode(t, sent);
  const sqlite = server.db;
  const user = await register();
  const device = await req('/api/me/push-devices', { method: 'POST', token: user.token,
    body: { token: TOKEN, platform: 'android' } });
  const deviceId = device.data.device.id;
  await req('/api/me/notification-preferences', { method: 'PUT', token: user.token,
    body: { quietHours: false, rewards: true, support: true } });

  // Queued while enabled, opted out before the sender ran: no device push,
  // no attempt burned, in-app row retained.
  queue(sqlite, { id: 'optout', userId: user.user.id, deviceId, category: 'rewards' });
  await req('/api/me/notification-preferences', { method: 'PUT', token: user.token,
    body: { rewards: false } });
  let processed = await server.processNotificationDeliveries();
  assert.equal(processed.sent, 0);
  let row = sqlite.prepare("SELECT status,last_error,attempts FROM notification_deliveries WHERE id='dlv_optout'").get();
  assert.deepEqual({ ...row }, { status: 'suppressed', last_error: 'opt_out', attempts: 0 });
  assert.ok(sqlite.prepare("SELECT id FROM notifications WHERE id='ntf_optout'").get());

  // Deferred queue becoming due together: first sends, second batches.
  await req('/api/me/notification-preferences', { method: 'PUT', token: user.token,
    body: { rewards: true } });
  queue(sqlite, { id: 'burst1', userId: user.user.id, deviceId, category: 'rewards' });
  queue(sqlite, { id: 'burst2', userId: user.user.id, deviceId, category: 'marketing' });
  // Marketing is opt-in; enable it so batching (not opt-out) is what stops #2.
  await req('/api/me/notification-preferences', { method: 'PUT', token: user.token,
    body: { marketing: true } });
  processed = await server.processNotificationDeliveries();
  assert.equal(processed.sent, 1, JSON.stringify(processed));
  const burst = sqlite.prepare(`SELECT status,last_error FROM notification_deliveries
    WHERE id IN ('dlv_burst1','dlv_burst2') ORDER BY id`).all();
  assert.deepEqual(burst.map((r) => r.status), ['sent', 'batched']);
  assert.equal(burst[1].last_error, 'batch_window');
  assert.equal(sent[0].category, 'rewards');
  assert.deepEqual(sent[0].data, { type: 'update', category: 'rewards' });

  // Crash after claiming the final attempt: lease expiry must not send #6.
  queue(sqlite, { id: 'exhausted', userId: user.user.id, deviceId,
    category: 'account', attempts: 5 });
  processed = await server.processNotificationDeliveries();
  assert.equal(processed.sent, 0);
  assert.equal(processed.failed, 1);
  row = sqlite.prepare("SELECT status,last_error,attempts FROM notification_deliveries WHERE id='dlv_exhausted'").get();
  assert.deepEqual({ ...row }, { status: 'failed', last_error: 'attempts_exhausted', attempts: 5 });

  // Manual re-queue is capped at three audited retries per delivery.
  for (let i = 1; i <= 3; i += 1) {
    const retry = await req('/api/admin/power/notification-deliveries/dlv_exhausted/retry',
      { method: 'POST', token: admin.token, body: { reason: 'المزود رجع' } });
    assert.equal(retry.status, 200, JSON.stringify(retry.data));
    sqlite.prepare(`UPDATE notification_deliveries
      SET status='failed', attempts=5, next_attempt_at=NULL WHERE id='dlv_exhausted'`).run();
  }
  const fourth = await req('/api/admin/power/notification-deliveries/dlv_exhausted/retry',
    { method: 'POST', token: admin.token, body: { reason: 'المزود رجع' } });
  assert.equal(fourth.status, 409, JSON.stringify(fourth.data));
  assert.equal(fourth.data.code, 'notification_delivery_retry_limit');
});

test('Node daily cap counts distinct notifications, not device rows', async (t) => {
  const sent = [];
  const { server, req, register } = await setupNode(t, sent);
  const sqlite = server.db;
  const user = await register();
  await req('/api/me/notification-preferences', { method: 'PUT', token: user.token,
    body: { quietHours: false, rewards: true } });
  const deviceIds = [];
  for (let i = 0; i < 5; i += 1) {
    const device = await req('/api/me/push-devices', { method: 'POST', token: user.token,
      body: { token: `audit-multi-device-token-${i}-abcdefghijklmnopqrstuvwxyz`, platform: 'android' } });
    assert.equal(device.status, 201, JSON.stringify(device.data));
    deviceIds.push(device.data.device.id);
  }
  // Two distinct rewards today x five devices = ten delivery rows. The next
  // reward is distinct #3 of 6 and must not be daily-capped.
  const stamp = new Date(Date.now() - 20 * 60000).toISOString();
  for (let n = 0; n < 2; n += 1) {
    sqlite.prepare(`INSERT INTO notifications(id,user_id,title,body,order_id,category,is_read,created_at)
      VALUES(?,?,?,?,NULL,'rewards',0,?)`)
      .run(`ntf_multi_${n}`, user.user.id, 'مكافأة', 'x', stamp);
    for (let d = 0; d < 5; d += 1) {
      sqlite.prepare(`INSERT INTO notification_deliveries
        (id,notification_id,user_id,device_id,channel,status,attempts,created_at,updated_at)
        VALUES(?,?,?,?,'fcm','sent',1,?,?)`)
        .run(`dlv_multi_${n}_${d}`, `ntf_multi_${n}`, user.user.id, deviceIds[d], stamp, stamp);
    }
  }
  const couponStamp = new Date().toISOString();
  sqlite.prepare(`INSERT INTO coupons(id,code,title,audience,reward_type,amount,per_user_limit,active,redemption_count,created_at,updated_at)
    VALUES('cpn_AUDITMULTI','AUDITMULTI','كوبون تدقيق','both','fare_credit',5,1,1,0,?,?)`)
    .run(couponStamp, couponStamp);
  const redeemed = await req('/api/me/coupons/redeem', { method: 'POST', token: user.token,
    body: { code: 'AUDITMULTI', idempotencyKey: 'audit-multi-1' } });
  assert.equal(redeemed.status, 200, JSON.stringify(redeemed.data));
  const rows = sqlite.prepare(`SELECT d.status, d.last_error FROM notifications n
    JOIN notification_deliveries d ON d.notification_id=n.id
    WHERE n.user_id=? AND n.title LIKE '%كوبون%'`).all(user.user.id);
  assert.equal(rows.length, 5);
  assert.ok(rows.every((row) => row.status === 'pending_provider' && row.last_error === null),
    JSON.stringify(rows));
});

test('Worker completion queues generic push for both parties (Node parity)', async () => {
  const worker = await import('../worker/src/index.js');
  const db = fakeD1();
  const env = { DB: db, ADMIN_EMAIL: 'admin@notify-audit.test',
    ADMIN_PASSWORD: 'admin-password-123', CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1',
    DELIVERY_CODE_SECRET: 'worker-audit-delivery-secret',
    FCM_PROJECT_ID: 'x', FCM_SERVICE_ACCOUNT_EMAIL: 'a@b.c',
    FCM_SERVICE_ACCOUNT_PRIVATE_KEY: 'x' };
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const res = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method, headers: { 'Content-Type': 'application/json',
        Origin: 'https://ingobia.pages.dev',
        ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined }), env);
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
  const admin = (await req('/api/auth/login', { method: 'POST',
    body: { identifier: 'admin@notify-audit.test', password: 'admin-password-123' } })).data;
  const register = async (role, extra = {}) => {
    const r = await req('/api/auth/register', { method: 'POST', body: {
      role, name: role, phone: phone(), password: 'password123', gender: 'male', ...extra } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  };
  const customer = await register('customer');
  const captain = await register('captain', { vehicleType: 'taxi' });
  await approveCaptainDocuments(req, captain.token, admin.token);
  await req(`/api/admin/users/${captain.user.id}/verify`, { method: 'POST', token: admin.token, body: { reason: 'المزود رجع' } });
  for (const [who, token] of [[customer, 'audit-customer-token-abcdefghijklmnopqrstuvwxyz'],
    [captain, 'audit-captain-token-abcdefghijklmnopqrstuvwxyz']]) {
    const device = await req('/api/me/push-devices', { method: 'POST', token: who.token,
      body: { token, platform: 'android' } });
    assert.equal(device.status, 201, JSON.stringify(device.data));
  }
  const created = await req('/api/orders', { method: 'POST', token: customer.token, body: {
    type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب',
    details: 'غرض', purchaseEstimate: 200, proposedFare: 50 } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const order = created.data.order;
  const offer = await req(`/api/orders/${order.id}/offers`, { method: 'POST',
    token: captain.token, body: { kind: 'accept', idempotencyKey: 'audit-complete-accept' } });
  assert.equal(offer.status, 201, JSON.stringify(offer.data));
  await req(`/api/orders/${order.id}/accept-offer`, { method: 'POST',
    token: customer.token, body: { offerId: offer.data.offer.id } });
  for (const status of ['en_route_pickup', 'arrived_pickup']) {
    await req(`/api/orders/${order.id}/transition`, { method: 'POST',
      token: captain.token, body: { status } });
  }
  await req(`/api/orders/${order.id}/purchase`, { method: 'POST', token: captain.token,
    body: { actualPurchaseAmount: 200 } });
  await req(`/api/orders/${order.id}/transition`, { method: 'POST', token: captain.token,
    body: { status: 'en_route_customer' } });
  const delivered = await req(`/api/orders/${order.id}/transition`, { method: 'POST',
    token: captain.token, body: { status: 'delivered' } });
  assert.equal(delivered.status, 200, JSON.stringify(delivered.data));
  const shown = await req(`/api/orders/${order.id}/confirm-receipt`, { method: 'POST',
    token: customer.token, body: { action: 'display' } });
  assert.match(shown.data.deliveryCode, /^\d{4}$/);
  const completed = await req(`/api/orders/${order.id}/delivery-code-verify`,
    { method: 'POST', token: captain.token, body: { code: shown.data.deliveryCode } });
  assert.equal(completed.status, 200, JSON.stringify(completed.data));
  assert.equal(completed.data.order.status, 'completed');
  const rows = db.sqlite.prepare(`SELECT n.user_id, d.status FROM notifications n
    JOIN notification_deliveries d ON d.notification_id=n.id
    WHERE n.order_id=? AND n.title='اكتمل الطلب' ORDER BY n.user_id`).all(order.id);
  assert.equal(rows.length, 2, JSON.stringify(rows));
  assert.deepEqual(rows.map((row) => row.user_id).sort(),
    [captain.user.id, customer.user.id].sort());
  assert.ok(rows.every((row) => row.status === 'pending_provider'));
  // Duplicate verify must not queue a second pair.
  const duplicate = await req(`/api/orders/${order.id}/delivery-code-verify`,
    { method: 'POST', token: captain.token, body: { code: shown.data.deliveryCode } });
  assert.equal(duplicate.data.duplicatePrevented, true);
  assert.equal(db.sqlite.prepare(`SELECT COUNT(*) c FROM notifications n
    JOIN notification_deliveries d ON d.notification_id=n.id
    WHERE n.order_id=? AND n.title='اكتمل الطلب'`).get(order.id).c, 2);
});
