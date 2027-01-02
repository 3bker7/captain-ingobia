'use strict';
// State-transition matrix contract: 14 order statuses x 5 active roles,
// executed against the real Node server and the real Worker (fake D1).
// Expectations are written from product law, not copied from responses:
//  - dispute is open to a party from every non-terminal active status
//    (danger can appear before delivery), never from completed/cancelled;
//  - party cancellation needs a real reason and stops once purchase /
//    pickup / boarding has happened (purchased_or_received onward);
//  - support has no party transitions; its only order powers are the
//    specific capability actions (orders.manage cancel — direct party-
//    stage cancel per AO-8 and power cancel/reassign — support.escalate,
//    fees.adjust refund) plus complaint review;
//  - a refused attempt must not burn a negotiation point, fare credit or
//    a fee exemption, and must never answer 500.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');

const STATUSES = [
  'published', 'offers_available', 'negotiating', 'awaiting_customer_approval',
  'captain_selected', 'en_route_pickup', 'arrived_pickup', 'awaiting_price_approval',
  'purchased_or_received', 'en_route_customer', 'delivered', 'completed',
  'cancelled', 'disputed',
];
const OPEN = ['published', 'offers_available', 'negotiating'];
const CUSTOMER_DECISION = [...OPEN, 'awaiting_customer_approval'];
const ASSIGNED = [
  'captain_selected', 'en_route_pickup', 'arrived_pickup', 'awaiting_price_approval',
  'purchased_or_received', 'en_route_customer', 'delivered', 'completed', 'cancelled', 'disputed',
];
const PARTY_CANCELLABLE = [...CUSTOMER_DECISION, 'captain_selected', 'en_route_pickup',
  'arrived_pickup', 'awaiting_price_approval'];
const DISPUTABLE = STATUSES.filter((s) => !['completed', 'cancelled', 'disputed'].includes(s));
const POWER_CANCELLABLE = STATUSES.filter((s) => !['completed', 'cancelled', 'disputed'].includes(s));
const REASSIGNABLE = ['captain_selected', 'en_route_pickup', 'arrived_pickup'];
const PRIVILEGED = ['support', 'admin', 'developer'];
const ROLES = ['customer', 'captain', 'support', 'admin', 'developer'];
const NEXT_STAGE = {
  captain_selected: 'en_route_pickup',
  en_route_pickup: 'arrived_pickup',
  arrived_pickup: 'purchased_or_received',
  awaiting_price_approval: 'purchased_or_received',
  purchased_or_received: 'en_route_customer',
  en_route_customer: 'delivered',
  delivered: 'delivered',
};

let seq = 61000000;
const phone = () => `010${String(seq++).slice(-8)}`;
const now = () => new Date().toISOString();
const future = () => new Date(Date.now() + 30 * 86400000).toISOString();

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
    sqlite, prepare,
    async batch(statements) {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const out = statements.map((s) => s._runSync());
        sqlite.exec('COMMIT');
        return out;
      } catch (e) { sqlite.exec('ROLLBACK'); throw e; }
    },
  };
}

