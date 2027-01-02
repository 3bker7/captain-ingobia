'use strict';
// Captain earnings clarity: best fee relief (never a weaker grant blocking
// a full exemption, never a consumable burned when a non-consumable covers
// the fee, never burned on a zero-fee fare), separated summary
// (gross/standard/relief/collected/net + platform-funded coupon credit),
// and negotiation cost + free-reset stated before sending. Node + Worker.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { approveCaptainDocuments } = require('./helpers/captain-documents');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');
let seq = 91000000;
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
      _sql: sql,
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
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-earnings-'));
    const server = createApp({
      dbPath: path.join(dir, 'test.sqlite'), allowDevAdminBootstrap: true,
      captainDocumentUploadsEnabled: true,
      env: { CAPTAIN_DAILY_FREE_FEE_ORDERS: '0', DELIVERY_CODE_SECRET: 'earnings-node-secret' },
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
      DB: db, ADMIN_EMAIL: 'admin@earnings.test', ADMIN_PASSWORD: 'admin-password-123',
      CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1', CAPTAIN_DAILY_FREE_FEE_ORDERS: '0', DELIVERY_CODE_SECRET: 'earnings-worker-secret',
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
      method: 'POST', body: { identifier: 'admin@earnings.test', password: 'admin-password-123' },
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
    const captain = await register('captain', { vehicleType: 'taxi' });
    await approveCaptainDocuments(req, captain.token, admin.token);
    const verified = await req(`/api/admin/users/${captain.user.id}/verify`, {
      method: 'POST', token: admin.token, body: {},
    });
    assert.equal(verified.status, 200, JSON.stringify(verified.data));
    return captain;
  };
  let orderSeq = 0;
  const completeOrder = async (customer, captain, fare) => {
    orderSeq += 1;
    const created = await req('/api/orders', {
      method: 'POST', token: customer.token,
      body: {
        type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب',
        details: 'غرض', purchaseEstimate: 200, proposedFare: fare,
      },
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const order = created.data.order;
    const offer = await req(`/api/orders/${order.id}/offers`, {
      method: 'POST', token: captain.token,
      body: { kind: 'accept', idempotencyKey: `${kind}-earnings-${orderSeq}` },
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
    const done = await req(`/api/orders/${order.id}/delivery-code-verify`, {
      method: 'POST', token: captain.token, body: { code: shown.data.deliveryCode },
    });
    assert.equal(done.status, 200, JSON.stringify(done.data));
    return done.data.order;
  };
  const grant = async (captain, body) => {
    const r = await req('/api/admin/power/fee-exemptions', {
      method: 'POST', token: admin.token,
      body: { userId: captain.user.id, reason: 'اختبار وضوح الأرباح', ...body },
    });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data.exemption;
  };
  return { req, admin, sqlite, register, makeCaptain, completeOrder, grant };
}

for (const kind of ['node', 'worker']) {
  test(`${kind} earnings: best relief, no silent burn, separated summary, negotiation cost/reset`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register('customer');
    const usesFor = (captain) => s.sqlite.prepare(
      'SELECT * FROM fee_exemption_uses WHERE user_id=? ORDER BY created_at,id',
    ).all(captain.user.id);

    // A weaker older percent grant must not block a full orders exemption.
    const captainA = await s.makeCaptain();
    await s.grant(captainA, { kind: 'percent', amount: 10, idempotencyKey: `${kind}-earn-percent` });
    const ordersGrant = await s.grant(captainA, { kind: 'orders', orders: 1, idempotencyKey: `${kind}-earn-orders` });
    const pointsA = await s.req('/api/captain/points', { token: captainA.token });
    assert.equal(pointsA.status, 200, JSON.stringify(pointsA.data));
    assert.deepEqual(pointsA.data.points.feeRelief.options.map((o) => o.kind).sort(), ['orders', 'percent']);
    assert.equal(pointsA.data.points.nextNegotiationCost.kind, 'free');
    assert.equal(pointsA.data.points.nextNegotiationCost.moneyNow, 0);
    assert.ok(Date.parse(pointsA.data.points.freeResetsAt) > Date.now(), 'free allowance reset is in the future');
    const doneA = await s.completeOrder(customer, captainA, 50);
    assert.equal(doneA.standardPlatformFee, 10);
    assert.equal(doneA.platformFee, 0, 'full exemption wins over 10% grant');
    assert.equal(usesFor(captainA)[0].kind, 'orders');
    assert.equal(s.sqlite.prepare('SELECT orders_remaining FROM fee_exemptions WHERE id=?')
      .get(ordersGrant.id).orders_remaining, 0);

    // A fixed grant covering the whole fee is spent before the consumable
    // counter, so the exempt order is not burned for nothing.
    const captainB = await s.makeCaptain();
    s.sqlite.prepare('UPDATE users SET fee_exempt_orders=1 WHERE id=?').run(captainB.user.id);
    await s.grant(captainB, { kind: 'fixed', amount: 100, idempotencyKey: `${kind}-earn-fixed` });
    const doneB = await s.completeOrder(customer, captainB, 50);
    assert.equal(doneB.platformFee, 0);
    assert.equal(usesFor(captainB)[0].kind, 'fixed');
    assert.equal(s.sqlite.prepare('SELECT fee_exempt_orders FROM users WHERE id=?')
      .get(captainB.user.id).fee_exempt_orders, 1, 'counter exemption preserved');

    // A zero-fee fare (30-49 tier) never consumes an exemption.
    const captainC = await s.makeCaptain();
    s.sqlite.prepare('UPDATE users SET fee_exempt_orders=1 WHERE id=?').run(captainC.user.id);
    const doneC = await s.completeOrder(customer, captainC, 40);
    assert.equal(doneC.standardPlatformFee, 0);
    assert.equal(doneC.platformFee, 0);
    assert.equal(usesFor(captainC).length, 0);
    assert.equal(s.sqlite.prepare('SELECT fee_exempt_orders FROM users WHERE id=?')
      .get(captainC.user.id).fee_exempt_orders, 1);

    // Coupon fare credit is platform-funded and separated: it never
    // reduces the captain fare, fee or net.
    const captainD = await s.makeCaptain();
    s.sqlite.prepare('UPDATE users SET fare_credit_balance=20 WHERE id=?').run(customer.user.id);
    const doneD = await s.completeOrder(customer, captainD, 60);
    assert.equal(doneD.platformFee, 10);
    assert.equal(doneD.fareCreditApplied, 20);
    const mine = await s.req('/api/orders/mine?limit=30', { token: captainD.token });
    assert.equal(mine.status, 200, JSON.stringify(mine.data));
    assert.deepEqual(
      [mine.data.summary.grossFare, mine.data.summary.standardPlatformFees,
        mine.data.summary.feeRelief, mine.data.summary.platformFees,
        mine.data.summary.netEarnings, mine.data.summary.fareCreditApplied],
      [60, 10, 0, 10, 50, 20]);
    assert.equal(mine.data.summary.periods.today.fareCreditApplied, 20);

    // Negotiation cost transitions free -> paid point -> unavailable, with
    // the reset instant always present.
    const dateKey = pointsA.data.points.dateKey;
    s.sqlite.prepare(`INSERT INTO negotiation_usage(captain_id,date_key,free_used,paid_used)
      VALUES(?,?,3,0) ON CONFLICT(captain_id,date_key) DO UPDATE SET free_used=3`)
      .run(captainA.user.id, dateKey);
    s.sqlite.prepare(`INSERT INTO point_wallets(captain_id,balance) VALUES(?,2)
      ON CONFLICT(captain_id) DO UPDATE SET balance=2`).run(captainA.user.id);
    let points = (await s.req('/api/captain/points', { token: captainA.token })).data.points;
    assert.equal(points.freeRemaining, 0);
    assert.deepEqual(
      [points.nextNegotiationCost.kind, points.nextNegotiationCost.moneyNow, points.nextNegotiationCost.pointPrice],
      ['paid', 0, 5]);
    assert.ok(points.freeResetsAt);
    s.sqlite.prepare('UPDATE point_wallets SET balance=0 WHERE captain_id=?').run(captainA.user.id);
    points = (await s.req('/api/captain/points', { token: captainA.token })).data.points;
    assert.equal(points.nextNegotiationCost.kind, 'unavailable');
    assert.ok(points.freeResetsAt);
  });
}

test('earnings UI: expected net with relief, coupon separation, cost/reset before negotiating, above-200 explained', () => {
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  assert.match(app, /function captainFeePreview\(fare\)/);
  assert.match(app, /إعفاء\/تخفيض متوقع/);
  assert.match(app, /الإعفاء بيتحجز عند إكمال الطلب/);
  assert.match(app, /رصيد كوبون العميل .* تحملته المنصة ومش مخصوم من أجرتك/);
  assert.match(app, /مش مخصوم من أجرتك ولا من صافيك/);
  assert.match(app, /function negotiationCostText\(\)/);
  assert.match(app, /المجاني يرجع .* بتوقيت القاهرة/);
  assert.match(app, /هيخصم نقطة مدفوعة واحدة من رصيدك/);
  assert.match(app, /مفيش محاولات تفاوض متاحة دلوقتي/);
  assert.match(app, /أجرة 201 ج:.*مش مغطاة بشريحة رسوم حاليًا/);
  assert.match(app, /الصافي غير محدد حاليًا لأن مفيش شريحة رسوم للأجرة دي/);
  assert.match(app, /المجاني اليومي الأول/);
  assert.match(app, /المجاني اليومي الأول/);
  // No expected earnings presented as executed, no coupon as captain deduction.
  assert.doesNotMatch(app, /خصم كوبون من أرباح|أرباح متوقعة مضمونة/);
});
