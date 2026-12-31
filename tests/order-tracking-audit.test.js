'use strict';
/*
 * Order-tracking audit (second pass, 2026-12-31): the stage-change
 * notification must name the recorded stage in Arabic (never the raw
 * English status key), for every status and order type, in Node and
 * Worker; straight-line distance displays rounded, not two-decimal.
 * Not a phone proof; احمد's phone remains the closure.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const domain = require('../src/domain');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

test('every recorded stage has an Arabic label; unknown stays unconfirmed', () => {
  for (const type of ['ride', 'purchase', 'pickup_delivery']) {
    for (const status of domain.ORDER_STATUSES) {
      const label = domain.orderStageLabel(type, status);
      assert.ok(label && !/[A-Za-z_]/.test(label), `${type}/${status}: ${label}`);
    }
  }
  assert.equal(domain.orderStageLabel('ride', 'mystery'), 'بنتأكد من حالة الطلب');
  assert.equal(domain.orderStageLabel('ride', 'en_route_pickup'), 'الكابتن في الطريق إليك');
  assert.equal(domain.orderStageLabel('pickup_delivery', 'purchased_or_received'), 'استلم الشحنة');
  // No server copy interpolates the raw status key into a notification.
  for (const file of ['src/server.js', 'worker/src/index.js']) {
    assert.doesNotMatch(read(file), /الحالة الآن: \$\{next\}/, file);
  }
  // Distance display: rounded whole km / «أقل من 1», never 1.82-style.
  const app = read('public/app.js');
  assert.match(app, /function approximateKmText\(value\)/);
  assert.match(app, /km < 1 \? 'أقل من 1 كم' : `حوالي \$\{Math\.round\(km\)\} كم`/);
  assert.doesNotMatch(app, /\$\{(?:order|place)\.distanceKm\} كم مستقيمة/);
  assert.doesNotMatch(app, /\$\{reviewDistance\} كم مستقيمة/);
  assert.doesNotMatch(app, /وقت الوصول المتوقع|موقع الكابتن المباشر|تتبع مباشر/);
});

async function scenario(call, seed, suffix) {
  const register = async (role, extra = {}) => {
    const r = await call('/api/auth/register', { method: 'POST', body: {
      role, name: `${role} tracking audit`, phone: `0109999${suffix}${role === 'captain' ? '1' : '0'}`,
      password: 'password123', gender: 'male', ...extra,
    } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  };
  const customer = await register('customer');
  const captain = await register('captain', { vehicleType: 'taxi' });
  const created = await call('/api/orders', { method: 'POST', token: customer.token, body: {
    type: 'ride', pickupAddress: 'شارع أ', dropoffAddress: 'شارع ب', proposedFare: 50,
    passengerCount: 1, vehicleType: 'taxi', passengerGender: 'male', passengerRelationship: 'self',
  } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const order = created.data.order;
  // Seed the recorded assignment exactly as accept-offer would leave it.
  seed(captain.user.id, order.id);
  const moved = await call(`/api/orders/${order.id}/transition`, {
    method: 'POST', token: captain.token, body: { status: 'en_route_pickup' },
  });
  assert.equal(moved.status, 200, JSON.stringify(moved.data));
  assert.equal(moved.data.order.status, 'en_route_pickup');
  const notes = await call('/api/me/notifications', { token: customer.token });
  assert.equal(notes.status, 200, JSON.stringify(notes.data));
  const stage = notes.data.notifications.find((n) => n.order_id === order.id && n.title === 'تحديث حالة الطلب');
  assert.ok(stage, JSON.stringify(notes.data.notifications));
  assert.equal(stage.body, 'الحالة الآن: الكابتن في الطريق إليك');
  assert.doesNotMatch(stage.body, /en_route_pickup/);
  // Backward move is refused, not silently recorded.
  const back = await call(`/api/orders/${order.id}/transition`, {
    method: 'POST', token: captain.token, body: { status: 'captain_selected' },
  });
  assert.ok([409, 422].includes(back.status), JSON.stringify(back.data));
}

test('Node stage notification is Arabic', async (t) => {
  const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true, env: {} });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await fetch(`${base}${pathname}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, data: await response.json().catch(() => ({})) };
  };
  await scenario(call, (captainId, orderId) => {
    server.db.prepare("UPDATE users SET verification_status='verified', vehicle_type='taxi', vehicle_plate='أ ب ج 123' WHERE id=?").run(captainId);
    server.db.prepare("UPDATE orders SET captain_id=?, status='captain_selected', final_fare=50 WHERE id=?").run(captainId, orderId);
  }, '001');
});

function createFakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(read('worker/schema.sql'));
  function prepare(sql) {
    let params = [];
    const statement = {
      bind(...values) { params = values.map((v) => (v === undefined ? null : v)); return statement; },
      async first() { return sqlite.prepare(sql).get(...params) || null; },
      async all() { return { results: sqlite.prepare(sql).all(...params) }; },
      async run() {
        const result = sqlite.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(result.changes || 0) } };
      },
      _runSync() {
        const result = sqlite.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(result.changes || 0) } };
      },
    };
    return statement;
  }
  return {
    sqlite, prepare,
    async batch(statements) {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const results = statements.map((statement) => statement._runSync());
        sqlite.exec('COMMIT');
        return results;
      } catch (error) { sqlite.exec('ROLLBACK'); throw error; }
    },
  };
}

test('Worker stage notification is Arabic', async () => {
  const worker = await import('../worker/src/index.js');
  const db = createFakeD1();
  const env = { DB: db, ADMIN_EMAIL: 'owner@example.com', ADMIN_PASSWORD: 'a-strong-admin-password' };
  const call = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }), env);
    return { status: response.status, data: await response.json().catch(() => ({})) };
  };
  await scenario(call, (captainId, orderId) => {
    db.sqlite.prepare("UPDATE users SET verification_status='verified', vehicle_type='taxi', vehicle_plate='أ ب ج 123' WHERE id=?").run(captainId);
    db.sqlite.prepare("UPDATE orders SET captain_id=?, status='captain_selected', final_fare=50 WHERE id=?").run(captainId, orderId);
  }, '002');
});
