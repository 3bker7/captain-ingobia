'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { approveCaptainDocuments } = require('./helpers/captain-documents');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const domain = require('../src/domain');

let server; let base; let adminToken; let seq = 50000000;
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
    role, gender, name: role === 'customer' ? 'عميل وصلني' : 'كابتن وصلني',
    phone: phone(), password: 'password123', ...extra,
  }});
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result.data;
}
async function verify(captain) {
  await approveCaptainDocuments(req, captain.token, adminToken);
  const result = await req(`/api/admin/users/${captain.user.id}/verify`, { method: 'POST', token: adminToken, body: {} });
  assert.equal(result.status, 200, JSON.stringify(result.data));
}
async function ride(customer, vehicleType = 'motorcycle', extra = {}) {
  const result = await req('/api/orders', { method: 'POST', token: customer.token, body: {
    type: 'ride', vehicleType, pickupAddress: 'الزقازيق', dropoffAddress: 'القاهرة',
    passengerCount: 1, proposedFare: 60, passengerGender: customer.user.gender, passengerRelationship: 'self', ...extra,
  }});
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result.data.order;
}
test.before(async () => {
  server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true, captainDocumentUploadsEnabled: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  const login = await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } });
  adminToken = login.data.token;
});
test.after(() => server.close());

test('وصلني vehicle validation and passenger bounds', () => {
  const baseRide = { type: 'ride', pickupAddress: 'أ', dropoffAddress: 'ب', proposedFare: 60, passengerCount: 1 };
  assert.equal(domain.validateOrderInput({ ...baseRide, vehicleType: 'motorcycle', passengerCount: 2, passengerGender: 'female' }).ok, false);
  assert.equal(domain.validateOrderInput({ ...baseRide, vehicleType: 'motorcycle' }).ok, false, 'motorcycle requires explicit actual passenger gender');
  assert.equal(domain.validateOrderInput({ ...baseRide, vehicleType: 'motorcycle', passengerGender: 'male', passengerRelationship: 'son' }).ok, true);
  assert.equal(domain.validateOrderInput({ ...baseRide, vehicleType: 'taxi' }).ok, true, 'other vehicles passenger gender optional');
  assert.equal(domain.validateOrderInput({ ...baseRide, vehicleType: 'taxi', passengerCount: 4 }).ok, true);
  assert.equal(domain.validateOrderInput({ ...baseRide, vehicleType: 'taxi', passengerCount: 5 }).ok, false);
  assert.equal(domain.validateOrderInput({ ...baseRide, vehicleType: 'microbus', passengerCount: 14 }).ok, true);
  assert.equal(domain.validateOrderInput({ ...baseRide, vehicleType: 'microbus', passengerCount: 15 }).ok, false);
  assert.equal(domain.validateOrderInput({ ...baseRide, vehicleType: 'plane' }).ok, false);
});

test('gender is required at registration', async () => {
  const result = await req('/api/auth/register', { method: 'POST', body: {
    role: 'customer', name: 'بدون نوع', phone: phone(), password: 'password123',
  }});
  assert.equal(result.status, 422);
  assert.match(result.data.error, /النوع/);
});

