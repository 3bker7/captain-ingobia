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
let seq = 92000000;
const phone = () => `010${String(seq++).slice(-8)}`;

function fakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8'));
  let batchHook = null;
  let preBatchHook = null;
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
    setBatchHook(hook) { batchHook = hook; },
    setPreBatchHook(hook) { preBatchHook = hook; },
    async batch(statements) {
      if (preBatchHook) await preBatchHook(statements);
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const results = [];
        for (const [index, statement] of statements.entries()) {
          if (batchHook) await batchHook(statements, index, statement);
          results.push(statement._runSync());
        }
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
  let req; let admin; let sqlite;
  let setBatchHook = () => {}; let setPreBatchHook = () => {};
  if (kind === 'node') {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-order-life-'));
    const server = createApp({
      dbPath: path.join(dir, 'test.sqlite'), allowDevAdminBootstrap: true,
      captainDocumentUploadsEnabled: true,
      env: { DELIVERY_CODE_SECRET: 'order-life-node-secret' },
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
    setPreBatchHook = (hook) => db.setPreBatchHook(hook);
    const env = {
      DB: db, ADMIN_EMAIL: 'admin@order-life.test', ADMIN_PASSWORD: 'admin-password-123',
      CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1', DELIVERY_CODE_SECRET: 'order-life-worker-secret',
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
      method: 'POST', body: { identifier: 'admin@order-life.test', password: 'admin-password-123' },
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
  const orderBody = (extra = {}) => ({
    type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب',
    details: 'غرض', purchaseEstimate: 200, proposedFare: 50, ...extra,
  });
  const makeOrder = async (customer, extra = {}) => {
    const created = await req('/api/orders', {
      method: 'POST', token: customer.token, body: orderBody(extra),
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    return created.data.order;
  };
  const offer = async (captain, order, kind = 'accept', fare) => {
    const r = await req(`/api/orders/${order.id}/offers`, {
      method: 'POST', token: captain.token,
      body: { kind, fare, idempotencyKey: `${kind}-${order.id}-${captain.user.id}` },
    });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data.offer;
  };
  const count = (sql, ...params) => sqlite.prepare(sql).get(...params).c;
  return { req, admin, sqlite, register, makeCaptain, orderBody, makeOrder, offer, count, setBatchHook, setPreBatchHook };
}

for (const kind of ['node', 'worker']) {
  test(`${kind} order creation idempotency: same key/payload one order, different payload 409`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register('customer');
    const key = `${kind}-create-order-key-1`;
    const body = s.orderBody({ idempotencyKey: key });
    let first; let second;
    if (kind === 'worker') {
      // Hold both creation batches until both requests passed the
      // pre-batch duplicate read: the lost-response retry race.
      let arrivals = 0; let release;
      const barrier = new Promise((resolve) => { release = resolve; });
      const seen = new Set();
      s.setPreBatchHook(async (statements) => {
        if (!statements.some((st) => st._sql.includes('creation_fingerprint'))) return;
        if (seen.has(statements)) return;
        seen.add(statements);
        arrivals += 1;
        if (arrivals === 2) release();
        await barrier;
      });
      [first, second] = await Promise.all([
        s.req('/api/orders', { method: 'POST', token: customer.token, body }),
        s.req('/api/orders', { method: 'POST', token: customer.token, body }),
      ]);
      s.setPreBatchHook(null);
    } else {
      [first, second] = await Promise.all([
        s.req('/api/orders', { method: 'POST', token: customer.token, body }),
        s.req('/api/orders', { method: 'POST', token: customer.token, body }),
      ]);
    }
    assert.deepEqual([first.status, second.status].sort(), [200, 201]);
    assert.equal(first.data.order.id, second.data.order.id);
    assert.equal([first, second].filter((r) => r.data.duplicatePrevented).length, 1);
    assert.equal(s.count('SELECT COUNT(*) c FROM orders WHERE customer_id=? AND idempotency_key=?',
      customer.user.id, key), 1);
    assert.equal(s.count("SELECT COUNT(*) c FROM audit_log WHERE entity='order' AND entity_id=? AND action='created'",
      first.data.order.id), 1);

    const conflict = await s.req('/api/orders', {
      method: 'POST', token: customer.token,
      body: s.orderBody({ idempotencyKey: key, details: 'غرض مختلف' }),
    });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.data.code, 'order_idempotency_conflict');
    assert.equal(s.count('SELECT COUNT(*) c FROM orders WHERE customer_id=?', customer.user.id), 1);
  });

  test(`${kind} negotiation retry reuses its key without a second point; changed fare is a new attempt`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register('customer');
    const captain = await s.makeCaptain();
    const order = await s.makeOrder(customer);
    const key = `${kind}-negotiate-retry-key-1`;
    const body = { kind: 'negotiate', fare: 60, idempotencyKey: key };

    const first = await s.req(`/api/orders/${order.id}/offers`, {
      method: 'POST', token: captain.token, body,
    });
    assert.equal(first.status, 201, JSON.stringify(first.data));
    const retry = await s.req(`/api/orders/${order.id}/offers`, {
      method: 'POST', token: captain.token, body,
    });
    assert.equal(retry.status, 200, JSON.stringify(retry.data));
    assert.equal(retry.data.duplicatePrevented, true);
    assert.equal(retry.data.offer.id, first.data.offer.id);
    assert.equal(s.count('SELECT COUNT(*) c FROM offers WHERE order_id=? AND captain_id=?',
      order.id, captain.user.id), 1);
    assert.equal(s.count('SELECT COUNT(*) c FROM negotiation_point_uses WHERE order_id=? AND captain_id=?',
      order.id, captain.user.id), 1, 'exact retry spends no second negotiation point');

    const conflict = await s.req(`/api/orders/${order.id}/offers`, {
      method: 'POST', token: captain.token,
      body: { kind: 'negotiate', fare: 70, idempotencyKey: key },
    });
    assert.equal(conflict.status, 409, JSON.stringify(conflict.data));
    assert.equal(conflict.data.code, 'offer_idempotency_conflict');
    assert.equal(s.count('SELECT COUNT(*) c FROM negotiation_point_uses WHERE order_id=? AND captain_id=?',
      order.id, captain.user.id), 1, 'conflicting key reuse spends nothing');

    const rejected = await s.req(`/api/orders/${order.id}/reject-offer`, {
      method: 'POST', token: customer.token, body: { offerId: first.data.offer.id },
    });
    assert.equal(rejected.status, 200, JSON.stringify(rejected.data));
    const changedFare = await s.req(`/api/orders/${order.id}/offers`, {
      method: 'POST', token: captain.token,
      body: { kind: 'negotiate', fare: 70, idempotencyKey: `${kind}-negotiate-retry-key-2` },
    });
    assert.equal(changedFare.status, 201, JSON.stringify(changedFare.data));
    assert.notEqual(changedFare.data.offer.id, first.data.offer.id);
    assert.equal(Number(changedFare.data.offer.fare), 70);
    assert.equal(s.count('SELECT COUNT(*) c FROM negotiation_point_uses WHERE order_id=? AND captain_id=?',
      order.id, captain.user.id), 2, 'the genuinely new fare attempt spends its own point');
  });

  test(`${kind} reject-offer recomputes status and cancelled order takes no offer`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register('customer');
    const captainA = await s.makeCaptain();
    const captainB = await s.makeCaptain();
    const order = await s.makeOrder(customer);
    const accept = await s.offer(captainA, order, 'accept');
    const negotiate = await s.offer(captainB, order, 'negotiate', 60);
    let row = s.sqlite.prepare('SELECT status FROM orders WHERE id=?').get(order.id);
    assert.equal(row.status, 'negotiating');

    let r = await s.req(`/api/orders/${order.id}/reject-offer`, {
      method: 'POST', token: customer.token, body: { offerId: negotiate.id },
    });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.order.status, 'offers_available');

    r = await s.req(`/api/orders/${order.id}/reject-offer`, {
      method: 'POST', token: customer.token, body: { offerId: accept.id },
    });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.order.status, 'published', 'last rejection returns to waiting');

    const cancelled = await s.req(`/api/orders/${order.id}/cancel`, {
      method: 'POST', token: customer.token,
      body: { reason: 'غيرت رأيي ومش محتاج الطلب', category: 'changed_mind' },
    });
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.data));
    const late = await s.req(`/api/orders/${order.id}/offers`, {
      method: 'POST', token: captainA.token,
      body: { kind: 'negotiate', fare: 60, idempotencyKey: `${kind}-late-offer-${order.id}` },
    });
    assert.equal(late.status, 409);
    assert.equal(s.count("SELECT COUNT(*) c FROM offers WHERE order_id=? AND status='pending'", order.id), 0);
    assert.equal(s.count('SELECT COUNT(*) c FROM negotiation_point_uses WHERE order_id=? AND captain_id=?',
      order.id, captainA.user.id), 0, 'no point consumed for an offer on a cancelled order');
    row = s.sqlite.prepare('SELECT status FROM orders WHERE id=?').get(order.id);
    assert.equal(row.status, 'cancelled');
  });

  test(`${kind} accept-offer is atomic and cancel notifies the other party with the real reason`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register('customer');
    const captainA = await s.makeCaptain();
    const captainB = await s.makeCaptain();
    const order = await s.makeOrder(customer);
    const winner = await s.offer(captainA, order, 'accept');
    const loser = await s.offer(captainB, order, 'negotiate', 60);

    if (kind === 'worker') {
      let armed = true;
      s.setBatchHook(async (statements, index) => {
        if (armed && statements.some((st) => st._sql.includes('assignment_token')) && index === 2) {
          armed = false;
          throw new Error('injected accept failure');
        }
      });
      const failed = await s.req(`/api/orders/${order.id}/accept-offer`, {
        method: 'POST', token: customer.token, body: { offerId: winner.id },
      });
      assert.equal(failed.status, 500);
      s.setBatchHook(null);
      const row = s.sqlite.prepare('SELECT status,captain_id FROM orders WHERE id=?').get(order.id);
      assert.equal(row.status, 'negotiating', 'failed accept leaves the order open');
      assert.equal(row.captain_id, null);
      assert.equal(s.count("SELECT COUNT(*) c FROM offers WHERE order_id=? AND status='pending'", order.id), 2);
      assert.equal(s.count("SELECT COUNT(*) c FROM audit_log WHERE entity='order' AND entity_id=? AND action='offer_accepted'", order.id), 0);
      assert.equal(s.count('SELECT COUNT(*) c FROM notifications WHERE order_id=? AND user_id=?', order.id, captainA.user.id), 0);
    }

    const accepted = await s.req(`/api/orders/${order.id}/accept-offer`, {
      method: 'POST', token: customer.token, body: { offerId: winner.id },
    });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
    assert.equal(accepted.data.order.status, 'captain_selected');
    assert.equal(s.sqlite.prepare('SELECT status FROM offers WHERE id=?').get(winner.id).status, 'accepted');
    assert.equal(s.sqlite.prepare('SELECT status FROM offers WHERE id=?').get(loser.id).status, 'rejected');
    assert.equal(s.count("SELECT COUNT(*) c FROM audit_log WHERE entity='order' AND entity_id=? AND action='offer_accepted'", order.id), 1);
    assert.equal(s.count('SELECT COUNT(*) c FROM notifications WHERE order_id=? AND user_id=? AND title=?',
      order.id, captainA.user.id, 'تم اختيارك لتنفيذ طلب'), 1);

    const generic = await s.req(`/api/orders/${order.id}/cancel`, {
      method: 'POST', token: customer.token, body: { reason: 'إلغاء من المستخدم' },
    });
    assert.equal(generic.status, 422);
    assert.equal(generic.data.code, 'cancellation_reason_required');

    if (kind === 'worker') {
      let armed = true;
      s.setBatchHook(async (statements, index) => {
        if (armed && statements.some((st) => st._sql.includes('cancellation_token')) && index === 3) {
          armed = false;
          throw new Error('injected cancel failure');
        }
      });
      const failed = await s.req(`/api/orders/${order.id}/cancel`, {
        method: 'POST', token: customer.token,
        body: { reason: 'العنوان كان غلط', category: 'wrong_details' },
      });
      assert.equal(failed.status, 500);
      s.setBatchHook(null);
      assert.equal(s.sqlite.prepare('SELECT status FROM orders WHERE id=?').get(order.id).status, 'captain_selected');
      assert.equal(s.count('SELECT COUNT(*) c FROM notifications WHERE order_id=? AND title=?', order.id, 'اتلغى الطلب'), 0);
    }

    const cancelled = await s.req(`/api/orders/${order.id}/cancel`, {
      method: 'POST', token: customer.token,
      body: { reason: 'العنوان كان غلط', category: 'wrong_details' },
    });
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.data));
    assert.equal(cancelled.data.order.status, 'cancelled');
    assert.equal(cancelled.data.order.cancellation.reason, 'العنوان كان غلط');
    assert.equal(cancelled.data.order.cancellation.category, 'wrong_details');
    const captainNote = s.sqlite.prepare(
      'SELECT body FROM notifications WHERE order_id=? AND user_id=? AND title=?',
    ).get(order.id, captainA.user.id, 'اتلغى الطلب');
    assert.match(captainNote.body, /العميل لغى الطلب، ومفيش سبب مرفق/);
    assert.doesNotMatch(captainNote.body, /العنوان كان غلط/);
    assert.equal(s.count('SELECT COUNT(*) c FROM notifications WHERE order_id=? AND user_id=? AND title=?',
      order.id, customer.user.id, 'اتلغى الطلب'), 0, 'actor is not notified');
    assert.equal(s.count('SELECT COUNT(*) c FROM trust_incidents WHERE order_id=?', order.id), 0,
      'cancellation alone creates no trust incident/automatic penalty');
  });

  test(`${kind} cancel before selection rejects pending offers and notifies their captains; captain cancel reopens order without leaking reason`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register('customer');
    const captain = await s.makeCaptain();
    const order = await s.makeOrder(customer);
    const pending = await s.offer(captain, order, 'accept');
    const cancelled = await s.req(`/api/orders/${order.id}/cancel`, {
      method: 'POST', token: customer.token,
      body: { reason: 'اشتريت الحاجة بنفسي', category: 'changed_mind' },
    });
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.data));
    assert.equal(s.sqlite.prepare('SELECT status FROM offers WHERE id=?').get(pending.id).status, 'rejected');
    assert.equal(s.count('SELECT COUNT(*) c FROM notifications WHERE order_id=? AND user_id=? AND title=?',
      order.id, captain.user.id, 'اتلغى الطلب'), 1);

    const second = await s.makeOrder(customer);
    const offer = await s.offer(captain, second, 'accept');
    await s.req(`/api/orders/${second.id}/accept-offer`, {
      method: 'POST', token: customer.token, body: { offerId: offer.id },
    });
    const byCaptain = await s.req(`/api/orders/${second.id}/cancel`, {
      method: 'POST', token: captain.token,
      body: { reason: 'العربية عطلت', category: 'captain_unavailable' },
    });
    assert.equal(byCaptain.status, 200, JSON.stringify(byCaptain.data));
    // Captain cancel before execution reopens for other captains; the
    // individual reason never reaches the customer.
    assert.equal(byCaptain.data.order.status, 'published');
    assert.equal(byCaptain.data.order.captain, null);
    const customerNote = s.sqlite.prepare(
      'SELECT body FROM notifications WHERE order_id=? AND user_id=? AND title=?',
    ).get(second.id, customer.user.id, 'بندور على كابتن تاني');
    assert.ok(customerNote);
    assert.doesNotMatch(customerNote.body, /العربية عطلت/);
  });
}

