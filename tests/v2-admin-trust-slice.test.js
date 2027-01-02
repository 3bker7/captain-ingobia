'use strict';
// v2 admin trust-incidents slice. The server already owned the queue
// (dashboard section=trust behind trust.manage) and the review route
// (reason required for terminal decisions, probation/restriction by
// server policy, disputed order needs an explicit outcome, terminal
// correction only to a different decision) and the legacy UI already
// reviewed incidents; v2 admin had no way to reach them. This slice
// wires v2 to the same routes only, adds account/reporter names and
// the linked order status to the queue payload so nobody decides
// blind on a raw id, and hard-blocks support from trust.manage even
// via a grant (admin/developer only).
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
let seq = 78000000;
const phone = () => `010${String(seq++).slice(-8)}`;

test('v2 trust UI: admin/developer section, search/filter, reasoned decision', () => {
  for (const key of ['admin.actTrust', 'admin.actTrustSub',
    'admin.actTrustWords', 'admin.trustTitle', 'admin.trustHelpQ',
    'admin.trustHelpA', 'admin.trustHelpB', 'admin.trustSearch',
    'admin.trustAll', 'admin.trustReported', 'admin.trustResolved',
    'admin.trustEmpty', 'admin.trustNoMatch', 'admin.trustAccount',
    'admin.trustReporter', 'admin.trustUnknownName',
    'admin.trustDetails', 'admin.trustEvidence',
    'admin.trustReviewNote', 'admin.trustProbationUntil',
    'admin.trustRestrictionMonitoring', 'admin.trustRestrictionLimited',
    'admin.trustRestrictionPaused', 'admin.trustTypeSafety',
    'admin.trustTypeAbuse', 'admin.trustTypePayment',
    'admin.trustTypeOther', 'admin.trustSeverityMinor',
    'admin.trustSeverityMedium', 'admin.trustSeveritySerious',
    'admin.trustDecisionReason', 'admin.trustProveBtn',
    'admin.trustRejectBtn', 'admin.trustResolveBtn',
    'admin.trustCorrectNote', 'admin.trustOwnIncident',
    'admin.trustNeedReason', 'admin.trustNeedOutcome',
    'admin.trustConfirm', 'admin.trustDone', 'admin.trustFailed',
    'admin.trustForbidden', 'admin.trustAlready']) {
    assert.ok(copy[key], key);
    assert.ok(app.includes(key), key);
  }
  assert.match(copy['admin.trustHelpQ'], /^؟/);
  // Same server routes as legacy; section, screen and decision all
  // require admin/developer plus the explicit trust.manage capability.
  assert.ok(app.includes('/api/admin/dashboard?section=trust&limit=30'));
  assert.ok(app.includes("'/api/admin/incidents/'"));
  assert.match(app, /a\.id === 'trust'\) \{\s*return \['admin', 'developer'\]/);
  assert.match(app, /function adminTrustHtml\(\) \{/);
  assert.match(app, /data-trust-act/);
  assert.match(app, /data-trust-filter/);
  assert.match(app, /data-trust-outcome/);
  // Reason required before any request; disputed order needs its
  // outcome chosen first; 409 refreshes, 403 is named honestly.
  assert.match(app, /admin\.trustNeedReason/);
  assert.match(app, /admin\.trustNeedOutcome/);
  assert.match(app, /'admin\.trustAlready'/);
  assert.match(app, /trustFilter: 'open'/);
  assert.match(app, /admin\.trustEmpty/);
  assert.match(app, /admin\.trustNoMatch/);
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
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-trust-'));
    const server = createApp({ dbPath: path.join(dir, 'test.sqlite'), allowDevAdminBootstrap: true,
      env: { DELIVERY_CODE_SECRET: 'trust-slice-node-secret' } });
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
    const env = { DB: db, ADMIN_EMAIL: 'admin@trust-slice.test', ADMIN_PASSWORD: 'admin-password-123',
      DELIVERY_CODE_SECRET: 'trust-slice-worker-secret' };
    raw = (pathname, { method = 'GET', token, body } = {}) => worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method, headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
        ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined }), env);
    admin = await (await raw('/api/auth/login', { method: 'POST',
      body: { identifier: 'admin@trust-slice.test', password: 'admin-password-123' } })).json();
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
  test(`${kind}: trust queue names parties, support hard-blocked, decision final`, async (t) => {
    const s = await setup(kind, t);
    const target = await s.register('captain', 'كابتن عليه واقعة');
    const reporter = await s.register('customer', 'عميل بلّغ');
    const support = await s.register('customer', 'دعم ممنوع من الثقة');
    const stamp = new Date().toISOString();
    s.sqlite.prepare(`INSERT INTO orders(id,customer_id,captain_id,type,place_name,pickup_address,dropoff_address,details,purchase_estimate,proposed_fare,status,created_at,updated_at)
      VALUES('ord_trust_1',?,?,'ride','مكان','من','إلى','مشوار',0,100,'disputed',?,?)`)
      .run(reporter.user.id, target.user.id, stamp, stamp);
    s.sqlite.prepare(`INSERT INTO complaints(id,order_id,reporter_id,against_id,category,details,status,created_at,updated_at)
      VALUES('cmp_trust_1','ord_trust_1',?,?,'safety','بلاغ سلامة مفصل','open',?,?)`)
      .run(reporter.user.id, target.user.id, stamp, stamp);
    s.sqlite.prepare(`INSERT INTO trust_incidents(id,user_id,reporter_id,order_id,complaint_id,type,severity,status,details,created_at,updated_at)
      VALUES('inc_slice_1',?,?,'ord_trust_1','cmp_trust_1','safety','serious','reported','بلاغ سلامة مفصل',?,?)`)
      .run(target.user.id, reporter.user.id, stamp, stamp);
    // Support with an explicit trust.manage grant is still hard-blocked.
    s.sqlite.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role='support' WHERE id=?")
      .run(JSON.stringify(['customer', 'support']), support.user.id);
    const expiry = new Date(Date.now() + 30 * 86400000).toISOString();
    s.sqlite.prepare(`INSERT INTO capability_grants(id,subject_type,subject_id,capability,granted_by,reason,expires_at,revoked_at,created_at,updated_at)
      VALUES('cap_trust_support','user',?,'trust.manage',?,'محاولة منح',?,NULL,?,?)`)
      .run(support.user.id, s.admin.user.id, expiry, stamp, stamp);
    const supportLogin = await s.req('/api/auth/login', { method: 'POST',
      body: { identifier: support.user.phone, password: 'password123' } });
    assert.equal(supportLogin.status, 200, JSON.stringify(supportLogin.data));
    const me = await s.req('/api/me', { token: supportLogin.data.token });
    assert.ok(!(me.data.user.capabilities || []).includes('trust.manage'),
      `${kind} support never holds trust.manage`);

    for (const token of [supportLogin.data.token, reporter.token]) {
      const queue = await s.req('/api/admin/dashboard?section=trust&limit=30', { token });
      assert.equal(queue.status, 403, `${kind} queue gated`);
      assert.ok(!JSON.stringify(queue.data).includes('inc_slice_1'),
        `${kind} no incident leak in refusal`);
      const decide = await s.req('/api/admin/incidents/inc_slice_1/review', {
        method: 'POST', token, body: { decision: 'rejected', note: 'مراجعة كاملة للبلاغ' } });
      assert.equal(decide.status, 403, `${kind} review gated`);
    }

    // Admin queue carries names and the disputed order status.
    const queue = await s.req('/api/admin/dashboard?section=trust&limit=30',
      { token: s.admin.token });
    assert.equal(queue.status, 200, JSON.stringify(queue.data));
    const row = queue.data.trustIncidents.find((i) => i.id === 'inc_slice_1');
    assert.ok(row, `${kind} incident listed`);
    assert.equal(row.userName, 'كابتن عليه واقعة');
    assert.equal(row.reporterName, 'عميل بلّغ');
    assert.equal(row.orderStatus, 'disputed');

    // Terminal decision on a disputed order needs note and outcome.
    const noNote = await s.req('/api/admin/incidents/inc_slice_1/review', {
      method: 'POST', token: s.admin.token,
      body: { decision: 'proven', note: '', outcome: 'cancel' } });
    assert.equal(noNote.status, 422, `${kind} note required`);
    const noOutcome = await s.req('/api/admin/incidents/inc_slice_1/review', {
      method: 'POST', token: s.admin.token,
      body: { decision: 'proven', note: 'ثبت البلاغ بعد المراجعة' } });
    assert.equal(noOutcome.status, 422, `${kind} outcome required`);

    const decided = await s.req('/api/admin/incidents/inc_slice_1/review', {
      method: 'POST', token: s.admin.token,
      body: { decision: 'proven', note: 'ثبت البلاغ بعد مراجعة الأدلة', outcome: 'cancel' } });
    assert.equal(decided.status, 200, JSON.stringify(decided.data));
    assert.equal(decided.data.incident.status, 'proven');
    assert.ok(decided.data.incident.probationUntil, `${kind} probation set by server`);
    const order = s.sqlite.prepare("SELECT status FROM orders WHERE id='ord_trust_1'").get();
    assert.equal(order.status, 'cancelled', `${kind} dispute outcome applied`);

    // Same decision cannot repeat; a written correction can flip it.
    const repeat = await s.req('/api/admin/incidents/inc_slice_1/review', {
      method: 'POST', token: s.admin.token,
      body: { decision: 'proven', note: 'تكرار نفس القرار' } });
    assert.equal(repeat.status, 409, `${kind} repeat refused`);
    const corrected = await s.req('/api/admin/incidents/inc_slice_1/review', {
      method: 'POST', token: s.admin.token,
      body: { decision: 'rejected', note: 'دليل جديد يبرئ الكابتن' } });
    assert.equal(corrected.status, 200, JSON.stringify(corrected.data));
    assert.equal(corrected.data.incident.status, 'rejected');
    const audit = s.sqlite.prepare(
      "SELECT COUNT(*) c FROM audit_log WHERE entity='trust_incident' AND entity_id='inc_slice_1' AND action LIKE 'review:%'").get();
    assert.equal(Number(audit.c), 2, `${kind} both decisions audited`);
  });
}
