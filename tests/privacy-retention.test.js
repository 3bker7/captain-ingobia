'use strict';
// ChatGPT privacy review regression: image metadata stripping before
// storage, FCM token deletion, export completeness scope, ledger/audit
// metadata without PII, and event-driven retention without invented
// day-count deletion. Node + Worker.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const domain = require('../src/domain');
const { pngDataUrl } = require('./helpers/captain-documents');

const root = path.join(__dirname, '..');
const now = new Date().toISOString();
let seq = 41000000;
const nextPhone = () => `010${String(seq++).slice(-8)}`;

function crc32(buffer) {
  let table = crc32.table;
  if (!table) {
    table = crc32.table = Array.from({ length: 256 }, (_, n) => {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      return c >>> 0;
    });
  }
  let crc = 0xffffffff;
  for (const byte of buffer) crc = table[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, 'ascii');
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, 8 + data.length)), 8 + data.length);
  return chunk;
}
function pngWithMetadata(secret) {
  const clean = Buffer.from(pngDataUrl(640, 400, 7).split(',')[1], 'base64');
  const ihdrEnd = 8 + 25;
  return Buffer.concat([
    clean.subarray(0, ihdrEnd),
    pngChunk('tEXt', Buffer.from(`Comment\0GPS ${secret} 30.1,31.2`)),
    pngChunk('eXIf', Buffer.from(`Exif\0\0${secret}`)),
    pngChunk('iCCP', Buffer.from(`profile\0\0${secret}`)),
    clean.subarray(ihdrEnd),
  ]);
}
const dataUrl = (mime, bytes) => `data:${mime};base64,${bytes.toString('base64')}`;

test('image sanitizer strips JPEG/PNG/WebP metadata and fails closed', () => {
  const secret = 'GPS-SECRET-30.1-31.2';
  const jpeg = Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    Buffer.from([0xff, 0xe1, 0x00, 0x0e]), Buffer.from('Exif\0\0'), Buffer.from(secret.slice(0, 6)),
    Buffer.from([0xff, 0xfe, 0x00, 0x08]), Buffer.from('secret'),
    Buffer.from([0xff, 0xda, 0x00, 0x08, 1, 1, 0, 0, 63, 0]),
    Buffer.from([0x11, 0xff, 0xd9]),
  ]);
  const cleanJpeg = domain.sanitizeRasterImageBytes(jpeg, 'image/jpeg');
  assert.ok(cleanJpeg);
  assert.equal(cleanJpeg.includes(Buffer.from('Exif')), false);
  assert.equal(cleanJpeg.includes(Buffer.from('secret')), false);

  const cleanPng = domain.sanitizeRasterImageBytes(pngWithMetadata(secret), 'image/png');
  assert.ok(cleanPng);
  assert.equal(cleanPng.includes(Buffer.from(secret)), false);
  assert.equal(cleanPng.includes(Buffer.from('tEXt')), false);
  assert.equal(cleanPng.includes(Buffer.from('eXIf')), false);

  const chunk = (type, payload) => {
    const out = Buffer.alloc(8 + payload.length + (payload.length % 2));
    out.write(type, 0, 'ascii'); out.writeUInt32LE(payload.length, 4); payload.copy(out, 8);
    return out;
  };
  const vp8x = Buffer.alloc(10); vp8x[0] = 0x2c;
  const webpBody = Buffer.concat([
    Buffer.from('WEBP'), chunk('VP8X', vp8x),
    chunk('EXIF', Buffer.from(secret)), chunk('XMP ', Buffer.from(secret)),
    chunk('ICCP', Buffer.from(secret)), chunk('VP8L', Buffer.from([1, 2, 3, 4])),
  ]);
  const webp = Buffer.alloc(8 + webpBody.length);
  webp.write('RIFF', 0, 'ascii'); webp.writeUInt32LE(webpBody.length, 4); webpBody.copy(webp, 8);
  const cleanWebp = domain.sanitizeRasterImageBytes(webp, 'image/webp');
  assert.ok(cleanWebp);
  assert.equal(cleanWebp.includes(Buffer.from(secret)), false);
  assert.equal(cleanWebp[20] & 0x2c, 0, 'VP8X metadata flags cleared');
  assert.equal(Buffer.from(cleanWebp).readUInt32LE(4), cleanWebp.length - 8);

  assert.equal(domain.sanitizeRasterImageBytes(Buffer.from('not an image'), 'image/png'), null);
  assert.equal(domain.sanitizeRasterImageBytes(jpeg.subarray(0, 8), 'image/jpeg'), null);
});

