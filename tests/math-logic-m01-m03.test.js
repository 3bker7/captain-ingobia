'use strict';
// M-01/M-02/M-03 (docs/security-audit-2026-12-31/math-logic.md):
// fractional fee-tier gaps, money overflow/loose types, and the
// repeat-weighted rating denominator. Numeric examples are asserted
// exactly, in Node domain, Worker domain, and both live APIs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const domain = require('../src/domain');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');
let seq = 95000000;
const phone = () => `012${String(seq++).slice(-8)}`;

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
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-math-'));
    const server = createApp({
      dbPath: path.join(dir, 'test.sqlite'), allowDevAdminBootstrap: true,
      captainDocumentUploadsEnabled: true,
      env: { DELIVERY_CODE_SECRET: 'math-node-secret' },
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
    const env = {
      DB: db, ADMIN_EMAIL: 'admin@math.test', ADMIN_PASSWORD: 'admin-password-123',
      CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1', DELIVERY_CODE_SECRET: 'math-worker-secret',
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
      method: 'POST', body: { identifier: 'admin@math.test', password: 'admin-password-123' },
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
  const makeCaptain = async () => {
    const captain = await register('captain', { vehicleType: 'taxi', vehiclePlate: 'أ ب 1234' });
    // Fixture only: document review itself is covered by its own suite.
    sqlite.prepare("UPDATE users SET verification_status='verified' WHERE id=?")
      .run(captain.user.id);
    return captain;
  };
  const createOrder = (customer, patch = {}) => req('/api/orders', {
    method: 'POST', token: customer.token,
    body: {
      type: 'purchase', placeName: 'محل', pickupAddress: 'شارع 9',
      dropoffAddress: 'بيت 4', details: 'غرض', purchaseEstimate: 200,
      proposedFare: 50, ...patch,
    },
  });
  const pointUses = (captainId) => sqlite.prepare(
    'SELECT COUNT(*) c FROM negotiation_point_uses WHERE captain_id=?',
  ).get(captainId).c;
  return { req, admin, sqlite, register, makeCaptain, createOrder, pointUses };
}

test('M-01 domain: fractional fares land in a tier, above 200 stays unconfigured', async () => {
  const worker = await import('../worker/src/index.js');
  for (const feeForFare of [domain.feeForFare, worker.feeForFare]) {
    assert.equal(feeForFare(30), 0);
    assert.equal(feeForFare(49), 0);
    assert.equal(feeForFare(49.01), 0);
    assert.equal(feeForFare(49.50), 0);
    assert.equal(feeForFare(49.99), 0);
    assert.equal(feeForFare(50), 10);
    assert.equal(feeForFare(100), 10);
    assert.equal(feeForFare(100.01), 10);
    assert.equal(feeForFare(100.99), 10);
    assert.equal(feeForFare(101), 15);
    assert.equal(feeForFare(200), 15);
    assert.equal(feeForFare(200.01), null, 'no invented fee above 200');
    assert.equal(feeForFare(250), null);
    const withAdminTier = [...domain.DEFAULT_FEE_TIERS, { minFare: 201, maxFare: 500, fee: 25 }];
    assert.equal(feeForFare(201, withAdminTier), 25);
    assert.equal(feeForFare(250, withAdminTier), 25);
    assert.equal(feeForFare(200.50, withAdminTier), null,
      'the 101-200 tier is not silently extended above 200');
    assert.equal(feeForFare(40.50, [
      { minFare: 30, maxFare: 40, fee: 0 }, { minFare: 50, maxFare: 100, fee: 10 },
    ]), null, 'a custom gap stays uncovered so it is refused, not mispriced');
  }
  assert.match(domain.feeTierUnavailableMessage(250), /أعلى من 200/);
  assert.doesNotMatch(domain.feeTierUnavailableMessage(45), /أعلى من 200/);
});

test('M-02 domain: money is strict, finite after rounding, and bounded', async () => {
  const worker = await import('../worker/src/index.js');
  for (const money of [domain.money, worker.money]) {
    assert.equal(money(1e308), null, 'overflow to Infinity is refused');
    assert.equal(money(8.9e307), null);
    assert.equal(money(1e15), null, 'beyond exact cent precision');
    assert.equal(money('1e15'), null, 'exponent strings are not money');
    assert.equal(money([50]), null);
    assert.equal(money(true), null);
    assert.equal(money({}), null);
    assert.equal(money(''), null);
    assert.equal(money(null), null);
    assert.equal(money('50.25'), 50.25, 'plain decimal form strings still work');
    assert.equal(money(domain.MAX_MONEY_EGP), domain.MAX_MONEY_EGP);
    assert.equal(money(domain.MAX_MONEY_EGP + 0.01), null);
  }
  const base = {
    type: 'purchase', placeName: 'محل', pickupAddress: 'أ',
    dropoffAddress: 'ب', details: 'غرض', purchaseEstimate: 200, proposedFare: 50,
  };
  for (const validate of [domain.validateOrderInput, worker.validateOrderInput]) {
    assert.equal(validate({ ...base, proposedFare: 49.99 }).ok, true);
    assert.equal(validate({ ...base, proposedFare: 250 }).ok, false);
    assert.match(validate({ ...base, proposedFare: 250 }).errors.join(' '), /أعلى من 200/);
    assert.equal(validate({ ...base, proposedFare: 1e308 }).ok, false);
    assert.equal(validate({ ...base, proposedFare: [50] }).ok, false);
    assert.equal(validate({ ...base, proposedFare: true }).ok, false);
    assert.equal(validate({ ...base, purchaseEstimate: 1e15 }).ok, false);
    assert.equal(validate({ ...base, purchaseEstimate: domain.MAX_PURCHASE_EGP }).ok, true);
    assert.equal(validate({ ...base, purchaseEstimate: domain.MAX_PURCHASE_EGP + 0.01 }).ok, false);
    assert.equal(validate({ ...base, proposedFare: domain.MAX_FARE_EGP + 0.01 }).ok, false);
    assert.equal(validate({ ...base, promisedMinutes: domain.MAX_PROMISED_MINUTES }).ok, true);
    assert.equal(validate({ ...base, promisedMinutes: domain.MAX_PROMISED_MINUTES + 1 }).ok, false);
    assert.equal(validate({ ...base, promisedMinutes: 1e15 }).ok, false);
    assert.equal(validate({ ...base, promisedMinutes: [45] }).ok, false);
    assert.equal(validate({ ...base, promisedMinutes: true }).ok, false);
    assert.equal(validate({ ...base, promisedMinutes: '45' }).ok, true);
  }
});

test('M-03 domain: effective rating denominator never punishes more five stars', async () => {
  const worker = await import('../worker/src/index.js');
  // One rater, all five stars: effective = 3 + (n-3)*0.25, sum = 5*effective.
  const expected = new Map([
    [3, 4.25], [4, 4.27], [10, 4.38], [20, 4.51], [50, 4.70], [100, 4.81],
  ]);
  for (const trustProfile of [domain.trustProfile, worker.trustProfile]) {
    let previous = 0;
    for (const [n, adjusted] of expected) {
      const effective = 3 + (n - 3) * 0.25;
      const trust = trustProfile({
        roleCompletedOrders: Math.max(3, n), ratingsCount: n,
        effectiveRatingsCount: effective, ratingSum: 5 * effective,
      }, 'captain');
      assert.equal(trust.adjustedRating, adjusted, `${n} ratings from one rater`);
      assert.ok(trust.adjustedRating >= previous, 'more five stars never lowers the average');
      previous = trust.adjustedRating;
      assert.equal(trust.ratingsCount, n, 'raw count stays for display');
      assert.equal(trust.effectiveRatingsCount, effective);
    }
    // Distinct raters keep full weight: 20 distinct five-star ratings
    // (effective 20) beat 20 from one rater (effective 7.25).
    const distinct = trustProfile({
      roleCompletedOrders: 20, ratingsCount: 20,
      effectiveRatingsCount: 20, ratingSum: 100,
    }, 'captain');
    assert.equal(distinct.adjustedRating, 4.76);
    assert.ok(distinct.badges.some((b) => b.key === 'top_rated'));
    const repeated = trustProfile({
      roleCompletedOrders: 50, ratingsCount: 50,
      effectiveRatingsCount: 14.75, ratingSum: 73.75,
    }, 'captain');
    assert.equal(repeated.adjustedRating, 4.70);
    assert.ok(!repeated.badges.some((b) => b.key === 'top_rated'),
      'badge uses effective count and the unrounded adjusted rating');
    const lowConfidence = trustProfile({
      roleCompletedOrders: 25, ratingsCount: 50,
      effectiveRatingsCount: 9, ratingSum: 45,
    }, 'captain');
    assert.equal(lowConfidence.confidence, 'medium',
      'confidence uses effective ratings, not the raw 50');
  }
  // Ranking tie-break: adjusted/effective, not raw average/count.
  const repeated = {
    id: 'a', name: 'أحمد', rankingScore: 90, activityRank: { weightedOrders: 60 },
    stats: { completedOrders: 70, averageRating: 5, ratingsCount: 50, effectiveRatingsCount: 14.75 },
    trust: { adjustedRating: 4.70, effectiveRatingsCount: 14.75 },
  };
  const distinct = {
    id: 'b', name: 'سارة', rankingScore: 90, activityRank: { weightedOrders: 60 },
    stats: { completedOrders: 70, averageRating: 4.9, ratingsCount: 20, effectiveRatingsCount: 20 },
    trust: { adjustedRating: 4.76, effectiveRatingsCount: 20 },
  };
  for (const compare of [domain.compareCaptainRanking, worker.compareCaptainRanking]) {
    assert.ok(compare(distinct, repeated) < 0, 'distinct raters win the tie');
    assert.ok(compare(repeated, distinct) > 0);
  }
});

for (const kind of ['node', 'worker']) {
  test(`${kind} M-01/M-02 API: fractional fare works, impossible fare burns no point`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register('customer');
    const captain = await s.makeCaptain();

    const fractional = await s.createOrder(customer, { proposedFare: 49.99 });
    assert.equal(fractional.status, 201, JSON.stringify(fractional.data));
    assert.equal(fractional.data.order.proposedFare, 49.99);

    const negotiate = await s.req(`/api/orders/${fractional.data.order.id}/offers`, {
      method: 'POST', token: captain.token,
      body: { kind: 'negotiate', fare: 100.99, idempotencyKey: `${kind}-math-10099` },
    });
    assert.equal(negotiate.status, 201, JSON.stringify(negotiate.data));
    assert.equal(negotiate.data.offer.platformFee, 10);
    assert.equal(negotiate.data.offer.captainNet, 90.99);
    assert.equal(s.pointUses(captain.user.id), 1);

    const second = await s.createOrder(customer, { proposedFare: 50 });
    assert.equal(second.status, 201, JSON.stringify(second.data));
    const impossible = await s.req(`/api/orders/${second.data.order.id}/offers`, {
      method: 'POST', token: captain.token,
      body: { kind: 'negotiate', fare: 250, idempotencyKey: `${kind}-math-250` },
    });
    assert.equal(impossible.status, 422, JSON.stringify(impossible.data));
    assert.equal(impossible.data.code, 'fare_fee_tier_unconfigured');
    assert.match(impossible.data.error, /أعلى من 200/);
    assert.match(impossible.data.error, /ما اتخصمتش نقطة/);
    assert.equal(s.pointUses(captain.user.id), 1, 'impossible fare burns no point');
    assert.equal(s.sqlite.prepare(
      'SELECT COUNT(*) c FROM offers WHERE order_id=?',
    ).get(second.data.order.id).c, 0, 'no phantom offer');

    for (const patch of [
      { proposedFare: 250 }, { proposedFare: [50] }, { proposedFare: true },
      { proposedFare: '1e15' }, { purchaseEstimate: 1e308 },
      { purchaseEstimate: domain.MAX_PURCHASE_EGP + 0.01 },
      { promisedMinutes: [45] }, { promisedMinutes: domain.MAX_PROMISED_MINUTES + 1 },
    ]) {
      const refused = await s.createOrder(customer, patch);
      assert.equal(refused.status, 422, `${JSON.stringify(patch)}: ${JSON.stringify(refused.data)}`);
    }

    // Actual purchase amount: strict type and the same purchase bound.
    const order = second.data.order;
    s.sqlite.prepare("UPDATE orders SET status='arrived_pickup', captain_id=? WHERE id=?")
      .run(captain.user.id, order.id);
    for (const actualPurchaseAmount of [[10], true, domain.MAX_PURCHASE_EGP + 0.01]) {
      const refused = await s.req(`/api/orders/${order.id}/purchase`, {
        method: 'POST', token: captain.token, body: { actualPurchaseAmount },
      });
      assert.equal(refused.status, 422, JSON.stringify(refused.data));
    }
    const row = s.sqlite.prepare(
      'SELECT status, actual_purchase_amount FROM orders WHERE id=?',
    ).get(order.id);
    assert.equal(row.status, 'arrived_pickup', 'refused amounts change nothing');
    assert.equal(row.actual_purchase_amount, null);
  });
}
