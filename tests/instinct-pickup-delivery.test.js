'use strict';
// Instinct «وصّل حاجة» inspection: description, two different addresses,
// a complete-or-empty recipient pair, recipient privacy before selection
// and after the order ends, and duplicate-submit safety. Rejected as
// invented policy: mandatory size tiers and size-based pricing (the
// customer sets the fare; captains accept or negotiate), mandatory
// recipient (privacy/terms promise the pair is optional), and any
// arrival-time promise.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const domain = require('../src/domain');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
let seq = 88000000;
const phone = () => `012${String(seq++).slice(-8)}`;

const base = {
  type: 'pickup_delivery', placeName: 'أحمد', details: 'شنطة هدوم',
  pickupAddress: '12 شارع التحرير، الزقازيق', dropoffAddress: '5 شارع الجامعة، الزقازيق',
  proposedFare: 50,
};

test('validate: same place rejected by text or pin; recipient pair complete-or-empty', async () => {
  const worker = await import('../worker/src/index.js');
  for (const validate of [domain.validateOrderInput, worker.validateOrderInput]) {
    assert.equal(validate({ ...base }).ok, true, 'recipient pair may stay empty');
    assert.equal(validate({ ...base, recipientName: 'سارة', recipientPhone: '01012345678' }).ok, true);
    const sameText = validate({ ...base, dropoffAddress: '١٢ شارع التحرير الزقازيق' });
    assert.equal(sameText.ok, false);
    assert.match(sameText.errors.join(' '), /نفس المكان/);
    const samePin = validate({ ...base, pickupLat: 30.5, pickupLng: 31.5, pickupPinConfirmed: true,
      dropoffLat: 30.5, dropoffLng: 31.5, dropoffPinConfirmed: true });
    assert.equal(samePin.ok, false);
    assert.match(samePin.errors.join(' '), /نفس المكان/);
    assert.match(validate({ ...base, recipientName: 'سارة' }).errors.join(' '), /اكتب رقم المستلم/);
    assert.match(validate({ ...base, recipientPhone: '01012345678' }).errors.join(' '), /اكتب اسم المستلم/);
    assert.match(validate({ ...base, recipientName: 'سارة', recipientPhone: '01312345678' }).errors.join(' '),
      /11 رقم ويبدأ بـ01/);
    const normalized = validate({ ...base, recipientName: 'سارة', recipientPhone: '+٢٠ ١٠١٢٣٤٥٦٧٨' });
    assert.equal(normalized.ok, true, JSON.stringify(normalized.errors));
    assert.equal(normalized.recipientPhone, '01012345678');
    assert.equal(validate({ ...base, details: '  ' }).ok, false, 'description required');
    assert.equal(validate({ ...base, pickupAddress: '' }).ok, false);
    assert.equal(validate({ ...base, dropoffAddress: '' }).ok, false);
  }
});

