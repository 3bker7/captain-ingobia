'use strict';
// Money property/boundary tests (software-testing plan §4.5, Instinct
// design): no new dependency — a seeded deterministic generator sweeps
// fares/credits/purchases in exact cents, and the invariants come from
// product law, not from copying implementation output:
//   * configured fare 30..200 EGP -> platform fee in {0,10,15},
//     fee <= fare, fee non-decreasing in fare, captain net >= 0,
//     fare = captainNet + platformFee (money conservation);
//   * a platform-funded fare credit never changes the captain fare,
//     platform fee or captain net, never makes the customer due
//     negative, applies at most the fare, and the remainder stays;
//   * corrupt money types (NaN/Infinity/bool/array/object/exponent
//     strings) are refused with 4xx, never a 500, and create nothing;
//   * the negotiation free-day is the Africa/Cairo calendar day,
//     including the 23h spring-forward and 25h fall-back DST days.
// M-01..M-03 point fixes live in tests/math-logic-m01-m03.test.js;
// this file is the wider property net around them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const domain = require('../src/domain');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');

// mulberry32: tiny deterministic PRNG; the fixed seed makes every run
// sweep the identical cases, so a failure reproduces byte-for-byte.
function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const cents = (value) => Math.round(value * 100);
const egp = (valueCents) => valueCents / 100;

test('property: seeded fare sweep keeps fee set, bound, monotonicity, conservation', async () => {
  const worker = await import('../worker/src/index.js');
  const engines = [
    ['node', domain.feeForFare, domain.money],
    ['worker', worker.feeForFare, worker.money],
  ];
  for (const [kind, feeForFare, money] of engines) {
    const rand = seededRandom(0x1a2b3c4d);
    const faresCents = new Set();
    // Boundary cents around every tier edge plus the configured range.
    for (const edge of [2999, 3000, 3001, 4899, 4900, 4999, 5000, 5001,
      9999, 10000, 10099, 10100, 10101, 19999, 20000, 20001]) faresCents.add(edge);
    for (let i = 0; i < 4000; i += 1) {
      faresCents.add(3000 + Math.floor(rand() * (20000 - 3000 + 1)));
    }
    const sorted = [...faresCents].sort((a, b) => a - b);
    let previousFeeCents = 0;
    for (const fareCents of sorted) {
      const fare = egp(fareCents);
      const fee = feeForFare(fare);
      if (fareCents < 3000 || fareCents > 20000) {
        assert.equal(fee, null, `${kind} fare ${fare} is outside the configured tiers`);
        continue;
      }
      assert.ok([0, 10, 15].includes(fee), `${kind} fee for ${fare} must be 0/10/15, got ${fee}`);
      assert.ok(cents(fee) <= fareCents, `${kind} fee never exceeds fare ${fare}`);
      assert.ok(cents(fee) >= previousFeeCents,
        `${kind} fee is non-decreasing inside the configured range at ${fare}`);
      previousFeeCents = cents(fee);
      const net = money(fare - fee);
      assert.ok(net >= 0, `${kind} captain net never negative at ${fare}`);
      assert.equal(cents(net) + cents(fee), fareCents,
        `${kind} conservation: fare = captainNet + platformFee at ${fare}`);
    }
    // Exact tier law at the edges (product law, independent oracle).
    assert.equal(feeForFare(29.99), null);
    assert.equal(feeForFare(30), 0);
    assert.equal(feeForFare(49.99), 0);
    assert.equal(feeForFare(50), 10);
    assert.equal(feeForFare(100.99), 10);
    assert.equal(feeForFare(101), 15);
    assert.equal(feeForFare(200), 15);
    assert.equal(feeForFare(200.01), null, 'no invented fee above 200');
  }
});

test('property: corrupt money types are refused by domain, never coerced', async () => {
  const worker = await import('../worker/src/index.js');
  const corrupt = [NaN, Infinity, -Infinity, true, false, [], [50], {}, { value: 50 },
    '', ' ', 'abc', '1e3', '0x32', '٥٠ جنيه', null, undefined, 1e308, -1e308];
  const base = {
    type: 'purchase', placeName: 'محل', pickupAddress: 'أ',
    dropoffAddress: 'ب', details: 'غرض', purchaseEstimate: 200, proposedFare: 50,
  };
  for (const [kind, money, validate] of [
    ['node', domain.money, domain.validateOrderInput],
    ['worker', worker.money, worker.validateOrderInput],
  ]) {
    for (const value of corrupt) {
      assert.equal(money(value), null, `${kind} money(${String(value)}) must be null`);
      assert.equal(validate({ ...base, proposedFare: value }).ok, false,
        `${kind} fare ${String(value)} refused`);
      assert.equal(validate({ ...base, purchaseEstimate: value }).ok, false,
        `${kind} purchase limit ${String(value)} refused`);
    }
    // Negative and sub-minimum fares are money-shaped but still refused.
    for (const fare of [-50, -0.01, 0, 29.99]) {
      assert.equal(validate({ ...base, proposedFare: fare }).ok, false,
        `${kind} fare ${fare} refused`);
    }
    assert.equal(validate({ ...base, purchaseEstimate: -0.01 }).ok, false);
    assert.equal(validate({ ...base, purchaseEstimate: 0 }).ok, true,
      `${kind} an explicit written zero purchase limit stays valid`);
  }
});

