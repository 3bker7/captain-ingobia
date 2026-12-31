'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');
let seq = 88000000;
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
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-accounting-export-'));
    const server = createApp({ dbPath: path.join(dir, 'test.sqlite'), allowDevAdminBootstrap: true,
      env: { DELIVERY_CODE_SECRET: 'accounting-export-node-secret' } });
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
    const env = { DB: db, ADMIN_EMAIL: 'admin@accounting-export.test', ADMIN_PASSWORD: 'admin-password-123',
      DELIVERY_CODE_SECRET: 'accounting-export-worker-secret' };
    raw = (pathname, { method = 'GET', token, body } = {}) => worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method, headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
        ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined }), env);
    admin = await (await raw('/api/auth/login', { method: 'POST',
      body: { identifier: 'admin@accounting-export.test', password: 'admin-password-123' } })).json();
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
  test(`${kind} accounting export cursor/metadata, settlement validation, reversal, legacy read-only`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register('customer');
    const captain = await s.register('captain');
    const stranger = await s.register('customer');
    const stamp = new Date().toISOString();
    s.sqlite.prepare(`INSERT INTO orders(id,customer_id,captain_id,type,place_name,pickup_address,dropoff_address,
      details,purchase_estimate,proposed_fare,final_fare,status,platform_fee,standard_platform_fee,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run('ord_acct_1', customer.user.id, captain.user.id, 'purchase',
      'محل', 'أ', 'ب', 'غرض', 200, 50, 50, 'completed', 10, 10, stamp, stamp);

    const settle = (body) => s.req('/api/admin/power/accounting/adjustments',
      { method: 'POST', token: s.admin.token, body: { reason: 'تسوية اختبار', ...body } });

    // User/order existence + relationship + sign/fee target validation.
    let r = await settle({ type: 'adjustment_credit', amount: 5, userId: 'missing', idempotencyKey: `${kind}-bad-user` });
    assert.equal(r.status, 404); assert.equal(r.data.code, 'accounting_user_not_found');
    r = await settle({ type: 'adjustment_credit', amount: 5, userId: captain.user.id, orderId: 'missing', idempotencyKey: `${kind}-bad-order` });
    assert.equal(r.status, 404); assert.equal(r.data.code, 'accounting_order_not_found');
    r = await settle({ type: 'adjustment_credit', amount: 5, userId: stranger.user.id, orderId: 'ord_acct_1', idempotencyKey: `${kind}-unrelated` });
    assert.equal(r.status, 422); assert.equal(r.data.code, 'accounting_user_order_mismatch');
    r = await settle({ type: 'adjustment_credit', amount: -5, userId: captain.user.id, idempotencyKey: `${kind}-negative` });
    assert.equal(r.status, 422); assert.equal(r.data.code, 'invalid_accounting_amount');
    r = await settle({ type: 'fee_refund', amount: 5, userId: captain.user.id, idempotencyKey: `${kind}-fee-no-order` });
    assert.equal(r.status, 422); assert.equal(r.data.code, 'accounting_fee_target_required');

    // Valid related settlement, exact idempotent retry, conflicting reuse.
    const creditBody = { type: 'adjustment_credit', amount: 25, userId: captain.user.id,
      orderId: 'ord_acct_1', idempotencyKey: `${kind}-credit-25` };
    r = await settle(creditBody);
    assert.equal(r.status, 201, JSON.stringify(r.data));
    const original = r.data.entry;
    r = await settle(creditBody);
    assert.equal(r.status, 200); assert.equal(r.data.duplicatePrevented, true); assert.equal(r.data.entry.id, original.id);
    r = await settle({ ...creditBody, amount: 26 });
    assert.equal(r.status, 409); assert.equal(r.data.code, 'idempotency_conflict');

    // Reversal must identify and exactly match the original.
    r = await settle({ type: 'reversal', idempotencyKey: `${kind}-rev-missing` });
    assert.equal(r.status, 422); assert.equal(r.data.code, 'reversal_original_required');
    r = await settle({ type: 'reversal', reversesReference: 'missing-ref', idempotencyKey: `${kind}-rev-notfound` });
    assert.equal(r.status, 404); assert.equal(r.data.code, 'reversal_original_not_found');
    r = await settle({ type: 'reversal', reversesReference: original.reference, amount: 24, idempotencyKey: `${kind}-rev-amount` });
    assert.equal(r.status, 422); assert.equal(r.data.code, 'reversal_amount_mismatch');
    r = await settle({ type: 'reversal', reversesReference: original.reference, userId: customer.user.id, idempotencyKey: `${kind}-rev-user` });
    assert.equal(r.status, 422); assert.equal(r.data.code, 'reversal_user_mismatch');
    r = await settle({ type: 'reversal', reversesReference: original.reference, orderId: 'ord_other', idempotencyKey: `${kind}-rev-order` });
    assert.equal(r.status, 422); assert.equal(r.data.code, 'reversal_order_mismatch');

    const reversalBody = { type: 'reversal', reversesReference: original.reference, idempotencyKey: `${kind}-rev-25` };
    r = await settle(reversalBody);
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.entry.amount, -25);
    assert.equal(r.data.entry.user_id, captain.user.id);
    assert.equal(r.data.entry.order_id, 'ord_acct_1');
    const reversal = r.data.entry;
    r = await settle(reversalBody);
    assert.equal(r.status, 200); assert.equal(r.data.duplicatePrevented, true); assert.equal(r.data.entry.id, reversal.id);
    r = await settle({ ...reversalBody, idempotencyKey: `${kind}-rev-again` });
    assert.equal(r.status, 409); assert.equal(r.data.code, 'reversal_already_exists');
    r = await settle({ type: 'reversal', reversesReference: reversal.reference, idempotencyKey: `${kind}-rev-reversal` });
    assert.equal(r.status, 409); assert.equal(r.data.code, 'reversal_of_reversal_forbidden');

    // Informational fee breakdown cannot be reversed into a balance credit.
    s.sqlite.prepare('INSERT INTO ledger VALUES(?,?,?,?,?,?,?,?)').run(`led_info_${kind}`, captain.user.id,
      'ord_acct_1', 'platform_fee', -10, `info-fee-${kind}`, '{}', stamp);
    r = await settle({ type: 'reversal', reversesReference: `info-fee-${kind}`, idempotencyKey: `${kind}-rev-info` });
    assert.equal(r.status, 409); assert.equal(r.data.code, 'reversal_informational_forbidden');

    // Concurrent identical settlements and concurrent reversals: one lands.
    const concurrentBody = { type: 'adjustment_credit', amount: 7, userId: captain.user.id,
      orderId: 'ord_acct_1', idempotencyKey: `${kind}-concurrent` };
    const concurrent = await Promise.all([settle(concurrentBody), settle(concurrentBody), settle(concurrentBody)]);
    assert.equal(concurrent.filter((x) => x.status === 201).length, 1, JSON.stringify(concurrent.map((x) => x.data)));
    assert.equal(s.sqlite.prepare('SELECT COUNT(*) c FROM ledger WHERE reference=?')
      .get(`accounting_adjustment:${require('node:crypto').createHash('sha256').update(`${kind}-concurrent`).digest('hex')}`).c, 1);
    const concurrentOriginal = concurrent.find((x) => x.status === 201).data.entry;
    const reversalRace = await Promise.all([1, 2].map((n) => settle({ type: 'reversal',
      reversesReference: concurrentOriginal.reference, idempotencyKey: `${kind}-rev-race-${n}` })));
    assert.equal(reversalRace.filter((x) => x.status === 201).length, 1, JSON.stringify(reversalRace.map((x) => x.data)));
    assert.equal(s.sqlite.prepare("SELECT COUNT(*) c FROM ledger WHERE type='reversal' AND json_extract(metadata,'$.reversesReference')=?")
      .get(concurrentOriginal.reference).c, 1);
    // Audit + notification only for the landed concurrent settlement.
    assert.equal(s.sqlite.prepare("SELECT COUNT(*) c FROM audit_log WHERE entity='ledger' AND entity_id=?")
      .get(concurrentOriginal.id).c, 1);

    // Export/accounting keyset pages with tied timestamps: no skip/dup,
    // explicit metadata + isComplete + nextCursor in JSON and CSV headers.
    for (let i = 0; i < 5; i++) {
      s.sqlite.prepare('INSERT INTO ledger VALUES(?,?,?,?,?,?,?,?)').run(`led_export_${kind}_${i}`,
        captain.user.id, 'ord_acct_1', 'adjustment_credit', i + 1, `export-${kind}-${i}`, '{}', stamp);
    }
    const seen = new Set(); let cursor = null; let pages = 0;
    do {
      const query = new URLSearchParams({ userId: captain.user.id, type: 'adjustment_credit', limit: '2' });
      if (cursor) query.set('cursor', cursor);
      const page = await s.req(`/api/admin/power/accounting?${query}`, { token: s.admin.token });
      assert.equal(page.status, 200, JSON.stringify(page.data));
      assert.equal(page.data.metadata.rowCount, page.data.ledger.length);
      assert.equal(page.data.pagination.isComplete, page.data.metadata.isComplete);
      for (const row of page.data.ledger) { assert.ok(!seen.has(row.id), `duplicate ${row.id}`); seen.add(row.id); }
      cursor = page.data.metadata.nextCursor; pages += 1;
      if (!cursor) assert.equal(page.data.metadata.isComplete, true);
    } while (cursor && pages < 20);
    assert.ok(seen.size >= 7);

    const csvSeen = new Set(); cursor = null; let csvComplete = false; pages = 0;
    do {
      const query = new URLSearchParams({ userId: captain.user.id, type: 'adjustment_credit', limit: '2' });
      if (cursor) query.set('cursor', cursor);
      const response = await s.raw(`/api/admin/power/accounting/export.csv?${query}`, { token: s.admin.token });
      assert.equal(response.status, 200);
      assert.ok(response.headers.get('x-accounting-export-generated-at'));
      const text = await response.text();
      const lines = text.replace(/^\ufeff/, '').trim().split('\n').slice(1).filter(Boolean);
      assert.equal(Number(response.headers.get('x-accounting-export-row-count')), lines.length);
      for (const line of lines) {
        const idCell = line.split(',')[0].replaceAll('"', '');
        assert.ok(!csvSeen.has(idCell), `csv duplicate ${idCell}`); csvSeen.add(idCell);
      }
      csvComplete = response.headers.get('x-accounting-export-is-complete') === 'true';
      cursor = response.headers.get('x-accounting-export-next-cursor');
      if (!csvComplete) assert.ok(cursor);
      pages += 1;
    } while (!csvComplete && pages < 20);
    assert.equal(csvComplete, true);
    assert.deepEqual([...csvSeen].sort(), [...seen].sort());

    r = await s.req('/api/admin/power/accounting?cursor=not-a-cursor', { token: s.admin.token });
    assert.equal(r.status, 422); assert.equal(r.data.code, 'invalid_cursor');
    r = await s.req('/api/admin/power/accounting?userId=missing-user', { token: s.admin.token });
    assert.equal(r.status, 404); assert.equal(r.data.code, 'accounting_user_not_found');

    // Legacy report: finds pre-fix suspects/anomalies, writes nothing.
    s.sqlite.prepare('UPDATE users SET fee_exempt_orders=2 WHERE id=?').run(captain.user.id);
    s.sqlite.prepare(`INSERT INTO fee_exemptions(id,user_id,kind,amount,orders_total,orders_remaining,starts_at,expires_at,
      status,reason,created_by,idempotency_key,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(`fee_legacy_${kind}`, captain.user.id, 'orders', 0, 2, 2, null, null, 'active', 'legacy',
        s.admin.user.id, `legacy-${kind}`, stamp, stamp);
    s.sqlite.prepare('INSERT INTO ledger VALUES(?,?,?,?,?,?,?,?)').run(`led_orphan_user_${kind}`, 'missing-user',
      null, 'adjustment_credit', 3, `orphan-user-${kind}`, '{}', stamp);
    s.sqlite.prepare('INSERT INTO ledger VALUES(?,?,?,?,?,?,?,?)').run(`led_orphan_order_${kind}`, captain.user.id,
      'missing-order', 'adjustment_credit', 3, `orphan-order-${kind}`, '{}', stamp);
    s.sqlite.prepare('INSERT INTO ledger VALUES(?,?,?,?,?,?,?,?)').run(`led_unrelated_${kind}`, stranger.user.id,
      'ord_acct_1', 'adjustment_credit', 3, `unrelated-${kind}`, '{}', stamp);
    s.sqlite.prepare('INSERT INTO ledger VALUES(?,?,?,?,?,?,?,?)').run(`led_legacy_rev_dup_${kind}`, captain.user.id,
      'ord_acct_1', 'reversal', -25, `legacy-rev-dup-${kind}`,
      JSON.stringify({ reversesReference: original.reference }), stamp);
    const before = {
      ledger: s.sqlite.prepare('SELECT COUNT(*) c, COALESCE(SUM(amount),0) total FROM ledger').get(),
      audit: s.sqlite.prepare('SELECT COUNT(*) c FROM audit_log').get().c,
      counter: s.sqlite.prepare('SELECT fee_exempt_orders FROM users WHERE id=?').get(captain.user.id).fee_exempt_orders,
      remaining: s.sqlite.prepare('SELECT orders_remaining FROM fee_exemptions WHERE id=?').get(`fee_legacy_${kind}`).orders_remaining,
    };
    r = await s.req('/api/admin/power/accounting/legacy-report', { token: s.admin.token });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.report.readOnly, true);
    assert.equal(r.data.report.productionSettlementPerformed, false);
    assert.equal(r.data.report.requiresOwnerApprovalBeforeSettlement, true);
    assert.equal(r.data.report.metadata.isComplete, true);
    assert.ok(r.data.report.summary.possibleDoubleOrdersExemptions >= 1);
    assert.ok(r.data.report.summary.orphanUserLedger >= 1);
    assert.ok(r.data.report.summary.orphanOrderLedger >= 1);
    assert.ok(r.data.report.summary.unrelatedUserOrderLedger >= 1);
    assert.ok(r.data.report.reversalIssues.some((x) => x.issues.includes('duplicate_reversal')));
    const after = {
      ledger: s.sqlite.prepare('SELECT COUNT(*) c, COALESCE(SUM(amount),0) total FROM ledger').get(),
      audit: s.sqlite.prepare('SELECT COUNT(*) c FROM audit_log').get().c,
      counter: s.sqlite.prepare('SELECT fee_exempt_orders FROM users WHERE id=?').get(captain.user.id).fee_exempt_orders,
      remaining: s.sqlite.prepare('SELECT orders_remaining FROM fee_exemptions WHERE id=?').get(`fee_legacy_${kind}`).orders_remaining,
    };
    assert.deepEqual(after, before, 'legacy report must not settle or write anything');
  });
}

test('frontend accounting export follows cursor to completion and legacy report is read-only copy', () => {
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  assert.match(app, /x-accounting-export-is-complete/);
  assert.match(app, /x-accounting-export-next-cursor/);
  assert.match(app, /partial file is never presented as complete/);
  assert.match(app, /accounting-legacy-report/);
  assert.match(app, /ما اتعملش أي تسوية أو تعديل إنتاجي/);
  assert.match(app, /reversesReference/);
});
