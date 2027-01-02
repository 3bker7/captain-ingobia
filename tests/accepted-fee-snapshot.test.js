'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { approveCaptainDocuments } = require('./helpers/captain-documents');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');
let seq = 99000000;
const phone = () => `015${String(seq++).slice(-8)}`;

function fakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8'));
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
  return {
    sqlite,
    prepare,
    async batch(statements) {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const results = statements.map((s) => s._runSync());
        sqlite.exec('COMMIT');
        return results;
      } catch (e) {
        sqlite.exec('ROLLBACK');
        throw e;
      }
    },
  };
}

async function setup(kind, t) {
  let req; let admin; let sqlite;
  if (kind === 'node') {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-fee-snapshot-'));
    const server = createApp({
      dbPath: path.join(dir, 'test.sqlite'), allowDevAdminBootstrap: true,
      captainDocumentUploadsEnabled: true,
      env: { CAPTAIN_DAILY_FREE_FEE_ORDERS: '0', DELIVERY_CODE_SECRET: 'fee-snapshot-node-secret' },
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(async () => {
      await new Promise((r) => server.close(r));
      fs.rmSync(dir, { recursive: true, force: true });
    });
    const base = `http://127.0.0.1:${server.address().port}`;
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await fetch(`${base}${pathname}`, {
        method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: response.status, data: await response.json() };
    };
    admin = (await req('/api/auth/login', {
      method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' },
    })).data;
    sqlite = server.db;
  } else {
    const worker = await import('../worker/src/index.js');
    const db = fakeD1();
    sqlite = db.sqlite;
    const env = {
      DB: db, ADMIN_EMAIL: 'admin@fee-snapshot.test', ADMIN_PASSWORD: 'admin-password-123',
      CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1', CAPTAIN_DAILY_FREE_FEE_ORDERS: '0', DELIVERY_CODE_SECRET: 'fee-snapshot-worker-secret',
    };
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
        method,
        headers: {
          'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      }), env);
      return { status: response.status, data: await response.json() };
    };
    admin = (await req('/api/auth/login', {
      method: 'POST', body: { identifier: 'admin@fee-snapshot.test', password: 'admin-password-123' },
    })).data;
  }

  const register = async (role, extra = {}) => {
    const r = await req('/api/auth/register', {
      method: 'POST',
      body: { role, name: role, phone: phone(), password: 'password123', gender: 'male', ...extra },
    });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  };
  const makeCaptain = async () => {
    const captain = await register('captain', { vehicleType: 'taxi' });
    await approveCaptainDocuments(req, captain.token, admin.token);
    const verified = await req(`/api/admin/users/${captain.user.id}/verify`, {
      method: 'POST', token: admin.token, body: {},
    });
    assert.equal(verified.status, 200, JSON.stringify(verified.data));
    return captain;
  };
  // Replace the active 50-100 tier fee through the real admin endpoints.
  const setTierFee50100 = async (fee) => {
    const config = await req('/api/config');
    const current = config.data.feeTiers.find((tier) => tier.minFare === 50 && tier.maxFare === 100);
    assert.ok(current, JSON.stringify(config.data.feeTiers));
    const off = await req(`/api/admin/fee-tiers/${current.id}/deactivate`, {
      method: 'POST', token: admin.token, body: { reason: 'استبدال شريحة للاختبار' },
    });
    assert.equal(off.status, 200, JSON.stringify(off.data));
    const added = await req('/api/admin/fee-tiers', {
      method: 'POST', token: admin.token, body: { minFare: 50, maxFare: 100, fee, reason: 'استبدال شريحة للاختبار' },
    });
    assert.equal(added.status, 201, JSON.stringify(added.data));
    assert.equal(added.data.feeTiers.find((tier) => tier.minFare === 50 && tier.maxFare === 100).fee, fee);
  };
  let orderSeq = 0;
  const acceptedOrder = async (customer, captain) => {
    orderSeq += 1;
    const created = await req('/api/orders', {
      method: 'POST', token: customer.token,
      body: {
        type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب',
        details: 'غرض', purchaseEstimate: 200, proposedFare: 100,
      },
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const order = created.data.order;
    const offer = await req(`/api/orders/${order.id}/offers`, {
      method: 'POST', token: captain.token,
      body: { kind: 'accept', idempotencyKey: `${kind}-fee-snapshot-${orderSeq}` },
    });
    assert.equal(offer.status, 201, JSON.stringify(offer.data));
    const accepted = await req(`/api/orders/${order.id}/accept-offer`, {
      method: 'POST', token: customer.token, body: { offerId: offer.data.offer.id },
    });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
    return accepted.data.order;
  };
  const deliver = async (customer, captain, order) => {
    for (const status of ['en_route_pickup', 'arrived_pickup']) {
      const r = await req(`/api/orders/${order.id}/transition`, {
        method: 'POST', token: captain.token, body: { status },
      });
      assert.equal(r.status, 200, JSON.stringify(r.data));
    }
    await req(`/api/orders/${order.id}/purchase`, {
      method: 'POST', token: captain.token, body: { actualPurchaseAmount: 200 },
    });
    await req(`/api/orders/${order.id}/transition`, {
      method: 'POST', token: captain.token, body: { status: 'en_route_customer' },
    });
    const delivered = await req(`/api/orders/${order.id}/transition`, {
      method: 'POST', token: captain.token, body: { status: 'delivered' },
    });
    assert.equal(delivered.status, 200, JSON.stringify(delivered.data));
    const shown = await req(`/api/orders/${order.id}/confirm-receipt`, {
      method: 'POST', token: customer.token, body: { action: 'display' },
    });
    assert.match(shown.data.deliveryCode, /^\d{4}$/);
    return shown.data.deliveryCode;
  };
  const verify = (captain, orderId, code) => req(`/api/orders/${orderId}/delivery-code-verify`, {
    method: 'POST', token: captain.token, body: { code },
  });
  return { req, admin, sqlite, register, makeCaptain, setTierFee50100, acceptedOrder, deliver, verify };
}

for (const kind of ['node', 'worker']) {
  test(`${kind} accepted order keeps agreed platform fee after tier changes; repair never infers historical fee`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register('customer');
    const captain = await s.makeCaptain();
    const row = (id) => s.sqlite.prepare(
      'SELECT status, platform_fee, standard_platform_fee FROM orders WHERE id=?',
    ).get(id);
    const ledgerFor = (id) => s.sqlite.prepare(
      'SELECT type, amount FROM ledger WHERE order_id=? ORDER BY type',
    ).all(id);

    // Fare 100 is accepted while the 50-100 tier fee is 10: the snapshot
    // must be stored at acceptance, before any completion.
    const first = await s.acceptedOrder(customer, captain);
    assert.equal(first.standardPlatformFee, null, 'customer acceptance response never carries the captain fee');
    const captainFirst = await s.req(`/api/orders/${first.id}`, { token: captain.token });
    assert.equal(captainFirst.data.order.standardPlatformFee, 10, 'captain view carries the fee snapshot');
    assert.equal(row(first.id).standard_platform_fee, 10);

    // Admin raises the tier to 15 after acceptance; completion must still
    // charge the agreed 10, not the current tier.
    await s.setTierFee50100(15);
    const firstCode = await s.deliver(customer, captain, first);
    const completed = await s.verify(captain, first.id, firstCode);
    assert.equal(completed.status, 200, JSON.stringify(completed.data));
    assert.equal(completed.data.order.standardPlatformFee, 10);
    assert.equal(completed.data.order.platformFee, 10, 'tier change after acceptance must not reprice the order');
    assert.deepEqual(ledgerFor(first.id).map((r) => [r.type, r.amount]), [
      ['captain_debt_accrued', -10], ['captain_net_fare', 90],
      ['customer_fee', 0], ['platform_fee', -10],
    ]);
    const completedAudit = s.sqlite.prepare(
      "SELECT metadata FROM audit_log WHERE entity='order' AND entity_id=? AND action='completed'",
    ).get(first.id);
    assert.equal(JSON.parse(completedAudit.metadata).standardFeeSource, 'acceptance_snapshot');

    // Repair with a trusted stored record: ledger lost, tiers now 15, the
    // stored snapshot/charged fee restore exactly 10/90 with no inference.
    s.sqlite.prepare('DELETE FROM ledger WHERE order_id=?').run(first.id);
    const repaired = await s.verify(captain, first.id, firstCode);
    assert.equal(repaired.status, 200, JSON.stringify(repaired.data));
    assert.equal(repaired.data.duplicatePrevented, true);
    assert.deepEqual(ledgerFor(first.id).map((r) => [r.type, r.amount]), [
      ['captain_debt_accrued', -10], ['captain_net_fare', 90],
      ['customer_fee', 0], ['platform_fee', -10],
    ], 'repair restores the stored fee, not the current 15 tier');

    // Repair with NO trusted source: a completed order whose stored fees,
    // ledger, exemption reservation and fee audit metadata are all gone.
    // Current tiers (15) must not be turned into a guessed historical fee;
    // the order is queued once for financial review instead.
    const second = await s.acceptedOrder(customer, captain);
    assert.equal(second.standardPlatformFee, null, 'customer never receives the captain fee');
    const captainSecond = await s.req(`/api/orders/${second.id}`, { token: captain.token });
    assert.equal(captainSecond.data.order.standardPlatformFee, 15, 'new acceptance uses the new tier');
    const secondCode = await s.deliver(customer, captain, second);
    assert.equal((await s.verify(captain, second.id, secondCode)).status, 200);
    s.sqlite.prepare('UPDATE orders SET platform_fee=NULL, standard_platform_fee=NULL WHERE id=?').run(second.id);
    s.sqlite.prepare('DELETE FROM ledger WHERE order_id=?').run(second.id);
    s.sqlite.prepare('DELETE FROM fee_exemption_uses WHERE order_id=?').run(second.id);
    s.sqlite.prepare(
      "DELETE FROM audit_log WHERE entity='order' AND entity_id=? AND action IN ('completed','offer_accepted')",
    ).run(second.id);
    const unrepaired = await s.verify(captain, second.id, secondCode);
    assert.equal(unrepaired.status, 200, JSON.stringify(unrepaired.data));
    assert.equal(unrepaired.data.duplicatePrevented, true);
    assert.equal(row(second.id).platform_fee, null, 'no guessed charged fee is written');
    assert.equal(row(second.id).standard_platform_fee, null, 'no guessed standard fee is written');
    assert.equal(ledgerFor(second.id).length, 0, 'no guessed ledger rows are written');
    const flags = () => s.sqlite.prepare(
      `SELECT COUNT(*) c FROM fraud_flags WHERE order_id=?
       AND reason='completed_financials_review_required' AND status='open'`,
    ).get(second.id).c;
    assert.equal(flags(), 1, 'order is queued for financial review');
    await s.verify(captain, second.id, secondCode);
    assert.equal(flags(), 1, 'financial-review queue entry is recorded once');
    assert.equal(ledgerFor(second.id).length, 0);

    // Legacy transition: an order accepted before the snapshot existed
    // (standard_platform_fee NULL) completes on current tiers, recorded as
    // such in the audit metadata. New acceptances always snapshot, so this
    // path only drains pre-snapshot orders.
    const third = await s.acceptedOrder(customer, captain);
    s.sqlite.prepare('UPDATE orders SET standard_platform_fee=NULL WHERE id=?').run(third.id);
    await s.setTierFee50100(20);
    const thirdCode = await s.deliver(customer, captain, third);
    const legacy = await s.verify(captain, third.id, thirdCode);
    assert.equal(legacy.status, 200, JSON.stringify(legacy.data));
    assert.equal(legacy.data.order.platformFee, 20);
    const legacyAudit = s.sqlite.prepare(
      "SELECT metadata FROM audit_log WHERE entity='order' AND entity_id=? AND action='completed'",
    ).get(third.id);
    assert.equal(JSON.parse(legacyAudit.metadata).standardFeeSource, 'legacy_current_tiers_transition');
  });
}
