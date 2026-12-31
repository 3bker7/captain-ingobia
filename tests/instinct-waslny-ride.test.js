'use strict';
// Instinct «وصلني» inspection: two genuinely different addresses, an
// explicitly stated passenger count, vehicle capacity, motorcycle
// actual-passenger safety, an offered (not final) fare, and duplicate /
// lost-response safety. Rejected as invented policy: a final/fixed fare
// before a captain accepts or the customer chooses an offer, scheduled
// rides, multi-stop pricing and any arrival-time promise.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const domain = require('../src/domain');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
let seq = 99000000;
const phone = () => `011${String(seq++).slice(-8)}`;

const base = {
  type: 'ride', vehicleType: 'taxi', passengerCount: 2, proposedFare: 60,
  pickupAddress: '12 شارع التحرير، الزقازيق', dropoffAddress: 'ميدان القومية، الزقازيق',
};

test('validate: same place, unstated passengers, capacity, motorcycle safety', async () => {
  const worker = await import('../worker/src/index.js');
  for (const validate of [domain.validateOrderInput, worker.validateOrderInput]) {
    assert.equal(validate({ ...base }).ok, true);
    const sameText = validate({ ...base, dropoffAddress: '١٢ شارع التحرير الزقازيق' });
    assert.equal(sameText.ok, false);
    assert.match(sameText.errors.join(' '), /الركوب والوجهة نفس المكان/);
    const samePin = validate({ ...base, dropoffAddress: 'مكان آخر',
      pickupLat: 30.5, pickupLng: 31.5, pickupPinConfirmed: true,
      dropoffLat: 30.5, dropoffLng: 31.5, dropoffPinConfirmed: true });
    assert.equal(samePin.ok, false);
    assert.match(samePin.errors.join(' '), /نفس المكان/);
    assert.equal(validate({ ...base, pickupAddress: '' }).ok, false);
    assert.equal(validate({ ...base, dropoffAddress: '' }).ok, false);
    // Passenger count is stated by the customer, never silently assumed.
    const { passengerCount, ...unstated } = base;
    assert.match(validate(unstated).errors.join(' '), /حدد عدد الركاب/);
    assert.match(validate({ ...base, passengerCount: '' }).errors.join(' '), /حدد عدد الركاب/);
    assert.match(validate({ ...base, passengerCount: 'x' }).errors.join(' '), /حدد عدد الركاب/);
    assert.equal(validate({ ...base, passengerCount: 4 }).ok, true);
    assert.equal(validate({ ...base, passengerCount: 5 }).ok, false);
    assert.equal(validate({ ...base, vehicleType: 'microbus', passengerCount: 14 }).ok, true);
    assert.equal(validate({ ...base, vehicleType: 'microbus', passengerCount: 15 }).ok, false);
    assert.equal(validate({ ...base, vehicleType: 'plane' }).ok, false);
    // Motorcycle: exactly one passenger and the actual passenger stated.
    assert.match(validate({ ...base, vehicleType: 'motorcycle', passengerCount: 1 })
      .errors.join(' '), /مين اللي هيركب؟/);
    assert.equal(validate({ ...base, vehicleType: 'motorcycle', passengerCount: 2,
      passengerGender: 'female' }).ok, false);
    assert.equal(validate({ ...base, vehicleType: 'motorcycle', passengerCount: 1,
      passengerGender: 'female', passengerRelationship: 'daughter' }).ok, true);
  }
});

async function scenario(req, register, label) {
  const customer = await register('customer');
  const samePlace = await req('/api/orders', { method: 'POST', token: customer.token,
    body: { ...base, dropoffAddress: '١٢ شارع التحرير الزقازيق' } });
  assert.equal(samePlace.status, 422, `${label}: same place rejected`);
  assert.match(JSON.stringify(samePlace.data), /نفس المكان/);
  const { passengerCount, ...unstated } = base;
  const noCount = await req('/api/orders', { method: 'POST', token: customer.token, body: unstated });
  assert.equal(noCount.status, 422, `${label}: unstated passengers rejected`);
  assert.match(JSON.stringify(noCount.data), /حدد عدد الركاب/);

  const body = { ...base, idempotencyKey: `instinct-waslny-${label}-1` };
  const created = await req('/api/orders', { method: 'POST', token: customer.token, body });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(created.data.order.passengerCount, 2, `${label}: stated count stored`);
  assert.equal(created.data.order.vehicleType, 'taxi');
  assert.equal(created.data.order.finalFare, null, `${label}: fare not final before acceptance`);
  // Double tap / lost response: same key returns the same ride, no twin.
  const retry = await req('/api/orders', { method: 'POST', token: customer.token, body });
  assert.equal(retry.data.order.id, created.data.order.id, `${label}: duplicate prevented`);
  assert.equal(retry.data.duplicatePrevented, true);
}

test('Node: وصلني validation + duplicate create', async (t) => {
  const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await fetch(`${baseUrl}${pathname}`, { method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json().catch(() => ({})) };
  };
  const register = async (role) => {
    const r = await req('/api/auth/register', { method: 'POST', body: {
      role, name: role, phone: phone(), password: 'password123', gender: 'female',
    } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  };
  await scenario(req, register, 'node');
});

function createFakeD1() {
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
    try { const results = statements.map((s) => s._runSync()); sqlite.exec('COMMIT'); return results; }
    catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  } };
}

test('Worker: وصلني validation + duplicate create', async () => {
  const worker = await import('../worker/src/index.js');
  const db = createFakeD1();
  const env = { DB: db, ADMIN_EMAIL: 'admin@waslny.test', ADMIN_PASSWORD: 'admin-password-123' };
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method, headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
        ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined }), env);
    return { status: response.status, data: await response.json().catch(() => ({})) };
  };
  const register = async (role) => {
    const r = await req('/api/auth/register', { method: 'POST', body: {
      role, name: role, phone: phone(), password: 'password123', gender: 'female',
    } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  };
  await scenario(req, register, 'worker');
});

test('frontend: offered fare, same-place stop, honest offline send', () => {
  const app = read('public/app.js');
  assert.match(app, /الأجرة المعروضة/);
  assert.match(app, /دي أجرتك المعروضة للكباتن، مش نهائية/);
  assert.match(app, /الأجرة بتثبت بس لما تختار عرض/);
  assert.match(app, /الركوب والوجهة نفس المكان\. راجع العنوانين\./);
  assert.match(app, /step === 1 && state\.draft\.type === 'ride'/);
  assert.match(app, /الطلب مابعتش أو مقدرناش نتأكد إنه وصل\. اللي كتبته محفوظ/);
  assert.match(app, /هنحسمها من غير طلب مكرر/);
  assert.match(app, /الموتسيكل لنفس النوع فقط/);
  assert.doesNotMatch(app, /أجرة نهائية|سعر نهائي/);
});
