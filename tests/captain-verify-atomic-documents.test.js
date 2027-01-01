'use strict';
// ChatGPT source review 2027-01-01: captain verify checked documents,
// then (Worker, after awaits) updated verification_status='verified'
// unconditionally. A required document replaced between the check and
// the update became pending yet the captain could still be verified.
// The verify UPDATE is now atomically conditioned on every required
// document's current row being approved and unexpired (Node + Worker).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const { pngDataUrl } = require('./helpers/captain-documents');

const root = path.join(__dirname, '..');
let seq = 78000000;
const phone = () => `010${String(seq++).padStart(8, '0')}`;
const REQUIRED = ['national_id_front', 'national_id_back', 'selfie_front',
  'selfie_left', 'selfie_right', 'driving_license', 'vehicle_license', 'vehicle_photo'];

test('verify update carries the atomic documents-approved guard in both engines', () => {
  for (const file of ['src/server.js', 'worker/src/index.js']) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    assert.match(source, /captainDocumentsApprovedCondition/, file);
    assert.match(source, /status='approved'/, file);
    assert.match(source, /expires_at IS NULL OR .*expires_at>\?/, file);
    assert.match(source, /verification_status='pending'\$\{guard/, file);
  }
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
  const env = { DB: db, ADMIN_EMAIL: 'admin@atomic.test', ADMIN_PASSWORD: 'admin-password-123', CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1' };
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method,
      headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }), env);
    return { status: response.status, data: await response.json() };
  };
  const admin = (await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@atomic.test', password: 'admin-password-123' } })).data;
  return { req, admin, sqlite };
}

async function exercise({ req, admin }, label) {
  for (let round = 0; round < 6; round += 1) {
    const captain = (await req('/api/auth/register', { method: 'POST', body: {
      role: 'captain', name: 'captain', phone: phone(), password: 'password123',
      gender: 'male', vehicleType: 'taxi', vehiclePlate: 'ق 9',
    } })).data;
    for (const documentType of REQUIRED) {
      const variant = crypto.createHash('sha256')
        .update(`${label}:${round}:${captain.token}:${documentType}`).digest().readUInt32BE(0);
      const up = await req('/api/me/documents', { method: 'POST', token: captain.token, body: {
        documentType, dataUrl: pngDataUrl(640, 400, variant), fileName: `${documentType}.png`,
      } });
      assert.equal(up.status, 201, `${label} upload ${documentType}`);
      const review = await req(`/api/admin/documents/${up.data.document.id}/review`,
        { method: 'POST', token: admin.token, body: { status: 'approved', note: 'واضحة' } });
      assert.equal(review.status, 200, `${label} approve ${documentType}`);
    }
    // Race: admin appoints while the captain replaces a required
    // document (new pending row). Either order is legal; the invariant
    // is never verified while a required current document is pending.
    const replacementVariant = crypto.createHash('sha256')
      .update(`${label}:${round}:replacement:${captain.token}`).digest().readUInt32BE(0);
    const [verify, replace] = await Promise.all([
      req(`/api/admin/users/${captain.user.id}/verify`,
        { method: 'POST', token: admin.token, body: {} }),
      req('/api/me/documents', { method: 'POST', token: captain.token, body: {
        documentType: 'national_id_front',
        dataUrl: pngDataUrl(640, 400, replacementVariant),
        fileName: 'national_id_front-new.png',
      } }),
    ]);
    assert.ok([200, 409].includes(verify.status), `${label} verify ${verify.status}`);
    if (verify.status === 409) {
      assert.equal(verify.data.code, 'captain_documents_incomplete', label);
    }
    assert.equal(replace.status, 201, `${label} replacement upload`);
    const me = await req('/api/me', { token: captain.token });
    const docs = await req('/api/me/documents', { token: captain.token });
    const front = docs.data.documents
      .filter((d) => d.documentType === 'national_id_front' && d.status !== 'superseded')
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
    assert.equal(front.status, 'pending', `${label}: replacement is current pending`);
    assert.notEqual(me.data.user.verificationStatus, 'verified',
      `${label}: never verified with a pending required document`);
  }
}

test('Node: verify racing document replacement never yields verified+pending', async (t) => {
  await exercise(await setupNode(t), 'Node');
});

test('Worker: verify racing document replacement never yields verified+pending', async () => {
  const setup = await setupWorker();
  await exercise(setup, 'Worker');
  setup.sqlite.close();
});
