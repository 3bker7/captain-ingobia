'use strict';
// v2 admin CSV exports slice. The server already owned every export
// (capability per dataset, formula-escaped cells, 5000-row cap with
// completeness headers, cursor paging for accounting/ledger, audit,
// rate limit) and the legacy UI already downloaded them; v2 admin had
// no way to reach them. This slice wires v2 to the same routes only:
// a dataset button exists only with its capability, cursor exports
// are followed to completion, and a capped file is never presented
// as complete.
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

test('v2 exports UI: capability-gated datasets, honest states', () => {
  for (const key of ['admin.actExports', 'admin.actExportsSub',
    'admin.actExportsWords', 'admin.exportsTitle', 'admin.exportsHelpQ',
    'admin.exportsHelpA', 'admin.exportsHelpB', 'admin.exportsNone',
    'admin.exportAccounting', 'admin.exportOrders', 'admin.exportUsers',
    'admin.exportLedger', 'admin.exportComplaints', 'admin.exportBusy',
    'admin.exportDone', 'admin.exportEmpty', 'admin.exportTruncated',
    'admin.exportFailed', 'admin.exportForbidden', 'admin.exportRate']) {
    assert.ok(copy[key], key);
    assert.ok(app.includes(key), key);
  }
  assert.match(copy['admin.exportsHelpQ'], /^؟/);
  // Same server routes as legacy, one explicit capability per dataset.
  for (const route of ['/api/admin/power/accounting/export.csv',
    '/api/admin/export/orders.csv', '/api/admin/export/users.csv',
    '/api/admin/export/ledger.csv', '/api/admin/export/complaints.csv']) {
    assert.ok(app.includes(route), route);
  }
  for (const cap of ['accounting.export', 'exports.orders', 'exports.users',
    'exports.ledger', 'exports.complaints']) {
    assert.ok(app.includes(`cap: '${cap}'`), cap);
  }
  // Section and buttons follow the signed-in account's capabilities;
  // a download re-checks the capability before any request.
  assert.match(app, /a\.id === 'exports'[\s\S]{0,120}hasCap\(d\.cap\)/);
  assert.match(app, /EXPORT_DATASETS\.filter\(function \(d\) \{ return hasCap\(d\.cap\); \}\)/);
  assert.match(app, /if \(s\.exportBusy \|\| !hasCap\(dataset\.cap\)\) return;/);
  assert.match(app, /data-admin-export=/);
  // Cursor exports followed to the server-declared end; capped files
  // and empty files are announced, never dressed as complete.
  assert.match(app, /x-accounting-export-next-cursor/);
  assert.match(app, /x-accounting-export-is-complete/);
  assert.match(app, /x-export-truncated/);
  assert.match(app, /truncated \? 'admin\.exportTruncated'/);
  assert.match(app, /rows === 0 \? 'admin\.exportEmpty'/);
  assert.match(app, /res\.status === 403 \? 'admin\.exportForbidden'/);
  assert.match(app, /res\.status === 429 \? 'admin\.exportRate'/);
  // An error body is never saved as a CSV file.
  assert.match(app, /type\.indexOf\('text\/csv'\) === -1/);
  assert.match(app, /credentials: 'include'/);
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
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-exports-'));
    const server = createApp({ dbPath: path.join(dir, 'test.sqlite'), allowDevAdminBootstrap: true,
      env: { DELIVERY_CODE_SECRET: 'exports-node-secret' } });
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
    const env = { DB: db, ADMIN_EMAIL: 'admin@exports.test', ADMIN_PASSWORD: 'admin-password-123',
      DELIVERY_CODE_SECRET: 'exports-worker-secret' };
    raw = (pathname, { method = 'GET', token, body } = {}) => worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method, headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
        ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined }), env);
    admin = await (await raw('/api/auth/login', { method: 'POST',
      body: { identifier: 'admin@exports.test', password: 'admin-password-123' } })).json();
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
  return { req, raw, admin, sqlite, register };
}

