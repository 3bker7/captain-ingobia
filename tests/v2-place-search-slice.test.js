'use strict';
// v2 place-search slice: «دوّر على المكان بالاسم» for both order
// addresses. The server route already existed (signed-in, per-account
// cache, shared Nominatim gate, Egypt only, manual fallback) and the
// old UI reached it for the pickup place only; v2 had no way in.
// Picking a result sets address + unconfirmed pin, confirmed by the
// customer exactly like a GPS pin. No accuracy/arrival promise.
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

test('v2 place search UI: both addresses, honest states, confirmed pin', () => {
  const block = app.slice(app.indexOf('var placeSearchState'),
    app.indexOf('function geoAddressEdited'));
  assert.equal(copy['placeSearch.label'], 'دوّر على المكان بالاسم');
  assert.match(app, /placeSearchHtml\('pickup'\)/);
  assert.match(app, /placeSearchHtml\('dropoff'\)/);
  assert.match(app, /bindPlaceSearch\(orderRegion\)/);
  // Existing server route only, signed-in only, guest gets sign-in
  // offer plus manual entry instead of a dead box.
  assert.match(block, /\/api\/places\/search\?q=/);
  assert.match(block, /if \(!currentUser\)/);
  assert.match(block, /data-place-search-signin/);
  assert.ok(!/nominatim\.openstreetmap\.org/.test(app), 'no direct upstream call');
  assert.ok(!/google.*maps|maps\.google/i.test(app));
  // Honest states for every answer the server can give.
  for (const key of ['placeSearch.loading', 'placeSearch.needQuery',
    'placeSearch.tooLong', 'placeSearch.none', 'placeSearch.busy',
    'placeSearch.unavailable', 'placeSearch.failed',
    'placeSearch.chosen', 'placeSearch.helpQ', 'placeSearch.helpA',
    'placeSearch.helpB', 'placeSearch.kmStraight']) {
    assert.ok(copy[key], key);
    assert.ok(block.includes(key), key);
  }
  assert.match(block, /fallbackReason === 'rate_limited'/);
  assert.match(block, /err\.status === 429/);
  assert.match(block, /err\.status === 401 \|\| err\.status === 403/);
  assert.match(block, /query\.length < 2/);
  assert.match(block, /query\.length > 120/);
  // Stale answers never overwrite a newer search; results sanitized.
  assert.match(block, /generation !== st\.generation/);
  assert.match(block, /slice\(0, 6\)/);
  // Picking sets an unconfirmed pin (geoSetPin) the customer must
  // confirm; pickup place name fills for buy/deliver like the old UI.
  assert.match(block, /geoSetPin\(target, place\.lat, place\.lng, null\)/);
  assert.match(block, /draft\.placeName/);
  assert.match(app, /data-geo-confirm/);
  // Enter searches instead of submitting the order form.
  assert.match(block, /event\.key === 'Enter'/);
  // Account change clears the previous account's query/results.
  assert.match(app, /placeSearchState\[target\]\.generation \+= 1/);
  // Touch targets and small screens.
  assert.match(css, /\.place-result\{[^}]*min-height:48px/);
  assert.match(css, /@media \(max-width:360px\)\{\.place-search-row/);
  assert.match(parity, /بحث الأماكن بالكتابة/);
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
    DB: createFakeD1(), ADMIN_EMAIL: 'admin@search.test',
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
      role: 'customer', name: `عميل بحث ${sequence}`,
      phone: `010${String(60000000 + sequence)}`,
      password: 'password123', gender: 'male',
    },
  });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result.data;
}

async function scenario(runtime, world) {
  const { req } = world;
  // Guests cannot search; the UI offers sign-in instead.
  let result = await req('/api/places/search?q=' + encodeURIComponent('الزقازيق'));
  assert.ok([401, 403].includes(result.status), `${runtime}: guest search ${result.status}`);

  const customer = await register(req);
  // Too-short query is refused honestly, never sent upstream.
  result = await req('/api/places/search?q=' + encodeURIComponent('ز'), { token: customer.token });
  assert.equal(result.status, 422, `${runtime}: short query refused`);

  // Real search through the mocked free provider: places with
  // attribution and straight-line distance only when a bias pin rides.
  result = await req('/api/places/search?q=' + encodeURIComponent('محطة القطر الزقازيق') +
    '&lat=30.5877&lng=31.502', { token: customer.token });
  assert.equal(result.status, 200, `${runtime}: ${JSON.stringify(result.data)}`);
  assert.equal(result.data.places.length, 1, runtime);
  assert.match(result.data.places[0].name, /محطة/);
  assert.equal(Number(result.data.places[0].lat), 30.59, runtime);
  assert.equal(typeof result.data.places[0].distanceKm, 'number', runtime);
  assert.equal(result.data.attribution, '© OpenStreetMap contributors', runtime);
}

test('place search contracts on Node', async (t) => {
  const originalFetch = global.fetch;
  global.fetch = async (url, options) => {
    if (String(url).includes('nominatim.openstreetmap.org')) {
      return { ok: true, json: async () => [
        { display_name: 'محطة قطار الزقازيق، الشرقية، مصر', lat: '30.59', lon: '31.50' },
        { display_name: '', lat: '999', lon: '31.50' },
      ] };
    }
    return originalFetch(url, options);
  };
  t.after(() => { global.fetch = originalFetch; });
  const world = await nodeWorld();
  try { await scenario('node', world); } finally { await world.close(); }
});

test('place search contracts on Worker', async (t) => {
  const originalFetch = global.fetch;
  global.fetch = async (url, options) => {
    if (String(url).includes('nominatim.openstreetmap.org')) {
      return { ok: true, json: async () => [
        { display_name: 'محطة قطار الزقازيق، الشرقية، مصر', lat: '30.59', lon: '31.50' },
        { display_name: '', lat: '999', lon: '31.50' },
      ] };
    }
    return originalFetch(url, options);
  };
  t.after(() => { global.fetch = originalFetch; });
  const world = await workerWorld();
  try { await scenario('worker', world); } finally { await world.close(); }
});
