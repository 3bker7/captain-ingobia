'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { approveCaptainDocuments } = require('./helpers/captain-documents');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');

let server; let base; let seq = 30000000;
const phone = () => `010${String(seq++).padStart(8, '0')}`;
async function req(pathname, { method = 'GET', token, body } = {}) {
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: response.status, headers: response.headers, data, text };
}
async function register(role, name = role) {
  const result = await req('/api/auth/register', { method: 'POST', body: {
    role, name, phone: phone(), password: 'password123', gender: 'male',
    ...(role === 'captain' ? { vehicleType: 'taxi', vehiclePlate: 'أ ب ج 123' } : {}),
  } });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result.data;
}

test.before(async () => {
  server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true, captainDocumentUploadsEnabled: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => { await new Promise((resolve) => server.close(resolve)); });

test('admin verification review states, notes and notification center', async () => {
  const admin = await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } });
  const captain = await register('captain', 'كابتن مراجعة');
  let result = await req('/api/me/verification', { method: 'POST', token: captain.token, body: { documentReference: 'DOC-123' } });
  assert.equal(result.status, 200);
  assert.equal(result.data.user.verificationDocumentReference, 'DOC-123');

  result = await req(`/api/admin/users/${captain.user.id}/request-verification-changes`, {
    method: 'POST', token: admin.data.token, body: { note: 'صورة الرخصة غير واضحة' },
  });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.equal(result.data.user.verificationStatus, 'changes_requested');
  assert.equal(result.data.user.verificationNote, 'صورة الرخصة غير واضحة');

  let me = await req('/api/me', { token: captain.token });
  assert.equal(me.data.unreadNotifications, 1);
  const notificationId = me.data.notifications[0].id;
  result = await req(`/api/me/notifications/${notificationId}/read`, { method: 'POST', token: captain.token, body: {} });
  assert.equal(result.data.unreadNotifications, 0);

  await req('/api/me/verification', { method: 'POST', token: captain.token, body: { documentReference: 'DOC-124' } });
  result = await req(`/api/admin/users/${captain.user.id}/reject-verification`, {
    method: 'POST', token: admin.data.token, body: {},
  });
  assert.equal(result.status, 422);
  result = await req(`/api/admin/users/${captain.user.id}/reject-verification`, {
    method: 'POST', token: admin.data.token, body: { note: 'المستند لا يطابق الحساب' },
  });
  assert.equal(result.data.user.verificationStatus, 'rejected');

  await req('/api/me/verification', { method: 'POST', token: captain.token, body: { documentReference: 'DOC-125' } });
  await approveCaptainDocuments(req, captain.token, admin.data.token);
  result = await req(`/api/admin/users/${captain.user.id}/verify`, { method: 'POST', token: admin.data.token, body: {} });
  assert.equal(result.data.user.verificationStatus, 'verified');
  assert.equal(result.data.user.verificationNote, null);
  me = await req('/api/me/notifications?unread=1', { token: captain.token });
  assert.ok(me.data.unreadNotifications >= 2);
  result = await req('/api/me/notifications/read-all', { method: 'POST', token: captain.token, body: {} });
  assert.equal(result.data.unreadNotifications, 0);
});

test('dispute resolution resumes or cancels order and notifies both parties', async () => {
  const admin = await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } });
  const customer = await register('customer', 'عميل نزاع');
  const captain = await register('captain', 'كابتن نزاع');
  await approveCaptainDocuments(req, captain.token, admin.data.token);
  await req(`/api/admin/users/${captain.user.id}/verify`, { method: 'POST', token: admin.data.token, body: {} });

  async function disputedOrder() {
    const created = await req('/api/orders', { method: 'POST', token: customer.token, body: {
      type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب',
      details: 'طلب', purchaseEstimate: 0, proposedFare: 50,
    } });
    const order = created.data.order;
    const offer = await req(`/api/orders/${order.id}/offers`, { method: 'POST', token: captain.token,
      body: { kind: 'accept', idempotencyKey: `ops-${order.id}` } });
    await req(`/api/orders/${order.id}/accept-offer`, { method: 'POST', token: customer.token, body: { offerId: offer.data.offer.id } });
    const disputed = await req(`/api/orders/${order.id}/dispute`, { method: 'POST', token: customer.token, body: { reason: 'تأخير غير مبرر' } });
    assert.equal(disputed.data.order.status, 'disputed');
    const dashboard = await req('/api/admin/dashboard', { token: admin.data.token });
    return dashboard.data.complaints.find((c) => c.order_id === order.id && c.category === 'dispute');
  }

  let complaint = await disputedOrder();
  let result = await req(`/api/admin/complaints/${complaint.id}/status`, {
    method: 'POST', token: admin.data.token, body: { status: 'resolved', outcome: 'resume' },
  });
  assert.equal(result.status, 422, 'resolution note is required');
  result = await req(`/api/admin/complaints/${complaint.id}/status`, {
    method: 'POST', token: admin.data.token,
    body: { status: 'resolved', outcome: 'resume', note: 'تم التواصل وسيستكمل الكابتن الطلب' },
  });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.equal(result.data.order.status, 'captain_selected');
  assert.equal(result.data.complaint.resolution_outcome, 'resume');

  complaint = await disputedOrder();
  result = await req(`/api/admin/complaints/${complaint.id}/status`, {
    method: 'POST', token: admin.data.token,
    body: { status: 'proven', outcome: 'cancel', note: 'ثبت عدم التنفيذ وأُلغي الطلب' },
  });
  assert.equal(result.data.order.status, 'cancelled');
  const captainMe = await req('/api/me', { token: captain.token });
  assert.ok(captainMe.data.notifications.some((n) => n.title === 'قرار الإدارة في الشكوى'));
});

