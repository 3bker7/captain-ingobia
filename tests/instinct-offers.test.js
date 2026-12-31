'use strict';
// Instinct captain offers, inspected: real server expiry + honest
// countdown, one selection at a time, and pre-selection privacy.
// Rejected: nearest-first ordering and any paid/rank priority — offers
// stay in arrival order and no «مميز/الأكثر ظهورًا/آخر فرصة» copy exists.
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
let seq = 93000000;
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
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-offers-'));
    const server = createApp({
      dbPath: path.join(dir, 'test.sqlite'), allowDevAdminBootstrap: true,
      captainDocumentUploadsEnabled: true,
      env: { DELIVERY_CODE_SECRET: 'offers-node-secret' },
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
      DB: db, ADMIN_EMAIL: 'admin@offers.test', ADMIN_PASSWORD: 'admin-password-123',
      CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1', DELIVERY_CODE_SECRET: 'offers-worker-secret',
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
      method: 'POST', body: { identifier: 'admin@offers.test', password: 'admin-password-123' },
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
    const captain = await register('captain', {
      name, vehicleType: 'taxi', vehiclePlate: 'أ ب 1234',
    });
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
  const offer = async (captain, order, key) => {
    const r = await req(`/api/orders/${order.id}/offers`, {
      method: 'POST', token: captain.token,
      body: { kind: 'accept', idempotencyKey: key },
    });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data.offer;
  };
  return { req, admin, sqlite, register, makeCaptain, makeOrder, offer };
}

test('offer expiry domain: ten real minutes, legacy null never expires', () => {
  assert.equal(domain.OFFER_TTL_MINUTES, 10);
  assert.equal(domain.offerExpiresAt('2026-12-31T10:00:00.000Z'),
    '2026-12-31T10:10:00.000Z');
  assert.equal(domain.isOfferExpired(
    { status: 'pending', expiresAt: null }, new Date('2030-01-01T00:00:00Z')), false);
  assert.equal(domain.publicOfferCaptainName('أحمد نصر مصطفى'), 'أحمد');
});

for (const kind of ['node', 'worker']) {
  test(`${kind} offers: stored expiry, privacy, expired cannot be chosen, captain can re-offer`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register('customer', { name: 'عميل خاص' });
    const captain = await s.makeCaptain('أحمد نصر مصطفى');
    const otherCaptain = await s.makeCaptain('سارة محمد علي');
    const order = await s.makeOrder(customer);
    const first = await s.offer(captain, order, `${kind}-offer-expiry-1`);
    assert.equal(first.status, 'pending');
    assert.ok(first.expiresAt, 'server stores a real expiry');
    assert.equal(new Date(first.expiresAt) - new Date(first.createdAt), 10 * 60000);

    const customerView = await s.req(`/api/orders/${order.id}`, { token: customer.token });
    assert.equal(customerView.status, 200, JSON.stringify(customerView.data));
    const shown = customerView.data.order.offers[0];
    assert.equal(shown.captain.name, 'أحمد', 'first name only before selection');
    assert.equal(shown.captain.vehiclePlate, null, 'no plate before selection');
    assert.equal(shown.captain.phone, undefined, 'no phone before selection');
    assert.equal(shown.expiresAt, first.expiresAt);

    const otherView = await s.req(`/api/orders/${order.id}`, { token: otherCaptain.token });
    assert.equal(otherView.status, 200, JSON.stringify(otherView.data));
    assert.deepEqual(otherView.data.order.offers, [],
      'another captain never sees competing offers');

    // Move only the stored expiry into the past: the next read must
    // truthfully expire it and return the order to waiting.
    s.sqlite.prepare("UPDATE offers SET expires_at=? WHERE id=?")
      .run(new Date(Date.now() - 1000).toISOString(), first.id);
    const expiredView = await s.req(`/api/orders/${order.id}`, { token: customer.token });
    assert.equal(expiredView.data.order.offers[0].status, 'expired');
    assert.equal(expiredView.data.order.status, 'published');

    const chooseExpired = await s.req(`/api/orders/${order.id}/accept-offer`, {
      method: 'POST', token: customer.token, body: { offerId: first.id },
    });
    assert.equal(chooseExpired.status, 409, JSON.stringify(chooseExpired.data));
    assert.equal(chooseExpired.data.code, 'offer_expired');

    const second = await s.offer(captain, order, `${kind}-offer-expiry-2`);
    assert.notEqual(second.id, first.id, 'captain may offer again after expiry');
    assert.equal(second.status, 'pending');
  });

  test(`${kind} offers: two simultaneous selections choose exactly one captain`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register('customer');
    const captainA = await s.makeCaptain('كابتن أول');
    const captainB = await s.makeCaptain('كابتن تاني');
    const order = await s.makeOrder(customer);
    const offerA = await s.offer(captainA, order, `${kind}-offer-race-a`);
    const offerB = await s.offer(captainB, order, `${kind}-offer-race-b`);

    const view = await s.req(`/api/orders/${order.id}`, { token: customer.token });
    assert.deepEqual(view.data.order.offers.map((o) => o.id), [offerA.id, offerB.id],
      'arrival order only, never nearest/rank/paid priority');

    const results = await Promise.all([offerA, offerB].map((offer) => s.req(
      `/api/orders/${order.id}/accept-offer`,
      { method: 'POST', token: customer.token, body: { offerId: offer.id } },
    )));
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409],
      JSON.stringify(results.map((r) => r.data)));
    const accepted = s.sqlite.prepare(
      "SELECT COUNT(*) c FROM offers WHERE order_id=? AND status='accepted'",
    ).get(order.id).c;
    assert.equal(accepted, 1);
    const audits = s.sqlite.prepare(
      "SELECT COUNT(*) c FROM audit_log WHERE entity='order' AND entity_id=? AND action='offer_accepted'",
    ).get(order.id).c;
    assert.equal(audits, 1, 'losing selection writes no second audit');
  });
}

test('Instinct offers UI: honest countdown, expired readable, one busy selection, no pressure/priority', () => {
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'public/styles.css'), 'utf8');
  const migration = fs.readFileSync(
    path.join(root, 'worker/migrations/0037_offer_expiry.sql'), 'utf8');
  assert.match(app, /function offerExpiryLabel\(offer\)/);
  assert.match(app, /offer\.expiresAt/);
  assert.match(app, /انتهى العرض/);
  assert.match(app, /offerSelectionBusyOrderId/);
  assert.match(app, /بنختار…/);
  assert.match(css, /\.offer-card\.expired/);
  assert.match(migration, /ALTER TABLE offers ADD COLUMN expires_at TEXT/);
  assert.doesNotMatch(app, /الأقرب أولًا|عرض مميز|الأكثر ظهورًا|آخر فرصة|أولوية مدفوعة/);
  const card = app.slice(app.indexOf('function offerCard'), app.indexOf('// Cancellation/dispute'));
  assert.doesNotMatch(card, /vehiclePlate|distance|الأقرب/,
    'offer card shows no plate or distance before selection');
});
