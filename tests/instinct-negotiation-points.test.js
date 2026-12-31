'use strict';
// Instinct negotiation points, inspected: real limits (30 EGP minimum,
// no invented maximum), real 10-minute offer expiry, one point per
// attempt with duplicate prevention, an honest «الأوردر ده اتاخد» when
// another captain is executing, and no pressure/blame/guarantee copy.
// A refused offer never spends a point, and the message says so.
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
let seq = 94000000;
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
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-points-'));
    const server = createApp({
      dbPath: path.join(dir, 'test.sqlite'), allowDevAdminBootstrap: true,
      captainDocumentUploadsEnabled: true,
      env: { DELIVERY_CODE_SECRET: 'points-node-secret' },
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
      DB: db, ADMIN_EMAIL: 'admin@points.test', ADMIN_PASSWORD: 'admin-password-123',
      CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1', DELIVERY_CODE_SECRET: 'points-worker-secret',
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
      method: 'POST', body: { identifier: 'admin@points.test', password: 'admin-password-123' },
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
        type: 'purchase', placeName: 'محل', pickupAddress: 'شارع 9',
        dropoffAddress: 'بيت 4', details: 'غرض', purchaseEstimate: 200, proposedFare: 50,
      },
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    return created.data.order;
  };
  const negotiate = (captain, order, fare, key) => req(`/api/orders/${order.id}/offers`, {
    method: 'POST', token: captain.token,
    body: { kind: 'negotiate', fare, idempotencyKey: key },
  });
  const pointUses = (captainId) => sqlite.prepare(
    'SELECT COUNT(*) c FROM negotiation_point_uses WHERE captain_id=?',
  ).get(captainId).c;
  return { req, admin, sqlite, register, makeCaptain, makeOrder, negotiate, pointUses };
}

test('offerUnavailableReason: taken only while another captain executes', () => {
  assert.equal(domain.offerUnavailableReason({ status: 'published', captain_id: null }, 'a'), null);
  assert.equal(domain.offerUnavailableReason({ status: 'negotiating', captain_id: null }, 'a'), null);
  const taken = domain.offerUnavailableReason({ status: 'captain_selected', captain_id: 'b' }, 'a');
  assert.equal(taken.code, 'order_taken');
  assert.match(taken.message, /الأوردر ده اتاخد خلاص\. ما اتخصمتش نقطة\./);
  for (const status of ['cancelled', 'completed', 'disputed']) {
    const reason = domain.offerUnavailableReason({ status, captain_id: 'b' }, 'a');
    assert.equal(reason.code, 'order_not_available', status);
    assert.doesNotMatch(reason.message, /اتاخد/);
  }
  assert.equal(
    domain.offerUnavailableReason({ status: 'en_route_customer', captain_id: 'a' }, 'a').code,
    'order_not_available', 'own executing order is not «اتاخد»');
});

