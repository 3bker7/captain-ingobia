'use strict';
// v2 contact phone after offer acceptance only. The server already
// masks phones in the order DTO (Node+Worker): no captain phone/email
// before acceptance, counterpart phone only for the order owner and
// the assigned captain while active, hidden again after completion or
// cancellation. v2 customer status never showed the captain phone and
// captain work showed the customer phone as plain text; this slice
// adds call cards on the existing order routes only, no bulk copy and
// no phone in a page URL or log (tel: is the call action itself).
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
const parity = fs.readFileSync(path.join(root, 'docs/V2-PARITY-AUDIT-AR.md'), 'utf8');

test('v2 contact UI: call card only from server phone, honest hidden states', () => {
  const block = app.slice(app.indexOf('var CONTACT_ACTIVE'),
    app.indexOf('function offersHtml'));
  // Real server active stages matched literally; terminal never calls.
  for (const status of ['captain_selected', 'en_route_pickup', 'arrived_pickup',
    'awaiting_price_approval', 'purchased_or_received', 'en_route_customer',
    'delivered']) {
    assert.ok(block.includes(`'${status}'`), status);
  }
  assert.ok(block.includes("'completed'") && block.includes("'cancelled'"));
  // Own order only, validated phone, tel: call action, no storage/log.
  assert.match(block, /isOwnCustomerOrder\(order\)/);
  assert.match(block, /validContactPhone/);
  assert.ok(block.includes('href="tel:'));
  assert.ok(!/localStorage|console\.|location\./.test(block));
  assert.ok(!/email/.test(block));
  // Customer status renders the card; captain work calls customer,
  // passenger and recipient only from fields the server sent.
  assert.ok(app.includes('customerContactHtml(order)'));
  assert.ok(app.includes("'contact.callCustomer'"));
  assert.ok(app.includes('order.passengerPhone'));
  assert.ok(app.includes('order.recipientPhone'));
  // Plain copy: before acceptance, hidden after end, unavailable, help.
  assert.match(copy['contact.beforeAccept'], /الرقم هيظهر بعد ما تقبل عرض/);
  assert.match(copy['contact.hiddenAfterEnd'], /الرقم اتخفى/);
  assert.match(copy['contact.helpA'], /بعد ما الكابتن يتختار/);
  assert.match(copy['contact.unavailable'], /مش متاح دلوقتي/);
  assert.equal(copy['contact.callCaptain'], 'اتصل بالكابتن');
  // Touch target >= 48px.
  assert.match(css, /\.contact-card \.contact-call\{min-height:52px/);
  assert.match(parity, /رقم التواصل بعد قبول العرض.*موجود/);
});

let sequence = 0;
async function scenario(world) {
  const { req, register, sqlite } = world;
  sequence += 1;
  const customer = await register('customer', `عميل تواصل ${sequence}`);
  const other = await register('customer', `عميل غريب ${sequence}`);
  const captain = await register('captain', `كابتن تواصل ${sequence}`);
  const rival = await register('captain', `كابتن منافس ${sequence}`);
  const now = new Date().toISOString();
  const insertOrder = sqlite.prepare(`INSERT INTO orders
    (id,customer_id,captain_id,type,place_name,pickup_address,dropoff_address,details,
     purchase_estimate,proposed_fare,final_fare,status,passenger_phone,
     recipient_phone,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const base = `ct-${sequence}-`;
  insertOrder.run(`${base}open`, customer.user.id, null, 'ride', '', 'أ', 'ب', '',
    0, 80, null, 'offers_available', '01011111111', null, now, now);
  insertOrder.run(`${base}active`, customer.user.id, captain.user.id, 'ride', '',
    'أ', 'ب', '', 0, 80, 80, 'en_route_pickup', '01022222222',
    '01033333333', now, now);
  insertOrder.run(`${base}done`, customer.user.id, captain.user.id, 'ride', '',
    'أ', 'ب', '', 0, 80, 80, 'completed', '01022222222', null, now, now);
  insertOrder.run(`${base}cancelled`, customer.user.id, captain.user.id, 'ride', '',
    'أ', 'ب', '', 0, 80, 80, 'cancelled', '01022222222', null, now, now);
  sqlite.prepare(`INSERT INTO offers
    (id,order_id,captain_id,kind,fare,status,idempotency_key,created_at,updated_at)
    VALUES(?,?,?,'accept',80,'pending',?,?,?)`)
    .run(`${base}offer`, `${base}open`, captain.user.id,
      `${base}offer-key`, now, now);

  // Guest gets nothing.
  const guest = await req(`/api/orders/${base}active`);
  assert.equal(guest.status, 401, JSON.stringify(guest.data));

  // Before acceptance: offer captain carries no phone or email at all.
  const open = await req(`/api/orders/${base}open`, { token: customer.token });
  assert.equal(open.status, 200, JSON.stringify(open.data));
  assert.equal(open.data.order.captain, null);
  assert.equal(open.data.order.offers.length, 1);
  const offerCaptain = open.data.order.offers[0].captain;
  assert.ok(!('phone' in offerCaptain), 'no captain phone before acceptance');
  assert.ok(!JSON.stringify(open.data).includes('@example.test'),
    'no email before acceptance');

  // Active: owner sees assigned captain phone; assigned captain sees
  // customer + passenger + recipient phones. No emails either way.
  const activeCustomer = await req(`/api/orders/${base}active`,
    { token: customer.token });
  assert.equal(activeCustomer.status, 200, JSON.stringify(activeCustomer.data));
  assert.equal(activeCustomer.data.order.captain.phone, captain.user.phone);
  assert.ok(!JSON.stringify(activeCustomer.data).includes('@example.test'));
  const activeCaptain = await req(`/api/orders/${base}active`,
    { token: captain.token });
  assert.equal(activeCaptain.status, 200, JSON.stringify(activeCaptain.data));
  assert.equal(activeCaptain.data.order.customer.phone, customer.user.phone);
  assert.equal(activeCaptain.data.order.passengerPhone, '01022222222');
  assert.equal(activeCaptain.data.order.recipientPhone, '01033333333');
  assert.ok(!JSON.stringify(activeCaptain.data).includes('@example.test'));

  // Strangers: another customer and an unassigned captain get no phone.
  const stranger = await req(`/api/orders/${base}active`, { token: other.token });
  assert.ok(stranger.status === 403 ||
    !JSON.stringify(stranger.data).includes(captain.user.phone),
  JSON.stringify(stranger.data));
  const rivalView = await req(`/api/orders/${base}active`, { token: rival.token });
  assert.ok(!JSON.stringify(rivalView.data).includes(customer.user.phone),
    JSON.stringify(rivalView.data));
  assert.ok(!JSON.stringify(rivalView.data).includes('01022222222'));

  // After completion/cancellation the counterpart phone is hidden again.
  for (const suffix of ['done', 'cancelled']) {
    const ended = await req(`/api/orders/${base}${suffix}`,
      { token: customer.token });
    assert.equal(ended.status, 200, JSON.stringify(ended.data));
    assert.equal(ended.data.order.captain.phone, undefined, suffix);
    const endedCaptain = await req(`/api/orders/${base}${suffix}`,
      { token: captain.token });
    assert.equal(endedCaptain.status, 200, JSON.stringify(endedCaptain.data));
    assert.equal(endedCaptain.data.order.customer.phone, undefined, suffix);
    assert.equal(endedCaptain.data.order.passengerPhone, null, suffix);
  }
}

async function nodeWorld(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-v2-contact-'));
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
        phone: `010${String(88000000 + sequence)}`,
        email: `v2contact-${sequence}@example.test`,
        password: 'test-password-123',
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
    DB: db, ADMIN_EMAIL: 'admin@v2contact.test',
    ADMIN_PASSWORD: 'test-admin-password-123',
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
        phone: `010${String(88000000 + sequence)}`,
        email: `v2contact-${sequence}@example.test`,
        password: 'test-password-123',
      },
    });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    return result.data;
  };
  return { req, register, sqlite: db.sqlite };
}

test('v2 contact server: Node phone only after acceptance, hidden after end', async (t) => {
  await scenario(await nodeWorld(t));
});

test('v2 contact server: Worker phone only after acceptance, hidden after end', async () => {
  await scenario(await workerWorld());
});
