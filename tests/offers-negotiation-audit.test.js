'use strict';
/*
 * Offers/negotiation audit (2026-12-31): clear per-offer customer total,
 * arrival order with no paid/point/rank priority, expiry announced to
 * both parties, one unified public field set, no captain economics or
 * activity/ranking statistics for the customer, and no automatic
 * re-offer after rejection/expiry (manual re-offer stays possible).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { approveCaptainDocuments } = require('./helpers/captain-documents');
const { launchApp } = require('./helpers/e2e-harness');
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
  let req; let admin; let sqlite; let base = null;
  if (kind === 'node') {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-offers-audit-'));
    const server = createApp({
      dbPath: path.join(dir, 'test.sqlite'), allowDevAdminBootstrap: true,
      captainDocumentUploadsEnabled: true,
      env: { DELIVERY_CODE_SECRET: 'offers-audit-node-secret' },
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(async () => {
      await new Promise((r) => server.close(r));
      fs.rmSync(dir, { recursive: true, force: true });
    });
    base = `http://127.0.0.1:${server.address().port}`;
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
      DB: db, ADMIN_EMAIL: 'admin@offers-audit.test', ADMIN_PASSWORD: 'admin-password-123',
      CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1', DELIVERY_CODE_SECRET: 'offers-audit-worker-secret',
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
      method: 'POST', body: { identifier: 'admin@offers-audit.test', password: 'admin-password-123' },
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
  const makeCaptain = async (name) => {
    const captain = await register('captain', { name, vehicleType: 'taxi', vehiclePlate: 'أ ب 1234' });
    await approveCaptainDocuments(req, captain.token, admin.token);
    const verified = await req(`/api/admin/users/${captain.user.id}/verify`, {
      method: 'POST', token: admin.token, body: {},
    });
    assert.equal(verified.status, 200, JSON.stringify(verified.data));
    return captain;
  };
  const makeOrder = async (customer) => {
    const created = await req('/api/orders', {
      method: 'POST', token: customer.token,
      body: {
        type: 'purchase', placeName: 'محل', pickupAddress: 'شارع خاص 9',
        dropoffAddress: 'بيت العميل 4', details: 'غرض',
        purchaseEstimate: 200, proposedFare: 50,
      },
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    return created.data.order;
  };
  const notifications = (userId, title) => sqlite.prepare(
    'SELECT COUNT(*) c FROM notifications WHERE user_id=? AND title=?',
  ).get(userId, title).c;
  return { req, admin, sqlite, base, register, makeCaptain, makeOrder, notifications };
}

for (const kind of ['node', 'worker']) {
  test(`${kind} offers audit: total, arrival order, unified public fields, no captain private stats`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register('customer', { name: 'عميل' });
    const captainA = await s.makeCaptain('أحمد نصر');
    const captainB = await s.makeCaptain('سارة محمد');
    const order = await s.makeOrder(customer);

    // A negotiates first (spends a point, higher fare); B accepts second
    // (free, cheaper). Arrival order must win over price/points/rank.
    const offerA = await s.req(`/api/orders/${order.id}/offers`, {
      method: 'POST', token: captainA.token,
      body: { kind: 'negotiate', fare: 70, idempotencyKey: `${kind}-audit-a` },
    });
    assert.equal(offerA.status, 201, JSON.stringify(offerA.data));
    assert.equal(offerA.data.offer.platformFee, 10, 'captain sees own fee');
    assert.equal(offerA.data.offer.captainNet, 60, 'captain sees own net');
    const offerB = await s.req(`/api/orders/${order.id}/offers`, {
      method: 'POST', token: captainB.token,
      body: { kind: 'accept', idempotencyKey: `${kind}-audit-b` },
    });
    assert.equal(offerB.status, 201, JSON.stringify(offerB.data));

    const view = await s.req(`/api/orders/${order.id}`, { token: customer.token });
    assert.equal(view.status, 200, JSON.stringify(view.data));
    const offers = view.data.order.offers;
    assert.deepEqual(offers.map((o) => o.id), [offerA.data.offer.id, offerB.data.offer.id],
      'arrival order only: cheaper/free/rank never jumps ahead');
    assert.deepEqual(offers.map((o) => o.customerPurchaseLimit), [200, 200]);
    assert.deepEqual(offers.map((o) => o.customerTotalBeforeFareCredit), [270, 250],
      'clear per-offer total = purchase limit + offer fare');
    for (const offer of offers) {
      assert.equal(offer.platformFee, null, 'no platform fee for customer');
      assert.equal(offer.captainNet, null, 'no captain net for customer');
      assert.equal(offer.feeNeedsAdminConfig, null);
      assert.equal(offer.captain.activityRank, null, 'no activity rank for customer');
      assert.equal(offer.captain.rankingEligible, false, 'no ranking flag for customer');
      assert.deepEqual(Object.keys(offer.captain.stats).sort(),
        ['averageRating', 'completedOrders', 'ratingsCount'],
        'only public trust stats, no internal captain statistics');
      assert.ok(offer.expiresAt, 'expiry announced to customer');
    }
    assert.deepEqual(Object.keys(offers[0]).sort(), Object.keys(offers[1]).sort(),
      'unified offer fields');
    assert.deepEqual(Object.keys(offers[0].captain).sort(), Object.keys(offers[1].captain).sort(),
      'unified captain fields');

    // The captain's own view keeps economics and the same expiry.
    const ownView = await s.req(`/api/orders/${order.id}`, { token: captainA.token });
    assert.equal(ownView.data.order.offers.length, 1, 'captain sees only own offer');
    assert.equal(ownView.data.order.offers[0].platformFee, 10);
    assert.equal(ownView.data.order.offers[0].expiresAt, offers[0].expiresAt,
      'same expiry announced to both parties');
  });

  test(`${kind} offers audit: reject and expiry notify once, never auto re-offer`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register('customer');
    const captainA = await s.makeCaptain('كابتن أول');
    const captainB = await s.makeCaptain('كابتن تاني');
    const order = await s.makeOrder(customer);
    const offerA = (await s.req(`/api/orders/${order.id}/offers`, {
      method: 'POST', token: captainA.token,
      body: { kind: 'negotiate', fare: 70, idempotencyKey: `${kind}-audit-reject-a` },
    })).data.offer;
    const offerB = (await s.req(`/api/orders/${order.id}/offers`, {
      method: 'POST', token: captainB.token,
      body: { kind: 'accept', idempotencyKey: `${kind}-audit-reject-b` },
    })).data.offer;
    const offerCount = () => s.sqlite.prepare(
      'SELECT COUNT(*) c FROM offers WHERE order_id=?').get(order.id).c;
    assert.equal(offerCount(), 2);

    const rejected = await s.req(`/api/orders/${order.id}/reject-offer`, {
      method: 'POST', token: customer.token, body: { offerId: offerA.id },
    });
    assert.equal(rejected.status, 200, JSON.stringify(rejected.data));
    assert.equal(s.notifications(captainA.user.id, 'العميل رفض عرضك'), 1,
      'captain is told about the rejection');
    assert.equal(offerCount(), 2, 'no automatic re-offer after rejection');
    const duplicateReject = await s.req(`/api/orders/${order.id}/reject-offer`, {
      method: 'POST', token: customer.token, body: { offerId: offerA.id },
    });
    assert.equal(duplicateReject.status, 404, JSON.stringify(duplicateReject.data));
    assert.equal(s.notifications(captainA.user.id, 'العميل رفض عرضك'), 1,
      'duplicate reject does not re-notify');

    // Expiry of the remaining offer announces to BOTH parties exactly once.
    s.sqlite.prepare('UPDATE offers SET expires_at=? WHERE id=?')
      .run(new Date(Date.now() - 1000).toISOString(), offerB.id);
    const expiredView = await s.req(`/api/orders/${order.id}`, { token: customer.token });
    assert.equal(expiredView.data.order.status, 'published');
    assert.equal(s.notifications(customer.user.id, 'انتهى عرض كابتن'), 1);
    assert.equal(s.notifications(captainB.user.id, 'انتهى عرضك'), 1);
    await s.req(`/api/orders/${order.id}`, { token: customer.token });
    assert.equal(s.notifications(customer.user.id, 'انتهى عرض كابتن'), 1,
      'expiry notification is not duplicated on re-read');
    assert.equal(s.notifications(captainB.user.id, 'انتهى عرضك'), 1);
    assert.equal(offerCount(), 2, 'no automatic re-offer after expiry');

    // Manual re-offer by the captain's own explicit action still works.
    const manual = await s.req(`/api/orders/${order.id}/offers`, {
      method: 'POST', token: captainA.token,
      body: { kind: 'accept', idempotencyKey: `${kind}-audit-manual-again` },
    });
    assert.equal(manual.status, 201, JSON.stringify(manual.data));
    assert.equal(offerCount(), 3);
  });
}

test('offers audit UI: customer total/vehicle, captain own pending then rejected state', async (t) => {
  const s = await setup('node', t);
  const customer = await s.register('customer', { name: 'عميل واجهة' });
  const captain = await s.makeCaptain('أحمد نصر');
  const order = await s.makeOrder(customer);
  const offer = (await s.req(`/api/orders/${order.id}/offers`, {
    method: 'POST', token: captain.token,
    body: { kind: 'negotiate', fare: 70, idempotencyKey: 'audit-ui-offer' },
  })).data.offer;

  const boot = async (token) => {
    const ui = launchApp({ base: s.base, token, width: 360 });
    await ui.waitFor('signed-in boot', () => (
      ui.requests.some((row) => row.path === '/api/me' && row.status === 200)
      && ui.document.querySelector('.bottom-nav')));
    await ui.clickView('orders');
    await ui.settle(300);
    return ui;
  };

  const customerUi = await boot(customer.token);
  assert.match(customerUi.text(), /أعلى إجمالي قبل موافقة جديدة/);
  assert.match(customerUi.text(), /270 ج/);
  assert.match(customerUi.text(), /حد المشتريات 200 ج \+ أجرة الكابتن 70 ج/);
  assert.match(customerUi.text(), /تاكسي/);
  assert.doesNotMatch(customerUi.text(), /أداء عالي|taxi|صافي|رسوم المنصة 10/);

  const captainUi = await boot(captain.token);
  assert.match(captainUi.text(), /عرضك مستني اختيار العميل/);
  assert.match(captainUi.text(), /العرض صالح 10 دقائق|العرض صالح 9 دقائق/);
  assert.equal(
    captainUi.document.querySelector(`[data-action="direct-accept"][data-order="${order.id}"]`),
    null, 'no duplicate send box while own offer is pending');

  const rejected = await s.req(`/api/orders/${order.id}/reject-offer`, {
    method: 'POST', token: customer.token, body: { offerId: offer.id },
  });
  assert.equal(rejected.status, 200, JSON.stringify(rejected.data));
  const captainAfter = await boot(captain.token);
  assert.match(captainAfter.text(), /العميل رفض عرضك اللي فات/);
  assert.match(captainAfter.text(), /ما اتبعتش عرض جديد تلقائيًا/);
  assert.ok(
    captainAfter.document.querySelector(`[data-action="direct-accept"][data-order="${order.id}"]`),
    'manual re-offer box returns only as the captain explicit choice');
});
