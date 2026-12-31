'use strict';
// Account/role audit 2026-12-31: the base role is always switchable back
// to (legacy grant lists may omit it), role changes by another account
// are audited AND notified, deletion is blocked by future/nonzero money
// and rejects pending captain offers instead of stranding them, logout
// revokes the presented session, and the deletion screen says what is
// lost. Behavioural on Node and Worker; no source-regex for server rules.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');

const root = path.join(__dirname, '..');
const now = new Date().toISOString();
const tomorrow = new Date(Date.now() + 24 * 3600 * 1000).toISOString();

async function exercise(req, db, label, adminToken) {
  const user = await req('/api/auth/register', { method: 'POST', body: {
    role: 'customer', name: 'حساب الأدوار', phone: label === 'node' ? '01077770001' : '01077770002',
    password: 'password123', gender: 'male' } });
  assert.equal(user.status, 201, JSON.stringify(user.data));
  const uid = user.data.user.id;
  let token = user.data.token;
  assert.equal(user.data.user.phoneMasked, label === 'node' ? '010••••••01' : '010••••••02', label);
  assert.ok(!user.data.user.phoneMasked.includes('7777'), `${label} masked header hides middle digits`);

  // Legacy multi-role grant by ANOTHER account: audited with reason and
  // the account owner is notified (no silent mode change).
  const grant = await req(`/api/admin/users/${uid}/multi-role`, { method: 'POST', token: adminToken,
    body: { roles: ['customer', 'captain'], reason: 'اختبار تبديل الأدوار' } });
  assert.equal(grant.status, 200, `${label} grant: ${JSON.stringify(grant.data)}`);
  const notice = db.prepare("SELECT title,body FROM notifications WHERE user_id=? AND title='تحديث على حسابك'").get(uid);
  assert.ok(notice, `${label} owner notified of role change`);
  const grantAudit = db.prepare("SELECT metadata FROM audit_log WHERE entity_id=? AND action='multi_role_granted' ORDER BY created_at DESC").get(uid);
  assert.ok(grantAudit && JSON.parse(grantAudit.metadata).reason === 'اختبار تبديل الأدوار', `${label} grant audited with reason`);

  // Legacy grant list containing ONLY the additional role must not strand
  // the account: server DTO includes the base role and switching back works.
  db.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role='customer' WHERE id=?")
    .run(JSON.stringify(['captain']), uid);
  const me = await req('/api/me', { token });
  assert.equal(me.status, 200, JSON.stringify(me.data));
  assert.deepEqual(me.data.user.grantedRoles, ['customer', 'captain'], `${label} base role normalized`);
  assert.equal(me.data.user.multiRoleEnabled, true, label);
  let switched = await req('/api/me/active-role', { method: 'POST', token, body: { role: 'captain' } });
  assert.equal(switched.status, 200, `${label} to captain: ${JSON.stringify(switched.data)}`);
  token = switched.data.token;
  assert.equal(switched.data.user.role, 'captain', label);
  assert.ok(switched.data.user.accountSections.includes('points'), `${label} captain sections from server`);
  switched = await req('/api/me/active-role', { method: 'POST', token, body: { role: 'customer' } });
  assert.equal(switched.status, 200, `${label} back to base: ${JSON.stringify(switched.data)}`);
  token = switched.data.token;
  assert.equal(switched.data.user.role, 'customer', label);
  const denied = await req('/api/me/active-role', { method: 'POST', token, body: { role: 'developer' } });
  assert.equal(denied.status, 403, `${label} ungranted role still denied by server`);
  assert.equal(denied.data.code, 'role_switch_not_granted', label);

  // Future fee-exemption grant is stored value: deletion must not eat it.
  db.prepare(`INSERT INTO fee_exemptions(id,user_id,kind,amount,orders_total,orders_remaining,starts_at,expires_at,status,reason,created_at,updated_at)
    VALUES(?,?,'percent',50,0,0,?,NULL,'active','إعفاء قادم',?,?)`).run(`${label}-future-grant`, uid, tomorrow, now, now);
  let result = await req('/api/me/delete-account', { method: 'POST', token, body: { confirmation: 'حذف حسابي' } });
  assert.equal(result.status, 409, `${label} future exemption blocks deletion`);
  assert.ok(result.data.blockers.some((b) => b.code === 'positive_balance'), label);
  db.prepare(`UPDATE fee_exemptions SET status='revoked' WHERE id=?`).run(`${label}-future-grant`);

  // A negative (owed/corrupt) balance is money too, not a free pass.
  db.prepare('UPDATE users SET fare_credit_balance=-5 WHERE id=?').run(uid);
  result = await req('/api/me/delete-account', { method: 'POST', token, body: { confirmation: 'حذف حسابي' } });
  assert.equal(result.status, 409, `${label} negative balance blocks deletion`);
  db.prepare('UPDATE users SET fare_credit_balance=0 WHERE id=?').run(uid);

  // Pending captain offer: deletion rejects it and the customer's order
  // returns to published instead of looking covered by a deleted captain.
  const customer = await req('/api/auth/register', { method: 'POST', body: {
    role: 'customer', name: 'عميل العرض', phone: label === 'node' ? '01077770011' : '01077770012',
    password: 'password123', gender: 'female' } });
  assert.equal(customer.status, 201, JSON.stringify(customer.data));
  db.prepare(`INSERT INTO orders(id,customer_id,type,place_name,pickup_address,dropoff_address,details,purchase_estimate,proposed_fare,status,created_at,updated_at)
    VALUES(?,?,'purchase','مكان','أ','ب','طلب',100,50,'offers_available',?,?)`)
    .run(`${label}-offer-order`, customer.data.user.id, now, now);
  db.prepare(`INSERT INTO offers(id,order_id,captain_id,kind,fare,status,idempotency_key,expires_at,created_at,updated_at)
    VALUES(?,?,?,'accept',50,'pending',?,?,?,?)`)
    .run(`${label}-offer`, `${label}-offer-order`, uid, `${label}-offer-key`, tomorrow, now, now);
  result = await req('/api/me/delete-account', { method: 'POST', token, body: { confirmation: 'حذف حسابي' } });
  assert.equal(result.status, 200, `${label} delete with pending offer: ${JSON.stringify(result.data)}`);
  assert.equal(db.prepare('SELECT status FROM offers WHERE id=?').get(`${label}-offer`).status, 'rejected', label);
  assert.equal(db.prepare('SELECT status FROM orders WHERE id=?').get(`${label}-offer-order`).status, 'published', label);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM sessions WHERE user_id=?').get(uid).c, 0, `${label} sessions deleted`);
  const deleteAudit = db.prepare("SELECT metadata FROM audit_log WHERE entity_id=? AND action='account_deleted_anonymized'").get(uid);
  assert.equal(JSON.parse(deleteAudit.metadata).pendingOffersRejected, 1, label);
  assert.equal((await req('/api/me', { token })).status, 401, `${label} deleted token dead`);

  // Logout revokes the presented session server-side, with audit.
  const out = await req('/api/auth/logout', { method: 'POST', token: customer.data.token, body: {} });
  assert.equal(out.status, 200, `${label} logout`);
  assert.equal((await req('/api/me', { token: customer.data.token })).status, 401, `${label} logged-out token dead`);
  assert.ok(db.prepare("SELECT id FROM audit_log WHERE actor_id=? AND action='logout'").get(customer.data.user.id), `${label} logout audited`);
}

