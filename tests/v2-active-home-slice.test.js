'use strict';
// v2 active-order-first home slice: the current site leads the home
// with the running order, v2 home was marketing for everyone. This
// adds the card on the existing /api/orders/mine route only. Loading
// or failure never means «no order»; only a successful empty answer
// hides the section. The card is sanitized before state: a customer
// card carries no captain fee/phone/email, a captain card carries no
// extra customer data. No card is built from local/stale data.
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

test('v2 active home UI: first on home, honest states, sanitized card', () => {
  const block = app.slice(app.indexOf('var ACTIVE_HOME_STATUSES'),
    app.indexOf('function supportBoxHtml'));
  // Existing route only, fresh server answer, account+role bound.
  assert.ok(block.includes("api('/api/orders/mine?limit=30')"));
  assert.match(block, /ownerKey/);
  assert.ok(!/localStorage/.test(block.replace(/localStorage\.getItem\('s'\)/g, '')));
  // Server statuses matched literally; terminal/unknown never carded.
  for (const status of ['published', 'offers_available', 'negotiating',
    'awaiting_customer_approval', 'captain_selected', 'en_route_pickup',
    'arrived_pickup', 'awaiting_price_approval', 'purchased_or_received',
    'en_route_customer', 'delivered', 'disputed']) {
    assert.ok(block.includes(`'${status}'`), status);
  }
  assert.ok(!block.includes("'completed'") && !block.includes("'cancelled'"));
  // Sanitized before state: no fee, phone, email or passenger data.
  assert.ok(!/platformFee|phone|email|passenger|recipient/.test(block));
  // Own order only: customer party or assigned captain party.
  assert.match(block, /order\.customer && String\(order\.customer\.id\)/);
  assert.match(block, /order\.captain && String\(order\.captain\.id\)/);
  // Loading/failure are not «no order»; empty success hides the section.
  assert.match(copy['activeHome.loading'], /جاري التحميل، يرجى الانتظار/);
  assert.match(copy['activeHome.errorSub'], /مش معناه إن مفيش طلب/);
  assert.ok(block.includes('activeHomeRetry'));
  assert.ok(block.includes('activeHome.stale'));
  assert.match(block, /s\.rows && !s\.rows\.length && !s\.loading && !s\.error/);
  // Help «؟», open + chat actions, captain opens work, customer status.
  assert.match(copy['activeHome.helpA'], /حالته من الخادم/);
  assert.ok(block.includes('data-active-open') && block.includes('data-active-chat'));
  assert.ok(block.includes('openWork()') && block.includes('openStatus('));
  assert.ok(block.includes('openChat('));
  // First thing on home, before the marketing copy.
  assert.ok(index.indexOf('id="activeOrderRegion"') <
    index.indexOf('data-copy="home.previewNote"'));
  // Touch targets >=48px.
  assert.match(css, /\.active-home \.retry-btn\{min-height:48px\}/);
  assert.match(css, /#activeOrderRegion \.ghost-btn\.small\{min-height:48px\}/);
  assert.match(parity, /طلب نشط أولًا في الرئيسية.*موجود/);
});

let sequence = 0;
async function scenario(world) {
  const { req, register, sqlite } = world;
  sequence += 1;
  const customer = await register('customer', `عميل نشط ${sequence}`);
  const other = await register('customer', `عميل تاني ${sequence}`);
  const captain = await register('captain', `كابتن نشط ${sequence}`);
  const now = new Date().toISOString();
  const insert = sqlite.prepare(`INSERT INTO orders
    (id,customer_id,captain_id,type,place_name,pickup_address,dropoff_address,details,
     purchase_estimate,proposed_fare,final_fare,status,platform_fee,standard_platform_fee,
     created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  insert.run(`ah-open-${sequence}`, customer.user.id, null, 'purchase', 'محل',
    'من هنا', 'لهناك', 'غرض', 200, 50, null, 'published', null, null, now, now);
  insert.run(`ah-assigned-${sequence}`, customer.user.id, captain.user.id, 'ride',
    '', 'نقطة أ', 'نقطة ب', '', 0, 80, 80, 'en_route_pickup', 8, 8, now, now);
  insert.run(`ah-done-${sequence}`, customer.user.id, captain.user.id, 'ride',
    '', 'نقطة أ', 'نقطة ب', '', 0, 80, 80, 'completed', 8, 8, now, now);

  // Guest cannot read anyone's orders.
  const guest = await req('/api/orders/mine?limit=30');
  assert.equal(guest.status, 401, JSON.stringify(guest.data));

  // Customer sees own orders (client cards only the active ones).
  const mine = await req('/api/orders/mine?limit=30', { token: customer.token });
  assert.equal(mine.status, 200, JSON.stringify(mine.data));
  const ids = mine.data.orders.map((o) => o.id);
  assert.ok(ids.includes(`ah-open-${sequence}`));
  assert.ok(ids.includes(`ah-assigned-${sequence}`));
  const assigned = mine.data.orders.find((o) => o.id === `ah-assigned-${sequence}`);
  assert.equal(assigned.status, 'en_route_pickup');
  assert.equal(assigned.captain.id, captain.user.id);

  // Another customer never sees them.
  const others = await req('/api/orders/mine?limit=30', { token: other.token });
  assert.equal(others.status, 200, JSON.stringify(others.data));
  assert.ok(!others.data.orders.some((o) => o.id.startsWith('ah-')));

  // Captain sees the assigned order as his party order.
  const work = await req('/api/orders/mine?limit=30', { token: captain.token });
  assert.equal(work.status, 200, JSON.stringify(work.data));
  const his = work.data.orders.find((o) => o.id === `ah-assigned-${sequence}`);
  assert.ok(his, 'assigned order visible to its captain');
  assert.equal(his.customer.id, customer.user.id);
  assert.ok(!work.data.orders.some((o) => o.id === `ah-open-${sequence}`));
}

async function nodeWorld(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-v2-active-'));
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
  const register = async (role, name) => {
    sequence += 1;
    const result = await req('/api/auth/register', {
      method: 'POST',
      body: {
        role, name, gender: 'male',
        phone: `010${String(77000000 + sequence)}`,
        email: `v2active-${sequence}@example.test`,
        password: 'password123',
      },
    });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    return result.data;
  };
  return { req, register, sqlite: new DatabaseSync(dbPath) };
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
    DB: db, ADMIN_EMAIL: 'admin@v2active.test',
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
  const register = async (role, name) => {
    sequence += 1;
    const result = await req('/api/auth/register', {
      method: 'POST',
      body: {
        role, name, gender: 'male',
        phone: `010${String(77000000 + sequence)}`,
        email: `v2active-${sequence}@example.test`,
        password: 'password123',
      },
    });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    return result.data;
  };
  return { req, register, sqlite: db.sqlite };
}

test('v2 active home server: Node own orders only, guest 401', async (t) => {
  await scenario(await nodeWorld(t));
});

test('v2 active home server: Worker own orders only, guest 401', async () => {
  await scenario(await workerWorld());
});
