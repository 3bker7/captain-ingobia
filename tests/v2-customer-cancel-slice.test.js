'use strict';
// v2 customer cancel after accepting an offer. The cancel flow already
// existed in v2 and on the server, but the customer's individual reason
// was sent to the assigned captain (and pending captains) in the
// notification and exposed to both parties in the order view. Now the
// reason stays with the canceller and staff; the captain is told the
// order was cancelled with no reason attached. The v2 cancel button
// also fails closed on unknown/started phases (server allowlist).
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
const parity = fs.readFileSync(path.join(root, 'docs/V2-PARITY-AUDIT-AR.md'), 'utf8');

test('v2 customer cancel UI: phase allowlist, confirm in card, reason never to captain', () => {
  const block = app.slice(app.indexOf('Customer cancel after acceptance'),
    app.indexOf('function cancelPanelHtml'));
  for (const status of ['published', 'offers_available', 'negotiating',
    'awaiting_customer_approval', 'captain_selected', 'en_route_pickup',
    'arrived_pickup', 'awaiting_price_approval']) {
    assert.ok(block.includes(`'${status}'`), status);
  }
  assert.ok(!block.includes("'purchased_or_received'"), 'started phase not cancellable');
  assert.ok(app.includes("'close.cancelHelpQ'"));
  assert.match(copy['close.cancelHint'], /مش بيروح للكابتن/);
  assert.match(copy['close.cancelDone'], /من غير سبب/);
  assert.match(copy['close.cancelHelpA'], /النزاع أو الدعم/);
  assert.match(copy['close.cancelHelpB'], /مفيش أجرة ولا رسوم ولا مبلغ إلغاء/);
  assert.match(parity, /إلغاء العميل بعد قبول العرض.*موجود/);
});

let sequence = 0;
async function scenario(world) {
  const { req, register, sqlite } = world;
  sequence += 1;
  const customer = await register('customer', `عميل إلغاء ${sequence}`);
  const captain = await register('captain', `كابتن إلغاء ${sequence}`);
  const stranger = await register('customer', `غريب إلغاء ${sequence}`);
  sqlite.prepare("UPDATE users SET verification_status='verified' WHERE id=?")
    .run(captain.user.id);
  const now = new Date().toISOString();
  const base = `cc-${sequence}-`;
  const insertOrder = sqlite.prepare(`INSERT INTO orders
    (id,customer_id,captain_id,type,place_name,pickup_address,dropoff_address,details,
     purchase_estimate,proposed_fare,final_fare,standard_platform_fee,status,
     created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  insertOrder.run(`${base}active`, customer.user.id, captain.user.id, 'ride', '',
    'أ', 'ب', '', 0, 80, 80, 8, 'captain_selected', now, now);
  insertOrder.run(`${base}started`, customer.user.id, captain.user.id, 'purchase', '',
    'أ', 'ب', '', 100, 80, 80, 8, 'purchased_or_received', now, now);

  // Reason is mandatory; a stranger cannot cancel.
  const noReason = await req(`/api/orders/${base}active/cancel`, {
    method: 'POST', token: customer.token, body: { reason: '', category: 'other' },
  });
  assert.equal(noReason.status, 422, JSON.stringify(noReason.data));
  const byStranger = await req(`/api/orders/${base}active/cancel`, {
    method: 'POST', token: stranger.token,
    body: { reason: 'مش طلبي أصلًا', category: 'other' },
  });
  assert.equal(byStranger.status, 403, JSON.stringify(byStranger.data));

  // After purchase/pickup the customer cancel closes (dispute instead).
  const started = await req(`/api/orders/${base}started/cancel`, {
    method: 'POST', token: customer.token,
    body: { reason: 'غيرت رأيي', category: 'changed_mind' },
  });
  assert.equal(started.status, 409, JSON.stringify(started.data));
  assert.equal(sqlite.prepare('SELECT status FROM orders WHERE id=?')
    .get(`${base}started`).status, 'purchased_or_received');

  // Customer cancels after acceptance: order really cancels, the
  // canceller sees his own reason, the captain never does.
  const cancelled = await req(`/api/orders/${base}active/cancel`, {
    method: 'POST', token: customer.token,
    body: { reason: 'ظروف عائلية خاصة جدًا', category: 'changed_mind' },
  });
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.data));
  assert.equal(cancelled.data.order.status, 'cancelled');
  assert.equal(cancelled.data.order.cancellation.reason, 'ظروف عائلية خاصة جدًا');

  const captainView = await req(`/api/orders/${base}active`, { token: captain.token });
  assert.equal(captainView.status, 200, JSON.stringify(captainView.data));
  assert.equal(captainView.data.order.cancellation.reason, null);
  assert.equal(captainView.data.order.cancellation.category, null);
  assert.doesNotMatch(JSON.stringify(captainView.data), /ظروف عائلية/);

  const note = sqlite.prepare(
    'SELECT body FROM notifications WHERE order_id=? AND user_id=? AND title=?',
  ).get(`${base}active`, captain.user.id, 'اتلغى الطلب');
  assert.ok(note, 'captain cancel notification');
  assert.match(note.body, /العميل لغى الطلب، ومفيش سبب مرفق/);
  assert.doesNotMatch(note.body, /ظروف عائلية/);

  // No fee/points/penalty is decided by cancelling: no trust incident.
  assert.equal(sqlite.prepare(
    'SELECT COUNT(*) c FROM trust_incidents WHERE order_id=?',
  ).get(`${base}active`).c, 0);
}

async function nodeWorld(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-v2-ccancel-'));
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
        email: `v2ccancel-${sequence}@example.test`,
        password: '<redacted>',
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
        const results = statements.map((s) => (Array.isArray(s)
          ? wrap(s[0], s[1] || []).run() : s.run()));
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
    DB: db, ADMIN_EMAIL: 'admin@v2ccancel.test',
    ADMIN_PASSWORD: '<redacted>',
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
        email: `v2ccancel-${sequence}@example.test`,
        password: '<redacted>',
      },
    });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    return result.data;
  };
  return { req, register, sqlite: db.sqlite };
}

test('v2 customer cancel (Node): reason hidden from captain, started phase closed', async (t) => {
  await scenario(await nodeWorld(t));
});

test('v2 customer cancel (Worker): reason hidden from captain, started phase closed', async () => {
  await scenario(await workerWorld());
});
