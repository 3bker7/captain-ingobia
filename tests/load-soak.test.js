'use strict';
/*
 * Local load/soak budgets (2026-12-31 software-testing order).
 *
 * Everything here runs on this machine against in-memory SQLite /
 * fake-D1. Numbers are local regression budgets and diagnostics —
 * never production, Cloudflare-quota, or phone claims. No load is
 * sent anywhere external.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const app = read('public/app.js');

const p95 = (samples) => {
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(0.95 * sorted.length) - 1)];
};

test('polling cadence: nothing faster than 15s, daily request budget per role', (t) => {
  const plan = app.slice(app.indexOf('function pollPlan()'), app.indexOf('function schedulePolling'));
  const delays = [...plan.matchAll(/delay: (\d+)/g)].map((m) => Number(m[1]));
  assert.deepEqual(delays, [15000, 20000, 30000, 45000]);
  assert.ok(Math.min(...delays) >= 15000, 'no page may poll faster than 15s');

  // Requests per poll cycle, from the code paths: support = 1 thread/list
  // fetch; home/orders customer = /api/me + /api/orders/mine; captain adds
  // /api/orders/open; admin = /api/me + one dashboard section;
  // profile/notifications = /api/me only. Hidden/offline = 0 (pollPlan
  // returns null and the timer is cancelled).
  const cyclesPerDay = (delayMs) => Math.floor(86400000 / delayMs);
  const budget = {
    supportVisible24h: cyclesPerDay(15000) * 1,
    supportShift8h: Math.floor(8 * 3600000 / 15000) * 1,
    customerHome24h: cyclesPerDay(20000) * 2,
    captainHome24h: cyclesPerDay(20000) * 3,
    admin24h: cyclesPerDay(30000) * 2,
    profile24h: cyclesPerDay(45000) * 1,
  };
  t.diagnostic(`polling daily budget ${JSON.stringify(budget)}`);
  assert.equal(budget.supportVisible24h, 5760);
  assert.equal(budget.supportShift8h, 1920);
  assert.equal(budget.captainHome24h, 12960);
  // The old 8s support cadence cost 10,800/day for one open screen.
  assert.ok(budget.supportVisible24h < Math.floor(86400000 / 8000) * 0.6);

  // Backpressure: consecutive poll failures stretch the tick x2/x4 and
  // success resets; a manual/online resume (delay override) resets too.
  assert.match(app, /const backoff = Math\.min\(4, 2 \*\* pollFailures\);/);
  assert.match(app, /pollFailures = ok \? 0 : Math\.min\(2, pollFailures \+ 1\);/);
  assert.match(app, /if \(delayOverride !== undefined\) pollFailures = 0;/);
  // Bounded retries everywhere: loadMe retries are caller-capped (<=2),
  // never an unbounded loop.
  const retryCaps = [...app.matchAll(/loadMe\(\{ retries: (\d+) \}\)/g)].map((m) => Number(m[1]));
  assert.ok(retryCaps.length > 0 && Math.max(...retryCaps) <= 2, `loadMe retry caps ${retryCaps}`);
});

async function withNode(fn) {
  const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (p, { method = 'GET', token, body } = {}) => {
    const started = performance.now();
    const res = await fetch(base + p, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, headers: res.headers, data, ms: performance.now() - started };
  };
  try { await fn(req, server); } finally { await new Promise((r) => server.close(r)); }
}

let phoneSeq = 70000000;
const nextPhone = () => `010${String(phoneSeq++).padStart(8, '0')}`;
async function register(req, role, extra = {}) {
  const r = await req('/api/auth/register', { method: 'POST', body: {
    role, name: `${role} حمل`, phone: nextPhone(), password: 'password123', gender: 'male', ...extra,
  } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
}

test('local timing budgets: create / list / transition p95 (in-memory SQLite)', async (t) => {
  await withNode(async (req, server) => {
    const customer = await register(req, 'customer');
    const captain = await register(req, 'captain', { vehicleType: 'taxi' });
    server.db.prepare(`UPDATE users SET verification_status='verified', vehicle_type='taxi',
      vehicle_plate='أ ب ج 123' WHERE id=?`).run(captain.user.id);

    const orderBody = {
      type: 'purchase', placeName: 'محل', pickupAddress: 'الزقازيق', dropoffAddress: 'القاهرة',
      pickupLat: 30.5877, pickupLng: 31.502, pickupPinConfirmed: true,
      dropoffLat: 30.0444, dropoffLng: 31.2357, dropoffPinConfirmed: true,
      details: 'غرض', quantity: '1', purchaseEstimate: 100, proposedFare: 60,
    };
    const createMs = [];
    const orderIds = [];
    for (let i = 0; i < 20; i += 1) {
      const r = await req('/api/orders', { method: 'POST', token: customer.token,
        body: { ...orderBody, idempotencyKey: `load-create-${i}` } });
      assert.equal(r.status, 201, JSON.stringify(r.data));
      createMs.push(r.ms); orderIds.push(r.data.order.id);
    }

    const listMs = [];
    for (let i = 0; i < 20; i += 1) {
      const r = await req('/api/orders/mine?limit=30', { token: customer.token });
      assert.equal(r.status, 200);
      assert.equal(r.data.orders.length, 20);
      listMs.push(r.ms);
    }
    const openMs = [];
    for (let i = 0; i < 20; i += 1) {
      const r = await req('/api/orders/open?limit=30', { token: captain.token });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      openMs.push(r.ms);
    }

    // Seed assigned orders directly, then measure real stage transitions.
    const now = new Date().toISOString();
    const seed = server.db.prepare(`INSERT INTO orders(id,customer_id,captain_id,type,place_name,
      pickup_address,dropoff_address,details,purchase_estimate,proposed_fare,final_fare,status,created_at,updated_at)
      VALUES(?,?,?,'purchase','محل','أ','ب','غرض',100,60,60,'captain_selected',?,?)`);
    const transitionMs = [];
    for (let i = 0; i < 20; i += 1) {
      seed.run(`load-stage-${i}`, customer.user.id, captain.user.id, now, now);
      const r = await req(`/api/orders/load-stage-${i}/transition`,
        { method: 'POST', token: captain.token, body: { status: 'en_route_pickup' } });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      transitionMs.push(r.ms);
    }

    const measured = {
      createP95: Math.round(p95(createMs)), listP95: Math.round(p95(listMs)),
      openP95: Math.round(p95(openMs)), transitionP95: Math.round(p95(transitionMs)),
    };
    t.diagnostic(`local p95 ms ${JSON.stringify(measured)}`);
    // Instinct's proposed budgets, applied locally only.
    assert.ok(measured.createP95 <= 800, `create p95 ${measured.createP95}ms`);
    assert.ok(measured.listP95 <= 600, `list p95 ${measured.listP95}ms`);
    assert.ok(measured.openP95 <= 600, `open p95 ${measured.openP95}ms`);
    assert.ok(measured.transitionP95 <= 400, `transition p95 ${measured.transitionP95}ms`);
  });
});

test('concurrent offer acceptance: exactly one winner, no 500s', async (t) => {
  await withNode(async (req, server) => {
    const customer = await register(req, 'customer');
    const order = await req('/api/orders', { method: 'POST', token: customer.token, body: {
      type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب',
      pickupLat: 30.5, pickupLng: 31.5, pickupPinConfirmed: true,
      dropoffLat: 30.04, dropoffLng: 31.23, dropoffPinConfirmed: true,
      details: 'غرض', quantity: '1', purchaseEstimate: 100, proposedFare: 60,
      idempotencyKey: 'load-race-order',
    } });
    assert.equal(order.status, 201, JSON.stringify(order.data));
    const orderId = order.data.order.id;

    const captains = [];
    for (let i = 0; i < 10; i += 1) {
      const captain = await register(req, 'captain', { vehicleType: 'taxi' });
      server.db.prepare(`UPDATE users SET verification_status='verified', vehicle_type='taxi',
        vehicle_plate=? WHERE id=?`).run(`أ ب ج ${100 + i}`, captain.user.id);
      captains.push(captain);
    }
    const started = performance.now();
    const offers = await Promise.all(captains.map((captain, i) => req(
      `/api/orders/${orderId}/offers`, { method: 'POST', token: captain.token,
        body: { kind: 'accept', idempotencyKey: `load-race-offer-${i}` } })));
    t.diagnostic(`10 concurrent offers in ${Math.round(performance.now() - started)}ms`);
    assert.ok(offers.every((r) => r.status === 201), JSON.stringify(offers.map((r) => r.status)));

    const decisions = await Promise.all(offers.map((offer) => req(
      `/api/orders/${orderId}/accept-offer`, { method: 'POST', token: customer.token,
        body: { offerId: offer.data.offer.id } })));
    const statuses = decisions.map((r) => r.status).sort((a, b) => a - b);
    assert.equal(statuses.filter((s) => s === 200).length, 1, `statuses ${statuses}`);
    assert.ok(statuses.every((s) => s < 500), `no 500 under race: ${statuses}`);
    const row = server.db.prepare('SELECT captain_id, status FROM orders WHERE id=?').get(orderId);
    assert.ok(row.captain_id && row.status === 'captain_selected');
    assert.equal(server.db.prepare(
      "SELECT COUNT(*) c FROM offers WHERE order_id=? AND status='accepted'").get(orderId).c, 1);
  });
});

test('backpressure: 429 carries Retry-After; readiness 503 is explicit', async () => {
  await withNode(async (req) => {
    let last;
    for (let i = 0; i < 31; i += 1) {
      last = await req('/api/auth/register', { method: 'POST', body: { role: 'invalid' } });
    }
    assert.equal(last.status, 429);
    assert.equal(last.data.code, 'rate_limited');
    assert.ok(Number(last.headers.get('retry-after')) >= 1, 'Retry-After header present');
  });
});

test('soak cleanup: expired sessions drain in bounded batches, live ones survive (Node+Worker)', async () => {
  await withNode(async (req, server) => {
    const user = await register(req, 'customer');
    const past = new Date(Date.now() - 86400000).toISOString();
    const future = new Date(Date.now() + 86400000).toISOString();
    const seed = server.db.prepare(`INSERT INTO sessions(token_hash,user_id,expires_at,created_at,refresh_expires_at,session_id)
      VALUES(?,?,?,?,?,?)`);
    for (let i = 0; i < 1200; i += 1) {
      seed.run(crypto.createHash('sha256').update(`dead-${i}`).digest('hex'),
        user.user.id, past, past, past, `dead-${i}`);
    }
    for (let i = 0; i < 5; i += 1) {
      seed.run(crypto.createHash('sha256').update(`live-${i}`).digest('hex'),
        user.user.id, future, past, future, `live-${i}`);
    }
    // Access-expired but refresh-live sessions must survive: the refresh
    // window is the credential that matters.
    seed.run(crypto.createHash('sha256').update('refresh-live').digest('hex'),
      user.user.id, past, past, future, 'refresh-live');

    assert.equal(server.cleanupExpiredSessions(), 1200);
    const remaining = server.db.prepare('SELECT session_id FROM sessions ORDER BY session_id').all()
      .map((r) => r.session_id).filter((id) => id.startsWith('live-') || id === 'refresh-live');
    assert.equal(remaining.length, 6);
    assert.equal(server.cleanupExpiredSessions(), 0, 'second drain is a no-op');
  });

  const worker = await import('../worker/src/index.js');
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(read('worker/schema.sql'));
  const now = new Date().toISOString();
  const past = new Date(Date.now() - 86400000).toISOString();
  const future = new Date(Date.now() + 86400000).toISOString();
  sqlite.prepare(`INSERT INTO users(id,role,name,phone,password_hash,status,verification_status,gender,created_at)
    VALUES('soak-user','customer','مستخدم','01099990001','x','active','verified','male',?)`).run(now);
  const seed = sqlite.prepare(`INSERT INTO sessions(token_hash,user_id,expires_at,created_at,refresh_expires_at,session_id)
    VALUES(?,?,?,?,?,?)`);
  for (let i = 0; i < 600; i += 1) {
    seed.run(crypto.createHash('sha256').update(`w-dead-${i}`).digest('hex'),
      'soak-user', past, past, past, `w-dead-${i}`);
  }
  seed.run(crypto.createHash('sha256').update('w-live').digest('hex'),
    'soak-user', future, past, future, 'w-live');
  const db = {
    prepare(sql) {
      let params = [];
      const st = {
        bind(...v) { params = v; return st; },
        async first() { return sqlite.prepare(sql).get(...params) || null; },
        async all() { return { results: sqlite.prepare(sql).all(...params) }; },
        async run() {
          const r = sqlite.prepare(sql).run(...params);
          return { success: true, meta: { changes: Number(r.changes || 0) } };
        },
      };
      return st;
    },
    async batch(list) { return Promise.all(list.map((s) => s.run())); },
  };
  assert.equal(await worker.processExpiredSessionCleanup({ DB: db }), 600);
  assert.equal(sqlite.prepare('SELECT COUNT(*) c FROM sessions').get().c, 1);
  // The cron actually schedules it.
  assert.match(read('worker/src/index.js'),
    /\['expired_session_cleanup', \(\) => processExpiredSessionCleanup\(env\)\]/);
});
