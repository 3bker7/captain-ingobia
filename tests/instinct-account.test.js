'use strict';
// Instinct account inspection, corrected by product law: account sections
// are decided by the SERVER from the effective role (all five granted
// roles stay switchable), the account header shows a masked phone, the
// previous role/account cache empties before the new identity renders,
// and account deletion needs the typed phrase with no active order and
// no stored balance (fare credit, points, or any active fee-exemption
// grant kind).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const domain = require('../src/domain');

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'public', 'app.js'), 'utf8');
const now = '2026-12-31T00:00:00.000Z';

test('domain: server account sections per role and phone masking', () => {
  const customer = domain.accountSectionsForRole('customer');
  assert.ok(customer.includes('profileAddresses') && customer.includes('exportData'));
  assert.ok(!customer.includes('referral') && !customer.includes('points') && !customer.includes('admin'));
  const captain = domain.accountSectionsForRole('captain');
  assert.ok(captain.includes('referral') && captain.includes('points') && captain.includes('exportData'));
  assert.ok(!captain.includes('profileAddresses') && !captain.includes('admin'));
  for (const role of ['support', 'admin', 'developer']) {
    const sections = domain.accountSectionsForRole(role);
    assert.ok(sections.includes('admin') && sections.includes('support'), role);
    // Own-account download/delete stays reachable in staff mode; only
    // customer/captain commerce sections are withheld there.
    assert.ok(sections.includes('exportData'), `${role} keeps own-account export/delete`);
    for (const forbidden of ['coupons', 'referral', 'points', 'profileData']) {
      assert.ok(!sections.includes(forbidden), `${role} must not get ${forbidden}`);
    }
  }
  assert.deepEqual(domain.accountSectionsForRole('castle'), []);
  assert.deepEqual(domain.accountSectionsForRole(null), []);

  assert.equal(domain.maskPhone('01001234567'), '010••••••67');
  assert.equal(domain.maskPhone('٠١٠٠١٢٣٤٥٦٧'), '010••••••67');
  assert.equal(domain.maskPhone('google:abc'), '');
  assert.equal(domain.maskPhone('123'), '');
  assert.ok(!domain.maskPhone('01001234567').includes('12345'));
});

async function exerciseAccount(req, db, label) {
  const customer = await req('/api/auth/register', { method: 'POST', body: {
    role: 'customer', name: 'عميل الحساب', phone: '01012345678', password: 'password123', gender: 'male' } });
  assert.equal(customer.status, 201, JSON.stringify(customer.data));
  assert.equal(customer.data.user.phoneMasked, '010••••••78', label);
  assert.ok(customer.data.user.accountSections.includes('profileAddresses'), label);
  assert.ok(!customer.data.user.accountSections.includes('points'), label);

  const captain = await req('/api/auth/register', { method: 'POST', body: {
    role: 'captain', name: 'كابتن الحساب', phone: '01112345678', password: 'password123', gender: 'male',
    vehicleType: 'taxi', vehiclePlate: 'حساب 1' } });
  assert.equal(captain.status, 201, JSON.stringify(captain.data));
  assert.ok(captain.data.user.accountSections.includes('points'), label);
  assert.ok(!captain.data.user.accountSections.includes('profileAddresses'), label);

  const me = await req('/api/me', { token: customer.data.token });
  assert.equal(me.status, 200, JSON.stringify(me.data));
  assert.deepEqual(me.data.user.accountSections, customer.data.user.accountSections, label);

  const uid = customer.data.user.id;
  const token = customer.data.token;
  // Typed phrase is mandatory and exact.
  let result = await req('/api/me/delete-account', { method: 'POST', token, body: { confirmation: 'احذف' } });
  assert.equal(result.status, 422, `${label} wrong phrase`);

  // Active order blocks deletion.
  db.prepare(`INSERT INTO orders(id,customer_id,type,place_name,pickup_address,dropoff_address,details,purchase_estimate,proposed_fare,status,created_at,updated_at)
    VALUES(?,?,'purchase','مكان','أ','ب','طلب',100,50,'published',?,?)`).run(`${label}-order`, uid, now, now);
  result = await req('/api/me/delete-account', { method: 'POST', token, body: { confirmation: 'حذف حسابي' } });
  assert.equal(result.status, 409, `${label} active order`);
  assert.ok(result.data.blockers.some((b) => b.code === 'active_order'), label);
  db.prepare(`UPDATE orders SET status='cancelled' WHERE id=?`).run(`${label}-order`);

  // Stored fare-credit balance blocks deletion.
  db.prepare('UPDATE users SET fare_credit_balance=25 WHERE id=?').run(uid);
  result = await req('/api/me/delete-account', { method: 'POST', token, body: { confirmation: 'حذف حسابي' } });
  assert.equal(result.status, 409, `${label} fare credit`);
  assert.ok(result.data.blockers.some((b) => b.code === 'positive_balance'), label);
  db.prepare('UPDATE users SET fare_credit_balance=0 WHERE id=?').run(uid);

  // An active percent fee-exemption grant is stored value too (the gap:
  // only orders-kind exemptions used to count).
  db.prepare(`INSERT INTO fee_exemptions(id,user_id,kind,amount,orders_total,orders_remaining,starts_at,expires_at,status,reason,created_at,updated_at)
    VALUES(?,?,'percent',50,0,0,NULL,NULL,'active','منحة اختبار',?,?)`).run(`${label}-grant`, uid, now, now);
  result = await req('/api/me/delete-account', { method: 'POST', token, body: { confirmation: 'حذف حسابي' } });
  assert.equal(result.status, 409, `${label} active percent grant`);
  assert.ok(result.data.blockers.some((b) => b.code === 'positive_balance'), label);
  db.prepare(`UPDATE fee_exemptions SET status='revoked' WHERE id=?`).run(`${label}-grant`);

  // Clean account deletes.
  result = await req('/api/me/delete-account', { method: 'POST', token, body: { confirmation: 'حذف حسابي' } });
  assert.equal(result.status, 200, `${label} clean delete: ${JSON.stringify(result.data)}`);
}

