'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');
const ALL = ['customer', 'captain', 'admin', 'support', 'developer'];
const PII = /01055550001|secret-recipient|secret-passenger|recipientPhone|passengerPhone|invoiceData/;

async function scenario(req, adminCreds, sqlite) {
  const admin = await req('/api/auth/login', { method: 'POST', body: adminCreds });
  assert.equal(admin.status, 200, JSON.stringify(admin.data));
  const customer = await req('/api/auth/register', { method: 'POST', body: { role: 'customer', name: 'عميل', phone: '01055550001', email: 'cust-role@example.test', password: 'password123', gender: 'female' } });
  const staff = await req('/api/auth/register', { method: 'POST', body: { role: 'customer', name: 'موظف', phone: '01055550002', email: 'staff-role@example.test', password: 'password123', gender: 'male' } });
  assert.equal(customer.status, 201); assert.equal(staff.status, 201);
  sqlite.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role='customer' WHERE id=?")
    .run(JSON.stringify(ALL), staff.data.user.id);
  const order = await req('/api/orders', { method: 'POST', token: customer.data.token, body: { type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب', details: 'غرض', purchaseEstimate: 100, proposedFare: 50, recipientName: 'secret-recipient', recipientPhone: '01055550009' } });
  assert.equal(order.status, 201, JSON.stringify(order.data));
  const complaint = await req(`/api/orders/${order.data.order.id}/complaint`, { method: 'POST', token: customer.data.token, body: { category: 'other', details: 'شكوى تحتاج مراجعة' } });
  assert.equal(complaint.status, 201, JSON.stringify(complaint.data));
  const switchRole = async (role) => {
    const result = await req('/api/me/active-role', { method: 'POST', token: staff.data.token, body: { role } });
    if (result.data.token) staff.data.token = result.data.token; // rotation
    return result;
  };

  await switchRole('support');
  // No general order PII read (IDOR), even though complaint exists.
  assert.equal((await req(`/api/orders/${order.data.order.id}`, { token: staff.data.token })).status, 403);
  const mine = await req('/api/orders/mine', { token: staff.data.token });
  assert.ok(!mine.data.orders.some((o) => o.id === order.data.order.id));
  const dash = await req('/api/admin/dashboard', { token: staff.data.token });
  assert.equal(dash.status, 200);
  assert.ok(dash.data.complaints.some((c) => c.id === complaint.data.complaintId));
  assert.doesNotMatch(JSON.stringify(dash.data), PII);
  for (const k of ['ledger', 'coupons', 'fraudFlags', 'trustIncidents', 'safetyViolations', 'audit']) assert.equal(dash.data[k], undefined, k);
  // Reviewing only: final/proven/cancel/outcome all denied.
  for (const body of [{ status: 'proven', note: 'قرار' }, { status: 'rejected', note: 'قرار' }, { status: 'resolved', note: 'قرار', outcome: 'cancel' }, { status: 'reviewing', outcome: 'cancel' }]) {
    assert.equal((await req(`/api/admin/complaints/${complaint.data.complaintId}/status`, { method: 'POST', token: staff.data.token, body })).status, 403, JSON.stringify(body));
  }
  const reviewing = await req(`/api/admin/complaints/${complaint.data.complaintId}/status`, { method: 'POST', token: staff.data.token, body: { status: 'reviewing', note: 'بدأت المراجعة' } });
  assert.equal(reviewing.status, 200, JSON.stringify(reviewing.data));
  assert.equal(reviewing.data.complaint.assignedTo, staff.data.user.id);
  assert.equal(reviewing.data.trustIncident, undefined);
  assert.doesNotMatch(JSON.stringify(reviewing.data), PII);
  assert.equal((await req('/api/admin/export/users.csv', { token: staff.data.token, raw: true })).status, 403);
  assert.equal((await req('/api/admin/coupons', { token: staff.data.token })).status, 403);

  await switchRole('developer');
  assert.equal((await req(`/api/orders/${order.data.order.id}`, { token: staff.data.token })).status, 200, 'developer strong order view');
  const devDash = await req('/api/admin/dashboard', { token: staff.data.token });
  assert.equal(devDash.status, 200);
  for (const k of ['users', 'orders', 'complaints', 'ledger']) assert.ok(Array.isArray(devDash.data[k]), k);
  assert.ok(Array.isArray(devDash.data.coupons), 'developer coupon rule kept');
  for (const ds of ['orders', 'users', 'ledger', 'complaints']) {
    assert.equal((await req(`/api/admin/export/${ds}.csv`, { token: staff.data.token, raw: true })).status, 200, ds);
  }
  // Developer coupon CRUD still works (Ahmed explicit rule).
  const coupon = await req('/api/admin/coupons', { method: 'POST', token: staff.data.token, body: { code: 'DEVROLE1', title: 'تجربة', audience: 'captain', rewardType: 'negotiation_points', amount: 1, maxRedemptions: 5, perUserLimit: 1, active: true } });
  assert.equal(coupon.status, 201, JSON.stringify(coupon.data));

  await switchRole('admin');
  assert.equal((await req(`/api/orders/${order.data.order.id}`, { token: staff.data.token })).status, 200);
  assert.equal((await req('/api/admin/export/users.csv', { token: staff.data.token, raw: true })).status, 200);
  // A dispute outcome is only recorded with a final decision on a
  // currently-disputed order; this order is not disputed.
  const badOutcome = await req(`/api/admin/complaints/${complaint.data.complaintId}/status`, { method: 'POST', token: staff.data.token, body: { status: 'resolved', note: 'قرار الإدارة', outcome: 'resume' } });
  assert.equal(badOutcome.status, 422, JSON.stringify(badOutcome.data));
  const final = await req(`/api/admin/complaints/${complaint.data.complaintId}/status`, { method: 'POST', token: staff.data.token, body: { status: 'resolved', note: 'قرار الإدارة' } });
  assert.equal(final.status, 200, JSON.stringify(final.data));
}

test('Node role security: support scoped + minimal DTO, developer full power, admin full', async (t) => {
  const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (pathname, { method = 'GET', token, body, raw = false } = {}) => {
    const res = await fetch(`${base}${pathname}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, data: raw ? await res.text() : await res.json() };
  };
  await scenario(req, { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' }, server.db);
});

function fakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8'));
  const prepare = (sql) => {
    let params = [];
    const st = {
      bind(...v) { params = v.map((x) => (x === undefined ? null : x)); return st; },
      async first() { return sqlite.prepare(sql).get(...params) || null; },
      async all() { return { results: sqlite.prepare(sql).all(...params) }; },
      async run() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
      _runSync() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
    };
    return st;
  };
  return { sqlite, prepare, async batch(sts) { sqlite.exec('BEGIN IMMEDIATE'); try { const out = sts.map((s) => s._runSync()); sqlite.exec('COMMIT'); return out; } catch (e) { sqlite.exec('ROLLBACK'); throw e; } } };
}

test('Worker role security parity', async () => {
  const worker = await import('../worker/src/index.js');
  const db = fakeD1();
  const env = { DB: db, ADMIN_EMAIL: 'admin@role.test', ADMIN_PASSWORD: 'admin-password-123' };
  const req = async (pathname, { method = 'GET', token, body, raw = false } = {}) => {
    const res = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, { method, headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined }), env);
    return { status: res.status, data: raw ? await res.text() : await res.json() };
  };
  await scenario(req, { identifier: 'admin@role.test', password: 'admin-password-123' }, db.sqlite);
});

test('role security UI + migration present', () => {
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  assert.match(app, /!isAdmin \? '' : `<section class="form-card"><h2>تقارير وتصدير/);
  assert.match(app, /canManageTrust \? '<option value="proven">/);
  assert.match(fs.readFileSync(path.join(root, 'worker/migrations/0014_role_security.sql'), 'utf8'), /assigned_to/);
});
