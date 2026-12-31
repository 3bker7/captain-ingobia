'use strict';
// Rating fairness parity: a first rating is blind in every average/count
// (own stats, order parties, trust factors/badges, ranking, export) until
// both parties rate or 7 days pass from completion. Submission itself is
// only inside that 7-day window, comment/tags are bounded, the order view
// exposes only myRatingSubmitted (never the counterpart's state/content),
// and a low rating alone creates no incident, flag, probation or suspension.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const domain = require('../src/domain');
const { createApp } = require('../src/server');

const root = path.join(__dirname, '..');
let seq = 88000000;
const phone = () => `010${String(seq++).slice(-8)}`;
const isoDaysAgo = (days) => new Date(Date.now() - days * 86400000).toISOString();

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
    sqlite,
    prepare,
    async batch(statements) {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const results = statements.map((s) => s._runSync());
        sqlite.exec('COMMIT');
        return results;
      } catch (e) {
        sqlite.exec('ROLLBACK');
        throw e;
      }
    },
  };
}

async function setup(kind, t) {
  let req; let sqlite;
  if (kind === 'node') {
    const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(async () => { await new Promise((r) => server.close(r)); });
    const base = `http://127.0.0.1:${server.address().port}`;
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await fetch(`${base}${pathname}`, {
        method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: response.status, data: await response.json() };
    };
    sqlite = server.db;
  } else {
    const worker = await import('../worker/src/index.js');
    const db = fakeD1();
    sqlite = db.sqlite;
    const env = { DB: db, ADMIN_EMAIL: 'admin@rating.test', ADMIN_PASSWORD: 'admin-password-123' };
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
  }
  const register = async (role, extra = {}) => {
    const r = await req('/api/auth/register', {
      method: 'POST',
      body: { role, name: `${role} rating`, phone: phone(), password: 'password123', gender: 'male', ...extra },
    });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  };
  return { req, sqlite, register };
}

function insertCompletedOrder(sqlite, id, customerId, captainId, completedAt) {
  sqlite.prepare(`INSERT INTO orders(id,customer_id,captain_id,type,place_name,pickup_address,dropoff_address,
      details,purchase_estimate,proposed_fare,final_fare,status,created_at,updated_at,completed_at)
    VALUES(?,?,?,'purchase','محل','أ','ب','غرض',100,50,50,'completed',?,?,?)`)
    .run(id, customerId, captainId, completedAt, completedAt, completedAt);
}

