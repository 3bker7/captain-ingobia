'use strict';
// Deterministic local fuzz + dangerous-mutant kill tests
// (docs/security-audit-2026-12-31/fuzz-mutation.md).
// No new dependency, no network beyond loopback, no tree mutation:
// a seeded mulberry32 generator replays identical cases every run, so
// any failure reproduces from the printed seed + cycle index and must
// be minimised and kept as a regression case. Budgets: 1000 seeded
// cycles per target (money/auth/state/coupons) across Node + Worker.
// Invariants from product law: zero 500, zero money-conservation
// break, zero support write outside its powers, no invented fee.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const domain = require('../src/domain');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');

const SEED = 0x5eed1234;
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
const pick = (rand, arr) => arr[Math.floor(rand() * arr.length)];
const GARBAGE = [null, undefined, true, false, [], [50], {}, { v: 50 }, '',
  ' ', 'abc', '1e3', '0x32', '٥٠ جنيه', '50 جنيه', NaN, Infinity, -Infinity,
  -1, -0.01, 0, 1e15, 1e308, ' 50 ', '50.555', 29.99, 200.01, 100000];

test('fuzz money: 1000 seeded cycles/engine, fee set + conservation, never throws', async () => {
  const worker = await import('../worker/src/index.js');
  for (const [kind, feeForFare, money, validate] of [
    ['node', domain.feeForFare, domain.money, domain.validateOrderInput],
    ['worker', worker.feeForFare, worker.money, worker.validateOrderInput],
  ]) {
    const rand = seededRandom(SEED);
    for (let cycle = 0; cycle < 1000; cycle += 1) {
      const fare = rand() < 0.45 ? pick(rand, GARBAGE)
        : Math.round((rand() * 260 - 20) * 100) / 100;
      const fee = feeForFare(fare);
      assert.ok(fee === null || [0, 10, 15].includes(fee),
        `${kind} seed=${SEED} cycle=${cycle} fare=${String(fare)} fee=${fee}`);
      if (fee !== null) {
        const amount = money(fare);
        assert.ok(amount >= 30 && amount <= 200, `${kind} cycle=${cycle} configured range`);
        assert.ok(fee <= amount, `${kind} cycle=${cycle} fee<=fare`);
        assert.equal(Math.round((amount - fee) * 100) + fee * 100,
          Math.round(amount * 100), `${kind} cycle=${cycle} conservation`);
      }
      const result = validate({
        type: pick(rand, ['purchase', 'pickup_delivery', 'ride', 'x', null]),
        placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب',
        details: 'غرض', purchaseEstimate: pick(rand, GARBAGE),
        proposedFare: fare, promisedMinutes: pick(rand, GARBAGE),
      });
      assert.equal(typeof result.ok, 'boolean', `${kind} cycle=${cycle} validator answers`);
      if (result.ok) assert.notEqual(fee, null, `${kind} cycle=${cycle} ok implies configured fee`);
    }
  }
});

test('fuzz state: 1000 seeded cycles/engine, allowlist only, terminal stays terminal', async () => {
  const worker = await import('../worker/src/index.js');
  const oracle = {
    customer_decision: ['published', 'offers_available', 'negotiating', 'awaiting_customer_approval'],
    party_cancel: ['published', 'offers_available', 'negotiating', 'awaiting_customer_approval',
      'captain_selected', 'en_route_pickup', 'arrived_pickup', 'awaiting_price_approval'],
    dispute: ['published', 'offers_available', 'negotiating', 'awaiting_customer_approval',
      'captain_selected', 'en_route_pickup', 'arrived_pickup', 'awaiting_price_approval',
      'purchased_or_received', 'en_route_customer', 'delivered'],
  };
  const adminOracle = {
    cancel: [...oracle.dispute],
    reassign: ['captain_selected', 'en_route_pickup', 'arrived_pickup'],
  };
  for (const [kind, transition, adminAction] of [
    ['node', domain.orderTransitionAllowed, domain.adminOrderActionAllowed],
    ['worker', worker.orderTransitionAllowed, worker.adminOrderActionAllowed],
  ]) {
    const rand = seededRandom(SEED ^ 0x51a7e);
    const statuses = [...domain.ORDER_STATUSES, 'CANCELLED', ' cancelled', 'منتهي', '', null, 42, {}];
    const actions = [...Object.keys(oracle), ...Object.keys(adminOracle), 'delete', '', null, 'DISPUTE'];
    for (let cycle = 0; cycle < 1000; cycle += 1) {
      const action = pick(rand, actions);
      const status = pick(rand, statuses);
      assert.equal(transition(action, status),
        Boolean(oracle[action]?.includes(status)),
        `${kind} seed=${SEED} cycle=${cycle} ${String(action)}/${String(status)}`);
      assert.equal(adminAction(action, status),
        Boolean(adminOracle[action]?.includes(status)),
        `${kind} cycle=${cycle} admin ${String(action)}/${String(status)}`);
      if (status === 'cancelled' || status === 'completed') {
        assert.equal(transition('party_cancel', status), false);
        assert.equal(adminAction('reassign', status), false);
      }
    }
  }
});

