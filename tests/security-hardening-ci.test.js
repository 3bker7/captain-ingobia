'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createApp } = require('../src/server');
const { approveCaptainDocuments } = require('./helpers/captain-documents');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('Android backup is off and extraction rules exclude every domain', () => {
  const manifest = read('android/app/src/main/AndroidManifest.xml');
  assert.match(manifest, /android:allowBackup="false"/);
  assert.match(manifest, /android:dataExtractionRules="@xml\/data_extraction_rules"/);
  assert.match(manifest, /android:fullBackupContent="@xml\/backup_rules"/);
  const extraction = read('android/app/src/main/res/xml/data_extraction_rules.xml');
  for (const section of ['cloud-backup', 'device-transfer']) assert.match(extraction, new RegExp(`<${section}>`));
  for (const domain of ['root', 'file', 'database', 'sharedpref', 'external']) {
    assert.ok((extraction.match(new RegExp(`domain="${domain}"`, 'g')) || []).length >= 2, domain);
    assert.match(read('android/app/src/main/res/xml/backup_rules.xml'), new RegExp(`domain="${domain}"`));
  }
});

test('workflows are least-privilege, SHA-pinned, audited and secret-scanned', () => {
  for (const file of ['ci.yml', 'deploy-cloudflare-pages.yml', 'deploy-firebase-hosting.yml']) {
    const workflow = read(`.github/workflows/${file}`);
    assert.match(workflow, /^permissions:\n {2}contents: read$/m, file);
    assert.doesNotMatch(workflow, /uses: [^\s]+@v\d+\b/, `${file}: moving action tag`);
    assert.doesNotMatch(workflow, /@latest\b/, `${file}: unpinned tool`);
    for (const match of workflow.matchAll(/uses: ([^\s]+)/g)) {
      assert.match(match[1], /@[0-9a-f]{40}$/, `${file}: ${match[1]} not SHA-pinned`);
    }
  }
  const ci = read('.github/workflows/ci.yml');
  assert.match(ci, /node scripts\/check-secrets\.mjs/);
  assert.match(ci, /npm audit --audit-level=high/);
  assert.match(ci, /npm audit --prefix worker --audit-level=high/);
  assert.match(read('.github/workflows/deploy-firebase-hosting.yml'), /firebase-tools@\d+\.\d+\.\d+/);
  const dependabot = read('.github/dependabot.yml');
  assert.match(dependabot, /package-ecosystem: github-actions/);
  assert.equal((dependabot.match(/package-ecosystem: npm/g) || []).length, 2);
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.scripts['check:secrets'], 'node scripts/check-secrets.mjs');
  assert.match(pkg.scripts.check, /npm run check:secrets$/);
});

test('secret scan flags a planted credential without printing it', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-secrets-'));
  try {
    const planted = `ghp_${'A'.repeat(36)}`;
    fs.writeFileSync(path.join(dir, 'leak.js'), `const t = "${planted}";\n`);
    const bad = spawnSync(process.execPath, [path.join(root, 'scripts/check-secrets.mjs'), dir], { encoding: 'utf8' });
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /leak\.js:1 github-token/);
    assert.ok(!`${bad.stdout}${bad.stderr}`.includes(planted), 'value must never be printed');
    fs.rmSync(path.join(dir, 'leak.js'));
    fs.writeFileSync(path.join(dir, 'clean.js'), 'const t = process.env.TOKEN;\n');
    const ok = spawnSync(process.execPath, [path.join(root, 'scripts/check-secrets.mjs'), dir], { encoding: 'utf8' });
    assert.equal(ok.status, 0, ok.stderr);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('local drafts expire and are purged on logout/account switch', () => {
  const app = read('public/app.js');
  assert.match(app, /ORDER_DRAFT_TTL_MS = 48 \* 60 \* 60 \* 1000/);
  assert.match(app, /SAVED_LOCATION_TTL_MS = 7 \* 24 \* 60 \* 60 \* 1000/);
  assert.match(app, /SUPPORT_DRAFT_TTL_MS = 7 \* 24 \* 60 \* 60 \* 1000/);
  assert.match(app, /readExpiringLocal\('ingobia_order_draft', ORDER_DRAFT_TTL_MS\)/);
  assert.match(app, /readExpiringLocal\('ingobia_location', SAVED_LOCATION_TTL_MS\)/);
  assert.match(app, /writeExpiringLocal\('ingobia_order_draft', state\.draft\)/);
  assert.match(app, /writeExpiringLocal\('ingobia_location', state\.location\)/);
  // Different account inherits nothing; guest first sign-in keeps draft.
  assert.match(app, /state\.user\?\.id && String\(state\.user\.id\) !== String\(result\.user\.id \|\| ''\)\) purgeLocalDrafts\(\)/);
  const clearSession = app.slice(app.indexOf('async function clearSessionLocal()'),
    app.indexOf('const AUTH_RESPONSE_PATH'));
  assert.match(clearSession, /purgeLocalDrafts\(\)/);
  assert.match(clearSession, /clearGooglePending\(\)/);
});

