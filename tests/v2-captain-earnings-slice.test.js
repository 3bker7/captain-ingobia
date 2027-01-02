'use strict';
// v2 captain earnings summary: the server already aggregates
// fare / platform fee deducted / net per Cairo period (today,
// last 7 days, this month, total) on GET /api/orders/mine, and
// the old UI shows all three per period. The v2 money tab only
// showed net per period, had no «؟», and a missing summary
// (loading or failed refresh) read as "no earnings yet". This
// slice shows the three server numbers per period with honest
// loading / failure / stale states. No local summing, no payout
// promise, and the fee never reaches the customer.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { approveCaptainDocuments } = require('./helpers/captain-documents');
const { createApp } = require('../src/server');

const root = path.join(__dirname, '..');
const copy = require(path.join(root, 'public/v2/copy.js'));
const app = fs.readFileSync(path.join(root, 'public/v2/app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/v2/styles.css'), 'utf8');
const parity = fs.readFileSync(path.join(root, 'docs/V2-PARITY-AUDIT-AR.md'), 'utf8');

test('v2 earnings UI: help, three server numbers per period, honest states', () => {
  const block = app.slice(app.indexOf('function renderWorkMoney()'),
    app.indexOf('function buyPrice()'));
  // Help «؟» two lines: fee is the captain's only, numbers come
  // from completed orders per server Cairo periods.
  assert.match(copy['work.moneyHelpA'], /أول 3 طلبات مكتملة يوميًا بلا رسوم كابتن/);
  assert.match(copy['work.moneyHelpB'], /طلبات خلصت/);
  assert.ok(block.includes('work.moneyHelpQ'));
  // Every period shows fare, fee deducted and net from the
  // server period object; nothing is summed locally.
  for (const key of ['today', 'last7Days', 'month', 'total']) {
    assert.ok(block.includes(`'${key}'`), `period ${key}`);
  }
  assert.ok(block.includes('period.grossFare'));
  assert.ok(block.includes('period.platformFees'));
  assert.ok(block.includes('period.netEarnings'));
  assert.ok(!/\.reduce\(|\+=.*netEarnings/.test(block));
  assert.match(copy['work.moneyWeek'], /آخر 7 أيام/);
  // Loading is not zero; failure is not zero; stale numbers are
  // labelled stale, never presented as current.
  assert.match(copy['state.loading'], /جاري التحميل، يرجى الانتظار/);
  assert.ok(block.includes("loadingCard('state.loading'"));
  assert.ok(block.includes("errorCard('work.moneyError', 'workMoneyRetry')"));
  assert.match(copy['work.moneyError'], /مش عرفنا نحمّل أرقامك/);
  assert.match(copy['work.moneyStale'], /آخر أرقام وصلتنا/);
  assert.ok(block.includes('work.moneyStale'));
  // Summary is bound to the account that loaded it.
  assert.ok(block.includes('workState.summaryOwnerId === currentUser.id'));
  // No payout/withdrawal promise; the existing note stays.
  assert.match(copy['work.moneyNote'], /مش وعد بموعد تحويل/);
  // Touch targets: retry/ghost buttons are >=48px.
  assert.match(css, /\.ghost-btn\{[^}]*min-height:48px/);
  assert.match(parity, /ملخص فلوس الكابتن في \/v2\//);
});

let sequence = 0;
async function scenario(world, kind) {
  const { req, register, makeCaptain, completeOrder } = world;
  sequence += 1;
  const customer = await register('customer');
  const captain = await makeCaptain();
  const otherCaptain = await makeCaptain();

  // Guest gets no summary.
  assert.equal((await req('/api/orders/mine')).status, 401);

  // New captain: honest zeros from the server, every period.
  let res = await req('/api/orders/mine?limit=30', { token: captain.token });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.summary.completedOrders, 0);
  for (const key of ['today', 'last7Days', 'month', 'total']) {
    const period = res.data.summary.periods[key];
    assert.deepEqual(
      [period.completedOrders, period.grossFare,
        period.platformFees, period.netEarnings],
      [0, 0, 0, 0], `${kind} ${key} starts at server zero`);
  }

  // One completed order, fare 60: server fee 10, net 50, in
  // every period that contains today.
  const done = await completeOrder(customer, captain, 60);
  assert.equal(done.platformFee, 10);
  res = await req('/api/orders/mine?limit=30', { token: captain.token });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.ok(res.data.summary.timezone, 'server names its timezone');
  for (const key of ['today', 'last7Days', 'month', 'total']) {
    const period = res.data.summary.periods[key];
    assert.deepEqual(
      [period.completedOrders, period.grossFare,
        period.platformFees, period.netEarnings],
      [1, 60, 10, 50], `${kind} ${key} fare/fee/net from server`);
  }
  assert.equal(res.data.summary.netEarnings, 50);
  assert.equal(res.data.orders[0].platformFee, 10,
    `${kind}: captain still sees his own deducted fee`);

  // The customer never receives the captain summary or fee.
  res = await req('/api/orders/mine?limit=30', { token: customer.token });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.summary, null);
  for (const order of res.data.orders) {
    assert.ok(order.platformFee === null || order.platformFee === undefined,
      `${kind}: customer order fee is masked, never the captain fee`);
  }
  assert.ok(!JSON.stringify(res.data).includes('"platformFee":10'),
    `${kind}: customer response carries no captain fee value`);

  // Another captain sees only his own (zero) summary.
  res = await req('/api/orders/mine?limit=30', { token: otherCaptain.token });
  assert.equal(res.data.summary.completedOrders, 0);
  assert.equal(res.data.summary.netEarnings, 0);
}

