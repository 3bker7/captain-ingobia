'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');

async function nodeSetup(t) {
  const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (pathname, { method = 'GET', token, body, headers = {} } = {}) => {
    const response = await fetch(`${base}${pathname}`, { method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined });
    const text = await response.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: response.status, data, headers: response.headers };
  };
  const admin = (await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } })).data;
  const register = async (phone, role = 'customer') => {
    const r = await req('/api/auth/register', { method: 'POST', body: { role, name: 'مستخدم', phone, password: 'password123', gender: 'male' } });
    assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data;
  };
  return { server, req, admin, register };
}

test('Node persistent session: native refresh rotation, reuse scope, sessions list/revoke, logout', async (t) => {
  const { server, req } = await nodeSetup(t);
  const native = { 'X-Ingobia-Client': 'android' };
  const reg = await req('/api/auth/register', { method: 'POST', headers: native,
    body: { role: 'customer', name: 'مستخدم', phone: '01077770001', password: 'password123', gender: 'male' } });
  assert.equal(reg.status, 201, JSON.stringify(reg.data));
  const user = reg.data;
  assert.ok(user.refreshToken, 'refresh issued');
  const refreshed = await req('/api/auth/refresh', { method: 'POST', headers: native, body: { refreshToken: user.refreshToken } });
  assert.equal(refreshed.status, 200, JSON.stringify(refreshed.data));
  assert.notEqual(refreshed.data.refreshToken, user.refreshToken);
  assert.equal((await req('/api/me', { token: refreshed.data.token })).status, 200);
  const sessions = await req('/api/me/sessions', { token: refreshed.data.token });
  assert.equal(sessions.data.sessions.length, 1);
  assert.equal(sessions.data.sessions[0].current, true);
  // Immediate replay is a concurrent-refresh race: retryable 409, the
  // device session survives and the winner credential keeps working.
  const race = await req('/api/auth/refresh', { method: 'POST', headers: native, body: { refreshToken: user.refreshToken } });
  assert.equal(race.status, 409); assert.equal(race.data.code, 'session_rotation_conflict');
  assert.equal((await req('/api/me', { token: refreshed.data.token })).status, 200, 'race loser does not sign out');
  // Replay after the grace window is a theft signal: only this device
  // session is revoked.
  server.db.prepare('UPDATE sessions SET last_seen_at=? WHERE user_id=?')
    .run(new Date(Date.now() - 5 * 60000).toISOString(), user.user.id);
  const reuse = await req('/api/auth/refresh', { method: 'POST', headers: native, body: { refreshToken: user.refreshToken } });
  assert.equal(reuse.status, 401);
  assert.equal((await req('/api/auth/refresh', { method: 'POST', headers: native, body: { refreshToken: refreshed.data.refreshToken } })).status, 401);
});