test('innerHTML sinks escape data and URLs are scheme-checked', () => {
  const app = read('public/app.js');
  assert.match(app, /safeImageDataUrl\(order\.invoiceData\)/);
  assert.doesNotMatch(app, /href="\$\{esc\(order\.invoiceData\)\}"/);
  assert.match(app, /safeHttpsUrl\(update\.downloadUrl/);
  assert.doesNotMatch(app, /data-(?:order|offer|user)="\$\{(?:order|offer|u)\.id\}"/);
  assert.doesNotMatch(read('public/native-notifications.js'), /\.innerHTML\s*=/);
  for (const file of ['src/server.js', 'worker/src/index.js']) {
    assert.match(read(file), /data:image\\\/\(\?:jpeg\|png\|webp\);base64/, file);
    assert.doesNotMatch(read(file), /webp\|gif\);base64/, file);
  }
});

test('Node rejects a javascript: invoice and accepts a real image', async (t) => {
  const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true,
    captainDocumentUploadsEnabled: true, env: { DELIVERY_CODE_SECRET: 'invoice-xss-secret' } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await fetch(`${base}${pathname}`, { method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json() };
  };
  const admin = (await req('/api/auth/login', { method: 'POST',
    body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } })).data;
  let seq = 88000000;
  const register = async (role, extra = {}) => {
    const r = await req('/api/auth/register', { method: 'POST',
      body: { role, name: role, phone: `011${String(seq++).slice(-8)}`, password: 'password123', gender: 'male', ...extra } });
    assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data;
  };
  const customer = await register('customer');
  const captain = await register('captain', { vehicleType: 'taxi', vehiclePlate: 'د 2' });
  await approveCaptainDocuments(req, captain.token, admin.token);
  await req(`/api/admin/users/${captain.user.id}/verify`, { method: 'POST', token: admin.token, body: {} });
  const created = await req('/api/orders', { method: 'POST', token: customer.token, body: {
    type: 'purchase', placeName: 'صيدلية', pickupAddress: 'الزقازيق', dropoffAddress: 'الزقازيق',
    details: 'دواء', purchaseEstimate: 100, proposedFare: 50,
  } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const orderId = created.data.order.id;
  const offer = await req(`/api/orders/${orderId}/offers`, { method: 'POST', token: captain.token,
    body: { kind: 'accept', idempotencyKey: `invoice-xss-${orderId}` } });
  await req(`/api/orders/${orderId}/accept-offer`, { method: 'POST', token: customer.token,
    body: { offerId: offer.data.offer.id } });
  for (const status of ['en_route_pickup', 'arrived_pickup']) {
    await req(`/api/orders/${orderId}/transition`, { method: 'POST', token: captain.token, body: { status } });
  }
  for (const invoiceData of ['javascript:alert(1)', 'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==', 'https://evil.example/x.png']) {
    const rejected = await req(`/api/orders/${orderId}/purchase`, { method: 'POST', token: captain.token,
      body: { actualPurchaseAmount: 100, invoiceData } });
    assert.equal(rejected.status, 422, `${invoiceData}: ${JSON.stringify(rejected.data)}`);
  }
  const accepted = await req(`/api/orders/${orderId}/purchase`, { method: 'POST', token: captain.token,
    body: { actualPurchaseAmount: 100, invoiceData: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=' } });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
});
