'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const providers = require('../src/providers');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');
const now = () => new Date().toISOString();
const TOKEN = 'shared-device-token-abcdefghijklmnopqrstuvwxyz';

function fakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8'));
  const prepare = (sql) => {
    let params = [];
    const st = {
      bind(...v) { params = v.map((x) => x === undefined ? null : x); return st; },
      async first() { return sqlite.prepare(sql).get(...params) || null; },
      async all() { return { results: sqlite.prepare(sql).all(...params) }; },
      async run() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
      _runSync() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
    };
    return st;
  };
  return { sqlite, prepare, async batch(list) {
    sqlite.exec('BEGIN IMMEDIATE');
    try { const r = list.map((s) => s._runSync()); sqlite.exec('COMMIT'); return r; }
    catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  } };
}

test('FCM payload is generic, private, and carries no sensitive ids', async () => {
  const input = { token: TOKEN, title: 'سر: عنوان العميل', body: 'رقم الهاتف والعنوان', notificationId: 'ntf_secret', orderId: 'ord_secret', data: { phone: '0100' } };
  for (const message of [providers.buildFcmHttpV1Message(input),
    (await import('../worker/src/index.js')).buildFcmHttpV1Message(input)]) {
    const text = JSON.stringify(message);
    assert.equal(message.message.notification.title, 'انجوبيا');
    assert.match(message.message.notification.body, /تحديث جديد/);
    assert.deepEqual(message.message.data, { type: 'update', category: 'account' });
    assert.equal(message.message.android.notification.visibility, 'PRIVATE');
    for (const secret of ['سر', 'الهاتف', 'ntf_secret', 'ord_secret', '0100']) assert.equal(text.includes(secret), false, secret);
  }
  const native = fs.readFileSync(path.join(root, 'public/native-notifications.js'), 'utf8');
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  assert.match(native, /visibility: 0/);
  assert.match(native, /ingobia:auth-changed/);
  assert.match(native, /lastSentAuthToken/);
  assert.match(native, /push-devices\/unregister/);
  assert.equal(native.includes('notification?.title'), false);
  assert.ok(app.indexOf('ingobiaNativeNotifications?.unregister') < app.indexOf("api('/api/auth/logout'"));
  assert.match(app, /notifyAuthChanged\(\)/);
});

