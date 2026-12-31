'use strict';
// C-11/C-18 regression (docs/security-audit-2026-12-31/cyber-api.md):
// public rankings/readiness/config are rate-limited, cached and minimal;
// rate limits are sliding-window with IP+subject dimensions; failed
// webhook signatures charge a separate bucket; JWKS refresh is bounded
// (timeout/cooldown/negative-cache/stale-age); every upstream fetch
// (FCM/OAuth/JWKS/Nominatim/proxy) carries a timeout. Node + Worker.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { createApp, RATE_LIMITS } = require('../src/server');
const domain = require('../src/domain');
const providers = require('../src/providers');
const firebaseAuth = require('../src/firebase-auth');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const sha256 = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');
const PAYMENT_ENV = {
  PAYMENT_PROVIDER: 'examplepay', PAYMENT_API_KEY: 'test-key',
  PAYMENT_WEBHOOK_SECRET: 'test-webhook-secret-0123456789',
};

async function withNode(options, fn) {
  const server = createApp({ dbPath: ':memory:', ...options });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (p, { method = 'GET', token, body, rawBody, headers = {} } = {}) => {
    const res = await fetch(base + p, {
      method,
      headers: { 'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      body: rawBody !== undefined ? rawBody : body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, headers: res.headers, data: await res.json().catch(() => ({})) };
  };
  try { await fn(req, server); } finally { await new Promise((r) => server.close(r)); }
}

function fakeD1(counter = { rankingQueries: 0 }) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(read('worker/schema.sql'));
  const prepare = (sql) => {
    let params = [];
    const st = {
      bind(...v) { params = v.map((x) => x === undefined ? null : x); return st; },
      async first() { if (/per_counterparty/.test(sql)) counter.rankingQueries += 1; return sqlite.prepare(sql).get(...params) || null; },
      async all() { if (/per_counterparty/.test(sql)) counter.rankingQueries += 1; return { results: sqlite.prepare(sql).all(...params) }; },
      async run() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
      _runSync() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
    };
    return st;
  };
  return { sqlite, prepare, async batch(list) {
    sqlite.exec('BEGIN IMMEDIATE');
    try { const r = list.map((s) => s._runSync()); sqlite.exec('COMMIT'); return r; }
    catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  } };
}

async function workerRequest(db, pathname, { method = 'GET', body, rawBody, headers = {}, env = {} } = {}) {
  const worker = await import('../worker/src/index.js');
  const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
    method,
    headers: { Origin: 'https://ingobia.pages.dev', 'CF-Connecting-IP': '203.0.113.7',
      'Content-Type': 'application/json', ...headers },
    body: rawBody !== undefined ? rawBody : body ? JSON.stringify(body) : undefined,
  }), { DB: db, ENVIRONMENT: 'production',
    DELIVERY_CODE_SECRET: 'test-delivery-secret-0123456789abcdef', ...env });
  return { status: response.status, data: await response.json().catch(() => ({})) };
}

function seedCounter(db, bucket, dimension, count, windowMs, offsetWindows = 0) {
  const now = Date.now();
  const windowStart = Math.floor(now / windowMs) * windowMs + offsetWindows * windowMs;
  db.prepare(`INSERT INTO rate_limit_counters(bucket,key_hash,window_start,count,reset_at,updated_at)
    VALUES(?,?,?,?,?,?) ON CONFLICT(bucket,key_hash,window_start) DO UPDATE SET count=excluded.count`)
    .run(bucket, sha256(`${bucket}:${dimension}`), windowStart, count, windowStart + windowMs, now);
}

test('C-11/C-18 buckets exist with Node/Worker parity', async () => {
  const worker = await import('../worker/src/index.js');
  assert.deepEqual(worker.RATE_LIMITS, RATE_LIMITS);
  for (const bucket of ['public-rankings', 'public-config', 'public-health', 'webhook-invalid']) {
    assert.ok(RATE_LIMITS[bucket].limit > 0, bucket);
  }
});

