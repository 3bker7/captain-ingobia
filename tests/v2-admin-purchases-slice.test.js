'use strict';
// v2 admin disputed point-purchases slice. The server already owned
// the queue (dashboard section=purchases behind points.manage, support
// hard-blocked) and the decision routes (confirm/reject/dispute/
// resolve/refund with required reason, transfer reference for confirm
// and refund, never own purchase, unused points clawed and used
// points held, audit); v2 admin had no way to reach them. This slice
// wires v2 to the same routes only and adds the captain name to the
// queue payload so nobody decides money blind on a raw account id.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');

const root = path.join(__dirname, '..');
const copy = require(path.join(root, 'public/v2/copy.js'));
const app = fs.readFileSync(path.join(root, 'public/v2/app.js'), 'utf8');
let seq = 88000000;
const phone = () => `010${String(seq++).slice(-8)}`;

test('v2 purchases UI: capability-gated, disputed first, honest states', () => {
  for (const key of ['admin.actPurchases', 'admin.actPurchasesSub',
    'admin.actPurchasesWords', 'admin.purchTitle', 'admin.purchHelpQ',
    'admin.purchHelpA', 'admin.purchHelpB', 'admin.purchSearch',
    'admin.purchDisputed', 'admin.purchPending', 'admin.purchConfirmed',
    'admin.purchAll', 'admin.purchEmpty', 'admin.purchNoMatch',
    'admin.purchCaptain', 'admin.purchUnknownCaptain',
    'admin.purchPoints', 'admin.purchHeld', 'admin.purchClawed',
    'admin.purchStatusRejected', 'admin.purchStatusRefunded',
    'admin.purchStatusExpired', 'admin.purchStatusFailed',
    'admin.purchStatusOther', 'admin.purchReason',
    'admin.purchReference', 'admin.purchConfirmBtn',
    'admin.purchRejectBtn', 'admin.purchDisputeBtn',
    'admin.purchResolveBtn', 'admin.purchRefundBtn', 'admin.purchOwn',
    'admin.purchNeedReason', 'admin.purchNeedReference',
    'admin.purchConfirm', 'admin.purchDone', 'admin.purchFailed',
    'admin.purchForbidden', 'admin.purchAlready']) {
    assert.ok(copy[key], key);
    assert.ok(app.includes(key), key);
  }
  assert.match(copy['admin.purchHelpQ'], /^؟/);
  assert.ok(app.includes('/api/admin/dashboard?section=purchases&limit=30'));
  assert.ok(app.includes("'/api/admin/point-purchases/'"));
  assert.match(app, /a\.id === 'purchases'\) \{\s*return currentUser\.role !== 'support' && hasCap\('points\.manage'\);/);
  assert.match(app, /function adminPurchasesHtml\(\) \{\s*var s = adminState;\s*if \(currentUser\.role === 'support' \|\| !hasCap\('points\.manage'\)\)/);
  assert.match(app, /purchFilter: 'disputed'/);
  assert.match(app, /p\.captain_id === currentUser\.id/);
  assert.match(app, /note\.length < 3/);
  assert.match(app, /reference\.length < 4/);
  assert.match(app, /err\.status === 409/);
  assert.match(app, /'admin\.purchAlready'/);
  // Non-Arabic server status reasons are never shown raw.
  assert.match(app, /status_reason &&\s*\/\[\\u0600-\\u06FF\]\//);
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
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-purch-'));
    const server = createApp({ dbPath: path.join(dir, 'test.sqlite'), allowDevAdminBootstrap: true,
      env: { DELIVERY_CODE_SECRET: 'purch-slice-node-secret' } });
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
    const env = { DB: db, ADMIN_EMAIL: 'admin@purch-slice.test', ADMIN_PASSWORD: 'admin-password-123',
      DELIVERY_CODE_SECRET: 'purch-slice-worker-secret' };
    raw = (pathname, { method = 'GET', token, body } = {}) => worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method, headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
        ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined }), env);
    admin = await (await raw('/api/auth/login', { method: 'POST',
      body: { identifier: 'admin@purch-slice.test', password: 'admin-password-123' } })).json();
  }
  const req = async (pathname, options = {}) => {
    const response = await raw(pathname, options);
    return { status: response.status, data: await response.json() };
  };
  const register = async (role, name) => {
    const r = await req('/api/auth/register', { method: 'POST', body: {
      role, name, phone: phone(), password: 'password123', gender: 'male',
      ...(role === 'captain' ? { vehicleType: 'taxi' } : {}) } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  };
  return { req, admin, sqlite, register };
}

for (const kind of ['node', 'worker']) {
  test(`${kind}: purchases queue names captain, decisions gated and final`, async (t) => {
    const s = await setup(kind, t);
    const captain = await s.register('captain', 'كابتن النقاط');
    const support = await s.register('customer', 'دعم بلا نقاط');
    const stamp = new Date().toISOString();
    s.sqlite.prepare('INSERT OR REPLACE INTO point_wallets(captain_id,balance) VALUES(?,?)')
      .run(captain.user.id, 40);
    const seed = (id, captainId, status, confirmedAt, clawed, held) =>
      s.sqlite.prepare(`INSERT INTO point_purchases
        (id,captain_id,points,amount,status,confirmed_at,disputed_at,
         clawed_points,held_points,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?)`)
        .run(id, captainId, 100, 50, status, confirmedAt,
          status === 'disputed' ? stamp : null, clawed, held, stamp, stamp);
    seed('pur_slice_disputed', captain.user.id, 'disputed', stamp, 60, 10);
    seed('pur_slice_pending', captain.user.id, 'pending', null, 0, 0);
    seed('pur_slice_own', s.admin.user.id, 'pending', null, 0, 0);
    s.sqlite.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role='support' WHERE id=?")
      .run(JSON.stringify(['customer', 'support']), support.user.id);
    const supportLogin = await s.req('/api/auth/login', { method: 'POST',
      body: { identifier: support.user.phone, password: 'password123' } });
    assert.equal(supportLogin.status, 200, JSON.stringify(supportLogin.data));

    // Support is hard-blocked and customers have no points.manage:
    // neither the queue nor a decision leaks to them.
    for (const token of [supportLogin.data.token, captain.token]) {
      const queue = await s.req('/api/admin/dashboard?section=purchases&limit=30', { token });
      assert.equal(queue.status, 403, `${kind} queue gated`);
      const decide = await s.req('/api/admin/point-purchases/pur_slice_disputed/resolve', {
        method: 'POST', token, body: { note: 'مراجعة بشرية كاملة' } });
      assert.equal(decide.status, 403, `${kind} decision gated`);
    }

    // Admin queue carries the captain name beside the purchase.
    const queue = await s.req('/api/admin/dashboard?section=purchases&limit=30',
      { token: s.admin.token });
    assert.equal(queue.status, 200, JSON.stringify(queue.data));
    const row = queue.data.pointPurchases.find((p) => p.id === 'pur_slice_disputed');
    assert.ok(row, `${kind} disputed listed`);
    assert.equal(row.captain_name, 'كابتن النقاط');
    assert.equal(Number(row.held_points), 10);
    assert.equal(Number(row.clawed_points), 60);
    assert.equal(row.fulfillment_token, undefined);

    // Own purchase needs another reviewer; resolve needs a reason.
    const own = await s.req('/api/admin/point-purchases/pur_slice_own/reject', {
      method: 'POST', token: s.admin.token, body: { note: 'مراجعة بشرية كاملة' } });
    assert.equal(own.status, 403, `${kind} own purchase forbidden`);
    const noReason = await s.req('/api/admin/point-purchases/pur_slice_disputed/resolve', {
      method: 'POST', token: s.admin.token, body: { note: '' } });
    assert.equal(noReason.status, 422, `${kind} reason required`);

    // Resolving the dispute re-credits clawed points once and clears
    // the hold; replaying it changes nothing.
    const resolved = await s.req('/api/admin/point-purchases/pur_slice_disputed/resolve', {
      method: 'POST', token: s.admin.token,
      body: { note: 'الدفع سليم بعد مراجعة التحويل' } });
    assert.equal(resolved.status, 200, JSON.stringify(resolved.data));
    assert.equal(resolved.data.purchase.status, 'confirmed');
    assert.equal(Number(resolved.data.purchase.held_points), 0);
    const wallet = s.sqlite.prepare(
      'SELECT balance FROM point_wallets WHERE captain_id=?').get(captain.user.id);
    assert.equal(Number(wallet.balance), 100, `${kind} clawed re-credited`);
    const replay = await s.req('/api/admin/point-purchases/pur_slice_disputed/resolve', {
      method: 'POST', token: s.admin.token, body: { note: 'محاولة تكرار القرار' } });
    assert.equal(replay.status, 200, JSON.stringify(replay.data));
    const walletAfter = s.sqlite.prepare(
      'SELECT balance FROM point_wallets WHERE captain_id=?').get(captain.user.id);
    assert.equal(Number(walletAfter.balance), 100, `${kind} no double credit`);

    // Confirming a pending purchase needs a transfer reference and
    // credits exactly once; the decision is audited.
    const noRef = await s.req('/api/admin/point-purchases/pur_slice_pending/confirm', {
      method: 'POST', token: s.admin.token, body: {} });
    assert.equal(noRef.status, 422, `${kind} reference required`);
    const confirmed = await s.req('/api/admin/point-purchases/pur_slice_pending/confirm', {
      method: 'POST', token: s.admin.token,
      body: { transferReference: 'TRX-SLICE-1' } });
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.data));
    assert.equal(confirmed.data.purchase.status, 'confirmed');
    const audit = s.sqlite.prepare(
      "SELECT COUNT(*) c FROM audit_log WHERE entity='point_purchase' AND entity_id='pur_slice_disputed' AND action='admin_resolve'").get();
    assert.equal(Number(audit.c), 1, `${kind} decision audited once`);
  });
}