for (const kind of ['node', 'worker']) {
  test(`${kind} points: minimum, real expiry, duplicate and pending spend one point only`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register('customer');
    const captain = await s.makeCaptain('كابتن نقاط');
    const order = await s.makeOrder(customer);

    const belowMin = await s.negotiate(captain, order, 29, `${kind}-points-below-min`);
    assert.equal(belowMin.status, 422, JSON.stringify(belowMin.data));
    assert.equal(belowMin.data.code, 'fare_below_minimum');
    assert.match(belowMin.data.error, /30 جنيهًا أو أكتر\. ما اتخصمتش نقطة\./);
    assert.equal(s.pointUses(captain.user.id), 0, 'below-minimum spends no point');
    assert.equal(
      s.sqlite.prepare('SELECT COUNT(*) c FROM offers WHERE order_id=?').get(order.id).c, 0);

    const first = await s.negotiate(captain, order, 60, `${kind}-points-first`);
    assert.equal(first.status, 201, JSON.stringify(first.data));
    assert.equal(new Date(first.data.offer.expiresAt) - new Date(first.data.offer.createdAt),
      domain.OFFER_TTL_MINUTES * 60000, 'stored expiry is the real ten minutes');
    assert.equal(first.data.points.freeRemaining, 2);
    assert.equal(s.pointUses(captain.user.id), 1);

    const retry = await s.negotiate(captain, order, 60, `${kind}-points-first`);
    assert.equal(retry.status, 200, JSON.stringify(retry.data));
    assert.equal(retry.data.duplicatePrevented, true);
    assert.equal(retry.data.offer.id, first.data.offer.id);
    assert.equal(retry.data.points.freeRemaining, 2, 'lost-response retry spends no second point');
    assert.equal(s.pointUses(captain.user.id), 1);

    const secondPending = await s.negotiate(captain, order, 70, `${kind}-points-second`);
    assert.equal(secondPending.status, 409, JSON.stringify(secondPending.data));
    assert.equal(secondPending.data.code, 'offer_already_pending');
    assert.match(secondPending.data.error, /ما اتخصمتش نقطة تانية/);
    assert.equal(s.pointUses(captain.user.id), 1, 'duplicate pending offer spends no point');
  });

  test(`${kind} points: taken order says «اتاخد» and spends nothing; cancelled does not`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register('customer');
    const winner = await s.makeCaptain('كابتن كسبان');
    const late = await s.makeCaptain('كابتن متأخر');
    const order = await s.makeOrder(customer);

    const winOffer = await s.req(`/api/orders/${order.id}/offers`, {
      method: 'POST', token: winner.token,
      body: { kind: 'accept', idempotencyKey: `${kind}-points-winner` },
    });
    assert.equal(winOffer.status, 201, JSON.stringify(winOffer.data));
    const chosen = await s.req(`/api/orders/${order.id}/accept-offer`, {
      method: 'POST', token: customer.token, body: { offerId: winOffer.data.offer.id },
    });
    assert.equal(chosen.status, 200, JSON.stringify(chosen.data));

    const taken = await s.negotiate(late, order, 60, `${kind}-points-taken`);
    assert.equal(taken.status, 409, JSON.stringify(taken.data));
    assert.equal(taken.data.code, 'order_taken');
    assert.match(taken.data.error, /الأوردر ده اتاخد خلاص\. ما اتخصمتش نقطة\./);
    assert.equal(s.pointUses(late.user.id), 0, 'taken order spends no point');
    assert.equal(s.sqlite.prepare(
      'SELECT COUNT(*) c FROM offers WHERE order_id=? AND captain_id=?',
    ).get(order.id, late.user.id).c, 0, 'no phantom offer on a taken order');

    const cancelledOrder = await s.makeOrder(customer);
    const cancelled = await s.req(`/api/orders/${cancelledOrder.id}/cancel`, {
      method: 'POST', token: customer.token,
      body: { reason: 'غيّرت رأيي خلاص', category: 'changed_mind' },
    });
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.data));
    const gone = await s.negotiate(late, cancelledOrder, 60, `${kind}-points-cancelled`);
    assert.equal(gone.status, 409, JSON.stringify(gone.data));
    assert.equal(gone.data.code, 'order_not_available');
    assert.doesNotMatch(gone.data.error, /اتاخد/);
    assert.equal(s.pointUses(late.user.id), 0);
  });

  test(`${kind} points: exhausted free points refuse negotiation but direct accept stays free`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register('customer');
    const captain = await s.makeCaptain('كابتن خلص نقاطه');
    for (let i = 0; i < domain.FREE_NEGOTIATIONS_PER_DAY; i += 1) {
      const order = await s.makeOrder(customer);
      const r = await s.negotiate(captain, order, 60, `${kind}-points-free-${i}`);
      assert.equal(r.status, 201, JSON.stringify(r.data));
      assert.equal(r.data.points.freeRemaining, domain.FREE_NEGOTIATIONS_PER_DAY - i - 1);
    }
    const fourth = await s.makeOrder(customer);
    const refused = await s.negotiate(captain, fourth, 60, `${kind}-points-exhausted`);
    assert.equal(refused.status, 402, JSON.stringify(refused.data));
    assert.equal(refused.data.code, 'negotiation_points_exhausted');
    assert.match(refused.data.error, /تقبل أجرة العميل مباشرة من غير نقاط/);
    assert.equal(s.pointUses(captain.user.id), domain.FREE_NEGOTIATIONS_PER_DAY);

    const direct = await s.req(`/api/orders/${fourth.id}/offers`, {
      method: 'POST', token: captain.token,
      body: { kind: 'accept', idempotencyKey: `${kind}-points-direct` },
    });
    assert.equal(direct.status, 201, JSON.stringify(direct.data));
    assert.equal(s.pointUses(captain.user.id), domain.FREE_NEGOTIATIONS_PER_DAY,
      'direct accept consumes no point');
  });
}

test('Instinct points UI: limits and expiry before the button, honest offline, no pressure', () => {
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  const box = app.slice(app.indexOf('captain-offer-box'), app.indexOf('isAssignedCaptain ? captainActions'));
  assert.match(box, /الحد الأدنى/);
  assert.match(box, /العرض بيبقى صالح 10 دقائق من إرساله/);
  assert.match(box, /مفيش ضمان إن عرض أعلى يتقبل/);
  assert.match(box, /aria-describedby="negotiate-hint-/);
  assert.match(box, /لو الأوردر اتاخد أو العرض ما اتبعتش ما بتتخصمش محاولة/);
  assert.ok(box.indexOf('negotiate-hint-') < box.indexOf('>تفاوض</button>'),
    'limits are read before the negotiate button');
  assert.match(app, /العرض مش محسوب شغال لحد ما يوصلك تأكيد/);
  assert.match(app, /رجعناه نفسه وما اتخصمتش نقطة تانية/);
  assert.doesNotMatch(app, /عرضك ضعيف|آخر فرصة|عرض أعلى بيضمن|يضمن لك الأوردر|ارفع عرضك عشان تكسب/);
});