test('C-11 Node: public health/readiness/config minimal, staff detail retained', async () => {
  await withNode({ allowDevAdminBootstrap: true, env: PAYMENT_ENV }, async (req) => {
    const health = await req('/api/health');
    assert.equal(health.status, 200);
    for (const key of ['schema', 'environment', 'build', 'databaseLatencyMs', 'deliveryCodeConfigured']) {
      assert.equal(health.data[key], undefined, `health leaks ${key}`);
    }
    const readiness = await req('/api/readiness');
    assert.equal(readiness.status, 200, JSON.stringify(readiness.data));
    for (const key of ['schema', 'environment', 'build', 'deliveryCodeConfigured']) {
      assert.equal(readiness.data[key], undefined, `readiness leaks ${key}`);
    }
    const config = await req('/api/config');
    assert.equal(config.status, 200);
    assert.ok(Array.isArray(config.data.feeTiers), 'client fee tiers stay public');
    for (const key of ['providers', 'mapsProvider', 'paymentProviderConfigured',
      'phoneVerificationConfigured', 'pushConfigured', 'deliveryCodeConfigured', 'build']) {
      assert.equal(config.data[key], undefined, `config leaks ${key}`);
    }
    const login = await req('/api/auth/login', { method: 'POST',
      body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } });
    assert.equal(login.status, 200, JSON.stringify(login.data));
    const token = login.data.token || login.data.sessionToken;
    assert.ok(token, 'admin token');
    const staffConfig = await req('/api/config', { token });
    assert.ok(staffConfig.data.providers, 'staff config keeps provider detail');
    const staffReadiness = await req('/api/readiness', { token });
    assert.equal(staffReadiness.data.schema, 'ok', 'staff readiness keeps schema detail');
  });
});

test('C-11 Worker: public health/readiness/config minimal', async () => {
  const db = fakeD1();
  const readiness = await workerRequest(db, '/api/readiness');
  assert.equal(readiness.status, 200, JSON.stringify(readiness.data));
  for (const key of ['schema', 'environment', 'build', 'databaseLatencyMs', 'deliveryCodeConfigured']) {
    assert.equal(readiness.data[key], undefined, `readiness leaks ${key}`);
  }
  const config = await workerRequest(db, '/api/config', { env: PAYMENT_ENV });
  assert.equal(config.status, 200, JSON.stringify(config.data));
  assert.ok(Array.isArray(config.data.feeTiers));
  for (const key of ['providers', 'mapsProvider', 'paymentProviderConfigured',
    'phoneVerificationConfigured', 'pushConfigured', 'deliveryCodeConfigured', 'build']) {
    assert.equal(config.data[key], undefined, `config leaks ${key}`);
  }
});

test('C-11 rankings DTO whitelist is unified and exact', () => {
  const captain = domain.publicCaptainRanking({ id: 'c1', name: 'كابتن', phone: '0100',
    email: 'x@y.z', passwordHash: 'h', stats: { completedOrders: 60, averageRating: 5, ratingsCount: 9, secret: 1 },
    trust: { score: 90, label: 'موثوق', ratingsCount: 9, adjustedRating: 4.9, badges: [{ key: 'k', label: 'l', extra: 1 }], internal: 2 },
    rankingScore: 90, rankingEligible: true, gps: { lat: 1 } });
  assert.deepEqual(Object.keys(captain).sort(),
    ['id', 'name', 'rankingEligible', 'rankingScore', 'stats', 'trust']);
  assert.deepEqual(Object.keys(captain.stats).sort(), ['averageRating', 'completedOrders', 'ratingsCount']);
  assert.deepEqual(Object.keys(captain.trust).sort(),
    ['adjustedRating', 'badges', 'label', 'ratingsCount', 'score']);
  const customer = domain.publicCustomerRanking({ id: 'u1', name: 'عميل', phone: '0100',
    stats: { completedOrders: 10, customerCompletedOrders: 10, averageRating: 5, ratingsCount: 3, secret: 1 },
    trust: { score: 80, label: 'جيد', ratingsCount: 3, adjustedRating: 4.5, badges: [] },
    activityRank: { level: 'gold', label: 'ذهبي', completedOrders: 10, internal: 1 }, rankingScore: 80 });
  assert.deepEqual(Object.keys(customer).sort(),
    ['activityRank', 'id', 'name', 'rankingScore', 'stats', 'trust']);
  assert.equal(JSON.stringify([captain, customer]).includes('0100'), false);
});

test('C-11 Node: rankings cached 60s and public endpoints rate-limited', async () => {
  await withNode({}, async (req, server) => {
    const first = await req('/api/rankings/captains');
    assert.equal(first.status, 200);
    server.db.exec('DROP TABLE orders');
    const second = await req('/api/rankings/captains');
    assert.equal(second.status, 200, 'second rankings hit served from cache, not DB');
    assert.deepEqual(second.data, first.data);
  });
  await withNode({}, async (req, server) => {
    seedCounter(server.db, 'public-config', 'network:127.0.0.1:anonymous',
      RATE_LIMITS['public-config'].limit, RATE_LIMITS['public-config'].windowMs);
    assert.equal((await req('/api/config')).status, 429, 'config capped');
    seedCounter(server.db, 'public-health', 'network:127.0.0.1:anonymous',
      RATE_LIMITS['public-health'].limit, RATE_LIMITS['public-health'].windowMs);
    assert.equal((await req('/api/readiness')).status, 429, 'readiness capped');
    seedCounter(server.db, 'public-rankings', 'network:127.0.0.1:anonymous',
      RATE_LIMITS['public-rankings'].limit, RATE_LIMITS['public-rankings'].windowMs);
    assert.equal((await req('/api/rankings/customers')).status, 429, 'rankings capped');
  });
});

