'use strict';
// v2 admin failed-notification resend slice. The server queue and
// retry route already existed in Node+Worker (notifications.manage,
// failed FCM only, reason required, max 3 manual retries counted in
// audit, already-sent never resent, incident switch honoured) and
// the legacy screen already used them. This slice wires v2 to them
// and enriches the dashboard section with recipient name,
// notification title and the manual-retry count so no resend
// decision is made blind on raw ids.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');

const root = path.join(__dirname, '..');
const copy = require(path.join(root, 'public/v2/copy.js'));
const app = fs.readFileSync(path.join(root, 'public/v2/app.js'), 'utf8');
let seq = 99000000;
const phone = () => `010${String(seq++).slice(-8)}`;

test('v2 notif UI: capability-gated, plain Arabic, honest states', () => {
  for (const key of ['admin.actNotif', 'admin.actNotifSub',
    'admin.actNotifWords', 'admin.notifTitle', 'admin.notifHelpQ',
    'admin.notifHelpA', 'admin.notifHelpB', 'admin.notifSearch',
    'admin.notifFailed', 'admin.notifAll', 'admin.notifSent',
    'admin.notifWaiting', 'admin.notifEmpty', 'admin.notifNoMatch',
    'admin.notifRecipient', 'admin.notifUnknownRecipient',
    'admin.notifUnknownTitle', 'admin.notifAttempts',
    'admin.notifManualRetries', 'admin.notifReason',
    'admin.notifRetryBtn', 'admin.notifRetryLimit',
    'admin.notifNeedReason', 'admin.notifConfirm', 'admin.notifDone',
    'admin.notifFailedMsg', 'admin.notifForbidden',
    'admin.notifAlready', 'admin.notifPaused', 'admin.notifTooMany',
    'admin.notifStatusFailed', 'admin.notifStatusSent',
    'admin.notifStatusPending', 'admin.notifStatusInvalid',
    'admin.notifStatusSuppressed', 'admin.notifStatusBatched',
    'admin.notifStatusCancelled', 'admin.notifStatusOther',
    'admin.notifErrExhausted', 'admin.notifErrSend',
    'admin.notifErrQuota', 'admin.notifErrUnavailable',
    'admin.notifErrInvalid', 'admin.notifErrOther']) {
    assert.ok(copy[key], key);
    assert.ok(app.includes(key), key);
  }
  assert.match(copy['admin.notifHelpQ'], /^؟/);
  assert.ok(app.includes(
    "'/api/admin/dashboard?section=notification-deliveries&limit=30'"));
  assert.ok(app.includes("'/api/admin/power/notification-deliveries/'"));
  assert.match(app,
    /a\.id === 'notif'\) return hasCap\('notifications\.manage'\);/);
  assert.match(app,
    /function adminNotifHtml\(\) \{\s*var s = adminState;\s*if \(!hasCap\('notifications\.manage'\)\)/);
  assert.match(app, /manualRetries >= 3/);
  assert.match(app, /err\.status === 409/);
  assert.match(app, /err\.status === 403/);
  assert.match(app, /err\.status === 429/);
  assert.match(app, /err\.status === 503/);
  // Unknown failure codes fall back to a generic Arabic line.
  assert.match(app, /NOTIF_ERROR_KEYS\[code\]/);
});

function fakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8'));
  const prepare = (sql) => {
    let params = [];
    const statement = {
      bind(...values) { params = values.map((v) => (v === undefined ? null : v)); return statement; },
      async first() { return sqlite.prepare(sql).get(...params) || null; },
      async all() { return { results: sqlite.prepare(sql).all(...params) }; },
      async run() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
      _runSync() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
    };
    return statement;
  };
  return { sqlite, prepare, async batch(statements) {
    sqlite.exec('BEGIN IMMEDIATE');
    try { const results = statements.map((s) => s._runSync()); sqlite.exec('COMMIT'); return results; }
    catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  } };
}

