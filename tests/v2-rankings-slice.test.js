'use strict';
// v2 captain trust ranking slice: the current site shows «أفضل
// الكباتن» but v2 had no ranking at all. This adds the public list
// on the existing server route only: trust from real completed
// orders, server minimum/order/score, no paid place, and buying
// negotiation points never raises trust or rank.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');

const root = path.join(__dirname, '..');
const copy = require(path.join(root, 'public/v2/copy.js'));
const app = fs.readFileSync(path.join(root, 'public/v2/app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/v2/styles.css'), 'utf8');
const index = fs.readFileSync(path.join(root, 'public/v2/index.html'), 'utf8');
const parity = fs.readFileSync(path.join(root, 'docs/V2-PARITY-AUDIT-AR.md'), 'utf8');

test('v2 rankings UI: public list, honest states, no paid place', () => {
  const block = app.slice(app.indexOf('var rankingsRegion'),
    app.indexOf('/* Legal pages inside v2:'));
  // Existing public route only; no invented score or minimum.
  assert.ok(block.includes("api('/api/rankings/captains')"));
  assert.match(block, /data\.minimumCompletedOrders/);
  assert.ok(!/minimumCompletedOrders\s*=\s*50|RANKING_MIN/.test(block));
  assert.ok(!/phone|email|earnings/.test(block));
  // Entry for guests from home and for signed-in users from account.
  assert.ok(index.includes('id="rankingsBtn"'));
  assert.ok(index.includes('id="rankingsRegion"'));
  assert.match(app, /id="accountRankings"/);
  assert.match(block, /openRankings\('home'\)/);
  // Help «؟»: real orders only, no paid ranking, points do not raise it.
  assert.match(copy['rankings.helpA'], /طلبات خلصت/);
  assert.match(copy['rankings.helpB'], /مفيش ترتيب مدفوع/);
  assert.match(copy['rankings.helpB'], /شراء نقاط التفاوض مش بيرفع الترتيب/);
  // Loading / failure with retry / empty / stale are distinct and honest.
  assert.match(copy['rankings.loading'], /جاري التحميل، يرجى الانتظار/);
  assert.ok(block.includes('rankingsRetry'));
  assert.match(copy['rankings.errorSub'], /مش معناه إن مفيش كباتن/);
  assert.ok(block.includes('rankings.emptyTitle'));
  assert.ok(block.includes('rankings.stale'));
  // Rating average only when the server sends it; score or honest new.
  assert.match(block, /row\.averageRating !== null/);
  assert.ok(block.includes('rankings.ratingWait'));
  assert.ok(block.includes('rankings.trustNew'));
  // Touch targets >=48px and phone-dynamic rows.
  assert.match(css, /\.rank-row\{[^}]*min-height:48px/);
  assert.match(css, /#rankingsRegion \.ghost-btn\{min-height:48px\}/);
  assert.match(parity, /ترتيب الكباتن\/الثقة والرتبة \| موجود/);
});

let sequence = 0;
function seedCompleted(sqlite, captainId, count, prefix) {
  const now = new Date().toISOString();
  const insertUser = sqlite.prepare(`INSERT OR IGNORE INTO users
    (id,role,name,phone,password_hash,status,verification_status,gender,created_at)
    VALUES(?,'customer','seed',?,'x','active','not_required','male',?)`);
  const insertOrder = sqlite.prepare(`INSERT INTO orders
    (id,customer_id,captain_id,type,place_name,pickup_address,dropoff_address,details,
     purchase_estimate,proposed_fare,final_fare,status,platform_fee,standard_platform_fee,
     created_at,updated_at,completed_at)
    VALUES(?,?,?,'purchase','محل','أ','ب','غرض',200,50,50,'completed',10,10,?,?,?)`);
  for (let i = 0; i < count; i += 1) {
    const customerId = `${prefix}-customer-${i}`;
    insertUser.run(customerId, `seed-${prefix}-${i}`, now);
    insertOrder.run(`${prefix}-order-${i}`, customerId, captainId, now, now, now);
  }
}

async function scenario(world) {
  const { req, registerCaptain, sqlite } = world;
  sequence += 1;
  // Seed before the first read: the server caches the public list.
  const eligible = await registerCaptain(`كابتن مؤهل ${sequence}`);
  const below = await registerCaptain(`كابتن لسه ${sequence}`);
  seedCompleted(sqlite, eligible.user.id, 50, `v2rank-ok-${sequence}`);
  seedCompleted(sqlite, below.user.id, 10, `v2rank-low-${sequence}`);

  const listed = await req('/api/rankings/captains');
  assert.equal(listed.status, 200, JSON.stringify(listed.data));
  assert.equal(listed.data.minimumCompletedOrders, 50);
  assert.equal(listed.data.captains.length, 1);
  const row = listed.data.captains[0];
  assert.equal(row.id, eligible.user.id);
  assert.equal(row.stats.completedOrders, 50);
  assert.equal(typeof row.trust.score, 'number');
  // Public DTO only: no phone, email or earnings ever leave the server.
  assert.ok(!('phone' in row) && !('email' in row) && !('earnings' in row));
  assert.ok(!JSON.stringify(row).includes('@'));
}

async function nodeWorld(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-v2-rank-'));
  const dbPath = path.join(dir, 'test.sqlite');
  const server = createApp({ dbPath, allowDevAdminBootstrap: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (route, { method = 'GET', token, body } = {}) => {
    const res = await fetch(base + route, {
      method,
      headers: { 'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
  const registerCaptain = async (name) => {
    sequence += 1;
    const result = await req('/api/auth/register', {
      method: 'POST',
      body: {
        role: 'captain', name, gender: 'male',
        phone: `010${String(66000000 + sequence)}`,
        email: `v2rank-${sequence}@example.test`,
        password: 'password123', vehicleType: 'taxi', vehiclePlate: 'أ ب ج 123',
      },
    });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    return result.data;
  };
  return { req, registerCaptain, sqlite: new DatabaseSync(dbPath) };
}

function createFakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8'));
  const wrap = (sql, params = []) => {
    const stmt = sqlite.prepare(sql);
    return {
      sql, params,
      bind(...next) { return wrap(sql, next); },
      async run() { const r = stmt.run(...params); return { meta: { changes: Number(r.changes) } }; },
      async first() { return stmt.get(...params) || null; },
      async all() { return { results: stmt.all(...params) }; },
    };
  };
  return {
    sqlite,
    prepare: (sql) => wrap(sql),
    async batch(statements) {
      sqlite.exec('BEGIN');
      try {
        const results = statements.map((s) => s.run());
        const resolved = [];
        for (const r of results) resolved.push(await r);
        sqlite.exec('COMMIT');
        return resolved;
      } catch (error) { sqlite.exec('ROLLBACK'); throw error; }
    },
  };
}

async function workerWorld() {
  const worker = (await import('../worker/src/index.js')).default;
  const db = createFakeD1();
  const env = {
    DB: db, ADMIN_EMAIL: 'admin@v2rank.test',
    ADMIN_PASSWORD: 'admin-password-123',
  };
  const req = async (route, { method = 'GET', token, body } = {}) => {
    const res = await worker.fetch(new Request('https://api.example.com' + route, {
      method,
      headers: { 'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    }), env, { waitUntil() {} });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
  const registerCaptain = async (name) => {
    sequence += 1;
    const result = await req('/api/auth/register', {
      method: 'POST',
      body: {
        role: 'captain', name, gender: 'male',
        phone: `010${String(66000000 + sequence)}`,
        email: `v2rank-${sequence}@example.test`,
        password: 'password123', vehicleType: 'taxi', vehiclePlate: 'أ ب ج 123',
      },
    });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    return result.data;
  };
  return { req, registerCaptain, sqlite: db.sqlite };
}

test('v2 rankings server: Node guest list, minimum, public DTO', async (t) => {
  await scenario(await nodeWorld(t));
});

test('v2 rankings server: Worker guest list, minimum, public DTO', async () => {
  await scenario(await workerWorld());
});