test('metadata sanitizer drops identifiers/secrets and redacts prose patterns', () => {
  const stored = domain.sanitizeMetadata({
    couponCode: 'SECRET-CODE', transferReference: 'TRX-SECRET',
    idempotencyKey: 'raw-key', phone: '01012345678', email: 'a@example.test',
    fileName: 'Ahmed-id.png', sha256: 'abc', token: 'Bearer secret',
    reason: 'اتصل 01012345678 أو a@example.test أو https://secret.example/x',
    managerNote: 'رقم 12345678901234', amount: 10, nested: { address: 'شارع سري', ok: true },
  });
  const text = JSON.stringify(stored);
  for (const secret of ['SECRET-CODE', 'TRX-SECRET', 'raw-key', '01012345678',
    'a@example.test', 'Ahmed-id.png', 'Bearer secret', 'secret.example', 'شارع سري']) {
    assert.equal(text.includes(secret), false, `metadata leaked ${secret}`);
  }
  assert.equal(stored.amount, 10);
  assert.equal(stored.nested.ok, true);
  const exported = domain.sanitizeMetadata(
    { reason: 'سبب', managerNote: 'ملاحظة', executorId: 'usr_secret', amount: 5 },
    { forExport: true });
  assert.deepEqual(exported, { amount: 5 });
  const meta = domain.exportCompletenessMeta({ orders: 2 }, 1000);
  assert.equal(meta.completeWithinIncludedCollections, true);
  assert.ok(meta.excluded.includes('document_and_invoice_images'));
  assert.ok(meta.dataDictionary.ledger);
  assert.match(meta.completenessNote, /المجموعات المدرجة فقط/);
});

function fakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker', 'schema.sql'), 'utf8'));
  const prepare = (sql) => {
    let params = [];
    const statement = {
      bind(...values) { params = values.map((v) => (v === undefined ? null : v)); return statement; },
      async first() { return sqlite.prepare(sql).get(...params) || null; },
      async all() { return { results: sqlite.prepare(sql).all(...params) }; },
      async run() {
        const r = sqlite.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(r.changes || 0) } };
      },
      _runSync() {
        const r = sqlite.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(r.changes || 0) } };
      },
    };
    return statement;
  };
  return { sqlite, prepare, async batch(list) {
    sqlite.exec('BEGIN IMMEDIATE');
    try {
      const results = list.map((s) => s._runSync());
      sqlite.exec('COMMIT');
      return results;
    } catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  } };
}

