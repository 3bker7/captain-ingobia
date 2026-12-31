'use strict';
// Support audit (Ahmed law): one message box, solve/ban, fee discount
// <=50% with manager note, no coupons/documents. Regression for the
// duration/close bypass, fake appeal category, and type coercion that
// could turn a public reply or manager note into something else.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');
let seq = 99000000;
const phone = () => `010${String(seq++).slice(-8)}`;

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
    try { const r = statements.map((s) => s._runSync()); sqlite.exec('COMMIT'); return r; }
    catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  } };
}

async function setup(kind, t) {
  let req; let sqlite; let adminLogin;
  if (kind === 'node') {
    const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(async () => { await new Promise((r) => server.close(r)); });
    const base = `http://127.0.0.1:${server.address().port}`;
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await fetch(`${base}${pathname}`, { method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined });
      return { status: response.status, data: await response.json() };
    };
    sqlite = server.db;
    adminLogin = { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' };
  } else {
    const worker = await import('../worker/src/index.js');
    const db = fakeD1(); sqlite = db.sqlite;
    const env = { DB: db, ADMIN_EMAIL: 'admin@support-audit.test', ADMIN_PASSWORD: 'admin-password-123', DELIVERY_CODE_SECRET: 'support-audit-secret' };
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, { method,
        headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined }), env);
      return { status: response.status, data: await response.json() };
    };
    adminLogin = { identifier: 'admin@support-audit.test', password: 'admin-password-123' };
  }
  const register = async (name) => {
    const p = phone();
    const r = await req('/api/auth/register', { method: 'POST',
      body: { role: 'customer', name, phone: p, password: 'password123', gender: 'male' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return { ...r.data, phone: p };
  };
  const makeSupport = async () => {
    const user = await register('دعم');
    sqlite.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role='support' WHERE id=?")
      .run(JSON.stringify(['support']), user.user.id);
    const login = await req('/api/auth/login', { method: 'POST', body: { identifier: user.phone, password: 'password123' } });
    assert.equal(login.data.user.role, 'support');
    return login.data;
  };
  const admin = (await req('/api/auth/login', { method: 'POST', body: adminLogin })).data;
  return { req, sqlite, register, makeSupport, admin };
}

for (const kind of ['node', 'worker']) {
  test(`${kind} support audit: ban duration/close, fake appeal, strict note/percent/internal`, async (t) => {
    const s = await setup(kind, t);
    const support = await s.makeSupport();
    const customer = await s.register('عميل');
    const victim = await s.register('مخالف');
    const power = (token, id, body) => s.req(`/api/admin/power/users/${id}/action`, { method: 'POST', token, body });

    // Close and over-long / coerced bans cannot bypass "no permanent".
    let r = await power(support.token, victim.user.id, { action: 'close', reason: 'مخالفة' });
    assert.equal(r.status, 403); assert.equal(r.data.code, 'support_close_forbidden');
    r = await power(support.token, victim.user.id, { action: 'ban', durationHours: 721, reason: 'مخالفة' });
    assert.equal(r.status, 403); assert.equal(r.data.code, 'support_ban_duration_limit');
    r = await power(support.token, victim.user.id, { action: 'ban', durationHours: '24', reason: 'مخالفة' });
    assert.equal(r.status, 403); assert.equal(r.data.code, 'support_ban_duration_limit');
    r = await power(support.token, victim.user.id, { action: 'ban', permanent: 'false', durationHours: 24, reason: 'مخالفة' });
    assert.equal(r.status, 422); assert.equal(r.data.code, 'ban_permanent_invalid');
    r = await s.req(`/api/admin/users/${victim.user.id}/suspend`, { method: 'POST', token: support.token, body: { reason: 'مخالفة' } });
    assert.equal(r.status, 403); assert.equal(r.data.code, 'support_ban_duration_limit');
    assert.equal(s.sqlite.prepare('SELECT status FROM users WHERE id=?').get(victim.user.id).status, 'active');
    r = await s.req(`/api/admin/users/${victim.user.id}/suspend`, { method: 'POST', token: support.token,
      body: { reason: 'مخالفة موثقة', durationHours: 24 } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const suspended = s.sqlite.prepare('SELECT status,ban_until,suspension_reason,closed_at FROM users WHERE id=?').get(victim.user.id);
    assert.equal(suspended.status, 'suspended'); assert.ok(suspended.ban_until); assert.equal(suspended.closed_at, null);
    r = await power(s.admin.token, victim.user.id, { action: 'reactivate', reason: 'مراجعة' });
    assert.equal(r.status, 200, JSON.stringify(r.data));

    // A normal thread can never mint an appeal (only the authenticated
    // appeal endpoint may), and coerced text/internal flags are rejected.
    r = await s.req('/api/support/threads', { method: 'POST', token: customer.token,
      body: { subject: 'اعتراض مزيف', body: 'افتح اعتراض', category: 'appeal' } });
    assert.equal(r.status, 422); assert.equal(r.data.code, 'support_category_invalid');
    r = await s.req('/api/support/threads', { method: 'POST', token: customer.token,
      body: { subject: { x: 1 }, body: 'مشكلة' } });
    assert.equal(r.status, 422); assert.equal(r.data.code, 'support_subject_required');
    r = await s.req('/api/support/threads', { method: 'POST', token: customer.token,
      body: { subject: 'مشكلة طلب', body: 'الكابتن اتأخر', category: 'order' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    const tid = r.data.thread.id;
    r = await s.req(`/api/support/threads/${tid}/messages`, { method: 'POST', token: support.token,
      body: { body: 'رد للعميل', internal: 'false' } });
    assert.equal(r.status, 422); assert.equal(r.data.code, 'support_internal_invalid');
    r = await s.req(`/api/support/threads/${tid}/messages`, { method: 'POST', token: support.token,
      body: { body: 'رد للعميل', internal: false } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(s.sqlite.prepare('SELECT is_internal FROM support_messages WHERE thread_id=? ORDER BY created_at DESC,id DESC LIMIT 1').get(tid).is_internal, 0);
    // Support proactively contacts customers/captains only, never staff.
    r = await s.req('/api/support/threads', { method: 'POST', token: support.token,
      body: { userId: s.admin.user.id, subject: 'تواصل', body: 'رسالة للإدارة' } });
    assert.equal(r.status, 403); assert.equal(r.data.code, 'support_contact_privileged_forbidden');

    // Fee discount: object manager note / string percent / long note or
    // reason never land; a real 50% with a real note still does, once,
    // and the manager is notified on the refund_fee path too.
    const stamp = new Date().toISOString();
    s.sqlite.prepare(`INSERT INTO orders(id,customer_id,captain_id,type,place_name,pickup_address,dropoff_address,details,purchase_estimate,proposed_fare,final_fare,platform_fee,standard_platform_fee,status,created_at,updated_at)
      VALUES(?,?,?,'purchase','مكان','أ','ب','غرض',100,60,60,10,10,'completed',?,?)`)
      .run(`ord_support_audit_${kind}`, customer.user.id, victim.user.id, stamp, stamp);
    const refund = (body) => s.req(`/api/admin/power/orders/ord_support_audit_${kind}/action`,
      { method: 'POST', token: support.token, body: { action: 'refund_fee', ...body } });
    r = await refund({ percent: 50, reason: 'تعويض', managerNote: { note: 'للمدير' }, idempotencyKey: `${kind}-sa-obj` });
    assert.equal(r.status, 422); assert.equal(r.data.code, 'manager_note_invalid');
    r = await refund({ percent: '50', reason: 'تعويض', managerNote: 'ملاحظة للمدير', idempotencyKey: `${kind}-sa-str` });
    assert.equal(r.status, 422); assert.equal(r.data.code, 'fee_adjustment_percent_invalid');
    r = await refund({ percent: 50, reason: 'تعويض', managerNote: 'م'.repeat(501), idempotencyKey: `${kind}-sa-long` });
    assert.equal(r.status, 422); assert.equal(r.data.code, 'manager_note_too_long');
    r = await refund({ percent: 50, reason: { x: 1 }, managerNote: 'ملاحظة للمدير', idempotencyKey: `${kind}-sa-reason` });
    assert.equal(r.status, 422); assert.equal(r.data.code, 'reason_invalid');
    assert.equal(s.sqlite.prepare('SELECT platform_fee FROM orders WHERE id=?').get(`ord_support_audit_${kind}`).platform_fee, 10);
    const notesBefore = s.sqlite.prepare("SELECT COUNT(*) c FROM notifications WHERE user_id=? AND title LIKE '%رسوم من خدمة العملاء%'").get(s.admin.user.id).c;
    r = await refund({ percent: 50, reason: 'تعويض تأخير', managerNote: 'راجعنا التأخير مع الكابتن', idempotencyKey: `${kind}-sa-ok` });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(s.sqlite.prepare('SELECT platform_fee FROM orders WHERE id=?').get(`ord_support_audit_${kind}`).platform_fee, 5);
    const notesAfter = s.sqlite.prepare("SELECT COUNT(*) c FROM notifications WHERE user_id=? AND title LIKE '%رسوم من خدمة العملاء%'").get(s.admin.user.id).c;
    assert.equal(notesAfter, notesBefore + 1, 'manager notified with the note path');
  });
}

test('support UI: one box first, no close/permanent for support, order deep link', () => {
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  assert.match(app, /supportNewThreadHtml\(\)\s*\+\s*supportInboxHtml\(\)/);
  assert.match(app, /isSupportRole\(\) \? '' : '<option value="close">/);
  assert.match(app, /isSupportRole\(\) \? '' : '<option value="permanent">دائم<\/option>'/);
  assert.match(app, /data-action="support-order-actions"/);
  assert.match(app, /state\.powerOrderActionOrderId = button\.dataset\.order/);
  assert.doesNotMatch(app, /name="managerNote" maxlength="1000"/);
});
