'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
let seq = 88000000;
const phone = () => `010${String(seq++).slice(-8)}`;

function fakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(read('worker/schema.sql'));
  const prepare = (sql) => {
    let params = [];
    const statement = {
      bind(...values) { params = values.map((v) => (v === undefined ? null : v)); return statement; },
      async first() { return sqlite.prepare(sql).get(...params) || null; },
      async all() { return { results: sqlite.prepare(sql).all(...params) }; },
      async run() {
        const r = sqlite.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(r.changes || 0) } };
      },
      _runSync() {
        const r = sqlite.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(r.changes || 0) } };
      },
    };
    return statement;
  };
  return { sqlite, prepare, async batch(statements) {
    sqlite.exec('BEGIN IMMEDIATE');
    try {
      const results = statements.map((s) => s._runSync());
      sqlite.exec('COMMIT');
      return results;
    } catch (e) { sqlite.exec('ROLLBACK'); throw e; }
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
        headers: { 'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined });
      return { status: response.status, data: await response.json() };
    };
    admin = (await req('/api/auth/login', { method: 'POST',
      body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } })).data;
    sqlite = server.db;
  } else {
    const worker = await import('../worker/src/index.js');
    const db = fakeD1(); sqlite = db.sqlite;
    const env = { DB: db, ADMIN_EMAIL: 'admin@admin-dev.test',
      ADMIN_PASSWORD: 'admin-password-123' };
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
        method,
        headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined }), env);
      return { status: response.status, data: await response.json() };
    };
    admin = (await req('/api/auth/login', { method: 'POST',
      body: { identifier: 'admin@admin-dev.test', password: 'admin-password-123' } })).data;
  }
  const register = async (role = 'customer', name = 'مستخدم') => {
    const p = phone();
    const r = await req('/api/auth/register', { method: 'POST', body: {
      role, name, phone: p, password: 'password123', gender: 'male',
      ...(role === 'captain' ? { vehicleType: 'taxi' } : {}) } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return { ...r.data, phone: p };
  };
  const makeSupport = async (user) => {
    const r = await req(`/api/admin/power/users/${user.user.id}/action`, {
      method: 'POST', token: admin.token,
      body: { action: 'mode', roles: ['customer', 'support'], activeRole: 'support',
        reason: 'تعيين دعم',
        expiresAt: new Date(Date.now() + 30 * 86400000).toISOString() } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    return (await req('/api/auth/login', { method: 'POST',
      body: { identifier: user.phone, password: 'password123' } })).data;
  };
  return { req, admin, sqlite, register, makeSupport };
}

for (const kind of ['node', 'worker']) {
  test(`${kind}: admin user/captain search is server-side, paginated, no limited-view oracle`, async (t) => {
    const s = await setup(kind, t);
    const needle = await s.register('captain', 'كابتن إبرة قديم');
    const support = await s.makeSupport(await s.register('customer', 'موظف دعم'));
    // 55 newer customers push the needle beyond the first loaded page.
    const insert = s.sqlite.prepare(`INSERT INTO users(id,role,name,phone,email,password_hash,status,created_at)
      VALUES(?,?,?,?,?,'x','active',?)`);
    for (let i = 0; i < 55; i += 1) {
      insert.run(`usr_filler_${kind}_${i}`, 'customer', `عميل حشو ${i}`,
        `011${String(20000000 + i)}`, null,
        new Date(Date.now() + (i + 1) * 60000).toISOString());
    }
    const overview = (token, params) => s.req(
      `/api/admin/power/overview?section=users&usersLimit=50&${params}`, { token });

    // First page alone does not contain the needle; server search finds it.
    let r = await overview(s.admin.token, '');
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.ok(!r.data.users.some((u) => u.id === needle.user.id), 'needle beyond page one');
    assert.ok(r.data.pagination.users.total >= 57);
    r = await overview(s.admin.token, `usersQuery=${encodeURIComponent('ابره')}`);
    assert.equal(r.data.pagination.users.total, 1);
    assert.equal(r.data.users[0].id, needle.user.id);
    // Full users.view may search by phone; list stays masked.
    r = await overview(s.admin.token, `usersQuery=${encodeURIComponent(needle.phone)}`);
    assert.equal(r.data.pagination.users.total, 1);
    assert.ok(!String(r.data.users[0].phone).includes(needle.phone.slice(3, 8)),
      'list phone remains masked');
    // Captain role filter + Arabic role word.
    r = await overview(s.admin.token,
      `usersRole=captain&usersQuery=${encodeURIComponent('كابتن')}`);
    assert.ok(r.data.users.length >= 1);
    assert.ok(r.data.users.every((u) => u.role === 'captain'
      || (u.grantedRoles || []).includes('captain')));
    assert.ok(r.data.users.some((u) => u.id === needle.user.id));
    // Pagination over search results reaches older matches without overlap.
    r = await overview(s.admin.token, `usersQuery=${encodeURIComponent('حشو')}`);
    assert.equal(r.data.pagination.users.total, 55);
    assert.equal(r.data.users.length, 50);
    assert.equal(r.data.pagination.users.hasMore, true);
    const firstIds = new Set(r.data.users.map((u) => u.id));
    r = await overview(s.admin.token,
      `usersQuery=${encodeURIComponent('حشو')}&usersCursor=${encodeURIComponent(r.data.pagination.users.nextCursor)}`);
    assert.equal(r.data.users.length, 5);
    assert.ok(r.data.users.every((u) => !firstIds.has(u.id)));
    // Invalid role is a named 422, never a silent empty list.
    r = await overview(s.admin.token, 'usersRole=superuser');
    assert.equal(r.status, 422); assert.equal(r.data.code, 'invalid_users_role');
    // Support (users.view_limited) can search names but phone is no oracle.
    r = await overview(support.token, `usersQuery=${encodeURIComponent('ابره')}`);
    assert.equal(r.data.pagination.users.total, 1);
    r = await overview(support.token, `usersQuery=${encodeURIComponent(needle.phone)}`);
    assert.equal(r.data.pagination.users.total, 0, 'limited view cannot confirm a phone');
    // Support never sees coupons.
    r = await s.req('/api/admin/coupons', { token: support.token });
    assert.equal(r.status, 403); assert.equal(r.data.code, 'coupon_support_forbidden');
  });
}

test('admin/developer UI: server search wiring, no default captain, phone-simple capabilities', () => {
  const app = read('public/app.js');
  const css = read('public/styles.css');
  assert.match(app, /scheduleAdminUserSearch\('users'\)/);
  assert.match(app, /scheduleAdminUserSearch\('captains'\)/);
  assert.match(app, /scheduleAdminUserSearch\('capability'\)/);
  assert.match(app, /params\.set\('usersQuery', query\)/);
  assert.match(app, /params\.set\('usersRole', 'captain'\)/);
  assert.match(app, /بندوّر في كل الكباتن/);
  assert.doesNotMatch(app, /captains\[0\] \|\| null/);
  assert.match(app, /Never default to the first loaded captain/);
  // Capability flow is stepwise cards/switches, not a wide table.
  assert.match(app, /ثلاث خطوات: اختر مين، حدد المدة والسبب، شغّل أو اقفل/);
  assert.doesNotMatch(app, /<table[^>]*capabilit/);
  assert.match(css, /\.capability-row\{[^}]*min-height:76px/);
  assert.match(css, /\.power-user-row\{flex-wrap:wrap\}/);
});
