'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const { pngDataUrl } = require('./helpers/captain-documents');

const root = path.join(__dirname, '..');
let seq = 77000000;
const phone = () => `010${String(seq++).padStart(8, '0')}`;
const inDays = (days) => new Date(Date.now() + days * 86400000).toISOString();

async function setupNode(t) {
  const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true, captainDocumentUploadsEnabled: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await fetch(`${base}${pathname}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, data: await response.json() };
  };
  const admin = (await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } })).data;
  return { req, admin, sqlite: server.db };
}

async function setupWorker() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker', 'schema.sql'), 'utf8'));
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
  const env = { DB: db, ADMIN_EMAIL: 'admin@privacy.test', ADMIN_PASSWORD: 'admin-password-123', CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1' };
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method,
      headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }), env);
    return { status: response.status, data: await response.json() };
  };
  const admin = (await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@privacy.test', password: 'admin-password-123' } })).data;
  return { req, admin, sqlite };
}

async function exercise({ req, admin, sqlite }, label) {
  const register = async (role, extra = {}) => {
    const result = await req('/api/auth/register', { method: 'POST', body: {
      role, name: role, phone: phone(), password: 'password123', gender: 'male', ...extra,
    } });
    assert.equal(result.status, 201, `${label}: ${JSON.stringify(result.data)}`);
    return { ...result.data, phone: result.data.user.phone };
  };
  const captain = await register('captain', { vehicleType: 'taxi', vehiclePlate: 'ق 9' });
  const customer = await register('customer');
  const other = await register('customer');

  let result = await req('/api/me/documents', { method: 'POST', token: captain.token, body: {
    documentType: 'national_id', dataUrl: pngDataUrl(), fileName: 'id.png',
  } });
  assert.equal(result.status, 201, `${label}: ${JSON.stringify(result.data)}`);
  const doc = result.data.document;

  // Support never lists, views or reviews captain documents — even with
  // a directly inserted documents.view grant row.
  const makeSupport = async (withView) => {
    const staff = await register('customer');
    const mode = await req(`/api/admin/power/users/${staff.user.id}/action`, { method: 'POST', token: admin.token,
      body: { action: 'mode', roles: ['customer', 'support'], activeRole: 'support', reason: 'دعم', expiresAt: inDays(30) } });
    assert.equal(mode.status, 200, `${label}: ${JSON.stringify(mode.data)}`);
    if (withView) {
      const stamp = new Date().toISOString();
      sqlite.prepare(`INSERT INTO capability_grants(id,subject_type,subject_id,capability,granted_by,reason,expires_at,revoked_at,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?)`).run(`cap-view-${staff.user.id}`, 'user', staff.user.id, 'documents.view', admin.user.id, 'عرض فقط', inDays(30), null, stamp, stamp);
    }
    const login = await req('/api/auth/login', { method: 'POST', body: { identifier: staff.phone, password: 'password123' } });
    assert.equal(login.data.user.role, 'support', label);
    return login.data;
  };
  const viewer = await makeSupport(true);
  const blind = await makeSupport(false);

  assert.ok(!viewer.user.capabilities.includes('documents.view'), `${label}: support grant stripped`);
  assert.ok(!viewer.user.capabilities.includes('documents.review'), `${label}: support review stripped`);
  for (const staff of [viewer, blind]) {
    result = await req('/api/admin/dashboard?section=documents', { token: staff.token });
    assert.equal(result.status, 403, `${label}: support cannot list documents`);
    assert.equal(result.data.code, 'document_support_forbidden', label);
    assert.equal(JSON.stringify(result.data).includes('data:image'), false, `${label}: support response carries no image`);
    result = await req(`/api/admin/documents/${doc.id}`, { token: staff.token });
    assert.equal(result.status, 403, `${label}: support cannot view image`);
    assert.equal(result.data.code, 'document_support_forbidden', label);
    result = await req(`/api/admin/documents/${doc.id}/review`, { method: 'POST', token: staff.token, body: { status: 'approved' } });
    assert.equal(result.status, 403, `${label}: support cannot decide`);
    assert.equal(result.data.code, 'document_support_forbidden', label);
  }
  assert.equal(sqlite.prepare('SELECT status FROM captain_documents WHERE id=?').get(doc.id).status, 'pending', label);
  result = await req('/api/admin/dashboard', { token: viewer.token });
  assert.equal(result.data.captainDocuments, undefined, `${label}: legacy dashboard hides document metadata from support`);

  // View/review remain separate for admin: denying review leaves the
  // audited image view available but blocks the decision.
  const denyStamp = new Date().toISOString();
  sqlite.prepare(`INSERT INTO capability_grants(id,subject_type,subject_id,capability,effect,granted_by,reason,expires_at,revoked_at,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(`cap-deny-review-${admin.user.id}`, 'user', admin.user.id,
    'documents.review', 'deny', admin.user.id, 'عرض فقط', inDays(30), null, denyStamp, denyStamp);
  result = await req(`/api/admin/documents/${doc.id}`, { token: admin.token });
  assert.equal(result.status, 200, `${label}: admin view still works`);
  assert.ok(result.data.document.dataUrl.startsWith('data:image/png'), label);
  result = await req(`/api/admin/documents/${doc.id}/review`, { method: 'POST', token: admin.token, body: { status: 'approved' } });
  assert.equal(result.status, 403, `${label}: view alone cannot decide`);
  assert.equal(result.data.code, 'capability_required', label);
  sqlite.prepare('DELETE FROM capability_grants WHERE id=?').run(`cap-deny-review-${admin.user.id}`);

  // Replacement destroys the superseded image immediately.
  result = await req(`/api/admin/documents/${doc.id}/review`, { method: 'POST', token: admin.token,
    body: { status: 'approved', note: 'واضحة', expiresAt: inDays(30) } });
  assert.equal(result.status, 200, `${label}: ${JSON.stringify(result.data)}`);
  result = await req('/api/me/documents', { method: 'POST', token: captain.token, body: {
    documentType: 'national_id', dataUrl: pngDataUrl(800, 500), fileName: 'new-id.png',
  } });
  assert.equal(result.status, 201, `${label}: ${JSON.stringify(result.data)}`);
  const replacement = result.data.document;
  const oldRow = sqlite.prepare('SELECT * FROM captain_documents WHERE id=?').get(doc.id);
  assert.equal(oldRow.status, 'superseded', label);
  assert.equal(oldRow.data_url, '', `${label}: superseded image destroyed`);
  assert.equal(oldRow.file_name, null, label);
  assert.equal(oldRow.sha256, '', label);
  assert.equal(oldRow.size_bytes, 0, label);
  assert.ok(oldRow.image_destroyed_at, label);
  assert.equal(oldRow.image_destroyed_reason, 'superseded', label);
  const destruction = sqlite.prepare(
    "SELECT metadata FROM audit_log WHERE entity='captain_document' AND entity_id=? AND action='image_destroyed'").get(doc.id);
  assert.ok(destruction, `${label}: destruction record exists`);
  assert.equal(destruction.metadata.includes('data:image'), false, `${label}: destruction record has no image`);
  result = await req(`/api/admin/documents/${doc.id}`, { token: admin.token });
  assert.equal(result.data.document.dataUrl, null, `${label}: destroyed image not served`);
  assert.ok(result.data.document.imageDestroyedAt, label);

  // Expiry destroys the expired image too.
  result = await req(`/api/admin/documents/${replacement.id}/review`, { method: 'POST', token: admin.token,
    body: { status: 'approved', note: 'حديثة', expiresAt: new Date(Date.now() + 60000).toISOString() } });
  assert.equal(result.status, 200, label);
  sqlite.prepare('UPDATE captain_documents SET expires_at=? WHERE id=?')
    .run(new Date(Date.now() - 1000).toISOString(), replacement.id);
  result = await req('/api/me/documents', { token: captain.token });
  const expiredView = result.data.documents.find((d) => d.id === replacement.id);
  assert.equal(expiredView.status, 'expired', label);
  assert.ok(expiredView.imageDestroyedAt, label);
  assert.equal(expiredView.imageDestroyedReason, 'expired', label);
  assert.equal(sqlite.prepare('SELECT data_url FROM captain_documents WHERE id=?').get(replacement.id).data_url, '', label);

  // Account deletion redacts the customer's own order content and free
  // text, keeps the financial skeleton, and keeps another customer's
  // data on orders where the deleted user was only the captain.
  const now = new Date().toISOString();
  const insertOrder = sqlite.prepare(`INSERT INTO orders(id,customer_id,captain_id,type,place_name,pickup_address,dropoff_address,
    pickup_lat,pickup_lng,dropoff_lat,dropoff_lng,pickup_accuracy,dropoff_accuracy,details,quantity,notes,
    purchase_estimate,proposed_fare,final_fare,actual_purchase_amount,invoice_data,substitute_text,
    passenger_name,passenger_phone,passenger_relationship,recipient_name,recipient_phone,stops,
    platform_fee,standard_platform_fee,status,created_at,updated_at,completed_at)
    VALUES(?,?,?,'purchase','مكان سري','عنوان استلام سري','عنوان توصيل سري',30.1,31.2,30.3,31.4,5,6,
    'تفاصيل سرية','2 كيلو','ملاحظة سرية',100,50,50,95,'فاتورة سرية','بديل سري',
    'راكب سري','01099999999','son','مستلم سري','01088888888','["محطة سرية"]',10,10,'completed',?,?,?)`);
  insertOrder.run(`${label}-order-own`, customer.user.id, captain.user.id, now, now, now);
  insertOrder.run(`${label}-order-other`, other.user.id, customer.user.id, now, now, now);
  sqlite.prepare(`INSERT INTO complaints(id,order_id,reporter_id,against_id,category,details,status,created_at,updated_at)
    VALUES(?,?,?,?,?,'شكوى سرية','resolved',?,?)`)
    .run(`${label}-complaint`, `${label}-order-own`, customer.user.id, captain.user.id, 'other', now, now);
  sqlite.prepare(`INSERT INTO ratings(id,order_id,rater_id,ratee_id,stars,tags,comment,created_at)
    VALUES(?,?,?,?,5,'["سريع"]','تعليق سري',?)`)
    .run(`${label}-rating`, `${label}-order-own`, customer.user.id, captain.user.id, now);
  sqlite.prepare('INSERT INTO ledger VALUES(?,?,?,?,?,?,?,?)')
    .run(`${label}-ledger`, captain.user.id, `${label}-order-own`, 'captain_net_fare', 40, `${label}-ref`, '{}', now);

  result = await req('/api/me/delete-account', { method: 'POST', token: customer.token, body: { confirmation: 'حذف حسابي' } });
  assert.equal(result.status, 200, `${label}: ${JSON.stringify(result.data)}`);
  const own = sqlite.prepare('SELECT * FROM orders WHERE id=?').get(`${label}-order-own`);
  for (const field of ['place_name', 'pickup_address', 'dropoff_address', 'details']) {
    assert.equal(own[field], '[محذوف]', `${label}: ${field} redacted`);
  }
  for (const field of ['pickup_lat', 'pickup_lng', 'dropoff_lat', 'dropoff_lng', 'pickup_accuracy', 'dropoff_accuracy',
    'quantity', 'notes', 'substitute_text', 'stops', 'passenger_name', 'passenger_phone',
    'passenger_relationship', 'recipient_name', 'recipient_phone', 'invoice_data']) {
    assert.equal(own[field], null, `${label}: ${field} cleared`);
  }
  assert.equal(own.status, 'completed', label);
  assert.equal(own.final_fare, 50, `${label}: fare retained`);
  assert.equal(own.platform_fee, 10, `${label}: fee retained`);
  assert.equal(own.actual_purchase_amount, 95, `${label}: purchase amount retained`);
  const otherOrder = sqlite.prepare('SELECT * FROM orders WHERE id=?').get(`${label}-order-other`);
  // C-20: counterparty PII is redacted whichever side deletes; a deleting
  // captain must not leave the customer's address/GPS/details behind.
  assert.equal(otherOrder.pickup_address, '[محذوف]', `${label}: counterparty address redacted`);
  assert.equal(otherOrder.details, '[محذوف]', `${label}: counterparty details redacted`);
  assert.equal(otherOrder.pickup_lat, null, `${label}: counterparty GPS cleared`);
  assert.equal(otherOrder.passenger_phone, null, `${label}: counterparty passenger phone cleared`);
  assert.equal(otherOrder.recipient_phone, null, `${label}: counterparty recipient phone cleared`);
  assert.equal(otherOrder.invoice_data, null, `${label}: deleted captain invoice removed`);
  assert.equal(otherOrder.substitute_text, null, label);
  assert.equal(sqlite.prepare('SELECT details FROM complaints WHERE id=?').get(`${label}-complaint`).details, '[محذوف]', label);
  const rating = sqlite.prepare('SELECT stars,tags,comment FROM ratings WHERE id=?').get(`${label}-rating`);
  assert.equal(rating.stars, 5, label);
  assert.equal(rating.comment, null, label);
  assert.equal(rating.tags, null, label);
  assert.equal(sqlite.prepare('SELECT amount FROM ledger WHERE id=?').get(`${label}-ledger`).amount, 40, `${label}: ledger retained`);
  const deletionAudit = sqlite.prepare(
    "SELECT metadata FROM audit_log WHERE entity='user' AND entity_id=? AND action='account_deleted_anonymized'").get(customer.user.id);
  assert.equal(JSON.parse(deletionAudit.metadata).ordersRedacted, 2, label);
}

test('Node privacy: documents.view/review split, image destruction, deletion redaction', async (t) => {
  await exercise(await setupNode(t), 'node');
});

test('Worker privacy: documents.view/review split, image destruction, deletion redaction', async () => {
  const setup = await setupWorker();
  await exercise(setup, 'worker');
  setup.sqlite.close();
});

test('privacy policy names actual providers/categories and invents no retention durations', () => {
  const app = fs.readFileSync(path.join(root, 'public', 'app.js'), 'utf8');
  for (const expected of ['Cloudflare', 'Google', 'Firebase', 'OpenStreetMap/Nominatim',
    'محادثات خدمة العملاء', 'أجهزة الإشعارات', 'لا توجد مدة موحدة',
    'تُتلف الصورة القديمة', 'تُنقح عناوين طلباتك وإحداثياتها']) {
    assert.ok(app.includes(expected), `privacy missing ${expected}`);
  }
  const migration = fs.readFileSync(path.join(root, 'worker', 'migrations', '0028_document_image_destruction.sql'), 'utf8');
  assert.ok(migration.includes('image_destroyed_at'));
  assert.ok(migration.includes('image_destroyed_reason'));
});
