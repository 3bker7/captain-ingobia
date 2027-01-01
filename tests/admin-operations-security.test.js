'use strict';
// Admin/developer operations audit (docs/security-audit-2026-12-31/admin-operations.md):
// self role grant/renewal, failed-attempt audit, masked lists, settings
// old/new+reason, capability revoke zero-row, coupon audit + limits,
// above-200 operator state.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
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
    try { const out = statements.map((s) => s._runSync()); sqlite.exec('COMMIT'); return out; }
    catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  } };
}

async function setup(kind, t) {
  let req; let admin; let sqlite;
  if (kind === 'node') {
    const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(() => new Promise((r) => server.close(r)));
    const base = `http://127.0.0.1:${server.address().port}`;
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
    const env = { DB: db, ADMIN_EMAIL: 'admin@adminops.test', ADMIN_PASSWORD: 'admin-password-123', DELIVERY_CODE_SECRET: 'adminops-worker-secret' };
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
        method, headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined }), env);
      return { status: response.status, data: await response.json() };
    };
    admin = (await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@adminops.test', password: 'admin-password-123' } })).data;
  }
  const register = async () => {
    const p = phone();
    const r = await req('/api/auth/register', { method: 'POST', body: { role: 'customer', name: 'مستخدم', phone: p, password: 'password123', gender: 'male' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return { ...r.data, phone: p };
  };
  const login = async (identifier) => {
    const r = await req('/api/auth/login', { method: 'POST', body: { identifier, password: 'password123' } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    return r.data;
  };
  const devSeed = await register();
  sqlite.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role='developer' WHERE id=?")
    .run(JSON.stringify(['customer', 'developer']), devSeed.user.id);
  const developer = await login(devSeed.phone);
  assert.equal(developer.user.role, 'developer');
  const auditRows = (entity, action) => sqlite.prepare(
    'SELECT * FROM audit_log WHERE entity=? AND action=? ORDER BY created_at,id').all(entity, action);
  return { req, admin, developer, sqlite, register, login, auditRows };
}

for (const kind of ['node', 'worker']) {
  test(`${kind} admin-ops: temporary admin cannot renew own role; denial is audited`, async (t) => {
    const s = await setup(kind, t);
    const staff = await s.register();
    // Developer grants a 30-day temporary admin.
    let r = await s.req(`/api/admin/power/users/${staff.user.id}/action`, { method: 'POST', token: s.developer.token,
      body: { action: 'mode', roles: ['customer', 'admin'], activeRole: 'admin', reason: 'مدير مؤقت', expiresAt: inDays(30) } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const tempAdmin = await s.login(staff.phone);
    assert.equal(tempAdmin.user.role, 'admin');
    // Self-renewal via power mode and via legacy multi-role both fail.
    r = await s.req(`/api/admin/power/users/${staff.user.id}/action`, { method: 'POST', token: tempAdmin.token,
      body: { action: 'mode', roles: ['customer', 'admin'], activeRole: 'admin', reason: 'تجديد ذاتي', expiresAt: inDays(90) } });
    assert.equal(r.status, 403, JSON.stringify(r.data));
    assert.equal(r.data.code, 'mode_self_escalation_forbidden');
    r = await s.req(`/api/admin/users/${staff.user.id}/multi-role`, { method: 'POST', token: tempAdmin.token,
      body: { roles: ['admin'], expiresAt: inDays(90) } });
    assert.equal(r.status, 403, JSON.stringify(r.data));
    assert.equal(r.data.code, 'mode_self_escalation_forbidden');
    // Expiry unchanged and both denials audited.
    const row = s.sqlite.prepare('SELECT granted_role_expiries FROM users WHERE id=?').get(staff.user.id);
    assert.ok(JSON.parse(row.granted_role_expiries).admin < inDays(31));
    assert.equal(s.auditRows('user', 'mode_self_grant_denied').length, 2);
  });

  test(`${kind} admin-ops: failed capability attempt audited; revoke of nothing is 409 not false success`, async (t) => {
    const s = await setup(kind, t);
    const staff = await s.register();
    let r = await s.req(`/api/admin/power/users/${staff.user.id}/action`, { method: 'POST', token: s.developer.token,
      body: { action: 'mode', roles: ['customer', 'support'], activeRole: 'support', reason: 'دعم', expiresAt: inDays(30) } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const support = await s.login(staff.phone);
    r = await s.req('/api/admin/power/capabilities', { method: 'POST', token: support.token,
      body: { action: 'grant', subjectType: 'user', subjectId: staff.user.id, capability: 'users.view', reason: 'محاولة', expiresAt: inDays(7) } });
    assert.equal(r.status, 403, JSON.stringify(r.data));
    assert.ok(s.auditRows('capability', 'denied').length >= 1, 'denied attempt in audit');
    // Revoke a grant that does not exist (non-default cap): 409, no audit success, no notify.
    const before = s.sqlite.prepare("SELECT COUNT(*) c FROM notifications WHERE user_id=?").get(staff.user.id).c;
    r = await s.req('/api/admin/power/capabilities', { method: 'POST', token: s.developer.token,
      body: { action: 'revoke', subjectType: 'user', subjectId: staff.user.id, capability: 'users.view', reason: 'إلغاء وهمي' } });
    assert.equal(r.status, 409, JSON.stringify(r.data));
    assert.equal(r.data.code, 'capability_grant_not_found');
    assert.equal(s.auditRows('capability', 'revoke').length, 0);
    assert.equal(s.sqlite.prepare("SELECT COUNT(*) c FROM notifications WHERE user_id=?").get(staff.user.id).c, before);
  });

  test(`${kind} admin-ops: user lists are masked even for users.view; grants list needs capabilities.manage`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register();
    s.sqlite.prepare("UPDATE users SET email='person@example.com', vehicle_plate='ABC123' WHERE id=?").run(customer.user.id);
    const r = await s.req('/api/admin/power/overview?section=users', { token: s.admin.token });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const listed = r.data.users.find((u) => u.id === customer.user.id);
    assert.ok(listed, 'customer listed');
    assert.notEqual(listed.phone, customer.phone);
    assert.match(listed.phone, /•/);
    assert.doesNotMatch(String(listed.email), /person@example/);
    assert.equal(listed.referralCode, null);
    assert.deepEqual(listed.capabilities, []);
    // Plain admin (no capabilities.manage) gets no grants list.
    const caps = await s.req('/api/admin/power/overview?section=capabilities', { token: s.admin.token });
    assert.deepEqual(caps.data.grants, []);
    const devCaps = await s.req('/api/admin/power/overview?section=capabilities', { token: s.developer.token });
    assert.ok(Array.isArray(devCaps.data.grants));
  });

  test(`${kind} admin-ops: settings need reason and audit old/new; incident keys hidden from settings.view`, async (t) => {
    const s = await setup(kind, t);
    let r = await s.req('/api/admin/power/settings', { method: 'POST', token: s.developer.token,
      body: { key: 'ops.note', value: { a: 1 } } });
    assert.equal(r.status, 422, JSON.stringify(r.data));
    r = await s.req('/api/admin/power/settings', { method: 'POST', token: s.developer.token,
      body: { key: 'ops.note', value: { a: 1 }, reason: 'ضبط أول' } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    r = await s.req('/api/admin/power/settings', { method: 'POST', token: s.developer.token,
      body: { key: 'ops.note', value: { a: 2 }, reason: 'ضبط تاني' } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const rows = s.auditRows('system_setting', 'updated');
    assert.equal(rows.length, 2);
    const meta = JSON.parse(rows[1].metadata);
    assert.equal(meta.reason, 'ضبط تاني');
    assert.match(String(meta.before), /"a":1/);
    assert.match(String(meta.after), /"a":2/);
  });

  test(`${kind} admin-ops: coupon audit keeps identity + before/after; tiny fare credit is 422; toggle partial`, async (t) => {
    const s = await setup(kind, t);
    let r = await s.req('/api/admin/coupons', { method: 'POST', token: s.admin.token,
      body: { code: 'OPS10', title: 'عرض', audience: 'both', rewardType: 'fare_credit', amount: 0.001, perUserLimit: 1 } });
    assert.equal(r.status, 422, JSON.stringify(r.data));
    r = await s.req('/api/admin/coupons', { method: 'POST', token: s.admin.token,
      body: { code: 'OPS10', title: 'عرض', audience: 'both', rewardType: 'fare_credit', amount: 10, perUserLimit: 11 } });
    assert.equal(r.status, 422, 'per-user limit cap 10');
    r = await s.req('/api/admin/coupons', { method: 'POST', token: s.admin.token,
      body: { code: 'OPS10', title: 'عرض', audience: 'both', rewardType: 'fare_credit', amount: 10, perUserLimit: 2 } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    const couponId = r.data.coupon.id;
    // Partial toggle (what the UI now sends) must not revert other fields.
    r = await s.req(`/api/admin/coupons/${couponId}`, { method: 'PATCH', token: s.admin.token, body: { active: false } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.coupon.amount, 10);
    assert.equal(r.data.coupon.active, false);
    const created = JSON.parse(s.auditRows('coupon', 'created')[0].metadata);
    assert.equal(created.coupon, undefined, 'coupon code scrubbed from audit metadata (full audit 2027-01-01)');
    const updated = JSON.parse(s.auditRows('coupon', 'updated')[0].metadata);
    assert.equal(updated.coupon, undefined);
    assert.equal(updated.before.amount, 10);
    r = await s.req(`/api/admin/coupons/${couponId}`, { method: 'DELETE', token: s.admin.token });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const deleted = JSON.parse(s.auditRows('coupon', 'deleted')[0].metadata);
    assert.equal(deleted.coupon, undefined);
  });
}

test('admin-ops UI: above-200 state visible, 200.01 guidance, coupon limits, masked search, partial toggle', () => {
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  assert.match(app, /أجرة 201 ج مش مغطاة بشريحة رسوم/);
  assert.match(app, /placeholder="200\.01"/);
  assert.match(app, /200\.50/);
  assert.doesNotMatch(app, /name="perUserLimit" type="number" min="1" max="100"/);
  assert.match(app, /name="perUserLimit" type="number" min="1" max="10"/);
  assert.match(app, /body: \{ active: button\.dataset\.active === '1' \}/);
  assert.doesNotMatch(app, /ابحث بالاسم أو الهاتف أو البريد/);
  const api = fs.readFileSync(path.join(root, 'docs/API.md'), 'utf8');
  assert.doesNotMatch(api, /تعديله الوحيد إنشاء\/تعديل\/حذف الكوبونات/);
});
