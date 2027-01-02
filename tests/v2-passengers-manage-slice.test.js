'use strict';
// v2 saved-passenger management slice: the owner-only server routes
// already existed (GET/POST/DELETE /api/me/passengers, customer role,
// owner=self, server cap + duplicate merge) and v2 could pick a saved
// passenger in وصلني but not manage the list. This adds the account
// list with add and delete-with-confirm; no new server logic.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');

const root = path.join(__dirname, '..');
const copy = require(path.join(root, 'public/v2/copy.js'));
const app = fs.readFileSync(path.join(root, 'public/v2/app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/v2/styles.css'), 'utf8');
const index = fs.readFileSync(path.join(root, 'public/v2/index.html'), 'utf8');
const parity = fs.readFileSync(path.join(root, 'docs/V2-PARITY-AUDIT-AR.md'), 'utf8');

test('v2 passengers UI: account list, add, confirm delete, honest states', () => {
  const block = app.slice(app.indexOf('var passengersManageState'),
    app.indexOf('/* Captain application'));
  assert.equal(copy['passengers.title'], 'ركابي المحفوظين');
  assert.match(index, /id="passengersRegion"/);
  // Customer-only entry from the account; server route is customer-role.
  assert.match(app, /user\.role === 'customer'[\s\S]{0,160}accountPassengers/);
  assert.match(block, /currentUser\.role !== 'customer'/);
  // Existing owner-only routes only.
  for (const route of ["api('/api/me/passengers')",
    "api('/api/me/passengers', {", "method: 'POST'",
    "'/api/me/passengers/'", "method: 'DELETE'"]) {
    assert.ok(block.includes(route), route);
  }
  // State priority error -> loading -> empty -> content, honest copy.
  assert.match(block, /pickState\(\{\s*error: Boolean\(s\.error\) && !s\.rows,\s*loading: s\.loading && !s\.rows,\s*empty: Boolean\(s\.rows && !s\.rows\.length\)/);
  assert.match(copy['passengers.loading'], /جاري التحميل، يرجى الانتظار/);
  for (const key of ['passengers.helpQ', 'passengers.helpA', 'passengers.helpB',
    'passengers.emptyTitle', 'passengers.add', 'passengers.name',
    'passengers.relationship', 'passengers.gender', 'passengers.genderHint',
    'passengers.phone', 'passengers.save', 'passengers.saving',
    'passengers.saved', 'passengers.merged', 'passengers.deleted',
    'passengers.deleteTitle', 'passengers.deleteWarn', 'passengers.limit',
    'passengers.failed', 'passengers.needName', 'passengers.needGender',
    'passengers.needPhone']) {
    assert.ok(copy[key], key);
    assert.ok(block.includes(key), key);
  }
  // Delete needs the in-card confirmation first.
  assert.match(block, /data-passenger-delete-confirm/);
  assert.match(block, /confirmDeleteId/);
  // Duplicate merge and cap are the server's answer, shown honestly;
  // no invented cap in the UI.
  assert.match(block, /data\.duplicatePrevented/);
  assert.match(block, /err\.code === 'saved_passenger_limit'/);
  assert.ok(!/length\s*>=\s*20/.test(block));
  // Rows/form tied to the loading account; cleared on change/logout,
  // and a change refreshes the order-step chips cache.
  assert.match(block, /s\.ownerId !== ownerId/);
  assert.match(app, /passengersManageState\.rows = null; passengersManageState\.ownerId = '';/);
  assert.match(block, /savedPassengersState\.rows = s\.rows;/);
  // Relationship picks the actual rider gender for son/husband/daughter/wife.
  assert.match(block, /relationship === 'son' \|\| s\.form\.relationship === 'husband'/);
  // Touch targets reuse the 48px place actions/chips.
  assert.match(css, /\.place-actions \.ghost-btn\{[^}]*min-height:48px/);
  assert.match(css, /\.chip\{\s*min-height:48px/);
  assert.match(parity, /إدارة الركاب المحفوظين في الحساب/);
});

async function nodeWorld() {
  const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (route, { method = 'GET', token, body } = {}) => {
    const res = await fetch(base + route, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
  return { req, close: () => new Promise((resolve) => server.close(resolve)) };
}

function createFakeD1() {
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
    prepare: (sql) => wrap(sql),
    async batch(statements) {
      const results = [];
      sqlite.exec('BEGIN');
      try {
        for (const statement of statements) results.push(await statement.run());
        sqlite.exec('COMMIT');
      } catch (error) { sqlite.exec('ROLLBACK'); throw error; }
      return results;
    },
  };
}

async function workerWorld() {
  const worker = (await import('../worker/src/index.js')).default;
  const env = {
    DB: createFakeD1(), ADMIN_EMAIL: 'admin@prefs.test',
    ADMIN_PASSWORD: 'admin-password-123', CORS_ORIGIN: 'https://ingobia.pages.dev',
  };
  const req = async (route, { method = 'GET', token, body } = {}) => {
    const res = await worker.fetch(new Request('https://api.example.com' + route, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    }), env, { waitUntil() {} });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
  return { req, close: async () => {} };
}

let sequence = 0;
async function register(req) {
  sequence += 1;
  const result = await req('/api/auth/register', {
    method: 'POST',
    body: {
      role: 'customer', gender: 'male', name: `عميل ركاب ${sequence}`,
      phone: `010${String(63000000 + sequence)}`,
      password: 'password123',
    },
  });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result.data;
}

async function scenario(runtime, world) {
  const { req } = world;
  const guest = await req('/api/me/passengers');
  assert.ok([401, 403].includes(guest.status), `${runtime}: guest ${guest.status}`);
  const owner = await register(req);
  const other = await register(req);
  let result = await req('/api/me/passengers', { token: owner.token });
  assert.equal(result.status, 200, runtime);
  assert.deepEqual(result.data.passengers, [], runtime);
  // Invalid rows are refused and nothing is saved.
  for (const body of [
    { name: 'أ', relationship: 'son', gender: 'male' },
    { name: 'ابني الكبير', relationship: 'cousin', gender: 'male' },
    { name: 'ابني الكبير', relationship: 'son' },
    { name: 'ابني الكبير', relationship: 'son', gender: 'male', phone: '123' },
  ]) {
    const bad = await req('/api/me/passengers', {
      method: 'POST', token: owner.token, body,
    });
    assert.equal(bad.status, 422, `${runtime}: ${JSON.stringify(body)}`);
  }
  result = await req('/api/me/passengers', {
    method: 'POST', token: owner.token,
    body: { name: 'ابني الكبير', relationship: 'son', gender: 'male', phone: '01012345678' },
  });
  assert.equal(result.status, 201, `${runtime}: ${JSON.stringify(result.data)}`);
  const passengerId = result.data.passenger.id;
  assert.ok(passengerId, runtime);
  // Same passenger again merges instead of duplicating.
  result = await req('/api/me/passengers', {
    method: 'POST', token: owner.token,
    body: { name: 'ابني الكبير', relationship: 'son', gender: 'male', phone: '01012345678' },
  });
  assert.equal(result.status, 200, runtime);
  assert.equal(result.data.duplicatePrevented, true, runtime);
  result = await req('/api/me/passengers', { token: owner.token });
  assert.equal(result.data.passengers.length, 1, runtime);
  // Another account sees none of it and cannot delete it.
  result = await req('/api/me/passengers', { token: other.token });
  assert.deepEqual(result.data.passengers, [], `${runtime}: other isolated`);
  result = await req(`/api/me/passengers/${passengerId}`, {
    method: 'DELETE', token: other.token,
  });
  assert.equal(result.status, 404, `${runtime}: other delete refused`);
  result = await req(`/api/me/passengers/${passengerId}`, {
    method: 'DELETE', token: owner.token,
  });
  assert.equal(result.status, 200, runtime);
  result = await req('/api/me/passengers', { token: owner.token });
  assert.deepEqual(result.data.passengers, [], runtime);
}

test('saved passenger contracts on Node', async () => {
  const world = await nodeWorld();
  try { await scenario('node', world); } finally { await world.close(); }
});

test('saved passenger contracts on Worker', async () => {
  const world = await workerWorld();
  try { await scenario('worker', world); } finally { await world.close(); }
});
