'use strict';
// P0 regression suite for docs/security-audit-2026-12-31/auth-sessions.md:
// A1 same-origin API proxy so the web refresh cookie actually round-trips,
// loadMe retry on transient/429/409 with Retry-After, and A3 temporary-ban
// expiry on every entry path (login + Google, Node + Worker).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const vm = require('node:vm');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');

const root = path.join(__dirname, '..');
const pastIso = (ms) => new Date(Date.now() - ms).toISOString();
const futureIso = (ms) => new Date(Date.now() + ms).toISOString();

// ---------- Google token fixture (same shape as tests/google-auth.test.js)
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-key', alg: 'RS256', use: 'sig' };
function googleToken(subject, email) {
  const now = Math.floor(Date.now() / 1000);
  const encode = (v) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const unsigned = `${encode({ alg: 'RS256', kid: 'test-key', typ: 'JWT' })}.${encode({
    iss: 'https://securetoken.google.com/captain-ingobia', aud: 'captain-ingobia',
    sub: subject, email, email_verified: true, name: 'عميل Google',
    iat: now - 10, auth_time: now - 10, exp: now + 3600,
    firebase: { sign_in_provider: 'google.com' },
  })}`;
  return `${unsigned}.${crypto.sign('RSA-SHA256', Buffer.from(unsigned), privateKey).toString('base64url')}`;
}

// ---------- fake D1 over node:sqlite (same pattern as worker tests)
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
    sqlite, prepare,
    async batch(statements) {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const results = statements.map((s) => s._runSync());
        sqlite.exec('COMMIT');
        return results;
      } catch (e) { sqlite.exec('ROLLBACK'); throw e; }
    },
  };
}

const cookiePair = (setCookies, name) => (setCookies || [])
  .map((c) => c.split(';')[0].trim()).find((c) => c.startsWith(`${name}=`));

// Pages Functions are ESM; the repo package is CommonJS, so load the proxy
// through vm with the export bound to the context (test-only shim).
function loadProxy() {
  const source = fs.readFileSync(path.join(root, 'functions/api/[[path]].js'), 'utf8')
    .replace('export async function onRequest', 'globalThis.onRequest = async function onRequest');
  const context = { URL, Headers, Request, Response, AbortSignal, AbortController, fetch: (...args) => global.fetch(...args) };
  context.globalThis = context;
  vm.runInNewContext(source, context);
  return context.onRequest;
}

