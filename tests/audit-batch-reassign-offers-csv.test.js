'use strict';
// Audit batch: (1) reassign to a suspended captain blocked server-side,
// (2) order offers gated by orders.view capability not role alone,
// (3) admin CSV export declares truncation at the 5000-row cap.
'use strict';
//    captain before the verify request fires.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');
let seq = 77000000;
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
    try { const results = statements.map((s) => s._runSync()); sqlite.exec('COMMIT'); return results; }
    catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  } };
}

async function setup(kind, t) {
  let raw; let admin; let sqlite;
  if (kind === 'node') {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-scope-'));
    const server = createApp({ dbPath: path.join(dir, 'test.sqlite'), allowDevAdminBootstrap: true,
      env: { DELIVERY_CODE_SECRET: 'scope-node-secret' } });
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
    const env = { DB: db, ADMIN_EMAIL: 'admin@scope.test', ADMIN_PASSWORD: 'admin-password-123',
      DELIVERY_CODE_SECRET: 'scope-worker-secret' };
    raw = (pathname, { method = 'GET', token, body } = {}) => worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method, headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
        ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined }), env);
    admin = await (await raw('/api/auth/login', { method: 'POST',
      body: { identifier: 'admin@scope.test', password: 'admin-password-123' } })).json();
  }
  const req = async (pathname, options = {}) => {
    const response = await raw(pathname, options);
    return { status: response.status, data: await response.json() };
  };
  const register = async (role) => {
    const r = await req('/api/auth/register', { method: 'POST', body: {
      role, name: role, phone: phone(), password: 'password123', gender: 'male',
      ...(role === 'captain' ? { vehicleType: 'taxi' } : {}) } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  };
  return { req, raw, admin, sqlite, register };
}
for (const kind of ['node', 'worker']) {
  test(`${kind}: suspended captain reassign blocked; offers by orders.view cap; CSV truncation declared`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register('customer');
    const captain = await s.register('captain');
    const suspended = await s.register('captain');
    const support = await s.register('customer');
    const stamp = new Date().toISOString();
    const future = new Date(Date.now() + 86400000).toISOString();
    s.sqlite.prepare("UPDATE users SET verification_status='verified', vehicle_plate='ABC-1' WHERE id IN (?,?)")
      .run(captain.user.id, suspended.user.id);
    s.sqlite.prepare('UPDATE users SET order_suspended_until=? WHERE id=?').run(future, suspended.user.id);
    s.sqlite.prepare(`INSERT INTO orders(id,customer_id,captain_id,type,place_name,pickup_address,dropoff_address,
      details,purchase_estimate,proposed_fare,final_fare,status,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run('ord_batch', customer.user.id, captain.user.id, 'purchase', 'محل', 'أ', 'ب', 'غرض', 200, 50, 50,
        'captain_selected', stamp, stamp);
    s.sqlite.prepare(`INSERT INTO offers(id,order_id,captain_id,kind,fare,status,idempotency_key,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?)`).run('off_batch', 'ord_batch', captain.user.id, 'accept', 50, 'pending', 'off-batch-key', stamp, stamp);

    // 1) Reassign to an order-suspended captain is refused, order unchanged.
    let r = await s.req('/api/admin/power/orders/ord_batch/action', { method: 'POST', token: s.admin.token,
      body: { action: 'reassign', captainId: suspended.user.id, reason: 'نقل طلب' } });
    assert.equal(r.status, 409, JSON.stringify(r.data));
    assert.equal(r.data.code, 'captain_suspended');
    assert.equal(s.sqlite.prepare('SELECT captain_id FROM orders WHERE id=?').get('ord_batch').captain_id,
      captain.user.id);

    // 2) Offers follow orders.view capability, not role: support without
    // the cap cannot view; support granted the cap sees the offers.
    s.sqlite.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role='support' WHERE id=?")
      .run(JSON.stringify(['customer', 'support']), support.user.id);
    const login = await s.req('/api/auth/login', { method: 'POST',
      body: { identifier: support.user.phone, password: 'password123' } });
    assert.equal(login.status, 200, JSON.stringify(login.data));
    r = await s.req('/api/orders/ord_batch', { token: login.data.token });
    assert.equal(r.status, 403, `${kind}: support without orders.view`);
    const expires = new Date(Date.now() + 30 * 86400000).toISOString();
    s.sqlite.prepare(`INSERT INTO capability_grants(id,subject_type,subject_id,capability,effect,granted_by,reason,expires_at,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?)`).run(`grant_${kind}`, 'user', support.user.id, 'orders.view', 'grant',
        s.admin.user.id, 'اختبار', expires, stamp, stamp);
    r = await s.req('/api/orders/ord_batch', { token: login.data.token });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(r.data.order.offers.map((o) => o.id), ['off_batch'],
      `${kind}: orders.view holder sees offers regardless of role`);

    // 3) CSV export declares truncation explicitly at the 5000 cap.
    s.sqlite.exec('BEGIN');
    const insert = s.sqlite.prepare(`INSERT INTO orders(id,customer_id,type,place_name,pickup_address,dropoff_address,
      details,purchase_estimate,proposed_fare,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`);
    for (let i = 0; i < 5001; i++) insert.run(`ord_csv_${i}`, customer.user.id, 'purchase', 'م', 'أ', 'ب', 'غ',
      10, 30, 'published', stamp, stamp);
    s.sqlite.exec('COMMIT');
    const csv = await s.raw('/api/admin/export/orders.csv', { token: s.admin.token });
    assert.equal(csv.status, 200);
    assert.equal(csv.headers.get('x-export-truncated'), 'true', `${kind}: truncation declared`);
    assert.equal(csv.headers.get('x-export-is-complete'), 'false');
    assert.equal(csv.headers.get('x-export-row-count'), '5000');
    assert.equal(csv.headers.get('x-export-limit'), '5000');
    const text = await csv.text();
    assert.equal(text.trim().split('\n').length, 5001, `${kind}: header + 5000 rows`);
  });
}
