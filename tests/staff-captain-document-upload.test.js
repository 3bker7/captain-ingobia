'use strict';
// Ahmed 2027-01-02 11:14: developer/admin/support upload a captain's
// documents from their panel, however he sent them outside the system
// (any app/relative/in person; no channel integration), and activate him only after
// every required document is approved + قبول وتعيين.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const { pngDataUrl } = require('./helpers/captain-documents');

const root = path.join(__dirname, '..');
let seq = 77000000;
const phone = () => `010${String(seq++).padStart(8, '0')}`;
const inDays = (days) => new Date(Date.now() + days * 86400000).toISOString();
const REQUIRED = ['national_id_front','national_id_back','selfie_front','selfie_left','selfie_right','driving_license','vehicle_license','vehicle_photo'];

async function setupNode(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-staff-docs-'));
  const server = createApp({ dbPath: path.join(dir, 'test.sqlite'), allowDevAdminBootstrap: true,
    captainDocumentUploadsEnabled: true, env: { DELIVERY_CODE_SECRET: 'staff-docs-secret' } });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await new Promise((resolve) => server.close(resolve)); fs.rmSync(dir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await fetch(`${base}${pathname}`, { method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json() };
  };
  const admin = (await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } })).data;
  return { req, admin };
}

function fakeD1() {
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
  return { sqlite, prepare, async batch(statements) {
    sqlite.exec('BEGIN IMMEDIATE');
    try { const out = statements.map((s) => s._runSync()); sqlite.exec('COMMIT'); return out; }
    catch (error) { sqlite.exec('ROLLBACK'); throw error; }
  } };
}

async function setupWorker() {
  const worker = await import('../worker/src/index.js');
  const env = { DB: fakeD1(), ADMIN_EMAIL: 'admin@staff-docs.test', ADMIN_PASSWORD: 'admin-password-123',
    CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1', DELIVERY_CODE_SECRET: 'staff-docs-worker-secret' };
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, { method,
      headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
        ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined }), env);
    return { status: response.status, data: await response.json() };
  };
  const admin = (await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@staff-docs.test', password: 'admin-password-123' } })).data;
  return { req, admin };
}

