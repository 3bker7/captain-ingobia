'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');
let seq = 88000000;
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
    const env = { DB: db, ADMIN_EMAIL: 'admin@security.test', ADMIN_PASSWORD: 'admin-password-123', DELIVERY_CODE_SECRET: 'security-worker-secret' };
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
        method, headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined }), env);
      return { status: response.status, data: await response.json() };
    };
    admin = (await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@security.test', password: 'admin-password-123' } })).data;
  }
  const register = async () => {
    const p = phone();
    const r = await req('/api/auth/register', { method: 'POST', body: { role: 'customer', name: 'مستخدم', phone: p, password: 'password123', gender: 'male' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return { ...r.data, phone: p };
  };
  return { req, admin, sqlite, register };
}

for (const kind of ['node', 'worker']) {
  test(`${kind}: coupon support ban, cumulative support fee cap, capability grant guards`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register();
    const staff = await s.register();
    let r = await s.req(`/api/admin/power/users/${staff.user.id}/action`, { method: 'POST', token: s.admin.token,
      body: { action: 'mode', roles: ['customer', 'support'], activeRole: 'support', reason: 'تعيين دعم', expiresAt: new Date(Date.now() + 30 * 86400000).toISOString() } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const support = (await s.req('/api/auth/login', { method: 'POST', body: { identifier: staff.phone, password: 'password123' } })).data;
    assert.equal(support.user.role, 'support');

    // Developer token from the bootstrap admin account.
    s.sqlite.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role='admin' WHERE id=?")
      .run(JSON.stringify(['admin', 'developer']), s.admin.user.id);
    const dev = (await s.req('/api/me/active-role', { method: 'POST', token: s.admin.token, body: { role: 'developer' } })).data;
    const admin = (await s.req('/api/auth/login', { method: 'POST',
      body: kind === 'node' ? { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } : { identifier: 'admin@security.test', password: 'admin-password-123' } })).data;
    const adminActive = (await s.req('/api/me/active-role', { method: 'POST', token: admin.token, body: { role: 'admin' } })).data;
    admin.token = adminActive.token; assert.equal(adminActive.user.role, 'admin');
    const grant = (token, body) => s.req('/api/admin/power/capabilities', { method: 'POST', token, body: { action: 'grant', reason: 'اختبار أمان', ...body } });

    // Exceptional grants: expiry mandatory and at most 90 days.
    r = await grant(dev.token, { subjectType: 'role', subjectId: 'support', capability: 'accounting.view' });
    assert.equal(r.status, 422); assert.equal(r.data.code, 'capability_expiry_required');
    r = await grant(dev.token, { subjectType: 'role', subjectId: 'support', capability: 'accounting.view', expiresAt: inDays(91) });
    assert.equal(r.status, 422); assert.equal(r.data.code, 'capability_expiry_too_long');
    // Coupons cannot be granted to support at all (view or manage).
    for (const capability of ['coupons.view', 'coupons.manage']) {
      r = await grant(dev.token, { subjectType: 'role', subjectId: 'support', capability, expiresAt: inDays(30) });
      assert.equal(r.status, 403, capability); assert.equal(r.data.code, 'coupon_support_forbidden');
    }
    // Ahmed 2027-01-02: support handles captain documents from their
    // panel, so document capabilities are grantable to support.
    for (const capability of ['documents.view', 'documents.review', 'documents.upload']) {
      r = await grant(dev.token, { subjectType: 'role', subjectId: 'support', capability, expiresAt: inDays(30) });
      assert.equal(r.status, 200, `${capability}: ${JSON.stringify(r.data)}`);
    }
    // Legacy permanent grant confers nothing; a dated grant works and is audited with granter role.
    const stamp = new Date().toISOString();
    s.sqlite.prepare(`INSERT INTO capability_grants(id,subject_type,subject_id,capability,granted_by,reason,expires_at,revoked_at,created_at,updated_at)
      VALUES('cap_legacy','role','support','accounting.view',?,'قديم',NULL,NULL,?,?)`).run(dev.user.id, stamp, stamp);
    assert.equal((await s.req('/api/admin/power/accounting', { token: support.token })).status, 403, 'null-expiry grant ignored');
    r = await grant(dev.token, { subjectType: 'role', subjectId: 'support', capability: 'accounting.view', expiresAt: inDays(30) });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal((await s.req('/api/admin/power/accounting', { token: support.token })).status, 200);
    const capAudit = s.sqlite.prepare("SELECT metadata FROM audit_log WHERE entity='capability' AND action='grant' ORDER BY created_at DESC LIMIT 1").get();
    assert.equal(JSON.parse(capAudit.metadata).grantedByRole, 'developer');

    // Even a directly-inserted coupon grant cannot expose coupons to support.
    s.sqlite.prepare(`INSERT INTO capability_grants(id,subject_type,subject_id,capability,granted_by,reason,expires_at,revoked_at,created_at,updated_at)
      VALUES('cap_coupon_view','role','support','coupons.view',?,'محاولة',?,NULL,?,?)`).run(dev.user.id, inDays(30), stamp, stamp);
    const me = await s.req('/api/me', { token: support.token });
    assert.ok(!me.data.user.capabilities.includes('coupons.view'));
    assert.ok(!me.data.user.capabilities.includes('coupons.manage'));
    r = await s.req('/api/admin/coupons', { token: support.token });
    assert.equal(r.status, 403); assert.equal(r.data.code, 'coupon_support_forbidden');
    const dash = await s.req('/api/admin/dashboard', { token: support.token });
    assert.equal(dash.data.coupons, undefined, 'dashboard hides coupons even with accounting.view');
    const config = await s.req('/api/config');
    assert.equal(config.data.coupons, undefined, 'public config never lists coupon codes');

    // Non-developer with capabilities.manage cannot grant self, own role, or capabilities.manage itself.
    r = await grant(dev.token, { subjectType: 'role', subjectId: 'admin', capability: 'capabilities.manage', expiresAt: inDays(30) });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    r = await grant(admin.token, { subjectType: 'user', subjectId: admin.user.id, capability: 'accounting.view', expiresAt: inDays(30) });
    assert.equal(r.status, 403); assert.equal(r.data.code, 'capability_self_grant_forbidden');
    r = await grant(admin.token, { subjectType: 'role', subjectId: 'admin', capability: 'accounting.view', expiresAt: inDays(30) });
    assert.equal(r.status, 403); assert.equal(r.data.code, 'capability_self_grant_forbidden');
    r = await grant(admin.token, { subjectType: 'role', subjectId: 'support', capability: 'capabilities.manage', expiresAt: inDays(30) });
    assert.equal(r.status, 403); assert.equal(r.data.code, 'capability_self_grant_forbidden');
    r = await grant(admin.token, { subjectType: 'role', subjectId: 'support', capability: 'accounting.export', expiresAt: inDays(30) });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const adminAudit = s.sqlite.prepare("SELECT metadata FROM audit_log WHERE entity='capability' AND action='grant' ORDER BY created_at DESC LIMIT 1").get();
    assert.equal(JSON.parse(adminAudit.metadata).grantedByRole, 'admin');

    // Cumulative support discount against the ORIGINAL fee: 25% + 25% of 10, then nothing more.
    const insertOrder = (id) => s.sqlite.prepare(`INSERT INTO orders(id,customer_id,captain_id,type,place_name,pickup_address,dropoff_address,details,purchase_estimate,proposed_fare,final_fare,platform_fee,standard_platform_fee,status,created_at,updated_at)
      VALUES(?,?,?,'purchase','مكان','أ','ب','غرض',100,60,60,10,10,'completed',?,?)`).run(id, customer.user.id, customer.user.id, stamp, stamp);
    insertOrder(`ord_cap_${kind}`);
    const adjust = (token, orderId, body) => s.req(`/api/admin/power/orders/${orderId}/fee-adjustment`, { method: 'POST', token, body });
    r = await adjust(support.token, `ord_cap_${kind}`, { mode: 'percent', percent: 25, reason: 'تعويض', managerNote: 'ملاحظة للمدير', idempotencyKey: `${kind}-cap-25a` });
    assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.reduction, 2.5);
    r = await adjust(support.token, `ord_cap_${kind}`, { mode: 'percent', percent: 25, reason: 'تعويض', managerNote: 'ملاحظة للمدير', idempotencyKey: `${kind}-cap-25b` });
    assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.reduction, 2.5, 'second 25% is of original, reaching exactly 50%');
    assert.equal(s.sqlite.prepare('SELECT platform_fee FROM orders WHERE id=?').get(`ord_cap_${kind}`).platform_fee, 5);
    r = await adjust(support.token, `ord_cap_${kind}`, { mode: 'percent', percent: 1, reason: 'تعويض', managerNote: 'ملاحظة للمدير', idempotencyKey: `${kind}-cap-1` });
    assert.equal(r.status, 403); assert.equal(r.data.code, 'support_fee_discount_limit');
    r = await adjust(support.token, `ord_cap_${kind}`, { mode: 'fixed', amount: 0.01, reason: 'تعويض', managerNote: 'ملاحظة للمدير', idempotencyKey: `${kind}-cap-fixed` });
    assert.equal(r.status, 403); assert.equal(r.data.code, 'support_fee_discount_limit');
    r = await s.req(`/api/admin/power/orders/ord_cap_${kind}/action`, { method: 'POST', token: support.token,
      body: { action: 'refund_fee', percent: 10, reason: 'تعويض', managerNote: 'ملاحظة للمدير', idempotencyKey: `${kind}-cap-refund` } });
    assert.equal(r.status, 403); assert.equal(r.data.code, 'support_fee_discount_limit');
    assert.equal(s.sqlite.prepare('SELECT platform_fee FROM orders WHERE id=?').get(`ord_cap_${kind}`).platform_fee, 5);
    // Admin may go beyond 50%.
    r = await adjust(admin.token, `ord_cap_${kind}`, { mode: 'percent', percent: 50, reason: 'قرار مدير', idempotencyKey: `${kind}-admin-50` });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(s.sqlite.prepare('SELECT platform_fee FROM orders WHERE id=?').get(`ord_cap_${kind}`).platform_fee, 2.5);

    // Concurrent identical 50% support discounts: exactly one lands.
    insertOrder(`ord_race_${kind}`);
    const race = await Promise.all([1, 2].map((n) => adjust(support.token, `ord_race_${kind}`,
      { mode: 'percent', percent: 50, reason: 'تعويض', managerNote: 'ملاحظة للمدير', idempotencyKey: `${kind}-race-${n}` })));
    assert.deepEqual(race.map((x) => x.status).sort(), [200, 403], JSON.stringify(race.map((x) => x.data)));
    assert.equal(s.sqlite.prepare('SELECT platform_fee FROM orders WHERE id=?').get(`ord_race_${kind}`).platform_fee, 5);
    const raceLedger = s.sqlite.prepare("SELECT COUNT(*) c, COALESCE(SUM(amount),0) total FROM ledger WHERE order_id=? AND type IN ('fee_waiver','fee_reduction','fee_refund','fee_adjustment')").get(`ord_race_${kind}`);
    assert.equal(raceLedger.c, 1); assert.equal(raceLedger.total, 5);
    const managerNotes = s.sqlite.prepare("SELECT COUNT(*) c FROM notifications WHERE user_id=? AND title LIKE '%خصم رسوم%'").get(admin.user.id).c;
    assert.ok(managerNotes >= 3, 'manager notified for each successful support discount');

    // Support cannot bypass via fee exemptions or accounting fee entries, even when granted those capabilities.
    await grant(dev.token, { subjectType: 'role', subjectId: 'support', capability: 'fees.exempt', expiresAt: inDays(30) });
    await grant(dev.token, { subjectType: 'role', subjectId: 'support', capability: 'accounting.adjust', expiresAt: inDays(30) });
    r = await s.req('/api/admin/power/fee-exemptions', { method: 'POST', token: support.token,
      body: { userId: customer.user.id, kind: 'percent', amount: 100, reason: 'محاولة', idempotencyKey: `${kind}-support-exempt` } });
    assert.equal(r.status, 403); assert.equal(r.data.code, 'support_fee_discount_limit');
    r = await s.req('/api/admin/power/accounting/adjustments', { method: 'POST', token: support.token,
      body: { userId: customer.user.id, orderId: `ord_race_${kind}`, type: 'fee_refund', amount: 5, reason: 'محاولة', idempotencyKey: `${kind}-support-acct` } });
    assert.equal(r.status, 403); assert.equal(r.data.code, 'support_fee_discount_limit');
  });
}
