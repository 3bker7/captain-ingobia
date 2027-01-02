'use strict';
// v2 captain cancel after acceptance reopens the order. Before this
// slice an assigned captain's cancel killed the customer's order and
// the individual reason was sent to the customer. Now, before
// execution starts, the server clears the assignment and fee snapshot
// atomically, closes the accepted offer as captain_cancelled (he
// cannot re-offer), keeps the reason in the internal audit only, and
// tells the customer we are finding another captain. After execution
// started the captain is refused and pointed at support.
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

test('v2 captain cancel UI: reopenable phases only, confirm in card, reason mandatory', () => {
  const block = app.slice(app.indexOf('Captain cancel before execution'),
    app.indexOf('function workStat'));
  for (const status of ['captain_selected', 'en_route_pickup', 'arrived_pickup']) {
    assert.ok(block.includes(`'${status}'`), status);
  }
  assert.ok(block.includes("'work.cancelReopen'"));
  assert.ok(block.includes("'work.cancelReopenConfirm'"));
  assert.ok(block.includes("'work.cancelReopenHelpQ'"));
  assert.ok(block.includes("'work.cancelReasonRequired'"));
  assert.ok(block.includes("'work.cancelStarted'"));
  assert.equal(copy['work.cancelReopen'], 'الغي من عندي');
  assert.match(copy['work.cancelReopenConfirm'], /العميل هيرجع يدور على كابتن تاني/);
  assert.match(copy['work.cancelReasonRequired'], /إلزامي/);
  assert.match(copy['work.cancelStarted'], /الطلب بدأ خلاص\. كلم الدعم/);
  assert.match(copy['work.cancelReopenDone'], /بيدور على كابتن تاني/);
  assert.match(parity, /إلغاء الكابتن بعد القبول.*موجود/);
});

let sequence = 0;
async function scenario(world) {
  const { req, register, sqlite } = world;
  sequence += 1;
  const customer = await register('customer', `عميل إعادة فتح ${sequence}`);
  const captain = await register('captain', `كابتن إعادة فتح ${sequence}`);
  sqlite.prepare("UPDATE users SET verification_status='verified' WHERE id=?")
    .run(captain.user.id);
  const now = new Date().toISOString();
  const base = `cr-${sequence}-`;
  const insertOrder = sqlite.prepare(`INSERT INTO orders
    (id,customer_id,captain_id,type,place_name,pickup_address,dropoff_address,details,
     purchase_estimate,proposed_fare,final_fare,standard_platform_fee,status,
     created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  insertOrder.run(`${base}active`, customer.user.id, captain.user.id, 'ride', '',
    'أ', 'ب', '', 0, 80, 80, 8, 'en_route_pickup', now, now);
  insertOrder.run(`${base}started`, customer.user.id, captain.user.id, 'purchase', '',
    'أ', 'ب', '', 100, 80, 80, 8, 'awaiting_price_approval', now, now);
  sqlite.prepare(`INSERT INTO offers
    (id,order_id,captain_id,kind,fare,status,idempotency_key,created_at,updated_at)
    VALUES(?,?,?,'accept',80,'accepted',?,?,?)`)
    .run(`${base}offer`, `${base}active`, captain.user.id,
      `${base}offer-key`, now, now);

  // Reason is mandatory.
  const noReason = await req(`/api/orders/${base}active/cancel`, {
    method: 'POST', token: captain.token, body: { reason: '', category: 'other' },
  });
  assert.equal(noReason.status, 422, JSON.stringify(noReason.data));

  // Captain cancel reopens: published, no captain, fee snapshot cleared.
  const reopened = await req(`/api/orders/${base}active/cancel`, {
    method: 'POST', token: captain.token,
    body: { reason: 'العربية عطلت في الطريق', category: 'captain_unavailable' },
  });
  assert.equal(reopened.status, 200, JSON.stringify(reopened.data));
  assert.equal(reopened.data.order.status, 'published');
  assert.equal(reopened.data.order.captain, null);
  const row = sqlite.prepare('SELECT * FROM orders WHERE id=?').get(`${base}active`);
  assert.equal(row.captain_id, null);
  assert.equal(row.final_fare, null);
  assert.equal(row.standard_platform_fee, null);
  assert.equal(row.cancelled_by, null);
  assert.equal(sqlite.prepare('SELECT status FROM offers WHERE id=?')
    .get(`${base}offer`).status, 'captain_cancelled');

  // Customer is told we are finding another captain, never the reason.
  const note = sqlite.prepare(
    'SELECT body FROM notifications WHERE order_id=? AND user_id=? AND title=?',
  ).get(`${base}active`, customer.user.id, 'بندور على كابتن تاني');
  assert.ok(note, 'customer reopen notification');
  assert.doesNotMatch(note.body, /العربية عطلت/);

  // The same captain cannot re-offer on the order he cancelled.
  const reoffer = await req(`/api/orders/${base}active/offers`, {
    method: 'POST', token: captain.token,
    body: { kind: 'accept', idempotencyKey: `${base}reoffer-key-1` },
  });
  assert.equal(reoffer.status, 409, JSON.stringify(reoffer.data));
  assert.equal(reoffer.data.code, 'captain_cancelled_order');

  // After execution started, captain cancel is refused toward support.
  const started = await req(`/api/orders/${base}started/cancel`, {
    method: 'POST', token: captain.token,
    body: { reason: 'مش هقدر أكمل', category: 'captain_unavailable' },
  });
  assert.equal(started.status, 409, JSON.stringify(started.data));
  assert.equal(started.data.code, 'captain_cancel_started');
  assert.equal(sqlite.prepare('SELECT status FROM orders WHERE id=?')
    .get(`${base}started`).status, 'awaiting_price_approval');

  // Customer cancel still cancels the reopened order for real.
  const byCustomer = await req(`/api/orders/${base}active/cancel`, {
    method: 'POST', token: customer.token,
    body: { reason: 'غيرت رأيي خلاص', category: 'changed_mind' },
  });
  assert.equal(byCustomer.status, 200, JSON.stringify(byCustomer.data));
  assert.equal(byCustomer.data.order.status, 'cancelled');
}

async function nodeWorld(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-v2-reopen-'));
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
        email: `v2reopen-${sequence}@example.test`,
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
    DB: db, ADMIN_EMAIL: 'admin@v2reopen.test',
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
        phone: `010${String(77000000 + sequence)}`,
        email: `v2reopen-${sequence}@example.test`,
        password: 'test-password-123',
      },
    });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    return result.data;
  };
  return { req, register, sqlite: db.sqlite };
}

test('v2 captain cancel reopen (Node): assignment cleared, reason hidden, no re-offer', async (t) => {
  await scenario(await nodeWorld(t));
});

test('v2 captain cancel reopen (Worker): assignment cleared, reason hidden, no re-offer', async () => {
  await scenario(await workerWorld());
});
