'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { approveCaptainDocuments } = require('./helpers/captain-documents');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const domain = require('../src/domain');
const { createApp } = require('../src/server');

test('trust domain: new user, purchased points excluded, anti-gaming caps, probation cap', () => {
  const fresh = domain.trustProfile({ roleCompletedOrders: 2, ratingsCount: 2, ratingSum: 10 }, 'captain');
  assert.equal(fresh.score, null);
  assert.equal(fresh.level, 'new');
  assert.match(fresh.explanation, /3 طلبات حقيقية/);

  const base = {
    roleCompletedOrders: 60, effectiveCompletedOrders: 40, distinctCounterparties: 30,
    ratingsCount: 20, ratingSum: 98, selfCancellations: 0, cancellationRate: 0,
    timedOrders: 20, onTimeRate: 0.95, verifiedIdentity: true, phoneVerified: true, accountAgeDays: 200,
  };
  const noPoints = domain.trustProfile(base, 'captain');
  const boughtPoints = domain.trustProfile({ ...base, purchasedPoints: 9999, paidBalance: 9999 }, 'captain');
  assert.equal(boughtPoints.score, noPoints.score);
  assert.ok(noPoints.badges.some((b) => b.key === 'identity_verified'));
  assert.ok(noPoints.factors.some((f) => /النقاط المشتراة لا تدخل الثقة/.test(f.detail)));

  // Same completed count, but effective (repeat-capped) experience is far lower.
  const farmed = domain.trustProfile({ ...base, effectiveCompletedOrders: 3.25, distinctCounterparties: 1 }, 'captain');
  assert.ok(farmed.score < noPoints.score);

  // Bayesian rating: two 5-star ratings do not look like a proven 5.0 record.
  const smallSample = domain.trustProfile({ roleCompletedOrders: 3, ratingsCount: 2, ratingSum: 10 }, 'customer');
  assert.ok(smallSample.adjustedRating < 4.5);

  // Public/counterparty average is suppressed below 3 revealed ratings;
  // the count remains visible and internal scoring is unchanged.
  assert.equal(domain.RATING_DISPLAY_MIN_COUNT, 3);
  assert.equal(domain.publicTrustStats({ averageRating: 5, ratingsCount: 2 }).averageRating, null);
  assert.equal(domain.publicTrustStats({ averageRating: 5, ratingsCount: 3 }).averageRating, 5);
  const publicSmall = domain.publicTrustProfile(smallSample);
  assert.equal(publicSmall.ratingsCount, 2);
  assert.equal(publicSmall.adjustedRating, null);
  assert.match(publicSmall.factors.find((f) => f.key === 'rating').detail, /المتوسط يظهر بعد 3 تقييمات/);
  assert.equal(domain.publicCaptainRanking({
    stats: { averageRating: 5, ratingsCount: 1 }, trust: { ratingsCount: 1, adjustedRating: 4.1 },
  }).stats.averageRating, null);
  assert.equal(domain.publicCustomerRanking({
    stats: { averageRating: 5, ratingsCount: 2 }, trust: { ratingsCount: 2, adjustedRating: 4.3 },
  }).trust.adjustedRating, null);

  assert.deepEqual(domain.trustIncidentClassification('theft'), { type: 'theft', severity: 'serious' });
  assert.deepEqual(domain.trustIncidentClassification('delay'), { type: 'delay', severity: 'medium' });
  assert.equal(domain.trustProbationPolicy('theft', 'serious').restriction, 'orders_paused');
  assert.equal(domain.trustProbationPolicy('delay', 'medium').restriction, 'limited_value');
  assert.equal(domain.trustProbationPolicy('quality', 'minor').restriction, 'monitoring');

  const probation = domain.trustProfile({
    ...base, provenComplaints: 1, provenIncidents: { serious: 1 },
    probationUntil: new Date(Date.now() + 86400000).toISOString(), trustRestriction: 'orders_paused',
  }, 'captain');
  assert.equal(probation.level, 'probation');
  assert.ok(probation.score <= 49);
  assert.ok(probation.badges.some((b) => b.key === 'probation'));

  assert.equal(domain.captainScore({ completedOrders: 49, purchasedPoints: 9999 }), null);
});

