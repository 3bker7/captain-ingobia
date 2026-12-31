'use strict';
// Trust/rating audit (Instinct criteria, inspected): ratings belong to the
// role the ratee actually played in that order — stars earned as a customer
// must not lift the same person's captain trust/ranking (or vice versa),
// stars are a strict JSON number, and a small sample cannot outrank a long
// record through the adjusted rating. Distance ordering and hiding the
// customer's public trust from captains were rejected: offers stay
// arrival-ordered and docs/TRUST.md keeps customer trust visible pre-offer.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const domain = require('../src/domain');
const { createApp } = require('../src/server');

const root = path.join(__dirname, '..');
let seq = 99000000;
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
    const env = { DB: db, ADMIN_EMAIL: 'admin@trust-audit.test', ADMIN_PASSWORD: 'admin-password-123' };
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
      body: { role, name: `${role} audit`, phone: phone(), password: 'password123', gender: 'male', ...extra },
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

function insertRating(sqlite, id, orderId, raterId, rateeId, stars, at) {
  sqlite.prepare(`INSERT INTO ratings(id,order_id,rater_id,ratee_id,stars,tags,comment,created_at)
    VALUES(?,?,?,?,?,'[]',NULL,?)`).run(id, orderId, raterId, rateeId, stars, at);
}

for (const kind of ['node', 'worker']) {
  test(`${kind}: ratings count only for the role played in that order`, async (t) => {
    const { req, sqlite, register } = await setup(kind, t);
    const person = await register('captain', { vehicleType: 'taxi', vehiclePlate: 'أ ب ج 123' });
    const otherCaptain = await register('captain', { vehicleType: 'taxi', vehiclePlate: 'د هـ و 456' });
    const customer = await register('customer');
    const old = isoDaysAgo(30);
    // Three revealed 5-star ratings earned AS A CUSTOMER (person ordered,
    // otherCaptain drove and rated them) plus one revealed 4-star rating
    // earned AS A CAPTAIN. Captain stats must see only the 4-star one.
    for (let i = 0; i < 3; i++) {
      const orderId = `${kind}-as-customer-${i}`;
      insertCompletedOrder(sqlite, orderId, person.user.id, otherCaptain.user.id, old);
      insertRating(sqlite, `${kind}-as-customer-rating-${i}`, orderId,
        otherCaptain.user.id, person.user.id, 5, old);
    }
    insertCompletedOrder(sqlite, `${kind}-as-captain`, customer.user.id, person.user.id, old);
    insertRating(sqlite, `${kind}-as-captain-rating`, `${kind}-as-captain`,
      customer.user.id, person.user.id, 4, old);

    const me = await req('/api/me', { token: person.token });
    assert.equal(me.status, 200, JSON.stringify(me.data));
    assert.equal(me.data.user.stats.ratingsCount, 1, kind);
    assert.equal(me.data.user.stats.averageRating, 4, kind);
    assert.equal(me.data.user.trust.ratingsCount, 1, kind);

    // The batch stats path behind the public captain ranking must apply
    // the same role separation: 50 effective captain orders make the
    // person ranking-eligible, and the row still counts one rating.
    const passwordHash = sqlite.prepare('SELECT password_hash FROM users WHERE id=?')
      .get(customer.user.id).password_hash;
    sqlite.exec('BEGIN');
    for (let i = 0; i < 50; i++) {
      const otherId = `${kind}-audit-customer-${i}`;
      sqlite.prepare(`INSERT INTO users(id,role,name,phone,password_hash,gender,created_at)
        VALUES(?,'customer',?,?,?,'male',?)`).run(otherId, `عميل ${i}`, phone(), passwordHash, old);
      insertCompletedOrder(sqlite, `${kind}-audit-history-${i}`, otherId, person.user.id, old);
    }
    sqlite.exec('COMMIT');
    sqlite.prepare("UPDATE users SET verification_status='verified' WHERE id=?").run(person.user.id);
    const ranking = await req('/api/rankings/captains');
    assert.equal(ranking.status, 200, JSON.stringify(ranking.data));
    const row = ranking.data.captains.find((c) => c.id === person.user.id);
    assert.ok(row, `${kind}: captain ranking row exists`);
    assert.equal(row.stats.ratingsCount, 1, kind);
    assert.equal(row.trust.ratingsCount, 1, kind);
  });

  test(`${kind}: stars must be a strict JSON number, no type coercion`, async (t) => {
    const { req, sqlite, register } = await setup(kind, t);
    const customer = await register('customer');
    const captain = await register('captain', { vehicleType: 'taxi', vehiclePlate: 'أ ب ج 123' });
    const orderId = `${kind}-strict-stars`;
    insertCompletedOrder(sqlite, orderId, customer.user.id, captain.user.id, isoDaysAgo(1));
    for (const stars of ['5', true, [5], null]) {
      const r = await req(`/api/orders/${orderId}/rating`, {
        method: 'POST', token: customer.token, body: { stars },
      });
      assert.equal(r.status, 422, `${kind} stars=${JSON.stringify(stars)}`);
    }
    const ok = await req(`/api/orders/${orderId}/rating`, {
      method: 'POST', token: customer.token, body: { stars: 5 },
    });
    assert.equal(ok.status, 201, JSON.stringify(ok.data));
    const duplicate = await req(`/api/orders/${orderId}/rating`, {
      method: 'POST', token: customer.token, body: { stars: 1 },
    });
    assert.equal(duplicate.status, 409, kind);
  });
}

test('adjusted rating: 4.8 from 2 cannot outrank 4.5 from 500', () => {
  const small = domain.trustProfile({
    roleCompletedOrders: 50, ratingsCount: 2, effectiveRatingsCount: 2, ratingSum: 9.6,
  }, 'captain');
  const long = domain.trustProfile({
    roleCompletedOrders: 50, ratingsCount: 500, effectiveRatingsCount: 500, ratingSum: 2250,
  }, 'captain');
  assert.ok(small.adjustedRating < long.adjustedRating,
    `${small.adjustedRating} !< ${long.adjustedRating}`);
  assert.equal(domain.validateRatingInput({ stars: '5' }).ok, false);
  assert.equal(domain.validateRatingInput({ stars: true }).ok, false);
  assert.equal(domain.validateRatingInput({ stars: 5 }).ok, true);
});
