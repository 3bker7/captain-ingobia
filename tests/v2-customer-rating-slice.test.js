'use strict';
// v2 customer rating of the captain after completion. Rating already
// existed on the server (Node+Worker) and in v2, but the v2 card sent
// on the first tap with no in-card confirmation and no help, and an
// unknown rating window still showed the form. Now: confirm in card,
// help explains real orders only and no money/points effect, unknown
// window fails closed. Server scale stays 1..5 as enforced there.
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

test('v2 customer rating UI: confirm in card, help, unknown window closed', () => {
  const block = app.slice(app.indexOf('function ratingHtml'),
    app.indexOf('function complaintHtml'));
  assert.ok(block.includes("'close.ratingHelpQ'"));
  assert.ok(block.includes('closeRatingConfirm'));
  assert.ok(block.includes('closeRatingBack'));
  assert.match(block, /!isFinite\(ends\)/);
  assert.match(app, /s\.ratingConfirm = true/);
  assert.equal(copy['close.ratingTitle'], 'قيّم الكابتن');
  assert.match(copy['close.ratingHelpA'], /طلبات حقيقية/);
  assert.match(copy['close.ratingHelpB'], /مش بيغيّر فلوس ولا نقاط/);
  assert.match(copy['close.ratingConfirm'], /مرة واحدة/);
  assert.match(copy['close.ratingFailed'], /مش عرفنا نبعت التقييم/);
  assert.match(css, /\.chip\{[^}]*min-height:48px/);
  assert.match(css, /\.close-actions button\{min-height:48px/);
  assert.match(parity, /تقييم العميل للكابتن.*موجود/);
});

let sequence = 0;
async function scenario(world) {
  const { req, register, sqlite } = world;
  sequence += 1;
  const customer = await register('customer', `عميل تقييم ${sequence}`);
  const captain = await register('captain', `كابتن تقييم ${sequence}`);
  const stranger = await register('customer', `غريب تقييم ${sequence}`);
  sqlite.prepare("UPDATE users SET verification_status='verified' WHERE id=?")
    .run(captain.user.id);
  const now = new Date().toISOString();
  const base = `vr-${sequence}-`;
  const insertOrder = sqlite.prepare(`INSERT INTO orders
    (id,customer_id,captain_id,type,place_name,pickup_address,dropoff_address,details,
     purchase_estimate,proposed_fare,final_fare,standard_platform_fee,status,
     created_at,updated_at,completed_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  insertOrder.run(`${base}done`, customer.user.id, captain.user.id, 'ride', '',
    'أ', 'ب', '', 0, 80, 80, 8, 'completed', now, now, now);
  insertOrder.run(`${base}active`, customer.user.id, captain.user.id, 'ride', '',
    'أ', 'ب', '', 0, 80, 80, 8, 'captain_selected', now, now, null);

  const guest = await req(`/api/orders/${base}done/rating`, {
    method: 'POST', body: { stars: 5 },
  });
  assert.equal(guest.status, 401, JSON.stringify(guest.data));
  const byStranger = await req(`/api/orders/${base}done/rating`, {
    method: 'POST', token: stranger.token, body: { stars: 5 },
  });
  assert.equal(byStranger.status, 403, JSON.stringify(byStranger.data));
  const tooEarly = await req(`/api/orders/${base}active/rating`, {
    method: 'POST', token: customer.token, body: { stars: 5 },
  });
  assert.equal(tooEarly.status, 409, JSON.stringify(tooEarly.data));
  for (const stars of [0, 6, 2.5, '5']) {
    const bad = await req(`/api/orders/${base}done/rating`, {
      method: 'POST', token: customer.token, body: { stars },
    });
    assert.equal(bad.status, 422, `${stars}: ${JSON.stringify(bad.data)}`);
  }

  const ledgerBefore = sqlite.prepare(
    'SELECT COUNT(*) c FROM ledger WHERE order_id=?').get(`${base}done`).c;
  const rated = await req(`/api/orders/${base}done/rating`, {
    method: 'POST', token: customer.token,
    body: { stars: 4, tags: [], comment: 'كويس' },
  });
  assert.equal(rated.status, 201, JSON.stringify(rated.data));
  assert.equal(rated.data.myRatingSubmitted, true);
  const again = await req(`/api/orders/${base}done/rating`, {
    method: 'POST', token: customer.token, body: { stars: 5 },
  });
  assert.equal(again.status, 409, JSON.stringify(again.data));
  const view = await req(`/api/orders/${base}done`, { token: customer.token });
  assert.equal(view.data.order.myRatingSubmitted, true);
  assert.equal(sqlite.prepare('SELECT COUNT(*) c FROM ratings WHERE order_id=?')
    .get(`${base}done`).c, 1);
  // No fee/points/penalty effect and no blind-rating leak to the captain.
  assert.equal(sqlite.prepare(
    'SELECT COUNT(*) c FROM ledger WHERE order_id=?').get(`${base}done`).c,
    ledgerBefore);
  assert.equal(sqlite.prepare(
    'SELECT COUNT(*) c FROM trust_incidents WHERE order_id=?')
    .get(`${base}done`).c, 0);
  assert.equal(sqlite.prepare(
    'SELECT COUNT(*) c FROM notifications WHERE order_id=? AND user_id=?')
    .get(`${base}done`, captain.user.id).c, 0);
}

async function nodeWorld(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-v2-rating-'));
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
        email: `v2rating-${sequence}@example.test`,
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
    DB: db, ADMIN_EMAIL: 'admin@v2rating.test',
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
        email: `v2rating-${sequence}@example.test`,
        password: '<redacted>',
      },
    });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    return result.data;
  };
  return { req, register, sqlite: db.sqlite };
}

test('v2 customer rating (Node): completed only, once, no fee/points effect', async (t) => {
  await scenario(await nodeWorld(t));
});

test('v2 customer rating (Worker): completed only, once, no fee/points effect', async () => {
  await scenario(await workerWorld());
});