// ---------- A1: the Pages proxy itself
test('proxy forwards cookie/origin and preserves every Set-Cookie', async () => {
  const onRequest = loadProxy();
  const seen = [];
  const originalFetch = global.fetch;
  global.fetch = async (url, init) => {
    seen.push({ url: String(url), init });
    const headers = new Headers({ 'Content-Type': 'application/json' });
    headers.append('Set-Cookie', '__Host-ingobia_session=aaa; HttpOnly; Path=/; SameSite=Lax; Secure');
    headers.append('Set-Cookie', '__Host-ingobia_refresh=bbb; HttpOnly; Path=/; SameSite=Lax; Secure');
    headers.set('Retry-After', '7');
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
  };
  try {
    const response = await onRequest({
      request: new Request('https://ingobia.pages.dev/api/auth/refresh', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: '__Host-ingobia_refresh=old-value',
          Origin: 'https://ingobia.pages.dev',
          'Sec-Fetch-Site': 'same-origin',
          'CF-Connecting-IP': '203.0.113.9',
          // Client-spoofed proxy identity must be stripped, never forwarded.
          'X-Ingobia-Proxy-Secret': 'spoofed',
          'X-Ingobia-Client-IP': '198.51.100.1',
        },
        body: '{}',
      }),
      env: {},
    });
    assert.equal(response.status, 200);
    assert.equal(seen[0].url, 'https://captain-ingobia-api.a7med3bker.workers.dev/api/auth/refresh');
    const sent = new Headers(seen[0].init.headers);
    assert.equal(sent.get('cookie'), '__Host-ingobia_refresh=old-value', 'refresh cookie reaches the Worker');
    assert.equal(sent.get('origin'), 'https://ingobia.pages.dev');
    assert.equal(sent.get('sec-fetch-site'), 'same-origin', 'not cross-site: refresh guard passes');
    assert.equal(sent.get('x-ingobia-proxy-secret'), null, 'spoofed secret stripped');
    assert.equal(sent.get('x-ingobia-client-ip'), null, 'spoofed client IP stripped');
    assert.equal(sent.get('cf-connecting-ip'), null, 'cf-* dropped on the public hop');
    const setCookies = response.headers.getSetCookie();
    assert.equal(setCookies.length, 2, 'session + refresh cookies both preserved');
    assert.ok(cookiePair(setCookies, '__Host-ingobia_refresh'));
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('retry-after'), '7');

    // Preview deployment origin canonicalizes; foreign origin does not.
    await onRequest({
      request: new Request('https://abc123.ingobia.pages.dev/api/me', {
        headers: { Origin: 'https://abc123.ingobia.pages.dev' },
      }),
      env: {},
    });
    assert.equal(new Headers(seen[1].init.headers).get('origin'), 'https://ingobia.pages.dev');
    await onRequest({
      request: new Request('https://ingobia.pages.dev/api/orders', {
        method: 'POST', headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' }, body: '{}',
      }),
      env: {},
    });
    assert.equal(new Headers(seen[2].init.headers).get('origin'), 'https://evil.example',
      'foreign Origin forwarded untouched for the Worker to reject');

    // With the shared secret configured, the real client IP is forwarded.
    await onRequest({
      request: new Request('https://ingobia.pages.dev/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.9' },
        body: '{}',
      }),
      env: { API_PROXY_SECRET: 'shared-secret-value' },
    });
    const secretSent = new Headers(seen[3].init.headers);
    assert.equal(secretSent.get('x-ingobia-proxy-secret'), 'shared-secret-value');
    assert.equal(secretSent.get('x-ingobia-client-ip'), '203.0.113.9');
  } finally { global.fetch = originalFetch; }
});

test('proxy prefers the service binding and keeps the real client IP', async () => {
  const onRequest = loadProxy();
  let boundRequest = null;
  const response = await onRequest({
    request: new Request('https://ingobia.pages.dev/api/me?x=1', {
      headers: { Cookie: '__Host-ingobia_session=tok', 'CF-Connecting-IP': '203.0.113.10' },
    }),
    env: {
      API: {
        fetch: async (request) => {
          boundRequest = request;
          return new Response(JSON.stringify({ ok: true }), {
            status: 200, headers: { 'Content-Type': 'application/json' },
          });
        },
      },
    },
  });
  assert.equal(response.status, 200);
  assert.equal(new URL(boundRequest.url).pathname, '/api/me');
  assert.equal(new URL(boundRequest.url).search, '?x=1');
  assert.equal(boundRequest.headers.get('cf-connecting-ip'), '203.0.113.10',
    'binding hop preserves CF-Connecting-IP for rate limiting');
  assert.equal(boundRequest.headers.get('cookie'), '__Host-ingobia_session=tok');
});

