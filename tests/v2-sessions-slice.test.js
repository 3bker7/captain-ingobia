'use strict';
// v2 my sessions/devices: server routes and the v2 card already
// listed sessions, but closing one or the others fired on the
// first tap with no in-card confirmation and no «؟», and there
// was no close-all (including the current device). This adds
// confirmation + help in v2 and a server revoke-all (Node+Worker)
// that really deletes every session, current included.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../src/server');

const root = path.join(__dirname, '..');
const copy = require(path.join(root, 'public/v2/copy.js'));
const app = fs.readFileSync(path.join(root, 'public/v2/app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/v2/styles.css'), 'utf8');
const parity = fs.readFileSync(path.join(root, 'docs/V2-PARITY-AUDIT-AR.md'), 'utf8');

test('v2 sessions UI: help, in-card confirmation, close-all, no secrets', () => {
  const block = app.slice(app.indexOf('var acctState = {'),
    app.indexOf('var exportBtn = acctRegion.querySelector'));
  // Existing routes plus the new close-all; no token material shown.
  assert.ok(block.includes("api('/api/me/sessions')"));
  assert.ok(block.includes("api('/api/me/sessions/revoke-others'"));
  assert.ok(block.includes("api('/api/me/sessions/revoke-all'"));
  assert.ok(!/tokenHash|refreshHash|sessionToken/.test(block));
  // Help «؟» two lines; current device marked.
  assert.match(copy['acct.sessionsHelpA'], /الأجهزة اللي حسابك داخل عليها/);
  assert.match(copy['acct.sessionsHelpB'], /جهازك ده مميز/);
  assert.ok(block.includes('acct.sessionsHelpQ'));
  assert.ok(block.includes('acct.sessionCurrent'));
  // First tap only opens confirmation; the DELETE fires from the
  // confirm button, never from the first tap.
  assert.match(block, /s\.sessionConfirm = el\.getAttribute\('data-session-close'\)/);
  assert.ok(block.includes('data-session-close-confirm'));
  assert.match(copy['acct.sessionCloseConfirm'], /متأكد؟ هتخرج من الجهاز ده/);
  assert.match(block, /s\.sessionConfirm = 'others'/);
  assert.match(block, /s\.sessionConfirm = 'all'/);
  assert.match(copy['acct.revokeAllConfirm'], /بما فيها جهازك ده/);
  assert.match(copy['acct.revokeOthersConfirm'], /جهازك ده هيفضل داخل/);
  // Loading is not empty; failure shows no fake success.
  assert.match(copy['acct.sessionsLoading'], /جاري التحميل، يرجى الانتظار/);
  assert.ok(block.includes('acct.sessionsError'));
  assert.ok(block.includes('acct.sessionFailed'));
  // Close-all success clears the local session only after the
  // server confirmed.
  assert.match(block, /revoke-all[\s\S]*clearLocalSession\(\)/);
  // Touch targets: ghost buttons are >=48px.
  assert.match(css, /\.ghost-btn\{[^}]*min-height:48px/);
  assert.match(parity, /جلساتي وأجهزتي في \/v2\//);
});

let sequence = 0;
async function scenario(world, kind) {
  const { req, register } = world;
  sequence += 1;
  const user = await register('customer', `عميل جلسات ${kind} ${sequence}`);
  const other = await register('customer', `عميل تاني ${kind} ${sequence}`);
  // Second device for the same account.
  const second = await req('/api/auth/login', {
    method: 'POST',
    body: { identifier: user.email, password: user.password },
  });
  assert.equal(second.status, 200, JSON.stringify(second.data));

  // Guest cannot list or revoke.
  assert.equal((await req('/api/me/sessions')).status, 401);
  assert.equal((await req('/api/me/sessions/revoke-all',
    { method: 'POST', body: {} })).status, 401);

  // List: two sessions, exactly one current, no secret material.
  let res = await req('/api/me/sessions', { token: user.token });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.sessions.length, 2);
  assert.equal(res.data.sessions.filter((s) => s.current).length, 1);
  for (const secret of ['token_hash', 'refresh_hash', user.token, second.data.token]) {
    assert.ok(!res.text.includes(secret), `${kind}: sessions leaked ${secret}`);
  }
  const otherSession = res.data.sessions.find((s) => !s.current);

  // A stranger cannot close someone else's session.
  assert.equal((await req(`/api/me/sessions/${otherSession.id}`,
    { method: 'DELETE', token: other.token })).status, 404);

  // Close one: that device is really out, current stays in.
  res = await req(`/api/me/sessions/${otherSession.id}`,
    { method: 'DELETE', token: user.token });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal((await req('/api/me', { token: second.data.token })).status, 401);
  assert.equal((await req('/api/me', { token: user.token })).status, 200);

  // Revoke-others keeps the current device.
  const third = await req('/api/auth/login', {
    method: 'POST',
    body: { identifier: user.email, password: user.password },
  });
  assert.equal(third.status, 200, JSON.stringify(third.data));
  res = await req('/api/me/sessions/revoke-others',
    { method: 'POST', token: user.token, body: {} });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.revoked, 1);
  assert.equal((await req('/api/me', { token: third.data.token })).status, 401);
  assert.equal((await req('/api/me', { token: user.token })).status, 200);

  // Revoke-all includes the current device: afterwards the
  // presented token is dead server-side, not just hidden in UI.
  const fourth = await req('/api/auth/login', {
    method: 'POST',
    body: { identifier: user.email, password: user.password },
  });
  assert.equal(fourth.status, 200, JSON.stringify(fourth.data));
  res = await req('/api/me/sessions/revoke-all',
    { method: 'POST', token: user.token, body: {} });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.revoked, 2);
  assert.equal((await req('/api/me', { token: user.token })).status, 401);
  assert.equal((await req('/api/me', { token: fourth.data.token })).status, 401);
  // The other account is untouched.
  assert.equal((await req('/api/me', { token: other.token })).status, 200);
}

