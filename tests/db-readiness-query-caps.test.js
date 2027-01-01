'use strict';
// DB-05/DB-11/DB-12 regression: honest readiness, constant query counts for
// rankings + order lists, no expiry writes on read paths, and the local
// migration/bootstrap contract (no production apply anywhere here).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const now = () => new Date().toISOString();

function fakeD1(sqlite, counter = { queries: 0, writes: 0 }) {
  const prepare = (sql) => {
    let params = [];
    const statement = {
      bind(...values) { params = values.map((v) => (v === undefined ? null : v)); return statement; },
      async first() { counter.queries += 1; return sqlite.prepare(sql).get(...params) || null; },
      async all() { counter.queries += 1; return { results: sqlite.prepare(sql).all(...params) }; },
      async run() {
        counter.queries += 1;
        if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) counter.writes += 1;
        const r = sqlite.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(r.changes || 0) } };
      },
      _sql: sql,
      _run() {
        counter.queries += 1;
        if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) counter.writes += 1;
        const r = sqlite.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(r.changes || 0) } };
      },
    };
    return statement;
  };
  return {
    prepare,
    async batch(statements) {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const out = statements.map((s) => s._run());
        sqlite.exec('COMMIT');
        return out;
      } catch (error) { sqlite.exec('ROLLBACK'); throw error; }
    },
  };
}

async function workerRequest(sqlite, pathname, { env = {}, counter, token } = {}) {
  const worker = await import('../worker/src/index.js');
  const response = await worker.default.fetch(
    new Request(`https://api.example.test${pathname}`, {
      headers: { Origin: 'https://ingobia.pages.dev',
        ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    }),
    { DB: fakeD1(sqlite, counter), ENVIRONMENT: 'production',
      DELIVERY_CODE_SECRET: 'test-delivery-secret-123456', ...env },
  );
  return { status: response.status, data: await response.json() };
}

function freshSchemaDb(mutate) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(read('worker/schema.sql'));
  if (mutate) sqlite.exec(mutate);
  return sqlite;
}

test('DB-05: readiness fails on every audited schema mutilation', async () => {
  const clean = await workerRequest(freshSchemaDb(), '/api/readiness');
  assert.equal(clean.status, 200, JSON.stringify(clean.data));
  assert.equal(clean.data.schema, undefined, 'C-11: schema detail is staff-only');

  const mutilations = {
    'unique index on wrong columns':
      "DROP INDEX idx_offers_one_pending; CREATE UNIQUE INDEX idx_offers_one_pending ON offers(id)",
    'partial predicate dropped':
      'DROP INDEX idx_offers_one_pending; CREATE UNIQUE INDEX idx_offers_one_pending ON offers(order_id, captain_id)',
    'ride columns dropped':
      'ALTER TABLE orders DROP COLUMN passenger_count; ALTER TABLE orders DROP COLUMN stops; ALTER TABLE orders DROP COLUMN vehicle_preference',
    'fee_tiers gutted': 'ALTER TABLE fee_tiers DROP COLUMN fee',
    'users identity columns dropped':
      'ALTER TABLE users DROP COLUMN password_hash; ALTER TABLE users DROP COLUMN name',
    'team-task idempotency index dropped': 'DROP INDEX idx_team_tasks_idempotency',
    'non-unique critical index':
      'DROP INDEX idx_delivery_codes_one_active; CREATE INDEX idx_delivery_codes_one_active ON delivery_confirmation_codes(order_id)',
  };
  for (const [label, sql] of Object.entries(mutilations)) {
    const result = await workerRequest(freshSchemaDb(sql), '/api/readiness');
    assert.equal(result.status, 503, `${label}: ${JSON.stringify(result.data)}`);
    assert.equal(result.data.schema, undefined, label);
  }

  const noSecret = await workerRequest(freshSchemaDb(), '/api/readiness',
    { env: { DELIVERY_CODE_SECRET: '' } });
  assert.equal(noSecret.status, 503, 'missing delivery secret is not ready');
  assert.equal(noSecret.data.deliveryCodeConfigured, undefined, 'C-11: staff-only');
  assert.equal(noSecret.data.schema, undefined);
});

