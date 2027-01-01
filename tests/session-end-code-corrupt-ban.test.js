'use strict';
// ChatGPT source review 2027-01-01, second batch:
// (1) refreshSession() cleared the local session on ANY 401/403; a 403
// origin_not_allowed rejects the request origin and proves nothing
// about the session, so only a session-end code may clear it.
// (2) reactivateIfBanExpired(): a corrupt ban_until parses to NaN and
// NaN > now is false, which reactivated a banned account. Only a valid
// past date lifts a ban; corrupt stays suspended and is audited once.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');
let seq = 77000000;
const phone = () => `010${String(seq++).slice(-8)}`;

function fakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8'));
  const prepare = (sql) => {
    let params = [];
    const statement = {
      bind(...values) { params = values.map((v) => (v === undefined ? null : v)); return statement; },
      async first() { return sqlite.prepare(sql).get(...params) || null; },
      async all() { return { results: sqlite.prepare(sql).all(...params) }; },
      async run() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
      _runSync() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
    };
    return statement;
  };
  return { sqlite, prepare, async batch(statements) {
    sqlite.exec('BEGIN IMMEDIATE');
    try { const r = statements.map((s) => s._runSync()); sqlite.exec('COMMIT'); return r; }
    catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  } };
}

async function setup(kind, t) {
  let req; let sqlite;
  if (kind === 'node') {
    const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(async () => { await new Promise((r) => server.close(r)); });
    const base = `http://127.0.0.1:${server.address().port}`;
    req = async (pathname, { method = 'GET', token, body, headers = {} } = {}) => {
      const response = await fetch(`${base}${pathname}`, { method,
        headers: { 'Content-Type': 'application/json', ...headers,
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined });
      return { status: response.status, data: await response.json() };
    };
    sqlite = server.db;
  } else {
    const worker = await import('../worker/src/index.js');
    const db = fakeD1(); sqlite = db.sqlite;
    const env = { DB: db, ADMIN_EMAIL: 'admin@corrupt-ban.test', ADMIN_PASSWORD: 'admin-password-123', DELIVERY_CODE_SECRET: 'corrupt-ban-secret' };
    req = async (pathname, { method = 'GET', token, body, headers = {} } = {}) => {
      const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, { method,
        headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev', ...headers,
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined }), env);
      return { status: response.status, data: await response.json() };
    };
  }
  return { req, sqlite };
}

test('frontend: refresh clears session only on a session-end code', () => {
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  const set = app.match(/const SESSION_END_CODES = new Set\(\[([^\]]+)\]\)/);
  assert.ok(set, 'SESSION_END_CODES defined');
  for (const code of ['session_expired', 'session_revoked', 'account_banned']) {
    assert.ok(set[1].includes(`'${code}'`), code);
  }
  assert.ok(!set[1].includes('origin_not_allowed'), 'origin rejection never clears');
  assert.match(app, /if \(SESSION_END_CODES\.has\(error\?\.code\)\) \{\s*\n\s*const cleared = await clearSessionLocal\(\);/);
  assert.doesNotMatch(app, /error\?\.status === 401 \|\| error\?\.status === 403\) \{\s*\n\s*const cleared/);
});

for (const kind of ['node', 'worker']) {
  test(`${kind}: corrupt ban_until never reactivates, audited once, valid expiry still lifts`, async (t) => {
    const s = await setup(kind, t);
    const p = phone();
    let r = await s.req('/api/auth/register', { method: 'POST',
      body: { role: 'customer', name: 'محظور', phone: p, password: 'password123', gender: 'male' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    const userId = r.data.user.id;
    const login = () => s.req('/api/auth/login', { method: 'POST',
      body: { identifier: p, password: 'password123' } });

    s.sqlite.prepare("UPDATE users SET status='suspended', ban_until='not-a-date', ban_reason='اختبار' WHERE id=?").run(userId);
    s.sqlite.prepare('DELETE FROM sessions WHERE user_id=?').run(userId);
    r = await login();
    assert.equal(r.status, 403, `corrupt ban_until must not lift the ban: ${JSON.stringify(r.data)}`);
    r = await login();
    assert.equal(r.status, 403);
    const row = s.sqlite.prepare('SELECT status, ban_until FROM users WHERE id=?').get(userId);
    assert.equal(row.status, 'suspended');
    assert.equal(row.ban_until, 'not-a-date');
    assert.equal(s.sqlite.prepare(
      "SELECT COUNT(*) c FROM audit_log WHERE entity_id=? AND action='ban_until_corrupt'").get(userId).c, 1,
    'corrupt ban audited exactly once');
    assert.equal(s.sqlite.prepare(
      "SELECT COUNT(*) c FROM audit_log WHERE entity_id=? AND action='ban_expired_reactivated'").get(userId).c, 0);

    // A valid past date still reactivates exactly as before.
    s.sqlite.prepare('UPDATE users SET ban_until=? WHERE id=?')
      .run(new Date(Date.now() - 1000).toISOString(), userId);
    r = await login();
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(s.sqlite.prepare('SELECT status FROM users WHERE id=?').get(userId).status, 'active');
  });
}