for (const kind of ['node', 'worker']) {
  test(`${kind}: admin CSV exports capability-gated, formula-safe, complete`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register('customer');
    const support = await s.register('customer');
    const stamp = new Date().toISOString();
    // Hostile cell content that must never become a spreadsheet formula.
    s.sqlite.prepare('UPDATE users SET name=? WHERE id=?')
      .run('=2+5+cmd', customer.user.id);
    s.sqlite.prepare(`INSERT INTO complaints(id,order_id,reporter_id,against_id,category,details,status,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?)`)
      .run('cmp_exp', null, customer.user.id, null, 'general', '@SUM(1+1)', 'open', stamp, stamp);
    for (let i = 0; i < 3; i += 1) {
      s.sqlite.prepare('INSERT INTO ledger(id,user_id,order_id,type,amount,reference,created_at) VALUES(?,?,?,?,?,?,?)')
        .run(`led_exp_${i}`, customer.user.id, null, 'platform_fee', 10 + i,
          `ref-${i}`, new Date(Date.now() - i * 1000).toISOString());
    }
    s.sqlite.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role='support' WHERE id=?")
      .run(JSON.stringify(['customer', 'support']), support.user.id);
    const supportLogin = await s.req('/api/auth/login', { method: 'POST',
      body: { identifier: support.user.phone, password: 'password123' } });
    assert.equal(supportLogin.status, 200, JSON.stringify(supportLogin.data));

    const datasets = ['/api/admin/power/accounting/export.csv',
      '/api/admin/export/orders.csv', '/api/admin/export/users.csv',
      '/api/admin/export/ledger.csv', '/api/admin/export/complaints.csv'];
    // Support (no export capability by default) and customers get
    // nothing, and no CSV body leaks in the refusal.
    for (const route of datasets) {
      for (const token of [supportLogin.data.token, customer.token]) {
        const res = await s.raw(route, { token });
        assert.equal(res.status, 403, `${kind} ${route}`);
        assert.ok(!(await res.text()).includes('=2+5'), `${kind} ${route} leak`);
      }
    }

    const users = await s.raw('/api/admin/export/users.csv', { token: s.admin.token });
    assert.equal(users.status, 200);
    assert.match(users.headers.get('content-type') || '', /text\/csv/);
    assert.equal(users.headers.get('x-export-truncated'), 'false');
    assert.equal(users.headers.get('x-export-is-complete'), 'true');
    const usersCsv = await users.text();
    assert.ok(usersCsv.includes(`"'=2+5+cmd"`), `${kind} formula cell escaped`);
    assert.ok(!usersCsv.includes('password'), `${kind} no credential columns`);
    assert.equal(Number(users.headers.get('x-export-row-count')),
      usersCsv.replace(/^\ufeff/, '').trim().split('\n').length - 1);

    const complaints = await s.raw('/api/admin/export/complaints.csv', { token: s.admin.token });
    assert.equal(complaints.status, 200);
    assert.ok((await complaints.text()).includes(`"'@SUM(1+1)"`),
      `${kind} complaint formula escaped`);

    // Accounting cursor: page 1 declares incompleteness with a cursor,
    // following it reaches the declared-complete end with every row.
    const page1 = await s.raw('/api/admin/power/accounting/export.csv?limit=2',
      { token: s.admin.token });
    assert.equal(page1.status, 200);
    assert.equal(page1.headers.get('x-accounting-export-is-complete'), 'false');
    const cursor = page1.headers.get('x-accounting-export-next-cursor');
    assert.ok(cursor, `${kind} next cursor`);
    await page1.text();
    const page2 = await s.raw(`/api/admin/power/accounting/export.csv?limit=2&cursor=${encodeURIComponent(cursor)}`,
      { token: s.admin.token });
    assert.equal(page2.status, 200);
    assert.equal(page2.headers.get('x-accounting-export-is-complete'), 'true');
    assert.ok((await page2.text()).includes('led_exp_2'), `${kind} last row reached`);

    // Orders export is honestly empty here: header only, zero rows,
    // still declared complete rather than an error.
    const orders = await s.raw('/api/admin/export/orders.csv', { token: s.admin.token });
    assert.equal(orders.status, 200);
    assert.equal(orders.headers.get('x-export-row-count'), '0');
    assert.equal(orders.headers.get('x-export-is-complete'), 'true');
    assert.equal((await orders.text()).replace(/^\ufeff/, '').trim().split('\n').length, 1);
  });
}
