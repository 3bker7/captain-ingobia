'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');

const root = path.join(__dirname, '..');
let seq = 62000000;
const nextPhone = () => `010${String(seq++).slice(-8)}`;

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
  return { sqlite, prepare, async batch(statements) {
    sqlite.exec('BEGIN IMMEDIATE');
    try {
      const results = statements.map((s) => s._runSync());
      sqlite.exec('COMMIT');
      return results;
    } catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  } };
}

async function setup(kind, t) {
  let req; let admin; let sqlite;
  if (kind === 'node') {
    const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true,
      captainDocumentUploadsEnabled: true });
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
    const env = { DB: db, ADMIN_EMAIL: 'admin@referral-coupons.test',
      ADMIN_PASSWORD: 'admin-password-123', CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1' };
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const res = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
        method,
        headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined }), env);
      return { status: res.status, data: await res.json().catch(() => ({})) };
    };
    admin = (await req('/api/auth/login', { method: 'POST',
      body: { identifier: 'admin@referral-coupons.test', password: 'admin-password-123' } })).data;
  }
  assert.ok(admin.token, JSON.stringify(admin));
  const register = async (role, extra = {}) => {
    const r = await req('/api/auth/register', { method: 'POST', body: {
      role, name: role, phone: nextPhone(), password: 'password123', gender: 'male', ...extra } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  };
  return { req, admin, sqlite, register };
}

for (const kind of ['node', 'worker']) {
  test(`${kind}: multi-role captain referral code registers, coupon dates normalize, cancel keeps credit`, async (t) => {
    const s = await setup(kind, t);

    // Ahmed's one account may hold captain as a granted mode over a
    // customer base. Its referral code is shown in captain mode, so a new
    // captain registering with it must be linked, not rejected as invalid.
    const owner = await s.register('customer');
    s.sqlite.prepare(`UPDATE users SET multi_role_enabled=1, granted_roles=?,
      granted_role_expiries=NULL, active_role='customer', verification_status='verified'
      WHERE id=?`).run(JSON.stringify(['customer', 'captain']), owner.user.id);
    const code = s.sqlite.prepare('SELECT referral_code FROM users WHERE id=?')
      .get(owner.user.id).referral_code;
    assert.ok(code);
    const invited = await s.register('captain', { vehicleType: 'taxi', referralCode: code });
    assert.equal(s.sqlite.prepare('SELECT referred_by FROM users WHERE id=?')
      .get(invited.user.id).referred_by, owner.user.id);
    const captainMode = await s.req('/api/me/active-role', { method: 'POST',
      token: owner.token, body: { role: 'captain' } });
    assert.equal(captainMode.status, 200, JSON.stringify(captainMode.data));
    const summary = await s.req('/api/me/referral', { token: captainMode.data.token });
    assert.deepEqual(summary.data, { invited: 1, awaiting: 1, inReview: 0,
      granted: 0, rejected: 0, exemptOrders: 15 });

    // Coupon windows are instants. Offset input must be stored normalized
    // to UTC so Node JS checks and Worker SQL string guards agree.
    const created = await s.req('/api/admin/coupons', { method: 'POST', token: s.admin.token, body: {
      code: 'OFFSET50', title: 'رصيد بموعد', audience: 'customer', rewardType: 'fare_credit',
      amount: 50, maxRedemptions: 5, perUserLimit: 1,
      startsAt: '2026-01-01T02:00:00+02:00', expiresAt: '2027-01-01T02:00:00+02:00',
    } });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    assert.equal(created.data.coupon.startsAt, '2026-01-01T00:00:00.000Z');
    assert.equal(created.data.coupon.expiresAt, '2027-01-01T00:00:00.000Z');

    // Type confusion must not silently activate a coupon or store a
    // numeric/garbage window that later comparisons misread.
    const badActive = await s.req('/api/admin/coupons', { method: 'POST', token: s.admin.token, body: {
      code: 'BADACTIVE', title: 'حالة غلط', audience: 'customer', rewardType: 'fare_credit',
      amount: 10, active: 'false',
    } });
    assert.equal(badActive.status, 422, JSON.stringify(badActive.data));
    assert.equal(badActive.data.code, 'coupon_active_invalid');
    const badDate = await s.req('/api/admin/coupons', { method: 'POST', token: s.admin.token, body: {
      code: 'BADDATE', title: 'تاريخ غلط', audience: 'customer', rewardType: 'fare_credit',
      amount: 10, expiresAt: 1798761600000,
    } });
    assert.equal(badDate.status, 422, JSON.stringify(badDate.data));
    assert.equal(badDate.data.code, 'coupon_date_invalid');

    // No percentage coupon exists in Ahmed's model.
    const percent = await s.req('/api/admin/coupons', { method: 'POST', token: s.admin.token, body: {
      code: 'PERCENT50', title: 'نسبة ممنوعة', audience: 'customer', rewardType: 'percent',
      amount: 50,
    } });
    assert.equal(percent.status, 422, JSON.stringify(percent.data));

    // Fare credit is platform-funded and only consumed at completion:
    // cancelling an order leaves the whole balance untouched.
    const customer = await s.register('customer');
    const redeemed = await s.req('/api/me/coupons/redeem', { method: 'POST',
      token: customer.token, body: { code: 'OFFSET50' } });
    assert.equal(redeemed.status, 200, JSON.stringify(redeemed.data));
    assert.equal(redeemed.data.fareCreditBalance, 50);
    const order = await s.req('/api/orders', { method: 'POST', token: customer.token, body: {
      type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب',
      details: 'غرض', purchaseEstimate: 100, proposedFare: 50,
    } });
    assert.equal(order.status, 201, JSON.stringify(order.data));
    const cancelled = await s.req(`/api/orders/${order.data.order.id}/cancel`, {
      method: 'POST', token: customer.token, body: { reason: 'غيرت رأيي', category: 'other' },
    });
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.data));
    assert.equal(cancelled.data.order.status, 'cancelled');
    assert.equal(cancelled.data.order.fareCreditApplied, 0);
    const mine = await s.req('/api/me/coupons', { token: customer.token });
    assert.equal(mine.data.fareCreditBalance, 50, 'cancelled order consumes no fare credit');
  });
}