test('female motorcycle ride hidden from male captain; attempt suspends all orders for 7 days', async () => {
  const customer = await register('customer', 'female');
  const maleCaptain = await register('captain', 'male', { vehicleType: 'motorcycle', vehiclePlate: 'م 1' });
  await verify(maleCaptain);
  const order = await ride(customer, 'motorcycle');
  assert.equal(order.vehicleType, 'motorcycle');

  const open = await req('/api/orders/open', { token: maleCaptain.token });
  assert.equal(open.status, 200);
  assert.ok(!open.data.orders.some((o) => o.id === order.id), 'prohibited ride must be hidden');

  const before = Date.now();
  const attempt = await req(`/api/orders/${order.id}/offers`, { method: 'POST', token: maleCaptain.token,
    body: { kind: 'accept', idempotencyKey: `waslny-${order.id}` } });
  assert.equal(attempt.status, 403, JSON.stringify(attempt.data));
  assert.equal(attempt.data.code, 'waslny_motorcycle_prohibited');
  const until = Date.parse(attempt.data.orderSuspension.until);
  assert.ok(until >= before + 6.9 * 86400000 && until <= Date.now() + 7.1 * 86400000, 'suspension is one week');

  const negotiate = await req(`/api/orders/${order.id}/offers`, { method: 'POST', token: maleCaptain.token,
    body: { kind: 'negotiate', fare: 70, idempotencyKey: `waslny-neg-${order.id}` } });
  assert.equal(negotiate.status, 403);
  assert.equal(Date.parse(negotiate.data.orderSuspension.until), until, 'attempt during suspension does not extend it');

  const purchase = await req('/api/orders', { method: 'POST', token: customer.token, body: {
    type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب', details: 'غرض',
    purchaseEstimate: 100, proposedFare: 50,
  }});
  assert.equal(purchase.status, 201);
  const openSuspended = await req('/api/orders/open', { token: maleCaptain.token });
  assert.deepEqual(openSuspended.data.orders, [], 'suspended captain receives no material orders either');
  const materialAttempt = await req(`/api/orders/${purchase.data.order.id}/offers`, { method: 'POST', token: maleCaptain.token,
    body: { kind: 'accept', idempotencyKey: `waslny-material-${purchase.data.order.id}` } });
  assert.equal(materialAttempt.status, 403);

  const dashboard = await req('/api/admin/dashboard', { token: adminToken });
  assert.ok(dashboard.data.safetyViolations.some((v) => v.captain_id === maleCaptain.user.id && v.order_id === order.id));
  const lifted = await req(`/api/admin/users/${maleCaptain.user.id}/lift-order-suspension`, { method: 'POST', token: adminToken, body: {} });
  assert.equal(lifted.status, 200, JSON.stringify(lifted.data));
  assert.equal(lifted.data.user.orderSuspension, null);
  const materialAfterLift = await req(`/api/orders/${purchase.data.order.id}/offers`, { method: 'POST', token: maleCaptain.token,
    body: { kind: 'accept', idempotencyKey: `waslny-material-after-${purchase.data.order.id}` } });
  assert.equal(materialAfterLift.status, 201, 'material order unaffected after admin lift');
});

test('female captain allowed; other vehicles and male passenger allowed', async () => {
  const femaleCustomer = await register('customer', 'female');
  const femaleCaptain = await register('captain', 'female', { vehicleType: 'motorcycle', vehiclePlate: 'م 2' });
  await verify(femaleCaptain);
  const moto = await ride(femaleCustomer, 'motorcycle');
  const open = await req('/api/orders/open', { token: femaleCaptain.token });
  assert.ok(open.data.orders.some((o) => o.id === moto.id));
  const offer = await req(`/api/orders/${moto.id}/offers`, { method: 'POST', token: femaleCaptain.token,
    body: { kind: 'accept', idempotencyKey: `waslny-female-${moto.id}` } });
  assert.equal(offer.status, 201, JSON.stringify(offer.data));

  const maleTaxi = await register('captain', 'male', { vehicleType: 'taxi', vehiclePlate: 'ت 1' });
  await verify(maleTaxi);
  const taxi = await ride(femaleCustomer, 'taxi', { passengerCount: 3 });
  const taxiOffer = await req(`/api/orders/${taxi.id}/offers`, { method: 'POST', token: maleTaxi.token,
    body: { kind: 'accept', idempotencyKey: `waslny-taxi-${taxi.id}` } });
  assert.equal(taxiOffer.status, 201, JSON.stringify(taxiOffer.data));

  const maleCustomer = await register('customer', 'male');
  const maleMoto = await register('captain', 'male', { vehicleType: 'motorcycle', vehiclePlate: 'م 3' });
  await verify(maleMoto);
  const maleRide = await ride(maleCustomer, 'motorcycle');
  const maleOffer = await req(`/api/orders/${maleRide.id}/offers`, { method: 'POST', token: maleMoto.token,
    body: { kind: 'accept', idempotencyKey: `waslny-male-${maleRide.id}` } });
  assert.equal(maleOffer.status, 201, JSON.stringify(maleOffer.data));
});