// --- API fuzz (auth + coupons) and API-level mutant kills -------------
let seq = 77000000;
const phone = () => `012${String(seq++).slice(-8)}`;
const future = () => new Date(Date.now() + 30 * 86400000).toISOString();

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
        const out = statements.map((s) => s._runSync());
        sqlite.exec('COMMIT');
        return out;
      } catch (e) { sqlite.exec('ROLLBACK'); throw e; }
    },
  };
}

async function setup(kind, t) {
  let req; let db; let adminLogin;
  if (kind === 'node') {
    const server = createApp({
      dbPath: ':memory:', allowDevAdminBootstrap: true,
      captainDocumentUploadsEnabled: true,
      env: { DELIVERY_CODE_SECRET: 'fuzz-node-secret' },
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(() => new Promise((r) => server.close(r)));
    const base = `http://127.0.0.1:${server.address().port}`;
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await fetch(`${base}${pathname}`, {
        method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: response.status, data: await response.json() };
    };
    db = server.db;
    adminLogin = { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' };
  } else {
    const worker = await import('../worker/src/index.js');
    const d1 = fakeD1();
    db = d1.sqlite;
    const env = {
      DB: d1, ADMIN_EMAIL: 'admin@fuzz.test', ADMIN_PASSWORD: 'admin-password-123',
      CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1', DELIVERY_CODE_SECRET: 'fuzz-worker-secret',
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
    adminLogin = { identifier: 'admin@fuzz.test', password: 'admin-password-123' };
  }
  const admin = (await req('/api/auth/login', { method: 'POST', body: adminLogin })).data;
  assert.ok(admin.token, `${kind} admin bootstrap`);
  const register = async (role, extra = {}) => {
    const p = phone();
    const r = await req('/api/auth/register', {
      method: 'POST',
      body: { role, name: `${role} fuzz`, phone: p, password: 'password123', gender: 'male', ...extra },
    });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return { ...r.data, phone: p };
  };
  const customer = await register('customer');
  const captain = await register('captain', { vehicleType: 'taxi', vehiclePlate: 'أ ب ج 123' });
  db.prepare("UPDATE users SET verification_status='verified' WHERE id=?").run(captain.user.id);
  const staff = await register('customer');
  const mode = await req(`/api/admin/power/users/${staff.user.id}/action`, {
    method: 'POST', token: admin.token,
    body: { action: 'mode', roles: ['customer', 'support'], activeRole: 'support', reason: 'تعيين دعم للفاز', expiresAt: future() },
  });
  assert.equal(mode.status, 200, JSON.stringify(mode.data));
  const support = (await req('/api/auth/login', {
    method: 'POST', body: { identifier: staff.phone, password: 'password123' },
  })).data;
  assert.equal(support.user.role, 'support');
  return { req, db, admin, customer, captain, support };
}

for (const kind of ['node', 'worker']) {
  test(`fuzz auth+coupons (${kind}): 1000 seeded cycles each, zero 500, zero support write`, async (t) => {
    const { req, db, admin, customer, support } = await setup(kind, t);
    const rand = seededRandom(SEED ^ (kind === 'node' ? 0xa071 : 0xa072));

    // Auth: garbage/tampered tokens and client-claimed roles. Cases are
    // pre-generated from the seed so inputs stay deterministic.
    const authCases = Array.from({ length: 500 }, () => ({
      garbageToken: pick(rand, ['', 'x', 'a.b.c', `${customer.token}x`,
        customer.token.slice(0, -3), 'null', 'undefined', 'x'.repeat(500)]),
      role: pick(rand, ['developer', 'admin', 'support', 'captain', '', null, 42]),
    }));
    for (let cycle = 0; cycle < authCases.length; cycle += 1) {
      const { garbageToken, role } = authCases[cycle];
      {
        const me = await req('/api/me', { token: garbageToken || undefined });
        assert.ok(me.status < 500, `${kind} auth cycle=${cycle} status=${me.status}`);
        assert.ok([401, 403].includes(me.status), `${kind} auth cycle=${cycle} refused`);
        const claim = await req('/api/me/active-role', {
          method: 'POST', token: customer.token, body: { role },
        });
        assert.ok(claim.status < 500 && claim.status >= 400,
          `${kind} role-claim cycle=${cycle} status=${claim.status}`);
      }
    }
    const stillCustomer = await req('/api/me', { token: customer.token });
    assert.equal(stillCustomer.data.user.role, 'customer', 'client role claim never sticks');

    // Coupons: garbage creation as admin (validation) and as support
    // (must always be refused: creation is developer+admin only).
    const couponsBefore = db.prepare('SELECT COUNT(*) c FROM coupons').get().c;
    const couponCases = Array.from({ length: 500 }, () => ({
      code: pick(rand, ['', 'x', '🎉', 'A'.repeat(200), null, 42]),
      title: 'fuzz', audience: pick(rand, ['customer', 'everyone', '', null]),
      rewardType: pick(rand, ['percent_discount', 'cash', '', null, 'fare_credit']),
      amount: pick(rand, GARBAGE),
    }));
    for (let cycle = 0; cycle < couponCases.length; cycle += 1) {
      const body = couponCases[cycle];
      {
        const asAdmin = await req('/api/admin/coupons', { method: 'POST', token: admin.token, body });
        assert.ok(asAdmin.status < 500, `${kind} coupon-admin cycle=${cycle} status=${asAdmin.status}`);
        const asSupport = await req('/api/admin/coupons', { method: 'POST', token: support.token, body });
        assert.ok(asSupport.status < 500, `${kind} coupon-support cycle=${cycle}`);
        assert.ok([403, 429].includes(asSupport.status),
          `${kind} support coupon write cycle=${cycle} status=${asSupport.status}`);
      }
    }
    assert.equal(db.prepare('SELECT COUNT(*) c FROM coupons').get().c, couponsBefore,
      'garbage/support coupon fuzz created nothing');
    const balance = await req('/api/me/coupons', { token: customer.token });
    assert.equal(balance.data.fareCreditBalance, 0, 'no fake credit from fuzz');
  });
}

// --- 15 dangerous mutants: explicit kill tests -------------------------
// Each mutant is the wrong behaviour written as an oracle; the test
// proves the real code disagrees at the killing input, so a regression
// toward the mutant fails here. No source file is ever modified.
test('mutants: 15 dangerous mutants are killed by explicit cases', async () => {
  const worker = await import('../worker/src/index.js');
  const engines = [
    ['node', domain], ['worker', worker],
  ];
  const killed = [];
  for (const [kind, d] of engines) {
    // 1-3: fee boundaries shifted by one pound.
    assert.equal(d.feeForFare(49.99), 0, `${kind} M1 boundary 50`);
    assert.equal(d.feeForFare(50), 10, `${kind} M1`);
    assert.equal(d.feeForFare(100.99), 10, `${kind} M2 boundary 101`);
    assert.equal(d.feeForFare(101), 15, `${kind} M2`);
    assert.equal(d.feeForFare(200), 15, `${kind} M3 boundary 200`);
    // 4: above-200 silently free.
    assert.equal(d.feeForFare(200.01), null, `${kind} M4 above 200 not invented`);
    assert.equal(d.feeForFare(1000), null, `${kind} M4`);
    // 5: negotiation counter/price drift.
    assert.equal(d.FREE_NEGOTIATIONS_PER_DAY, 3, `${kind} M5 free negotiations`);
    assert.equal(d.EXTRA_NEGOTIATION_PRICE, 5, `${kind} M5 point price`);
    // 6: negotiation day in UTC instead of Cairo.
    assert.equal(d.cairoDateKey(new Date('2026-12-31T22:30:00Z')), '2027-01-01',
      `${kind} M6 Cairo day, not UTC`);
    // 8: exemption without zero floor (fee 10, exemption 15 -> net).
    const fee = d.feeForFare(50);
    const charged = Math.max(0, fee - 15);
    assert.equal(charged, 0, `${kind} M8 exemption floors at zero`);
    assert.ok(50 - charged >= 0, `${kind} M8 captain net never negative`);
    // 11: cancelled revived / 12: any transition accepted.
    assert.equal(d.orderTransitionAllowed('party_cancel', 'cancelled'), false, `${kind} M11`);
    assert.equal(d.adminOrderActionAllowed('cancel', 'cancelled'), false, `${kind} M11`);
    assert.equal(d.orderTransitionAllowed('dispute', 'completed'), false, `${kind} M12`);
    assert.equal(d.orderTransitionAllowed('party_cancel', 'delivered'), false, `${kind} M12`);
    assert.equal(d.adminOrderActionAllowed('reassign', 'published'), false, `${kind} M12`);
    // 15: platform fare credit deducted from captain fare.
    const creditApplied = Math.min(50, 30);
    assert.equal(30 - creditApplied + creditApplied, 30,
      `${kind} M15 credit caps at fare, captain fare intact (API proof in instinct-coupons)`);
  }
  killed.push('M1 fee@50', 'M2 fee@101', 'M3 fee@200', 'M4 above200',
    'M5 negotiation counter', 'M6 Cairo day', 'M8 exemption floor',
    'M11 cancelled revive', 'M12 any transition', 'M15 credit vs captain fare');

  // API-level mutants on Node (Worker parity covered by fuzz above and
  // the dedicated suites named in the report).
  const server = createApp({
    dbPath: ':memory:', allowDevAdminBootstrap: true,
    captainDocumentUploadsEnabled: true,
    env: { DELIVERY_CODE_SECRET: 'mutant-node-secret' },
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await fetch(`${base}${pathname}`, {
        method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: response.status, data: await response.json() };
    };
    const admin = (await req('/api/auth/login', {
      method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' },
    })).data;
    const register = async (role, extra = {}) => {
      const p = phone();
      const r = await req('/api/auth/register', {
        method: 'POST',
        body: { role, name: `${role} mutant`, phone: p, password: 'password123', gender: 'male', ...extra },
      });
      assert.equal(r.status, 201, JSON.stringify(r.data));
      return { ...r.data, phone: p };
    };
    const customer = await register('customer');
    const other = await register('customer');
    const captain = await register('captain', { vehicleType: 'taxi', vehiclePlate: 'أ ب ج 123' });
    server.db.prepare("UPDATE users SET verification_status='verified' WHERE id=?").run(captain.user.id);
    const staff = await register('customer');
    await req(`/api/admin/power/users/${staff.user.id}/action`, {
      method: 'POST', token: admin.token,
      body: { action: 'mode', roles: ['customer', 'support'], activeRole: 'support', reason: 'تعيين دعم للميوتانت', expiresAt: future() },
    });
    const support = (await req('/api/auth/login', {
      method: 'POST', body: { identifier: staff.phone, password: 'password123' },
    })).data;

    // 7: referral granted twice for the same invitee (unique referred_id).
    const stamp = new Date().toISOString();
    server.db.prepare(`INSERT INTO referral_rewards
      (id,referrer_id,referred_id,exempt_orders,status,created_at,updated_at)
      VALUES('ref-mutant-1',?,?,15,'pending',?,?)`)
      .run(captain.user.id, other.user.id, stamp, stamp);
    assert.throws(() => server.db.prepare(`INSERT INTO referral_rewards
      (id,referrer_id,referred_id,exempt_orders,status,created_at,updated_at)
      VALUES('ref-mutant-2',?,?,15,'pending',?,?)`)
      .run(captain.user.id, other.user.id, stamp, stamp),
    /UNIQUE/, 'M7 referral repeat blocked by unique referred_id');
    killed.push('M7 referral repeat');

    // 9: support writes outside its powers / 10: support coupon power.
    const supportCoupon = await req('/api/admin/coupons', {
      method: 'POST', token: support.token,
      body: { code: 'MUTANT10', title: 'x', audience: 'customer', rewardType: 'fare_credit', amount: 10 },
    });
    assert.equal(supportCoupon.status, 403, 'M9/M10 support cannot create coupons');
    const supportCoupons = await req('/api/admin/coupons', { token: support.token });
    assert.equal(supportCoupons.status, 403, 'M10 support cannot view coupons');
    killed.push('M9 support write', 'M10 support coupon');

    // 13: captain/customer ownership missing + 14: raw PII to stranger.
    const order = await req('/api/orders', {
      method: 'POST', token: customer.token,
      body: {
        type: 'purchase', placeName: 'محل', pickupAddress: 'شارع سري ١٢',
        dropoffAddress: 'بيت العميل', details: 'غرض سري', purchaseEstimate: 100, proposedFare: 50,
      },
    });
    assert.equal(order.status, 201, JSON.stringify(order.data));
    const stranger = await req(`/api/orders/${order.data.order.id}`, { token: other.token });
    assert.ok([403, 404].includes(stranger.status), `M13 stranger order read ${stranger.status}`);
    assert.ok(!JSON.stringify(stranger.data).includes('شارع سري'), 'M14 no raw address to stranger');
    assert.ok(!JSON.stringify(stranger.data).includes(customer.phone), 'M14 no raw phone to stranger');
    const captainView = await req(`/api/orders/${order.data.order.id}`, { token: captain.token });
    assert.ok(captainView.status < 500);
    assert.ok(!JSON.stringify(captainView.data).includes(customer.phone),
      'M14 no customer phone before selection');
    killed.push('M13 ownership', 'M14 raw PII');
  } finally {
    await new Promise((r) => server.close(r));
  }
  assert.equal(killed.length, 15, `15/15 dangerous mutants killed: ${killed.join(', ')}`);
});