test('boundary: negotiation day is the Cairo calendar day across DST', async () => {
  const worker = await import('../worker/src/index.js');
  // Egypt 2026: clocks jump forward Fri 2026-04-24 00:00 -> 01:00
  // (23-hour day) and back Thu 2026-10-29 24:00 -> 23:00 (25-hour day).
  const cases = [
    // Spring forward: Cairo midnight starting Apr 24 is 22:00Z Apr 23.
    ['2026-04-23T21:59:59Z', '2026-04-23'],
    ['2026-04-23T22:00:00Z', '2026-04-24'],
    ['2026-04-23T23:30:00Z', '2026-04-24'], // 01:30 wall, after the jump
    ['2026-04-24T20:59:59Z', '2026-04-24'],
    ['2026-04-24T21:00:00Z', '2026-04-25'], // 23h day ends 21:00Z
    // Fall back: the repeated 23:xx hour still belongs to Oct 29.
    ['2026-10-29T20:59:59Z', '2026-10-29'], // 23:59 DST
    ['2026-10-29T21:00:00Z', '2026-10-29'], // 23:00 standard, repeated hour
    ['2026-10-29T21:59:59Z', '2026-10-29'],
    ['2026-10-29T22:00:00Z', '2026-10-30'], // 25h day ends 22:00Z
    // Ordinary winter midnight and year rollover.
    ['2026-12-31T21:59:59Z', '2026-12-31'],
    ['2026-12-31T22:00:00Z', '2027-01-01'],
  ];
  for (const [kind, cairoDateKey, cairoEarningsPeriods] of [
    ['node', domain.cairoDateKey, domain.cairoEarningsPeriods],
    ['worker', worker.cairoDateKey, worker.cairoEarningsPeriods],
  ]) {
    for (const [instant, expected] of cases) {
      assert.equal(cairoDateKey(new Date(instant)), expected,
        `${kind} negotiation date key at ${instant}`);
    }
    // The earnings "today" window spans exactly the DST day lengths.
    const spring = cairoEarningsPeriods(new Date('2026-04-24T12:00:00Z'));
    assert.equal(spring.todayFrom, '2026-04-23T22:00:00.000Z', `${kind} spring day start`);
    const fall = cairoEarningsPeriods(new Date('2026-10-29T12:00:00Z'));
    assert.equal(fall.todayFrom, '2026-10-28T21:00:00.000Z', `${kind} fall day start`);
    const dayLengthHours = (fromIso, nextDayInstant) => (
      (new Date(cairoEarningsPeriods(new Date(nextDayInstant)).todayFrom)
        - new Date(fromIso)) / 3600000);
    assert.equal(dayLengthHours(spring.todayFrom, '2026-04-24T21:00:00Z'), 23,
      `${kind} spring-forward Cairo day is 23 hours`);
    assert.equal(dayLengthHours(fall.todayFrom, '2026-10-29T22:00:00Z'), 25,
      `${kind} fall-back Cairo day is 25 hours`);
  }
  assert.equal(domain.FREE_NEGOTIATIONS_PER_DAY, 3);
  assert.equal(domain.EXTRA_NEGOTIATION_PRICE, 5);
});