test('worker parity: prohibited attempt suspended, female captain allowed', async () => {
  const schema = fs.readFileSync(path.join(__dirname, '..', 'worker', 'schema.sql'), 'utf8');
  const sqlite = new DatabaseSync(':memory:'); sqlite.exec(schema);
  const db = {
    prepare(sql) {
      let params = [];
      const statement = {
        bind(...values) { params = values.map((v) => (v === undefined ? null : v)); return statement; },
        async first() { return sqlite.prepare(sql).get(...params) || null; },
        async all() { return { results: sqlite.prepare(sql).all(...params) }; },
        async run() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
        _runSync() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
      };
      return statement;
    },
    async batch(statements) {
      sqlite.exec('BEGIN IMMEDIATE');
      try { const out = statements.map((s) => s._runSync()); sqlite.exec('COMMIT'); return out; }
      catch (error) { sqlite.exec('ROLLBACK'); throw error; }
    },
  };
  const worker = await import('../worker/src/index.js');
  const env = { DB: db, ADMIN_EMAIL: 'admin@waslny.test', ADMIN_PASSWORD: 'admin-password-123', CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1' };
  async function wreq(pathname, { method = 'GET', token, body } = {}) {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method, headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }), env);
    return { status: response.status, data: await response.json() };
  }
  const admin = await wreq('/api/auth/login', { method: 'POST', body: { identifier: 'admin@waslny.test', password: 'admin-password-123' } });
  const customer = await wreq('/api/auth/register', { method: 'POST', body: { role: 'customer', gender: 'female', name: 'عميلة', phone: '01000000001', password: 'password123' } });
  const male = await wreq('/api/auth/register', { method: 'POST', body: { role: 'captain', gender: 'male', name: 'كابتن', phone: '01000000002', password: 'password123', vehicleType: 'motorcycle', vehiclePlate: 'م 9' } });
  const female = await wreq('/api/auth/register', { method: 'POST', body: { role: 'captain', gender: 'female', name: 'كابتنة', phone: '01000000003', password: 'password123', vehicleType: 'motorcycle', vehiclePlate: 'م 10' } });
  await approveCaptainDocuments(wreq, male.data.token, admin.data.token);
  await wreq(`/api/admin/users/${male.data.user.id}/verify`, { method: 'POST', token: admin.data.token, body: {} });
  await approveCaptainDocuments(wreq, female.data.token, admin.data.token);
  await wreq(`/api/admin/users/${female.data.user.id}/verify`, { method: 'POST', token: admin.data.token, body: {} });
  const created = await wreq('/api/orders', { method: 'POST', token: customer.data.token, body: {
    type: 'ride', vehicleType: 'motorcycle', pickupAddress: 'أ', dropoffAddress: 'ب', passengerCount: 1, proposedFare: 60, passengerGender: 'female', passengerRelationship: 'self',
  }});
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const openMale = await wreq('/api/orders/open', { token: male.data.token });
  assert.ok(!openMale.data.orders.some((o) => o.id === created.data.order.id));
  const attempt = await wreq(`/api/orders/${created.data.order.id}/offers`, { method: 'POST', token: male.data.token,
    body: { kind: 'negotiate', fare: 70, idempotencyKey: 'worker-waslny-1' } });
  assert.equal(attempt.status, 403, JSON.stringify(attempt.data));
  assert.equal(attempt.data.code, 'waslny_motorcycle_prohibited');
  assert.ok(attempt.data.orderSuspension.until);
  const femaleOffer = await wreq(`/api/orders/${created.data.order.id}/offers`, { method: 'POST', token: female.data.token,
    body: { kind: 'accept', idempotencyKey: 'worker-waslny-2' } });
  assert.equal(femaleOffer.status, 201, JSON.stringify(femaleOffer.data));
  const saved = await wreq('/api/me/passengers', { method: 'POST', token: customer.data.token, body: { name: 'ابنها', relationship: 'son', gender: 'male' } });
  assert.equal(saved.status, 201, JSON.stringify(saved.data));
  const savedList = await wreq('/api/me/passengers', { token: customer.data.token });
  assert.equal(savedList.data.passengers.length, 1);
  const sonOrder = await wreq('/api/orders', { method: 'POST', token: customer.data.token, body: {
    type: 'ride', vehicleType: 'motorcycle', pickupAddress: 'أ', dropoffAddress: 'ب', passengerCount: 1, proposedFare: 60, savedPassengerId: saved.data.passenger.id,
  }});
  assert.equal(sonOrder.status, 201, JSON.stringify(sonOrder.data));
  assert.equal(sonOrder.data.order.passengerGender, 'male');
  const deleted = await wreq(`/api/me/passengers/${saved.data.passenger.id}`, { method: 'DELETE', token: customer.data.token });
  assert.equal(deleted.status, 200);
  sqlite.close();
});

