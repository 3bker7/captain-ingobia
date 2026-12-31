'use strict';
// Instinct captain earnings: net from the server summary only, no
// duplicate ledger entry, explicit empty period, honest offline state,
// and no withdrawal/transfer-time promise.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');
let seq = 97000000;
const phone = () => `011${String(seq++).slice(-8)}`;

test('earnings UI: server net only, honest failure, empty period, no withdrawal promise', () => {
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  const points = app.slice(app.indexOf('function pointsView()'), app.indexOf('function rankingsView()'));
  const home = app.slice(app.indexOf('function captainHome()'), app.indexOf('function openOrderPreview'));
  // No page-local recomputation of earnings anywhere on these surfaces.
  assert.doesNotMatch(points, /completed\.reduce|gross - fees/);
  assert.doesNotMatch(home, /completed\.reduce/);
  assert.match(points, /summary\.netEarnings/);
  assert.match(home, /state\.myOrdersSummary\?\.netEarnings \?\? null/);
  // Mine failure isolated: last server numbers kept and labelled, or an
  // explicit unavailable state with retry — never an invented zero.
  assert.match(app, /api\('\/api\/orders\/mine\?limit=30'\)\.then\(\(data\) => \(\{ data \}\)\)\.catch\(\(error\) => \(\{ error \}\)\)/);
  assert.match(app, /مش قادرين نجيب أرباحك دلوقتي/);
  assert.match(app, /آخر أرقام وصلتنا من عندنا/);
  assert.match(points, /آخر أرقام وصلتنا/);
  assert.match(points, /data-action="orders-refresh">حاول تاني/);
  // Empty period is stated, not a bare zero.
  assert.match(points, /مفيش طلبات خلصت في الفترة دي/);
  assert.match(points, /لسه مفيش أرباح — أول ما تخلّص طلب/);
  // No withdrawal system exists, so none is promised.
  assert.match(points, /مش وعد بموعد تحويل أو سحب/);
  assert.doesNotMatch(points, /اطلب سحب|هيوصلك التحويل|مدة التحويل/);
});

test('server summary: net = fare - fee, incomplete excluded, duplicate ledger blocked', async (t) => {
  const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await fetch(`${base}${pathname}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, data: await response.json() };
  };
  const register = async (role, extra = {}) => {
    const r = await req('/api/auth/register', {
      method: 'POST',
      body: { role, name: role, phone: phone(), password: 'password123', gender: 'male', ...extra },
    });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  };
  const customer = await register('customer');
  const captain = await register('captain', { vehicleType: 'taxi', vehiclePlate: 'د 2' });
  const now = new Date().toISOString();
  const insert = server.db.prepare(`INSERT INTO orders(id,customer_id,captain_id,type,place_name,
      pickup_address,dropoff_address,details,purchase_estimate,proposed_fare,final_fare,
      platform_fee,status,created_at,updated_at,completed_at)
    VALUES(?,?,?,'purchase','مكان','أ','ب','غرض',100,?,?,?, ?,?,?,?)`);
  insert.run('ord_earn_done', customer.user.id, captain.user.id, 60, 60, 10, 'completed', now, now, now);
  insert.run('ord_earn_open', customer.user.id, captain.user.id, 90, 90, 10, 'assigned', now, now, null);
  // Same completion reference twice: the second entry cannot land.
  const ledger = server.db.prepare(
    'INSERT OR IGNORE INTO ledger VALUES(?,?,?,?,?,?,?,?)');
  const first = ledger.run('led_earn_1', captain.user.id, 'ord_earn_done',
    'captain_earning', 50, 'order:ord_earn_done:captain_earning', null, now);
  const second = ledger.run('led_earn_2', captain.user.id, 'ord_earn_done',
    'captain_earning', 50, 'order:ord_earn_done:captain_earning', null, now);
  assert.equal(first.changes, 1);
  assert.equal(second.changes, 0);
  const mine = await req('/api/orders/mine?limit=30', { token: captain.token });
  assert.equal(mine.status, 200, JSON.stringify(mine.data));
  assert.deepEqual(
    [mine.data.summary.completedOrders, mine.data.summary.grossFare,
     mine.data.summary.platformFees, mine.data.summary.netEarnings],
    [1, 60, 10, 50]);
  assert.equal(mine.data.summary.periods.today.netEarnings, 50);
  // Ledger reference is unique in both runtime schemas.
  for (const file of ['db/schema.sql', 'worker/schema.sql']) {
    assert.match(fs.readFileSync(path.join(root, file), 'utf8'),
      /reference TEXT NOT NULL UNIQUE/, file);
  }
});