async function setup(kind, t) {
  let req; let sqlite; let admin; let cleanup; let server;
  if (kind === 'node') {
    server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true,
      captainDocumentUploadsEnabled: true, env: { DELIVERY_CODE_SECRET: 'privacy-node-secret' } });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(async () => { await new Promise((r) => server.close(r)); });
    const base = `http://127.0.0.1:${server.address().port}`;
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const res = await fetch(base + pathname, { method,
        headers: { 'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined });
      return { status: res.status, headers: res.headers, data: await res.json().catch(() => ({})) };
    };
    sqlite = server.db;
    cleanup = () => server.cleanupPrivacyRetention();
    admin = (await req('/api/auth/login', { method: 'POST',
      body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } })).data;
  } else {
    const worker = await import('../worker/src/index.js');
    const db = fakeD1();
    sqlite = db.sqlite;
    const env = { DB: db, ADMIN_EMAIL: 'admin@privacy.test', ADMIN_PASSWORD: 'admin-password-123',
      CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1', DELIVERY_CODE_SECRET: 'privacy-worker-secret' };
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const res = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
        method,
        headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined }), env);
      return { status: res.status, headers: res.headers, data: await res.json().catch(() => ({})) };
    };
    cleanup = () => worker.processPrivacyRetentionCleanup(env);
    admin = (await req('/api/auth/login', { method: 'POST',
      body: { identifier: 'admin@privacy.test', password: 'admin-password-123' } })).data;
  }
  assert.ok(admin.token, JSON.stringify(admin));
  const register = async (role, extra = {}) => {
    const r = await req('/api/auth/register', { method: 'POST', body: {
      role, name: `${role} خصوصية`, phone: nextPhone(),
      email: `${kind}-${seq}@example.test`, password: 'password123', gender: 'male', ...extra } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  };
  return { req, sqlite, admin, register, cleanup };
}

for (const kind of ['node', 'worker']) {
  test(`${kind}: privacy strip, token deletion, export scope, metadata, retention`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register('customer');
    const captain = await s.register('captain', { vehicleType: 'taxi', vehiclePlate: 'ABC-123' });
    s.sqlite.prepare("UPDATE users SET verification_status='verified' WHERE id=?").run(captain.user.id);

    // Document: metadata stripped before storage, generic filename.
    const secret = `GPS-${kind}-SECRET`;
    const uploaded = await s.req('/api/me/documents', { method: 'POST', token: captain.token, body: {
      documentType: 'national_id', fileName: 'Ahmed-Nasr-national-id.png',
      dataUrl: dataUrl('image/png', pngWithMetadata(secret)),
    } });
    assert.equal(uploaded.status, 201, JSON.stringify(uploaded.data));
    const doc = s.sqlite.prepare('SELECT * FROM captain_documents WHERE id=?').get(uploaded.data.document.id);
    const storedDocBytes = Buffer.from(doc.data_url.split(',')[1], 'base64');
    assert.equal(storedDocBytes.includes(Buffer.from(secret)), false, 'document GPS metadata stored');
    assert.equal(doc.file_name, 'national_id.png');
    assert.equal(doc.size_bytes, storedDocBytes.length);
    assert.equal(doc.sha256, crypto.createHash('sha256').update(storedDocBytes).digest('hex'));

    s.sqlite.prepare("UPDATE users SET verification_status='verified' WHERE id=?").run(captain.user.id);
    // Invoice: metadata stripped before storage.
    const orderId = `${kind}-privacy-order`;
    s.sqlite.prepare(`INSERT INTO orders(id,customer_id,captain_id,type,place_name,pickup_address,
      dropoff_address,details,purchase_estimate,proposed_fare,final_fare,status,created_at,updated_at)
      VALUES(?,?,?,'purchase','محل','أ','ب','غرض',200,50,50,'arrived_pickup',?,?)`)
      .run(orderId, customer.user.id, captain.user.id, now, now);
    const purchase = await s.req(`/api/orders/${orderId}/purchase`, { method: 'POST', token: captain.token,
      body: { actualPurchaseAmount: 180, invoiceData: dataUrl('image/png', pngWithMetadata(secret)) } });
    assert.equal(purchase.status, 200, JSON.stringify(purchase.data));
    const invoice = s.sqlite.prepare('SELECT invoice_data FROM orders WHERE id=?').get(orderId).invoice_data;
    assert.equal(Buffer.from(invoice.split(',')[1], 'base64').includes(Buffer.from(secret)), false,
      'invoice GPS metadata stored');

    // FCM: unregister and DELETE remove the row, not just disable it.
    const token1 = `fcm-token-${kind}-abcdefghijklmnopqrstuvwxyz0123456789`;
    let r = await s.req('/api/me/push-devices', { method: 'POST', token: customer.token,
      body: { token: token1, platform: 'android' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    r = await s.req('/api/me/push-devices/unregister', { method: 'POST', token: customer.token,
      body: { token: token1, platform: 'android' } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(s.sqlite.prepare('SELECT COUNT(*) c FROM push_devices WHERE token=?').get(token1).c, 0);
    const token2 = `fcm-token2-${kind}-abcdefghijklmnopqrstuvwxyz0123456789`;
    r = await s.req('/api/me/push-devices', { method: 'POST', token: customer.token,
      body: { token: token2, platform: 'android' } });
    const deviceId = r.data.device.id;
    r = await s.req(`/api/me/push-devices/${deviceId}`, { method: 'DELETE', token: customer.token });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(s.sqlite.prepare('SELECT COUNT(*) c FROM push_devices WHERE id=?').get(deviceId).c, 0);

    // Fee adjustment: hashed reference, sanitized metadata, exact retry.
    const doneId = `${kind}-privacy-done`;
    s.sqlite.prepare(`INSERT INTO orders(id,customer_id,captain_id,type,place_name,pickup_address,
      dropoff_address,details,purchase_estimate,proposed_fare,final_fare,platform_fee,
      standard_platform_fee,status,created_at,updated_at,completed_at)
      VALUES(?,?,?,'purchase','محل','أ','ب','غرض',200,50,50,10,10,'completed',?,?,?)`)
      .run(doneId, customer.user.id, captain.user.id, now, now, now);
    const feeBody = { mode: 'fixed', amount: 5, reason: 'تعويض اتصل 01012345678',
      managerNote: 'ملاحظة a@example.test', idempotencyKey: `${kind}-fee-key-01012345678` };
    r = await s.req(`/api/admin/power/orders/${doneId}/fee-adjustment`,
      { method: 'POST', token: s.admin.token, body: feeBody });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    r = await s.req(`/api/admin/power/orders/${doneId}/fee-adjustment`,
      { method: 'POST', token: s.admin.token, body: feeBody });
    assert.equal(r.data.duplicatePrevented, true, JSON.stringify(r.data));
    const feeLedger = s.sqlite.prepare(
      "SELECT * FROM ledger WHERE order_id=? ORDER BY created_at DESC").get(doneId);
    assert.match(feeLedger.reference, /^fee_adjustment:[a-f0-9]{64}$/);
    assert.doesNotMatch(feeLedger.metadata, /01012345678|a@example\.test|fee-key/);
    const auditText = s.sqlite.prepare(
      "SELECT GROUP_CONCAT(metadata,' ') m FROM audit_log WHERE action LIKE '%fee%'").get().m || '';
    assert.doesNotMatch(auditText, /01012345678|a@example\.test/);

    // Export: completeness scope explicit, metadata sanitized, no raw
    // reference/filename/fingerprint/invoice image.
    s.sqlite.prepare(`INSERT INTO ledger(id,user_id,order_id,type,amount,reference,metadata,created_at)
      VALUES(?,?,?,'platform_fee',-10,?,?,?)`)
      .run(`${kind}-legacy-ledger`, captain.user.id, doneId,
        `fee_adjustment:${kind}-raw-secret-key`,
        JSON.stringify({ couponCode: 'SECRET-CODE', reason: 'اتصل 01012345678', amount: 10 }), now);
    s.sqlite.prepare(`INSERT INTO audit_log(id,actor_id,action,entity,entity_id,metadata,created_at)
      VALUES(?,?,'privacy.test','user',?,?,?)`)
      .run(`${kind}-audit`, captain.user.id, captain.user.id,
        JSON.stringify({ phone: '01012345678', title: 'عنوان سري', amount: 3 }), now);
    const exported = await s.req('/api/me/export', { token: captain.token });
    assert.equal(exported.status, 200, JSON.stringify(exported.data).slice(0, 400));
    assert.equal(exported.data.exportMeta.completeWithinIncludedCollections, true);
    assert.ok(exported.data.exportMeta.dataDictionary.ledger);
    assert.ok(exported.data.exportMeta.excludedDetails.length >= 8);
    for (const key of exported.data.exportMeta.includedCollections) {
      assert.ok(key in exported.data, `export missing ${key}`);
      if (Array.isArray(exported.data[key])) {
        assert.equal(exported.data.exportMeta.counts[key], exported.data[key].length, key);
      }
    }
    const exportText = JSON.stringify(exported.data);
    for (const leaked of ['SECRET-CODE', 'raw-secret-key', '01012345678', 'عنوان سري',
      'Ahmed-Nasr', doc.sha256, invoice]) {
      assert.equal(exportText.includes(leaked), false, `export leaked ${leaked}`);
    }
    const legacyExport = exported.data.ledger.find((row) => row.id === `${kind}-legacy-ledger`);
    assert.equal(legacyExport.reference, undefined);
    assert.equal(legacyExport.referenceCategory, 'fee_adjustment');
    assert.deepEqual(legacyExport.metadata, { amount: 10 });
    assert.equal(exported.data.captainDocuments[0].fileName, undefined);
    assert.equal(exported.data.captainDocuments[0].sha256, undefined);

    // Retention: event-driven scrubbing, no invented deletion of records.
    s.sqlite.prepare(`INSERT INTO push_devices(id,user_id,provider,platform,token,token_hash,
      status,last_seen_at,created_at,updated_at) VALUES(?,?,'fcm','android','DISABLED-TOKEN',
      'DISABLED-HASH','disabled',?,?,?)`).run(`${kind}-disabled-device`, customer.user.id, now, now, now);
    s.sqlite.prepare(`INSERT INTO phone_verification_challenges(id,user_id,phone_e164,phone_hash,
      code_hash,provider_message_id,status,expires_at,created_at,updated_at)
      VALUES(?,?,?,?,'CODE-HASH','PROVIDER-ID','verified',?,?,?)`)
      .run(`${kind}-challenge`, customer.user.id, '+201012345678', 'phone-hash', now, now, now);
    s.sqlite.prepare(`INSERT INTO delivery_confirmation_codes(id,order_id,customer_id,captain_id,
      code_hash,code_salt,hash_algo,code_ciphertext,status,expires_at,created_at,updated_at)
      VALUES(?,?,?,?, 'HASH','SALT','hmac','CIPHER','consumed',?,?,?)`)
      .run(`${kind}-delivery-code`, doneId, customer.user.id, captain.user.id, now, now, now);
    s.sqlite.prepare(`INSERT INTO notifications(id,user_id,title,body,order_id,is_read,created_at)
      VALUES(?,?, 'عنوان','نص',?,0,?)`).run(`${kind}-notif`, customer.user.id, doneId, now);
    s.sqlite.prepare(`INSERT INTO notification_deliveries(id,notification_id,user_id,device_id,
      channel,status,provider_message_id,attempts,created_at,updated_at)
      VALUES(?,?,?,NULL,'fcm','sent','PROVIDER-MSG',1,?,?)`)
      .run(`${kind}-delivery`, `${kind}-notif`, customer.user.id, now, now);
    const legacyDocId = `${kind}-legacy-doc`;
    s.sqlite.prepare(`INSERT INTO captain_documents(id,captain_id,document_type,file_name,mime_type,
      size_bytes,sha256,data_url,status,created_at,updated_at)
      VALUES(?,?,'driving_license','Ahmed-license.png','image/png',1,'old',?,'rejected',?,?)`)
      .run(legacyDocId, captain.user.id, dataUrl('image/png', pngWithMetadata(secret)), now, now);
    s.sqlite.prepare('UPDATE orders SET invoice_data=? WHERE id=?')
      .run(dataUrl('image/png', pngWithMetadata(secret)), doneId);

    const result = await s.cleanup();
    assert.ok(result.count > 0, JSON.stringify(result));
    assert.equal(s.sqlite.prepare('SELECT COUNT(*) c FROM push_devices WHERE id=?')
      .get(`${kind}-disabled-device`).c, 0);
    const challenge = s.sqlite.prepare('SELECT * FROM phone_verification_challenges WHERE id=?')
      .get(`${kind}-challenge`);
    assert.equal(challenge.code_hash, ''); assert.equal(challenge.provider_message_id, null);
    const code = s.sqlite.prepare('SELECT * FROM delivery_confirmation_codes WHERE id=?')
      .get(`${kind}-delivery-code`);
    assert.equal(code.code_hash, ''); assert.equal(code.code_salt, '');
    assert.equal(code.code_ciphertext, '');
    assert.equal(s.sqlite.prepare('SELECT provider_message_id FROM notification_deliveries WHERE id=?')
      .get(`${kind}-delivery`).provider_message_id, null);
    const legacyDoc = s.sqlite.prepare('SELECT * FROM captain_documents WHERE id=?').get(legacyDocId);
    assert.ok(legacyDoc.data_url, 'rejected document not deleted without approved retention period');
    assert.equal(Buffer.from(legacyDoc.data_url.split(',')[1], 'base64')
      .includes(Buffer.from(secret)), false, 'legacy document metadata scrubbed');
    assert.equal(legacyDoc.file_name, 'driving_license.png');
    const legacyInvoice = s.sqlite.prepare('SELECT invoice_data FROM orders WHERE id=?').get(doneId).invoice_data;
    assert.equal(Buffer.from(legacyInvoice.split(',')[1], 'base64')
      .includes(Buffer.from(secret)), false, 'legacy invoice metadata scrubbed');
    const scrubbedLedger = s.sqlite.prepare('SELECT metadata FROM ledger WHERE id=?')
      .get(`${kind}-legacy-ledger`).metadata;
    assert.doesNotMatch(scrubbedLedger, /SECRET-CODE|01012345678/);
    const scrubbedAudit = s.sqlite.prepare('SELECT metadata FROM audit_log WHERE id=?')
      .get(`${kind}-audit`).metadata;
    assert.doesNotMatch(scrubbedAudit, /01012345678/);
    assert.ok(s.sqlite.prepare('SELECT COUNT(*) c FROM orders WHERE id=?').get(doneId).c,
      'retention does not delete order history without approved period');
    assert.ok(s.sqlite.prepare('SELECT COUNT(*) c FROM ledger WHERE id=?').get(`${kind}-legacy-ledger`).c);
    const second = await s.cleanup();
    assert.equal(second.count, 0, `retention idempotent: ${JSON.stringify(second)}`);
  });
}
