'use strict';
// Fraud/trust review signals (ChatGPT fraud review vs current tree):
// strong-identity/pattern evidence goes to a human; nothing here bans,
// blocks, or penalizes automatically, and no signal uses a shared
// device/network/IP. Node and Worker must behave identically.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { createApp, RATE_LIMITS } = require('../src/server');
const domain = require('../src/domain');
const { pngDataUrl } = require('./helpers/captain-documents');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
let seq = 42000000;
const nextPhone = () => `010${String(seq++).slice(-8)}`;
const now = () => new Date().toISOString();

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
  let req; let sqlite; let admin;
  if (kind === 'node') {
    const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true,
      captainDocumentUploadsEnabled: true, env: { DELIVERY_CODE_SECRET: 'fraud-node-secret' } });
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
    sqlite = server.db;
    admin = (await req('/api/auth/login', { method: 'POST',
      body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } })).data;
  } else {
    const worker = await import('../worker/src/index.js');
    const db = fakeD1();
    sqlite = db.sqlite;
    const env = { DB: db, ADMIN_EMAIL: 'admin@fraud.test', ADMIN_PASSWORD: 'admin-password-123',
      CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1', DELIVERY_CODE_SECRET: 'fraud-worker-secret' };
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const res = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
        method,
        headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined }), env);
      return { status: res.status, data: await res.json().catch(() => ({})) };
    };
    admin = (await req('/api/auth/login', { method: 'POST',
      body: { identifier: 'admin@fraud.test', password: 'admin-password-123' } })).data;
  }
  assert.ok(admin.token, JSON.stringify(admin));
  const register = async (role, extra = {}) => {
    const r = await req('/api/auth/register', { method: 'POST', body: {
      role, name: role, phone: nextPhone(), password: 'password123', gender: 'male', ...extra } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  };
  const signals = (type) => sqlite.prepare(
    'SELECT * FROM account_risk_signals WHERE signal_type=?').all(type);
  const flags = (reason) => sqlite.prepare(
    'SELECT * FROM fraud_flags WHERE reason=?').all(reason);
  return { req, sqlite, admin, register, signals, flags };
}

test('GPS integrity: coercive types, confirmed-without-pin, impossible distance', async () => {
  const worker = await import('../worker/src/index.js');
  for (const validate of [domain.validateOrderInput, worker.validateOrderInput]) {
    const base = { type: 'purchase', placeName: 'محل', pickupAddress: 'أ',
      dropoffAddress: 'ب', details: 'غرض', purchaseEstimate: 100, proposedFare: 50 };
    // true -> 1 and [30.5] -> 30.5 must not become plausible pins.
    assert.equal(validate({ ...base, pickupLat: true, pickupLng: 31.2,
      pickupPinConfirmed: true }).ok, false);
    assert.equal(validate({ ...base, pickupLat: [30.5], pickupLng: 31.2,
      pickupPinConfirmed: true }).ok, false);
    assert.equal(validate({ ...base, pickupLat: 30.5, pickupLng: 31.2,
      pickupAccuracy: true, pickupPinConfirmed: true }).ok, false);
    // Claiming confirmation without coordinates is fabricated input.
    assert.equal(validate({ ...base, pickupPinConfirmed: true }).ok, false);
    // Cairo pickup, pin on another continent: not a deliverable order.
    assert.equal(validate({ ...base,
      pickupLat: 30.0444, pickupLng: 31.2357, pickupPinConfirmed: true,
      dropoffLat: 40.7128, dropoffLng: -74.006, dropoffPinConfirmed: true }).ok, false);
    // Ordinary confirmed pins still pass.
    assert.equal(validate({ ...base,
      pickupLat: 30.0444, pickupLng: 31.2357, pickupAccuracy: 12, pickupPinConfirmed: true,
      dropoffLat: 31.2001, dropoffLng: 29.9187, dropoffPinConfirmed: '1' }).ok, true);
  }
  assert.equal(RATE_LIMITS['order-cancel'].limit, 20);
  assert.equal(worker.RATE_LIMITS['order-cancel'].limit, 20);
});

for (const kind of ['node', 'worker']) {
  test(`${kind}: document file shared across captain accounts -> review signal, upload stands`, async (t) => {
    const s = await setup(kind, t);
    const first = await s.register('captain', { vehicleType: 'taxi' });
    const second = await s.register('captain', { vehicleType: 'taxi' });
    const dataUrl = pngDataUrl(640, 400, 777001);
    const up1 = await s.req('/api/me/documents', { method: 'POST', token: first.token,
      body: { documentType: 'national_id', dataUrl, fileName: 'id.png' } });
    assert.equal(up1.status, 201, JSON.stringify(up1.data));
    assert.equal(s.signals('shared_identity_document').length, 0);
    const up2 = await s.req('/api/me/documents', { method: 'POST', token: second.token,
      body: { documentType: 'national_id', dataUrl, fileName: 'id.png' } });
    // Not blocked and not auto-penalized; a human reviews the link.
    assert.equal(up2.status, 201, JSON.stringify(up2.data));
    const found = s.signals('shared_identity_document');
    assert.equal(found.length, 1);
    assert.equal(found[0].user_id, second.user.id);
    assert.equal(found[0].related_user_id, first.user.id);
    assert.equal(found[0].severity, 'high');
    assert.equal(s.flags('captain_document_shared_across_accounts').length, 1);
    // The uploader is not tipped off, and the reviewer sees the mark.
    assert.equal(up2.data.document.duplicateAcrossAccounts, false);
    const adminView = await s.req(`/api/admin/documents/${up2.data.document.id}`,
      { token: s.admin.token });
    assert.equal(adminView.status, 200, JSON.stringify(adminView.data));
    assert.equal(adminView.data.document.duplicateAcrossAccounts, true);
  });

  test(`${kind}: coupon redeemed by email-variant accounts -> review signal, redemption stands`, async (t) => {
    const s = await setup(kind, t);
    const created = await s.req('/api/admin/coupons', { method: 'POST', token: s.admin.token, body: {
      code: `FRAUD${kind.toUpperCase()}`, title: 'هدية', audience: 'customer',
      rewardType: 'fare_credit', amount: 10, maxRedemptions: 10, perUserLimit: 1 } });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const a = await s.register('customer', { email: `fraud.link.${kind}@gmail.com` });
    const b = await s.register('customer', { email: `fraudlink${kind}@googlemail.com` });
    const code = `FRAUD${kind.toUpperCase()}`;
    assert.equal((await s.req('/api/me/coupons/redeem',
      { method: 'POST', token: a.token, body: { code } })).status, 200);
    assert.equal(s.signals('coupon_shared_identity').length, 0);
    const second = await s.req('/api/me/coupons/redeem',
      { method: 'POST', token: b.token, body: { code } });
    assert.equal(second.status, 200, JSON.stringify(second.data));
    const found = s.signals('coupon_shared_identity');
    assert.equal(found.length, 1);
    assert.equal(found[0].user_id, b.user.id);
    assert.equal(found[0].related_user_id, a.user.id);
    assert.equal(s.flags('coupon_shared_identity_review').length, 1);
  });

  test(`${kind}: cancellation burst -> deduped review flag, no penalty`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register('customer');
    // Seven self-cancellations already today; the eighth via the API
    // crosses the burst threshold.
    for (let i = 0; i < 7; i++) {
      s.sqlite.prepare(`INSERT INTO orders(id,customer_id,type,place_name,pickup_address,
        dropoff_address,details,purchase_estimate,proposed_fare,status,cancelled_by,
        cancellation_reason,cancellation_category,cancelled_at,created_at,updated_at)
        VALUES(?,?, 'purchase','محل','أ','ب','غرض',100,50,'cancelled',?,
        'سبب حقيقي','changed_mind',?,?,?)`)
        .run(`ord_seed_${kind}_${i}`, customer.user.id, customer.user.id, now(), now(), now());
    }
    const created = await s.req('/api/orders', { method: 'POST', token: customer.token, body: {
      type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب',
      details: 'غرض', purchaseEstimate: 100, proposedFare: 50 } });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const cancelled = await s.req(`/api/orders/${created.data.order.id}/cancel`,
      { method: 'POST', token: customer.token,
        body: { reason: 'تغيرت الظروف فجأة', category: 'changed_mind' } });
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.data));
    assert.equal(s.flags('cancellation_burst_review').length, 1);
    // No trust incident or suspension is created by the signal itself.
    assert.equal(s.sqlite.prepare('SELECT COUNT(*) c FROM trust_incidents WHERE user_id=?')
      .get(customer.user.id).c, 0);
    const me = s.sqlite.prepare('SELECT status FROM users WHERE id=?').get(customer.user.id);
    assert.equal(me.status, 'active');
  });

  test(`${kind}: concentrated all-5-star ratings -> collusion review signal`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register('customer');
    const captain = await s.register('captain', { vehicleType: 'taxi' });
    // Four prior 5-star ratings from the same customer to this captain.
    for (let i = 0; i < 4; i++) {
      s.sqlite.prepare(`INSERT INTO orders(id,customer_id,captain_id,type,place_name,
        pickup_address,dropoff_address,details,purchase_estimate,proposed_fare,final_fare,
        status,created_at,updated_at,completed_at)
        VALUES(?,?,?,'purchase','محل','أ','ب','غرض',100,50,50,'completed',?,?,?)`)
        .run(`ord_seed_rat_${kind}_${i}`, customer.user.id, captain.user.id, now(), now(), now());
      s.sqlite.prepare('INSERT INTO ratings VALUES(?,?,?,?,?,?,?,?)')
        .run(`rat_seed_${kind}_${i}`, `ord_seed_rat_${kind}_${i}`,
          customer.user.id, captain.user.id, 5, '[]', null, now());
    }
    s.sqlite.prepare(`INSERT INTO orders(id,customer_id,captain_id,type,place_name,
      pickup_address,dropoff_address,details,purchase_estimate,proposed_fare,final_fare,
      status,created_at,updated_at,completed_at)
      VALUES(?,?,?,'purchase','محل','أ','ب','غرض',100,50,50,'completed',?,?,?)`)
      .run(`ord_rate_${kind}`, customer.user.id, captain.user.id, now(), now(), now());
    const rated = await s.req(`/api/orders/ord_rate_${kind}/rating`,
      { method: 'POST', token: customer.token, body: { stars: 5 } });
    assert.equal(rated.status, 201, JSON.stringify(rated.data));
    const found = s.signals('rating_collusion_pattern');
    assert.equal(found.length, 1);
    assert.equal(found[0].user_id, captain.user.id);
    assert.equal(found[0].related_user_id, customer.user.id);
    assert.equal(s.flags('rating_collusion_review').length, 1);
    // Second rating on the same order still refused (unique constraint).
    assert.equal((await s.req(`/api/orders/ord_rate_${kind}/rating`,
      { method: 'POST', token: customer.token, body: { stars: 5 } })).status, 409);
    assert.equal(s.flags('rating_collusion_review').length, 1);
  });
}

// Referral atomicity / Sybil review already landed before this slice;
// keep a source-level guard that the grant stays one guarded transition
// and shared device/network is never a signal.
test('referral grant stays atomic and device/network is never a signal', () => {
  for (const file of ['src/server.js', 'worker/src/index.js']) {
    const src = read(file);
    assert.match(src, /grant_token/);
    assert.match(src, /risk_review_status IN \('clear','approved'\)/);
    assert.doesNotMatch(src, /signal_type[^\n]*(device|network|ip_address)/i);
    assert.doesNotMatch(src, /add\('shared_(device|network|ip)'/);
  }
  assert.ok(crypto.randomUUID());
});
