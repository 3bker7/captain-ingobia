'use strict';
// v2 captain points purchase slice: «فلوسك» showed the points balance
// but a captain could not buy negotiation points in v2. This adds the
// purchase card on the existing server routes (price from the server,
// points only after payment confirmation, identical-attempt resend so
// an interrupted send never duplicates) plus the purchase history.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');

const root = path.join(__dirname, '..');
const copy = require(path.join(root, 'public/v2/copy.js'));
const app = fs.readFileSync(path.join(root, 'public/v2/app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/v2/styles.css'), 'utf8');
const parity = fs.readFileSync(path.join(root, 'docs/V2-PARITY-AUDIT-AR.md'), 'utf8');

test('v2 points purchase UI: server price, confirm, uncertain resend, history', () => {
  const block = app.slice(app.indexOf('function buyPrice'),
    app.indexOf('function renderWorkProfile'));
  // Existing routes only; no invented packages, prices or payment ways.
  assert.ok(block.includes("api('/api/captain/points/purchase', {"));
  assert.match(block, /workState\.points\.extraPointPrice/);
  assert.match(block, /expectedAmount: attempt\.amount/);
  assert.match(block, /idempotencyKey: workAttemptKey\(attempt\.sig\)/);
  assert.ok(!/checkoutUrl|redirect_to_provider/.test(block));
  // Price missing = honest refusal, never an invented price.
  assert.match(copy['work.buyPriceMissing'], /مش هنسجّل طلب شراء/);
  assert.match(block, /price === null/);
  // Points only after payment confirmation; no trust/rank promise.
  assert.match(copy['work.buyHelpB'], /بعد تأكيد الدفع بس/);
  assert.match(copy['work.buyHelpA'], /مش بيرفع ثقتك ولا رانكك/);
  assert.match(copy['work.buyDone'], /هتتضاف بعد تأكيد الدفع/);
  // Card data warning beside the optional transfer reference.
  assert.match(copy['work.buyReference'], /اختياري/);
  assert.match(copy['work.buyReferenceHint'], /متكتبش رقم الكارت/);
  // In-card confirmation before sending.
  assert.match(block, /id="workBuyConfirm"/);
  assert.match(block, /buyConfirm/);
  // Interrupted send: identical attempt resent, server dedupes.
  assert.match(block, /buyUncertain = true/);
  assert.match(copy['work.buyUncertainSub'], /مش هيتكرر/);
  assert.match(copy['work.buyAlready'], /مسجل قبل كده/);
  // Named server answers shown honestly.
  for (const code of ['amount_changed', 'card_data_forbidden',
    'transfer_reference_invalid', 'points_invalid']) {
    assert.ok(block.includes(code), code);
  }
  // History states: loading, failure with retry, empty, content.
  assert.match(copy['work.buyHistoryLoading'], /جاري التحميل، يرجى الانتظار/);
  assert.ok(block.includes('work.buyHistoryError'));
  assert.ok(block.includes('work.buyHistoryEmpty'));
  assert.match(block, /purchases\.slice\(0, 10\)/);
  for (const status of ['pending', 'confirmed', 'rejected', 'disputed',
    'refunded', 'expired']) {
    assert.ok(block.includes(status), status);
  }
  assert.ok(copy['work.buyStatusUnknown']);
  // Account-bound form/history; cleared when the account changes.
  assert.match(block, /buyOwnerId !== currentUser\.id/);
  assert.match(app, /currentUser\.id === ownerAtLoad/);
  // Help «؟» and touch targets >=48px.
  assert.match(block, /work\.buyHelpQ/);
  assert.match(css, /\.work-buy button\{min-height:48px\}/);
  assert.match(css, /\.work-buy \.field input\{min-height:52px\}/);
  assert.match(parity, /شراء نقاط الكابتن في «فلوسك»/);
});

