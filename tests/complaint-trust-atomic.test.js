'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { approveCaptainDocuments } = require('./helpers/captain-documents');
const { createApp } = require('../src/server');

// Shared acceptance scenario for Node and Worker: atomic dispute open /
// resolve, fixed dispute category, explicit outcome, trust suspension
// lifted by reject/lift without touching an independent suspension,
// incident order must belong to the target, mandatory ban reason, and
// a deleted account can never be reactivated.
async function scenario(req, sqlite, adminLogin, phoneBase) {
  let seq = phoneBase;
  const phone = () => `011${String(seq++).padStart(8, '0')}`;
  const admin = await adminLogin();
  async function register(role, name) {
    const result = await req('/api/auth/register', { method: 'POST', body: {
      role, name, phone: phone(), password: 'password123', gender: 'male',
      ...(role === 'captain' ? { vehicleType: 'taxi', vehiclePlate: 'أ ب ج 123' } : {}),
    } });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    return result.data;
  }
  const customer = await register('customer', 'عميل نزاع ذري');
  const captain = await register('captain', 'كابتن نزاع ذري');
  const other = await register('customer', 'عميل آخر');
  await approveCaptainDocuments(req, captain.token, admin.token);
  await req(`/api/admin/users/${captain.user.id}/verify`, { method: 'POST', token: admin.token, body: {} });

  async function acceptedOrder() {
    const created = await req('/api/orders', { method: 'POST', token: customer.token, body: {
      type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب',
      details: 'طلب', purchaseEstimate: 0, proposedFare: 50,
    } });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const order = created.data.order;
    const offer = await req(`/api/orders/${order.id}/offers`, { method: 'POST', token: captain.token,
      body: { kind: 'accept', idempotencyKey: `atomic-${order.id}` } });
    assert.equal(offer.status, 201, JSON.stringify(offer.data));
    const accepted = await req(`/api/orders/${order.id}/accept-offer`,
      { method: 'POST', token: customer.token, body: { offerId: offer.data.offer.id } });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
    return order;
  }
  const userRow = (id) => sqlite.prepare('SELECT * FROM users WHERE id=?').get(id);

  // --- Dispute open: category fixed to 'dispute', detail classifies incident.
  const order = await acceptedOrder();
  const disputed = await req(`/api/orders/${order.id}/dispute`,
    { method: 'POST', token: customer.token, body: { reason: 'الغرض ناقص', category: 'theft' } });
  assert.equal(disputed.status, 200, JSON.stringify(disputed.data));
  assert.equal(disputed.data.order.status, 'disputed');
  assert.ok(disputed.data.complaintId && disputed.data.trustIncidentId);
  const complaintRow = sqlite.prepare('SELECT * FROM complaints WHERE id=?').get(disputed.data.complaintId);
  assert.equal(complaintRow.category, 'dispute', 'dispute category is fixed, never the detail type');
  const incidentRow = sqlite.prepare('SELECT * FROM trust_incidents WHERE id=?').get(disputed.data.trustIncidentId);
  assert.equal(incidentRow.type, 'theft');
  assert.equal(incidentRow.severity, 'serious');
  // Second dispute on the same order cannot create a second file.
  const again = await req(`/api/orders/${order.id}/dispute`,
    { method: 'POST', token: captain.token, body: { reason: 'نزاع تاني' } });
  assert.equal(again.status, 409);
  assert.equal(sqlite.prepare("SELECT COUNT(*) c FROM complaints WHERE order_id=? AND category='dispute'").get(order.id).c, 1);

  // --- Resolve requires an explicit outcome; nothing changes without it.
  let result = await req(`/api/admin/complaints/${disputed.data.complaintId}/status`,
    { method: 'POST', token: admin.token, body: { status: 'resolved', note: 'قرار بدون نتيجة' } });
  assert.equal(result.status, 422);
  assert.equal(result.data.code, 'dispute_outcome_required');
  assert.equal(sqlite.prepare('SELECT status FROM orders WHERE id=?').get(order.id).status, 'disputed');
  assert.equal(sqlite.prepare('SELECT status FROM complaints WHERE id=?').get(disputed.data.complaintId).status, 'open');

  result = await req(`/api/admin/complaints/${disputed.data.complaintId}/status`,
    { method: 'POST', token: admin.token, body: { status: 'resolved', outcome: 'resume', note: 'استكمال بعد التواصل' } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.equal(result.data.order.status, 'captain_selected');
  assert.equal(result.data.complaint.resolution_outcome, 'resume');
  assert.equal(sqlite.prepare('SELECT status FROM trust_incidents WHERE id=?').get(disputed.data.trustIncidentId).status, 'resolved');

  // --- Cancel outcome in one decision.
  const disputed2 = await req(`/api/orders/${order.id}/dispute`,
    { method: 'POST', token: customer.token, body: { reason: 'لسه المشكلة قائمة' } });
  assert.equal(disputed2.status, 200, JSON.stringify(disputed2.data));
  result = await req(`/api/admin/complaints/${disputed2.data.complaintId}/status`,
    { method: 'POST', token: admin.token, body: { status: 'proven', outcome: 'cancel', note: 'ثبت عدم التنفيذ' } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.equal(result.data.order.status, 'cancelled');

  // Reset trust state from the proven dispute above.
  result = await req(`/api/admin/users/${captain.user.id}/lift-trust-probation`,
    { method: 'POST', token: admin.token, body: { note: 'تصفير قبل اختبار الإيقاف' } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.equal(userRow(captain.user.id).trust_order_suspended_until, null);

  // --- Incident order must belong to the target.
  result = await req('/api/admin/incidents', { method: 'POST', token: admin.token, body: {
    userId: other.user.id, orderId: order.id, type: 'theft', severity: 'serious', details: 'واقعة على طلب غيره',
  } });
  assert.equal(result.status, 422);
  assert.equal(result.data.code, 'incident_order_not_party');

  // --- Serious proven incident: trust suspension separate from independent.
  const created = await req('/api/admin/incidents', { method: 'POST', token: admin.token, body: {
    userId: captain.user.id, orderId: order.id, type: 'theft', severity: 'serious',
    details: 'سرقة مثبتة بالفاتورة', decision: 'proven', note: 'ثبتت بالسجلات',
  } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  let row = userRow(captain.user.id);
  assert.ok(row.trust_order_suspended_until > new Date().toISOString(), 'trust pause stored separately');
  assert.equal(row.order_suspended_until, null, 'independent column untouched by trust decision');
  // Independent safety/admin suspension on top.
  const independentUntil = new Date(Date.now() + 7 * 86400000).toISOString();
  sqlite.prepare('UPDATE users SET order_suspended_until=?, suspension_reason=? WHERE id=?')
    .run(independentUntil, 'إيقاف سلامة مستقل', captain.user.id);
  // Rejecting the incident lifts only the trust pause.
  result = await req(`/api/admin/incidents/${created.data.incident.id}/review`,
    { method: 'POST', token: admin.token, body: { decision: 'rejected', note: 'ظهر دليل جديد ينفي الواقعة' } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  row = userRow(captain.user.id);
  assert.equal(row.trust_order_suspended_until, null, 'reject lifts trust suspension');
  assert.equal(row.trust_probation_until, null);
  assert.equal(row.order_suspended_until, independentUntil, 'independent suspension survives reject');
  assert.equal(result.data.user.orderSuspension.source, 'safety_or_admin');
  // Explicit lift-order-suspension clears both.
  result = await req(`/api/admin/users/${captain.user.id}/lift-order-suspension`,
    { method: 'POST', token: admin.token, body: {} });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.equal(userRow(captain.user.id).order_suspended_until, null);

  // --- Lift-trust-probation also lifts the trust order suspension.
  const created2 = await req('/api/admin/incidents', { method: 'POST', token: admin.token, body: {
    userId: captain.user.id, type: 'fraud', severity: 'serious',
    details: 'احتيال مثبت', decision: 'proven', note: 'ثبت بالسجلات',
  } });
  assert.equal(created2.status, 201, JSON.stringify(created2.data));
  assert.ok(userRow(captain.user.id).trust_order_suspended_until);
  result = await req(`/api/admin/users/${captain.user.id}/lift-trust-probation`,
    { method: 'POST', token: admin.token, body: { note: 'تمت التسوية الكاملة' } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  row = userRow(captain.user.id);
  assert.equal(row.trust_order_suspended_until, null, 'lift removes trust suspension');
  assert.equal(row.trust_probation_until, null);
  assert.equal(result.data.user.orderSuspension, null);

  // --- Ban reason mandatory; activate only from suspended/closed.
  result = await req(`/api/admin/users/${other.user.id}/suspend`,
    { method: 'POST', token: admin.token, body: {} });
  assert.equal(result.status, 422, 'suspend without reason refused');
  assert.equal(userRow(other.user.id).status, 'active');
  result = await req(`/api/admin/users/${other.user.id}/suspend`,
    { method: 'POST', token: admin.token, body: { reason: 'إساءة متكررة موثقة' } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.equal(userRow(other.user.id).ban_reason, 'إساءة متكررة موثقة');
  result = await req(`/api/admin/users/${other.user.id}/activate`,
    { method: 'POST', token: admin.token, body: {} });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.equal(userRow(other.user.id).status, 'active');

  // --- Deleted account can never be reactivated (either route).
  const doomed = await register('customer', 'حساب هيتحذف');
  result = await req('/api/me/delete-account',
    { method: 'POST', token: doomed.token, body: { confirmation: 'حذف حسابي' } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  result = await req(`/api/admin/users/${doomed.user.id}/activate`,
    { method: 'POST', token: admin.token, body: {} });
  assert.equal(result.status, 409);
  assert.equal(result.data.code, 'account_not_reactivatable');
  result = await req(`/api/admin/power/users/${doomed.user.id}/action`,
    { method: 'POST', token: admin.token, body: { action: 'reactivate', reason: 'محاولة إعادة تفعيل' } });
  assert.equal(result.status, 409, JSON.stringify(result.data));
  assert.equal(userRow(doomed.user.id).status, 'deleted');
}

test('node complaint/trust atomicity, outcome, suspension separation, ban reason, deleted guard', async () => {
  const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true, captainDocumentUploadsEnabled: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await fetch(`${base}${pathname}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, data: await response.json() };
  };
  try {
    await scenario(req, server.db, async () => {
      const login = await req('/api/auth/login',
        { method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } });
      assert.equal(login.status, 200, JSON.stringify(login.data));
      return login.data;
    }, 41000000);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('worker complaint/trust atomicity, outcome, suspension separation, ban reason, deleted guard', async () => {
  const schema = fs.readFileSync(path.join(__dirname, '..', 'worker', 'schema.sql'), 'utf8');
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(schema);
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
  const db = { prepare, async batch(statements) {
    sqlite.exec('BEGIN IMMEDIATE');
    try { const out = statements.map((s) => s._runSync()); sqlite.exec('COMMIT'); return out; }
    catch (error) { sqlite.exec('ROLLBACK'); throw error; }
  } };
  const worker = await import('../worker/src/index.js');
  const env = { DB: db, ADMIN_EMAIL: 'admin@atomic.test', ADMIN_PASSWORD: 'admin-password-123', CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1' };
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method,
      headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
        ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }), env);
    return { status: response.status, data: await response.json() };
  };
  await scenario(req, sqlite, async () => {
    const login = await req('/api/auth/login',
      { method: 'POST', body: { identifier: 'admin@atomic.test', password: 'admin-password-123' } });
    assert.equal(login.status, 200, JSON.stringify(login.data));
    return login.data;
  }, 42000000);
});
