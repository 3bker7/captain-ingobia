'use strict';
// Account/roles audit 2026-12-31: one granted account switches among all
// five roles server-side, the choice survives logout/login, captain
// earnings/trips never mix with the same account's customer trips (and
// staff modes carry no earnings summary), and downloading/deleting one's
// own account stays reachable in a staff mode. Behavioural Node+Worker;
// source checks only for the destination-labelled switcher and landing.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');

const root = path.join(__dirname, '..');
const ALL = ['customer', 'captain', 'admin', 'support', 'developer'];
const now = new Date().toISOString();
const tomorrow = new Date(Date.now() + 24 * 3600 * 1000).toISOString();

async function exercise(req, db, label) {
  const phone = label === 'node' ? '01066660001' : '01066660002';
  const owner = await req('/api/auth/register', { method: 'POST', body: {
    role: 'customer', name: 'صاحب الأدوار الخمسة', phone, password: 'password123', gender: 'male' } });
  assert.equal(owner.status, 201, JSON.stringify(owner.data));
  const uid = owner.data.user.id;
  let token = owner.data.token;
  const other = await req('/api/auth/register', { method: 'POST', body: {
    role: 'customer', name: 'عميل آخر', phone: label === 'node' ? '01066660011' : '01066660012',
    password: 'password123', gender: 'female' } });
  assert.equal(other.status, 201, JSON.stringify(other.data));

  db.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role='customer', verification_status='verified' WHERE id=?")
    .run(JSON.stringify(ALL), uid);
  const insertOrder = db.prepare(`INSERT INTO orders(id,customer_id,captain_id,type,place_name,pickup_address,dropoff_address,details,purchase_estimate,proposed_fare,final_fare,platform_fee,standard_platform_fee,status,completed_at,created_at,updated_at)
    VALUES(?,?,?,?, 'مكان','أ','ب','طلب',100,50,?,?,? ,?,?,?,?)`);
  // Own customer trip (completed), own captain trip (completed), and an
  // open order carrying only a pending offer from this account.
  insertOrder.run(`${label}-cust-order`, uid, other.data.user.id, 'purchase', 50, 10, 10, 'completed', now, now, now);
  insertOrder.run(`${label}-cap-order`, other.data.user.id, uid, 'purchase', 80, 10, 10, 'completed', now, now, now);
  insertOrder.run(`${label}-offer-order`, other.data.user.id, null, 'purchase', null, null, null, 'offers_available', null, now, now);
  db.prepare(`INSERT INTO offers(id,order_id,captain_id,kind,fare,status,idempotency_key,expires_at,created_at,updated_at)
    VALUES(?,?,?,'accept',50,'pending',?,?,?,?)`)
    .run(`${label}-offer`, `${label}-offer-order`, uid, `${label}-offer-key`, tomorrow, now, now);

  const switchTo = async (role) => {
    const r = await req('/api/me/active-role', { method: 'POST', token, body: { role } });
    assert.equal(r.status, 200, `${label} switch ${role}: ${JSON.stringify(r.data)}`);
    token = r.data.token;
    assert.equal(r.data.user.role, role, label);
    assert.deepEqual(r.data.user.grantedRoles, ALL, `${label} all five stay granted in ${role}`);
    return r.data;
  };
  const mineIds = async () => {
    const r = await req('/api/orders/mine?limit=30', { token });
    assert.equal(r.status, 200, `${label} mine: ${JSON.stringify(r.data).slice(0, 200)}`);
    return { ids: r.data.orders.map((o) => o.id), summary: r.data.summary };
  };

  // Customer hat: only own customer trips, no points, no earnings summary.
  let mine = await mineIds();
  assert.deepEqual(mine.ids, [`${label}-cust-order`], `${label} customer trips only`);
  assert.equal(mine.summary, null, `${label} no captain earnings in customer mode`);
  assert.equal((await req('/api/me', { token })).data.points, null, label);

  // Captain hat: only captain/offered trips + earnings summary + points.
  const captain = await switchTo('captain');
  assert.ok(captain.points && captain.points.freeRemaining === 3, `${label} captain points`);
  assert.ok(captain.user.accountSections.includes('points'), label);
  mine = await mineIds();
  assert.deepEqual(new Set(mine.ids), new Set([`${label}-cap-order`, `${label}-offer-order`]),
    `${label} captain trips only, customer trip hidden`);
  assert.equal(mine.summary.completedOrders, 1, label);
  assert.equal(mine.summary.netEarnings, 70, `${label} 80 fare - 10 fee`);

  // Staff hats: own orders under either hat (active-first after switch),
  // but no earnings summary, no points/coupons/referral sections, and
  // own-account export/delete stays reachable.
  for (const role of ['support', 'developer']) {
    const staff = await switchTo(role);
    assert.equal(staff.points, null, `${label} no points in ${role}`);
    for (const section of ['points', 'coupons', 'referral']) {
      assert.ok(!staff.user.accountSections.includes(section), `${label} ${role} no ${section}`);
    }
    assert.ok(staff.user.accountSections.includes('exportData'), `${label} ${role} keeps export/delete`);
    mine = await mineIds();
    assert.deepEqual(new Set(mine.ids),
      new Set([`${label}-cust-order`, `${label}-cap-order`, `${label}-offer-order`]),
      `${label} ${role} sees own orders only`);
    assert.equal(mine.summary, null, `${label} no earnings summary in ${role}`);
  }
  const admin = await switchTo('admin');
  assert.ok(admin.user.accountSections.includes('exportData'), `${label} admin keeps export/delete`);
  assert.equal((await mineIds()).summary, null, `${label} no earnings summary in admin`);

  // Persistence: last chosen role survives logout + fresh login.
  await switchTo('developer');
  assert.equal((await req('/api/auth/logout', { method: 'POST', token, body: {} })).status, 200, label);
  assert.equal((await req('/api/me', { token })).status, 401, `${label} logged-out token dead`);
  const relogin = await req('/api/auth/login', { method: 'POST', body: { identifier: phone, password: 'password123' } });
  assert.equal(relogin.status, 200, JSON.stringify(relogin.data));
  token = relogin.data.token;
  assert.equal(relogin.data.user.role, 'developer', `${label} role choice persisted across login`);
  assert.deepEqual(relogin.data.user.grantedRoles, ALL, label);

  // Export + delete from a staff mode (previously 403 / no UI path).
  await switchTo('support');
  const exported = await req('/api/me/export', { token });
  assert.equal(exported.status, 200, `${label} export in support mode`);
  const deleted = await req('/api/me/delete-account', { method: 'POST', token, body: { confirmation: 'حذف حسابي' } });
  assert.equal(deleted.status, 200, `${label} delete in support mode: ${JSON.stringify(deleted.data)}`);
  assert.equal(db.prepare('SELECT status FROM offers WHERE id=?').get(`${label}-offer`).status, 'rejected', label);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM sessions WHERE user_id=?').get(uid).c, 0, label);
  assert.equal((await req('/api/me', { token })).status, 401, `${label} deleted token dead`);
}

