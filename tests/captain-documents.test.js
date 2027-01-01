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
  const server = createApp({ dbPath, allowDevAdminBootstrap: true, captainDocumentUploadsEnabled: true, env: { DELIVERY_CODE_SECRET: 'documents-node-secret' } });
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
    CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1', DELIVERY_CODE_SECRET: 'documents-worker-secret',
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
  assert.deepEqual(result.data.missingDocuments, ['national_id_front','national_id_back','selfie_front','selfie_left','selfie_right','driving_license','vehicle_license','vehicle_photo']);

  result = await req('/api/me/documents', { method: 'POST', token: captain.token, body: {
    documentType: 'national_id', dataUrl: pngDataUrl(100, 100), fileName: 'small.png',
  } });
  assert.equal(result.status, 422, `${label}: small image rejected`);
  assert.equal(result.data.code, 'invalid_document_image');

  // Wrong file type and oversized image are rejected before any record.
  result = await req('/api/me/documents', { method: 'POST', token: captain.token, body: {
    documentType: 'national_id', dataUrl: 'data:application/pdf;base64,JVBERi0=', fileName: 'id.pdf',
  } });
  assert.equal(result.status, 422, `${label}: pdf rejected`);
  assert.equal(result.data.code, 'captain_document_file_type_invalid');
  const oversized = Buffer.alloc(2_000_001, 1);
  Buffer.from([137,80,78,71,13,10,26,10]).copy(oversized, 0);
  result = await req('/api/me/documents', { method: 'POST', token: captain.token, body: {
    documentType: 'national_id', dataUrl: `data:image/png;base64,${oversized.toString('base64')}`, fileName: 'big.png',
  } });
  assert.equal(result.status, 413, `${label}: oversized rejected`);
  assert.equal(result.data.code, 'captain_document_too_large');

  const documents = await approveCaptainDocuments(req, captain.token, admin.token);
  assert.ok(documents[0].imageWidth >= 640, 'unique fixture image width recorded');
  assert.ok(documents[0].imageHeight >= 400, 'unique fixture image height recorded');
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

  // Same file again: blocked as duplicate, existing copy and verification
  // stay untouched (an interrupted/repeated upload must not un-verify).
  const optionalImage = pngDataUrl(640, 400, 424242);
  result = await req('/api/me/documents', { method: 'POST', token: captain.token, body: {
    documentType: 'driver_operation_card', dataUrl: optionalImage, fileName: 'card.png',
  } });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  const optionalDoc = result.data.document;
  result = await req('/api/me/documents', { method: 'POST', token: captain.token, body: {
    documentType: 'driver_operation_card', dataUrl: optionalImage, fileName: 'card-again.png',
  } });
  assert.equal(result.status, 409, `${label}: duplicate pending blocked`);
  assert.equal(result.data.code, 'captain_document_duplicate');
  assert.equal(result.data.documentStatus, 'pending');
  assert.match(result.data.error, /مرفوع بالفعل/);
  result = await req('/api/me/documents', { method: 'POST', token: captain.token, body: {
    documentType: 'vehicle_operation_permit', dataUrl: optionalImage, fileName: 'permit.png',
  } });
  assert.equal(result.status, 409, `${label}: cross-type duplicate blocked`);
  assert.equal(result.data.code, 'captain_document_duplicate');
  result = await req(`/api/admin/documents/${optionalDoc.id}/review`, {
    method: 'POST', token: admin.token, body: { status: 'rejected' },
  });
  assert.equal(result.status, 422, `${label}: rejection without reason blocked`);
  result = await req(`/api/admin/documents/${optionalDoc.id}/review`, {
    method: 'POST', token: admin.token, body: { status: 'rejected', note: 'الصورة ضبابية' },
  });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  result = await req('/api/me/documents', { method: 'POST', token: captain.token, body: {
    documentType: 'driver_operation_card', dataUrl: optionalImage, fileName: 'card-third.png',
  } });
  assert.equal(result.status, 409, `${label}: duplicate rejected blocked`);
  assert.match(result.data.error, /الصورة ضبابية/);
  result = await req('/api/me/documents', { token: captain.token });
  assert.equal(result.data.documents.filter((doc) => doc.documentType === 'driver_operation_card').length, 1,
    `${label}: duplicates created no extra rows`);
  result = await req('/api/me', { token: captain.token });
  assert.equal(result.data.user.verificationStatus, 'verified', `${label}: duplicate attempts never un-verify`);

  // Replacement supersedes the approved copy and immediately un-verifies.
  result = await req('/api/me/documents', { method: 'POST', token: captain.token, body: {
    documentType: 'national_id_front', dataUrl: pngDataUrl(800, 500), fileName: 'new-id.png',
  } });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  const replacement = result.data.document;
  assert.deepEqual(result.data.missingDocuments, ['national_id_front']);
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

  return { captain, documents, replacement, optionalDoc };
}


