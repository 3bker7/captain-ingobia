'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('frontend mergeFirstPage: poll refresh keeps extra pages, deepest cursor', () => {
  const app = read('public/app.js');
  const start = app.indexOf('function mergeFirstPage(');
  const end = app.indexOf('let loadOrdersInFlight', start);
  assert.ok(start > 0 && end > start);
  const mergeFirstPage = new Function('asArray',
    `${app.slice(start, end)}; return mergeFirstPage;`)((v) => (Array.isArray(v) ? v : []));
  const rows = (ids) => ids.map((id) => ({ id }));
  // Loaded 2 pages (60), poll returns fresh first page with one new row:
  // extra rows survive below, fresh wins, deepest cursor preserved.
  const existing = rows(Array.from({ length: 60 }, (_, i) => `o${60 - i}`));
  const fresh = rows(['o61', ...Array.from({ length: 29 }, (_, i) => `o${60 - i}`)]);
  const merged = mergeFirstPage(existing, fresh, 30, 'cursor60', true,
    { nextCursor: 'cursor30', hasMore: true });
  assert.equal(merged.rows.length, 61);
  assert.equal(merged.rows[0].id, 'o61');
  assert.equal(merged.rows.at(-1).id, 'o1', 'oldest loaded row not wiped by poll');
  assert.equal(merged.cursor, 'cursor60');
  assert.equal(merged.hasMore, true);
  // Whole list fits first page: replace outright (deletions cannot linger).
  const whole = mergeFirstPage(existing, rows(['o2', 'o1']), 30, 'cursor60', true,
    { nextCursor: null, hasMore: false });
  assert.deepEqual(whole.rows.map((r) => r.id), ['o2', 'o1']);
  assert.equal(whole.cursor, null); assert.equal(whole.hasMore, false);
  // Only one page loaded: plain replace, no unbounded accumulation.
  const onePage = mergeFirstPage(rows(['o30', 'o29']), rows(['o31', 'o30']), 30,
    'cursor30', true, { nextCursor: 'cursor31', hasMore: true });
  assert.deepEqual(onePage.rows.map((r) => r.id), ['o31', 'o30']);
  assert.equal(onePage.cursor, 'cursor31');
  // Every paged list uses the merge; admin loads by section.
  for (const marker of ['mergeFirstPage(state.myOrders', 'mergeFirstPage(state.openOrders',
    'mergeFirstPage(state.supportThreads', 'mergeFirstPage(state.powerOverview?.users',
    'mergeFirstPage(state.admin?.[key]']) assert.ok(app.includes(marker), marker);
  assert.match(app, /\/api\/admin\/dashboard\?section=\$\{adminSection\}/);
  assert.match(app, /\/api\/admin\/power\/overview\?section=\$\{encodeURIComponent\(wanted\)\}/);
  assert.match(app, /powerLoadedSections\.includes\(section\)/);
  assert.match(app, /adminLoadedSections\.includes\(dashSection\)/);
  assert.doesNotMatch(app, /api\('\/api\/admin\/power\/overview\?usersLimit=50'\)/,
    'no unscoped power overview fetch remains');
  assert.doesNotMatch(app, /api\('\/api\/admin\/dashboard\?ordersLimit=30&usersLimit=30'\)/,
    'no unscoped dashboard fetch remains');
  assert.doesNotMatch(app, /\/api\/admin\/dashboard\?ordersLimit/,
    'admin load-more is section-scoped too');
  assert.match(app, /loadAdminListSections/);
  assert.match(app, /admin-list:/);
  assert.match(app, /admin-load-lists/);
});

async function nodeSetup(t) {
  const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await fetch(`${base}${pathname}`, { method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json() };
  };
  const admin = (await req('/api/auth/login', { method: 'POST',
    body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } })).data;
  return { server, req, admin, base };
}

