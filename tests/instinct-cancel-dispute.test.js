'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');

// Instinct cancel/dispute inspection: reason first, money effect stated
// before confirming, one submission at a time, dispute state shown with
// no time/outcome promise. Rejected: dispute only after delivery/cancel
// (an active order must be freezable) and any compensation promise.
test('frontend cancel/dispute panels: reason chips, money effect, single-flight, no promise', () => {
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  assert.match(app, /اختار السبب الأول، واكتبه باختصار/);
  assert.match(app, /cancellationMoneyEffect/);
  assert.match(app, /مفيش رسوم منصة على طلب ما كملش، ومفيش مبلغ إلغاء/);
  assert.match(app, /category: state\.cancelCategory/);
  assert.doesNotMatch(app, /prompt\('سبب الإلغاء/);
  assert.doesNotMatch(app, /prompt\('سبب النزاع/);
  assert.match(app, /if \(state\.cancelBusy\) return;/);
  assert.match(app, /if \(state\.disputeBusy\) return;/);
  assert.match(app, /النزاع مفتوح\. بنراجعه/);
  assert.match(app, /مفيش وعد بموعد قرار أو نتيجة معينة/);
  assert.doesNotMatch(app, /هيترجع لك|تعويض مضمون/);
  // No dead dispute button on finished/disputed orders.
  assert.match(app, /!\['completed', 'cancelled', 'disputed'\]\.includes\(order\.status\)/);
  // Cancelled card states the real reason and the money effect.
  assert.match(app, /اتلغى بسبب:/);
});

async function disputeScenario(req, phoneBase) {
  let seq = phoneBase;
  const phone = () => `012${String(seq++).padStart(8, '0')}`;
  const customer = await req('/api/auth/register', { method: 'POST', body: {
    role: 'customer', name: 'عميل إلغاء ونزاع', phone: phone(), password: 'password123', gender: 'male',
  } });
  assert.equal(customer.status, 201, JSON.stringify(customer.data));
  const token = customer.data.token;
  const created = await req('/api/orders', { method: 'POST', token, body: {
    type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب',
    details: 'طلب', purchaseEstimate: 0, proposedFare: 50,
  } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const orderId = created.data.order.id;

  // Dispute without a real reason is refused and changes nothing.
  for (const body of [{}, { reason: '  ' }, { reason: 'لا' }]) {
    const refused = await req(`/api/orders/${orderId}/dispute`, { method: 'POST', token, body });
    assert.equal(refused.status, 422, JSON.stringify(refused.data));
    assert.equal(refused.data.code, 'dispute_reason_required');
  }
  const disputed = await req(`/api/orders/${orderId}/dispute`,
    { method: 'POST', token, body: { reason: '  المشكلة   واضحة  ' } });
  assert.equal(disputed.status, 200, JSON.stringify(disputed.data));
  assert.equal(disputed.data.order.status, 'disputed');
  // A second dispute cannot open a second file.
  const again = await req(`/api/orders/${orderId}/dispute`,
    { method: 'POST', token, body: { reason: 'نزاع تاني' } });
  assert.equal(again.status, 409);
}

test('node dispute requires a real reason', async () => {
  const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await fetch(`${base}${pathname}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, data: await response.json() };
  };
  try { await disputeScenario(req, 43000000); }
  finally { await new Promise((resolve) => server.close(resolve)); }
});

test('worker dispute requires a real reason', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker', 'schema.sql'), 'utf8'));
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
  const db = { prepare, async batch(statements) {
    sqlite.exec('BEGIN IMMEDIATE');
    try { const out = statements.map((s) => s._runSync()); sqlite.exec('COMMIT'); return out; }
    catch (error) { sqlite.exec('ROLLBACK'); throw error; }
  } };
  const worker = await import('../worker/src/index.js');
  const env = { DB: db, ADMIN_EMAIL: 'admin@cancel.test', ADMIN_PASSWORD: 'admin-password-123' };
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method,
      headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
        ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }), env);
    return { status: response.status, data: await response.json() };
  };
  await disputeScenario(req, 44000000);
});
