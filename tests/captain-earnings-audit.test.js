'use strict';
// Captain earnings audit: period ledger equation. A fee adjustment made
// today on an order completed before the period must appear in today's
// period (not silently rewrite the completion day), negotiation points
// used in the period must be visible, and gross - collected fees +
// prior-order adjustments = period net. Node + Worker.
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
  test(`${kind} earnings audit: prior-order fee adjustment and points land in the period they happen`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register('customer');
    const captain = await s.makeCaptain();

    // Completed 40 days ago: outside today / last-7-days / this-month.
    const done = await s.completeOrder(customer, captain, 60);
    assert.equal(done.platformFee, 10);
    const old = new Date(Date.now() - 40 * 86400000).toISOString();
    s.sqlite.prepare('UPDATE orders SET completed_at=?, updated_at=? WHERE id=?')
      .run(old, old, done.id);

    // Today: admin reduces that old order's fee by 4 (ledger +4 today).
    const adj = await s.req(`/api/admin/power/orders/${done.id}/fee-adjustment`, {
      method: 'POST', token: s.admin.token,
      body: { mode: 'reduce', amount: 4, reason: 'تعويض تأخير', idempotencyKey: `${kind}-earn-audit-adj` },
    });
    assert.equal(adj.status, 200, JSON.stringify(adj.data));
    assert.equal(adj.data.reduction, 4);

    // Today: one paid negotiation point used, one free used.
    const todayKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
    for (const [i, source] of ['paid', 'free'].entries()) {
      s.sqlite.prepare(`INSERT INTO offers
        (id, order_id, captain_id, kind, fare, status, idempotency_key, created_at, updated_at)
        VALUES(?,?,?,'negotiate',60,'rejected',?,?,?)`)
        .run(`offer-${kind}-${i}`, done.id, captain.user.id, `offer-key-${kind}-${i}`,
          new Date().toISOString(), new Date().toISOString());
      s.sqlite.prepare(`INSERT INTO negotiation_point_uses
        (id, offer_id, captain_id, order_id, date_key, source, idempotency_key, created_at)
        VALUES(?,?,?,?,?,?,?,?)`)
        .run(`use-${kind}-${i}`, `offer-${kind}-${i}`, captain.user.id, done.id,
          todayKey, source, `use-key-${kind}-${i}`, new Date().toISOString());
    }

    const mine = await s.req('/api/orders/mine?limit=30', { token: captain.token });
    assert.equal(mine.status, 200, JSON.stringify(mine.data));
    const { summary } = mine.data;
    const today = summary.periods.today;

    // The old order is not re-counted as today's completion...
    assert.equal(today.completedOrders, 0);
    assert.equal(today.grossFare, 0);
    // ...but today's +4 fee adjustment is visible in today's period and
    // the period equation holds: gross - collected + prior adjustments.
    assert.equal(today.priorOrderFeeAdjustments, 4);
    assert.equal(today.netEarnings, today.grossFare - today.platformFees + today.priorOrderFeeAdjustments);
    assert.equal(today.netEarnings, 4);

    // Points used in the period are visible, split free/paid, and are
    // NOT silently deducted from net (the point was already paid for).
    assert.equal(today.negotiationPointsUsed.free, 1);
    assert.equal(today.negotiationPointsUsed.paid, 1);

    // Total still reconciles with the ledger: captain_net_fare (50)
    // + fee_reduction (4) = screen net (54) = gross 60 - collected 6.
    assert.equal(summary.grossFare, 60);
    assert.equal(summary.platformFees, 6);
    assert.equal(summary.netEarnings, 54);
    assert.equal(summary.periods.total.priorOrderFeeAdjustments, 0,
      'total must not double-count adjustments already in collected fees');
    const ledgerNet = s.sqlite.prepare(`SELECT COALESCE(SUM(amount),0) total FROM ledger
      WHERE user_id=? AND type IN ('captain_net_fare','fee_waiver','fee_reduction','fee_refund','fee_adjustment')`)
      .get(captain.user.id).total;
    assert.equal(ledgerNet, summary.netEarnings);
  });
}

test('earnings UI: prior-order adjustments and period points are labelled, not hidden', () => {
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  assert.match(app, /priorOrderFeeAdjustments/);
  assert.match(app, /تعديلات رسوم طلبات قبل الفترة/);
  assert.match(app, /negotiationPointsUsed/);
  assert.match(app, /نقطة تفاوض مدفوعة استعملتها في الفترة/);
});
