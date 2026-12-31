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
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await fetch(`${base}${pathname}`, { method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    const text = await response.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: response.status, data };
  };
  const admin = (await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } })).data;
  let seq = 0;
  const register = async () => {
    seq += 1;
    const phone = `010888800${String(seq).padStart(2, '0')}`;
    const r = await req('/api/auth/register', { method: 'POST', body: { role: 'customer', name: 'مستخدم', phone, password: 'password123', gender: 'male' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return { ...r.data, phone };
  };
  const makeSupport = async (user) => {
    const r = await req(`/api/admin/power/users/${user.user.id}/action`, { method: 'POST', token: admin.token,
      body: { action: 'mode', roles: ['customer', 'support'], activeRole: 'support', reason: 'تعيين دعم', expiresAt: new Date(Date.now() + 30 * 86400000).toISOString() } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    return (await req('/api/auth/login', { method: 'POST', body: { identifier: user.phone, password: 'password123' } })).data;
  };
  return { server, req, admin, register, makeSupport };
}

test('Node support chat: assignment barrier, minimal order PII, length, closed/internal, export/delete, notification privacy', async (t) => {
  const { server, req, admin, register, makeSupport } = await nodeSetup(t);
  const customer = await register();
  const supportA = await makeSupport(await register());
  const supportB = await makeSupport(await register());
  server.db.prepare(`INSERT INTO orders(id,customer_id,captain_id,type,place_name,pickup_address,dropoff_address,details,passenger_name,passenger_phone,purchase_estimate,proposed_fare,final_fare,platform_fee,status,created_at,updated_at)
    VALUES('ord_chat_secret',?,?,'purchase','مكان سري','عنوان استلام سري','عنوان تسليم سري','تفاصيل سرية','راكب سري','01000000000',100,60,60,10,'completed',datetime('now'),datetime('now'))`)
    .run(customer.user.id, customer.user.id);

  const secretSubject = 'عنوان محادثة سري جدًا';
  const created = await req('/api/support/threads', { method: 'POST', token: customer.token,
    body: { subject: secretSubject, body: 'محتاج مساعدة في الطلب', orderId: 'ord_chat_secret' } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const tid = created.data.thread.id;
  // Unassigned: both support agents may see it; notifications carry no subject.
  assert.ok((await req('/api/support/threads', { token: supportB.token })).data.threads.some((x) => x.id === tid));
  const notif = server.db.prepare("SELECT title,body FROM notifications WHERE title LIKE '%دعم%' OR title LIKE '%خدمة العملاء%'").all();
  assert.ok(notif.length >= 1);
  assert.ok(notif.every((n) => !n.title.includes(secretSubject) && !n.body.includes(secretSubject)), 'notification privacy');

  assert.equal((await req(`/api/support/threads/${tid}/claim`, { method: 'POST', token: supportA.token, body: {} })).status, 200);
  // Colleague barrier: hidden from inbox and every direct action forbidden.
  assert.ok(!(await req('/api/support/threads', { token: supportB.token })).data.threads.some((x) => x.id === tid), 'hidden from colleague inbox');
  for (const [method, suffix, body] of [
    ['GET', '', undefined], ['POST', '/messages', { body: 'تدخل' }], ['POST', '/claim', {}],
    ['POST', '/transfer', { assigneeId: supportB.user.id }], ['POST', '/status', { status: 'closed' }], ['POST', '/read', {}],
  ]) {
    const r = await req(`/api/support/threads/${tid}${suffix}`, { method, token: supportB.token, body });
    assert.equal(r.status, 403, `${method} ${suffix}: ${JSON.stringify(r.data)}`);
  }
  // Admin oversight still sees it; order context is minimal for ALL staff.
  assert.ok((await req('/api/support/threads', { token: admin.token })).data.threads.some((x) => x.id === tid));
  for (const token of [supportA.token, admin.token]) {
    const view = await req(`/api/support/threads/${tid}`, { token });
    assert.equal(view.status, 200);
    const orderJson = JSON.stringify(view.data.order);
    for (const leak of ['customerId', 'captainId', 'سري', '01000000000', 'passenger', 'Address', 'details']) {
      assert.ok(!orderJson.includes(leak), `order context leak: ${leak} in ${orderJson}`);
    }
    assert.equal(view.data.order.platformFee, 10);
    assert.ok(view.data.messages.every((m) => !('senderId' in m)), 'no sender ids');
  }
  // Owner does not learn staff identity ids.
  const ownerView = await req(`/api/support/threads/${tid}`, { token: customer.token });
  assert.equal(ownerView.data.thread.assignedTo, null);
  assert.equal(ownerView.data.thread.assignee, null);

  // Length: UI/server both 4000, over-limit rejected, never silently truncated.
  const tooLong = await req(`/api/support/threads/${tid}/messages`, { method: 'POST', token: customer.token, body: { body: 'أ'.repeat(4001) } });
  assert.equal(tooLong.status, 422); assert.equal(tooLong.data.code, 'support_message_too_long');
  assert.equal((await req(`/api/support/threads/${tid}/messages`, { method: 'POST', token: customer.token, body: { body: 'أ'.repeat(4000) } })).status, 201);
  const longSubject = await req('/api/support/threads', { method: 'POST', token: customer.token, body: { subject: 'ع'.repeat(141), body: 'رسالة' } });
  assert.equal(longSubject.status, 422); assert.equal(longSubject.data.code, 'support_subject_too_long');

  // Closed rules: public reply does not reopen (owner or staff);
  // internal note allowed, stays closed, invisible to owner.
  assert.equal((await req(`/api/support/threads/${tid}/status`, { method: 'POST', token: supportA.token, body: { status: 'closed' } })).status, 200);
  assert.equal((await req(`/api/support/threads/${tid}/messages`, { method: 'POST', token: customer.token, body: { body: 'لسه محتاج' } })).status, 409);
  const staffPublic = await req(`/api/support/threads/${tid}/messages`, { method: 'POST', token: supportA.token, body: { body: 'رد بعد الإغلاق' } });
  assert.equal(staffPublic.status, 409); assert.equal(staffPublic.data.code, 'support_thread_closed');
  assert.equal((await req(`/api/support/threads/${tid}/messages`, { method: 'POST', token: supportA.token, body: { body: 'ملاحظة إغلاق داخلية', internal: true } })).status, 201);
  const afterNote = await req(`/api/support/threads/${tid}`, { token: supportA.token });
  assert.equal(afterNote.data.thread.status, 'closed', 'internal note does not reopen');
  const ownerAfter = await req(`/api/support/threads/${tid}`, { token: customer.token });
  assert.ok(!JSON.stringify(ownerAfter.data.messages).includes('ملاحظة إغلاق داخلية'));

  // Export includes own support threads/messages, excludes internal notes.
  const exported = await req('/api/me/export', { token: customer.token });
  assert.equal(exported.status, 200);
  assert.equal(exported.data.supportThreads.length, 1);
  assert.equal(exported.data.supportThreads[0].subject, secretSubject);
  assert.ok(exported.data.supportThreads[0].messages.length >= 2);
  assert.ok(!JSON.stringify(exported.data.supportThreads).includes('ملاحظة إغلاق داخلية'));
  assert.equal(exported.data.exportMeta.counts.supportThreads, 1);
  // Staff export: own sent messages without thread owner/subject.
  const staffExport = await req('/api/me/export', { token: supportA.token });
  assert.ok(staffExport.data.supportMessagesSent.some((m) => m.internal && m.body.includes('ملاحظة إغلاق')));
  assert.ok(!JSON.stringify(staffExport.data.supportMessagesSent).includes(secretSubject));

  // Deletion: open thread blocks; closed thread is removed with account.
  assert.equal((await req(`/api/support/threads/${tid}/status`, { method: 'POST', token: supportA.token, body: { status: 'open' } })).status, 200);
  const blocked = await req('/api/me/delete-account', { method: 'POST', token: customer.token, body: { confirmation: 'حذف حسابي' } });
  assert.equal(blocked.status, 409); assert.equal(blocked.data.code, 'open_support_thread');
  assert.equal((await req(`/api/support/threads/${tid}/status`, { method: 'POST', token: supportA.token, body: { status: 'closed' } })).status, 200);
  assert.equal((await req('/api/me/delete-account', { method: 'POST', token: customer.token, body: { confirmation: 'حذف حسابي' } })).status, 200);
  assert.equal(server.db.prepare('SELECT COUNT(*) c FROM support_threads WHERE id=?').get(tid).c, 0);
  assert.equal(server.db.prepare('SELECT COUNT(*) c FROM support_messages WHERE thread_id=?').get(tid).c, 0);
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

test('Worker support chat parity: barrier, atomic message, length, closed/internal, export/delete', async () => {
  const worker = await import('../worker/src/index.js');
  const db = createFakeD1();
  const env = { DB: db, ADMIN_EMAIL: 'admin@chat.test', ADMIN_PASSWORD: 'admin-password-123' };
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, { method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined }), env);
    return { status: response.status, data: await response.json() };
  };
  const admin = (await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@chat.test', password: 'admin-password-123' } })).data;
  let seq = 0;
  const register = async () => {
    seq += 1;
    const phone = `010999900${String(seq).padStart(2, '0')}`;
    const r = await req('/api/auth/register', { method: 'POST', body: { role: 'customer', name: 'مستخدم', phone, password: 'password123', gender: 'female' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return { ...r.data, phone };
  };
  const makeSupport = async (user) => {
    assert.equal((await req(`/api/admin/power/users/${user.user.id}/action`, { method: 'POST', token: admin.token,
      body: { action: 'mode', roles: ['customer', 'support'], activeRole: 'support', reason: 'تعيين دعم', expiresAt: new Date(Date.now() + 30 * 86400000).toISOString() } })).status, 200);
    return (await req('/api/auth/login', { method: 'POST', body: { identifier: user.phone, password: 'password123' } })).data;
  };
  const customer = await register();
  const supportA = await makeSupport(await register());
  const supportB = await makeSupport(await register());
  const secretSubject = 'موضوع دعم سري للعامل';
  const created = await req('/api/support/threads', { method: 'POST', token: customer.token, body: { subject: secretSubject, body: 'محتاج مساعدة' } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const tid = created.data.thread.id;
  assert.equal((await req(`/api/support/threads/${tid}/claim`, { method: 'POST', token: supportA.token, body: {} })).status, 200);
  assert.ok(!(await req('/api/support/threads', { token: supportB.token })).data.threads.some((x) => x.id === tid));
  assert.equal((await req(`/api/support/threads/${tid}`, { token: supportB.token })).status, 403);
  assert.equal((await req(`/api/support/threads/${tid}/messages`, { method: 'POST', token: supportB.token, body: { body: 'تدخل' } })).status, 403);
  assert.equal((await req(`/api/support/threads/${tid}/claim`, { method: 'POST', token: supportB.token, body: {} })).status, 403);
  assert.ok((await req('/api/support/threads', { token: admin.token })).data.threads.some((x) => x.id === tid), 'admin oversight');
  const notif = db.sqlite.prepare('SELECT title,body FROM notifications').all();
  assert.ok(notif.every((n) => !n.title.includes(secretSubject) && !n.body.includes(secretSubject)), 'notification privacy');

  const tooLong = await req(`/api/support/threads/${tid}/messages`, { method: 'POST', token: customer.token, body: { body: 'ب'.repeat(4001) } });
  assert.equal(tooLong.status, 422); assert.equal(tooLong.data.code, 'support_message_too_long');
  assert.equal((await req(`/api/support/threads/${tid}/messages`, { method: 'POST', token: supportA.token, body: { body: 'بنراجع طلبك' } })).status, 201);
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) c FROM audit_log WHERE entity='support_thread' AND action='message'").get().c, 1, 'atomic audit with message');

  assert.equal((await req(`/api/support/threads/${tid}/status`, { method: 'POST', token: supportA.token, body: { status: 'closed' } })).status, 200);
  assert.equal((await req(`/api/support/threads/${tid}/messages`, { method: 'POST', token: supportA.token, body: { body: 'رد بعد إغلاق' } })).status, 409);
  assert.equal((await req(`/api/support/threads/${tid}/messages`, { method: 'POST', token: supportA.token, body: { body: 'ملاحظة داخلية بعد الإغلاق', internal: true } })).status, 201);
  assert.equal(db.sqlite.prepare('SELECT status FROM support_threads WHERE id=?').get(tid).status, 'closed');

  const exported = await req('/api/me/export', { token: customer.token });
  assert.equal(exported.data.supportThreads.length, 1);
  assert.ok(!JSON.stringify(exported.data.supportThreads).includes('ملاحظة داخلية بعد الإغلاق'));
  assert.equal((await req(`/api/support/threads/${tid}/status`, { method: 'POST', token: supportA.token, body: { status: 'open' } })).status, 200);
  const blocked = await req('/api/me/delete-account', { method: 'POST', token: customer.token, body: { confirmation: 'حذف حسابي' } });
  assert.equal(blocked.status, 409); assert.equal(blocked.data.code, 'open_support_thread');
  assert.equal((await req(`/api/support/threads/${tid}/status`, { method: 'POST', token: supportA.token, body: { status: 'closed' } })).status, 200);
  assert.equal((await req('/api/me/delete-account', { method: 'POST', token: customer.token, body: { confirmation: 'حذف حسابي' } })).status, 200);
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) c FROM support_threads WHERE id=?').get(tid).c, 0);
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) c FROM support_messages WHERE thread_id=?').get(tid).c, 0);
});

test('support UI message limit matches server limit', () => {
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  for (const id of ['support-new-body', 'support-message-body', 'power-contact-body']) {
    assert.match(app, new RegExp(`id="${id}"[^>]*maxlength="4000"`), id);
  }
  for (const file of ['src/server.js', 'worker/src/index.js']) {
    const code = fs.readFileSync(path.join(root, file), 'utf8');
    assert.match(code, /SUPPORT_MESSAGE_MAX = 4000/, file);
    assert.ok(!/supportText[\s\S]{0,200}slice\(0, 2000\)/.test(code), file);
  }
});

test('Node race/PII/delete: ordinary support hides userId+verification, concurrent transfer vs message/notify invariant, deleted sender anonymized', async (t) => {
  const { server, req, admin, register, makeSupport } = await nodeSetup(t);
  const customer = await register();
  const supportA = await makeSupport(await register());
  const supportBReg = await register(); const supportB = { ...(await makeSupport(supportBReg)), phone: supportBReg.phone };
  const created = await req('/api/support/threads', { method: 'POST', token: customer.token, body: { subject: 'سباق إسناد', body: 'مساعدة' } });
  const tid = created.data.thread.id;
  assert.equal((await req(`/api/support/threads/${tid}/claim`, { method: 'POST', token: supportA.token, body: {} })).status, 200);
  // PII: ordinary support gets no owner id / verification; admin oversight retains.
  const supportView = await req(`/api/support/threads/${tid}`, { token: supportA.token });
  assert.equal(supportView.data.thread.userId, null);
  assert.ok(!('id' in supportView.data.thread.user) && !('verificationStatus' in supportView.data.thread.user));
  assert.ok(!JSON.stringify(supportView.data.thread).includes(customer.user.id));
  const inbox = await req('/api/support/threads', { token: supportA.token });
  assert.ok(!JSON.stringify(inbox.data.threads.find((x) => x.id === tid)).includes(customer.user.id));
  const adminView = await req(`/api/support/threads/${tid}`, { token: admin.token });
  assert.equal(adminView.data.thread.userId, customer.user.id);
  assert.ok('verificationStatus' in adminView.data.thread.user);
  // Race: admin transfers to B while A replies. Either reply lands before
  // transfer (201 + exactly one owner notification) or it is rejected with
  // no message row and no notification.
  const beforeMsgs = server.db.prepare('SELECT COUNT(*) c FROM support_messages WHERE thread_id=?').get(tid).c;
  const beforeNotif = server.db.prepare("SELECT COUNT(*) c FROM notifications WHERE user_id=? AND title='رد من خدمة العملاء'").get(customer.user.id).c;
  const [reply, transfer] = await Promise.all([
    req(`/api/support/threads/${tid}/messages`, { method: 'POST', token: supportA.token, body: { body: 'رد أثناء التحويل' } }),
    req(`/api/support/threads/${tid}/transfer`, { method: 'POST', token: admin.token, body: { assigneeId: supportB.user.id } }),
  ]);
  assert.equal(transfer.status, 200, JSON.stringify(transfer.data));
  const afterMsgs = server.db.prepare('SELECT COUNT(*) c FROM support_messages WHERE thread_id=?').get(tid).c;
  const afterNotif = server.db.prepare("SELECT COUNT(*) c FROM notifications WHERE user_id=? AND title='رد من خدمة العملاء'").get(customer.user.id).c;
  if (reply.status === 201) { assert.equal(afterMsgs, beforeMsgs + 1); assert.equal(afterNotif, beforeNotif + 1); }
  else { assert.ok([403, 409].includes(reply.status), JSON.stringify(reply.data)); assert.equal(afterMsgs, beforeMsgs); assert.equal(afterNotif, beforeNotif); }
  // After transfer, A is fully barred from message/transfer/status, no notify.
  const notifCount = server.db.prepare('SELECT COUNT(*) c FROM notifications').get().c;
  for (const [suffix, body] of [['/messages', { body: 'متأخر' }], ['/transfer', { assigneeId: supportA.user.id }], ['/status', { status: 'closed' }]]) {
    assert.equal((await req(`/api/support/threads/${tid}${suffix}`, { method: 'POST', token: supportA.token, body })).status, 403, suffix);
  }
  assert.equal(server.db.prepare('SELECT COUNT(*) c FROM notifications').get().c, notifCount, 'no notify on rejected race actions');
  assert.equal(server.db.prepare('SELECT assigned_to FROM support_threads WHERE id=?').get(tid).assigned_to, supportB.user.id);
  // Deletion: B replies, switches back to customer, deletes; retained
  // messages in customer's thread are anonymized sender + role.
  assert.equal((await req(`/api/support/threads/${tid}/messages`, { method: 'POST', token: supportB.token, body: { body: 'رد قبل حذف حسابي' } })).status, 201);
  assert.equal((await req(`/api/admin/power/users/${supportB.user.id}/action`, { method: 'POST', token: admin.token,
    body: { action: 'mode', roles: ['customer'], activeRole: 'customer', reason: 'إنهاء دور الدعم' } })).status, 200);
  const bCustomer = (await req('/api/auth/login', { method: 'POST', body: { identifier: supportB.phone || '', password: 'password123' } })).data;
  const bToken = bCustomer.token || supportB.token;
  assert.equal((await req('/api/me/delete-account', { method: 'POST', token: bToken, body: { confirmation: 'حذف حسابي' } })).status, 200);
  const rows = server.db.prepare('SELECT sender_id,sender_role,body FROM support_messages WHERE thread_id=?').all(tid);
  assert.ok(rows.some((r) => r.sender_id === 'deleted-account' && r.sender_role === 'deleted' && r.body === '[رسالة من حساب محذوف]'));
  assert.ok(!rows.some((r) => r.sender_id === supportB.user.id));
});

test('Worker PII/delete parity: ordinary support hides userId+verification, deleted sender anonymized', async () => {
  const worker = await import('../worker/src/index.js');
  const db = createFakeD1();
  const env = { DB: db, ADMIN_EMAIL: 'admin@chat2.test', ADMIN_PASSWORD: 'admin-password-123' };
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, { method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined }), env);
    return { status: response.status, data: await response.json() };
  };
  const admin = (await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@chat2.test', password: 'admin-password-123' } })).data;
  let seq = 0;
  const register = async () => { seq += 1; const phone = `010777700${String(seq).padStart(2, '0')}`;
    const r = await req('/api/auth/register', { method: 'POST', body: { role: 'customer', name: 'مستخدم', phone, password: 'password123', gender: 'male' } });
    assert.equal(r.status, 201, JSON.stringify(r.data)); return { ...r.data, phone }; };
  const makeSupport = async (user) => {
    assert.equal((await req(`/api/admin/power/users/${user.user.id}/action`, { method: 'POST', token: admin.token,
      body: { action: 'mode', roles: ['customer', 'support'], activeRole: 'support', reason: 'تعيين دعم', expiresAt: new Date(Date.now() + 30 * 86400000).toISOString() } })).status, 200);
    return { ...(await req('/api/auth/login', { method: 'POST', body: { identifier: user.phone, password: 'password123' } })).data, phone: user.phone };
  };
  const customer = await register(); const supportA = await makeSupport(await register());
  const created = await req('/api/support/threads', { method: 'POST', token: customer.token, body: { subject: 'خصوصية عامل', body: 'مساعدة' } });
  const tid = created.data.thread.id;
  assert.equal((await req(`/api/support/threads/${tid}/claim`, { method: 'POST', token: supportA.token, body: {} })).status, 200);
  const view = await req(`/api/support/threads/${tid}`, { token: supportA.token });
  assert.equal(view.data.thread.userId, null);
  assert.ok(!('id' in view.data.thread.user) && !('verificationStatus' in view.data.thread.user));
  assert.ok(!JSON.stringify(view.data.thread).includes(customer.user.id));
  assert.equal((await req(`/api/support/threads/${tid}/messages`, { method: 'POST', token: supportA.token, body: { body: 'رد العامل' } })).status, 201);
  assert.equal((await req(`/api/admin/power/users/${supportA.user.id}/action`, { method: 'POST', token: admin.token,
    body: { action: 'mode', roles: ['customer'], activeRole: 'customer', reason: 'إنهاء دور الدعم' } })).status, 200);
  const asCustomer = (await req('/api/auth/login', { method: 'POST', body: { identifier: supportA.phone, password: 'password123' } })).data;
  assert.equal((await req('/api/me/delete-account', { method: 'POST', token: asCustomer.token, body: { confirmation: 'حذف حسابي' } })).status, 200);
  const rows = db.sqlite.prepare('SELECT sender_id,sender_role,body FROM support_messages WHERE thread_id=?').all(tid);
  assert.ok(rows.some((r) => r.sender_id === 'deleted-account' && r.sender_role === 'deleted'));
  assert.ok(!rows.some((r) => r.sender_id === supportA.user.id));
});
