'use strict';
// v2 support order slice: cancel/reassign the thread order from the
// support chat. Existing Node+Worker power action only; mandatory
// reason, server money shown as-is, disputed/finished orders blocked,
// reassign only to a verified active captain before execution.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');

const root = path.join(__dirname, '..');
const copy = require(path.join(root, 'public/v2/copy.js'));
const app = fs.readFileSync(path.join(root, 'public/v2/app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/v2/styles.css'), 'utf8');
const parity = fs.readFileSync(
  path.join(root, 'docs/V2-PARITY-AUDIT-AR.md'), 'utf8');

test('v2 support order UI: explicit cap, reason, server money', () => {
  const block = app.slice(app.indexOf('var supportOrderState'),
    app.indexOf('function resetSupportUserState'));
  assert.ok(block.includes("hasCap('orders.manage')"));
  assert.ok(block.includes("'/api/admin/power/orders/'"));
  assert.ok(block.includes("'/action'"));
  assert.ok(block.includes('supportOrder.needReason'));
  assert.ok(block.includes('supportOrder.confirmTitle'));
  assert.ok(block.includes('supportOrderMoneyHtml(order)'));
  // Money is displayed from the server order, never computed here.
  assert.ok(!/finalFare\s*[-+*/]|platformFee\s*[-+*/]/.test(block));
  assert.ok(block.includes('supportOrder.moneyUnavailable'));
  assert.ok(block.includes('supportOrder.disputed'));
  assert.ok(block.includes('supportOrder.done'));
  assert.ok(block.includes('SUPPORT_ORDER_REASSIGNABLE'));
  assert.ok(block.includes('cleanSupportUser'));
  assert.ok(!/phone|email|phoneMasked/.test(block));
  assert.match(copy['supportOrder.helpA'], /بيبلّغ العميل والكابتن/);
  assert.match(copy['supportOrder.helpC'], /في نزاع/);
  assert.match(copy['supportOrder.loadingOrder'], /جاري التحميل، يرجى الانتظار/);
  assert.ok(block.includes('supportOrderCaptainRetry'));
  assert.ok(block.includes('supportOrder.noCaptain'));
  assert.ok(block.includes('supportUser.stale'));
  assert.ok(block.includes('supportOrder.unknown'));
  assert.ok((app.match(/resetSupportOrderState\(\);/g) || []).length >= 3);
  assert.match(css, /\.support-user-card \.big-btn[^\{]*\{min-height:48px\}/);
  assert.match(parity, /إلغاء\/إعادة إسناد طلب من الدعم \| موجود/);
});

let seq = 98000000;
const nextPhone = () => `010${String(seq++).slice(-8)}`;

function fakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8'));
  const prepare = (sql) => {
    let params = [];
    const statement = {
      bind(...values) {
        params = values.map((v) => (v === undefined ? null : v));
        return statement;
      },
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
      const r = statements.map((s) => s._runSync());
      sqlite.exec('COMMIT');
      return r;
    } catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  } };
}