test('Node account sections/masked phone/deletion blockers', async () => {
  const dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-account-')), 'test.sqlite');
  const server = createApp({ dbPath, allowDevAdminBootstrap: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await fetch(`${base}${pathname}`, { method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    const text = await response.text(); let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: response.status, data };
  };
  try {
    const admin = await req('/api/auth/login', { method: 'POST',
      body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } });
    assert.equal(admin.status, 200, JSON.stringify(admin.data));
    assert.ok(admin.data.user.accountSections.includes('admin'));
    assert.ok(admin.data.user.accountSections.includes('exportData'), 'own-account export/delete reachable in admin mode');
    const db = new DatabaseSync(dbPath);
    await exerciseAccount(req, db, 'node');
    db.close();
  } finally { await new Promise((resolve) => server.close(resolve)); }
});

test('Worker account sections/masked phone/deletion blockers', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker', 'schema.sql'), 'utf8'));
  const prepare = (sql) => {
    let params = [];
    const statement = {
      bind(...values) { params = values.map((v) => v === undefined ? null : v); return statement; },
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
  const env = { DB: db, ADMIN_EMAIL: 'admin@account.test', ADMIN_PASSWORD: 'admin-password-123' };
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
    body: { identifier: 'admin@account.test', password: 'admin-password-123' } });
  assert.equal(admin.status, 200, JSON.stringify(admin.data));
  assert.ok(admin.data.user.accountSections.includes('admin'));
  assert.ok(admin.data.user.accountSections.includes('exportData'), 'own-account export/delete reachable in admin mode');
  await exerciseAccount(req, sqlite, 'worker');
  sqlite.close();
});

test('frontend: sections from server, masked header, cache empties before render', () => {
  const profile = app.slice(app.indexOf('function profileView()'), app.indexOf('/* ===== Sessions'));
  assert.match(profile, /hasAccountSection\(key\)/);
  assert.match(profile, /state\.user\.phoneMasked/);
  assert.doesNotMatch(profile, /state\.user\.phone \?/, 'header must not show the full phone');
  assert.match(app, /const hasAccountSection = \(section\) => accountSections\(\)\.includes\(section\);/);
  for (const guard of ["hasAccountSection('profileData')", "hasAccountSection('profileAddresses')",
    "hasAccountSection('referral')", "hasAccountSection('coupons')", "hasAccountSection('exportData')"]) {
    assert.ok(app.includes(guard), guard);
  }
  // Profile cache stores the masked phone + server sections, never phone.
  const subset = app.slice(app.indexOf('function profileCacheSubset'), app.indexOf('function cacheProfile'));
  assert.match(subset, /'phoneMasked','accountSections'/);
  assert.doesNotMatch(subset, /'phone',/);
  assert.match(subset, /subset\.accountSections = \[\];/, 'expired-role sections must not paint');
  // Cache empties in clearRoleScopedCache (called before adopting the new
  // identity and at session end), including rankings and unsaved forms.
  const clear = app.slice(app.indexOf('function clearRoleScopedCache()'),
    app.indexOf("const app = document.getElementById('app');"));
  assert.match(clear, /state\.rankings = null;/);
  assert.match(clear, /unsavedFormValues\.clear\(\);/);
  const adopt = app.slice(app.indexOf('async function adoptAuthResult'),
    app.indexOf('async function clearSessionLocal'));
  assert.ok(adopt.indexOf('clearRoleScopedCache()') < adopt.indexOf('state.user = result.user'),
    'cache clears before the new user is adopted/rendered');
  const clearSession = app.slice(app.indexOf('async function clearSessionLocal'),
    app.indexOf('const AUTH_RESPONSE_PATH'));
  assert.match(clearSession, /clearRoleScopedCache\(\);/);
  // Typed phrase checked before the confirm dialog.
  const handler = app.slice(app.indexOf("form.id === 'delete-account-form'"));
  assert.ok(handler.indexOf("!== 'حذف حسابي'") < handler.indexOf('confirm('),
    'phrase validation precedes confirm');
  assert.ok(handler.indexOf('confirm(') < handler.indexOf("api('/api/me/delete-account'"));
});
