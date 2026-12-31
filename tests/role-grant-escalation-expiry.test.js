'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');

const root = path.join(__dirname, '..');
let seq = 66000000;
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
    const env = { DB: db, ADMIN_EMAIL: 'admin@escalation.test', ADMIN_PASSWORD: 'admin-password-123', DELIVERY_CODE_SECRET: 'escalation-worker-secret' };
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
        method, headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined }), env);
      return { status: response.status, data: await response.json() };
    };
    admin = (await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@escalation.test', password: 'admin-password-123' } })).data;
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
  // A pre-existing permanent developer (seeded, as production Ahmed is):
  // the only actor allowed to grant developer or permanent privileged roles.
  const devSeed = await register();
  sqlite.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role='developer' WHERE id=?")
    .run(JSON.stringify(['customer', 'developer']), devSeed.user.id);
  const developer = await login(devSeed.phone);
  assert.equal(developer.user.role, 'developer');
  return { req, admin, developer, sqlite, register, login };
}

for (const kind of ['node', 'worker']) {
  test(`${kind}: non-developer cannot grant developer; new privileged roles need explicit expiry; permanent null is developer-only`, async (t) => {
    const s = await setup(kind, t);
    const staff = await s.register();
    const mode = (token, targetId, body) => s.req(`/api/admin/power/users/${targetId}/action`,
      { method: 'POST', token, body: { action: 'mode', reason: 'اختبار منح الأدوار', ...body } });
    const multi = (token, targetId, body) => s.req(`/api/admin/users/${targetId}/multi-role`,
      { method: 'POST', token, body });

    // Admin cannot grant developer to anyone, including themselves, on
    // either endpoint — even with a valid temporary expiry.
    let r = await multi(s.admin.token, staff.user.id, { roles: ['developer'], expiresAt: inDays(30) });
    assert.equal(r.status, 403, JSON.stringify(r.data)); assert.equal(r.data.code, 'developer_grant_forbidden');
    r = await multi(s.admin.token, s.admin.user.id, { roles: ['admin', 'developer'], expiresAt: inDays(30) });
    assert.equal(r.status, 403); assert.equal(r.data.code, 'developer_grant_forbidden');
    r = await mode(s.admin.token, staff.user.id, { roles: ['customer', 'developer'], activeRole: 'developer', expiresAt: inDays(30) });
    assert.equal(r.status, 403); assert.equal(r.data.code, 'developer_grant_forbidden');
    r = await mode(s.admin.token, s.admin.user.id, { roles: ['admin', 'developer'], activeRole: 'developer', expiresAt: inDays(30) });
    assert.equal(r.status, 403); assert.equal(r.data.code, 'developer_grant_forbidden');
    assert.ok(!s.sqlite.prepare('SELECT granted_roles FROM users WHERE id=?').get(staff.user.id).granted_roles?.includes('developer'));

    // A NEW privileged role without an explicit expiry decision is refused
    // on both endpoints (support and admin alike).
    r = await mode(s.admin.token, staff.user.id, { roles: ['customer', 'support'], activeRole: 'support' });
    assert.equal(r.status, 422); assert.equal(r.data.code, 'role_grant_expiry_required');
    r = await multi(s.admin.token, staff.user.id, { roles: ['support'] });
    assert.equal(r.status, 422); assert.equal(r.data.code, 'role_grant_expiry_required');
    const adminCandidate = await s.register();
    r = await mode(s.admin.token, adminCandidate.user.id, { roles: ['customer', 'admin'], activeRole: 'admin' });
    assert.equal(r.status, 422); assert.equal(r.data.code, 'role_grant_expiry_required');

    // Permanent (explicit null) privileged grants are developer-only.
    r = await mode(s.admin.token, staff.user.id, { roles: ['customer', 'support'], activeRole: 'support', expiresAt: null });
    assert.equal(r.status, 403); assert.equal(r.data.code, 'role_grant_permanent_developer_only');
    r = await multi(s.admin.token, staff.user.id, { roles: ['support'], roleExpiresAt: { support: null } });
    assert.equal(r.status, 403); assert.equal(r.data.code, 'role_grant_permanent_developer_only');

    // Admin CAN grant a dated temporary support role (≤90 days).
    const supportExpiry = inDays(30);
    r = await mode(s.admin.token, staff.user.id, { roles: ['customer', 'support'], activeRole: 'support', expiresAt: supportExpiry });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.user.grantedRoleExpiries.support, supportExpiry);
    assert.equal(r.data.user.baseRole, 'customer');

    // Reshape without expiry preserves the exact date: no implicit
    // extension and no silent conversion to permanent.
    r = await mode(s.admin.token, staff.user.id, { roles: ['customer', 'support'], activeRole: 'support' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.user.grantedRoleExpiries.support, supportExpiry, 'expiry preserved exactly');
    r = await multi(s.admin.token, staff.user.id, { roles: ['support'] });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.user.grantedRoleExpiries.support, supportExpiry, 'multi-role reshape preserves expiry');

    // Converting that temporary grant to permanent still needs a developer.
    r = await mode(s.admin.token, staff.user.id, { roles: ['customer', 'support'], activeRole: 'support', roleExpiresAt: { support: null } });
    assert.equal(r.status, 403); assert.equal(r.data.code, 'role_grant_permanent_developer_only');

    // An explicit new date is an explicit extension, still capped at 90d.
    const extended = inDays(60);
    r = await mode(s.admin.token, staff.user.id, { roles: ['customer', 'support'], activeRole: 'support', expiresAt: extended });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.user.grantedRoleExpiries.support, extended);
    r = await mode(s.admin.token, staff.user.id, { roles: ['customer', 'support'], activeRole: 'support', expiresAt: inDays(91) });
    assert.equal(r.status, 422); assert.equal(r.data.code, 'role_grant_expiry_too_long');

    // Temporary admin grant by admin: base stays customer, and afterwards
    // only a developer may reshape that admin-holding account.
    r = await mode(s.admin.token, adminCandidate.user.id, { roles: ['customer', 'admin'], activeRole: 'admin', expiresAt: inDays(30) });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.user.baseRole, 'customer');
    assert.ok(r.data.user.grantedRoleExpiries.admin);
    r = await mode(s.admin.token, adminCandidate.user.id, { roles: ['customer'], activeRole: 'customer' });
    assert.equal(r.status, 403); assert.equal(r.data.code, 'mode_admin_target_forbidden');
    r = await multi(s.admin.token, adminCandidate.user.id, { enabled: false });
    assert.equal(r.status, 403); assert.equal(r.data.code, 'mode_admin_target_forbidden');

    // Developer grants developer permanently with explicit null; the
    // existing temporary support expiry is preserved untouched.
    r = await mode(s.developer.token, staff.user.id, {
      roles: ['customer', 'support', 'developer'], activeRole: 'developer',
      roleExpiresAt: { developer: null },
    });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.ok(r.data.user.grantedRoles.includes('developer'));
    assert.equal(r.data.user.grantedRoleExpiries.developer, undefined);
    assert.equal(r.data.user.grantedRoleExpiries.support, extended);
    const staffLogin = await s.login(staff.phone);
    assert.equal(staffLogin.user.role, 'developer');

    // Even a developer must decide explicitly for a NEW privileged role:
    // no expiry and no null means refused; explicit null means permanent.
    const fresh = await s.register();
    r = await multi(s.developer.token, fresh.user.id, { roles: ['developer'] });
    assert.equal(r.status, 422); assert.equal(r.data.code, 'role_grant_expiry_required');
    r = await multi(s.developer.token, fresh.user.id, { roles: ['support'], roleExpiresAt: { support: null } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(r.data.user.grantedRoleExpiries, {}, 'developer permanent support grant');
    r = await multi(s.developer.token, fresh.user.id, { roles: ['support', 'developer'], roleExpiresAt: { developer: null } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.ok(r.data.user.grantedRoles.includes('developer'));

    // An expired privileged grant is a NEW grant again: omitting expiry
    // must not resurrect it.
    const expired = await s.register();
    r = await mode(s.admin.token, expired.user.id, { roles: ['customer', 'support'], activeRole: 'support', expiresAt: inDays(7) });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    s.sqlite.prepare('UPDATE users SET granted_role_expiries=? WHERE id=?')
      .run(JSON.stringify({ support: inDays(-1) }), expired.user.id);
    r = await mode(s.admin.token, expired.user.id, { roles: ['customer', 'support'], activeRole: 'support' });
    assert.equal(r.status, 422); assert.equal(r.data.code, 'role_grant_expiry_required');

    // Non-privileged additional roles (captain) need no expiry decision.
    const captain = await s.register();
    r = await mode(s.admin.token, captain.user.id, { roles: ['customer', 'captain'], activeRole: 'captain' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(r.data.user.grantedRoleExpiries, {});
  });
}
