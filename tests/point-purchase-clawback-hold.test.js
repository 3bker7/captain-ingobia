'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');

// Disputed/refunded point purchases (audit remainder 2027-01-01): unused
// points clawed back at once, spent points explicitly held and settled
// from the next credit, and a resolve path back to confirmed. No silent
// negative wallet, full audit + ledger trail, Node and Worker parity.
async function scenario(label, req, get, captain, admin) {
  const buy = (key, points, ref) => req('/api/captain/points/purchase', {
    method: 'POST', token: captain.token, body: { points, idempotencyKey: key, paymentReference: ref },
  });
  const act = (id, action, body = {}) => req(`/api/admin/point-purchases/${id}/${action}`, {
    method: 'POST', token: admin.token, body,
  });
  const purchaseRow = (id) => get('SELECT * FROM point_purchases WHERE id=?', id);
  const balance = () => get('SELECT balance FROM point_wallets WHERE captain_id=?', captain.user.id)?.balance || 0;

  const first = await buy(`${label}-1`, 5, 'TRX-A1');
  assert.equal(first.status, 201, JSON.stringify(first.data));
  const id = first.data.purchase.id;
  assert.equal((await act(id, 'confirm', { transferReference: 'TRX-A1' })).status, 200);
  assert.equal(balance(), 5);
  // Captain spends 2 of the 5 points.
  get("UPDATE point_wallets SET balance=3 WHERE captain_id=?", captain.user.id);

  // Dispute: 3 unused clawed back now, 2 spent explicitly held.
  const disputed = await act(id, 'dispute', { note: 'نزاع بنكي' });
  assert.equal(disputed.data.purchase.status, 'disputed', JSON.stringify(disputed.data));
  assert.equal(disputed.data.purchase.clawed_points, 3);
  assert.equal(disputed.data.purchase.held_points, 2);
  assert.equal(balance(), 0);
  assert.equal(get("SELECT COUNT(*) c FROM ledger WHERE type='negotiation_points_clawback' AND reference LIKE ?",
    `point_purchase_clawback:${id}:%`).c, 1);
  assert.ok(get("SELECT COUNT(*) c FROM audit_log WHERE entity='point_purchase' AND entity_id=? AND action='disputed'", id).c >= 1);
  const pointsView = await req('/api/captain/points', { token: captain.token });
  assert.equal(pointsView.data.points.heldPoints, 2);
  assert.equal(pointsView.data.points.paidBalance, 0);

  // Resolve back to confirmed: clawed points return, hold cleared.
  const resolved = await act(id, 'resolve', { note: 'البنك أكد الدفع' });
  assert.equal(resolved.data.purchase.status, 'confirmed', JSON.stringify(resolved.data));
  assert.equal(resolved.data.purchase.clawed_points, 0);
  assert.equal(resolved.data.purchase.held_points, 0);
  assert.equal(balance(), 3);
  assert.equal(get("SELECT COUNT(*) c FROM ledger WHERE type='negotiation_points_release' AND reference LIKE ?",
    `point_purchase_release:${id}:%`).c, 1);
  assert.ok(get("SELECT COUNT(*) c FROM audit_log WHERE entity_id=? AND action='dispute_resolved_confirmed'", id).c >= 1);

  // Dispute again, then refund: money back, unused clawed, spent held.
  await act(id, 'dispute', { note: 'نزاع تاني' });
  assert.equal(balance(), 0);
  const refunded = await act(id, 'refund', { note: 'استرداد موثق', transferReference: 'REF-A1' });
  assert.equal(refunded.data.purchase.status, 'refunded', JSON.stringify(refunded.data));
  assert.equal(refunded.data.purchase.held_points, 2);
  assert.equal(balance(), 0);
  const refundLedger = get("SELECT * FROM ledger WHERE type='negotiation_points_refund' AND reference=?",
    `point_purchase_refund:${id}`);
  assert.equal(Number(refundLedger.amount), 25);
  assert.equal(JSON.parse(refundLedger.metadata).heldPoints, 2);
  assert.ok(get("SELECT COUNT(*) c FROM audit_log WHERE entity_id=? AND action='refunded'", id).c >= 1);

  // Next confirmed purchase settles the hold before becoming spendable.
  const second = await buy(`${label}-2`, 4, 'TRX-A2');
  assert.equal((await act(second.data.purchase.id, 'confirm', { transferReference: 'TRX-A2' })).status, 200);
  assert.equal(balance(), 2);
  assert.equal(purchaseRow(id).held_points, 0);
  assert.equal(purchaseRow(id).clawed_points, 5);
  assert.equal(get("SELECT COUNT(*) c FROM ledger WHERE type='negotiation_points_held_offset' AND reference LIKE ?",
    `point_purchase_held_offset:${id}:%`).c, 1);
  assert.ok(get("SELECT COUNT(*) c FROM audit_log WHERE entity_id=? AND action='held_points_settled'", id).c >= 1);
  assert.equal((await req('/api/captain/points', { token: captain.token })).data.points.heldPoints, 0);

  // A pending (never credited) dispute claws nothing and cannot resolve;
  // confirming it afterwards still credits exactly once.
  const third = await buy(`${label}-3`, 2, 'TRX-A3');
  const pendingDispute = await act(third.data.purchase.id, 'dispute', { note: 'مراجعة قبل التأكيد' });
  assert.equal(pendingDispute.data.purchase.status, 'disputed');
  assert.equal(pendingDispute.data.purchase.clawed_points, 0);
  assert.equal(balance(), 2);
  const badResolve = await act(third.data.purchase.id, 'resolve', { note: 'محاولة رجوع' });
  assert.equal(badResolve.data.purchase.status, 'disputed');
  assert.equal((await act(third.data.purchase.id, 'confirm', { transferReference: 'TRX-A3' })).status, 200);
  assert.equal(balance(), 4);
}

