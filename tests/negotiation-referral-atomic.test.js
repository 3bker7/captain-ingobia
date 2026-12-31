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
let seq = 91000000;
const phone = () => `010${String(seq++).slice(-8)}`;

// Fake D1 with a real transaction per batch and a hook that can hold a
// batch at a barrier (concurrency) or throw mid-batch after some
// statements executed (failure injection must roll everything back).
function fakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8'));
  let batchHook = null;
  let preBatchHook = null;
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
    setPreBatchHook(hook) { preBatchHook = hook; },
    async batch(statements) {
      // Barrier hook runs before BEGIN: holding it inside the transaction
      // would deadlock the single SQLite connection (the second batch
      // could never start), which is a harness artifact, not D1 behavior.
      if (preBatchHook) await preBatchHook(statements);
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const results = [];
        for (const [index, statement] of statements.entries()) {
          if (batchHook) await batchHook(statements, index, statement);
          results.push(statement._runSync());
        }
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
  let req; let admin; let sqlite; let setBatchHook = () => {}; let setPreBatchHook = () => {};
  if (kind === 'node') {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-neg-ref-'));
    const server = createApp({
      dbPath: path.join(dir, 'test.sqlite'), allowDevAdminBootstrap: true,
      captainDocumentUploadsEnabled: true,
      env: { DELIVERY_CODE_SECRET: 'neg-ref-node-secret' },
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
    setPreBatchHook = (hook) => db.setPreBatchHook(hook);
    const env = {
      DB: db, ADMIN_EMAIL: 'admin@neg-ref.test', ADMIN_PASSWORD: 'admin-password-123',
      CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1', DELIVERY_CODE_SECRET: 'neg-ref-worker-secret',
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
      method: 'POST', body: { identifier: 'admin@neg-ref.test', password: 'admin-password-123' },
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
  const verifyCaptain = async (captain) => {
    await approveCaptainDocuments(req, captain.token, admin.token);
    const verified = await req(`/api/admin/users/${captain.user.id}/verify`, {
      method: 'POST', token: admin.token, body: {},
    });
    assert.equal(verified.status, 200, JSON.stringify(verified.data));
    return captain;
  };
  const makeCaptain = async (extra = {}) => verifyCaptain(await register('captain', { vehicleType: 'taxi', ...extra }));
  let orderSeq = 0;
  const makeOrder = async (customer) => {
    orderSeq += 1;
    const created = await req('/api/orders', {
      method: 'POST', token: customer.token,
      body: {
        type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب',
        details: 'غرض', purchaseEstimate: 200, proposedFare: 50,
      },
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    return created.data.order;
  };
  const deliveredOrder = async (customer, captain) => {
    const order = await makeOrder(customer);
    const offer = await req(`/api/orders/${order.id}/offers`, {
      method: 'POST', token: captain.token,
      body: { kind: 'accept', idempotencyKey: `${kind}-neg-ref-accept-${order.id}` },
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
  return { req, admin, sqlite, register, verifyCaptain, makeCaptain, makeOrder, deliveredOrder, verify, setBatchHook, setPreBatchHook };
}

for (const kind of ['node', 'worker']) {
  test(`${kind} negotiation point: concurrent last paid point, failure rollback, consumption record`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register('customer');
    const captain = await s.makeCaptain();
    const today = s.sqlite.prepare(
      "SELECT strftime('%Y-%m-%d','now','+2 hours') d",
    ).get().d;
    // Free quota exhausted, exactly one paid point left.
    s.sqlite.prepare(`INSERT INTO negotiation_usage(captain_id,date_key,free_used,paid_used)
      VALUES(?,?,3,0) ON CONFLICT(captain_id,date_key)
      DO UPDATE SET free_used=3,paid_used=0`).run(captain.user.id, today);
    s.sqlite.prepare(`INSERT INTO point_wallets(captain_id,balance) VALUES(?,1)
      ON CONFLICT(captain_id) DO UPDATE SET balance=1`).run(captain.user.id);
    const first = await s.makeOrder(customer);
    const second = await s.makeOrder(customer);
    const negotiate = (order, key) => s.req(`/api/orders/${order.id}/offers`, {
      method: 'POST', token: captain.token,
      body: { kind: 'negotiate', fare: 60, idempotencyKey: key },
    });
    if (kind === 'worker') {
      // Hold both offer batches at their first statement until both
      // requests passed every pre-batch read: the original race.
      let arrivals = 0;
      let release;
      const barrier = new Promise((resolve) => { release = resolve; });
      const seen = new Set();
      s.setPreBatchHook(async (statements) => {
        if (!statements.some((st) => st._sql.includes('negotiation_point_uses'))) return;
        if (seen.has(statements)) return;
        seen.add(statements);
        arrivals += 1;
        if (arrivals === 2) release();
        await barrier;
      });
    }
    const concurrent = await Promise.all([
      negotiate(first, `${kind}-last-point-a`),
      negotiate(second, `${kind}-last-point-b`),
    ]);
    s.setPreBatchHook(null);
    assert.deepEqual(concurrent.map((r) => r.status).sort(), [201, 402],
      JSON.stringify(concurrent.map((r) => r.data)));
    const wallet = s.sqlite.prepare('SELECT balance FROM point_wallets WHERE captain_id=?')
      .get(captain.user.id);
    const usage = s.sqlite.prepare('SELECT * FROM negotiation_usage WHERE captain_id=? AND date_key=?')
      .get(captain.user.id, today);
    const uses = s.sqlite.prepare('SELECT * FROM negotiation_point_uses WHERE captain_id=?')
      .all(captain.user.id);
    const offers = s.sqlite.prepare(
      "SELECT * FROM offers WHERE captain_id=? AND kind='negotiate'",
    ).all(captain.user.id);
    assert.equal(wallet.balance, 0, 'last paid point spent exactly once');
    assert.equal(usage.paid_used, 1);
    assert.equal(usage.free_used, 3);
    assert.equal(uses.length, 1, 'one durable consumption record');
    assert.equal(uses[0].source, 'paid');
    assert.equal(offers.length, 1, 'exactly one negotiation offer landed');
    assert.equal(uses[0].offer_id, offers[0].id);
    assert.equal(uses[0].idempotency_key, offers[0].idempotency_key);

    // Failure injection: a mid-write failure must leave no debit, no
    // usage bump, no consumption record and no offer; retry then works.
    const failCaptain = await s.makeCaptain();
    s.sqlite.prepare(`INSERT INTO negotiation_usage(captain_id,date_key,free_used,paid_used)
      VALUES(?,?,3,0) ON CONFLICT(captain_id,date_key)
      DO UPDATE SET free_used=3,paid_used=0`).run(failCaptain.user.id, today);
    s.sqlite.prepare(`INSERT INTO point_wallets(captain_id,balance) VALUES(?,2)
      ON CONFLICT(captain_id) DO UPDATE SET balance=2`).run(failCaptain.user.id);
    const failOrder = await s.makeOrder(customer);
    const attempt = () => s.req(`/api/orders/${failOrder.id}/offers`, {
      method: 'POST', token: failCaptain.token,
      body: { kind: 'negotiate', fare: 65, idempotencyKey: `${kind}-fail-neg` },
    });
    if (kind === 'worker') {
      let thrown = false;
      s.setBatchHook(async (statements, index, statement) => {
        if (!thrown && statement._sql.includes('INSERT INTO audit_log')) {
          thrown = true;
          throw new Error('injected mid-batch failure');
        }
      });
    } else {
      s.sqlite.exec(`CREATE TRIGGER fail_negotiation_offer
        BEFORE INSERT ON negotiation_point_uses
        BEGIN SELECT RAISE(ABORT,'injected failure'); END`);
    }
    const failed = await attempt();
    assert.equal(failed.status, 500, JSON.stringify(failed.data));
    if (kind === 'worker') s.setBatchHook(null);
    else s.sqlite.exec('DROP TRIGGER fail_negotiation_offer');
    assert.equal(s.sqlite.prepare('SELECT balance FROM point_wallets WHERE captain_id=?')
      .get(failCaptain.user.id).balance, 2, 'failed negotiation must not debit');
    assert.equal(s.sqlite.prepare('SELECT paid_used FROM negotiation_usage WHERE captain_id=? AND date_key=?')
      .get(failCaptain.user.id, today).paid_used, 0);
    assert.equal(s.sqlite.prepare('SELECT COUNT(*) c FROM negotiation_point_uses WHERE captain_id=?')
      .get(failCaptain.user.id).c, 0);
    assert.equal(s.sqlite.prepare('SELECT COUNT(*) c FROM offers WHERE captain_id=?')
      .get(failCaptain.user.id).c, 0);
    assert.equal(s.sqlite.prepare('SELECT status FROM orders WHERE id=?').get(failOrder.id).status,
      'published', 'failed negotiation must not move the order');
    const retried = await attempt();
    assert.equal(retried.status, 201, JSON.stringify(retried.data));
    assert.equal(s.sqlite.prepare('SELECT balance FROM point_wallets WHERE captain_id=?')
      .get(failCaptain.user.id).balance, 1, 'retry debits exactly once');
    assert.equal(s.sqlite.prepare('SELECT COUNT(*) c FROM negotiation_point_uses WHERE captain_id=?')
      .get(failCaptain.user.id).c, 1);

    // Free source is recorded too, and direct accept records nothing.
    const freeCaptain = await s.makeCaptain();
    const freeOrder = await s.makeOrder(customer);
    const freeOffer = await s.req(`/api/orders/${freeOrder.id}/offers`, {
      method: 'POST', token: freeCaptain.token,
      body: { kind: 'negotiate', fare: 55, idempotencyKey: `${kind}-free-neg` },
    });
    assert.equal(freeOffer.status, 201, JSON.stringify(freeOffer.data));
    const freeUse = s.sqlite.prepare('SELECT * FROM negotiation_point_uses WHERE captain_id=?')
      .get(freeCaptain.user.id);
    assert.equal(freeUse.source, 'free');
    const acceptOrder = await s.makeOrder(customer);
    const accepted = await s.req(`/api/orders/${acceptOrder.id}/offers`, {
      method: 'POST', token: freeCaptain.token,
      body: { kind: 'accept', idempotencyKey: `${kind}-direct-accept` },
    });
    assert.equal(accepted.status, 201, JSON.stringify(accepted.data));
    assert.equal(s.sqlite.prepare('SELECT COUNT(*) c FROM negotiation_point_uses WHERE captain_id=?')
      .get(freeCaptain.user.id).c, 1, 'direct accept consumes no point');
  });

  test(`${kind} referral: active verified owner required, pending retry, atomic exactly-once grant`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register('customer');
    const referrer = await s.makeCaptain();
    const referrerCode = s.sqlite.prepare('SELECT referral_code FROM users WHERE id=?')
      .get(referrer.user.id).referral_code;
    const invited = await s.makeCaptain({ referralCode: referrerCode });
    const balances = () => ({
      referrer: s.sqlite.prepare('SELECT fee_exempt_orders FROM users WHERE id=?')
        .get(referrer.user.id).fee_exempt_orders,
      invited: s.sqlite.prepare('SELECT fee_exempt_orders FROM users WHERE id=?')
        .get(invited.user.id).fee_exempt_orders,
    });
    const reward = () => s.sqlite.prepare('SELECT * FROM referral_rewards WHERE referred_id=?')
      .get(invited.user.id);

    // Owner suspended at first completion: reward recorded pending, no
    // credit to either side.
    s.sqlite.prepare("UPDATE users SET status='suspended', ban_until=? WHERE id=?")
      .run(new Date(Date.now() + 3600000).toISOString(), referrer.user.id);
    const order = await s.deliveredOrder(customer, invited);
    const completed = await s.verify(invited, order);
    assert.equal(completed.status, 200, JSON.stringify(completed.data));
    assert.equal(reward().status, 'pending');
    assert.deepEqual(balances(), { referrer: 0, invited: 0 });

    // Owner active but unverified: retry still grants nothing.
    s.sqlite.prepare("UPDATE users SET status='active', ban_until=NULL, verification_status='pending' WHERE id=?")
      .run(referrer.user.id);
    const unverifiedRetry = await s.verify(invited, order);
    assert.equal(unverifiedRetry.status, 200, JSON.stringify(unverifiedRetry.data));
    assert.equal(reward().status, 'pending');
    assert.deepEqual(balances(), { referrer: 0, invited: 0 });

    // Owner closed: still pending.
    s.sqlite.prepare("UPDATE users SET verification_status='verified', closed_at=? WHERE id=?")
      .run(new Date().toISOString(), referrer.user.id);
    await s.verify(invited, order);
    assert.equal(reward().status, 'pending');
    assert.deepEqual(balances(), { referrer: 0, invited: 0 });

    // Owner active + verified again, but the grant write fails mid-way:
    // pending survives, balances untouched, retry grants exactly once.
    s.sqlite.prepare('UPDATE users SET closed_at=NULL WHERE id=?').run(referrer.user.id);
    if (kind === 'worker') {
      let thrown = false;
      s.setBatchHook(async (statements, index, statement) => {
        if (!thrown && statement._sql.includes('INSERT INTO audit_log')
          && statements.some((st) => st._sql.includes("SET status='granted'"))) {
          thrown = true;
          throw new Error('injected referral batch failure');
        }
      });
    } else {
      s.sqlite.exec(`CREATE TRIGGER fail_referral_grant
        BEFORE INSERT ON audit_log WHEN NEW.action='reward_granted'
        BEGIN SELECT RAISE(ABORT,'injected failure'); END`);
    }
    const failed = await s.verify(invited, order);
    assert.equal(failed.status, 500, JSON.stringify(failed.data));
    if (kind === 'worker') s.setBatchHook(null);
    else s.sqlite.exec('DROP TRIGGER fail_referral_grant');
    assert.equal(reward().status, 'pending', 'failed grant stays pending for retry');
    assert.deepEqual(balances(), { referrer: 0, invited: 0 });

    // Concurrent retries: exactly one grant, +15 each, one audit, two
    // notifications.
    if (kind === 'worker') {
      let arrivals = 0;
      let release;
      const barrier = new Promise((resolve) => { release = resolve; });
      const seen = new Set();
      s.setPreBatchHook(async (statements) => {
        if (!statements.some((st) => st._sql.includes("SET status='granted'"))) return;
        if (seen.has(statements)) return;
        seen.add(statements);
        arrivals += 1;
        if (arrivals === 2) release();
        await barrier;
      });
    }
    const retries = await Promise.all([s.verify(invited, order), s.verify(invited, order)]);
    s.setPreBatchHook(null);
    assert.deepEqual(retries.map((r) => r.status), [200, 200],
      JSON.stringify(retries.map((r) => r.data)));
    assert.equal(reward().status, 'granted');
    assert.ok(reward().granted_at);
    assert.ok(reward().grant_token);
    assert.deepEqual(balances(), { referrer: 15, invited: 15 });
    assert.equal(s.sqlite.prepare(
      "SELECT COUNT(*) c FROM audit_log WHERE entity='referral' AND action='reward_granted' AND entity_id=?",
    ).get(invited.user.id).c, 1);
    assert.equal(s.sqlite.prepare(
      "SELECT COUNT(*) c FROM notifications WHERE title='مكافأة دعوة كابتن' AND user_id IN (?,?)",
    ).get(referrer.user.id, invited.user.id).c, 2);

    // Further retries never re-credit.
    await s.verify(invited, order);
    assert.deepEqual(balances(), { referrer: 15, invited: 15 });
  });
}

test('migration 0030 and runtime parity for negotiation/referral atomicity', () => {
  const migration = fs.readFileSync(
    path.join(root, 'worker/migrations/0030_negotiation_referral_atomic.sql'), 'utf8',
  );
  assert.match(migration, /CREATE TABLE IF NOT EXISTS negotiation_point_uses/);
  assert.match(migration, /ALTER TABLE referral_rewards ADD COLUMN grant_token/);
  for (const file of ['src/server.js', 'worker/src/index.js', 'worker/schema.sql', 'db/schema.sql']) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    assert.match(source, /negotiation_point_uses/, file);
    assert.match(source, /grant_token/, file);
  }
  const worker = fs.readFileSync(path.join(root, 'worker/src/index.js'), 'utf8');
  assert.match(worker, /INSERT INTO negotiation_point_uses/);
  assert.match(worker, /status='pending'/);
  const node = fs.readFileSync(path.join(root, 'src/server.js'), 'utf8');
  assert.match(node, /INSERT INTO negotiation_point_uses/);
  assert.match(node, /referralReferrerEligible/);
});