test('Node account roles: base switch-back, notified grant, deletion money/offers, logout', async (t) => {
  const dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-roles-')), 'test.sqlite');
  const server = createApp({ dbPath, allowDevAdminBootstrap: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await fetch(`${base}${pathname}`, { method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    const text = await response.text(); let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: response.status, data };
  };
  const admin = await req('/api/auth/login', { method: 'POST',
    body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } });
  assert.equal(admin.status, 200, JSON.stringify(admin.data));
  const db = new DatabaseSync(dbPath);
  await exercise(req, db, 'node', admin.data.token);
  db.close();
});

test('Worker account roles parity', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker', 'schema.sql'), 'utf8'));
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
  const db = { prepare, async batch(statements) {
    sqlite.exec('BEGIN IMMEDIATE');
    try { const out = statements.map((s) => s._runSync()); sqlite.exec('COMMIT'); return out; }
    catch (error) { sqlite.exec('ROLLBACK'); throw error; }
  } };
  const worker = await import('../worker/src/index.js');
  const env = { DB: db, ADMIN_EMAIL: 'admin@roles.test', ADMIN_PASSWORD: 'admin-password-123' };
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method, headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
        ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }), env);
    const text = await response.text(); let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: response.status, data };
  };
  const admin = await req('/api/auth/login', { method: 'POST',
    body: { identifier: 'admin@roles.test', password: 'admin-password-123' } });
  assert.equal(admin.status, 200, JSON.stringify(admin.data));
  await exercise(req, sqlite, 'worker', admin.data.token);
  sqlite.close();
});

test('frontend deletion screen says what is lost and what blocks', () => {
  const app = fs.readFileSync(path.join(root, 'public', 'app.js'), 'utf8');
  const card = app.slice(app.indexOf('function privacyControlsCard()'), app.indexOf('function roleSwitcherCard()'));
  for (const phrase of ['ده اللي هيضيع ومش هيرجع', 'أوضاع حسابك كلها', 'عروضك المعلقة ككابتن هتتلغي',
    'مكافأة دعوة لسه ما اتحسبتش مش هتتصرف', 'إعفاءات رسوم متبقية أو تبدأ بعدين',
    'الرصيد مش هيضيع صامتًا']) {
    assert.ok(card.includes(phrase), phrase);
  }
});
