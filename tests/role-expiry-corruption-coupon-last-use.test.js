'use strict';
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
    const env = { DB: db, ADMIN_EMAIL: 'admin@corrupt.test', ADMIN_PASSWORD: 'admin-password-123', DELIVERY_CODE_SECRET: 'corrupt-worker-secret' };
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
        method, headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined }), env);
      return { status: response.status, data: await response.json() };
    };
    admin = (await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@corrupt.test', password: 'admin-password-123' } })).data;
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
  return { req, admin, sqlite, register, login };
}

for (const kind of ['node', 'worker']) {
  test(`${kind}: corrupt role-expiry record fails closed, intended permanent stays`, async (t) => {
    const s = await setup(kind, t);
    // Fresh account per scenario: repeated logins for one identity would
    // (correctly) trip the login rate limit.
    const makeStaff = async () => {
      const staff = await s.register();
      const mode = (body) => s.req(`/api/admin/power/users/${staff.user.id}/action`, { method: 'POST', token: s.admin.token,
        body: { action: 'mode', reason: 'اختبار تلف انتهاء الأدوار', ...body } });
      const r = await mode({ roles: ['customer', 'support', 'captain'], activeRole: 'support',
        roleExpiresAt: { support: inDays(30), captain: null } });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      assert.equal(r.data.user.role, 'support');
      const session = await s.login(staff.phone);
      assert.equal(session.user.role, 'support');
      const setExpiries = (value) => s.sqlite.prepare('UPDATE users SET granted_role_expiries=? WHERE id=?').run(value, staff.user.id);
      return { staff, mode, session, setExpiries };
    };

    // Whole-record corruption closes EVERY additional role (support and the
    // permanent captain alike: a damaged record cannot prove permanence),
    // demotes the live session to the base role, and prunes + audits.
    for (const corrupt of ['{', '', '[]', '"support"', '123', 'true']) {
      const { staff, session, setExpiries } = await makeStaff();
      setExpiries(corrupt);
      const r = await s.req('/api/me', { token: session.token });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      assert.equal(r.data.user.role, 'customer', `corrupt=${JSON.stringify(corrupt)} demotes to base`);
      assert.ok(!r.data.user.grantedRoles.includes('support'), `corrupt=${JSON.stringify(corrupt)} closes support`);
      assert.ok(!r.data.user.grantedRoles.includes('captain'), `corrupt=${JSON.stringify(corrupt)} closes captain`);
      assert.deepEqual(r.data.user.capabilities, []);
      const back = await s.req('/api/me/active-role', { method: 'POST', token: session.token, body: { role: 'support' } });
      assert.equal(back.status, 403);
      const row = s.sqlite.prepare('SELECT granted_roles, granted_role_expiries, active_role FROM users WHERE id=?').get(staff.user.id);
      assert.ok(!JSON.parse(row.granted_roles || '[]').includes('support'), 'corrupt grant pruned from granted_roles');
      assert.equal(row.active_role, 'customer');
      assert.ok(s.sqlite.prepare("SELECT id FROM audit_log WHERE entity='user' AND entity_id=? AND action='role_grant_expired'").get(staff.user.id),
        'corruption prune audited');
    }

    // Per-role invalid values close only that role; a valid future expiry
    // and an absent key (intended permanent) for other roles survive.
    for (const invalid of [123, null, '', 'zzzz', true, {}, []]) {
      const { session, setExpiries } = await makeStaff();
      setExpiries(JSON.stringify({ support: invalid, captain: inDays(30) }));
      const r = await s.req('/api/me', { token: session.token });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      assert.ok(!r.data.user.grantedRoles.includes('support'), `invalid=${JSON.stringify(invalid)} closes support`);
      assert.ok(r.data.user.grantedRoles.includes('captain'), `invalid=${JSON.stringify(invalid)} keeps valid captain`);
      assert.equal(r.data.user.role, 'customer', 'session demotes to base role, surviving grant stays switchable');
    }
    // Absent captain key = intended permanent captain, even while the
    // support entry beside it is invalid.
    {
      const { session, setExpiries } = await makeStaff();
      setExpiries(JSON.stringify({ support: 'not-a-date' }));
      const r = await s.req('/api/me', { token: session.token });
      assert.ok(!r.data.user.grantedRoles.includes('support'));
      assert.ok(r.data.user.grantedRoles.includes('captain'), 'absent key stays permanent');
    }

    // Intended permanent representations are NOT corruption: NULL column
    // and empty object keep every granted role.
    for (const permanent of [null, '{}']) {
      const { session, setExpiries } = await makeStaff();
      setExpiries(permanent);
      const r = await s.req('/api/me', { token: session.token });
      assert.equal(r.data.user.role, 'support', `permanent=${JSON.stringify(permanent)} keeps support`);
      assert.ok(r.data.user.grantedRoles.includes('captain'));
    }

    // A reshape must not silently rewrite a corrupt record as permanent:
    // it demands an explicit decision, then accepts explicit null.
    {
      const { mode, setExpiries } = await makeStaff();
      setExpiries('{');
      let r = await mode({ roles: ['customer', 'captain'], activeRole: 'captain' });
      assert.equal(r.status, 422, JSON.stringify(r.data));
      assert.equal(r.data.code, 'role_grant_expiry_invalid');
      r = await mode({ roles: ['customer', 'captain'], activeRole: 'captain', roleExpiresAt: { captain: null } });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      assert.ok(r.data.user.grantedRoles.includes('captain'));
    }
  });

  test(`${kind}: only one concurrent redemption can consume the last coupon use`, async (t) => {
    const s = await setup(kind, t);
    const stamp = new Date().toISOString();
    const insertCoupon = (id, code, maxRedemptions, perUserLimit) => s.sqlite.prepare(
      `INSERT INTO coupons(id,code,title,audience,reward_type,amount,max_redemptions,per_user_limit,starts_at,expires_at,active,redemption_count,created_by,created_at,updated_at)
       VALUES(?,?,?,'both','fare_credit',10,?,?,?,?,1,0,?,?,?)`)
      .run(id, code, 'كوبون آخر استخدام', maxRedemptions, perUserLimit, inDays(-1), inDays(30), s.admin.user.id, stamp, stamp);
    const redeem = (user, code, key) => s.req('/api/me/coupons/redeem', { method: 'POST', token: user.token, body: { code, idempotencyKey: key } });
    const counts = (couponId) => ({
      count: s.sqlite.prepare('SELECT redemption_count FROM coupons WHERE id=?').get(couponId).redemption_count,
      rows: s.sqlite.prepare('SELECT COUNT(*) c FROM coupon_redemptions WHERE coupon_id=?').get(couponId).c,
      ledger: s.sqlite.prepare("SELECT COUNT(*) c FROM ledger WHERE type='coupon_fare_credit' AND metadata LIKE ?").get(`%"couponId":"${couponId}"%`).c,
    });

    // Last global use, two different customers at once.
    const a = await s.register(); const b = await s.register();
    insertCoupon(`cpn_last_${kind}`, `LAST${kind.toUpperCase()}`, 1, 5);
    let results = await Promise.all([redeem(a, `LAST${kind.toUpperCase()}`, `${kind}-last-a`), redeem(b, `LAST${kind.toUpperCase()}`, `${kind}-last-b`)]);
    assert.deepEqual(results.map((x) => x.status).sort(), [200, 409], JSON.stringify(results.map((x) => x.data)));
    assert.deepEqual(counts(`cpn_last_${kind}`), { count: 1, rows: 1, ledger: 1 });
    const totalCredit = s.sqlite.prepare('SELECT COALESCE(SUM(fare_credit_balance),0) total FROM users WHERE id IN (?,?)').get(a.user.id, b.user.id).total;
    assert.equal(totalCredit, 10, 'exactly one reward granted');

    // Per-user limit 1, same customer, two different keys at once.
    const c = await s.register();
    insertCoupon(`cpn_peruser_${kind}`, `PERUSER${kind.toUpperCase()}`, null, 1);
    results = await Promise.all([redeem(c, `PERUSER${kind.toUpperCase()}`, `${kind}-per-1`), redeem(c, `PERUSER${kind.toUpperCase()}`, `${kind}-per-2`)]);
    assert.deepEqual(results.map((x) => x.status).sort(), [200, 409], JSON.stringify(results.map((x) => x.data)));
    assert.deepEqual(counts(`cpn_peruser_${kind}`), { count: 1, rows: 1, ledger: 1 });

    // Same idempotency key at once: both succeed, one is the duplicate,
    // still exactly one redemption/reward.
    const d = await s.register();
    insertCoupon(`cpn_samekey_${kind}`, `SAMEKEY${kind.toUpperCase()}`, null, 5);
    results = await Promise.all([redeem(d, `SAMEKEY${kind.toUpperCase()}`, `${kind}-same-key`), redeem(d, `SAMEKEY${kind.toUpperCase()}`, `${kind}-same-key`)]);
    assert.deepEqual(results.map((x) => x.status), [200, 200], JSON.stringify(results.map((x) => x.data)));
    assert.equal(results.filter((x) => x.data.duplicatePrevented).length, 1);
    assert.deepEqual(counts(`cpn_samekey_${kind}`), { count: 1, rows: 1, ledger: 1 });
    assert.equal(s.sqlite.prepare('SELECT fare_credit_balance FROM users WHERE id=?').get(d.user.id).fare_credit_balance, 10);
  });
}

