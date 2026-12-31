'use strict';
// Regression: M-04/M-05/M-06/M-15 + DB-01/DB-04 (docs/security-audit-2026-12-31)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { approveCaptainDocuments } = require('./helpers/captain-documents');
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
  let req; let admin; let sqlite;
  if (kind === 'node') {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-money-bleed-'));
    const server = createApp({ dbPath: path.join(dir, 'test.sqlite'), allowDevAdminBootstrap: true,
      captainDocumentUploadsEnabled: true, env: { DELIVERY_CODE_SECRET: 'money-bleed-node-secret' } });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(async () => { await new Promise((r) => server.close(r)); fs.rmSync(dir, { recursive: true, force: true }); });
    const base = `http://127.0.0.1:${server.address().port}`;
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await fetch(`${base}${pathname}`, { method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined });
      return { status: response.status, data: await response.json() };
    };
    admin = (await req('/api/auth/login', { method: 'POST',
      body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } })).data;
    sqlite = server.db;
  } else {
    const worker = await import('../worker/src/index.js');
    const db = fakeD1(); sqlite = db.sqlite;
    const env = { DB: db, ADMIN_EMAIL: 'admin@money-bleed.test', ADMIN_PASSWORD: 'admin-password-123',
      CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1', DELIVERY_CODE_SECRET: 'money-bleed-worker-secret' };
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
        method, headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined }), env);
      return { status: response.status, data: await response.json() };
    };
    admin = (await req('/api/auth/login', { method: 'POST',
      body: { identifier: 'admin@money-bleed.test', password: 'admin-password-123' } })).data;
  }
  const register = async (role) => {
    const r = await req('/api/auth/register', { method: 'POST', body: {
      role, name: role, phone: phone(), password: 'password123', gender: 'male',
      ...(role === 'captain' ? { vehicleType: 'taxi' } : {}) } });
    assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data;
  };
  const makeCaptain = async () => {
    const captain = await register('captain');
    await approveCaptainDocuments(req, captain.token, admin.token);
    const verified = await req(`/api/admin/users/${captain.user.id}/verify`, { method: 'POST', token: admin.token, body: {} });
    assert.equal(verified.status, 200, JSON.stringify(verified.data));
    return captain;
  };
  return { req, admin, sqlite, register, makeCaptain };
}