// ---------- A1: two-origin simulation against the real Worker
test('web refresh round-trips through the proxy; direct cross-site still rejected', async () => {
  const worker = await import('../worker/src/index.js');
  const onRequest = loadProxy();
  const db = fakeD1();
  const env = { DB: db, ENVIRONMENT: 'production' };
  const originalFetch = global.fetch;
  // The proxy's public hop lands on the real Worker handler.
  // Node's undici needs duplex:'half' for stream bodies; workerd does not.
  global.fetch = async (url, init) => worker.default.fetch(
    new Request(url, init.body ? { ...init, duplex: 'half' } : init), env);
  const viaProxy = (pathname, { method = 'GET', headers = {}, body } = {}) => onRequest({
    request: new Request(`https://ingobia.pages.dev${pathname}`, {
      method,
      headers: { Origin: 'https://ingobia.pages.dev', 'Sec-Fetch-Site': 'same-origin', ...headers },
      body: body ? JSON.stringify(body) : undefined,
    }),
    env: {},
  });
  try {
    const register = await viaProxy('/api/auth/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: { role: 'customer', name: 'مستخدم', phone: '01077770001', password: 'password123', gender: 'male' },
    });
    assert.equal(register.status, 201, await register.clone().text());
    const registerCookies = register.headers.getSetCookie();
    const refreshCookie = cookiePair(registerCookies, '__Host-ingobia_refresh');
    assert.ok(refreshCookie, 'host-only refresh cookie set for pages.dev');
    assert.match(registerCookies.join('\n'), /__Host-ingobia_refresh=[^;]+; HttpOnly; Path=\/; Max-Age=\d+; SameSite=Lax; Secure/);
    const { token } = await register.json();

    // Access expires; the browser now depends on the refresh cookie alone.
    db.sqlite.prepare('UPDATE sessions SET expires_at=?').run(pastIso(60000));
    const meExpired = await viaProxy('/api/me', { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(meExpired.status, 401, 'expired access rejected');

    const refreshed = await viaProxy('/api/auth/refresh', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: refreshCookie }, body: {},
    });
    assert.equal(refreshed.status, 200, await refreshed.clone().text());
    const rotated = cookiePair(refreshed.headers.getSetCookie(), '__Host-ingobia_refresh');
    assert.ok(rotated && rotated !== refreshCookie, 'refresh cookie rotated through the proxy');
    const refreshedBody = await refreshed.json();
    assert.equal(refreshedBody.refreshToken, undefined, 'browser JSON never carries refresh');
    const me = await viaProxy('/api/me', { headers: { Authorization: `Bearer ${refreshedBody.token}` } });
    assert.equal(me.status, 200, 'silent renewal restored the session');

    // The old topology stays rejected: cross-site fetch metadata (what a
    // direct workers.dev call from pages.dev sends) is still a 403, and a
    // foreign Origin mutation is still blocked.
    const crossSite = await worker.default.fetch(new Request(
      'https://captain-ingobia-api.a7med3bker.workers.dev/api/auth/refresh', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
          'Sec-Fetch-Site': 'cross-site', Cookie: rotated,
        },
        body: '{}',
      }), env);
    assert.equal(crossSite.status, 403);
    assert.equal((await crossSite.json()).code, 'origin_not_allowed');
  } finally { global.fetch = originalFetch; }
});

test('rate-limit client IP: forwarded IP trusted only under the shared secret', async () => {
  const worker = await import('../worker/src/index.js');
  const req = (headers) => new Request('https://captain-ingobia-api.a7med3bker.workers.dev/api/auth/login', { headers });
  const base = { 'CF-Connecting-IP': '203.0.113.1' };
  assert.equal(worker.rateLimitClientIp(req(base), {}), '203.0.113.1');
  assert.equal(worker.rateLimitClientIp(req({
    ...base, 'X-Ingobia-Client-IP': '198.51.100.7', 'X-Ingobia-Proxy-Secret': 'guess',
  }), {}), '203.0.113.1', 'no secret configured: forwarded IP ignored');
  assert.equal(worker.rateLimitClientIp(req({
    ...base, 'X-Ingobia-Client-IP': '198.51.100.7', 'X-Ingobia-Proxy-Secret': 'wrong-secret',
  }), { API_PROXY_SECRET: 'right-secret' }), '203.0.113.1', 'wrong secret: forwarded IP ignored');
  assert.equal(worker.rateLimitClientIp(req({
    ...base, 'X-Ingobia-Client-IP': '198.51.100.7', 'X-Ingobia-Proxy-Secret': 'right-secret',
  }), { API_PROXY_SECRET: 'right-secret' }), '198.51.100.7', 'proxy secret: real client IP used');
  assert.equal(worker.rateLimitClientIp(req({
    ...base, 'X-Ingobia-Client-IP': 'not-an-ip; DROP', 'X-Ingobia-Proxy-Secret': 'right-secret',
  }), { API_PROXY_SECRET: 'right-secret' }), '203.0.113.1', 'malformed forwarded IP ignored');
});

