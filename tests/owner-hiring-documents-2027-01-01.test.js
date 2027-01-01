'use strict';
// Owner defect 2027-01-01 20:17: hiring queue showed no accept/appoint
// option, and captain document submission showed no upload slots for ID
// front/back, profile photo, and selfies front/right/left. Root causes:
// uploads were gated off in production (slots replaced by an ID-number
// field) and the accept button only rendered after every document was
// already approved, under the unclear label «اعتمد الكابتن».
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const { pngDataUrl } = require('./helpers/captain-documents');

const root = path.join(__dirname, '..');
let seq = 77000000;
const phone = () => `010${String(seq++).padStart(8, '0')}`;
const SIX = ['national_id_front', 'national_id_back', 'profile_photo',
  'selfie_front', 'selfie_right', 'selfie_left'];
const REQUIRED = ['national_id_front', 'national_id_back', 'selfie_front',
  'selfie_left', 'selfie_right', 'driving_license', 'vehicle_license', 'vehicle_photo'];

test('hiring card always shows قبول وتعيين and submission always shows the six slots', () => {
  const app = fs.readFileSync(path.join(root, 'public', 'app.js'), 'utf8');
  // Accept/appoint is rendered in the applicant card itself; incomplete
  // documents disable it with the reason instead of hiding it entirely.
  assert.match(app, /data-action="admin-verify"[^>]*>قبول وتعيين<\/button>/);
  assert.match(app, /documentsComplete \? '' : 'disabled/);
  assert.match(app, /قبول وتعيين \$\{captainName\} ككابتن؟/);
  assert.doesNotMatch(app, /اعتمد الكابتن/);
  // The six owner-named slots exist with clear Arabic labels + preview.
  for (const label of ['بطاقة أمام', 'بطاقة خلف', 'صورة شخصية (اختياري)',
    'سيلفي أمام', 'سيلفي يمين', 'سيلفي شمال']) {
    assert.ok(app.includes(label), `slot label ${label}`);
  }
  for (const type of SIX) assert.ok(app.includes(`'${type}'`), `slot type ${type}`);
  assert.match(app, /data-document-preview=/);
  assert.match(app, /لسه ناقص:/);
  // Slots are no longer replaced by an ID-number-only field when the
  // uploads flag is off, and production enables the private upload path.
  assert.doesNotMatch(app, /اكتب رقم البطاقة دلوقتي/);
  const wrangler = fs.readFileSync(path.join(root, 'worker', 'wrangler.toml'), 'utf8');
  assert.match(wrangler, /CAPTAIN_DOCUMENT_UPLOADS_ENABLED = "1"/);
});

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
  return { req, admin };
}

async function setupWorker() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker', 'schema.sql'), 'utf8'));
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
  const env = { DB: db, ADMIN_EMAIL: 'admin@hiring.test', ADMIN_PASSWORD: 'admin-password-123', CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1' };
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method,
      headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }), env);
    return { status: response.status, data: await response.json() };
  };
  const admin = (await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@hiring.test', password: 'admin-password-123' } })).data;
  return { req, admin, sqlite };
}

async function exercise({ req, admin }, label) {
  const register = async (role, extra = {}) => {
    const result = await req('/api/auth/register', { method: 'POST', body: {
      role, name: role, phone: phone(), password: 'password123', gender: 'male', ...extra,
    } });
    assert.equal(result.status, 201, `${label}: ${JSON.stringify(result.data)}`);
    return result.data;
  };
  const captain = await register('captain', { vehicleType: 'taxi', vehiclePlate: 'ق 9' });
  const customer = await register('customer');

  // Accept/appoint before documents: refused, nothing appointed.
  let result = await req(`/api/admin/users/${captain.user.id}/verify`,
    { method: 'POST', token: admin.token, body: {} });
  assert.equal(result.status, 409, `${label}: appoint blocked until documents approved`);
  assert.equal(result.data.code, 'captain_documents_incomplete', label);

  // Upload the six owner-named slots plus licences/vehicle photo.
  const uploaded = {};
  for (const documentType of [...REQUIRED, 'profile_photo']) {
    const variant = crypto.createHash('sha256')
      .update(`${label}:${captain.token}:${documentType}`).digest().readUInt32BE(0);
    result = await req('/api/me/documents', { method: 'POST', token: captain.token, body: {
      documentType, dataUrl: pngDataUrl(640, 400, variant), fileName: `${documentType}.png`,
    } });
    assert.equal(result.status, 201, `${label} upload ${documentType}: ${JSON.stringify(result.data)}`);
    uploaded[documentType] = result.data.document;
  }
  result = await req('/api/me/documents', { token: captain.token });
  assert.equal(result.data.uploadsEnabled, true, label);
  for (const type of SIX) {
    assert.ok(result.data.documents.some((d) => d.documentType === type),
      `${label}: ${type} linked to the captain application`);
  }

  // Hiring queue shows the documents as metadata only, never image data.
  result = await req('/api/admin/dashboard?section=captain-applications&limit=30',
    { token: admin.token });
  assert.equal(result.status, 200, label);
  const found = (result.data.captainApplications || []).find((e) => e.id === captain.user.id);
  assert.ok(found, `${label}: applicant in hiring queue`);
  for (const type of SIX) {
    assert.ok(found.documents.some((d) => d.documentType === type),
      `${label}: admin sees ${type} in the application`);
  }
  assert.equal(JSON.stringify(result.data).includes('data:image'), false, label);

  // Unauthorized: a customer can neither view a document nor appoint.
  result = await req(`/api/admin/documents/${uploaded.national_id_front.id}`,
    { token: customer.token });
  assert.equal(result.status, 403, `${label}: customer cannot view ID image`);
  result = await req(`/api/admin/users/${captain.user.id}/verify`,
    { method: 'POST', token: customer.token, body: {} });
  assert.equal(result.status, 403, `${label}: customer cannot appoint`);

  // Admin views one image through the gated route, approves all
  // required documents, then قبول وتعيين actually appoints.
  result = await req(`/api/admin/documents/${uploaded.national_id_front.id}`,
    { token: admin.token });
  assert.equal(result.status, 200, `${label}: admin views ID front`);
  for (const type of REQUIRED) {
    result = await req(`/api/admin/documents/${uploaded[type].id}/review`,
      { method: 'POST', token: admin.token, body: { status: 'approved', note: 'واضحة' } });
    assert.equal(result.status, 200, `${label} approve ${type}`);
  }
  result = await req(`/api/admin/users/${captain.user.id}/verify`,
    { method: 'POST', token: admin.token, body: {} });
  assert.equal(result.status, 200, `${label}: appoint succeeds ${JSON.stringify(result.data)}`);
  assert.equal(result.data.user.verificationStatus, 'verified', label);
}

test('Node: six slots upload, queue shows them, appoint executes', async (t) => {
  await exercise(await setupNode(t), 'Node');
});

test('Worker: six slots upload, queue shows them, appoint executes', async () => {
  const setup = await setupWorker();
  await exercise(setup, 'Worker');
  setup.sqlite.close();
});