test('captain-account SQL fails closed on corrupt expiries in Node and Worker', () => {
  for (const file of ['src/server.js', 'worker/src/index.js']) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    assert.ok(!source.includes('NOT json_valid(granted_role_expiries) THEN 1'), `${file}: no fail-open SQL left`);
    const match = source.match(/const CAPTAIN_ACCOUNT_SQL = `([^`]+)`/);
    assert.ok(match, `${file}: CAPTAIN_ACCOUNT_SQL found`);
    const db = new DatabaseSync(':memory:');
    db.exec('CREATE TABLE users(role TEXT, multi_role_enabled INTEGER, granted_roles TEXT, granted_role_expiries TEXT)');
    const insert = db.prepare('INSERT INTO users VALUES(?,?,?,?)');
    const cases = [
      // [expiries, expected captain-account]
      [null, 1], ['{}', 1], [JSON.stringify({ support: inDays(30) }), 1],
      [JSON.stringify({ captain: inDays(30) }), 1],
      ['{', 0], ['', 0], ['[]', 0], ['"captain"', 0],
      [JSON.stringify({ captain: null }), 0], [JSON.stringify({ captain: 123 }), 0],
      [JSON.stringify({ captain: 'zzzz' }), 0], [JSON.stringify({ captain: inDays(-1) }), 0],
    ];
    for (const [expiries] of cases) insert.run('customer', 1, '["customer","captain"]', expiries);
    const rows = db.prepare(`SELECT granted_role_expiries, (${match[1]}) AS is_captain FROM users`).all();
    rows.forEach((row, i) => assert.equal(row.is_captain, cases[i][1],
      `${file} expiries=${JSON.stringify(cases[i][0])}`));
    db.close();
  }
});