// ---------- loadMe retry policy
test('loadMe retries transient/429/409 with bounded Retry-After, never 401/403', () => {
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  const start = app.indexOf('function isTransientError');
  const end = app.indexOf('async function persistAuthTokens');
  assert.ok(start > 0 && end > start);
  const context = {};
  vm.runInNewContext(`${app.slice(start, end)}
    this.isRetryableLoadMeError = isRetryableLoadMeError;
    this.loadMeRetryDelayMs = loadMeRetryDelayMs;`, context);
  const { isRetryableLoadMeError, loadMeRetryDelayMs } = context;
  assert.equal(isRetryableLoadMeError({ status: 429, code: 'rate_limited' }), true);
  assert.equal(isRetryableLoadMeError({ status: 409, code: 'session_rotation_conflict' }), true);
  assert.equal(isRetryableLoadMeError({ status: 503 }), true);
  assert.equal(isRetryableLoadMeError({ code: 'offline' }), true);
  assert.equal(isRetryableLoadMeError({ status: 401 }), false, 'definitive auth answer is not retried');
  assert.equal(isRetryableLoadMeError({ status: 403 }), false);
  assert.equal(isRetryableLoadMeError({ status: 422 }), false);
  assert.equal(loadMeRetryDelayMs({ status: 429, retryAfter: '2' }, 0), 2000);
  assert.equal(loadMeRetryDelayMs({ status: 429, retryAfter: '120' }, 0), 5000, 'Retry-After bounded');
  assert.equal(loadMeRetryDelayMs({ status: 429, retryAfter: '0' }, 0), 250, 'Retry-After floor');
  assert.equal(loadMeRetryDelayMs({ status: 409 }, 0), 500);
  assert.equal(loadMeRetryDelayMs({ status: 503 }, 1), 2000);
  const loadMe = app.slice(app.indexOf('async function loadMe'), app.indexOf('function mergeFirstPage'));
  assert.match(loadMe, /isRetryableLoadMeError\(error\)/);
  assert.match(loadMe, /loadMeRetryDelayMs\(error, attempt\)/);
  assert.doesNotMatch(loadMe, /clearSessionLocal/, 'loadMe never clears the session itself');
});

