'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const app = read('public/app.js');
const nodeServer = read('src/server.js');
const worker = read('worker/src/index.js');
const registry = read('docs/team-code-registry/TEAM-CODE-REGISTRY.md');
const problems = read('docs/PROBLEMS-AND-SOLUTIONS.md');

test('Instinct install: quiet eligibility, 30-day deferral, manual profile path stays', () => {
  assert.match(app, /INSTALL_DEFER_MS = 30 \* 24 \* 60 \* 60 \* 1000/);
  assert.match(app, /INSTALL_MIN_VISITS = 3/);
  assert.match(app, /order\.status === 'completed'/);
  assert.match(app, /تحب تضيف انجوبيا على الشاشة؟/);
  assert.match(app, /data-action="install-app">ضيفه</);
  assert.match(app, /data-action="dismiss-install"[^>]*>مش دلوقتي</);
  assert.doesNotMatch(app, /ingobia_install_dismissed', '1'/, 'deferral is dated, never permanent');
  assert.match(app, /function installCard\(\)/, 'user-initiated install help remains in profile');
});

test('Instinct update: server floor decides required; optional defers a day; drafts flush first', () => {
  assert.match(app, /state\.config\?\.clientUpdate\?\.minimumSupportedVersion/);
  assert.match(app, /compareClientVersions\(CLIENT_VERSION, minimum\) === -1 \? 'required' : 'optional'/);
  assert.match(app, /UPDATE_DEFER_MS = 24 \* 60 \* 60 \* 1000/);
  assert.match(app, /لازم تحدّث انجوبيا عشان تكمل/);
  assert.match(app, /النسخة دي ما بقتش تقدر تكمل مع الخدمة\. طلباتك ومسوداتك المحفوظة مش هتتأثر/);
  const apply = app.slice(app.indexOf('async function applyPwaUpdate()'), app.indexOf('function registerServiceWorker()'));
  assert.ok(apply.indexOf('flushDraftsForUpdate()') < apply.indexOf("postMessage({ type: 'SKIP_WAITING' })"));
  assert.match(app, /function flushDraftsForUpdate\(\)[\s\S]*syncDraftFromForm\(\)[\s\S]*saveDraft\(\);[\s\S]*saveSupportNewDraft\(\);/);
  assert.doesNotMatch(app, /100% آمن|تحديث بياخد لحظة|هياخد لحظة/);
});

test('Node and Worker publish the same server-decided update floors, optional by default', async () => {
  for (const source of [nodeServer, worker]) {
    assert.match(source, /minimumSupportedVersionCode/);
    assert.match(source, /ANDROID_MIN_SUPPORTED_VERSION_CODE/);
    assert.match(source, /clientUpdate/);
    assert.match(source, /MIN_SUPPORTED_CLIENT_VERSION/);
    assert.match(source, /minimumSupportedVersion: .*'0\.0'/);
  }
  const workerModule = await import(pathToFileURL(path.join(root, 'worker/src/index.js')).href);
  assert.deepEqual(workerModule.clientUpdateConfig({}), {
    latestVersion: '1.3',
    minimumSupportedVersion: '0.0',
  });
  assert.equal(workerModule.androidAppConfig({}).minimumSupportedVersionCode, 0);
  assert.deepEqual(
    workerModule.clientUpdateConfig({ APP_VERSION: '2.0', MIN_SUPPORTED_CLIENT_VERSION: '2.0' }),
    { latestVersion: '2.0', minimumSupportedVersion: '2.0' },
  );
  assert.equal(
    workerModule.androidAppConfig({ ANDROID_MIN_SUPPORTED_VERSION_CODE: '5' }).minimumSupportedVersionCode,
    5,
  );
});

test('Instinct install/update slice is registered with its prevention', () => {
  assert.match(registry, /Instinct install\/update/);
  assert.match(problems, /تثبيت وتحديث انجوبيا/);
});
