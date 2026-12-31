'use strict';
// Saved places audit (2026-12-31): owner-only saved addresses /
// passengers, nothing exact before a captain is selected, real hard
// deletion, duplicate merge without data loss, no auto-save, no
// captain customer list, and no distance priority in open orders.
// Both runtimes run the same behavioural scenario.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { approveCaptainDocuments } = require('./helpers/captain-documents');
const { createApp } = require('../src/server');

const ROOT = path.join(__dirname, '..');

async function nodeWorld() {
  const app = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true, captainDocumentUploadsEnabled: true, env: { DELIVERY_CODE_SECRET: 'saved-audit-node-secret' } });
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.address().port}`;
  const req = async (route, { method = 'GET', token, body } = {}) => {
    const res = await fetch(base + route, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
  return { req, close: () => new Promise((resolve) => app.close(resolve)) };
}

function createFakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(ROOT, 'worker/schema.sql'), 'utf8'));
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
    DB: createFakeD1(), ADMIN_EMAIL: 'admin@saved-audit.test', ADMIN_PASSWORD: 'admin-password-123',
    ADMIN_NAME: 'Admin', DELIVERY_CODE_SECRET: 'saved-places-audit-secret-0123456789',
    CORS_ORIGIN: 'https://ingobia.pages.dev', CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1',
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
async function register(req, role, label) {
  sequence += 1;
  const phone = `010${String(30000000 + sequence)}`;
  const result = await req('/api/auth/register', {
    method: 'POST',
    body: { name: `${label} ${sequence}`, phone, password: 'password123', role, gender: 'male', ...(role === 'captain' ? { vehicleType: 'taxi', vehiclePlate: 'ABC123' } : {}) },
  });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return { token: result.data.token, user: result.data.user, phone };
}

async function customer(req, label) {
  const account = await register(req, 'customer', label);
  const profile = await req('/api/me/profile', {
    method: 'POST', token: account.token,
    body: { name: account.user.name, phone: account.phone, gender: 'male' },
  });
  assert.equal(profile.status, 200, JSON.stringify(profile.data));
  return account;
}

async function captain(req, adminToken) {
  const account = await register(req, 'captain', 'كابتن محفوظ');
  await approveCaptainDocuments(req, account.token, adminToken);
  const verified = await req(`/api/admin/users/${account.user.id}/verify`, {
    method: 'POST', token: adminToken, body: {},
  });
  assert.equal(verified.status, 200, JSON.stringify(verified.data));
  return account;
}
async function scenario(world, runtime) {
  const { req } = world;
  const admin = await req('/api/auth/login', {
    method: 'POST',
    body: runtime === 'node'
      ? { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' }
      : { identifier: 'admin@saved-audit.test', password: 'admin-password-123' },
  });
  assert.equal(admin.status, 200, `${runtime} admin ${JSON.stringify(admin.data)}`);
  const owner = await customer(req, 'مالك العناوين');
  const other = await customer(req, 'عميل آخر');
  const driver = await captain(req, admin.data.token);

  // Same pin, different flats: two different saved addresses.
  const flatOne = await req('/api/me/addresses', {
    method: 'POST', token: owner.token,
    body: { label: 'شقة ١', kind: 'home', address: 'شارع الجمهورية ١٢، شقة ١', lat: 30.5877, lng: 31.502, pinConfirmed: true },
  });
  assert.equal(flatOne.status, 201, JSON.stringify(flatOne.data));
  const flatTwo = await req('/api/me/addresses', {
    method: 'POST', token: owner.token,
    body: { label: 'شقة ٢', kind: 'home', address: 'شارع الجمهورية ١٢، شقة ٢', lat: 30.5877, lng: 31.502, pinConfirmed: true },
  });
  assert.equal(flatTwo.status, 201, `${runtime}: same pin must not merge different flats`);
  assert.notEqual(flatTwo.data.address.id, flatOne.data.address.id);

  // Same normalized address saved again enriches instead of copying
  // or discarding the correction (label, pin, notes, default).
  const enriched = await req('/api/me/addresses', {
    method: 'POST', token: owner.token,
    body: {
      label: 'البيت', kind: 'home', address: 'شارع الجمهوريه ١٢ شقه ١',
      lat: 30.588, lng: 31.5025, pinConfirmed: true, notes: 'الدور الأول', isDefault: true,
    },
  });
  assert.equal(enriched.status, 200, JSON.stringify(enriched.data));
  assert.equal(enriched.data.duplicatePrevented, true);
  assert.equal(enriched.data.address.id, flatOne.data.address.id);
  assert.equal(enriched.data.address.label, 'البيت');
  assert.equal(enriched.data.address.lat, 30.588);
  assert.equal(enriched.data.address.notes, 'الدور الأول');
  assert.equal(enriched.data.address.isDefault, true);
  let addresses = await req('/api/me/addresses', { token: owner.token });
  assert.equal(addresses.data.addresses.length, 2, `${runtime}: merge must not copy`);

  // A generic GPS label at the same pin is replaced by the exact text.
  const gps = await req('/api/me/addresses', {
    method: 'POST', token: owner.token,
    body: { label: 'مكاني', kind: 'other', address: 'موقعي الحالي', lat: 30.6, lng: 31.51, pinConfirmed: true },
  });
  assert.equal(gps.status, 201, JSON.stringify(gps.data));
  const exact = await req('/api/me/addresses', {
    method: 'POST', token: owner.token,
    body: { label: 'الورشة', kind: 'work', address: 'شارع البحر ٥، الورشة', lat: 30.6, lng: 31.51, pinConfirmed: true },
  });
  assert.equal(exact.status, 200, JSON.stringify(exact.data));
  assert.equal(exact.data.address.id, gps.data.address.id);
  assert.equal(exact.data.address.address, 'شارع البحر ٥، الورشة');

  // Concurrent identical saves land as one row.
  const raceBody = { label: 'السوق', kind: 'other', address: 'سوق الزقازيق الرئيسي', notes: '' };
  const raced = await Promise.all([
    req('/api/me/addresses', { method: 'POST', token: owner.token, body: raceBody }),
    req('/api/me/addresses', { method: 'POST', token: owner.token, body: raceBody }),
  ]);
  assert.ok(raced.every((r) => [200, 201].includes(r.status)), JSON.stringify(raced));
  addresses = await req('/api/me/addresses', { token: owner.token });
  assert.equal(addresses.data.addresses.filter((a) => a.address === raceBody.address).length, 1,
    `${runtime}: concurrent identical address saves must produce one row`);

  // Owner-only: another customer, a captain and an admin get nothing.
  assert.deepEqual((await req('/api/me/addresses', { token: other.token })).data.addresses, []);
  assert.equal((await req('/api/me/addresses', { token: driver.token })).status, 403);
  assert.equal((await req('/api/me/addresses', { token: admin.data.token })).status, 403);
  assert.equal((await req(`/api/me/addresses/${flatOne.data.address.id}`, { method: 'DELETE', token: other.token })).status, 404);
  assert.equal((await req(`/api/me/addresses/${flatOne.data.address.id}/default`, { method: 'POST', token: other.token, body: {} })).status, 404);

  // Passengers: missing phone enriches, relationship corrects, and a
  // different phone stays a different passenger.
  const son = await req('/api/me/passengers', {
    method: 'POST', token: owner.token,
    body: { name: 'ابني محمد', relationship: 'son', gender: 'male' },
  });
  assert.equal(son.status, 201, JSON.stringify(son.data));
  const sonWithPhone = await req('/api/me/passengers', {
    method: 'POST', token: owner.token,
    body: { name: 'ابني محمد', relationship: 'son', gender: 'male', phone: '01012345678' },
  });
  assert.equal(sonWithPhone.status, 200, JSON.stringify(sonWithPhone.data));
  assert.equal(sonWithPhone.data.passenger.id, son.data.passenger.id);
  assert.equal(sonWithPhone.data.passenger.phone, '01012345678');
  const corrected = await req('/api/me/passengers', {
    method: 'POST', token: owner.token,
    body: { name: 'ابني محمد', relationship: 'relative', gender: 'male', phone: '01012345678' },
  });
  assert.equal(corrected.status, 200, JSON.stringify(corrected.data));
  assert.equal(corrected.data.passenger.id, son.data.passenger.id);
  assert.equal(corrected.data.passenger.relationship, 'relative');
  const sameNameOtherPhone = await req('/api/me/passengers', {
    method: 'POST', token: owner.token,
    body: { name: 'ابني محمد', relationship: 'son', gender: 'male', phone: '01098765432' },
  });
  assert.equal(sameNameOtherPhone.status, 201, `${runtime}: different phones are different passengers`);
  const passengerRace = { name: 'أختي سارة', relationship: 'daughter', gender: 'female', phone: '01055554444' };
  await Promise.all([
    req('/api/me/passengers', { method: 'POST', token: owner.token, body: passengerRace }),
    req('/api/me/passengers', { method: 'POST', token: owner.token, body: passengerRace }),
  ]);
  let passengers = await req('/api/me/passengers', { token: owner.token });
  assert.equal(passengers.data.passengers.filter((p) => p.phone === passengerRace.phone).length, 1,
    `${runtime}: concurrent identical passenger saves must produce one row`);
  assert.equal((await req('/api/me/passengers', { token: driver.token })).status, 403,
    `${runtime}: captain has no saved-passenger/customer list`);
  assert.equal((await req('/api/me/passengers', { token: admin.data.token })).status, 403);
  assert.deepEqual((await req('/api/me/passengers', { token: other.token })).data.passengers, []);

  // No auto-save from an order: without the explicit opt-in, neither
  // the passenger nor the addresses are saved.
  const beforeAddresses = (await req('/api/me/addresses', { token: owner.token })).data.addresses.length;
  const beforePassengers = (await req('/api/me/passengers', { token: owner.token })).data.passengers.length;
  const secretPickup = 'شارع سري ٩٩، علامة لا تظهر قبل القبول';
  const secretDropoff = 'حي سري ٧٧، عمارة لا تظهر قبل القبول';
  const order = await req('/api/orders', {
    method: 'POST', token: owner.token,
    body: {
      type: 'ride', vehicleType: 'taxi', passengerCount: 1,
      pickupAddress: secretPickup, dropoffAddress: secretDropoff,
      pickupLat: 30.58771, pickupLng: 31.50201, dropoffLat: 30.59771, dropoffLng: 31.51201,
      pickupPinConfirmed: true, dropoffPinConfirmed: true,
      passengerName: 'راكب سري', passengerGender: 'male', passengerPhone: '01077776666',
      passengerRelationship: 'other', proposedFare: 50,
    },
  });
  assert.equal(order.status, 201, JSON.stringify(order.data));
  assert.equal((await req('/api/me/addresses', { token: owner.token })).data.addresses.length, beforeAddresses,
    `${runtime}: order addresses are not auto-saved`);
  assert.equal((await req('/api/me/passengers', { token: owner.token })).data.passengers.length, beforePassengers,
    `${runtime}: order passenger is not auto-saved`);

  // Before selection the captain sees neither exact address nor any
  // phone/name, in the open list or by direct order id.
  for (const view of [
    (await req('/api/orders/open?limit=20&lat=30.58771&lng=31.50201', { token: driver.token })).data.orders
      .find((row) => row.id === order.data.order.id),
    (await req(`/api/orders/${order.data.order.id}`, { token: driver.token })).data.order,
  ]) {
    assert.ok(view, `${runtime}: eligible captain may see the masked order`);
    const text = JSON.stringify(view);
    for (const secret of [secretPickup, secretDropoff, '01077776666', 'راكب سري', owner.phone]) {
      assert.ok(!text.includes(secret), `${runtime}: pre-acceptance view leaked ${secret}`);
    }
    assert.ok(!view.customerPhone, `${runtime}: customer phone absent before selection`);
    assert.ok(!view.passengerPhone, `${runtime}: passenger phone absent before selection`);
  }

  // Newest first; captain coordinates never reorder open orders.
  const newer = await req('/api/orders', {
    method: 'POST', token: owner.token,
    body: {
      type: 'ride', vehicleType: 'taxi', passengerCount: 1,
      pickupAddress: 'نقطة أحدث بعيدة', dropoffAddress: 'وجهة أحدث',
      pickupLat: 31.2, pickupLng: 32.3, dropoffLat: 31.21, dropoffLng: 32.31,
      pickupPinConfirmed: true, dropoffPinConfirmed: true,
      passengerName: 'راكب أحدث', passengerGender: 'male', proposedFare: 50,
    },
  });
  assert.equal(newer.status, 201, JSON.stringify(newer.data));
  const open = await req('/api/orders/open?limit=20&lat=30.58771&lng=31.50201', { token: driver.token });
  const ids = open.data.orders.map((row) => row.id);
  assert.ok(ids.indexOf(newer.data.order.id) < ids.indexOf(order.data.order.id),
    `${runtime}: open orders stay newest-first, never nearest-first`);

  // After the customer selects this captain, exact details appear.
  const offer = await req(`/api/orders/${order.data.order.id}/offers`, {
    method: 'POST', token: driver.token, body: { kind: 'accept', idempotencyKey: `saved-audit-${runtime}` },
  });
  assert.equal(offer.status, 201, JSON.stringify(offer.data));
  const selected = await req(`/api/orders/${order.data.order.id}/accept-offer`, {
    method: 'POST', token: owner.token, body: { offerId: offer.data.offer.id },
  });
  assert.equal(selected.status, 200, JSON.stringify(selected.data));
  const active = await req(`/api/orders/${order.data.order.id}`, { token: driver.token });
  assert.equal(active.data.order.pickupAddress, secretPickup);
  assert.equal(active.data.order.passengerPhone, '01077776666');

  // A saved id must describe the same place/person as the submitted
  // fields: mixing a saved home pin with different text, or a saved
  // passenger with a different name/phone, is rejected, never merged
  // into a hybrid order. Malformed ids/types are 422, never 500 or a
  // silently dropped field.
  const home = await req('/api/me/addresses', {
    method: 'POST', token: owner.token,
    body: { label: 'البيت السري', kind: 'home', address: 'شارع البيت ٣، شقة ٤', lat: 30.59, lng: 31.51, pinConfirmed: true, notes: 'البوابة الخضراء' },
  });
  assert.equal(home.status, 201, JSON.stringify(home.data));
  const rideBase = {
    type: 'ride', vehicleType: 'taxi', passengerCount: 1,
    dropoffAddress: 'وجهة عادية', passengerName: 'راكب', passengerGender: 'male', proposedFare: 50,
  };
  const mixedAddress = await req('/api/orders', {
    method: 'POST', token: owner.token,
    body: { ...rideBase, pickupSavedAddressId: home.data.address.id, pickupAddress: 'شارع مختلف تمامًا ٨٨' },
  });
  assert.equal(mixedAddress.status, 422, `${runtime}: saved id + different text must not hybridize`);
  assert.equal(mixedAddress.data.code, 'saved_address_mismatch');
  const mixedPin = await req('/api/orders', {
    method: 'POST', token: owner.token,
    body: { ...rideBase, pickupSavedAddressId: home.data.address.id, pickupLat: 31.1, pickupLng: 32.1, pickupPinConfirmed: true },
  });
  assert.equal(mixedPin.status, 422, `${runtime}: saved id + different pin must not hybridize`);
  const mixedPassenger = await req('/api/orders', {
    method: 'POST', token: owner.token,
    body: { ...rideBase, pickupAddress: 'نقطة عادية', savedPassengerId: son.data.passenger.id, passengerName: 'شخص آخر', passengerPhone: '01099998888' },
  });
  assert.equal(mixedPassenger.status, 422, `${runtime}: saved passenger + different identity must not hybridize`);
  assert.equal(mixedPassenger.data.code, 'saved_passenger_mismatch');
  const objectId = await req('/api/orders', {
    method: 'POST', token: owner.token,
    body: { ...rideBase, pickupSavedAddressId: { id: home.data.address.id } },
  });
  assert.equal(objectId.status, 422, `${runtime}: object saved id is a clean 422`);
  assert.equal((await req('/api/me/addresses', {
    method: 'POST', token: owner.token,
    body: { label: 'بيت', kind: ['home'], address: 'شارع الأنواع ١', notes: { gate: 'x' } },
  })).status, 422, `${runtime}: saved address field types are strict`);
  assert.equal((await req('/api/me/passengers', {
    method: 'POST', token: owner.token,
    body: { name: 'راكب أنواع', relationship: 'other', gender: 'male', phone: 1012345678 },
  })).status, 422, `${runtime}: passenger phone type is strict, never silently dropped`);

  // Choosing the saved home carries its access note into the order
  // (masked before selection like every note), and later editing the
  // saved place never rewrites the historical order.
  const fromHome = await req('/api/orders', {
    method: 'POST', token: owner.token,
    body: { ...rideBase, pickupSavedAddressId: home.data.address.id },
  });
  assert.equal(fromHome.status, 201, JSON.stringify(fromHome.data));
  assert.equal(fromHome.data.order.pickupAddress, 'شارع البيت ٣، شقة ٤');
  assert.match(fromHome.data.order.notes || '', /البوابة الخضراء/);
  const captainPreView = await req(`/api/orders/${fromHome.data.order.id}`, { token: driver.token });
  assert.ok(!JSON.stringify(captainPreView.data).includes('البوابة الخضراء'),
    `${runtime}: saved note stays masked before selection`);
  assert.ok(!JSON.stringify(captainPreView.data).includes('البيت السري'),
    `${runtime}: saved label never reaches an unselected captain`);
  const editedHome = await req('/api/me/addresses', {
    method: 'POST', token: owner.token,
    body: { label: 'البيت الجديد', kind: 'home', address: 'شارع البيت ٣ شقة ٤', notes: 'بوابة زرقاء' },
  });
  assert.equal(editedHome.status, 200, JSON.stringify(editedHome.data));
  const historical = await req(`/api/orders/${fromHome.data.order.id}`, { token: owner.token });
  assert.match(historical.data.order.notes || '', /البوابة الخضراء/);
  assert.ok(!(historical.data.order.notes || '').includes('بوابة زرقاء'),
    `${runtime}: editing a saved place must not rewrite old orders`);

  // Real hard deletion: gone from the list, second delete is 404.
  const deletedAddress = await req(`/api/me/addresses/${flatTwo.data.address.id}`, { method: 'DELETE', token: owner.token });
  assert.equal(deletedAddress.status, 200, JSON.stringify(deletedAddress.data));
  addresses = await req('/api/me/addresses', { token: owner.token });
  assert.ok(!addresses.data.addresses.some((a) => a.id === flatTwo.data.address.id));
  assert.equal((await req(`/api/me/addresses/${flatTwo.data.address.id}`, { method: 'DELETE', token: owner.token })).status, 404);
  const deletedPassenger = await req(`/api/me/passengers/${sameNameOtherPhone.data.passenger.id}`, { method: 'DELETE', token: owner.token });
  assert.equal(deletedPassenger.status, 200, JSON.stringify(deletedPassenger.data));
  passengers = await req('/api/me/passengers', { token: owner.token });
  assert.ok(!passengers.data.passengers.some((p) => p.id === sameNameOtherPhone.data.passenger.id));
  assert.equal((await req(`/api/me/passengers/${sameNameOtherPhone.data.passenger.id}`, { method: 'DELETE', token: owner.token })).status, 404);

  // A deleted saved id cannot be reused through order creation.
  const reuse = await req('/api/orders', {
    method: 'POST', token: owner.token,
    body: {
      type: 'ride', vehicleType: 'taxi', passengerCount: 1,
      pickupSavedAddressId: flatTwo.data.address.id, dropoffAddress: 'وجهة',
      passengerName: 'راكب', passengerGender: 'male', proposedFare: 50,
    },
  });
  assert.equal(reuse.status, 404, `${runtime}: deleted saved address must not resolve`);
}

test('saved places audit holds in Node', async () => {
  const world = await nodeWorld();
  try { await scenario(world, 'node'); } finally { await world.close(); }
});

test('saved places audit holds in Worker', async () => {
  const world = await workerWorld();
  try { await scenario(world, 'worker'); } finally { await world.close(); }
});

test('profile address saving is explicit opt-in and deletion clears drafts', () => {
  const app = fs.readFileSync(path.join(ROOT, 'public/app.js'), 'utf8');
  assert.match(app, /<input type="checkbox" name="saveAddress" value="1"> احفظه في عناويني المحفوظة/);
  assert.doesNotMatch(app, /name="saveAddress"[^>]*checked/);
  assert.match(app, /saveAddress === '1' && String\(address \|\| ''\)\.trim\(\)/);
  assert.match(app, /name="savePassenger" value="1"[^>]*> احفظ الراكب/);
  assert.match(app, /draft\[`\$\{prefix\}SavedAddressId`\] = ''/);
  assert.match(app, /state\.draft\.passengerPhone = ''/);
  assert.match(app, /نهائيًا من عناوينك المحفوظة؟ سجل طلباتك السابقة مش هيتغير/);
  assert.match(app, /نهائيًا من ركابك المحفوظين؟ سجل طلباتك السابقة مش هيتغير/);
});