test('Node account roles audit: five-role switch, persistence, wallet separation, staff delete', async (t) => {
  const dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-roles-audit-')), 'test.sqlite');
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
  const db = new DatabaseSync(dbPath);
  await exercise(req, db, 'node');
  db.close();
});

test('Worker account roles audit parity', async () => {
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
  const env = { DB: db, ADMIN_EMAIL: 'admin@roles-audit.test', ADMIN_PASSWORD: 'admin-password-123' };
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method, headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
        ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }), env);
    const text = await response.text(); let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: response.status, data };
  };
  await exercise(req, sqlite, 'worker');
  sqlite.close();
});

test('frontend: destination-labelled switcher within two taps, role-home landing', () => {
  const app = fs.readFileSync(path.join(root, 'public', 'app.js'), 'utf8');
  // Button names the destination, current role is marked, not a setting.
  assert.ok(app.includes('انتقل إلى ${ROLE_LABELS[role]'), 'destination label');
  assert.ok(app.includes('الوضع الحالي: ${ROLE_LABELS[role]'), 'current label');
  assert.ok(!app.includes('بدّل لهذا الوضع'), 'vague label gone');
  // Two taps from anywhere: bottom-nav «حسابي» (always rendered) then the
  // switcher at the top of the profile screen.
  assert.ok(app.includes("['profile', 'حسابي', 'user']"), 'account in bottom nav');
  const profile = app.slice(app.indexOf('function profileView()'), app.indexOf('/* ===== Sessions'));
  assert.ok(profile.indexOf('roleSwitcherCard()') < profile.indexOf('${groups}'), 'switcher above account groups');
  // Landing: privileged -> admin workspace (support section inside),
  // everyone else -> own home; incomplete captain no longer dumped on
  // the bare profile screen.
  const handler = app.slice(app.indexOf("if (action === 'switch-role')"), app.indexOf("if (action === 'logout')"));
  assert.ok(handler.includes("PRIVILEGED_ROLES.includes(state.user.role)) setView('admin')"), 'staff landing');
  assert.ok(!handler.includes("captainProfileIncomplete()) setView('profile')"), 'captain lands home');
  // Privacy/delete card is not role-gated in the client either.
  const card = app.slice(app.indexOf('function privacyControlsCard()'), app.indexOf('function roleSwitcherCard()'));
  assert.ok(!card.includes("['customer','captain'].includes(state.user?.role)"), 'delete card all roles');
  assert.ok(app.includes('const canDeleteHere = Boolean(state.user);'), 'deletion page signed-in staff');
});
