'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const { approveCaptainDocuments } = require('./helpers/captain-documents');

let server;
let base;
let dbPath;
let adminToken;
let seq = 60000000;
const phone = () => `015${String(seq++).padStart(8, '0')}`;

async function req(pathname, { method = 'GET', token, body } = {}) {
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, data: await response.json() };
}
async function register(role, gender, extra = {}) {
  const result = await req('/api/auth/register', { method: 'POST', body: {
    role, gender, name: role === 'customer' ? 'عميل أهلية' : 'كابتن أهلية',
    phone: phone(), password: 'password123', ...extra,
  } });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result.data;
}
async function verify(captain) {
  await approveCaptainDocuments(req, captain.token, adminToken);
  const result = await req(`/api/admin/users/${captain.user.id}/verify`, {
    method: 'POST', token: adminToken, body: {},
  });
  assert.equal(result.status, 200, JSON.stringify(result.data));
}
async function reverify(captain) {
  const result = await req(`/api/admin/users/${captain.user.id}/verify`, {
    method: 'POST', token: adminToken, body: {},
  });
  assert.equal(result.status, 200, JSON.stringify(result.data));
}
async function ride(customer, vehicleType, extra = {}) {
  const result = await req('/api/orders', { method: 'POST', token: customer.token, body: {
    type: 'ride', vehicleType, pickupAddress: 'الزقازيق', dropoffAddress: 'القاهرة',
    passengerCount: 1, proposedFare: 60,
    passengerGender: customer.user.gender, passengerRelationship: 'self', ...extra,
  } });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result.data.order;
}
function setVehicle(captainId, vehicleType) {
  const db = new DatabaseSync(dbPath);
  try {
    db.prepare('UPDATE users SET vehicle_type=? WHERE id=?').run(vehicleType, captainId);
  } finally {
    db.close();
  }
}