async function exerciseExpiryContinuation({ req, admin, register }, label, sqlite) {
  const customer = await register('customer');
  const captain = await register('captain', { vehicleType: 'taxi' });
  const documents = await approveCaptainDocuments(req, captain.token, admin.token);
  let result = await req(`/api/admin/users/${captain.user.id}/verify`, { method: 'POST', token: admin.token, body: {} });
  assert.equal(result.status, 200, `${label}: ${JSON.stringify(result.data)}`);

  const makeOrder = async () => {
    const created = await req('/api/orders', { method: 'POST', token: customer.token, body: {
      type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب',
      details: 'غرض', purchaseEstimate: 200, proposedFare: 50,
    } });
    assert.equal(created.status, 201, `${label}: ${JSON.stringify(created.data)}`);
    return created.data.order;
  };
  const assigned = await makeOrder();
  result = await req(`/api/orders/${assigned.id}/offers`, { method: 'POST', token: captain.token,
    body: { kind: 'accept', idempotencyKey: `expiry-${label}-${assigned.id}` } });
  assert.equal(result.status, 201, `${label}: ${JSON.stringify(result.data)}`);
  result = await req(`/api/orders/${assigned.id}/accept-offer`, { method: 'POST', token: customer.token,
    body: { offerId: result.data.offer.id } });
  assert.equal(result.status, 200, `${label}: ${JSON.stringify(result.data)}`);
  assert.equal(result.data.order.status, 'captain_selected', label);

  // Expiry passes while assigned, without any document endpoint/cleanup
  // observing it first. The assigned order must still finish; new work
  // must stop as soon as eligibility is checked.
  const nationalId = documents.find((doc) => doc.documentType === 'national_id_front');
  sqlite.prepare('UPDATE captain_documents SET expires_at=? WHERE id=?')
    .run(new Date(Date.now() - 1000).toISOString(), nationalId.id);
  result = await req(`/api/orders/${assigned.id}/transition`, { method: 'POST', token: captain.token,
    body: { status: 'en_route_pickup' } });
  assert.equal(result.status, 200, `${label}: assigned order continues after expiry ${JSON.stringify(result.data)}`);
  result = await req('/api/orders/open', { token: captain.token });
  assert.equal(result.status, 403, `${label}: expired captain sees no new orders`);
  const fresh = await makeOrder();
  result = await req(`/api/orders/${fresh.id}/offers`, { method: 'POST', token: captain.token,
    body: { kind: 'accept', idempotencyKey: `expiry-new-${label}-${fresh.id}` } });
  assert.equal(result.status, 403, `${label}: expired captain cannot offer on new order`);

  result = await req(`/api/orders/${assigned.id}/transition`, { method: 'POST', token: captain.token,
    body: { status: 'arrived_pickup' } });
  assert.equal(result.status, 200, `${label}: ${JSON.stringify(result.data)}`);
  result = await req(`/api/orders/${assigned.id}/purchase`, { method: 'POST', token: captain.token,
    body: { actualPurchaseAmount: 100 } });
  assert.equal(result.status, 200, `${label}: purchase continues ${JSON.stringify(result.data)}`);
  for (const status of ['en_route_customer', 'delivered']) {
    result = await req(`/api/orders/${assigned.id}/transition`, { method: 'POST', token: captain.token, body: { status } });
    assert.equal(result.status, 200, `${label}: ${status} ${JSON.stringify(result.data)}`);
  }
  result = await req(`/api/orders/${assigned.id}/confirm-receipt`, { method: 'POST', token: customer.token,
    body: { action: 'display' } });
  assert.equal(result.status, 200, `${label}: ${JSON.stringify(result.data)}`);
  result = await req(`/api/orders/${assigned.id}/delivery-code-verify`, { method: 'POST', token: captain.token,
    body: { code: result.data.deliveryCode } });
  assert.equal(result.status, 200, `${label}: assigned order completes ${JSON.stringify(result.data)}`);
  assert.equal(result.data.order.status, 'completed', label);

  result = await req('/api/me/documents', { token: captain.token });
  assert.equal(result.data.documentStatuses.national_id_front, 'expired', label);
  assert.deepEqual(result.data.missingDocuments, ['national_id_front'], label);
  result = await req('/api/me', { token: captain.token });
  assert.equal(result.data.user.verificationStatus, 'pending', `${label}: new work stays stopped`);

  // Owner deletion removes the expired row/image record and is audited;
  // a fresh upload is a new pending record, also audited.
  result = await req(`/api/me/documents/${nationalId.id}`, { method: 'DELETE', token: captain.token });
  assert.equal(result.status, 200, `${label}: owner deletes expired document`);
  assert.equal(sqlite.prepare('SELECT COUNT(*) c FROM captain_documents WHERE id=?').get(nationalId.id).c, 0, label);
  result = await req('/api/me/documents', { method: 'POST', token: captain.token, body: {
    documentType: 'national_id_front', dataUrl: pngDataUrl(640, 400, label === 'Node' ? 777001 : 777002),
    fileName: 'renewed-id.png',
  } });
  assert.equal(result.status, 201, `${label}: re-upload after deletion ${JSON.stringify(result.data)}`);
  assert.equal(result.data.document.status, 'pending', label);
  const actions = sqlite.prepare(
    "SELECT action FROM audit_log WHERE entity='captain_document' AND entity_id IN (?,?) ORDER BY created_at,rowid",
  ).all(nationalId.id, result.data.document.id).map((row) => row.action);
  assert.ok(actions.includes('expired'), `${label}: expiry recorded`);
  assert.ok(actions.includes('deleted_by_owner'), `${label}: deletion recorded`);
  assert.ok(actions.includes('uploaded'), `${label}: re-upload recorded`);

  // The continuation exception is expiry-only. Once renewed and assigned
  // again, replacing the approved document with a pending one blocks the
  // assigned order instead of letting unverified work continue.
  const renewedId = result.data.document.id;
  result = await req(`/api/admin/documents/${renewedId}/review`, { method: 'POST', token: admin.token,
    body: { status: 'approved', note: 'واضحة' } });
  assert.equal(result.status, 200, `${label}: renewed document approved`);
  result = await req(`/api/admin/users/${captain.user.id}/verify`, { method: 'POST', token: admin.token, body: {} });
  assert.equal(result.status, 200, `${label}: captain verified again`);
  const second = await makeOrder();
  result = await req(`/api/orders/${second.id}/offers`, { method: 'POST', token: captain.token,
    body: { kind: 'accept', idempotencyKey: `pending-block-${label}-${second.id}` } });
  assert.equal(result.status, 201, `${label}: second offer`);
  result = await req(`/api/orders/${second.id}/accept-offer`, { method: 'POST', token: customer.token,
    body: { offerId: result.data.offer.id } });
  assert.equal(result.status, 200, `${label}: second assignment`);
  result = await req('/api/me/documents', { method: 'POST', token: captain.token, body: {
    documentType: 'national_id_front', dataUrl: pngDataUrl(640, 400, label === 'Node' ? 777003 : 777004),
    fileName: 'replacement-id.png',
  } });
  assert.equal(result.status, 201, `${label}: pending replacement uploaded`);
  result = await req(`/api/orders/${second.id}/transition`, { method: 'POST', token: captain.token,
    body: { status: 'en_route_pickup' } });
  assert.equal(result.status, 403, `${label}: pending document does not inherit expiry continuation`);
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
  assert.deepEqual(result.data.missingDocuments, ['national_id_front']);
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
  const { captain, optionalDoc } = await exerciseDocuments(setup, 'Worker');

  // Grant the captain admin too: even then they cannot view/review/verify self.
  let result = await setup.req(`/api/admin/users/${captain.user.id}/multi-role`, {
    method: 'POST', token: setup.admin.token,
    body: { roles: ['customer','captain','admin'], expiresAt: new Date(Date.now() + 30 * 86400000).toISOString() },
  });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  result = await setup.req('/api/me/active-role', { method: 'POST', token: captain.token, body: { role: 'captain' } });
  assert.equal(result.status, 200, JSON.stringify(result.data)); captain.token = result.data.token;
  const selfDocument = optionalDoc;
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
  assert.deepEqual([...auditActions].sort(), ['review:rejected', 'uploaded'], 'blocked self view/decision writes no view or review audit');

  const quotaCaptain = await setup.register('captain', { vehicleType: 'taxi', vehiclePlate: 'ق 1' });
  const now = new Date().toISOString();
  const insert = setup.db.sqlite.prepare(`INSERT INTO captain_documents
    (id,captain_id,document_type,file_name,mime_type,size_bytes,sha256,data_url,status,created_at,updated_at)
    VALUES(?,?, 'national_id','x.png','image/png',10,'abc','data:image/png;base64,AA==','pending',?,?)`);
  for (let i = 0; i < 24; i += 1) insert.run(`quota-${i}`, quotaCaptain.user.id, now, now);
  result = await setup.req('/api/me/documents', { method: 'POST', token: quotaCaptain.token, body: {
    documentType: 'national_id', dataUrl: pngDataUrl(), fileName: 'quota.png',
  } });
  assert.equal(result.status, 413);
  assert.equal(result.data.code, 'captain_document_quota_exceeded');

  const rateCaptain = await setup.register('captain', { vehicleType: 'taxi', vehiclePlate: 'ق 2' });
  for (let i = 0; i < 24; i += 1) {
    result = await setup.req('/api/me/documents', { method: 'POST', token: rateCaptain.token, body: {
      documentType: 'national_id', dataUrl: pngDataUrl(640, 400, 5000 + i), fileName: `rate-${i}.png`,
    } });
    assert.equal(result.status, 201, JSON.stringify(result.data));
  }
  result = await setup.req('/api/me/documents', { method: 'POST', token: rateCaptain.token, body: {
    documentType: 'national_id', dataUrl: pngDataUrl(640, 400, 9999), fileName: 'rate-over.png',
  } });
  assert.equal(result.status, 429);
  assert.equal(result.data.code, 'rate_limited');
  setup.db.sqlite.close();
});