test('Node disputed/refunded points: clawback, explicit hold, resolve, offset', async (t) => {
  const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true, env: {} });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await fetch(`${base}${pathname}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, data: await response.json().catch(() => ({})) };
  };
  const captain = (await req('/api/auth/register', { method: 'POST', body: {
    role: 'captain', name: 'كابتن نقاط', phone: '01077770011',
    email: 'clawback-node@example.test', password: 'password123', gender: 'male',
    vehicleType: 'taxi', vehiclePlate: 'أ ب ج 123',
  } })).data;
  const admin = (await req('/api/auth/login', { method: 'POST',
    body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } })).data;
  const get = (sql, ...params) => (/^UPDATE/.test(sql)
    ? server.db.prepare(sql).run(...params)
    : server.db.prepare(sql).get(...params));
  await scenario('node-claw', req, get, captain, admin);
});

function createFakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8'));
  function prepare(sql) {
    let params = [];
    const statement = {
      bind(...values) { params = values.map((v) => (v === undefined ? null : v)); return statement; },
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
  }
  return {
    sqlite, prepare,
    async batch(statements) {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const results = statements.map((statement) => statement._runSync());
        sqlite.exec('COMMIT');
        return results;
      } catch (error) { sqlite.exec('ROLLBACK'); throw error; }
    },
  };
}

test('Worker disputed/refunded points: clawback, explicit hold, resolve, offset', async () => {
  const worker = await import('../worker/src/index.js');
  const db = createFakeD1();
  const env = { DB: db, ADMIN_EMAIL: 'owner@example.com', ADMIN_PASSWORD: 'a-strong-admin-password' };
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }), env);
    return { status: response.status, data: await response.json().catch(() => ({})) };
  };
  const captain = (await req('/api/auth/register', { method: 'POST', body: {
    role: 'captain', name: 'كابتن نقاط Worker', phone: '01077770012',
    email: 'clawback-worker@example.test', password: 'password123', gender: 'male',
    vehicleType: 'taxi', vehiclePlate: 'أ ب ج 123',
  } })).data;
  const admin = (await req('/api/auth/login', { method: 'POST',
    body: { identifier: 'owner@example.com', password: 'a-strong-admin-password' } })).data;
  const get = (sql, ...params) => (/^UPDATE/.test(sql)
    ? db.sqlite.prepare(sql).run(...params)
    : db.sqlite.prepare(sql).get(...params));
  await scenario('worker-claw', req, get, captain, admin);
});

test('clawback/hold schema, migration and UI contract are present', () => {
  for (const file of ['worker/schema.sql', 'db/schema.sql',
    'worker/migrations/0044_point_purchase_clawback_hold.sql']) {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    assert.match(text, /clawed_points/);
    assert.match(text, /held_points/);
  }
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  assert.match(app, /admin-resolve-purchase/);
  assert.match(app, /heldPoints/);
});
