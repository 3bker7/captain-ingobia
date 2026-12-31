'use strict';

/*
 * Onboarding audit (2026-12-31): no explanation before the primary
 * action, permission refusal keeps the journey moving, closing mid-
 * create resumes the same step, an unverified captain cannot receive
 * work, and first-use measurement is aggregate-only from existing
 * rows (no app-open tracking, no personal data in the result).
 * Mini-DOM + local API only — not a phone proof.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const { launchApp } = require('./helpers/e2e-harness');

const root = path.join(__dirname, '..');
let seq = 88000000;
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
  let req; let sqlite; let adminLogin; let base = null;
  if (kind === 'node') {
    const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(async () => { await new Promise((r) => server.close(r)); });
    base = `http://127.0.0.1:${server.address().port}`;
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
    const env = { DB: db, ADMIN_EMAIL: 'admin@onboarding.test', ADMIN_PASSWORD: 'admin-password-123' };
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, { method,
        headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined }), env);
      return { status: response.status, data: await response.json().catch(() => ({})) };
    };
    adminLogin = { identifier: 'admin@onboarding.test', password: 'admin-password-123' };
  }
  const admin = (await req('/api/auth/login', { method: 'POST', body: adminLogin })).data;
  assert.ok(admin.token, `${kind} admin login`);
  return { req, sqlite, admin, base };
}

function seedCohorts(sqlite, supportCustomerId) {
  const created = Date.now() - 45 * 86400000;
  const insertUser = sqlite.prepare(`INSERT INTO users
    (id,role,name,phone,password_hash,status,verification_status,gender,referral_code,created_at)
    VALUES(?,?,?,?,?,'active',?,'male',?,?)`);
  const insertOrder = sqlite.prepare(`INSERT INTO orders
    (id,customer_id,captain_id,type,place_name,pickup_address,dropoff_address,details,
     purchase_estimate,proposed_fare,status,created_at,updated_at)
    VALUES(?,?,NULL,'purchase','محل','أ','ب','حاجة',100,50,'published',?,?)`);
  // The support viewer is one of the six customers (base role), so the
  // cohort stays exactly six; only its creation time moves back.
  sqlite.prepare('UPDATE users SET created_at=? WHERE id=?').run(iso(created), supportCustomerId);
  const customerIds = [supportCustomerId];
  for (let i = 1; i < 6; i += 1) {
    const id = `ob-customer-${i}`;
    customerIds.push(id);
    insertUser.run(id, 'customer', `عميل ${i}`, phone(), 'x', 'not_required', `OBC${i}`, iso(created));
  }
  [60, 120, 180].forEach((minutes, i) => {
    const at = iso(created + minutes * 60000);
    insertOrder.run(`ob-order-${i}`, customerIds[i], at, at);
  });
  const captainIds = [];
  for (let i = 0; i < 6; i += 1) {
    const id = `ob-captain-${i}`;
    captainIds.push(id);
    insertUser.run(id, 'captain', `كابتن ${i}`, phone(), 'x',
      i < 3 ? 'verified' : 'pending', `OBK${i}`, iso(created));
  }
  const insertOffer = sqlite.prepare(`INSERT INTO offers
    (id,order_id,captain_id,kind,fare,status,idempotency_key,created_at,updated_at)
    VALUES(?, 'ob-order-0', ?, 'accept', 50, ?, ?, ?, ?)`);
  [30, 60, 90].forEach((minutes, i) => {
    const at = iso(created + minutes * 60000);
    const acceptedAt = iso(created + (120 + i * 120) * 60000);
    insertOffer.run(`ob-offer-${i}`, captainIds[i], i < 2 ? 'accepted' : 'pending',
      `ob-offer-key-${i}`, at, i < 2 ? acceptedAt : at);
  });
}

async function metricsScenario(kind, t) {
  const { req, sqlite, admin } = await setup(kind, t);
  const supportPhone = phone();
  const registered = await req('/api/auth/register', { method: 'POST',
    body: { role: 'customer', name: 'دعم قياس', phone: supportPhone, password: 'password123', gender: 'male' } });
  assert.equal(registered.status, 201, JSON.stringify(registered.data));
  sqlite.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role='support' WHERE id=?")
    .run(JSON.stringify(['support']), registered.data.user.id);
  seedCohorts(sqlite, registered.data.user.id);
  const support = (await req('/api/auth/login', { method: 'POST',
    body: { identifier: supportPhone, password: 'password123' } })).data;
  assert.equal(support.user.role, 'support');

  const own = await req('/api/admin/power/team-metrics?days=30', { token: support.token });
  assert.equal(own.status, 200, JSON.stringify(own.data));
  assert.equal(own.data.metrics.onboarding, null, 'support own-scope gets no cohort metrics');

  const team = await req('/api/admin/power/team-metrics?days=30', { token: admin.token });
  assert.equal(team.status, 200, JSON.stringify(team.data));
  const ob = team.data.metrics.onboarding;
  assert.ok(ob, 'admin sees onboarding metrics');
  assert.equal(ob.definition, 'mature_account_cohort_equal_follow_up_to_first_recorded_action');
  assert.equal(ob.followUpDays, 30);
  assert.equal(ob.causalClaim, false);
  assert.equal(ob.truncated, false);
  assert.deepEqual(ob.customer,
    { suppressed: false, accounts: 6, completed: 3, completionRate: 50, decisionReady: false, medianSeconds: 7200 });
  assert.deepEqual(ob.captainFirstOffer,
    { suppressed: false, accounts: 6, completed: 3, completionRate: 50, decisionReady: false, medianSeconds: 3600 });
  assert.deepEqual(ob.captainFirstAccepted,
    { suppressed: false, accounts: 6, completed: 2, completionRate: 33.3, decisionReady: false, medianSeconds: 14400 });
  assert.deepEqual(ob.captainVerified,
    { suppressed: false, accounts: 6, completed: 3, completionRate: 50, decisionReady: false, medianSeconds: null });
  const serialized = JSON.stringify(ob);
  assert.doesNotMatch(serialized, /ob-customer|ob-captain|010\d{8}|عميل \d|كابتن \d/,
    'aggregate result carries no IDs, phones or names');

  // Small cohort suppression: a 7-day window has no seeded accounts.
  const small = await req('/api/admin/power/team-metrics?days=7', { token: admin.token });
  assert.equal(small.data.metrics.onboarding.customer.suppressed, true);
  assert.equal(small.data.metrics.onboarding.customer.accounts, null);

  // Unverified captain receives nothing: no open list, no direct read,
  // no offer — server-side, not just hidden UI.
  const customer = await req('/api/auth/register', { method: 'POST',
    body: { role: 'customer', name: 'عميل طلب', phone: phone(), password: 'password123', gender: 'female' } });
  assert.equal(customer.status, 201, JSON.stringify(customer.data));
  const order = await req('/api/orders', { method: 'POST', token: customer.data.token,
    body: { type: 'purchase', placeName: 'محل', pickupAddress: 'شارع أ', dropoffAddress: 'شارع ب',
      details: 'حاجة', purchaseEstimate: 100, proposedFare: 50,
      idempotencyKey: `ob-order-${kind}-123456` } });
  assert.equal(order.status, 201, JSON.stringify(order.data));
  const captain = await req('/api/auth/register', { method: 'POST',
    body: { role: 'captain', name: 'كابتن جديد', phone: phone(), password: 'password123', gender: 'male' } });
  assert.equal(captain.status, 201, JSON.stringify(captain.data));
  assert.notEqual(captain.data.user.verificationStatus, 'verified');
  const open = await req('/api/orders/open', { token: captain.data.token });
  assert.equal(open.status, 403, JSON.stringify(open.data));
  const direct = await req(`/api/orders/${order.data.order.id}`, { token: captain.data.token });
  assert.equal(direct.status, 403, JSON.stringify(direct.data));
  const offer = await req(`/api/orders/${order.data.order.id}/offers`, { method: 'POST',
    token: captain.data.token,
    body: { kind: 'accept', idempotencyKey: `ob-offer-${kind}-123456` } });
  assert.equal(offer.status, 403, JSON.stringify(offer.data));
}

test('onboarding metrics + unverified captain gate (Node)', async (t) => {
  await metricsScenario('node', t);
});

test('onboarding metrics + unverified captain gate (Worker)', async (t) => {
  await metricsScenario('worker', t);
});

test('guest: services before explanation, permission refusal continues, close resumes same step', async (t) => {
  const { base } = await setup('node', t);
  const storage = new Map();
  const denied = { getCurrentPosition: (ok, fail) => fail({ code: 1, message: 'denied' }) };
  const ui = launchApp({ base, width: 320, storage, onboardingSeen: false, geolocation: denied });
  await ui.settle(400);
  const html = ui.document.body.innerHTML;
  assert.ok(html.indexOf('hero-actions') >= 0, 'service actions render');
  assert.ok(html.indexOf('onboarding-card') > html.indexOf('hero-actions'),
    'explanation card is below the service actions, never a screen before the first order');

  await ui.click('[data-action="start-purchase"]');
  await ui.settle(150);
  ui.setValue('#order-details', 'علبة لبن');
  await ui.click('[data-action="create-next"]');
  await ui.settle(150);
  assert.match(ui.text(), /2 من 3/);
  ui.setValue('#place-name', 'سوبر ماركت النور');
  ui.setValue('#pickup-address', 'شارع المحطة');
  ui.setValue('#dropoff-address', 'شارع البحر');

  // Permission refusal changes the method, not the journey.
  await ui.click('[data-action="geo-pickup"]');
  await ui.settle(200);
  assert.match(ui.text(), /اكتب عنوانك بنفسك وهنكمل/);
  assert.equal(ui.document.querySelector('#pickup-address').value, 'شارع المحطة');
  assert.equal(ui.document.querySelector('#place-name').value, 'سوبر ماركت النور');
  assert.match(ui.text(), /2 من 3/, 'still on the same step after refusal');

  // Close and reopen on the same device storage: same step, same draft,
  // no return to the home/explanation screen.
  const resumed = launchApp({ base, width: 320, storage, onboardingSeen: false, geolocation: denied });
  await resumed.settle(400);
  assert.match(resumed.text(), /2 من 3/, 'resumes the interrupted step');
  assert.equal(resumed.document.querySelector('#place-name').value, 'سوبر ماركت النور');
  assert.equal(resumed.document.querySelector('#pickup-address').value, 'شارع المحطة');
  assert.equal(resumed.document.querySelector('#dropoff-address').value, 'شارع البحر');
  assert.equal(resumed.document.querySelector('.onboarding-card'), null);

  // Deliberate navigation home ends auto-resume; the draft itself stays.
  await resumed.clickView('home');
  await resumed.settle(200);
  const home = launchApp({ base, width: 320, storage, onboardingSeen: false, geolocation: denied });
  await home.settle(400);
  assert.ok(home.document.querySelector('.hero-actions'), 'deliberate leave reopens on home');
  assert.equal(home.document.querySelector('#place-name'), null);
});

test('notification permission is asked only from the explicit enable action', () => {
  const native = fs.readFileSync(path.join(root, 'public/native-notifications.js'), 'utf8');
  const enableAt = native.indexOf('async function enable()');
  assert.ok(enableAt > 0);
  assert.ok(native.indexOf('requestPermissions()') > enableAt,
    'no permission request outside enable()');
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  assert.doesNotMatch(app, /Notification\.requestPermission/);
});
