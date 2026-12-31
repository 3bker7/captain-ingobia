'use strict';
// Instinct offline proposal, inspected: clear banner, preserved draft,
// last-known data labelled as such, and a safe captain-stage queue.
// Applied with hard limits: only the captain's own next-stage moves
// queue (never new orders, payment, offers/negotiation, purchase
// recording, rating, cancellation or delivery codes), account-bound
// with a stable order+from+to key, 24h expiry, sequential one-send
// flush, and a server contract where repeating an already-reached
// stage is duplicatePrevented — no second notification, audit
// transition, or delivery code after a lost response.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { approveCaptainDocuments } = require('./helpers/captain-documents');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');
const appSource = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
const cssSource = fs.readFileSync(path.join(root, 'public/styles.css'), 'utf8');
let seq = 94000000;
const phone = () => `012${String(seq++).slice(-8)}`;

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
    sqlite, prepare,
    async batch(statements) {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const results = statements.map((s) => s._runSync());
        sqlite.exec('COMMIT');
        return results;
      } catch (e) { sqlite.exec('ROLLBACK'); throw e; }
    },
  };
}

async function setup(kind, t) {
  let req; let admin; let sqlite;
  if (kind === 'node') {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-offline-'));
    const server = createApp({
      dbPath: path.join(dir, 'test.sqlite'), allowDevAdminBootstrap: true,
      captainDocumentUploadsEnabled: true,
      env: { DELIVERY_CODE_SECRET: 'offline-node-secret' },
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(async () => {
      await new Promise((r) => server.close(r));
      fs.rmSync(dir, { recursive: true, force: true });
    });
    const base = `http://127.0.0.1:${server.address().port}`;
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await fetch(`${base}${pathname}`, {
        method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: response.status, data: await response.json() };
    };
    admin = (await req('/api/auth/login', {
      method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' },
    })).data;
    sqlite = server.db;
  } else {
    const worker = await import('../worker/src/index.js');
    const db = fakeD1();
    sqlite = db.sqlite;
    const env = {
      DB: db, ADMIN_EMAIL: 'admin@offline.test', ADMIN_PASSWORD: 'admin-password-123',
      CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1', DELIVERY_CODE_SECRET: 'offline-worker-secret',
    };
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
    admin = (await req('/api/auth/login', {
      method: 'POST', body: { identifier: 'admin@offline.test', password: 'admin-password-123' },
    })).data;
  }
  const register = async (role, extra = {}) => {
    const r = await req('/api/auth/register', {
      method: 'POST',
      body: { role, name: role, phone: phone(), password: 'password123', gender: 'male', ...extra },
    });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  };
  const customer = await register('customer', { name: 'عميل' });
  const captain = await register('captain', {
    name: 'كابتن', vehicleType: 'taxi', vehiclePlate: 'أ ب 1234',
  });
  await approveCaptainDocuments(req, captain.token, admin.token);
  const verified = await req(`/api/admin/users/${captain.user.id}/verify`, {
    method: 'POST', token: admin.token, body: {},
  });
  assert.equal(verified.status, 200, JSON.stringify(verified.data));
  const created = await req('/api/orders', {
    method: 'POST', token: customer.token,
    body: {
      type: 'pickup_delivery', placeName: 'مكان الاستلام', pickupAddress: 'شارع الاستلام 9',
      dropoffAddress: 'شارع التسليم 4', details: 'طرد صغير', proposedFare: 50,
    },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const order = created.data.order;
  const offered = await req(`/api/orders/${order.id}/offers`, {
    method: 'POST', token: captain.token,
    body: { kind: 'accept', idempotencyKey: `offline-accept-${kind}` },
  });
  assert.equal(offered.status, 201, JSON.stringify(offered.data));
  const accepted = await req(`/api/orders/${order.id}/accept-offer`, {
    method: 'POST', token: customer.token, body: { offerId: offered.data.offer.id },
  });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
  const transition = (status, token = captain.token) => req(`/api/orders/${order.id}/transition`, {
    method: 'POST', token,
    body: { status, idempotencyKey: `${captain.user.id}:${order.id}:queue:${status}` },
  });
  const count = (sql, ...params) => Number(sqlite.prepare(sql).get(...params).c);
  return { req, sqlite, customer, captain, order, transition, count };
}

for (const kind of ['node', 'worker']) {
  test(`offline stage retry is duplicatePrevented with no second effect (${kind})`, async (t) => {
    const { customer, captain, order, transition, count } = await setup(kind, t);
    const stages = ['en_route_pickup', 'arrived_pickup', 'purchased_or_received', 'en_route_customer', 'delivered'];
    for (const stage of stages) {
      const first = await transition(stage);
      assert.equal(first.status, 200, JSON.stringify(first.data));
      assert.equal(first.data.order.status, stage);
      assert.notEqual(first.data.duplicatePrevented, true);
      const notifications = count('SELECT COUNT(*) c FROM notifications WHERE user_id=?', customer.user.id);
      const audits = count("SELECT COUNT(*) c FROM audit_log WHERE entity_id=? AND action LIKE 'status:%'", order.id);
      const codes = count('SELECT COUNT(*) c FROM delivery_confirmation_codes WHERE order_id=?', order.id);
      // Lost response: the queued retry repeats the same stage.
      const retry = await transition(stage);
      assert.equal(retry.status, 200, JSON.stringify(retry.data));
      assert.equal(retry.data.duplicatePrevented, true);
      assert.equal(retry.data.order.status, stage);
      assert.equal(count('SELECT COUNT(*) c FROM notifications WHERE user_id=?', customer.user.id), notifications,
        'retry must not notify twice');
      assert.equal(count("SELECT COUNT(*) c FROM audit_log WHERE entity_id=? AND action LIKE 'status:%'", order.id), audits,
        'retry must not audit a second transition');
      assert.equal(count('SELECT COUNT(*) c FROM delivery_confirmation_codes WHERE order_id=?', order.id), codes,
        'retry must not mint a second delivery code');
    }
    assert.equal(count('SELECT COUNT(*) c FROM delivery_confirmation_codes WHERE order_id=?', order.id), 1);
    // Repeating an earlier stage after a later one is also a no-op,
    // while a genuinely invalid/backward move still fails.
    const earlier = await transition('en_route_pickup');
    assert.equal(earlier.status, 200);
    assert.equal(earlier.data.duplicatePrevented, true);
    assert.equal(earlier.data.order.status, 'delivered');
    const invalid = await transition('completed');
    assert.equal(invalid.status, 422);
    const stranger = await transition('delivered', customer.token);
    assert.ok([403, 404].includes(stranger.status), 'only the assigned captain may repeat a stage');
    assert.ok(captain.user.id);
  });
}

test('offline banner, draft and last-known data stay honest', () => {
  assert.match(appSource, /<b>مفيش نت\.<\/b> الطلبات الجديدة والدفع والعروض محتاجة نت، لكن اللي كتبته محفوظ/);
  assert.match(appSource, /آخر بيانات طلبات وصلتنا/);
  assert.match(appSource, /connectionBannerHtml\(\)/);
  // Drafts already persist account-bound with expiry; guard they stay.
  assert.match(appSource, /ORDER_DRAFT_TTL_MS = 48 \* 60 \* 60 \* 1000/);
  assert.match(appSource, /SUPPORT_DRAFT_TTL_MS = 7 \* 24 \* 60 \* 60 \* 1000/);
  // Last-known earnings/orders keep their stale labels.
  assert.match(appSource, /آخر أرقام وصلتنا/);
  assert.match(appSource, /آخر قائمة وصلتنا/);
  // First-load failure shows retry, never an endless skeleton.
  assert.match(appSource, /!state\.ordersLoaded && !state\.myOrdersError \? skeletonCards\(3, 'بنحمّل طلباتك'\)/);
  assert.match(cssSource, /\.connection-banner\{display:flex/);
  assert.match(cssSource, /\.connection-banner \.btn\{min-height:44px/);
});

test('offline queue is account-bound, keyed, expiring and stage-only', () => {
  assert.match(appSource, /OFFLINE_STAGE_QUEUE_KEY = 'ingobia_offline_stage_queue_v1'/);
  assert.match(appSource, /OFFLINE_STAGE_TTL_MS = 24 \* 60 \* 60 \* 1000/);
  assert.match(appSource, /const key = `\$\{accountId\}:\$\{orderId\}:\$\{fromStatus\}:\$\{toStatus\}`/);
  assert.match(appSource, /const key = `\$\{state\.user\.id\}:\$\{order\.id\}:\$\{fromStatus\}:\$\{toStatus\}`/);
  assert.match(appSource, /OFFLINE_STAGE_NEXT\[fromStatus\] !== toStatus/);
  // Purchase recording is never queued.
  assert.match(appSource, /order\.type === 'purchase' && toStatus === 'purchased_or_received'/);
  // One sequential flush; reconnect flushes before poll/refresh.
  assert.match(appSource, /offlineStageFlushPromise/);
  assert.match(appSource, /void flushOfflineStageQueue\(\)\.finally\(\(\) => \{\s*if \(pollPlan\(\)\) schedulePolling\(0\);/);
  // Bounded auto-retry with an honest manual retry.
  assert.match(appSource, /OFFLINE_STAGE_MAX_AUTO_ATTEMPTS = 3/);
  assert.match(appSource, /data-action="offline-stage-retry"/);
  // Purged with the rest of the account drafts on session end/switch.
  assert.match(appSource, /purgeOfflineStageQueue\(\);\s*safeStorageRemove\('ingobia_location'\)/);
  // Pending stage is labelled, never presented as confirmed.
  assert.match(appSource, /التحديث مستني النت/);
  assert.match(appSource, /مش هنعتبره وصل قبل تأكيد الخدمة/);
  assert.match(appSource, /تحديث مستني النت/);
  // Nothing else queues: no queue writes outside the stage helpers.
  const queueWrites = appSource.match(/OFFLINE_STAGE_QUEUE_KEY/g) || [];
  assert.ok(queueWrites.length <= 8, `queue storage stays inside its helpers (${queueWrites.length})`);
});
