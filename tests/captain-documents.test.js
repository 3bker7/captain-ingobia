'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const { pngDataUrl, approveCaptainDocuments } = require('./helpers/captain-documents');

const root = path.join(__dirname, '..');
let seq = 88000000;
const phone = () => `010${String(seq++).padStart(8, '0')}`;

async function setupNode(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-documents-'));
  const dbPath = path.join(dir, 'test.sqlite');
  const server = createApp({ dbPath, allowDevAdminBootstrap: true, captainDocumentUploadsEnabled: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await new Promise((resolve) => server.close(resolve)); fs.rmSync(dir, { recursive: true, force: true }); });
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
  const register = async (role, extra = {}) => {
    const result = await req('/api/auth/register', { method: 'POST', body: {
      role, name: role, phone: phone(), password: 'password123', gender: 'male', ...extra,
    } });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    return result.data;
  };
  return { req, admin, register, dbPath };
}

function fakeD1() {
  const schema = fs.readFileSync(path.join(root, 'worker', 'schema.sql'), 'utf8');
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(schema);
  const prepare = (sql) => {
    let params = [];
    const statement = {
      bind(...values) { params = values.map((value) => value === undefined ? null : value); return statement; },
      async first() { return sqlite.prepare(sql).get(...params) || null; },
      async all() { return { results: sqlite.prepare(sql).all(...params) }; },
      async run() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
      _runSync() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
    };
    return statement;
  };
  return {
    sqlite,
    prepare,
    async batch(statements) {
      sqlite.exec('BEGIN IMMEDIATE');
      try { const out = statements.map((statement) => statement._runSync()); sqlite.exec('COMMIT'); return out; }
      catch (error) { sqlite.exec('ROLLBACK'); throw error; }
    },
  };
}

async function setupWorker() {
  const worker = await import('../worker/src/index.js');
  const db = fakeD1();
  const env = {
    DB: db, ADMIN_EMAIL: 'admin@documents.test', ADMIN_PASSWORD: 'admin-password-123',
    CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1',
  };
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method,
      headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }), env);
    return { status: response.status, data: await response.json() };
  };
  const admin = (await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@documents.test', password: 'admin-password-123' } })).data;
  const register = async (role, extra = {}) => {
    const result = await req('/api/auth/register', { method: 'POST', body: {
      role, name: role, phone: phone(), password: 'password123', gender: 'male', ...extra,
    } });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    return result.data;
  };
  return { req, admin, register, db };
}

async function exerciseDocuments({ req, admin, register }, label) {
  const captain = await register('captain', { vehicleType: 'motorcycle', vehiclePlate: 'م 1' });

  let result = await req(`/api/admin/users/${captain.user.id}/verify`, { method: 'POST', token: admin.token, body: {} });
  assert.equal(result.status, 409, `${label}: verify without documents blocked`);
  assert.equal(result.data.code, 'captain_documents_incomplete');
  assert.deepEqual(result.data.missingDocuments, ['national_id','driving_license','vehicle_license','vehicle_photo']);

  result = await req('/api/me/documents', { method: 'POST', token: captain.token, body: {
    documentType: 'national_id', dataUrl: pngDataUrl(100, 100), fileName: 'small.png',
  } });
  assert.equal(result.status, 422, `${label}: small image rejected`);
  assert.equal(result.data.code, 'invalid_document_image');

  const documents = await approveCaptainDocuments(req, captain.token, admin.token);
  assert.equal(documents[0].imageWidth, 640);
  assert.equal(documents[0].imageHeight, 400);
  result = await req('/api/me/documents', { token: captain.token });
  assert.equal(result.data.documentsComplete, true);
  assert.deepEqual(result.data.missingDocuments, []);

  // A decided document cannot be flipped by a second review.
  result = await req(`/api/admin/documents/${documents[0].id}/review`, {
    method: 'POST', token: admin.token, body: { status: 'rejected', note: 'تغيير متأخر' },
  });
  assert.equal(result.status, 409);
  assert.equal(result.data.code, 'document_not_pending');

  result = await req(`/api/admin/users/${captain.user.id}/verify`, { method: 'POST', token: admin.token, body: {} });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.equal(result.data.user.verificationStatus, 'verified');

  // Replacement supersedes the approved copy and immediately un-verifies.
  result = await req('/api/me/documents', { method: 'POST', token: captain.token, body: {
    documentType: 'national_id', dataUrl: pngDataUrl(800, 500), fileName: 'new-id.png',
  } });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  const replacement = result.data.document;
  assert.deepEqual(result.data.missingDocuments, ['national_id']);
  result = await req('/api/me', { token: captain.token });
  assert.equal(result.data.user.verificationStatus, 'pending', `${label}: replacement requires re-review`);
  result = await req('/api/me/documents', { token: captain.token });
  assert.equal(result.data.documents.find((doc) => doc.id === documents[0].id).status, 'superseded');
  assert.equal(result.data.documents.find((doc) => doc.id === replacement.id).status, 'pending');

  result = await req(`/api/admin/users/${captain.user.id}/verify`, { method: 'POST', token: admin.token, body: {} });
  assert.equal(result.status, 409, `${label}: pending replacement cannot verify account`);

  const expiresAt = new Date(Date.now() + 60_000).toISOString();
  result = await req(`/api/admin/documents/${replacement.id}/review`, {
    method: 'POST', token: admin.token, body: { status: 'approved', note: 'حديثة', expiresAt },
  });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.equal(result.data.document.expiresAt, expiresAt);
  result = await req(`/api/admin/users/${captain.user.id}/verify`, { method: 'POST', token: admin.token, body: {} });
  assert.equal(result.status, 200, JSON.stringify(result.data));

  return { captain, documents, replacement };
}

