'use strict';
// Captain earnings clarity: best fee relief (never a weaker grant blocking
// a full exemption, never a consumable burned when a non-consumable covers
// the fee, never burned on a zero-fee fare), separated summary
// (gross/standard/relief/collected/net + platform-funded coupon credit),
// and negotiation cost + free-reset stated before sending. Node + Worker.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { approveCaptainDocuments } = require('./helpers/captain-documents');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');
let seq = 92000000;
const phone = () => `010${String(seq++).slice(-8)}`;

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
      _sql: sql,
      _runSync() {
        const r = sqlite.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(r.changes || 0) } };
      },
    };
    return statement;
  };
  return {
    sqlite, prepare,
    async batch(statements) {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const results = statements.map((s) => s._runSync());
        sqlite.exec('COMMIT');
        return results;
      } catch (e) { sqlite.exec('ROLLBACK'); throw e; }
    },
  };
}

async function setup(kind, t) {
  let req; let admin; let sqlite;
  if (kind === 'node') {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-fee-debt-'));
    const server = createApp({
      dbPath: path.join(dir, 'test.sqlite'), allowDevAdminBootstrap: true,
      captainDocumentUploadsEnabled: true,
      env: { DELIVERY_CODE_SECRET: 'fee-debt-node-secret' },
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
      DB: db, ADMIN_EMAIL: 'admin@feedebt.test', ADMIN_PASSWORD: 'admin-password-123',
      CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1', DELIVERY_CODE_SECRET: 'fee-debt-worker-secret',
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
      method: 'POST', body: { identifier: 'admin@feedebt.test', password: 'admin-password-123' },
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
  const completeOrder = async (customer, captain, fare, purchase=200) => {
    orderSeq += 1;
    const created = await req('/api/orders', {
      method: 'POST', token: customer.token,
      body: {
        type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب',
        details: 'غرض', purchaseEstimate: purchase, proposedFare: fare,
      },
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const order = created.data.order;
    const offer = await req(`/api/orders/${order.id}/offers`, {
      method: 'POST', token: captain.token,
      body: { kind: 'accept', idempotencyKey: `${kind}-feedebt-${orderSeq}` },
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
      method: 'POST', token: captain.token, body: { actualPurchaseAmount: purchase },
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
    const done = await req(`/api/orders/${order.id}/delivery-code-verify`, {
      method: 'POST', token: captain.token, body: { code: shown.data.deliveryCode },
    });
    assert.equal(done.status, 200, JSON.stringify(done.data));
    return done.data.order;
  };
  const grant = async (captain, body) => {
    const r = await req('/api/admin/power/fee-exemptions', {
      method: 'POST', token: admin.token,
      body: { userId: captain.user.id, reason: 'اختبار وضوح الأرباح', ...body },
    });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data.exemption;
  };
  const createOrder = async (customer, fare=100, purchase=200) => {
    const created = await req('/api/orders', { method:'POST', token:customer.token,
      body:{ type:'purchase', placeName:'محل', pickupAddress:'أ', dropoffAddress:'ب',
        details:'غرض', purchaseEstimate:purchase, proposedFare:fare } });
    assert.equal(created.status,201,JSON.stringify(created.data));
    return created.data.order;
  };
  const offerOn = async (captain, orderId, key) => req(`/api/orders/${orderId}/offers`,
    { method:'POST', token:captain.token, body:{ kind:'accept', idempotencyKey:key } });
  const settle = async (captain, amount, key) => req(
    `/api/admin/power/captains/${captain.user.id}/debt-settlements`,
    { method:'POST', token:admin.token, body:{ amount, method:'cash', idempotencyKey:key } });
  const debtOf = async (captain) => {
    const mine = await req('/api/orders/mine?limit=5',{token:captain.token});
    assert.equal(mine.status,200,JSON.stringify(mine.data));
    return mine.data.summary.captainDebt;
  };
  return { req, admin, sqlite, register, makeCaptain, completeOrder, grant, createOrder, offerOn, settle, debtOf };
}


const domain = require('../src/domain');
test('customer fee law boundaries and first-3 domain', () => {
  assert.equal(domain.customerFeeForBase(199.99),0);
  assert.equal(domain.customerFeeForBase(200),5);
  assert.equal(domain.customerFeeForBase(300),5);
  assert.equal(domain.customerFeeForBase(300.01),7.5);
  assert.equal(domain.customerFeeForBase(400),10);
  assert.equal(domain.customerFeeForBase(1000),25);
  assert.deepEqual([0,1,2].map(n=>domain.customerFeeForOrder(500,n).fee),[0,0,0]);
  assert.equal(domain.customerFeeForOrder(500,3).fee,12.5);
  assert.equal(domain.captainDebtState(50).blocked,false);
  assert.equal(domain.captainDebtState(50.01).blocked,true);
  assert.deepEqual([0,1,2].map(n=>domain.captainDailyFreeFeeState(n).freeApplied),[true,true,true]);
  assert.equal(domain.captainDailyFreeFeeState(3).freeApplied,false);
});

for (const kind of ['node','worker']) {
 test(`${kind} customer fee + first3 + captain debt lifecycle`, async (t) => {
  const s = await setup(kind,t);
  const customer = await s.register('customer');
  const captain = await s.makeCaptain();
  // Cancelled order must not consume a free slot.
  const cancelled = await s.createOrder(customer,100,400);
  const cancel = await s.req(`/api/orders/${cancelled.id}/cancel`,{method:'POST',token:customer.token,body:{reason:'غيّرت رأيي',category:'changed_mind'}});
  assert.equal(cancel.status,200,JSON.stringify(cancel.data));
  // First 3 completed: customer base 300 would be 5 but free, and the
  // captain's own first 3 completed today are also fee-free.
  let first;
  for (let i=0;i<3;i++) {
    const done = await s.completeOrder(customer,captain,100,200);
    if(!first) first=done;
    assert.equal(done.customerFee,0);
    assert.equal(done.customerFeeFreeApplied,true);
    assert.equal(done.customerDueTotal,300);
    assert.equal(done.platformFee,0);
    assert.equal(done.captainDailyFreeApplied,true);
  }
  let debt = await s.debtOf(captain);
  assert.deepEqual([debt.debt,debt.captainFees,debt.customerFees],[0,0,0]);
  assert.equal(debt.limit,50);
  assert.equal(debt.dailyFree.remainingToday,0);
  // Re-verify completion does not double debt.
  const again = await s.req(`/api/orders/${first.id}/delivery-code-verify`,{method:'POST',token:captain.token,body:{code:'0000'}});
  assert.ok([200,400,409,422].includes(again.status),JSON.stringify(again.data));
  assert.equal((await s.debtOf(captain)).debt,0);
  // 4th today: captain fee returns (10) + customer fee 5; debt +=15.
  const fourthOrder = await s.createOrder(customer,100,100);
  assert.equal(fourthOrder.customerFee,5);
  assert.equal(fourthOrder.customerFeeEstimated,true);
  assert.equal(fourthOrder.estimatedCustomerTotal,205);
  const fourth = await s.completeOrder(customer,captain,100,100);
  assert.equal(fourth.customerFee,5);
  assert.equal(fourth.customerFeeFreeApplied,false);
  assert.equal(fourth.platformFee,10);
  assert.equal(fourth.captainDailyFreeApplied,false);
  assert.equal(fourth.customerDueTotal,205);
  // 5th: base 500 => 12.5; debt +=22.5 => 37.5
  const fifth = await s.completeOrder(customer,captain,100,400);
  assert.equal(fifth.customerFee,12.5);
  assert.equal(fifth.customerDueTotal,512.5);
  debt = await s.debtOf(captain);
  assert.deepEqual([debt.debt,debt.customerFees,debt.blocked],[37.5,17.5,false]);
  // Settlement partial + idempotent replay + overpay refused.
  const settled = await s.settle(captain,20,`${kind}-settle-1`);
  assert.equal(settled.status,201,JSON.stringify(settled.data));
  assert.equal(settled.data.captainDebt.debt,17.5);
  const replay = await s.settle(captain,20,`${kind}-settle-1`);
  assert.equal(replay.status,200);
  assert.equal(replay.data.duplicatePrevented,true);
  assert.equal((await s.debtOf(captain)).debt,17.5);
  const over = await s.settle(captain,1000,`${kind}-settle-over`);
  assert.equal(over.status,422);
  assert.equal(s.sqlite.prepare("SELECT COUNT(*) c FROM ledger WHERE user_id=? AND type='captain_debt_settlement'").get(captain.user.id).c,1);
  // Ongoing order started before block must continue after crossing limit.
  const ongoing = await s.createOrder(customer,100,100);
  const ongoingOffer = await s.offerOn(captain,ongoing.id,`${kind}-ongoing-offer`);
  assert.equal(ongoingOffer.status,201,JSON.stringify(ongoingOffer.data));
  const accepted = await s.req(`/api/orders/${ongoing.id}/accept-offer`,{method:'POST',token:customer.token,body:{offerId:ongoingOffer.data.offer.id}});
  assert.equal(accepted.status,200,JSON.stringify(accepted.data));
  // Cross the 50 cap: 17.5 +22.5*2 =62.5
  for(let i=0;i<2;i++) await s.completeOrder(customer,captain,100,400);
  debt = await s.debtOf(captain);
  assert.deepEqual([debt.debt,debt.blocked,debt.limit],[62.5,true,50]);
  const open = await s.req('/api/orders/open',{token:captain.token});
  assert.equal(open.status,200);
  assert.deepEqual(open.data.orders,[]);
  assert.equal(open.data.captainDebt.blocked,true);
  const fresh = await s.createOrder(customer,100,100);
  const blockedOffer = await s.offerOn(captain,fresh.id,`${kind}-blocked-offer`);
  assert.equal(blockedOffer.status,403,JSON.stringify(blockedOffer.data));
  // Ongoing continues.
  const transition = await s.req(`/api/orders/${ongoing.id}/transition`,{method:'POST',token:captain.token,body:{status:'en_route_pickup'}});
  assert.equal(transition.status,200,JSON.stringify(transition.data));
  // Settle back under the cap (42.5): new offers allowed again.
  const settled2 = await s.settle(captain,20,`${kind}-settle-2`);
  assert.equal(settled2.status,201,JSON.stringify(settled2.data));
  assert.equal(settled2.data.captainDebt.debt,42.5);
  const allowed = await s.offerOn(captain,fresh.id,`${kind}-allowed-offer`);
  assert.equal(allowed.status,201,JSON.stringify(allowed.data));
  // Legacy completed order: no retroactive fee/debt.
  s.sqlite.prepare('UPDATE orders SET customer_fee=NULL, customer_fee_base=NULL, customer_fee_free_applied=0, debt_applied_at=NULL WHERE id=?').run(first.id);
  assert.equal((await s.debtOf(captain)).debt,42.5);
  const legacyView = await s.req(`/api/orders/${first.id}`,{token:customer.token});
  assert.equal(legacyView.status,200,JSON.stringify(legacyView.data));
  assert.equal(legacyView.data.order.customerFee,0);
 });
}


for (const kind of ['node','worker']) {
 test(`${kind} daily-free preserves coupon/gift and discount relief`, async (t) => {
  const s = await setup(kind,t);
  const customer = await s.register('customer');
  const captain = await s.makeCaptain();
  await s.grant(captain,{kind:'orders',orders:1});
  await s.grant(captain,{kind:'percent',amount:50});
  for (let i=0;i<3;i++) {
    const done = await s.completeOrder(customer,captain,100,200);
    assert.equal(done.platformFee,0);
    assert.equal(done.captainDailyFreeApplied,true);
  }
  assert.equal(s.sqlite.prepare("SELECT orders_remaining FROM fee_exemptions WHERE user_id=? AND kind='orders'").get(captain.user.id).orders_remaining,1);
  const uses = s.sqlite.prepare("SELECT kind FROM fee_exemption_uses WHERE user_id=? ORDER BY created_at").all(captain.user.id);
  assert.deepEqual(uses.map(u=>u.kind),['daily_free','daily_free','daily_free']);
  // 4th today spends the preserved full gift before the 50% discount.
  const fourth = await s.completeOrder(customer,captain,100,200);
  assert.equal(fourth.platformFee,0);
  assert.equal(fourth.captainDailyFreeApplied,false);
  assert.equal(s.sqlite.prepare("SELECT orders_remaining FROM fee_exemptions WHERE user_id=? AND kind='orders'").get(captain.user.id).orders_remaining,0);
  // 5th today: owner receives discounted captain fee 5 + customer fee 5.
  const fifth = await s.completeOrder(customer,captain,100,200);
  assert.equal(fifth.platformFee,5);
  assert.equal(fifth.customerFee,5);
  const debt = await s.debtOf(captain);
  assert.deepEqual([debt.debt,debt.captainFees,debt.customerFees],[15,5,10]);
 });
}

test('fee/debt UI copy present in both UIs', () => {
  const app = fs.readFileSync(path.join(root,'public/app.js'),'utf8');
  const v2copy = fs.readFileSync(path.join(root,'public/v2/copy.js'),'utf8');
  const v2app = fs.readFileSync(path.join(root,'public/v2/app.js'),'utf8');
  assert.match(app,/أول 3 طلبات من غير رسوم تطبيق/);
  assert.match(v2copy,/أول 3 طلبات من غير رسوم تطبيق/);
  assert.doesNotMatch(v2copy,/رسوم انجوبيا من الكابتن، مش منك/);
  assert.match(v2app,/captainDebt/);
  assert.match(app,/captain-debt-settle-confirm/);
  assert.match(app,/أول 3 مكتملة يوميًا بلا رسوم كابتن/);
  assert.match(app,/بسقف 50 جنيه/);
  assert.match(v2copy,/أول 3 طلبات مكتملة يوميًا بلا رسوم كابتن/);
  assert.match(v2copy,/بسقف 50 جنيه/);
  assert.match(v2app,/dailyFree/);
});