test('frontend keeps one creation key per draft and asks the real cancellation reason', () => {
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  assert.match(app, /orderCreateAttempt/);
  assert.match(app, /JSON\.stringify\(\{ userId: state\.user\.id, draft: orderDraft \}\)/);
  assert.match(app, /idempotencyKey: state\.orderCreateAttempt\.idempotencyKey/);
  assert.match(app, /سبب الإلغاء الحقيقي باختصار/);
  assert.doesNotMatch(app, /reason: 'إلغاء من المستخدم'/);
});

test('frontend folds ride advanced details, opens them for motorcycle, and keeps negotiation retry keys exact', () => {
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  assert.match(app, /ride-advanced" \$\{rideAdvancedOpen \? 'open' : ''\}/);
  assert.match(app, /const rideAdvancedOpen = isMotorcycle \|\| state\.rideAdvancedOpen/);
  assert.match(app, /تفاصيل الراكب المطلوبة للموتسيكل/);
  assert.match(app, /ridePassengerCountBeforeMotorcycle/);
  assert.match(app, /state\.draft\.savePassenger = savePassenger\.checked \? '1' : ''/);
  for (const field of ['savedPassengerId', 'passengerRelationship', 'passengerGender',
    'passengerName', 'passengerPhone', 'passengerCount', 'vehiclePreference', 'stops', 'notes']) {
    assert.match(app, new RegExp(`name="${field}"`), `${field} stays inside the advanced ride form`);
  }
  assert.match(app, /negotiateOfferAttempt/);
  assert.match(app, /orderId: form\.dataset\.order/);
  assert.match(app, /idempotencyKey: state\.negotiateOfferAttempt\.idempotencyKey/);
  assert.doesNotMatch(app, /kind: 'negotiate', fare: data\.fare, idempotencyKey: idempotencyKey\(\)/);
});
