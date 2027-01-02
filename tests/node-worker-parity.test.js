'use strict';
// Node/Worker parity: the same delivery-code scenario runs against both
// runtimes and the normalized outcomes must match exactly — status codes,
// alreadyCompleted/duplicatePrevented contract, platform fee, ledger rows,
// notification counts, and legacy-exemption repair. Domain-rule drift is
// guarded separately by scripts/check-domain-parity.mjs (npm run check),
// asserted here too so the test suite alone catches a one-sided change.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const { approveCaptainDocuments } = require('./helpers/captain-documents');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');
let seq = 97000000;
const phone = () => `011${String(seq++).slice(-8)}`;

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
    sqlite,
    prepare,
    async batch(statements) {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const results = statements.map((s) => s._runSync());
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
  if (kind === 'node') {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-parity-'));
    const server = createApp({
      dbPath: path.join(dir, 'test.sqlite'), allowDevAdminBootstrap: true,
      captainDocumentUploadsEnabled: true,
      env: { CAPTAIN_DAILY_FREE_FEE_ORDERS: '0', DELIVERY_CODE_SECRET: 'parity-node-secret' },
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
      DB: db, ADMIN_EMAIL: 'admin@parity.test', ADMIN_PASSWORD: 'admin-password-123',
      CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1', CAPTAIN_DAILY_FREE_FEE_ORDERS: '0', DELIVERY_CODE_SECRET: 'parity-worker-secret',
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
      method: 'POST', body: { identifier: 'admin@parity.test', password: 'admin-password-123' },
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
  return { req, admin, sqlite, register };
}

async function deliveryCodeScenario(kind, t) {
  const { req, admin, sqlite, register } = await setup(kind, t);
  const customer = await register('customer');
  const captain = await register('captain', { vehicleType: 'taxi' });
  await approveCaptainDocuments(req, captain.token, admin.token);
  const verified = await req(`/api/admin/users/${captain.user.id}/verify`, {
    method: 'POST', token: admin.token, body: {},
  });
  assert.equal(verified.status, 200, JSON.stringify(verified.data));

  const created = await req('/api/orders', {
    method: 'POST', token: customer.token,
    body: {
      type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب',
      details: 'غرض', purchaseEstimate: 200, proposedFare: 50,
    },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const orderId = created.data.order.id;
  const offer = await req(`/api/orders/${orderId}/offers`, {
    method: 'POST', token: captain.token,
    body: { kind: 'accept', idempotencyKey: `${kind}-parity-accept` },
  });
  assert.equal(offer.status, 201, JSON.stringify(offer.data));
  const accepted = await req(`/api/orders/${orderId}/accept-offer`, {
    method: 'POST', token: customer.token, body: { offerId: offer.data.offer.id },
  });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
  for (const status of ['en_route_pickup', 'arrived_pickup']) {
    const r = await req(`/api/orders/${orderId}/transition`, {
      method: 'POST', token: captain.token, body: { status },
    });
    assert.equal(r.status, 200, JSON.stringify(r.data));
  }
  await req(`/api/orders/${orderId}/purchase`, {
    method: 'POST', token: captain.token, body: { actualPurchaseAmount: 200 },
  });
  await req(`/api/orders/${orderId}/transition`, {
    method: 'POST', token: captain.token, body: { status: 'en_route_customer' },
  });
  const delivered = await req(`/api/orders/${orderId}/transition`, {
    method: 'POST', token: captain.token, body: { status: 'delivered' },
  });
  assert.equal(delivered.status, 200, JSON.stringify(delivered.data));
  const shown = await req(`/api/orders/${orderId}/confirm-receipt`, {
    method: 'POST', token: customer.token, body: { action: 'display' },
  });
  assert.match(shown.data.deliveryCode, /^\d{4}$/);
  const code = shown.data.deliveryCode;
  const verify = (submitted) => req(`/api/orders/${orderId}/delivery-code-verify`, {
    method: 'POST', token: captain.token, body: { code: submitted },
  });
  const ledger = () => sqlite.prepare(
    'SELECT type, amount FROM ledger WHERE order_id=? ORDER BY type, amount',
  ).all(orderId).map((r) => [r.type, r.amount]);
  const notifications = () => sqlite.prepare(
    'SELECT COUNT(*) c FROM notifications WHERE order_id=?',
  ).get(orderId).c;
  const row = () => sqlite.prepare(
    'SELECT status, platform_fee, standard_platform_fee, fee_exempt_applied FROM orders WHERE id=?',
  ).get(orderId);
  const reviewFlags = () => sqlite.prepare(
    `SELECT COUNT(*) c FROM fraud_flags WHERE order_id=?
      AND reason='completed_financials_review_required' AND status='open'`,
  ).get(orderId).c;
  const summary = (r) => ({
    status: r.status,
    alreadyCompleted: r.data.alreadyCompleted ?? null,
    duplicatePrevented: r.data.duplicatePrevented ?? null,
    orderStatus: r.data.order?.status ?? null,
    platformFee: r.data.order?.platformFee ?? null,
    attemptsRemaining: r.data.deliveryConfirmation?.attemptsRemaining ?? null,
  });

  const wrong = await verify(code === '0000' ? '0001' : '0000');
  const first = await verify(code);
  const afterFirst = { ledger: ledger(), notifications: notifications(), row: { ...row() } };
  const repeat = await verify(code);
  const afterRepeat = { ledger: ledger(), notifications: notifications(), row: { ...row() } };

  // Legacy full exemption with a missing ledger: fee_exempt_applied=1 and
  // platform_fee NULL must repair at a 0 charged fee — never re-impose
  // the standard fee, never queue a financial review for a proven 0.
  sqlite.prepare('DELETE FROM ledger WHERE order_id=?').run(orderId);
  sqlite.prepare(
    'UPDATE orders SET platform_fee=NULL, fee_exempt_applied=1 WHERE id=?',
  ).run(orderId);
  const legacyRepair = await verify(code);
  const afterLegacyRepair = {
    ledger: ledger(), notifications: notifications(), row: { ...row() }, reviewFlags: reviewFlags(),
  };
  const legacyRepeat = await verify(code);
  const afterLegacyRepeat = {
    ledger: ledger(), notifications: notifications(), row: { ...row() }, reviewFlags: reviewFlags(),
  };

  return {
    wrong: summary(wrong),
    first: summary(first),
    afterFirst,
    repeat: summary(repeat),
    afterRepeat,
    legacyRepair: summary(legacyRepair),
    afterLegacyRepair,
    legacyRepeat: summary(legacyRepeat),
    afterLegacyRepeat,
  };
}

test('Node and Worker delivery-code completion contract and legacy-exemption repair match', async (t) => {
  const node = await deliveryCodeScenario('node', t);
  const worker = await deliveryCodeScenario('worker', t);

  // The contract itself, asserted once on the Node result; deep equality
  // then binds the Worker to the same outcomes.
  assert.deepEqual(node.wrong, {
    status: 422, alreadyCompleted: null, duplicatePrevented: null,
    orderStatus: null, platformFee: null, attemptsRemaining: 4,
  });
  assert.deepEqual(node.first, {
    status: 200, alreadyCompleted: false, duplicatePrevented: false,
    orderStatus: 'completed', platformFee: 10, attemptsRemaining: null,
  });
  assert.deepEqual(node.repeat, {
    status: 200, alreadyCompleted: true, duplicatePrevented: true,
    orderStatus: 'completed', platformFee: 10, attemptsRemaining: null,
  });
  assert.deepEqual(node.afterRepeat, node.afterFirst, 'repeat verify writes nothing new');
  assert.equal(node.legacyRepair.platformFee, 0, 'legacy exemption repairs at 0, not the standard fee');
  assert.equal(node.legacyRepair.alreadyCompleted, true);
  assert.deepEqual(node.afterLegacyRepair.ledger, [['captain_debt_accrued', 0], ['captain_net_fare', 50], ['customer_fee', 0], ['platform_fee', 0]]);
  assert.equal(node.afterLegacyRepair.reviewFlags, 0);
  assert.deepEqual(node.afterLegacyRepeat, node.afterLegacyRepair, 'repaired legacy order stays stable');

  assert.deepEqual(worker, node, 'Worker outcome must equal Node outcome');
});

test('domain drift check passes for Node domain vs Worker domain copy', () => {
  const out = execFileSync(process.execPath, [path.join(root, 'scripts/check-domain-parity.mjs')], {
    cwd: root, encoding: 'utf8',
  });
  assert.match(out, /domain parity ok \(\d+ comparisons\)/);
});