// ---------- A3: temporary-ban expiry, Node
async function nodeSetup(t) {
  const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true, firebaseJwks: [jwk] });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await fetch(`${base}${pathname}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, data: await response.json() };
  };
  return { server, req };
}

test('Node: expired temporary ban reactivates on password login, active ban still blocks', async (t) => {
  const { server, req } = await nodeSetup(t);
  const register = await req('/api/auth/register', {
    method: 'POST',
    body: { role: 'customer', name: 'مستخدم', phone: '01077770002', password: 'password123', gender: 'male' },
  });
  assert.equal(register.status, 201, JSON.stringify(register.data));
  const userId = register.data.user.id;
  // Ban exactly as the admin action does: suspended + ban_until + sessions deleted.
  server.db.prepare("UPDATE users SET status='suspended', ban_until=?, ban_reason='اختبار' WHERE id=?")
    .run(futureIso(3600000), userId);
  server.db.prepare('DELETE FROM sessions WHERE user_id=?').run(userId);
  const blocked = await req('/api/auth/login', {
    method: 'POST', body: { identifier: '01077770002', password: 'password123' },
  });
  assert.equal(blocked.status, 403, 'active ban blocks login');

  server.db.prepare('UPDATE users SET ban_until=? WHERE id=?').run(pastIso(1000), userId);
  const login = await req('/api/auth/login', {
    method: 'POST', body: { identifier: '01077770002', password: 'password123' },
  });
  assert.equal(login.status, 200, `expired ban must not lock out forever: ${JSON.stringify(login.data)}`);
  const row = server.db.prepare('SELECT status, ban_until FROM users WHERE id=?').get(userId);
  assert.equal(row.status, 'active');
  assert.equal(row.ban_until, null);
  assert.ok(server.db.prepare(
    "SELECT id FROM audit_log WHERE entity_id=? AND action='ban_expired_reactivated'").get(userId),
  'reactivation audited');

  // A closed account with an expired ban is never resurrected by login.
  server.db.prepare("UPDATE users SET status='suspended', ban_until=?, closed_at=? WHERE id=?")
    .run(pastIso(1000), pastIso(500), userId);
  server.db.prepare('DELETE FROM sessions WHERE user_id=?').run(userId);
  const closed = await req('/api/auth/login', {
    method: 'POST', body: { identifier: '01077770002', password: 'password123' },
  });
  assert.equal(closed.status, 403, 'closed account stays closed');
});

test('Node: expired temporary ban reactivates on Google login', async (t) => {
  const { server, req } = await nodeSetup(t);
  const created = await req('/api/auth/google', {
    method: 'POST', body: { idToken: googleToken('ban-subject', 'ban@example.com'), role: 'customer' },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const userId = created.data.user.id;
  server.db.prepare("UPDATE users SET status='suspended', ban_until=? WHERE id=?")
    .run(futureIso(3600000), userId);
  server.db.prepare('DELETE FROM sessions WHERE user_id=?').run(userId);
  const blocked = await req('/api/auth/google', {
    method: 'POST', body: { idToken: googleToken('ban-subject', 'ban@example.com'), role: 'customer' },
  });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.data.code, 'google_account_suspended');

  server.db.prepare('UPDATE users SET ban_until=? WHERE id=?').run(pastIso(1000), userId);
  const login = await req('/api/auth/google', {
    method: 'POST', body: { idToken: googleToken('ban-subject', 'ban@example.com'), role: 'customer' },
  });
  assert.equal(login.status, 200, `expired ban Google login: ${JSON.stringify(login.data)}`);
  assert.equal(server.db.prepare('SELECT status FROM users WHERE id=?').get(userId).status, 'active');
});

// ---------- A3: temporary-ban expiry, Worker
test('Worker: expired temporary ban reactivates on password and Google login', async () => {
  const worker = await import('../worker/src/index.js');
  const db = fakeD1();
  const env = { DB: db, ENVIRONMENT: 'production', FIREBASE_JWKS: [jwk] };
  const call = async (pathname, body) => {
    const response = await worker.default.fetch(new Request(
      `https://captain-ingobia-api.a7med3bker.workers.dev${pathname}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      }), env);
    return { status: response.status, data: await response.json() };
  };
  const register = await call('/api/auth/register', {
    role: 'customer', name: 'مستخدم', phone: '01077770003', password: 'password123', gender: 'male',
  });
  assert.equal(register.status, 201, JSON.stringify(register.data));
  const userId = register.data.user.id;
  db.sqlite.prepare("UPDATE users SET status='suspended', ban_until=? WHERE id=?")
    .run(futureIso(3600000), userId);
  db.sqlite.prepare('DELETE FROM sessions WHERE user_id=?').run(userId);
  assert.equal((await call('/api/auth/login', { identifier: '01077770003', password: 'password123' })).status, 403,
    'active ban blocks Worker login');
  db.sqlite.prepare('UPDATE users SET ban_until=? WHERE id=?').run(pastIso(1000), userId);
  const login = await call('/api/auth/login', { identifier: '01077770003', password: 'password123' });
  assert.equal(login.status, 200, `expired ban Worker login: ${JSON.stringify(login.data)}`);
  assert.equal(db.sqlite.prepare('SELECT status FROM users WHERE id=?').get(userId).status, 'active');

  const created = await call('/api/auth/google', {
    idToken: googleToken('worker-ban-subject', 'worker-ban@example.com'), role: 'customer',
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const googleId = created.data.user.id;
  db.sqlite.prepare("UPDATE users SET status='suspended', ban_until=? WHERE id=?")
    .run(pastIso(1000), googleId);
  db.sqlite.prepare('DELETE FROM sessions WHERE user_id=?').run(googleId);
  const googleLogin = await call('/api/auth/google', {
    idToken: googleToken('worker-ban-subject', 'worker-ban@example.com'), role: 'customer',
  });
  assert.equal(googleLogin.status, 200, `expired ban Worker Google: ${JSON.stringify(googleLogin.data)}`);
  assert.equal(db.sqlite.prepare('SELECT status FROM users WHERE id=?').get(googleId).status, 'active');
});
