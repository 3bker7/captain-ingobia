'use strict';
// Regression for the five confirmed findings in
// docs/security-audit-2026-12-31/instinct-checklist.md, Node + Worker:
// 1) dashboard redaction by each section's own capability, never
//    accounting.view alone; 2) order-response whitelist before acceptance
//    and for the losing captain; 3) direct order read passes the same
//    captain eligibility gates as the open list; 4) real invoice image
//    content validation (HTML/SVG/polyglot rejected); 5) login rate-limit
//    identity normalized across spellings.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp, normalizeLoginIdentity } = require('../src/server');
const root = path.join(__dirname, '..');
const REAL_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';
const b64 = (text) => Buffer.from(text).toString('base64');
let seq = 77000000;
const phone = () => `011${String(seq++).slice(-8)}`;

async function scenario(req, sqlite, label) {
  const register = async (role, extra = {}) => {
    const result = await req('/api/auth/register', { method: 'POST', body: {
      role, name: extra.name || (role === 'customer' ? 'عميل سري الاسم' : 'كابتن اختبار'),
      phone: extra.phone || phone(), email: extra.email || `${label}-${seq}@example.test`,
      password: 'password123', gender: extra.gender || 'male',
      vehicleType: extra.vehicleType, vehiclePlate: extra.vehiclePlate,
    } });
    assert.equal(result.status, 201, `${label} register ${role}: ${JSON.stringify(result.data)}`);
    return result.data;
  };
  const verify = (account, vehicle = 'taxi', plate = 'ABC-123') => {
    sqlite.prepare("UPDATE users SET verification_status='verified', vehicle_type=?, vehicle_plate=? WHERE id=?")
      .run(vehicle, plate, account.user.id);
  };

  const customer = await register('customer', { name: 'عميل سري الاسم', gender: 'female' });
  const winner = await register('captain', { name: 'كابتن فائز', vehicleType: 'taxi', vehiclePlate: 'WIN-111' });
  const loser = await register('captain', { name: 'كابتن خاسر', vehicleType: 'taxi', vehiclePlate: 'LOS-222' });
  verify(winner, 'taxi', 'WIN-111'); verify(loser, 'taxi', 'LOS-222');

  const orderResult = await req('/api/orders', { method: 'POST', token: customer.token, body: {
    type: 'purchase', placeName: 'محل سري', pickupAddress: 'شارع سري ١٢ الزقازيق',
    dropoffAddress: 'بيت سري ٣٤ الزقازيق', details: 'تفاصيل سرية للطلب', quantity: '2',
    purchaseEstimate: 200, proposedFare: 60, recipientName: 'مستلم سري', recipientPhone: '01099998888',
    idempotencyKey: `instinct-checklist-${label}-order`,
  } });
  assert.equal(orderResult.status, 201, `${label} order: ${JSON.stringify(orderResult.data)}`);
  const order = orderResult.data.order;

  // --- 2) Whitelist before acceptance: open list + direct read ---
  const open = await req('/api/orders/open', { token: loser.token });
  const openView = open.data.orders.find((o) => o.id === order.id);
  assert.ok(openView, `${label}: eligible captain sees the open order`);
  for (const view of [openView, (await req(`/api/orders/${order.id}`, { token: loser.token })).data.order]) {
    assert.equal(view.details, null, `${label}: details hidden pre-acceptance`);
    assert.equal(view.invoiceData, null);
    assert.equal(view.customer.name, null, `${label}: customer name hidden`);
    assert.equal(view.customer.id, null);
    assert.equal(view.customer.phone, undefined);
    assert.equal(view.recipientName, null);
    assert.equal(view.recipientPhone, null);
    assert.equal(view.locationExact, false);
    assert.doesNotMatch(JSON.stringify(view), /تفاصيل سرية|عميل سري|مستلم سري|01099998888|شارع سري ١٢/);
    // Decision fields stay: type, areas, fare, purchase limit, trust.
    assert.equal(view.type, 'purchase');
    assert.equal(view.proposedFare, 60);
    assert.equal(view.purchaseLimit, 200);
    assert.ok(view.pickupArea && view.dropoffArea);
    assert.ok(view.customer.trust, `${label}: trust summary stays`);
  }
  // Owner keeps everything.
  const ownerView = (await req(`/api/orders/${order.id}`, { token: customer.token })).data.order;
  assert.equal(ownerView.details, 'تفاصيل سرية للطلب');
  assert.equal(ownerView.customer.name, 'عميل سري الاسم');

  // --- 3) Direct-read eligibility gates ---
  const unverified = await register('captain', { vehicleType: 'taxi', vehiclePlate: 'UNV-333' });
  assert.equal((await req(`/api/orders/${order.id}`, { token: unverified.token })).status, 403,
    `${label}: unverified captain direct read denied`);
  const suspended = await register('captain', { vehicleType: 'taxi', vehiclePlate: 'SUS-444' });
  verify(suspended);
  sqlite.prepare('UPDATE users SET order_suspended_until=? WHERE id=?')
    .run(new Date(Date.now() + 86400000).toISOString(), suspended.user.id);
  assert.equal((await req(`/api/orders/${order.id}`, { token: suspended.token })).status, 403,
    `${label}: order-suspended captain direct read denied`);
  // Gender preference mismatch.
  const femaleOnly = await req('/api/orders', { method: 'POST', token: customer.token, body: {
    type: 'purchase', placeName: 'محل', pickupAddress: 'أ الزقازيق', dropoffAddress: 'ب الزقازيق',
    details: 'غرض', purchaseEstimate: 100, proposedFare: 50, preferredCaptainGender: 'female',
    idempotencyKey: `instinct-checklist-${label}-female`,
  } });
  assert.equal(femaleOnly.status, 201, JSON.stringify(femaleOnly.data));
  assert.equal((await req(`/api/orders/${femaleOnly.data.order.id}`, { token: loser.token })).status, 403,
    `${label}: gender-preference mismatch direct read denied`);
  // Motorcycle actual-passenger safety: female passenger, male captain.
  const moto = await req('/api/orders', { method: 'POST', token: customer.token, body: {
    type: 'ride', vehicleType: 'motorcycle', passengerCount: 1, passengerGender: 'female',
    passengerRelationship: 'self', proposedFare: 50,
    pickupAddress: 'شارع التحرير الزقازيق', dropoffAddress: 'ميدان القومية الزقازيق',
    idempotencyKey: `instinct-checklist-${label}-moto`,
  } });
  assert.equal(moto.status, 201, JSON.stringify(moto.data));
  const maleMoto = await register('captain', { vehicleType: 'motorcycle', vehiclePlate: 'MOT-555' });
  verify(maleMoto, 'motorcycle', 'MOT-555');
  assert.equal((await req(`/api/orders/${moto.data.order.id}`, { token: maleMoto.token })).status, 403,
    `${label}: motorcycle passenger mismatch direct read denied`);
  // Ride vehicle mismatch + missing plate.
  const taxiRide = await req('/api/orders', { method: 'POST', token: customer.token, body: {
    type: 'ride', vehicleType: 'taxi', passengerCount: 2, proposedFare: 60,
    pickupAddress: 'شارع التحرير الزقازيق', dropoffAddress: 'ميدان القومية الزقازيق',
    idempotencyKey: `instinct-checklist-${label}-taxi`,
  } });
  assert.equal(taxiRide.status, 201, JSON.stringify(taxiRide.data));
  assert.equal((await req(`/api/orders/${taxiRide.data.order.id}`, { token: maleMoto.token })).status, 403,
    `${label}: ride vehicle mismatch direct read denied`);
  const noPlate = await register('captain', { vehicleType: 'taxi' });
  verify(noPlate, 'taxi', null);
  assert.equal((await req(`/api/orders/${taxiRide.data.order.id}`, { token: noPlate.token })).status, 403,
    `${label}: missing plate direct read denied`);
  assert.equal((await req(`/api/orders/${taxiRide.data.order.id}`, { token: winner.token })).status, 200,
    `${label}: eligible captain direct read allowed`);

  // --- 2b) Losing captain after selection + winner active window ---
  const loserOffer = await req(`/api/orders/${order.id}/offers`, { method: 'POST', token: loser.token,
    body: { kind: 'accept', idempotencyKey: `instinct-loser-${label}` } });
  assert.equal(loserOffer.status, 201, JSON.stringify(loserOffer.data));
  const winnerOffer = await req(`/api/orders/${order.id}/offers`, { method: 'POST', token: winner.token,
    body: { kind: 'accept', idempotencyKey: `instinct-winner-${label}` } });
  assert.equal(winnerOffer.status, 201, JSON.stringify(winnerOffer.data));
  const accepted = await req(`/api/orders/${order.id}/accept-offer`, { method: 'POST', token: customer.token,
    body: { offerId: winnerOffer.data.offer.id } });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.data));

  const loserMine = await req('/api/orders/mine', { token: loser.token });
  const loserView = loserMine.data.orders.find((o) => o.id === order.id);
  assert.ok(loserView, `${label}: losing captain still lists the order`);
  assert.equal(loserView.details, null, `${label}: loser details hidden`);
  assert.equal(loserView.customer.name, null);
  assert.equal(loserView.captain.name, null, `${label}: winner identity hidden from loser`);
  assert.equal(loserView.captain.vehiclePlate, null, `${label}: winner plate hidden from loser`);
  assert.doesNotMatch(JSON.stringify(loserView), /تفاصيل سرية|عميل سري|WIN-111|كابتن فائز/);
  const winnerView = (await req(`/api/orders/${order.id}`, { token: winner.token })).data.order;
  assert.equal(winnerView.details, 'تفاصيل سرية للطلب', `${label}: selected captain sees details`);
  assert.equal(winnerView.customer.name, 'عميل سري الاسم');
  assert.equal(winnerView.recipientPhone, '01099998888');

  // --- 4) Invoice content validation ---
  for (const status of ['en_route_pickup', 'arrived_pickup']) {
    const moved = await req(`/api/orders/${order.id}/transition`, { method: 'POST', token: winner.token, body: { status } });
    assert.equal(moved.status, 200, JSON.stringify(moved.data));
  }
  const badInvoices = [
    `data:image/png;base64,${b64('<html><script>alert(1)</script></html>')}`,
    `data:image/png;base64,${b64('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')}`,
    `data:image/svg+xml;base64,${b64('<svg xmlns="http://www.w3.org/2000/svg"></svg>')}`,
    // Polyglot: real PNG with appended HTML after IEND.
    `data:image/png;base64,${Buffer.concat([Buffer.from(REAL_PNG.split(',')[1], 'base64'), Buffer.from('<script>alert(1)</script>')]).toString('base64')}`,
    'javascript:alert(1)',
    'https://evil.example/invoice.png',
    'data:image/png;base64,iVBORw0KGgo=', // truncated PNG header only
  ];
  for (const invoiceData of badInvoices) {
    const rejected = await req(`/api/orders/${order.id}/purchase`, { method: 'POST', token: winner.token,
      body: { actualPurchaseAmount: 150, invoiceData } });
    assert.equal(rejected.status, 422, `${label} invoice rejected: ${invoiceData.slice(0, 60)} -> ${JSON.stringify(rejected.data)}`);
  }
  const stored = sqlite.prepare('SELECT invoice_data FROM orders WHERE id=?').get(order.id);
  assert.equal(stored.invoice_data, null, `${label}: bad invoice never stored`);
  const good = await req(`/api/orders/${order.id}/purchase`, { method: 'POST', token: winner.token,
    body: { actualPurchaseAmount: 150, invoiceData: REAL_PNG } });
  assert.equal(good.status, 200, `${label} real PNG accepted: ${JSON.stringify(good.data)}`);
  assert.equal(sqlite.prepare('SELECT invoice_data FROM orders WHERE id=?').get(order.id).invoice_data, REAL_PNG);
  // Loser never receives the invoice either.
  const loserAfter = (await req('/api/orders/mine', { token: loser.token })).data.orders.find((o) => o.id === order.id);
  assert.equal(loserAfter.invoiceData, null, `${label}: invoice hidden from loser`);

  // --- 1) Support + accounting.view only: ledger opens, nothing else ---
  const support = await register('customer', { name: 'دعم اختبار' });
  sqlite.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role='support' WHERE id=?")
    .run(JSON.stringify(['customer', 'support']), support.user.id);
  const stamp = new Date().toISOString();
  const expiry = new Date(Date.now() + 30 * 86400000).toISOString();
  sqlite.prepare(`INSERT INTO capability_grants(id,subject_type,subject_id,capability,granted_by,reason,expires_at,revoked_at,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,NULL,?,?)`)
    .run(`cap-${label}`, 'user', support.user.id, 'accounting.view', 'test', 'regression', expiry, stamp, stamp);
  const supportLogin = await req('/api/auth/login', { method: 'POST',
    body: { identifier: support.user.email, password: 'password123' } });
  assert.equal(supportLogin.status, 200, JSON.stringify(supportLogin.data));
  const supportToken = supportLogin.data.token;

  const usersSection = await req('/api/admin/dashboard?section=users', { token: supportToken });
  assert.equal(usersSection.status, 200, JSON.stringify(usersSection.data));
  for (const u of usersSection.data.users) {
    assert.equal(u.phone, undefined, `${label}: support users limited (phone)`);
    assert.equal(u.email, undefined, `${label}: support users limited (email)`);
    assert.equal(u.vehiclePlate, undefined);
    assert.equal(u.capabilities, undefined);
  }
  const ordersSection = await req('/api/admin/dashboard?section=orders', { token: supportToken });
  assert.equal(ordersSection.status, 200);
  assert.doesNotMatch(JSON.stringify(ordersSection.data), /تفاصيل سرية|مستلم سري|01099998888/,
    `${label}: support orders limited`);
  assert.equal((await req('/api/admin/dashboard?section=audit', { token: supportToken })).status, 403,
    `${label}: audit section needs audit.view`);
  assert.equal((await req('/api/admin/dashboard?section=trust', { token: supportToken })).status, 403);
  assert.equal((await req('/api/admin/dashboard?section=phone-challenges', { token: supportToken })).status, 403);
  const ledgerSection = await req('/api/admin/dashboard?section=ledger', { token: supportToken });
  assert.equal(ledgerSection.status, 200, `${label}: ledger opens with accounting.view`);
  assert.ok(Array.isArray(ledgerSection.data.ledger));
  const full = await req('/api/admin/dashboard', { token: supportToken });
  assert.equal(full.status, 200);
  assert.ok(Array.isArray(full.data.ledger), `${label}: full payload keeps ledger`);
  for (const key of ['audit', 'fraudFlags', 'trustIncidents', 'safetyViolations',
    'phoneVerificationChallenges', 'providerEvents', 'notificationDeliveries', 'coupons', 'pointPurchases']) {
    assert.equal(full.data[key], undefined, `${label}: full payload drops ${key} without its capability`);
  }
  assert.doesNotMatch(JSON.stringify(full.data), /تفاصيل سرية|مستلم سري|01099998888|عميل سري الاسم/,
    `${label}: full payload no order/customer secrets for support+accounting`);
  const home = await req('/api/admin/dashboard?section=overview', { token: supportToken });
  assert.equal(typeof home.data.stats.platformFees, 'number', `${label}: platformFees with accounting.view`);
  assert.equal(home.data.stats.pendingPointPurchases, undefined, `${label}: point purchases stat stays hidden for support`);

  // --- 5) Login identity rotation hits ONE bucket ---
  const spellings = ['01012345678', '+201012345678', '00201012345678', '010 1234 5678',
    '010-1234-5678', '(010)12345678', '٠١٠١٢٣٤٥٦٧٨', '+20 101 234 5678', '201012345678',
    '01012345678 ', ' 01012345678'];
  let lastStatus = null;
  for (const [index, identifier] of spellings.entries()) {
    const attempt = await req('/api/auth/login', { method: 'POST',
      body: { identifier, password: 'wrong-password' } });
    lastStatus = attempt.status;
    if (index < 10) assert.equal(attempt.status, 401, `${label} attempt ${index + 1} (${identifier})`);
  }
  assert.equal(lastStatus, 429, `${label}: 11th rotated spelling is rate-limited`);
}

