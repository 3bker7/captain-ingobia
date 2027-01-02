'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { approveCaptainDocuments } = require('./helpers/captain-documents');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');
let seq = 99000000;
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
  let req; let admin; let sqlite;
  if (kind === 'node') {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-accounting-'));
    const dbPath = path.join(dir, 'test.sqlite');
    const server = createApp({ dbPath, allowDevAdminBootstrap: true, captainDocumentUploadsEnabled: true,
      env: { CAPTAIN_DAILY_FREE_FEE_ORDERS: '0', DELIVERY_CODE_SECRET: 'accounting-node-secret' } });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(async () => { await new Promise((r) => server.close(r)); fs.rmSync(dir, { recursive: true, force: true }); });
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
    const env = { DB: db, ADMIN_EMAIL: 'admin@accounting.test', ADMIN_PASSWORD: 'admin-password-123',
      CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1', CAPTAIN_DAILY_FREE_FEE_ORDERS: '0', DELIVERY_CODE_SECRET: 'accounting-worker-secret' };
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
        method, headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined }), env);
      return { status: response.status, data: await response.json() };
    };
    admin = (await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@accounting.test', password: 'admin-password-123' } })).data;
  }
  const register = async (role, extra = {}) => {
    const r = await req('/api/auth/register', { method: 'POST',
      body: { role, name: role, phone: phone(), password: 'password123', gender: 'male', ...extra } });
    assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data;
  };
  const makeCaptain = async () => {
    const captain = await register('captain', { vehicleType: 'taxi' });
    await approveCaptainDocuments(req, captain.token, admin.token);
    const verified = await req(`/api/admin/users/${captain.user.id}/verify`, { method: 'POST', token: admin.token, body: {} });
    assert.equal(verified.status, 200, JSON.stringify(verified.data));
    return captain;
  };
  let orderSeq = 0;
  const completeOrder = async (customer, captain) => {
    orderSeq += 1;
    const created = await req('/api/orders', { method: 'POST', token: customer.token, body: {
      type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب', details: 'غرض',
      purchaseEstimate: 200, proposedFare: 50 } });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const order = created.data.order;
    const offer = await req(`/api/orders/${order.id}/offers`, { method: 'POST', token: captain.token,
      body: { kind: 'accept', idempotencyKey: `${kind}-accounting-${orderSeq}` } });
    assert.equal(offer.status, 201, JSON.stringify(offer.data));
    await req(`/api/orders/${order.id}/accept-offer`, { method: 'POST', token: customer.token, body: { offerId: offer.data.offer.id } });
    for (const status of ['en_route_pickup', 'arrived_pickup'])
      await req(`/api/orders/${order.id}/transition`, { method: 'POST', token: captain.token, body: { status } });
    await req(`/api/orders/${order.id}/purchase`, { method: 'POST', token: captain.token, body: { actualPurchaseAmount: 200 } });
    await req(`/api/orders/${order.id}/transition`, { method: 'POST', token: captain.token, body: { status: 'en_route_customer' } });
    const delivered = await req(`/api/orders/${order.id}/transition`, { method: 'POST', token: captain.token, body: { status: 'delivered' } });
    assert.equal(delivered.status, 200, JSON.stringify(delivered.data));
    const shown = await req(`/api/orders/${order.id}/confirm-receipt`, { method: 'POST', token: customer.token, body: { action: 'display' } });
    assert.match(shown.data.deliveryCode, /^\d{4}$/);
    const completed = await req(`/api/orders/${order.id}/delivery-code-verify`, { method: 'POST', token: captain.token,
      body: { code: shown.data.deliveryCode } });
    assert.equal(completed.status, 200, JSON.stringify(completed.data));
    assert.equal(completed.data.order.status, 'completed');
    assert.equal(completed.data.order.finalFare, 50, 'fare unchanged');
    assert.equal(completed.data.order.standardPlatformFee, 10, 'standard fee unchanged');
    return { order, completed, code: shown.data.deliveryCode };
  };
  const grant = async (captain, body) => {
    const r = await req('/api/admin/power/fee-exemptions', { method: 'POST', token: admin.token,
      body: { userId: captain.user.id, reason: 'اختبار محاسبة', ...body } });
    assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data.exemption;
  };
  const accounting = async (captain) => {
    const r = await req(`/api/admin/power/accounting?userId=${captain.user.id}`, { token: admin.token });
    assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data;
  };
  return { req, admin, sqlite, register, makeCaptain, completeOrder, grant, accounting };
}

