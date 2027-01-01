'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const domain = require('../src/domain');
const { pngDataUrl, approveCaptainDocuments } = require('./helpers/captain-documents');

const root = path.join(__dirname, '..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');
let seq = 99000000;
const phone = () => `010${String(seq++).padStart(8, '0')}`;

test('optional operation documents never block Node captain verification', async (t) => {
  assert.deepEqual(domain.CAPTAIN_OPTIONAL_DOCUMENT_TYPES,
    ['driver_operation_card', 'vehicle_operation_permit', 'profile_photo']);
  assert.deepEqual(domain.CAPTAIN_DOCUMENT_TYPES,
    ['national_id_front', 'national_id_back', 'selfie_front', 'selfie_left', 'selfie_right',
      'driving_license', 'vehicle_license', 'vehicle_photo']);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-optional-docs-'));
  const dbPath = path.join(dir, 'test.sqlite');
  const server = createApp({ dbPath, allowDevAdminBootstrap: true, captainDocumentUploadsEnabled: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await fetch(`${base}${pathname}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, data: await response.json() };
  };
  const admin = (await req('/api/auth/login', {
    method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' },
  })).data;
  const captain = (await req('/api/auth/register', { method: 'POST', body: {
    role: 'captain', name: 'captain', phone: phone(), password: 'password123',
    gender: 'male', vehicleType: 'taxi', vehiclePlate: 'س 1',
  } })).data;
  await approveCaptainDocuments(req, captain.token, admin.token);
  let result = await req(`/api/admin/users/${captain.user.id}/verify`, {
    method: 'POST', token: admin.token, body: {},
  });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.equal(result.data.user.verificationStatus, 'verified');

  // Upload both optional documents: still verified, still complete.
  const optionalIds = [];
  for (const documentType of domain.CAPTAIN_OPTIONAL_DOCUMENT_TYPES) {
    result = await req('/api/me/documents', { method: 'POST', token: captain.token, body: {
      documentType, dataUrl: pngDataUrl(640, 400, documentType.length * 7919), fileName: `${documentType}.png`,
    } });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    assert.equal(result.data.documentsComplete, true);
    assert.deepEqual(result.data.optionalDocuments, domain.CAPTAIN_OPTIONAL_DOCUMENT_TYPES);
    optionalIds.push(result.data.document.id);
  }
  result = await req('/api/me', { token: captain.token });
  assert.equal(result.data.user.verificationStatus, 'verified', 'optional upload must not un-verify');

  // Reject one optional document: still verified.
  result = await req(`/api/admin/documents/${optionalIds[0]}/review`, {
    method: 'POST', token: admin.token, body: { status: 'rejected', note: 'غير واضح' },
  });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  result = await req('/api/me', { token: captain.token });
  assert.equal(result.data.user.verificationStatus, 'verified', 'optional rejection must not un-verify');

  // Expire the other optional document: still verified and complete.
  const sqlite = new DatabaseSync(dbPath);
  sqlite.prepare("UPDATE captain_documents SET status='approved',expires_at=? WHERE id=?")
    .run(new Date(Date.now() - 1000).toISOString(), optionalIds[1]);
  sqlite.close();
  result = await req('/api/me/documents', { token: captain.token });
  assert.equal(result.data.documents.find((doc) => doc.id === optionalIds[1]).status, 'expired');
  assert.equal(result.data.documentsComplete, true);
  assert.deepEqual(result.data.missingDocuments, []);
  result = await req('/api/me', { token: captain.token });
  assert.equal(result.data.user.verificationStatus, 'verified', 'optional expiry must not un-verify');

  // Delete an optional document: still verified.
  result = await req(`/api/me/documents/${optionalIds[0]}`, { method: 'DELETE', token: captain.token });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  result = await req('/api/me', { token: captain.token });
  assert.equal(result.data.user.verificationStatus, 'verified', 'optional delete must not un-verify');
});

test('Worker parity guards: optional documents accepted, never required', () => {
  const worker = read('worker/src/index.js');
  assert.ok(worker.includes("CAPTAIN_OPTIONAL_DOCUMENT_TYPES=['driver_operation_card','vehicle_operation_permit','profile_photo']"));
  assert.ok(worker.includes('CAPTAIN_ALL_DOCUMENT_TYPES.includes(type)'), 'worker accepts optional types');
  assert.ok(worker.includes('isRequiredCaptainDocumentType(user.vehicle_type,doc.type)'),
    'worker upload reset is required-only (legacy national_id counts as front)');
  assert.ok(worker.includes('isRequiredCaptainDocumentType(user.vehicle_type,doc.document_type)'),
    'worker delete reset is required-only');
  assert.ok(worker.includes('requiredDocument&&captain?.verification_status'),
    'worker expiry un-verify is required-only');
  const app = read('public/app.js');
  assert.ok(app.includes('كارت تشغيل السائق (اختياري حاليًا)'));
  assert.ok(app.includes('تصريح تشغيل المركبة (اختياري حاليًا)'));
  assert.ok(app.includes("const needsUpload = !optional && (!doc || ['rejected', 'expired'].includes(doc.status))"),
    'optional and pending/approved file inputs are never required');
});

test('migration 0034 widens document types and preserves rows and indexes', () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY);
    INSERT INTO users VALUES ('cap-1');
    CREATE TABLE captain_documents (
      id TEXT PRIMARY KEY, captain_id TEXT NOT NULL REFERENCES users(id),
      document_type TEXT NOT NULL CHECK(document_type IN ('national_id','driving_license','vehicle_license','vehicle_photo')),
      file_name TEXT, mime_type TEXT NOT NULL, size_bytes INTEGER NOT NULL, sha256 TEXT NOT NULL,
      data_url TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','superseded','expired')),
      review_note TEXT, reviewed_by TEXT, reviewed_at TEXT, expires_at TEXT, superseded_at TEXT,
      image_width INTEGER, image_height INTEGER, image_destroyed_at TEXT, image_destroyed_reason TEXT,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE INDEX idx_captain_documents_captain ON captain_documents(captain_id,status,created_at DESC);
    CREATE INDEX idx_captain_documents_created_id ON captain_documents(created_at DESC,id DESC);
    INSERT INTO captain_documents(id,captain_id,document_type,mime_type,size_bytes,sha256,data_url,status,created_at,updated_at)
    VALUES ('doc-1','cap-1','national_id','image/png',10,'abc','data:image/png;base64,AA==','approved','2026-12-31','2026-12-31');
  `);
  sqlite.exec(read('worker/migrations/0034_optional_operation_documents.sql'));
  const rows = sqlite.prepare('SELECT id,document_type,status FROM captain_documents').all();
  assert.deepEqual(rows.map((row) => ({ ...row })),
    [{ id: 'doc-1', document_type: 'national_id', status: 'approved' }]);
  for (const type of ['driver_operation_card', 'vehicle_operation_permit']) {
    sqlite.prepare(`INSERT INTO captain_documents
      (id,captain_id,document_type,mime_type,size_bytes,sha256,data_url,status,created_at,updated_at)
      VALUES (?,?,?,?,10,'abc','data:image/png;base64,AA==','pending','2026-12-31','2026-12-31')`)
      .run(`doc-${type}`, 'cap-1', type, 'image/png');
  }
  const indexes = sqlite.prepare(
    "SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='captain_documents' AND name LIKE 'idx_%' ORDER BY name",
  ).all().map((row) => row.name);
  assert.deepEqual(indexes, ['idx_captain_documents_captain', 'idx_captain_documents_created_id']);
  assert.equal(sqlite.prepare('PRAGMA foreign_key_check').all().length, 0);
  sqlite.close();
});

test('compliance checklist is honest and rides are not disabled by default', () => {
  const doc = read('docs/EGYPT-LAUNCH-COMPLIANCE.md');
  for (const expected of ['87 لسنة 2018', '151 لسنة 2020', 'غير مثبت', 'غير مكتمل',
    'driver_operation_card', 'vehicle_operation_permit', 'لا يُغلق أي بند']) {
    assert.ok(doc.includes(expected), `compliance doc missing ${expected}`);
  }
  assert.ok(doc.includes('لا يوجد `RIDES_ENABLED=0` افتراضي'));
  for (const relative of ['src/server.js', 'worker/src/index.js', 'public/app.js', '.env.example']) {
    assert.ok(!read(relative).includes('RIDES_ENABLED'), `${relative} must not gate rides by default`);
  }
});

test('one version identity across package, worker, Android and deploy BUILD_SHA', () => {
  const out = execFileSync(process.execPath, ['scripts/check-version.mjs'], { cwd: root, encoding: 'utf8' });
  assert.match(out, /version check ok: 1\.3 \(Android versionCode 4\), BUILD_SHA wired/);
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.version, '1.3');
  assert.ok(pkg.scripts.check.includes('check:version'), 'version check wired into npm run check');
});
