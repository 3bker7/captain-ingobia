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
  const customer = await register('عميل قياس');
  const support = await makeSupport('دعم قياس');
  const support2 = await makeSupport('دعم تاني');
  assert.ok(support.user.capabilities.includes('team.metrics.view'));
  assert.ok(support.user.capabilities.includes('team.tasks.use'));
  assert.ok(!support.user.capabilities.includes('team.tasks.manage'));

  // Customer cannot use team endpoints.
  assert.equal((await req('/api/team/tasks', { token: customer.token })).status, 403);
  assert.equal((await req('/api/admin/power/team-metrics', { token: customer.token })).status, 403);

  // Support lifecycle: create -> claim -> first reply -> resolved ->
  // customer reply reopens (cycle 2) -> closed.
  const created = await req('/api/support/threads', { method: 'POST', token: customer.token,
    body: { subject: 'مشكلة قياس', body: 'محتاج مساعدة في الطلب' } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const tid = created.data.thread.id;
  assert.equal(created.data.thread.cycleNo, 1);
  let r = await req(`/api/support/threads/${tid}/claim`, { method: 'POST', token: support.token, body: {} });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.thread.status, 'assigned');
  r = await req(`/api/support/threads/${tid}/messages`, { method: 'POST', token: support.token, body: { body: 'أهلًا، بنراجع دلوقتي' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.thread.status, 'waiting_customer');
  assert.ok(r.data.thread.firstResponseAt);
  r = await req(`/api/support/threads/${tid}/status`, { method: 'POST', token: support.token, body: { status: 'resolved' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.thread.status, 'resolved');
  assert.ok(r.data.thread.resolvedAt);
  r = await req(`/api/support/threads/${tid}/messages`, { method: 'POST', token: customer.token, body: { body: 'لسه المشكلة موجودة' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.thread.status, 'waiting_staff');
  assert.equal(r.data.thread.cycleNo, 2, 'reopen starts a new cycle');
  assert.equal(r.data.thread.reopenedCount, 1);
  assert.equal(r.data.thread.resolvedAt, null);
  r = await req(`/api/support/threads/${tid}/status`, { method: 'POST', token: support.token, body: { status: 'closed' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  // Invalid status rejected.
  assert.equal((await req(`/api/support/threads/${tid}/status`, { method: 'POST', token: support.token, body: { status: 'bogus' } })).status, 422);

  const eventTypes = sqlite.prepare(
    'SELECT event_type FROM support_thread_events WHERE thread_id=? ORDER BY created_at, rowid').all(tid)
    .map((e) => e.event_type);
  for (const expected of ['created', 'claimed', 'first_response', 'staff_reply', 'resolved', 'reopened', 'customer_reply', 'closed']) {
    assert.ok(eventTypes.includes(expected), `${kind} event ${expected} in ${eventTypes.join(',')}`);
  }

  // Task sessions: start (idempotent), second running rejected, pause,
  // resume, close; other support cannot touch it; admin can manage.
  const started = await req('/api/team/tasks', { method: 'POST', token: support.token,
    body: { title: 'متابعة محادثة القياس', category: 'support', threadId: tid, idempotencyKey: `${kind}-task-1` } });
  assert.equal(started.status, 201, JSON.stringify(started.data));
  const taskId = started.data.task.id;
  assert.equal(started.data.task.status, 'running');
  const dup = await req('/api/team/tasks', { method: 'POST', token: support.token,
    body: { title: 'متابعة محادثة القياس', category: 'support', threadId: tid, idempotencyKey: `${kind}-task-1` } });
  assert.equal(dup.data.duplicatePrevented, true);
  assert.equal(dup.data.task.id, taskId);
  assert.equal((await req('/api/team/tasks', { method: 'POST', token: support.token,
    body: { title: 'مهمة تانية', category: 'other' } })).status, 409, 'one running task');
  assert.equal((await req(`/api/team/tasks/${taskId}/pause`, { method: 'POST', token: support2.token, body: {} })).status, 403,
    'other support cannot pause');
  // Age the running segment so elapsed time is measurable.
  sqlite.prepare('UPDATE team_task_sessions SET last_resumed_at=? WHERE id=?')
    .run(new Date(Date.now() - 120000).toISOString(), taskId);
  r = await req(`/api/team/tasks/${taskId}/pause`, { method: 'POST', token: support.token, body: {} });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.task.status, 'paused');
  assert.ok(r.data.task.elapsedSeconds >= 119, `elapsed ${r.data.task.elapsedSeconds}`);
  assert.equal((await req(`/api/team/tasks/${taskId}/pause`, { method: 'POST', token: support.token, body: {} })).status, 409);
  r = await req(`/api/team/tasks/${taskId}/resume`, { method: 'POST', token: support.token, body: {} });
  assert.equal(r.data.task.status, 'running');
  r = await req(`/api/team/tasks/${taskId}/close`, { method: 'POST', token: admin.token, body: { note: 'خلصت' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.task.status, 'closed');
  assert.equal((await req(`/api/team/tasks/${taskId}/close`, { method: 'POST', token: support.token, body: {} })).status, 409);

  const audits = sqlite.prepare(
    "SELECT action FROM audit_log WHERE entity='team_task' AND entity_id=? ORDER BY created_at, rowid").all(taskId)
    .map((a) => a.action);
  assert.deepEqual(audits, ['started', 'paused', 'resumed', 'closed']);

  // Metrics: admin sees team scope; support sees own scope only.
  const adminMetrics = await req('/api/admin/power/team-metrics?days=30', { token: admin.token });
  assert.equal(adminMetrics.status, 200, JSON.stringify(adminMetrics.data));
  const m = adminMetrics.data.metrics;
  assert.equal(m.scope, 'team');
  assert.equal(m.support.threads, 1);
  assert.equal(m.support.firstResponse.count, 1);
  assert.equal(m.support.assignment.count, 1);
  assert.ok(m.support.resolution.count >= 2, 'resolved + closed cycles');
  assert.equal(m.support.reopened, 1);
  // Cycle 1 replied in time; cycle 2 was closed with NO staff reply, so
  // it is an SLA breach and a closed-without-reply, never a met SLA.
  assert.equal(m.support.sla.met, 1);
  assert.equal(m.support.sla.breached, 1);
  assert.equal(m.support.sla.rate, 50);
  assert.equal(m.support.closedWithoutReply, 1);
  assert.equal(m.support.closedWithoutReplyRate, 50);
  assert.ok(m.staff.some((row) => row.userId === support.user.id && row.closedWithoutReply === 1));
  assert.equal(m.tasks.sessions, 1);
  assert.equal(m.tasks.closed, 1);
  assert.ok(m.tasks.totalSeconds >= 119);
  assert.ok(m.staff.some((row) => row.userId === support.user.id && row.firstResponses === 1 && row.resolved >= 1));

  const ownMetrics = await req('/api/admin/power/team-metrics?days=7', { token: support.token });
  assert.equal(ownMetrics.status, 200, JSON.stringify(ownMetrics.data));
  assert.equal(ownMetrics.data.metrics.scope, 'own');
  assert.equal(ownMetrics.data.metrics.support.threads, 1);
  const otherMetrics = await req('/api/admin/power/team-metrics?days=7', { token: support2.token });
  assert.equal(otherMetrics.data.metrics.support.threads, 0, 'ordinary support sees only own work');
  assert.equal(otherMetrics.data.metrics.tasks.sessions, 0);

  // Task list scoping.
  const ownTasks = await req('/api/team/tasks', { token: support.token });
  assert.equal(ownTasks.data.tasks.length, 1);
  assert.equal(ownTasks.data.canManage, false);
  const adminTasks = await req('/api/team/tasks', { token: admin.token });
  assert.equal(adminTasks.data.canManage, true);
  assert.ok(adminTasks.data.tasks.some((task) => task.id === taskId));
}

test('Node team task measurement: support cycle/reopen, SLA metrics, task sessions', async (t) => {
  await scenario('node', t);
});
test('Worker team task measurement: support cycle/reopen, SLA metrics, task sessions', async (t) => {
  await scenario('worker', t);
});
test('team dashboard UI is wired with easy Arabic labels', () => {
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  for (const text of ['قياس الفريق', 'أول رد (وسيط)', 'SLA أول رد', 'إعادة الفتح',
    'قفل بلا رد', 'ابدأ مهمة', 'إيقاف مؤقت', 'استكمال', 'إغلاق المهمة', '/api/admin/power/team-metrics', '/api/team/tasks']) {
    assert.ok(app.includes(text), text);
  }
  const migration = fs.readFileSync(path.join(root, 'worker/migrations/0035_team_task_measurement.sql'), 'utf8');
  assert.ok(migration.includes('support_thread_events') && migration.includes('team_task_sessions'));
});
