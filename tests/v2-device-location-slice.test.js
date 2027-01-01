'use strict';
// v2 device location slice: «استخدم موقعي» in the order (pickup and
// dropoff) and in «أماكني». The server already owned the pin contract
// (pickup/dropoff lat/lng/accuracy/pinConfirmed, saved-place pin) and
// the signed-in OpenStreetMap/Nominatim reverse route; v2 had no way
// to reach either. Permission is asked only on the tap, the typed
// address stays editable, editing it drops the pin, and no map or
// live tracking is promised.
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

test('v2 location UI: explicit tap, honest states, editable address', () => {
  const geo = app.slice(app.indexOf('var geoState'),
    app.indexOf('function stepDots'));
  assert.equal(copy['geo.useMine'], 'استخدم موقعي');
  // Buttons in both order addresses and the saved-place form.
  assert.match(app, /geoHtml\('pickup'\)/);
  assert.match(app, /geoHtml\('dropoff'\)/);
  assert.match(app, /geoHtml\('place'\)/);
  // Geolocation is requested in exactly one place: the tap handler.
  assert.equal((app.match(/getCurrentPosition/g) || []).length, 1);
  assert.match(geo, /data-geo/);
  assert.match(geo, /enableHighAccuracy: true, timeout: 10000, maximumAge: 0/);
  // Honest states: loading, denied, unavailable, timeout, insecure,
  // low accuracy (>100m or unknown), no street name fallback.
  for (const key of ['geo.loading', 'geo.denied', 'geo.unavailable',
    'geo.timeout', 'geo.insecure', 'geo.done', 'geo.doneLow',
    'geo.noAddress', 'geo.noAddressLow', 'geo.pinDropped',
    'geo.needConfirm', 'geo.confirmPin']) {
    assert.ok(copy[key], key);
    assert.ok(geo.includes(key) || app.includes(key), key);
  }
  assert.match(geo, /accuracy > 100/);
  assert.match(geo, /error\.code === 1/);
  assert.match(geo, /error\.code === 3/);
  assert.match(geo, /isSecureContext/);
  // Reverse only through the existing server route, signed-in only,
  // attribution shown; no Google Maps, no map/tracking promise.
  assert.match(geo, /\/api\/places\/reverse\?lat=/);
  assert.match(geo, /if \(!currentUser\)/);
  assert.ok(!/google.*maps|maps\.google/i.test(app));
  assert.ok(!/تتبع مباشر|خريطة حية/.test(JSON.stringify(copy)));
  // Pin confirmation is the customer's own, required before sending;
  // editing the address text drops the pin.
  assert.match(app, /data-geo-confirm/);
  assert.match(app, /return 'geo\.needConfirm'/);
  assert.match(geo, /function geoAddressEdited/);
  // Payload carries the pin contract the server already validates.
  for (const field of ['pickupLat', 'pickupLng', 'pickupAccuracy',
    'pickupPinConfirmed', 'dropoffLat', 'dropoffLng', 'dropoffAccuracy',
    'dropoffPinConfirmed']) {
    assert.ok(app.includes(field), field);
  }
  // Saved-place chips carry a confirmed saved pin, never a stale one.
  assert.match(app, /place\.pinConfirmed/);
  // Touch targets and small screens.
  assert.match(css, /\.geo-btn\{[^}]*min-height:48px/);
  assert.match(css, /@media \(max-width:360px\)\{\.geo-btn/);
  assert.match(parity, /موقع الجهاز \| موجود/);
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
    DB: createFakeD1(), ADMIN_EMAIL: 'admin@geo.test',
    ADMIN_PASSWORD: 'AdminPass123!', DELIVERY_CODE_SECRET: 'geo-secret',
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
async function register(req) {
  sequence += 1;
  const result = await req('/api/auth/register', {
    method: 'POST',
    body: {
      role: 'customer', name: `عميل موقع ${sequence}`,
      phone: `010${String(50000000 + sequence)}`,
      password: 'password123', gender: 'male',
    },
  });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result.data;
}

// The exact payload shape v2 orderPayload() sends for a ride whose
// pickup came from the device pin.
function rideBody(overrides = {}) {
  return {
    type: 'ride', placeName: '',
    pickupAddress: 'شارع الجمهورية، الزقازيق',
    dropoffAddress: 'محطة القطر، الزقازيق',
    details: '', quantity: '', notes: '',
    purchaseEstimate: '0', proposedFare: '50', promisedMinutes: '',
    passengerCount: '1', vehiclePreference: 'standard',
    vehicleType: 'taxi', preferredCaptainGender: 'any', stops: '',
    passengerGender: '', passengerRelationship: '', passengerName: '',
    passengerPhone: '', savedPassengerId: '', recipientName: '',
    recipientPhone: '',
    pickupLat: 30.5877, pickupLng: 31.502, pickupAccuracy: 18,
    pickupPinConfirmed: true,
    dropoffLat: '', dropoffLng: '', dropoffAccuracy: '',
    dropoffPinConfirmed: false,
    idempotencyKey: `geo-${Date.now()}-${Math.random()}`,
    ...overrides,
  };
}

async function scenario(runtime, world) {
  const { req } = world;
  const customer = await register(req);

  // Confirmed device pin is accepted and stored for the owner.
  let result = await req('/api/orders', {
    method: 'POST', token: customer.token, body: rideBody(),
  });
  assert.equal(result.status, 201, `${runtime}: ${JSON.stringify(result.data)}`);
  const orderId = result.data.order.id;
  result = await req(`/api/orders/${orderId}`, { token: customer.token });
  assert.equal(result.status, 200, runtime);
  const detail = result.data.order || result.data;
  assert.equal(Number(detail.pickupLat), 30.5877, `${runtime}: pin stored`);
  assert.equal(detail.pickupPinConfirmed, true, runtime);

  // An unconfirmed pin is refused, never silently trusted.
  result = await req('/api/orders', {
    method: 'POST', token: customer.token,
    body: rideBody({ pickupPinConfirmed: false }),
  });
  assert.equal(result.status, 422, `${runtime}: unconfirmed pin refused`);

  // Fabricated coordinates are refused.
  result = await req('/api/orders', {
    method: 'POST', token: customer.token,
    body: rideBody({ pickupLat: 999 }),
  });
  assert.equal(result.status, 422, `${runtime}: bad coordinates refused`);

  // Saved place with a confirmed pin round-trips through the v2 form
  // payload; editing the address text with no pin drops the old pin.
  result = await req('/api/me/addresses', {
    method: 'POST', token: customer.token,
    body: {
      label: 'البيت', address: 'شارع الجمهورية، الزقازيق', notes: '',
      isDefault: false, lat: 30.5877, lng: 31.502, pinConfirmed: true,
    },
  });
  assert.equal(result.status, 201, `${runtime}: ${JSON.stringify(result.data)}`);
  assert.equal(Number(result.data.address.lat), 30.5877, runtime);
  assert.equal(result.data.address.pinConfirmed, true, runtime);
  const placeId = result.data.address.id;
  result = await req(`/api/me/addresses/${placeId}`, {
    method: 'PATCH', token: customer.token,
    body: {
      label: 'البيت', address: 'شارع البحر، الزقازيق', notes: '',
      isDefault: true, lat: null, lng: null, pinConfirmed: false,
    },
  });
  assert.equal(result.status, 200, `${runtime}: ${JSON.stringify(result.data)}`);
  assert.equal(result.data.address.lat, null, `${runtime}: edited text drops pin`);

  // Reverse geocode: guests refused, bad coordinates refused.
  result = await req('/api/places/reverse?lat=30.5877&lng=31.502');
  assert.ok([401, 403].includes(result.status), `${runtime}: guest reverse ${result.status}`);
  result = await req('/api/places/reverse?lat=999&lng=31.502', { token: customer.token });
  assert.equal(result.status, 422, `${runtime}: bad reverse coordinates`);
}

test('device location contracts on Node', async () => {
  const world = await nodeWorld();
  try { await scenario('node', world); } finally { await world.close(); }
});

test('device location contracts on Worker', async () => {
  const world = await workerWorld();
  try { await scenario('worker', world); } finally { await world.close(); }
});

test('reverse returns the street name with attribution, manual fallback otherwise', async () => {
  const originalFetch = global.fetch;
  let nominatimOk = true;
  global.fetch = async (url, options) => {
    if (String(url).includes('nominatim.openstreetmap.org')) {
      if (!nominatimOk) return new Response('down', { status: 503 });
      return Response.json({ display_name: 'شارع الجمهورية، الزقازيق، الشرقية' });
    }
    return originalFetch(url, options);
  };
  const world = await nodeWorld();
  try {
    const customer = await register(world.req);
    let result = await world.req('/api/places/reverse?lat=30.5877&lng=31.502',
      { token: customer.token });
    assert.equal(result.status, 200, JSON.stringify(result.data));
    assert.match(result.data.address, /شارع الجمهورية/);
    assert.equal(result.data.attribution, '© OpenStreetMap contributors');
    assert.equal(result.data.fallback, null);
    // Provider down on a fresh cell: honest manual fallback, still 200.
    nominatimOk = false;
    const other = await register(world.req);
    result = await world.req('/api/places/reverse?lat=30.61&lng=31.52',
      { token: other.token });
    assert.equal(result.status, 200, JSON.stringify(result.data));
    assert.equal(result.data.address, null);
    assert.equal(result.data.fallback, 'manual');
  } finally {
    global.fetch = originalFetch;
    await world.close();
  }
});
