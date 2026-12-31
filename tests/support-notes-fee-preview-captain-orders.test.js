'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
let seq = 77000000;
const phone = () => `010${String(seq++).slice(-8)}`;

function fakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(read('worker/schema.sql'));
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
    try {
      const results = statements.map((s) => s._runSync());
      sqlite.exec('COMMIT');
      return results;
    } catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  } };
}

async function setup(kind, t) {
  let req; let admin; let sqlite;
  if (kind === 'node') {
    const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(() => new Promise((r) => server.close(r)));
    const base = `http://127.0.0.1:${server.address().port}`;
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await fetch(`${base}${pathname}`, { method,
        headers: { 'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined });
      return { status: response.status, data: await response.json() };
    };
    admin = (await req('/api/auth/login', { method: 'POST',
      body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } })).data;
    sqlite = server.db;
  } else {
    const worker = await import('../worker/src/index.js');
    const db = fakeD1(); sqlite = db.sqlite;
    const env = { DB: db, ADMIN_EMAIL: 'admin@fee-preview.test',
      ADMIN_PASSWORD: 'admin-password-123', DELIVERY_CODE_SECRET: 'fee-preview-secret' };
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
        method,
        headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined }), env);
      return { status: response.status, data: await response.json() };
    };
    admin = (await req('/api/auth/login', { method: 'POST',
      body: { identifier: 'admin@fee-preview.test', password: 'admin-password-123' } })).data;
  }
  const register = async (role = 'customer') => {
    const p = phone();
    const r = await req('/api/auth/register', { method: 'POST', body: {
      role, name: role === 'captain' ? 'كابتن رسوم' : 'مستخدم', phone: p,
      password: 'password123', gender: 'male',
      ...(role === 'captain' ? { vehicleType: 'taxi' } : {}) } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return { ...r.data, phone: p };
  };
  const makeSupport = async (user) => {
    const r = await req(`/api/admin/power/users/${user.user.id}/action`, {
      method: 'POST', token: admin.token,
      body: { action: 'mode', roles: ['customer', 'support'], activeRole: 'support',
        reason: 'تعيين دعم',
        expiresAt: new Date(Date.now() + 30 * 86400000).toISOString() } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    return (await req('/api/auth/login', { method: 'POST',
      body: { identifier: user.phone, password: 'password123' } })).data;
  };
  return { req, admin, sqlite, register, makeSupport };
}

for (const kind of ['node', 'worker']) {
  test(`${kind}: captain fee orders paginate/search and preview matches execution`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register();
    const captain = await s.register('captain');
    const otherCaptain = await s.register('captain');
    const support = await s.makeSupport(await s.register());
    const stamp = Date.parse('2026-12-01T10:00:00.000Z');
    const insertOrder = (id, captainId, index, details = `طلب ${index}`,
      platformFee = 10, standardFee = 10) => {
      const created = new Date(stamp + index * 60000).toISOString();
      s.sqlite.prepare(`INSERT INTO orders(id,customer_id,captain_id,type,place_name,
        pickup_address,dropoff_address,details,purchase_estimate,proposed_fare,final_fare,
        platform_fee,standard_platform_fee,status,created_at,updated_at,completed_at)
        VALUES(?,?,?,'purchase','مكان','أ','ب',?,100,60,60,?,?,'completed',?,?,?)`)
        .run(id, customer.user.id, captainId, details, platformFee, standardFee,
          created, created, created);
    };
    for (let i = 1; i <= 35; i += 1) insertOrder(`ord_fee_${kind}_${i}`, captain.user.id, i);
    insertOrder(`ord_fee_${kind}_needle`, captain.user.id, 100, 'طلب إبرة قديم للبحث');
    insertOrder(`ord_fee_${kind}_other`, otherCaptain.user.id, 101, 'طلب كابتن آخر');

    // First page is the newest 30 of THIS captain only; cursor reaches older.
    let r = await s.req(`/api/admin/power/captains/${captain.user.id}/orders?limit=30`,
      { token: support.token });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.total, 36);
    assert.equal(r.data.orders.length, 30);
    assert.equal(r.data.pagination.hasMore, true);
    assert.ok(r.data.orders.every((order) => order.captainId === captain.user.id));
    assert.equal(r.data.orders[0].id, `ord_fee_${kind}_needle`);
    const firstIds = new Set(r.data.orders.map((order) => order.id));
    r = await s.req(`/api/admin/power/captains/${captain.user.id}/orders?limit=30&cursor=${encodeURIComponent(r.data.pagination.nextCursor)}`,
      { token: support.token });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.orders.length, 6);
    assert.equal(r.data.pagination.hasMore, false);
    assert.ok(r.data.orders.every((order) => !firstIds.has(order.id)), 'no page overlap');
    assert.ok(r.data.orders.some((order) => order.id === `ord_fee_${kind}_1`), 'oldest reachable');

    // Search by id and by details reaches an order older than page one.
    r = await s.req(`/api/admin/power/captains/${captain.user.id}/orders?q=${encodeURIComponent('إبرة')}`,
      { token: support.token });
    assert.equal(r.data.total, 1);
    assert.equal(r.data.orders[0].id, `ord_fee_${kind}_needle`);
    r = await s.req(`/api/admin/power/captains/${captain.user.id}/orders?q=ord_fee_${kind}_1`,
      { token: support.token });
    assert.ok(r.data.orders.some((order) => order.id === `ord_fee_${kind}_1`));
    // Arabic-normalized search (Instinct): hamza/ta-marbuta variants and
    // Arabic-Indic digits find the same rows; another captain's order
    // never leaks into this captain's search.
    for (const variant of ['ابره', 'إبره قديم', 'ابرة']) {
      r = await s.req(`/api/admin/power/captains/${captain.user.id}/orders?q=${encodeURIComponent(variant)}`,
        { token: support.token });
      assert.equal(r.data.total, 1, variant);
      assert.equal(r.data.orders[0].id, `ord_fee_${kind}_needle`, variant);
    }
    r = await s.req(`/api/admin/power/captains/${captain.user.id}/orders?q=${encodeURIComponent('طلب ٥')}`,
      { token: support.token });
    assert.ok(r.data.orders.some((order) => order.id === `ord_fee_${kind}_5`));
    r = await s.req(`/api/admin/power/captains/${captain.user.id}/orders?q=${encodeURIComponent('اخر')}`,
      { token: support.token });
    assert.equal(r.data.total, 0, 'other captain order must not leak');
    // Arabic status/type labels staff see are searchable, not only the
    // English stored values: all 36 seeded orders are completed purchases.
    for (const variant of ['خلص', 'مكتمل', 'اشتريلي', 'خلص اشتريلي']) {
      r = await s.req(`/api/admin/power/captains/${captain.user.id}/orders?q=${encodeURIComponent(variant)}`,
        { token: support.token });
      assert.equal(r.data.total, 36, variant);
    }
    r = await s.req(`/api/admin/power/captains/${captain.user.id}/orders?q=${encodeURIComponent('وصلني')}`,
      { token: support.token });
    assert.equal(r.data.total, 0, 'no ride orders seeded for this captain');
    // A non-captain and a plain customer cannot use the list.
    assert.equal((await s.req(`/api/admin/power/captains/${customer.user.id}/orders`,
      { token: support.token })).status, 404);
    assert.equal((await s.req(`/api/admin/power/captains/${captain.user.id}/orders`,
      { token: customer.token })).status, 403);

    // Prior relief 2 on original 10/current 8: support 50% requests 5 of
    // ORIGINAL but only 3 remains under the cumulative cap, so preview
    // refuses with the exact remaining/max percent and writes nothing.
    const orderId = `ord_fee_${kind}_prior`;
    insertOrder(orderId, captain.user.id, 200, 'طلب خصم سابق', 8, 10);
    const now = new Date().toISOString();
    s.sqlite.prepare(`INSERT INTO ledger(id,user_id,order_id,type,amount,reference,metadata,created_at)
      VALUES(?,?,?,'fee_reduction',2,?,'{}',?)`)
      .run(`led_prior_${kind}`, captain.user.id, orderId, `prior:${kind}`, now);
    const preview = (body) => s.req(`/api/admin/power/orders/${orderId}/fee-adjustment/preview`,
      { method: 'POST', token: support.token, body });
    r = await preview({ mode: 'percent', percent: 50 });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(
      (({ currentFee, originalFee, priorRelief, supportMaxRelief, remainingRelief,
        requestedReduction, maxReduction, maxPercent, allowed, code }) =>
        ({ currentFee, originalFee, priorRelief, supportMaxRelief, remainingRelief,
          requestedReduction, maxReduction, maxPercent, allowed, code }))(r.data.feeAdjustmentPreview),
      { currentFee: 8, originalFee: 10, priorRelief: 2, supportMaxRelief: 5,
        remainingRelief: 3, requestedReduction: 5, maxReduction: 3, maxPercent: 30,
        allowed: false, code: 'support_fee_discount_limit' });
    assert.equal(s.sqlite.prepare('SELECT platform_fee FROM orders WHERE id=?').get(orderId).platform_fee, 8,
      'preview writes nothing');

    // 30% previews reduction 3/next 5 and execution lands exactly that.
    r = await preview({ mode: 'percent', percent: 30 });
    assert.equal(r.data.feeAdjustmentPreview.allowed, true);
    assert.equal(r.data.feeAdjustmentPreview.reduction, 3);
    assert.equal(r.data.feeAdjustmentPreview.nextFee, 5);
    const executed = await s.req(`/api/admin/power/orders/${orderId}/fee-adjustment`, {
      method: 'POST', token: support.token,
      body: { mode: 'percent', percent: 30, reason: 'تعويض', managerNote: 'ملاحظة للمدير',
        idempotencyKey: `${kind}-preview-match` } });
    assert.equal(executed.status, 200, JSON.stringify(executed.data));
    assert.equal(executed.data.reduction, r.data.feeAdjustmentPreview.reduction);
    assert.equal(executed.data.feeAdjustmentPreview.nextFee, 5);
    assert.equal(s.sqlite.prepare('SELECT platform_fee FROM orders WHERE id=?').get(orderId).platform_fee, 5);

    // The captain list now carries the same server preview base per order.
    r = await s.req(`/api/admin/power/captains/${captain.user.id}/orders?q=${orderId}`,
      { token: support.token });
    assert.equal(r.data.orders[0].feeAdjustmentPreview.currentFee, 5);
    assert.equal(r.data.orders[0].feeAdjustmentPreview.originalFee, 10);
    assert.equal(r.data.orders[0].feeAdjustmentPreview.priorRelief, 5);
    assert.equal(r.data.orders[0].feeAdjustmentPreview.remainingRelief, 0);
  });
}

