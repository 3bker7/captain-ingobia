'use strict';
// Instinct payment slice: amount lock, no duplicate, interruption
// resolution, card privacy, no refund-duration promise. The cart/menu
// model is rejected: the only payment here is captain negotiation
// points; the customer fare is agreed with the captain, never a cart.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');

async function scenario(call, suffix) {
  const captain = await call('/api/auth/register', { method: 'POST', body: {
    role: 'captain', name: `كابتن دفع ${suffix}`, phone: `0108888${suffix}`,
    email: `pay-${suffix}@example.test`, password: 'password123', gender: 'male',
    vehicleType: 'taxi', vehiclePlate: 'أ ب ج 123',
  } });
  assert.equal(captain.status, 201, JSON.stringify(captain.data));
  const token = captain.data.token;
  const buy = (body) => call('/api/captain/points/purchase', { method: 'POST', token, body });

  // Amount lock: a total different from the one shown creates nothing.
  const moved = await buy({ points: 2, paymentReference: 'TRX-LOCK', expectedAmount: 999, idempotencyKey: `lock-${suffix}` });
  assert.equal(moved.status, 409, JSON.stringify(moved.data));
  assert.equal(moved.data.code, 'amount_changed');
  const badAmount = await buy({ points: 2, paymentReference: 'TRX-LOCK', expectedAmount: 'x', idempotencyKey: `lock2-${suffix}` });
  assert.equal(badAmount.status, 422);
  assert.equal(badAmount.data.code, 'expected_amount_invalid');

  // Card privacy: full card number / CVV in the reference is refused.
  const card = await buy({ points: 1, paymentReference: '4242 4242 4242 4242', expectedAmount: 5, idempotencyKey: `card-${suffix}` });
  assert.equal(card.status, 422, JSON.stringify(card.data));
  assert.equal(card.data.code, 'card_data_forbidden');
  const cvv = await buy({ points: 1, paymentReference: 'TRX-1 CVV 123', expectedAmount: 5, idempotencyKey: `cvv-${suffix}` });
  assert.equal(cvv.status, 422);
  assert.equal(cvv.data.code, 'card_data_forbidden');

  // Locked amount + repeated taps / interrupted retry: one purchase,
  // same id and amount, internal fulfillment token never exposed.
  const first = await buy({ points: 2, paymentReference: 'TRX-LOCK', expectedAmount: 10, idempotencyKey: `lock-${suffix}` });
  assert.equal(first.status, 201, JSON.stringify(first.data));
  assert.equal(first.data.purchase.amount, 10);
  assert.equal('fulfillment_token' in first.data.purchase, false);
  const retry = await buy({ points: 2, paymentReference: 'TRX-LOCK', expectedAmount: 10, idempotencyKey: `lock-${suffix}` });
  assert.equal(retry.status, 200);
  assert.equal(retry.data.duplicatePrevented, true);
  assert.equal(retry.data.purchase.id, first.data.purchase.id);
  assert.equal(retry.data.purchase.amount, 10);

  // Interruption resolution reads the server record by attempt key.
  const mine = await call('/api/captain/points', { token });
  assert.equal(mine.status, 200);
  const found = mine.data.purchases.filter((row) => row.idempotency_key === `lock-${suffix}`);
  assert.equal(found.length, 1);
  assert.equal(found[0].amount, 10);
  assert.equal('fulfillment_token' in found[0], false);
}

test('Node payment lock, duplicate, card privacy, interruption record', async (t) => {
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
  await scenario(call, '0001');
});

function createFakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8'));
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

test('Worker payment lock, duplicate, card privacy, interruption record', async () => {
  const worker = await import('../worker/src/index.js');
  const env = { DB: createFakeD1(), ADMIN_EMAIL: 'owner@example.com', ADMIN_PASSWORD: 'a-strong-admin-password' };
  const call = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }), env);
    return { status: response.status, data: await response.json().catch(() => ({})) };
  };
  await scenario(call, '0002');
});

test('payment UI: shown locked total, ask-again resolution, no cart, no refund duration', () => {
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  assert.match(app, /هتدفع \$\{egp\(shownPoints \* pointPrice\(\)\)\} مقابل/);
  assert.match(app, /مفيش رسوم تانية/);
  assert.match(app, /expectedAmount/);
  assert.match(app, /point-purchase-check/);
  assert.match(app, /اسأل تاني عن حالة الشراء/);
  assert.match(app, /ingobia_point_purchase_attempt_/);
  assert.match(app, /متكتبش رقم الكارت ولا رمزه/);
  assert.doesNotMatch(app, /سلة الشراء|أضف للسلة|cart/i);
  // Refund copy never promises a duration.
  assert.doesNotMatch(app, /استرداد[^<]{0,60}(خلال|في)\s*\d+\s*(يوم|أيام)/);
  const server = fs.readFileSync(path.join(root, 'src/server.js'), 'utf8');
  const worker = fs.readFileSync(path.join(root, 'worker/src/index.js'), 'utf8');
  for (const text of [server, worker]) {
    assert.match(text, /amount_changed/);
    assert.match(text, /card_data_forbidden/);
    assert.doesNotMatch(text, /استرداد[^']{0,60}(خلال|في)\s*\d+\s*(يوم|أيام)/);
  }
});