async function exercise({ req, admin }, label) {
  const register = async (role, extra = {}) => {
    const result = await req('/api/auth/register', { method: 'POST', body: {
      role, name: role, phone: phone(), password: 'password123', gender: 'male', ...extra } });
    assert.equal(result.status, 201, `${label}: ${JSON.stringify(result.data)}`);
    return { ...result.data, phone: result.data.user.phone };
  };
  const makeStaff = async (role) => {
    const staff = await register('customer');
    const mode = await req(`/api/admin/power/users/${staff.user.id}/action`, { method: 'POST', token: admin.token,
      body: { action: 'mode', roles: ['customer', role], activeRole: role, reason: 'فريق', expiresAt: inDays(30) } });
    assert.equal(mode.status, 200, `${label} ${role}: ${JSON.stringify(mode.data)}`);
    const login = await req('/api/auth/login', { method: 'POST', body: { identifier: staff.phone, password: 'password123' } });
    assert.equal(login.data.user.role, role, label);
    return login.data;
  };
  const support = await makeStaff('support');
  const captain = await register('captain', { vehicleType: 'motorcycle', vehiclePlate: 'س 1' });
  const customer = await register('customer');
  const upload = (token, captainId, documentType, variant, extra = {}) =>
    req(`/api/admin/users/${captainId}/documents`, { method: 'POST', token, body: {
      documentType, dataUrl: pngDataUrl(640, 400, variant), fileName: `${documentType}.png`,
      ...extra } });

  // Unauthorized: customer and the captain himself cannot use the panel route.
  let result = await upload(customer.token, captain.user.id, 'national_id_front', 11);
  assert.equal(result.status, 403, `${label}: customer denied`);
  result = await upload(captain.token, captain.user.id, 'national_id_front', 12);
  assert.equal(result.status, 403, `${label}: captain panel route denied`);
  // Non-captain target rejected; no channel/source field is required.
  result = await upload(support.token, customer.user.id, 'national_id_front', 14);
  assert.equal(result.status, 422, `${label}: non-captain target`);
  // Support uploads every required slot; no self-submission or channel needed.
  const docs = [];
  for (const [index, type] of REQUIRED.entries()) {
    result = await upload(support.token, captain.user.id, type, 100 + index);
    assert.equal(result.status, 201, `${label} ${type}: ${JSON.stringify(result.data)}`);
    assert.equal(result.data.document.submissionSource, 'staff', label);
    assert.equal(result.data.document.uploadedBy, support.user.id, label);
    assert.equal(result.data.document.status, 'pending', label);
    docs.push(result.data.document);
  }
  // Duplicate same file does not duplicate.
  result = await upload(support.token, captain.user.id, 'national_id_front', 100);
  assert.equal(result.status, 409, `${label}: duplicate blocked`);
  // Optional profile photo with visibility choice.
  result = await upload(admin.token, captain.user.id, 'profile_photo', 200,
    { profilePhotoVisibility: 'public' });
  assert.equal(result.status, 201, `${label}: profile photo ${JSON.stringify(result.data)}`);
  assert.equal(result.data.document.submissionSource, 'staff', label);
  // Activation blocked before review approval.
  result = await req(`/api/admin/users/${captain.user.id}/verify`, { method: 'POST', token: support.token, body: {} });
  assert.equal(result.status, 409, `${label}: verify before approval blocked`);
  // Support reviews + approves each, then قبول وتعيين succeeds once.
  for (const doc of docs) {
    result = await req(`/api/admin/documents/${doc.id}/review`, { method: 'POST', token: support.token,
      body: { status: 'approved', note: 'واضحة' } });
    assert.equal(result.status, 200, `${label} review: ${JSON.stringify(result.data)}`);
  }
  result = await req(`/api/admin/users/${captain.user.id}/verify`, { method: 'POST', token: support.token, body: {} });
  assert.equal(result.status, 200, `${label}: appoint ${JSON.stringify(result.data)}`);
  assert.equal(result.data.user.verificationStatus, 'verified', label);
  result = await req(`/api/admin/users/${captain.user.id}/verify`, { method: 'POST', token: support.token, body: {} });
  assert.equal(result.status, 409, `${label}: no double appoint`);
  // Controlled delete by staff resets verification.
  result = await req(`/api/admin/users/${captain.user.id}/documents/${docs[0].id}`,
    { method: 'DELETE', token: support.token });
  assert.equal(result.status, 200, `${label}: staff delete ${JSON.stringify(result.data)}`);
  result = await req('/api/admin/dashboard?section=captain-applications&limit=30', { token: support.token });
  assert.equal(result.status, 200, `${label}: support sees hiring queue`);
  assert.ok(result.data.captainApplications.some((row) => row.id === captain.user.id),
    `${label}: captain back in queue after delete`);
}

test('staff upload captain documents on his behalf (Node)', async (t) => {
  await exercise(await setupNode(t), 'node');
});
test('staff upload captain documents on his behalf (Worker)', async () => {
  await exercise(await setupWorker(), 'worker');
});
test('staff upload UI in both frontends', () => {
  const current = fs.readFileSync(path.join(root, 'public', 'app.js'), 'utf8');
  const v2 = fs.readFileSync(path.join(root, 'public', 'v2', 'app.js'), 'utf8');
  const copy = fs.readFileSync(path.join(root, 'public', 'v2', 'copy.js'), 'utf8');
  for (const source of [current, v2]) {
    assert.match(source, /\/documents/);
    assert.match(source, /documents\.upload/);
  }
  assert.match(current, /ارفع مستنداته من عندك/);
  assert.match(current, /captain-applications-search/);
  assert.match(copy, /ارفع مستنداته من عندك/);
  assert.doesNotMatch(copy, /واتساب/);
  assert.doesNotMatch(current, /بعتلك صوره على واتساب|submissionSource: 'whatsapp'/);
});
