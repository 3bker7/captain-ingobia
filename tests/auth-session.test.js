'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { createApp, allowedCorsOrigin, mutationOriginAllowed } = require('../src/server');

const root = path.join(__dirname, '..');
const ALL_ROLES = ['customer', 'captain', 'admin', 'support', 'developer'];
const sha256 = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');
const daysAgo = (d) => new Date(Date.now() - d * 86400000).toISOString();

test('CORS is explicit-only and mutation Origin guard blocks cross-site writes', async () => {
  assert.equal(allowedCorsOrigin('https://ingobia.pages.dev'), 'https://ingobia.pages.dev');
  assert.equal(allowedCorsOrigin('https://localhost'), 'https://localhost'); // Capacitor Android
  assert.equal(allowedCorsOrigin('capacitor://localhost'), 'capacitor://localhost');
  assert.equal(allowedCorsOrigin('https://abc123.ingobia.pages.dev'), null, 'no preview wildcard');
  assert.equal(allowedCorsOrigin('https://evil.example'), null);
  assert.equal(allowedCorsOrigin('*'), null);
  assert.equal(allowedCorsOrigin('https://ingobia.pages.dev.evil.example'), null);
  assert.equal(mutationOriginAllowed('POST', '/api/orders', 'https://evil.example'), false);
  assert.equal(mutationOriginAllowed('POST', '/api/orders', 'https://ingobia.pages.dev'), true);
  assert.equal(mutationOriginAllowed('POST', '/api/orders', null), true, 'Android Bearer has no Origin');
  assert.equal(mutationOriginAllowed('GET', '/api/orders', 'https://evil.example'), true);
  assert.equal(mutationOriginAllowed('POST', '/api/webhooks/payment/x', 'https://evil.example'), true, 'signed webhook');
  const worker = await import('../worker/src/index.js');
  assert.equal(worker.allowedCorsOrigin('https://abc123.ingobia.pages.dev'), null);
  assert.equal(worker.mutationOriginAllowed('DELETE', '/api/admin/coupons/1', 'https://evil.example'), false);
  assert.equal(worker.mutationOriginAllowed('POST', '/api/orders', 'https://localhost'), true);
});

