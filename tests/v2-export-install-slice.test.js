'use strict';
// v2 export + PWA install slice. The server already owned the export
// (GET /api/me/export, self-only, step-up, capped with completeness
// meta) and the legacy UI already downloaded it; v2 had no way to
// reach it, no manifest/service worker of its own, and an install
// button that showed even when the browser could not install. This
// slice wires v2 to the same server route and makes install honest:
// button only on beforeinstallprompt, manual guidance otherwise.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');

const root = path.join(__dirname, '..');
const copy = require(path.join(root, 'public/v2/copy.js'));
const app = fs.readFileSync(path.join(root, 'public/v2/app.js'), 'utf8');
const index = fs.readFileSync(path.join(root, 'public/v2/index.html'), 'utf8');
const sw = fs.readFileSync(path.join(root, 'public/sw.js'), 'utf8');
const headers = fs.readFileSync(path.join(root, 'public/_headers'), 'utf8');
const buildWeb = fs.readFileSync(path.join(root, 'scripts/build-web.mjs'), 'utf8');
const manifest = JSON.parse(fs.readFileSync(
  path.join(root, 'public/v2/manifest.webmanifest'), 'utf8'));

test('v2 export UI: own data only, step-up and honest states', () => {
  assert.equal(copy['acct.exportSend'], 'نزّل بياناتي');
  for (const key of ['acct.exportTitle', 'acct.exportSub', 'acct.exportHelpQ',
    'acct.exportHelpA', 'acct.exportHelpB', 'acct.exportPassword',
    'acct.exportBusy', 'acct.exportDone', 'acct.exportTruncated',
    'acct.exportStepUp', 'acct.exportRate', 'acct.exportFailed']) {
    assert.ok(copy[key], key);
    assert.ok(app.includes(key), key);
  }
  assert.match(copy['acct.exportHelpQ'], /^؟/);
  // Same server route as legacy, password only as the step-up header,
  // cleared after use, never stored.
  assert.match(app, /fetch\('\/api\/me\/export'/);
  assert.match(app, /headers\['x-current-password'\] = s\.exportPassword/);
  assert.match(app, /s\.exportPassword = '';/);
  assert.ok(!/localStorage[^\n]*exportPassword/.test(app));
  // Downloads only when the file is the signed-in account's own, and
  // says so when the server capped it instead of pretending complete.
  assert.match(app, /String\(data\.account\.id\) !== String\(currentUser\.id\)/);
  assert.match(app, /data\.exportMeta && data\.exportMeta\.truncated/);
  assert.match(app, /link\.download = 'ingobia-my-data\.json'/);
  assert.match(app, /code === 'step_up_required'/);
  assert.match(app, /result\.res\.status === 429/);
  assert.match(app, /id="acctExportSend"/);
  assert.match(app, /id="acctExportPassword"/);
});

test('v2 PWA install: manifest, service worker, honest button', () => {
  assert.equal(manifest.id, '/v2/');
  assert.equal(manifest.start_url, '/v2/');
  assert.equal(manifest.scope, '/v2/');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.dir, 'rtl');
  assert.equal(manifest.lang, 'ar');
  const sizes = manifest.icons.map((icon) => `${icon.sizes}:${icon.purpose}`);
  assert.ok(sizes.includes('192x192:any'));
  assert.ok(sizes.includes('512x512:any'));
  assert.ok(sizes.includes('512x512:maskable'));
  for (const icon of manifest.icons) {
    assert.ok(fs.existsSync(path.join(root, 'public', icon.src)), icon.src);
  }
  assert.match(index, /<link rel="manifest" href="\/v2\/manifest\.webmanifest">/);
  assert.match(index, /apple-touch-icon/);
  assert.match(index, /apple-mobile-web-app-capable/);
  // Button starts hidden and only a real browser offer reveals it;
  // installed/unsupported states get words, not a fake button.
  assert.match(index, /id="installBtn" type="button" hidden/);
  assert.match(app, /installBtn\.hidden = !deferredInstall/);
  assert.match(app, /addEventListener\('beforeinstallprompt'/);
  assert.match(app, /addEventListener\('appinstalled'/);
  assert.match(app, /action\.installIos/);
  assert.match(app, /action\.installManual/);
  assert.match(app, /action\.installDismissed/);
  assert.match(app, /display-mode: standalone/);
  assert.match(app, /serviceWorker\.register\('\/sw\.js', \{ updateViaCache: 'none' \}\)/);
  // The shared worker precaches and serves the v2 shell offline, and
  // never touches the API (export included).
  for (const shellPath of ['/v2/index.html', '/v2/app.js', '/v2/copy.js',
    '/v2/styles.css', '/v2/manifest.webmanifest']) {
    assert.ok(sw.includes(`'${shellPath}'`), shellPath);
  }
  assert.match(sw, /'\/v2\/', '\/v2\/index\.html'/);
  assert.match(sw, /startsWith\('\/v2'\) \? '\/v2\/index\.html'/);
  assert.match(sw, /url\.pathname\.startsWith\('\/api\/'\)/);
  assert.match(headers, /\/v2\/manifest\.webmanifest/);
  // The web build must not mistake /v2/app.js for the legacy bundle.
  assert.match(buildWeb, /\(\?<!\[\\w\/-\]\)\\\/\(\?:assets\\\/app/);
});

test('Node export simulation: own file, stale session step-up, no leak', async () => {
  const dbPath = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-v2-export-')), 'test.sqlite');
  const server = createApp({ dbPath, allowDevAdminBootstrap: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (pathname, { method = 'GET', token, body, headers = {} } = {}) => {
    const response = await fetch(`${base}${pathname}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await response.text();
    let data;
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: response.status, headers: response.headers, data, text };
  };
  try {
    const me = await req('/api/auth/register', {
      method: 'POST',
      body: {
        role: 'customer', name: 'صاحب البيانات', phone: '01055554444',
        password: 'password123', gender: 'female',
      },
    });
    const other = await req('/api/auth/register', {
      method: 'POST',
      body: {
        role: 'captain', name: 'كابتن لا يظهر', phone: '01066667777',
        password: 'password123', gender: 'male',
        vehicleType: 'taxi', vehiclePlate: 'خفى 123',
      },
    });
    assert.equal(me.status, 201, JSON.stringify(me.data));
    assert.equal(other.status, 201, JSON.stringify(other.data));
    const saved = await req('/api/me/addresses', {
      method: 'POST', token: me.data.token,
      body: { label: 'بيتي', kind: 'home', address: 'شارع بيتي الخاص' },
    });
    assert.ok([200, 201].includes(saved.status), JSON.stringify(saved.data));

    // Guest gets nothing.
    const guest = await req('/api/me/export');
    assert.equal(guest.status, 401);

    // Fresh session: own account, orders and places; nobody else's
    // name, phone or plate, and no credential material.
    const fresh = await req('/api/me/export', { token: me.data.token });
    assert.equal(fresh.status, 200, fresh.text.slice(0, 300));
    assert.equal(fresh.headers.get('cache-control'), 'no-store');
    assert.match(fresh.headers.get('content-disposition') || '',
      /ingobia-my-data\.json/);
    assert.equal(fresh.data.account.id, me.data.user.id);
    assert.ok(Array.isArray(fresh.data.orders));
    assert.ok(fresh.data.savedAddresses.some(
      (row) => row.address === 'شارع بيتي الخاص'));
    for (const leaked of ['كابتن لا يظهر', '01066667777', 'خفى 123',
      'password_hash', 'token_hash']) {
      assert.equal(fresh.text.includes(leaked), false, `leaked ${leaked}`);
    }

    // Stale session alone is refused with the step-up code the v2 UI
    // explains; the account password header the UI sends opens it.
    const db = new DatabaseSync(dbPath);
    // Older than the 15-minute step-up window, still a live session.
    db.prepare('UPDATE sessions SET created_at=? WHERE user_id=?')
      .run(new Date(Date.now() - 60 * 60 * 1000).toISOString(), me.data.user.id);
    db.close();
    const stale = await req('/api/me/export', { token: me.data.token });
    assert.equal(stale.status, 401, stale.text.slice(0, 300));
    assert.equal(stale.data.code, 'step_up_required');
    const wrong = await req('/api/me/export', {
      token: me.data.token, headers: { 'x-current-password': 'wrong-pass' },
    });
    assert.equal(wrong.status, 401);
    const stepped = await req('/api/me/export', {
      token: me.data.token, headers: { 'x-current-password': 'password123' },
    });
    assert.equal(stepped.status, 200, stepped.text.slice(0, 300));
    assert.equal(stepped.data.account.id, me.data.user.id);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
