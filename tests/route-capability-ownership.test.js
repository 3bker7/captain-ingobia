'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const registry = require('../src/route-registry');
const root = path.join(__dirname, '..');

test('route registry: Node and Worker patterns/actions match the registry exactly', () => {
  const registered = registry.registryPatterns();
  const extracted = ['src/server.js', 'worker/src/index.js'].map((file) =>
    registry.extractRoutePatterns(fs.readFileSync(path.join(root, file), 'utf8')));
  for (const item of extracted) {
    assert.deepEqual([...item.patterns].sort(), [...registered].sort());
    for (const guard of registry.NAMESPACE_GUARDS) assert.ok(item.guards.has(guard.prefix), guard.prefix);
  }
  assert.deepEqual([...extracted[0].actions.entries()], [...extracted[1].actions.entries()]);
  assert.equal(new Set(registry.ROUTES.map((r) => `${r.method} ${r.path}`)).size, registry.ROUTES.length);
  for (const route of registry.ROUTES) {
    for (const field of ['access', 'ownership', 'contract', 'effects']) assert.ok(route[field], `${route.method} ${route.path} ${field}`);
  }
  const out = execFileSync(process.execPath, ['scripts/check-route-registry.mjs'], { cwd: root, encoding: 'utf8' });
  assert.match(out, /route registry ok/);
});

function fakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8'));
  const prepare = (sql) => {
    let params = [];
    const statement = { bind(...values) { params = values.map((v) => v === undefined ? null : v); return statement; },
      async first() { return sqlite.prepare(sql).get(...params) || null; },
      async all() { return { results: sqlite.prepare(sql).all(...params) }; },
      async run() { const r = sqlite.prepare(sql).run(...params); return { meta: { changes: Number(r.changes) } }; } };
    return statement;
  };
  return { sqlite, prepare,
    async batch(items) { const out = []; sqlite.exec('BEGIN');
      try { for (const item of items) out.push(await item.run()); sqlite.exec('COMMIT'); }
      catch (error) { sqlite.exec('ROLLBACK'); throw error; } return out; } };
}