test('Node captain documents gate verification, replacement, expiry state and audit', async (t) => {
  const setup = await setupNode(t);
  const { captain, replacement } = await exerciseDocuments(setup, 'Node');
  const sqlite = new DatabaseSync(setup.dbPath);
  sqlite.prepare("UPDATE captain_documents SET expires_at=? WHERE id=?")
    .run(new Date(Date.now() - 1000).toISOString(), replacement.id);
  sqlite.close();

  let result = await setup.req('/api/me/documents', { token: captain.token });
  assert.equal(result.data.documents.find((doc) => doc.id === replacement.id).status, 'expired');
  assert.deepEqual(result.data.missingDocuments, ['national_id']);
  result = await setup.req('/api/me', { token: captain.token });
  assert.equal(result.data.user.verificationStatus, 'pending', 'expired required document un-verifies account');

  const auditDb = new DatabaseSync(setup.dbPath, { readOnly: true });
  const actions = auditDb.prepare("SELECT action FROM audit_log WHERE entity='captain_document' ORDER BY created_at,rowid").all().map((row) => row.action);
  auditDb.close();
  assert.ok(actions.includes('uploaded'));
  assert.ok(actions.includes('review:approved'));
  assert.ok(actions.includes('expired'));
});

test('Worker captain documents parity, self-review block, quota and rate limit', async () => {
  const setup = await setupWorker();
  const { captain } = await exerciseDocuments(setup, 'Worker');

  // Grant the captain admin too: even then they cannot view/review/verify self.
  let result = await setup.req(`/api/admin/users/${captain.user.id}/multi-role`, {
    method: 'POST', token: setup.admin.token,
    body: { roles: ['customer','captain','admin'], expiresAt: new Date(Date.now() + 30 * 86400000).toISOString() },
  });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  result = await setup.req('/api/me/active-role', { method: 'POST', token: captain.token, body: { role: 'captain' } });
  assert.equal(result.status, 200, JSON.stringify(result.data)); captain.token = result.data.token;
  result = await setup.req('/api/me/documents', { method: 'POST', token: captain.token, body: {
    documentType: 'vehicle_photo', dataUrl: pngDataUrl(), fileName: 'self.png',
  } });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  const selfDocument = result.data.document;
  result = await setup.req('/api/me/active-role', { method: 'POST', token: captain.token, body: { role: 'admin' } });
  assert.equal(result.status, 200, JSON.stringify(result.data)); captain.token = result.data.token;
  for (const [pathname, options] of [
    [`/api/admin/documents/${selfDocument.id}`, {}],
    [`/api/admin/documents/${selfDocument.id}/review`, { method: 'POST', body: { status: 'approved' } }],
    [`/api/admin/users/${captain.user.id}/verify`, { method: 'POST', body: {} }],
  ]) {
    result = await setup.req(pathname, { token: captain.token, ...options });
    assert.equal(result.status, 403, pathname);
    assert.equal(result.data.code, 'self_review_forbidden');
  }
  const auditActions = setup.db.sqlite.prepare(
    "SELECT action FROM audit_log WHERE entity='captain_document' AND entity_id=?",
  ).all(selfDocument.id).map((row) => row.action);
  assert.deepEqual(auditActions, ['uploaded'], 'blocked self view/decision writes no view or review audit');

  const quotaCaptain = await setup.register('captain', { vehicleType: 'taxi', vehiclePlate: 'ق 1' });
  const now = new Date().toISOString();
  const insert = setup.db.sqlite.prepare(`INSERT INTO captain_documents
    (id,captain_id,document_type,file_name,mime_type,size_bytes,sha256,data_url,status,created_at,updated_at)
    VALUES(?,?, 'national_id','x.png','image/png',10,'abc','data:image/png;base64,AA==','superseded',?,?)`);
  for (let i = 0; i < 24; i += 1) insert.run(`quota-${i}`, quotaCaptain.user.id, now, now);
  result = await setup.req('/api/me/documents', { method: 'POST', token: quotaCaptain.token, body: {
    documentType: 'national_id', dataUrl: pngDataUrl(), fileName: 'quota.png',
  } });
  assert.equal(result.status, 413);
  assert.equal(result.data.code, 'captain_document_quota_exceeded');

  const rateCaptain = await setup.register('captain', { vehicleType: 'taxi', vehiclePlate: 'ق 2' });
  for (let i = 0; i < 12; i += 1) {
    result = await setup.req('/api/me/documents', { method: 'POST', token: rateCaptain.token, body: {
      documentType: 'national_id', dataUrl: pngDataUrl(), fileName: `rate-${i}.png`,
    } });
    assert.equal(result.status, 201, JSON.stringify(result.data));
  }
  result = await setup.req('/api/me/documents', { method: 'POST', token: rateCaptain.token, body: {
    documentType: 'national_id', dataUrl: pngDataUrl(), fileName: 'rate-over.png',
  } });
  assert.equal(result.status, 429);
  assert.equal(result.data.code, 'rate_limited');
  setup.db.sqlite.close();
});

test('captain document schema and migration expose lifecycle states', () => {
  for (const relative of ['worker/schema.sql', 'db/schema.sql', 'worker/migrations/0015_captain_documents.sql']) {
    const text = fs.readFileSync(path.join(root, relative), 'utf8');
    for (const expected of ['superseded', 'expired', 'expires_at', 'image_width', 'image_height']) {
      assert.ok(text.includes(expected), `${relative} missing ${expected}`);
    }
  }
});
