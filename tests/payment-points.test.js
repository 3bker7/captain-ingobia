'use strict';
// Payment/points audit: the price is shown and locked before purchase,
// idempotency binds the whole payload, the wallet equals its movements,
// a system delivery failure spends nothing while a customer rejection
// does not refund the attempt, the free day is the Africa/Cairo calendar
// day across DST, and points buy no priority or percentage advantage.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { approveCaptainDocuments } = require('./helpers/captain-documents');
const domain = require('../src/domain');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');
let seq = 97000000;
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
  return {
    sqlite, prepare,
    async batch(statements) {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const results = statements.map((s) => s._runSync());
        sqlite.exec('COMMIT');
        return results;
      } catch (e) { sqlite.exec('ROLLBACK'); throw e; }
    },
  };
}

async function setup(kind, t) {
  let req; let admin; let sqlite;
  if (kind === 'node') {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-payment-points-'));
    const server = createApp({
      dbPath: path.join(dir, 'test.sqlite'), allowDevAdminBootstrap: true,
      captainDocumentUploadsEnabled: true,
      env: { DELIVERY_CODE_SECRET: 'payment-points-node-secret' },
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
      return { status: response.status, data: await response.json().catch(() => ({})) };
    };
    admin = (await req('/api/auth/login', {
      method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' },
    })).data;
    sqlite = server.db;
  } else {
    const worker = await import('../worker/src/index.js');
    const db = fakeD1();
    sqlite = db.sqlite;
    const env = {
      DB: db, ADMIN_EMAIL: 'admin@payment-points.test', ADMIN_PASSWORD: 'admin-password-123',
      CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1', DELIVERY_CODE_SECRET: 'payment-points-worker-secret',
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
      return { status: response.status, data: await response.json().catch(() => ({})) };
    };
    admin = (await req('/api/auth/login', {
      method: 'POST', body: { identifier: 'admin@payment-points.test', password: 'admin-password-123' },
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
  const captain = await register('captain', { vehicleType: 'taxi', vehiclePlate: 'أ ب 1234' });
  await approveCaptainDocuments(req, captain.token, admin.token);
  const verified = await req(`/api/admin/users/${captain.user.id}/verify`, {
    method: 'POST', token: admin.token, body: {},
  });
  assert.equal(verified.status, 200, JSON.stringify(verified.data));
  const customer = await register('customer');
  const makeOrder = async () => {
    const created = await req('/api/orders', {
      method: 'POST', token: customer.token,
      body: {
        type: 'purchase', placeName: 'محل', pickupAddress: 'شارع 9',
        dropoffAddress: 'بيت 4', details: 'غرض', purchaseEstimate: 200, proposedFare: 50,
      },
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    return created.data.order;
  };
  const balance = () => sqlite.prepare(
    'SELECT balance FROM point_wallets WHERE captain_id=?',
  ).get(captain.user.id)?.balance ?? 0;
  const movementBalance = () => {
    const row = sqlite.prepare(`
      SELECT
        COALESCE(SUM(CASE
          WHEN type='negotiation_points_purchase'
            THEN CAST(json_extract(metadata,'$.points') AS INTEGER)
          WHEN type IN ('negotiation_points_refund','negotiation_points_clawback','negotiation_points_held_offset')
            THEN -CAST(json_extract(metadata,'$.points') AS INTEGER)
          WHEN type='negotiation_points_release'
            THEN CAST(json_extract(metadata,'$.points') AS INTEGER)
          WHEN type='coupon_negotiation_points'
            THEN CAST(json_extract(metadata,'$.rewardAmount') AS INTEGER)
          ELSE 0 END),0) ledger_points,
        (SELECT COUNT(*) FROM negotiation_point_uses
          WHERE captain_id=? AND source='paid') paid_uses
      FROM ledger WHERE user_id=?`).get(captain.user.id, captain.user.id);
    return row.ledger_points - row.paid_uses;
  };
  return { req, admin, sqlite, captain, customer, makeOrder, balance, movementBalance };
}

for (const kind of ['node', 'worker']) {
  test(`${kind} payment/points: locked price, bound idempotency, wallet=movements, delivery failure vs rejection`, async (t) => {
    const s = await setup(kind, t);
    const buy = (body) => s.req('/api/captain/points/purchase', {
      method: 'POST', token: s.captain.token, body,
    });
    const purchaseCount = () => s.sqlite.prepare(
      'SELECT COUNT(*) c FROM point_purchases WHERE captain_id=?',
    ).get(s.captain.user.id).c;

    // The price and the next-negotiation cost are stated before buying.
    const before = await s.req('/api/captain/points', { token: s.captain.token });
    assert.equal(before.status, 200, JSON.stringify(before.data));
    assert.equal(before.data.points.extraPointPrice, 5);
    assert.equal(before.data.points.timezone, 'Africa/Cairo');
    assert.ok(Date.parse(before.data.points.freeResetsAt) > Date.now());
    assert.equal('priority' in before.data.points, false, 'points carry no priority field');

    // Type confusion never becomes a purchase at a coerced price/quantity.
    const confused = [
      { points: [2], expectedAmount: 10 },
      { points: true, expectedAmount: 5 },
      { points: '2', expectedAmount: 10 },
      { points: 1.5, expectedAmount: 7.5 },
      { points: 2, expectedAmount: [10] },
      { points: 2, expectedAmount: true },
      { points: 2, expectedAmount: '10' },
      { points: 2, expectedAmount: 10, paymentReference: { ref: 'TRX-OBJ' } },
      { points: 2, expectedAmount: 10, paymentReference: ['TRX-ARR'] },
      { points: 2, expectedAmount: 10, paymentReference: 12345 },
    ];
    for (const [index, body] of confused.entries()) {
      const r = await buy({ ...body, idempotencyKey: `${kind}-confused-${index}` });
      assert.equal(r.status, 422, `${JSON.stringify(body)} -> ${JSON.stringify(r.data)}`);
    }
    assert.equal(purchaseCount(), 0, 'no coerced purchase was created');

    // A total different from the one shown creates nothing.
    const moved = await buy({
      points: 2, expectedAmount: 999, paymentReference: 'TRX-PP-1',
      idempotencyKey: `${kind}-pp-main`,
    });
    assert.equal(moved.status, 409, JSON.stringify(moved.data));
    assert.equal(moved.data.code, 'amount_changed');
    assert.equal(purchaseCount(), 0);

    // Exact concurrent retries create one purchase; the same key with a
    // different payload (points, reference or locked amount) conflicts.
    const exact = {
      points: 2, expectedAmount: 10, paymentReference: 'TRX-PP-1',
      idempotencyKey: `${kind}-pp-main`,
    };
    const retries = await Promise.all([buy(exact), buy(exact)]);
    assert.deepEqual(retries.map((r) => r.status).sort(), [200, 201]);
    assert.equal(retries[0].data.purchase.id, retries[1].data.purchase.id);
    assert.equal(retries[0].data.purchase.amount, 10);
    assert.equal(purchaseCount(), 1, 'one purchase row for concurrent exact retries');
    const purchase = retries.find((r) => r.status === 201).data.purchase;
    for (const different of [
      { ...exact, points: 3, expectedAmount: 15 },
      { ...exact, paymentReference: 'TRX-PP-OTHER' },
      { ...exact, expectedAmount: 999 },
    ]) {
      const conflict = await buy(different);
      assert.equal(conflict.status, 409, JSON.stringify(conflict.data));
      assert.equal(conflict.data.code, 'idempotency_key_conflict');
    }
    assert.equal(purchaseCount(), 1);

    // Confirming twice credits once, with one ledger movement.
    const confirms = await Promise.all([1, 2].map(() => s.req(
      `/api/admin/point-purchases/${purchase.id}/confirm`,
      { method: 'POST', token: s.admin.token, body: { transferReference: 'TRX-PP-1' } },
    )));
    assert.deepEqual(confirms.map((r) => r.status), [200, 200]);
    assert.equal(s.balance(), 2);
    assert.equal(s.movementBalance(), 2);
    assert.equal(s.sqlite.prepare(
      "SELECT COUNT(*) c FROM ledger WHERE reference=?",
    ).get(`point_purchase:${purchase.id}`).c, 1);

    // Spend paid points: the free allowance for today is already used.
    const dateKey = before.data.points.dateKey;
    s.sqlite.prepare(`
      INSERT INTO negotiation_usage(captain_id,date_key,free_used,paid_used) VALUES(?,?,3,0)
      ON CONFLICT(captain_id,date_key) DO UPDATE SET free_used=3, paid_used=0`)
      .run(s.captain.user.id, dateKey);
    const negotiate = (order, key) => s.req(`/api/orders/${order.id}/offers`, {
      method: 'POST', token: s.captain.token,
      body: { kind: 'negotiate', fare: 60, idempotencyKey: key },
    });

    // Customer rejection does not refund the negotiation attempt.
    const rejectedOrder = await s.makeOrder();
    const offer = await negotiate(rejectedOrder, `${kind}-pp-rejected`);
    assert.equal(offer.status, 201, JSON.stringify(offer.data));
    assert.equal(s.balance(), 1);
    assert.equal(s.movementBalance(), 1);
    const rejected = await s.req(`/api/orders/${rejectedOrder.id}/reject-offer`, {
      method: 'POST', token: s.customer.token, body: { offerId: offer.data.offer.id },
    });
    assert.equal(rejected.status, 200, JSON.stringify(rejected.data));
    assert.equal(s.balance(), 1, 'customer rejection refunds no point');
    assert.equal(s.movementBalance(), 1);
    assert.equal(s.sqlite.prepare(
      "SELECT COUNT(*) c FROM negotiation_point_uses WHERE captain_id=? AND source='paid'",
    ).get(s.captain.user.id).c, 1, 'the spent attempt stays recorded');

    // A system delivery failure spends nothing; the same key then lands
    // exactly once when delivery works again.
    const failedOrder = await s.makeOrder();
    const failKey = `${kind}-pp-delivery-failure`;
    s.sqlite.exec(`
      CREATE TRIGGER fail_point_delivery BEFORE INSERT ON negotiation_point_uses
      WHEN NEW.idempotency_key='${failKey}'
      BEGIN SELECT RAISE(ABORT,'forced delivery failure'); END`);
    const failed = await negotiate(failedOrder, failKey);
    assert.equal(failed.status, 500, JSON.stringify(failed.data));
    assert.equal(s.balance(), 1, 'failed delivery spends no paid point');
    assert.equal(s.movementBalance(), 1);
    assert.equal(s.sqlite.prepare(
      'SELECT COUNT(*) c FROM offers WHERE order_id=? AND captain_id=?',
    ).get(failedOrder.id, s.captain.user.id).c, 0, 'no phantom offer after delivery failure');
    assert.equal(s.sqlite.prepare(
      'SELECT paid_used FROM negotiation_usage WHERE captain_id=? AND date_key=?',
    ).get(s.captain.user.id, dateKey).paid_used, 1, 'failed delivery bumps no usage');
    s.sqlite.exec('DROP TRIGGER fail_point_delivery');
    const retried = await negotiate(failedOrder, failKey);
    assert.equal(retried.status, 201, JSON.stringify(retried.data));
    assert.equal(s.balance(), 0);
    assert.equal(s.movementBalance(), 0);

    // Refunding spent points lands at once without a negative wallet:
    // nothing unused to claw back, the 2 spent points stay explicitly
    // held and settle from the next confirmed purchase.
    const refund = () => s.req(`/api/admin/point-purchases/${purchase.id}/refund`, {
      method: 'POST', token: s.admin.token,
      body: { note: 'استرداد موثق', transferReference: 'REFUND-PP-1' },
    });
    const disputed = await refund();
    assert.equal(disputed.status, 200, JSON.stringify(disputed.data));
    assert.equal(disputed.data.purchase.status, 'refunded');
    assert.equal(disputed.data.purchase.held_points, 2, 'spent points explicitly held');
    assert.equal(s.balance(), 0, 'refund of spent points never goes negative');
    assert.equal(s.movementBalance(), 0);
    const topUp = await buy({
      points: 2, expectedAmount: 10, paymentReference: 'TRX-PP-2',
      idempotencyKey: `${kind}-pp-topup`,
    });
    assert.equal(topUp.status, 201, JSON.stringify(topUp.data));
    const topUpConfirm = await s.req(
      `/api/admin/point-purchases/${topUp.data.purchase.id}/confirm`,
      { method: 'POST', token: s.admin.token, body: { transferReference: 'TRX-PP-2' } },
    );
    assert.equal(topUpConfirm.status, 200, JSON.stringify(topUpConfirm.data));
    assert.equal(s.balance(), 0, 'top-up settles the held points first');
    const refunded = await refund();
    assert.equal(refunded.status, 200, JSON.stringify(refunded.data));
    assert.equal(refunded.data.purchase.status, 'refunded');
    assert.equal(refunded.data.purchase.held_points, 0);
    assert.equal(s.balance(), 0);
    assert.equal(s.movementBalance(), 0, 'wallet equals purchase/refund/use movements');
    const refundRetry = await refund();
    assert.equal(refundRetry.status, 200, JSON.stringify(refundRetry.data));
    assert.equal(s.balance(), 0, 'refund retry deducts nothing twice');
    assert.equal(s.sqlite.prepare(
      "SELECT COUNT(*) c FROM ledger WHERE reference=?",
    ).get(`point_purchase_refund:${purchase.id}`).c, 1);

    const report = await s.req('/api/admin/power/accounting/legacy-report', { token: s.admin.token });
    assert.equal(report.status, 200, JSON.stringify(report.data));
    assert.equal(report.data.report.summary.pointWalletMismatch, 0,
      'reconciliation sees the wallet equal to its movements');
  });
}

test('free negotiation day resets on the Africa/Cairo calendar across DST', async () => {
  const worker = await import('../worker/src/index.js');
  for (const [kind, cairoDateKey, cairoPeriodBuckets] of [
    ['node', domain.cairoDateKey, domain.cairoPeriodBuckets],
    ['worker', worker.cairoDateKey, worker.cairoPeriodBuckets],
  ]) {
    // Spring forward: 2026-04-24 is a 23-hour Cairo day.
    const spring = cairoPeriodBuckets('daily', null, new Date('2026-04-24T12:00:00Z'), 1).buckets[0];
    assert.deepEqual(spring, {
      period: '2026-04-24',
      from: '2026-04-23T22:00:00.000Z',
      to: '2026-04-24T21:00:00.000Z',
    }, `${kind} spring-forward reset`);
    assert.equal(cairoDateKey(new Date('2026-04-24T20:59:59Z')), '2026-04-24', kind);
    assert.equal(cairoDateKey(new Date('2026-04-24T21:00:00Z')), '2026-04-25', kind);
    // Fall back: 2026-10-29 is a 25-hour Cairo day; the repeated hour
    // still belongs to the same free-allowance day.
    const fall = cairoPeriodBuckets('daily', null, new Date('2026-10-29T12:00:00Z'), 1).buckets[0];
    assert.deepEqual(fall, {
      period: '2026-10-29',
      from: '2026-10-28T21:00:00.000Z',
      to: '2026-10-29T22:00:00.000Z',
    }, `${kind} fall-back reset`);
    assert.equal(cairoDateKey(new Date('2026-10-29T21:30:00Z')), '2026-10-29', kind);
    assert.equal(cairoDateKey(new Date('2026-10-29T22:00:00Z')), '2026-10-30', kind);
  }
});

test('points UI: integer count, exact total before the button, no priority/percentage promise', () => {
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  const buySection = app.slice(
    app.indexOf('<h2>زوّد نقاط التفاوض</h2>'),
    app.indexOf('<h2>رسوم المنصة</h2>'),
  );
  assert.match(buySection, /id="points-count"[^>]*step="1"/, 'point count is integer-only');
  assert.ok(buySection.indexOf('id="points-total"') < buySection.indexOf('>اشتري نقاط</button>'),
    'the exact total is read before the buy button');
  assert.match(buySection, /هتدفع \$\{egp\(shownPoints \* pointPrice\(\)\)\} مقابل/);
  assert.match(buySection, /مفيش رسوم تانية/);
  assert.doesNotMatch(buySection, /أولوية|priority|٪|%/,
    'buying points promises no priority and no percentage advantage');
  assert.match(app, /النقاط المشتراة لا ترفع الثقة ولا الترتيب/);
});