// --- API-level conservation with a platform-funded fare credit ---------
let seq = 96000000;
const phone = () => `011${String(seq++).slice(-8)}`;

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
  let req; let sqlite;
  if (kind === 'node') {
    const server = createApp({
      dbPath: ':memory:', allowDevAdminBootstrap: true,
      captainDocumentUploadsEnabled: true,
      env: { CAPTAIN_DAILY_FREE_FEE_ORDERS: '0', DELIVERY_CODE_SECRET: 'money-property-node' },
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(() => new Promise((r) => server.close(r)));
    const base = `http://127.0.0.1:${server.address().port}`;
    req = async (pathname, { method = 'GET', token, body, rawBody } = {}) => {
      const response = await fetch(`${base}${pathname}`, {
        method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: rawBody ?? (body ? JSON.stringify(body) : undefined),
      });
      return { status: response.status, data: await response.json() };
    };
    sqlite = server.db;
  } else {
    const worker = await import('../worker/src/index.js');
    const db = fakeD1();
    sqlite = db.sqlite;
    const env = {
      DB: db, ADMIN_EMAIL: 'admin@money.test', ADMIN_PASSWORD: 'admin-password-123',
      CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1', CAPTAIN_DAILY_FREE_FEE_ORDERS: '0', DELIVERY_CODE_SECRET: 'money-property-worker',
    };
    req = async (pathname, { method = 'GET', token, body, rawBody } = {}) => {
      const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
        method,
        headers: {
          'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: rawBody ?? (body ? JSON.stringify(body) : undefined),
      }), env);
      return { status: response.status, data: await response.json() };
    };
  }
  const register = async (role, extra = {}) => {
    const r = await req('/api/auth/register', {
      method: 'POST',
      body: { role, name: role, phone: phone(), password: 'password123', gender: 'male', ...extra },
    });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  };
  return { req, sqlite, register };
}