test('Node admin sections: dashboard/power slices only, invalid section 422', async (t) => {
  const { server, req, admin, base } = await nodeSetup(t);
  const home = await req('/api/admin/dashboard?section=home', { token: admin.token });
  assert.equal(home.status, 200, JSON.stringify(home.data));
  assert.deepEqual(Object.keys(home.data.stats).sort(), ['openComplaints', 'orders', 'pendingCaptains', 'waitingSupportThreads']);
  for (const key of ['users', 'orders', 'ledger', 'audit', 'coupons', 'complaints']) {
    assert.ok(!(key in home.data), `home slice must not carry ${key}`);
  }
  const users = await req('/api/admin/dashboard?section=users&usersLimit=5', { token: admin.token });
  assert.ok(Array.isArray(users.data.users)); assert.ok(!('orders' in users.data));
  assert.ok(!('ledger' in users.data)); assert.deepEqual(users.data.stats, {});
  const orders = await req('/api/admin/dashboard?section=orders&ordersLimit=5', { token: admin.token });
  assert.ok(Array.isArray(orders.data.orders)); assert.ok(!('users' in orders.data));
  const overview = await req('/api/admin/dashboard?section=overview', { token: admin.token });
  assert.equal(overview.status, 200, JSON.stringify(overview.data));
  assert.ok(overview.data.stats && typeof overview.data.stats.customers === 'number');
  for (const key of ['users', 'orders', 'complaints', 'captainDocuments', 'pointPurchases',
    'coupons', 'feeTiers', 'fraudFlags', 'trustIncidents', 'safetyViolations', 'providers',
    'providerEvents', 'phoneVerificationChallenges', 'notificationDeliveries', 'audit', 'ledger']) {
    assert.ok(!(key in overview.data), `overview summary must not carry ${key}`);
  }
  // Lists live behind their own keyset-paginated sections; summary stats
  // are cached for 5s, lists are not.
  const db = server.db;
  const stamp = (i) => new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString();
  for (let i = 0; i < 3; i++) {
    db.prepare(`INSERT INTO complaints(id,reporter_id,category,details,status,sla_due_at,created_at,updated_at)
      VALUES(?,?, 'quality','تفاصيل','open',?,?,?)`)
      .run(`cmp_perf_${i}`, admin.user.id, stamp(i), stamp(i), stamp(i));
  }
  const overviewCached = await req('/api/admin/dashboard?section=overview', { token: admin.token });
  assert.equal(overviewCached.data.stats.openComplaints, overview.data.stats.openComplaints,
    'short summary cache serves the second overview');
  const complaints1 = await req('/api/admin/dashboard?section=complaints&limit=2', { token: admin.token });
  assert.equal(complaints1.data.complaints.length, 2);
  assert.ok(complaints1.data.pagination.complaints.hasMore);
  const complaints2 = await req(`/api/admin/dashboard?section=complaints&limit=2&cursor=${
    encodeURIComponent(complaints1.data.pagination.complaints.nextCursor)}`, { token: admin.token });
  const complaintIds = [...complaints1.data.complaints, ...complaints2.data.complaints].map((row) => row.id);
  assert.equal(new Set(complaintIds).size, 3, 'complaint pages neither repeat nor skip');
  for (let i = 0; i < 2; i++) {
    db.prepare(`INSERT INTO coupons(id,code,title,audience,reward_type,amount,created_at,updated_at)
      VALUES(?,?, 'كوبون','both','negotiation_points',1,?,?)`)
      .run(`cpn_perf_${i}`, `PERF${i}`, stamp(i), stamp(i));
  }
  const coupons = await req('/api/admin/dashboard?section=coupons&limit=1', { token: admin.token });
  assert.equal(coupons.data.coupons.length, 1);
  assert.ok(coupons.data.pagination.coupons.hasMore);
  const feeTiers = await req('/api/admin/dashboard?section=fee-tiers&limit=2', { token: admin.token });
  assert.ok(Array.isArray(feeTiers.data.feeTiers) && feeTiers.data.pagination.feeTiers);
  db.prepare(`INSERT INTO captain_documents(id,captain_id,document_type,file_name,mime_type,size_bytes,sha256,
    data_url,status,created_at,updated_at) VALUES('doc_perf',?,'national_id','id.png','image/png',10,'abc',?,'pending',?,?)`)
    .run(admin.user.id, `data:image/png;base64,${'A'.repeat(5000)}`, stamp(9), stamp(9));
  const documents = await req('/api/admin/dashboard?section=documents&limit=5', { token: admin.token });
  assert.equal(documents.data.captainDocuments.length, 1);
  assert.ok(!('dataUrl' in documents.data.captainDocuments[0])
    && !JSON.stringify(documents.data).includes('AAAA'), 'document list never carries image data');
  // Role slices: support cannot see coupons or money stats, and that
  // redaction must not poison the shared summary cache.
  const makeRole = async (role, phone) => {
    const registered = (await req('/api/auth/register', { method: 'POST', body: {
      role: 'customer', name: role, phone, password: 'password123', gender: 'male' } })).data;
    db.prepare('UPDATE users SET multi_role_enabled=1, granted_roles=?, active_role=? WHERE id=?')
      .run(JSON.stringify(['customer', role]), role, registered.user.id);
    db.prepare('UPDATE sessions SET active_role=? WHERE user_id=?').run(role, registered.user.id);
    return registered;
  };
  const support = await makeRole('support', '01077770101');
  const supportOverview = await req('/api/admin/dashboard?section=overview', { token: support.token });
  assert.ok(!('platformFees' in supportOverview.data.stats));
  const supportCoupons = await req('/api/admin/dashboard?section=coupons', { token: support.token });
  assert.equal(supportCoupons.status, 403);
  assert.equal(supportCoupons.data.code, 'coupon_support_forbidden');
  const supportComplaints = await req('/api/admin/dashboard?section=complaints&limit=5', { token: support.token });
  assert.equal(supportComplaints.status, 200);
  const developer = await makeRole('developer', '01077770102');
  const developerCoupons = await req('/api/admin/dashboard?section=coupons&limit=1', { token: developer.token });
  assert.equal(developerCoupons.status, 200, 'developer keeps coupon access');
  const adminOverviewAgain = await req('/api/admin/dashboard?section=overview', { token: admin.token });
  assert.ok('platformFees' in adminOverviewAgain.data.stats, 'redaction does not poison cache');
  // Node static parity with Pages: hashed build assets are immutable,
  // shell/service worker revalidate, plain assets are not immutable.
  const shell = await (await fetch(`${base}/`)).text();
  const assetPath = shell.match(/\/assets\/app\.[a-f0-9]{12}\.min\.js/)?.[0];
  assert.ok(assetPath, 'shell references a hashed app asset');
  const asset = await fetch(`${base}${assetPath}`);
  assert.equal(asset.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  const sw = await fetch(`${base}/sw.js`);
  assert.equal(sw.headers.get('cache-control'), 'no-cache');
  const plain = await fetch(`${base}/manifest.webmanifest`);
  assert.doesNotMatch(plain.headers.get('cache-control') || '', /immutable/);
  const bad = await req('/api/admin/dashboard?section=nope', { token: admin.token });
  assert.equal(bad.status, 422); assert.equal(bad.data.code, 'invalid_admin_section');

  const powerUsers = await req('/api/admin/power/overview?section=users&usersLimit=5', { token: admin.token });
  assert.ok(Array.isArray(powerUsers.data.users));
  for (const key of ['grants', 'accounting', 'ledger', 'feeExemptions', 'audit', 'capabilities']) {
    assert.ok(!(key in powerUsers.data), `users slice must not carry ${key}`);
  }
  const powerOverview = await req('/api/admin/power/overview?section=overview', { token: admin.token });
  assert.ok(powerOverview.data.support && Array.isArray(powerOverview.data.audit));
  assert.ok(!('users' in powerOverview.data) && !('ledger' in powerOverview.data));
  const powerCaps = await req('/api/admin/power/overview?section=capabilities', { token: admin.token });
  assert.ok(Array.isArray(powerCaps.data.capabilities) && Array.isArray(powerCaps.data.grants));
  assert.ok(!('accounting' in powerCaps.data));
  const powerBad = await req('/api/admin/power/overview?section=nope', { token: admin.token });
  assert.equal(powerBad.status, 422); assert.equal(powerBad.data.code, 'invalid_admin_section');
  // Legacy unscoped payload still works.
  const full = await req('/api/admin/power/overview?usersLimit=5', { token: admin.token });
  assert.ok(Array.isArray(full.data.users) && 'accounting' in full.data);
});

test('Node indexes + EXPLAIN: mine/earnings/support use 0023 indexes, no temp sort', async (t) => {
  const { server, req } = await nodeSetup(t);
  const db = server.db;
  const names = db.prepare("SELECT name FROM sqlite_master WHERE type='index'").all().map((r) => r.name);
  for (const name of ['idx_orders_customer_created_id', 'idx_orders_captain_created_id',
    'idx_orders_captain_earnings', 'idx_support_threads_priority_page',
    'idx_support_threads_user_priority_page', 'idx_support_threads_assigned_priority_page',
    'idx_support_messages_thread_visible_page']) assert.ok(names.includes(name), name);
  db.exec('PRAGMA foreign_keys=OFF; BEGIN');
  const ins = db.prepare(`INSERT INTO orders(id,customer_id,captain_id,type,place_name,pickup_address,
    dropoff_address,details,purchase_estimate,proposed_fare,final_fare,platform_fee,status,created_at,updated_at)
    VALUES(?,?,?,?, 'p','a','b','d',100,60,60,10,?,?,?)`);
  for (let i = 0; i < 2000; i++) {
    const ts = new Date(Date.UTC(2026, 0, 1) + i * 1000).toISOString();
    ins.run(`ox${i}`, `cust${i % 20}`, `cap${i % 20}`, 'purchase', i % 3 ? 'completed' : 'published', ts, ts);
  }
  const th = db.prepare(`INSERT INTO support_threads(id,user_id,subject,status,assigned_to,created_at,updated_at)
    VALUES(?,?,'s',?,?,?,?)`);
  for (let i = 0; i < 2000; i++) {
    const ts = new Date(Date.UTC(2026, 0, 1) + i * 1000).toISOString();
    th.run(`tx${i}`, `u${i % 20}`, ['open', 'pending', 'closed'][i % 3], i % 4 ? `staff${i % 5}` : null, ts, ts);
  }
  db.exec('COMMIT; ANALYZE');
  const plan = (sql) => db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all().map((r) => r.detail).join(' | ');
  const pri = "CASE t.status WHEN 'open' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END";
  assert.match(plan(`SELECT * FROM orders WHERE customer_id='cust1'
    ORDER BY created_at DESC, id DESC LIMIT 31`), /idx_orders_customer_created_id/);
  assert.doesNotMatch(plan(`SELECT * FROM orders WHERE customer_id='cust1'
    ORDER BY created_at DESC, id DESC LIMIT 31`), /TEMP B-TREE/);
  assert.match(plan(`SELECT COUNT(*), SUM(final_fare), SUM(platform_fee) FROM orders
    WHERE captain_id='cap1' AND status='completed'`), /COVERING INDEX idx_orders_captain_earnings/);
  assert.match(plan(`SELECT t.* FROM support_threads t WHERE t.user_id='u1'
    ORDER BY ${pri} ASC, t.updated_at DESC, t.id DESC LIMIT 51`), /idx_support_threads_user_priority_page/);
  assert.doesNotMatch(plan(`SELECT t.* FROM support_threads t
    ORDER BY ${pri} ASC, t.updated_at DESC, t.id DESC LIMIT 51`), /TEMP B-TREE/);
  // Captain mine still returns offered (not only assigned) orders via UNION.
  const captain = (await req('/api/auth/register', { method: 'POST', body: {
    role: 'captain', gender: 'male', name: 'كابتن', phone: '01077770099',
    password: 'password123', vehicleType: 'taxi', vehiclePlate: 'ت 1' } })).data;
  db.prepare(`INSERT INTO offers(id,order_id,captain_id,kind,fare,status,idempotency_key,created_at,updated_at)
    VALUES('ofx1','ox1',?,'accept',60,'pending','kx1',datetime('now'),datetime('now'))`).run(captain.user.id);
  const mine = await req('/api/orders/mine?limit=10', { token: captain.token });
  assert.ok(mine.data.orders.some((o) => o.id === 'ox1'), 'offered order in captain mine');
  // Schema/migration parity for the new indexes.
  for (const file of ['worker/schema.sql', 'db/schema.sql', 'worker/migrations/0023_performance_indexes.sql',
    'src/server.js', 'worker/src/index.js']) {
    assert.ok(read(file).includes('idx_orders_captain_earnings'), file);
    assert.ok(read(file).includes('idx_support_threads_priority_page'), file);
  }
});

function createFakeD1() {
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
    try { const r = statements.map((st) => st._runSync()); sqlite.exec('COMMIT'); return r; }
    catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  } };
}

