'use strict';
// Contract parity: the SAME money/state/coupon/error scenario runs against
// Node (src/server.js) and Worker (worker/src/index.js on fake D1). Every
// response is normalized (ids, tokens, timestamps, delivery code) and then
// compared field-by-field with deepEqual — a renamed field, a changed type,
// a missing key, a different stable error code, or a different durable row
// effect on either runtime fails here, not in production. Golden key-sets
// per role pin the contract shape so BOTH runtimes drifting together also
// fails. Domain-rule drift is guarded by scripts/check-domain-parity.mjs;
// route inventory drift by scripts/check-route-registry.mjs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { approveCaptainDocuments } = require('./helpers/captain-documents');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');
const ALL_ROLES = ['customer', 'captain', 'support', 'admin', 'developer'];

// --- normalization: volatile values become typed placeholders, everything
// else (keys, types, money, statuses, codes, Arabic copy) must match. ---
const VOLATILE_KEY = /(^id$|Id$|_id$|token|Token|requestId|deliveryCode|codeHash|fingerprint|sessionId|referralCode)/;
const ISO_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
function normalize(value, key = '') {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) return value.map((v) => normalize(v, key));
  if (typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k, normalize(v, k)]),
    );
  }
  if (typeof value === 'string') {
    if (VOLATILE_KEY.test(key) && value) return '<volatile>';
    if (ISO_TS.test(value)) return '<ts>';
    if (/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(value)) return '<uuid>';
    if (/^admin(@|:admin@)/.test(value)) return '<admin-identity>';
    if (/^(usr|ord|ofr|cpn|red|ntf|aud|ses|doc|cmp|thr|msg|pur|exm|led)_[0-9a-f-]{8,}$/i.test(value)) return '<id>';
  }
  return value;
}
const normRes = (r) => ({ status: r.status, data: normalize(r.data) });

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
  return {
    sqlite, prepare,
    async batch(statements) {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const results = statements.map((s) => s._runSync());
        sqlite.exec('COMMIT');
        return results;
      } catch (e) { sqlite.exec('ROLLBACK'); throw e; }
    },
  };
}