async function setup(kind, t) {
  let req; let sqlite; let adminLogin;
  if (kind === 'node') {
    const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(async () => { await new Promise((r) => server.close(r)); });
    const base = `http://127.0.0.1:${server.address().port}`;
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await fetch(`${base}${pathname}`, { method,
        headers: { 'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined });
      return { status: response.status, data: await response.json() };
    };
    sqlite = server.db;
    adminLogin = { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' };
  } else {
    const worker = await import('../worker/src/index.js');
    const db = fakeD1(); sqlite = db.sqlite;
    const env = { DB: db, ADMIN_EMAIL: 'admin@support-order.test',
      ADMIN_PASSWORD: 'admin-password-123' };
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await worker.default.fetch(
        new Request(`https://api.example.test${pathname}`, { method,
          headers: { 'Content-Type': 'application/json',
            Origin: 'https://ingobia.pages.dev',
            ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          body: body ? JSON.stringify(body) : undefined }), env);
      return { status: response.status, data: await response.json() };
    };
    adminLogin = { identifier: 'admin@support-order.test',
      password: 'admin-password-123' };
  }
  const register = async (role, name, extra = {}) => {
    const phone = nextPhone();
    const r = await req('/api/auth/register', { method: 'POST',
      body: { role, name, phone, password: 'password123', gender: 'male',
        ...(role === 'captain' ? { vehicleType: 'taxi' } : {}), ...extra } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return { ...r.data, phone };
  };
  const makeSupport = async (name) => {
    const user = await register('customer', name);
    sqlite.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role='support' WHERE id=?")
      .run(JSON.stringify(['support']), user.user.id);
    const login = await req('/api/auth/login', { method: 'POST',
      body: { identifier: user.phone, password: 'password123' } });
    assert.equal(login.status, 200, JSON.stringify(login.data));
    assert.equal(login.data.user.role, 'support');
    return login.data;
  };
  const admin = (await req('/api/auth/login',
    { method: 'POST', body: adminLogin })).data;
  assert.ok(admin.token, 'admin login');
  return { req, sqlite, register, makeSupport, admin };
}


async function scenario(kind, t) {
  const { req, sqlite, register, makeSupport } = await setup(kind, t);
  const support = await makeSupport('دعم إجراءطلب');
  assert.ok((support.user.capabilities || []).includes('orders.manage'),
    'support capability orders.manage');
  const customer = await register('customer', 'زبونإجراءطلب');
  const captainA = await register('captain', 'كابتنأولإجراء');
  const captainB = await register('captain', 'كابتنثانيإجراء');
  const captainRaw = await register('captain', 'كابتنغيرموثقإجراء');
  for (const c of [captainA, captainB]) {
    sqlite.prepare("UPDATE users SET verification_status='verified' WHERE id=?")
      .run(c.user.id);
  }
  const stamp = new Date().toISOString();
  const insertOrder = (id, status, captainId, finalFare) =>
    sqlite.prepare(`INSERT INTO orders(id,customer_id,captain_id,type,
      place_name,pickup_address,dropoff_address,details,purchase_estimate,
      proposed_fare,final_fare,platform_fee,status,created_at,updated_at)
      VALUES(?,?,?,'purchase','مكان','من','إلى','تفاصيل',200,100,?,11,?,?,?)`)
      .run(id, customer.user.id, captainId, finalFare, status, stamp, stamp);
  insertOrder('so-assigned', 'captain_selected', captainA.user.id, 110);
  insertOrder('so-published', 'published', null, null);
  insertOrder('so-disputed', 'disputed', captainA.user.id, 110);
  insertOrder('so-completed', 'completed', captainA.user.id, 110);
  const act = (token, id, body) => req(
    `/api/admin/power/orders/${id}/action`,
    { method: 'POST', token, body });

  // Guests/customers cannot act; reason is mandatory.
  let r = await act(null, 'so-published',
    { action: 'cancel', reason: 'سبب واضح للاختبار' });
  assert.equal(r.status, 401, JSON.stringify(r.data));
  r = await act(customer.token, 'so-published',
    { action: 'cancel', reason: 'سبب واضح للاختبار' });
  assert.equal(r.status, 403, JSON.stringify(r.data));
  r = await act(support.token, 'so-published', { action: 'cancel' });
  assert.equal(r.status, 422, JSON.stringify(r.data));

  // Disputed/finished orders cannot be cancelled around their state.
  r = await act(support.token, 'so-disputed',
    { action: 'cancel', reason: 'سبب واضح للاختبار' });
  assert.equal(r.status, 409, JSON.stringify(r.data));
  assert.equal(r.data.code, 'order_status_changed');
  r = await act(support.token, 'so-completed',
    { action: 'cancel', reason: 'سبب واضح للاختبار' });
  assert.equal(r.status, 409, JSON.stringify(r.data));

  // Reassign guards: published has no agreed fare handover, same
  // captain and unverified captain are rejected.
  r = await act(support.token, 'so-published',
    { action: 'reassign', captainId: captainB.user.id,
      reason: 'سبب واضح للاختبار' });
  assert.equal(r.status, 409, JSON.stringify(r.data));
  r = await act(support.token, 'so-assigned',
    { action: 'reassign', captainId: captainA.user.id,
      reason: 'سبب واضح للاختبار' });
  assert.equal(r.status, 409, JSON.stringify(r.data));
  assert.equal(r.data.code, 'captain_already_assigned');
  r = await act(support.token, 'so-assigned',
    { action: 'reassign', captainId: captainRaw.user.id,
      reason: 'سبب واضح للاختبار' });
  assert.equal(r.status, 422, JSON.stringify(r.data));

  // Allowed reassign lands with the limited support DTO, audit and
  // a notification to the new captain.
  r = await act(support.token, 'so-assigned',
    { action: 'reassign', captainId: captainB.user.id,
      reason: 'الكابتن الأول اعتذر عن الطلب' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.order.status, 'captain_selected');
  assert.equal(r.data.order.finalFare, 110);
  assert.ok(!('customerId' in r.data.order) &&
    !('customer' in r.data.order), 'limited DTO for support');
  assert.equal(sqlite.prepare(
    'SELECT captain_id FROM orders WHERE id=?').get('so-assigned')
    .captain_id, captainB.user.id);
  assert.equal(sqlite.prepare(
    "SELECT COUNT(*) c FROM audit_log WHERE entity_id='so-assigned' " +
    "AND action='power_reassign'").get().c, 1);
  assert.ok(sqlite.prepare(
    "SELECT COUNT(*) c FROM notifications WHERE user_id=? AND order_id='so-assigned'")
    .get(captainB.user.id).c >= 1, 'new captain notified');

  // Allowed cancel lands, is audited, and notifies the customer.
  r = await act(support.token, 'so-assigned',
    { action: 'cancel', reason: 'العميل طلب الإلغاء من الدعم' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.order.status, 'cancelled');
  assert.equal(sqlite.prepare(
    "SELECT COUNT(*) c FROM audit_log WHERE entity_id='so-assigned' " +
    "AND action='power_cancel'").get().c, 1);
  assert.ok(sqlite.prepare(
    "SELECT COUNT(*) c FROM notifications WHERE user_id=? AND order_id='so-assigned'")
    .get(customer.user.id).c >= 1, 'customer notified');
  // A second cancel of the now-finished order is blocked.
  r = await act(support.token, 'so-assigned',
    { action: 'cancel', reason: 'محاولة تانية للإلغاء' });
  assert.equal(r.status, 409, JSON.stringify(r.data));
}

test('v2 support order server: Node cancel/reassign', async (t) => {
  await scenario('node', t);
});
test('v2 support order server: Worker cancel/reassign', async (t) => {
  await scenario('worker', t);
});
