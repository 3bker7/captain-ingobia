'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { approveCaptainDocuments } = require('./helpers/captain-documents');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');
let seq = 77000000;
const phone = () => `011${String(seq++).slice(-8)}`;
const now = () => new Date().toISOString();

function createFakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8'));
  const fake = {
    sqlite,
    failCompletionBatch: false,
    prepare(sql) {
      let params = [];
      const statement = {
        bind(...values) { params = values.map((v) => (v === undefined ? null : v)); return statement; },
        async first() { return sqlite.prepare(sql).get(...params) || null; },
        async all() { return { results: sqlite.prepare(sql).all(...params) }; },
        async run() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
        _sql: sql,
        _runSync() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
      };
      return statement;
    },
    async batch(statements) {
      if (fake.failCompletionBatch && statements.some((s) => s._sql.includes("'platform_fee'"))) {
        fake.failCompletionBatch = false;
        throw new Error('injected completion batch failure');
      }
      sqlite.exec('BEGIN IMMEDIATE');
      try { const results = statements.map((s) => s._runSync()); sqlite.exec('COMMIT'); return results; }
      catch (e) { sqlite.exec('ROLLBACK'); throw e; }
    },
  };
  return fake;
}

async function setupWorker(envExtra = {}) {
  const worker = await import('../worker/src/index.js');
  const db = createFakeD1();
  const env = { DB: db, ADMIN_EMAIL: 'admin@review.test', ADMIN_PASSWORD: 'admin-password-123', CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1',
    CAPTAIN_DAILY_FREE_FEE_ORDERS: '0', DELIVERY_CODE_SECRET: 'worker-review-delivery-secret', ...envExtra };
  const req = async (pathname, { method = 'GET', token, body, headers = {} } = {}) => {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method,
      headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
        ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    }), env);
    return { status: response.status, data: await response.json() };
  };
  const admin = (await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@review.test', password: 'admin-password-123' } })).data;
  const register = async (role, extra = {}) => {
    const r = await req('/api/auth/register', { method: 'POST', body: { role, name: role, phone: phone(), password: 'password123', gender: 'male', ...extra } });
    assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data;
  };
  return { db, env, req, admin, register };
}