test('migrations: bootstrap contract is explicit and reproducible locally', () => {
  const migrationFiles = fs.readdirSync(path.join(root, 'worker/migrations'))
    .filter((f) => f.endsWith('.sql')).sort();

  // From scratch the historical migrations cannot bootstrap: 0001 needs a
  // users table that no migration creates. This is the documented gap that
  // production reconciliation must settle; the test pins it so nobody
  // "fixes" it by blindly applying files to production.
  const scratch = new DatabaseSync(':memory:');
  assert.throws(() => {
    for (const file of migrationFiles) {
      scratch.exec(fs.readFileSync(path.join(root, 'worker/migrations', file), 'utf8'));
    }
  }, /no such table/i, 'migrations alone are not a bootstrap');

  // The supported local bootstrap is worker/schema.sql, and it is
  // idempotent: applying it twice yields the same 42-table schema
  // (40 + C-20 deleted_identity_hashes + P1 rank_history).
  const boot = new DatabaseSync(':memory:');
  boot.exec(read('worker/schema.sql'));
  boot.exec(read('worker/schema.sql'));
  const tables = boot.prepare(
    "SELECT COUNT(*) c FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").get().c;
  assert.equal(tables, 42);
  assert.deepEqual(boot.prepare('PRAGMA foreign_key_check').all(), []);

  // Historical migrations over the bootstrap fail on duplicate columns:
  // they are a record of how production evolved, not a replay script.
  assert.throws(() => {
    for (const file of migrationFiles) {
      boot.exec(fs.readFileSync(path.join(root, 'worker/migrations', file), 'utf8'));
    }
  }, /duplicate column|already exists/i);

  // Node init on an existing file database is also idempotent (twice).
  const { createApp } = require('../src/server');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-boot-'));
  try {
    const dbPath = path.join(dir, 'app.db');
    const first = createApp({ dbPath });
    first.db.close();
    const second = createApp({ dbPath });
    const nodeTables = second.db.prepare(
      "SELECT COUNT(*) c FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").get().c;
    assert.equal(nodeTables, 42);
    second.db.close();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

let phoneSeq = 1000000;
function seedUser(sqlite, id, role, name = id) {
  phoneSeq += 1;
  sqlite.prepare(`INSERT INTO users(id,role,name,phone,password_hash,status,verification_status,gender,created_at)
    VALUES(?,?,?,?,?,'active','verified','male',?)`)
    .run(id, role, name, `010${phoneSeq}`, 'x', now());
}
function seedOrder(sqlite, id, customerId, captainId, status = 'completed') {
  sqlite.prepare(`INSERT INTO orders(id,customer_id,captain_id,type,place_name,pickup_address,dropoff_address,
      details,purchase_estimate,proposed_fare,final_fare,status,created_at,updated_at,completed_at)
    VALUES(?,?,?,'purchase','مكان','استلام','توصيل','غرض',100,60,60,?,?,?,?)`)
    .run(id, customerId, captainId, status, now(), now(), status === 'completed' ? now() : null);
}

test('DB-11: rankings use a constant query count regardless of user count', async (t) => {
  const sqlite = freshSchemaDb();
  // 3 eligible captains (50 distinct customers each) + 300 ineligible users.
  for (let c = 0; c < 3; c += 1) {
    seedUser(sqlite, `cap${c}`, 'captain', `كابتن ${c}`);
    for (let i = 0; i < 50; i += 1) {
      seedUser(sqlite, `cust${c}x${i}`, 'customer');
      seedOrder(sqlite, `ord${c}x${i}`, `cust${c}x${i}`, `cap${c}`);
    }
  }
  for (let i = 0; i < 300; i += 1) seedUser(sqlite, `idle${i}`, i % 2 ? 'captain' : 'customer');

  const counter = { queries: 0, writes: 0 };
  const db = fakeD1(sqlite, counter);
  const worker = await import('../worker/src/index.js');
  const env = { DB: db, ENVIRONMENT: 'production', DELIVERY_CODE_SECRET: 'test-delivery-secret-123456' };
  const get = async (pathname) => {
    const r = await worker.default.fetch(new Request(`https://api.example.test${pathname}`,
      { headers: { Origin: 'https://ingobia.pages.dev' } }), env);
    return { status: r.status, data: await r.json() };
  };
  await get('/api/config'); // warm ensureSeedData (memoized per binding)
  counter.queries = 0;
  const captains = await get('/api/rankings/captains');
  assert.equal(captains.status, 200, JSON.stringify(captains.data));
  assert.equal(captains.data.captains.length, 3);
  t.diagnostic(`captain rankings queries=${counter.queries}`);
  assert.ok(counter.queries <= 15, `captain rankings used ${counter.queries} queries`);

  counter.queries = 0;
  const customers = await get('/api/rankings/customers');
  assert.equal(customers.status, 200, JSON.stringify(customers.data));
  assert.ok(counter.queries <= 15, `customer rankings used ${counter.queries} queries`);
  for (const row of customers.data.customers) {
    assert.equal(row.phone, undefined);
    assert.equal(row.email, undefined);
  }

  // EXPLAIN: the eligibility aggregate rides the completed-orders index.
  const plan = sqlite.prepare(`EXPLAIN QUERY PLAN
    SELECT captain_id, customer_id, COUNT(*) c FROM orders
    WHERE status='completed' AND captain_id IS NOT NULL GROUP BY captain_id, customer_id`)
    .all().map((r) => r.detail).join(' | ');
  assert.match(plan, /idx_orders_completed_captain_customer/, plan);
});

test('DB-12: order list is constant-query and reading never writes expiry', async (t) => {
  const sqlite = freshSchemaDb();
  seedUser(sqlite, 'owner1', 'customer', 'صاحب الطلبات');
  for (let c = 0; c < 3; c += 1) seedUser(sqlite, `offcap${c}`, 'captain');
  const past = new Date(Date.now() - 60000).toISOString();
  for (let i = 0; i < 50; i += 1) {
    seedOrder(sqlite, `list${i}`, 'owner1', null, 'offers_available');
    for (let c = 0; c < 3; c += 1) {
      sqlite.prepare(`INSERT INTO offers(id,order_id,captain_id,kind,fare,status,idempotency_key,expires_at,created_at,updated_at)
        VALUES(?,?,?,'negotiate',70,'pending',?,?,?,?)`)
        .run(`off${i}x${c}`, `list${i}`, `offcap${c}`, `key${i}x${c}`, past, now(), now());
    }
  }
  // One delivered order with an expired-but-still-active delivery code.
  seedUser(sqlite, 'delcap', 'captain');
  seedOrder(sqlite, 'delivered1', 'owner1', 'delcap', 'delivered');
  sqlite.prepare(`INSERT INTO delivery_confirmation_codes
      (id,order_id,customer_id,captain_id,code_hash,code_salt,hash_algo,status,attempts,max_attempts,expires_at,created_at,updated_at)
    VALUES('dcc1','delivered1','owner1','delcap','h','s','hmac-sha256','active',0,5,?,?,?)`)
    .run(past, now(), now());

  const token = 'list-test-token-1234567890';
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const future = new Date(Date.now() + 86400000).toISOString();
  sqlite.prepare(`INSERT INTO sessions(token_hash,user_id,expires_at,created_at,active_role,last_seen_at,session_id)
    VALUES(?,'owner1',?,?,'customer',?,'sess-list-1')`).run(tokenHash, future, now(), now());

  const counter = { queries: 0, writes: 0 };
  const db = fakeD1(sqlite, counter);
  const worker = await import('../worker/src/index.js');
  const env = { DB: db, ENVIRONMENT: 'production', DELIVERY_CODE_SECRET: 'test-delivery-secret-123456' };
  const get = async (pathname) => {
    const r = await worker.default.fetch(new Request(`https://api.example.test${pathname}`,
      { headers: { Origin: 'https://ingobia.pages.dev', Authorization: `Bearer ${token}` } }), env);
    return { status: r.status, data: await r.json() };
  };
  await get('/api/config');
  counter.queries = 0; counter.writes = 0;
  const mine = await get('/api/orders/mine?limit=100');
  assert.equal(mine.status, 200, JSON.stringify(mine.data).slice(0, 400));
  assert.equal(mine.data.orders.length, 51);
  t.diagnostic(`order list queries=${counter.queries} writes=${counter.writes}`);
  assert.ok(counter.queries <= 25, `order list used ${counter.queries} queries for 50 orders x 3 offers`);
  assert.equal(counter.writes, 0, 'reading the list must not write');
  const withOffers = mine.data.orders.find((o) => o.id === 'list0');
  assert.equal(withOffers.offers.length, 3);
  assert.equal(withOffers.offers[0].status, 'expired', 'expiry is displayed from expires_at');
  assert.equal(sqlite.prepare("SELECT status FROM offers WHERE id='off0x0'").get().status,
    'pending', 'stored offer is untouched until cron/mutation persists expiry');

  const delivered = mine.data.orders.find((o) => o.id === 'delivered1')
    || (await get('/api/orders/delivered1')).data.order;
  assert.equal(delivered.deliveryConfirmation.status, 'expired');
  assert.equal(sqlite.prepare("SELECT status FROM delivery_confirmation_codes WHERE id='dcc1'").get().status,
    'active', 'stored code is untouched by the read');
});
