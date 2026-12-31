'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const providers = require('../src/providers');
const { createApp } = require('../src/server');

const root = path.join(__dirname, '..');
const ENV = {
  PAYMENT_PROVIDER: 'examplepay', PAYMENT_API_KEY: 'test-key',
  PAYMENT_WEBHOOK_SECRET: 'test-webhook-secret',
};
const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');
const signedHeaders = (rawBody) => {
  const timestamp = Math.floor(Date.now() / 1000);
  return {
    'X-Ingobia-Timestamp': String(timestamp),
    'X-Ingobia-Signature': `sha256=${providers.signWebhookPayload(rawBody, ENV.PAYMENT_WEBHOOK_SECRET, timestamp)}`,
  };
};
const paidPayload = (eventId, purchaseId, checkoutId, amount = 5) => JSON.stringify({
  id: eventId, type: 'payment.updated',
  data: { purchaseId, providerCheckoutId: checkoutId, amount, currency: 'EGP', status: 'paid' },
});

test('credentials, adapter and checkout availability are separate facts', () => {
  const status = providers.providerStatus(ENV);
  assert.equal(status.payment.credentialsConfigured, true);
  assert.equal(status.payment.configured, true, 'legacy alias means credentials only');
  assert.equal(status.payment.adapterImplemented, false);
  assert.equal(status.payment.checkoutAvailable, false,
    'credentials alone cannot create a provider checkout');
  assert.equal(status.payment.webhookVerificationAvailable, true);
  assert.equal(status.phoneVerification.credentialsConfigured, false);
  assert.equal(status.phoneVerification.sendAvailable, false);
  assert.equal(status.push.credentialsConfigured, false);
  assert.equal(status.push.deliveryAvailable, false);

  const withAdapter = providers.createProviderAdapters(ENV, {
    payment: { createCheckout: async () => ({}), verifyWebhook: async () => ({}) },
  });
  assert.equal(withAdapter.status.payment.adapterImplemented, true);
  assert.equal(withAdapter.status.payment.checkoutAvailable, true,
    'checkout needs credentials AND an implemented adapter');
  const adapterNoCredentials = providers.createProviderAdapters({}, {
    payment: { createCheckout: async () => ({}), verifyWebhook: async () => ({}) },
  });
  assert.equal(adapterNoCredentials.status.payment.checkoutAvailable, false);
});