test('coupon edit datetime-local value round-trips without timezone drift', () => {
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  const start = app.indexOf('function datetimeLocalInputValue(');
  assert.ok(start >= 0, 'datetimeLocalInputValue helper exists');
  const end = app.indexOf('\nfunction ', start + 1);
  const helper = app.slice(start, end);
  // eslint-disable-next-line no-new-func
  const datetimeLocalInputValue = new Function(`${helper}; return datetimeLocalInputValue;`)();
  const iso = '2027-01-01T20:59:00.000Z';
  const localValue = datetimeLocalInputValue(iso);
  assert.match(localValue, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
  assert.equal(new Date(localValue).toISOString(), iso,
    'reopening and saving the edit form must keep the same instant');
  assert.equal(datetimeLocalInputValue(null), '');
  assert.equal(datetimeLocalInputValue('not-a-date'), '');
  assert.match(app, /name="startsAt" type="datetime-local" value="\$\{esc\(datetimeLocalInputValue\(c\.startsAt\)\)\}"/);
  assert.match(app, /name="expiresAt" type="datetime-local" value="\$\{esc\(datetimeLocalInputValue\(c\.expiresAt\)\)\}"/);
});

for (const kind of ['node', 'worker']) {
  test(`${kind}: economy report shows outstanding exempt-order and fare-credit liability`, async (t) => {
    const s = await setup(kind, t);
    const captain = await s.register('captain', { vehicleType: 'taxi' });
    const invited = await s.register('captain', { vehicleType: 'taxi' });
    const stamp = new Date().toISOString();
    // 15 counter exempt orders unspent + 40 fare credit on one account,
    // 7 remaining on an active admin grant, and one pending referral
    // reward (15 orders per side = 30 pending). All must be visible as
    // outstanding liability, not only as month activity.
    s.sqlite.prepare('UPDATE users SET fee_exempt_orders=15, fare_credit_balance=40 WHERE id=?')
      .run(captain.user.id);
    s.sqlite.prepare(`INSERT INTO fee_exemptions
      (id,user_id,kind,amount,orders_total,orders_remaining,starts_at,expires_at,status,reason,created_by,created_at,updated_at)
      VALUES('feeex_out',?,'orders',0,10,7,NULL,NULL,'active','test',?,?,?)`)
      .run(captain.user.id, s.admin.user.id, stamp, stamp);
    s.sqlite.prepare(`INSERT INTO referral_rewards
      (id,referrer_id,referred_id,exempt_orders,status,created_at,updated_at)
      VALUES('ref_out',?,?,15,'pending',?,?)`)
      .run(captain.user.id, invited.user.id, stamp, stamp);
    const month = stamp.slice(0, 7);
    const r = await s.req(`/api/admin/power/accounting/economy?month=${month}`,
      { token: s.admin.token });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.report.referral.pendingRewards, 1);
    assert.equal(r.data.report.referral.pendingExemptOrders, 30,
      'pending referral is 15 orders per side, not 15 EGP');
    assert.deepEqual(r.data.report.outstanding, {
      counterExemptOrders: 15,
      grantExemptOrdersRemaining: 7,
      totalExemptOrders: 22,
      pendingReferralExemptOrders: 30,
      fareCreditBalance: 40,
    });
  });
}
