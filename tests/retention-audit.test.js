'use strict';

/*
 * Retention audit (2026-12-31): in-app prompt only, a coupon slot is
 * never consumed by an active mode that cannot spend the reward, and
 * return measurement is a mature-cohort descriptive comparison with
 * the previous equal period — never a causal claim or a new reward.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');

const root = path.join(__dirname, '..');
const DAY = 86400000;
let seq = 77000000;
const phone = () => `010${String(seq++).slice(-8)}`;
const iso = (ms) => new Date(ms).toISOString();

function fakeD1() {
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
    try { const r = statements.map((s) => s._runSync()); sqlite.exec('COMMIT'); return r; }
    catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  } };
}

async function setup(kind, t) {
  let req; let sqlite; let adminLogin;
  if (kind === 'node') {
    const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(async () => { await new Promise((r) => server.close(r)); });
    const base = `http://127.0.0.1:${server.address().port}`;
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await fetch(`${base}${pathname}`, { method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined });
      return { status: response.status, data: await response.json().catch(() => ({})) };
    };
    sqlite = server.db;
    adminLogin = { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' };
  } else {
    const worker = await import('../worker/src/index.js');
    const db = fakeD1(); sqlite = db.sqlite;
    const env = { DB: db, ADMIN_EMAIL: 'admin@retention.test', ADMIN_PASSWORD: 'admin-password-123' };
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, { method,
        headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined }), env);
      return { status: response.status, data: await response.json().catch(() => ({})) };
    };
    adminLogin = { identifier: 'admin@retention.test', password: 'admin-password-123' };
  }
  const admin = (await req('/api/auth/login', { method: 'POST', body: adminLogin })).data;
  assert.ok(admin.token, `${kind} admin login`);
  const register = async (role) => {
    const r = await req('/api/auth/register', { method: 'POST',
      body: { role, name: role, phone: phone(), password: 'password123', gender: 'male', vehicleType: 'taxi' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  };
  return { req, sqlite, admin, register };
}

function seedRetention(sqlite) {
  const now = Date.now();
  const insertUser = sqlite.prepare(`INSERT INTO users
    (id,role,name,phone,password_hash,status,verification_status,gender,referral_code,created_at)
    VALUES(?,?,?,?,?,'active',?,'male',?,?)`);
  const insertOrder = sqlite.prepare(`INSERT INTO orders
    (id,customer_id,captain_id,type,place_name,pickup_address,dropoff_address,details,
     purchase_estimate,proposed_fare,final_fare,status,created_at,updated_at,completed_at)
    VALUES(?,?,?,'purchase','محل','أ','ب','حاجة',100,50,50,'completed',?,?,?)`);
  const cohorts = [
    { label: 'current', firstDaysAgo: 45, secondDaysAgo: 40, returned: 3 },
    { label: 'previous', firstDaysAgo: 75, secondDaysAgo: 70, returned: 2 },
  ];
  sqlite.prepare(`INSERT INTO coupons
    (id,code,title,audience,reward_type,amount,max_redemptions,per_user_limit,active,redemption_count,created_at,updated_at)
    VALUES('retention-coupon','RETENTION50','رصيد رجوع','customer','fare_credit',50,NULL,1,1,12,?,?)`)
    .run(iso(now - 80 * DAY), iso(now - 80 * DAY));
  const insertRedemption = sqlite.prepare(`INSERT INTO coupon_redemptions
    (id,coupon_id,user_id,reward_type,amount,created_at) VALUES(?,?,?,?,?,?)`);
  for (const cohort of cohorts) {
    for (let i = 0; i < 6; i += 1) {
      const customerId = `ret-${cohort.label}-customer-${i}`;
      const captainId = `ret-${cohort.label}-captain-${i}`;
      const created = iso(now - 100 * DAY);
      insertUser.run(customerId, 'customer', `عميل رجوع ${cohort.label} ${i}`, phone(), 'x', 'not_required',
        `RTC${cohort.label}${i}`.toUpperCase(), created);
      insertUser.run(captainId, 'captain', `كابتن رجوع ${cohort.label} ${i}`, phone(), 'x', 'verified',
        `RTK${cohort.label}${i}`.toUpperCase(), created);
      const firstAt = iso(now - cohort.firstDaysAgo * DAY);
      insertOrder.run(`ret-${cohort.label}-order-${i}-first`, customerId, captainId, firstAt, firstAt, firstAt);
      insertRedemption.run(`ret-${cohort.label}-redemption-${i}`, 'retention-coupon', customerId,
        'fare_credit', 50, iso(now - (cohort.firstDaysAgo - 1) * DAY));
      if (i < cohort.returned) {
        const secondAt = iso(now - cohort.secondDaysAgo * DAY);
        insertOrder.run(`ret-${cohort.label}-order-${i}-second`, customerId, captainId, secondAt, secondAt, secondAt);
      }
    }
  }
}

async function scenario(kind, t) {
  const { req, sqlite, admin, register } = await setup(kind, t);
  seedRetention(sqlite);

  // Support own-scope never receives cohort measurement.
  const support = await register('customer');
  sqlite.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role='support' WHERE id=?")
    .run(JSON.stringify(['support']), support.user.id);
  const supportLogin = (await req('/api/auth/login', { method: 'POST',
    body: { identifier: support.user.phone, password: 'password123' } })).data;
  assert.equal(supportLogin.user.role, 'support');
  const own = await req('/api/admin/power/team-metrics?days=30', { token: supportLogin.token });
  assert.equal(own.status, 200, JSON.stringify(own.data));
  assert.equal(own.data.metrics.retention, null);

  const team = await req('/api/admin/power/team-metrics?days=30', { token: admin.token });
  assert.equal(team.status, 200, JSON.stringify(team.data));
  const retention = team.data.metrics.retention;
  assert.equal(retention.definition,
    'mature_first_event_cohort_equal_follow_up_previous_period_descriptive');
  assert.equal(retention.followUpDays, 30);
  assert.equal(retention.causalClaim, false);
  for (const key of ['customer', 'captain', 'coupon']) {
    assert.deepEqual(retention[key].current,
      { suppressed: false, accounts: 6, returned: 3, decisionReady: false, returnRate: 50 }, `${kind} ${key} current`);
    assert.deepEqual(retention[key].previous,
      { suppressed: false, accounts: 6, returned: 2, decisionReady: false, returnRate: 33.3 }, `${kind} ${key} previous`);
    assert.equal(retention[key].decisionReady, false, `${kind} ${key} small sample`);
    assert.equal(retention[key].deltaPercentagePoints, null,
      `${kind} ${key} delta withheld below 30 per cohort`);
  }
  assert.doesNotMatch(JSON.stringify(retention), /ret-current|ret-previous|010\d{8}|عميل رجوع|كابتن رجوع/,
    'aggregate retention carries no IDs, phones or names');

  // Direct audience/reward mismatches cannot be created: the named
  // audience could never spend that reward in its own mode.
  for (const [code, audience, rewardType] of [
    ['BADPOINTS', 'customer', 'negotiation_points'],
    ['BADEXEMPT', 'customer', 'fee_exempt_orders'],
    ['BADFARE', 'captain', 'fare_credit'],
  ]) {
    const bad = await req('/api/admin/coupons', { method: 'POST', token: admin.token,
      body: { code, title: 'كوبون غير قابل للاستخدام', audience, rewardType, amount: 10 } });
    assert.equal(bad.status, 422, JSON.stringify(bad.data));
    assert.equal(bad.data.code, 'coupon_reward_audience_mismatch');
  }

  // "both" remains for multi-role accounts, but redeeming in the
  // unusable mode consumes neither the global nor per-account slot.
  const bothFare = await req('/api/admin/coupons', { method: 'POST', token: admin.token,
    body: { code: 'BOTHFARE', title: 'رصيد للكل', audience: 'both', rewardType: 'fare_credit', amount: 20, maxRedemptions: 1 } });
  assert.equal(bothFare.status, 201, JSON.stringify(bothFare.data));
  const captain = await register('captain');
  const customer = await register('customer');
  const wrongMode = await req('/api/me/coupons/redeem', { method: 'POST', token: captain.token,
    body: { code: 'BOTHFARE', idempotencyKey: `retention-wrong-${kind}` } });
  assert.equal(wrongMode.status, 403, JSON.stringify(wrongMode.data));
  assert.equal(wrongMode.data.code, 'coupon_reward_role_mismatch');
  assert.equal(sqlite.prepare("SELECT redemption_count FROM coupons WHERE code='BOTHFARE'").get().redemption_count, 0);
  assert.equal(sqlite.prepare('SELECT fare_credit_balance FROM users WHERE id=?').get(captain.user.id).fare_credit_balance, 0);
  const rightMode = await req('/api/me/coupons/redeem', { method: 'POST', token: customer.token,
    body: { code: 'BOTHFARE', idempotencyKey: `retention-right-${kind}` } });
  assert.equal(rightMode.status, 200, JSON.stringify(rightMode.data));
  assert.equal(rightMode.data.fareCreditBalance, 20);

  // A legacy mismatched row can still be switched off untouched, and
  // redeeming it is refused before any slot or balance changes.
  const stamp = new Date().toISOString();
  sqlite.prepare(`INSERT INTO coupons
    (id,code,title,audience,reward_type,amount,max_redemptions,per_user_limit,active,redemption_count,created_by,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,1,0,?,?,?)`)
    .run(`legacy-${kind}`, 'LEGACYPOINTS', 'نقاط قديمة', 'customer', 'negotiation_points', 5, 10, 1,
      admin.user.id, stamp, stamp);
  const legacyRedeem = await req('/api/me/coupons/redeem', { method: 'POST', token: customer.token,
    body: { code: 'LEGACYPOINTS' } });
  assert.equal(legacyRedeem.status, 403, JSON.stringify(legacyRedeem.data));
  assert.equal(legacyRedeem.data.code, 'coupon_reward_role_mismatch');
  const legacyOff = await req(`/api/admin/coupons/legacy-${kind}`, { method: 'PATCH', token: admin.token,
    body: { active: false } });
  assert.equal(legacyOff.status, 200, JSON.stringify(legacyOff.data));
  assert.equal(legacyOff.data.coupon.active, false);
}

test('retention measurement + usable coupon guard (Node)', async (t) => {
  await scenario('node', t);
});

test('retention measurement + usable coupon guard (Worker)', async (t) => {
  await scenario('worker', t);
});

test('retention UI is in-app, honest and non-causal', () => {
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  const card = app.slice(app.indexOf('function marketingPromptCard()'), app.indexOf('function marketingPromptChoice'));
  assert.match(card, /معاك كود كوبون؟/);
  assert.match(card, /لو وصلك كود/);
  assert.doesNotMatch(card, /عندك كود هدية/);
  assert.match(app, /رجوع المستخدمين/);
  assert.match(app, /الفرق لا يثبت أن الكوبون سبب الرجوع/);
  assert.match(app, /عدد مرات تفعيل الكود لكل حساب حسب حد الكوبون نفسه/);
  assert.match(app, /رصيد الأجرة للعملاء/);
  assert.match(app, /الإعفاء ونقاط التفاوض للكباتن/);
});