async function scenario(kind, t) {
  const { req, sqlite, register } = await setup(kind, t);
  const customer = await register('customer');
  const captain = await register('captain', { vehicleType: 'taxi', vehiclePlate: 'أ ب ج 123' });
  const agedCaptain = await register('captain', { vehicleType: 'taxi', vehiclePlate: 'د هـ و 456' });
  const prefix = `${kind}-rating`;

  // 50 distinct completed customers make the captain ranking-eligible, so
  // the ranking average/count/score are part of the blind-rating proof.
  const passwordHash = sqlite.prepare('SELECT password_hash FROM users WHERE id=?').get(customer.user.id).password_hash;
  const old = isoDaysAgo(30);
  sqlite.exec('BEGIN');
  for (let i = 0; i < 50; i++) {
    const otherId = `${prefix}-customer-${i}`;
    sqlite.prepare(`INSERT INTO users(id,role,name,phone,password_hash,gender,created_at)
      VALUES(?,'customer',?,?,?,'male',?)`).run(otherId, `عميل ${i}`, phone(), passwordHash, old);
    insertCompletedOrder(sqlite, `${prefix}-history-${i}`, otherId, captain.user.id, old);
  }
  sqlite.exec('COMMIT');

  const recentOrderId = `${prefix}-recent`;
  insertCompletedOrder(sqlite, recentOrderId, customer.user.id, captain.user.id, isoDaysAgo(1));
  const agedOrderId = `${prefix}-aged`;
  insertCompletedOrder(sqlite, agedOrderId, customer.user.id, agedCaptain.user.id, isoDaysAgo(8));
  // A lone legacy rating on an order completed 8 days ago is revealed by age.
  sqlite.prepare(`INSERT INTO ratings(id,order_id,rater_id,ratee_id,stars,tags,comment,created_at)
    VALUES(?,?,?,?,2,'[]','قديم',?)`)
    .run(`${prefix}-aged-rating`, agedOrderId, customer.user.id, agedCaptain.user.id, isoDaysAgo(8));
  const closedOrderId = `${prefix}-closed`;
  insertCompletedOrder(sqlite, closedOrderId, customer.user.id, captain.user.id, isoDaysAgo(8));

  const rate = (orderId, token, body) => req(`/api/orders/${orderId}/rating`, { method: 'POST', token, body });
  const mine = async (token, orderId) => {
    const r = await req('/api/orders/mine?limit=100', { token });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    return r.data.orders.find((o) => o.id === orderId);
  };
  const rankingCaptain = async () => {
    const r = await req('/api/rankings/captains');
    assert.equal(r.status, 200, JSON.stringify(r.data));
    return r.data.captains.find((c) => c.id === captain.user.id);
  };

  // Aged lone rating counts; the 7-day submission window is already closed.
  const agedMe = await req('/api/me', { token: agedCaptain.token });
  assert.equal(agedMe.data.user.stats.ratingsCount, 1, kind);
  assert.equal(agedMe.data.user.stats.averageRating, 2, kind);
  assert.equal(agedMe.data.user.trust.ratingsCount, 1, kind);
  const closed = await rate(closedOrderId, customer.token, { stars: 5 });
  assert.equal(closed.status, 409, JSON.stringify(closed.data));
  assert.equal(closed.data.code, 'rating_window_closed', kind);
  const closedBack = await rate(agedOrderId, agedCaptain.token, { stars: 5 });
  assert.equal(closedBack.status, 409, JSON.stringify(closedBack.data));

  const rankingBefore = await rankingCaptain();
  assert.ok(rankingBefore, `${kind}: captain ranking eligible`);
  assert.equal(rankingBefore.stats.ratingsCount, 0, kind);
  assert.equal(rankingBefore.stats.averageRating, null, kind);
  assert.equal(rankingBefore.trust.ratingsCount, 0, kind);
  assert.equal(rankingBefore.trust.adjustedRating, null, kind);

  // comment/tags bounds are enforced before anything is stored.
  for (const body of [
    { stars: 5, comment: 'ن'.repeat(501) },
    { stars: 5, comment: { text: 'x' } },
    { stars: 5, tags: Array(6).fill('الالتزام') },
    { stars: 5, tags: ['وسم حر'] },
    { stars: 5, tags: 'الالتزام' },
    { stars: 5, tags: [42] },
  ]) {
    const invalid = await rate(recentOrderId, customer.token, body);
    assert.equal(invalid.status, 422, `${kind} ${JSON.stringify(body).slice(0, 80)}`);
  }
  assert.equal(sqlite.prepare('SELECT COUNT(*) c FROM ratings WHERE order_id=?').get(recentOrderId).c, 0, kind);

  const secretComment = 'تعليق سري قبل الكشف';
  const first = await rate(recentOrderId, customer.token, {
    stars: 1, tags: ['الالتزام', 'الالتزام'], comment: `  ${secretComment}  `,
  });
  assert.equal(first.status, 201, JSON.stringify(first.data));
  assert.equal(first.data.myRatingSubmitted, true, kind);
  assert.ok(first.data.ratingWindowEndsAt, kind);
  assert.equal('counterpartRatingSubmitted' in first.data, false, kind);
  const stored = sqlite.prepare('SELECT stars,tags,comment FROM ratings WHERE order_id=?').get(recentOrderId);
  assert.deepEqual({ ...stored }, { stars: 1, tags: '["الالتزام"]', comment: secretComment }, kind);

  const duplicate = await rate(recentOrderId, customer.token, { stars: 5 });
  assert.equal(duplicate.status, 409, kind);

  // Blind everywhere: captain/customer stats, trust, ranking and export.
  const captainMe = await req('/api/me', { token: captain.token });
  assert.equal(captainMe.data.user.stats.ratingsCount, 0, kind);
  assert.equal(captainMe.data.user.stats.averageRating, 0, kind);
  assert.equal(captainMe.data.user.stats.effectiveRatingsCount, 0, kind);
  assert.equal(captainMe.data.user.stats.ratingSum, 0, kind);
  assert.equal(captainMe.data.user.stats.distinctRaters, 0, kind);
  assert.equal(captainMe.data.user.trust.ratingsCount, 0, kind);
  assert.equal(captainMe.data.user.trust.adjustedRating, null, kind);
  assert.equal(captainMe.data.user.trust.factors.find((f) => f.key === 'rating').detail, 'لا تقييمات بعد', kind);
  const rankingBlind = await rankingCaptain();
  assert.equal(rankingBlind.stats.ratingsCount, 0, kind);
  assert.equal(rankingBlind.stats.averageRating, null, kind);
  assert.equal(rankingBlind.rankingScore, rankingBefore.rankingScore, kind);

  const captainOrder = await mine(captain.token, recentOrderId);
  assert.equal(captainOrder.myRatingSubmitted, false, kind);
  assert.equal(captainOrder.captain.stats.ratingsCount, 0, kind);
  assert.equal(captainOrder.customer.stats.ratingsCount, 0, kind);
  assert.equal(JSON.stringify(captainOrder).includes(secretComment), false, kind);
  const customerOrder = await mine(customer.token, recentOrderId);
  assert.equal(customerOrder.myRatingSubmitted, true, kind);
  assert.equal(customerOrder.captain.stats.ratingsCount, 0, kind);

  const captainExport = await req('/api/me/export', { token: captain.token });
  assert.equal(captainExport.status, 200, JSON.stringify(captainExport.data).slice(0, 300));
  assert.equal(captainExport.data.ratings.some((r) => r.orderId === recentOrderId), false, kind);
  assert.equal(JSON.stringify(captainExport.data.ratings).includes(secretComment), false, kind);
  const customerExport = await req('/api/me/export', { token: customer.token });
  const given = customerExport.data.ratings.find((r) => r.orderId === recentOrderId);
  assert.equal(given.direction, 'given_by_me', kind);
  assert.equal(given.stars, 1, kind);

  // No automatic penalty/notification/audit leak from the blind low rating.
  assert.equal(sqlite.prepare('SELECT COUNT(*) c FROM notifications WHERE user_id=? AND order_id=?')
    .get(captain.user.id, recentOrderId).c, 0, kind);
  assert.equal(sqlite.prepare('SELECT COUNT(*) c FROM trust_incidents WHERE user_id=?').get(captain.user.id).c, 0, kind);
  assert.equal(sqlite.prepare('SELECT COUNT(*) c FROM fraud_flags WHERE user_id=?').get(captain.user.id).c, 0, kind);
  const captainRow = sqlite.prepare(`SELECT status,trust_probation_until,trust_restriction,
    order_suspended_until,trust_order_suspended_until FROM users WHERE id=?`).get(captain.user.id);
  assert.deepEqual({ ...captainRow }, {
    status: 'active', trust_probation_until: null, trust_restriction: 'none',
    order_suspended_until: null, trust_order_suspended_until: null,
  }, kind);
  const audit = sqlite.prepare(`SELECT metadata FROM audit_log WHERE entity='rating' AND entity_id=?`).get(recentOrderId);
  assert.equal(String(audit.metadata).includes(secretComment), false, kind);
  assert.equal(String(audit.metadata).includes('stars'), false, kind);

  // A legacy/manipulated rating attached to a non-completed order never
  // enters stats, trust, ranking or export: completed orders only.
  const cancelledOrderId = `${prefix}-cancelled-rated`;
  sqlite.prepare(`INSERT INTO orders(id,customer_id,captain_id,type,place_name,pickup_address,dropoff_address,
      details,purchase_estimate,proposed_fare,status,created_at,updated_at,completed_at)
    VALUES(?,?,?,'purchase','محل','أ','ب','غرض',100,50,'cancelled',?,?,?)`)
    .run(cancelledOrderId, customer.user.id, captain.user.id, isoDaysAgo(30), isoDaysAgo(30), isoDaysAgo(30));
  sqlite.prepare(`INSERT INTO ratings(id,order_id,rater_id,ratee_id,stars,tags,comment,created_at)
    VALUES(?,?,?,?,5,'[]','لا يجب أن يحتسب',?)`)
    .run(`${prefix}-cancelled-rating`, cancelledOrderId, customer.user.id, captain.user.id, isoDaysAgo(30));

  // Second rating reveals both at once.
  const second = await rate(recentOrderId, captain.token, { stars: 5, tags: ['وضوح التفاصيل'] });
  assert.equal(second.status, 201, JSON.stringify(second.data));
  assert.equal(second.data.myRatingSubmitted, true, kind);
  const captainAfter = await req('/api/me', { token: captain.token });
  assert.equal(captainAfter.data.user.stats.ratingsCount, 1, kind);
  assert.equal(captainAfter.data.user.stats.averageRating, 1, kind);
  assert.equal(captainAfter.data.user.trust.ratingsCount, 1, kind);
  const customerAfter = await req('/api/me', { token: customer.token });
  // Customer also has the aged order's counterpart still unrated, so only
  // the newly revealed captain->customer rating counts for the customer.
  assert.equal(customerAfter.data.user.stats.ratingsCount, 1, kind);
  assert.equal(customerAfter.data.user.stats.averageRating, 5, kind);
  const rankingAfter = await rankingCaptain();
  assert.equal(rankingAfter.stats.ratingsCount, 1, kind);
  // Public average needs a minimum sample: count is shown, average is not
  // presented from a single revealed rating.
  assert.equal(rankingAfter.stats.averageRating, null, kind);
  assert.equal(rankingAfter.trust.adjustedRating, null, kind);
  const captainExportAfter = await req('/api/me/export', { token: captain.token });
  assert.equal(captainExportAfter.data.ratings.filter((r) => r.orderId === recentOrderId).length, 2, kind);
  assert.equal(captainExportAfter.data.ratings.some((r) => r.orderId === cancelledOrderId), false, kind);
  for (const row of captainExportAfter.data.ratings) {
    assert.equal('raterId' in row, false, kind);
    assert.equal('rater_id' in row, false, kind);
    assert.equal('raterName' in row, false, kind);
  }

  // Revealed low rating still creates no incident/flag/probation/suspension.
  assert.equal(sqlite.prepare('SELECT COUNT(*) c FROM trust_incidents WHERE user_id=?').get(captain.user.id).c, 0, kind);
  assert.equal(sqlite.prepare('SELECT COUNT(*) c FROM fraud_flags WHERE user_id=?').get(captain.user.id).c, 0, kind);
  const captainRowAfter = sqlite.prepare(`SELECT status,trust_probation_until,trust_restriction,
    order_suspended_until,trust_order_suspended_until FROM users WHERE id=?`).get(captain.user.id);
  assert.deepEqual({ ...captainRowAfter }, { ...captainRow }, kind);
}