async function setup(kind, t) {
  let req; let admin; let db; let adminLogin;
  if (kind === 'node') {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-matrix-'));
    const server = createApp({
      dbPath: path.join(dir, 'test.sqlite'), allowDevAdminBootstrap: true,
      captainDocumentUploadsEnabled: true,
      env: { DELIVERY_CODE_SECRET: 'matrix-node-secret' },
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
    db = server.db;
    adminLogin = { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' };
  } else {
    const worker = await import('../worker/src/index.js');
    const d1 = fakeD1();
    db = d1.sqlite;
    const env = {
      DB: d1, ADMIN_EMAIL: 'admin@matrix.test', ADMIN_PASSWORD: 'admin-password-123',
      CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1', DELIVERY_CODE_SECRET: 'matrix-worker-secret',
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
    adminLogin = { identifier: 'admin@matrix.test', password: 'admin-password-123' };
  }
  admin = (await req('/api/auth/login', { method: 'POST', body: adminLogin })).data;
  assert.ok(admin.token, 'admin bootstrap login');

  const register = async (role, extra = {}) => {
    const p = phone();
    const r = await req('/api/auth/register', {
      method: 'POST',
      body: { role, name: `${role} matrix`, phone: p, password: 'password123', gender: 'male', ...extra },
    });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return { ...r.data, phone: p };
  };
  const makeCaptain = async () => {
    const captain = await register('captain', { vehicleType: 'taxi', vehiclePlate: 'أ ب ج 123' });
    // Fixture seeding only: document upload/review has its own suite.
    // The matrix exercises order transitions for a verified captain.
    db.prepare("UPDATE users SET verification_status='verified' WHERE id=?").run(captain.user.id);
    return captain;
  };

  const customer = await register('customer');
  const captain = await makeCaptain();
  const captain2 = await makeCaptain();
  const staff = await register('customer');
  const mode = await req(`/api/admin/power/users/${staff.user.id}/action`, {
    method: 'POST', token: admin.token,
    body: { action: 'mode', roles: ['customer', 'support'], activeRole: 'support', reason: 'تعيين دعم للمصفوفة', expiresAt: future() },
  });
  assert.equal(mode.status, 200, JSON.stringify(mode.data));
  const support = (await req('/api/auth/login', {
    method: 'POST', body: { identifier: staff.phone, password: 'password123' },
  })).data;
  assert.equal(support.user.role, 'support');

  // Developer = second session of the bootstrap admin account.
  db.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role='admin' WHERE id=?")
    .run(JSON.stringify(['admin', 'developer']), admin.user.id);
  const second = (await req('/api/auth/login', { method: 'POST', body: adminLogin })).data;
  const devSwitch = await req('/api/me/active-role', {
    method: 'POST', token: second.token, body: { role: 'developer' },
  });
  assert.equal(devSwitch.status, 200, JSON.stringify(devSwitch.data));
  const developer = devSwitch.data;
  assert.equal(developer.user.role, 'developer');

  const actors = { customer, captain, support, admin, developer };
  let orderSeq = 0;

  function resetBalances() {
    db.prepare('UPDATE users SET fare_credit_balance=40 WHERE id=?').run(customer.user.id);
    db.prepare('UPDATE users SET fee_exempt_orders=2 WHERE id=?').run(captain.user.id);
    db.prepare('INSERT INTO point_wallets(captain_id,balance) VALUES(?,10) ON CONFLICT(captain_id) DO UPDATE SET balance=10')
      .run(captain.user.id);
  }
  function balances() {
    return {
      fareCredit: db.prepare('SELECT fare_credit_balance v FROM users WHERE id=?').get(customer.user.id).v,
      feeExempt: db.prepare('SELECT fee_exempt_orders v FROM users WHERE id=?').get(captain.user.id).v,
      wallet: db.prepare('SELECT balance v FROM point_wallets WHERE captain_id=?').get(captain.user.id)?.v ?? 0,
    };
  }

  // Fresh seeded order per attempt so one attempt can never contaminate
  // the next cell of the matrix.
  function seed(status) {
    orderSeq += 1;
    const id = `ord_matrix_${kind}_${orderSeq}`;
    const assigned = ASSIGNED.includes(status);
    const stamp = now();
    db.prepare(`INSERT INTO orders(id,customer_id,captain_id,type,place_name,pickup_address,dropoff_address,
        details,purchase_estimate,proposed_fare,final_fare,actual_purchase_amount,price_approval_status,
        status,platform_fee,standard_platform_fee,pre_dispute_status,completed_at,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      id, customer.user.id, assigned ? captain.user.id : null, 'purchase', 'محل', 'أ', 'ب',
      'غرض المصفوفة', 100, 50, assigned ? 60 : null,
      status === 'awaiting_price_approval' ? 120
        : ['purchased_or_received', 'en_route_customer', 'delivered', 'completed'].includes(status) ? 90 : null,
      status === 'awaiting_price_approval' ? 'pending'
        : ['purchased_or_received', 'en_route_customer', 'delivered', 'completed'].includes(status) ? 'approved' : 'not_needed',
      status,
      status === 'completed' ? 10 : null,
      assigned ? 10 : null,
      status === 'disputed' ? 'delivered' : null,
      status === 'completed' ? stamp : null,
      stamp, stamp,
    );
    const offerId = `off_matrix_${kind}_${orderSeq}`;
    db.prepare(`INSERT INTO offers(id,order_id,captain_id,kind,fare,status,idempotency_key,expires_at,created_at,updated_at)
      VALUES(?,?,?,?,?,'pending',?,?,?,?)`).run(
      offerId, id, captain2.user.id, 'negotiate', 55,
      `matrix-offer-${kind}-${orderSeq}`, future(), stamp, stamp,
    );
    resetBalances();
    return { id, offerId };
  }
  const orderStatus = (id) => db.prepare('SELECT status FROM orders WHERE id=?').get(id)?.status;
  const pointUses = (id) => db.prepare(
    'SELECT COUNT(*) c FROM negotiation_point_uses WHERE order_id=?').get(id).c;

  return { req, db, actors, captain2, seed, orderStatus, pointUses, balances, resetBalances };
}

// Each action: build request, and the oracle for (status, role) ->
// { ok, to } where `to` is the expected order status afterwards.
function actions(s) {
  const cancelBody = { reason: 'سبب حقيقي واضح للإلغاء', category: 'changed_mind' };
  return [
    {
      name: 'offer-negotiate',
      run: (actor, o) => s.req(`/api/orders/${o.id}/offers`, {
        method: 'POST', token: actor.token,
        body: { kind: 'negotiate', fare: 60, idempotencyKey: `matrix-neg-${o.id}` },
      }),
      expect: (status, role) => (role === 'captain' && OPEN.includes(status)
        ? { ok: true, to: 'negotiating', pointBurn: 1 }
        : { ok: false, to: status, pointBurn: 0 }),
    },
    {
      name: 'accept-offer',
      run: (actor, o) => s.req(`/api/orders/${o.id}/accept-offer`, {
        method: 'POST', token: actor.token, body: { offerId: o.offerId },
      }),
      expect: (status, role) => (role === 'customer' && CUSTOMER_DECISION.includes(status)
        ? { ok: true, to: 'captain_selected' } : { ok: false, to: status }),
    },
    {
      name: 'reject-offer',
      run: (actor, o) => s.req(`/api/orders/${o.id}/reject-offer`, {
        method: 'POST', token: actor.token, body: { offerId: o.offerId },
      }),
      expect: (status, role) => (role === 'customer' && CUSTOMER_DECISION.includes(status)
        ? { ok: true, to: 'published' } : { ok: false, to: status }),
    },
    {
      name: 'captain-transition',
      run: (actor, o, status) => s.req(`/api/orders/${o.id}/transition`, {
        method: 'POST', token: actor.token, body: { status: NEXT_STAGE[status] || 'en_route_pickup' },
      }),
      expect: (status, role) => {
        if (role !== 'captain') return { ok: false, to: status };
        if (['captain_selected', 'en_route_pickup', 'purchased_or_received', 'en_route_customer'].includes(status)) {
          return { ok: true, to: NEXT_STAGE[status] };
        }
        // arrived_pickup purchase must go through the purchase form;
        // delivered repeat is the offline-retry duplicate (200, no move).
        if (status === 'delivered') return { ok: true, to: 'delivered' };
        return { ok: false, to: status };
      },
    },
    {
      name: 'purchase-record',
      run: (actor, o) => s.req(`/api/orders/${o.id}/purchase`, {
        method: 'POST', token: actor.token, body: { actualPurchaseAmount: 90 },
      }),
      expect: (status, role) => (role === 'captain' && status === 'arrived_pickup'
        ? { ok: true, to: 'purchased_or_received' } : { ok: false, to: status }),
    },
    {
      name: 'price-approval',
      run: (actor, o) => s.req(`/api/orders/${o.id}/price-approval`, {
        method: 'POST', token: actor.token, body: { approved: true },
      }),
      expect: (status, role) => (role === 'customer' && status === 'awaiting_price_approval'
        ? { ok: true, to: 'arrived_pickup' } : { ok: false, to: status }),
    },
    {
      name: 'cancel-direct',
      run: (actor, o) => s.req(`/api/orders/${o.id}/cancel`, {
        method: 'POST', token: actor.token, body: cancelBody,
      }),
      expect: (status, role) => {
        if (!PARTY_CANCELLABLE.includes(status)) return { ok: false, to: status };
        if (role === 'customer') return { ok: true, to: 'cancelled' };
        // Captain is a party only once assigned. Non-party cancellation
        // needs orders.manage (AO-8): admin/support/developer defaults
        // hold it, and party-stage limits still apply to them.
        if (PRIVILEGED.includes(role)) return { ok: true, to: 'cancelled' };
        // Assigned captain before execution: order reopens for new
        // offers; awaiting_price_approval already started -> refused.
        if (role === 'captain' && ASSIGNED.includes(status)) {
          return status === 'awaiting_price_approval'
            ? { ok: false, to: status } : { ok: true, to: 'published' };
        }
        return { ok: false, to: status };
      },
    },
    {
      name: 'dispute',
      run: (actor, o) => s.req(`/api/orders/${o.id}/dispute`, {
        method: 'POST', token: actor.token, body: { reason: 'خطر حقيقي يحتاج تجميد الطلب' },
      }),
      expect: (status, role) => {
        if (!DISPUTABLE.includes(status)) return { ok: false, to: status };
        if (role === 'customer') return { ok: true, to: 'disputed' };
        if (role === 'captain' && ASSIGNED.includes(status)) return { ok: true, to: 'disputed' };
        return { ok: false, to: status };
      },
    },
    {
      name: 'delivery-code-display',
      run: (actor, o) => s.req(`/api/orders/${o.id}/delivery-code`, {
        method: 'POST', token: actor.token, body: { action: 'display' },
      }),
      expect: (status, role) => (role === 'customer' && ['delivered', 'completed'].includes(status)
        ? { ok: true, to: status } : { ok: false, to: status }),
    },
    {
      name: 'delivery-code-verify-wrong',
      run: async (actor, o, status) => {
        let wrong = '0000';
        if (status === 'delivered') {
          const shown = await s.req(`/api/orders/${o.id}/delivery-code`, {
            method: 'POST', token: s.actors.customer.token, body: { action: 'display' },
          });
          assert.equal(shown.status, 200, JSON.stringify(shown.data));
          wrong = shown.data.deliveryCode === '0000' ? '1111' : '0000';
        }
        return s.req(`/api/orders/${o.id}/delivery-code-verify`, {
          method: 'POST', token: actor.token, body: { code: wrong },
        });
      },
      expect: (status, role) => (role === 'captain' && status === 'completed'
        ? { ok: true, to: 'completed' } : { ok: false, to: status }),
    },
    {
      name: 'rating',
      run: (actor, o) => s.req(`/api/orders/${o.id}/rating`, {
        method: 'POST', token: actor.token, body: { stars: 5, tags: [], comment: '' },
      }),
      expect: (status, role) => (['customer', 'captain'].includes(role) && status === 'completed'
        ? { ok: true, to: 'completed' } : { ok: false, to: status }),
    },
    {
      name: 'complaint',
      run: (actor, o) => s.req(`/api/orders/${o.id}/complaint`, {
        method: 'POST', token: actor.token, body: { category: 'quality', details: 'مشكلة حقيقية في التنفيذ' },
      }),
      expect: (status, role) => {
        if (role === 'customer') return { ok: true, to: status };
        if (role === 'captain' && ASSIGNED.includes(status)) return { ok: true, to: status };
        return { ok: false, to: status };
      },
    },
    {
      name: 'power-cancel',
      run: (actor, o) => s.req(`/api/admin/power/orders/${o.id}/action`, {
        method: 'POST', token: actor.token, body: { action: 'cancel', reason: 'إلغاء إداري موثق' },
      }),
      expect: (status, role) => (PRIVILEGED.includes(role) && POWER_CANCELLABLE.includes(status)
        ? { ok: true, to: 'cancelled' } : { ok: false, to: status }),
    },
    {
      name: 'power-reassign',
      run: (actor, o) => s.req(`/api/admin/power/orders/${o.id}/action`, {
        method: 'POST', token: actor.token,
        body: { action: 'reassign', captainId: s.captain2.user.id, reason: 'إعادة إسناد موثقة' },
      }),
      expect: (status, role) => (PRIVILEGED.includes(role) && REASSIGNABLE.includes(status)
        ? { ok: true, to: 'captain_selected' } : { ok: false, to: status }),
    },
    {
      name: 'power-escalate',
      run: (actor, o) => s.req(`/api/admin/power/orders/${o.id}/action`, {
        method: 'POST', token: actor.token, body: { action: 'escalate', reason: 'تصعيد موثق للمدير' },
      }),
      expect: (status, role) => (PRIVILEGED.includes(role)
        ? { ok: true, to: status } : { ok: false, to: status }),
    },
    {
      name: 'power-refund-fee',
      run: (actor, o) => s.req(`/api/admin/power/orders/${o.id}/action`, {
        method: 'POST', token: actor.token,
        body: {
          action: 'refund_fee', percent: 50, reason: 'استرداد رسوم موثق',
          managerNote: 'ملاحظة للمدير عن الاسترداد', idempotencyKey: `matrix-refund-${o.id}`,
        },
      }),
      expect: (status, role) => (PRIVILEGED.includes(role) && status === 'completed'
        ? { ok: true, to: 'completed' } : { ok: false, to: status }),
    },
  ];
}

for (const kind of ['node', 'worker']) {
  test(`${kind} state matrix: 14 statuses x 5 roles x direct+power actions`, async (t) => {
    const s = await setup(kind, t);
    const battery = actions(s);
    let cells = 0;
    for (const status of STATUSES) {
      for (const role of ROLES) {
        for (const action of battery) {
          const order = s.seed(status);
          const before = s.balances();
          const result = await action.run(s.actors[role], order, status);
          const expected = action.expect(status, role);
          const label = `${kind} ${status} x ${role} x ${action.name} -> HTTP ${result.status} ${JSON.stringify(result.data).slice(0, 200)}`;
          assert.ok(result.status < 500, `no 500: ${label}`);
          if (expected.ok) assert.ok(result.status >= 200 && result.status < 300, `expected success: ${label}`);
          else assert.ok(result.status >= 400 && result.status < 500, `expected refusal: ${label}`);
          assert.equal(s.orderStatus(order.id), expected.to, `status after: ${label}`);
          assert.equal(s.pointUses(order.id), expected.pointBurn || 0, `point burn: ${label}`);
          const after = s.balances();
          assert.equal(after.fareCredit, before.fareCredit, `fare credit untouched: ${label}`);
          assert.equal(after.feeExempt, before.feeExempt, `fee exemption untouched: ${label}`);
          if (!(action.name === 'offer-negotiate' && expected.ok)) {
            assert.equal(after.wallet, before.wallet, `paid points untouched: ${label}`);
          }
          cells += 1;
        }
      }
    }
    assert.equal(cells, 14 * 5 * battery.length);
  });

  test(`${kind} matrix guards: real reasons, skip/backward, unknown status, dispute resolution`, async (t) => {
    const s = await setup(kind, t);
    const { customer, captain, support, admin, developer } = s.actors;

    // Cancellation without a real reason / generic reason / bad category.
    for (const body of [{}, { reason: 'إلغاء من المستخدم', category: 'other' },
      { reason: 'سبب حقيقي', category: 'nonsense' }, { reason: 'لا', category: 'other' }]) {
      const order = s.seed('published');
      const r = await s.req(`/api/orders/${order.id}/cancel`, {
        method: 'POST', token: customer.token, body,
      });
      assert.equal(r.status, 422, JSON.stringify(r.data));
      assert.equal(s.orderStatus(order.id), 'published');
    }
    // Power cancel also needs a reason, support included.
    for (const actor of [support, admin, developer]) {
      const order = s.seed('delivered');
      const r = await s.req(`/api/admin/power/orders/${order.id}/action`, {
        method: 'POST', token: actor.token, body: { action: 'cancel' },
      });
      assert.equal(r.status, 422, JSON.stringify(r.data));
      assert.equal(s.orderStatus(order.id), 'delivered');
    }
    // Dispute without a real reason changes nothing, for both parties.
    for (const [status, actor] of [['published', customer], ['delivered', captain]]) {
      const order = s.seed(status);
      const r = await s.req(`/api/orders/${order.id}/dispute`, {
        method: 'POST', token: actor.token, body: { reason: 'لا' },
      });
      assert.equal(r.status, 422, JSON.stringify(r.data));
      assert.equal(s.orderStatus(order.id), status);
    }

    // Captain cannot skip stages; unknown target is 422; an already
    // reached stage repeats as duplicatePrevented (offline retry).
    let order = s.seed('captain_selected');
    let r = await s.req(`/api/orders/${order.id}/transition`, {
      method: 'POST', token: captain.token, body: { status: 'delivered' },
    });
    assert.equal(r.status, 409, JSON.stringify(r.data));
    assert.equal(s.orderStatus(order.id), 'captain_selected');
    r = await s.req(`/api/orders/${order.id}/transition`, {
      method: 'POST', token: captain.token, body: { status: 'completed' },
    });
    assert.equal(r.status, 422, JSON.stringify(r.data));
    order = s.seed('purchased_or_received');
    r = await s.req(`/api/orders/${order.id}/transition`, {
      method: 'POST', token: captain.token, body: { status: 'arrived_pickup' },
    });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.duplicatePrevented, true);
    assert.equal(s.orderStatus(order.id), 'purchased_or_received');

    // Unknown/legacy status: every role is refused cleanly, no 500,
    // no point or coupon burn, status untouched.
    for (const role of ROLES) {
      const actor = s.actors[role];
      const unknown = s.seed('mystery_status');
      for (const [pathName, body] of [
        [`/api/orders/${unknown.id}/cancel`, { reason: 'سبب حقيقي واضح', category: 'other' }],
        [`/api/orders/${unknown.id}/dispute`, { reason: 'سبب نزاع حقيقي' }],
        [`/api/orders/${unknown.id}/transition`, { status: 'en_route_pickup' }],
        [`/api/orders/${unknown.id}/offers`, { kind: 'negotiate', fare: 60, idempotencyKey: `matrix-unknown-${unknown.id}-${role}` }],
        [`/api/admin/power/orders/${unknown.id}/action`, { action: 'cancel', reason: 'إلغاء إداري موثق' }],
        [`/api/admin/power/orders/${unknown.id}/action`, { action: 'reassign', captainId: s.captain2.user.id, reason: 'إعادة إسناد موثقة' }],
      ]) {
        const res = await s.req(pathName, { method: 'POST', token: actor.token, body });
        assert.ok(res.status >= 400 && res.status < 500,
          `${kind} unknown x ${role} ${pathName} -> ${res.status} ${JSON.stringify(res.data).slice(0, 160)}`);
        assert.equal(s.orderStatus(unknown.id), 'mystery_status');
        assert.equal(s.pointUses(unknown.id), 0);
      }
      assert.equal(s.balances().fareCredit, 40);
    }

    // Expired offer behind awaiting_customer_approval: a truthful read
    // expires it and returns the order to waiting instead of leaving a
    // decision state with no live offer to decide on.
    order = s.seed('awaiting_customer_approval');
    s.db.prepare('UPDATE offers SET expires_at=? WHERE id=?')
      .run(new Date(Date.now() - 1000).toISOString(), order.offerId);
    r = await s.req(`/api/orders/${order.id}`, { token: customer.token });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.order.status, 'published');
    assert.equal(s.orderStatus(order.id), 'published');

    // Dispute resolution: support reviews only; admin/developer decide
    // resume (back to the exact pre-dispute status) or cancel.
    const seedDisputed = (preStatus) => {
      const seeded = s.seed('disputed');
      s.db.prepare('UPDATE orders SET pre_dispute_status=? WHERE id=?').run(preStatus, seeded.id);
      const complaintId = `cmp_matrix_${seeded.id}`;
      const stamp = now();
      s.db.prepare(`INSERT INTO complaints(id,order_id,reporter_id,against_id,category,details,status,sla_due_at,created_at,updated_at)
        VALUES(?,?,?,?,?,'نزاع مصفوفة','open',?,?,?)`).run(
        complaintId, seeded.id, customer.user.id, captain.user.id, 'dispute',
        future(), stamp, stamp,
      );
      return { ...seeded, complaintId };
    };
    let disputed = seedDisputed('delivered');
    r = await s.req(`/api/admin/complaints/${disputed.complaintId}/status`, {
      method: 'POST', token: support.token, body: { status: 'reviewing' },
    });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(s.orderStatus(disputed.id), 'disputed', 'support review moves nothing');
    r = await s.req(`/api/admin/complaints/${disputed.complaintId}/status`, {
      method: 'POST', token: support.token,
      body: { status: 'resolved', outcome: 'cancel', note: 'قرار دعم نهائي' },
    });
    assert.equal(r.status, 403, JSON.stringify(r.data));
    assert.equal(s.orderStatus(disputed.id), 'disputed');
    // Terminal decision without an explicit outcome is refused.
    r = await s.req(`/api/admin/complaints/${disputed.complaintId}/status`, {
      method: 'POST', token: admin.token, body: { status: 'resolved', note: 'قرار بلا نتيجة' },
    });
    assert.equal(r.status, 422, JSON.stringify(r.data));
    assert.equal(s.orderStatus(disputed.id), 'disputed');
    r = await s.req(`/api/admin/complaints/${disputed.complaintId}/status`, {
      method: 'POST', token: admin.token,
      body: { status: 'resolved', outcome: 'resume', note: 'استكمال بعد المراجعة' },
    });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(s.orderStatus(disputed.id), 'delivered', 'resume returns to pre-dispute status');

    disputed = seedDisputed('published');
    r = await s.req(`/api/admin/complaints/${disputed.complaintId}/status`, {
      method: 'POST', token: developer.token,
      body: { status: 'resolved', outcome: 'cancel', note: 'إلغاء بعد المراجعة' },
    });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(s.orderStatus(disputed.id), 'cancelled');

    // Customer delivery-code support exception: delivered -> disputed,
    // and only from delivered.
    order = s.seed('delivered');
    r = await s.req(`/api/orders/${order.id}/delivery-code`, {
      method: 'POST', token: customer.token,
      body: { action: 'support', reason: 'الكابتن مش بيرد على الكود' },
    });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(s.orderStatus(order.id), 'disputed');
    order = s.seed('en_route_customer');
    r = await s.req(`/api/orders/${order.id}/delivery-code`, {
      method: 'POST', token: customer.token, body: { action: 'support', reason: 'مراجعة مبكرة' },
    });
    assert.equal(r.status, 409, JSON.stringify(r.data));
    assert.equal(s.orderStatus(order.id), 'en_route_customer');
  });
}