test('Node expiry stops new work but assigned order completes; delete/re-upload recorded', async (t) => {
  const setup = await setupNode(t);
  const sqlite = new DatabaseSync(setup.dbPath);
  try { await exerciseExpiryContinuation(setup, 'Node', sqlite); } finally { sqlite.close(); }
});

test('Worker expiry stops new work but assigned order completes; delete/re-upload recorded', async () => {
  const setup = await setupWorker();
  await exerciseExpiryContinuation(setup, 'Worker', setup.db.sqlite);
  setup.db.sqlite.close();
});

test('captain document schema and migration expose lifecycle states', () => {
  for (const relative of ['worker/schema.sql', 'db/schema.sql', 'worker/migrations/0028_document_image_destruction.sql']) {
    const text = fs.readFileSync(path.join(root, relative), 'utf8');
    for (const expected of ['image_destroyed_at', 'image_destroyed_reason']) {
      assert.ok(text.includes(expected), `${relative} missing ${expected}`);
    }
  }
  for (const relative of ['worker/schema.sql', 'db/schema.sql', 'worker/migrations/0015_captain_documents.sql']) {
    const text = fs.readFileSync(path.join(root, relative), 'utf8');
    for (const expected of ['superseded', 'expired', 'expires_at', 'image_width', 'image_height']) {
      assert.ok(text.includes(expected), `${relative} missing ${expected}`);
    }
  }
});

