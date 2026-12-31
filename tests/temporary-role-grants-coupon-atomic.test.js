'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');
let seq = 77000000;
const phone = () => `010${String(seq++).slice(-8)}`;
const inDays = (days) => new Date(Date.now() + days * 86400000).toISOString();
const NATIVE = { 'X-Ingobia-Client': 'android' };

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
  const db = { sqlite, prepare, beforeBatch: null, async batch(statements) {
    // Race hook: mutate the DB after the handler's pre-checks, immediately
    // before the atomic batch lands (simulates a concurrent admin edit).
    if (db.beforeBatch) { const hook = db.beforeBatch; db.beforeBatch = null; hook(sqlite); }
    sqlite.exec('BEGIN IMMEDIATE');
    try { const results = statements.map((s) => s._runSync()); sqlite.exec('COMMIT'); return results; }
    catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  } };
  return db;
}

async function setup(kind, t) {
  let req; let admin; let sqlite; let db = null;
  if (kind === 'node') {
    const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(() => new Promise((r) => server.close(r)));
    const base = `http://127.0.0.1:${server.address().port}`;
    req = async (pathname, { method = 'GET', token, body, headers = {} } = {}) => {
      const response = await fetch(`${base}${pathname}`, { method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined });
      return { status: response.status, data: await response.json() };
    };
    admin = (await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } })).data;
    sqlite = server.db;
  } else {
    const worker = await import('../worker/src/index.js');
    db = fakeD1(); sqlite = db.sqlite;
    const env = { DB: db, ADMIN_EMAIL: 'admin@roles.test', ADMIN_PASSWORD: 'admin-password-123', DELIVERY_CODE_SECRET: 'roles-worker-secret' };
    req = async (pathname, { method = 'GET', token, body, headers = {} } = {}) => {
      const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
        method, headers: { 'Content-Type': 'application/json',
          ...(headers['X-Ingobia-Client'] ? {} : { Origin: 'https://ingobia.pages.dev' }),
          ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined }), env);
      return { status: response.status, data: await response.json() };
    };
    admin = (await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@roles.test', password: 'admin-password-123' } })).data;
  }
  const register = async () => {
    const p = phone();
    const r = await req('/api/auth/register', { method: 'POST', body: { role: 'customer', name: 'مستخدم', phone: p, password: 'password123', gender: 'male' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return { ...r.data, phone: p };
  };
  const login = async (identifier, headers = {}) => {
    const r = await req('/api/auth/login', { method: 'POST', headers, body: { identifier, password: 'password123' } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    return r.data;
  };
  return { req, admin, sqlite, db, register, login };
}

for (const kind of ['node', 'worker']) {
  test(`${kind}: temporary role grant expiry demotes active_role and sessions, account stays signed in`, async (t) => {
    const s = await setup(kind, t);
    const staff = await s.register();
    const mode = (body) => s.req(`/api/admin/power/users/${staff.user.id}/action`, { method: 'POST', token: s.admin.token,
      body: { action: 'mode', reason: 'منح مؤقت للاختبار', ...body } });

    // Invalid / over-long temporary grants are rejected.
    let r = await mode({ roles: ['customer', 'support'], activeRole: 'support', expiresAt: inDays(-1) });
    assert.equal(r.status, 422); assert.equal(r.data.code, 'role_grant_expiry_invalid');
    r = await mode({ roles: ['customer', 'support'], activeRole: 'support', expiresAt: inDays(91) });
    assert.equal(r.status, 422); assert.equal(r.data.code, 'role_grant_expiry_too_long');

    // Temporary support grant: base stays customer, expiry is exposed.
    const expiresAt = inDays(30);
    r = await mode({ roles: ['customer', 'support'], activeRole: 'support', expiresAt });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.user.baseRole, 'customer');
    assert.equal(r.data.user.role, 'support');
    assert.ok(r.data.user.grantedRoles.includes('support'));
    assert.equal(r.data.user.grantedRoleExpiries.support, expiresAt);

    // A reshape without expiresAt preserves the temporary grant instead of
    // silently extending it to permanent.
    r = await mode({ roles: ['customer', 'support'], activeRole: 'support' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.user.grantedRoleExpiries.support, expiresAt, 'expiry preserved on reshape');

    // Two live device sessions sitting in the temporary role.
    const native = await s.login(staff.phone, NATIVE);
    assert.equal(native.user.role, 'support');
    assert.ok(native.refreshToken, 'native refresh issued');
    const browser = await s.login(staff.phone);
    assert.equal(browser.user.role, 'support');
    assert.deepEqual(
      s.sqlite.prepare('SELECT active_role FROM sessions WHERE user_id=? ORDER BY created_at').all(staff.user.id).map((x) => x.active_role),
      ['support', 'support']);

    // The grant expires while both sessions are live.
    s.sqlite.prepare('UPDATE users SET granted_role_expiries=? WHERE id=?')
      .run(JSON.stringify({ support: inDays(-1) }), staff.user.id);

    // Refresh demotes to the base role and keeps the account signed in.
    r = await s.req('/api/auth/refresh', { method: 'POST', headers: NATIVE, body: { refreshToken: native.refreshToken } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.user.role, 'customer');
    assert.ok(!r.data.user.grantedRoles.includes('support'));
    assert.deepEqual(r.data.user.grantedRoleExpiries, {});
    assert.deepEqual(r.data.user.capabilities, []);

    // The other session is demoted in place too (not signed out).
    r = await s.req('/api/me', { token: browser.token });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.user.role, 'customer');
    const sessions = await s.req('/api/me/sessions', { token: browser.token });
    assert.ok(sessions.data.sessions.length >= 2);
    assert.ok(sessions.data.sessions.every((x) => x.activeRole === 'customer'), 'all sessions demoted');
    const row = s.sqlite.prepare('SELECT role, active_role, granted_roles, granted_role_expiries FROM users WHERE id=?').get(staff.user.id);
    assert.equal(row.role, 'customer');
    assert.equal(row.active_role, 'customer');
    assert.ok(!JSON.parse(row.granted_roles).includes('support'), 'expired role pruned from granted_roles');
    assert.equal(row.granted_role_expiries, null);
    assert.ok(s.sqlite.prepare("SELECT id FROM audit_log WHERE entity='user' AND entity_id=? AND action='role_grant_expired'").get(staff.user.id),
      'expiry audited');

    // No way back into the expired role, and privileged routes stay closed.
    r = await s.req('/api/me/active-role', { method: 'POST', token: browser.token, body: { role: 'support' } });
    assert.equal(r.status, 403); assert.equal(r.data.code, 'role_switch_not_granted');
    r = await s.req('/api/admin/power/overview', { token: browser.token });
    assert.equal(r.status, 403);

    // Per-role expiry: support temporary, captain permanent. Only the
    // expired role falls away; the permanent one and its session survive.
    r = await mode({ roles: ['customer', 'support', 'captain'], activeRole: 'captain',
      roleExpiresAt: { support: inDays(5), captain: null } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(Object.keys(r.data.user.grantedRoleExpiries), ['support']);
    const captain = await s.login(staff.phone);
    assert.equal(captain.user.role, 'captain');
    s.sqlite.prepare('UPDATE users SET granted_role_expiries=? WHERE id=?')
      .run(JSON.stringify({ support: inDays(-1) }), staff.user.id);
    r = await s.req('/api/me', { token: captain.token });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.user.role, 'captain', 'permanent role survives partial expiry');
    assert.ok(r.data.user.grantedRoles.includes('captain'));
    assert.ok(!r.data.user.grantedRoles.includes('support'));

    // Multi-role endpoint also carries temporary grants; expiry at login
    // lands on the base role.
    const other = await s.register();
    r = await s.req(`/api/admin/users/${other.user.id}/multi-role`, { method: 'POST', token: s.admin.token,
      body: { roles: ['support'], expiresAt: inDays(7) } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.ok(r.data.user.grantedRoleExpiries.support);
    s.sqlite.prepare("UPDATE users SET active_role='support', granted_role_expiries=? WHERE id=?")
      .run(JSON.stringify({ support: inDays(-1) }), other.user.id);
    const demoted = await s.login(other.phone);
    assert.equal(demoted.user.role, 'customer');
    assert.equal(s.sqlite.prepare('SELECT active_role FROM users WHERE id=?').get(other.user.id).active_role, 'customer');
  });

  test(`${kind}: coupon starts/expires enforced at redemption`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register();
    const stamp = new Date().toISOString();
    const insertCoupon = (id, code, startsAt, expiresAt) => s.sqlite.prepare(
      `INSERT INTO coupons(id,code,title,audience,reward_type,amount,max_redemptions,per_user_limit,starts_at,expires_at,active,redemption_count,created_by,created_at,updated_at)
       VALUES(?,?,?,'both','fare_credit',10,NULL,5,?,?,1,0,?,?,?)`)
      .run(id, code, 'كوبون اختبار', startsAt, expiresAt, s.admin.user.id, stamp, stamp);
    const redeem = (code, key) => s.req('/api/me/coupons/redeem', { method: 'POST', token: customer.token,
      body: { code, idempotencyKey: key } });
    const balance = () => s.sqlite.prepare('SELECT fare_credit_balance FROM users WHERE id=?').get(customer.user.id).fare_credit_balance;
    const redemptionCount = (id) => s.sqlite.prepare('SELECT redemption_count FROM coupons WHERE id=?').get(id).redemption_count;

    insertCoupon(`cpn_expired_${kind}`, `EXPIRED${kind.toUpperCase()}`, inDays(-10), inDays(-1));
    let r = await redeem(`EXPIRED${kind.toUpperCase()}`, `${kind}-expired-1`);
    assert.equal(r.status, 409, JSON.stringify(r.data)); assert.equal(r.data.code, 'coupon_expired');
    insertCoupon(`cpn_future_${kind}`, `FUTURE${kind.toUpperCase()}`, inDays(1), inDays(30));
    r = await redeem(`FUTURE${kind.toUpperCase()}`, `${kind}-future-1`);
    assert.equal(r.status, 409, JSON.stringify(r.data)); assert.equal(r.data.code, 'coupon_not_started');
    assert.equal(balance(), 0);
    assert.equal(s.sqlite.prepare('SELECT COUNT(*) c FROM coupon_redemptions WHERE user_id=?').get(customer.user.id).c, 0);
    assert.equal(s.sqlite.prepare("SELECT COUNT(*) c FROM ledger WHERE user_id=? AND type LIKE 'coupon_%'").get(customer.user.id).c, 0);

    if (kind === 'worker') {
      // Race: coupon valid at the JS pre-check, then an admin edit expires /
      // postpones / re-audiences it before the D1 batch lands. The guard
      // inside INSERT ... SELECT must reject every one with no reward.
      insertCoupon('cpn_race', 'RACEWORKER', inDays(-1), inDays(30));
      s.db.beforeBatch = (sqlite) => sqlite.prepare("UPDATE coupons SET expires_at=? WHERE id='cpn_race'").run(inDays(-1));
      r = await redeem('RACEWORKER', 'worker-race-expire');
      assert.equal(r.status, 409, JSON.stringify(r.data)); assert.equal(r.data.code, 'coupon_expired');
      s.sqlite.prepare("UPDATE coupons SET expires_at=? WHERE id='cpn_race'").run(inDays(30));
      s.db.beforeBatch = (sqlite) => sqlite.prepare("UPDATE coupons SET starts_at=? WHERE id='cpn_race'").run(inDays(1));
      r = await redeem('RACEWORKER', 'worker-race-start');
      assert.equal(r.status, 409, JSON.stringify(r.data)); assert.equal(r.data.code, 'coupon_not_started');
      s.sqlite.prepare("UPDATE coupons SET starts_at=? WHERE id='cpn_race'").run(inDays(-1));
      s.db.beforeBatch = (sqlite) => sqlite.prepare("UPDATE coupons SET audience='captain' WHERE id='cpn_race'").run();
      r = await redeem('RACEWORKER', 'worker-race-audience');
      assert.equal(r.status, 403, JSON.stringify(r.data));
      assert.equal(balance(), 0, 'no reward from raced coupon');
      assert.equal(redemptionCount('cpn_race'), 0);
      assert.equal(s.sqlite.prepare('SELECT COUNT(*) c FROM coupon_redemptions WHERE user_id=?').get(customer.user.id).c, 0);
      s.sqlite.prepare("UPDATE coupons SET audience='both' WHERE id='cpn_race'").run();
      r = await redeem('RACEWORKER', 'worker-race-ok');
      assert.equal(r.status, 200, JSON.stringify(r.data));
      assert.equal(balance(), 10);
      assert.equal(redemptionCount('cpn_race'), 1);
      const ledger = s.sqlite.prepare("SELECT type, amount, metadata FROM ledger WHERE user_id=? AND type='coupon_fare_credit'").get(customer.user.id);
      assert.equal(ledger.amount, 10);
      assert.equal(JSON.parse(ledger.metadata).platformFunded, true);
    } else {
      insertCoupon('cpn_ok_node', 'OKNODE', inDays(-1), inDays(30));
      r = await redeem('OKNODE', 'node-ok-1');
      assert.equal(r.status, 200, JSON.stringify(r.data));
      assert.equal(balance(), 10);
    }
  });
}

test('temporary role grant + coupon atomic guards are wired in schema, migration, UI and Worker SQL', () => {
  const worker = fs.readFileSync(path.join(root, 'worker/src/index.js'), 'utf8');
  assert.match(worker, /INSERT INTO coupon_redemptions\(id,coupon_id,user_id,reward_type,amount,idempotency_key,created_at\)\s*\n\s*SELECT \?, id, \?, reward_type, amount, \?, \? FROM coupons/);
  assert.match(worker, /\(starts_at IS NULL OR starts_at <= \?\)/);
  assert.match(worker, /\(expires_at IS NULL OR expires_at > \?\)/);
  for (const file of ['worker/schema.sql', 'db/schema.sql', 'worker/migrations/0022_temporary_role_grants.sql']) {
    assert.match(fs.readFileSync(path.join(root, file), 'utf8'), /granted_role_expiries/, file);
  }
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  assert.match(app, /power-mode-expires/);
  assert.match(app, /grantedRoleExpiries/);
  // Cumulative support fee cap already implemented locally; verify its
  // guard + coverage exist instead of duplicating the implementation.
  const capabilityTest = fs.readFileSync(path.join(root, 'tests/capability-fee-coupon-security.test.js'), 'utf8');
  assert.match(capabilityTest, /cumulative support fee cap/);
  assert.match(worker, /supportMaxRelief/);
});