async function nodeWorld(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-v2-sess-'));
  const dbPath = path.join(dir, 'test.sqlite');
  const server = createApp({ dbPath, allowDevAdminBootstrap: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (route, { method = 'GET', token, body } = {}) => {
    const res = await fetch(base + route, {
      method,
      headers: { 'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, data: JSON.parse(text || '{}'), text };
  };
  const register = async (role, name) => {
    sequence += 1;
    const phone = `010${String(79000000 + sequence)}`;
    const email = `v2sess-${sequence}@example.test`;
    const password = 'password-12345';
    const result = await req('/api/auth/register', {
      method: 'POST',
      body: { role, name, phone, gender: 'male', email, password },
    });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    return { ...result.data, phone, email, password };
  };
  return { req, register };
}

function createFakeD1() {
  const { DatabaseSync } = require('node:sqlite');
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8'));
  const wrap = (sql, params = []) => {
    const stmt = sqlite.prepare(sql);
    return {
      sql, params,
      bind(...next) { return wrap(sql, next); },
      async run() { const r = stmt.run(...params); return { meta: { changes: Number(r.changes) } }; },
      async first() { return stmt.get(...params) || null; },
      async all() { return { results: stmt.all(...params) }; },
    };
  };
  return {
    sqlite,
    prepare: (sql) => wrap(sql),
    async batch(statements) {
      sqlite.exec('BEGIN');
      try {
        const results = [];
        for (const s of statements) results.push(await s.run());
        sqlite.exec('COMMIT');
        return results;
      } catch (error) { sqlite.exec('ROLLBACK'); throw error; }
    },
  };
}

async function workerWorld() {
  const worker = (await import('../worker/src/index.js')).default;
  const db = createFakeD1();
  const env = { DB: db, ADMIN_EMAIL: 'admin@v2sess.test',
    ADMIN_PASSWORD: 'admin-password-123' };
  const req = async (route, { method = 'GET', token, body } = {}) => {
    const res = await worker.fetch(new Request('https://api.example.com' + route, {
      method,
      headers: { 'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    }), env, { waitUntil() {} });
    const text = await res.text();
    return { status: res.status, data: JSON.parse(text || '{}'), text };
  };
  const register = async (role, name) => {
    sequence += 1;
    const phone = `010${String(79100000 + sequence)}`;
    const email = `v2sess-w-${sequence}@example.test`;
    const password = 'password-12345';
    const result = await req('/api/auth/register', {
      method: 'POST',
      body: { role, name, phone, gender: 'male', email, password },
    });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    return { ...result.data, phone, email, password };
  };
  return { req, register };
}

test('v2 sessions server: Node list/close-one/others/all really revoke', async (t) => {
  await scenario(await nodeWorld(t), 'node');
});

test('v2 sessions server: Worker list/close-one/others/all really revoke', async () => {
  await scenario(await workerWorld(), 'worker');
});