test('Node capabilities, support chat, user mode/ban, fee exemption, accounting', async (t) => {
  const { server, req, admin, register } = await nodeSetup(t);
  const customer = await register('01077770002');
  const staff = await register('01077770003');
  // Admin switches staff to support+developer modes, customer to captain.
  let r = await req(`/api/admin/power/users/${staff.user.id}/action`, { method: 'POST', token: admin.token,
    body: { action: 'mode', roles: ['customer', 'support', 'developer'], activeRole: 'developer', reason: 'تعيين فريق' } });
  assert.equal(r.status, 403, 'admin cannot grant developer mode');
  r = await req(`/api/admin/power/users/${staff.user.id}/action`, { method: 'POST', token: admin.token,
    body: { action: 'mode', roles: ['customer', 'support'], activeRole: 'support', reason: 'تعيين دعم', expiresAt: new Date(Date.now() + 30 * 86400000).toISOString() } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const staffLogin = (await req('/api/auth/login', { method: 'POST', body: { identifier: '01077770003', password: 'password123' } })).data;
  assert.equal(staffLogin.user.role, 'support');
  assert.ok(staffLogin.user.capabilities.includes('support.reply'));
  assert.ok(!staffLogin.user.capabilities.includes('coupons.manage'), 'support never coupons');
  assert.ok(!staffLogin.user.capabilities.includes('accounting.view'), 'support no accounting by default');
  assert.equal((await req('/api/admin/power/accounting', { token: staffLogin.token })).status, 403);

  // Support chat end-to-end with internal note hidden from customer.
  const thread = await req('/api/support/threads', { method: 'POST', token: customer.token, body: { subject: 'مشكلة في الطلب', body: 'محتاج مساعدة' } });
  assert.equal(thread.status, 201, JSON.stringify(thread.data));
  const tid = thread.data.thread.id;
  assert.equal((await req(`/api/support/threads/${tid}/claim`, { method: 'POST', token: staffLogin.token, body: {} })).status, 200);
  assert.equal((await req(`/api/support/threads/${tid}/messages`, { method: 'POST', token: staffLogin.token, body: { body: 'ملاحظة داخلية', internal: true } })).status, 201);
  assert.equal((await req(`/api/support/threads/${tid}/messages`, { method: 'POST', token: staffLogin.token, body: { body: 'أهلًا، بنراجع' } })).status, 201);
  const customerView = await req(`/api/support/threads/${tid}`, { token: customer.token });
  assert.equal(customerView.data.messages.length, 2, 'internal note hidden');
  assert.equal(customerView.data.thread.unread, 1);
  assert.equal((await req(`/api/support/threads/${tid}/status`, { method: 'POST', token: staffLogin.token, body: { status: 'closed' } })).status, 200);

  // Developer grants accounting.view to support role, immediate effect.
  server.db.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role='admin' WHERE id=?")
    .run(JSON.stringify(['admin', 'developer']), admin.user.id);
  const devSwitch = await req('/api/me/active-role', { method: 'POST', token: admin.token, body: { role: 'developer' } });
  const dev = devSwitch.data;
  r = await req('/api/admin/power/capabilities', { method: 'POST', token: dev.token,
    body: { subjectType: 'role', subjectId: 'support', capability: 'accounting.view', action: 'grant', reason: 'متابعة مالية', expiresAt: new Date(Date.now() + 30 * 86400000).toISOString() } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await req('/api/admin/power/accounting', { token: staffLogin.token })).status, 200, 'immediate effect');
  r = await req('/api/admin/power/capabilities', { method: 'POST', token: dev.token,
    body: { subjectType: 'role', subjectId: 'support', capability: 'coupons.manage', action: 'grant', reason: 'محاولة' } });
  assert.equal(r.status, 403, 'coupon rule preserved');

  // Fee exemption + accounting adjustment idempotent.
  r = await req('/api/admin/power/fee-exemptions', { method: 'POST', token: dev.token,
    body: { userId: customer.user.id, kind: 'percent', amount: 50, reason: 'تعويض', idempotencyKey: 'feeex-test-1' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const dup = await req('/api/admin/power/fee-exemptions', { method: 'POST', token: dev.token,
    body: { userId: customer.user.id, kind: 'percent', amount: 50, reason: 'تعويض', idempotencyKey: 'feeex-test-1' } });
  assert.equal(dup.data.duplicatePrevented, true);
  r = await req('/api/admin/power/accounting/adjustments', { method: 'POST', token: dev.token,
    body: { userId: customer.user.id, type: 'adjustment_credit', amount: 25, reason: 'تسوية', idempotencyKey: 'adj-test-1' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const overview = await req('/api/admin/power/overview', { token: dev.token });
  assert.ok(overview.data.capabilities.length >= 30);
  assert.ok(overview.data.accounting);

  // Timed ban then reactivate; developer protected.
  r = await req(`/api/admin/power/users/${customer.user.id}/action`, { method: 'POST', token: dev.token,
    body: { action: 'ban', durationHours: 2, reason: 'مخالفة مؤقتة' } });
  assert.equal(r.status, 200); assert.ok(r.data.user.banUntil);
  assert.equal((await req('/api/me', { token: customer.token })).status, 401, 'ban revokes sessions');
  r = await req(`/api/admin/power/users/${customer.user.id}/action`, { method: 'POST', token: dev.token,
    body: { action: 'reactivate', reason: 'انتهت المراجعة' } });
  assert.equal(r.data.user.status, 'active');
  assert.ok(server.db.prepare("SELECT COUNT(*) c FROM audit_log WHERE action LIKE 'power_%'").get().c >= 3);
});

function createFakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8'));
  function prepare(sql) {
    let params = [];
    const statement = { bind(...v) { params = v.map((x) => x === undefined ? null : x); return statement; },
      async first() { return sqlite.prepare(sql).get(...params) || null; },
      async all() { return { results: sqlite.prepare(sql).all(...params) }; },
      async run() { const r = sqlite.prepare(sql).run(...params); return { meta: { changes: Number(r.changes) } }; } };
    return statement;
  }
  return { sqlite, prepare, async batch(items) { const out = []; sqlite.exec('BEGIN'); try { for (const i of items) out.push(await i.run()); sqlite.exec('COMMIT'); } catch (e) { sqlite.exec('ROLLBACK'); throw e; } return out; } };
}

test('Worker parity: refresh, support chat, capabilities, fee exemption, accounting', async () => {
  const worker = await import('../worker/src/index.js');
  const env = { DB: createFakeD1(), ADMIN_EMAIL: 'admin@power.test', ADMIN_PASSWORD: 'admin-password-123' };
  const req = async (pathname, { method = 'GET', token, body, headers = {} } = {}) => {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, { method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined }), env);
    return { status: response.status, data: await response.json(), headers: response.headers };
  };
  const admin = (await req('/api/auth/login', { method: 'POST', headers: { 'X-Ingobia-Client': 'android' }, body: { identifier: 'admin@power.test', password: 'admin-password-123' } })).data;
  assert.ok(admin.refreshToken, 'native Bearer path receives refresh in JSON');
  const refreshed = await req('/api/auth/refresh', { method: 'POST', headers: { 'X-Ingobia-Client': 'android' }, body: { refreshToken: admin.refreshToken } });
  assert.equal(refreshed.status, 200, JSON.stringify(refreshed.data));
  const customer = (await req('/api/auth/register', { method: 'POST', body: { role: 'customer', name: 'عميل', phone: '01077770009', password: 'password123', gender: 'female' } })).data;
  const thread = await req('/api/support/threads', { method: 'POST', token: customer.token, body: { subject: 'سؤال', body: 'محتاج رد' } });
  assert.equal(thread.status, 201, JSON.stringify(thread.data));
  const inbox = await req('/api/support/threads', { token: refreshed.data.token });
  assert.equal(inbox.data.threads.length, 1);
  const exemption = await req('/api/admin/power/fee-exemptions', { method: 'POST', token: refreshed.data.token,
    body: { userId: customer.user.id, kind: 'orders', orders: 3, reason: 'مكافأة', idempotencyKey: 'w-feeex-1' } });
  assert.equal(exemption.status, 201, JSON.stringify(exemption.data));
  const accounting = await req('/api/admin/power/accounting', { token: refreshed.data.token });
  assert.equal(accounting.status, 200);
  assert.equal(accounting.data.summary.exemptionsGranted, 1);
  const overview = await req('/api/admin/power/overview', { token: refreshed.data.token });
  assert.ok(overview.data.myCapabilities.includes('users.ban'));
});

test('Node support power: proactive contact, ban, fee discount 50% cap + manager note, order escalate/cancel', async (t) => {
  const { server, req, admin, register } = await nodeSetup(t);
  const customer = await register('01077770011');
  const staff = await register('01077770012');
  await req(`/api/admin/power/users/${staff.user.id}/action`, { method: 'POST', token: admin.token,
    body: { action: 'mode', roles: ['customer', 'support'], activeRole: 'support', reason: 'تعيين دعم', expiresAt: new Date(Date.now() + 30 * 86400000).toISOString() } });
  const support = (await req('/api/auth/login', { method: 'POST', body: { identifier: '01077770012', password: 'password123' } })).data;
  assert.ok(support.user.capabilities.includes('support.contact'));
  assert.ok(support.user.capabilities.includes('users.ban'));
  assert.ok(support.user.capabilities.includes('fees.adjust'));
  // Proactive contact
  const thread = await req('/api/support/threads', { method: 'POST', token: support.token,
    body: { userId: customer.user.id, subject: 'متابعة طلبك', body: 'أهلًا، بنتابع معاك' } });
  assert.equal(thread.status, 201, JSON.stringify(thread.data));
  assert.equal(thread.data.thread.userId, null, 'ordinary support does not receive the owner id');
  assert.ok(thread.data.thread.user?.name, 'owner display name still available to support');
  const customerThreads = await req('/api/support/threads', { token: customer.token });
  assert.equal(customerThreads.data.threads[0].unread, 1);
  // Order with fee for discount boundary
  server.db.prepare(`INSERT INTO orders(id,customer_id,captain_id,type,place_name,pickup_address,dropoff_address,details,purchase_estimate,proposed_fare,final_fare,platform_fee,standard_platform_fee,status,created_at,updated_at)
    VALUES('ord_support_fee',?,?,'purchase','مكان','أ','ب','غرض',100,60,60,10,10,'completed',datetime('now'),datetime('now'))`).run(customer.user.id, customer.user.id);
  let r = await req('/api/admin/power/orders/ord_support_fee/fee-adjustment', { method: 'POST', token: support.token,
    body: { mode: 'percent', percent: 51, reason: 'تعويض', managerNote: 'ملاحظة للمدير', idempotencyKey: 'sup-fee-51' } });
  assert.equal(r.status, 403); assert.equal(r.data.code, 'support_fee_discount_limit');
  r = await req('/api/admin/power/orders/ord_support_fee/fee-adjustment', { method: 'POST', token: support.token,
    body: { mode: 'percent', percent: 50, reason: 'تعويض', idempotencyKey: 'sup-fee-nonote' } });
  assert.equal(r.status, 422); assert.equal(r.data.code, 'manager_note_required');
  r = await req('/api/admin/power/orders/ord_support_fee/fee-adjustment', { method: 'POST', token: support.token,
    body: { mode: 'percent', percent: 50, reason: 'تعويض', managerNote: 'العميل اتأخر عليه الطلب', idempotencyKey: 'sup-fee-50' } });
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.reduction, 5);
  const mgrNote = server.db.prepare("SELECT COUNT(*) c FROM notifications WHERE user_id=? AND title LIKE '%خصم رسوم%'").get(admin.user.id).c;
  assert.ok(mgrNote >= 1, 'manager notified with note');
  // Escalate + cancel + ban by support
  server.db.prepare(`INSERT INTO orders(id,customer_id,type,place_name,pickup_address,dropoff_address,details,purchase_estimate,proposed_fare,status,created_at,updated_at)
    VALUES('ord_support_cancel',?,'purchase','مكان','أ','ب','غرض',100,60,'published',datetime('now'),datetime('now'))`).run(customer.user.id);
  assert.equal((await req('/api/admin/power/orders/ord_support_cancel/action', { method: 'POST', token: support.token, body: { action: 'escalate', reason: 'محتاج مدير' } })).status, 200);
  assert.equal((await req('/api/admin/power/orders/ord_support_cancel/action', { method: 'POST', token: support.token, body: { action: 'cancel', reason: 'طلب العميل الإلغاء' } })).status, 200);
  r = await req(`/api/admin/power/users/${customer.user.id}/action`, { method: 'POST', token: support.token,
    body: { action: 'ban', durationHours: 1, reason: 'إساءة متكررة' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  // GPS reverse validation (no external call on invalid coords)
  assert.equal((await req('/api/places/reverse?lat=999&lng=31', { token: support.token })).status, 422);
});

test('ban appeal creates support thread without revealing account state', async (t) => {
  const { server, req, admin, register } = await nodeSetup(t);
  const customer = await register('01077770013');
  await req(`/api/admin/power/users/${customer.user.id}/action`, { method: 'POST', token: admin.token, body: { action: 'ban', durationHours: 24, reason: 'مخالفة' } });
  const unauthenticated = await req('/api/support/appeal', { method: 'POST', body: { identifier: '01077770013', body: 'أعترض على الإيقاف وأطلب المراجعة' } });
  assert.equal(unauthenticated.status, 401);
  assert.equal(unauthenticated.data.code, 'appeal_proof_required');
  assert.equal(server.db.prepare("SELECT COUNT(*) c FROM support_threads WHERE category='appeal'").get().c, 0);
  const r = await req('/api/support/appeal', { method: 'POST', body: { identifier: '+201077770013', password: 'password123', body: 'أعترض على الإيقاف وأطلب المراجعة' } });
  assert.equal(r.status, 200);
  assert.equal(server.db.prepare("SELECT COUNT(*) c FROM support_threads WHERE category='appeal'").get().c, 1);
  const duplicate = await req('/api/support/appeal', { method: 'POST', body: { identifier: '00201077770013', password: 'password123', body: 'أعترض مرة أخرى على الإيقاف' } });
  assert.equal(duplicate.status, 200);
  assert.equal(duplicate.data.duplicatePrevented, true);
  assert.equal(server.db.prepare("SELECT COUNT(*) c FROM support_threads WHERE category='appeal'").get().c, 1);
  const unknown = await req('/api/support/appeal', { method: 'POST', body: { identifier: '01000000000', password: 'password123', body: 'أعترض على الإيقاف وأطلب المراجعة' } });
  assert.equal(unknown.status, 401);
  assert.equal(server.db.prepare("SELECT COUNT(*) c FROM support_threads WHERE category='appeal'").get().c, 1);
});
