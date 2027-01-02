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
let seq = 88000000;
const phone = () => `010${String(seq++).slice(-8)}`;

function fakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8'));
  let batchHook = null;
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
      _sql: sql,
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
    setBatchHook(hook) { batchHook = hook; },
    async batch(statements) {
      const isCompletion = statements.some((s) => s._sql.includes('fee_exemption_uses')
        && s._sql.includes("UPDATE orders SET status='completed'"));
      if (batchHook && isCompletion) await batchHook(statements);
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
  let req; let admin; let sqlite; let setBatchHook = () => {};
  if (kind === 'node') {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-fee-use-'));
    const server = createApp({
      dbPath: path.join(dir, 'test.sqlite'), allowDevAdminBootstrap: true,
      captainDocumentUploadsEnabled: true,
      env: { CAPTAIN_DAILY_FREE_FEE_ORDERS: '0', DELIVERY_CODE_SECRET: 'fee-use-node-secret' },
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
    setBatchHook = (hook) => db.setBatchHook(hook);
    const env = {
      DB: db, ADMIN_EMAIL: 'admin@fee-use.test', ADMIN_PASSWORD: 'admin-password-123',
      CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1', CAPTAIN_DAILY_FREE_FEE_ORDERS: '0', DELIVERY_CODE_SECRET: 'fee-use-worker-secret',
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
      method: 'POST', body: { identifier: 'admin@fee-use.test', password: 'admin-password-123' },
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
  let orderSeq = 0;
  const deliveredOrder = async (customer, captain) => {
    orderSeq += 1;
    const created = await req('/api/orders', {
      method: 'POST', token: customer.token,
      body: {
        type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب',
        details: 'غرض', purchaseEstimate: 200, proposedFare: 50,
      },
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const order = created.data.order;
    const offer = await req(`/api/orders/${order.id}/offers`, {
      method: 'POST', token: captain.token,
      body: { kind: 'accept', idempotencyKey: `${kind}-fee-use-${orderSeq}` },
    });
    assert.equal(offer.status, 201, JSON.stringify(offer.data));
    await req(`/api/orders/${order.id}/accept-offer`, {
      method: 'POST', token: customer.token, body: { offerId: offer.data.offer.id },
    });
    for (const status of ['en_route_pickup', 'arrived_pickup']) {
      await req(`/api/orders/${order.id}/transition`, {
        method: 'POST', token: captain.token, body: { status },
      });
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
    return { id: order.id, code: shown.data.deliveryCode };
  };
  const verify = (captain, order) => req(`/api/orders/${order.id}/delivery-code-verify`, {
    method: 'POST', token: captain.token, body: { code: order.code },
  });
  const grant = async (captain, body) => {
    const r = await req('/api/admin/power/fee-exemptions', {
      method: 'POST', token: admin.token,
      body: { userId: captain.user.id, reason: 'اختبار استهلاك ذري', ...body },
    });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data.exemption;
  };
  return { req, admin, sqlite, register, makeCaptain, deliveredOrder, verify, grant, setBatchHook };
}

for (const kind of ['node', 'worker']) {
  test(`${kind} fee-exemption use: concurrent last exempt order, counter, expiry and revoke`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register('customer');
    const usesFor = (captain) => s.sqlite.prepare(
      'SELECT * FROM fee_exemption_uses WHERE user_id=? ORDER BY created_at,id',
    ).all(captain.user.id);
    const exemptionLedgerFor = (captain) => s.sqlite.prepare(
      "SELECT * FROM ledger WHERE user_id=? AND type='fee_exemption_applied'",
    ).all(captain.user.id);

    // One remaining orders exemption, two delivered orders completing at
    // the same time: exactly one fee 0, the other the full standard fee.
    // Worker: a barrier holds both completion batches until both requests
    // have passed every pre-batch read, reproducing the original race.
    const ordersCaptain = await s.makeCaptain();
    const first = await s.deliveredOrder(customer, ordersCaptain);
    const second = await s.deliveredOrder(customer, ordersCaptain);
    const ordersGrant = await s.grant(ordersCaptain, {
      kind: 'orders', orders: 1, idempotencyKey: `${kind}-fee-use-orders-1`,
    });
    if (kind === 'worker') {
      let arrivals = 0;
      let release;
      const barrier = new Promise((resolve) => { release = resolve; });
      s.setBatchHook(async () => {
        arrivals += 1;
        if (arrivals === 2) release();
        await barrier;
      });
    }
    const concurrent = await Promise.all([s.verify(ordersCaptain, first), s.verify(ordersCaptain, second)]);
    s.setBatchHook(null);
    assert.deepEqual(concurrent.map((r) => r.status), [200, 200], JSON.stringify(concurrent.map((r) => r.data)));
    assert.deepEqual(
      concurrent.map((r) => r.data.order.platformFee).sort((a, b) => a - b),
      [0, 10],
      'one exempt order at fee 0, the concurrent order at full fee',
    );
    assert.ok(concurrent.every((r) => r.data.order.standardPlatformFee === 10));
    const grantRow = s.sqlite.prepare('SELECT orders_remaining,status FROM fee_exemptions WHERE id=?').get(ordersGrant.id);
    assert.equal(grantRow.orders_remaining, 0);
    assert.equal(grantRow.status, 'exhausted');
    let uses = usesFor(ordersCaptain);
    assert.equal(uses.length, 1, 'exactly one reservation landed');
    assert.equal(uses[0].source, 'grant');
    assert.equal(uses[0].exemption_id, ordersGrant.id);
    assert.equal(uses[0].kind, 'orders');
    assert.equal(uses[0].standard_fee, 10);
    assert.equal(uses[0].charged_fee, 0);
    assert.ok(uses[0].debited_at, 'reservation marked debited');
    assert.equal(exemptionLedgerFor(ordersCaptain).length, 1);
    assert.equal(
      s.sqlite.prepare("SELECT COALESCE(SUM(amount),0) total FROM ledger WHERE user_id=? AND type='captain_net_fare'")
        .get(ordersCaptain.user.id).total,
      90,
      'net fares 50 + 40, fee relieved once',
    );

    // Referral/coupon counter parity: one counter unit, two concurrent
    // completions, one fee 0 and one full fee, counter debited once.
    const counterCaptain = await s.makeCaptain();
    const counterFirst = await s.deliveredOrder(customer, counterCaptain);
    const counterSecond = await s.deliveredOrder(customer, counterCaptain);
    s.sqlite.prepare('UPDATE users SET fee_exempt_orders=1 WHERE id=?').run(counterCaptain.user.id);
    if (kind === 'worker') {
      let arrivals = 0;
      let release;
      const barrier = new Promise((resolve) => { release = resolve; });
      s.setBatchHook(async () => {
        arrivals += 1;
        if (arrivals === 2) release();
        await barrier;
      });
    }
    const counterConcurrent = await Promise.all([
      s.verify(counterCaptain, counterFirst), s.verify(counterCaptain, counterSecond),
    ]);
    s.setBatchHook(null);
    assert.deepEqual(
      counterConcurrent.map((r) => r.data.order.platformFee).sort((a, b) => a - b),
      [0, 10],
    );
    assert.equal(
      s.sqlite.prepare('SELECT fee_exempt_orders FROM users WHERE id=?').get(counterCaptain.user.id).fee_exempt_orders,
      0,
    );
    uses = usesFor(counterCaptain);
    assert.equal(uses.length, 1);
    assert.equal(uses[0].source, 'counter');
    assert.equal(uses[0].exemption_id, null);
    assert.ok(uses[0].debited_at);

    // Expired orders grant: no reservation, full fee, remaining untouched.
    const expiredCaptain = await s.makeCaptain();
    const expiredOrder = await s.deliveredOrder(customer, expiredCaptain);
    const expiredGrant = await s.grant(expiredCaptain, {
      kind: 'orders', orders: 1,
      expiresAt: new Date(Date.now() + 86400000).toISOString(),
      idempotencyKey: `${kind}-fee-use-expired`,
    });
    const expire = () => s.sqlite.prepare('UPDATE fee_exemptions SET expires_at=? WHERE id=?')
      .run(new Date(Date.now() - 1000).toISOString(), expiredGrant.id);
    if (kind === 'worker') s.setBatchHook(async () => { expire(); s.setBatchHook(null); });
    else expire();
    const expiredDone = await s.verify(expiredCaptain, expiredOrder);
    s.setBatchHook(null);
    assert.equal(expiredDone.status, 200, JSON.stringify(expiredDone.data));
    assert.equal(expiredDone.data.order.platformFee, 10, 'expired grant gives no relief');
    assert.equal(
      s.sqlite.prepare('SELECT orders_remaining FROM fee_exemptions WHERE id=?').get(expiredGrant.id).orders_remaining,
      1,
    );
    assert.equal(usesFor(expiredCaptain).length, 0);
    assert.equal(exemptionLedgerFor(expiredCaptain).length, 0);

    // Revoked percent grant (Worker: revoked after pre-batch reads, just
    // before the batch): full fee, no reservation or ledger relief.
    const revokedCaptain = await s.makeCaptain();
    const revokedOrder = await s.deliveredOrder(customer, revokedCaptain);
    const revokedGrant = await s.grant(revokedCaptain, {
      kind: 'percent', amount: 50, idempotencyKey: `${kind}-fee-use-revoked`,
    });
    if (kind === 'worker') {
      s.setBatchHook(async () => {
        s.sqlite.prepare("UPDATE fee_exemptions SET status='revoked', revoked_at=? WHERE id=?")
          .run(new Date().toISOString(), revokedGrant.id);
        s.setBatchHook(null);
      });
    } else {
      const revoked = await s.req(`/api/admin/power/fee-exemptions/${revokedGrant.id}/revoke`, {
        method: 'POST', token: s.admin.token, body: { reason: 'إلغاء قبل الإكمال' },
      });
      assert.equal(revoked.status, 200, JSON.stringify(revoked.data));
    }
    const revokedDone = await s.verify(revokedCaptain, revokedOrder);
    s.setBatchHook(null);
    assert.equal(revokedDone.status, 200, JSON.stringify(revokedDone.data));
    assert.equal(revokedDone.data.order.platformFee, 10, 'revoked grant gives no relief');
    assert.equal(usesFor(revokedCaptain).length, 0);
    assert.equal(exemptionLedgerFor(revokedCaptain).length, 0);

    // Expired time grant: same full-fee outcome for a non-orders kind.
    const timeCaptain = await s.makeCaptain();
    const timeOrder = await s.deliveredOrder(customer, timeCaptain);
    const timeGrant = await s.grant(timeCaptain, {
      kind: 'time', expiresAt: new Date(Date.now() + 86400000).toISOString(),
      idempotencyKey: `${kind}-fee-use-time-expired`,
    });
    const expireTime = () => s.sqlite.prepare('UPDATE fee_exemptions SET expires_at=? WHERE id=?')
      .run(new Date(Date.now() - 1000).toISOString(), timeGrant.id);
    if (kind === 'worker') s.setBatchHook(async () => { expireTime(); s.setBatchHook(null); });
    else expireTime();
    const timeDone = await s.verify(timeCaptain, timeOrder);
    s.setBatchHook(null);
    assert.equal(timeDone.data.order.platformFee, 10);
    assert.equal(usesFor(timeCaptain).length, 0);
  });
}

test('fee-exemption uses schema, migration and runtime wiring', () => {
  const migration = fs.readFileSync(path.join(root, 'worker/migrations/0027_fee_exemption_uses.sql'), 'utf8');
  assert.match(migration, /CREATE TABLE IF NOT EXISTS fee_exemption_uses/);
  assert.match(migration, /order_id TEXT NOT NULL UNIQUE/);
  assert.match(migration, /debited_at TEXT/);
  for (const file of ['src/server.js', 'worker/src/index.js', 'worker/schema.sql', 'db/schema.sql']) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    assert.match(source, /fee_exemption_uses/, file);
    assert.match(source, /idx_fee_exemption_uses_exemption/, file);
  }
  const worker = fs.readFileSync(path.join(root, 'worker/src/index.js'), 'utf8');
  assert.match(worker, /INSERT OR IGNORE INTO fee_exemption_uses/);
  assert.match(worker, /platform_fee=COALESCE\(\(SELECT charged_fee FROM fee_exemption_uses/);
  assert.doesNotMatch(worker, /let chargedFee = standardFee; let feeGrant/);
  const node = fs.readFileSync(path.join(root, 'src/server.js'), 'utf8');
  assert.match(node, /INSERT OR IGNORE INTO fee_exemption_uses/);
});