test('admin configures fee above 200, deactivates it and exports audited CSV', async () => {
  const admin = await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } });
  const customer = await register('customer', '=formula');
  let result = await req('/api/admin/fee-tiers', { method: 'POST', token: admin.data.token,
    body: { minFare: 201, maxFare: null, fee: 25, reason: 'تغطية أجرة فوق 200' } });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  const tier = result.data.feeTiers.find((t) => t.minFare === 201);
  result = await req(`/api/admin/fee-tiers/${tier.id}/deactivate`, { method: 'POST', token: admin.data.token, body: { reason: 'إنهاء شريحة اختبار' } });
  assert.equal(result.status, 200);
  assert.equal(result.data.feeTiers.some((t) => t.id === tier.id), false);

  result = await req('/api/admin/export/users.csv', { token: customer.token });
  assert.equal(result.status, 403);
  result = await req('/api/admin/export/users.csv', { token: admin.data.token });
  assert.equal(result.status, 200);
  assert.match(result.headers.get('content-type'), /text\/csv/);
  assert.match(result.text, /"'=formula"/);
  const dashboard = await req('/api/admin/dashboard', { token: admin.data.token });
  assert.ok(dashboard.data.audit.some((a) => a.entity === 'export' && a.action === 'csv_exported'));
  assert.equal(typeof dashboard.data.stats.disputedOrders, 'number');
});

test('worker parity for verification review, notifications, fee tier and CSV export', async () => {
  const schema = fs.readFileSync(path.join(__dirname, '..', 'worker', 'schema.sql'), 'utf8');
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(schema);
  const prepare = (sql) => {
    let params = [];
    const statement = {
      bind(...values) { params = values.map((v) => v === undefined ? null : v); return statement; },
      async first() { return sqlite.prepare(sql).get(...params) || null; },
      async all() { return { results: sqlite.prepare(sql).all(...params) }; },
      async run() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
      _runSync() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
    };
    return statement;
  };
  const db = { prepare, async batch(statements) {
    sqlite.exec('BEGIN IMMEDIATE');
    try { const out = statements.map((s) => s._runSync()); sqlite.exec('COMMIT'); return out; }
    catch (error) { sqlite.exec('ROLLBACK'); throw error; }
  } };
  const worker = await import('../worker/src/index.js');
  const env = { DB: db, ADMIN_EMAIL: 'admin@ops.test', ADMIN_PASSWORD: 'admin-password-123', CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1' };
  async function wreq(pathname, { method = 'GET', token, body } = {}) {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method,
      headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }), env);
    const text = await response.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: response.status, headers: response.headers, data, text };
  }
  const admin = await wreq('/api/auth/login', { method: 'POST', body: { identifier: 'admin@ops.test', password: 'admin-password-123' } });
  assert.equal(admin.status, 200, JSON.stringify(admin.data));
  const captain = await wreq('/api/auth/register', { method: 'POST', body: {
    role: 'captain', name: 'كابتن Worker عمليات', phone: '01299999999', password: 'password123', gender: 'female', vehicleType: 'taxi',
  } });
  assert.equal(captain.status, 201, JSON.stringify(captain.data));
  await wreq('/api/me/verification', { method: 'POST', token: captain.data.token, body: { documentReference: 'W-DOC' } });
  let result = await wreq(`/api/admin/users/${captain.data.user.id}/request-verification-changes`, {
    method: 'POST', token: admin.data.token, body: { note: 'حدّث رقم اللوحة' },
  });
  assert.equal(result.data.user.verificationStatus, 'changes_requested');
  result = await wreq('/api/me/notifications?unread=1', { token: captain.data.token });
  assert.equal(result.data.unreadNotifications, 1);
  result = await wreq('/api/admin/fee-tiers', { method: 'POST', token: admin.data.token, body: { minFare: 201, maxFare: null, fee: 30, reason: 'تغطية أجرة فوق 200' } });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  const tier = result.data.feeTiers.find((t) => t.minFare === 201);
  result = await wreq(`/api/admin/fee-tiers/${tier.id}/deactivate`, { method: 'POST', token: admin.data.token, body: { reason: 'إنهاء شريحة اختبار' } });
  assert.equal(result.data.feeTiers.some((t) => t.id === tier.id), false);
  result = await wreq('/api/admin/export/orders.csv', { token: admin.data.token });
  assert.equal(result.status, 200);
  assert.match(result.headers.get('content-type'), /text\/csv/);
  assert.match(result.text, /id,customer_id,captain_id/);
});
