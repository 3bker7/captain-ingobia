'use strict';
// Captain daily: available-orders failure isolation, loaded (not total)
// counter, Cairo earnings periods in Node+Worker, today numbers on home,
// loading-before-empty, and no nearest/range/availability ordering.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const domain = require('../src/domain');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');
let seq = 96000000;
const phone = () => `011${String(seq++).slice(-8)}`;

test('cairo earnings periods are Cairo calendar boundaries incl. DST', () => {
  assert.deepEqual(domain.cairoEarningsPeriods(new Date('2026-12-31T10:00:00.000Z')), {
    timezone: 'Africa/Cairo',
    todayFrom: '2026-12-30T22:00:00.000Z',
    last7DaysFrom: '2026-12-24T22:00:00.000Z',
    monthFrom: '2026-11-30T22:00:00.000Z',
  });
  // Summer (UTC+3) and the DST-start day whose Cairo midnight is skipped.
  assert.equal(domain.cairoEarningsPeriods(new Date('2026-07-15T21:30:00.000Z')).todayFrom,
    '2026-07-15T21:00:00.000Z');
  assert.equal(domain.cairoEarningsPeriods(new Date('2026-04-24T00:30:00.000Z')).todayFrom,
    '2026-04-23T22:00:00.000Z');
});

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
  let req; let sqlite;
  if (kind === 'node') {
    const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(() => new Promise((r) => server.close(r)));
    const base = `http://127.0.0.1:${server.address().port}`;
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await fetch(`${base}${pathname}`, {
        method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: response.status, data: await response.json() };
    };
    sqlite = server.db;
  } else {
    const worker = await import('../worker/src/index.js');
    const db = fakeD1();
    sqlite = db.sqlite;
    const env = { DB: db, ADMIN_EMAIL: 'admin@daily.test', ADMIN_PASSWORD: 'admin-password-123' };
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
  }
  const register = async (role, extra = {}) => {
    const r = await req('/api/auth/register', {
      method: 'POST',
      body: { role, name: role, phone: phone(), password: 'password123', gender: 'male', ...extra },
    });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  };
  return { req, sqlite, register };
}

async function earningsSummary(kind, t) {
  const { req, sqlite, register } = await setup(kind, t);
  const customer = await register('customer');
  const captain = await register('captain', { vehicleType: 'taxi', vehiclePlate: 'د 1' });
  const periods = domain.cairoEarningsPeriods();
  const at = (iso, hours) => new Date(new Date(iso).getTime() + hours * 3600000).toISOString();
  const rows = [
    ['today', at(periods.todayFrom, 1), 60, 10],
    ['before-today', at(periods.todayFrom, -1), 50, 10],
    ['before-month', at(periods.monthFrom, -1), 40, 0],
    ['old', at(periods.todayFrom, -24 * 40), 100, 15],
  ];
  for (const [id, completedAt, fare, fee] of rows) {
    sqlite.prepare(`INSERT INTO orders(id,customer_id,captain_id,type,place_name,pickup_address,
        dropoff_address,details,purchase_estimate,proposed_fare,final_fare,platform_fee,status,
        created_at,updated_at,completed_at)
      VALUES(?,?,?,'purchase','مكان','أ','ب','غرض',100,?,?,?, 'completed',?,?,?)`)
      .run(`ord_daily_${kind}_${id}`, customer.user.id, captain.user.id,
        fare, fare, fee, completedAt, completedAt, completedAt);
  }
  const mine = await req('/api/orders/mine?limit=1', { token: captain.token });
  assert.equal(mine.status, 200, JSON.stringify(mine.data));
  return { summary: mine.data.summary, periods, rows };
}

test('captain earnings periods today/7/month/total match in Node and Worker', async (t) => {
  const node = await earningsSummary('node', t);
  const worker = await earningsSummary('worker', t);
  for (const { summary, periods, rows } of [node, worker]) {
    assert.equal(summary.timezone, 'Africa/Cairo');
    assert.equal(summary.periods.today.from, periods.todayFrom);
    assert.equal(summary.periods.last7Days.from, periods.last7DaysFrom);
    assert.equal(summary.periods.month.from, periods.monthFrom);
    assert.deepEqual(
      [summary.periods.today.completedOrders, summary.periods.today.netEarnings], [1, 50]);
    const expect = (from) => rows.filter(([, when]) => !from || when >= from)
      .reduce((acc, [, , fare, fee]) => [acc[0] + 1, acc[1] + fare - fee], [0, 0]);
    assert.deepEqual([summary.periods.last7Days.completedOrders,
      summary.periods.last7Days.netEarnings], expect(periods.last7DaysFrom));
    assert.deepEqual([summary.periods.month.completedOrders,
      summary.periods.month.netEarnings], expect(periods.monthFrom));
    assert.deepEqual([summary.periods.total.completedOrders,
      summary.periods.total.netEarnings], [4, 215]);
    // Legacy top-level fields remain the total.
    assert.equal(summary.netEarnings, 215);
    assert.equal(summary.completedOrders, 4);
  }
  const shape = (s) => Object.fromEntries(Object.entries(s.periods)
    .map(([k, v]) => [k, [v.completedOrders, v.grossFare, v.platformFees, v.netEarnings]]));
  assert.deepEqual(shape(worker.summary), shape(node.summary));
});

