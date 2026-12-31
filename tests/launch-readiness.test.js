'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');

const root = path.join(__dirname, '..');
const { pngDataUrl: makePngDataUrl } = require('./helpers/captain-documents');
const pngDataUrl = makePngDataUrl();
let server; let base; let dbPath; let seq = 70000000;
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
async function register(role, name) {
  const result = await req('/api/auth/register', { method: 'POST', body: {
    role, name, phone: phone(), password: 'password123', gender: 'male',
    ...(role === 'captain' ? { vehicleType: 'taxi', vehiclePlate: 'أ ب ج 456' } : {}),
  } });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result.data;
}

test.before(async () => {
  dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-launch-')), 'test.sqlite');
  server = createApp({ dbPath, allowDevAdminBootstrap: true, captainDocumentUploadsEnabled: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => { await new Promise((resolve) => server.close(resolve)); });

test('Node launch readiness: consent versions, export, complaint SLA, documents and account deletion', async () => {
  const admin = await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } });
  assert.equal(admin.status, 200, JSON.stringify(admin.data));
  const customer = await register('customer', 'عميل جاهزية');
  const captain = await register('captain', 'كابتن جاهزية');

  let result = await req('/api/me', { token: customer.token });
  assert.equal(result.data.user.consent.needsConsent, false);
  assert.deepEqual(result.data.user.consent.required, ['privacy', 'customerTerms']);
  result = await req('/api/me/consent', { method: 'POST', token: customer.token, body: { versions: { privacy: 'old', customerTerms: 'old' } } });
  assert.equal(result.status, 409);
  const versions = Object.fromEntries(Object.entries(customer.user.consent.currentVersions).map(([k, v]) => [k, v.version]));
  result = await req('/api/me/consent', { method: 'POST', token: customer.token, body: { versions } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.equal(result.data.consent.needsConsent, false);

  result = await req('/api/me/addresses', { method: 'POST', token: customer.token, body: {
    label: 'البيت', kind: 'home', address: 'شارع الاختبار، الزقازيق', notes: '', isDefault: true,
  } });
  assert.equal(result.status, 201, JSON.stringify(result.data));

  result = await req('/api/orders', { method: 'POST', token: customer.token, body: {
    type: 'purchase', placeName: 'صيدلية', pickupAddress: 'الزقازيق', dropoffAddress: 'البيت',
    details: 'دواء', purchaseEstimate: 100, proposedFare: 50,
  } });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  const orderId = result.data.order.id;

  result = await req('/api/me/delete-account', { method: 'POST', token: customer.token, body: { confirmation: 'حذف حسابي' } });
  assert.equal(result.status, 409, 'active order blocks deletion');

  result = await req(`/api/orders/${orderId}/complaint`, { method: 'POST', token: customer.token, body: { category: 'delay', details: 'تأخر الرد عن المتوقع' } });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  const complaintId = result.data.complaintId;
  result = await req('/api/me/complaints', { token: customer.token });
  assert.equal(result.data.complaints.length, 1);
  assert.equal(result.data.complaints[0].slaState, 'on_time');
  assert.ok(Math.abs(new Date(result.data.complaints[0].slaDueAt) - Date.now() - 72 * 3600000) < 60000);
  result = await req(`/api/admin/complaints/${complaintId}/status`, { method: 'POST', token: admin.data.token, body: { status: 'reviewing' } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.ok(result.data.complaint.firstResponseAt);
  result = await req('/api/admin/dashboard', { token: admin.data.token });
  assert.equal(typeof result.data.stats.overdueComplaints, 'number');
  assert.ok(result.data.complaints.some((c) => c.id === complaintId && c.slaDueAt));

  result = await req('/api/me/documents', { method: 'POST', token: captain.token, body: {
    documentType: 'national_id', dataUrl: pngDataUrl, fileName: 'id.png',
  } });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  const documentId = result.data.document.id;
  assert.equal(result.data.document.dataUrl, undefined, 'owner list never echoes image data');
  result = await req(`/api/admin/documents/${documentId}`, { token: customer.token });
  assert.equal(result.status, 403);
  result = await req(`/api/admin/documents/${documentId}`, { token: admin.data.token });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.equal(result.data.document.dataUrl, pngDataUrl);
  result = await req(`/api/admin/documents/${documentId}/review`, { method: 'POST', token: admin.data.token, body: { status: 'rejected' } });
  assert.equal(result.status, 422, 'rejection requires a reason');
  result = await req(`/api/admin/documents/${documentId}/review`, { method: 'POST', token: admin.data.token, body: { status: 'rejected', note: 'الصورة غير واضحة' } });
  assert.equal(result.data.document.status, 'rejected');
  result = await req('/api/me/documents', { token: captain.token });
  assert.equal(result.data.documents[0].reviewNote, 'الصورة غير واضحة');
  result = await req('/api/me/export', { token: captain.token });
  assert.equal(result.data.captainDocuments.length, 1);
  assert.equal(JSON.stringify(result.data).includes(pngDataUrl), false, 'export excludes document images');
  result = await req(`/api/me/documents/${documentId}`, { method: 'DELETE', token: captain.token });
  assert.equal(result.status, 200);

  result = await req('/api/me/export', { token: customer.token });
  assert.equal(result.status, 200);
  assert.match(result.headers.get('content-disposition'), /ingobia-my-data\.json/);
  assert.equal(result.data.savedAddresses[0].address, 'شارع الاختبار، الزقازيق');
  assert.equal(result.data.complaints.length, 1);
  assert.ok(result.data.consentRecords.length >= 2);

  result = await req(`/api/orders/${orderId}/cancel`, { method: 'POST', token: customer.token, body: { reason: 'اختبار حذف' } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  result = await req('/api/me/delete-account', { method: 'POST', token: customer.token, body: { confirmation: 'احذف' } });
  assert.equal(result.status, 422);
  result = await req('/api/me/delete-account', { method: 'POST', token: customer.token, body: { confirmation: 'حذف حسابي' } });
  assert.equal(result.status, 409, 'open complaint blocks deletion');
  assert.equal(result.data.code, 'open_complaint');
  result = await req(`/api/admin/complaints/${complaintId}/status`, { method: 'POST', token: admin.data.token, body: { status: 'rejected', note: 'انتهت المراجعة' } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  result = await req('/api/me/delete-account', { method: 'POST', token: customer.token, body: { confirmation: 'حذف حسابي' } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  result = await req('/api/me', { token: customer.token });
  assert.equal(result.status, 401);
  const sqlite = new DatabaseSync(dbPath, { readOnly: true });
  assert.equal(sqlite.prepare('SELECT COUNT(*) c FROM saved_addresses WHERE owner_id=?').get(customer.user.id).c, 0);
  const deleted = sqlite.prepare('SELECT name,email,gender,status,deleted_at FROM users WHERE id=?').get(customer.user.id);
  assert.deepEqual({ ...deleted, deleted_at: Boolean(deleted.deleted_at) }, {
    name: 'حساب محذوف', email: null, gender: null, status: 'deleted', deleted_at: true,
  });
  sqlite.close();
});

test('Worker launch-readiness parity with fake D1', async () => {
  const schema = fs.readFileSync(path.join(root, 'worker', 'schema.sql'), 'utf8');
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
  const env = { DB: db, ADMIN_EMAIL: 'admin@launch.test', ADMIN_PASSWORD: 'admin-password-123', CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1' };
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
  const admin = await wreq('/api/auth/login', { method: 'POST', body: { identifier: 'admin@launch.test', password: 'admin-password-123' } });
  assert.equal(admin.status, 200, JSON.stringify(admin.data));
  const customer = await wreq('/api/auth/register', { method: 'POST', body: {
    role: 'customer', name: 'عميل Worker', phone: '01211111111', password: 'password123', gender: 'female',
  } });
  assert.equal(customer.status, 201, JSON.stringify(customer.data));
  const captain = await wreq('/api/auth/register', { method: 'POST', body: {
    role: 'captain', name: 'كابتن Worker', phone: '01222222222', password: 'password123', gender: 'male', vehicleType: 'taxi', vehiclePlate: 'س ص ع 123',
  } });
  assert.equal(captain.status, 201, JSON.stringify(captain.data));

  let result = await wreq('/api/me/addresses', { method: 'POST', token: customer.data.token, body: {
    label: 'البيت', kind: 'home', address: 'عنوان Worker', notes: '', isDefault: true,
  } });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  result = await wreq('/api/orders', { method: 'POST', token: customer.data.token, body: {
    type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب', details: 'حاجة', purchaseEstimate: 50, proposedFare: 40,
  } });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  const orderId = result.data.order.id;
  result = await wreq(`/api/orders/${orderId}/complaint`, { method: 'POST', token: customer.data.token, body: { category: 'other', details: 'مشكلة تحتاج مراجعة' } });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  const complaintId = result.data.complaintId;
  result = await wreq('/api/me/complaints', { token: customer.data.token });
  assert.equal(result.data.complaints[0].slaState, 'on_time');
  assert.ok(result.data.complaints[0].slaDueAt);

  result = await wreq('/api/me/documents', { method: 'POST', token: captain.data.token, body: {
    documentType: 'driving_license', dataUrl: pngDataUrl, fileName: 'license.png',
  } });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  const documentId = result.data.document.id;
  result = await wreq(`/api/admin/documents/${documentId}`, { token: admin.data.token });
  assert.equal(result.data.document.dataUrl, pngDataUrl);
  result = await wreq(`/api/admin/documents/${documentId}/review`, { method: 'POST', token: admin.data.token, body: { status: 'approved', note: 'واضحة' } });
  assert.equal(result.data.document.status, 'approved');
  result = await wreq('/api/me/export', { token: customer.data.token });
  assert.equal(result.data.savedAddresses[0].address, 'عنوان Worker');
  assert.equal(result.data.complaints.length, 1);

  result = await wreq(`/api/orders/${orderId}/cancel`, { method: 'POST', token: customer.data.token, body: { reason: 'اختبار' } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  result = await wreq('/api/me/delete-account', { method: 'POST', token: customer.data.token, body: { confirmation: 'حذف حسابي' } });
  assert.equal(result.status, 409, 'Worker open complaint blocks deletion');
  assert.equal(result.data.code, 'open_complaint');
  result = await wreq(`/api/admin/complaints/${complaintId}/status`, { method: 'POST', token: admin.data.token, body: { status: 'rejected', note: 'انتهت المراجعة' } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  result = await wreq('/api/me/delete-account', { method: 'POST', token: customer.data.token, body: { confirmation: 'حذف حسابي' } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.equal(sqlite.prepare('SELECT COUNT(*) c FROM saved_addresses WHERE owner_id=?').get(customer.data.user.id).c, 0);
  assert.equal(sqlite.prepare('SELECT status FROM users WHERE id=?').get(customer.data.user.id).status, 'deleted');
  sqlite.close();
});

test('launch-readiness UI and Postgres schema parity are wired without fake claims', () => {
  const app = fs.readFileSync(path.join(root, 'public', 'app.js'), 'utf8');
  const pg = fs.readFileSync(path.join(root, 'db', 'schema.sql'), 'utf8');
  const workerSchema = fs.readFileSync(path.join(root, 'worker', 'schema.sql'), 'utf8');
  const migration = fs.readFileSync(path.join(root, 'worker', 'migrations', '0008_launch_readiness.sql'), 'utf8');
  for (const copy of [
    'في تحديث للبنود محتاج موافقتك', 'راجعت وموافق', '/api/me/consent',
    'شكاواي', 'مهلة الرد', '/api/me/complaints',
    'تنزيل بياناتي', '/api/me/export', 'حذف حسابي نهائيًا', '/api/me/delete-account',
    'مستندات تحقق الكباتن', 'عرض الصورة', '/api/admin/documents/', 'حذف الصورة',
    'شكاوى عدّت المهلة', 'صور مستندات الكابتن نفسها لا تدخل في ملف التنزيل',
  ]) assert.ok(app.includes(copy), `missing UI copy ${copy}`);
  for (const schema of [pg, workerSchema, migration]) {
    for (const table of ['consent_records', 'captain_documents']) assert.ok(schema.includes(table), `missing ${table}`);
    assert.ok(schema.includes('sla_due_at'));
    assert.ok(schema.includes('first_response_at'));
  }
  assert.doesNotMatch(app, /شركة انجوبيا المسجلة|رقم السجل التجاري|دعم على مدار الساعة|حذف فوري لكل السجلات/);
});
