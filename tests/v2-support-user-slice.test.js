'use strict';
// v2 support user slice: search a customer/captain, start one-message
// proactive support chat, and timed-ban from the support inbox.
// Existing Node+Worker routes only; support stays narrower than admin:
// no phone/email in limited search, no team contact, no permanent ban,
// no ban over one month, and the server remains the authority.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');

const root = path.join(__dirname, '..');
const copy = require(path.join(root, 'public/v2/copy.js'));
const app = fs.readFileSync(path.join(root, 'public/v2/app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/v2/styles.css'), 'utf8');
const parity = fs.readFileSync(
  path.join(root, 'docs/V2-PARITY-AUDIT-AR.md'), 'utf8');

test('v2 support user UI: explicit caps, one message box, timed ban', () => {
  const block = app.slice(app.indexOf('function resetSupportUserState'),
    app.indexOf('function renderChat()'));
  // Existing routes only, with the exact server actions.
  assert.ok(block.includes('/api/admin/power/overview?section=users'));
  assert.ok(block.includes("api('/api/support/threads'"));
  assert.ok(block.includes("'/api/admin/power/users/'"));
  assert.ok(block.includes("action: 'ban', durationHours: s.banHours"));
  // Explicit UI permissions mirror the server capabilities.
  for (const cap of ['dashboard.view', 'users.view_limited', 'users.view',
    'support.contact', 'users.ban']) {
    assert.ok(block.includes(`hasCap('${cap}')`), cap);
  }
  // One message box and no customer-status filter inside the panel.
  assert.equal((block.match(/id="supportUserMessage"/g) || []).length, 1);
  assert.ok(!block.includes('data-chat-filter'));
  assert.ok(!block.includes('supportUserSubject'));
  // Timed durations only; permanent ban is not offered here.
  assert.ok(block.includes('[24, 168, 720]'));
  assert.ok(!/permanent/.test(block));
  // Contact data is stripped before state/render, even for admins.
  assert.ok(block.includes('cleanSupportUser'));
  assert.ok(!/phone|email|phoneMasked/.test(block));
  // Self/team targets get an honest unavailable note, not dead actions.
  assert.ok(block.includes('supportUser.self'));
  assert.ok(block.includes('supportUser.teamOnly'));
  // Help, honest states, stale results, and in-card confirmation.
  assert.match(copy['supportUser.helpA'], /محادثات الدعم/);
  assert.match(copy['supportUser.helpB'], /المدة تخلص/);
  assert.match(copy['supportUser.helpC'], /مش بيظهروا هنا/);
  assert.match(copy['supportUser.loading'], /جاري التحميل، يرجى الانتظار/);
  assert.ok(block.includes('supportUserRetry'));
  assert.ok(block.includes('supportUser.empty'));
  assert.ok(block.includes('supportUser.stale'));
  assert.ok(block.includes('supportUserBanConfirm'));
  assert.ok(block.includes('supportUser.banConfirmSub'));
  // Account-bound state is cleared on account change and logout.
  assert.ok((app.match(/resetSupportUserState\(\);/g) || []).length >= 2);
  // Touch targets >=48px and phone-dynamic panel.
  assert.match(css, /\.support-user-card \.big-btn[^{]*\{min-height:48px\}/);
  assert.match(css, /\.support-user-row\{min-height:56px/);
  assert.match(css, /@media \(max-width:320px\)\{\s*\.support-user-card/);
  assert.match(parity, /بحث مستخدم وبدء محادثة استباقيًا وحظر بمدة \| موجود/);
});

let seq = 97000000;
const nextPhone = () => `010${String(seq++).slice(-8)}`;

function fakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8'));
  const prepare = (sql) => {
    let params = [];
    const statement = {
      bind(...values) {
        params = values.map((v) => (v === undefined ? null : v));
        return statement;
      },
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
      const r = statements.map((s) => s._runSync());
      sqlite.exec('COMMIT');
      return r;
    } catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  } };
}

async function setup(kind, t) {
  let req; let sqlite; let adminLogin;
  if (kind === 'node') {
    const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(async () => { await new Promise((r) => server.close(r)); });
    const base = `http://127.0.0.1:${server.address().port}`;
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await fetch(`${base}${pathname}`, { method,
        headers: { 'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined });
      return { status: response.status, data: await response.json() };
    };
    sqlite = server.db;
    adminLogin = { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' };
  } else {
    const worker = await import('../worker/src/index.js');
    const db = fakeD1(); sqlite = db.sqlite;
    const env = { DB: db, ADMIN_EMAIL: 'admin@support-user.test',
      ADMIN_PASSWORD: 'admin-password-123' };
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await worker.default.fetch(
        new Request(`https://api.example.test${pathname}`, { method,
          headers: { 'Content-Type': 'application/json',
            Origin: 'https://ingobia.pages.dev',
            ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          body: body ? JSON.stringify(body) : undefined }), env);
      return { status: response.status, data: await response.json() };
    };
    adminLogin = { identifier: 'admin@support-user.test',
      password: 'admin-password-123' };
  }
  const register = async (role, name, extra = {}) => {
    const phone = nextPhone();
    const r = await req('/api/auth/register', { method: 'POST',
      body: { role, name, phone, password: 'password123', gender: 'male',
        ...(role === 'captain' ? { vehicleType: 'taxi' } : {}), ...extra } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return { ...r.data, phone };
  };
  const makeSupport = async (name) => {
    const user = await register('customer', name);
    sqlite.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role='support' WHERE id=?")
      .run(JSON.stringify(['support']), user.user.id);
    const login = await req('/api/auth/login', { method: 'POST',
      body: { identifier: user.phone, password: 'password123' } });
    assert.equal(login.status, 200, JSON.stringify(login.data));
    assert.equal(login.data.user.role, 'support');
    return login.data;
  };
  const admin = (await req('/api/auth/login',
    { method: 'POST', body: adminLogin })).data;
  assert.ok(admin.token, 'admin login');
  return { req, sqlite, register, makeSupport, admin };
}

async function scenario(kind, t) {
  const { req, sqlite, register, makeSupport, admin } = await setup(kind, t);
  const support = await makeSupport('دعم بحثمستخدم');
  for (const cap of ['dashboard.view', 'users.view_limited',
    'support.contact', 'users.ban']) {
    assert.ok((support.user.capabilities || []).includes(cap),
      `support capability ${cap}`);
  }
  const customer = await register('customer', 'زبونمميزبحث',
    { email: `support-user-${seq}@example.test` });
  const captain = await register('captain', 'كابتنمميزبحث');
  const search = (token, query) => req(
    '/api/admin/power/overview?section=users&usersLimit=20&usersQuery=' +
      encodeURIComponent(query), { token });

  // Guests and ordinary customers cannot search users.
  let r = await search(null, 'زبونمميزبحث');
  assert.equal(r.status, 401, JSON.stringify(r.data));
  r = await search(customer.token, 'زبونمميزبحث');
  assert.equal(r.status, 403, JSON.stringify(r.data));

  // Support finds customer and captain by name, with no contact data.
  r = await search(support.token, 'زبونمميزبحث');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const customerRow = (r.data.users || [])
    .find((u) => u.id === customer.user.id);
  assert.ok(customerRow, 'customer found by name');
  assert.ok(!('phone' in customerRow) && !('email' in customerRow) &&
    !('phoneMasked' in customerRow), 'limited DTO hides contact data');
  r = await search(support.token, 'كابتنمميزبحث');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok((r.data.users || []).some((u) => u.id === captain.user.id),
    'captain found by name');
  // Limited search is not a phone/email oracle.
  r = await search(support.token, customer.phone);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(!(r.data.users || []).some((u) => u.id === customer.user.id),
    'phone does not find the customer for limited support');
  r = await search(support.token, `support-user-${seq - 2}@example.test`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(!(r.data.users || []).some((u) => u.id === customer.user.id),
    'email does not find the customer for limited support');

  // Proactive contact: customer cannot contact another user; support
  // cannot contact the team; support can contact customer and captain.
  r = await req('/api/support/threads', { method: 'POST',
    token: customer.token,
    body: { userId: captain.user.id, subject: 'رسالة من فريق انجوبيا',
      body: 'محاولة من عميل', category: 'general' } });
  assert.equal(r.status, 403, JSON.stringify(r.data));
  r = await req('/api/support/threads', { method: 'POST',
    token: support.token,
    body: { userId: admin.user.id, subject: 'رسالة من فريق انجوبيا',
      body: 'محاولة لفريق', category: 'general' } });
  assert.equal(r.status, 403, JSON.stringify(r.data));
  assert.equal(r.data.code, 'support_contact_privileged_forbidden');
  r = await req('/api/support/threads', { method: 'POST',
    token: support.token,
    body: { userId: customer.user.id, subject: 'رسالة من فريق انجوبيا',
      body: 'أهلًا، بنراجع طلبك وبنرد عليك هنا.', category: 'general' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.thread.userId, null,
    'ordinary support thread view hides owner id');
  assert.equal(r.data.thread.user.name, 'زبونمميزبحث');
  assert.equal(r.data.thread.assignedTo, support.user.id);
  assert.equal(sqlite.prepare('SELECT user_id FROM support_threads WHERE id=?')
    .get(r.data.thread.id).user_id, customer.user.id);
  const customerThreads = await req('/api/support/threads?limit=50',
    { token: customer.token });
  assert.equal(customerThreads.status, 200, JSON.stringify(customerThreads.data));
  assert.ok((customerThreads.data.threads || []).some((thread) =>
    thread.id === r.data.thread.id &&
    thread.lastMessage === 'أهلًا، بنراجع طلبك وبنرد عليك هنا.'),
    'customer sees the proactive message');
  r = await req('/api/support/threads', { method: 'POST',
    token: support.token,
    body: { userId: captain.user.id, subject: 'رسالة من فريق انجوبيا',
      body: 'أهلًا يا كابتن، محتاجين نراجع حسابك.', category: 'general' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.thread.user.name, 'كابتنمميزبحث');
  assert.equal(sqlite.prepare('SELECT user_id FROM support_threads WHERE id=?')
    .get(r.data.thread.id).user_id, captain.user.id);

  // Timed ban guards: team, self, permanent, over one month, short reason.
  const ban = (token, id, body) => req(
    `/api/admin/power/users/${id}/action`,
    { method: 'POST', token, body: { action: 'ban', ...body } });
  r = await ban(support.token, admin.user.id,
    { durationHours: 24, reason: 'سبب واضح للاختبار' });
  assert.equal(r.status, 403, JSON.stringify(r.data));
  r = await ban(support.token, support.user.id,
    { durationHours: 24, reason: 'سبب واضح للاختبار' });
  assert.ok([403, 409].includes(r.status), JSON.stringify(r.data));
  r = await ban(support.token, customer.user.id,
    { permanent: true, reason: 'سبب واضح للاختبار' });
  assert.equal(r.status, 403, JSON.stringify(r.data));
  r = await ban(support.token, customer.user.id,
    { durationHours: 721, reason: 'سبب واضح للاختبار' });
  assert.equal(r.status, 403, JSON.stringify(r.data));
  r = await ban(support.token, customer.user.id,
    { durationHours: 24, reason: 'لا' });
  assert.equal(r.status, 422, JSON.stringify(r.data));
  r = await ban(customer.token, captain.user.id,
    { durationHours: 24, reason: 'سبب واضح للاختبار' });
  assert.equal(r.status, 403, JSON.stringify(r.data));

  // Allowed timed bans land, expire in the future, and kill sessions.
  const before = Date.now();
  r = await ban(support.token, captain.user.id,
    { durationHours: 24, reason: 'مخالفة مثبتة تحتاج مراجعة' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.user.status, 'suspended');
  const captainBanUntil = Date.parse(r.data.user.banUntil);
  assert.ok(captainBanUntil > before &&
    captainBanUntil <= before + 25 * 60 * 60 * 1000,
    'captain ban ends about one day later');
  assert.equal(sqlite.prepare('SELECT status FROM users WHERE id=?')
    .get(captain.user.id).status, 'suspended');
  r = await req('/api/me', { token: captain.token });
  assert.ok([401, 403].includes(r.status),
    `banned captain session is closed: ${JSON.stringify(r.data)}`);
  r = await ban(support.token, customer.user.id,
    { durationHours: 168, reason: 'إساءة متكررة موثقة' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.user.status, 'suspended');
  assert.ok(Date.parse(r.data.user.banUntil) >
    before + 6 * 24 * 60 * 60 * 1000, 'customer ban lasts about a week');
}

test('v2 support user server: Node search/contact/timed ban', async (t) => {
  await scenario('node', t);
});
test('v2 support user server: Worker search/contact/timed ban', async (t) => {
  await scenario('worker', t);
});