test('normalizeLoginIdentity: phone spellings and gmail variants share one bucket', async () => {
  const worker = await import('../worker/src/index.js');
  for (const normalize of [normalizeLoginIdentity, worker.normalizeLoginIdentity]) {
    const phoneBucket = normalize('01012345678');
    for (const spelling of ['+201012345678', '00201012345678', '010 1234 5678', '٠١٠١٢٣٤٥٦٧٨', '201012345678']) {
      assert.equal(normalize(spelling), phoneBucket, spelling);
    }
    assert.equal(normalize('A.B+tag@googlemail.com'), normalize('ab@gmail.com'));
    assert.equal(normalize('User@Example.com'), 'email:user@example.com');
  }
});

test('Node: instinct checklist five fixes', async (t) => {
  const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const res = await fetch(`${base}${pathname}`, { method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, data: await res.json() };
  };
  await scenario(req, server.db, 'node');
});

function fakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8'));
  const prepare = (sql) => {
    let params = [];
    const st = {
      bind(...v) { params = v.map((x) => (x === undefined ? null : x)); return st; },
      async first() { return sqlite.prepare(sql).get(...params) || null; },
      async all() { return { results: sqlite.prepare(sql).all(...params) }; },
      async run() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
      _runSync() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
    };
    return st;
  };
  return { sqlite, prepare, async batch(sts) { sqlite.exec('BEGIN IMMEDIATE'); try { const out = sts.map((s) => s._runSync()); sqlite.exec('COMMIT'); return out; } catch (e) { sqlite.exec('ROLLBACK'); throw e; } } };
}

test('Worker: instinct checklist five fixes', async () => {
  const worker = await import('../worker/src/index.js');
  const db = fakeD1();
  const env = { DB: db, ADMIN_EMAIL: 'admin@checklist.test', ADMIN_PASSWORD: 'admin-password-123' };
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const res = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, { method,
      headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
        ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined }), env);
    return { status: res.status, data: await res.json() };
  };
  await scenario(req, db.sqlite, 'worker');
});

test('UI: invoice renders as image, never a navigation link; gif not allowed', () => {
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  assert.match(app, /<figure class="invoice-figure"><img src="\$\{esc\(safeImageDataUrl\(order\.invoiceData\)\)\}"/);
  assert.doesNotMatch(app, /invoice-link/);
  assert.doesNotMatch(app, /safeImageDataUrl = \(value\) => \(\/\^data:image\\\/\(\?:png\|jpe\?g\|webp\|gif\)/);
  assert.match(app, /order\.customer\.name \|\| 'عميل'/);
  assert.match(app, /order\.details \|\| orderTypeLabel\(order\)/);
});