for (const kind of ['node', 'worker']) {
  test(`${kind} property: fare credit conserves money and never touches captain income`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register('customer');
    const captain = await s.register('captain', { vehicleType: 'taxi', vehiclePlate: 'أ ب 1234' });
    // Fixture only: document review is covered by its own suite.
    s.sqlite.prepare("UPDATE users SET verification_status='verified' WHERE id=?")
      .run(captain.user.id);

    const rand = seededRandom(kind === 'node' ? 0xC0FFEE : 0xBADA55);
    // Seeded cases plus the three credit relations: below / equal / above fare.
    const cases = [
      { fareCents: 5000, creditCents: 4999, purchaseCents: 12000 },
      { fareCents: 5000, creditCents: 5000, purchaseCents: 0 },
      { fareCents: 3000, creditCents: 25000, purchaseCents: 7550 },
      { fareCents: 20000, creditCents: 1, purchaseCents: 20000 },
    ];
    for (let i = 0; i < 4; i += 1) {
      cases.push({
        fareCents: 3000 + Math.floor(rand() * 17001),
        creditCents: Math.floor(rand() * 30001),
        purchaseCents: Math.floor(rand() * 50001),
      });
    }

    let balanceCents = 0;
    for (const [index, c] of cases.entries()) {
      // Top the fixture balance up to the case credit (grant path itself
      // is covered by the coupon suites; here completion is under test).
      // Fixture only: debt-limit gate is covered by its own suite; keep
      // this captain able to offer across property cases.
      s.sqlite.prepare('UPDATE orders SET debt_applied_at=NULL WHERE captain_id=?')
        .run(captain.user.id);
      balanceCents = c.creditCents;
      s.sqlite.prepare('UPDATE users SET fare_credit_balance=? WHERE id=?')
        .run(egp(balanceCents), customer.user.id);

      const created = await s.req('/api/orders', {
        method: 'POST', token: customer.token,
        body: {
          type: 'purchase', placeName: 'محل', pickupAddress: 'شارع 9',
          dropoffAddress: 'بيت 4', details: 'غرض',
          purchaseEstimate: egp(c.purchaseCents), proposedFare: egp(c.fareCents),
        },
      });
      assert.equal(created.status, 201, JSON.stringify(created.data));
      const orderId = created.data.order.id;
      const offer = await s.req(`/api/orders/${orderId}/offers`, {
        method: 'POST', token: captain.token,
        body: { kind: 'accept', idempotencyKey: `${kind}-money-prop-${index}` },
      });
      assert.equal(offer.status, 201, JSON.stringify(offer.data));
      const expectedFee = domain.feeForFare(egp(c.fareCents));
      assert.equal(offer.data.offer.platformFee, expectedFee);
      assert.equal(cents(offer.data.offer.captainNet) + cents(expectedFee), c.fareCents,
        'offer conservation before any credit');
      const accepted = await s.req(`/api/orders/${orderId}/accept-offer`, {
        method: 'POST', token: customer.token, body: { offerId: offer.data.offer.id },
      });
      assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
      for (const status of ['en_route_pickup', 'arrived_pickup']) {
        const moved = await s.req(`/api/orders/${orderId}/transition`, {
          method: 'POST', token: captain.token, body: { status },
        });
        assert.equal(moved.status, 200, JSON.stringify(moved.data));
      }
      const purchased = await s.req(`/api/orders/${orderId}/purchase`, {
        method: 'POST', token: captain.token,
        body: { actualPurchaseAmount: egp(c.purchaseCents) },
      });
      assert.equal(purchased.status, 200, JSON.stringify(purchased.data));
      for (const status of ['en_route_customer', 'delivered']) {
        const moved = await s.req(`/api/orders/${orderId}/transition`, {
          method: 'POST', token: captain.token, body: { status },
        });
        assert.equal(moved.status, 200, JSON.stringify(moved.data));
      }
      const shown = await s.req(`/api/orders/${orderId}/confirm-receipt`, {
        method: 'POST', token: customer.token, body: {},
      });
      assert.match(shown.data.deliveryCode, /^\d{4}$/, JSON.stringify(shown.data));
      const completed = await s.req(`/api/orders/${orderId}/delivery-code-verify`, {
        method: 'POST', token: captain.token, body: { code: shown.data.deliveryCode },
      });
      assert.equal(completed.status, 200, JSON.stringify(completed.data));
      const order = completed.data.order;

      const appliedCents = Math.min(c.creditCents, c.fareCents);
      assert.equal(cents(order.finalFare), c.fareCents, 'credit never changes captain fare');
      assert.equal(order.platformFee, expectedFee, 'credit never changes platform fee');
      assert.equal(cents(order.fareCreditApplied), appliedCents,
        'credit applies once, capped at the fare');
      assert.equal(cents(order.customerDueTotal),
        c.purchaseCents + c.fareCents + cents(order.customerFee || 0) - appliedCents,
        'customer due = purchase + fare + app fee - platform-funded credit');
      assert.ok(order.customerDueTotal >= 0, 'customer due never negative');

      const ledger = s.sqlite.prepare(
        'SELECT type, amount FROM ledger WHERE order_id=? ORDER BY type',
      ).all(orderId);
      const byType = Object.fromEntries(ledger.map((r) => [r.type, cents(r.amount)]));
      assert.equal(byType.captain_net_fare, c.fareCents - cents(expectedFee),
        'captain net ledger is fare - fee, credit or not');
      assert.ok(byType.captain_net_fare >= 0, 'captain net never negative');
      assert.equal(byType.platform_fee + 0, -cents(expectedFee) + 0);
      assert.equal(byType.captain_net_fare - byType.platform_fee, c.fareCents,
        'ledger conservation: net + fee = fare');
      if (appliedCents > 0) {
        assert.equal(byType.coupon_fare_credit_applied, -appliedCents);
      } else {
        assert.equal(byType.coupon_fare_credit_applied, undefined,
          'no credit ledger row when nothing applied');
      }
      const balance = s.sqlite.prepare(
        'SELECT fare_credit_balance FROM users WHERE id=?',
      ).get(customer.user.id).fare_credit_balance;
      assert.equal(cents(balance), c.creditCents - appliedCents,
        'remainder stays in balance, never negative, never double-spent');
    }
  });

  test(`${kind} property: corrupt money over the API is 4xx, never 500, creates nothing`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register('customer');
    const orderBody = (patch) => ({
      type: 'purchase', placeName: 'محل', pickupAddress: 'أ',
      dropoffAddress: 'ب', details: 'غرض', purchaseEstimate: 200,
      proposedFare: 50, ...patch,
    });
    // 0 and 29.99 are corrupt as a fare (below the 30 minimum) but valid
    // explicit purchase limits, so they are only swept against the fare.
    const corruptValues = [true, [50], { value: 50 }, 'abc', '1e3', '0x32', '', null, -50];
    for (const value of [...corruptValues, 0, 29.99]) {
      for (const field of corruptValues.includes(value)
        ? ['proposedFare', 'purchaseEstimate'] : ['proposedFare']) {
        const refused = await s.req('/api/orders', {
          method: 'POST', token: customer.token, body: orderBody({ [field]: value }),
        });
        assert.ok(refused.status >= 400 && refused.status < 500,
          `${kind} ${field}=${JSON.stringify(value)} -> ${refused.status}, never 500`);
      }
    }
    // Literal NaN/Infinity are not JSON: the body parser must refuse
    // them as a client error, not crash into a 500.
    for (const literal of ['NaN', 'Infinity', '-Infinity']) {
      const refused = await s.req('/api/orders', {
        method: 'POST', token: customer.token,
        rawBody: `{"type":"purchase","placeName":"محل","pickupAddress":"أ","dropoffAddress":"ب","details":"غرض","purchaseEstimate":200,"proposedFare":${literal}}`,
      });
      assert.ok(refused.status >= 400 && refused.status < 500,
        `${kind} literal ${literal} -> ${refused.status}, never 500`);
    }
    const count = s.sqlite.prepare(
      'SELECT COUNT(*) c FROM orders WHERE customer_id=?',
    ).get(customer.user.id).c;
    assert.equal(count, 0, 'corrupt money created no order');
  });
}