test('frontend: internal notes hidden/purged without support.notes; chips and captain orders', () => {
  const app = read('public/app.js');
  const css = read('public/styles.css');
  assert.match(app, /function canUseInternalNotes\(thread = state\.supportThread\)/);
  assert.match(app, /hasAnyCapability\(\['support\.notes'\]\)/);
  assert.match(app, /function purgeInternalNotesState\(\)/);
  assert.match(app, /state\.supportInternal = false;\s*\n\s*state\.supportMessages = state\.supportMessages/);
  const thread = app.slice(app.indexOf('function supportThreadHtml()'),
    app.indexOf('function supportView()'));
  assert.match(thread, /purgeInternalNotesState\(\);/);
  assert.match(thread, /const canInternal = canUseInternalNotes\(thread\);/);
  assert.match(thread, /\$\{canInternal \? `<label class="check-row internal-toggle">/);
  assert.doesNotMatch(thread, /\$\{staff \? `<label class="check-row internal-toggle">/);
  assert.match(app, /const internal = Boolean\(canUseInternalNotes\(\)\s*\n\s*&& \(data\.internal/);
  assert.match(app, /state\.supportInternal = Boolean\(event\.target\.checked && canUseInternalNotes\(\)\);/);
  // Capability loss on revalidation/auth adoption purges before render.
  assert.match(app, /state\.user = data\.user; state\.points = data\.points;\s*\n\s*purgeInternalNotesState\(\);/);
  assert.match(css, /\.support-chip\{[^}]*min-height:44px/);
  assert.match(css, /@media\(max-width:380px\)\{[\s\S]*\.support-thread-row\{align-items:flex-start/);
  assert.match(css, /@media\(max-width:380px\)\{[\s\S]*\.support-thread-side\{[^}]*max-width:34%/);
  // Captain orders are server-loaded with search/pagination, not slice(0,30).
  assert.doesNotMatch(app, /powerOrders\(\)\.filter\(\(order\) => String\(order\.captainId/);
  assert.match(app, /\/api\/admin\/power\/captains\/\$\{encodeURIComponent\(captainId\)\}\/orders/);
  assert.match(app, /id="captain-fee-orders-search"/);
  assert.match(app, /data-action="captain-fee-orders-more"/);
  assert.match(app, /عرض طلبات أقدم/);
  assert.match(app, /fee-adjustment\/preview/);
  assert.match(app, /function captainOrderFeePreviewReady\(order\)/);
  assert.match(app, /captainOrderFeePreviewReady\(selectedOrder\) \? '' : 'disabled/);
});