test('captain daily UI: isolated open failure, loaded counter, today numbers, no proximity', () => {
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  // Open-orders fetch is caught into a tagged result; mine still applies
  // and the previous open list is kept with an Arabic error + retry.
  assert.match(app, /\.then\(\(data\) => \(\{ data \}\)\)\.catch\(\(error\) => \(\{ error \}\)\)/);
  assert.match(app, /state\.openOrdersError = `معرفناش نحدّث الطلبات المتاحة دلوقتي/);
  assert.match(app, /وسجلّك وأرباحك محدّثة/);
  assert.doesNotMatch(app, /openResult\?\.error\) \{\s*state\.openOrders = \[\]/);
  // Counter is what is loaded, never presented as the global total.
  assert.match(app, /طلبات متاحة محمّلة/);
  assert.match(app, /محمّلة\$\{state\.openOrdersHasMore \? ' · وفي أكتر لسه ما اتحمّلش' : ''\}/);
  // Instinct nearest/range/availability rejected: captain location is
  // never requested for ordering, sent to /api/orders/open, or ranked;
  // no range widening and no availability toggle copy exists.
  assert.doesNotMatch(app, /الأقرب|locateCaptainApprox|captainApproxLocation|distanceFromCaptain/);
  assert.doesNotMatch(app, /وسّع نطاقي|الطلبات القريبة منك|انت متاح دلوقتي|انت مش متاح دلوقتي/);
  assert.ok(app.includes("api('/api/orders/open?limit=30')"));
  assert.match(app, /const sorts = \[\['newest', 'الأحدث'\], \['fare', 'أعلى أجرة'\]\]/);
  // Earnings periods shown with Cairo timezone; home shows today's net
  // plus the full today breakdown (count/gross/fees/net) or its empty line.
  assert.match(app, /بتوقيت القاهرة/);
  for (const label of ['النهارده', 'آخر 7 أيام', 'الشهر ده', 'الإجمالي']) {
    assert.ok(app.includes(label), label);
  }
  assert.match(app, /صافي النهارده/);
  assert.match(app, /captain-today-line/);
  assert.match(app, /طلب خلص · أجور/);
  assert.match(app, /رسوم محصلة \$\{egp\(today\.platformFees\)\}/);
  assert.match(app, /لسه مفيش أرباح النهارده/);
  assert.match(app, /لسه مفيش أرباح — أول ما تخلّص طلب/);
  // Fare/fee/net clarity stays on the preview and the accept box.
  assert.match(app, /<small>الأجرة<\/small>/);
  assert.match(app, /رسوم متوقعة بعد الإعفاء/);
  assert.match(app, /captainFeePreviewText\(calc\)/);
  // Loading before empty on captain home: skeleton while open orders
  // load, empty state only after they have loaded.
  const home = app.slice(app.indexOf('function captainHome()'), app.indexOf('function openOrderPreview'));
  assert.match(home, /!state\.openOrdersLoaded && !state\.openOrdersError \? `<section>\$\{sectionHead\('طلبات جديدة'\)\}\$\{skeletonCards\(2, 'بنحمّل الطلبات المتاحة'\)\}/);
  assert.ok(home.indexOf('بنحمّل الطلبات المتاحة') < home.indexOf('captainEmptyOrdersHtml'));
});

test('open orders ignore captain lat/lng: newest-first, no distance-from-captain (Node+Worker)', async (t) => {
  for (const kind of ['node', 'worker']) {
    const { req, sqlite, register } = await setup(kind, t);
    const customer = await register('customer');
    const captain = await register('captain', { vehicleType: 'taxi', vehiclePlate: 'د 2' });
    sqlite.prepare("UPDATE users SET verification_status='verified' WHERE id=?").run(captain.user.id);
    const rows = [
      // Older but right at the supplied captain location.
      [`ord_open_${kind}_near_old`, '2026-12-31T08:00:00.000Z', 30.0, 31.0],
      // Newer but far away: must still come first.
      [`ord_open_${kind}_far_new`, '2026-12-31T09:00:00.000Z', 31.0, 32.0],
    ];
    for (const [id, createdAt, lat, lng] of rows) {
      sqlite.prepare(`INSERT INTO orders(id,customer_id,type,place_name,pickup_address,
          dropoff_address,details,purchase_estimate,proposed_fare,status,
          pickup_lat,pickup_lng,created_at,updated_at)
        VALUES(?,?,'purchase','مكان','أ','ب','غرض',100,60,'published',?,?,?,?)`)
        .run(id, customer.user.id, lat, lng, createdAt, createdAt);
    }
    const open = await req('/api/orders/open?limit=30&lat=30&lng=31', { token: captain.token });
    assert.equal(open.status, 200, JSON.stringify(open.data));
    assert.deepEqual(open.data.orders.map((o) => o.id),
      [`ord_open_${kind}_far_new`, `ord_open_${kind}_near_old`], kind);
    for (const order of open.data.orders) {
      assert.equal('distanceFromCaptainKm' in order, false, kind);
    }
  }
});
