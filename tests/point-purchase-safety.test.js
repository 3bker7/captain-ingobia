'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const providers = require('../src/providers');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');

async function nodeHarness(t, env = {}) {
  const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true, env });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (pathname, { method = 'GET', token, body, rawBody, headers = {} } = {}) => {
    const response = await fetch(`${base}${pathname}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      body: rawBody !== undefined ? rawBody : body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, data: await response.json().catch(() => ({})) };
  };
  const register = async (suffix) => {
    const result = await req('/api/auth/register', { method: 'POST', body: {
      role: 'captain', name: `كابتن ${suffix}`, phone: `0107777${suffix}`,
      email: `purchase-${suffix}@example.test`, password: 'password123', gender: 'male',
      vehicleType: 'taxi', vehiclePlate: 'أ ب ج 123',
    } });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    return result.data;
  };
  const admin = await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } });
  assert.equal(admin.status, 200, JSON.stringify(admin.data));
  return { server, req, register, admin: admin.data };
}
const buy = (req, token, key, points = 2, paymentReference = 'TRX-100') =>
  req('/api/captain/points/purchase', { method: 'POST', token, body: { points, idempotencyKey: key, paymentReference } });

test('Node purchase safety: required idempotency/reference, self-review, active account, unique reference, lifecycle', async (t) => {
  const { server, req, register, admin } = await nodeHarness(t);
  const captain = await register('0001');
  const missing = await req('/api/captain/points/purchase', { method: 'POST', token: captain.token, body: { points: 1 } });
  assert.equal(missing.status, 422); assert.equal(missing.data.code, 'idempotency_key_required');

  const purchase = await buy(req, captain.token, 'node-safety-1');
  assert.equal(purchase.status, 201, JSON.stringify(purchase.data));
  assert.ok(Date.parse(purchase.data.purchase.expires_at) > Date.now());
  const noRef = await req(`/api/admin/point-purchases/${purchase.data.purchase.id}/confirm`, {
    method: 'POST', token: admin.token, body: {},
  });
  assert.equal(noRef.status, 422); assert.equal(noRef.data.code, 'transfer_reference_required');
  const mismatch = await req(`/api/admin/point-purchases/${purchase.data.purchase.id}/confirm`, {
    method: 'POST', token: admin.token, body: { transferReference: 'TRX-OTHER' },
  });
  assert.equal(mismatch.status, 409); assert.equal(mismatch.data.code, 'transfer_reference_mismatch');

  // Multi-role owner cannot manually confirm their own captain purchase.
  await req(`/api/admin/users/${captain.user.id}/multi-role`, {
    method: 'POST', token: admin.token, body: { roles: ['customer', 'captain', 'admin'], expiresAt: new Date(Date.now() + 30 * 86400000).toISOString() },
  });
  captain.token = (await req('/api/me/active-role', { method: 'POST', token: captain.token, body: { role: 'admin' } })).data.token;
  const self = await req(`/api/admin/point-purchases/${purchase.data.purchase.id}/confirm`, {
    method: 'POST', token: captain.token, body: { transferReference: 'TRX-100' },
  });
  assert.equal(self.status, 403); assert.equal(self.data.code, 'self_purchase_review_forbidden');
  captain.token = (await req('/api/me/active-role', { method: 'POST', token: captain.token, body: { role: 'captain' } })).data.token;

  server.db.prepare("UPDATE users SET status='suspended' WHERE id=?").run(captain.user.id);
  const suspended = await req(`/api/admin/point-purchases/${purchase.data.purchase.id}/confirm`, {
    method: 'POST', token: admin.token, body: { transferReference: 'TRX-100' },
  });
  assert.equal(suspended.status, 403); assert.equal(suspended.data.code, 'account_not_active');
  assert.equal(server.db.prepare('SELECT status FROM point_purchases WHERE id=?').get(purchase.data.purchase.id).status, 'pending');
  server.db.prepare("UPDATE users SET status='active' WHERE id=?").run(captain.user.id);

  const confirmed = await req(`/api/admin/point-purchases/${purchase.data.purchase.id}/confirm`, {
    method: 'POST', token: admin.token, body: { transferReference: 'TRX-100' },
  });
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.data));
  assert.equal(confirmed.data.purchase.status, 'confirmed');
  assert.equal(server.db.prepare('SELECT balance FROM point_wallets WHERE captain_id=?').get(captain.user.id).balance, 2);

  const second = await buy(req, captain.token, 'node-safety-2', 1, 'TRX-200');
  const reused = await req(`/api/admin/point-purchases/${second.data.purchase.id}/confirm`, {
    method: 'POST', token: admin.token, body: { transferReference: 'TRX-100' },
  });
  assert.equal(reused.status, 409);
  assert.ok(['transfer_reference_mismatch', 'transfer_reference_reused'].includes(reused.data.code));

  const disputed = await req(`/api/admin/point-purchases/${purchase.data.purchase.id}/dispute`, {
    method: 'POST', token: admin.token, body: { note: 'نزاع بنكي قيد المراجعة' },
  });
  assert.equal(disputed.data.purchase.status, 'disputed');
  const refunded = await req(`/api/admin/point-purchases/${purchase.data.purchase.id}/refund`, {
    method: 'POST', token: admin.token, body: { note: 'استرداد موثق', transferReference: 'REFUND-100' },
  });
  assert.equal(refunded.data.purchase.status, 'refunded', JSON.stringify(refunded.data));
  assert.equal(server.db.prepare('SELECT balance FROM point_wallets WHERE captain_id=?').get(captain.user.id).balance, 0);
  assert.equal(server.db.prepare("SELECT COUNT(*) c FROM ledger WHERE reference=?").get(`point_purchase_refund:${purchase.data.purchase.id}`).c, 1);

  const failed = await req(`/api/admin/point-purchases/${second.data.purchase.id}/fail`, {
    method: 'POST', token: admin.token, body: { note: 'فشل التحويل' },
  });
  assert.equal(failed.data.purchase.status, 'failed');

  const expiring = await buy(req, captain.token, 'node-safety-3', 1, 'TRX-300');
  server.db.prepare('UPDATE point_purchases SET expires_at=? WHERE id=?')
    .run(new Date(Date.now() - 1000).toISOString(), expiring.data.purchase.id);
  const points = await req('/api/captain/points', { token: captain.token });
  assert.equal(points.data.purchases.find((row) => row.id === expiring.data.purchase.id).status, 'expired');
});

test('Node provider webhook requires stored checkout match and handles failed/disputed/refunded without double credit', async (t) => {
  const env = { PAYMENT_PROVIDER: 'examplepay', PAYMENT_API_KEY: 'test-key', PAYMENT_WEBHOOK_SECRET: 'test-secret' };
  const { server, req, register } = await nodeHarness(t, env);
  const captain = await register('0002');
  const purchase = await buy(req, captain.token, 'node-webhook-1', 1, '');
  server.db.prepare("UPDATE point_purchases SET provider='examplepay', provider_checkout_id=? WHERE id=?").run('chk_real', purchase.data.purchase.id);
  const send = async (id, status, checkout = 'chk_real') => {
    const rawBody = JSON.stringify({ id, data: {
      purchaseId: purchase.data.purchase.id, providerCheckoutId: checkout, amount: 5, currency: 'EGP', status,
    } });
    const timestamp = Math.floor(Date.now() / 1000);
    return req('/api/webhooks/payment/examplepay', { method: 'POST', rawBody, headers: {
      'X-Ingobia-Timestamp': String(timestamp),
      'X-Ingobia-Signature': `sha256=${providers.signWebhookPayload(rawBody, env.PAYMENT_WEBHOOK_SECRET, timestamp)}`,
    } });
  };
  assert.equal((await send('evt_wrong_checkout', 'paid', 'chk_wrong')).data.status, 'rejected_mismatch');
  assert.equal(server.db.prepare('SELECT status FROM point_purchases WHERE id=?').get(purchase.data.purchase.id).status, 'pending');
  assert.equal((await send('evt_paid_real', 'paid')).data.status, 'processed');
  assert.equal((await send('evt_dispute_real', 'chargeback')).data.status, 'processed');
  assert.equal(server.db.prepare('SELECT status FROM point_purchases WHERE id=?').get(purchase.data.purchase.id).status, 'disputed');
  assert.equal((await send('evt_refund_real', 'refunded')).data.status, 'processed');
  assert.equal(server.db.prepare('SELECT balance FROM point_wallets WHERE captain_id=?').get(captain.user.id).balance, 0);

  const second = await buy(req, captain.token, 'node-webhook-2', 1, '');
  server.db.prepare("UPDATE point_purchases SET provider='examplepay', provider_checkout_id=? WHERE id=?").run('chk_fail', second.data.purchase.id);
  const rawBody = JSON.stringify({ id: 'evt_failed_real', data: {
    purchaseId: second.data.purchase.id, providerCheckoutId: 'chk_fail', amount: 5, currency: 'EGP', status: 'failed',
  } });
  const timestamp = Math.floor(Date.now() / 1000);
  const failed = await req('/api/webhooks/payment/examplepay', { method: 'POST', rawBody, headers: {
    'X-Ingobia-Timestamp': String(timestamp),
    'X-Ingobia-Signature': `sha256=${providers.signWebhookPayload(rawBody, env.PAYMENT_WEBHOOK_SECRET, timestamp)}`,
  } });
  assert.equal(failed.data.status, 'processed');
  assert.equal(server.db.prepare('SELECT status FROM point_purchases WHERE id=?').get(second.data.purchase.id).status, 'failed');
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

test('Worker atomic fulfillment: concurrent confirms credit once, batch failure rolls back, lifecycle parity', async () => {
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
  const captain = await call('/api/auth/register', { method: 'POST', body: {
    role: 'captain', name: 'كابتن Worker', phone: '01077770003', email: 'worker-purchase@example.test',
    password: 'password123', gender: 'male', vehicleType: 'taxi', vehiclePlate: 'أ ب ج 123',
  } });
  assert.equal(captain.status, 201, JSON.stringify(captain.data));
  const admin = await call('/api/auth/login', { method: 'POST', body: { identifier: 'owner@example.com', password: 'a-strong-admin-password' } });
  assert.equal(admin.status, 200, JSON.stringify(admin.data));
  const missing = await call('/api/captain/points/purchase', { method: 'POST', token: captain.data.token, body: { points: 1 } });
  assert.equal(missing.status, 422); assert.equal(missing.data.code, 'idempotency_key_required');
  const purchase = await buy(call, captain.data.token, 'worker-safety-1', 3, 'TRX-W1');
  assert.equal(purchase.status, 201, JSON.stringify(purchase.data));

  // Force the ledger statement inside the fulfillment batch to fail: claim,
  // wallet, audit and notification must all roll back together.
  db.sqlite.exec(`CREATE TRIGGER fail_purchase_ledger BEFORE INSERT ON ledger
    WHEN NEW.reference='point_purchase:${purchase.data.purchase.id}'
    BEGIN SELECT RAISE(ABORT,'forced batch failure'); END`);
  const failedBatch = await call(`/api/admin/point-purchases/${purchase.data.purchase.id}/confirm`, {
    method: 'POST', token: admin.data.token, body: { transferReference: 'TRX-W1' },
  });
  assert.equal(failedBatch.status, 500, JSON.stringify(failedBatch.data));
  assert.equal(db.sqlite.prepare('SELECT status FROM point_purchases WHERE id=?').get(purchase.data.purchase.id).status, 'pending');
  assert.equal(db.sqlite.prepare('SELECT balance FROM point_wallets WHERE captain_id=?').get(captain.data.user.id)?.balance || 0, 0);
  db.sqlite.exec('DROP TRIGGER fail_purchase_ledger');

  const confirms = await Promise.all([1, 2].map(() => call(
    `/api/admin/point-purchases/${purchase.data.purchase.id}/confirm`,
    { method: 'POST', token: admin.data.token, body: { transferReference: 'TRX-W1' } },
  )));
  assert.deepEqual(confirms.map((row) => row.status), [200, 200]);
  assert.equal(db.sqlite.prepare('SELECT balance FROM point_wallets WHERE captain_id=?').get(captain.data.user.id).balance, 3);
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) c FROM ledger WHERE reference=?').get(`point_purchase:${purchase.data.purchase.id}`).c, 1);
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) c FROM notifications WHERE user_id=? AND title='تمت إضافة نقاط التفاوض'").get(captain.data.user.id).c, 1);

  const expiring = await buy(call, captain.data.token, 'worker-safety-2', 1, 'TRX-W2');
  db.sqlite.prepare('UPDATE point_purchases SET expires_at=? WHERE id=?')
    .run(new Date(Date.now() - 1000).toISOString(), expiring.data.purchase.id);
  assert.equal(await worker.processPointPurchaseExpiry(env), 1);
  assert.equal(db.sqlite.prepare('SELECT status FROM point_purchases WHERE id=?').get(expiring.data.purchase.id).status, 'expired');
});

test('point purchase safety schema, migration and UI contract are present', () => {
  for (const file of ['worker/schema.sql', 'db/schema.sql', 'worker/migrations/0016_point_purchase_safety.sql']) {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    assert.match(text, /transfer_reference/);
    assert.match(text, /fulfillment_token/);
    assert.match(text, /refunded_at/);
    assert.match(text, /disputed_at/);
  }
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  assert.match(app, /pointPurchaseAttempt/);
  assert.match(app, /transferReference/);
  assert.match(app, /admin-refund-purchase/);
  assert.deepEqual(providers.normalizePaymentWebhookEvent({ status: 'chargeback' }).status, 'disputed');
  assert.deepEqual(providers.normalizePaymentWebhookEvent({ status: 'failed' }).status, 'failed');
});
