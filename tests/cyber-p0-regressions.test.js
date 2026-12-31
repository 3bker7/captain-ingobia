'use strict';
// Cyber P0 regressions (docs/security-audit-2026-12-31/cyber-api.md):
// C-01 discipline hierarchy, C-04 capability deny, C-06 authenticated appeal,
// C-07 passenger ownership, C-09 financial self-dealing, C-10 FCM device cap.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');
let seq = 77000000;
const phone = () => `010${String(seq++).slice(-8)}`;
const inDays = (days) => new Date(Date.now() + days * 86400000).toISOString();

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
    try { const results = statements.map((s) => s._runSync()); sqlite.exec('COMMIT'); return results; }
    catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  } };
}

async function setup(kind, t) {
  let req; let admin; let sqlite;
  if (kind === 'node') {
    const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(() => new Promise((r) => server.close(r)));
    const base = `http://127.0.0.1:${server.address().port}`;
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await fetch(`${base}${pathname}`, { method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined });
      return { status: response.status, data: await response.json() };
    };
    admin = (await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } })).data;
    sqlite = server.db;
  } else {
    const worker = await import('../worker/src/index.js');
    const db = fakeD1(); sqlite = db.sqlite;
    const env = { DB: db, ADMIN_EMAIL: 'admin@cyber.test', ADMIN_PASSWORD: 'admin-password-123', DELIVERY_CODE_SECRET: 'cyber-worker-secret' };
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
        method, headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined }), env);
      return { status: response.status, data: await response.json() };
    };
    admin = (await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@cyber.test', password: 'admin-password-123' } })).data;
  }
  const register = async () => {
    const p = phone();
    const r = await req('/api/auth/register', { method: 'POST', body: { role: 'customer', name: 'مستخدم', phone: p, password: 'password123', gender: 'male' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return { ...r.data, phone: p };
  };
  const makeRole = async (account, role) => {
    const r = await req(`/api/admin/power/users/${account.user.id}/action`, { method: 'POST', token: admin.token,
      body: { action: 'mode', roles: ['customer', role], activeRole: role, reason: 'تعيين اختبار', expiresAt: inDays(30) } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const login = (await req('/api/auth/login', { method: 'POST', body: { identifier: account.phone, password: 'password123' } })).data;
    assert.equal(login.user.role, role);
    return login;
  };
  // Bootstrap account acts as developer (capabilities.manage is developer-only).
  sqlite.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role='admin' WHERE id=?")
    .run(JSON.stringify(['customer', 'admin', 'developer']), admin.user.id);
  const dev = (await req('/api/me/active-role', { method: 'POST', token: admin.token, body: { role: 'developer' } })).data;
  admin.token = dev.token;
  return { req, admin, sqlite, register, makeRole };
}

for (const kind of ['node', 'worker']) {
  test(`${kind} C-01/C-04: support cannot discipline privileged/self; deny removes role default`, async (t) => {
    const s = await setup(kind, t);
    const support = await s.makeRole(await s.register(), 'support');
    const otherAdmin = await s.makeRole(await s.register(), 'admin');
    const customer = await s.register();
    const power = (token, id, body) => s.req(`/api/admin/power/users/${id}/action`, { method: 'POST', token, body });
    // Support -> admin / self / permanent ban are forbidden; support -> customer works.
    let r = await power(support.token, otherAdmin.user.id, { action: 'ban', durationHours: 24, reason: 'محاولة' });
    assert.equal(r.status, 403); assert.equal(r.data.code, 'support_privileged_target_forbidden');
    r = await power(support.token, support.user.id, { action: 'ban', durationHours: 24, reason: 'محاولة' });
    assert.equal(r.status, 403); assert.equal(r.data.code, 'discipline_self_forbidden');
    r = await power(support.token, customer.user.id, { action: 'ban', permanent: true, reason: 'محاولة' });
    assert.equal(r.status, 403); assert.equal(r.data.code, 'support_permanent_ban_forbidden');
    r = await power(support.token, customer.user.id, { action: 'ban', durationHours: 24, reason: 'مخالفة موثقة' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    // Support cannot reactivate the customer? (allowed: non-privileged) but
    // cannot lift own suspension: suspend support by admin, then self-lift.
    r = await power(s.admin.token, customer.user.id, { action: 'reactivate', reason: 'مراجعة' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    // Developer target is protected from admin.
    const devTarget = await s.register();
    s.sqlite.prepare("UPDATE users SET granted_roles=?, active_role='developer', multi_role_enabled=1 WHERE id=?")
      .run(JSON.stringify(['developer']), devTarget.user.id);
    r = await power(otherAdmin.token, devTarget.user.id, { action: 'ban', durationHours: 24, reason: 'محاولة' });
    assert.equal(r.status, 403); assert.equal(r.data.code, 'super_account_protected');

    // C-04: deny the support role-default users.ban for this one person.
    r = await s.req('/api/admin/power/capabilities', { method: 'POST', token: s.admin.token,
      body: { action: 'deny', subjectType: 'user', subjectId: support.user.id, capability: 'users.ban', reason: 'تقييد فردي' } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const victim = await s.register();
    r = await power(support.token, victim.user.id, { action: 'ban', durationHours: 24, reason: 'مخالفة' });
    assert.equal(r.status, 403, JSON.stringify(r.data));
    // Revoking the deny restores the role default.
    r = await s.req('/api/admin/power/capabilities', { method: 'POST', token: s.admin.token,
      body: { action: 'revoke', subjectType: 'user', subjectId: support.user.id, capability: 'users.ban', reason: 'إلغاء التقييد' } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    r = await power(support.token, victim.user.id, { action: 'ban', durationHours: 24, reason: 'مخالفة موثقة' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    // Plain revoke of a role default (no grant row) lands as a deny.
    r = await s.req('/api/admin/power/capabilities', { method: 'POST', token: s.admin.token,
      body: { action: 'revoke', subjectType: 'user', subjectId: support.user.id, capability: 'users.ban', reason: 'إيقاف افتراضي' } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const row = s.sqlite.prepare("SELECT effect FROM capability_grants WHERE subject_id=? AND capability='users.ban'").get(support.user.id);
    assert.equal(row.effect, 'deny');
  });

  test(`${kind} C-06/C-07: authenticated limited appeal; strict passenger ownership + cap`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register();
    let r = await s.req(`/api/admin/power/users/${customer.user.id}/action`, { method: 'POST', token: s.admin.token,
      body: { action: 'ban', durationHours: 48, reason: 'مخالفة موثقة' } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const staffBefore = s.sqlite.prepare('SELECT COUNT(*) c FROM notifications').get().c;
    r = await s.req('/api/support/appeal', { method: 'POST', body: { identifier: customer.phone, body: 'أعترض على الإيقاف' } });
    assert.equal(r.status, 401); assert.equal(r.data.code, 'appeal_proof_required');
    r = await s.req('/api/support/appeal', { method: 'POST', body: { identifier: customer.phone, password: 'wrong-password', body: 'أعترض على الإيقاف' } });
    assert.equal(r.status, 401);
    r = await s.req('/api/support/appeal', { method: 'POST', body: { identifier: `+20${customer.phone.slice(1)}`, password: 'password123', body: 'أعترض على الإيقاف وأطلب المراجعة' } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(s.sqlite.prepare("SELECT COUNT(*) c FROM support_threads WHERE category='appeal'").get().c, 1);
    r = await s.req('/api/support/appeal', { method: 'POST', body: { identifier: `0020${customer.phone.slice(1)}`, password: 'password123', body: 'اعتراض مكرر بصيغة أخرى' } });
    assert.equal(r.status, 200); assert.equal(r.data.duplicatePrevented, true);
    assert.equal(s.sqlite.prepare("SELECT COUNT(*) c FROM support_threads WHERE category='appeal'").get().c, 1);
    // No mass staff notification for an appeal.
    assert.equal(s.sqlite.prepare('SELECT COUNT(*) c FROM notifications').get().c, staffBefore);

    // C-07 passengers: owner only, admin cannot list/delete others, cap 20.
    const owner = await s.register();
    r = await s.req('/api/me/passengers', { method: 'POST', token: owner.token,
      body: { name: 'ابني', relationship: 'son', gender: 'male', phone: '01012345678' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    const passengerId = r.data.passenger.id;
    r = await s.req('/api/me/passengers', { token: s.admin.token });
    assert.equal(r.status, 403, JSON.stringify(r.data));
    r = await s.req(`/api/me/passengers/${passengerId}`, { method: 'DELETE', token: s.admin.token });
    assert.equal(r.status, 403, JSON.stringify(r.data));
    r = await s.req('/api/me/passengers', { token: owner.token });
    assert.equal(r.data.passengers.length, 1);
    for (let i = 2; i <= 20; i += 1) {
      r = await s.req('/api/me/passengers', { method: 'POST', token: owner.token,
        body: { name: `راكب ${i}`, relationship: 'relative', gender: 'female' } });
      assert.equal(r.status, 201, JSON.stringify(r.data));
    }
    r = await s.req('/api/me/passengers', { method: 'POST', token: owner.token,
      body: { name: 'راكب زائد', relationship: 'relative', gender: 'female' } });
    assert.equal(r.status, 422); assert.equal(r.data.code, 'saved_passenger_limit');
    r = await s.req('/api/me/passengers', { method: 'POST', token: owner.token,
      body: { name: 'ابني', relationship: 'son', gender: 'male', phone: '01012345678' } });
    assert.equal(r.status, 200); assert.equal(r.data.duplicatePrevented, true);
  });

  test(`${kind} C-09/C-10: no financial self-dealing; FCM device cap`, async (t) => {
    const s = await setup(kind, t);
    // Coupon created by admin cannot be redeemed by admin; PATCH freeze.
    let r = await s.req('/api/admin/coupons', { method: 'POST', token: s.admin.token, body: {
      code: `CYBER${kind.toUpperCase()}1`, title: 'كوبون اختبار', audience: 'both', rewardType: 'fare_credit',
      amount: 50, perUserLimit: 1, startsAt: inDays(-1), expiresAt: inDays(30) } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    const coupon = r.data.coupon;
    // Creator switches to customer mode and tries to redeem their own coupon.
    const config = (await s.req('/api/config')).data;
    for (const doc of ['privacy', 'customerTerms']) {
      s.sqlite.prepare('INSERT OR IGNORE INTO consent_records VALUES(?,?,?,?,?,?)')
        .run(`con_cyber_${kind}_${doc}`, s.admin.user.id, doc, config.legalDocuments[doc].version, 'test', new Date().toISOString());
    }
    const asCustomer = (await s.req('/api/me/active-role', { method: 'POST', token: s.admin.token, body: { role: 'customer' } })).data;
    r = await s.req('/api/me/coupons/redeem', { method: 'POST', token: asCustomer.token,
      body: { code: coupon.code, idempotencyKey: `cyber-self-${kind}` } });
    assert.equal(r.status, 403, JSON.stringify(r.data));
    assert.equal(r.data.code, 'financial_self_dealing_forbidden');
    const backAdmin = (await s.req('/api/me/active-role', { method: 'POST', token: asCustomer.token, body: { role: 'developer' } })).data;
    s.admin.token = backAdmin.token;
    const customer = await s.register();
    r = await s.req('/api/me/coupons/redeem', { method: 'POST', token: customer.token,
      body: { code: coupon.code, idempotencyKey: `cyber-customer-${kind}` } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    r = await s.req(`/api/admin/coupons/${coupon.id}`, { method: 'PATCH', token: s.admin.token, body: {
      code: coupon.code, title: coupon.title, audience: 'both', rewardType: 'fare_credit', amount: 500,
      perUserLimit: 1, startsAt: coupon.startsAt, expiresAt: coupon.expiresAt, active: true } });
    assert.equal(r.status, 409, JSON.stringify(r.data));
    assert.equal(r.data.code, 'coupon_economic_fields_frozen');
    // Coupon input caps.
    r = await s.req('/api/admin/coupons', { method: 'POST', token: s.admin.token, body: {
      code: `CYBER${kind.toUpperCase()}2`, title: 'كبير', audience: 'both', rewardType: 'fare_credit',
      amount: 100000, perUserLimit: 1, startsAt: inDays(-1), expiresAt: inDays(30) } });
    assert.equal(r.status, 422, JSON.stringify(r.data));

    // Fee exemption to self + accounting adjustment to self / over cap.
    r = await s.req('/api/admin/power/fee-exemptions', { method: 'POST', token: s.admin.token, body: {
      userId: s.admin.user.id, kind: 'orders', orders: 5, reason: 'منح ذاتي', idempotencyKey: `cyber-exempt-${kind}` } });
    assert.equal(r.status, 403, JSON.stringify(r.data));
    assert.equal(r.data.code, 'financial_self_dealing_forbidden');
    r = await s.req('/api/admin/power/accounting/adjustments', { method: 'POST', token: s.admin.token, body: {
      type: 'adjustment_credit', userId: s.admin.user.id, amount: 10, reason: 'تسوية ذاتية',
      idempotencyKey: `cyber-acct-self-${kind}` } });
    assert.equal(r.status, 403, JSON.stringify(r.data));
    r = await s.req('/api/admin/power/accounting/adjustments', { method: 'POST', token: s.admin.token, body: {
      type: 'adjustment_credit', userId: customer.user.id, amount: 5000, reason: 'تسوية كبيرة',
      idempotencyKey: `cyber-acct-cap-${kind}` } });
    assert.equal(r.status, 422, JSON.stringify(r.data));
    assert.equal(r.data.code, 'financial_single_actor_cap');

    // Fee adjustment on own order (admin is the customer) is forbidden.
    const stamp = new Date().toISOString();
    s.sqlite.prepare(`INSERT INTO orders(id,customer_id,type,place_name,pickup_address,dropoff_address,details,
      purchase_estimate,proposed_fare,final_fare,status,platform_fee,standard_platform_fee,created_at,updated_at,completed_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(`ord_cyber_${kind}`, s.admin.user.id, 'purchase', 'مكان', 'من', 'إلى',
      'طلب', 100, 60, 60, 'completed', 10, 10, stamp, stamp, stamp);
    r = await s.req(`/api/admin/power/orders/ord_cyber_${kind}/fee-adjustment`, { method: 'POST', token: s.admin.token,
      body: { mode: 'waive', reason: 'إعفاء ذاتي', idempotencyKey: `cyber-fee-${kind}` } });
    assert.equal(r.status, 403, JSON.stringify(r.data));
    assert.equal(r.data.code, 'financial_self_dealing_forbidden');

    // C-10: registering many tokens leaves at most 5 active devices.
    const deviceUser = await s.register();
    for (let i = 0; i < 12; i += 1) {
      r = await s.req('/api/me/push-devices', { method: 'POST', token: deviceUser.token,
        body: { platform: 'android', token: `cyber-device-token-${kind}-${i}-padding-padding` } });
      assert.ok([200, 201].includes(r.status), JSON.stringify(r.data));
    }
    const active = s.sqlite.prepare("SELECT COUNT(*) c FROM push_devices WHERE user_id=? AND status='active'").get(deviceUser.user.id).c;
    assert.equal(active, 5);
  });
}