test('C-11 Worker: rankings cached and public endpoints rate-limited', async () => {
  const counter = { rankingQueries: 0 };
  const db = fakeD1(counter);
  assert.equal((await workerRequest(db, '/api/rankings/captains')).status, 200);
  const afterFirst = counter.rankingQueries;
  assert.ok(afterFirst > 0, 'first hit queries DB');
  assert.equal((await workerRequest(db, '/api/rankings/captains')).status, 200);
  assert.equal(counter.rankingQueries, afterFirst, 'second hit served from cache');
  seedCounter(db.sqlite, 'public-config', 'network:203.0.113.7:anonymous',
    RATE_LIMITS['public-config'].limit, RATE_LIMITS['public-config'].windowMs);
  assert.equal((await workerRequest(db, '/api/config')).status, 429, 'config capped');
  seedCounter(db.sqlite, 'public-health', 'network:203.0.113.7:anonymous',
    RATE_LIMITS['public-health'].limit, RATE_LIMITS['public-health'].windowMs);
  assert.equal((await workerRequest(db, '/api/readiness')).status, 429, 'readiness capped');
});

test('C-18 sliding window: previous window still counts (no boundary double-spend)', async () => {
  await withNode({}, async (req, server) => {
    // Previous window alone far over the limit: a fixed window would reset
    // to zero and allow a full fresh burst; the weighted sliding window
    // must still refuse.
    seedCounter(server.db, 'public-config', 'network:127.0.0.1:anonymous',
      RATE_LIMITS['public-config'].limit * 1000, RATE_LIMITS['public-config'].windowMs, -1);
    assert.equal((await req('/api/config')).status, 429);
  });
  const db = fakeD1();
  seedCounter(db.sqlite, 'public-config', 'network:203.0.113.7:anonymous',
    RATE_LIMITS['public-config'].limit * 1000, RATE_LIMITS['public-config'].windowMs, -1);
  assert.equal((await workerRequest(db, '/api/config')).status, 429);
});

test('C-18 IP dimension caps one network across many subjects', async () => {
  await withNode({}, async (req, server) => {
    seedCounter(server.db, 'login-identity', 'ip:127.0.0.1',
      RATE_LIMITS['login-identity'].limit * 10, RATE_LIMITS['login-identity'].windowMs);
    const attempt = await req('/api/auth/login', { method: 'POST',
      body: { identifier: 'fresh-identity@example.com', password: 'password123' } });
    assert.equal(attempt.status, 429, 'fresh subject still capped by IP dimension');
  });
  const db = fakeD1();
  seedCounter(db.sqlite, 'login-identity', 'ip:203.0.113.7',
    RATE_LIMITS['login-identity'].limit * 10, RATE_LIMITS['login-identity'].windowMs);
  const attempt = await workerRequest(db, '/api/auth/login', { method: 'POST',
    body: { identifier: 'fresh-identity@example.com', password: 'password123' } });
  assert.equal(attempt.status, 429, 'worker fresh subject capped by IP dimension');
});

async function webhookScenario(req, counterOf) {
  const rawBody = JSON.stringify({ id: 'evt-c18', type: 'payment.updated',
    data: { purchaseId: 'missing', amount: 5, currency: 'EGP', status: 'paid' } });
  for (let i = 0; i < 5; i += 1) {
    const bad = await req('/api/webhooks/payment/examplepay', { method: 'POST', rawBody,
      headers: { 'X-Ingobia-Timestamp': String(Math.floor(Date.now() / 1000)),
        'X-Ingobia-Signature': 'sha256=deadbeef' } });
    assert.equal(bad.status, 401, `forged ${i}`);
  }
  assert.equal(counterOf('webhook'), 0, 'forged events never touch legitimate quota');
  assert.equal(counterOf('webhook-invalid'), 5, 'forged events charge the invalid bucket');
  const timestamp = Math.floor(Date.now() / 1000);
  const good = await req('/api/webhooks/payment/examplepay', { method: 'POST', rawBody,
    headers: { 'X-Ingobia-Timestamp': String(timestamp),
      'X-Ingobia-Signature': `sha256=${providers.signWebhookPayload(rawBody, PAYMENT_ENV.PAYMENT_WEBHOOK_SECRET, timestamp)}` } });
  assert.notEqual(good.status, 401, JSON.stringify(good.data));
  assert.notEqual(good.status, 429, 'legitimate event still passes after forged flood');
  assert.equal(counterOf('webhook'), 1, 'verified event charges the webhook bucket');
}