for (const kind of ['node', 'worker']) {
  test(`${kind} accounting: orders/time/percent/fixed exemptions once, fee not deducted twice`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register('customer');

    // Baseline: fare 50, standard/charged fee 10, captain balance/statement 40 (not 30).
    const baselineCaptain = await s.makeCaptain();
    const baseline = await s.completeOrder(customer, baselineCaptain);
    assert.equal(baseline.completed.data.order.platformFee, 10);
    let acct = await s.accounting(baselineCaptain);
    assert.equal(acct.statement.balance, 40);
    assert.equal(acct.summary.balances.find((b) => b.user_id === baselineCaptain.user.id).balance, 40);
    assert.equal(acct.summary.platformFees, 10);
    assert.equal(acct.summary.totalLedger, 40);

    // Support discount: >50 rejected, note mandatory, 50% once + idempotent retry.
    const staff = await s.register('customer');
    await s.req(`/api/admin/power/users/${staff.user.id}/action`, { method: 'POST', token: s.admin.token,
      body: { action: 'mode', roles: ['customer', 'support'], activeRole: 'support', reason: 'تعيين دعم', expiresAt: new Date(Date.now() + 30 * 86400000).toISOString() } });
    const support = (await s.req('/api/auth/login', { method: 'POST',
      body: { identifier: staff.user.phone, password: 'password123' } })).data;
    assert.ok(!support.user.capabilities.includes('coupons.manage'), 'support coupons remain forbidden');
    let r = await s.req(`/api/admin/power/orders/${baseline.order.id}/fee-adjustment`, { method: 'POST', token: support.token,
      body: { mode: 'percent', percent: 51, reason: 'تعويض', managerNote: 'ملاحظة للمدير', idempotencyKey: `${kind}-fee-51` } });
    assert.equal(r.status, 403); assert.equal(r.data.code, 'support_fee_discount_limit');
    r = await s.req(`/api/admin/power/orders/${baseline.order.id}/fee-adjustment`, { method: 'POST', token: support.token,
      body: { mode: 'percent', percent: 50, reason: 'تعويض', idempotencyKey: `${kind}-fee-nonote` } });
    assert.equal(r.status, 422); assert.equal(r.data.code, 'manager_note_required');
    r = await s.req(`/api/admin/power/orders/${baseline.order.id}/fee-adjustment`, { method: 'POST', token: support.token,
      body: { mode: 'percent', percent: 50, reason: 'تعويض', managerNote: 'اتأخر الطلب على العميل', idempotencyKey: `${kind}-fee-50` } });
    assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.reduction, 5);
    r = await s.req(`/api/admin/power/orders/${baseline.order.id}/fee-adjustment`, { method: 'POST', token: support.token,
      body: { mode: 'percent', percent: 50, reason: 'تعويض', managerNote: 'اتأخر الطلب على العميل', idempotencyKey: `${kind}-fee-50` } });
    assert.equal(r.data.duplicatePrevented, true);
    acct = await s.accounting(baselineCaptain);
    assert.equal(acct.statement.balance, 45, 'net fare 40 + one 5 fee reduction');

    // Orders: one source of truth. Granting 2 must not also add 2 to users counter.
    const ordersCaptain = await s.makeCaptain();
    const ordersGrant = await s.grant(ordersCaptain, { kind: 'orders', orders: 2, idempotencyKey: `${kind}-orders-2` });
    const duplicateGrant = await s.req('/api/admin/power/fee-exemptions', { method: 'POST', token: s.admin.token,
      body: { userId: ordersCaptain.user.id, kind: 'orders', orders: 2, reason: 'اختبار محاسبة', idempotencyKey: `${kind}-orders-2` } });
    assert.equal(duplicateGrant.data.duplicatePrevented, true);
    assert.equal(s.sqlite.prepare('SELECT fee_exempt_orders FROM users WHERE id=?').get(ordersCaptain.user.id).fee_exempt_orders, 0);
    assert.equal((await s.req('/api/me', { token: ordersCaptain.token })).data.user.feeExemptOrders, 2);
    for (let i = 0; i < 2; i++) {
      const done = await s.completeOrder(customer, ordersCaptain);
      assert.equal(done.completed.data.order.platformFee, 0);
      const retry = await s.req(`/api/orders/${done.order.id}/delivery-code-verify`, { method: 'POST', token: ordersCaptain.token, body: { code: done.code } });
      assert.equal(retry.data.duplicatePrevented, true);
    }
    assert.equal(s.sqlite.prepare('SELECT orders_remaining,status FROM fee_exemptions WHERE id=?').get(ordersGrant.id).orders_remaining, 0);
    assert.equal(s.sqlite.prepare('SELECT status FROM fee_exemptions WHERE id=?').get(ordersGrant.id).status, 'exhausted');
    const third = await s.completeOrder(customer, ordersCaptain);
    assert.equal(third.completed.data.order.platformFee, 10, 'third order charged: exemption was not doubled');
    acct = await s.accounting(ordersCaptain);
    assert.equal(acct.statement.balance, 140, '50 + 50 + 40');

    // Revoking an unused orders grant must not steal a separate counter exemption.
    const revokeCaptain = await s.makeCaptain();
    s.sqlite.prepare('UPDATE users SET fee_exempt_orders=1 WHERE id=?').run(revokeCaptain.user.id);
    const revokeGrant = await s.grant(revokeCaptain, { kind: 'orders', orders: 3, idempotencyKey: `${kind}-orders-revoke` });
    assert.equal((await s.req('/api/me', { token: revokeCaptain.token })).data.user.feeExemptOrders, 4);
    r = await s.req(`/api/admin/power/fee-exemptions/${revokeGrant.id}/revoke`, { method: 'POST', token: s.admin.token,
      body: { reason: 'إلغاء اختبار' } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(s.sqlite.prepare('SELECT fee_exempt_orders FROM users WHERE id=?').get(revokeCaptain.user.id).fee_exempt_orders, 1);
    assert.equal((await s.req('/api/me', { token: revokeCaptain.token })).data.user.feeExemptOrders, 1);

    // Time: full exemption while active, balance is full fare once.
    const timeCaptain = await s.makeCaptain();
    await s.grant(timeCaptain, { kind: 'time', expiresAt: new Date(Date.now() + 86400000).toISOString(), idempotencyKey: `${kind}-time` });
    const timeDone = await s.completeOrder(customer, timeCaptain);
    assert.equal(timeDone.completed.data.order.platformFee, 0);
    assert.equal((await s.accounting(timeCaptain)).statement.balance, 50);

    // Percent 50: charged 5, balance 45 (exemption breakdown not credited again).
    const percentCaptain = await s.makeCaptain();
    await s.grant(percentCaptain, { kind: 'percent', amount: 50, idempotencyKey: `${kind}-percent` });
    const percentDone = await s.completeOrder(customer, percentCaptain);
    assert.equal(percentDone.completed.data.order.platformFee, 5);
    assert.equal((await s.accounting(percentCaptain)).statement.balance, 45);

    // Fixed 4: charged 6, balance 44.
    const fixedCaptain = await s.makeCaptain();
    await s.grant(fixedCaptain, { kind: 'fixed', amount: 4, idempotencyKey: `${kind}-fixed` });
    const fixedDone = await s.completeOrder(customer, fixedCaptain);
    assert.equal(fixedDone.completed.data.order.platformFee, 6);
    assert.equal((await s.accounting(fixedCaptain)).statement.balance, 44);
  });
}
