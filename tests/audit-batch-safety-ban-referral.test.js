'use strict';
// Audit batch: (1) repeat safety report without new evidence does not
// restart the 72h hold, (2) a ban never overwrites the safety-hold
// reason, (3) referral codes are 48-bit with collision retry.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');
let seq = 88000000;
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
    return { ...r.data, phone: r.data.user.phone };
  };
  return { req, raw, admin, sqlite, register };
}
for (const kind of ['node', 'worker']) {
  test(`${kind}: repeat safety no re-hold; ban keeps safety reason; referral 48-bit`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register('customer');
    const captain = await s.register('captain');
    const stamp = new Date().toISOString();
    s.sqlite.prepare("UPDATE users SET verification_status='verified', vehicle_plate='ABC-1' WHERE id=?")
      .run(captain.user.id);
    s.sqlite.prepare(`INSERT INTO orders(id,customer_id,captain_id,type,place_name,pickup_address,dropoff_address,
      details,purchase_estimate,proposed_fare,final_fare,status,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run('ord_safe', customer.user.id, captain.user.id, 'purchase', 'محل', 'أ', 'ب', 'غرض', 200, 50, 50,
        'captain_selected', stamp, stamp);
    const row = () => s.sqlite.prepare('SELECT * FROM users WHERE id=?').get(captain.user.id);

    // 3) Referral codes widened to 48-bit (ING- + 12 hex), unique.
    assert.match(row().referral_code, /^ING-[0-9A-F]{12}$/, `${kind}: 48-bit referral code`);
    assert.match(s.sqlite.prepare('SELECT referral_code FROM users WHERE id=?').get(customer.user.id).referral_code,
      /^ING-[0-9A-F]{12}$/);

    // First safety report holds 72h.
    let r = await s.req('/api/orders/ord_safe/complaint', { method: 'POST', token: customer.token,
      body: { category: 'safety', details: 'قيادة خطرة موثقة بالصور' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.match(r.data.message, /موقوف احتياطيًا/);
    assert.ok(row().order_suspended_until, 'first report holds');
    assert.match(row().suspension_reason, /بلاغ سلامة/);
    const holdUntil = row().order_suspended_until;

    // 2) Ban during the hold must not overwrite the safety reason, and
    // lifting the ban must not erase it either.
    r = await s.req(`/api/admin/power/users/${captain.user.id}/action`, { method: 'POST', token: s.admin.token,
      body: { action: 'ban', durationHours: 24, reason: 'حظر إداري موثق' } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(row().ban_reason, 'حظر إداري موثق');
    assert.match(row().suspension_reason, /بلاغ سلامة/, `${kind}: ban keeps safety reason`);
    assert.equal(row().order_suspended_until, holdUntil);
    r = await s.req(`/api/admin/power/users/${captain.user.id}/action`, { method: 'POST', token: s.admin.token,
      body: { action: 'reactivate', reason: 'انتهت المراجعة' } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(row().status, 'active');
    assert.match(row().suspension_reason, /بلاغ سلامة/, `${kind}: reactivate keeps safety reason`);
    assert.equal(row().order_suspended_until, holdUntil);

    // Admin rejects the safety incident -> hold clears.
    const incident = s.sqlite.prepare(
      "SELECT * FROM trust_incidents WHERE user_id=? AND type='safety'").get(captain.user.id);
    r = await s.req(`/api/admin/incidents/${incident.id}/review`, { method: 'POST', token: s.admin.token,
      body: { decision: 'rejected', note: 'لا دليل كافٍ بعد المراجعة' } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(row().order_suspended_until, null, 'hold clears on rejection');

    // 1) Same reporter re-reports the same order: complaint is recorded
    // for review but the 72h hold does NOT restart without new evidence.
    r = await s.req('/api/orders/ord_safe/complaint', { method: 'POST', token: customer.token,
      body: { category: 'safety', details: 'قيادة خطرة موثقة بالصور' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.doesNotMatch(r.data.message, /موقوف احتياطيًا/, `${kind}: honest message on repeat`);
    assert.equal(row().order_suspended_until, null, `${kind}: repeat report does not re-hold`);
    const incidents = s.sqlite.prepare(
      "SELECT COUNT(*) AS n FROM trust_incidents WHERE user_id=? AND type='safety'").get(captain.user.id);
    assert.equal(incidents.n, 2, 'repeat still recorded for staff review');
  });
}
