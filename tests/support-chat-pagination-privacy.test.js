'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const cursorOf = (values) => Buffer.from(JSON.stringify(values), 'utf8').toString('base64url');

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
  let seq = 0;
  const register = async () => {
    seq += 1;
    const phone = `010999900${String(seq).padStart(2, '0')}`;
    const r = await req('/api/auth/register', { method: 'POST', body: {
      role: 'customer', name: 'مستخدم', phone, password: 'password123', gender: 'male' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return { ...r.data, phone };
  };
  const makeSupport = async (user) => {
    const r = await req(`/api/admin/power/users/${user.user.id}/action`, { method: 'POST', token: admin.token,
      body: { action: 'mode', roles: ['customer', 'support'], activeRole: 'support', reason: 'تعيين دعم', expiresAt: new Date(Date.now() + 30 * 86400000).toISOString() } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    return (await req('/api/auth/login', { method: 'POST',
      body: { identifier: user.phone, password: 'password123' } })).data;
  };
  return { server, req, admin, register, makeSupport };
}

test('Node support: notes read gate, public-only preview, snapshot pagination', async (t) => {
  const { server, req, admin, register, makeSupport } = await nodeSetup(t);
  const customer = await register();
  const support = await makeSupport(await register());
  const created = await req('/api/support/threads', { method: 'POST', token: customer.token,
    body: { subject: 'مشكلة', body: 'رسالة أولى' } });
  const tid = created.data.thread.id;
  assert.equal((await req(`/api/support/threads/${tid}/claim`,
    { method: 'POST', token: support.token, body: {} })).status, 200);
  const longPublic = `رد عام ${'ط'.repeat(300)}`;
  assert.equal((await req(`/api/support/threads/${tid}/messages`,
    { method: 'POST', token: support.token, body: { body: longPublic } })).status, 201);
  assert.equal((await req(`/api/support/threads/${tid}/messages`,
    { method: 'POST', token: support.token, body: { body: 'ملاحظة سرية داخلية', internal: true } })).status, 201);

  // Preview is the latest PUBLIC message (truncated) for owner, assigned
  // support and admin alike; the newer internal note never previews.
  for (const token of [customer.token, support.token, admin.token]) {
    const inbox = await req('/api/support/threads?limit=10', { token });
    const row = inbox.data.threads.find((x) => x.id === tid);
    assert.ok(row, 'thread in inbox');
    assert.ok(row.lastMessage.startsWith('رد عام'), row.lastMessage);
    assert.ok(row.lastMessage.length <= 120, 'preview truncated');
    assert.equal(row.preview, row.lastMessage);
    assert.ok(!JSON.stringify(row).includes('ملاحظة سرية'), 'no internal preview leak');
    const single = await req(`/api/support/threads/${tid}`, { token });
    assert.equal(single.data.thread.lastMessage, row.lastMessage);
  }
  const staffView = await req(`/api/support/threads/${tid}`, { token: support.token });
  assert.equal(staffView.data.messagesPagination.canViewInternalNotes, true);
  assert.ok(staffView.data.messages.some((m) => m.internal));
  const ownerView = await req(`/api/support/threads/${tid}`, { token: customer.token });
  assert.equal(ownerView.data.messagesPagination.canViewInternalNotes, false);
  assert.ok(ownerView.data.messages.every((m) => !m.internal));

  // A privileged OWNER still cannot read internal notes on own thread.
  const own = await req('/api/support/threads', { method: 'POST', token: admin.token,
    body: { subject: 'محادثة المدير', body: 'سؤال من المدير' } });
  const ownId = own.data.thread.id;
  assert.equal((await req(`/api/support/threads/${ownId}/claim`,
    { method: 'POST', token: support.token, body: {} })).status, 200);
  assert.equal((await req(`/api/support/threads/${ownId}/messages`,
    { method: 'POST', token: support.token, body: { body: 'ملاحظة عن المدير', internal: true } })).status, 201);
  const adminOwner = await req(`/api/support/threads/${ownId}`, { token: admin.token });
  assert.equal(adminOwner.data.messagesPagination.canViewInternalNotes, false);
  assert.ok(!JSON.stringify(adminOwner.data.messages).includes('ملاحظة عن المدير'));
  assert.deepEqual(adminOwner.data.cannedReplies, [], 'owner gets no staff canned replies');

  // Snapshot pagination: updates/new threads after page 1 neither
  // duplicate nor jump into later pages; fresh page 1 surfaces them.
  for (let i = 1; i <= 5; i++) {
    server.db.prepare(`INSERT INTO support_threads(id,user_id,subject,status,created_at,updated_at)
      VALUES(?,?,?,'open',?,?)`).run(`sup_snap_${i}`, customer.user.id, `لقطة ${i}`,
      `2026-12-30T10:0${i}:00.000Z`, `2026-12-30T10:0${i}:00.000Z`);
  }
  const page1 = await req('/api/support/threads?limit=2', { token: customer.token });
  assert.deepEqual(page1.data.threads.map((x) => x.id), ['sup_snap_5', 'sup_snap_4']); // open before pending
  server.db.prepare("UPDATE support_threads SET updated_at=datetime('now') WHERE id='sup_snap_1'").run();
  server.db.prepare(`INSERT INTO support_threads(id,user_id,subject,status,created_at,updated_at)
    VALUES('sup_snap_new',?,'جديدة','open',datetime('now'),datetime('now'))`).run(customer.user.id);
  const seen = [...page1.data.threads.map((x) => x.id)];
  let cursor = page1.data.pagination.nextCursor;
  while (cursor) {
    const page = await req(`/api/support/threads?limit=2&cursor=${encodeURIComponent(cursor)}`,
      { token: customer.token });
    assert.equal(page.status, 200, JSON.stringify(page.data));
    seen.push(...page.data.threads.map((x) => x.id));
    cursor = page.data.pagination.nextCursor;
  }
  assert.equal(new Set(seen).size, seen.length, 'no duplicates across snapshot pages');
  assert.ok(!seen.includes('sup_snap_1'), 'thread updated after snapshot stays out of old pages');
  assert.ok(!seen.includes('sup_snap_new'), 'thread created after snapshot stays out of old pages');
  const fresh = await req('/api/support/threads?limit=3', { token: customer.token });
  assert.ok(fresh.data.threads.some((x) => x.id === 'sup_snap_1'), 'polling first page surfaces update');
  // Invalid + legacy cursors.
  const bad = await req(`/api/support/threads?cursor=${cursorOf([9, '2026-12-30T10:00:00.000Z', 'x', '2026-12-30T11:00:00.000Z'])}`,
    { token: customer.token });
  assert.equal(bad.status, 422); assert.equal(bad.data.code, 'invalid_cursor');
  const legacy = await req(`/api/support/threads?limit=2&cursor=${cursorOf([0, '2026-12-30T10:05:00.000Z', 'sup_snap_5'])}`,
    { token: customer.token });
  assert.equal(legacy.status, 200, JSON.stringify(legacy.data));

  // Incremental polling reports hasNewer when a page is full.
  const latest = await req(`/api/support/threads/${tid}?messagesLimit=1`, { token: customer.token });
  const after = await req(`/api/support/threads/${tid}?messagesLimit=1&after=${
    encodeURIComponent(cursorOf(['2020-01-01T00:00:00.000Z', 'a']))}`, { token: customer.token });
  assert.equal(after.data.messages.length, 1);
  assert.equal(after.data.messagesPagination.hasNewer, true);
  assert.ok(latest.data.messagesPagination.latestCursor);

  // Snapshot index exists; ordinary-support branches use indexed access.
  const indexes = server.db.prepare("SELECT name FROM sqlite_master WHERE type='index'")
    .all().map((r) => r.name);
  assert.ok(indexes.includes('idx_support_threads_snapshot_page'));
  for (const file of ['worker/schema.sql', 'db/schema.sql',
    'worker/migrations/0024_support_snapshot_preview.sql', 'src/server.js', 'worker/src/index.js']) {
    assert.ok(read(file).includes('idx_support_threads_snapshot_page'), file);
  }
  // Reading notes is gated on support.notes in both runtimes, not view.
  assert.match(read('src/server.js'),
    /canViewInternalNotes = staff && thread\.user_id !== user\.id && hasCap\(user, 'support\.notes'\)/);
  assert.match(read('worker/src/index.js'),
    /canViewInternalNotes = asStaff && await ctx\.hasCap\('support\.notes'\)/);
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

test('Worker parity: notes gate, public preview, snapshot pagination', async () => {
  const worker = await import('../worker/src/index.js');
  const db = createFakeD1();
  const env = { DB: db, ADMIN_EMAIL: 'admin@ingobia.test', ADMIN_PASSWORD: 'admin-password-123',
    DELIVERY_CODE_SECRET: 'test-secret' };
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method, headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
        ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined }), env);
    return { status: response.status, data: await response.json() };
  };
  const admin = (await req('/api/auth/login', { method: 'POST',
    body: { identifier: 'admin@ingobia.test', password: 'admin-password-123' } })).data;
  const customer = (await req('/api/auth/register', { method: 'POST', body: {
    role: 'customer', name: 'عميل', phone: '01099990021', password: 'password123', gender: 'male' } })).data;
  const supportReg = (await req('/api/auth/register', { method: 'POST', body: {
    role: 'customer', name: 'دعم', phone: '01099990022', password: 'password123', gender: 'female' } })).data;
  db.sqlite.prepare(`UPDATE users SET multi_role_enabled=1,
    granted_roles='["customer","support"]', active_role='support' WHERE id=?`)
    .run(supportReg.user.id);
  const support = (await req('/api/auth/login', { method: 'POST',
    body: { identifier: '01099990022', password: 'password123' } })).data;

  const created = await req('/api/support/threads', { method: 'POST', token: customer.token,
    body: { subject: 'مشكلة', body: 'رسالة عامة أخيرة' } });
  const tid = created.data.thread.id;
  assert.equal((await req(`/api/support/threads/${tid}/claim`,
    { method: 'POST', token: support.token, body: {} })).status, 200);
  assert.equal((await req(`/api/support/threads/${tid}/messages`,
    { method: 'POST', token: support.token, body: { body: 'ملاحظة عامل سرية', internal: true } })).status, 201);
  for (const token of [customer.token, support.token, admin.token]) {
    const inbox = await req('/api/support/threads?limit=10', { token });
    const row = inbox.data.threads.find((x) => x.id === tid);
    assert.equal(row.lastMessage, 'رسالة عامة أخيرة');
    assert.ok(!JSON.stringify(row).includes('ملاحظة عامل سرية'));
  }
  const ownerView = await req(`/api/support/threads/${tid}`, { token: customer.token });
  assert.equal(ownerView.data.messagesPagination.canViewInternalNotes, false);
  assert.ok(ownerView.data.messages.every((m) => !m.internal));
  const staffView = await req(`/api/support/threads/${tid}`, { token: support.token });
  assert.equal(staffView.data.messagesPagination.canViewInternalNotes, true);
  assert.ok(staffView.data.messages.some((m) => m.internal));

  for (let i = 1; i <= 4; i++) {
    db.sqlite.prepare(`INSERT INTO support_threads(id,user_id,subject,status,created_at,updated_at)
      VALUES(?,?,?,'open',?,?)`).run(`sup_wsnap_${i}`, customer.user.id, `لقطة ${i}`,
      `2026-12-30T10:0${i}:00.000Z`, `2026-12-30T10:0${i}:00.000Z`);
  }
  const page1 = await req('/api/support/threads?limit=2', { token: customer.token });
  db.sqlite.prepare("UPDATE support_threads SET updated_at=datetime('now') WHERE id='sup_wsnap_1'").run();
  const seen = [...page1.data.threads.map((x) => x.id)];
  let cursor = page1.data.pagination.nextCursor;
  while (cursor) {
    const page = await req(`/api/support/threads?limit=2&cursor=${encodeURIComponent(cursor)}`,
      { token: customer.token });
    seen.push(...page.data.threads.map((x) => x.id));
    cursor = page.data.pagination.nextCursor;
  }
  assert.equal(new Set(seen).size, seen.length, 'worker: no snapshot duplicates');
  assert.ok(!seen.includes('sup_wsnap_1'), 'worker: updated thread out of old pages');
});

test('frontend polling never wipes loaded support pages', () => {
  const app = read('public/app.js');
  const start = app.indexOf('function mergeFirstPage(');
  const end = app.indexOf('let loadOrdersInFlight', start);
  const mergeFirstPage = new Function('asArray',
    `${app.slice(start, end)}; return mergeFirstPage;`)((v) => (Array.isArray(v) ? v : []));
  const rows = (ids) => ids.map((id) => ({ id }));
  // Extra pages loaded, fresh first page now says hasMore=false:
  // polling preserve keeps every loaded row and the deepest cursor.
  const existing = rows(Array.from({ length: 60 }, (_, i) => `s${60 - i}`));
  const merged = mergeFirstPage(existing, rows(['s61', 's60']), 50, 'deep', true,
    { nextCursor: null, hasMore: false }, { preserveLoadedPages: true });
  assert.equal(merged.rows.length, 61);
  assert.equal(merged.rows.at(-1).id, 's1', 'oldest loaded thread survives poll');
  assert.equal(merged.cursor, 'deep'); assert.equal(merged.hasMore, true);
  // Loaded total fits one page after de-duplication: still preserved.
  const small = mergeFirstPage(rows(['s3', 's2', 's1']), rows(['s4', 's3']), 50,
    'deep2', false, { nextCursor: null, hasMore: false }, { preserveLoadedPages: true });
  assert.deepEqual(small.rows.map((r) => r.id), ['s4', 's3', 's2', 's1']);
  // Support wiring: page counters, preserve flag, older-page guard,
  // internal-note purge on capability loss.
  for (const marker of ['supportPagesLoaded', 'supportOlderPagesLoaded',
    'preserveLoadedPages: silent && (state.supportPagesLoaded || 1) > 1',
    'const olderPagesAtStart = sameThread ? (state.supportOlderPagesLoaded || 0) : 0',
    'olderPagesAtStart > 0',
    'canViewInternalNotes === false']) assert.ok(app.includes(marker), marker);
});
