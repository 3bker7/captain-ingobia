'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp, operationalLog, sanitizeOperationalPath, sanitizeOperationalCode } = require('../src/server');
const root = path.join(__dirname, '..');
const now = () => new Date().toISOString();
let seq = 77000000;
const phone = () => `010${String(seq++).slice(-8)}`;

function captureConsole(fn) {
  const lines = [];
  const original = { log: console.log, warn: console.warn, error: console.error };
  for (const level of Object.keys(original)) console[level] = (...args) => lines.push(args.join(' '));
  return Promise.resolve().then(fn).finally(() => Object.assign(console, original)).then(() => lines);
}
function fakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8'));
  const prepare = (sql) => {
    let params = [];
    const st = {
      bind(...v) { params = v.map((x) => (x === undefined ? null : x)); return st; },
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
async function setup(kind, t, options = {}) {
  let req; let admin; let sqlite; let server = null; let worker = null; let env = null;
  if (kind === 'node') {
    server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true, ...options });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(() => new Promise((r) => server.close(r)));
    const base = `http://127.0.0.1:${server.address().port}`;
    req = async (pathname, { method = 'GET', token, body, headers = {} } = {}) => {
      const response = await fetch(`${base}${pathname}`, { method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined });
      return { status: response.status, data: await response.json().catch(() => ({})) };
    };
    admin = (await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } })).data;
    sqlite = server.db;
  } else {
    worker = await import('../worker/src/index.js');
    const db = fakeD1(); sqlite = db.sqlite;
    env = { DB: db, ADMIN_EMAIL: 'admin@monitor.test', ADMIN_PASSWORD: 'admin-password-123' };
    req = async (pathname, { method = 'GET', token, body, headers = {} } = {}) => {
      const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
        method, headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
          ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined }), env);
      return { status: response.status, data: await response.json().catch(() => ({})) };
    };
    admin = (await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@monitor.test', password: 'admin-password-123' } })).data;
  }
  const register = async () => {
    const p = phone();
    const r = await req('/api/auth/register', { method: 'POST',
      body: { role: 'customer', name: 'مستخدم مراقبة', phone: p, password: 'password123', gender: 'male' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return { ...r.data, phone: p };
  };
  return { req, admin, sqlite, register, server, worker, env };
}
const alertCount = (sqlite, userId) => sqlite.prepare(
  "SELECT COUNT(*) c FROM notifications WHERE user_id=? AND title='تنبيه تشغيل داخلي'").get(userId).c;

test('operational log whitelist sanitizes path/code and drops PII fields (Node+Worker)', async () => {
  const worker = await import('../worker/src/index.js');
  for (const [sanitizePath, sanitizeCode, log] of [
    [sanitizeOperationalPath, sanitizeOperationalCode, operationalLog],
    [worker.sanitizeOperationalPath, worker.sanitizeOperationalCode, worker.operationalLog],
  ]) {
    assert.equal(sanitizePath('/api/orders/ord_12345678-secret?email=a@b.com&token=xyz'), '/api/orders/:id');
    assert.equal(sanitizePath('/api/admin/power/notification-deliveries/dlv_abc/retry'),
      '/api/admin/power/notification-deliveries/:id/retry');
    assert.equal(sanitizeCode('fcm_send_failed'), 'fcm_send_failed');
    assert.equal(sanitizeCode('secret token with spaces a@b.com'), 'internal_error');
    const lines = await captureConsole(() => log('error', 'http_request_completed', {
      requestId: 'req-12345678', method: 'POST', path: '/api/users/usr_secret/action?phone=0100',
      status: 500, durationMs: 12.6, code: 'internal_error',
      error: 'boom a@b.com 01001234567 Bearer secret', email: 'a@b.com', token: 'secret',
    }));
    assert.equal(lines.length, 1);
    const entry = JSON.parse(lines[0]);
    assert.deepEqual(Object.keys(entry).sort(),
      ['at', 'code', 'durationMs', 'event', 'level', 'method', 'path', 'requestId', 'status']);
    assert.equal(entry.path, '/api/users/:id/action');
    for (const secret of ['a@b.com', '01001234567', 'usr_secret', 'Bearer']) assert.equal(lines[0].includes(secret), false, secret);
  }
  for (const file of ['src/server.js', 'worker/src/index.js']) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    assert.equal(/console\.(error|warn|log)\(JSON\.stringify\(\{[^}]*error: (error|e)\??\.message/.test(source), false, file);
    assert.match(source, /notifications\.manage/, file);
  }
  const workerSource = fs.readFileSync(path.join(root, 'worker/src/index.js'), 'utf8');
  assert.match(workerSource, /Promise\.allSettled\(tasks\.map/);
  assert.match(workerSource, /if \(failed\) throw failed\.reason/);
});

for (const kind of ['node', 'worker']) {
  test(`${kind}: request logs are sanitized and scheduled failure alerts once + rethrows`, async (t) => {
    const s = await setup(kind, t);
    const lines = await captureConsole(async () => {
      const ok = await s.req('/api/config?email=secret@example.com&token=abc123');
      assert.equal(ok.status, 200);
      const denied = await s.req('/api/me?phone=01001234567');
      assert.equal(denied.status, 401);
    });
    const entries = lines.map((line) => { try { return JSON.parse(line); } catch { return null; } })
      .filter((entry) => entry?.event === 'http_request_completed');
    assert.ok(entries.some((e) => e.level === 'info' && e.status === 200 && e.path === '/api/config'));
    assert.ok(entries.some((e) => e.level === 'warn' && e.status === 401 && e.path === '/api/me'));
    for (const secret of ['secret@example.com', 'abc123', '01001234567']) {
      assert.equal(lines.join('\n').includes(secret), false, secret);
    }
    const boom = Object.assign(new Error('db exploded for secret@example.com'), { code: 'db_down' });
    const runTask = kind === 'node'
      ? () => s.server.runOperationalTask('monitor_probe', async () => { throw boom; })
      : () => s.worker.runOperationalTask(s.env, 'monitor_probe', async () => { throw boom; });
    const taskLines = await captureConsole(async () => {
      await assert.rejects(runTask, (error) => error === boom);
      await assert.rejects(runTask, (error) => error === boom);
    });
    assert.equal(taskLines.join('\n').includes('secret@example.com'), false);
    assert.ok(taskLines.some((line) => line.includes('scheduled_task_failed') && line.includes('db_down')));
    assert.equal(alertCount(s.sqlite, s.admin.user.id), 1, 'hourly dedupe: one internal alert');
    const alert = s.sqlite.prepare("SELECT body FROM notifications WHERE user_id=? AND title='تنبيه تشغيل داخلي'")
      .get(s.admin.user.id);
    assert.equal(alert.body.includes('secret'), false);
    assert.equal(s.sqlite.prepare("SELECT COUNT(*) c FROM audit_log WHERE entity='operational_task' AND action='operational_alert'").get().c, 1);
    if (kind === 'worker') {
      let waited = null;
      const scheduled = s.worker.default.scheduled({}, s.env, { waitUntil: (p) => { waited = p; } });
      await scheduled; await waited;
    }
  });

  test(`${kind}: FCM failed alerts admin; retry needs capability, never re-queues sent`, async (t) => {
    let failSend = true; let sendCount = 0;
    const options = kind === 'node' ? {
      env: { FCM_PROJECT_ID: 'x', FCM_SERVICE_ACCOUNT_EMAIL: 'a@b.c', FCM_SERVICE_ACCOUNT_PRIVATE_KEY: 'x' },
      providerAdapters: { push: { async send() {
        sendCount += 1;
        if (failSend) throw Object.assign(new Error('provider down secret@example.com'), { code: 'UNAVAILABLE', retryable: false });
        return { providerMessageId: 'msg-1', status: 'sent' };
      } } },
    } : {};
    const s = await setup(kind, t, options);
    const customer = await s.register();
    const device = await s.req('/api/me/push-devices', { method: 'POST', token: customer.token,
      body: { token: 'monitor-device-token-abcdefghijklmnopqrstuvwxyz', platform: 'android' } });
    assert.equal(device.status, 201, JSON.stringify(device.data));
    const queue = (id, status, attempts = 5, title = 'تحديث طلب', userId = customer.user.id, deviceId = device.data.device.id) => {
      s.sqlite.prepare('INSERT INTO notifications(id,user_id,title,body,order_id,is_read,created_at) VALUES(?,?,?,?,NULL,0,?)')
        .run(`ntf_${id}`, userId, title, 'جسم', now());
      s.sqlite.prepare(`INSERT INTO notification_deliveries(id,notification_id,user_id,device_id,channel,status,attempts,last_error,created_at,updated_at)
        VALUES(?,?,?,?,'fcm',?,?,?, ?,?)`).run(`dlv_${id}`, `ntf_${id}`, userId, deviceId, status, attempts,
        status === 'failed' ? 'UNAVAILABLE' : null, now(), now());
    };
    if (kind === 'node') {
      queue('fail1', 'pending_provider', 4);
      const processed = await captureConsole(() => s.server.processNotificationDeliveries());
      assert.equal(s.sqlite.prepare("SELECT status FROM notification_deliveries WHERE id='dlv_fail1'").get().status, 'failed');
      assert.equal(processed.join('\n').includes('secret@example.com'), false);
      assert.equal(alertCount(s.sqlite, s.admin.user.id), 1);
      await captureConsole(() => s.server.processNotificationDeliveries());
      assert.equal(alertCount(s.sqlite, s.admin.user.id), 1, 'no repeat alert for same failed cycle');
      // An operational alert's own failed delivery must not alert in a loop.
      const adminDevice = await s.req('/api/me/push-devices', { method: 'POST', token: s.admin.token,
        body: { token: 'admin-device-token-abcdefghijklmnopqrstuvwxyz', platform: 'android' } });
      queue('alertfail', 'pending_provider', 4, 'تنبيه تشغيل داخلي', s.admin.user.id, adminDevice.data.device.id);
      const alertsBefore = alertCount(s.sqlite, s.admin.user.id);
      await captureConsole(() => s.server.processNotificationDeliveries());
      assert.equal(s.sqlite.prepare("SELECT status FROM notification_deliveries WHERE id='dlv_alertfail'").get().status, 'failed');
      assert.equal(alertCount(s.sqlite, s.admin.user.id), alertsBefore, 'alert delivery failure creates no new alert');
      assert.equal(s.sqlite.prepare("SELECT COUNT(*) c FROM audit_log WHERE action='fcm_failed_alert'").get().c, 1);
    } else {
      queue('fail1', 'failed');
    }
    queue('sent1', 'sent', 1);
    // Support has notifications.send by default but not notifications.manage.
    const staff = await s.register();
    const mode = await s.req(`/api/admin/power/users/${staff.user.id}/action`, { method: 'POST', token: s.admin.token,
      body: { action: 'mode', roles: ['customer', 'support'], activeRole: 'support', reason: 'تعيين دعم',
        expiresAt: new Date(Date.now() + 30 * 86400000).toISOString() } });
    assert.equal(mode.status, 200, JSON.stringify(mode.data));
    const support = (await s.req('/api/auth/login', { method: 'POST', body: { identifier: staff.phone, password: 'password123' } })).data;
    assert.equal(support.user.role, 'support');
    const denied = await s.req('/api/admin/power/notification-deliveries/dlv_fail1/retry',
      { method: 'POST', token: support.token, body: { reason: 'محاولة دعم' } });
    assert.equal(denied.status, 403, JSON.stringify(denied.data));
    const noReason = await s.req('/api/admin/power/notification-deliveries/dlv_fail1/retry',
      { method: 'POST', token: s.admin.token, body: {} });
    assert.equal(noReason.status, 422);
    const sentRetry = await s.req('/api/admin/power/notification-deliveries/dlv_sent1/retry',
      { method: 'POST', token: s.admin.token, body: { reason: 'اختبار عدم التكرار' } });
    assert.equal(sentRetry.status, 409);
    assert.equal(sentRetry.data.code, 'notification_delivery_already_sent');
    assert.equal(s.sqlite.prepare("SELECT status FROM notification_deliveries WHERE id='dlv_sent1'").get().status, 'sent');
    const [first, second] = await Promise.all([
      s.req('/api/admin/power/notification-deliveries/dlv_fail1/retry',
        { method: 'POST', token: s.admin.token, body: { reason: 'المزود رجع' } }),
      s.req('/api/admin/power/notification-deliveries/dlv_fail1/retry',
        { method: 'POST', token: s.admin.token, body: { reason: 'المزود رجع' } }),
    ]);
    assert.deepEqual([first.status, second.status].sort(), [200, 409], JSON.stringify([first.data, second.data]));
    const row = s.sqlite.prepare("SELECT status,attempts FROM notification_deliveries WHERE id='dlv_fail1'").get();
    assert.equal(row.status, 'pending_provider'); assert.equal(row.attempts, 0);
    assert.equal(s.sqlite.prepare("SELECT COUNT(*) c FROM audit_log WHERE entity='notification_delivery' AND entity_id='dlv_fail1' AND action='notification_delivery_retry'").get().c, 1);
    if (kind === 'node') {
      failSend = false;
      const before = sendCount;
      await captureConsole(() => s.server.processNotificationDeliveries());
      assert.equal(s.sqlite.prepare("SELECT status FROM notification_deliveries WHERE id='dlv_fail1'").get().status, 'sent');
      assert.equal(sendCount, before + 1, 'retried delivery sends exactly once');
      const again = await s.req('/api/admin/power/notification-deliveries/dlv_fail1/retry',
        { method: 'POST', token: s.admin.token, body: { reason: 'تكرار ممنوع' } });
      assert.equal(again.status, 409);
      assert.equal(again.data.code, 'notification_delivery_already_sent');
    }
  });
}
