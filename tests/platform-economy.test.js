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
let seq = 88000000;
const phone = () => `010${String(seq++).slice(-8)}`;

function fakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8'));
  let batchHook = null;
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
      _sql: sql,
      _runSync() {
        const r = sqlite.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(r.changes || 0) } };
      },
    };
    return statement;
  };
  return {
    sqlite,
    prepare,
    setBatchHook(hook) { batchHook = hook; },
    async batch(statements) {
      const isCompletion = statements.some((s) => s._sql.includes('fee_exemption_uses')
        && s._sql.includes("UPDATE orders SET status='completed'"));
      if (batchHook && isCompletion) await batchHook(statements);
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const results = statements.map((s) => s._runSync());
        sqlite.exec('COMMIT');
        return results;
      } catch (e) {
        sqlite.exec('ROLLBACK');
        throw e;
      }
    },
  };
}

async function setup(kind, t) {
  let req; let admin; let sqlite; let setBatchHook = () => {};
  if (kind === 'node') {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-fee-use-'));
    const server = createApp({
      dbPath: path.join(dir, 'test.sqlite'), allowDevAdminBootstrap: true,
      captainDocumentUploadsEnabled: true,
      env: { CAPTAIN_DAILY_FREE_FEE_ORDERS: '0', DELIVERY_CODE_SECRET: 'fee-use-node-secret' },
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(async () => {
      await new Promise((r) => server.close(r));
      fs.rmSync(dir, { recursive: true, force: true });
    });
    const base = `http://127.0.0.1:${server.address().port}`;
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await fetch(`${base}${pathname}`, {
        method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: response.status, data: await response.json() };
    };
    admin = (await req('/api/auth/login', {
      method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' },
    })).data;
    sqlite = server.db;
  } else {
    const worker = await import('../worker/src/index.js');
    const db = fakeD1();
    sqlite = db.sqlite;
    setBatchHook = (hook) => db.setBatchHook(hook);
    const env = {
      DB: db, ADMIN_EMAIL: 'admin@fee-use.test', ADMIN_PASSWORD: 'admin-password-123',
      CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1', CAPTAIN_DAILY_FREE_FEE_ORDERS: '0', DELIVERY_CODE_SECRET: 'fee-use-worker-secret',
    };
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
        method,
        headers: {
          'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      }), env);
      return { status: response.status, data: await response.json() };
    };
    admin = (await req('/api/auth/login', {
      method: 'POST', body: { identifier: 'admin@fee-use.test', password: 'admin-password-123' },
    })).data;
  }

  const register = async (role, extra = {}) => {
    const r = await req('/api/auth/register', {
      method: 'POST',
      body: { role, name: role, phone: phone(), password: 'password123', gender: 'male', ...extra },
    });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  };
  const makeCaptain = async (extra = {}) => {
    const captain = await register('captain', { vehicleType: 'taxi', ...extra });
    await approveCaptainDocuments(req, captain.token, admin.token);
    const verified = await req(`/api/admin/users/${captain.user.id}/verify`, {
      method: 'POST', token: admin.token, body: {},
    });
    assert.equal(verified.status, 200, JSON.stringify(verified.data));
    return captain;
  };
  let orderSeq = 0;
  const deliveredOrder = async (customer, captain) => {
    orderSeq += 1;
    const created = await req('/api/orders', {
      method: 'POST', token: customer.token,
      body: {
        type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب',
        details: 'غرض', purchaseEstimate: 200, proposedFare: 50,
      },
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const order = created.data.order;
    const offer = await req(`/api/orders/${order.id}/offers`, {
      method: 'POST', token: captain.token,
      body: { kind: 'accept', idempotencyKey: `${kind}-fee-use-${orderSeq}` },
    });
    assert.equal(offer.status, 201, JSON.stringify(offer.data));
    await req(`/api/orders/${order.id}/accept-offer`, {
      method: 'POST', token: customer.token, body: { offerId: offer.data.offer.id },
    });
    for (const status of ['en_route_pickup', 'arrived_pickup']) {
      await req(`/api/orders/${order.id}/transition`, {
        method: 'POST', token: captain.token, body: { status },
      });
    }
    await req(`/api/orders/${order.id}/purchase`, {
      method: 'POST', token: captain.token, body: { actualPurchaseAmount: 200 },
    });
    await req(`/api/orders/${order.id}/transition`, {
      method: 'POST', token: captain.token, body: { status: 'en_route_customer' },
    });
    const delivered = await req(`/api/orders/${order.id}/transition`, {
      method: 'POST', token: captain.token, body: { status: 'delivered' },
    });
    assert.equal(delivered.status, 200, JSON.stringify(delivered.data));
    const shown = await req(`/api/orders/${order.id}/confirm-receipt`, {
      method: 'POST', token: customer.token, body: { action: 'display' },
    });
    assert.match(shown.data.deliveryCode, /^\d{4}$/);
    return { id: order.id, code: shown.data.deliveryCode };
  };
  const verify = (captain, order) => req(`/api/orders/${order.id}/delivery-code-verify`, {
    method: 'POST', token: captain.token, body: { code: order.code },
  });
  const grant = async (captain, body) => {
    const r = await req('/api/admin/power/fee-exemptions', {
      method: 'POST', token: admin.token,
      body: { userId: captain.user.id, reason: 'اختبار استهلاك ذري', ...body },
    });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data.exemption;
  };
  return { req, admin, sqlite, register, makeCaptain, deliveredOrder, verify, grant, setBatchHook };
}

for (const kind of ['node', 'worker']) {
  test(`${kind} platform economy: referral race, counter waived revenue, monthly report, ledger reconciliation`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register('customer');
    const referrer = await s.makeCaptain();
    const invited = await s.makeCaptain({ referralCode: referrer.user.referralCode });

    // Referral race: two delivered orders of the invited captain complete
    // concurrently; the 15+15 reward must land exactly once per side.
    const first = await s.deliveredOrder(customer, invited);
    const second = await s.deliveredOrder(customer, invited);
    if (kind === 'worker') {
      let arrivals = 0;
      let release;
      const barrier = new Promise((resolve) => { release = resolve; });
      s.setBatchHook(async () => {
        arrivals += 1;
        if (arrivals === 2) release();
        await barrier;
      });
    }
    const concurrent = await Promise.all([s.verify(invited, first), s.verify(invited, second)]);
    s.setBatchHook(null);
    assert.deepEqual(concurrent.map((r) => r.status), [200, 200],
      JSON.stringify(concurrent.map((r) => r.data)));
    const reward = s.sqlite.prepare(
      'SELECT status, exempt_orders FROM referral_rewards WHERE referred_id=?',
    ).get(invited.user.id);
    assert.equal(reward.status, 'granted');
    assert.equal(reward.exempt_orders, 15);
    const counterOf = (id) => s.sqlite.prepare(
      'SELECT fee_exempt_orders FROM users WHERE id=?').get(id).fee_exempt_orders;
    // Credited once (15). Node grants inside the first completion, so the
    // second concurrent completion already spends one counter unit;
    // Worker grants after both batches land, so both pay full fee. Either
    // way exactly one grant of 15 per side, never two.
    const raceWaived = kind === 'node' ? 1 : 0;
    assert.deepEqual(concurrent.map((r) => r.data.order.platformFee).sort((a, b) => a - b),
      raceWaived ? [0, 10] : [10, 10]);
    assert.equal(counterOf(invited.user.id), 15 - raceWaived, 'invited credited once, not twice');
    assert.equal(counterOf(referrer.user.id), 15, 'referrer credited once, not twice');

    // Third order spends one counter unit: fee 0, and the waived 10 EGP
    // is recorded in the ledger with source=counter (previously missing,
    // so waived revenue from referral/coupon balances was unmeasured).
    const third = await s.deliveredOrder(customer, invited);
    const thirdDone = await s.verify(invited, third);
    assert.equal(thirdDone.status, 200, JSON.stringify(thirdDone.data));
    assert.equal(thirdDone.data.order.platformFee, 0);
    assert.equal(thirdDone.data.order.standardPlatformFee, 10);
    assert.equal(counterOf(invited.user.id), 14 - raceWaived);
    const counterLedger = s.sqlite.prepare(
      "SELECT amount, reference, metadata FROM ledger WHERE order_id=? AND type='fee_exemption_applied'",
    ).get(third.id);
    assert.ok(counterLedger, 'counter relief ledger row exists');
    assert.equal(counterLedger.amount, 10);
    assert.match(counterLedger.reference, /:fee_exemption:counter$/);
    assert.equal(JSON.parse(counterLedger.metadata).source, 'counter');

    // Seed the rest of the month's economy directly in the ledger:
    // point purchase 10 points / 50 EGP, refund 2 points / 10 EGP,
    // coupon fare credit granted 30, coupon points 4, coupon exempt 2.
    const stamp = new Date().toISOString();
    const seed = (userId, type, amount, reference, metadata) => s.sqlite.prepare(
      'INSERT INTO ledger(id,user_id,order_id,type,amount,reference,metadata,created_at) VALUES(?,?,NULL,?,?,?,?,?)',
    ).run(`led_${reference}`, userId, type, amount, reference, JSON.stringify(metadata), stamp);
    seed(invited.user.id, 'negotiation_points_purchase', -50, 'economy-points-buy', { points: 10, unit: 'EGP' });
    seed(invited.user.id, 'negotiation_points_refund', 10, 'economy-points-refund', { points: 2, unit: 'EGP' });
    seed(customer.user.id, 'coupon_fare_credit', 30, 'economy-coupon-credit', { unit: 'EGP' });
    seed(invited.user.id, 'coupon_negotiation_points', 0, 'economy-coupon-points', { rewardAmount: 4 });
    seed(invited.user.id, 'coupon_fee_exempt_orders', 0, 'economy-coupon-exempt', { rewardAmount: 2 });

    const month = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit',
    }).format(new Date());
    const report = async (query) => {
      const r = await s.req(`/api/admin/power/accounting/economy?${query}`,
        { token: s.admin.token });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      return r.data.report;
    };
    const r = await report(`month=${month}&operatingCosts=25`);
    assert.equal(r.month, month);
    assert.equal(r.timezone, 'Africa/Cairo');
    assert.equal(r.orders.completed, 3);
    assert.equal(r.orders.grossFares, 150);
    const waivedTotal = 10 + 10 * raceWaived;
    assert.deepEqual(
      { standard: r.fees.standard, collected: r.fees.collected, waived: r.fees.waived,
        waivedExplained: r.fees.waivedExplained, netCollected: r.fees.netCollected },
      { standard: 30, collected: 30 - waivedTotal, waived: waivedTotal,
        waivedExplained: waivedTotal, netCollected: 30 - waivedTotal });
    assert.deepEqual(r.fees.waivedBySource,
      [{ source: 'counter', kind: 'counter', uses: 1 + raceWaived, waived: waivedTotal }]);
    assert.deepEqual(r.points, { purchasedPoints: 10, purchaseRevenue: 50,
      refundedPoints: 2, refundAmount: 10, clawedPoints: 0, releasedPoints: 0, heldOffsetPoints: 0, netRevenue: 40 });
    assert.equal(r.coupons.fareCreditGranted, 30);
    assert.equal(r.coupons.fareCreditApplied, 0);
    assert.equal(r.coupons.negotiationPointsGranted, 4);
    assert.equal(r.coupons.feeExemptOrdersGranted, 2);
    assert.deepEqual(r.referral, { grantedRewards: 1, exemptOrdersCredited: 30, pendingRewards: 0, pendingExemptOrders: 0 });
    assert.equal(r.costs.operatingCosts, 25);
    // revenue = collected fees + 40 net points; direct costs 0 credit + 25.
    assert.deepEqual(r.contribution,
      { revenue: 70 - waivedTotal, directCosts: 25,
        contribution: 45 - waivedTotal, waivedForgoneRevenue: waivedTotal });
    assert.equal(r.reconciliation.balanced, true, JSON.stringify(r.reconciliation));
    assert.deepEqual(r.reconciliation.discrepancies, []);

    // Invalid inputs are named 422s, never a silent different month.
    for (const [query, code] of [
      ['month=2026-13', 'invalid_economy_month'],
      ['month=x', 'invalid_economy_month'],
      [`month=${month}&operatingCosts=-5`, 'invalid_operating_costs'],
      [`month=${month}&operatingCosts=abc`, 'invalid_operating_costs'],
    ]) {
      const bad = await s.req(`/api/admin/power/accounting/economy?${query}`,
        { token: s.admin.token });
      assert.equal(bad.status, 422, JSON.stringify(bad.data));
      assert.equal(bad.data.code, code);
    }
    // No accounting capability, no report.
    const denied = await s.req(`/api/admin/power/accounting/economy?month=${month}`,
      { token: customer.token });
    assert.equal(denied.status, 403);

    // Tamper: deleting a platform_fee ledger row must surface as a named
    // reconciliation discrepancy with the exact difference.
    s.sqlite.prepare(
      "DELETE FROM ledger WHERE order_id=? AND type='platform_fee'").run(first.id);
    const broken = await report(`month=${month}`);
    assert.equal(broken.reconciliation.balanced, false);
    assert.ok(broken.reconciliation.discrepancies.some(
      (d) => d.code === 'ledger_platform_fee_equals_collected' && d.difference === -10),
    JSON.stringify(broken.reconciliation.discrepancies));
  });
}

test('platform economy wiring: counter relief recorded in both engines, route registered', () => {
  for (const file of ['src/server.js', 'worker/src/index.js']) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    assert.match(source, /platformEconomyReport/, file);
    assert.match(source, /accounting\/economy/, file);
    assert.doesNotMatch(source, /source === 'grant' && chargedFee < standardFee/, file);
    assert.doesNotMatch(source, /u\.source='grant' AND o\.platform_fee/, file);
  }
  const registry = fs.readFileSync(path.join(root, 'src/route-registry.js'), 'utf8');
  assert.match(registry, /accounting\/economy/);
});