async function setup(kind, t) {
  let raw; let admin; let sqlite;
  if (kind === 'node') {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-notif-'));
    const server = createApp({ dbPath: path.join(dir, 'test.sqlite'), allowDevAdminBootstrap: true,
      env: { DELIVERY_CODE_SECRET: 'notif-slice-node-secret' } });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(async () => { await new Promise((r) => server.close(r)); fs.rmSync(dir, { recursive: true, force: true }); });
    const base = `http://127.0.0.1:${server.address().port}`;
    raw = (pathname, { method = 'GET', token, body } = {}) => fetch(`${base}${pathname}`, { method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    sqlite = server.db;
    admin = await (await raw('/api/auth/login', { method: 'POST',
      body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } })).json();
  } else {
    const worker = await import('../worker/src/index.js');
    const db = fakeD1(); sqlite = db.sqlite;
    const env = { DB: db, ADMIN_EMAIL: 'admin@notif-slice.test', ADMIN_PASSWORD: 'admin-password-123',
      DELIVERY_CODE_SECRET: 'notif-slice-worker-secret' };
    raw = (pathname, { method = 'GET', token, body } = {}) => worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method, headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
        ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined }), env);
    admin = await (await raw('/api/auth/login', { method: 'POST',
      body: { identifier: 'admin@notif-slice.test', password: 'admin-password-123' } })).json();
  }
  const req = async (pathname, options = {}) => {
    const response = await raw(pathname, options);
    return { status: response.status, data: await response.json() };
  };
  const register = async (role, name) => {
    const r = await req('/api/auth/register', { method: 'POST', body: {
      role, name, phone: phone(), password: 'password123', gender: 'male',
      ...(role === 'captain' ? { vehicleType: 'taxi' } : {}) } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  };
  return { req, admin, sqlite, register };
}

for (const kind of ['node', 'worker']) {
  test(`${kind}: notif queue enriched, retry gated and capped`, async (t) => {
    const s = await setup(kind, t);
    const stamp = new Date().toISOString();
    const recipient = await s.register('customer', 'صاحب الإشعار');
    s.sqlite.prepare(
      "INSERT INTO notifications(id,user_id,title,body,category,is_read,created_at) VALUES('ntf_slice',?,'طلبك وصل','نص','orders',0,?)")
      .run(recipient.user.id, stamp);
    s.sqlite.prepare(
      "INSERT INTO push_devices(id,user_id,provider,platform,token,token_hash,status,last_seen_at,created_at,updated_at) VALUES('dev_slice',?,'fcm','android','tok-slice','hash-slice','active',?,?,?)")
      .run(recipient.user.id, stamp, stamp, stamp);
    s.sqlite.prepare(
      "INSERT INTO notifications(id,user_id,title,body,category,is_read,created_at) VALUES('ntf_slice2',?,'طلبك وصل','نص','orders',0,?)")
      .run(recipient.user.id, stamp);
    const seedDelivery = s.sqlite.prepare(
      `INSERT INTO notification_deliveries
       (id,notification_id,user_id,device_id,channel,status,attempts,next_attempt_at,last_error,created_at,updated_at)
       VALUES(?,?,?,'dev_slice','fcm',?,5,NULL,?,?,?)`);
    seedDelivery.run('dlv_slice_failed', 'ntf_slice', recipient.user.id,
      'failed', 'attempts_exhausted', stamp, stamp);
    seedDelivery.run('dlv_slice_sent', 'ntf_slice2', recipient.user.id,
      'sent', null, stamp, stamp);

    const support = await s.register('customer', 'دعم بلا إشعارات');
    s.sqlite.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role='support' WHERE id=?")
      .run(JSON.stringify(['customer', 'support']), support.user.id);
    const supportLogin = await s.req('/api/auth/login', { method: 'POST',
      body: { identifier: support.user.phone, password: 'password123' } });
    assert.equal(supportLogin.status, 200, JSON.stringify(supportLogin.data));
    const customer = await s.register('customer', 'عميل عادي');

    // Support (notifications.send only) and customers: no queue, no retry.
    for (const token of [supportLogin.data.token, customer.token]) {
      const view = await s.req(
        '/api/admin/dashboard?section=notification-deliveries&limit=30',
        { token });
      assert.equal(view.status, 403, `${kind} queue gated`);
      const retry = await s.req(
        '/api/admin/power/notification-deliveries/dlv_slice_failed/retry',
        { method: 'POST', token, body: { reason: 'محاولة إعادة إرسال' } });
      assert.equal(retry.status, 403, `${kind} retry gated`);
    }
    const anon = await s.req(
      '/api/admin/dashboard?section=notification-deliveries&limit=30');
    assert.equal(anon.status, 401, `${kind} anonymous rejected`);

    // Admin queue carries name, title and manual-retry count.
    const view = await s.req(
      '/api/admin/dashboard?section=notification-deliveries&limit=30',
      { token: s.admin.token });
    assert.equal(view.status, 200, JSON.stringify(view.data));
    const failed = view.data.notificationDeliveries
      .find((d) => d.id === 'dlv_slice_failed');
    assert.ok(failed, `${kind} failed delivery listed`);
    assert.equal(failed.user_name, 'صاحب الإشعار');
    assert.equal(failed.notification_title, 'طلبك وصل');
    assert.equal(Number(failed.manual_retries), 0);

    // Reason required; already-sent never resent.
    const noReason = await s.req(
      '/api/admin/power/notification-deliveries/dlv_slice_failed/retry',
      { method: 'POST', token: s.admin.token, body: {} });
    assert.equal(noReason.status, 422, `${kind} reason required`);
    const sentRetry = await s.req(
      '/api/admin/power/notification-deliveries/dlv_slice_sent/retry',
      { method: 'POST', token: s.admin.token,
        body: { reason: 'محاولة إعادة إرسال' } });
    assert.equal(sentRetry.status, 409, `${kind} sent never resent`);

    // One manual retry queues exactly this delivery and audits once;
    // a second immediate retry conflicts instead of double-queueing.
    const retried = await s.req(
      '/api/admin/power/notification-deliveries/dlv_slice_failed/retry',
      { method: 'POST', token: s.admin.token,
        body: { reason: 'الجهاز رجع متاح' } });
    assert.equal(retried.status, 200, JSON.stringify(retried.data));
    assert.equal(retried.data.delivery.status, 'pending_provider');
    const again = await s.req(
      '/api/admin/power/notification-deliveries/dlv_slice_failed/retry',
      { method: 'POST', token: s.admin.token,
        body: { reason: 'محاولة تانية فورًا' } });
    assert.equal(again.status, 409, `${kind} no double queue`);
    const audit = s.sqlite.prepare(
      "SELECT COUNT(*) c FROM audit_log WHERE entity='notification_delivery' AND entity_id='dlv_slice_failed' AND action='notification_delivery_retry'").get();
    assert.equal(Number(audit.c), 1, `${kind} retry audited once`);

    // After failing again the queue shows the manual-retry count.
    s.sqlite.prepare(
      "UPDATE notification_deliveries SET status='failed' WHERE id='dlv_slice_failed'").run();
    const view2 = await s.req(
      '/api/admin/dashboard?section=notification-deliveries&limit=30',
      { token: s.admin.token });
    const failed2 = view2.data.notificationDeliveries
      .find((d) => d.id === 'dlv_slice_failed');
    assert.equal(Number(failed2.manual_retries), 1,
      `${kind} manual retry count visible`);
  });
}
