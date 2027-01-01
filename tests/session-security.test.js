'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { createApp, isNativeTokenClient } = require('../src/server');

const root = path.join(__dirname, '..');
const sha256 = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');
const daysAgo = (d) => new Date(Date.now() - d * 86400000).toISOString();
const NATIVE = { 'X-Ingobia-Client': 'android' };
const cookieFrom = (headers, name) => (headers.get('set-cookie') || '').split(',')
  .map((c) => c.trim()).find((c) => c.startsWith(`${name}=`))?.split(';')[0];

async function nodeSetup(t) {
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
  const register = async (phone, headers = {}) => {
    const r = await req('/api/auth/register', { method: 'POST', headers, body: { role: 'customer', name: 'مستخدم', phone, password: 'password123', gender: 'male' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r;
  };
  return { server, base, req, admin, register };
}

test('native classification cannot be forged by page script', async () => {
  assert.equal(isNativeTokenClient('https://localhost', undefined), true, 'Capacitor Android');
  assert.equal(isNativeTokenClient('capacitor://localhost', undefined), true);
  assert.equal(isNativeTokenClient(null, 'android'), true, 'non-browser client');
  assert.equal(isNativeTokenClient('https://ingobia.pages.dev', 'android'), false, 'browser Origin wins over header');
  assert.equal(isNativeTokenClient('https://evil.example', 'android'), false);
  assert.equal(isNativeTokenClient(null, undefined), false);
  const worker = await import('../worker/src/index.js');
  assert.equal(worker.isNativeTokenClient('https://ingobia.pages.dev', 'android'), false);
  assert.equal(worker.isNativeTokenClient(null, 'android'), true);
});

test('Node browser: refresh cookie-only, body token ignored, CSRF/CORS guards', async (t) => {
  const { base, req, register } = await nodeSetup(t);
  const browser = await register('01066660001', { Origin: 'https://ingobia.pages.dev' });
  assert.equal(browser.data.refreshToken, undefined, 'no refresh in browser JSON');
  const refreshCookie = cookieFrom(browser.headers, 'ingobia_refresh');
  assert.ok(refreshCookie, 'refresh cookie set');
  assert.match(browser.headers.get('set-cookie'), /ingobia_refresh=[^;]+; HttpOnly/);
  assert.equal(browser.headers.get('access-control-allow-credentials'), 'true');
  assert.equal(browser.headers.get('access-control-allow-origin'), 'https://ingobia.pages.dev');

  // A stolen native refresh token presented from a browser is ignored.
  const native = await register('01066660002', NATIVE);
  assert.ok(native.data.refreshToken, 'native JSON carries refresh for Keystore');
  const stolen = await req('/api/auth/refresh', { method: 'POST', headers: { Origin: 'https://ingobia.pages.dev', ...NATIVE }, body: { refreshToken: native.data.refreshToken } });
  assert.equal(stolen.status, 401, 'browser body refresh ignored');
  const nativeStill = await req('/api/auth/refresh', { method: 'POST', headers: NATIVE, body: { refreshToken: native.data.refreshToken } });
  assert.equal(nativeStill.status, 200, 'ignored attempt did not rotate/revoke the native session');

  // Cookie refresh works; cross-site fetch metadata and evil Origin do not.
  const ok = await req('/api/auth/refresh', { method: 'POST', body: {}, headers: { Cookie: refreshCookie, Origin: 'https://ingobia.pages.dev' } });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal(ok.data.refreshToken, undefined);
  const rotatedCookie = cookieFrom(ok.headers, 'ingobia_refresh');
  assert.ok(rotatedCookie && rotatedCookie !== refreshCookie, 'cookie rotated');
  const crossSite = await req('/api/auth/refresh', { method: 'POST', body: {}, headers: { Cookie: rotatedCookie, 'Sec-Fetch-Site': 'cross-site' } });
  assert.equal(crossSite.status, 403);
  const evilOrigin = await req('/api/auth/refresh', { method: 'POST', body: {}, headers: { Cookie: rotatedCookie, Origin: 'https://evil.example' } });
  assert.equal(evilOrigin.status, 403);
  const preflight = await fetch(`${base}/api/auth/refresh`, { method: 'OPTIONS', headers: { Origin: 'https://localhost', 'Access-Control-Request-Headers': 'x-ingobia-client' } });
  assert.equal(preflight.status, 204);
  assert.match(preflight.headers.get('access-control-allow-headers') || '', /X-Ingobia-Client/);
  assert.equal(preflight.headers.get('access-control-allow-credentials'), 'true');
});

test('Node expiry: access, 30-day idle and 180-day absolute enforced on refresh too', async (t) => {
  const { server, req, register } = await nodeSetup(t);
  const idle = await register('01066660003', NATIVE);
  server.db.prepare('UPDATE sessions SET last_seen_at=?, expires_at=? WHERE token_hash=?')
    .run(daysAgo(31), daysAgo(1), sha256(idle.data.token));
  assert.equal((await req('/api/me', { token: idle.data.token })).status, 401, 'idle access rejected');
  const idleRefresh = await req('/api/auth/refresh', { method: 'POST', headers: NATIVE, body: { refreshToken: idle.data.refreshToken } });
  assert.equal(idleRefresh.status, 401); assert.equal(idleRefresh.data.code, 'session_expired');

  const absolute = await register('01066660004', NATIVE);
  server.db.prepare('UPDATE sessions SET created_at=?, last_seen_at=?, expires_at=?, refresh_expires_at=? WHERE token_hash=?')
    .run(daysAgo(181), daysAgo(0), new Date(Date.now() + 86400000).toISOString(), new Date(Date.now() + 86400000).toISOString(), sha256(absolute.data.token));
  assert.equal((await req('/api/me', { token: absolute.data.token })).status, 401, 'absolute cap');
  assert.equal((await req('/api/auth/refresh', { method: 'POST', headers: NATIVE, body: { refreshToken: absolute.data.refreshToken } })).status, 401);
});

test('Node CAS rotation: concurrent refresh and role-switch have exactly one winner', async (t) => {
  const { server, req, admin, register } = await nodeSetup(t);
  const user = await register('01066660005', NATIVE);
  const [a, b] = await Promise.all([
    req('/api/auth/refresh', { method: 'POST', headers: NATIVE, body: { refreshToken: user.data.refreshToken } }),
    req('/api/auth/refresh', { method: 'POST', headers: NATIVE, body: { refreshToken: user.data.refreshToken } }),
  ]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409], 'one CAS winner, one retryable loser');
  const winner = a.status === 200 ? a : b;
  assert.equal((await req('/api/me', { token: winner.data.token })).status, 200, 'winner session alive');
  assert.equal(server.db.prepare('SELECT COUNT(*) c FROM sessions WHERE user_id=?').get(user.data.user.id).c, 1, 'no forked session');

  await req(`/api/admin/users/${user.data.user.id}/multi-role`, { method: 'POST', token: admin.token, body: { roles: ['customer', 'captain'] } });
  const [s1, s2] = await Promise.all([
    req('/api/me/active-role', { method: 'POST', token: winner.data.token, headers: NATIVE, body: { role: 'captain' } }),
    req('/api/me/active-role', { method: 'POST', token: winner.data.token, headers: NATIVE, body: { role: 'captain' } }),
  ]);
  // Loser presents the rotated-out access token: 401 drives the client's
  // refresh-and-retry (never a sign-out); exactly one switch lands.
  assert.deepEqual([s1.status, s2.status].sort(), [200, 401], 'role-switch CAS single winner');
  const switchWinner = s1.status === 200 ? s1 : s2;
  assert.equal((await req('/api/me', { token: switchWinner.data.token })).data.user.role, 'captain');
});

test('Node reuse after grace revokes only the device session', async (t) => {
  const { server, req, register } = await nodeSetup(t);
  const deviceA = await register('01066660006', NATIVE);
  const loginB = await req('/api/auth/login', { method: 'POST', headers: NATIVE, body: { identifier: '01066660006', password: 'password123' } });
  assert.equal(loginB.status, 200);
  const rotatedA = await req('/api/auth/refresh', { method: 'POST', headers: NATIVE, body: { refreshToken: deviceA.data.refreshToken } });
  assert.equal(rotatedA.status, 200);
  server.db.prepare('UPDATE sessions SET last_seen_at=? WHERE token_hash=?')
    .run(new Date(Date.now() - 5 * 60000).toISOString(), sha256(rotatedA.data.token));
  const reuse = await req('/api/auth/refresh', { method: 'POST', headers: NATIVE, body: { refreshToken: deviceA.data.refreshToken } });
  assert.equal(reuse.status, 401);
  assert.equal((await req('/api/me', { token: rotatedA.data.token })).status, 401, 'device A revoked');
  const deviceB = await req('/api/auth/refresh', { method: 'POST', headers: NATIVE, body: { refreshToken: loginB.data.refreshToken } });
  assert.equal(deviceB.status, 200, 'device B untouched');
});

test('Node admin mode scope: no self-escalation, developer-only admin target, sessions revoked', async (t) => {
  const { server, req, admin, register } = await nodeSetup(t);
  const customer = await register('01066660007');
  const changed = await req(`/api/admin/power/users/${customer.data.user.id}/action`, { method: 'POST', token: admin.token,
    body: { action: 'mode', roles: ['customer', 'captain'], activeRole: 'captain', reason: 'تحويل لكابتن' } });
  assert.equal(changed.status, 200, JSON.stringify(changed.data));
  assert.equal((await req('/api/me', { token: customer.data.token })).status, 401, 'mode reshape revokes live sessions');

  // Admin cannot add a privileged mode to their own account via power mode.
  const self = await req(`/api/admin/power/users/${admin.user.id}/action`, { method: 'POST', token: admin.token,
    body: { action: 'mode', roles: ['admin', 'support'], activeRole: 'support', reason: 'محاولة ذاتية' } });
  assert.equal(self.status, 403); assert.equal(self.data.code, 'mode_self_escalation_forbidden');

  // Admin cannot reshape an account that already holds developer mode.
  const staff = await register('01066660008');
  server.db.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role='customer' WHERE id=?")
    .run(JSON.stringify(['customer', 'developer']), staff.data.user.id);
  const demote = await req(`/api/admin/power/users/${staff.data.user.id}/action`, { method: 'POST', token: admin.token,
    body: { action: 'mode', roles: ['customer'], activeRole: 'customer', reason: 'محاولة تخفيض' } });
  assert.equal(demote.status, 403); assert.equal(demote.data.code, 'mode_admin_target_forbidden');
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
  return { sqlite, prepare, async batch(items) { const out = []; sqlite.exec('BEGIN'); try { for (const i of items) out.push(await i.run()); sqlite.exec('COMMIT'); } catch (e) { sqlite.exec('ROLLBACK'); throw e; } return out; } };
}

test('Worker parity: cookie-only browser, native Bearer, CAS, reuse device-only, idle', async () => {
  const worker = await import('../worker/src/index.js');
  const db = createFakeD1();
  const env = { DB: db, ADMIN_EMAIL: 'admin@session.test', ADMIN_PASSWORD: 'admin-password-123' };
  const req = async (pathname, { method = 'GET', token, body, headers = {} } = {}) => {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    }), env);
    return { status: response.status, data: await response.json(), headers: response.headers };
  };
  const browser = await req('/api/auth/register', { method: 'POST', headers: { Origin: 'https://ingobia.pages.dev' },
    body: { role: 'customer', name: 'متصفح', phone: '01066660009', password: 'password123', gender: 'female' } });
  assert.equal(browser.status, 201, JSON.stringify(browser.data));
  assert.equal(browser.data.refreshToken, undefined, 'no refresh in browser JSON');
  const refreshCookie = cookieFrom(browser.headers, '__Host-ingobia_refresh');
  assert.ok(refreshCookie);
  assert.match(browser.headers.get('set-cookie'), /__Host-ingobia_refresh=[^;]+; HttpOnly; Path=\/; Max-Age=\d+; SameSite=Lax; Secure/);
  const cookieRefresh = await req('/api/auth/refresh', { method: 'POST', body: {}, headers: { Cookie: refreshCookie, Origin: 'https://ingobia.pages.dev' } });
  assert.equal(cookieRefresh.status, 200, JSON.stringify(cookieRefresh.data));
  assert.equal(cookieRefresh.data.refreshToken, undefined);
  const browserSessionCookie = cookieFrom(cookieRefresh.headers, '__Host-ingobia_session');
  assert.ok(browserSessionCookie, 'access credential is the HttpOnly cookie');

  const native = await req('/api/auth/login', { method: 'POST', headers: NATIVE, body: { identifier: '01066660009', password: 'password123' } });
  assert.ok(native.data.refreshToken, 'native JSON carries refresh');
  const [a, b] = await Promise.all([
    req('/api/auth/refresh', { method: 'POST', headers: NATIVE, body: { refreshToken: native.data.refreshToken } }),
    req('/api/auth/refresh', { method: 'POST', headers: NATIVE, body: { refreshToken: native.data.refreshToken } }),
  ]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409], 'Worker CAS single winner');
  const winner = a.status === 200 ? a : b;
  // Replay after grace revokes this device only; browser session survives.
  db.sqlite.prepare('UPDATE sessions SET last_seen_at=? WHERE token_hash=?')
    .run(new Date(Date.now() - 5 * 60000).toISOString(), sha256(winner.data.token));
  assert.equal((await req('/api/auth/refresh', { method: 'POST', headers: NATIVE, body: { refreshToken: native.data.refreshToken } })).status, 401);
  assert.equal((await req('/api/me', { token: winner.data.token })).status, 401, 'device revoked');
  assert.equal((await req('/api/me', { headers: { Cookie: browserSessionCookie } })).status, 200, 'other device untouched');

  // Idle expiry enforced on authenticate + refresh.
  db.sqlite.prepare('UPDATE sessions SET last_seen_at=?, expires_at=? WHERE token_hash=?')
    .run(daysAgo(31), daysAgo(1), sha256(browserSessionCookie.split('=')[1]));
  assert.equal((await req('/api/me', { headers: { Cookie: browserSessionCookie } })).status, 401);
  const rotatedCookie = cookieFrom(cookieRefresh.headers, '__Host-ingobia_refresh');
  assert.equal((await req('/api/auth/refresh', { method: 'POST', body: {}, headers: { Cookie: rotatedCookie } })).status, 401);
});