test('C-18 Node: forged webhooks charge separate bucket, legitimate quota intact', async () => {
  await withNode({ env: PAYMENT_ENV }, async (req, server) => {
    await webhookScenario(req, (bucket) => Number(server.db.prepare(
      `SELECT COALESCE(MAX(count),0) c FROM rate_limit_counters
       WHERE bucket=? AND key_hash=?`).get(bucket, sha256(`${bucket}:subject:examplepay`)).c));
  });
});

test('C-18 Worker: forged webhooks charge separate bucket, legitimate quota intact', async () => {
  const db = fakeD1();
  await webhookScenario(
    (p, opts) => workerRequest(db, p, { ...opts, env: PAYMENT_ENV }),
    (bucket) => Number(db.sqlite.prepare(
      `SELECT COALESCE(MAX(count),0) c FROM rate_limit_counters
       WHERE bucket=? AND key_hash=?`).get(bucket, sha256(`${bucket}:subject:examplepay`)).c));
});

test('C-18 webhook-invalid exhaustion blocks forged flood with 429', async () => {
  await withNode({ env: PAYMENT_ENV }, async (req, server) => {
    seedCounter(server.db, 'webhook-invalid', 'subject:examplepay',
      RATE_LIMITS['webhook-invalid'].limit, RATE_LIMITS['webhook-invalid'].windowMs);
    const bad = await req('/api/webhooks/payment/examplepay', { method: 'POST',
      rawBody: '{"id":"evt-x"}',
      headers: { 'X-Ingobia-Timestamp': String(Math.floor(Date.now() / 1000)),
        'X-Ingobia-Signature': 'sha256=deadbeef' } });
    assert.equal(bad.status, 429);
  });
});

// --- JWKS bounds -----------------------------------------------------------
const { privateKey: jwksPrivate, publicKey: jwksPublic } =
  crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const goodJwk = { ...jwksPublic.export({ format: 'jwk' }), kid: 'good-kid', kty: 'RSA', alg: 'RS256', use: 'sig' };
function googleToken(kid, nowMs) {
  const nowSeconds = Math.floor(nowMs / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid, typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({
    aud: 'captain-ingobia', iss: 'https://securetoken.google.com/captain-ingobia',
    sub: 'subject-1', exp: nowSeconds + 3600, iat: nowSeconds, auth_time: nowSeconds,
    email: 'user@example.com', email_verified: true,
    firebase: { sign_in_provider: 'google.com' },
  })).toString('base64url');
  const signature = crypto.sign('RSA-SHA256', Buffer.from(`${header}.${payload}`), jwksPrivate)
    .toString('base64url');
  return `${header}.${payload}.${signature}`;
}
function jwksFetch(counter, { fail = false } = {}) {
  return async (url, options = {}) => {
    counter.calls += 1;
    counter.signals.push(Boolean(options.signal));
    if (fail) throw new Error('network down');
    return new Response(JSON.stringify({ keys: [goodJwk] }),
      { status: 200, headers: { 'Cache-Control': 'public, max-age=3600' } });
  };
}

async function jwksScenario(verify, reset) {
  const T = 1_800_000_000_000;
  reset();
  const counter = { calls: 0, signals: [] };
  const identity = await verify(googleToken('good-kid', T),
    { fetchImpl: jwksFetch(counter), nowMs: T });
  assert.equal(identity.email, 'user@example.com');
  assert.equal(counter.calls, 1);
  assert.ok(counter.signals.every(Boolean), 'JWKS fetch carries a timeout signal');
  // 50 random kids at the same instant: at most one forced refresh total.
  for (let i = 0; i < 50; i += 1) {
    await assert.rejects(
      () => verify(googleToken(`random-${i}`, T), { fetchImpl: jwksFetch(counter), nowMs: T }),
      (error) => error.status === 401);
  }
  assert.equal(counter.calls, 2, 'random-kid flood bounded by cooldown + negative cache');
  // Stale bridge: expired cache + upstream down still verifies within bound.
  const stale = await verify(googleToken('good-kid', T + 2 * 3600 * 1000),
    { fetchImpl: jwksFetch(counter, { fail: true }), nowMs: T + 2 * 3600 * 1000 });
  assert.equal(stale.email, 'user@example.com', 'stale keys bridge a transient outage');
  // Beyond the stale-age bound the same outage fails closed with 503.
  await assert.rejects(
    () => verify(googleToken('good-kid', T + 25 * 3600 * 1000),
      { fetchImpl: jwksFetch(counter, { fail: true }), nowMs: T + 25 * 3600 * 1000 }),
    (error) => error.status === 503 && error.code === 'google_backend_unavailable');
  reset();
}

