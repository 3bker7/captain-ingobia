'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const providers = require('../src/providers');
const { createApp } = require('../src/server');

const root = path.join(__dirname, '..');

async function withServer(options, fn) {
  const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true, ...options });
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

async function register(req, suffix, role = 'captain') {
  const result = await req('/api/auth/register', {
    method: 'POST',
    body: {
      role, name: `مستخدم ${suffix}`, phone: `0100000${suffix}`,
      email: `user${suffix}@example.com`, password: 'password123', gender: 'male',
      vehicleType: 'taxi', vehiclePlate: 'أ ب ج 123',
    },
  });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result.data;
}

test('provider status never claims configured/sent from partial env', async () => {
  const empty = providers.providerStatus({});
  assert.equal(empty.payment.configured, false);
  assert.equal(empty.payment.mode, 'manual_admin_fallback');
  assert.equal(empty.phoneVerification.configured, false);
  assert.equal(empty.push.configured, false);
  assert.equal(empty.push.mode, 'in_app_notifications_only');

  const partial = providers.providerStatus({
    PAYMENT_PROVIDER: 'example', PAYMENT_API_KEY: 'x',
    FIREBASE_PROJECT_ID: 'captain-ingobia', FCM_SERVER_KEY: 'legacy-only',
  });
  assert.equal(partial.payment.configured, false, 'webhook secret is required');
  assert.equal(partial.push.configured, false, 'project id / legacy key is not FCM v1 auth');

  const adapters = providers.createProviderAdapters({});
  await assert.rejects(() => adapters.payment.createCheckout({}), /not configured/);
  await assert.rejects(() => adapters.phoneVerification.sendCode({}), /not configured/);
  await assert.rejects(() => adapters.push.send({}), /not configured/);

  assert.equal(providers.normalizeEgyptPhone('01012345678'), '+201012345678');
  assert.equal(providers.normalizeEgyptPhone('00201112345678'), '+201112345678');
  assert.equal(providers.normalizeEgyptPhone('01312345678'), null);

  const message = providers.buildFcmHttpV1Message({
    token: 'token', title: 'عنوان', body: 'نص', notificationId: 'ntf_1', orderId: 'ord_1',
  });
  assert.deepEqual(message.message.data, { type: 'update', category: 'account' });
  assert.equal(message.message.android.notification.visibility, 'PRIVATE');
  assert.equal(message.message.android.notification.channel_id, 'ingobia_account');
  assert.equal(message.message.android.priority, 'normal');
});