// ---- Node API flow ----
let server; let base; let adminToken; let customer; let captain; let captain2;
let phoneSeq = 20000000;
const nextPhone = () => `012${String(phoneSeq++).padStart(8, '0')}`;
async function req(pathname, { method = 'GET', token, body } = {}) {
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, data: await response.json() };
}
async function register(role, extra = {}) {
  const result = await req('/api/auth/register', { method: 'POST', body: {
    role, name: role === 'customer' ? 'عميل ثقة' : 'كابتن ثقة', phone: nextPhone(), password: 'password123', gender: 'male', ...extra,
  }});
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result.data;
}
async function makeOrder(purchaseEstimate = 200, fare = 50) {
  const result = await req('/api/orders', { method: 'POST', token: customer.token, body: {
    type: 'purchase', placeName: 'محل', pickupAddress: 'الزقازيق', dropoffAddress: 'القاهرة',
    pickupLat: 30.5877, pickupLng: 31.502, pickupPinConfirmed: true,
    dropoffLat: 30.0444, dropoffLng: 31.2357, dropoffPinConfirmed: true,
    details: 'غرض', quantity: '1', purchaseEstimate, proposedFare: fare,
  }});
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result.data.order;
}
async function completeOrder(order, cap) {
  let r = await req(`/api/orders/${order.id}/offers`, { method: 'POST', token: cap.token, body: { kind: 'accept', idempotencyKey: `trust-accept-${order.id}` } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const offer = r.data.offer;
  r = await req(`/api/orders/${order.id}/accept-offer`, { method: 'POST', token: customer.token, body: { offerId: offer.id } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  for (const status of ['en_route_pickup', 'arrived_pickup']) {
    r = await req(`/api/orders/${order.id}/transition`, { method: 'POST', token: cap.token, body: { status } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
  }
  r = await req(`/api/orders/${order.id}/purchase`, { method: 'POST', token: cap.token, body: { actualPurchaseAmount: order.purchaseEstimate } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  for (const status of ['en_route_customer', 'delivered']) {
    r = await req(`/api/orders/${order.id}/transition`, { method: 'POST', token: cap.token, body: { status } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
  }
  r = await req(`/api/orders/${order.id}/confirm-receipt`, { method: 'POST', token: customer.token, body: { action: 'display' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await req(`/api/orders/${order.id}/delivery-code-verify`, { method: 'POST', token: cap.token, body: { code: r.data.deliveryCode } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return { order: r.data.order, offer };
}

test.before(async () => {
  server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true, captainDocumentUploadsEnabled: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  const admin = await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } });
  assert.equal(admin.status, 200, JSON.stringify(admin.data));
  adminToken = admin.data.token;
  customer = await register('customer');
  captain = await register('captain', { vehicleType: 'taxi', vehiclePlate: 'أ ب ج 123' });
  captain2 = await register('captain', { vehicleType: 'taxi', vehiclePlate: 'د هـ و 456' });
  for (const cap of [captain, captain2]) {
    await approveCaptainDocuments(req, cap.token, adminToken);
    const v = await req(`/api/admin/users/${cap.user.id}/verify`, { method: 'POST', token: adminToken, body: {} });
    assert.equal(v.status, 200, JSON.stringify(v.data));
  }
});
test.after(async () => { await new Promise((resolve) => server.close(resolve)); });

test('node trust: new state, mutual visibility, complaint only counts when proven, probation restricts', async () => {
  assert.equal(customer.user.trust.score, null);
  assert.equal(customer.user.trust.level, 'new');
  assert.equal(captain.user.trust.score, null);

  const config = await req('/api/config');
  assert.equal(config.data.trust.purchasedPointsExcluded, true);
  assert.equal(config.data.trust.newUserCompletedOrders, 3);

  let lastOrder;
  for (let i = 0; i < 3; i++) {
    const order = await makeOrder(200, 50);
    const done = await completeOrder(order, captain);
    lastOrder = done.order;
    const rating = await req(`/api/orders/${order.id}/rating`, { method: 'POST', token: customer.token, body: { stars: 5, tags: ['الالتزام'] } });
    assert.equal(rating.status, 201);
    const back = await req(`/api/orders/${order.id}/rating`, { method: 'POST', token: captain.token, body: { stars: 5, tags: ['وضوح التفاصيل'] } });
    assert.equal(back.status, 201);
  }

  const meCaptain = await req('/api/me', { token: captain.token });
  assert.notEqual(meCaptain.data.user.trust.score, null);
  assert.ok(meCaptain.data.user.trust.badges.some((b) => b.key === 'identity_verified'));
  const scoreBeforeComplaint = meCaptain.data.user.trust.score;

  // Captain sees customer trust on an open order before offering.
  const openOrder = await makeOrder(200, 50);
  const open = await req('/api/orders/open', { token: captain.token });
  assert.equal(open.status, 200, JSON.stringify(open.data));
  const seen = open.data.orders.find((o) => o.id === openOrder.id);
  assert.ok(seen, 'open order visible to captain');
  assert.notEqual(seen.customer.trust.score, null);
  assert.ok(seen.customer.trust.factors.length >= 5);

  // Customer sees captain trust on the offer before choosing.
  const offerResult = await req(`/api/orders/${openOrder.id}/offers`, { method: 'POST', token: captain.token, body: { kind: 'accept', idempotencyKey: 'trust-open-offer-1' } });
  assert.equal(offerResult.status, 201, JSON.stringify(offerResult.data));
  assert.notEqual(offerResult.data.offer.captain.trust.score, null);
  assert.match(offerResult.data.offer.captain.trust.explanation, /شراء نقاط التفاوض لا يرفعها/);

  // Theft complaint creates a reported incident but does not lower trust yet.
  const complaint = await req(`/api/orders/${lastOrder.id}/complaint`, { method: 'POST', token: customer.token, body: { category: 'theft', details: 'لم يصل الغرض كاملًا وأطلب مراجعة الإدارة' } });
  assert.equal(complaint.status, 201, JSON.stringify(complaint.data));
  assert.ok(complaint.data.trustIncidentId);
  assert.match(complaint.data.message, /لا تؤثر في الثقة إلا إذا ثبتت/);
  const afterComplaint = await req('/api/me', { token: captain.token });
  assert.equal(afterComplaint.data.user.trust.score, scoreBeforeComplaint);
  assert.equal(afterComplaint.data.user.trust.probation.active, false);

  const badCategory = await req(`/api/orders/${lastOrder.id}/complaint`, { method: 'POST', token: customer.token, body: { category: 'nonsense', details: 'تفاصيل كافية هنا' } });
  assert.equal(badCategory.status, 422);

  // Admin proves it: probation + orders paused + capped score.
  const dashboard = await req('/api/admin/dashboard', { token: adminToken });
  assert.ok(dashboard.data.stats.openTrustIncidents >= 1);
  assert.ok(dashboard.data.trustIncidents.some((i) => i.id === complaint.data.trustIncidentId && i.type === 'theft' && i.severity === 'serious'));
  const review = await req(`/api/admin/incidents/${complaint.data.trustIncidentId}/review`, { method: 'POST', token: adminToken, body: { decision: 'proven', note: 'ثبت من سجلات الطلب والفاتورة' } });
  assert.equal(review.status, 200, JSON.stringify(review.data));
  assert.equal(review.data.incident.status, 'proven');
  assert.equal(review.data.incident.restriction, 'orders_paused');
  assert.equal(review.data.user.trust.probation.active, true);
  assert.ok(review.data.user.trust.score <= 49);

  const openWhilePaused = await req('/api/orders/open', { token: captain.token });
  assert.equal(openWhilePaused.data.orders.length, 0);
  const blockedOffer = await req(`/api/orders/${openOrder.id}/offers`, { method: 'POST', token: captain2.token, body: { kind: 'accept', idempotencyKey: 'trust-cap2-offer-1' } });
  assert.equal(blockedOffer.status, 201, JSON.stringify(blockedOffer.data)); // captain2 unaffected
  const choosePaused = await req(`/api/orders/${openOrder.id}/accept-offer`, { method: 'POST', token: customer.token, body: { offerId: offerResult.data.offer.id } });
  assert.equal(choosePaused.status, 403, JSON.stringify(choosePaused.data));

  // Admin lifts probation; captain can work again.
  const lift = await req(`/api/admin/users/${captain.user.id}/lift-trust-probation`, { method: 'POST', token: adminToken, body: { note: 'تمت التسوية ورفع المتابعة' } });
  assert.equal(lift.status, 200, JSON.stringify(lift.data));
  assert.equal(lift.data.user.trust.probation.active, false);
});

test('node trust: medium delay incident limits purchase value; rejected incident does not punish', async () => {
  // Admin-created delay incident against captain2, proven -> limited_value 500 EGP.
  const created = await req('/api/admin/incidents', { method: 'POST', token: adminToken, body: {
    userId: captain2.user.id, type: 'delay', severity: 'medium', details: 'تأخير متكرر موثق في مراحل الطلب', decision: 'proven', note: 'ثبت التأخير من سجل المراحل',
  }});
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(created.data.incident.restriction, 'limited_value');
  assert.equal(created.data.user.trust.probation.restriction, 'limited_value');

  const bigOrder = await makeOrder(900, 50);
  const open = await req('/api/orders/open', { token: captain2.token });
  assert.ok(!open.data.orders.some((o) => o.id === bigOrder.id), 'big order hidden while limited');
  const blocked = await req(`/api/orders/${bigOrder.id}/offers`, { method: 'POST', token: captain2.token, body: { kind: 'accept', idempotencyKey: 'trust-limited-big-1' } });
  assert.equal(blocked.status, 403, JSON.stringify(blocked.data));
  assert.equal(blocked.data.code, 'trust_limited_value');

  const smallOrder = await makeOrder(300, 50);
  const allowed = await req(`/api/orders/${smallOrder.id}/offers`, { method: 'POST', token: captain2.token, body: { kind: 'accept', idempotencyKey: 'trust-limited-small-1' } });
  assert.equal(allowed.status, 201, JSON.stringify(allowed.data));

  // Rejected incident: no probation change beyond existing, no extra penalty status.
  const rejected = await req('/api/admin/incidents', { method: 'POST', token: adminToken, body: {
    userId: customer.user.id, type: 'quality', severity: 'minor', details: 'بلاغ جودة يحتاج مراجعة',
  }});
  assert.equal(rejected.status, 201, JSON.stringify(rejected.data));
  const decision = await req(`/api/admin/incidents/${rejected.data.incident.id}/review`, { method: 'POST', token: adminToken, body: { decision: 'rejected', note: 'لم يثبت من سجلات الطلب' } });
  assert.equal(decision.status, 200, JSON.stringify(decision.data));
  assert.equal(decision.data.user.trust.probation.active, false);

  // Rankings expose trust and strip private fields.
  const rankings = await req('/api/rankings/customers');
  assert.equal(rankings.status, 200);
  for (const row of rankings.data.customers) {
    assert.equal(row.email, undefined);
    assert.equal(row.phone, undefined);
    assert.ok(row.trust);
  }
});

// ---- Worker parity (fake D1) ----
function createFakeD1() {
  const schema = fs.readFileSync(path.join(__dirname, '..', 'worker', 'schema.sql'), 'utf8');
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(schema);
  function prepare(sql) {
    let params = [];
    const statement = {
      bind(...values) { params = values.map((v) => (v === undefined ? null : v)); return statement; },
      async first() { return sqlite.prepare(sql).get(...params) || null; },
      async all() { return { results: sqlite.prepare(sql).all(...params) }; },
      async run() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
      _runSync() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
    };
    return statement;
  }
  return {
    prepare,
    async batch(statements) {
      sqlite.exec('BEGIN IMMEDIATE');
      try { const results = statements.map((s) => s._runSync()); sqlite.exec('COMMIT'); return results; }
      catch (error) { sqlite.exec('ROLLBACK'); throw error; }
    },
  };
}

test('worker trust parity: new state, complaint incident, admin proof, restriction, config', async () => {
  const worker = await import('../worker/src/index.js');
  assert.equal(worker.trustProfile({ roleCompletedOrders: 1 }, 'customer').score, null);
  assert.equal(worker.trustIncidentClassification('theft').severity, 'serious');
  const env = { DB: createFakeD1(), ADMIN_EMAIL: 'admin@ingobia.test', ADMIN_PASSWORD: 'admin-password-123', CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1' };
  async function wreq(pathname, { method = 'GET', token, body } = {}) {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method,
      headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }), env);
    return { status: response.status, data: await response.json() };
  }
  const config = await wreq('/api/config');
  assert.equal(config.data.trust.purchasedPointsExcluded, true);

  const admin = await wreq('/api/auth/login', { method: 'POST', body: { identifier: 'admin@ingobia.test', password: 'admin-password-123' } });
  assert.equal(admin.status, 200, JSON.stringify(admin.data));
  const cust = await wreq('/api/auth/register', { method: 'POST', body: { role: 'customer', name: 'عميل', phone: '01012345678', password: 'password123', gender: 'female' } });
  assert.equal(cust.status, 201, JSON.stringify(cust.data));
  assert.equal(cust.data.user.trust.level, 'new');
  const cap = await wreq('/api/auth/register', { method: 'POST', body: { role: 'captain', name: 'كابتن', phone: '01012345679', password: 'password123', gender: 'male', vehicleType: 'taxi', vehiclePlate: 'س ص ع 789' } });
  assert.equal(cap.status, 201, JSON.stringify(cap.data));
  await approveCaptainDocuments(wreq, cap.data.token, admin.data.token);
  const verify = await wreq(`/api/admin/users/${cap.data.user.id}/verify`, { method: 'POST', token: admin.data.token, body: {} });
  assert.equal(verify.status, 200, JSON.stringify(verify.data));

  const order = await wreq('/api/orders', { method: 'POST', token: cust.data.token, body: {
    type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب',
    pickupLat: 30.5, pickupLng: 31.5, pickupPinConfirmed: true, dropoffLat: 30.04, dropoffLng: 31.23, dropoffPinConfirmed: true,
    details: 'غرض', purchaseEstimate: 200, proposedFare: 50,
  }});
  assert.equal(order.status, 201, JSON.stringify(order.data));
  assert.equal(order.data.order.customer.trust.level, 'new');

  const offer = await wreq(`/api/orders/${order.data.order.id}/offers`, { method: 'POST', token: cap.data.token, body: { kind: 'accept', idempotencyKey: 'worker-trust-offer-1' } });
  assert.equal(offer.status, 201, JSON.stringify(offer.data));
  assert.equal(offer.data.offer.captain.trust.level, 'new');
  const accept = await wreq(`/api/orders/${order.data.order.id}/accept-offer`, { method: 'POST', token: cust.data.token, body: { offerId: offer.data.offer.id } });
  assert.equal(accept.status, 200, JSON.stringify(accept.data));

  const complaint = await wreq(`/api/orders/${order.data.order.id}/complaint`, { method: 'POST', token: cust.data.token, body: { category: 'delay', details: 'تأخير واضح عن الوقت المتفق عليه' } });
  assert.equal(complaint.status, 201, JSON.stringify(complaint.data));
  assert.ok(complaint.data.trustIncidentId);

  const dashboard = await wreq('/api/admin/dashboard', { token: admin.data.token });
  assert.equal(dashboard.status, 200, JSON.stringify(dashboard.data).slice(0, 400));
  assert.ok(dashboard.data.trustIncidents.some((i) => i.id === complaint.data.trustIncidentId && i.type === 'delay'));

  const review = await wreq(`/api/admin/incidents/${complaint.data.trustIncidentId}/review`, { method: 'POST', token: admin.data.token, body: { decision: 'proven', note: 'ثبت التأخير من مراحل الطلب' } });
  assert.equal(review.status, 200, JSON.stringify(review.data));
  assert.equal(review.data.incident.restriction, 'limited_value');
  assert.equal(review.data.user.trust.probation.active, true);

  const big = await wreq('/api/orders', { method: 'POST', token: cust.data.token, body: {
    type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب',
    pickupLat: 30.5, pickupLng: 31.5, pickupPinConfirmed: true, dropoffLat: 30.04, dropoffLng: 31.23, dropoffPinConfirmed: true,
    details: 'غرض كبير', purchaseEstimate: 900, proposedFare: 50,
  }});
  assert.equal(big.status, 201, JSON.stringify(big.data));
  const blocked = await wreq(`/api/orders/${big.data.order.id}/offers`, { method: 'POST', token: cap.data.token, body: { kind: 'accept', idempotencyKey: 'worker-trust-big-1' } });
  assert.equal(blocked.status, 403, JSON.stringify(blocked.data));
  assert.equal(blocked.data.code, 'trust_limited_value');
});

test('frontend trust UI is present and honest', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  assert.match(app, /ثقة الكابتن/);
  assert.match(app, /ثقة العميل/);
  assert.match(app, /إزاي اتحسبت؟/);
  assert.match(app, /شراء النقاط لا يرفع الترتيب|النقاط المشتراة لا ترفع الثقة/);
  assert.match(app, /وقائع الثقة/);
  assert.match(app, /value="theft"/);
  assert.match(app, /الشكوى لا تخفض الثقة إلا إذا ثبتت/);
  assert.match(app, /admin-lift-trust-probation/);
  assert.match(app, /trust-incident-form/);
});
