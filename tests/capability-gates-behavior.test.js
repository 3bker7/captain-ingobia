'use strict';
// ai-errors: rank.view / notifications.send / system.manage were catalog
// entries with no server gate. These tests execute the gates in Node and
// Worker, and render the real UI to prove admin/support tools hide by
// capability (not by source text).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const { launchApp } = require('./helpers/e2e-harness');
const root = path.join(__dirname, '..');
let seq = 88000000;
const phone = () => `010${String(seq++).slice(-8)}`;
const inDays = (days) => new Date(Date.now() + days * 86400000).toISOString();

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
  let req; let admin; let sqlite; let base = null;
  if (kind === 'node') {
    const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(() => new Promise((r) => server.close(r)));
    base = `http://127.0.0.1:${server.address().port}`;
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await fetch(`${base}${pathname}`, { method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined });
      return { status: response.status, data: await response.json() };
    };
    admin = (await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } })).data;
    sqlite = server.db;
  } else {
    const worker = await import('../worker/src/index.js');
    const db = fakeD1(); sqlite = db.sqlite;
    const env = { DB: db, ADMIN_EMAIL: 'admin@gates.test', ADMIN_PASSWORD: 'admin-password-123', DELIVERY_CODE_SECRET: 'gates-worker-secret' };
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
        method, headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined }), env);
      return { status: response.status, data: await response.json() };
    };
    admin = (await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@gates.test', password: 'admin-password-123' } })).data;
  }
  const register = async () => {
    const p = phone();
    const r = await req('/api/auth/register', { method: 'POST', body: { role: 'customer', name: 'مستخدم بوابات', phone: p, password: 'password123', gender: 'male' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return { ...r.data, phone: p };
  };
  const makeRole = async (account, role) => {
    const r = await req(`/api/admin/power/users/${account.user.id}/action`, { method: 'POST', token: admin.token,
      body: { action: 'mode', roles: ['customer', role], activeRole: role, reason: 'تعيين اختبار', expiresAt: inDays(30) } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const login = (await req('/api/auth/login', { method: 'POST', body: { identifier: account.phone, password: 'password123' } })).data;
    assert.equal(login.user.role, role);
    return login;
  };
  sqlite.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role='admin' WHERE id=?")
    .run(JSON.stringify(['customer', 'admin', 'developer']), admin.user.id);
  const dev = (await req('/api/me/active-role', { method: 'POST', token: admin.token, body: { role: 'developer' } })).data;
  admin.token = dev.token;
  const setCap = async (userId, capability, action) => {
    const r = await req('/api/admin/power/capabilities', { method: 'POST', token: admin.token,
      body: { action, subjectType: 'user', subjectId: userId, capability, reason: 'اختبار بوابة',
        ...(action === 'grant' ? { expiresAt: inDays(30) } : {}) } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    return r;
  };
  return { req, admin, sqlite, register, makeRole, setCap, base };
}

for (const kind of ['node', 'worker']) {
  test(`${kind}: rank.view gates internal rank, notifications.send and system.manage are real`, async (t) => {
    const s = await setup(kind, t);
    const support = await s.makeRole(await s.register(), 'support');
    const customer = await s.register();

    // rank.view: support default sees activity rank in the limited DTO;
    // denying it removes the field value, granting users.view alone does
    // not leak rankingScore.
    let r = await s.req('/api/admin/power/overview?section=users', { token: support.token });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    let row = r.data.users.find((u) => u.id === customer.user.id);
    assert.ok(row.activityRank && row.activityRank.label, 'support default rank.view sees activity rank');
    await s.setCap(support.user.id, 'rank.view', 'deny');
    await s.setCap(support.user.id, 'users.view', 'grant');
    r = await s.req('/api/admin/power/overview?section=users', { token: support.token });
    row = r.data.users.find((u) => u.id === customer.user.id);
    assert.equal(row.activityRank, null);
    assert.equal(row.rankingScore, null);
    assert.equal(row.rankingEligible, false);
    await s.setCap(support.user.id, 'rank.view', 'grant');
    r = await s.req('/api/admin/power/overview?section=users', { token: support.token });
    row = r.data.users.find((u) => u.id === customer.user.id);
    assert.ok(row.activityRank && typeof row.rankingEligible === 'boolean', 'granting back restores rank');

    // notifications.send: support default can send one audited support
    // notification to a customer, never to a privileged account or self;
    // denying the capability closes the endpoint.
    r = await s.req('/api/admin/power/notifications/send', { method: 'POST', token: support.token,
      body: { userId: customer.user.id, body: 'طلبك قيد المراجعة وهنرد عليك هنا.', reason: 'متابعة عميل' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    const note = s.sqlite.prepare('SELECT * FROM notifications WHERE id=?').get(r.data.notificationId);
    assert.equal(note.category, 'support');
    assert.equal(s.sqlite.prepare("SELECT COUNT(*) c FROM audit_log WHERE entity='notification' AND action='manual_send'").get().c, 1);
    r = await s.req('/api/admin/power/notifications/send', { method: 'POST', token: support.token,
      body: { userId: s.admin.user.id, body: 'رسالة للإدارة', reason: 'محاولة' } });
    assert.equal(r.status, 403); assert.equal(r.data.code, 'notification_target_privileged');
    r = await s.req('/api/admin/power/notifications/send', { method: 'POST', token: support.token,
      body: { userId: support.user.id, body: 'رسالة لنفسي', reason: 'محاولة' } });
    assert.equal(r.status, 422); assert.equal(r.data.code, 'notification_target_self');
    await s.setCap(support.user.id, 'notifications.send', 'deny');
    r = await s.req('/api/admin/power/notifications/send', { method: 'POST', token: support.token,
      body: { userId: customer.user.id, body: 'محاولة بعد الحجب', reason: 'محاولة' } });
    assert.equal(r.status, 403); assert.match(String(r.data.code || ''), /forbidden|capability|permission|unauthorized|developer_only/i);

    // system.manage: support and admin (no default) cannot read or flip
    // incident switches, and settings.manage alone cannot write the keys;
    // developer can, with reason + audit.
    r = await s.req('/api/admin/power/incident-switches', { token: support.token });
    assert.equal(r.status, 403); assert.match(String(r.data.code || ''), /forbidden|capability|permission|unauthorized|developer_only/i);
    const plainAdmin = await s.makeRole(await s.register(), 'admin');
    r = await s.req('/api/admin/power/incident-switches', { method: 'POST', token: plainAdmin.token,
      body: { name: 'coupons', paused: true, reason: 'حادث' } });
    assert.equal(r.status, 403);
    await s.setCap(plainAdmin.user.id, 'settings.manage', 'grant');
    r = await s.req('/api/admin/power/settings', { method: 'POST', token: plainAdmin.token,
      body: { key: 'incident.kill.coupons', value: { paused: true, reason: 'حادث' }, reason: 'حادث' } });
    assert.equal(r.status, 403); assert.match(String(r.data.code || ''), /forbidden|capability|permission|unauthorized|developer_only/i);
    r = await s.req('/api/admin/power/incident-switches', { method: 'POST', token: s.admin.token,
      body: { name: 'coupons', paused: true, reason: 'مراجعة حادث كوبونات' } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.switch.paused, true);
    r = await s.req('/api/admin/power/incident-switches', { token: s.admin.token });
    assert.equal(r.data.switches.find((item) => item.name === 'coupons').paused, true);
    assert.equal(s.sqlite.prepare("SELECT COUNT(*) c FROM audit_log WHERE entity='incident_switch' AND action='paused'").get().c, 1);
    r = await s.req('/api/admin/power/incident-switches', { method: 'POST', token: s.admin.token,
      body: { name: 'coupons', paused: false, reason: 'انتهت المراجعة' } });
    assert.equal(r.status, 200); assert.equal(r.data.switch.paused, false);
  });
}

test('rendered UI hides admin/support tools by capability', async (t) => {
  const s = await setup('node', t);
  const support = await s.makeRole(await s.register(), 'support');
  const customer = await s.register();
  const thread = await s.req('/api/support/threads', { method: 'POST', token: customer.token,
    body: { subject: 'مشكلة في الطلب', body: 'عندي مشكلة في الطلب وعايز مساعدة' } });
  assert.ok([200, 201].includes(thread.status), JSON.stringify(thread.data));

  const boot = async (token) => {
    const ui = launchApp({ base: s.base, token, width: 360 });
    await ui.waitFor('signed-in boot', () => (
      ui.requests.some((row) => row.path === '/api/me' && row.status === 200)
      && ui.document.querySelector('.bottom-nav')));
    await ui.settle(200);
    return ui;
  };
  const sections = (ui) => [...ui.document.querySelectorAll('[data-action="power-section"]')]
    .map((button) => button.dataset.section);

  // Default support: support + exemptions (fees.adjust) sections, no
  // accounting, no capabilities. Thread tools render.
  let ui = await boot(support.token);
  await ui.clickView('admin');
  await ui.waitFor('support inbox', () => ui.document.querySelector('[data-action="open-support-thread"]'));
  assert.ok(sections(ui).includes('support'));
  assert.ok(sections(ui).includes('exemptions'));
  assert.ok(!sections(ui).includes('accounting'));
  assert.ok(!sections(ui).includes('capabilities'));
  await ui.click('[data-action="open-support-thread"]', 'open thread');
  await ui.waitFor('thread composer', () => ui.document.querySelector('#support-message-form'));
  assert.ok(ui.document.querySelector('[data-action="support-claim"]'), 'assign tool visible with support.assign');
  assert.ok(ui.document.querySelector('#support-status-form'), 'status tool visible with support.manage');

  // Deny the tool capabilities: sections and thread tools disappear in
  // the rendered DOM, and the composer locks to a plain explanation.
  for (const capability of ['fees.adjust', 'support.assign', 'support.manage', 'support.reply', 'support.notes']) {
    await s.setCap(support.user.id, capability, 'deny');
  }
  ui = await boot(support.token);
  await ui.clickView('admin');
  await ui.waitFor('support inbox after deny', () => ui.document.querySelector('[data-action="open-support-thread"]'));
  assert.ok(!sections(ui).includes('exemptions'), 'exemptions section hidden without fees.adjust');
  await ui.click('[data-action="open-support-thread"]', 'open thread after deny');
  await ui.settle(400);
  assert.equal(ui.document.querySelector('[data-action="support-claim"]'), null);
  assert.equal(ui.document.querySelector('#support-status-form'), null);
  assert.equal(ui.document.querySelector('#support-transfer-form'), null);
  assert.match(ui.text(), /الرد في المحادثة دي مش متاح لحسابك/);

  // Granting accounting.view makes the accounting section appear.
  await s.setCap(support.user.id, 'accounting.view', 'grant');
  ui = await boot(support.token);
  await ui.clickView('admin');
  await ui.waitFor('admin sections after grant', () => sections(ui).includes('accounting'));
  assert.ok(sections(ui).includes('accounting'));
});
