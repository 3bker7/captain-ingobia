'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { approveCaptainDocuments } = require('./helpers/captain-documents');
const { createApp } = require('../src/server');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
let seq = 42000000;
const nextPhone = () => `010${String(seq++).slice(-8)}`;

function fakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(read('worker/schema.sql'));
  const prepare = (sql) => {
    let params = [];
    const statement = {
      bind(...values) { params = values.map((v) => (v === undefined ? null : v)); return statement; },
      async first() { return sqlite.prepare(sql).get(...params) || null; },
      async all() { return { results: sqlite.prepare(sql).all(...params) }; },
      async run() {
        const r = sqlite.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(r.changes || 0) } };
      },
      _runSync() {
        const r = sqlite.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(r.changes || 0) } };
      },
    };
    return statement;
  };
  return { sqlite, prepare, async batch(list) {
    sqlite.exec('BEGIN IMMEDIATE');
    try {
      const results = list.map((s) => s._runSync());
      sqlite.exec('COMMIT');
      return results;
    } catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  } };
}

async function setup(kind, t) {
  let req; let admin;
  if (kind === 'node') {
    const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true,
      captainDocumentUploadsEnabled: true, env: { DELIVERY_CODE_SECRET: 'saved-node-secret' } });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(async () => { await new Promise((r) => server.close(r)); });
    const base = `http://127.0.0.1:${server.address().port}`;
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const res = await fetch(base + pathname, { method,
        headers: { 'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined });
      return { status: res.status, data: await res.json().catch(() => ({})) };
    };
    admin = (await req('/api/auth/login', { method: 'POST',
      body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } })).data;
  } else {
    const worker = await import('../worker/src/index.js');
    const env = { DB: fakeD1(), ADMIN_EMAIL: 'admin@saved.test',
      ADMIN_PASSWORD: 'admin-password-123', CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1', DELIVERY_CODE_SECRET: 'saved-worker-secret' };
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const res = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
        method,
        headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined }), env);
      return { status: res.status, data: await res.json().catch(() => ({})) };
    };
    admin = (await req('/api/auth/login', { method: 'POST',
      body: { identifier: 'admin@saved.test', password: 'admin-password-123' } })).data;
  }
  assert.ok(admin.token, JSON.stringify(admin));
  const register = async (role, extra = {}) => {
    const r = await req('/api/auth/register', { method: 'POST', body: {
      role, name: role, phone: nextPhone(), password: 'password123', gender: 'male', ...extra } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  };
  const makeCaptain = async () => {
    const captain = await register('captain', { vehicleType: 'taxi', vehiclePlate: 'ABC123' });
    await approveCaptainDocuments(req, captain.token, admin.token);
    const verified = await req(`/api/admin/users/${captain.user.id}/verify`,
      { method: 'POST', token: admin.token, body: {} });
    assert.equal(verified.status, 200, JSON.stringify(verified.data));
    return captain;
  };
  return { req, register, makeCaptain };
}

for (const kind of ['node', 'worker']) {
  test(`${kind}: saved address/passenger duplicates return the existing row`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register('customer');

    const first = await s.req('/api/me/addresses', { method: 'POST', token: customer.token,
      body: { label: 'البيت', kind: 'home', address: 'شارع التحرير عمارة 5 الزقازيق' } });
    assert.equal(first.status, 201, JSON.stringify(first.data));
    // Same place, Arabic spelling variant: no second copy.
    const again = await s.req('/api/me/addresses', { method: 'POST', token: customer.token,
      body: { label: 'بيتي', kind: 'home', address: 'شارع التحرير عماره ٥ الزقازيق' } });
    assert.equal(again.status, 200, JSON.stringify(again.data));
    assert.equal(again.data.duplicatePrevented, true);
    assert.equal(again.data.address.id, first.data.address.id);
    const addresses = await s.req('/api/me/addresses', { token: customer.token });
    assert.equal(addresses.data.addresses.length, 1);

    const passenger = { name: 'ابني كريم', relationship: 'son', gender: 'male', phone: '01012345678' };
    const p1 = await s.req('/api/me/passengers', { method: 'POST', token: customer.token, body: passenger });
    assert.equal(p1.status, 201, JSON.stringify(p1.data));
    const p2 = await s.req('/api/me/passengers', { method: 'POST', token: customer.token, body: passenger });
    assert.equal(p2.status, 200, JSON.stringify(p2.data));
    assert.equal(p2.data.duplicatePrevented, true);
    assert.equal(p2.data.passenger.id, p1.data.passenger.id);
    const passengers = await s.req('/api/me/passengers', { token: customer.token });
    assert.equal(passengers.data.passengers.length, 1);
  });

  test(`${kind}: unselected captain sees no exact address, note or passenger phone`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register('customer');
    const captain = await s.makeCaptain();
    const order = await s.req('/api/orders', { method: 'POST', token: customer.token, body: {
      type: 'ride', vehicleType: 'taxi', passengerCount: 1, pickupAddress: 'شارع التحرير عمارة 5 شقة 9 الزقازيق',
      dropoffAddress: 'شارع الجلاء عمارة 2 الزقازيق', proposedFare: 60,
      passengerGender: 'male', passengerRelationship: 'son',
      passengerName: 'ابني كريم', passengerPhone: '01012345678',
      notes: 'عمارة 5 الدور التالت', idempotencyKey: `saved-${kind}-privacy-1` } });
    assert.equal(order.status, 201, JSON.stringify(order.data));

    const open = await s.req('/api/orders/open', { token: captain.token });
    assert.equal(open.status, 200, JSON.stringify(open.data));
    const seen = (open.data.orders || []).find((o) => o.id === order.data.order.id);
    assert.ok(seen, 'captain sees the open order');
    assert.equal(seen.locationExact, false);
    assert.equal(seen.passengerPhone, null);
    assert.equal(seen.passengerName, null);
    assert.equal(seen.notes, null);
    const raw = JSON.stringify(seen);
    assert.equal(raw.includes('عمارة 5'), false);
    assert.equal(raw.includes('01012345678'), false);
  });
}

test('saved places UI: delete confirms by name, save is opt-in without nagging', () => {
  const app = read('public/app.js');
  assert.match(app, /تحذف العنوان المحفوظ «\$\{target\?\.label/);
  assert.match(app, /تحذف الراكب المحفوظ «\$\{target\?\.name/);
  assert.match(app, /aria-label="حذف العنوان المحفوظ/);
  assert.match(app, /aria-label="حذف الراكب المحفوظ/);
  assert.match(app, /العنوان ده محفوظ عندك بالفعل/);
  assert.match(app, /الراكب ده محفوظ عندك بالفعل/);
  // Saving a passenger is an unchecked opt-in; declining is never re-asked
  // inside the same order.
  assert.match(app, /name="savePassenger" value="1" \$\{d\.savePassenger\?'checked':''\}/);
  assert.match(app, /مش هنسألك تاني في الطلب ده/);
});
