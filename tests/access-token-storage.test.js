'use strict';
// Access-token storage hardening (2027-01-01): web client never persists
// the access token, it lives 15 minutes in the HttpOnly cookie, legacy
// long-lived sessions clamp on first use, legacy Bearer migrates to the
// cookie via /api/me, and native Bearer/Keystore is unchanged.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { createApp, ACCESS_TOKEN_MS } = require('../src/server');

const root = path.join(__dirname, '..');
const sha256 = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');
const BROWSER = { Origin: 'https://ingobia.pages.dev' };
const NATIVE = { 'X-Ingobia-Client': 'android' };
const cookiePair = (headers, name) => (headers.get('set-cookie') || '').split(',')
  .map((c) => c.trim()).find((c) => c.startsWith(`${name}=`))?.split(';')[0];

function assertShortAccess(expiresAt) {
  const ms = Date.parse(expiresAt) - Date.now();
  assert.ok(ms > 0 && ms <= ACCESS_TOKEN_MS + 5000, `access expiry ~15m, got ${ms}ms`);
}

test('Node: web token memory-only, 15m HttpOnly cookie, legacy clamp + migration', async (t) => {
  assert.equal(ACCESS_TOKEN_MS, 15 * 60 * 1000);
  const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (pathname, { method = 'GET', token, body, headers = {} } = {}) => {
    const response = await fetch(`${base}${pathname}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, data: await response.json(), headers: response.headers };
  };
  const register = (phone, headers = {}) => req('/api/auth/register', {
    method: 'POST', headers,
    body: { role: 'customer', name: 'مستخدم', phone, password: 'password123', gender: 'male' },
  });

  const browser = await register('01077770001', BROWSER);
  assert.equal(browser.status, 201, JSON.stringify(browser.data));
  assert.ok(browser.data.token, 'short access token transits JSON, client must not persist it');
  assert.equal(browser.data.refreshToken, undefined, 'no refresh token in browser JSON');
  assert.match(browser.headers.get('set-cookie'), /ingobia_session=[^;]+; HttpOnly; Path=\/; Max-Age=900;/);
  const sessionCookie = cookiePair(browser.headers, 'ingobia_session');
  assert.ok(sessionCookie);
  assert.equal((await req('/api/me', { headers: { Cookie: sessionCookie, ...BROWSER } })).status, 200, 'cookie-only auth');
  const row = server.db.prepare('SELECT expires_at FROM sessions WHERE user_id=?').get(browser.data.user.id);
  assertShortAccess(row.expires_at);

  // Native and non-browser API clients keep Bearer tokens.
  const native = await register('01077770002', NATIVE);
  assert.ok(native.data.token && native.data.refreshToken, 'native Bearer + refresh for Keystore');
  const apiClient = await register('01077770003');
  assert.ok(apiClient.data.token, 'no-Origin API client keeps token');
  assert.equal(apiClient.data.refreshToken, undefined);

  // Legacy session with 30-day access expiry clamps on first use, and a
  // legacy Bearer /api/me returns the credential as HttpOnly cookie.
  server.db.prepare('UPDATE sessions SET expires_at=? WHERE token_hash=?')
    .run(new Date(Date.now() + 30 * 86400000).toISOString(), sha256(apiClient.data.token));
  const migrated = await req('/api/me', { token: apiClient.data.token, headers: BROWSER });
  assert.equal(migrated.status, 200);
  assert.match(migrated.headers.get('set-cookie') || '', /ingobia_session=[^;]+; HttpOnly; Path=\/; Max-Age=900;/);
  const clamped = server.db.prepare('SELECT expires_at FROM sessions WHERE token_hash=?').get(sha256(apiClient.data.token));
  assertShortAccess(clamped.expires_at);

  // Frontend: web never persists the access token; presence flag only.
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  assert.doesNotMatch(app, /safeStorageSet\(ACCESS_TOKEN_KEY|safeStorageSet\('ingobia_token'/);
  assert.match(app, /'s'/);
  assert.match(app, /state\.token = data\.token \|\|/);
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
      async run() { const r = sqlite.prepare(sql).run(...params); return { meta: { changes: Number(r.changes) } }; },
    };
    return statement;
  }
  return { sqlite, prepare, async batch(items) { const out = []; for (const i of items) out.push(await i.run()); return out; } };
}

test('Worker parity: browser cookie-only, 15m access, legacy clamp + migration, native unchanged', async () => {
  const worker = await import('../worker/src/index.js');
  assert.equal(worker.ACCESS_TOKEN_MS, 15 * 60 * 1000);
  const db = createFakeD1();
  const env = { DB: db, ADMIN_EMAIL: 'admin@token.test', ADMIN_PASSWORD: 'admin-password-123' };
  const req = async (pathname, { method = 'GET', token, body, headers = {} } = {}) => {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    }), env);
    return { status: response.status, data: await response.json(), headers: response.headers };
  };
  const register = (phone, headers = {}) => req('/api/auth/register', {
    method: 'POST', headers,
    body: { role: 'customer', name: 'مستخدم', phone, password: 'password123', gender: 'male' },
  });

  const browser = await register('01077770011', BROWSER);
  assert.equal(browser.status, 201, JSON.stringify(browser.data));
  assert.ok(browser.data.token, 'short access token transits JSON, client must not persist it');
  assert.equal(browser.data.refreshToken, undefined);
  assert.match(browser.headers.get('set-cookie'), /__Host-ingobia_session=[^;]+; HttpOnly; Path=\/; Max-Age=900; SameSite=Lax; Secure/);
  const sessionCookie = cookiePair(browser.headers, '__Host-ingobia_session');
  assert.equal((await req('/api/me', { headers: { Cookie: sessionCookie, ...BROWSER } })).status, 200);
  assertShortAccess(db.sqlite.prepare('SELECT expires_at FROM sessions WHERE user_id=?').get(browser.data.user.id).expires_at);

  const native = await register('01077770012', NATIVE);
  assert.ok(native.data.token && native.data.refreshToken, 'native unchanged');
  const apiClient = await register('01077770013');
  assert.ok(apiClient.data.token);
  db.sqlite.prepare('UPDATE sessions SET expires_at=? WHERE token_hash=?')
    .run(new Date(Date.now() + 30 * 86400000).toISOString(), sha256(apiClient.data.token));
  const migrated = await req('/api/me', { token: apiClient.data.token, headers: BROWSER });
  assert.equal(migrated.status, 200);
  assert.match(migrated.headers.get('set-cookie') || '', /__Host-ingobia_session=[^;]+; HttpOnly; Path=\/; Max-Age=900;/);
  assertShortAccess(db.sqlite.prepare('SELECT expires_at FROM sessions WHERE token_hash=?').get(sha256(apiClient.data.token)).expires_at);
});
