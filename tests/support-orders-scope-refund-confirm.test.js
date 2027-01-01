'use strict';
// Regression (2027-01-01 self-check verification):
// 1) dashboard section=orders must scope support (without orders.view)
//    to orders linked to its visible complaints — assigned to it, or
//    unassigned and open/reviewing — exactly like the full payload,
//    never every order in a limited DTO. Admin keeps the full list.
// 2) fee-adjustment mode=refund with an entered amount is a partial
//    refund of that amount, not a full-fee refund; the amount is part
//    of the idempotency fingerprint. Refund without an amount keeps
//    the legacy full-fee meaning.
// 3) Captain approval in the UI needs a final confirm naming the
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
  return { req, admin, sqlite, register };
}

for (const kind of ['node', 'worker']) {
  test(`${kind}: support orders section scoped to visible complaints; partial refund amount respected`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register('customer');
    const captain = await s.register('captain');
    const support = await s.register('customer');
    s.sqlite.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role='support' WHERE id=?")
      .run(JSON.stringify(['customer', 'support']), support.user.id);
    const supportLogin = await s.req('/api/auth/login', { method: 'POST',
      body: { identifier: support.user.phone, password: 'password123' } });
    assert.equal(supportLogin.status, 200, JSON.stringify(supportLogin.data));
    const supportToken = supportLogin.data.token;

    const stamp = new Date().toISOString();
    const order = (id, fee = 10) => s.sqlite.prepare(`INSERT INTO orders(id,customer_id,captain_id,type,place_name,
      pickup_address,dropoff_address,details,purchase_estimate,proposed_fare,final_fare,status,platform_fee,
      standard_platform_fee,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(id, customer.user.id, captain.user.id, 'purchase', 'محل', 'أ', 'ب', 'غرض', 200, 50, 50,
        'completed', fee, 10, stamp, stamp);
    const complaint = (id, orderId, status, assignedTo) => s.sqlite.prepare(
      `INSERT INTO complaints(id,order_id,reporter_id,against_id,category,details,status,assigned_to,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,?)`)
      .run(id, orderId, customer.user.id, captain.user.id, 'other', 'شكوى', status, assignedTo, stamp, stamp);

    order('ord_scope_mine'); complaint('cmp_mine', 'ord_scope_mine', 'reviewing', support.user.id);
    order('ord_scope_open'); complaint('cmp_open', 'ord_scope_open', 'open', null);
    order('ord_scope_other'); complaint('cmp_other', 'ord_scope_other', 'open', s.admin.user.id);
    order('ord_scope_closed'); complaint('cmp_closed', 'ord_scope_closed', 'resolved', null);
    order('ord_scope_none');

    const section = await s.req('/api/admin/dashboard?section=orders&ordersLimit=50', { token: supportToken });
    assert.equal(section.status, 200, JSON.stringify(section.data));
    const seen = section.data.orders.map((o) => o.id).sort();
    assert.deepEqual(seen, ['ord_scope_mine', 'ord_scope_open'],
      `${kind}: support section orders = own + unassigned-open complaint orders only`);
    for (const o of section.data.orders) {
      assert.equal(o.details, undefined, `${kind}: limited DTO keeps details out`);
      assert.equal(o.customer, undefined, `${kind}: limited DTO keeps customer out`);
    }
    // Admin with orders.view still sees every order in the section.
    const adminSection = await s.req('/api/admin/dashboard?section=orders&ordersLimit=50', { token: s.admin.token });
    assert.equal(adminSection.status, 200, JSON.stringify(adminSection.data));
    const adminSeen = adminSection.data.orders.map((o) => o.id);
    for (const id of ['ord_scope_mine', 'ord_scope_open', 'ord_scope_other', 'ord_scope_closed', 'ord_scope_none']) {
      assert.ok(adminSeen.includes(id), `${kind}: admin section keeps ${id}`);
    }

    // Partial refund: entered amount 4 of a 10 fee leaves 6, preview agrees.
    const feeOf = (id) => s.sqlite.prepare('SELECT platform_fee FROM orders WHERE id=?').get(id).platform_fee;
    const preview = await s.req('/api/admin/power/orders/ord_scope_none/fee-adjustment/preview', {
      method: 'POST', token: s.admin.token, body: { mode: 'refund', amount: 4 } });
    assert.equal(preview.status, 200, JSON.stringify(preview.data));
    assert.equal(preview.data.feeAdjustmentPreview.reduction, 4, `${kind}: refund preview respects amount`);
    assert.equal(preview.data.feeAdjustmentPreview.nextFee, 6);
    assert.equal(preview.data.feeAdjustmentPreview.amount, 4);

    const refund = { mode: 'refund', amount: 4, reason: 'استرداد جزئي', idempotencyKey: `${kind}-partial-refund` };
    let r = await s.req('/api/admin/power/orders/ord_scope_none/fee-adjustment',
      { method: 'POST', token: s.admin.token, body: refund });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.reduction, 4, `${kind}: partial refund reduction`);
    assert.equal(feeOf('ord_scope_none'), 6, `${kind}: fee after partial refund`);
    // Exact retry duplicates; same key with a different amount conflicts.
    r = await s.req('/api/admin/power/orders/ord_scope_none/fee-adjustment',
      { method: 'POST', token: s.admin.token, body: refund });
    assert.equal(r.status, 200); assert.equal(r.data.duplicatePrevented, true);
    r = await s.req('/api/admin/power/orders/ord_scope_none/fee-adjustment',
      { method: 'POST', token: s.admin.token, body: { ...refund, amount: 5 } });
    assert.equal(r.status, 409); assert.equal(r.data.code, 'idempotency_conflict');
    assert.equal(feeOf('ord_scope_none'), 6);

    // Amount above the current fee caps at the fee; zero is invalid.
    order('ord_refund_cap');
    r = await s.req('/api/admin/power/orders/ord_refund_cap/fee-adjustment', { method: 'POST', token: s.admin.token,
      body: { mode: 'refund', amount: 999, reason: 'استرداد أكبر من الرسوم', idempotencyKey: `${kind}-refund-cap` } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.reduction, 10); assert.equal(feeOf('ord_refund_cap'), 0);
    order('ord_refund_zero');
    r = await s.req('/api/admin/power/orders/ord_refund_zero/fee-adjustment', { method: 'POST', token: s.admin.token,
      body: { mode: 'refund', amount: 0, reason: 'صفر', idempotencyKey: `${kind}-refund-zero` } });
    assert.equal(r.status, 422, JSON.stringify(r.data));
    assert.equal(feeOf('ord_refund_zero'), 10);

    // Legacy refund without an amount still refunds the full fee.
    order('ord_refund_full');
    r = await s.req('/api/admin/power/orders/ord_refund_full/fee-adjustment', { method: 'POST', token: s.admin.token,
      body: { mode: 'refund', reason: 'استرداد كامل', idempotencyKey: `${kind}-refund-full` } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.reduction, 10); assert.equal(feeOf('ord_refund_full'), 0);
  });
}

test('captain approval requires a final confirm naming the captain', () => {
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  const handler = app.match(/if \(action === 'admin-verify'\) \{([\s\S]*?)\n    \}/);
  assert.ok(handler, 'admin-verify handler exists');
  assert.match(handler[1], /confirm\(/, 'final confirm before verify request');
  assert.match(handler[1], /dataset\.name/, 'confirm names the captain');
  assert.ok(handler[1].indexOf('confirm(') < handler[1].indexOf('/verify'),
    'confirm runs before the verify API call');
  assert.match(app, /data-action="admin-verify" data-user="\$\{esc\(u\.id\)\}" data-name="\$\{esc\(u\.name/,
    'approve button carries the captain name');
});
