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
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-recon-'));
    const server = createApp({ dbPath: path.join(dir, 'test.sqlite'), allowDevAdminBootstrap: true,
      env: { DELIVERY_CODE_SECRET: 'recon-node-secret' } });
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
    const env = { DB: db, ADMIN_EMAIL: 'admin@recon.test', ADMIN_PASSWORD: 'admin-password-123',
      DELIVERY_CODE_SECRET: 'recon-worker-secret' };
    raw = (pathname, { method = 'GET', token, body } = {}) => worker.default.fetch(
      new Request(`https://api.example.test${pathname}`, {
        method, headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined }), env);
    admin = await (await raw('/api/auth/login', { method: 'POST',
      body: { identifier: 'admin@recon.test', password: 'admin-password-123' } })).json();
  }
  const req = async (pathname, options = {}) => {
    const response = await raw(pathname, options);
    return { status: response.status, data: await response.json() };
  };
  const register = async (role) => {
    const r = await req('/api/auth/register', { method: 'POST', body: {
      role, name: role, phone: phone(), password: 'password123', gender: 'male',
      ...(role === 'captain' ? { vehicleType: 'taxi' } : {}) } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  };
  return { req, admin, sqlite, register };
}

for (const kind of ['node', 'worker']) {
  test(`${kind} accounting Cairo periods, date-only range, reconciliation`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register('customer');
    const captain = await s.register('captain');
    const led = (id, userId, orderId, type, amount, reference, createdAt, metadata = null) =>
      s.sqlite.prepare('INSERT INTO ledger(id,user_id,order_id,type,amount,reference,metadata,created_at) VALUES(?,?,?,?,?,?,?,?)')
        .run(id, userId, orderId, type, amount, reference, metadata, createdAt);

    // Cairo boundary entries: UTC substr used to misfile every one.
    led('l_jan1', captain.user.id, null, 'adjustment_credit', 100, 'recon:jan1', '2025-12-31T22:30:00.000Z'); // Cairo Jan 1
    led('l_jan31', captain.user.id, null, 'adjustment_credit', 50, 'recon:jan31', '2026-01-31T21:30:00.000Z'); // Cairo Jan 31
    led('l_feb1', captain.user.id, null, 'adjustment_credit', 25, 'recon:feb1', '2026-01-31T22:30:00.000Z'); // Cairo Feb 1
    led('l_dst_spring', captain.user.id, null, 'adjustment_credit', 10, 'recon:dst-spring', '2026-04-23T22:30:00.000Z'); // Cairo Apr 24 (23h day)
    led('l_dst_spring_next', captain.user.id, null, 'adjustment_credit', 20, 'recon:dst-spring-next', '2026-04-24T21:30:00.000Z'); // Cairo Apr 25
    led('l_dst_fall', captain.user.id, null, 'adjustment_credit', 7, 'recon:dst-fall', '2026-10-28T21:30:00.000Z'); // Cairo Oct 29 (25h)
    led('l_dst_fall_repeat', captain.user.id, null, 'adjustment_credit', 3, 'recon:dst-fall-repeat', '2026-10-29T21:30:00.000Z'); // still Cairo Oct 29
    led('l_dst_fall_next', captain.user.id, null, 'adjustment_credit', 8, 'recon:dst-fall-next', '2026-10-29T22:30:00.000Z'); // Cairo Oct 30

    const summary = async (qs) => {
      const r = await s.req(`/api/admin/power/accounting?${qs}`, { token: s.admin.token });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      return r.data;
    };
    let data = await summary('from=2026-01-01&to=2026-01-31');
    assert.equal(data.summary.timezone, 'Africa/Cairo');
    assert.equal(data.summary.monetaryLedgerTotal, 150, 'to=2026-01-31 includes the whole Cairo day');
    assert.deepEqual(data.summary.daily.map((r) => [r.period, r.total]),
      [['2026-01-31', 50], ['2026-01-01', 100]]);
    assert.deepEqual(data.summary.monthly.map((r) => [r.period, r.total]), [['2026-01', 150]]);
    assert.equal(data.summary.periodMeta.daily.shownTotal
      + data.summary.periodMeta.daily.outsideShownTotal, data.summary.monetaryLedgerTotal);
    assert.equal(data.summary.periodMeta.daily.truncated, false);
    assert.ok(data.ledger.some((r) => r.reference === 'recon:jan31'));
    assert.ok(!data.ledger.some((r) => r.reference === 'recon:feb1'));

    data = await summary('from=2026-04-24&to=2026-04-24');
    assert.equal(data.summary.monetaryLedgerTotal, 10, '23-hour DST day');
    data = await summary('from=2026-10-29&to=2026-10-29');
    assert.equal(data.summary.monetaryLedgerTotal, 10, '25-hour DST day incl. repeated hour');

    // Explicit truncation: >62 Cairo days keeps the recent cap and says so.
    data = await summary('from=2025-01-01&to=2026-01-31');
    assert.equal(data.summary.periodMeta.daily.truncated, true);
    assert.ok(data.summary.periodMeta.daily.totalPeriods > 62);
    assert.equal(data.summary.periodMeta.daily.shownTotal
      + data.summary.periodMeta.daily.outsideShownTotal, data.summary.monetaryLedgerTotal);
    assert.equal(data.summary.periodMeta.balances.cap, 200);

    let r = await s.req('/api/admin/power/accounting?from=2026-02-30', { token: s.admin.token });
    assert.equal(r.status, 422); assert.equal(r.data.code, 'invalid_accounting_date');
    r = await s.req('/api/admin/power/accounting?from=2026-02-01&to=2026-01-01', { token: s.admin.token });
    assert.equal(r.status, 422); assert.equal(r.data.code, 'invalid_accounting_date_range');

    // Clean completed order + wallets that reconcile exactly.
    const stamp = '2026-01-15T10:00:00.000Z';
    const order = (id, status, fare, fee, credit) => s.sqlite.prepare(
      `INSERT INTO orders(id,customer_id,captain_id,type,place_name,pickup_address,dropoff_address,
        details,purchase_estimate,proposed_fare,final_fare,status,platform_fee,standard_platform_fee,
        fare_credit_applied,created_at,updated_at,completed_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, customer.user.id, captain.user.id, 'purchase',
      'محل', 'أ', 'ب', 'غرض', 200, fare, fare, status, fee, fee, credit, stamp, stamp,
      status === 'completed' ? stamp : null);
    order('ord_recon_ok', 'completed', 50, 10, 5);
    led('l_net', captain.user.id, 'ord_recon_ok', 'captain_net_fare', 40, 'recon:net', stamp);
    led('l_fee', captain.user.id, 'ord_recon_ok', 'platform_fee', -10, 'recon:fee', stamp);
    led('l_credit_grant', customer.user.id, null, 'coupon_fare_credit', 20, 'recon:credit-grant', stamp);
    led('l_credit_applied', customer.user.id, 'ord_recon_ok', 'coupon_fare_credit_applied', -5, 'recon:credit-applied', stamp);
    s.sqlite.prepare('UPDATE users SET fare_credit_balance=15 WHERE id=?').run(customer.user.id);
    led('l_points_buy', captain.user.id, null, 'negotiation_points_purchase', -50, 'recon:points-buy', stamp,
      JSON.stringify({ points: 10 }));
    led('l_points_coupon', captain.user.id, null, 'coupon_negotiation_points', 0, 'recon:points-coupon', stamp,
      JSON.stringify({ rewardAmount: 2 }));
    s.sqlite.prepare(`INSERT INTO offers(id,order_id,captain_id,kind,fare,status,idempotency_key,created_at,updated_at)
      VALUES('off_recon','ord_recon_ok',?,'negotiate',55,'rejected','recon-offer',?,?)`)
      .run(captain.user.id, stamp, stamp);
    s.sqlite.prepare(`INSERT INTO negotiation_point_uses(id,offer_id,captain_id,order_id,date_key,source,idempotency_key,created_at)
      VALUES('use_recon','off_recon',?,'ord_recon_ok','2026-01-15','paid','recon-use',?)`)
      .run(captain.user.id, stamp);
    s.sqlite.prepare('INSERT INTO point_wallets(captain_id,balance) VALUES(?,11) ON CONFLICT(captain_id) DO UPDATE SET balance=11')
      .run(captain.user.id);
    // Cancelled order whose money was fully reversed: not a discrepancy.
    order('ord_recon_cancelled_reversed', 'cancelled', 30, 0, 0);
    led('l_cancel_net', captain.user.id, 'ord_recon_cancelled_reversed', 'captain_net_fare', 30, 'recon:cancel-net', stamp);
    led('l_cancel_rev', captain.user.id, 'ord_recon_cancelled_reversed', 'reversal', -30, 'recon:cancel-rev', stamp,
      JSON.stringify({ reversesReference: 'recon:cancel-net' }));

    r = await s.req('/api/admin/power/accounting/legacy-report', { token: s.admin.token });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.report.readOnly, true);
    assert.equal(r.data.report.reconciliation.balanced, true, JSON.stringify(r.data.report.summary));
    assert.ok(r.data.report.reconciliation.checks.every((c) => c.ok));

    // Corrupt every axis; the report must name each, never absorb it.
    led('l_net_dup', captain.user.id, 'ord_recon_ok', 'captain_net_fare', 40, 'recon:net-dup', stamp);
    led('l_orphan', 'missing-user', null, 'adjustment_credit', 1, 'recon:orphan', stamp);
    led('l_invalid', captain.user.id, null, 'adjustment_credit', 'abc', 'recon:invalid', stamp);
    order('ord_recon_cancelled_money', 'cancelled', 30, 0, 0);
    led('l_cancel_money', captain.user.id, 'ord_recon_cancelled_money', 'captain_net_fare', 30, 'recon:cancel-money', stamp);
    s.sqlite.prepare('UPDATE users SET fare_credit_balance=16 WHERE id=?').run(customer.user.id);
    s.sqlite.prepare('UPDATE point_wallets SET balance=12 WHERE captain_id=?').run(captain.user.id);
    assert.throws(() => led('l_dup_ref', captain.user.id, null, 'adjustment_credit', 1, 'recon:net', stamp),
      /UNIQUE/i, 'duplicate reference is prevented by the unique constraint');

    r = await s.req('/api/admin/power/accounting/legacy-report', { token: s.admin.token });
    const report = r.data.report;
    assert.equal(report.reconciliation.balanced, false);
    assert.ok(report.summary.duplicateOrderEntries >= 1, JSON.stringify(report.summary));
    assert.ok(report.summary.orderLedgerMismatch >= 1);
    assert.ok(report.summary.orphanUserLedger >= 1);
    assert.ok(report.summary.invalidMoney.ledgerInvalidAmount >= 1);
    assert.ok(report.summary.cancelledWithMoney >= 1);
    assert.ok(report.summary.fareCreditMismatch >= 1);
    assert.ok(report.summary.pointWalletMismatch >= 1);
    assert.equal(report.summary.duplicateReferences, 0);
    const codes = Object.fromEntries(report.reconciliation.checks.map((c) => [c.code, c.count]));
    assert.ok(codes.duplicate_order_entries >= 1 && codes.invalid_money >= 1
      && codes.cancelled_with_money >= 1 && codes.fare_credit_mismatch >= 1);
  });
}