test('captain gender preference filters purchase, pickup and وصلني; safety overrides', async () => {
  const customer = await register('customer', 'female');
  const maleCaptain = await register('captain', 'male', { vehicleType: 'taxi', vehiclePlate: 'ت 9' });
  const femaleCaptain = await register('captain', 'female', { vehicleType: 'taxi', vehiclePlate: 'ت 10' });
  await verify(maleCaptain); await verify(femaleCaptain);

  for (const body of [
    { type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب', details: 'غرض', purchaseEstimate: 100, proposedFare: 50, preferredCaptainGender: 'female' },
    { type: 'pickup_delivery', placeName: 'شخص', pickupAddress: 'أ', dropoffAddress: 'ب', details: 'حاجة', purchaseEstimate: 0, proposedFare: 50, preferredCaptainGender: 'female' },
    { type: 'ride', vehicleType: 'taxi', pickupAddress: 'أ', dropoffAddress: 'ب', passengerCount: 1, proposedFare: 60, preferredCaptainGender: 'female' },
  ]) {
    const created = await req('/api/orders', { method: 'POST', token: customer.token, body });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    assert.equal(created.data.order.preferredCaptainGender, 'female');
    const openMale = await req('/api/orders/open', { token: maleCaptain.token });
    assert.ok(!openMale.data.orders.some((o) => o.id === created.data.order.id), `${body.type} hidden from mismatched captain`);
    const attempt = await req(`/api/orders/${created.data.order.id}/offers`, { method: 'POST', token: maleCaptain.token,
      body: { kind: 'negotiate', fare: 70, idempotencyKey: `pref-${created.data.order.id}` } });
    assert.equal(attempt.status, 403);
    assert.equal(attempt.data.code, 'captain_gender_preference_mismatch');
    const me = await req('/api/me', { token: maleCaptain.token });
    assert.equal(me.data.user.orderSuspension, null, 'preference mismatch must not suspend');
    const ok = await req(`/api/orders/${created.data.order.id}/offers`, { method: 'POST', token: femaleCaptain.token,
      body: { kind: 'accept', idempotencyKey: `pref-ok-${created.data.order.id}` } });
    assert.equal(ok.status, 201, JSON.stringify(ok.data));
  }

  // Safety override: female passenger + motorcycle + preference male => only female captain.
  const motoFemale = await register('captain', 'female', { vehicleType: 'motorcycle', vehiclePlate: 'م 20' });
  const motoMale = await register('captain', 'male', { vehicleType: 'motorcycle', vehiclePlate: 'م 21' });
  await verify(motoFemale); await verify(motoMale);
  const order = await ride(customer, 'motorcycle', { preferredCaptainGender: 'male' });
  const femaleOffer = await req(`/api/orders/${order.id}/offers`, { method: 'POST', token: motoFemale.token,
    body: { kind: 'accept', idempotencyKey: `pref-override-f-${order.id}` } });
  assert.equal(femaleOffer.status, 201, 'safety override lets female captain take it despite male preference');
  const maleAttempt = await req(`/api/orders/${order.id}/offers`, { method: 'POST', token: motoMale.token,
    body: { kind: 'accept', idempotencyKey: `pref-override-m-${order.id}` } });
  assert.equal(maleAttempt.status, 403);
  assert.equal(maleAttempt.data.code, 'waslny_motorcycle_prohibited');
  assert.ok(maleAttempt.data.orderSuspension.until, 'safety attempt still suspends');
});


test('actual passenger: female account booking son allows male captain, blocks/suspends female captain; preference overridden', async () => {
  const mother = await register('customer', 'female');
  const maleCaptain = await register('captain', 'male', { vehicleType: 'motorcycle', vehiclePlate: 'م 30' });
  const femaleCaptain = await register('captain', 'female', { vehicleType: 'motorcycle', vehiclePlate: 'م 31' });
  await verify(maleCaptain); await verify(femaleCaptain);
  const order = await ride(mother, 'motorcycle', {
    passengerGender: 'male', passengerRelationship: 'son', passengerName: 'ابنها', passengerPhone: '01012345678',
    preferredCaptainGender: 'female',
  });
  assert.equal(order.passengerGender, 'male');
  assert.equal(order.passengerRelationship, 'son');
  const openMale = await req('/api/orders/open', { token: maleCaptain.token });
  const seen = openMale.data.orders.find((o) => o.id === order.id);
  assert.ok(seen, 'male captain sees son ride despite female account/preference');
  assert.equal(seen.passengerGender, 'male');
  assert.ok(!seen.passengerName, 'name hidden before selection');
  assert.ok(!seen.passengerRelationship, 'relationship hidden before selection');
  const openFemale = await req('/api/orders/open', { token: femaleCaptain.token });
  assert.ok(!openFemale.data.orders.some((o) => o.id === order.id));
  const femaleAttempt = await req(`/api/orders/${order.id}/offers`, { method: 'POST', token: femaleCaptain.token,
    body: { kind: 'accept', idempotencyKey: `son-female-${order.id}` } });
  assert.equal(femaleAttempt.status, 403);
  assert.equal(femaleAttempt.data.code, 'waslny_motorcycle_prohibited');
  assert.ok(femaleAttempt.data.orderSuspension.until, 'either-direction safety mismatch suspends');
  const maleOffer = await req(`/api/orders/${order.id}/offers`, { method: 'POST', token: maleCaptain.token,
    body: { kind: 'accept', idempotencyKey: `son-male-${order.id}` } });
  assert.equal(maleOffer.status, 201, JSON.stringify(maleOffer.data));
  const accepted = await req(`/api/orders/${order.id}/accept-offer`, { method: 'POST', token: mother.token, body: { offerId: maleOffer.data.offer.id } });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
  const captainMine = await req('/api/orders/mine', { token: maleCaptain.token });
  const assigned = captainMine.data.orders.find((o) => o.id === order.id);
  assert.equal(assigned.passengerName, 'ابنها');
  assert.equal(assigned.passengerRelationship, 'son');
});

test('saved passengers CRUD/privacy/reuse and recipient for material orders', async () => {
  const customer = await register('customer', 'female');
  const other = await register('customer', 'male');
  const saved = await req('/api/me/passengers', { method: 'POST', token: customer.token,
    body: { name: 'ابنها', relationship: 'son', gender: 'male', phone: '01012345678' } });
  assert.equal(saved.status, 201, JSON.stringify(saved.data));
  const list = await req('/api/me/passengers', { token: customer.token });
  assert.equal(list.data.passengers.length, 1);
  const otherList = await req('/api/me/passengers', { token: other.token });
  assert.equal(otherList.data.passengers.length, 0);
  const otherDelete = await req(`/api/me/passengers/${saved.data.passenger.id}`, { method: 'DELETE', token: other.token });
  assert.equal(otherDelete.status, 404);
  const order = await ride(customer, 'motorcycle', { passengerGender: '', passengerRelationship: '', savedPassengerId: saved.data.passenger.id });
  assert.equal(order.passengerGender, 'male');
  assert.equal(order.passengerName, 'ابنها');
  const material = await req('/api/orders', { method: 'POST', token: customer.token, body: {
    type: 'pickup_delivery', placeName: 'شخص', pickupAddress: 'أ', dropoffAddress: 'ب', details: 'ظرف',
    purchaseEstimate: 0, proposedFare: 50, recipientName: 'قريبها', recipientPhone: '01087654321',
  }});
  assert.equal(material.status, 201, JSON.stringify(material.data));
  assert.equal(material.data.order.recipientName, 'قريبها');
  const deleted = await req(`/api/me/passengers/${saved.data.passenger.id}`, { method: 'DELETE', token: customer.token });
  assert.equal(deleted.status, 200);
  assert.equal((await req('/api/me/passengers', { token: customer.token })).data.passengers.length, 0);
});