async function setupNode(t, envExtra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-review-'));
  const dbPath = path.join(dir, 'test.sqlite');
  const server = createApp({ dbPath, allowDevAdminBootstrap: true, captainDocumentUploadsEnabled: true, env: { CAPTAIN_DAILY_FREE_FEE_ORDERS: '0', ...envExtra } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(async () => { await new Promise((r) => server.close(r)); fs.rmSync(dir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (pathname, { method = 'GET', token, body, headers = {} } = {}) => {
    const response = await fetch(`${base}${pathname}`, { method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json() };
  };
  const admin = (await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } })).data;
  const register = async (role, extra = {}) => {
    const r = await req('/api/auth/register', { method: 'POST', body: { role, name: role, phone: phone(), password: 'password123', gender: 'male', ...extra } });
    assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data;
  };
  return { req, admin, register, dbPath };
}

async function deliveredPurchase(req, customer, captain, key, deliveredStatus = 200) {
  const created = await req('/api/orders', { method: 'POST', token: customer.token, body: {
    type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب', details: 'غرض', purchaseEstimate: 200, proposedFare: 50 } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const order = created.data.order;
  const offer = await req(`/api/orders/${order.id}/offers`, { method: 'POST', token: captain.token, body: { kind: 'accept', idempotencyKey: key } });
  assert.equal(offer.status, 201, JSON.stringify(offer.data));
  await req(`/api/orders/${order.id}/accept-offer`, { method: 'POST', token: customer.token, body: { offerId: offer.data.offer.id } });
  for (const status of ['en_route_pickup', 'arrived_pickup']) await req(`/api/orders/${order.id}/transition`, { method: 'POST', token: captain.token, body: { status } });
  await req(`/api/orders/${order.id}/purchase`, { method: 'POST', token: captain.token, body: { actualPurchaseAmount: 200 } });
  await req(`/api/orders/${order.id}/transition`, { method: 'POST', token: captain.token, body: { status: 'en_route_customer' } });
  const delivered = await req(`/api/orders/${order.id}/transition`, { method: 'POST', token: captain.token, body: { status: 'delivered' } });
  assert.equal(delivered.status, deliveredStatus, JSON.stringify(delivered.data));
  order.deliveredResult = delivered;
  return order;
}
const display = (req, customer, order) =>
  req(`/api/orders/${order.id}/confirm-receipt`, { method: 'POST', token: customer.token, body: { action: 'display' } });
const verify = (req, captain, order, code) =>
  req(`/api/orders/${order.id}/delivery-code-verify`, { method: 'POST', token: captain.token, body: { code } });

function seedCompleted(sqlite, captainId, customerIds, prefix) {
  const stamp = now();
  const insertUser = sqlite.prepare(`INSERT OR IGNORE INTO users(id,role,name,phone,password_hash,status,verification_status,gender,created_at)
    VALUES(?,'customer','seed',?,'x','active','not_required','male',?)`);
  const insertOrder = sqlite.prepare(`INSERT INTO orders(id,customer_id,captain_id,type,place_name,pickup_address,dropoff_address,details,
    purchase_estimate,proposed_fare,final_fare,status,platform_fee,standard_platform_fee,created_at,updated_at,completed_at)
    VALUES(?,?,?,'purchase','محل','أ','ب','غرض',200,50,50,'completed',10,10,?,?,?)`);
  customerIds.forEach((customerId, i) => {
    insertUser.run(customerId, `seed-${prefix}-${i}`, stamp);
    insertOrder.run(`${prefix}-${i}`, customerId, captainId, stamp, stamp, stamp);
  });
}

test('Worker completion batch failure rolls back, retry succeeds once, missing ledger repairs without re-debit', async () => {
  const { db, req, admin, register } = await setupWorker();
  const customer = await register('customer');
  const captain = await register('captain', { vehicleType: 'taxi' });
  await approveCaptainDocuments(req, captain.token, admin.token);
  await req(`/api/admin/users/${captain.user.id}/verify`, { method: 'POST', token: admin.token, body: {} });
  const order = await deliveredPurchase(req, customer, captain, 'review-atomic-accept');
  db.sqlite.prepare('UPDATE users SET fee_exempt_orders=1 WHERE id=?').run(captain.user.id);
  db.sqlite.prepare('UPDATE users SET fare_credit_balance=40 WHERE id=?').run(customer.user.id);
  const shown = await display(req, customer, order);
  assert.match(shown.data.deliveryCode, /^\d{4}$/);

  db.failCompletionBatch = true;
  const failed = await verify(req, captain, order, shown.data.deliveryCode);
  assert.equal(failed.status, 500, JSON.stringify(failed.data));
  let row = db.sqlite.prepare('SELECT status, platform_fee, fare_credit_applied FROM orders WHERE id=?').get(order.id);
  assert.equal(row.status, 'delivered', 'failed batch must not leave a completed order');
  assert.equal(db.sqlite.prepare("SELECT status FROM delivery_confirmation_codes WHERE order_id=?").get(order.id).status, 'active');
  assert.equal(db.sqlite.prepare('SELECT fee_exempt_orders FROM users WHERE id=?').get(captain.user.id).fee_exempt_orders, 1);
  assert.equal(db.sqlite.prepare('SELECT fare_credit_balance FROM users WHERE id=?').get(customer.user.id).fare_credit_balance, 40);
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) c FROM ledger WHERE order_id=?').get(order.id).c, 0);

  const completed = await verify(req, captain, order, shown.data.deliveryCode);
  assert.equal(completed.status, 200, JSON.stringify(completed.data));
  assert.equal(completed.data.order.status, 'completed');
  assert.equal(completed.data.order.platformFee, 0, 'fee exemption applied inside the batch');
  assert.equal(completed.data.order.fareCreditApplied, 40);
  assert.equal(db.sqlite.prepare('SELECT fee_exempt_orders FROM users WHERE id=?').get(captain.user.id).fee_exempt_orders, 0);
  assert.equal(db.sqlite.prepare('SELECT fare_credit_balance FROM users WHERE id=?').get(customer.user.id).fare_credit_balance, 0);
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) c FROM ledger WHERE order_id=?').get(order.id).c, 6);

  // Simulate a legacy partial completion: completed, balances already debited, ledger lost.
  db.sqlite.prepare('DELETE FROM ledger WHERE order_id=?').run(order.id);
  const repaired = await verify(req, captain, order, shown.data.deliveryCode);
  assert.equal(repaired.status, 200, JSON.stringify(repaired.data));
  assert.equal(repaired.data.duplicatePrevented, true);
  const ledger = db.sqlite.prepare('SELECT type, amount FROM ledger WHERE order_id=? ORDER BY type').all(order.id);
  assert.deepEqual(ledger.map((r) => [r.type, r.amount]), [
    ['captain_debt_accrued', 0], ['captain_net_fare', 50], ['coupon_fare_credit_applied', -40],
    ['customer_fee', 0], ['fee_exemption_applied', 10], ['platform_fee', 0],
  ]);
  assert.equal(db.sqlite.prepare('SELECT fee_exempt_orders FROM users WHERE id=?').get(captain.user.id).fee_exempt_orders, 0, 'repair must not re-debit exemption');
  assert.equal(db.sqlite.prepare('SELECT fare_credit_balance FROM users WHERE id=?').get(customer.user.id).fare_credit_balance, 0, 'repair must not re-debit fare credit');
});

test('Worker concurrent verify with same code completes and charges exactly once', async () => {
  const { db, req, admin, register } = await setupWorker();
  const customer = await register('customer');
  const captain = await register('captain', { vehicleType: 'taxi' });
  await approveCaptainDocuments(req, captain.token, admin.token);
  await req(`/api/admin/users/${captain.user.id}/verify`, { method: 'POST', token: admin.token, body: {} });
  const order = await deliveredPurchase(req, customer, captain, 'review-concurrent-accept');
  db.sqlite.prepare('UPDATE users SET fare_credit_balance=40 WHERE id=?').run(customer.user.id);
  const shown = await display(req, customer, order);
  const [a, b] = await Promise.all([
    verify(req, captain, order, shown.data.deliveryCode),
    verify(req, captain, order, shown.data.deliveryCode),
  ]);
  assert.deepEqual([a.status, b.status], [200, 200], JSON.stringify([a.data, b.data]));
  assert.equal(db.sqlite.prepare('SELECT status FROM orders WHERE id=?').get(order.id).status, 'completed');
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) c FROM ledger WHERE order_id=? AND type='platform_fee'").get(order.id).c, 1);
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) c FROM ledger WHERE order_id=? AND type='captain_net_fare'").get(order.id).c, 1);
  assert.equal(db.sqlite.prepare('SELECT fare_credit_balance FROM users WHERE id=?').get(customer.user.id).fare_credit_balance, 0);
});

test('captain ranking eligibility uses effectiveCompletedOrders in Node, Worker and UI copy', async (t) => {
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  assert.match(app, /50 طلبًا فعّالًا موثقًا/);
  assert.match(app, /تكرار نفس العميل بوزن أقل/);

  const node = await setupNode(t, { DELIVERY_CODE_SECRET: 'node-review-delivery-secret' });
  const nCustomer = await node.register('customer');
  const nFarmed = await node.register('captain', { vehicleType: 'taxi' });
  const nDiverse = await node.register('captain', { vehicleType: 'taxi' });
  const nDb = new DatabaseSync(node.dbPath);
  seedCompleted(nDb, nFarmed.user.id, Array(50).fill(nCustomer.user.id), 'node-farmed');
  seedCompleted(nDb, nDiverse.user.id, Array.from({ length: 50 }, (_, i) => `node-diverse-customer-${i}`), 'node-diverse');
  nDb.close();
  const nMe = await node.req('/api/me', { token: nFarmed.token });
  assert.equal(nMe.data.user.stats.completedOrders, 50);
  assert.equal(nMe.data.user.stats.effectiveCompletedOrders, 14.75);
  assert.equal(nMe.data.user.rankingEligible, false);
  const nRankings = await node.req('/api/rankings/captains');
  assert.deepEqual(nRankings.data.captains.map((c) => c.id), [nDiverse.user.id]);
  assert.equal(nRankings.data.minimumEffectiveCompletedOrders, 50);

  const worker = await setupWorker();
  const wCustomer = await worker.register('customer');
  const wFarmed = await worker.register('captain', { vehicleType: 'taxi' });
  const wDiverse = await worker.register('captain', { vehicleType: 'taxi' });
  seedCompleted(worker.db.sqlite, wFarmed.user.id, Array(50).fill(wCustomer.user.id), 'worker-farmed');
  seedCompleted(worker.db.sqlite, wDiverse.user.id, Array.from({ length: 50 }, (_, i) => `worker-diverse-customer-${i}`), 'worker-diverse');
  const wMe = await worker.req('/api/me', { token: wFarmed.token });
  assert.equal(wMe.data.user.stats.effectiveCompletedOrders, 14.75);
  assert.equal(wMe.data.user.rankingEligible, false);
  const wRankings = await worker.req('/api/rankings/captains');
  assert.deepEqual(wRankings.data.captains.map((c) => c.id), [wDiverse.user.id]);
});

test('production delivery-code secret fails closed; local/test fallback still works', async (t) => {
  // Node production: SESSION_SECRET alone is not enough.
  const node = await setupNode(t, { NODE_ENV: 'production', SESSION_SECRET: 'session-secret-is-not-enough', DELIVERY_CODE_SECRET: '' });
  const nCustomer = await node.register('customer');
  const nCaptain = await node.register('captain', { vehicleType: 'taxi' });
  await approveCaptainDocuments(node.req, nCaptain.token, node.admin.token);
  await node.req(`/api/admin/users/${nCaptain.user.id}/verify`, { method: 'POST', token: node.admin.token, body: {} });
  const nOrder = await deliveredPurchase(node.req, nCustomer, nCaptain, 'review-secret-node', 503);
  assert.equal(nOrder.deliveredResult.data.code, 'delivery_code_secret_not_configured');
  const nConfig = await node.req('/api/config');
  assert.equal(nConfig.data.deliveryCodeConfigured, undefined, 'C-11: staff-only');
  const nDb = new DatabaseSync(node.dbPath);
  nDb.prepare("UPDATE orders SET status='delivered' WHERE id=?").run(nOrder.id); nDb.close();
  const nShown = await display(node.req, nCustomer, nOrder);
  assert.equal(nShown.status, 503, JSON.stringify(nShown.data));
  assert.equal(nShown.data.code, 'delivery_code_secret_not_configured');
  assert.equal(nShown.data.config, 'DELIVERY_CODE_SECRET');

  // Worker production (explicit and unset ENVIRONMENT both mean production).
  for (const envExtra of [{ ENVIRONMENT: 'production' }, {}]) {
    const worker = await setupWorker({ ...envExtra, DELIVERY_CODE_SECRET: '', SESSION_SECRET: 'session-secret-is-not-enough' });
    const customer = await worker.register('customer');
    const captain = await worker.register('captain', { vehicleType: 'taxi' });
    await approveCaptainDocuments(worker.req, captain.token, worker.admin.token);
    await worker.req(`/api/admin/users/${captain.user.id}/verify`, { method: 'POST', token: worker.admin.token, body: {} });
    const order = await deliveredPurchase(worker.req, customer, captain, `review-secret-worker-${seq}`, 503);
    assert.equal(order.deliveredResult.data.code, 'delivery_code_secret_not_configured');
    const config = await worker.req('/api/config');
    assert.equal(config.data.deliveryCodeConfigured, undefined, 'C-11: staff-only');
    worker.db.sqlite.prepare("UPDATE orders SET status='delivered' WHERE id=?").run(order.id);
    const shown = await display(worker.req, customer, order);
    assert.equal(shown.status, 503, JSON.stringify(shown.data));
    assert.equal(shown.data.code, 'delivery_code_secret_not_configured');
    assert.equal(shown.data.config, 'DELIVERY_CODE_SECRET');
    assert.equal(worker.db.sqlite.prepare('SELECT COUNT(*) c FROM delivery_confirmation_codes WHERE order_id=?').get(order.id).c, 0);
  }

  // Explicit test environment keeps the no-secret fallback.
  const local = await setupWorker({ ENVIRONMENT: 'test', DELIVERY_CODE_SECRET: '', SESSION_SECRET: '' });
  const lCustomer = await local.register('customer');
  const lCaptain = await local.register('captain', { vehicleType: 'taxi' });
  await approveCaptainDocuments(local.req, lCaptain.token, local.admin.token);
  await local.req(`/api/admin/users/${lCaptain.user.id}/verify`, { method: 'POST', token: local.admin.token, body: {} });
  const lOrder = await deliveredPurchase(local.req, lCustomer, lCaptain, 'review-secret-local');
  const lShown = await display(local.req, lCustomer, lOrder);
  assert.equal(lShown.status, 200, JSON.stringify(lShown.data));
  assert.equal((await verify(local.req, lCaptain, lOrder, lShown.data.deliveryCode)).data.order.status, 'completed');
});

test('coupon redemption idempotency: Node retry/conflict and Worker concurrent retry grant once', async (t) => {
  const node = await setupNode(t, { DELIVERY_CODE_SECRET: 'node-review-delivery-secret' });
  const nCustomer = await node.register('customer');
  for (const code of ['IDEM40', 'OTHER10']) {
    const created = await node.req('/api/admin/coupons', { method: 'POST', token: node.admin.token, body: {
      code, title: 'كوبون اختبار', audience: 'customer', rewardType: 'fare_credit', amount: code === 'IDEM40' ? 40 : 10, perUserLimit: 5 } });
    assert.equal(created.status, 201, JSON.stringify(created.data));
  }
  const first = await node.req('/api/me/coupons/redeem', { method: 'POST', token: nCustomer.token,
    headers: { 'Idempotency-Key': 'coupon-retry-key-1' }, body: { code: 'IDEM40' } });
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.equal(first.data.duplicatePrevented, false);
  assert.equal(first.data.fareCreditBalance, 40);
  const retry = await node.req('/api/me/coupons/redeem', { method: 'POST', token: nCustomer.token,
    body: { code: 'IDEM40', idempotencyKey: 'coupon-retry-key-1' } });
  assert.equal(retry.status, 200, JSON.stringify(retry.data));
  assert.equal(retry.data.duplicatePrevented, true);
  assert.equal(retry.data.redemptionId, first.data.redemptionId);
  assert.equal(retry.data.fareCreditBalance, 40, 'retry must not grant twice');
  assert.equal(retry.data.redemptions.length, 1);
  const conflict = await node.req('/api/me/coupons/redeem', { method: 'POST', token: nCustomer.token,
    body: { code: 'OTHER10', idempotencyKey: 'coupon-retry-key-1' } });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.data.code, 'idempotency_key_conflict');

  const worker = await setupWorker();
  const wCustomer = await worker.register('customer');
  const created = await worker.req('/api/admin/coupons', { method: 'POST', token: worker.admin.token, body: {
    code: 'IDEM40', title: 'كوبون اختبار', audience: 'customer', rewardType: 'fare_credit', amount: 40, perUserLimit: 5 } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const redeem = () => worker.req('/api/me/coupons/redeem', { method: 'POST', token: wCustomer.token,
    body: { code: 'IDEM40', idempotencyKey: 'coupon-concurrent-key-1' } });
  const [a, b] = await Promise.all([redeem(), redeem()]);
  assert.deepEqual([a.status, b.status], [200, 200], JSON.stringify([a.data, b.data]));
  assert.deepEqual([a.data.duplicatePrevented, b.data.duplicatePrevented].sort(), [false, true]);
  assert.equal(a.data.redemptionId, b.data.redemptionId);
  assert.equal(worker.db.sqlite.prepare('SELECT fare_credit_balance FROM users WHERE id=?').get(wCustomer.user.id).fare_credit_balance, 40);
  assert.equal(worker.db.sqlite.prepare('SELECT COUNT(*) c FROM coupon_redemptions WHERE user_id=?').get(wCustomer.user.id).c, 1);
  assert.equal(worker.db.sqlite.prepare('SELECT redemption_count FROM coupons WHERE code=?').get('IDEM40').redemption_count, 1);

  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  assert.match(app, /couponRedeemAttempt/);
  assert.match(app, /idempotencyKey: state\.couponRedeemAttempt\.idempotencyKey/);
  for (const file of ['worker/schema.sql', 'db/schema.sql', 'worker/migrations/0013_review_fixes.sql']) {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    assert.match(text, /idempotency_key/);
    assert.match(text, /idx_coupon_redemptions_idempotency/);
  }
});