async function setup(t, kind) {
  let req; let db; let adminCreds;
  if (kind === 'node') {
    const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise((resolve) => server.close(resolve)));
    const base = `http://127.0.0.1:${server.address().port}`;
    db = server.db; adminCreds = { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' };
    req = async (pathname, { method = 'GET', token, body, raw } = {}) => {
      const response = await fetch(`${base}${pathname}`, { method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: raw !== undefined ? raw : body ? JSON.stringify(body) : undefined });
      const text = await response.text();
      let data; try { data = JSON.parse(text); } catch { data = text; }
      return { status: response.status, data, text, headers: response.headers };
    };
  } else {
    const worker = await import('../worker/src/index.js');
    const env = { DB: fakeD1(), ADMIN_EMAIL: 'admin@route.test', ADMIN_PASSWORD: 'admin-password-123' };
    db = env.DB.sqlite; adminCreds = { identifier: 'admin@route.test', password: 'admin-password-123' };
    req = async (pathname, { method = 'GET', token, body, raw } = {}) => {
      const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, { method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: raw !== undefined ? raw : body ? JSON.stringify(body) : undefined }), env);
      const text = await response.text();
      let data; try { data = JSON.parse(text); } catch { data = text; }
      return { status: response.status, data, text, headers: response.headers };
    };
  }
  let seq = kind === 'node' ? 31000000 : 32000000;
  const login = async (identifier) => {
    const r = await req('/api/auth/login', { method: 'POST', body: { identifier, password: 'password123' } });
    assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data;
  };
  const register = async (role = 'customer', name = 'مستخدم اختبار', extra = {}) => {
    const phone = `010${seq++}`;
    const r = await req('/api/auth/register', { method: 'POST',
      body: { role, name, phone, password: 'password123', gender: 'male', ...extra } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return { ...r.data, phone };
  };
  const setRoles = async (account, roles, activeRole) => {
    db.prepare('UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role=? WHERE id=?')
      .run(JSON.stringify(roles), activeRole, account.user.id);
    return { ...(await login(account.phone)), phone: account.phone };
  };
  const grant = (userId, capability, effect = 'grant') => {
    const stamp = new Date().toISOString();
    const expires = new Date(Date.now() + 30 * 86400000).toISOString();
    db.prepare(`INSERT INTO capability_grants(id,subject_type,subject_id,capability,effect,granted_by,reason,expires_at,revoked_at,created_at,updated_at)
      VALUES(?,?,?,?,?,NULL,'اختبار',?,NULL,?,?)
      ON CONFLICT(subject_type,subject_id,capability) DO UPDATE SET effect=excluded.effect,expires_at=excluded.expires_at,revoked_at=NULL,updated_at=excluded.updated_at`)
      .run(`cap_${userId}_${capability}`, 'user', userId, capability, effect, expires, stamp, stamp);
  };
  const adminLogin = await req('/api/auth/login', { method: 'POST', body: adminCreds });
  assert.equal(adminLogin.status, 200, JSON.stringify(adminLogin.data));
  return { req, db, register, login, setRoles, grant, admin: adminLogin.data };
}

const orderBody = {
  type: 'purchase', placeName: 'محل سري', pickupAddress: 'عنوان استلام سري', dropoffAddress: 'عنوان توصيل سري',
  pickupLat: 30.5877, pickupLng: 31.502, pickupPinConfirmed: true,
  dropoffLat: 30.0444, dropoffLng: 31.2357, dropoffPinConfirmed: true,
  details: 'غرض سري', quantity: '1', purchaseEstimate: 100, proposedFare: 50,
};
const forbiddenUserKeys = ['phone', 'email', 'vehiclePlate', 'referralCode', 'capabilities',
  'banReason', 'pointBalance', 'fareCreditBalance', 'notificationPreferences'];
function assertLimitedUser(user) {
  assert.ok(user && user.id);
  for (const key of forbiddenUserKeys) assert.equal(user[key], undefined, `limited DTO leaked ${key}`);
}

async function scenario(t, kind) {
  const s = await setup(t, kind);
  const { req, db } = s;
  const customerA = await s.register('customer', '=عميل أ سري');
  const customerB = await s.register('customer', 'عميل ب');
  const captain = await s.register('captain', 'كابتن أ', { vehicleType: 'car' });
  const captainB = await s.register('captain', 'كابتن ب', { vehicleType: 'car' });
  db.prepare("UPDATE users SET verification_status='verified' WHERE id IN (?,?)").run(captain.user.id, captainB.user.id);
  const support = await s.setRoles(await s.register('customer', 'دعم'), ['customer', 'support'], 'support');
  const developer = await s.setRoles(await s.register('customer', 'مطور'), ['customer', 'developer'], 'developer');
  const { admin } = s;
  for (const [account, role] of [[customerA, 'customer'], [captain, 'captain'], [support, 'support'], [admin, 'admin'], [developer, 'developer']]) {
    const me = await req('/api/me', { token: account.token });
    assert.equal(me.status, 200, `${kind} ${role}`);
    assert.equal(me.data.user.role, role, `${kind} five roles`);
  }

  // Account A resources; account B must not read or mutate any of them.
  const address = (await req('/api/me/addresses', { method: 'POST', token: customerA.token,
    body: { label: 'البيت', kind: 'home', address: 'عنوان أ السري', isDefault: true } })).data.address;
  const passenger = (await req('/api/me/passengers', { method: 'POST', token: customerA.token,
    body: { name: 'راكب سري', relationship: 'son', gender: 'male', phone: '01099998888' } })).data.passenger;
  const order = (await req('/api/orders', { method: 'POST', token: customerA.token, body: orderBody })).data.order;
  const thread = (await req('/api/support/threads', { method: 'POST', token: customerA.token,
    body: { subject: 'موضوع سري جدا', body: 'تفاصيل سرية', orderId: order.id } })).data.thread;
  const stamp = new Date().toISOString();
  db.prepare("INSERT INTO notifications(id,user_id,title,body,category,is_read,created_at) VALUES('ntf_a',?,'تنبيه أ','جسم أ','account',0,?)")
    .run(customerA.user.id, stamp);
  db.prepare(`INSERT INTO captain_documents(id,captain_id,document_type,file_name,mime_type,size_bytes,sha256,data_url,status,created_at,updated_at)
    VALUES('doc_a',?,'national_id','id.png','image/png',10,'sha-a','data:image/png;base64,AAAA','pending',?,?)`)
    .run(captain.user.id, stamp, stamp);
  const device = (await req('/api/me/push-devices', { method: 'POST', token: customerA.token,
    body: { token: 'route-device-token-abcdefghijklmnopqrstuvwxyz', platform: 'android' } })).data;
  const sessionId = (await req('/api/me/sessions', { token: customerA.token })).data.sessions[0].id;
  assert.ok(address?.id && passenger?.id && order?.id && thread?.id && device?.device?.id && sessionId);

  const idor = [
    ['POST', `/api/me/addresses/${address.id}/default`, {}],
    ['DELETE', `/api/me/addresses/${address.id}`, undefined],
    ['DELETE', `/api/me/passengers/${passenger.id}`, undefined],
    ['POST', '/api/me/notifications/ntf_a/read', {}],
    ['DELETE', `/api/me/sessions/${sessionId}`, undefined],
    ['DELETE', `/api/me/push-devices/${device.device.id}`, undefined],
    ['GET', `/api/orders/${order.id}`, undefined],
    ['POST', `/api/orders/${order.id}/cancel`, { reason: 'محاولة غريبة' }],
    ['POST', `/api/orders/${order.id}/complaint`, { reason: 'شكوى غريبة' }],
    ['POST', `/api/orders/${order.id}/rating`, { stars: 1 }],
    ['GET', `/api/support/threads/${thread.id}`, undefined],
    ['POST', `/api/support/threads/${thread.id}/messages`, { body: 'رسالة غريبة' }],
    ['POST', `/api/support/threads/${thread.id}/status`, { status: 'closed' }],
    ['POST', `/api/support/threads/${thread.id}/claim`, {}],
  ];
  for (const [method, pathname, body] of idor) {
    const r = await req(pathname, { method, token: customerB.token, body });
    assert.ok([403, 404, 409].includes(r.status), `${kind} IDOR ${method} ${pathname} -> ${r.status} ${r.text}`);
    assert.ok(!r.text.includes('عنوان أ السري') && !r.text.includes('01099998888'), `${kind} IDOR PII ${pathname}`);
  }
  assert.equal((await req('/api/me/documents/doc_a', { method: 'DELETE', token: captainB.token })).status, 404);
  assert.equal(db.prepare("SELECT is_read FROM notifications WHERE id='ntf_a'").get().is_read, 0);
  assert.ok(db.prepare('SELECT id FROM saved_addresses WHERE id=?').get(address.id));
  assert.ok(db.prepare('SELECT id FROM saved_passengers WHERE id=?').get(passenger.id));
  assert.ok(db.prepare("SELECT id FROM captain_documents WHERE id='doc_a'").get());
  const exportB = await req('/api/me/export', { token: customerB.token });
  assert.equal(exportB.status, 200);
  assert.ok(!exportB.text.includes(customerA.phone) && !exportB.text.includes('راكب سري') && !exportB.text.includes('عنوان أ السري'));
  assert.deepEqual((await req('/api/me/complaints', { token: customerB.token })).data.complaints, []);

  // /me/passengers is owner-only even for privileged modes.
  for (const account of [support, admin, developer]) {
    assert.equal((await req('/api/me/passengers', { token: account.token })).status, 403, `${kind} passenger bulk`);
    assert.equal((await req(`/api/me/passengers/${passenger.id}`, { method: 'DELETE', token: account.token })).status, 403);
  }
  assert.ok(db.prepare('SELECT id FROM saved_passengers WHERE id=?').get(passenger.id));

  // Hierarchy: support cannot discipline privileged/self; admin cannot touch developer.
  // Grant the narrow caps first so hierarchy, not missing capability, denies.
  s.grant(support.user.id, 'users.sessions');
  s.grant(support.user.id, 'users.manage');
  for (const target of [admin, developer, support]) {
    for (const action of ['ban', 'close', 'reactivate', 'revoke_sessions', 'force_profile']) {
      const r = await req(`/api/admin/power/users/${target.user.id}/action`, { method: 'POST', token: support.token,
        body: { action, durationHours: 1, reason: 'محاولة هرمية' } });
      assert.equal(r.status, 403, `${kind} support ${action} privileged/self -> ${r.status}`);
    }
  }
  for (const action of ['ban', 'close', 'reactivate', 'revoke_sessions', 'force_profile']) {
    const r = await req(`/api/admin/power/users/${developer.user.id}/action`, { method: 'POST', token: admin.token,
      body: { action, durationHours: 1, reason: 'محاولة مطور' } });
    assert.equal(r.status, 403, `${kind} admin ${action} developer`);
  }
  for (const action of ['activate', 'lift-order-suspension', 'lift-trust-probation']) {
    assert.equal((await req(`/api/admin/users/${support.user.id}/${action}`, { method: 'POST', token: support.token, body: { note: 'محاولة' } })).status, 403);
    assert.equal((await req(`/api/admin/users/${developer.user.id}/${action}`, { method: 'POST', token: admin.token, body: { note: 'محاولة' } })).status, 403);
  }
  s.grant(support.user.id, 'users.mode');
  assert.equal((await req(`/api/admin/power/users/${customerB.user.id}/action`, { method: 'POST', token: support.token,
    body: { action: 'mode', roles: ['customer', 'support'], activeRole: 'support', reason: 'منح دعم' } })).status, 403);

  // Support zero writes outside its permissions, with row counts unchanged.
  const counted = ['coupons', 'fee_exemptions', 'ledger', 'fee_tiers', 'capability_grants', 'system_settings'];
  const before = Object.fromEntries(counted.map((table) =>
    [table, db.prepare(`SELECT COUNT(*) c FROM ${table}`).get().c]));
  const supportWrites = [
    ['GET', '/api/admin/coupons', undefined], ['POST', '/api/admin/coupons', { code: 'X1', rewardType: 'points', rewardAmount: 1 }],
    ['PATCH', '/api/admin/coupons/nope', { isActive: false }], ['DELETE', '/api/admin/coupons/nope', undefined],
    ['POST', '/api/admin/power/fee-exemptions', { userId: captain.user.id, kind: 'orders', orders: 1, reason: 'محاولة' }],
    ['POST', '/api/admin/power/fee-exemptions/nope/revoke', { reason: 'محاولة' }],
    ['POST', '/api/admin/power/accounting/adjustments', { userId: captain.user.id, type: 'adjustment_credit', amount: 1, reason: 'محاولة', idempotencyKey: 'route-support-adj' }],
    ['GET', '/api/admin/power/accounting/export.csv', undefined],
    ['POST', '/api/admin/point-purchases/nope/confirm', { note: 'محاولة' }],
    ['POST', '/api/admin/fee-tiers', { minFare: 201, maxFare: 300, fee: 20, reason: 'محاولة' }],
    ['POST', '/api/admin/fee-tiers/nope/deactivate', { reason: 'محاولة' }],
    ['POST', '/api/admin/power/capabilities', { subjectType: 'user', subjectId: customerB.user.id, capability: 'users.ban', action: 'grant', reason: 'محاولة' }],
    ['POST', '/api/admin/power/settings', { key: 'x', value: 'y', reason: 'محاولة' }],
    ['POST', '/api/admin/power/notification-deliveries/nope/retry', { reason: 'محاولة' }],
    ['POST', '/api/admin/power/referral-reviews/nope/review', { decision: 'approve', reason: 'محاولة' }],
    ['POST', '/api/admin/documents/doc_a/review', { decision: 'approved', note: 'محاولة' }],
    ['GET', '/api/admin/export/users.csv', undefined], ['GET', '/api/admin/export/orders.csv', undefined],
    ['GET', '/api/admin/export/ledger.csv', undefined], ['GET', '/api/admin/export/complaints.csv', undefined],
  ];
  for (const [method, pathname, body] of supportWrites) {
    const r = await req(pathname, { method, token: support.token, body });
    assert.equal(r.status, 403, `${kind} support write ${method} ${pathname} -> ${r.status} ${r.text}`);
  }
  for (const table of counted) {
    assert.equal(db.prepare(`SELECT COUNT(*) c FROM ${table}`).get().c, before[table], `${kind} support changed ${table}`);
  }

  // Limited-capability DTOs: accounting statement + support ban response.
  s.grant(support.user.id, 'accounting.view');
  const accounting = await req(`/api/admin/power/accounting?userId=${customerA.user.id}`, { token: support.token });
  assert.equal(accounting.status, 200, accounting.text);
  assertLimitedUser(accounting.data.statement.user);
  const banned = await req(`/api/admin/power/users/${customerB.user.id}/action`, { method: 'POST', token: support.token,
    body: { action: 'ban', durationHours: 1, reason: 'سبب سري' } });
  assert.equal(banned.status, 200, banned.text);
  assertLimitedUser(banned.data.user);
  assert.ok(!banned.text.includes('سبب سري') || banned.data.user.banReason === undefined);
  await req(`/api/admin/power/users/${customerB.user.id}/action`, { method: 'POST', token: admin.token,
    body: { action: 'reactivate', reason: 'انتهت المراجعة' } });

  // Team task order linking needs an order-view capability (deny removes default).
  s.grant(support.user.id, 'orders.view_limited', 'deny');
  assert.equal((await req('/api/team/tasks', { method: 'POST', token: support.token,
    body: { title: 'مهمة مرتبطة', category: 'support', orderId: order.id } })).status, 403);
  s.grant(support.user.id, 'orders.view_limited', 'grant');
  const task = await req('/api/team/tasks', { method: 'POST', token: support.token,
    body: { title: 'مهمة مرتبطة', category: 'support', orderId: order.id } });
  assert.equal(task.status, 201, task.text);
  await req(`/api/team/tasks/${task.data.task.id}/close`, { method: 'POST', token: support.token, body: {} });

  // orders/mine: admin-all only with orders.view.
  assert.ok((await req('/api/orders/mine', { token: admin.token })).data.orders.some((o) => o.id === order.id));
  s.grant(admin.user.id, 'orders.view', 'deny');
  assert.ok(!(await req('/api/orders/mine', { token: admin.token })).data.orders.some((o) => o.id === order.id));
  s.grant(admin.user.id, 'orders.view', 'grant');

  // Public customer ranking allowlist.
  db.prepare("UPDATE users SET ban_reason='سبب حظر سري' WHERE id=?").run(customerA.user.id);
  for (let i = 0; i < 3; i++) {
    db.prepare(`INSERT INTO orders(id,customer_id,captain_id,type,place_name,pickup_address,dropoff_address,details,purchase_estimate,proposed_fare,final_fare,status,created_at,updated_at,completed_at)
      VALUES(?,?,?,'purchase','محل','أ','ب','غرض',100,50,50,'completed',?,?,?)`)
      .run(`ord_rank_${kind}_${i}`, customerA.user.id, captain.user.id, stamp, stamp, stamp);
  }
  const rankings = await req('/api/rankings/customers');
  assert.equal(rankings.status, 200, rankings.text);
  const row = rankings.data.customers.find((c) => c.id === customerA.user.id);
  assert.ok(row, `${kind} ranked customer present`);
  assert.deepEqual(Object.keys(row).sort(), ['activityRank', 'id', 'name', 'rankingScore', 'stats', 'trust']);
  assert.ok(!rankings.text.includes('سبب حظر سري') && !rankings.text.includes(customerA.phone)
    && !rankings.text.includes('سري') && !rankings.text.includes('capabilities'));

  // CSV: exact dataset caps, formula escaping, no passenger/address/token PII.
  for (const dataset of ['users', 'orders', 'ledger', 'complaints']) {
    const csv = await req(`/api/admin/export/${dataset}.csv`, { token: admin.token });
    assert.equal(csv.status, 200, `${kind} csv ${dataset}`);
    assert.ok(!csv.text.includes('01099998888') && !csv.text.includes('عنوان أ السري')
      && !csv.text.includes('route-device-token') && !csv.text.includes('data:image'), `${kind} csv PII ${dataset}`);
  }
  const usersCsv = await req('/api/admin/export/users.csv', { token: admin.token });
  assert.ok(usersCsv.text.includes("'=عميل") || usersCsv.text.includes('"\'=عميل'), `${kind} csv formula escaped`);

  // Staff notifications are generic: no subject/address/passenger phone.
  const staffNotes = db.prepare(`SELECT title,body FROM notifications WHERE user_id IN (?,?,?)`)
    .all(support.user.id, admin.user.id, developer.user.id);
  for (const note of staffNotes) {
    assert.ok(!`${note.title} ${note.body}`.includes('موضوع سري جدا'));
    assert.ok(!`${note.title} ${note.body}`.includes('عنوان استلام سري'));
    assert.ok(!`${note.title} ${note.body}`.includes('01099998888'));
  }

  // Errors: generic shape only, no stack/SQL/secret/PII.
  for (const r of [
    await req('/api/nope', { token: customerA.token }),
    await req('/api/admin/coupons', { token: support.token }),
    await req('/api/orders', { method: 'POST', token: customerA.token, raw: '{bad json' }),
    await req(`/api/orders/${order.id}`, { token: customerB.token }),
  ]) {
    assert.ok(r.status >= 400);
    assert.ok(!/stack|SELECT |INSERT INTO|password123|01099998888|عنوان أ السري/i.test(r.text), `${kind} error leak ${r.text}`);
    if (r.data && typeof r.data === 'object') {
      for (const key of Object.keys(r.data)) {
        assert.ok(['error', 'code', 'requestId', 'capability', 'consent', 'blockers'].includes(key), `${kind} error key ${key}`);
      }
    }
  }
}

test('Node route/capability/ownership: IDOR, five roles, support zero-write, PII', async (t) => scenario(t, 'node'));
test('Worker route/capability/ownership: IDOR, five roles, support zero-write, PII', async (t) => scenario(t, 'worker'));
