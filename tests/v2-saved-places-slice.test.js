'use strict';
// v2 saved places slice: «أماكني» in the account (list default-first,
// add/edit/delete-with-confirm/make-default, error→loading→empty→
// content) plus saved-place chips filling the order addresses.
// Server: GET/POST/default/DELETE existed; PATCH edit is new in both
// Node and Worker, owner-only, duplicate-address refused, pin dropped
// when the address text changes without a new pin.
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
const parity = fs.readFileSync(path.join(root, 'docs/V2-PARITY-AUDIT-AR.md'), 'utf8');

test('v2 places UI: account section, states, confirm delete, order chips', () => {
  const places = app.slice(app.indexOf('var placesState'),
    app.indexOf('/* Captain application'));
  // Customer-only entry from the account; server route is customer-role.
  assert.match(app, /user\.role === 'customer'[\s\S]{0,80}accountPlaces/);
  assert.equal(copy['places.title'], 'أماكني');
  // Real routes only, edit via the new PATCH.
  for (const route of ["api('/api/me/addresses')", "'/api/me/addresses/'",
    "method: editing ? 'PATCH' : 'POST'", "'/default'", "method: 'DELETE'"]) {
    assert.ok(places.includes(route), route);
  }
  // State priority error → loading → empty → content.
  assert.match(places, /pickState\(\{\s*error: Boolean\(s\.error\) && !s\.rows,\s*loading: s\.loading && !s\.rows,\s*empty: Boolean\(s\.rows && !s\.rows\.length\)/);
  assert.match(copy['places.loading'], /جاري التحميل، يرجى الانتظار/);
  // Delete needs the in-card confirmation first.
  assert.match(places, /data-place-delete-confirm/);
  assert.match(places, /confirmDeleteId/);
  // No invented cap in the UI: the server owns the limit.
  assert.ok(!/length\s*>=\s*20|>= 20|حد.*20/.test(places));
  // Chips fill pickup/dropoff from the owner's own rows only.
  assert.match(app, /placeChipsHtml\('pickupAddress'\)/);
  assert.match(app, /placeChipsHtml\('dropoffAddress'\)/);
  assert.match(app, /data-place-fill/);
  assert.match(places, /placesState\.ownerId === String\(currentUser\.id\)/);
  // Touch targets and small screens.
  assert.match(css, /\.place-actions \.ghost-btn\{[^}]*min-height:48px/);
  assert.match(css, /\.place-chip\{min-height:48px/);
  assert.match(css, /@media \(max-width:360px\)\{\.place-actions/);
  assert.match(parity, /أماكن محفوظة \| موجود/);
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
    DB: createFakeD1(), ADMIN_EMAIL: 'admin@places.test',
    ADMIN_PASSWORD: 'admin-password-123', ADMIN_NAME: 'Admin',
    DELIVERY_CODE_SECRET: 'saved-places-slice-secret-0123456789',
    CORS_ORIGIN: 'https://ingobia.pages.dev',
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
async function register(req, role) {
  sequence += 1;
  const result = await req('/api/auth/register', {
    method: 'POST',
    body: {
      name: `مستخدم أماكن ${sequence}`, phone: `010${String(40000000 + sequence)}`,
      password: 'password123', role, gender: 'male',
      ...(role === 'captain' ? { vehicleType: 'taxi', vehiclePlate: 'ABC123' } : {}),
    },
  });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result.data;
}

async function scenario(runtime, world) {
  const { req } = world;
  const owner = await register(req, 'customer');
  const other = await register(req, 'customer');
  const captain = await register(req, 'captain');

  // Add: first place becomes default; list is default-first.
  let result = await req('/api/me/addresses', {
    method: 'POST', token: owner.token,
    body: {
      label: 'البيت', kind: 'home', address: 'شارع الجمهورية، الزقازيق',
      notes: 'الدور التالت', lat: 30.5877, lng: 31.502, pinConfirmed: true,
    },
  });
  assert.equal(result.status, 201, `${runtime}: ${JSON.stringify(result.data)}`);
  const home = result.data.address;
  assert.equal(home.isDefault, true, runtime);
  result = await req('/api/me/addresses', {
    method: 'POST', token: owner.token,
    body: { label: 'الشغل', kind: 'work', address: 'طريق القاهرة، العاشر' },
  });
  assert.equal(result.status, 201, runtime);
  const work = result.data.address;
  assert.equal(work.isDefault, false, runtime);
  result = await req('/api/me/addresses', { token: owner.token });
  assert.deepEqual(result.data.addresses.map((a) => a.id), [home.id, work.id], runtime);

  // Edit: label/notes change, address text changes → old pin drops,
  // kind and default survive unsent.
  result = await req(`/api/me/addresses/${home.id}`, {
    method: 'PATCH', token: owner.token,
    body: { label: 'بيت العيلة', address: 'شارع البحر، الزقازيق', notes: 'بوابة زرقا' },
  });
  assert.equal(result.status, 200, `${runtime}: ${JSON.stringify(result.data)}`);
  assert.equal(result.data.address.label, 'بيت العيلة', runtime);
  assert.equal(result.data.address.notes, 'بوابة زرقا', runtime);
  assert.equal(result.data.address.kind, 'home', runtime);
  assert.equal(result.data.address.isDefault, true, runtime);
  assert.equal(result.data.address.lat, null, `${runtime}: stale pin must drop`);
  assert.equal(result.data.address.pinConfirmed, false, runtime);

  // Edit to another own place's address is refused, not merged away.
  result = await req(`/api/me/addresses/${work.id}`, {
    method: 'PATCH', token: owner.token,
    body: { label: 'الشغل', address: 'شارع البحر، الزقازيق' },
  });
  assert.equal(result.status, 422, runtime);

  // Validation and ownership: short label 422, other customer 404 on
  // edit/default/delete, captain role 403, guest list refused.
  result = await req(`/api/me/addresses/${home.id}`, {
    method: 'PATCH', token: owner.token,
    body: { label: 'ب', address: 'شارع البحر، الزقازيق' },
  });
  assert.equal(result.status, 422, runtime);
  for (const attempt of [
    { method: 'PATCH', token: other.token, body: { label: 'سرقة', address: 'عنوان تاني خالص' } },
    { method: 'POST', token: other.token, body: {} },
    { method: 'DELETE', token: other.token },
  ]) {
    const route = attempt.method === 'POST'
      ? `/api/me/addresses/${home.id}/default` : `/api/me/addresses/${home.id}`;
    result = await req(route, attempt);
    assert.equal(result.status, 404, `${runtime}: ${attempt.method} by non-owner`);
  }
  result = await req(`/api/me/addresses/${home.id}`, {
    method: 'PATCH', token: captain.token,
    body: { label: 'كابتن', address: 'عنوان الكابتن' },
  });
  assert.equal(result.status, 403, runtime);
  result = await req('/api/me/addresses', { token: other.token });
  assert.deepEqual(result.data.addresses, [], runtime);

  // Make default flips the list order; delete removes once, then 404.
  result = await req(`/api/me/addresses/${work.id}/default`, {
    method: 'POST', token: owner.token, body: {},
  });
  assert.equal(result.status, 200, runtime);
  result = await req('/api/me/addresses', { token: owner.token });
  assert.deepEqual(result.data.addresses.map((a) => a.id), [work.id, home.id], runtime);
  result = await req(`/api/me/addresses/${home.id}`, { method: 'DELETE', token: owner.token });
  assert.equal(result.status, 200, runtime);
  result = await req(`/api/me/addresses/${home.id}`, { method: 'DELETE', token: owner.token });
  assert.equal(result.status, 404, runtime);
  result = await req('/api/me/addresses', { token: owner.token });
  assert.deepEqual(result.data.addresses.map((a) => a.id), [work.id], runtime);
}

test('saved places end-to-end on Node', async () => {
  const world = await nodeWorld();
  try { await scenario('node', world); } finally { await world.close(); }
});

test('saved places end-to-end on Worker', async () => {
  const world = await workerWorld();
  try { await scenario('worker', world); } finally { await world.close(); }
});
