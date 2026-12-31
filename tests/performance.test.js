'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');

const insertOrder = (db, { id, customerId, type = 'purchase', status = 'published',
  vehicle = null, pref = 'any', passengerGender = null, createdAt }) => {
  db.prepare(`INSERT INTO orders(id,customer_id,type,place_name,pickup_address,dropoff_address,details,
      purchase_estimate,proposed_fare,ride_vehicle_type,preferred_captain_gender,passenger_gender,
      status,created_at,updated_at)
    VALUES(?,?,?,'مكان','استلام','توصيل','غرض',100,60,?,?,?,?,?,?)`)
    .run(id, customerId, type, vehicle, pref, passengerGender, status, createdAt, createdAt);
};

async function nodeSetup(t) {
  const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await fetch(`${base}${pathname}`, { method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json() };
  };
  const admin = (await req('/api/auth/login', { method: 'POST',
    body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } })).data;
  let seq = 0;
  const register = async (role, gender, extra = {}) => {
    seq += 1;
    const r = await req('/api/auth/register', { method: 'POST', body: {
      role, gender, name: `مستخدم ${seq}`, phone: `010777700${String(seq).padStart(2, '0')}`,
      password: 'password123', ...extra } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  };
  return { server, req, admin, register };
}

test('Node keyset pagination: mine/open/admin/power, stable ties, invalid cursor', async (t) => {
  const { server, req, admin, register } = await nodeSetup(t);
  const customer = await register('customer', 'female');
  // Same-timestamp ties must page by id without skip/duplicate.
  for (let i = 1; i <= 5; i++) {
    insertOrder(server.db, { id: `ord_page_${i}`, customerId: customer.user.id,
      createdAt: i <= 3 ? '2026-12-31T10:00:00.000Z' : `2026-12-31T09:0${i}:00.000Z` });
  }
  const seen = [];
  let cursor = null;
  for (let page = 0; page < 4; page++) {
    const r = await req(`/api/orders/mine?limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
      { token: customer.token });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    seen.push(...r.data.orders.map((o) => o.id));
    cursor = r.data.pagination.nextCursor;
    if (!r.data.pagination.hasMore) { assert.equal(cursor, null); break; }
    assert.ok(cursor);
  }
  assert.deepEqual(seen, ['ord_page_3', 'ord_page_2', 'ord_page_1', 'ord_page_5', 'ord_page_4']);
  const clamped = await req('/api/orders/mine?limit=9999', { token: customer.token });
  assert.equal(clamped.data.pagination.limit, 100);
  const bad = await req('/api/orders/mine?cursor=not-a-cursor', { token: customer.token });
  assert.equal(bad.status, 422); assert.equal(bad.data.code, 'invalid_cursor');
  // Captain earnings summary aggregates all completed orders, not the page.
  const captain = await register('captain', 'male', { vehicleType: 'taxi', vehiclePlate: 'ت 9' });
  server.db.prepare(`INSERT INTO orders(id,customer_id,captain_id,type,place_name,pickup_address,dropoff_address,
      details,purchase_estimate,proposed_fare,final_fare,platform_fee,status,created_at,updated_at)
    VALUES('ord_done_1',?,?,'purchase','مكان','أ','ب','غرض',100,60,60,10,'completed',datetime('now'),datetime('now'))`)
    .run(customer.user.id, captain.user.id);
  const captainMine = await req('/api/orders/mine?limit=1', { token: captain.token });
  assert.equal(captainMine.data.summary.completedOrders, 1);
  assert.equal(captainMine.data.summary.grossFare, 60);
  assert.equal(captainMine.data.summary.platformFees, 10);
  assert.equal(captainMine.data.summary.netEarnings, 50);
  assert.equal(captainMine.data.summary.timezone, 'Africa/Cairo');
  assert.equal(captainMine.data.summary.periods.total.netEarnings, 50);

  // Admin dashboard + power overview paginate users/orders independently.
  const dash1 = await req('/api/admin/dashboard?ordersLimit=2&usersLimit=1', { token: admin.token });
  assert.equal(dash1.status, 200, JSON.stringify(dash1.data));
  assert.equal(dash1.data.orders.length, 2); assert.equal(dash1.data.users.length, 1);
  assert.equal(dash1.data.pagination.orders.hasMore, true);
  const dash2 = await req(`/api/admin/dashboard?ordersLimit=2&ordersCursor=${encodeURIComponent(dash1.data.pagination.orders.nextCursor)}`,
    { token: admin.token });
  assert.ok(dash2.data.orders.every((o) => !dash1.data.orders.some((x) => x.id === o.id)), 'no overlap');
  const power1 = await req('/api/admin/power/overview?usersLimit=1', { token: admin.token });
  assert.equal(power1.data.users.length, 1);
  assert.equal(power1.data.pagination.users.hasMore, true);
  const power2 = await req(`/api/admin/power/overview?usersLimit=1&usersCursor=${encodeURIComponent(power1.data.pagination.users.nextCursor)}`,
    { token: admin.token });
  assert.notEqual(power2.data.users[0].id, power1.data.users[0].id);
});

test('Node open orders: gender/vehicle filtered in SQL before LIMIT (JOIN, no N+1)', async (t) => {
  const { server, req, register } = await nodeSetup(t);
  const femaleCustomer = await register('customer', 'female');
  const maleCaptain = await register('captain', 'male', { vehicleType: 'motorcycle', vehiclePlate: 'م 9' });
  const femaleCaptain = await register('captain', 'female', { vehicleType: 'motorcycle', vehiclePlate: 'م 8' });
  server.db.prepare("UPDATE users SET verification_status='verified' WHERE id IN (?,?)")
    .run(maleCaptain.user.id, femaleCaptain.user.id);
  // Three newer ineligible orders for the male captain, one older eligible:
  // SQL filtering must still fill his first page with the eligible order.
  for (let i = 1; i <= 3; i++) {
    insertOrder(server.db, { id: `ord_moto_f_${i}`, customerId: femaleCustomer.user.id, type: 'ride',
      vehicle: 'motorcycle', passengerGender: 'female', createdAt: `2026-12-31T12:0${i}:00.000Z` });
  }
  insertOrder(server.db, { id: 'ord_pref_f', customerId: femaleCustomer.user.id, pref: 'female',
    createdAt: '2026-12-31T11:59:00.000Z' });
  insertOrder(server.db, { id: 'ord_eligible', customerId: femaleCustomer.user.id, pref: 'any',
    createdAt: '2026-12-31T11:00:00.000Z' });
  const maleOpen = await req('/api/orders/open?limit=1', { token: maleCaptain.token });
  assert.equal(maleOpen.status, 200, JSON.stringify(maleOpen.data));
  assert.deepEqual(maleOpen.data.orders.map((o) => o.id), ['ord_eligible']);
  const femaleOpen = await req('/api/orders/open?limit=10', { token: femaleCaptain.token });
  const femaleIds = femaleOpen.data.orders.map((o) => o.id);
  assert.ok(femaleIds.includes('ord_moto_f_1') && femaleIds.includes('ord_pref_f'));
});

test('Node support: JOINed inbox pages, latest messages, after/before cursors', async (t) => {
  const { server, req, admin, register } = await nodeSetup(t);
  const customer = await register('customer', 'male');
  for (let i = 1; i <= 3; i++) {
    server.db.prepare(`INSERT INTO support_threads(id,user_id,subject,category,status,created_at,updated_at)
      VALUES(?,?,?,'general','open',?,?)`)
      .run(`sup_perf_${i}`, customer.user.id, `محادثة ${i}`,
        `2026-12-31T10:0${i}:00.000Z`, `2026-12-31T10:0${i}:00.000Z`);
  }
  for (let i = 1; i <= 4; i++) {
    server.db.prepare('INSERT INTO support_messages VALUES(?,?,?,?,?,?,?)')
      .run(`msg_perf_${i}`, 'sup_perf_3', customer.user.id, 'customer', `رسالة ${i}`, 0,
        `2026-12-31T11:0${i}:00.000Z`);
  }
  const page1 = await req('/api/support/threads?limit=2', { token: admin.token });
  assert.equal(page1.data.threads.length, 2);
  assert.equal(page1.data.pagination.hasMore, true);
  assert.ok(page1.data.threads[0].user?.name, 'owner name JOINed into inbox page');
  const page2 = await req(`/api/support/threads?limit=2&cursor=${encodeURIComponent(page1.data.pagination.nextCursor)}`,
    { token: admin.token });
  assert.equal(page2.data.threads.length, 1);
  assert.ok(!page1.data.threads.some((x) => x.id === page2.data.threads[0].id));

  const latest = await req('/api/support/threads/sup_perf_3?messagesLimit=2', { token: customer.token });
  assert.deepEqual(latest.data.messages.map((m) => m.id), ['msg_perf_3', 'msg_perf_4']);
  assert.equal(latest.data.messagesPagination.hasOlder, true);
  const older = await req(`/api/support/threads/sup_perf_3?messagesLimit=2&before=${encodeURIComponent(latest.data.messagesPagination.olderCursor)}`,
    { token: customer.token });
  assert.deepEqual(older.data.messages.map((m) => m.id), ['msg_perf_1', 'msg_perf_2']);
  const incremental = await req(`/api/support/threads/sup_perf_3?after=${encodeURIComponent(latest.data.messagesPagination.latestCursor)}`,
    { token: customer.token });
  assert.deepEqual(incremental.data.messages, [], 'poll with no new messages returns empty');
  server.db.prepare('INSERT INTO support_messages VALUES(?,?,?,?,?,?,?)')
    .run('msg_perf_5', 'sup_perf_3', customer.user.id, 'customer', 'رسالة جديدة', 0, '2026-12-31T11:05:00.000Z');
  const afterNew = await req(`/api/support/threads/sup_perf_3?after=${encodeURIComponent(latest.data.messagesPagination.latestCursor)}`,
    { token: customer.token });
  assert.deepEqual(afterNew.data.messages.map((m) => m.id), ['msg_perf_5']);
});

function createFakeD1() {
  const schema = fs.readFileSync(path.join(root, 'worker', 'schema.sql'), 'utf8');
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(schema);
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
  return { sqlite, prepare, async batch(statements) {
    sqlite.exec('BEGIN IMMEDIATE');
    try { const r = statements.map((st) => st._runSync()); sqlite.exec('COMMIT'); return r; }
    catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  } };
}

test('Worker parity: keyset mine/open/dashboard/support + SQL gender filter', async () => {
  const worker = await import('../worker/src/index.js');
  const db = createFakeD1();
  const env = { DB: db, ADMIN_EMAIL: 'admin@ingobia.test', ADMIN_PASSWORD: 'admin-password-123',
    DELIVERY_CODE_SECRET: 'perf-test-secret' };
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method, headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
        ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined }), env);
    return { status: response.status, data: await response.json() };
  };
  const admin = (await req('/api/auth/login', { method: 'POST',
    body: { identifier: 'admin@ingobia.test', password: 'admin-password-123' } })).data;
  const customer = (await req('/api/auth/register', { method: 'POST', body: {
    role: 'customer', name: 'عميلة', phone: '01066660001', password: 'password123', gender: 'female' } })).data;
  const maleCaptain = (await req('/api/auth/register', { method: 'POST', body: {
    role: 'captain', name: 'كابتن', phone: '01066660002', password: 'password123', gender: 'male',
    vehicleType: 'motorcycle', vehiclePlate: 'م 7' } })).data;
  db.sqlite.prepare("UPDATE users SET verification_status='verified' WHERE id=?").run(maleCaptain.user.id);
  for (let i = 1; i <= 3; i++) {
    insertOrder(db.sqlite, { id: `ord_w_${i}`, customerId: customer.user.id,
      createdAt: `2026-12-31T10:0${i}:00.000Z` });
  }
  insertOrder(db.sqlite, { id: 'ord_w_moto_f', customerId: customer.user.id, type: 'ride',
    vehicle: 'motorcycle', passengerGender: 'female', createdAt: '2026-12-31T12:00:00.000Z' });

  const mine1 = await req('/api/orders/mine?limit=2', { token: customer.token });
  assert.equal(mine1.data.orders.length, 2);
  assert.equal(mine1.data.pagination.hasMore, true);
  const mine2 = await req(`/api/orders/mine?limit=2&cursor=${encodeURIComponent(mine1.data.pagination.nextCursor)}`,
    { token: customer.token });
  assert.ok(mine2.data.orders.every((o) => !mine1.data.orders.some((x) => x.id === o.id)));
  const bad = await req('/api/orders/mine?cursor=junk', { token: customer.token });
  assert.equal(bad.status, 422); assert.equal(bad.data.code, 'invalid_cursor');

  const open = await req('/api/orders/open?limit=10', { token: maleCaptain.token });
  assert.ok(!open.data.orders.some((o) => o.id === 'ord_w_moto_f'), 'female motorcycle hidden in SQL');

  const dash = await req('/api/admin/dashboard?ordersLimit=2&usersLimit=2', { token: admin.token });
  assert.equal(dash.data.orders.length, 2);
  assert.equal(dash.data.pagination.orders.hasMore, true);
  const power = await req('/api/admin/power/overview?usersLimit=2', { token: admin.token });
  assert.equal(power.data.users.length, 2);
  assert.equal(power.data.pagination.users.hasMore, true);

  db.sqlite.prepare(`INSERT INTO support_threads(id,user_id,subject,category,status,created_at,updated_at)
    VALUES('sup_w_1',?,'دعم','general','open','2026-12-31T10:00:00.000Z','2026-12-31T10:00:00.000Z')`)
    .run(customer.user.id);
  db.sqlite.prepare('INSERT INTO support_messages VALUES(?,?,?,?,?,?,?)')
    .run('msg_w_1', 'sup_w_1', customer.user.id, 'customer', 'أهلًا', 0, '2026-12-31T10:01:00.000Z');
  const threads = await req('/api/support/threads?limit=10', { token: admin.token });
  assert.ok(threads.data.threads[0].user?.name, 'owner JOINed');
  const thread = await req('/api/support/threads/sup_w_1', { token: customer.token });
  assert.equal(thread.data.messages.length, 1);
  const incremental = await req(`/api/support/threads/sup_w_1?after=${encodeURIComponent(thread.data.messagesPagination.latestCursor)}`,
    { token: customer.token });
  assert.deepEqual(incremental.data.messages, []);
});

test('frontend: page-scoped polling, hidden stop, no overlap, skeleton, no-render-without-change', () => {
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'public/styles.css'), 'utf8');
  // No fixed polling interval: the only timer is the 6-hour PWA update
  // re-check, which itself refuses while hidden/offline/native.
  assert.equal((app.match(/setInterval\(/g) || []).length, 1);
  assert.match(app, /setInterval\(\(\) => checkForPwaUpdate\(\), 6 \* 60 \* 60 \* 1000\)/);
  assert.match(app, /function pollPlan\(\)/);
  assert.match(app, /document\.hidden/);
  assert.match(app, /pollInFlight/);
  assert.match(app, /supportPollInFlight/);
  assert.match(app, /visibilitychange/);
  assert.match(app, /skeletonCards\(/);
  assert.match(css, /\.skeleton-card/);
  assert.match(app, /lastRenderedHtml/);
  assert.match(app, /html === lastRenderedHtml/);
  assert.match(app, /\/api\/orders\/mine\?limit=30/);
  assert.match(app, /\/api\/orders\/open\?limit=30/);
  assert.match(app, /\/api\/support\/threads\?limit=50/);
  assert.match(app, /\?after=\$\{encodeURIComponent\(state\.supportMessagesCursor\)\}/);
  assert.match(app, /data-action="load-more"/);
  // Admin dashboard is section-scoped (home stats / overview / users /
  // orders), never the full payload on every poll.
  assert.match(app, /PRIVILEGED_ROLES\.includes\(state\.user\?\.role\) && adminSection/);
  assert.match(app, /\/api\/admin\/dashboard\?section=\$\{adminSection\}/);
  const server = fs.readFileSync(path.join(root, 'src/server.js'), 'utf8');
  const worker = fs.readFileSync(path.join(root, 'worker/src/index.js'), 'utf8');
  for (const source of [server, worker]) {
    assert.doesNotMatch(source, /SELECT gender FROM users WHERE id=\?/, 'gender N+1 removed');
    assert.match(source, /JOIN users customer ON customer\.id=o\.customer_id/);
    assert.match(source, /LEFT JOIN users owner ON owner\.id=page\.user_id/);
  }
});