test('Node pending purchase/phone/push states and admin fallback are honest', async () => {
  await withServer({}, async (req, server) => {
    const config = await req('/api/config');
    assert.equal(config.data.providers, undefined, 'C-11: provider detail is staff-only');
    assert.equal(config.data.paymentProviderConfigured, undefined);

    const captain = await register(req, '1001');
    const purchase = await req('/api/captain/points/purchase', {
      method: 'POST', token: captain.token, body: { points: 2 },
      headers: { 'Idempotency-Key': 'purchase-test-1' },
    });
    assert.equal(purchase.status, 201, JSON.stringify(purchase.data));
    assert.equal(purchase.data.purchase.status, 'pending');
    assert.equal(purchase.data.purchase.checkout.status, 'pending_manual_review');
    assert.equal(purchase.data.purchase.checkout.checkoutUrl, null);

    const duplicate = await req('/api/captain/points/purchase', {
      method: 'POST', token: captain.token, body: { points: 2 },
      headers: { 'Idempotency-Key': 'purchase-test-1' },
    });
    assert.equal(duplicate.status, 200);
    assert.equal(duplicate.data.duplicatePrevented, true);
    assert.equal(duplicate.data.purchase.id, purchase.data.purchase.id);
    assert.equal(server.db.prepare('SELECT COUNT(*) c FROM point_purchases').get().c, 1);

    const phoneStart = await req('/api/me/phone/verification/start', {
      method: 'POST', token: captain.token, body: { phone: '01000001001' },
    });
    assert.equal(phoneStart.status, 202, JSON.stringify(phoneStart.data));
    assert.equal(phoneStart.data.challenge.status, 'pending_provider');
    const verify = await req('/api/me/phone/verification/verify', {
      method: 'POST', token: captain.token,
      body: { challengeId: phoneStart.data.challenge.id, code: '123456' },
    });
    assert.equal(verify.status, 409);
    assert.equal(verify.data.code, 'verification_not_sent');

    const device = await req('/api/me/push-devices', {
      method: 'POST', token: captain.token,
      body: { token: 'fcm-token-abcdefghijklmnopqrstuvwxyz', platform: 'android' },
    });
    assert.equal(device.status, 201, JSON.stringify(device.data));
    assert.equal(device.data.device.token, undefined);
    assert.equal(device.data.push.configured, false);

    const admin = await req('/api/auth/login', {
      method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' },
    });
    assert.equal(admin.status, 200, JSON.stringify(admin.data));
    const phoneConfirm = await req(`/api/admin/users/${captain.user.id}/phone-verification/confirm`, {
      method: 'POST', token: admin.data.token, body: { note: 'تم التحقق يدويًا من الرقم' },
    });
    assert.equal(phoneConfirm.status, 200, JSON.stringify(phoneConfirm.data));
    assert.equal(phoneConfirm.data.user.phoneVerified, true);

    const delivery = server.db.prepare(
      'SELECT status FROM notification_deliveries WHERE user_id=? ORDER BY created_at DESC LIMIT 1',
    ).get(captain.user.id);
    assert.equal(delivery.status, 'skipped_provider_not_configured');

    const confirm = await req(`/api/admin/point-purchases/${purchase.data.purchase.id}/confirm`, {
      method: 'POST', token: admin.data.token, body: { note: 'مراجعة يدوية', transferReference: 'TRX-PROVIDER-1' },
    });
    assert.equal(confirm.status, 200, JSON.stringify(confirm.data));
    const confirmAgain = await req(`/api/admin/point-purchases/${purchase.data.purchase.id}/confirm`, {
      method: 'POST', token: admin.data.token, body: { note: 'تكرار', transferReference: 'TRX-PROVIDER-1' },
    });
    assert.equal(confirmAgain.status, 200);
    const points = await req('/api/captain/points', { token: captain.token });
    assert.equal(points.data.points.paidBalance, 2, 'admin confirm must not double-credit');
  });
});

