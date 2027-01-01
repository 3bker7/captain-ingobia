'use strict';
// v2 admin fraud-signals slice. The server already owned the review
// queue (dashboard section=fraud behind trust.manage, review route
// with never-own-flag, required reason, no automatic penalty, audit)
// and the legacy UI already reviewed flags; v2 admin had no way to
// reach them. This slice wires v2 to the same routes only, adds the
// account name to the queue payload so nobody decides blind on a raw
// id, and never shows a raw server reason code.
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
let seq = 77000000;
const phone = () => `010${String(seq++).slice(-8)}`;

test('v2 fraud UI: capability-gated section, plain reasons, honest states', () => {
  for (const key of ['admin.actFraud', 'admin.actFraudSub',
    'admin.actFraudWords', 'admin.fraudTitle', 'admin.fraudHelpQ',
    'admin.fraudHelpA', 'admin.fraudHelpB', 'admin.fraudSearch',
    'admin.fraudAll', 'admin.fraudOpen', 'admin.fraudDismissed',
    'admin.fraudConfirmed', 'admin.fraudEmpty', 'admin.fraudNoMatch',
    'admin.fraudAccount', 'admin.fraudUnknownAccount',
    'admin.fraudSeverityHigh', 'admin.fraudSeverityMedium',
    'admin.fraudSeverityLow', 'admin.fraudSeverityOther',
    'admin.fraudLinkedOrder', 'admin.fraudReasonFinancials',
    'admin.fraudReasonCouponIdentity', 'admin.fraudReasonDocumentShared',
    'admin.fraudReasonCancelBurst', 'admin.fraudReasonRatingCollusion',
    'admin.fraudReasonPaymentMismatch', 'admin.fraudReasonPaymentReuse',
    'admin.fraudReasonOther', 'admin.fraudDecisionReason',
    'admin.fraudDismissBtn', 'admin.fraudConfirmBtn',
    'admin.fraudOwnFlag', 'admin.fraudNeedReason', 'admin.fraudConfirm',
    'admin.fraudDone', 'admin.fraudFailed', 'admin.fraudForbidden',
    'admin.fraudAlready']) {
    assert.ok(copy[key], key);
    assert.ok(app.includes(key), key);
  }
  assert.match(copy['admin.fraudHelpQ'], /^؟/);
  // Same server routes as legacy, one explicit capability for the
  // section, its buttons and the decision itself.
  assert.ok(app.includes('/api/admin/dashboard?section=fraud&limit=30'));
  assert.ok(app.includes("'/api/admin/fraud-flags/'"));
  assert.match(app, /a\.id === 'fraud'\) return hasCap\('trust\.manage'\);/);
  assert.match(app, /function adminFraudHtml\(\) \{\s*var s = adminState;\s*if \(!hasCap\('trust\.manage'\)\)/);
  assert.match(app, /if \(!hasCap\('trust\.manage'\) \|\| adminState\.busy\) return;/);
  // Own flag is explained, never offered a decision button.
  assert.match(app, /f\.user_id === currentUser\.id/);
  // Known codes map to plain Arabic; unknown non-Arabic codes fall
  // back to a generic line instead of leaking raw server text.
  assert.match(app, /FRAUD_REASON_KEYS/);
  assert.match(app, /return t\('admin\.fraudReasonOther'\);/);
  // Reason required before any request; refusal and already-reviewed
  // are announced honestly, and 409 refreshes the queue.
  assert.match(app, /reason\.length < 3/);
  assert.match(app, /err\.status === 409/);
  assert.match(app, /'admin\.fraudAlready'/);
  assert.match(app, /err\.status === 403\s*\n?\s*\? 'admin\.fraudForbidden'/);
  // Queue defaults to what still needs a human; empty and no-match
  // are different honest states.
  assert.match(app, /fraudFilter: 'open'/);
  assert.match(app, /admin\.fraudEmpty/);
  assert.match(app, /admin\.fraudNoMatch/);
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
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-fraud-'));
    const server = createApp({ dbPath: path.join(dir, 'test.sqlite'), allowDevAdminBootstrap: true,
      env: { DELIVERY_CODE_SECRET: 'fraud-slice-node-secret' } });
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
    const env = { DB: db, ADMIN_EMAIL: 'admin@fraud-slice.test', ADMIN_PASSWORD: 'admin-password-123',
      DELIVERY_CODE_SECRET: 'fraud-slice-worker-secret' };
    raw = (pathname, { method = 'GET', token, body } = {}) => worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method, headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
        ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined }), env);
    admin = await (await raw('/api/auth/login', { method: 'POST',
      body: { identifier: 'admin@fraud-slice.test', password: 'admin-password-123' } })).json();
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
  test(`${kind}: fraud queue names the account, review is gated and final`, async (t) => {
    const s = await setup(kind, t);
    const flagged = await s.register('customer', 'حساب تحت المراجعة');
    const support = await s.register('customer', 'دعم بلا صلاحية ثقة');
    const stamp = new Date().toISOString();
    s.sqlite.prepare(`INSERT INTO fraud_flags(id,user_id,order_id,reason,severity,status,created_at)
      VALUES(?,?,?,?,?,?,?)`)
      .run('flg_slice_1', flagged.user.id, null, 'cancellation_burst_review', 'medium', 'open', stamp);
    s.sqlite.prepare(`INSERT INTO fraud_flags(id,user_id,order_id,reason,severity,status,created_at)
      VALUES(?,?,?,?,?,?,?)`)
      .run('flg_slice_own', s.admin.user.id, null, 'rating_collusion_review', 'high', 'open', stamp);
    s.sqlite.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role='support' WHERE id=?")
      .run(JSON.stringify(['customer', 'support']), support.user.id);
    const supportLogin = await s.req('/api/auth/login', { method: 'POST',
      body: { identifier: support.user.phone, password: 'password123' } });
    assert.equal(supportLogin.status, 200, JSON.stringify(supportLogin.data));

    // Support has no trust.manage by default and customers have none:
    // neither the queue nor a decision leaks to them.
    for (const token of [supportLogin.data.token, flagged.token]) {
      const queue = await s.req('/api/admin/dashboard?section=fraud&limit=30', { token });
      assert.equal(queue.status, 403, `${kind} queue gated`);
      assert.ok(!JSON.stringify(queue.data).includes('cancellation_burst_review'),
        `${kind} no flag leak in refusal`);
      const decide = await s.req('/api/admin/fraud-flags/flg_slice_1/review', {
        method: 'POST', token, body: { decision: 'dismissed', reason: 'مراجعة بشرية كاملة' } });
      assert.equal(decide.status, 403, `${kind} review gated`);
    }

    // Admin queue carries the account name beside the raw flag fields.
    const queue = await s.req('/api/admin/dashboard?section=fraud&limit=30',
      { token: s.admin.token });
    assert.equal(queue.status, 200, JSON.stringify(queue.data));
    const row = queue.data.fraudFlags.find((f) => f.id === 'flg_slice_1');
    assert.ok(row, `${kind} flag listed`);
    assert.equal(row.user_name, 'حساب تحت المراجعة');
    assert.equal(row.status, 'open');

    // No reason, no decision; own flag needs another reviewer.
    const noReason = await s.req('/api/admin/fraud-flags/flg_slice_1/review', {
      method: 'POST', token: s.admin.token, body: { decision: 'dismissed', reason: '' } });
    assert.equal(noReason.status, 422, `${kind} reason required`);
    const own = await s.req('/api/admin/fraud-flags/flg_slice_own/review', {
      method: 'POST', token: s.admin.token,
      body: { decision: 'dismissed', reason: 'مراجعة بشرية كاملة' } });
    assert.equal(own.status, 403, `${kind} own flag forbidden`);

    // A real decision lands once, is audited, and cannot be replayed.
    const decided = await s.req('/api/admin/fraud-flags/flg_slice_1/review', {
      method: 'POST', token: s.admin.token,
      body: { decision: 'confirmed', reason: 'ثبت النمط بعد مراجعة الطلبات' } });
    assert.equal(decided.status, 200, JSON.stringify(decided.data));
    assert.equal(decided.data.fraudFlag.status, 'confirmed');
    const replay = await s.req('/api/admin/fraud-flags/flg_slice_1/review', {
      method: 'POST', token: s.admin.token,
      body: { decision: 'dismissed', reason: 'محاولة تغيير القرار' } });
    assert.equal(replay.status, 409, `${kind} decision is final`);
    const audit = s.sqlite.prepare(
      "SELECT COUNT(*) c FROM audit_log WHERE entity='fraud_flag' AND entity_id='flg_slice_1'").get();
    assert.equal(Number(audit.c), 1, `${kind} decision audited once`);
  });
}