test.before(async () => {
  dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-waslny-eligibility-')), 'test.sqlite');
  server = createApp({ dbPath, allowDevAdminBootstrap: true, captainDocumentUploadsEnabled: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  const login = await req('/api/auth/login', {
    method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' },
  });
  adminToken = login.data.token;
});
test.after(async () => { await new Promise((resolve) => server.close(resolve)); });

test('unknown captain vehicle is rejected at registration and verification; aliases canonicalize', async () => {
  const unknown = await req('/api/auth/register', { method: 'POST', body: {
    role: 'captain', gender: 'male', name: 'كابتن سكوتر', phone: phone(),
    password: 'password123', vehicleType: 'scooter', vehiclePlate: 'س 1',
  } });
  assert.equal(unknown.status, 422);
  assert.equal(unknown.data.code, 'captain_vehicle_invalid');

  const captain = await register('captain', 'male', { vehicleType: 'موتسيكل', vehiclePlate: 'م 100' });
  assert.equal(captain.user.vehicleType, 'motorcycle');
  await verify(captain);
  const customer = await register('customer', 'male');
  const order = await ride(customer, 'motorcycle');
  const offer = await req(`/api/orders/${order.id}/offers`, {
    method: 'POST', token: captain.token,
    body: { kind: 'accept', idempotencyKey: `eligibility-alias-${order.id}` },
  });
  assert.equal(offer.status, 201, JSON.stringify(offer.data));

  const rejected = await req('/api/me/verification', {
    method: 'POST', token: captain.token, body: { vehicleType: 'scooter', vehiclePlate: 'س 2' },
  });
  assert.equal(rejected.status, 422);
  assert.equal(rejected.data.code, 'captain_vehicle_invalid');
  const me = await req('/api/me', { token: captain.token });
  assert.equal(me.data.user.verificationStatus, 'verified', 'invalid input must not un-verify the captain');
  assert.equal(me.data.user.vehicleType, 'motorcycle');

  const accepted = await req(`/api/orders/${order.id}/accept-offer`, {
    method: 'POST', token: customer.token, body: { offerId: offer.data.offer.id },
  });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
});

test('vehicle change invalidates pending offers; acceptance and transitions recheck verified and vehicle', async () => {
  const customer = await register('customer', 'female');
  const captain = await register('captain', 'female', { vehicleType: 'taxi', vehiclePlate: 'ت 100' });
  await verify(captain);

  const taxi = await ride(customer, 'taxi');
  const taxiOffer = await req(`/api/orders/${taxi.id}/offers`, {
    method: 'POST', token: captain.token,
    body: { kind: 'accept', idempotencyKey: `eligibility-taxi-${taxi.id}` },
  });
  assert.equal(taxiOffer.status, 201, JSON.stringify(taxiOffer.data));

  const changed = await req('/api/me/verification', {
    method: 'POST', token: captain.token, body: { vehicleType: 'motorcycle', vehiclePlate: 'م 101' },
  });
  assert.equal(changed.status, 200, JSON.stringify(changed.data));
  assert.equal(changed.data.user.verificationStatus, 'pending');
  const staleAccept = await req(`/api/orders/${taxi.id}/accept-offer`, {
    method: 'POST', token: customer.token, body: { offerId: taxiOffer.data.offer.id },
  });
  assert.equal(staleAccept.status, 404, 'pending offer is invalidated when verification restarts');

  await reverify(captain);
  const mismatchOffer = await req(`/api/orders/${taxi.id}/offers`, {
    method: 'POST', token: captain.token,
    body: { kind: 'accept', idempotencyKey: `eligibility-mismatch-${taxi.id}` },
  });
  assert.equal(mismatchOffer.status, 403);
  assert.equal(mismatchOffer.data.code, 'captain_vehicle_mismatch');

  const moto = await ride(customer, 'motorcycle');
  const motoOffer = await req(`/api/orders/${moto.id}/offers`, {
    method: 'POST', token: captain.token,
    body: { kind: 'accept', idempotencyKey: `eligibility-moto-${moto.id}` },
  });
  assert.equal(motoOffer.status, 201, JSON.stringify(motoOffer.data));
  const accepted = await req(`/api/orders/${moto.id}/accept-offer`, {
    method: 'POST', token: customer.token, body: { offerId: motoOffer.data.offer.id },
  });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
  const enRoute = await req(`/api/orders/${moto.id}/transition`, {
    method: 'POST', token: captain.token, body: { status: 'en_route_pickup' },
  });
  assert.equal(enRoute.status, 200, JSON.stringify(enRoute.data));

  await req('/api/me/verification', {
    method: 'POST', token: captain.token, body: { vehicleType: 'taxi', vehiclePlate: 'ت 101' },
  });
  const pendingTransition = await req(`/api/orders/${moto.id}/transition`, {
    method: 'POST', token: captain.token, body: { status: 'arrived_pickup' },
  });
  assert.equal(pendingTransition.status, 403);
  assert.equal(pendingTransition.data.code, 'captain_not_verified');

  await reverify(captain);
  const mismatchTransition = await req(`/api/orders/${moto.id}/transition`, {
    method: 'POST', token: captain.token, body: { status: 'arrived_pickup' },
  });
  assert.equal(mismatchTransition.status, 403);
  assert.equal(mismatchTransition.data.code, 'captain_vehicle_mismatch');

  await req('/api/me/verification', {
    method: 'POST', token: captain.token, body: { vehicleType: 'motorcycle', vehiclePlate: 'م 101' },
  });
  await reverify(captain);
  const arrived = await req(`/api/orders/${moto.id}/transition`, {
    method: 'POST', token: captain.token, body: { status: 'arrived_pickup' },
  });
  assert.equal(arrived.status, 200, JSON.stringify(arrived.data));
});

test('legacy unknown vehicle fails closed in open list, offer, acceptance and transition', async () => {
  const customer = await register('customer', 'male');
  const captain = await register('captain', 'male', { vehicleType: 'taxi', vehiclePlate: 'ت 200' });
  await verify(captain);
  const taxi = await ride(customer, 'taxi');
  const purchase = await req('/api/orders', { method: 'POST', token: customer.token, body: {
    type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب',
    details: 'غرض', purchaseEstimate: 100, proposedFare: 50,
  } });
  assert.equal(purchase.status, 201, JSON.stringify(purchase.data));

  setVehicle(captain.user.id, 'scooter');
  const open = await req('/api/orders/open', { token: captain.token });
  assert.equal(open.status, 200);
  assert.ok(!open.data.orders.some((order) => order.id === taxi.id), 'unknown vehicle sees no rides');
  assert.ok(open.data.orders.some((order) => order.id === purchase.data.order.id), 'material orders remain visible');
  const invalidOffer = await req(`/api/orders/${taxi.id}/offers`, {
    method: 'POST', token: captain.token,
    body: { kind: 'accept', idempotencyKey: `eligibility-legacy-${taxi.id}` },
  });
  assert.equal(invalidOffer.status, 403);
  assert.equal(invalidOffer.data.code, 'captain_vehicle_invalid');
  setVehicle(captain.user.id, 'taxi');

  const offer = await req(`/api/orders/${taxi.id}/offers`, {
    method: 'POST', token: captain.token,
    body: { kind: 'accept', idempotencyKey: `eligibility-legacy-ok-${taxi.id}` },
  });
  assert.equal(offer.status, 201, JSON.stringify(offer.data));
  setVehicle(captain.user.id, 'scooter');
  const staleAccept = await req(`/api/orders/${taxi.id}/accept-offer`, {
    method: 'POST', token: customer.token, body: { offerId: offer.data.offer.id },
  });
  assert.equal(staleAccept.status, 403);
  assert.equal(staleAccept.data.code, 'captain_vehicle_invalid');
  const rejectedAccept = await req(`/api/orders/${taxi.id}/accept-offer`, {
    method: 'POST', token: customer.token, body: { offerId: offer.data.offer.id },
  });
  assert.equal(rejectedAccept.status, 404, 'ineligible offer is rejected, not left pending');
  setVehicle(captain.user.id, 'taxi');

  const secondTaxi = await ride(customer, 'taxi');
  const secondOffer = await req(`/api/orders/${secondTaxi.id}/offers`, {
    method: 'POST', token: captain.token,
    body: { kind: 'accept', idempotencyKey: `eligibility-legacy-transition-${secondTaxi.id}` },
  });
  assert.equal(secondOffer.status, 201, JSON.stringify(secondOffer.data));
  const accepted = await req(`/api/orders/${secondTaxi.id}/accept-offer`, {
    method: 'POST', token: customer.token, body: { offerId: secondOffer.data.offer.id },
  });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
  setVehicle(captain.user.id, 'scooter');
  const transition = await req(`/api/orders/${secondTaxi.id}/transition`, {
    method: 'POST', token: captain.token, body: { status: 'en_route_pickup' },
  });
  assert.equal(transition.status, 403);
  assert.equal(transition.data.code, 'captain_vehicle_invalid');
  setVehicle(captain.user.id, 'taxi');
  const restored = await req(`/api/orders/${secondTaxi.id}/transition`, {
    method: 'POST', token: captain.token, body: { status: 'en_route_pickup' },
  });
  assert.equal(restored.status, 200, JSON.stringify(restored.data));
});

test('gender change invalidates pending offers and blocks assigned transitions', async () => {
  const customer = await register('customer', 'female');
  const captain = await register('captain', 'female', { vehicleType: 'taxi', vehiclePlate: 'ت 300' });
  await verify(captain);
  const first = await ride(customer, 'taxi', { preferredCaptainGender: 'female' });
  const offer = await req(`/api/orders/${first.id}/offers`, {
    method: 'POST', token: captain.token,
    body: { kind: 'accept', idempotencyKey: `eligibility-gender-${first.id}` },
  });
  assert.equal(offer.status, 201, JSON.stringify(offer.data));
  const changed = await req('/api/me/profile', {
    method: 'POST', token: captain.token, body: { gender: 'male' },
  });
  assert.equal(changed.status, 200, JSON.stringify(changed.data));
  const staleAccept = await req(`/api/orders/${first.id}/accept-offer`, {
    method: 'POST', token: customer.token, body: { offerId: offer.data.offer.id },
  });
  assert.equal(staleAccept.status, 404);
  await req('/api/me/profile', { method: 'POST', token: captain.token, body: { gender: 'female' } });
  await reverify(captain); // gender change returns a verified captain to pending (C-08)

  const second = await ride(customer, 'taxi', { preferredCaptainGender: 'female' });
  const secondOffer = await req(`/api/orders/${second.id}/offers`, {
    method: 'POST', token: captain.token,
    body: { kind: 'accept', idempotencyKey: `eligibility-gender-transition-${second.id}` },
  });
  assert.equal(secondOffer.status, 201, JSON.stringify(secondOffer.data));
  const accepted = await req(`/api/orders/${second.id}/accept-offer`, {
    method: 'POST', token: customer.token, body: { offerId: secondOffer.data.offer.id },
  });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
  await req('/api/me/profile', { method: 'POST', token: captain.token, body: { gender: 'male' } });
  await reverify(captain);
  const transition = await req(`/api/orders/${second.id}/transition`, {
    method: 'POST', token: captain.token, body: { status: 'en_route_pickup' },
  });
  assert.equal(transition.status, 403);
  assert.equal(transition.data.code, 'captain_gender_preference_mismatch');
  await req('/api/me/profile', { method: 'POST', token: captain.token, body: { gender: 'female' } });
  await reverify(captain);
  const restored = await req(`/api/orders/${second.id}/transition`, {
    method: 'POST', token: captain.token, body: { status: 'en_route_pickup' },
  });
  assert.equal(restored.status, 200, JSON.stringify(restored.data));
});

test('support/admin reassignment cannot bypass vehicle or gender eligibility', async () => {
  const customer = await register('customer', 'female');
  const order = await ride(customer, 'motorcycle');
  const maleMoto = await register('captain', 'male', { vehicleType: 'motorcycle', vehiclePlate: 'م 400' });
  const femaleTaxi = await register('captain', 'female', { vehicleType: 'taxi', vehiclePlate: 'ت 400' });
  await verify(maleMoto);
  await verify(femaleTaxi);
  const genderMismatch = await req(`/api/admin/power/orders/${order.id}/action`, {
    method: 'POST', token: adminToken,
    body: { action: 'reassign', captainId: maleMoto.user.id, reason: 'اختبار أهلية' },
  });
  assert.equal(genderMismatch.status, 403, JSON.stringify(genderMismatch.data));
  assert.equal(genderMismatch.data.code, 'captain_gender_preference_mismatch');
  const vehicleMismatch = await req(`/api/admin/power/orders/${order.id}/action`, {
    method: 'POST', token: adminToken,
    body: { action: 'reassign', captainId: femaleTaxi.user.id, reason: 'اختبار أهلية' },
  });
  assert.equal(vehicleMismatch.status, 403, JSON.stringify(vehicleMismatch.data));
  assert.equal(vehicleMismatch.data.code, 'captain_vehicle_mismatch');
});

test('worker parity: unknown vehicle, pending invalidation and transition rechecks', async () => {
  const schema = fs.readFileSync(path.join(__dirname, '..', 'worker', 'schema.sql'), 'utf8');
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(schema);
  const db = {
    prepare(sql) {
      let params = [];
      const statement = {
        bind(...values) { params = values.map((value) => (value === undefined ? null : value)); return statement; },
        async first() { return sqlite.prepare(sql).get(...params) || null; },
        async all() { return { results: sqlite.prepare(sql).all(...params) }; },
        async run() {
          const result = sqlite.prepare(sql).run(...params);
          return { success: true, meta: { changes: Number(result.changes || 0) } };
        },
        _runSync() {
          const result = sqlite.prepare(sql).run(...params);
          return { success: true, meta: { changes: Number(result.changes || 0) } };
        },
      };
      return statement;
    },
    async batch(statements) {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const output = statements.map((statement) => statement._runSync());
        sqlite.exec('COMMIT');
        return output;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
  const worker = await import('../worker/src/index.js');
  const env = {
    DB: db, ADMIN_EMAIL: 'admin@eligibility.test', ADMIN_PASSWORD: 'admin-password-123',
    CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1',
  };
  async function wreq(pathname, { method = 'GET', token, body } = {}) {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method,
      headers: {
        'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    }), env);
    return { status: response.status, data: await response.json() };
  }
  try {
    const admin = await wreq('/api/auth/login', {
      method: 'POST', body: { identifier: 'admin@eligibility.test', password: 'admin-password-123' },
    });
    const unknown = await wreq('/api/auth/register', { method: 'POST', body: {
      role: 'captain', gender: 'female', name: 'كابتنة سكوتر', phone: '01000000101',
      password: 'password123', vehicleType: 'scooter', vehiclePlate: 'س 1',
    } });
    assert.equal(unknown.status, 422);
    assert.equal(unknown.data.code, 'captain_vehicle_invalid');

    const customer = await wreq('/api/auth/register', { method: 'POST', body: {
      role: 'customer', gender: 'female', name: 'عميلة', phone: '01000000102', password: 'password123',
    } });
    const captain = await wreq('/api/auth/register', { method: 'POST', body: {
      role: 'captain', gender: 'female', name: 'كابتنة', phone: '01000000103',
      password: 'password123', vehicleType: 'taxi', vehiclePlate: 'ت 1',
    } });
    assert.equal(captain.status, 201, JSON.stringify(captain.data));
    await approveCaptainDocuments(wreq, captain.data.token, admin.data.token);
    const verified = await wreq(`/api/admin/users/${captain.data.user.id}/verify`, {
      method: 'POST', token: admin.data.token, body: {},
    });
    assert.equal(verified.status, 200, JSON.stringify(verified.data));

    async function workerRide(vehicleType) {
      const created = await wreq('/api/orders', { method: 'POST', token: customer.data.token, body: {
        type: 'ride', vehicleType, pickupAddress: 'أ', dropoffAddress: 'ب', passengerCount: 1,
        proposedFare: 60, passengerGender: 'female', passengerRelationship: 'self',
      } });
      assert.equal(created.status, 201, JSON.stringify(created.data));
      return created.data.order;
    }
    const taxi = await workerRide('taxi');
    const taxiOffer = await wreq(`/api/orders/${taxi.id}/offers`, {
      method: 'POST', token: captain.data.token,
      body: { kind: 'accept', idempotencyKey: `worker-eligibility-taxi-${taxi.id}` },
    });
    assert.equal(taxiOffer.status, 201, JSON.stringify(taxiOffer.data));
    const changed = await wreq('/api/me/verification', {
      method: 'POST', token: captain.data.token, body: { vehicleType: 'motorcycle', vehiclePlate: 'م 1' },
    });
    assert.equal(changed.status, 200, JSON.stringify(changed.data));
    assert.equal(changed.data.user.verificationStatus, 'pending');
    const staleAccept = await wreq(`/api/orders/${taxi.id}/accept-offer`, {
      method: 'POST', token: customer.data.token, body: { offerId: taxiOffer.data.offer.id },
    });
    assert.equal(staleAccept.status, 404);

    await wreq(`/api/admin/users/${captain.data.user.id}/verify`, {
      method: 'POST', token: admin.data.token, body: {},
    });
    const mismatch = await wreq(`/api/orders/${taxi.id}/offers`, {
      method: 'POST', token: captain.data.token,
      body: { kind: 'accept', idempotencyKey: `worker-eligibility-mismatch-${taxi.id}` },
    });
    assert.equal(mismatch.status, 403);
    assert.equal(mismatch.data.code, 'captain_vehicle_mismatch');

    const moto = await workerRide('motorcycle');
    const motoOffer = await wreq(`/api/orders/${moto.id}/offers`, {
      method: 'POST', token: captain.data.token,
      body: { kind: 'accept', idempotencyKey: `worker-eligibility-moto-${moto.id}` },
    });
    assert.equal(motoOffer.status, 201, JSON.stringify(motoOffer.data));
    const accepted = await wreq(`/api/orders/${moto.id}/accept-offer`, {
      method: 'POST', token: customer.data.token, body: { offerId: motoOffer.data.offer.id },
    });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.data));

    await wreq('/api/me/verification', {
      method: 'POST', token: captain.data.token, body: { vehicleType: 'taxi', vehiclePlate: 'ت 2' },
    });
    const pendingTransition = await wreq(`/api/orders/${moto.id}/transition`, {
      method: 'POST', token: captain.data.token, body: { status: 'en_route_pickup' },
    });
    assert.equal(pendingTransition.status, 403);
    assert.equal(pendingTransition.data.code, 'captain_not_verified');
    await wreq(`/api/admin/users/${captain.data.user.id}/verify`, {
      method: 'POST', token: admin.data.token, body: {},
    });
    const mismatchTransition = await wreq(`/api/orders/${moto.id}/transition`, {
      method: 'POST', token: captain.data.token, body: { status: 'en_route_pickup' },
    });
    assert.equal(mismatchTransition.status, 403);
    assert.equal(mismatchTransition.data.code, 'captain_vehicle_mismatch');

    const reassignMismatch = await wreq(`/api/admin/power/orders/${moto.id}/action`, {
      method: 'POST', token: admin.data.token,
      body: { action: 'reassign', captainId: captain.data.user.id, reason: 'اختبار أهلية' },
    });
    assert.equal(reassignMismatch.status, 403, JSON.stringify(reassignMismatch.data));
    assert.equal(reassignMismatch.data.code, 'captain_vehicle_mismatch');
    sqlite.prepare('UPDATE users SET vehicle_type=? WHERE id=?').run('scooter', captain.data.user.id);
    const open = await wreq('/api/orders/open', { token: captain.data.token });
    assert.equal(open.status, 200);
    assert.ok(!open.data.orders.some((order) => order.type === 'ride'), 'unknown legacy vehicle sees no rides');
    const invalidTransition = await wreq(`/api/orders/${moto.id}/transition`, {
      method: 'POST', token: captain.data.token, body: { status: 'en_route_pickup' },
    });
    assert.equal(invalidTransition.status, 403);
    assert.equal(invalidTransition.data.code, 'captain_vehicle_invalid');
  } finally {
    sqlite.close();
  }
});
