'use strict';
// v2 recent-places + saved-passengers slice: both owner-only server
// routes already existed (GET /api/me/recent-places from the
// customer's own orders, GET /api/me/passengers) and the old UI
// reached them in the order; v2 had no way in. Chips fill the order
// only; managing the saved list itself stays out of this slice.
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

test('v2 recent/passenger UI: owner-tied chips, honest states, payload', () => {
  const block = app.slice(app.indexOf('var recentPlacesState'),
    app.indexOf('function geoAddressEdited'));
  assert.equal(copy['recentPlaces.label'], 'من طلباتك اللي فاتت');
  assert.equal(copy['savedPassenger.label'], 'راكب محفوظ عندك');
  assert.match(app, /recentPlacesHtml\('pickup'\)/);
  assert.match(app, /recentPlacesHtml\('dropoff'\)/);
  assert.match(app, /savedPassengersHtml\(\)/);
  assert.match(app, /bindRecentAndPassengers\(orderRegion\)/);
  assert.match(app, /loadRecentAndPassengers\(\)/);
  // Existing owner-only routes only; customer role only.
  assert.match(block, /\/api\/me\/recent-places\?limit=8/);
  assert.match(block, /\/api\/me\/passengers/);
  assert.match(block, /currentUser\.role !== 'customer'/);
  // Rows tied to the loading account; account change/logout clears.
  assert.match(block, /state\.ownerId !== String\(currentUser\.id\)/);
  assert.match(app, /recentPlacesState\.rows = null; recentPlacesState\.ownerId = '';/);
  assert.match(app, /savedPassengersState\.rows = null; savedPassengersState\.ownerId = '';/);
  // Honest loading/failed/retry and plain-Arabic help for both.
  for (const key of ['recentPlaces.helpQ', 'recentPlaces.helpA', 'recentPlaces.helpB',
    'recentPlaces.loading', 'recentPlaces.failed', 'recentPlaces.retry',
    'recentPlaces.filled', 'savedPassenger.helpQ', 'savedPassenger.helpA',
    'savedPassenger.helpB', 'savedPassenger.loading', 'savedPassenger.failed',
    'savedPassenger.retry', 'savedPassenger.selected', 'savedPassenger.clear']) {
    assert.ok(copy[key], key);
    assert.ok(block.includes(key), key);
  }
  assert.match(block, /err\.status === 401 \|\| err\.status === 403/);
  // Recent pin kept only when previously confirmed; passenger fills
  // the actual-passenger fields and rides in the payload.
  assert.match(block, /place\.pinConfirmed/);
  assert.match(block, /draft\.passengerGender = passenger\.gender/);
  assert.match(app, /savedPassengerId: isRide\(\) \? draft\.savedPassengerId : ''/);
  assert.match(app, /passengerName: isRide\(\) \? draft\.passengerName : ''/);
  // No passenger phone shown on the chip itself.
  assert.ok(!/passenger\.name\) \+ ' · ' \+ esc\(passenger\.phone/.test(block));
  // Touch targets and small screens.
  assert.match(css, /\.place-chip\{min-height:48px/);
  assert.match(css, /@media \(max-width:360px\)\{\.recent-chips \.place-chip/);
  assert.match(parity, /ركاب محفوظون وأماكن أخيرة/);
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
    DB: createFakeD1(), ADMIN_EMAIL: 'admin@recent.test',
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
      role: 'customer', name: `عميل أخيرة ${sequence}`,
      phone: `010${String(61000000 + sequence)}`,
      password: 'password123', gender: 'male',
    },
  });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result.data;
}

async function scenario(runtime, world) {
  const { req } = world;
  // Guests see neither list.
  for (const route of ['/api/me/recent-places?limit=8', '/api/me/passengers']) {
    const guest = await req(route);
    assert.ok([401, 403].includes(guest.status), `${runtime}: guest ${route} ${guest.status}`);
  }
  const owner = await register(req);
  const other = await register(req);
  // Owner saves a passenger; the other account never sees it.
  let result = await req('/api/me/passengers', {
    method: 'POST', token: owner.token,
    body: { name: 'سارة بنتي', relationship: 'daughter', gender: 'female', phone: '01012345678' },
  });
  assert.ok([200, 201].includes(result.status), `${runtime}: ${JSON.stringify(result.data)}`);
  const passengerId = result.data.passenger.id;
  result = await req('/api/me/passengers', { token: owner.token });
  assert.equal(result.data.passengers.length, 1, runtime);
  result = await req('/api/me/passengers', { token: other.token });
  assert.equal(result.data.passengers.length, 0, `${runtime}: other sees none`);
  // Ride order carrying the saved passenger seeds recent places.
  const orderBody = {
    type: 'ride', pickupAddress: 'شارع الجمهورية، الزقازيق',
    dropoffAddress: 'محطة القطر، الزقازيق', details: '', notes: '',
    proposedFare: '50', passengerCount: '1', vehicleType: 'taxi',
    preferredCaptainGender: 'female', passengerGender: 'female',
    passengerRelationship: 'daughter', passengerName: 'سارة بنتي',
    passengerPhone: '01012345678', savedPassengerId: passengerId,
    idempotencyKey: `recent-${runtime}-${sequence}`,
  };
  result = await req('/api/orders', { method: 'POST', token: owner.token, body: orderBody });
  assert.ok([200, 201].includes(result.status), `${runtime}: order ${JSON.stringify(result.data)}`);
  result = await req('/api/me/recent-places?limit=8', { token: owner.token });
  assert.equal(result.status, 200, runtime);
  assert.ok(result.data.places.some((p) => p.kind === 'pickup'
    && p.address.includes('الجمهورية')), `${runtime}: pickup recent`);
  assert.ok(result.data.places.some((p) => p.kind === 'dropoff'
    && p.address.includes('محطة القطر')), `${runtime}: dropoff recent`);
  result = await req('/api/me/recent-places?limit=8', { token: other.token });
  assert.equal(result.data.places.length, 0, `${runtime}: other recent empty`);
  // Another account cannot ride on the owner's saved passenger.
  result = await req('/api/orders', {
    method: 'POST', token: other.token,
    body: { ...orderBody, idempotencyKey: `recent-other-${runtime}-${sequence}` },
  });
  assert.equal(result.status, 404, `${runtime}: foreign passenger refused`);
}

test('recent places + saved passengers contracts on Node', async () => {
  const world = await nodeWorld();
  try { await scenario('node', world); } finally { await world.close(); }
});

test('recent places + saved passengers contracts on Worker', async () => {
  const world = await workerWorld();
  try { await scenario('worker', world); } finally { await world.close(); }
});
