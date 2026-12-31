'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');
let seq = 77000000;
const phone = () => `010${String(seq++).slice(-8)}`;

function fakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8'));
  const prepare = (sql) => {
    let params = [];
    const statement = {
      bind(...values) { params = values.map((v) => (v === undefined ? null : v)); return statement; },
      async first() { return sqlite.prepare(sql).get(...params) || null; },
      async all() { return { results: sqlite.prepare(sql).all(...params) }; },
      async run() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
      _runSync() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
    };
    return statement;
  };
  return { sqlite, prepare, async batch(statements) {
    sqlite.exec('BEGIN IMMEDIATE');
    try { const results = statements.map((s) => s._runSync()); sqlite.exec('COMMIT'); return results; }
    catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  } };
}

async function setup(kind, t) {
  let raw; let admin; let sqlite;
  if (kind === 'node') {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-fee-idem-'));
    const server = createApp({ dbPath: path.join(dir, 'test.sqlite'), allowDevAdminBootstrap: true,
      env: { DELIVERY_CODE_SECRET: 'fee-idem-node-secret' } });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(async () => { await new Promise((r) => server.close(r)); fs.rmSync(dir, { recursive: true, force: true }); });
    const base = `http://127.0.0.1:${server.address().port}`;
    raw = (pathname, { method = 'GET', token, body } = {}) => fetch(`${base}${pathname}`, { method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    sqlite = server.db;
    admin = await (await raw('/api/auth/login', { method: 'POST',
      body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } })).json();
  } else {
    const worker = await import('../worker/src/index.js');
    const db = fakeD1(); sqlite = db.sqlite;
    const env = { DB: db, ADMIN_EMAIL: 'admin@fee-idem.test', ADMIN_PASSWORD: 'admin-password-123',
      DELIVERY_CODE_SECRET: 'fee-idem-worker-secret' };
    raw = (pathname, { method = 'GET', token, body } = {}) => worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method, headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
        ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined }), env);
    admin = await (await raw('/api/auth/login', { method: 'POST',
      body: { identifier: 'admin@fee-idem.test', password: 'admin-password-123' } })).json();
  }
  const req = async (pathname, options = {}) => {
    const response = await raw(pathname, options);
    return { status: response.status, headers: response.headers, data: await response.json() };
  };
  const register = async (role) => {
    const r = await req('/api/auth/register', { method: 'POST', body: {
      role, name: role, phone: phone(), password: 'password123', gender: 'male',
      ...(role === 'captain' ? { vehicleType: 'taxi' } : {}) } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  };
  return { raw, req, admin, sqlite, register };
}

for (const kind of ['node', 'worker']) {
  test(`${kind} fee adjustment/refund idempotency binds the operation, exemptionsGranted filters, legacy ledger export pages`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register('customer');
    const captain = await s.register('captain');
    const other = await s.register('captain');
    const stamp = new Date().toISOString();
    const order = (id, fee = 10) => s.sqlite.prepare(`INSERT INTO orders(id,customer_id,captain_id,type,place_name,
      pickup_address,dropoff_address,details,purchase_estimate,proposed_fare,final_fare,status,platform_fee,
      standard_platform_fee,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(id, customer.user.id, captain.user.id, 'purchase', 'محل', 'أ', 'ب', 'غرض', 200, 50, 50,
        'completed', fee, 10, stamp, stamp);
    const feeOf = (id) => s.sqlite.prepare('SELECT platform_fee FROM orders WHERE id=?').get(id).platform_fee;
    const adjust = (orderId, body, token = s.admin.token) =>
      s.req(`/api/admin/power/orders/${orderId}/fee-adjustment`, { method: 'POST', token, body });
    const refund = (orderId, body, token = s.admin.token) =>
      s.req(`/api/admin/power/orders/${orderId}/action`, { method: 'POST', token, body: { action: 'refund_fee', ...body } });

    // fee-adjustment: exact retry duplicates, any different operation 409s.
    order('ord_fee_1');
    const op1 = { mode: 'percent', percent: 50, reason: 'تعويض تأخير', idempotencyKey: `${kind}-fee-op1` };
    let r = await adjust('ord_fee_1', op1);
    assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.reduction, 5); assert.equal(feeOf('ord_fee_1'), 5);
    r = await adjust('ord_fee_1', op1);
    assert.equal(r.status, 200); assert.equal(r.data.duplicatePrevented, true); assert.equal(feeOf('ord_fee_1'), 5);
    for (const different of [
      { ...op1, percent: 25 },
      { ...op1, reason: 'سبب مختلف' },
      { mode: 'fixed', amount: 5, reason: op1.reason, idempotencyKey: op1.idempotencyKey },
      { ...op1, managerNote: 'ملاحظة مختلفة' },
    ]) {
      r = await adjust('ord_fee_1', different);
      assert.equal(r.status, 409, JSON.stringify(different)); assert.equal(r.data.code, 'idempotency_conflict');
    }
    order('ord_fee_2');
    r = await adjust('ord_fee_2', op1); // same key, different order
    assert.equal(r.status, 409); assert.equal(r.data.code, 'idempotency_conflict'); assert.equal(feeOf('ord_fee_2'), 10);
    // Same operation by a different executor is also a conflict.
    const staff = await s.register('customer');
    await s.req(`/api/admin/power/users/${staff.user.id}/action`, { method: 'POST', token: s.admin.token,
      body: { action: 'mode', roles: ['customer', 'admin'], activeRole: 'admin', reason: 'تعيين مدير', expiresAt: new Date(Date.now() + 30 * 86400000).toISOString() } });
    const admin2 = (await s.req('/api/auth/login', { method: 'POST',
      body: { identifier: staff.user.phone, password: 'password123' } })).data;
    r = await adjust('ord_fee_1', op1, admin2.token);
    assert.equal(r.status, 409); assert.equal(r.data.code, 'idempotency_conflict');
    assert.equal(s.sqlite.prepare('SELECT COUNT(*) c FROM ledger WHERE reference=?')
      .get(`fee_adjustment:${require('node:crypto').createHash('sha256').update(`${kind}-fee-op1`).digest('hex')}`).c, 1);

    // Waive retry after the fee reached zero still duplicates, never 422.
    const waive = { mode: 'waive', reason: 'إعفاء كامل', idempotencyKey: `${kind}-fee-waive` };
    r = await adjust('ord_fee_2', waive);
    assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(feeOf('ord_fee_2'), 0);
    r = await adjust('ord_fee_2', waive);
    assert.equal(r.status, 200); assert.equal(r.data.duplicatePrevented, true);
    r = await adjust('ord_fee_2', { ...waive, mode: 'refund' });
    assert.equal(r.status, 409); assert.equal(r.data.code, 'idempotency_conflict');

    // refund_fee: exact retry duplicates, different percent/order/endpoint 409s.
    order('ord_fee_3');
    const refundOp = { percent: 50, reason: 'استرداد جزئي', idempotencyKey: `${kind}-fee-refund` };
    r = await refund('ord_fee_3', refundOp);
    assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(feeOf('ord_fee_3'), 5);
    r = await refund('ord_fee_3', refundOp);
    assert.equal(r.status, 200); assert.equal(r.data.duplicatePrevented, true); assert.equal(feeOf('ord_fee_3'), 5);
    r = await refund('ord_fee_3', { ...refundOp, percent: 25 });
    assert.equal(r.status, 409); assert.equal(r.data.code, 'idempotency_conflict');
    r = await refund('ord_fee_1', refundOp);
    assert.equal(r.status, 409); assert.equal(r.data.code, 'idempotency_conflict');
    // Cross-endpoint reuse of either key is a different operation.
    r = await adjust('ord_fee_3', { mode: 'refund', reason: refundOp.reason, idempotencyKey: refundOp.idempotencyKey });
    assert.equal(r.status, 409); assert.equal(r.data.code, 'idempotency_conflict');
    r = await refund('ord_fee_1', { percent: 50, reason: op1.reason, idempotencyKey: op1.idempotencyKey });
    assert.equal(r.status, 409); assert.equal(r.data.code, 'idempotency_conflict');

    // Legacy rows (no operation fingerprint) still match their exact retry
    // and reject a different percent, on both endpoints.
    order('ord_fee_legacy1', 5);
    s.sqlite.prepare('INSERT INTO ledger VALUES(?,?,?,?,?,?,?,?)').run(`led_legacy_adj_${kind}`, captain.user.id,
      'ord_fee_legacy1', 'fee_reduction', 5, `fee_adjustment:${kind}-legacy-adj`,
      JSON.stringify({ mode: 'percent', currentFee: 10, originalFee: 10, priorRelief: 0, reduction: 5,
        reason: 'تخفيض قديم', managerNote: null, by: s.admin.user.id, byRole: 'admin' }), stamp);
    r = await adjust('ord_fee_legacy1', { mode: 'percent', percent: 50, reason: 'تخفيض قديم', idempotencyKey: `${kind}-legacy-adj` });
    assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.duplicatePrevented, true);
    r = await adjust('ord_fee_legacy1', { mode: 'percent', percent: 25, reason: 'تخفيض قديم', idempotencyKey: `${kind}-legacy-adj` });
    assert.equal(r.status, 409); assert.equal(r.data.code, 'idempotency_conflict');
    order('ord_fee_legacy2', 5);
    s.sqlite.prepare('INSERT INTO ledger VALUES(?,?,?,?,?,?,?,?)').run(`led_legacy_ref_${kind}`, captain.user.id,
      'ord_fee_legacy2', 'fee_refund', 5, `fee_adjustment:${kind}-legacy-ref`,
      JSON.stringify({ reason: 'استرداد قديم', managerNote: '', originalFee: 10, priorRelief: 0,
        by: s.admin.user.id, byRole: 'admin' }), stamp);
    r = await refund('ord_fee_legacy2', { percent: 50, reason: 'استرداد قديم', idempotencyKey: `${kind}-legacy-ref` });
    assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.duplicatePrevented, true);
    r = await refund('ord_fee_legacy2', { percent: 25, reason: 'استرداد قديم', idempotencyKey: `${kind}-legacy-ref` });
    assert.equal(r.status, 409); assert.equal(r.data.code, 'idempotency_conflict');
    assert.equal(feeOf('ord_fee_legacy1'), 5); assert.equal(feeOf('ord_fee_legacy2'), 5);

    // exemptionsGranted: user/date filters + only grants in force now.
    const day = 24 * 3600 * 1000;
    const iso = (offset) => new Date(Date.now() + offset).toISOString();
    const grant = (id, userId, { starts = null, expires = null, status = 'active', created = stamp } = {}) =>
      s.sqlite.prepare(`INSERT INTO fee_exemptions(id,user_id,kind,amount,orders_total,orders_remaining,
        starts_at,expires_at,status,reason,created_by,idempotency_key,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, userId, 'orders', 2, 2, 2, starts, expires, status,
        'اختبار', s.admin.user.id, id, created, created);
    grant(`ex_valid_${kind}`, captain.user.id);
    grant(`ex_old_valid_${kind}`, captain.user.id, { created: iso(-400 * day) });
    grant(`ex_expired_${kind}`, captain.user.id, { expires: iso(-day) });
    grant(`ex_future_${kind}`, captain.user.id, { starts: iso(day) });
    grant(`ex_revoked_${kind}`, captain.user.id, { status: 'revoked' });
    grant(`ex_other_${kind}`, other.user.id);
    const summary = async (query) => {
      const res = await s.req(`/api/admin/power/accounting?${query}`, { token: s.admin.token });
      assert.equal(res.status, 200, JSON.stringify(res.data));
      return res.data.summary.exemptionsGranted;
    };
    assert.equal(await summary(new URLSearchParams({ userId: captain.user.id })), 2, 'captain statement: own in-force grants only');
    assert.equal(await summary(new URLSearchParams({ userId: other.user.id })), 1);
    assert.equal(await summary(new URLSearchParams({ userId: captain.user.id, from: iso(-30 * day) })), 1, 'date filter applies');
    assert.equal(await summary(new URLSearchParams()), 3, 'global: in-force grants across users');

    // Legacy ledger.csv: cursor pages + completeness, tied timestamps.
    for (let i = 0; i < 5; i++) {
      s.sqlite.prepare('INSERT INTO ledger VALUES(?,?,?,?,?,?,?,?)').run(`led_legacy_export_${kind}_${i}`,
        captain.user.id, 'ord_fee_1', 'adjustment_credit', i + 1, `legacy-export-${kind}-${i}`, '{}', stamp);
    }
    const seen = new Set(); let cursor = null; let complete = false; let pages = 0;
    do {
      const query = new URLSearchParams({ userId: captain.user.id, type: 'adjustment_credit', limit: '2' });
      if (cursor) query.set('cursor', cursor);
      const response = await s.raw(`/api/admin/export/ledger.csv?${query}`, { token: s.admin.token });
      assert.equal(response.status, 200);
      assert.ok(response.headers.get('x-accounting-export-generated-at'));
      const lines = (await response.text()).replace(/^\ufeff/, '').trim().split('\n').slice(1).filter(Boolean);
      assert.equal(Number(response.headers.get('x-accounting-export-row-count')), lines.length);
      for (const line of lines) {
        const idCell = line.split(',')[0].replaceAll('"', '');
        assert.ok(!seen.has(idCell), `duplicate ${idCell}`); seen.add(idCell);
      }
      complete = response.headers.get('x-accounting-export-is-complete') === 'true';
      cursor = response.headers.get('x-accounting-export-next-cursor');
      if (!complete) assert.ok(cursor, 'incomplete page must carry a cursor');
      pages += 1;
    } while (!complete && pages < 20);
    assert.equal(complete, true);
    assert.equal(seen.size, 5);
    const bad = await s.req('/api/admin/export/ledger.csv?cursor=not-a-cursor', { token: s.admin.token });
    assert.equal(bad.status, 422); assert.equal(bad.data.code, 'invalid_cursor');
  });
}

test('frontend legacy ledger export follows the cursor to completion', () => {
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  assert.match(app, /downloadAccountingCsv\('\/api\/admin\/export\/ledger\.csv', 'ingobia-ledger\.csv'\)/);
  assert.match(app, /partial file is never presented as complete/);
});
