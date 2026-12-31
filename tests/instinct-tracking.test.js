'use strict';
// Instinct tracking proposal, inspected 2026-12-31.
// Kept: real recorded stages only, age of the last order update beside
// the status, unknown status = «بنتأكد» + re-ask (never raw/invented),
// cancellation reason + money consequence, no fake ETA/live location.
// The customer's wished-for completion time is labelled a wish, shown
// to the captain before acceptance, and validated as whole minutes.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

test('tracking UI: real stages, update age, unknown re-ask, no fake ETA', () => {
  const app = read('public/app.js');
  // Unknown status never leaks the raw server string or an invented stage.
  assert.match(app, /const UNKNOWN_ORDER_STATUS_LABEL = 'بنتأكد من حالة الطلب…'/);
  assert.match(app, /if \(isUnknownOrderStatus\(order\)\) return UNKNOWN_ORDER_STATUS_LABEL/);
  assert.doesNotMatch(app, /statusLabels\[order\.status\] \|\| order\.status/);
  assert.doesNotMatch(app, /\}\[order\.status\] \|\| order\.status/);
  assert.match(app, /الحالة اللي وصلتنا مش واضحة، فمش هنعرض مرحلة مش مؤكدة/);
  assert.match(app, /data-action="orders-refresh">اسأل تاني/);
  // Unknown stays in the open tab (not «السابقة») with actions locked.
  assert.match(app, /const isActive = \(order\) => activeStatuses\.includes\(order\.status\) \|\| isUnknownOrderStatus\(order\)/);
  assert.match(app, /previousMine = state\.myOrders\.filter\(\(order\) => \['completed', 'cancelled'\]\.includes\(order\.status\)\)/);
  assert.equal((app.match(/if \(isUnknownOrderStatus\(order\)\) return '';/g) || []).length, 2);
  // Age of last recorded update on active card + order card + list.
  assert.match(app, /آخر تحديث للطلب: \$\{esc\(elapsed\(order\.updatedAt\)\)\}/);
  assert.match(app, /وقت آخر تحديث للطلب غير ظاهر/);
  assert.match(app, /آخر تحديث للقائمة: \$\{elapsed\(state\.ordersRefreshedAt\)\}/);
  assert.ok((app.match(/\$\{orderUpdatedHtml\(order\)\}/g) || []).length >= 2);
  // Cancellation shows the real reason (or its absence) and the money rule.
  assert.match(app, /اتلغى بسبب: \$\{esc\(reason\)\}/);
  assert.match(app, /سبب الإلغاء غير مسجل عندنا/);
  assert.match(app, /مفيش رسوم منصة على طلب ما كملش، ورصيد الكوبون ما بيتصرفش غير بعد اكتمال الطلب/);
  // Wished-for time is not an ETA and carries no guarantee.
  assert.doesNotMatch(app, /وقت الوصول المتوقع/);
  assert.match(app, /الوقت اللي تتمنى الطلب يخلص فيه \(اختياري\)/);
  assert.match(app, /مش وقت وصول مضمون ولا وعد من الكابتن\. الكابتن هيشوفه قبل ما يقبل/);
  assert.match(app, /العميل يتمنى الطلب يخلص خلال \$\{minutes\} دقيقة\. ده وقت متمنى، مش وقت وصول مضمون/);
  // No live-location / guaranteed-arrival claims in tracking copy.
  assert.doesNotMatch(app, /موقع الكابتن المباشر|تتبع مباشر|(?<!مش وقت )وصول مضمون|هيوصل خلال \d+ دقيقة/);
});

async function scenario(call, suffix) {
  const customer = await call('/api/auth/register', { method: 'POST', body: {
    role: 'customer', name: `عميل تتبع ${suffix}`, phone: `0107777${suffix}`,
    email: `track-${suffix}@example.test`, password: 'password123', gender: 'male',
  } });
  assert.equal(customer.status, 201, JSON.stringify(customer.data));
  const token = customer.data.token;
  const orderBody = (promisedMinutes) => ({
    type: 'purchase', placeName: 'محل اختبار', pickupAddress: 'الزقازيق', dropoffAddress: 'القاهرة',
    pickupLat: 30.5877, pickupLng: 31.502, pickupPinConfirmed: true,
    dropoffLat: 30.0444, dropoffLng: 31.2357, dropoffPinConfirmed: true,
    details: 'غرض اختبار', quantity: '1', purchaseEstimate: 200, proposedFare: 50,
    promisedMinutes,
  });

  // The wish is stored, exposed to both parties' order view, and the
  // order carries the updatedAt the tracking age is computed from.
  const created = await call('/api/orders', { method: 'POST', token, body: orderBody(45) });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(created.data.order.promisedMinutes, 45);
  assert.ok(created.data.order.updatedAt, 'updatedAt present for tracking age');
  assert.equal(created.data.order.status, 'published');

  // No wish stays null; a non-whole / non-positive wish is refused
  // instead of being stored as NaN or a fake deadline.
  const noWish = await call('/api/orders', { method: 'POST', token, body: orderBody('') });
  assert.equal(noWish.status, 201, JSON.stringify(noWish.data));
  assert.equal(noWish.data.order.promisedMinutes, null);
  for (const bad of ['x', 0, -5, 1.5]) {
    const refused = await call('/api/orders', { method: 'POST', token, body: orderBody(bad) });
    assert.equal(refused.status, 422, `${bad}: ${JSON.stringify(refused.data)}`);
  }
}

test('Node tracking wish validation and exposure', async (t) => {
  const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true, env: {} });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await fetch(`${base}${pathname}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, data: await response.json().catch(() => ({})) };
  };
  await scenario(call, '0001');
});

function createFakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(read('worker/schema.sql'));
  function prepare(sql) {
    let params = [];
    const statement = {
      bind(...values) { params = values.map((v) => (v === undefined ? null : v)); return statement; },
      async first() { return sqlite.prepare(sql).get(...params) || null; },
      async all() { return { results: sqlite.prepare(sql).all(...params) }; },
      async run() {
        const result = sqlite.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(result.changes || 0) } };
      },
      _runSync() {
        const result = sqlite.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(result.changes || 0) } };
      },
    };
    return statement;
  }
  return {
    sqlite, prepare,
    async batch(statements) {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const results = statements.map((statement) => statement._runSync());
        sqlite.exec('COMMIT');
        return results;
      } catch (error) { sqlite.exec('ROLLBACK'); throw error; }
    },
  };
}

test('Worker tracking wish validation and exposure', async () => {
  const worker = await import('../worker/src/index.js');
  const env = { DB: createFakeD1(), ADMIN_EMAIL: 'owner@example.com', ADMIN_PASSWORD: 'a-strong-admin-password' };
  const call = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }), env);
    return { status: response.status, data: await response.json().catch(() => ({})) };
  };
  await scenario(call, '0002');
});