async function withNodeServer(fn) {
  const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true, env: ENV });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (pathname, { method = 'GET', token, body, rawBody, headers = {} } = {}) => {
    const response = await fetch(`${base}${pathname}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: rawBody !== undefined ? rawBody : body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, data: await response.json().catch(() => ({})) };
  };
  try { await fn(req, server); }
  finally { await new Promise((resolve) => server.close(resolve)); }
}

test('Node: no pending_provider without checkout; stranded event reclaims; payload reuse is 409 + fraud', async () => {
  await withNodeServer(async (req, server) => {
    const config = await req('/api/config');
    assert.equal(config.data.providers, undefined, 'C-11: staff-only');

    const captain = await req('/api/auth/register', {
      method: 'POST',
      body: {
        role: 'captain', name: 'كابتن ويب هوك', phone: '01000002001',
        email: 'webhook-node@example.com', password: 'password123', gender: 'male',
        vehicleType: 'taxi', vehiclePlate: 'أ ب ج 123',
      },
    });
    assert.equal(captain.status, 201, JSON.stringify(captain.data));
    const purchase = await req('/api/captain/points/purchase', {
      method: 'POST', token: captain.data.token, body: { points: 1 },
      headers: { 'Idempotency-Key': 'reclaim-purchase-1' },
    });
    assert.equal(purchase.status, 201, JSON.stringify(purchase.data));
    assert.equal(purchase.data.purchase.checkout.status, 'pending_manual_review');
    assert.equal(purchase.data.purchase.provider, null,
      'no provider is recorded when no checkout was created');
    const purchaseId = purchase.data.purchase.id;

    // A legacy row that still says pending_provider with no checkout must
    // read as manual review, never as awaiting a gateway.
    server.db.prepare("UPDATE point_purchases SET provider_status='pending_provider' WHERE id=?")
      .run(purchaseId);
    const listed = await req('/api/captain/points', { token: captain.data.token });
    assert.equal(listed.data.purchases[0].checkout.status, 'pending_manual_review');

    // Simulate a real checkout existing, then a Worker that recorded the
    // event and died before finishing: legacy received row, no claim.
    server.db.prepare("UPDATE point_purchases SET provider='examplepay', provider_checkout_id='chk_node_1' WHERE id=?")
      .run(purchaseId);
    const rawBody = paidPayload('evt_stranded', purchaseId, 'chk_node_1');
    server.db.prepare(`INSERT INTO provider_events
      (id,provider,event_id,event_type,entity_type,entity_id,payload_hash,status,received_at)
      VALUES('evt_row_stranded','examplepay','evt_stranded','payment.updated',
        'point_purchase',?,?,'received',?)`)
      .run(purchaseId, sha256(rawBody), new Date().toISOString());

    const reclaimed = await req('/api/webhooks/payment/examplepay', {
      method: 'POST', rawBody, headers: signedHeaders(rawBody),
    });
    assert.equal(reclaimed.status, 200, JSON.stringify(reclaimed.data));
    assert.equal(reclaimed.data.status, 'processed');
    assert.equal(reclaimed.data.reclaimed, true);
    const eventRow = server.db.prepare(
      "SELECT status, attempts, claim_token FROM provider_events WHERE event_id='evt_stranded'",
    ).get();
    assert.equal(eventRow.status, 'processed');
    assert.equal(eventRow.attempts, 1);
    assert.equal(eventRow.claim_token, null);
    let points = await req('/api/captain/points', { token: captain.data.token });
    assert.equal(points.data.points.paidBalance, 1);

    const duplicate = await req('/api/webhooks/payment/examplepay', {
      method: 'POST', rawBody, headers: signedHeaders(rawBody),
    });
    assert.equal(duplicate.data.duplicate, true);
    points = await req('/api/captain/points', { token: captain.data.token });
    assert.equal(points.data.points.paidBalance, 1, 'reclaim must not double-credit');

    // Same event id, different signed payload: 409 + fraud flag, no credit.
    const conflictBody = paidPayload('evt_stranded', purchaseId, 'chk_node_1', 999);
    const conflict = await req('/api/webhooks/payment/examplepay', {
      method: 'POST', rawBody: conflictBody, headers: signedHeaders(conflictBody),
    });
    assert.equal(conflict.status, 409, JSON.stringify(conflict.data));
    assert.equal(conflict.data.code, 'provider_event_payload_conflict');
    assert.equal(server.db.prepare(
      "SELECT COUNT(*) c FROM fraud_flags WHERE reason LIKE '%different payload%'",
    ).get().c, 1);
    assert.equal(server.db.prepare(
      "SELECT COUNT(*) c FROM audit_log WHERE action='payment_webhook_payload_conflict'",
    ).get().c, 1);
    points = await req('/api/captain/points', { token: captain.data.token });
    assert.equal(points.data.points.paidBalance, 1);

    // An actively claimed event answers 409; after claim expiry it reclaims.
    const purchase2 = await req('/api/captain/points/purchase', {
      method: 'POST', token: captain.data.token, body: { points: 1 },
      headers: { 'Idempotency-Key': 'reclaim-purchase-2' },
    });
    const purchase2Id = purchase2.data.purchase.id;
    server.db.prepare("UPDATE point_purchases SET provider='examplepay', provider_checkout_id='chk_node_2' WHERE id=?")
      .run(purchase2Id);
    const rawBody2 = paidPayload('evt_claimed', purchase2Id, 'chk_node_2');
    server.db.prepare(`INSERT INTO provider_events
      (id,provider,event_id,event_type,entity_type,entity_id,payload_hash,status,
       claim_token,claim_expires_at,attempts,received_at)
      VALUES('evt_row_claimed','examplepay','evt_claimed','payment.updated',
        'point_purchase',?,?,'processing','claim_other',?,1,?)`)
      .run(purchase2Id, sha256(rawBody2),
        new Date(Date.now() + 60_000).toISOString(), new Date().toISOString());
    const inProgress = await req('/api/webhooks/payment/examplepay', {
      method: 'POST', rawBody: rawBody2, headers: signedHeaders(rawBody2),
    });
    assert.equal(inProgress.status, 409, JSON.stringify(inProgress.data));
    assert.equal(inProgress.data.code, 'provider_event_in_progress');
    server.db.prepare("UPDATE provider_events SET claim_expires_at=? WHERE event_id='evt_claimed'")
      .run(new Date(Date.now() - 1000).toISOString());
    const afterExpiry = await req('/api/webhooks/payment/examplepay', {
      method: 'POST', rawBody: rawBody2, headers: signedHeaders(rawBody2),
    });
    assert.equal(afterExpiry.status, 200, JSON.stringify(afterExpiry.data));
    assert.equal(afterExpiry.data.status, 'processed');
    assert.equal(afterExpiry.data.reclaimed, true);
    points = await req('/api/captain/points', { token: captain.data.token });
    assert.equal(points.data.points.paidBalance, 2);
  });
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

test('Worker: stranded received event reclaims, payload reuse is 409 + fraud, active claim is 409', async () => {
  const worker = await import('../worker/src/index.js');
  const db = createFakeD1();
  const env = {
    DB: db, ADMIN_EMAIL: 'owner@example.com', ADMIN_PASSWORD: 'a-strong-admin-password', ...ENV,
  };
  const call = async (pathname, { method = 'GET', token, body, rawBody, headers = {} } = {}) => {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: rawBody !== undefined ? rawBody : body ? JSON.stringify(body) : undefined,
    }), env);
    return { status: response.status, data: await response.json().catch(() => ({})) };
  };

  const config = await call('/api/config');
  assert.equal(config.data.providers, undefined, 'C-11: staff-only');

  const captain = await call('/api/auth/register', {
    method: 'POST',
    body: {
      role: 'captain', name: 'كابتن وركر', phone: '01000002002',
      email: 'webhook-worker@example.com', password: 'password123', gender: 'male',
      vehicleType: 'taxi', vehiclePlate: 'أ ب ج 123',
    },
  });
  assert.equal(captain.status, 201, JSON.stringify(captain.data));
  const purchase = await call('/api/captain/points/purchase', {
    method: 'POST', token: captain.data.token, body: { points: 1 },
    headers: { 'Idempotency-Key': 'worker-reclaim-1' },
  });
  assert.equal(purchase.status, 201, JSON.stringify(purchase.data));
  assert.equal(purchase.data.purchase.checkout.status, 'pending_manual_review',
    'credentials without a checkout adapter must not claim pending_provider');
  assert.equal(purchase.data.purchase.provider, null);
  const purchaseId = purchase.data.purchase.id;
  db.sqlite.prepare("UPDATE point_purchases SET provider='examplepay', provider_checkout_id='chk_worker_r1' WHERE id=?")
    .run(purchaseId);

  // Worker died after recording the event, before processing it.
  const rawBody = paidPayload('evt_worker_stranded', purchaseId, 'chk_worker_r1');
  db.sqlite.prepare(`INSERT INTO provider_events
    (id,provider,event_id,event_type,entity_type,entity_id,payload_hash,status,received_at)
    VALUES('evt_row_worker','examplepay','evt_worker_stranded','payment.updated',
      'point_purchase',?,?,'received',?)`)
    .run(purchaseId, sha256(rawBody), new Date().toISOString());

  const reclaimed = await call('/api/webhooks/payment/examplepay', {
    method: 'POST', rawBody, headers: signedHeaders(rawBody),
  });
  assert.equal(reclaimed.status, 200, JSON.stringify(reclaimed.data));
  assert.equal(reclaimed.data.status, 'processed');
  assert.equal(reclaimed.data.reclaimed, true);
  assert.equal(db.sqlite.prepare(
    'SELECT balance FROM point_wallets WHERE captain_id=?',
  ).get(captain.data.user.id).balance, 1);
  const eventRow = db.sqlite.prepare(
    "SELECT status, attempts, claim_token FROM provider_events WHERE event_id='evt_worker_stranded'",
  ).get();
  assert.equal(eventRow.status, 'processed');
  assert.equal(eventRow.attempts, 1);
  assert.equal(eventRow.claim_token, null);

  const duplicate = await call('/api/webhooks/payment/examplepay', {
    method: 'POST', rawBody, headers: signedHeaders(rawBody),
  });
  assert.equal(duplicate.data.duplicate, true);
  assert.equal(db.sqlite.prepare(
    'SELECT balance FROM point_wallets WHERE captain_id=?',
  ).get(captain.data.user.id).balance, 1, 'reclaim must not double-credit');

  const conflictBody = paidPayload('evt_worker_stranded', purchaseId, 'chk_worker_r1', 999);
  const conflict = await call('/api/webhooks/payment/examplepay', {
    method: 'POST', rawBody: conflictBody, headers: signedHeaders(conflictBody),
  });
  assert.equal(conflict.status, 409, JSON.stringify(conflict.data));
  assert.equal(conflict.data.code, 'provider_event_payload_conflict');
  assert.equal(db.sqlite.prepare(
    "SELECT COUNT(*) c FROM fraud_flags WHERE reason LIKE '%different payload%'",
  ).get().c, 1);
  assert.equal(db.sqlite.prepare(
    'SELECT balance FROM point_wallets WHERE captain_id=?',
  ).get(captain.data.user.id).balance, 1);

  // Active claim: 409 in-progress; expired claim: reclaim and process.
  const purchase2 = await call('/api/captain/points/purchase', {
    method: 'POST', token: captain.data.token, body: { points: 1 },
    headers: { 'Idempotency-Key': 'worker-reclaim-2' },
  });
  const purchase2Id = purchase2.data.purchase.id;
  db.sqlite.prepare("UPDATE point_purchases SET provider='examplepay', provider_checkout_id='chk_worker_r2' WHERE id=?")
    .run(purchase2Id);
  const rawBody2 = paidPayload('evt_worker_claimed', purchase2Id, 'chk_worker_r2');
  db.sqlite.prepare(`INSERT INTO provider_events
    (id,provider,event_id,event_type,entity_type,entity_id,payload_hash,status,
     claim_token,claim_expires_at,attempts,received_at)
    VALUES('evt_row_worker2','examplepay','evt_worker_claimed','payment.updated',
      'point_purchase',?,?,'processing','claim_other',?,1,?)`)
    .run(purchase2Id, sha256(rawBody2),
      new Date(Date.now() + 60_000).toISOString(), new Date().toISOString());
  const inProgress = await call('/api/webhooks/payment/examplepay', {
    method: 'POST', rawBody: rawBody2, headers: signedHeaders(rawBody2),
  });
  assert.equal(inProgress.status, 409, JSON.stringify(inProgress.data));
  assert.equal(inProgress.data.code, 'provider_event_in_progress');
  db.sqlite.prepare("UPDATE provider_events SET claim_expires_at=? WHERE event_id='evt_worker_claimed'")
    .run(new Date(Date.now() - 1000).toISOString());
  const afterExpiry = await call('/api/webhooks/payment/examplepay', {
    method: 'POST', rawBody: rawBody2, headers: signedHeaders(rawBody2),
  });
  assert.equal(afterExpiry.status, 200, JSON.stringify(afterExpiry.data));
  assert.equal(afterExpiry.data.status, 'processed');
  assert.equal(afterExpiry.data.reclaimed, true);
  assert.equal(db.sqlite.prepare(
    'SELECT balance FROM point_wallets WHERE captain_id=?',
  ).get(captain.data.user.id).balance, 2);
});

test('migration and runtime wiring carry the webhook claim columns', () => {
  const migration = fs.readFileSync(
    path.join(root, 'worker/migrations/0029_payment_webhook_claim.sql'), 'utf8');
  for (const column of ['claim_token', 'claim_expires_at', 'attempts', 'last_error']) {
    assert.match(migration, new RegExp(`ADD COLUMN ${column}\\b`));
  }
  for (const rel of ['src/server.js', 'worker/src/index.js', 'worker/schema.sql', 'db/schema.sql']) {
    const text = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.match(text, /claim_token/, rel);
    assert.match(text, /claim_expires_at/, rel);
  }
});