test('Node signed payment webhook confirms once and rejects mismatch/bad signature', async () => {
  const env = {
    PAYMENT_PROVIDER: 'examplepay', PAYMENT_API_KEY: 'test-key',
    PAYMENT_WEBHOOK_SECRET: 'test-webhook-secret',
  };
  await withServer({ env }, async (req, server) => {
    const captain = await register(req, '1002');
    const purchase = await req('/api/captain/points/purchase', {
      method: 'POST', token: captain.token, body: { points: 1 },
      headers: { 'Idempotency-Key': 'webhook-purchase-1' },
    });
    assert.equal(purchase.data.purchase.checkout.status, 'pending_manual_review', 'credentials without a checkout adapter must not claim pending_provider');
    server.db.prepare("UPDATE point_purchases SET provider='examplepay', provider_checkout_id=? WHERE id=?").run('chk_1', purchase.data.purchase.id);

    const sendWebhook = async (payload) => {
      const rawBody = JSON.stringify(payload);
      const timestamp = Math.floor(Date.now() / 1000);
      return req('/api/webhooks/payment/examplepay', {
        method: 'POST', rawBody,
        headers: {
          'X-Ingobia-Timestamp': String(timestamp),
          'X-Ingobia-Signature': `sha256=${providers.signWebhookPayload(rawBody, env.PAYMENT_WEBHOOK_SECRET, timestamp)}`,
        },
      });
    };

    const badRaw = JSON.stringify({ id: 'evt_bad', data: { purchaseId: purchase.data.purchase.id, amount: 5, currency: 'EGP', status: 'paid' } });
    const bad = await req('/api/webhooks/payment/examplepay', {
      method: 'POST', rawBody: badRaw,
      headers: { 'X-Ingobia-Timestamp': String(Math.floor(Date.now() / 1000)), 'X-Ingobia-Signature': 'sha256=' + '0'.repeat(64) },
    });
    assert.equal(bad.status, 401);
    assert.equal(bad.data.code, 'invalid_webhook_signature');

    const mismatch = await sendWebhook({
      id: 'evt_mismatch', type: 'payment.updated',
      data: { purchaseId: purchase.data.purchase.id, amount: 999, currency: 'EGP', status: 'paid' },
    });
    assert.equal(mismatch.status, 200, JSON.stringify(mismatch.data));
    assert.equal(mismatch.data.status, 'rejected_mismatch');
    assert.equal(server.db.prepare('SELECT status FROM point_purchases WHERE id=?').get(purchase.data.purchase.id).status, 'pending');

    const paid = {
      id: 'evt_paid_1', type: 'payment.updated',
      data: { purchaseId: purchase.data.purchase.id, providerCheckoutId: 'chk_1', amount: 5, currency: 'EGP', status: 'paid' },
    };
    const first = await sendWebhook(paid);
    assert.equal(first.status, 200, JSON.stringify(first.data));
    assert.equal(first.data.status, 'processed');
    const second = await sendWebhook(paid);
    assert.equal(second.status, 200);
    assert.equal(second.data.duplicate, true);

    const points = await req('/api/captain/points', { token: captain.token });
    assert.equal(points.data.points.paidBalance, 1, 'duplicate webhook must not double-credit');
    assert.equal(server.db.prepare("SELECT COUNT(*) c FROM provider_events WHERE provider='examplepay'").get().c, 2);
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

test('Worker provider parity: pending states, push registry, signed webhook idempotency', async () => {
  const worker = await import('../worker/src/index.js');
  const db = createFakeD1();
  const env = {
    DB: db, ADMIN_EMAIL: 'owner@example.com', ADMIN_PASSWORD: 'a-strong-admin-password',
    PAYMENT_PROVIDER: 'examplepay', PAYMENT_API_KEY: 'test-key',
    PAYMENT_WEBHOOK_SECRET: 'test-webhook-secret',
  };
  const call = async (pathname, { method = 'GET', token, body, rawBody, headers = {} } = {}) => {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      body: rawBody !== undefined ? rawBody : body ? JSON.stringify(body) : undefined,
    }), env);
    return { status: response.status, data: await response.json().catch(() => ({})) };
  };

  const config = await call('/api/config');
  assert.equal(config.data.providers, undefined, 'C-11: provider detail is staff-only');

  const captain = await call('/api/auth/register', {
    method: 'POST',
    body: {
      role: 'captain', name: 'كابتن اختبار', phone: '01000001003',
      email: 'worker-provider@example.com', password: 'password123', gender: 'male',
      vehicleType: 'taxi', vehiclePlate: 'أ ب ج 123',
    },
  });
  assert.equal(captain.status, 201, JSON.stringify(captain.data));

  const purchase = await call('/api/captain/points/purchase', {
    method: 'POST', token: captain.data.token, body: { points: 1 },
    headers: { 'Idempotency-Key': 'worker-purchase-1' },
  });
  assert.equal(purchase.status, 201, JSON.stringify(purchase.data));
  assert.equal(purchase.data.purchase.checkout.status, 'pending_manual_review', 'credentials without a checkout adapter must not claim pending_provider');
  const duplicatePurchase = await call('/api/captain/points/purchase', {
    method: 'POST', token: captain.data.token, body: { points: 1 },
    headers: { 'Idempotency-Key': 'worker-purchase-1' },
  });
  assert.equal(duplicatePurchase.data.duplicatePrevented, true);
  db.sqlite.prepare("UPDATE point_purchases SET provider='examplepay', provider_checkout_id=? WHERE id=?").run('chk_worker_1', purchase.data.purchase.id);

  const phone = await call('/api/me/phone/verification/start', {
    method: 'POST', token: captain.data.token, body: { phone: '01000001003' },
  });
  assert.equal(phone.status, 202, JSON.stringify(phone.data));
  assert.equal(phone.data.challenge.status, 'pending_provider');

  const device = await call('/api/me/push-devices', {
    method: 'POST', token: captain.data.token,
    body: { token: 'worker-fcm-token-abcdefghijklmnopqrstuvwxyz', platform: 'android' },
  });
  assert.equal(device.status, 201, JSON.stringify(device.data));
  assert.equal(device.data.device.token, undefined);

  const payload = {
    id: 'evt_worker_paid', type: 'payment.updated',
    data: { purchaseId: purchase.data.purchase.id, providerCheckoutId: 'chk_worker_1', amount: 5, currency: 'EGP', status: 'paid' },
  };
  const rawBody = JSON.stringify(payload);
  const timestamp = Math.floor(Date.now() / 1000);
  const headers = {
    'X-Ingobia-Timestamp': String(timestamp),
    'X-Ingobia-Signature': `sha256=${providers.signWebhookPayload(rawBody, env.PAYMENT_WEBHOOK_SECRET, timestamp)}`,
  };
  const first = await call('/api/webhooks/payment/examplepay', { method: 'POST', rawBody, headers });
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.equal(first.data.status, 'processed');
  const second = await call('/api/webhooks/payment/examplepay', { method: 'POST', rawBody, headers });
  assert.equal(second.data.duplicate, true);
  assert.equal(db.sqlite.prepare('SELECT balance FROM point_wallets WHERE captain_id=?').get(captain.data.user.id).balance, 1);
  const delivery = db.sqlite.prepare('SELECT status FROM notification_deliveries WHERE user_id=? LIMIT 1').get(captain.data.user.id);
  assert.equal(delivery.status, 'skipped_provider_not_configured');
});


test('FCM HTTP v1 sender signs OAuth JWT and Worker outbox marks sent/invalid honestly', async () => {
  const crypto = require('node:crypto');
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const env = {
    FCM_PROJECT_ID: 'captain-ingobia',
    FCM_SERVICE_ACCOUNT_EMAIL: 'fcm-sender@captain-ingobia.iam.gserviceaccount.com',
    FCM_SERVICE_ACCOUNT_PRIVATE_KEY: privatePem.replace(/\n/g, '\\n'),
  };
  assert.deepEqual(
    (({ configured, adapterImplemented, mode }) => ({ configured, adapterImplemented, mode }))(providers.providerStatus(env).push),
    { configured: true, adapterImplemented: true, mode: 'fcm_http_v1' },
  );

  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, options });
    if (String(url).includes('oauth2.googleapis.com')) {
      const assertion = new URLSearchParams(options.body).get('assertion');
      const [header, claims, signature] = assertion.split('.');
      assert.equal(JSON.parse(Buffer.from(header, 'base64url')).alg, 'RS256');
      const parsedClaims = JSON.parse(Buffer.from(claims, 'base64url'));
      assert.equal(parsedClaims.iss, env.FCM_SERVICE_ACCOUNT_EMAIL);
      assert.equal(parsedClaims.scope, 'https://www.googleapis.com/auth/firebase.messaging');
      assert.equal(parsedClaims.aud, 'https://oauth2.googleapis.com/token');
      assert.equal(crypto.verify('RSA-SHA256', Buffer.from(`${header}.${claims}`), publicKey,
        Buffer.from(signature, 'base64url')), true);
      return new Response(JSON.stringify({ access_token: 'test-access-token', expires_in: 3600 }),
        { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    const message = JSON.parse(options.body).message;
    assert.equal(options.headers.Authorization, 'Bearer test-access-token');
    assert.equal(message.android.notification.channel_id, 'ingobia_account');
    if (message.token.startsWith('invalid-')) {
      return new Response(JSON.stringify({ error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } }),
        { status: 404, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({ name: 'projects/captain-ingobia/messages/test-1' }),
      { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  const nodeAdapter = providers.createFcmPushAdapter(env, { fetchImpl });
  const sent = await nodeAdapter.send({ token: 'valid-token-abcdefghijklmnopqrstuvwxyz', title: 'طلب جديد', body: 'في عرض جديد' });
  assert.equal(sent.providerMessageId, 'projects/captain-ingobia/messages/test-1');
  await assert.rejects(
    () => nodeAdapter.send({ token: 'invalid-token-abcdefghijklmnopqrstuvwxyz', title: 'x', body: 'y' }),
    (error) => error.code === 'UNREGISTERED' && error.invalidToken === true,
  );
  assert.equal(calls.filter((call) => String(call.url).includes('oauth2.googleapis.com')).length, 1,
    'OAuth access token is cached');

  const worker = await import('../worker/src/index.js');
  const db = createFakeD1();
  const workerEnv = { DB: db, ...env, ADMIN_EMAIL: 'owner@example.com', ADMIN_PASSWORD: 'a-strong-admin-password' };
  const registerResponse = await worker.default.fetch(new Request('https://api.example.test/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role: 'customer', name: 'عميل إشعارات', phone: '01000001009',
      email: 'push@example.com', password: 'password123', gender: 'male' }),
  }), workerEnv);
  const registered = await registerResponse.json();
  assert.equal(registerResponse.status, 201, JSON.stringify(registered));
  const now = new Date().toISOString();
  db.sqlite.prepare(`INSERT INTO push_devices
    (id,user_id,provider,platform,token,token_hash,status,last_seen_at,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?)`).run('dev_valid', registered.user.id, 'fcm', 'android',
    'valid-token-abcdefghijklmnopqrstuvwxyz', 'hash-valid', 'active', now, now, now);
  db.sqlite.prepare(`INSERT INTO push_devices
    (id,user_id,provider,platform,token,token_hash,status,last_seen_at,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?)`).run('dev_invalid', registered.user.id, 'fcm', 'android',
    'invalid-token-abcdefghijklmnopqrstuvwxyz', 'hash-invalid', 'active', now, now, now);
  db.sqlite.prepare('INSERT INTO notifications(id,user_id,title,body,order_id,is_read,created_at) VALUES(?,?,?,?,NULL,0,?)')
    .run('ntf_push', registered.user.id, 'تحديث طلب', 'وصل عرض جديد', now);
  for (const [id, deviceId] of [['dlv_valid', 'dev_valid'], ['dlv_invalid', 'dev_invalid']]) {
    db.sqlite.prepare(`INSERT INTO notification_deliveries
      (id,notification_id,user_id,device_id,channel,status,attempts,created_at,updated_at)
      VALUES(?,?,?,?, 'fcm','pending_provider',0,?,?)`).run(id, 'ntf_push', registered.user.id, deviceId, now, now);
  }
  const processed = await worker.processNotificationDeliveries(workerEnv, { fetchImpl });
  assert.deepEqual(processed, { configured: true, claimed: 2, sent: 1, failed: 0, invalidToken: 1 });
  assert.equal(db.sqlite.prepare('SELECT status FROM notification_deliveries WHERE id=?').get('dlv_valid').status, 'sent');
  assert.equal(db.sqlite.prepare('SELECT status FROM notification_deliveries WHERE id=?').get('dlv_invalid').status, 'invalid_token');
  assert.equal(db.sqlite.prepare('SELECT id FROM push_devices WHERE id=?').get('dev_invalid'), undefined);
});
