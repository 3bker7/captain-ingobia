'use strict';
// Owner defect P1-2 regression: the hiring queue must not be assembled
// from the newest-30 generic users/documents pages. A pending applicant
// older than 30 newer accounts (and whose documents are older than 30
// newer documents) used to vanish from captainApplications entirely, or
// appear with every document falsely "missing".
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');

const root = path.join(__dirname, '..');
let seq = 99000000;
const phone = () => `010${String(seq++).padStart(8, '0')}`;
const REQUIRED = ['national_id_front', 'national_id_back', 'selfie_front',
  'selfie_left', 'selfie_right', 'driving_license', 'vehicle_license', 'vehicle_photo'];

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
  const env = { DB: db, ADMIN_EMAIL: 'admin@queue.test', ADMIN_PASSWORD: 'admin-password-123', CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1' };
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method,
      headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }), env);
    return { status: response.status, data: await response.json() };
  };
  const admin = (await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@queue.test', password: 'admin-password-123' } })).data;
  return { req, admin, sqlite };
}

async function exercise({ req, admin, sqlite }, label) {
  const register = async (role, extra = {}) => {
    const result = await req('/api/auth/register', { method: 'POST', body: {
      role, name: role, phone: phone(), password: 'password123', gender: 'male', ...extra,
    } });
    assert.equal(result.status, 201, `${label}: ${JSON.stringify(result.data)}`);
    return result.data;
  };
  const applicant = await register('captain', { vehicleType: 'taxi', vehiclePlate: 'ق 7' });
  const old = '2026-01-01T00:00:00.000Z';
  sqlite.prepare('UPDATE users SET created_at=? WHERE id=?').run(old, applicant.user.id);
  const insertDoc = sqlite.prepare(`INSERT INTO captain_documents
    (id,captain_id,document_type,file_name,mime_type,size_bytes,sha256,data_url,status,created_at,updated_at)
    VALUES(?,?,?,'x.png','image/png',10,?,'data:image/png;base64,AA==',?,?,?)`);
  REQUIRED.forEach((type, i) => insertDoc.run(
    `queue-doc-${label}-${i}`, applicant.user.id, type, `sha-queue-${label}-${i}`, 'approved', old, old));
  // 35 newer accounts and 35 newer documents push the applicant and all
  // of their documents out of both generic newest-30 pages.
  const insertUser = sqlite.prepare(`INSERT INTO users
    (id,role,name,phone,password_hash,status,verification_status,gender,created_at)
    VALUES(?,'customer','newer',?,'x','active','not_required','male',?)`);
  for (let i = 0; i < 35; i += 1) {
    const stamp = new Date(Date.now() + i * 1000).toISOString();
    insertUser.run(`queue-newer-${label}-${i}`, phone(), stamp);
    insertDoc.run(`queue-newer-doc-${label}-${i}`, applicant.user.id,
      'profile_photo', `sha-newer-${label}-${i}`, 'superseded', stamp, stamp);
  }

  const result = await req('/api/admin/dashboard?section=captain-applications&limit=30',
    { token: admin.token });
  assert.equal(result.status, 200, `${label}: ${JSON.stringify(result.data)}`);
  const found = (result.data.captainApplications || [])
    .find((entry) => entry.id === applicant.user.id);
  assert.ok(found, `${label}: old pending applicant is in the hiring queue`);
  assert.equal(found.documentsComplete, true, `${label}: server document state complete`);
  assert.deepEqual(found.missingDocuments, [], label);
  const approvedTypes = found.documents
    .filter((doc) => doc.status === 'approved').map((doc) => doc.documentType).sort();
  assert.deepEqual(approvedTypes, [...REQUIRED].sort(),
    `${label}: all 8 required documents travel with the applicant, not a generic page`);
  assert.equal(JSON.stringify(result.data).includes('data:image'), false,
    `${label}: queue carries metadata only, never image data`);

  // Ahmed 2027-01-02: support is on the document team and sees the queue
  // (metadata only, no image data) to upload/activate on the captain's behalf.
  const staff = await register('customer');
  const mode = await req(`/api/admin/power/users/${staff.user.id}/action`, {
    method: 'POST', token: admin.token,
    body: { action: 'mode', roles: ['customer', 'support'], activeRole: 'support',
      reason: 'دعم', expiresAt: new Date(Date.now() + 30 * 86400000).toISOString() },
  });
  assert.equal(mode.status, 200, `${label}: ${JSON.stringify(mode.data)}`);
  const login = await req('/api/auth/login', {
    method: 'POST', body: { identifier: staff.user.phone, password: 'password123' },
  });
  assert.equal(login.data.user.role, 'support', label);
  const supportQueue = await req('/api/admin/dashboard?section=captain-applications',
    { token: login.data.token });
  assert.equal(supportQueue.status, 200, `${label}: support opens the hiring queue`);
  assert.equal(JSON.stringify(supportQueue.data).includes('data:image'), false,
    `${label}: support queue metadata only`);
}

test('Node hiring queue finds an applicant older than the generic pages', async (t) => {
  await exercise(await setupNode(t), 'Node');
});

test('Worker hiring queue parity', async () => {
  const setup = await setupWorker();
  await exercise(setup, 'Worker');
  setup.sqlite.close();
});

test('hiring screen loads the dedicated queue, not generic pages', () => {
  const app = fs.readFileSync(path.join(root, 'public', 'app.js'), 'utf8');
  assert.match(app, /section=captain-applications/);
  assert.doesNotMatch(app, /loadAdminListSections\(\['users', 'documents'\]/);
});

test('UI section name exists in Node and Worker allowlists', () => {
  const fs = require('node:fs');
  const app = fs.readFileSync('public/app.js', 'utf8');
  const section = app.match(/section=([a-z-]+)&limit=30/)[1];
  assert.equal(section, 'captain-applications');
  for (const file of ['src/server.js', 'worker/src/index.js']) {
    const src = fs.readFileSync(file, 'utf8');
    assert.match(src, new RegExp(`ADMIN_DASHBOARD_SECTIONS = \\[[^\\]]*'${section}'`));
  }
  assert.doesNotMatch(app, /راجع بيانات كل متقدم وصوره/);
});
