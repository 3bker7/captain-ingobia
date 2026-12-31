'use strict';

/*
 * Chaos / failure injection (local only, no production, no network):
 * hanging upstreams, malformed partial responses, a database that fills
 * or fails mid-transaction, clock skew, and a notification sender that
 * always fails. Invariants: every external call is time-bounded, retries
 * are bounded, a failed notification never rolls back the business row,
 * a half-write is zero writes, and a full database is a clear retryable
 * 503 — never silent deletion of old/accounting rows to free space.
 * See docs/security-audit-2026-12-31/chaos.md.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const providers = require('../src/providers');
const firebaseAuth = require('../src/firebase-auth');
const { createApp } = require('../src/server');

const root = path.join(__dirname, '..');
const schema = fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8');
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'chaos-key', alg: 'RS256', use: 'sig' };

function fakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(schema);
  const prepare = (sql) => {
    let params = [];
    const st = {
      bind(...v) { params = v.map((x) => (x === undefined ? null : x)); return st; },
      async first() { return sqlite.prepare(sql).get(...params) || null; },
      async all() { return { results: sqlite.prepare(sql).all(...params) }; },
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

// A fetch that never answers on its own; only the caller's abort signal
// can free it, exactly like a hung upstream behind real fetch.
function hangingFetch(seen) {
  return (url, init = {}) => new Promise((resolve, reject) => {
    seen.push({ url: String(url), signal: init.signal || null });
    if (!init.signal) return; // would hang forever: the bug this guards
    init.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
  });
}

async function withNodeServer(options, fn) {
  const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true, ...options });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const realFetch = globalThis.fetch;
  const req = async (p, { method = 'GET', token, body } = {}) => {
    const res = await realFetch(base + p, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, headers: res.headers, data: await res.json().catch(() => ({})) };
  };
  try { await fn(req, server); }
  finally { globalThis.fetch = realFetch; await new Promise((r) => server.close(r)); }
}

const registerBody = (n) => ({
  role: 'customer', name: `عميل فوضى ${n}`, phone: `0100000400${n}`,
  email: `chaos${n}@example.com`, password: 'password123', gender: 'male',
});

test('chaos: hanging FCM OAuth/send is time-bounded and retryable (Node + Worker)', async () => {
  const env = {
    FCM_PROJECT_ID: 'chaos', FCM_SERVICE_ACCOUNT_EMAIL: 'a@b.c',
    FCM_SERVICE_ACCOUNT_PRIVATE_KEY: privatePem,
  };
  const worker = await import('../worker/src/index.js');
  for (const make of [
    () => providers.createFcmPushAdapter(env, { fetchImpl: hangingFetch([]), timeoutMs: 1000 }),
    () => worker.createFcmPushAdapter(env, { fetchImpl: hangingFetch([]), timeoutMs: 1000 }),
  ]) {
    const started = Date.now();
    await assert.rejects(() => make().send({ token: 'device-token-abcdefghijklmnopqrstuvwxyz' }),
      (error) => error.code === 'UNAVAILABLE' && error.retryable === true);
    assert.ok(Date.now() - started < 4000, 'hanging upstream freed by timeout, not by luck');
  }
});

test('chaos: hanging Google JWKS is a bounded 503, never a hung sign-in', async () => {
  const now = Math.floor(Date.now() / 1000);
  const encode = (v) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const unsigned = `${encode({ alg: 'RS256', kid: 'chaos-key', typ: 'JWT' })}.${encode({
    iss: 'https://securetoken.google.com/captain-ingobia', aud: 'captain-ingobia',
    sub: 'chaos-subject', email: 'chaos@example.com', email_verified: true,
    iat: now - 10, auth_time: now - 10, exp: now + 3600,
    firebase: { sign_in_provider: 'google.com' },
  })}`;
  const token = `${unsigned}.${crypto.sign('RSA-SHA256', Buffer.from(unsigned), privateKey).toString('base64url')}`;
  const seen = [];
  firebaseAuth.resetJwksCacheForTests();
  // Stub proves the abort signal is wired, then simulates the abort firing
  // (the real 5s bound is the constant, asserted below).
  const abortingFetch = async (url, init = {}) => {
    seen.push(init.signal || null);
    throw new Error('aborted');
  };
  await assert.rejects(
    () => firebaseAuth.verifyFirebaseGoogleIdToken(token, { fetchImpl: abortingFetch }),
    (error) => error.status === 503 && error.code === 'google_backend_unavailable');
  assert.ok(seen[0] instanceof AbortSignal, 'JWKS fetch carries a timeout signal');
  assert.ok(firebaseAuth.JWKS_FETCH_TIMEOUT_MS > 0 && firebaseAuth.JWKS_FETCH_TIMEOUT_MS <= 10000);
  firebaseAuth.resetJwksCacheForTests();
});

test('chaos: clock skew beyond leeway rejects Google tokens; inside leeway passes', async () => {
  const now = Math.floor(Date.now() / 1000);
  const encode = (v) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const make = (overrides) => {
    const unsigned = `${encode({ alg: 'RS256', kid: 'chaos-key', typ: 'JWT' })}.${encode({
      iss: 'https://securetoken.google.com/captain-ingobia', aud: 'captain-ingobia',
      sub: 'chaos-subject', email: 'chaos@example.com', email_verified: true,
      iat: now - 10, auth_time: now - 10, exp: now + 3600,
      firebase: { sign_in_provider: 'google.com' }, ...overrides,
    })}`;
    return `${unsigned}.${crypto.sign('RSA-SHA256', Buffer.from(unsigned), privateKey).toString('base64url')}`;
  };
  const ok = await firebaseAuth.verifyFirebaseGoogleIdToken(make({ iat: now + 30, auth_time: now + 30 }), { jwks: [jwk] });
  assert.equal(ok.subject, 'chaos-subject');
  await assert.rejects(
    () => firebaseAuth.verifyFirebaseGoogleIdToken(make({ iat: now + 3600, auth_time: now + 3600 }), { jwks: [jwk] }),
    (error) => error.status === 401);
  await assert.rejects(
    () => firebaseAuth.verifyFirebaseGoogleIdToken(make({ exp: now - 3600 }), { jwks: [jwk] }),
    (error) => error.status === 401);
});

test('chaos: Nominatim malformed/partial/wrong-coordinate replies fall back to manual (Node)', async () => {
  await withNodeServer({}, async (req, server) => {
    const user = await req('/api/auth/register', { method: 'POST', body: registerBody(1) });
    assert.equal(user.status, 201, JSON.stringify(user.data));
    const realFetch = globalThis.fetch;
    const scenarios = [
      // Not JSON at all.
      async () => ({ ok: true, status: 200, json: async () => { throw new Error('bad json'); } }),
      // JSON, but not the documented array shape.
      async () => ({ ok: true, status: 200, json: async () => ({ error: 'partial' }) }),
      // One valid place, one impossible coordinate, one null row.
      async () => ({ ok: true, status: 200, json: async () => ([
        { display_name: 'الزقازيق، الشرقية', lat: '30.5877', lon: '31.5020' },
        { display_name: 'مكان مستحيل', lat: '999', lon: '999' },
        null,
      ]) }),
    ];
    for (const [index, stub] of scenarios.entries()) {
      server.db.prepare("DELETE FROM system_settings WHERE key='nominatim:gate'").run();
      globalThis.fetch = async (url, init) => (String(url).includes('nominatim') ? stub(url, init) : realFetch(url, init));
      const result = await req(`/api/places/search?q=${encodeURIComponent(`مكان ${index}`)}`, { token: user.data.token });
      assert.equal(result.status, 200, `scenario ${index}: ${JSON.stringify(result.data)}`);
      if (index < 2) {
        assert.deepEqual(result.data.places, []);
        assert.equal(result.data.fallback, 'manual');
      } else {
        assert.equal(result.data.places.length, 1, 'impossible coordinate dropped, valid kept');
        assert.equal(result.data.places[0].lat, 30.5877);
      }
    }
    // Reverse with a non-string display_name must not poison the cache.
    server.db.prepare("DELETE FROM system_settings WHERE key='nominatim:gate'").run();
    globalThis.fetch = async (url, init) => (String(url).includes('nominatim')
      ? { ok: true, status: 200, json: async () => ({ display_name: { nested: true } }) }
      : realFetch(url, init));
    const reverse = await req('/api/places/reverse?lat=30.5877&lng=31.5020', { token: user.data.token });
    assert.equal(reverse.status, 200);
    assert.equal(reverse.data.address, null);
    assert.equal(reverse.data.fallback, 'manual');
    globalThis.fetch = realFetch;
  });
});

test('chaos: Nominatim malformed reply falls back to manual (Worker)', async () => {
  const worker = await import('../worker/src/index.js');
  const db = fakeD1();
  const env = { DB: db, ADMIN_EMAIL: 'owner@example.com', ADMIN_PASSWORD: 'a-strong-admin-password' };
  const call = async (p, { method = 'GET', token, body } = {}) => {
    const res = await worker.default.fetch(new Request(`https://api.example.test${p}`, {
      method,
      headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }), env);
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
  const user = await call('/api/auth/register', { method: 'POST', body: registerBody(2) });
  assert.equal(user.status, 201, JSON.stringify(user.data));
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => { throw new Error('bad json'); } });
    const result = await call(`/api/places/search?q=${encodeURIComponent('مكان')}`, { token: user.data.token });
    assert.equal(result.status, 200, JSON.stringify(result.data));
    assert.deepEqual(result.data.places, []);
    assert.equal(result.data.fallback, 'manual');
  } finally { globalThis.fetch = realFetch; }
});

test('chaos: database failure mid-transaction is zero half-writes and a retryable 503 (Node + Worker)', async () => {
  // Node: audit insert (last statement of the register transaction) fails
  // as if the disk filled; the user row must not survive alone.
  await withNodeServer({}, async (req, server) => {
    const before = server.db.prepare('SELECT COUNT(*) c FROM users').get().c;
    server.db.exec(`CREATE TRIGGER chaos_full BEFORE INSERT ON audit_log
      BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END`);
    const result = await req('/api/auth/register', { method: 'POST', body: registerBody(3) });
    assert.equal(result.status, 503, JSON.stringify(result.data));
    assert.equal(result.data.code, 'database_unavailable');
    assert.equal(result.headers.get('retry-after'), '5');
    assert.equal(server.db.prepare('SELECT COUNT(*) c FROM users').get().c, before, 'no half-written user');
    server.db.exec('DROP TRIGGER chaos_full');
    const retry = await req('/api/auth/register', { method: 'POST', body: registerBody(3) });
    assert.equal(retry.status, 201, 'same request succeeds once the fault clears');
  });

  // Worker: same fault inside the D1 batch.
  const worker = await import('../worker/src/index.js');
  const db = fakeD1();
  const env = { DB: db, ADMIN_EMAIL: 'owner@example.com', ADMIN_PASSWORD: 'a-strong-admin-password' };
  const call = async (p, { method = 'GET', token, body } = {}) => {
    const res = await worker.default.fetch(new Request(`https://api.example.test${p}`, {
      method,
      headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }), env);
    return { status: res.status, headers: res.headers, data: await res.json().catch(() => ({})) };
  };
  await call('/api/config'); // schema/admin bootstrap settles before counting
  const before = db.sqlite.prepare('SELECT COUNT(*) c FROM users').get().c;
  db.sqlite.exec(`CREATE TRIGGER chaos_full BEFORE INSERT ON audit_log
    BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END`);
  const result = await call('/api/auth/register', { method: 'POST', body: registerBody(4) });
  assert.equal(result.status, 503, JSON.stringify(result.data));
  assert.equal(result.data.code, 'database_unavailable');
  assert.equal(result.headers.get('retry-after'), '5');
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) c FROM users').get().c, before, 'no half-written user');
  db.sqlite.exec('DROP TRIGGER chaos_full');
  const retry = await call('/api/auth/register', { method: 'POST', body: registerBody(4) });
  assert.equal(retry.status, 201, JSON.stringify(retry.data));
});

test('chaos: a truly full database fails clearly and keeps every old row', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE ledger(id INTEGER PRIMARY KEY, amount REAL)');
  db.exec('PRAGMA max_page_count=10');
  const insert = db.prepare('INSERT INTO ledger(amount) VALUES(?)');
  let inserted = 0;
  let fullError = null;
  try {
    for (let i = 0; i < 100000; i++) { insert.run(i + 0.5); inserted += 1; }
  } catch (error) { fullError = error; }
  assert.ok(fullError, 'insert eventually fails instead of deleting old rows');
  assert.match(String(fullError.message), /full/i);
  assert.ok(inserted > 0);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM ledger').get().c, inserted, 'zero silent deletion');
  assert.equal(db.prepare('SELECT amount FROM ledger WHERE id=1').get().amount, 0.5, 'oldest row intact');
  db.close();
});

test('chaos: always-failing notification sender retries bounded times, business row intact', async () => {
  let sendCalls = 0;
  await withNodeServer({
    env: { FCM_PROJECT_ID: 'x', FCM_SERVICE_ACCOUNT_EMAIL: 'a@b.c', FCM_SERVICE_ACCOUNT_PRIVATE_KEY: 'x' },
    providerAdapters: { push: { async send() {
      sendCalls += 1;
      const error = new Error('unavailable'); error.code = 'UNAVAILABLE'; error.retryable = true;
      throw error;
    } } },
  }, async (req, server) => {
    const user = await req('/api/auth/register', { method: 'POST', body: registerBody(5) });
    assert.equal(user.status, 201);
    const device = await req('/api/me/push-devices', {
      method: 'POST', token: user.data.token,
      body: { token: 'chaos-device-token-abcdefghijklmnopqrstuvwxyz', platform: 'android' },
    });
    assert.equal(device.status, 201, JSON.stringify(device.data));
    const stamp = new Date().toISOString();
    server.db.prepare('INSERT INTO notifications(id,user_id,title,body,order_id,is_read,created_at) VALUES(?,?,?,?,NULL,0,?)')
      .run('ntf_chaos', user.data.user.id, 'تحديث', 'جسم', stamp);
    server.db.prepare(`INSERT INTO notification_deliveries(id,notification_id,user_id,device_id,channel,status,attempts,created_at,updated_at)
      VALUES('dlv_chaos','ntf_chaos',?,?,'fcm','pending_provider',0,?,?)`)
      .run(user.data.user.id, device.data.device.id, stamp, stamp);
    for (let i = 0; i < 12; i++) {
      server.db.prepare("UPDATE notification_deliveries SET next_attempt_at=? WHERE id='dlv_chaos'")
        .run(new Date(Date.now() - 1000).toISOString());
      await server.processNotificationDeliveries();
    }
    const delivery = server.db.prepare("SELECT status, attempts FROM notification_deliveries WHERE id='dlv_chaos'").get();
    assert.equal(delivery.status, 'failed');
    assert.ok(delivery.attempts <= 5, `bounded attempts, got ${delivery.attempts}`);
    assert.equal(sendCalls, delivery.attempts, 'no hidden extra sends');
    assert.equal(server.db.prepare("SELECT COUNT(*) c FROM notifications WHERE id='ntf_chaos'").get().c, 1,
      'in-app notification survives push failure');
    assert.equal(server.db.prepare('SELECT COUNT(*) c FROM users WHERE id=?').get(user.data.user.id).c, 1,
      'business/account row never rolled back by notification failure');
  });
});