async function nodeWorld() {
  const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (route, { method = 'GET', token, body } = {}) => {
    const res = await fetch(base + route, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
  return { req, close: () => new Promise((resolve) => server.close(resolve)) };
}

function createFakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8'));
  const wrap = (sql, params = []) => {
    const stmt = sqlite.prepare(sql);
    return {
      sql, params,
      bind(...next) { return wrap(sql, next); },
      async run() { const r = stmt.run(...params); return { meta: { changes: Number(r.changes) } }; },
      async first() { return stmt.get(...params) || null; },
      async all() { return { results: stmt.all(...params) }; },
    };
  };
  return {
    prepare: (sql) => wrap(sql),
    async batch(statements) {
      const results = [];
      sqlite.exec('BEGIN');
      try {
        for (const statement of statements) results.push(await statement.run());
        sqlite.exec('COMMIT');
      } catch (error) { sqlite.exec('ROLLBACK'); throw error; }
      return results;
    },
  };
}

async function workerWorld() {
  const worker = (await import('../worker/src/index.js')).default;
  const env = {
    DB: createFakeD1(), ADMIN_EMAIL: 'admin@points.test',
    ADMIN_PASSWORD: 'ChangeMe123!',
  };
  const req = async (route, { method = 'GET', token, body } = {}) => {
    const res = await worker.fetch(new Request('https://api.example.com' + route, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    }), env, { waitUntil() {} });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
  return { req, close: async () => {} };
}

let sequence = 0;
async function register(req, role) {
  sequence += 1;
  const result = await req('/api/auth/register', {
    method: 'POST',
    body: {
      role, name: `مستخدم نقاط ${sequence}`,
      phone: `010${String(65000000 + sequence)}`,
      email: `points-${sequence}@example.test`,
      password: 'password123', gender: 'male',
      vehicleType: 'taxi', vehiclePlate: 'أ ب ج 123',
    },
  });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result.data;
}

async function scenario(world) {
  const { req } = world;
  const guest = await req('/api/captain/points/purchase', {
    method: 'POST', body: { points: 1, idempotencyKey: 'guest-buy-1' },
  });
  assert.equal(guest.status, 401, JSON.stringify(guest.data));

  const customer = await register(req, 'customer');
  const forbidden = await req('/api/captain/points/purchase', {
    method: 'POST', token: customer.token,
    body: { points: 1, idempotencyKey: 'customer-buy-1' },
  });
  assert.equal(forbidden.status, 403, JSON.stringify(forbidden.data));

  const captain = await register(req, 'captain');
  const before = await req('/api/captain/points', { token: captain.token });
  assert.equal(before.status, 200, JSON.stringify(before.data));
  const price = before.data.points.extraPointPrice;
  assert.ok(typeof price === 'number' && price > 0);
  assert.deepEqual(before.data.purchases, []);

  // Amount lock: a total the captain did not see creates nothing.
  const changed = await req('/api/captain/points/purchase', {
    method: 'POST', token: captain.token,
    body: { points: 3, expectedAmount: 3 * price + 1, idempotencyKey: 'v2-buy-changed' },
  });
  assert.equal(changed.status, 409, JSON.stringify(changed.data));
  assert.equal(changed.data.code, 'amount_changed');

  // Card data in the reference is refused by name.
  const card = await req('/api/captain/points/purchase', {
    method: 'POST', token: captain.token,
    body: {
      points: 1, expectedAmount: price, idempotencyKey: 'v2-buy-card',
      paymentReference: '4242424242424242',
    },
  });
  assert.equal(card.status, 422, JSON.stringify(card.data));
  assert.equal(card.data.code, 'card_data_forbidden');

  const attempt = {
    points: 3, expectedAmount: 3 * price,
    paymentReference: 'TRX-V2-1', idempotencyKey: 'v2-buy-attempt-1',
  };
  const created = await req('/api/captain/points/purchase', {
    method: 'POST', token: captain.token, body: attempt,
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(created.data.purchase.status, 'pending');
  assert.equal(created.data.purchase.amount, 3 * price);

  // Identical resend after an interrupted send: deduped, not doubled.
  const resent = await req('/api/captain/points/purchase', {
    method: 'POST', token: captain.token, body: attempt,
  });
  assert.equal(resent.status, 200, JSON.stringify(resent.data));
  assert.equal(resent.data.duplicatePrevented, true);

  // No points before payment confirmation; history shows one pending row.
  const after = await req('/api/captain/points', { token: captain.token });
  assert.equal(after.data.points.paidBalance, 0);
  assert.equal(after.data.purchases.length, 1);
  assert.equal(after.data.purchases[0].status, 'pending');
  assert.ok(Date.parse(after.data.purchases[0].expires_at) > Date.now());
}

test('v2 points purchase server: Node captain-only, amount lock, dedupe', async () => {
  const world = await nodeWorld();
  try { await scenario(world); } finally { await world.close(); }
});

test('v2 points purchase server: Worker captain-only, amount lock, dedupe', async () => {
  const world = await workerWorld();
  try { await scenario(world); } finally { await world.close(); }
});
