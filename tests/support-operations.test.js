'use strict';
// Team task measurement parity (Node + Worker): support lifecycle events
// with cycle/reopen, first-response/assignment/resolution/SLA indicators,
// and staff task sessions start/pause/resume/close with capabilities+audit.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');
let seq = 98000000;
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
    const env = { DB: db, ADMIN_EMAIL: 'admin@team.test', ADMIN_PASSWORD: 'admin-password-123' };
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, { method,
        headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined }), env);
      return { status: response.status, data: await response.json() };
    };
    adminLogin = { identifier: 'admin@team.test', password: 'admin-password-123' };
  }
  const register = async (name) => {
    const p = phone();
    const r = await req('/api/auth/register', { method: 'POST',
      body: { role: 'customer', name, phone: p, password: 'password123', gender: 'male' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return { ...r.data, phone: p };
  };
  const makeSupport = async (name) => {
    const user = await register(name);
    sqlite.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role='support' WHERE id=?")
      .run(JSON.stringify(['support']), user.user.id);
    const login = await req('/api/auth/login', { method: 'POST', body: { identifier: user.phone, password: 'password123' } });
    assert.equal(login.status, 200, JSON.stringify(login.data));
    assert.equal(login.data.user.role, 'support');
    return login.data;
  };
  const admin = (await req('/api/auth/login', { method: 'POST', body: adminLogin })).data;
  assert.ok(admin.token, 'admin login');
  return { req, sqlite, register, makeSupport, admin };
}


async function scenario(kind, t) {
  const { req, sqlite, register, makeSupport, admin } = await setup(kind, t);
  const support = await makeSupport('دعم عمليات');
  const customer = await register('عميل معترض');
  // Escalation: recorded event + manager notification + 1h dedupe.
  const created = await req('/api/support/threads', { method: 'POST', token: customer.token,
    body: { subject: 'مشكلة صعبة', body: 'محتاج مدير يراجع' } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const tid = created.data.thread.id;
  let r = await req(`/api/support/threads/${tid}/escalate`, { method: 'POST', token: customer.token, body: { reason: 'صعّد' } });
  assert.equal(r.status, 403, 'customer cannot escalate own thread');
  r = await req(`/api/support/threads/${tid}/escalate`, { method: 'POST', token: support.token, body: {} });
  assert.equal(r.status, 422, 'reason required');
  r = await req(`/api/support/threads/${tid}/escalate`, { method: 'POST', token: support.token, body: { reason: 'نزاع مالي محتاج مدير' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.thread.status, 'waiting_staff');
  r = await req(`/api/support/threads/${tid}/escalate`, { method: 'POST', token: support.token, body: { reason: 'نزاع مالي محتاج مدير' } });
  assert.equal(r.data.duplicatePrevented, true, 'second escalation within 1h deduped');
  const escEvents = sqlite.prepare("SELECT COUNT(*) c FROM support_thread_events WHERE thread_id=? AND metadata LIKE '%\"escalated\":true%'").get(tid).c;
  assert.equal(escEvents, 1);
  assert.ok(sqlite.prepare("SELECT COUNT(*) c FROM notifications WHERE user_id=? AND title='تصعيد محادثة دعم'").get(admin.user.id).c >= 1, 'manager notified');
  assert.equal(sqlite.prepare("SELECT COUNT(*) c FROM audit_log WHERE entity='support_thread' AND entity_id=? AND action='support_escalated'").get(tid).c, 1);

  // Appeal decision: generic close blocked; decision lifts ban + records.
  const banned = await register('عميل موقوف');
  sqlite.prepare("UPDATE users SET status='suspended', ban_reason='اختبار' WHERE id=?").run(banned.user.id);
  r = await req('/api/support/appeal', { method: 'POST',
    body: { identifier: banned.phone, password: 'password123', body: 'أعترض على الإيقاف وأطلب المراجعة' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const appeal = sqlite.prepare("SELECT id FROM support_threads WHERE category='appeal' AND user_id=?").get(banned.user.id);
  assert.ok(appeal, 'appeal thread created');
  r = await req(`/api/support/threads/${appeal.id}/status`, { method: 'POST', token: support.token, body: { status: 'closed' } });
  assert.equal(r.status, 409, JSON.stringify(r.data));
  assert.equal(r.data.code, 'appeal_decision_required');
  r = await req(`/api/support/threads/${appeal.id}/appeal-decision`, { method: 'POST', token: support.token, body: { decision: 'lifted' } });
  assert.equal(r.status, 422, 'reason required');
  r = await req(`/api/support/threads/${appeal.id}/appeal-decision`, { method: 'POST', token: support.token,
    body: { decision: 'lifted', reason: 'ثبت إن الإيقاف كان بالخطأ' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.decision, 'lifted');
  assert.equal(r.data.thread.status, 'resolved');
  assert.equal(sqlite.prepare('SELECT status FROM users WHERE id=?').get(banned.user.id).status, 'active', 'ban actually lifted');
  const decided = sqlite.prepare("SELECT metadata FROM support_thread_events WHERE thread_id=? AND event_type='resolved'").get(appeal.id);
  assert.ok(decided.metadata.includes('"appealDecision":"lifted"'), decided.metadata);
  assert.equal(sqlite.prepare("SELECT COUNT(*) c FROM audit_log WHERE entity='support_thread' AND entity_id=? AND action='ban_appeal_decided'").get(appeal.id).c, 1);
  assert.ok(sqlite.prepare("SELECT COUNT(*) c FROM support_messages WHERE thread_id=? AND is_internal=0 AND body LIKE '%رفع الحظر%'").get(appeal.id).c >= 1, 'owner sees decision text');
  r = await req(`/api/support/threads/${appeal.id}/appeal-decision`, { method: 'POST', token: support.token,
    body: { decision: 'kept', reason: 'قرار تاني' } });
  assert.equal(r.status, 409, 'already decided');

  // Kept decision leaves the ban in place.
  const banned2 = await register('عميل موقوف تاني');
  sqlite.prepare("UPDATE users SET status='suspended', ban_reason='اختبار' WHERE id=?").run(banned2.user.id);
  await req('/api/support/appeal', { method: 'POST',
    body: { identifier: banned2.phone, password: 'password123', body: 'أعترض على الإيقاف وأطلب المراجعة' } });
  const appeal2 = sqlite.prepare("SELECT id FROM support_threads WHERE category='appeal' AND user_id=?").get(banned2.user.id);
  r = await req(`/api/support/threads/${appeal2.id}/appeal-decision`, { method: 'POST', token: admin.token,
    body: { decision: 'kept', reason: 'المخالفة ثابتة بالأدلة' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(sqlite.prepare('SELECT status FROM users WHERE id=?').get(banned2.user.id).status, 'suspended', 'ban kept');
}

test('Node support operations: escalation record/dedupe, appeal decision linkage', async (t) => {
  await scenario('node', t);
});
test('Worker support operations: escalation record/dedupe, appeal decision linkage', async (t) => {
  await scenario('worker', t);
});