test('rating domain: 7-day deadline/reveal boundary and comment/tags limits', () => {
  const completed = '2026-12-24T10:00:00.000Z';
  assert.equal(domain.RATING_WINDOW_DAYS, 7);
  assert.equal(domain.ratingDeadline(completed), '2026-12-31T10:00:00.000Z');
  assert.equal(domain.isRatingRevealed(completed, 1, new Date('2026-12-31T09:59:59.999Z')), false);
  assert.equal(domain.isRatingRevealed(completed, 1, new Date('2026-12-31T10:00:00.000Z')), true);
  assert.equal(domain.isRatingRevealed(completed, 2, new Date(completed)), true);
  assert.equal(domain.validateRatingInput({ stars: 5, comment: 'ن'.repeat(500) }).ok, true);
  assert.equal(domain.validateRatingInput({ stars: 5, comment: 'ن'.repeat(501) }).ok, false);
  assert.equal(domain.validateRatingInput({ stars: 5, tags: domain.RATING_ALLOWED_TAGS }).ok, true);
  assert.equal(domain.validateRatingInput({ stars: 5, tags: [...domain.RATING_ALLOWED_TAGS, 'الالتزام'] }).ok, false);
});

test('Node rating fairness: blind first rating, window, bounds, no automatic penalty', async (t) => {
  await scenario('node', t);
});

test('Worker rating fairness: blind first rating, window, bounds, no automatic penalty', async (t) => {
  await scenario('worker', t);
});

test('rating UI uses myRatingSubmitted and the 7-day blind window without counterpart state', () => {
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  const form = app.slice(app.indexOf('function ratingComplaintForms(order)'), app.indexOf('function orderCard(order'));
  assert.match(form, /order\.myRatingSubmitted/);
  assert.match(form, /order\.ratingWindowEndsAt/);
  assert.match(form, /maxlength="500"/);
  assert.match(form, /7 أيام/);
  assert.doesNotMatch(form, /counterpart|otherRating|ratingSubmittedBy/);
});