test('Node: rebind cancels prior pending, ownership blocks mismatch, logout/delete clean push', async () => {
  const sent = [];
  const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true,
    env: { FCM_PROJECT_ID: 'x', FCM_SERVICE_ACCOUNT_EMAIL: 'a@b.c', FCM_SERVICE_ACCOUNT_PRIVATE_KEY: 'x' },
    providerAdapters: { push: { async send(input) { sent.push(input); return { providerMessageId: 'm1', status: 'sent' }; } } } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (p, { method = 'GET', token, body } = {}) => {
    const res = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
  const register = async (n) => {
    const r = await req('/api/auth/register', { method: 'POST', body: { role: 'customer', name: `عميل ${n}`, phone: `0100000200${n}`, email: `fcm${n}@example.com`, password: 'password123', gender: 'male' } });
    assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data;
  };
  try {
    const a = await register(1); const b = await register(2);
    const dev = await req('/api/me/push-devices', { method: 'POST', token: a.token, body: { token: TOKEN, platform: 'android' } });
    assert.equal(dev.status, 201);
    const deviceId = dev.data.device.id;
    const queue = (id, userId) => {
      server.db.prepare('INSERT INTO notifications(id,user_id,title,body,order_id,is_read,created_at) VALUES(?,?,?,?,NULL,0,?)')
        .run(`ntf_${id}`, userId, 'عنوان حساس', 'جسم حساس', now());
      server.db.prepare(`INSERT INTO notification_deliveries(id,notification_id,user_id,device_id,channel,status,attempts,created_at,updated_at)
        VALUES(?,?,?,?,'fcm','pending_provider',0,?,?)`).run(`dlv_${id}`, `ntf_${id}`, userId, deviceId, now(), now());
    };
    queue('a1', a.user.id);
    // Same physical token rebinds to B: A's pending must cancel before B owns it.
    const rebind = await req('/api/me/push-devices', { method: 'POST', token: b.token, body: { token: TOKEN, platform: 'android' } });
    assert.equal(rebind.status, 200);
    assert.equal(server.db.prepare("SELECT status FROM notification_deliveries WHERE id='dlv_a1'").get().status, 'cancelled');
    assert.equal(server.db.prepare('SELECT user_id FROM push_devices WHERE id=?').get(deviceId).user_id, b.user.id);
    // Mismatched row (A notification, B device) is never claimed/sent.
    queue('a2', a.user.id);
    let processed = await server.processNotificationDeliveries();
    assert.equal(processed.sent, 0); assert.equal(sent.length, 0);
    // B's own row sends with generic data only.
    queue('b1', b.user.id);
    processed = await server.processNotificationDeliveries();
    assert.equal(processed.sent, 1);
    assert.deepEqual(sent[0].data, { type: 'update', category: 'account' });
    assert.equal('title' in sent[0] || 'orderId' in sent[0] || 'notificationId' in sent[0], false);
    // Logout with pushToken deletes the token row and cancels B pending.
    queue('b2', b.user.id);
    const out = await req('/api/auth/logout', { method: 'POST', token: b.token, body: { pushToken: TOKEN, platform: 'android' } });
    assert.equal(out.status, 200);
    assert.equal(server.db.prepare('SELECT id FROM push_devices WHERE id=?').get(deviceId), undefined);
    assert.equal(server.db.prepare("SELECT status FROM notification_deliveries WHERE id='dlv_b2'").get().status, 'cancelled');
    // Account deletion order leaves no deliveries/devices/notifications.
    const c = await register(3);
    const cdev = await req('/api/me/push-devices', { method: 'POST', token: c.token, body: { token: 'delete-device-token-abcdefghijklmnopqrstuvwxyz', platform: 'android' } });
    server.db.prepare('INSERT INTO notifications(id,user_id,title,body,order_id,is_read,created_at) VALUES(?,?,?,?,NULL,0,?)').run('ntf_c', c.user.id, 'x', 'y', now());
    server.db.prepare(`INSERT INTO notification_deliveries(id,notification_id,user_id,device_id,channel,status,attempts,created_at,updated_at)
      VALUES('dlv_c','ntf_c',?,?,'fcm','pending_provider',0,?,?)`).run(c.user.id, cdev.data.device.id, now(), now());
    const del = await req('/api/me/delete-account', { method: 'POST', token: c.token, body: { confirmation: 'حذف حسابي' } });
    assert.equal(del.status, 200, JSON.stringify(del.data));
    for (const table of ['notification_deliveries', 'push_devices', 'notifications']) {
      assert.equal(server.db.prepare(`SELECT COUNT(*) c FROM ${table} WHERE user_id=?`).get(c.user.id).c, 0, table);
    }
  } finally { await new Promise((r) => server.close(r)); }
});

test('Worker: ownership condition and rebind cancellation', async () => {
  const worker = await import('../worker/src/index.js');
  const db = fakeD1();
  const env = { DB: db, ADMIN_EMAIL: 'owner@example.com', ADMIN_PASSWORD: 'a-strong-admin-password' };
  const call = async (p, { method = 'GET', token, body } = {}) => {
    const res = await worker.default.fetch(new Request(`https://api.example.test${p}`, {
      method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined }), env);
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
  const register = async (n) => {
    const r = await call('/api/auth/register', { method: 'POST', body: { role: 'customer', name: `عميل ${n}`, phone: `0100000300${n}`, email: `wfcm${n}@example.com`, password: 'password123', gender: 'male' } });
    assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data;
  };
  const a = await register(1); const b = await register(2);
  const dev = await call('/api/me/push-devices', { method: 'POST', token: a.token, body: { token: TOKEN, platform: 'android' } });
  assert.equal(dev.status, 201, JSON.stringify(dev.data));
  db.sqlite.prepare('INSERT INTO notifications(id,user_id,title,body,order_id,is_read,created_at) VALUES(?,?,?,?,NULL,0,?)').run('ntf_w', a.user.id, 'حساس', 'حساس', now());
  db.sqlite.prepare(`INSERT INTO notification_deliveries(id,notification_id,user_id,device_id,channel,status,attempts,created_at,updated_at)
    VALUES('dlv_w','ntf_w',?,?,'fcm','pending_provider',0,?,?)`).run(a.user.id, dev.data.device.id, now(), now());
  const rebind = await call('/api/me/push-devices', { method: 'POST', token: b.token, body: { token: TOKEN, platform: 'android' } });
  assert.equal(rebind.status, 200);
  assert.equal(db.sqlite.prepare("SELECT status FROM notification_deliveries WHERE id='dlv_w'").get().status, 'cancelled');
  const src = fs.readFileSync(path.join(root, 'worker/src/index.js'), 'utf8');
  assert.match(src, /d\.user_id=p\.user_id/);
  assert.match(src, /notification_deliveries\.user_id=p\.user_id/);
  // Unregister only own device.
  const un = await call('/api/me/push-devices/unregister', { method: 'POST', token: b.token, body: { token: TOKEN, platform: 'android' } });
  assert.deepEqual(un.data, { ok: true, unregistered: true });
  assert.equal(db.sqlite.prepare('SELECT id FROM push_devices WHERE id=?').get(dev.data.device.id), undefined);
});