async function setupNode(t) {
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
  const admin = (await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } })).data;
  const register = async (phone) => {
    const r = await req('/api/auth/register', { method: 'POST', body: { role: 'customer', name: 'مستخدم', phone, password: 'password123', gender: 'male' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r;
  };
  return { server, req, admin, register };
}

test('Node: origin guard, per-session role, rotation, idle/absolute expiry, revoke on role-revoke and suspend', async (t) => {
  const { server, req, admin, register } = await setupNode(t);
  const owner = await register('01088880001');
  // Local HTTP dev cookie keeps legacy name (browsers reject __Host- w/o Secure).
  assert.match(owner.headers.get('set-cookie') || '', /^ingobia_session=/);
  assert.match(owner.headers.get('set-cookie') || '', /HttpOnly/);

  // Cross-site mutation rejected even with a valid Bearer token; same-site and
  // Origin-less (Android) pass.
  const evil = await req('/api/orders', { method: 'POST', token: owner.data.token, headers: { Origin: 'https://evil.example' }, body: {} });
  assert.equal(evil.status, 403); assert.equal(evil.data.code, 'origin_not_allowed');
  const preflight = await fetch(`${'http://127.0.0.1:' + server.address().port}/api/orders`, { method: 'OPTIONS', headers: { Origin: 'https://evil.example' } });
  assert.equal(preflight.status, 403);

  const developer = await register('01088880011');
  server.db.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role='developer' WHERE id=?")
    .run(JSON.stringify(['customer', 'developer']), developer.data.user.id);
  const developerLogin = (await req('/api/auth/login', { method: 'POST', body: { identifier: '01088880011', password: 'password123' } })).data;
  await req(`/api/admin/users/${owner.data.user.id}/multi-role`, { method: 'POST', token: developerLogin.token, body: { roles: ALL_ROLES, expiresAt: null } });
  // Second session (another device) for the same account.
  const second = await req('/api/auth/login', { method: 'POST', body: { identifier: '01088880001', password: 'password123' } });
  assert.equal(second.status, 200, JSON.stringify(second.data));

  const switched = await req('/api/me/active-role', { method: 'POST', token: owner.data.token, body: { role: 'developer' } });
  assert.equal(switched.status, 200, JSON.stringify(switched.data));
  assert.ok(switched.data.token && switched.data.token !== owner.data.token, 'token rotates on role switch');
  assert.equal((await req('/api/me', { token: owner.data.token })).status, 401, 'old token revoked');
  const meNew = await req('/api/me', { token: switched.data.token });
  assert.equal(meNew.data.user.role, 'developer');
  const meSecond = await req('/api/me', { token: second.data.token });
  assert.equal(meSecond.data.user.role, 'customer', 'other session keeps its own role');

  // Access expiry is enforced by authenticate, but the device session
  // survives: the HttpOnly refresh cookie silently rotates it, so the
  // account stays signed in (Ahmed 2026-12-31 persistence).
  server.db.prepare('UPDATE sessions SET expires_at=? WHERE token_hash=?').run(daysAgo(1), sha256(second.data.token));
  assert.equal((await req('/api/me', { token: second.data.token })).status, 401, 'expired access rejected');
  const secondRefreshCookie = (second.headers.get('set-cookie') || '').split(',').map((c) => c.trim())
    .find((c) => c.startsWith('ingobia_refresh='))?.split(';')[0];
  assert.ok(secondRefreshCookie, 'refresh cookie issued');
  const revived = await req('/api/auth/refresh', { method: 'POST', body: {}, headers: { Cookie: secondRefreshCookie } });
  assert.equal(revived.status, 200, JSON.stringify(revived.data));
  assert.equal(revived.data.refreshToken, undefined, 'browser JSON never carries refresh');
  assert.equal((await req('/api/me', { token: revived.data.token })).status, 200);
  // Absolute cap: created 181 days ago dies even with a future idle deadline.
  const third = await req('/api/auth/login', { method: 'POST', body: { identifier: '01088880001', password: 'password123' } });
  server.db.prepare('UPDATE sessions SET created_at=?, expires_at=? WHERE token_hash=?')
    .run(daysAgo(181), new Date(Date.now() + 86400000).toISOString(), sha256(third.data.token));
  assert.equal((await req('/api/me', { token: third.data.token })).status, 401, '180-day absolute cap');
  // Idle clock slides on use, but access expiry no longer does: it stays
  // capped at the short 15-minute window (2027-01-01 hardening).
  const fourth = await req('/api/auth/login', { method: 'POST', body: { identifier: '01088880001', password: 'password123' } });
  server.db.prepare('UPDATE sessions SET last_seen_at=?, expires_at=? WHERE token_hash=?')
    .run(daysAgo(2), new Date(Date.now() + 3600000).toISOString(), sha256(fourth.data.token));
  assert.equal((await req('/api/me', { token: fourth.data.token })).status, 200);
  const slid = server.db.prepare('SELECT expires_at FROM sessions WHERE token_hash=?').get(sha256(fourth.data.token));
  assert.ok(Date.parse(slid.expires_at) <= Date.now() + 15 * 60 * 1000 + 5000, 'access expiry capped at 15m, never slides to 30d');

  // Role revocation kills all sessions of the target.
  await req(`/api/admin/users/${owner.data.user.id}/multi-role`, { method: 'POST', token: developerLogin.token, body: { enabled: false } });
  assert.equal((await req('/api/me', { token: switched.data.token })).status, 401);
  assert.equal((await req('/api/me', { token: fourth.data.token })).status, 401);

  // Suspension revokes sessions; reactivation does not resurrect them.
  const victim = await register('01088880002');
  await req(`/api/admin/users/${victim.data.user.id}/suspend`, { method: 'POST', token: admin.token, body: { reason: 'إيقاف للاختبار' } });
  assert.equal((await req('/api/me', { token: victim.data.token })).status, 401);
  await req(`/api/admin/users/${victim.data.user.id}/activate`, { method: 'POST', token: admin.token, body: {} });
  assert.equal((await req('/api/me', { token: victim.data.token })).status, 401, 'must sign in again');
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

test('Worker parity: __Host- cookie on HTTPS, origin guard, rotation, per-session role, suspend revoke', async () => {
  const worker = await import('../worker/src/index.js');
  const db = createFakeD1();
  const env = { DB: db, ADMIN_EMAIL: 'admin@auth.test', ADMIN_PASSWORD: 'admin-password-123' };
  const req = async (pathname, { method = 'GET', token, body, headers = {} } = {}) => {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    }), env);
    return { status: response.status, data: await response.json(), headers: response.headers };
  };
  const admin = (await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@auth.test', password: 'admin-password-123' } })).data;
  const owner = await req('/api/auth/register', { method: 'POST', body: { role: 'customer', name: 'مالك', phone: '01088880003', password: 'password123', gender: 'male' } });
  assert.equal(owner.status, 201, JSON.stringify(owner.data));
  const cookie = owner.headers.get('set-cookie') || '';
  assert.match(cookie, /^__Host-ingobia_session=/);
  assert.match(cookie, /; Secure/); assert.match(cookie, /HttpOnly/); assert.match(cookie, /Path=\//);
  assert.doesNotMatch(cookie, /Domain=/);

  const evil = await req('/api/orders', { method: 'POST', token: owner.data.token, headers: { Origin: 'https://evil.example' }, body: {} });
  assert.equal(evil.status, 403); assert.equal(evil.data.code, 'origin_not_allowed');
  // Cookie-only auth works with the __Host- cookie.
  const viaCookie = await req('/api/me', { headers: { Cookie: cookie.split(';')[0] } });
  assert.equal(viaCookie.status, 200, JSON.stringify(viaCookie.data));

  const developer = await req('/api/auth/register', { method: 'POST', body: { role: 'customer', name: 'مطور', phone: '01088880012', password: 'password123', gender: 'male' } });
  db.sqlite.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role='developer' WHERE id=?")
    .run(JSON.stringify(['customer', 'developer']), developer.data.user.id);
  const developerLogin = (await req('/api/auth/login', { method: 'POST', body: { identifier: '01088880012', password: 'password123' } })).data;
  await req(`/api/admin/users/${owner.data.user.id}/multi-role`, { method: 'POST', token: developerLogin.token, body: { roles: ALL_ROLES, expiresAt: null } });
  const second = await req('/api/auth/login', { method: 'POST', body: { identifier: '01088880003', password: 'password123' } });
  const switched = await req('/api/me/active-role', { method: 'POST', token: owner.data.token, body: { role: 'support' } });
  assert.equal(switched.status, 200, JSON.stringify(switched.data));
  assert.ok(switched.data.token !== owner.data.token);
  assert.equal((await req('/api/me', { token: owner.data.token })).status, 401);
  assert.equal((await req('/api/me', { token: switched.data.token })).data.user.role, 'support');
  assert.equal((await req('/api/me', { token: second.data.token })).data.user.role, 'customer');

  // Access expiry enforced; refresh cookie rotates and restores the account.
  db.sqlite.prepare('UPDATE sessions SET expires_at=? WHERE token_hash=?').run(daysAgo(1), sha256(second.data.token));
  assert.equal((await req('/api/me', { token: second.data.token })).status, 401, 'expired access rejected');
  const refreshCookie = (second.headers.get('set-cookie') || '').split(',').map((c) => c.trim())
    .find((c) => c.startsWith('__Host-ingobia_refresh='))?.split(';')[0];
  assert.ok(refreshCookie, 'refresh cookie issued');
  const revived = await req('/api/auth/refresh', { method: 'POST', body: {}, headers: { Cookie: refreshCookie } });
  assert.equal(revived.status, 200, JSON.stringify(revived.data));
  assert.equal(revived.data.refreshToken, undefined, 'browser JSON never carries refresh');
  assert.equal((await req('/api/me', { token: revived.data.token })).status, 200);

  // Suspension revokes the remaining session.
  await req(`/api/admin/users/${owner.data.user.id}/multi-role`, { method: 'POST', token: developerLogin.token, body: { enabled: false } });
  assert.equal((await req('/api/me', { token: switched.data.token })).status, 401, 'role revoke kills sessions');
});