test('C-18 Node JWKS: timeout signal, cooldown, negative cache, stale bound', async () => {
  await jwksScenario(firebaseAuth.verifyFirebaseGoogleIdToken, firebaseAuth.resetJwksCacheForTests);
});

test('C-18 Worker JWKS: timeout signal, cooldown, negative cache, stale bound', async () => {
  const worker = await import('../worker/src/index.js');
  await jwksScenario(worker.verifyFirebaseGoogleIdToken, worker.resetJwksCacheForTests);
});

// --- Upstream timeouts ------------------------------------------------------
function fcmEnv() {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    FCM_PROJECT_ID: 'captain-ingobia',
    FCM_SERVICE_ACCOUNT_EMAIL: 'fcm@captain-ingobia.iam.gserviceaccount.com',
    FCM_SERVICE_ACCOUNT_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' })
      .replace(/\n/g, '\\n'),
  };
}

test('C-18 FCM/OAuth calls carry timeout signals (Node + Worker)', async () => {
  const worker = await import('../worker/src/index.js');
  for (const create of [providers.createFcmPushAdapter, worker.createFcmPushAdapter]) {
    const calls = [];
    const fetchImpl = async (url, options = {}) => {
      calls.push({ url: String(url), signal: Boolean(options.signal) });
      if (String(url).includes('oauth2.googleapis.com')) {
        return new Response(JSON.stringify({ access_token: 'tok', expires_in: 3600 }), { status: 200 });
      }
      return new Response(JSON.stringify({ name: 'projects/captain-ingobia/messages/1' }), { status: 200 });
    };
    const adapter = create(fcmEnv(), { fetchImpl });
    const sent = await adapter.send({ token: 'valid-token-abcdefghijklmnopqrstuvwxyz', title: 't', body: 'b' });
    assert.equal(sent.status, 'sent');
    assert.equal(calls.length, 2);
    assert.ok(calls.every((c) => c.signal), `timeout signal on ${calls.map((c) => c.url)}`);
  }
});

test('C-18 hanging FCM upstream aborts instead of stalling (Node + Worker)', async () => {
  const worker = await import('../worker/src/index.js');
  for (const create of [providers.createFcmPushAdapter, worker.createFcmPushAdapter]) {
    const hanging = (url, options = {}) => new Promise((resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(new Error('aborted')));
    });
    const adapter = create(fcmEnv(), { fetchImpl: hanging, timeoutMs: 1000 });
    const started = Date.now();
    await assert.rejects(
      () => adapter.send({ token: 'valid-token-abcdefghijklmnopqrstuvwxyz', title: 't', body: 'b' }),
      (error) => error.code === 'UNAVAILABLE');
    assert.ok(Date.now() - started < 5000, 'aborted promptly');
  }
});

test('C-18 every upstream fetch site is time-bounded (source audit)', () => {
  const sites = [
    ['src/firebase-auth.js', /AbortSignal\.timeout\(JWKS_FETCH_TIMEOUT_MS\)/],
    ['src/providers.js', /AbortSignal\.timeout\(upstreamTimeoutMs\)/],
    ['src/server.js', /nominatim\.openstreetmap\.org\/search[\s\S]{0,300}AbortSignal\.timeout\(6000\)/],
    ['src/server.js', /nominatim\.openstreetmap\.org\/reverse[\s\S]{0,300}AbortSignal\.timeout\(6000\)/],
    ['worker/src/index.js', /AbortSignal\.timeout\(JWKS_FETCH_TIMEOUT_MS\)/],
    ['worker/src/index.js', /AbortSignal\.timeout\(upstreamTimeoutMs\)/],
    ['worker/src/index.js', /nominatim\.openstreetmap\.org\/search[\s\S]{0,300}AbortSignal\.timeout\(6000\)/],
    ['worker/src/index.js', /nominatim\.openstreetmap\.org\/reverse[\s\S]{0,300}AbortSignal\.timeout\(6000\)/],
    ['functions/api/[[path]].js', /AbortSignal\.timeout\(30000\)/],
    ['functions/__/auth/[[path]].js', /AbortSignal\.timeout\(30000\)/],
  ];
  for (const [file, pattern] of sites) assert.match(read(file), pattern, file);
});
