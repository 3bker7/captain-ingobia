'use strict';
// v2 admin general-settings slice. Verified in code first: no general
// setting key is consumed by Node or Worker today — incident switches
// are the developer-only path and the other system_settings rows are
// internal caches/cursors. So the catalog of known settings is empty,
// unknown stored rows are hidden and only counted, and nothing raw is
// shown. This slice adds the filtered GET view, wires v2 to it, and
// closes a Worker parity gap (incident.kill.* needed system.manage
// only in Node).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const domain = require('../src/domain');

const root = path.join(__dirname, '..');
const copy = require(path.join(root, 'public/v2/copy.js'));
const app = fs.readFileSync(path.join(root, 'public/v2/app.js'), 'utf8');
let seq = 88000000;
const phone = () => `010${String(seq++).slice(-8)}`;

test('v2 settings UI: capability-gated, honest empty/hidden states', () => {
  for (const key of ['admin.actSettings', 'admin.actSettingsSub',
    'admin.actSettingsWords', 'admin.settingsTitle',
    'admin.settingsHelpQ', 'admin.settingsHelpA', 'admin.settingsHelpB',
    'admin.settingsEmpty', 'admin.settingsHidden',
    'admin.settingsCurrent', 'admin.settingsNew', 'admin.settingsOn',
    'admin.settingsOff', 'admin.settingsInvalid',
    'admin.settingsUpdated', 'admin.settingsReason',
    'admin.settingsSave', 'admin.settingsNeedReason',
    'admin.settingsConfirm', 'admin.settingsDone',
    'admin.settingsFailed', 'admin.settingsForbidden',
    'admin.settingsViewOnly']) {
    assert.ok(copy[key], key);
    assert.ok(app.includes(key), key);
  }
  assert.match(copy['admin.settingsHelpQ'], /^؟/);
  assert.ok(app.includes("'/api/admin/power/settings'"));
  assert.match(app, /a\.id === 'settings'\) return hasCap\('settings\.view'\);/);
  assert.match(app, /function adminSettingsHtml\(\) \{\s*var s = adminState;\s*if \(!hasCap\('settings\.view'\)\)/);
  assert.match(app, /reason\.length < 3/);
  assert.match(app, /err\.status === 403/);
  // The catalog is honestly empty: no invented general setting.
  assert.deepEqual(domain.GENERAL_SETTINGS_CATALOG, []);
  assert.deepEqual(
    domain.generalSettingsView([
      { key: 'ops.note', value: '{"a":1}', updated_at: 'x' },
      { key: 'another.raw', value: '1', updated_at: 'y' },
    ]),
    { settings: [], hiddenCount: 2 });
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
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-settings-'));
    const server = createApp({ dbPath: path.join(dir, 'test.sqlite'), allowDevAdminBootstrap: true,
      env: { DELIVERY_CODE_SECRET: 'settings-slice-node-secret' } });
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
    const env = { DB: db, ADMIN_EMAIL: 'admin@settings-slice.test', ADMIN_PASSWORD: 'admin-password-123',
      DELIVERY_CODE_SECRET: 'settings-slice-worker-secret' };
    raw = (pathname, { method = 'GET', token, body } = {}) => worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method, headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
        ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined }), env);
    admin = await (await raw('/api/auth/login', { method: 'POST',
      body: { identifier: 'admin@settings-slice.test', password: 'admin-password-123' } })).json();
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
  test(`${kind}: settings view hides unknown rows, gates by capability`, async (t) => {
    const s = await setup(kind, t);
    const stamp = new Date().toISOString();
    const seed = s.sqlite.prepare(
      'INSERT INTO system_settings(key,value,updated_by,updated_at) VALUES(?,?,NULL,?)');
    seed.run('ops.note', '{"a":1}', stamp);
    seed.run('incident.kill.money', '{"paused":true,"reason":"حادث"}', stamp);

    const support = await s.register('customer', 'دعم بلا إعدادات');
    s.sqlite.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role='support' WHERE id=?")
      .run(JSON.stringify(['customer', 'support']), support.user.id);
    const supportLogin = await s.req('/api/auth/login', { method: 'POST',
      body: { identifier: support.user.phone, password: 'password123' } });
    assert.equal(supportLogin.status, 200, JSON.stringify(supportLogin.data));
    const customer = await s.register('customer', 'عميل عادي');

    // Support (no settings.view by default) and customers: no view, no write.
    for (const token of [supportLogin.data.token, customer.token]) {
      const view = await s.req('/api/admin/power/settings', { token });
      assert.equal(view.status, 403, `${kind} view gated`);
      const write = await s.req('/api/admin/power/settings', { method: 'POST',
        token, body: { key: 'ops.note', value: { a: 2 }, reason: 'محاولة تعديل' } });
      assert.equal(write.status, 403, `${kind} write gated`);
    }
    const anon = await s.req('/api/admin/power/settings');
    assert.equal(anon.status, 401, `${kind} anonymous rejected`);

    // Plain admin: settings.view by default, settings.manage excluded.
    const view = await s.req('/api/admin/power/settings', { token: s.admin.token });
    assert.equal(view.status, 200, JSON.stringify(view.data));
    assert.deepEqual(view.data.settings, []);
    assert.equal(view.data.hiddenCount, 1, `${kind} unknown counted, incident excluded`);
    assert.equal(view.data.canManage, false);
    assert.ok(!JSON.stringify(view.data).includes('ops.note'),
      `${kind} raw key never returned`);
    const adminWrite = await s.req('/api/admin/power/settings', { method: 'POST',
      token: s.admin.token,
      body: { key: 'ops.note', value: { a: 2 }, reason: 'تعديل بلا صلاحية' } });
    assert.equal(adminWrite.status, 403, `${kind} admin cannot manage by default`);

    // Developer: can manage, reason required, audit kept, response filtered.
    const devSeed = await s.register('customer', 'مطور الإعدادات');
    s.sqlite.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role='developer' WHERE id=?")
      .run(JSON.stringify(['customer', 'developer']), devSeed.user.id);
    const devLogin = await s.req('/api/auth/login', { method: 'POST',
      body: { identifier: devSeed.user.phone, password: 'password123' } });
    assert.equal(devLogin.status, 200, JSON.stringify(devLogin.data));
    const devToken = devLogin.data.token;
    const noReason = await s.req('/api/admin/power/settings', { method: 'POST',
      token: devToken, body: { key: 'ops.note', value: { a: 2 } } });
    assert.equal(noReason.status, 422, `${kind} reason required`);
    const written = await s.req('/api/admin/power/settings', { method: 'POST',
      token: devToken,
      body: { key: 'ops.note', value: { a: 2 }, reason: 'ضبط تشغيلي موثق' } });
    assert.equal(written.status, 200, JSON.stringify(written.data));
    assert.deepEqual(written.data.settings, []);
    assert.equal(written.data.hiddenCount, 1);
    assert.ok(!JSON.stringify(written.data).includes('ops.note'),
      `${kind} write response filtered`);
    const audit = s.sqlite.prepare(
      "SELECT COUNT(*) c FROM audit_log WHERE entity='system_setting' AND entity_id='ops.note' AND action='updated'").get();
    assert.equal(Number(audit.c), 1, `${kind} write audited once`);

    // Incident keys stay on the developer-only path in both runtimes.
    const bypass = await s.req('/api/admin/power/settings', { method: 'POST',
      token: devToken,
      body: { key: 'incident.kill.money', value: { paused: false }, reason: 'تجاوز' } });
    assert.equal(bypass.status, 403, `${kind} incident bypass blocked`);
    assert.equal(bypass.data.code, 'incident_switch_developer_only');
  });
}