test('captain document upload UI: validate-first, per-document status, honest interruption', () => {
  const app = fs.readFileSync(path.join(root, 'public', 'app.js'), 'utf8');
  assert.match(app, /needsUpload = !optional && \(!doc \|\| \['rejected', 'expired'\]\.includes\(doc\.status\)\)/);
  assert.match(app, /data-document-upload-status/);
  assert.match(app, /aria-live="polite"/);
  assert.match(app, /سبب الرفض:/);
  const validateAt = app.indexOf('Validate every selected file before uploading any of them');
  const uploadAt = app.indexOf("await api('/api/me/documents', { method: 'POST'");
  assert.ok(validateAt > 0 && uploadAt > validateAt, 'validation precedes first upload');
  assert.match(app, /الرفع وقف/);
  assert.match(app, /لسه ما اترفعش لأن الرفع وقف قبله/);
  assert.match(app, /captain_document_duplicate/);
  assert.match(app, /مرفوع بالفعل ومقبول؛ ما اترفعش تاني/);
  assert.match(app, /النت قطع، بس الصورة وصلت وبقت قيد المراجعة/);
  assert.match(app, /الصورة مش مؤكدة عندنا/);
  assert.match(app, /بنتأكد من حالة المستند…/);
  assert.doesNotMatch(app, /accept="[^"]*application\/pdf/);
  assert.match(app, /اكتب سبب رفض المستند عشان يوصل للكابتن/);
});