test('frontend + Android: no web localStorage refresh, Keystore plugin wired', () => {
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  assert.doesNotMatch(app, /safeStorageSet\(REFRESH_TOKEN_KEY/, 'refresh never written to localStorage');
  assert.match(app, /registerPlugin\?\.\('SecureSession'\)/);
  assert.match(app, /body: isNativeClient\(\) \? \{ refreshToken: state\.refreshToken \|\| '' \} : \{\}/, 'web refresh is cookie-only');
  assert.match(app, /error\?\.status === 409 && attempt === 0/, 'rotation conflict retries instead of signing out');
  const plugin = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/captainingobia/app/SecureSessionPlugin.java'), 'utf8');
  assert.match(plugin, /AndroidKeyStore/);
  assert.match(plugin, /AES\/GCM\/NoPadding/);
  const main = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/captainingobia/app/MainActivity.java'), 'utf8');
  assert.match(main, /registerPlugin\(SecureSessionPlugin\.class\)/);
});

test('Android session save: synchronous commit, awaited once, failure surfaced', () => {
  const plugin = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/captainingobia/app/SecureSessionPlugin.java'), 'utf8');
  // No fire-and-forget apply(): success is reported only after commit()
  // confirms the write reached disk, for set, remove and corrupt cleanup.
  assert.doesNotMatch(plugin, /\.apply\(\)/, 'no async apply() in SecureSessionPlugin');
  assert.match(plugin, /if \(!prefs\(\)\.edit\(\)\.putString\(key, encrypt\(value\)\)\.commit\(\)\) \{\s*call\.reject\("secure store write failed"\);/);
  assert.match(plugin, /if \(!prefs\(\)\.edit\(\)\.remove\(key\)\.commit\(\)\) \{\s*call\.reject\("secure store remove failed"\);/);
  assert.match(plugin, /if \(!prefs\(\)\.edit\(\)\.remove\(key\)\.commit\(\)\) \{\s*call\.reject\("secure store cleanup failed"\);/);

  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  // persistAuthTokens awaits the Keystore write and folds its result into
  // the returned persisted flag instead of firing and forgetting.
  assert.match(app, /async function persistAuthTokens\(data\)/);
  assert.match(app, /const stored = await secureStoreSet\(REFRESH_TOKEN_KEY, state\.refreshToken\);\s*if \(stored\) safeStorageRemove\(REFRESH_TOKEN_KEY\);\s*persisted = stored && persisted;/);
  assert.doesNotMatch(app, /secureStoreSet\(REFRESH_TOKEN_KEY, state\.refreshToken\)\s*\.then\(/, 'no un-awaited Keystore write');
  // Exactly one persistence per auth response: apiOnce awaits and records
  // the outcome; adoptAuthResult reuses it instead of writing again.
  assert.match(app, /data\.sessionPersisted = await persistAuthTokens\(data\);/);
  assert.match(app, /async function adoptAuthResult\(result\) \{\s*\/\/ apiOnce already persisted[\s\S]*?typeof result\?\.sessionPersisted === 'boolean'\s*\? result\.sessionPersisted\s*: await persistAuthTokens\(result\);/);
  // Sign-in, refresh and role switch all await adoption before success.
  assert.ok((app.match(/await adoptAuthResult\(/g) || []).length >= 3, 'auth/refresh/role-switch await persist');
  // Keystore failure is surfaced on each path, never silent false success.
  assert.match(app, /تعذر حفظ الجلسة على الجهاز؛ ممكن تحتاج تسجل دخولك تاني بعد قفل التطبيق\./, 'refresh warns on persist failure');
  assert.match(app, /دخلت حسابك، لكن تعذر حفظ الجلسة بعد إعادة الفتح\./, 'sign-in warns on persist failure');
  assert.match(app, /اتبدل الوضع، لكن تعذر حفظ الجلسة بعد إعادة الفتح\./, 'role switch warns on persist failure');
});


test('Node logout after rotation deletes by prev_refresh_hash; stable session id survives rotation', async (t) => {
  const { req, register } = await nodeSetup(t);
  const deviceA = await register('01066660021', NATIVE);
  const deviceB = await req('/api/auth/login', { method: 'POST', headers: NATIVE,
    body: { identifier: '01066660021', password: 'password123' } });
  assert.equal(deviceB.status, 200);
  const before = await req('/api/me/sessions', { token: deviceA.data.token });
  const currentBefore = before.data.sessions.find((s) => s.current);
  assert.match(currentBefore.id, /^[a-f0-9]{32}$/, 'stable 32-char session id issued');

  const rotatedA = await req('/api/auth/refresh', { method: 'POST', headers: NATIVE,
    body: { refreshToken: deviceA.data.refreshToken } });
  assert.equal(rotatedA.status, 200);
  const after = await req('/api/me/sessions', { token: rotatedA.data.token });
  assert.equal(after.data.sessions.find((s) => s.current).id, currentBefore.id,
    'session id unchanged by rotation');

  // Logout composed before the rotation presents the old access token and
  // the now-previous refresh credential: it must still delete device A.
  const logout = await req('/api/auth/logout', { method: 'POST', token: deviceA.data.token, headers: NATIVE,
    body: { refreshToken: deviceA.data.refreshToken } });
  assert.equal(logout.status, 200);
  assert.equal((await req('/api/me', { token: rotatedA.data.token })).status, 401,
    'rotated session deleted via prev_refresh_hash');
  assert.equal((await req('/api/auth/refresh', { method: 'POST', headers: NATIVE,
    body: { refreshToken: rotatedA.data.refreshToken } })).status, 401, 'rotated refresh cannot resurrect');
  assert.equal((await req('/api/auth/refresh', { method: 'POST', headers: NATIVE,
    body: { refreshToken: deviceB.data.refreshToken } })).status, 200, 'other device untouched');

  // Delete-by-id using the id captured before a later rotation.
  const user2 = await register('01066660022', NATIVE);
  const listed = await req('/api/me/sessions', { token: user2.data.token });
  const stableId = listed.data.sessions.find((s) => s.current).id;
  const rotated2 = await req('/api/auth/refresh', { method: 'POST', headers: NATIVE,
    body: { refreshToken: user2.data.refreshToken } });
  assert.equal(rotated2.status, 200);
  const removed = await req(`/api/me/sessions/${stableId}`, { method: 'DELETE', token: rotated2.data.token });
  assert.equal(removed.status, 200, JSON.stringify(removed.data));
  assert.equal((await req('/api/me', { token: rotated2.data.token })).status, 401,
    'pre-rotation session id deletes the rotated row');

  // Legacy 16-char token-prefix ids still delete.
  const user3 = await register('01066660023', NATIVE);
  const legacyId = sha256(user3.data.token).slice(0, 16);
  assert.equal((await req(`/api/me/sessions/${legacyId}`, { method: 'DELETE', token: user3.data.token })).status, 200);
  assert.equal((await req('/api/me', { token: user3.data.token })).status, 401);
});

test('Worker logout after rotation deletes by prev_refresh_hash; stable session id survives rotation', async () => {
  const worker = await import('../worker/src/index.js');
  const db = createFakeD1();
  const env = { DB: db, ADMIN_EMAIL: 'admin@session.test', ADMIN_PASSWORD: 'admin-password-123' };
  const req = async (pathname, { method = 'GET', token, body, headers = {} } = {}) => {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    }), env);
    return { status: response.status, data: await response.json(), headers: response.headers };
  };
  const deviceA = await req('/api/auth/register', { method: 'POST', headers: NATIVE,
    body: { role: 'customer', name: 'جهاز', phone: '01066660024', password: 'password123', gender: 'male' } });
  assert.equal(deviceA.status, 201, JSON.stringify(deviceA.data));
  const deviceB = await req('/api/auth/login', { method: 'POST', headers: NATIVE,
    body: { identifier: '01066660024', password: 'password123' } });
  assert.equal(deviceB.status, 200);
  const before = await req('/api/me/sessions', { token: deviceA.data.token });
  const stableId = before.data.sessions.find((s) => s.current).id;
  assert.match(stableId, /^[a-f0-9]{32}$/);
  const rotatedA = await req('/api/auth/refresh', { method: 'POST', headers: NATIVE,
    body: { refreshToken: deviceA.data.refreshToken } });
  assert.equal(rotatedA.status, 200);
  const after = await req('/api/me/sessions', { token: rotatedA.data.token });
  assert.equal(after.data.sessions.find((s) => s.current).id, stableId, 'Worker session id stable');

  const logout = await req('/api/auth/logout', { method: 'POST', token: deviceA.data.token, headers: NATIVE,
    body: { refreshToken: deviceA.data.refreshToken } });
  assert.equal(logout.status, 200);
  assert.equal((await req('/api/me', { token: rotatedA.data.token })).status, 401,
    'Worker rotated session deleted via prev_refresh_hash');
  assert.equal((await req('/api/auth/refresh', { method: 'POST', headers: NATIVE,
    body: { refreshToken: deviceB.data.refreshToken } })).status, 200, 'Worker other device untouched');

  const user2 = await req('/api/auth/register', { method: 'POST', headers: NATIVE,
    body: { role: 'customer', name: 'جهاز٢', phone: '01066660025', password: 'password123', gender: 'female' } });
  const listed = await req('/api/me/sessions', { token: user2.data.token });
  const id2 = listed.data.sessions.find((s) => s.current).id;
  const rotated2 = await req('/api/auth/refresh', { method: 'POST', headers: NATIVE,
    body: { refreshToken: user2.data.refreshToken } });
  assert.equal(rotated2.status, 200);
  assert.equal((await req(`/api/me/sessions/${id2}`, { method: 'DELETE', token: rotated2.data.token })).status, 200);
  assert.equal((await req('/api/me', { token: rotated2.data.token })).status, 401,
    'Worker pre-rotation id deletes rotated row');
  const migration = fs.readFileSync(path.join(root, 'worker/migrations/0025_stable_session_id.sql'), 'utf8');
  assert.match(migration, /ADD COLUMN session_id/);
  assert.match(migration, /idx_sessions_session_id/);
});

test('frontend logout: no silent success, Keystore deletion awaited everywhere, coarse location declared', () => {
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  // secureStoreRemove reports success/failure; missing plugin is failure.
  assert.match(app, /async function secureStoreRemove\(key\) \{[\s\S]*?if \(!plugin\) return false;[\s\S]*?await plugin\.remove\(\{ key \}\); return true; \} catch \{ return false; \}/);
  // clearSessionLocal is async, awaits Keystore deletion, returns outcome.
  assert.match(app, /async function clearSessionLocal\(\) \{\s*cancelGeolocationRequests\(\);[\s\S]*?const secureRemoved = !isNativeClient\(\) \|\| await secureStoreRemove\(REFRESH_TOKEN_KEY\);[\s\S]*?return secureRemoved;\n\}/);
  // Every call site awaits it; no fire-and-forget clear remains.
  // refresh-rejected, logout, delete-account, definitive-401 and
  // download-401 call sites: every call is awaited, none fire-and-forget.
  assert.equal((app.match(/await clearSessionLocal\(\)/g) || []).length,
    (app.match(/clearSessionLocal\(\)/g) || []).length - 1,
    'every clearSessionLocal call site awaits clear');
  assert.doesNotMatch(app, /^\s*clearSessionLocal\(\);/m, 'no un-awaited clearSessionLocal call');
  // Logout: native refresh presented; transient failure signs out
  // locally with a tombstone, never silent session resurrection.
  const logout = app.slice(app.indexOf("if (action === 'logout')"), app.indexOf("if (action === 'search-places')"));
  assert.match(logout, /body: isNativeClient\(\) \? \{ refreshToken: state\.refreshToken \|\| '' \} : \{\}/);
  assert.doesNotMatch(logout, /api\('\/api\/auth\/logout'[^)]*\)\.catch\(\(\) => \{\}\)/, 'logout API failure not swallowed');
  // Owner defect 2027-01-01: transient failure must not trap the user
  // signed in. Failure tombstones a pending server logout, clears
  // locally, and boot finishes the server logout before any restore.
  assert.doesNotMatch(logout, /لسه مسجل دخولك/);
  assert.match(logout, /safeStorageSet\(LOGOUT_PENDING_KEY, '1'\)/);
  assert.ok(logout.indexOf('LOGOUT_PENDING_KEY') < logout.indexOf('await clearSessionLocal()'),
    'tombstone set before local clear');
  assert.match(app, /path === '\/api\/auth\/logout'\)[\s\S]{0,200}service_unavailable/, 'logout gets one quiet transient retry');
  const boot = app.slice(app.indexOf('async function boot()'), app.indexOf('async function loadMe'));
  assert.ok(boot.indexOf('LOGOUT_PENDING_KEY') < boot.indexOf('loadMe({ retries: 2 })'),
    'pending logout finishes before session restore');
  assert.match(app, /user: safeStorageGet\(LOGOUT_PENDING_KEY\) \? null : cachedProfile/, 'no signed-in paint after pending logout');
  assert.match(logout, /خرجت من حسابك، لكن تعذر حذف جلسة الجهاز من التخزين الآمن/);
  assert.match(app, /اتحذف حسابك، لكن تعذر حذف جلسة الجهاز من التخزين الآمن/, 'delete-account surfaces Keystore failure');
  assert.match(app, /انتهت الجلسة، لكن تعذر حذفها من التخزين الآمن على الجهاز/, 'refresh-rejected surfaces Keystore failure');
  const manifest = fs.readFileSync(path.join(root, 'android/app/src/main/AndroidManifest.xml'), 'utf8');
  assert.match(manifest, /android\.permission\.ACCESS_COARSE_LOCATION/);
  assert.match(manifest, /android\.permission\.ACCESS_FINE_LOCATION/);
});