for (const kind of ['node', 'worker']) {
  test(`${kind} money bleed: fee state/CAS, settlement cap, reversal effects, ledger units, completion token`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register('customer');
    const captain = await s.makeCaptain();
    const stamp = new Date().toISOString();
    const insertOrder = (id, status, platformFee, standardFee, fare = 100) => {
      s.sqlite.prepare(`INSERT INTO orders(id,customer_id,captain_id,type,place_name,pickup_address,dropoff_address,
        details,purchase_estimate,proposed_fare,final_fare,status,platform_fee,standard_platform_fee,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, customer.user.id, captain.user.id, 'purchase',
        'محل', 'أ', 'ب', 'غرض', 200, fare, fare, status, platformFee, standardFee, stamp, stamp);
    };
    const settle = (body) => s.req('/api/admin/power/accounting/adjustments',
      { method: 'POST', token: s.admin.token, body: { reason: 'تسوية اختبار نزيف مال', ...body } });
    // A second admin performs reversals: reversing your own entry is
    // forbidden (financial_self_dealing_forbidden).
    const second = await s.register('customer');
    s.sqlite.prepare("UPDATE users SET role='admin' WHERE id=?").run(second.user.id);
    const secondAdmin = (await s.req('/api/auth/login', { method: 'POST',
      body: { identifier: second.user.phone, password: 'password123' } })).data;
    assert.ok(secondAdmin.token, JSON.stringify(secondAdmin));
    const settle2 = (body) => s.req('/api/admin/power/accounting/adjustments',
      { method: 'POST', token: secondAdmin.token, body: { reason: 'عكس اختبار نزيف مال', ...body } });
    const adjust = (orderId, body) => s.req(`/api/admin/power/orders/${orderId}/fee-adjustment`,
      { method: 'POST', token: s.admin.token, body: { reason: 'تعديل رسوم اختبار', ...body } });
    const summaryFor = async (userId) => {
      const r = await s.req(`/api/admin/power/accounting?userId=${userId}`, { token: s.admin.token });
      assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data;
    };
    const ledgerRow = (reference) => s.sqlite.prepare('SELECT * FROM ledger WHERE reference=?').get(reference);
    const orderRow = (id) => s.sqlite.prepare('SELECT * FROM orders WHERE id=?').get(id);

    // M-04: no fee relief before completion, in any pre-completion state.
    for (const status of ['published', 'captain_selected', 'delivered', 'cancelled']) {
      const id = `ord_pre_${status}`;
      insertOrder(id, status, null, 10);
      const preview = await s.req(`/api/admin/power/orders/${id}/fee-adjustment/preview`,
        { method: 'POST', token: s.admin.token, body: { mode: 'percent', percent: 50 } });
      assert.equal(preview.data.feeAdjustmentPreview.eligible, false, status);
      assert.equal(preview.data.feeAdjustmentPreview.code, 'fee_adjustment_order_not_completed', status);
      const r = await adjust(id, { mode: 'percent', percent: 50, idempotencyKey: `${kind}-pre-${status}` });
      assert.equal(r.status, 409, `${status} ${JSON.stringify(r.data)}`);
      assert.equal(r.data.code, 'fee_adjustment_order_not_completed', status);
      assert.equal(orderRow(id).platform_fee, null, status);
      assert.equal(s.sqlite.prepare('SELECT COUNT(*) c FROM ledger WHERE order_id=?').get(id).c, 0, status);
      const refund = await s.req(`/api/admin/power/orders/${id}/action`,
        { method: 'POST', token: s.admin.token, body: { action: 'refund_fee', percent: 50, reason: 'استرداد مبكر', idempotencyKey: `${kind}-pre-refund-${status}` } });
      assert.equal(refund.status, 409, `${status} refund ${JSON.stringify(refund.data)}`);
      assert.equal(s.sqlite.prepare('SELECT COUNT(*) c FROM ledger WHERE order_id=?').get(id).c, 0, status);
    }

    // Completed order: relief lands once, summary nets, reversal restores fee + cap.
    insertOrder('ord_done', 'completed', 10, 10);
    s.sqlite.prepare('INSERT INTO ledger VALUES(?,?,?,?,?,?,?,?)').run(`led_fee_${kind}`, captain.user.id,
      'ord_done', 'platform_fee', -10, `order:ord_done:platform_fee`, '{}', stamp);
    s.sqlite.prepare('INSERT INTO ledger VALUES(?,?,?,?,?,?,?,?)').run(`led_net_${kind}`, captain.user.id,
      'ord_done', 'captain_net_fare', 90, `order:ord_done:captain_net`, '{}', stamp);
    let r = await adjust('ord_done', { mode: 'reduce', amount: 5, idempotencyKey: `${kind}-done-reduce-5` });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(orderRow('ord_done').platform_fee, 5);
    let acct = await summaryFor(captain.user.id);
    assert.equal(acct.summary.standardPlatformFees, 10);
    assert.equal(acct.summary.feeAdjustments, 5);
    assert.equal(acct.summary.netPlatformFees, 5);
    assert.equal(acct.summary.platformFees, 5);
    const relief = ledgerRow(`fee_adjustment:${require('node:crypto').createHash('sha256').update(`${kind}-done-reduce-5`).digest('hex')}`);
    r = await settle2({ type: 'reversal', reversesReference: relief.reference, idempotencyKey: `${kind}-rev-relief` });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(orderRow('ord_done').platform_fee, 10, 'reversal restores charged fee');
    acct = await summaryFor(captain.user.id);
    assert.equal(acct.summary.feeAdjustments, 0, 'relief net of reversal');
    assert.equal(acct.summary.netPlatformFees, 10);
    const preview = await s.req('/api/admin/power/orders/ord_done/fee-adjustment/preview',
      { method: 'POST', token: s.admin.token, body: { mode: 'percent', percent: 50 } });
    assert.equal(preview.data.feeAdjustmentPreview.priorRelief, 0, 'cap headroom restored');

    // DB-01/M-15: concurrent adjustments previewed on fee 100 — exactly one
    // lands; fee and ledger always agree (no cut without its entry).
    insertOrder('ord_race', 'completed', 100, 100, 1000);
    const race = await Promise.all([
      adjust('ord_race', { mode: 'reduce', amount: 10, expectedCurrentFee: 100, idempotencyKey: `${kind}-race-a` }),
      adjust('ord_race', { mode: 'reduce', amount: 5, expectedCurrentFee: 100, idempotencyKey: `${kind}-race-b` }),
    ]);
    assert.equal(race.filter((x) => x.status === 200).length, 1, JSON.stringify(race.map((x) => x.data)));
    assert.equal(race.filter((x) => x.status === 409).length, 1, JSON.stringify(race.map((x) => x.data)));
    const raceLedger = s.sqlite.prepare(`SELECT COUNT(*) c, COALESCE(SUM(amount),0) total FROM ledger
      WHERE order_id='ord_race' AND type IN ('fee_waiver','fee_reduction','fee_refund','fee_adjustment')`).get();
    assert.equal(raceLedger.c, 1);
    assert.equal(orderRow('ord_race').platform_fee, 100 - raceLedger.total);

    // M-05 manual fee settlement: capped, captain-only, completed-only, and
    // it really lowers platform_fee; its reversal raises it back.
    r = await settle({ type: 'fee_refund', amount: 1000, userId: captain.user.id, orderId: 'ord_done', idempotencyKey: `${kind}-settle-huge` });
    assert.equal(r.status, 409); assert.equal(r.data.code, 'accounting_fee_exceeds_charged_fee');
    r = await settle({ type: 'fee_refund', amount: 5, userId: customer.user.id, orderId: 'ord_done', idempotencyKey: `${kind}-settle-customer` });
    assert.equal(r.status, 409); assert.equal(r.data.code, 'accounting_fee_order_not_completed');
    r = await settle({ type: 'fee_refund', amount: 5, userId: captain.user.id, orderId: 'ord_pre_delivered', idempotencyKey: `${kind}-settle-early` });
    assert.equal(r.status, 409); assert.equal(r.data.code, 'accounting_fee_order_not_completed');
    assert.equal(orderRow('ord_done').platform_fee, 10, 'rejected settlements wrote nothing');
    r = await settle({ type: 'fee_refund', amount: 4, userId: captain.user.id, orderId: 'ord_done', idempotencyKey: `${kind}-settle-4` });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(orderRow('ord_done').platform_fee, 6);
    const settleEntry = r.data.entry;
    r = await settle2({ type: 'reversal', reversesReference: settleEntry.reference, idempotencyKey: `${kind}-rev-settle-4` });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(orderRow('ord_done').platform_fee, 10);

    // M-05: ledger-only reversal of operational entries is refused.
    r = await settle2({ type: 'reversal', reversesReference: 'order:ord_done:captain_net', idempotencyKey: `${kind}-rev-net` });
    assert.equal(r.status, 409); assert.equal(r.data.code, 'reversal_operational_effect_unsupported');

    // M-06 units: points/exempt coupons are zero-EGP rows; fare credit is EGP.
    for (const coupon of [
      { code: 'CAPTAIN10', title: 'نقاط كابتن', audience: 'captain', rewardType: 'negotiation_points', amount: 10 },
      { code: 'FREE15', title: 'إعفاء رسوم', audience: 'captain', rewardType: 'fee_exempt_orders', amount: 15 },
      { code: 'WELCOME50', title: 'هدية أول طلب', audience: 'customer', rewardType: 'fare_credit', amount: 50 },
    ]) {
      const made = await s.req('/api/admin/coupons', { method: 'POST', token: s.admin.token, body: coupon });
      assert.equal(made.status, 201, JSON.stringify(made.data));
    }
    r = await s.req('/api/me/coupons/redeem', { method: 'POST', token: captain.token, body: { code: 'CAPTAIN10' } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    r = await s.req('/api/me/coupons/redeem', { method: 'POST', token: captain.token, body: { code: 'FREE15' } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    r = await s.req('/api/me/coupons/redeem', { method: 'POST', token: customer.token, body: { code: 'WELCOME50' } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const pointsRow = s.sqlite.prepare("SELECT * FROM ledger WHERE type='coupon_negotiation_points' AND user_id=?").get(captain.user.id);
    const exemptRow = s.sqlite.prepare("SELECT * FROM ledger WHERE type='coupon_fee_exempt_orders' AND user_id=?").get(captain.user.id);
    const creditRow = s.sqlite.prepare("SELECT * FROM ledger WHERE type='coupon_fare_credit' AND user_id=?").get(customer.user.id);
    assert.equal(pointsRow.amount, 0); assert.equal(JSON.parse(pointsRow.metadata).rewardAmount, 10);
    assert.equal(JSON.parse(pointsRow.metadata).unit, 'negotiation_points');
    assert.equal(exemptRow.amount, 0); assert.equal(JSON.parse(exemptRow.metadata).rewardAmount, 15);
    assert.equal(creditRow.amount, 50); assert.equal(JSON.parse(creditRow.metadata).unit, 'EGP');
    acct = await summaryFor(captain.user.id);
    assert.deepEqual(acct.summary.nonMonetaryCouponRewards, { negotiationPoints: 10, feeExemptOrders: 15 });
    assert.equal(acct.statement.balance, 90 + raceLedger.total, 'non-money rewards never enter EGP balance');
    const customerAcct = await summaryFor(customer.user.id);
    assert.equal(customerAcct.summary.couponFareCreditGranted, 50);
    assert.equal(customerAcct.summary.couponFareCreditLiability, 50);
    assert.equal(customerAcct.summary.couponCosts, 0, 'grant is liability, not cost yet');

    // Reversal effects for non-money + fare-credit grants debit the real balances.
    assert.equal(s.sqlite.prepare('SELECT balance FROM point_wallets WHERE captain_id=?').get(captain.user.id).balance, 10);
    r = await settle2({ type: 'reversal', reversesReference: pointsRow.reference, idempotencyKey: `${kind}-rev-points` });
    assert.equal(r.status, 201, JSON.stringify(r.data)); assert.equal(r.data.entry.amount, 0);
    assert.equal(s.sqlite.prepare('SELECT balance FROM point_wallets WHERE captain_id=?').get(captain.user.id).balance, 0);
    r = await settle2({ type: 'reversal', reversesReference: exemptRow.reference, idempotencyKey: `${kind}-rev-exempt` });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(s.sqlite.prepare('SELECT fee_exempt_orders FROM users WHERE id=?').get(captain.user.id).fee_exempt_orders, 0);
    r = await settle2({ type: 'reversal', reversesReference: creditRow.reference, idempotencyKey: `${kind}-rev-credit` });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(s.sqlite.prepare('SELECT fare_credit_balance FROM users WHERE id=?').get(customer.user.id).fare_credit_balance, 0);
    acct = await summaryFor(captain.user.id);
    assert.deepEqual(acct.summary.nonMonetaryCouponRewards, { negotiationPoints: 0, feeExemptOrders: 0 });

    // Point purchase sign: captain paid => negative ledger; refund positive.
    const purchase = await s.req('/api/captain/points/purchase', { method: 'POST', token: captain.token,
      body: { points: 5, idempotencyKey: `${kind}-money-points`, paymentReference: `TRX-${kind}-MONEY` } });
    assert.equal(purchase.status, 201, JSON.stringify(purchase.data));
    const purchaseId = purchase.data.purchase.id;
    r = await s.req(`/api/admin/point-purchases/${purchaseId}/confirm`,
      { method: 'POST', token: s.admin.token, body: { transferReference: `TRX-${kind}-MONEY` } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(ledgerRow(`point_purchase:${purchaseId}`).amount, -25);
    r = await s.req(`/api/admin/point-purchases/${purchaseId}/refund`,
      { method: 'POST', token: s.admin.token, body: { note: 'استرداد اختبار', transferReference: `TRX-${kind}-MONEY-REF` } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(ledgerRow(`point_purchase_refund:${purchaseId}`).amount, 25);
    acct = await summaryFor(captain.user.id);
    assert.equal(acct.summary.pointPurchases, 25);
    assert.equal(acct.summary.pointRefunds, 25);
    r = await settle2({ type: 'reversal', reversesReference: `point_purchase:${purchaseId}`, idempotencyKey: `${kind}-rev-purchase` });
    assert.equal(r.status, 409); assert.equal(r.data.code, 'reversal_operational_effect_unsupported');

    // DB-04: concurrent delivery-code verifies, balance >= 2x fare: fare
    // credit debited exactly once, one ledger/notifications set, token set.
    s.sqlite.prepare('UPDATE users SET fare_credit_balance=200 WHERE id=?').run(customer.user.id);
    const created = await s.req('/api/orders', { method: 'POST', token: customer.token, body: {
      type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب', details: 'غرض',
      purchaseEstimate: 200, proposedFare: 100 } });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const order = created.data.order;
    const offer = await s.req(`/api/orders/${order.id}/offers`, { method: 'POST', token: captain.token,
      body: { kind: 'accept', idempotencyKey: `${kind}-money-offer` } });
    assert.equal(offer.status, 201, JSON.stringify(offer.data));
    await s.req(`/api/orders/${order.id}/accept-offer`, { method: 'POST', token: customer.token, body: { offerId: offer.data.offer.id } });
    for (const status of ['en_route_pickup', 'arrived_pickup'])
      await s.req(`/api/orders/${order.id}/transition`, { method: 'POST', token: captain.token, body: { status } });
    await s.req(`/api/orders/${order.id}/purchase`, { method: 'POST', token: captain.token, body: { actualPurchaseAmount: 200 } });
    await s.req(`/api/orders/${order.id}/transition`, { method: 'POST', token: captain.token, body: { status: 'en_route_customer' } });
    const delivered = await s.req(`/api/orders/${order.id}/transition`, { method: 'POST', token: captain.token, body: { status: 'delivered' } });
    assert.equal(delivered.status, 200, JSON.stringify(delivered.data));
    const shown = await s.req(`/api/orders/${order.id}/confirm-receipt`, { method: 'POST', token: customer.token, body: { action: 'display' } });
    assert.match(shown.data.deliveryCode, /^\d{4}$/);
    const verifies = await Promise.all([1, 2].map(() => s.req(`/api/orders/${order.id}/delivery-code-verify`,
      { method: 'POST', token: captain.token, body: { code: shown.data.deliveryCode } })));
    assert.ok(verifies.every((x) => x.status === 200), JSON.stringify(verifies.map((x) => x.data)));
    const done = orderRow(order.id);
    assert.equal(done.status, 'completed');
    assert.ok(done.completion_token, 'completion token written by claim');
    assert.equal(done.fare_credit_applied, 100);
    assert.equal(s.sqlite.prepare('SELECT fare_credit_balance FROM users WHERE id=?').get(customer.user.id).fare_credit_balance, 100,
      'fare credit debited once, not twice');
    assert.equal(s.sqlite.prepare("SELECT COUNT(*) c FROM ledger WHERE order_id=? AND type='coupon_fare_credit_applied'").get(order.id).c, 1);
    assert.equal(s.sqlite.prepare("SELECT COUNT(*) c FROM notifications WHERE order_id=? AND title='اكتمل الطلب'").get(order.id).c, 2);
    assert.equal(s.sqlite.prepare("SELECT COUNT(*) c FROM audit_log WHERE entity_id=? AND action='completed'").get(order.id).c, 1);

    // Reversing the applied fare credit restores balance + applied amount.
    const appliedRow = ledgerRow(`order:${order.id}:fare_credit`);
    r = await settle2({ type: 'reversal', reversesReference: appliedRow.reference, idempotencyKey: `${kind}-rev-applied` });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(s.sqlite.prepare('SELECT fare_credit_balance FROM users WHERE id=?').get(customer.user.id).fare_credit_balance, 200);
    assert.equal(orderRow(order.id).fare_credit_applied, 0);
  });
}
