'use strict';
// C-12/C-13/C-19 (docs/security-audit-2026-12-31/cyber-api.md), Node + Worker.
// Already fixed by concurrent slices and NOT re-tested as new here except
// where this slice hardened them: EXIF/metadata stripping + invoice/orderView
// whitelist (instinct checklist / privacy), direct-read eligibility,
// single object-only parseJsonBody. This file covers the remaining gaps:
// JPEG scan/trailing + PNG/WebP chunk allowlists, atomic document quota,
// per-route body caps, scalar type/length/range schema, orderView field
// matrix (coarser coords/distance, contact hidden after terminal, purchase
// money hidden from losing captains), Nominatim upstream precision + HMAC
// cache keys.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const domain = require('../src/domain');
const { pngDataUrl } = require('./helpers/captain-documents');
const root = path.join(__dirname, '..');
const sha256 = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');
let seq = 88000000;
const phone = () => `011${String(seq++).slice(-8)}`;

// --- C-12 unit: container sanitizer (both copies) ---
function jpegWithExif() {
  const seg = (m, p) => [0xff, m, (p.length + 2) >> 8, (p.length + 2) & 0xff, ...p];
  const text = (t) => [...t].map((c) => c.charCodeAt(0));
  return Buffer.from([
    0xff, 0xd8,
    ...seg(0xe1, text('Exif\0\0GPS-SECRET')),
    ...seg(0xfe, text('comment-secret')),
    ...seg(0xc0, [8, 0, 16, 0, 16, 1, 1, 0x11, 0]),
    ...seg(0xda, [1, 1, 0, 0, 63, 0]),
    0x11, 0xff, 0x00, 0x22, 0xff, 0xd0, 0x33,
    0xff, 0xd9,
  ]);
}
function pngWithText() {
  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0); out.write(type, 4, 'ascii');
    data.copy(out, 8); return out;
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(2, 0); ihdr.writeUInt32BE(2, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('tEXt', Buffer.from('GPS\0secret-place')),
    chunk('eXIf', Buffer.from('exif-secret')),
    chunk('pHYs', Buffer.from([0, 0, 0x0e, 0xc4, 0, 0, 0x0e, 0xc4, 1])),
    chunk('IDAT', Buffer.from([0x78, 0x9c, 1, 2, 3])),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
function webpWithExif() {
  const chunk = (type, data) => Buffer.concat([
    Buffer.from(type, 'ascii'),
    (() => { const b = Buffer.alloc(4); b.writeUInt32LE(data.length, 0); return b; })(),
    data, data.length % 2 ? Buffer.from([0]) : Buffer.alloc(0),
  ]);
  const body = Buffer.concat([
    Buffer.from('WEBP', 'ascii'),
    chunk('VP8L', Buffer.from([0x2f, 0, 0, 0, 0])),
    chunk('EXIF', Buffer.from('gps-secret')),
    chunk('XMP ', Buffer.from('<x:xmpmeta>secret</x:xmpmeta>')),
  ]);
  const head = Buffer.alloc(8); head.write('RIFF', 0, 'ascii'); head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}

test('C-12 sanitize: EXIF/comment/text chunks stripped, trailing/polyglot rejected (Node domain + Worker)', async () => {
  const worker = await import('../worker/src/index.js');
  for (const sanitize of [domain.sanitizeRasterImageBytes, worker.sanitizeRasterImageBytes]) {
    const jpg = jpegWithExif();
    const cleanJpg = Buffer.from(sanitize(jpg, 'image/jpeg'));
    assert.ok(!cleanJpg.includes('GPS-SECRET') && !cleanJpg.includes('comment-secret'));
    assert.equal(cleanJpg[cleanJpg.length - 2], 0xff);
    assert.equal(cleanJpg[cleanJpg.length - 1], 0xd9);
    // Trailing payload, and trailing payload with a forged final EOI.
    assert.equal(sanitize(Buffer.concat([jpg, Buffer.from('<script>1</script>')]), 'image/jpeg'), null);
    assert.equal(sanitize(Buffer.concat([jpg, Buffer.from('<script>'), Buffer.from([0xff, 0xd9])]), 'image/jpeg'), null);
    assert.equal(sanitize(Buffer.from('GIF89a....'), 'image/jpeg'), null);

    const png = pngWithText();
    const cleanPng = Buffer.from(sanitize(png, 'image/png'));
    assert.ok(!cleanPng.includes('secret-place') && !cleanPng.includes('exif-secret'));
    assert.ok(!cleanPng.includes('pHYs'), 'non-allowlisted PNG chunk dropped');
    assert.equal(sanitize(Buffer.concat([png, Buffer.from('trailing')]), 'image/png'), null);

    const webp = webpWithExif();
    const cleanWebp = Buffer.from(sanitize(webp, 'image/webp'));
    assert.ok(!cleanWebp.includes('gps-secret') && !cleanWebp.includes('xmpmeta'));
    assert.equal(cleanWebp.readUInt32LE(4) + 8, cleanWebp.length, 'RIFF size rewritten');
    assert.equal(sanitize(Buffer.concat([webp, Buffer.from('x')]), 'image/webp'), null);
    assert.equal(sanitize(webp, 'image/gif'), null);
  }
});

test('C-13 source: exactly one object-only parseJsonBody per runtime', () => {
  for (const file of ['src/server.js', 'worker/src/index.js']) {
    const src = fs.readFileSync(path.join(root, file), 'utf8');
    assert.equal((src.match(/function parseJsonBody/g) || []).length, 1, file);
    assert.match(src, /typeof parsed !== 'object' \|\| Array\.isArray\(parsed\)/, file);
    assert.match(src, /bodyLimitForPath/, file);
  }
});

async function scenario(req, reqRaw, sqlite, label, upstreamUrls) {
  const register = async (role, extra = {}) => {
    const result = await req('/api/auth/register', { method: 'POST', body: {
      role, name: extra.name || 'مستخدم اختبار', phone: phone(),
      email: `${label}-${seq}@example.test`, password: 'password123',
      gender: extra.gender || 'male', vehicleType: extra.vehicleType, vehiclePlate: extra.vehiclePlate,
    } });
    assert.equal(result.status, 201, `${label} register ${role}: ${JSON.stringify(result.data)}`);
    return result.data;
  };
  const customer = await register('customer', { name: 'عميل المصفوفة', gender: 'female' });
  const winner = await register('captain', { name: 'كابتن فائز', vehicleType: 'taxi', vehiclePlate: 'WIN-111' });
  const loser = await register('captain', { name: 'كابتن خاسر', vehicleType: 'taxi', vehiclePlate: 'LOS-222' });
  for (const c of [winner, loser]) {
    sqlite.prepare("UPDATE users SET verification_status='verified', vehicle_type='taxi' WHERE id=?").run(c.user.id);
  }

  // --- C-13: non-object JSON bodies are 400, never 500 ---
  for (const raw of ['null', '[]', '"x"', '42', 'true', '{bad']) {
    const res = await reqRaw('/api/auth/login', raw);
    assert.equal(res.status, 400, `${label} body ${raw} -> ${res.status}`);
  }
  // --- C-13: small default body cap (64KiB) on non-image routes ---
  const big = await req('/api/auth/login', { method: 'POST',
    body: { identifier: 'x'.repeat(70000), password: 'password123' } });
  assert.equal(big.status, 413, `${label} oversize login body -> ${big.status}`);

  // --- C-13: register scalar type/length/range ---
  const badRegisters = [
    { name: { x: 1 } }, { name: 'ن'.repeat(81) }, { name: ['اسم'] },
    { email: 'not-an-email' }, { email: `${'a'.repeat(250)}@example.test` },
    { password: 'p'.repeat(129) }, { password: 12345678 },
    { vehiclePlate: { plate: 1 } }, { vehiclePlate: 'x'.repeat(21) },
  ];
  for (const patch of badRegisters) {
    const res = await req('/api/auth/register', { method: 'POST', body: {
      role: 'captain', name: 'اسم صحيح', phone: phone(), password: 'password123',
      gender: 'male', vehicleType: 'taxi', ...patch,
    } });
    assert.equal(res.status, 422, `${label} register ${JSON.stringify(patch).slice(0, 60)} -> ${res.status}`);
  }

  // --- C-13: order scalar type/length/range ---
  const baseOrder = {
    type: 'purchase', placeName: 'محل', pickupAddress: '12 شارع سري، حي الزهور، الزقازيق، الشرقية، مصر',
    dropoffAddress: '5 شارع البيت، حي النور، الزقازيق، الشرقية، مصر',
    pickupLat: 30.58771, pickupLng: 31.50201, pickupPinConfirmed: true,
    dropoffLat: 30.04441, dropoffLng: 31.23571, dropoffPinConfirmed: true,
    details: 'دواء', quantity: '2', purchaseEstimate: 200, proposedFare: 60,
    recipientName: 'مستلم سري', recipientPhone: '01099998888',
  };
  const badOrders = [
    { details: { x: 1 } }, { details: 'د'.repeat(1001) },
    { placeName: 'م'.repeat(121) }, { pickupAddress: ['عنوان'] },
    { dropoffAddress: 'ع'.repeat(301) }, { notes: 'ن'.repeat(501) },
    { quantity: { n: 2 } }, { quantity: -3 }, { quantity: 'ك'.repeat(51) },
    { recipientName: { n: 1 } }, { recipientPhone: 1099998888 },
    { proposedFare: true }, { purchaseEstimate: [200] }, { promisedMinutes: 1.5 },
  ];
  for (const patch of badOrders) {
    const res = await req('/api/orders', { method: 'POST', token: customer.token,
      body: { ...baseOrder, ...patch } });
    assert.equal(res.status, 422, `${label} order ${JSON.stringify(patch).slice(0, 60)} -> ${res.status} ${JSON.stringify(res.data)}`);
  }
  const badRide = await req('/api/orders', { method: 'POST', token: customer.token, body: {
    type: 'ride', pickupAddress: 'أ، ب، ج', dropoffAddress: 'د، هـ، و', proposedFare: 50,
    vehicleType: 'taxi', passengerCount: true,
  } });
  assert.equal(badRide.status, 422, `${label} passengerCount boolean -> ${badRide.status}`);

  const created = await req('/api/orders', { method: 'POST', token: customer.token, body: baseOrder });
  assert.equal(created.status, 201, `${label} order: ${JSON.stringify(created.data)}`);
  const order = created.data.order;
  // Owner keeps exact coords/distance.
  assert.equal(order.pickupLat, 30.58771);
  const exactDistance = domain.haversineKm(30.58771, 31.50201, 30.04441, 31.23571);
  assert.equal(order.distanceKm, exactDistance);

  // --- C-19: pre-acceptance matrix (open list + direct read) ---
  const open = await req('/api/orders/open', { token: loser.token });
  const openView = open.data.orders.find((o) => o.id === order.id);
  assert.ok(openView, `${label}: open view present`);
  for (const view of [openView, (await req(`/api/orders/${order.id}`, { token: loser.token })).data.order]) {
    assert.equal(view.pickupLat, 30.6, `${label}: 1-decimal pickup lat`);
    assert.equal(view.pickupLng, 31.5);
    assert.equal(view.dropoffLat, 30);
    assert.equal(view.coordinatesExact, false);
    assert.equal(view.distanceKm, Math.ceil(exactDistance * 2) / 2, `${label}: distance rounded up to 0.5km`);
    assert.notEqual(view.distanceKm, exactDistance);
    assert.equal(view.details, null);
    assert.equal(view.customer.phone, undefined);
    assert.equal(view.actualPurchaseAmount, null);
    assert.equal(view.approvedPurchaseLimit, null);
    assert.equal(view.platformFee, null);
    assert.equal(view.purchaseLimit, 200, 'decision field stays');
    assert.equal(view.authorizedPurchaseLimit, 200);
  }

  // --- C-19: terminal matrix ---
  const stamp = new Date().toISOString();
  sqlite.prepare(`INSERT INTO offers(id,order_id,captain_id,kind,fare,status,idempotency_key,created_at,updated_at)
    VALUES(?,?,?,?,?,'rejected',?,?,?)`)
    .run(`off-${label}`, order.id, loser.user.id, 'accept', 60, `loser-${label}`, stamp, stamp);
  sqlite.prepare(`UPDATE orders SET captain_id=?, status='completed', final_fare=60,
    actual_purchase_amount=180, approved_purchase_limit=190, platform_fee=7,
    standard_platform_fee=7, invoice_data='data:image/png;base64,AAAA',
    substitute_text='بديل سري', completed_at=? WHERE id=?`).run(winner.user.id, stamp, order.id);

  const loserMine = (await req('/api/orders/mine', { token: loser.token })).data.orders
    .find((o) => o.id === order.id);
  assert.ok(loserMine, `${label}: loser still lists the order he offered on`);
  assert.equal(loserMine.actualPurchaseAmount, null, `${label}: loser no actual amount`);
  assert.equal(loserMine.finalPurchaseAmount, null);
  assert.equal(loserMine.approvedPurchaseLimit, null);
  assert.equal(loserMine.authorizedPurchaseLimit, 200, 'loser sees only the public limit');
  assert.equal(loserMine.platformFee, null);
  assert.equal(loserMine.invoiceData, null);
  assert.equal(loserMine.hasInvoice, false, `${label}: loser does not learn an invoice exists`);
  assert.equal(loserMine.substituteText, null);
  assert.equal(loserMine.customerDueTotal, 260, 'loser total from public limit+fare only');
  assert.doesNotMatch(JSON.stringify(loserMine), /بديل سري|مستلم سري|01099998888/);

  const winnerMine = (await req('/api/orders/mine', { token: winner.token })).data.orders
    .find((o) => o.id === order.id);
  assert.equal(winnerMine.actualPurchaseAmount, 180, `${label}: captain party keeps own money record`);
  assert.equal(winnerMine.platformFee, 7);
  assert.equal(winnerMine.customer.phone, undefined, `${label}: captain loses customer contact after completion`);
  assert.equal(winnerMine.recipientName, null);
  assert.equal(winnerMine.recipientPhone, null);
  assert.equal(winnerMine.details, null);
  assert.equal(winnerMine.invoiceData, null);
  assert.equal(winnerMine.hasInvoice, false, `${label}: captain invoice window closes after completion`);
  assert.equal(winnerMine.locationExact, false);

  const customerMine = (await req('/api/orders/mine', { token: customer.token })).data.orders
    .find((o) => o.id === order.id);
  assert.equal(customerMine.captain.name, 'كابتن فائز', 'name kept for rating/history');
  assert.equal(customerMine.captain.phone, undefined, `${label}: customer loses captain phone after completion`);
  assert.equal(customerMine.captain.vehiclePlate, null, `${label}: plate hidden after completion`);
  assert.equal(customerMine.actualPurchaseAmount, 180);
  assert.equal(customerMine.invoiceData, null, 'list/poll payload omits the raster invoice');
  assert.equal(customerMine.hasInvoice, true, 'owner list advertises on-demand invoice');
  const customerDetail = (await req(`/api/orders/${order.id}`, { token: customer.token })).data.order;
  assert.ok(customerDetail.invoiceData, 'owner detail keeps invoice on demand');

  // --- C-12: atomic document quota ---
  const docCaptain = await register('captain', { name: 'كابتن مستندات', vehicleType: 'taxi' });
  const insertDoc = sqlite.prepare(`INSERT INTO captain_documents
    (id,captain_id,document_type,file_name,mime_type,size_bytes,sha256,data_url,status,created_at,updated_at)
    VALUES(?,?, 'national_id','national_id.png','image/png',100,?,'','superseded',?,?)`);
  for (let i = 0; i < 23; i += 1) {
    insertDoc.run(`seed-${label}-${i}`, docCaptain.user.id, sha256(`seed-${label}-${i}`), stamp, stamp);
  }
  // Two parallel uploads race for the last retained slot: exactly one wins.
  const uploads = await Promise.all([
    req('/api/me/documents', { method: 'POST', token: docCaptain.token,
      body: { documentType: 'national_id', dataUrl: pngDataUrl(640, 400, 101) } }),
    req('/api/me/documents', { method: 'POST', token: docCaptain.token,
      body: { documentType: 'driving_license', dataUrl: pngDataUrl(640, 400, 202) } }),
  ]);
  assert.deepEqual(uploads.map((u) => u.status).sort(), [201, 413],
    `${label}: parallel quota race ${JSON.stringify(uploads.map((u) => u.data))}`);
  const retained = sqlite.prepare(
    'SELECT COUNT(*) c FROM captain_documents WHERE captain_id=? AND image_destroyed_at IS NULL')
    .get(docCaptain.user.id).c;
  assert.ok(retained <= 24, `${label}: retained ${retained} <= 24`);

  // --- C-19: Nominatim upstream precision + HMAC cache keys ---
  const reverse = await req('/api/places/reverse?lat=30.58771&lng=31.50201', { token: customer.token });
  assert.equal(reverse.status, 200, `${label} reverse: ${JSON.stringify(reverse.data)}`);
  const reverseUrl = upstreamUrls.find((u) => u.includes('/reverse'));
  assert.ok(reverseUrl, `${label}: upstream reverse called`);
  assert.match(reverseUrl, /lat=30\.5877(&|$)/, `${label}: upstream lat 4 decimals: ${reverseUrl}`);
  assert.doesNotMatch(reverseUrl, /30\.58771/);
  const search = await req(`/api/places/search?q=${encodeURIComponent('الزقازيق')}&lat=30.59123&lng=31.50123`,
    { token: customer.token });
  assert.equal(search.status, 200, `${label} search: ${JSON.stringify(search.data)}`);
  const searchUrl = upstreamUrls.find((u) => u.includes('/search'));
  if (searchUrl) {
    assert.doesNotMatch(searchUrl, /30\.59123|31\.50123/, `${label}: viewbox from 2-decimal cell`);
  }
  const cacheKeys = sqlite.prepare(
    "SELECT key FROM system_settings WHERE key LIKE 'reverse:%' OR key LIKE 'search:%'").all().map((r) => r.key);
  assert.ok(cacheKeys.length >= 1, `${label}: cache rows exist`);
  for (const key of cacheKeys) {
    assert.match(key, /^(reverse|search):v3:[0-9a-f]{64}:[0-9a-f]{64}$/, `${label}: HMAC v3 key ${key}`);
    assert.ok(!key.includes(sha256(customer.user.id)), `${label}: key is not unsalted user hash`);
  }
}

function mockNominatim(t, upstreamUrls, passthrough) {
  const original = global.fetch;
  global.fetch = async (url, options) => {
    const href = String(url);
    if (!href.includes('nominatim.openstreetmap.org')) return passthrough(url, options);
    upstreamUrls.push(href);
    if (href.includes('/reverse')) {
      return new Response(JSON.stringify({ display_name: 'شارع اختبار، الزقازيق، مصر' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify([
      { display_name: 'الزقازيق، الشرقية، مصر', lat: '30.5877', lon: '31.5020' },
    ]), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  t.after(() => { global.fetch = original; });
  return original;
}

test('Node: C-12 quota, C-13 schema/body, C-19 matrix/Nominatim', async (t) => {
  const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true,
    captainDocumentUploadsEnabled: true, env: { CACHE_HMAC_SECRET: 'test-cache-hmac-secret-0123456789' } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const upstreamUrls = [];
  const original = mockNominatim(t, upstreamUrls, null);
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const res = await original(`${base}${pathname}`, { method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
  const reqRaw = async (pathname, raw) => {
    const res = await original(`${base}${pathname}`, { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: raw });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
  await scenario(req, reqRaw, server.db, 'node', upstreamUrls);
});

function fakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8'));
  const prepare = (sql) => {
    let params = [];
    const st = {
      bind(...v) { params = v.map((x) => (x === undefined ? null : x)); return st; },
      async first() { return sqlite.prepare(sql).get(...params) || null; },
      async all() { return { results: sqlite.prepare(sql).all(...params) }; },
      async run() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
      _runSync() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
    };
    return st;
  };
  return { sqlite, prepare, async batch(sts) {
    sqlite.exec('BEGIN IMMEDIATE');
    try { const out = sts.map((s) => s._runSync()); sqlite.exec('COMMIT'); return out; }
    catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  } };
}

test('Worker: C-12 quota, C-13 schema/body, C-19 matrix/Nominatim', async (t) => {
  const worker = await import('../worker/src/index.js');
  const db = fakeD1();
  const env = { DB: db, ADMIN_EMAIL: 'admin@cyber.test', ADMIN_PASSWORD: 'admin-password-123',
    CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1', CACHE_HMAC_SECRET: 'test-cache-hmac-secret-0123456789' };
  const upstreamUrls = [];
  mockNominatim(t, upstreamUrls, async () => { throw new Error('unexpected upstream'); });
  const call = async (pathname, { method = 'GET', token, body, raw } = {}) => {
    const res = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, { method,
      headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
        ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: raw !== undefined ? raw : (body ? JSON.stringify(body) : undefined) }), env);
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
  const req = (pathname, options) => call(pathname, options);
  const reqRaw = (pathname, raw) => call(pathname, { method: 'POST', raw });
  await scenario(req, reqRaw, db.sqlite, 'worker', upstreamUrls);
});