test('Worker parity: admin sections + captain mine UNION', async () => {
  const worker = await import('../worker/src/index.js');
  const db = createFakeD1();
  const env = { DB: db, ADMIN_EMAIL: 'admin@ingobia.test', ADMIN_PASSWORD: 'admin-password-123',
    DELIVERY_CODE_SECRET: 'perf-test-secret' };
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method, headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
        ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined }), env);
    return { status: response.status, data: await response.json() };
  };
  const admin = (await req('/api/auth/login', { method: 'POST',
    body: { identifier: 'admin@ingobia.test', password: 'admin-password-123' } })).data;
  const home = await req('/api/admin/dashboard?section=home', { token: admin.token });
  assert.equal(home.status, 200, JSON.stringify(home.data));
  assert.deepEqual(Object.keys(home.data.stats).sort(), ['openComplaints', 'orders', 'pendingCaptains', 'waitingSupportThreads']);
  assert.ok(!('users' in home.data) && !('ledger' in home.data));
  const users = await req('/api/admin/dashboard?section=users&usersLimit=5', { token: admin.token });
  assert.ok(Array.isArray(users.data.users) && !('orders' in users.data));
  const overview = await req('/api/admin/dashboard?section=overview', { token: admin.token });
  assert.equal(overview.status, 200, JSON.stringify(overview.data));
  assert.ok(overview.data.stats && typeof overview.data.stats.customers === 'number');
  for (const key of ['users', 'orders', 'complaints', 'coupons', 'audit', 'ledger']) {
    assert.ok(!(key in overview.data), `Worker overview must not carry ${key}`);
  }
  const stamp = (i) => new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString();
  for (let i = 0; i < 3; i++) {
    db.sqlite.prepare(`INSERT INTO complaints(id,reporter_id,category,details,status,sla_due_at,created_at,updated_at)
      VALUES(?,?, 'quality','تفاصيل','open',?,?,?)`)
      .run(`cmp_w_${i}`, admin.user.id, stamp(i), stamp(i), stamp(i));
  }
  const overviewCached = await req('/api/admin/dashboard?section=overview', { token: admin.token });
  assert.equal(overviewCached.data.stats.openComplaints, overview.data.stats.openComplaints,
    'Worker short summary cache serves the second overview');
  const complaints1 = await req('/api/admin/dashboard?section=complaints&limit=2', { token: admin.token });
  assert.equal(complaints1.data.complaints.length, 2);
  const complaints2 = await req(`/api/admin/dashboard?section=complaints&limit=2&cursor=${
    encodeURIComponent(complaints1.data.pagination.complaints.nextCursor)}`, { token: admin.token });
  const complaintIds = [...complaints1.data.complaints, ...complaints2.data.complaints].map((row) => row.id);
  assert.equal(new Set(complaintIds).size, 3, 'Worker complaint pages neither repeat nor skip');
  const bad = await req('/api/admin/dashboard?section=nope', { token: admin.token });
  assert.equal(bad.status, 422); assert.equal(bad.data.code, 'invalid_admin_section');
  const powerUsers = await req('/api/admin/power/overview?section=users&usersLimit=5', { token: admin.token });
  assert.ok(Array.isArray(powerUsers.data.users) && !('ledger' in powerUsers.data)
    && !('grants' in powerUsers.data));
  const powerBad = await req('/api/admin/power/overview?section=nope', { token: admin.token });
  assert.equal(powerBad.status, 422);
  const captain = (await req('/api/auth/register', { method: 'POST', body: {
    role: 'captain', name: 'كابتن', phone: '01066660009', password: 'password123', gender: 'male',
    vehicleType: 'taxi', vehiclePlate: 'ت 2' } })).data;
  const customer = (await req('/api/auth/register', { method: 'POST', body: {
    role: 'customer', name: 'عميل', phone: '01066660008', password: 'password123', gender: 'male' } })).data;
  db.sqlite.exec('PRAGMA foreign_keys=OFF');
  db.sqlite.prepare(`INSERT INTO orders(id,customer_id,type,place_name,pickup_address,dropoff_address,
    details,purchase_estimate,proposed_fare,status,created_at,updated_at)
    VALUES('ord_w_offer',?,'purchase','مكان','أ','ب','غرض',100,60,'published',datetime('now'),datetime('now'))`)
    .run(customer.user.id);
  db.sqlite.prepare(`INSERT INTO offers(id,order_id,captain_id,kind,fare,status,idempotency_key,created_at,updated_at)
    VALUES('of_w','ord_w_offer',?,'accept',60,'pending','kw1',datetime('now'),datetime('now'))`)
    .run(captain.user.id);
  const mine = await req('/api/orders/mine?limit=10', { token: captain.token });
  assert.ok(mine.data.orders.some((o) => o.id === 'ord_w_offer'), 'offered order in Worker captain mine');
});

