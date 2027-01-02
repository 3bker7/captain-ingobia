'use strict';
// v2 APK update slice: the current site banners a native update from
// server config, v2 had none. Current build comes from the device
// (Capacitor App.getInfo), latest/minimum/download only from
// /api/config androidApp; no version or link is written in v2, no
// auto-download, optional deferral is one day on the same storage
// keys as the current site, and a server floor above the installed
// build makes it required and undeferrable.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../src/server');

const root = path.join(__dirname, '..');
const copy = require(path.join(root, 'public/v2/copy.js'));
const app = fs.readFileSync(path.join(root, 'public/v2/app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/v2/styles.css'), 'utf8');
const index = fs.readFileSync(path.join(root, 'public/v2/index.html'), 'utf8');
const parity = fs.readFileSync(path.join(root, 'docs/V2-PARITY-AUDIT-AR.md'), 'utf8');

test('v2 APK update UI: native only, server-decided, honest states', () => {
  const block = app.slice(app.indexOf('function isNativeApp()'),
    app.indexOf("document.getElementById('captainBtn')"));
  // Native gate + device current build + existing config route only.
  assert.match(block, /isNativePlatform/);
  assert.match(block, /Plugins\.App/);
  assert.match(block, /getInfo\(\)/);
  assert.ok(block.includes("fetch('/api/config'"));
  assert.ok(app.includes('loadApkUpdate(config)'));
  // No invented version or download link in v2.
  assert.ok(!block.includes('ingobia.pages.dev/download'));
  assert.ok(!/'1\.3'|"1\.3"/.test(block));
  // Same deferral keys as the current site, one day, optional only.
  assert.ok(block.includes("'ingobia_update_dismissed_version'"));
  assert.ok(block.includes("'ingobia_update_deferred_until'"));
  assert.match(block, /24 \* 60 \* 60 \* 1000/);
  assert.match(block, /required \? '' :/);
  // User tap only: an anchor, never a programmatic download.
  assert.match(block, /<a class="big-btn" href="/);
  assert.ok(!/\.click\(\)|location\.href\s*=/.test(block));
  // Honest loading / failure / up-to-date, help «؟», retry.
  assert.match(copy['apkUpdate.loading'], /جاري التحميل، يرجى الانتظار/);
  assert.match(copy['apkUpdate.errorSub'], /مش معناه إن نسختك محدثة/);
  assert.match(copy['apkUpdate.upToDate'], /مفيش تحديث جديد/);
  assert.match(copy['apkUpdate.helpA'], /مفيش تنزيل لوحده/);
  assert.match(copy['apkUpdate.helpB'], /لو التحديث لازم مش هيتأجل/);
  assert.ok(block.includes('apkUpdateRetry'));
  assert.ok(block.includes('apkUpdateLater'));
  // On home, after the active order, before marketing.
  assert.ok(index.indexOf('id="activeOrderRegion"') <
    index.indexOf('id="apkUpdateRegion"'));
  assert.ok(index.indexOf('id="apkUpdateRegion"') <
    index.indexOf('data-copy="home.previewNote"'));
  // Touch targets >= 48px.
  assert.match(css, /\.apk-update \.retry-btn\{min-height:48px\}/);
  assert.match(css, /\.apk-update \.offer-actions \.big-btn[^{]*\{min-height:52px\}/);
  assert.match(parity, /تنبيه تحديث APK داخل الجديدة: موجود/);

  // Execute the real decision function from the shipped source.
  const decisionSource = block.slice(block.indexOf('function apkVersionCode'),
    block.indexOf('function apkHelpHtml'));
  const decide = new Function(`${decisionSource}; return apkUpdateDecision;`)();
  const server = {
    latestVersionCode: 5, latestVersionName: '1.4',
    minimumSupportedVersionCode: 0,
    downloadUrl: 'https://ingobia.pages.dev/download/captain-ingobia.apk',
  };
  const now = 1_000_000;
  assert.equal(decide(4, server, 0, 0, now).kind, 'optional');
  assert.equal(decide(4, server, 5, now + 1000, now).kind, 'deferred');
  assert.equal(decide(4, server, 5, now - 1000, now).kind, 'optional');
  // A server floor above the installed build overrides any deferral.
  assert.equal(decide(4, { ...server, minimumSupportedVersionCode: 5 },
    5, now + 1000, now).kind, 'required');
  assert.equal(decide(5, server, 0, 0, now).kind, 'upToDate');
  assert.equal(decide(6, server, 0, 0, now).kind, 'upToDate');
  // Invalid server data never becomes a download button.
  assert.equal(decide(4, { ...server, downloadUrl: 'http://x.test/a.apk' },
    0, 0, now).kind, 'invalid');
  assert.equal(decide(4, { ...server, downloadUrl: 'javascript:alert(1)' },
    0, 0, now).kind, 'invalid');
  assert.equal(decide(4, { ...server, latestVersionName: '<b>1.4</b>' },
    0, 0, now).kind, 'invalid');
  assert.equal(decide(4, { ...server, minimumSupportedVersionCode: 6 },
    0, 0, now).kind, 'invalid');
  assert.equal(decide(0, server, 0, 0, now).kind, 'invalid');
  assert.equal(decide(4, null, 0, 0, now).kind, 'invalid');
  assert.equal(decide(4, { ...server, latestVersionCode: 4,
    minimumSupportedVersionCode: 5 }, 0, 0, now).kind, 'invalid');
});

const OVERRIDES = {
  ANDROID_LATEST_VERSION_CODE: '5',
  ANDROID_LATEST_VERSION_NAME: '1.4',
  ANDROID_MIN_SUPPORTED_VERSION_CODE: '5',
  ANDROID_DOWNLOAD_URL: 'https://ingobia.pages.dev/download/captain-ingobia.apk',
};

function assertAndroidConfig(data) {
  assert.deepEqual(data.androidApp, {
    latestVersionCode: 5,
    latestVersionName: '1.4',
    minimumSupportedVersionCode: 5,
    downloadUrl: 'https://ingobia.pages.dev/download/captain-ingobia.apk',
  });
}

test('v2 APK update server: Node config publishes the update rule', async (t) => {
  const saved = {};
  for (const [key, value] of Object.entries(OVERRIDES)) {
    saved[key] = process.env[key];
    process.env[key] = value;
  }
  t.after(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-v2-apk-'));
  const server = createApp({
    dbPath: path.join(dir, 'test.sqlite'), allowDevAdminBootstrap: true,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api/config`);
  assert.equal(res.status, 200);
  assertAndroidConfig(await res.json());
});

test('v2 APK update server: Worker config publishes the same rule', async () => {
  const worker = (await import('../worker/src/index.js')).default;
  const { DatabaseSync } = require('node:sqlite');
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8'));
  const wrap = (sql, params = []) => {
    const stmt = sqlite.prepare(sql);
    return {
      bind(...next) { return wrap(sql, next); },
      async run() { const r = stmt.run(...params); return { meta: { changes: Number(r.changes) } }; },
      async first() { return stmt.get(...params) || null; },
      async all() { return { results: stmt.all(...params) }; },
    };
  };
  const env = {
    DB: {
      prepare: (sql) => wrap(sql),
      async batch(statements) {
        sqlite.exec('BEGIN');
        try {
          const results = [];
          for (const statement of statements) results.push(await statement.run());
          sqlite.exec('COMMIT');
          return results;
        } catch (error) { sqlite.exec('ROLLBACK'); throw error; }
      },
    },
    ADMIN_EMAIL: 'admin@v2apk.test',
    ADMIN_PASSWORD: 'AdminPass123!',
    ...OVERRIDES,
  };
  const res = await worker.fetch(
    new Request('https://api.example.com/api/config'), env, { waitUntil() {} });
  assert.equal(res.status, 200);
  assertAndroidConfig(await res.json());
});