async function setup(kind, t) {
  let req; let admin; let sqlite;
  if (kind === 'node') {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-contract-'));
    const server = createApp({
      dbPath: path.join(dir, 'test.sqlite'), allowDevAdminBootstrap: true,
      captainDocumentUploadsEnabled: true,
      env: { CAPTAIN_DAILY_FREE_FEE_ORDERS: '0', DELIVERY_CODE_SECRET: 'contract-test-secret-123' },
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(async () => {
      await new Promise((r) => server.close(r));
      fs.rmSync(dir, { recursive: true, force: true });
    });
    const base = `http://127.0.0.1:${server.address().port}`;
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await fetch(`${base}${pathname}`, {
        method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: response.status, data: await response.json() };
    };
    admin = (await req('/api/auth/login', {
      method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' },
    })).data;
    sqlite = server.db;
  } else {
    const worker = await import('../worker/src/index.js');
    const db = fakeD1();
    sqlite = db.sqlite;
    const env = {
      DB: db, ADMIN_EMAIL: 'admin@contract.test', ADMIN_PASSWORD: 'admin-password-123',
      CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1', CAPTAIN_DAILY_FREE_FEE_ORDERS: '0', DELIVERY_CODE_SECRET: 'contract-test-secret-123',
    };
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
        method,
        headers: {
          'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      }), env);
      return { status: response.status, data: await response.json() };
    };
    admin = (await req('/api/auth/login', {
      method: 'POST', body: { identifier: 'admin@contract.test', password: 'admin-password-123' },
    })).data;
  }
  // Same identities on both runtimes so normalized bodies can match exactly.
  const register = async (role, phone, extra = {}) => {
    const r = await req('/api/auth/register', {
      method: 'POST',
      body: { role, name: role, phone, password: 'password123', gender: 'male', ...extra },
    });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  };
  return { req, admin, sqlite, register };
}

const EFFECT_TABLES = ['orders', 'offers', 'ledger', 'notifications', 'audit_log',
  'coupon_redemptions', 'negotiation_point_uses', 'coupons'];
function rowCounts(sqlite) {
  const out = {};
  for (const table of EFFECT_TABLES) {
    try { out[table] = sqlite.prepare(`SELECT COUNT(*) c FROM ${table}`).get().c; }
    catch { out[table] = null; }
  }
  return out;
}
const delta = (before, after) => Object.fromEntries(
  EFFECT_TABLES.map((k) => [k, (after[k] ?? 0) - (before[k] ?? 0)]),
);

async function scenario(kind, t) {
  const { req, admin, sqlite, register } = await setup(kind, t);
  const steps = {};
  const effects = {};
  const record = async (name, promise) => {
    const before = rowCounts(sqlite);
    const r = await promise;
    steps[name] = normRes(r);
    effects[name] = delta(before, rowCounts(sqlite));
    return r;
  };

  const customer = await register('customer', '01055550001');
  const captain = await register('captain', '01055550002', { vehicleType: 'taxi' });
  const stranger = await register('customer', '01055550003');
  // Owner account can switch to every role (Ahmed rule) for golden views.
  sqlite.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role='customer' WHERE id=?")
    .run(JSON.stringify(ALL_ROLES), customer.user.id);
  await approveCaptainDocuments(req, captain.token, admin.token);
  await req(`/api/admin/users/${captain.user.id}/verify`, { method: 'POST', token: admin.token, body: {} });

  // --- errors: stable status + code contract ---
  await record('errUnauth', req('/api/me'));
  await record('errWrongRoleCreateOrder', req('/api/orders', {
    method: 'POST', token: captain.token,
    body: { type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب', details: 'غرض', purchaseEstimate: 100, proposedFare: 50 },
  }));
  await record('errFareBelowMinimum', req('/api/orders', {
    method: 'POST', token: customer.token,
    body: { type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب', details: 'غرض', purchaseEstimate: 100, proposedFare: 29.99 },
  }));
  await record('errFareAboveTiers', req('/api/orders', {
    method: 'POST', token: customer.token,
    body: { type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب', details: 'غرض', purchaseEstimate: 100, proposedFare: 250 },
  }));
  await record('errMoneyTypeConfusion', req('/api/orders', {
    method: 'POST', token: customer.token,
    body: { type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب', details: 'غرض', purchaseEstimate: [100], proposedFare: true },
  }));
  await record('errOrderNotFound', req('/api/orders/ord_00000000-0000-4000-8000-000000000000', { token: customer.token }));

  // --- coupon: create (admin), support forbidden, redeem, idempotent
  // repeat, per-user limit, unknown code ---
  const coupon = await record('couponCreate', req('/api/admin/coupons', {
    method: 'POST', token: admin.token,
    body: { code: 'contract50', title: 'هدية', audience: 'customer', rewardType: 'fare_credit', amount: 50, maxRedemptions: 5, perUserLimit: 1 },
  }));
  // Role switch rotates the session: always switch from the latest token.
  const asRole = async (role) => {
    const r = await req('/api/me/active-role', {
      method: 'POST', token: customer.token, body: { role },
    });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    customer.token = r.data.token;
    return customer.token;
  };
  const supportToken = await asRole('support');
  await record('couponCreateAsSupport', req('/api/admin/coupons', {
    method: 'POST', token: supportToken,
    body: { code: 'NOPE1', title: 'لا', audience: 'both', rewardType: 'fare_credit', amount: 1 },
  }));
  customer.token = await asRole('customer');
  await record('couponRedeem', req('/api/me/coupons/redeem', {
    method: 'POST', token: customer.token, body: { code: 'contract50', idempotencyKey: 'contract-redeem-1' },
  }));
  await record('couponRedeemSameKey', req('/api/me/coupons/redeem', {
    method: 'POST', token: customer.token, body: { code: 'CONTRACT50', idempotencyKey: 'contract-redeem-1' },
  }));
  await record('couponRedeemOverLimit', req('/api/me/coupons/redeem', {
    method: 'POST', token: customer.token, body: { code: 'CONTRACT50', idempotencyKey: 'contract-redeem-2' },
  }));
  await record('couponRedeemUnknown', req('/api/me/coupons/redeem', {
    method: 'POST', token: customer.token, body: { code: 'NOSUCH', idempotencyKey: 'contract-redeem-3' },
  }));
  await record('couponListMine', req('/api/me/coupons', { token: customer.token }));

  // --- money + state: fractional fare, negotiated fare, invalid skip,
  // purchase, delivery code, repeat verify (idempotent completion) ---
  const created = await record('orderCreate', req('/api/orders', {
    method: 'POST', token: customer.token,
    body: {
      type: 'purchase', placeName: 'محل', pickupAddress: 'شارع الاستلام', dropoffAddress: 'شارع التسليم',
      details: 'غرض', purchaseEstimate: 200, proposedFare: 49.99, idempotencyKey: 'contract-order-1',
    },
  }));
  const orderId = created.data.order.id;
  await record('orderCreateDuplicate', req('/api/orders', {
    method: 'POST', token: customer.token,
    body: {
      type: 'purchase', placeName: 'محل', pickupAddress: 'شارع الاستلام', dropoffAddress: 'شارع التسليم',
      details: 'غرض', purchaseEstimate: 200, proposedFare: 49.99, idempotencyKey: 'contract-order-1',
    },
  }));
  await record('orderViewStranger', req(`/api/orders/${orderId}`, { token: stranger.token }));
  const offer = await record('offerNegotiate', req(`/api/orders/${orderId}/offers`, {
    method: 'POST', token: captain.token,
    body: { kind: 'negotiate', fare: 100.99, idempotencyKey: 'contract-offer-1' },
  }));
  await record('offerNegotiateDuplicate', req(`/api/orders/${orderId}/offers`, {
    method: 'POST', token: captain.token,
    body: { kind: 'negotiate', fare: 100.99, idempotencyKey: 'contract-offer-1' },
  }));
  await record('acceptOffer', req(`/api/orders/${orderId}/accept-offer`, {
    method: 'POST', token: customer.token, body: { offerId: offer.data.offer.id },
  }));
  await record('transitionSkipInvalid', req(`/api/orders/${orderId}/transition`, {
    method: 'POST', token: captain.token, body: { status: 'delivered' },
  }));
  await record('transitionByCustomer', req(`/api/orders/${orderId}/transition`, {
    method: 'POST', token: customer.token, body: { status: 'en_route_pickup' },
  }));
  for (const status of ['en_route_pickup', 'arrived_pickup']) {
    await record(`transition_${status}`, req(`/api/orders/${orderId}/transition`, {
      method: 'POST', token: captain.token, body: { status },
    }));
  }
  await record('purchaseRecord', req(`/api/orders/${orderId}/purchase`, {
    method: 'POST', token: captain.token, body: { actualPurchaseAmount: 200 },
  }));
  await record('transition_en_route_customer', req(`/api/orders/${orderId}/transition`, {
    method: 'POST', token: captain.token, body: { status: 'en_route_customer' },
  }));
  await record('transition_delivered', req(`/api/orders/${orderId}/transition`, {
    method: 'POST', token: captain.token, body: { status: 'delivered' },
  }));
  const shown = await record('deliveryCodeDisplay', req(`/api/orders/${orderId}/confirm-receipt`, {
    method: 'POST', token: customer.token, body: { action: 'display' },
  }));
  const code = shown.data.deliveryCode;
  await record('deliveryCodeWrong', req(`/api/orders/${orderId}/delivery-code-verify`, {
    method: 'POST', token: captain.token, body: { code: code === '0000' ? '0001' : '0000' },
  }));
  await record('deliveryCodeVerify', req(`/api/orders/${orderId}/delivery-code-verify`, {
    method: 'POST', token: captain.token, body: { code },
  }));
  await record('deliveryCodeVerifyRepeat', req(`/api/orders/${orderId}/delivery-code-verify`, {
    method: 'POST', token: captain.token, body: { code },
  }));

  // --- golden views per role of the same completed order + own /api/me ---
  const golden = {};
  const roleTokens = { customer: customer.token, captain: captain.token, admin: admin.token };
  roleTokens.support = await asRole('support');
  golden.support = normRes(await req(`/api/orders/${orderId}`, { token: roleTokens.support }));
  roleTokens.developer = await asRole('developer');
  golden.developer = normRes(await req(`/api/orders/${orderId}`, { token: roleTokens.developer }));
  customer.token = await asRole('customer');
  roleTokens.customer = customer.token;
  for (const role of ['customer', 'captain', 'admin']) {
    golden[role] = normRes(await req(`/api/orders/${orderId}`, { token: roleTokens[role] }));
  }
  const meGolden = {};
  for (const role of ALL_ROLES) {
    const token = role === 'admin' ? admin.token
      : role === 'captain' ? captain.token
        : role === 'customer' ? customer.token
          : await asRole(role);
    meGolden[role] = normRes(await req('/api/me', { token }));
  }
  customer.token = await asRole('customer');

  const ledger = sqlite.prepare(
    'SELECT type, amount FROM ledger ORDER BY type, amount',
  ).all().map((r) => [r.type, r.amount]);
  return { steps, effects, golden, meGolden, ledger, couponId: coupon.data.coupon?.id };
}

// Golden contract shape: sorted key sets that must not drift on BOTH
// runtimes at once. Values are bound by the Node==Worker deepEqual below;
// these pin the shape itself. Regenerate only with a deliberate contract
// change recorded in docs/security-audit-2026-12-31/contract-parity.md.
const ORDER_GOLDEN_KEYS = ["actualPurchaseAmount", "approvedPurchaseLimit", "approvedSubstituteText", "authorizedPurchaseLimit", "cancellation", "captain", "captainDailyFreeApplied", "captainDebtDue", "completedAt", "coordinatesExact", "createdAt", "customer", "customerDueTotal", "customerFee", "customerFeeBase", "customerFeeEstimated", "customerFeeFreeApplied", "customerFreeFeeOrdersRemaining", "deliveryConfirmation", "details", "distanceKind", "distanceKm", "distanceLabel", "dropoffAccuracy", "dropoffAddress", "dropoffArea", "dropoffLat", "dropoffLng", "dropoffPinConfirmed", "estimatedCustomerTotal", "fareCreditApplied", "feeExemptApplied", "finalFare", "finalPurchaseAmount", "hasInvoice", "id", "invoiceData", "locationExact", "myRatingSubmitted", "notes", "offers", "passengerCount", "passengerGender", "passengerName", "passengerPhone", "passengerRelationship", "pickupAccuracy", "pickupAddress", "pickupArea", "pickupLat", "pickupLng", "pickupPinConfirmed", "placeName", "platformFee", "preferredCaptainGender", "priceApprovalStatus", "promisedMinutes", "proposedFare", "proposedPurchaseAmount", "purchaseEstimate", "purchaseLimit", "purchaseOverBy", "quantity", "ratingWindowEndsAt", "recipientName", "recipientPhone", "standardPlatformFee", "status", "stops", "substituteText", "type", "updatedAt", "vehiclePreference", "vehicleType"];
const ME_GOLDEN_TOP = ["notifications", "points", "unreadNotifications", "user"];
const ME_GOLDEN_USER_KEYS = ["accountSections", "activeRole", "activityRank", "authProvider", "avatar3dId", "banReason", "banUntil", "baseRole", "capabilities", "captainDebt", "captainDocumentUploadsEnabled", "closedAt", "consent", "createdAt", "customerFreeFeeOrdersRemaining", "email", "fareCreditBalance", "feeExemptOrders", "forceProfileCompletion", "gender", "grantedRoleExpiries", "grantedRoles", "id", "multiRoleEnabled", "name", "needsGender", "needsPhone", "notificationPreferences", "orderSuspension", "phone", "phoneMasked", "phoneVerificationStatus", "phoneVerified", "phoneVerifiedAt", "profilePhotoVisibility", "rankingEligible", "rankingScore", "referralCode", "role", "stats", "status", "trust", "vehiclePlate", "vehicleType", "verificationDocumentReference", "verificationNote", "verificationReviewedAt", "verificationStatus"];
const GOLDEN_ORDER_KEYS = Object.fromEntries(ALL_ROLES.map((r) => [r, { top: ['order'], order: ORDER_GOLDEN_KEYS }]));
const GOLDEN_ME_KEYS = Object.fromEntries(ALL_ROLES.map((r) => [r, { top: ME_GOLDEN_TOP, user: ME_GOLDEN_USER_KEYS }]));
// Stable machine codes: clients branch on these, never on Arabic copy.
const ERROR_CODES = {
  errUnauth: 'authentication_required',
  errWrongRoleCreateOrder: 'role_forbidden',
  errFareBelowMinimum: 'order_validation_failed',
  errFareAboveTiers: 'order_validation_failed',
  errMoneyTypeConfusion: 'order_validation_failed',
  errOrderNotFound: 'order_not_found',
  couponCreateAsSupport: 'coupon_support_forbidden',
  couponRedeemOverLimit: 'coupon_per_user_limit',
  couponRedeemUnknown: 'coupon_not_found',
  orderViewStranger: 'order_view_forbidden',
  transitionByCustomer: 'role_forbidden',
  deliveryCodeWrong: 'delivery_code_invalid',
};

test('contract parity: money/state/coupon/error scenario identical on Node and Worker', async (t) => {
  const node = await scenario('node', t);
  const worker = await scenario('worker', t);
  if (process.env.CONTRACT_PRINT_GOLDEN) {
    console.log(JSON.stringify({
      steps: Object.fromEntries(Object.entries(node.steps).map(([k, v]) => [k, { status: v.status, code: v.data.code ?? null, keys: Object.keys(v.data) }])),
      effects: node.effects,
      goldenKeys: Object.fromEntries(Object.entries(node.golden).map(([k, v]) => [k, { status: v.status, top: Object.keys(v.data), order: v.data.order ? Object.keys(v.data.order) : null }])),
      meKeys: Object.fromEntries(Object.entries(node.meGolden).map(([k, v]) => [k, { status: v.status, top: Object.keys(v.data), user: v.data.user ? Object.keys(v.data.user) : null }])),
      ledger: node.ledger,
    }, null, 1));
  }
  for (const name of Object.keys(node.steps)) {
    assert.deepEqual(worker.steps[name], node.steps[name], `contract drift in step ${name}`);
    assert.deepEqual(worker.effects[name], node.effects[name], `row-effect drift in step ${name}`);
  }
  for (const role of ALL_ROLES) {
    assert.deepEqual(worker.golden[role], node.golden[role], `golden order view drift for ${role}`);
    assert.deepEqual(worker.meGolden[role], node.meGolden[role], `golden /api/me drift for ${role}`);
  }
  assert.deepEqual(worker.ledger, node.ledger, 'ledger drift');

  // The contract itself, asserted once (deepEqual binds the other runtime).
  const s = node.steps;
  assert.equal(s.errUnauth.status, 401);
  assert.equal(s.errWrongRoleCreateOrder.status, 403);
  assert.equal(s.errFareBelowMinimum.status, 422);
  assert.equal(s.errFareAboveTiers.status, 422);
  assert.equal(s.errMoneyTypeConfusion.status, 422);
  assert.equal(s.errOrderNotFound.status, 404);
  assert.equal(s.couponCreate.status, 201);
  assert.equal(s.couponCreateAsSupport.status, 403);
  assert.equal(s.couponRedeem.status, 200);
  assert.equal(s.couponRedeemOverLimit.status, 409);
  assert.equal(s.couponRedeemUnknown.status, 404);
  assert.equal(s.orderCreate.status, 201);
  assert.equal(s.orderCreate.data.order.proposedFare, 49.99);
  assert.equal(s.offerNegotiate.status, 201);
  assert.equal(s.acceptOffer.data.order.finalFare, 100.99);
  assert.equal(s.acceptOffer.data.order.platformFee ?? s.deliveryCodeVerify.data.order.platformFee, 10);
  assert.equal(s.transitionSkipInvalid.status, 409);
  assert.equal(s.deliveryCodeVerify.data.order.status, 'completed');
  assert.equal(s.deliveryCodeVerify.data.alreadyCompleted, false);
  assert.equal(s.deliveryCodeVerifyRepeat.data.alreadyCompleted, true);
  assert.equal(s.deliveryCodeVerifyRepeat.data.duplicatePrevented, true);
  // No double effects: duplicate order/offer/redeem/verify write no new rows.
  for (const dup of ['orderCreateDuplicate', 'offerNegotiateDuplicate', 'couponRedeemSameKey', 'deliveryCodeVerifyRepeat']) {
    assert.deepEqual(node.effects[dup], Object.fromEntries(EFFECT_TABLES.map((k) => [k, 0])),
      `${dup} must write nothing`);
  }
  // Error contract: human message + stable machine code, never a stack/PII.
  for (const [name, step] of Object.entries(s)) {
    if (step.status < 400) continue;
    assert.equal(typeof step.data.error, 'string', `${name} error message`);
    assert.ok(step.data.error.length > 0, `${name} error message non-empty`);
    if (step.data.code !== undefined) {
      assert.match(step.data.code, /^[a-z][a-z0-9_]*$/, `${name} stable code`);
    }
  }
  for (const [name, code] of Object.entries(ERROR_CODES)) {
    assert.equal(s[name].data.code, code, `${name} stable error code`);
  }
  // Golden shapes (both runtimes drifting together must fail too).
  for (const [role, keys] of Object.entries(GOLDEN_ORDER_KEYS)) {
    assert.deepEqual(Object.keys(node.golden[role].data), keys.top, `golden top keys ${role}`);
    assert.deepEqual(node.golden[role].data.order ? Object.keys(node.golden[role].data.order) : null,
      keys.order, `golden order keys ${role}`);
  }
  for (const [role, keys] of Object.entries(GOLDEN_ME_KEYS)) {
    assert.deepEqual(Object.keys(node.meGolden[role].data), keys.top, `golden me top keys ${role}`);
    assert.deepEqual(node.meGolden[role].data.user ? Object.keys(node.meGolden[role].data.user) : null,
      keys.user, `golden me user keys ${role}`);
  }
});