async function nodeWorld(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-v2-earn-'));
  const server = createApp({
    dbPath: path.join(dir, 'test.sqlite'), allowDevAdminBootstrap: true,
    captainDocumentUploadsEnabled: true,
    env: { CAPTAIN_DAILY_FREE_FEE_ORDERS: '0', DELIVERY_CODE_SECRET: 'v2-earn-node-secret' },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (route, { method = 'GET', token, body } = {}) => {
    const response = await fetch(base + route, {
      method,
      headers: { 'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, data: JSON.parse(text || '{}'), text };
  };
  const admin = (await req('/api/auth/login', {
    method: 'POST',
    body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' },
  })).data;
  return finishWorld(req, admin);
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
    sqlite,
    prepare: (sql) => wrap(sql),
    async batch(statements) {
      sqlite.exec('BEGIN');
      try {
        const results = [];
        for (const s of statements) results.push(await s.run());
        sqlite.exec('COMMIT');
        return results;
      } catch (error) { sqlite.exec('ROLLBACK'); throw error; }
    },
  };
}

async function workerWorld() {
  const worker = (await import('../worker/src/index.js')).default;
  const db = createFakeD1();
  const env = { DB: db, ADMIN_EMAIL: 'admin@v2earn.test',
    ADMIN_PASSWORD: 'admin-password-123',
    CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1',
    CAPTAIN_DAILY_FREE_FEE_ORDERS: '0', DELIVERY_CODE_SECRET: 'v2-earn-worker-secret' };
  const req = async (route, { method = 'GET', token, body } = {}) => {
    const response = await worker.fetch(new Request('https://api.example.com' + route, {
      method,
      headers: { 'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    }), env, { waitUntil() {} });
    const text = await response.text();
    return { status: response.status, data: JSON.parse(text || '{}'), text };
  };
  const admin = (await req('/api/auth/login', {
    method: 'POST',
    body: { identifier: 'admin@v2earn.test', password: 'admin-password-123' },
  })).data;
  return finishWorld(req, admin);
}

function finishWorld(req, admin) {
  const register = async (role) => {
    sequence += 1;
    const result = await req('/api/auth/register', {
      method: 'POST',
      body: { role, name: role, phone: `010${String(79200000 + sequence)}`,
        gender: 'male', email: `v2earn-${sequence}@example.test`,
        password: 'password-12345',
        ...(role === 'captain' ? { vehicleType: 'taxi' } : {}) },
    });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    return result.data;
  };
  const makeCaptain = async () => {
    const captain = await register('captain');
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
      body: { type: 'purchase', placeName: 'محل', pickupAddress: 'أ',
        dropoffAddress: 'ب', details: 'غرض', purchaseEstimate: 200,
        proposedFare: fare },
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const order = created.data.order;
    const offer = await req(`/api/orders/${order.id}/offers`, {
      method: 'POST', token: captain.token,
      body: { kind: 'accept', idempotencyKey: `v2-earn-${sequence}-${orderSeq}` },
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
  return { req, register, makeCaptain, completeOrder };
}

test('v2 earnings server: Node periods fare/fee/net, customer gets none', async (t) => {
  await scenario(await nodeWorld(t), 'node');
});

test('v2 earnings server: Worker periods fare/fee/net, customer gets none', async () => {
  await scenario(await workerWorld(), 'worker');
});
