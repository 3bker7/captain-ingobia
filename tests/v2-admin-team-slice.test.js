'use strict';
// v2 admin team measurement + task sessions slice. Server routes
// already existed in Node+Worker (team.metrics.view metrics scoped
// own/team, team.tasks.use own sessions, team.tasks.manage others,
// one running task, audit) and the legacy screen already used them.
// Ordinary support is explicitly granted metrics+tasks and the server
// scopes both to own work; customers/anonymous get nothing. This
// slice wires v2 to those routes with names only, plain Arabic and
// honest empty/no-match/403/409/429 states.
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

test('v2 team UI: capability-gated, plain Arabic, honest states', () => {
  for (const key of ['admin.actTeam', 'admin.actTeamSub',
    'admin.actTeamWords', 'admin.teamTitle', 'admin.teamHelpQ',
    'admin.teamHelpA', 'admin.teamHelpB', 'admin.teamScopeTeam',
    'admin.teamScopeOwn', 'admin.teamTruncated', 'admin.teamThreads',
    'admin.teamFirstReply', 'admin.teamSla', 'admin.teamReopened',
    'admin.teamClosedNoReply', 'admin.teamTaskSessions',
    'admin.teamSmallSample', 'admin.teamStaffTitle',
    'admin.teamOnboardingTitle', 'admin.teamRetentionTitle',
    'admin.teamTasksTitle', 'admin.teamOwnRunning',
    'admin.teamTaskStart', 'admin.teamSearch', 'admin.teamTasksEmpty',
    'admin.teamNoMatch', 'admin.teamTaskPause', 'admin.teamTaskResume',
    'admin.teamTaskClose', 'admin.teamNeedTitle', 'admin.teamStarted',
    'admin.teamCloseConfirm', 'admin.teamAlready', 'admin.teamForbidden',
    'admin.teamTooMany', 'admin.teamFailed', 'admin.teamPartial',
    'admin.teamCat.support', 'admin.teamCat.other']) {
    assert.ok(copy[key], key);
    if (!key.startsWith('admin.teamCat.')) assert.ok(app.includes(key), key);
  }
  assert.match(copy['admin.teamHelpQ'], /^؟/);
  assert.ok(app.includes("'/api/admin/power/team-metrics?days='"));
  assert.ok(app.includes("api('/api/team/tasks')"));
  assert.ok(app.includes("'/api/team/tasks/' + encodeURIComponent(taskId)"));
  assert.match(app,
    /a\.id === 'team'\) \{\s*return hasCap\('team\.metrics\.view'\) \|\| hasCap\('team\.tasks\.use'\);/);
  assert.match(app,
    /if \(!hasCap\('team\.metrics\.view'\) && !hasCap\('team\.tasks\.use'\)\)/);
  assert.match(app, /err\.status === 409/);
  assert.match(app, /err\.status === 429/);
  // Unknown category/status fall back to generic Arabic, never raw.
  assert.ok(app.includes("'admin.teamCat.' + task.category"));
  assert.ok(app.includes("'admin.teamCat.other'"));
  assert.match(app, /'admin\.teamTaskOther'/);
  // Staff/task rows show names, not raw account ids.
  assert.ok(!app.includes('row.userId'));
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
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-team-'));
    const server = createApp({ dbPath: path.join(dir, 'test.sqlite'),
      allowDevAdminBootstrap: true,
      env: { DELIVERY_CODE_SECRET: 'team-slice-node-secret' } });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(async () => { await new Promise((r) => server.close(r));
      fs.rmSync(dir, { recursive: true, force: true }); });
    const base = `http://127.0.0.1:${server.address().port}`;
    raw = (pathname, { method = 'GET', token, body } = {}) =>
      fetch(`${base}${pathname}`, { method,
        headers: { 'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined });
    sqlite = server.db;
    admin = await (await raw('/api/auth/login', { method: 'POST',
      body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } })).json();
  } else {
    const worker = await import('../worker/src/index.js');
    const db = fakeD1(); sqlite = db.sqlite;
    const env = { DB: db, ADMIN_EMAIL: 'admin@team-slice.test',
      ADMIN_PASSWORD: 'admin-password-123',
      DELIVERY_CODE_SECRET: 'team-slice-worker-secret' };
    raw = (pathname, { method = 'GET', token, body } = {}) =>
      worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
        method, headers: { 'Content-Type': 'application/json',
          Origin: 'https://ingobia.pages.dev',
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined }), env);
    admin = await (await raw('/api/auth/login', { method: 'POST',
      body: { identifier: 'admin@team-slice.test',
        password: 'admin-password-123' } })).json();
  }
  const req = async (pathname, options = {}) => {
    const response = await raw(pathname, options);
    return { status: response.status, data: await response.json() };
  };
  const register = async (name) => {
    const r = await req('/api/auth/register', { method: 'POST', body: {
      role: 'customer', name, phone: phone(), password: 'password123',
      gender: 'male' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  };
  const makeSupport = async (name) => {
    const user = await register(name);
    sqlite.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role='support' WHERE id=?")
      .run(JSON.stringify(['customer', 'support']), user.user.id);
    const login = await req('/api/auth/login', { method: 'POST',
      body: { identifier: user.user.phone, password: 'password123' } });
    assert.equal(login.status, 200, JSON.stringify(login.data));
    return login.data;
  };
  return { req, admin, sqlite, register, makeSupport };
}

for (const kind of ['node', 'worker']) {
  test(`${kind}: team metrics/tasks scoped, gated, one running`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register('عميل عادي');
    const support = await s.makeSupport('دعم أول');
    const support2 = await s.makeSupport('دعم تاني');
    assert.ok(support.user.capabilities.includes('team.metrics.view'));
    assert.ok(support.user.capabilities.includes('team.tasks.use'));
    assert.ok(!support.user.capabilities.includes('team.tasks.manage'));

    // Customer gets neither metrics nor tasks; anonymous gets 401.
    assert.equal((await s.req('/api/admin/power/team-metrics?days=30',
      { token: customer.token })).status, 403, `${kind} customer metrics`);
    assert.equal((await s.req('/api/team/tasks',
      { token: customer.token })).status, 403, `${kind} customer tasks`);
    assert.equal((await s.req('/api/admin/power/team-metrics?days=30')).status,
      401, `${kind} anonymous metrics`);
    assert.equal((await s.req('/api/team/tasks')).status, 401,
      `${kind} anonymous tasks`);

    // Support starts own task; second running conflicts; title required.
    const noTitle = await s.req('/api/team/tasks', { method: 'POST',
      token: support.token, body: { title: 'أ', category: 'support' } });
    assert.equal(noTitle.status, 422, `${kind} title required`);
    const started = await s.req('/api/team/tasks', { method: 'POST',
      token: support.token,
      body: { title: 'متابعة شغل اليوم', category: 'support',
        idempotencyKey: `${kind}-v2-team-1` } });
    assert.equal(started.status, 201, JSON.stringify(started.data));
    const taskId = started.data.task.id;
    assert.equal((await s.req('/api/team/tasks', { method: 'POST',
      token: support.token,
      body: { title: 'مهمة تانية', category: 'other' } })).status, 409,
      `${kind} one running task`);

    // Other support: cannot see or touch it, own metrics stay empty.
    const otherTasks = await s.req('/api/team/tasks',
      { token: support2.token });
    assert.equal(otherTasks.status, 200);
    assert.equal(otherTasks.data.tasks.length, 0, `${kind} own list only`);
    assert.equal(otherTasks.data.canManage, false);
    assert.equal((await s.req(`/api/team/tasks/${taskId}/pause`,
      { method: 'POST', token: support2.token, body: {} })).status, 403,
      `${kind} other support cannot pause`);
    const ownMetrics = await s.req('/api/admin/power/team-metrics?days=7',
      { token: support.token });
    assert.equal(ownMetrics.status, 200, JSON.stringify(ownMetrics.data));
    assert.equal(ownMetrics.data.metrics.scope, 'own');
    assert.equal(ownMetrics.data.metrics.tasks.sessions, 1);
    assert.equal(ownMetrics.data.metrics.onboarding, null,
      `${kind} own scope gets no cohort metrics`);
    const otherMetrics = await s.req('/api/admin/power/team-metrics?days=7',
      { token: support2.token });
    assert.equal(otherMetrics.data.metrics.tasks.sessions, 0,
      `${kind} other support sees only own work`);

    // Pause/resume by owner; admin manages and closes; repeat close 409.
    assert.equal((await s.req(`/api/team/tasks/${taskId}/pause`,
      { method: 'POST', token: support.token, body: {} })).data.task.status,
      'paused');
    assert.equal((await s.req(`/api/team/tasks/${taskId}/resume`,
      { method: 'POST', token: support.token, body: {} })).data.task.status,
      'running');
    const adminTasks = await s.req('/api/team/tasks',
      { token: s.admin.token });
    assert.equal(adminTasks.data.canManage, true);
    const listed = adminTasks.data.tasks.find((task) => task.id === taskId);
    assert.ok(listed, `${kind} admin sees team task`);
    assert.equal(listed.userName, 'دعم أول', `${kind} name shown`);
    assert.equal((await s.req(`/api/team/tasks/${taskId}/close`,
      { method: 'POST', token: s.admin.token, body: {} })).data.task.status,
      'closed');
    assert.equal((await s.req(`/api/team/tasks/${taskId}/close`,
      { method: 'POST', token: support.token, body: {} })).status, 409,
      `${kind} closed stays closed`);

    const teamMetrics = await s.req('/api/admin/power/team-metrics?days=30',
      { token: s.admin.token });
    assert.equal(teamMetrics.data.metrics.scope, 'team');
    assert.equal(teamMetrics.data.metrics.tasks.closed, 1);
    assert.ok(teamMetrics.data.metrics.staff
      .some((row) => row.name === 'دعم أول' && row.taskSessions === 1),
      `${kind} staff row by name`);
    const audits = s.sqlite.prepare(
      "SELECT action FROM audit_log WHERE entity='team_task' AND entity_id=? ORDER BY created_at, rowid")
      .all(taskId).map((a) => a.action);
    assert.deepEqual(audits, ['started', 'paused', 'resumed', 'closed'],
      `${kind} task audited`);
  });
}
