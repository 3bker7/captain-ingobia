'use strict';
// Notification governance: quiet hours / batching / daily cap / privacy /
// opt-out switches, without ever blocking active-order or account push.
// Instinct's nearby-order alert is rejected: no proximity/range/availability
// targeting exists in the product.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const domain = require('../src/domain');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');
let seq = 93000000;
const phone = () => `010${String(seq++).slice(-8)}`;
const TOKEN = 'governance-device-token-abcdefghijklmnopqrstuvwxyz';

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

async function setup(kind, t) {
  let req; let sqlite;
  if (kind === 'node') {
    const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(async () => { await new Promise((r) => server.close(r)); });
    const base = `http://127.0.0.1:${server.address().port}`;
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const res = await fetch(base + pathname, {
        method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: res.status, data: await res.json().catch(() => ({})) };
    };
    sqlite = server.db;
  } else {
    const worker = await import('../worker/src/index.js');
    const db = fakeD1();
    sqlite = db.sqlite;
    const env = { DB: db, ADMIN_EMAIL: 'admin@notify.test', ADMIN_PASSWORD: 'admin-password-123' };
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const res = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
        method,
        headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      }), env);
      return { status: res.status, data: await res.json().catch(() => ({})) };
    };
  }
  const register = async () => {
    const r = await req('/api/auth/register', { method: 'POST', body: {
      role: 'customer', name: 'عميل إشعارات', phone: phone(), password: 'password123', gender: 'male',
    } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  };
  return { req, sqlite, register };
}

function insertCoupon(sqlite, code) {
  const stamp = new Date().toISOString();
  sqlite.prepare(`INSERT INTO coupons(id,code,title,audience,reward_type,amount,per_user_limit,active,redemption_count,created_at,updated_at)
    VALUES(?,?,?,'both','fare_credit',5,1,1,0,?,?)`)
    .run(`cpn_${code}`, code, `كوبون ${code}`, stamp, stamp);
}

test('domain: essential never governed, marketing opt-in, quiet/batch/cap', () => {
  const quiet = new Date('2026-12-31T20:30:00.000Z'); // 22:30 Cairo
  const day = new Date('2026-12-31T10:00:00.000Z'); // 12:00 Cairo
  for (const category of ['orders', 'account']) {
    assert.equal(domain.notificationPushDecision({
      category, now: quiet, todayNonEssentialCount: 99,
      preferences: { support: false, rewards: false, marketing: false, quietHours: true },
      recentNonEssentialAt: quiet.toISOString(),
    }).action, 'send', category);
  }
  assert.deepEqual(domain.normalizeNotificationPreferences(null),
    { support: true, rewards: true, marketing: false, quietHours: true });
  assert.equal(domain.notificationPushDecision({ category: 'marketing', now: day }).reason, 'opt_out');
  assert.equal(domain.notificationPushDecision({
    category: 'support', now: quiet, preferences: { support: false },
  }).action, 'suppress');
  assert.equal(domain.notificationPushDecision({
    category: 'support', now: quiet, todayNonEssentialCount: 99,
  }).action, 'send');
  const deferred = domain.notificationPushDecision({ category: 'rewards', now: quiet });
  assert.equal(deferred.action, 'defer');
  assert.equal(deferred.deferUntil, '2027-01-01T07:00:00.000Z'); // 09:00 Cairo
  assert.equal(domain.notificationPushDecision({
    category: 'rewards', now: day, recentNonEssentialAt: '2026-12-31T09:55:00.000Z',
  }).action, 'batch');
  assert.equal(domain.notificationPushDecision({
    category: 'rewards', now: day, todayNonEssentialCount: 6,
  }).reason, 'daily_cap');
  assert.equal(domain.notificationCategory('عرض جديد على طلبك', 'ord_1'), 'orders');
  assert.equal(domain.notificationCategory('تم تفعيل الكوبون', null), 'rewards');
  assert.equal(domain.validateNotificationPreferencesInput({ orders: false }).ok, false);
  assert.equal(domain.validateNotificationPreferencesInput({ rewards: 'no' }).ok, false);
});

for (const kind of ['node', 'worker']) {
  test(`${kind}: switches, batching, cap and in-app retention`, async (t) => {
    const { req, sqlite, register } = await setup(kind, t);
    const user = await register();
    assert.deepEqual(user.user.notificationPreferences,
      { support: true, rewards: true, marketing: false, quietHours: true });

    const bad = await req('/api/me/notification-preferences', {
      method: 'PUT', token: user.token, body: { orders: false },
    });
    assert.equal(bad.status, 422);
    assert.equal(bad.data.code, 'notification_preferences_invalid');

    const device = await req('/api/me/push-devices', {
      method: 'POST', token: user.token, body: { token: TOKEN, platform: 'android' },
    });
    assert.equal(device.status, 201, JSON.stringify(device.data));

    // Rewards on, quiet off (deterministic at any wall-clock): first coupon
    // push queues, second inside 15 minutes batches; both stay in-app.
    let saved = await req('/api/me/notification-preferences', {
      method: 'PUT', token: user.token, body: { quietHours: false },
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.data));
    insertCoupon(sqlite, 'GOVONE');
    insertCoupon(sqlite, 'GOVTWO');
    for (const code of ['GOVONE', 'GOVTWO']) {
      const redeemed = await req('/api/me/coupons/redeem', {
        method: 'POST', token: user.token, body: { code, idempotencyKey: `gov-${kind}-${code}` },
      });
      assert.equal(redeemed.status, 200, JSON.stringify(redeemed.data));
    }
    let rows = sqlite.prepare(`SELECT n.category, d.status, d.last_error FROM notifications n
      JOIN notification_deliveries d ON d.notification_id=n.id
      WHERE n.user_id=? ORDER BY n.created_at, n.id`).all(user.user.id);
    assert.equal(rows.length, 2);
    assert.ok(rows.every((row) => row.category === 'rewards'));
    assert.deepEqual(rows.map((row) => row.status).sort(),
      ['batched', 'skipped_provider_not_configured']);
    assert.equal(rows.find((row) => row.status === 'batched').last_error, 'batch_window');

    // Opt-out suppresses push only; the in-app notification still lands.
    saved = await req('/api/me/notification-preferences', {
      method: 'PUT', token: user.token, body: { rewards: false },
    });
    assert.equal(saved.data.notificationPreferences.rewards, false);
    insertCoupon(sqlite, 'GOVTHREE');
    const third = await req('/api/me/coupons/redeem', {
      method: 'POST', token: user.token, body: { code: 'GOVTHREE', idempotencyKey: `gov-${kind}-three` },
    });
    assert.equal(third.status, 200, JSON.stringify(third.data));
    rows = sqlite.prepare(`SELECT d.status, d.last_error FROM notifications n
      JOIN notification_deliveries d ON d.notification_id=n.id
      WHERE n.user_id=? ORDER BY n.created_at DESC, n.id DESC`).all(user.user.id);
    assert.equal(rows.length, 3);
    assert.equal(rows[0].status, 'suppressed');
    assert.equal(rows[0].last_error, 'opt_out');

    // Daily cap: seed today's non-essential pushes to the cap, rewards back
    // on, next reward is suppressed as daily_cap (in-app still kept).
    const other = await register();
    await req('/api/me/push-devices', {
      method: 'POST', token: other.token,
      body: { token: 'governance-other-token-abcdefghijklmnopqrstuvwxyz', platform: 'android' },
    });
    await req('/api/me/notification-preferences', {
      method: 'PUT', token: other.token, body: { quietHours: false, rewards: true },
    });
    const stamp = new Date().toISOString();
    const deviceId = sqlite.prepare('SELECT id FROM push_devices WHERE user_id=?').get(other.user.id).id;
    for (let i = 0; i < domain.NOTIFICATION_DAILY_NONESSENTIAL_CAP; i += 1) {
      sqlite.prepare(`INSERT INTO notifications(id,user_id,title,body,order_id,category,is_read,created_at)
        VALUES(?,?,?, ?,NULL,'rewards',0,?)`).run(`ntf_cap_${kind}_${i}`, other.user.id, 'مكافأة', 'x', stamp);
      sqlite.prepare(`INSERT INTO notification_deliveries(id,notification_id,user_id,device_id,channel,status,attempts,created_at,updated_at)
        VALUES(?,?,?,?,'fcm','sent',1,?,?)`)
        .run(`dlv_cap_${kind}_${i}`, `ntf_cap_${kind}_${i}`, other.user.id, deviceId, stamp, stamp);
    }
    insertCoupon(sqlite, kind === 'node' ? 'GOVCAPN' : 'GOVCAPW');
    const capped = await req('/api/me/coupons/redeem', {
      method: 'POST', token: other.token,
      body: { code: kind === 'node' ? 'GOVCAPN' : 'GOVCAPW', idempotencyKey: `gov-${kind}-cap` },
    });
    assert.equal(capped.status, 200, JSON.stringify(capped.data));
    const capRow = sqlite.prepare(`SELECT d.status, d.last_error FROM notifications n
      JOIN notification_deliveries d ON d.notification_id=n.id
      WHERE n.user_id=? AND n.title LIKE '%كوبون%' ORDER BY n.created_at DESC LIMIT 1`).get(other.user.id);
    assert.equal(capRow.status, 'suppressed');
    assert.equal(capRow.last_error, 'daily_cap');
  });
}

test('privacy + nearby-order rejection guards', () => {
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  const server = fs.readFileSync(path.join(root, 'src/server.js'), 'utf8');
  const worker = fs.readFileSync(path.join(root, 'worker/src/index.js'), 'utf8');
  const providers = fs.readFileSync(path.join(root, 'src/providers.js'), 'utf8');
  // Switches are real server-backed controls; essential copy is explicit.
  assert.match(app, /notification-preferences-form/);
  assert.match(app, /إشعارات الطلبات والحساب المهمة بتوصل دائمًا/);
  assert.match(app, /تنبيه الموبايل عام بس عشان الخصوصية/);
  // Generic lock-screen payload stays generic in both runtimes.
  for (const source of [providers, worker]) {
    assert.match(source, /عندك تحديث جديد\. افتح انجوبيا للتفاصيل\./);
    assert.match(source, /visibility: 'PRIVATE'|"visibility":\s*"PRIVATE"|visibility:'PRIVATE'/);
  }
  // No nearby-order alerting/targeting copy or logic ships.
  for (const source of [app, server, worker]) {
    for (const banned of ['طلب قريب منك', 'الطلبات القريبة منك', 'وسّع نطاقي', 'وسع نطاقي']) {
      assert.equal(source.includes(banned), false, banned);
    }
  }
});