test('hashed assets: cleanup broadened, manifest guard, CI/deploy clean first', async () => {
  const build = read('scripts/build-web.mjs');
  assert.ok(build.includes('(?:app|legal|admin-legacy|staff)\\..+\\.min\\.js'), 'stale hashed variants are generated output');
  assert.match(build, /name\.endsWith\('\.tmp'\)/);
  assert.match(build, /run npm run build:web to clean them/);
  const { staleHashedAssetPaths, missingHashedAssetPaths, referencedHashedAssets } =
    await import('../scripts/check-publish-manifest.mjs');
  const referenced = referencedHashedAssets(root);
  assert.equal(referenced.length, 5, 'core app/styles + lazy legal/admin/staff chunks');
  assert.deepEqual(staleHashedAssetPaths(
    [{ path: 'public/assets/app.000000000000.min.js' }, { path: referenced[0] }], referenced),
  ['public/assets/app.000000000000.min.js']);
  assert.deepEqual(missingHashedAssetPaths([{ path: 'public/app.js' }], referenced), referenced);
  assert.deepEqual(missingHashedAssetPaths(
    [{ path: 'public/app.js' }, ...referenced.map((path) => ({ path }))], referenced), []);
  assert.deepEqual(missingHashedAssetPaths([{ path: 'docs/API.md' }], referenced), []);
  for (const file of ['.github/workflows/ci.yml', '.github/workflows/deploy-cloudflare-pages.yml']) {
    const workflow = read(file);
    assert.ok(workflow.indexOf('npm run check:migrations') < workflow.indexOf('npm run build:web'),
      `${file} rejects duplicate migration numbers first`);
    // CI runs `npm run check` inside the fast gate (ci-gates pre-command);
    // deploy runs it as its own step. Either way stale assets are cleaned first.
    const checkStep = workflow.includes('- run: npm run check')
      ? workflow.indexOf('- run: npm run check')
      : workflow.indexOf('scripts/ci-gates.mjs run');
    assert.ok(checkStep > 0, `${file} runs check directly or via ci-gates`);
    assert.ok(workflow.indexOf('npm run build:web') < checkStep,
      `${file} cleans stale hashed assets before check`);
  }
  const gates = read('scripts/ci-gates.mjs');
  assert.ok(gates.includes("preCommand: ['npm', ['run', 'check']]"),
    'fast gate runs npm run check as its pre-command');
  const deploy = read('.github/workflows/deploy-cloudflare-pages.yml');
  assert.ok(deploy.lastIndexOf('npm run build:web') < deploy.indexOf('pages deploy release/public'),
    'deploy rebuilds so stale hashed assets are not deployed');
  // Exactly the current referenced assets on disk (core + lazy chunks).
  const onDisk = fs.readdirSync(path.join(root, 'public/assets')).sort();
  assert.deepEqual(onDisk, referenced.map((p) => path.basename(p)).sort());
});