async function scenario(req, register, label) {
  const customer = await register('customer');
  const captain = await register('captain');
  const body = { ...base, recipientName: 'سارة المستلمة', recipientPhone: '01012345678',
    idempotencyKey: `instinct-pickup-${label}-1` };
  const created = await req('/api/orders', { method: 'POST', token: customer.token, body });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const order = created.data.order;
  assert.equal(order.recipientPhone, '01012345678', `${label}: owner sees recipient`);
  // Duplicate submit / lost response returns the same order, never a twin.
  const retry = await req('/api/orders', { method: 'POST', token: customer.token, body });
  assert.equal(retry.data.order.id, order.id, `${label}: duplicate prevented`);
  assert.equal(retry.data.duplicatePrevented, true);

  // Unselected captain: approximate areas only, no recipient identity.
  const open = await req('/api/orders/open', { token: captain.token });
  const openOrder = open.data.orders.find((o) => o.id === order.id);
  assert.ok(openOrder, `${label}: open order visible`);
  assert.equal(openOrder.locationExact, false);
  assert.equal(openOrder.recipientName, null);
  assert.equal(openOrder.recipientPhone, null);
  assert.ok(!JSON.stringify(openOrder).includes('سارة المستلمة'), `${label}: recipient name leak`);
  assert.ok(!JSON.stringify(openOrder).includes('01012345678'), `${label}: recipient phone leak`);
  assert.ok(!JSON.stringify(openOrder).includes('12 شارع التحرير'), `${label}: exact address leak`);

  const offer = await req(`/api/orders/${order.id}/offers`, { method: 'POST', token: captain.token,
    body: { kind: 'accept', idempotencyKey: `instinct-pickup-offer-${label}` } });
  assert.equal(offer.status, 201, JSON.stringify(offer.data));
  const accepted = await req(`/api/orders/${order.id}/accept-offer`, { method: 'POST',
    token: customer.token, body: { offerId: offer.data.offer.id } });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
  const active = await req('/api/orders/mine', { token: captain.token });
  const activeOrder = active.data.orders.find((o) => o.id === order.id);
  assert.equal(activeOrder.recipientName, 'سارة المستلمة', `${label}: selected captain sees recipient`);
  assert.equal(activeOrder.recipientPhone, '01012345678');

  // After cancellation the captain's window closes again.
  const cancelled = await req(`/api/orders/${order.id}/cancel`, { method: 'POST',
    token: customer.token, body: { reason: 'غيرت رأيي ومش محتاج التوصيل', category: 'changed_mind' } });
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.data));
  const after = await req('/api/orders/mine', { token: captain.token });
  const afterOrder = after.data.orders.find((o) => o.id === order.id);
  assert.equal(afterOrder.recipientName, null, `${label}: recipient hidden after cancel`);
  assert.equal(afterOrder.recipientPhone, null);
  assert.equal(afterOrder.locationExact, false);
}

test('Node: recipient privacy window + duplicate create', async (t) => {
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
      role, name: role, phone: phone(), password: 'password123', gender: 'male',
      ...(role === 'captain' ? { vehicleType: 'taxi', vehiclePlate: 'د 1' } : {}),
    } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    if (role === 'captain') {
      server.db.prepare("UPDATE users SET verification_status='verified' WHERE id=?").run(r.data.user.id);
    }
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

test('Worker: recipient privacy window + duplicate create', async () => {
  const worker = await import('../worker/src/index.js');
  const db = createFakeD1();
  const env = { DB: db, ADMIN_EMAIL: 'admin@pickup.test', ADMIN_PASSWORD: 'admin-password-123' };
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method, headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
        ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined }), env);
    return { status: response.status, data: await response.json().catch(() => ({})) };
  };
  const register = async (role) => {
    const r = await req('/api/auth/register', { method: 'POST', body: {
      role, name: role, phone: phone(), password: 'password123', gender: 'male',
      ...(role === 'captain' ? { vehicleType: 'taxi', vehiclePlate: 'د 1' } : {}),
    } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    if (role === 'captain') {
      db.sqlite.prepare("UPDATE users SET verification_status='verified' WHERE id=?").run(r.data.user.id);
    }
    return r.data;
  };
  await scenario(req, register, 'worker');
});

test('frontend: clear description/recipient, masked review, no size pricing or time promise', () => {
  const app = read('public/app.js');
  assert.match(app, /بتبعت إيه؟/);
  assert.match(app, /شنطة هدوم، مفتاح، ورق/);
  assert.match(app, /مين هيستلم؟/);
  assert.match(app, /الكابتن المختار بس هيشوفهم بعد ما تختاره/);
  assert.match(app, /الاستلام والتسليم نفس المكان\. راجع العنوانين\./);
  assert.match(app, /اكتب رقم المستلم أو امسح اسم المستلم\./);
  assert.match(app, /رقم المستلم لازم 11 رقم ويبدأ بـ01، أو 10 أرقام من غير الصفر\./);
  assert.match(app, /••••\$\{String\(d\.recipientPhone\)/);
  assert.match(app, /مفيش تسعير بالحجم/);
  assert.doesNotMatch(app, /حجم الحاجة|تسعير حسب الحجم|هنوصله في أسرع وقت/);
});
