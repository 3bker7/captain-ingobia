'use strict';
// APK/install audit 2026-12-31: displayed download identity equals the
// served file, notification channels are separable, permissions stay
// at-need, and updates remain a manual user action.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const providers = require('../src/providers');

test('displayed APK version/size/date equal the served release file', () => {
  const baseline = JSON.parse(read('android/release-baseline.json'));
  for (const apkPath of ['public/download/captain-ingobia.apk', 'docs/download/captain-ingobia.apk']) {
    const bytes = fs.readFileSync(path.join(root, apkPath));
    assert.equal(bytes.length, baseline.publishedSizeBytes, apkPath);
    assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),
      baseline.publishedSha256, apkPath);
  }
  const sizeLabel = `${(baseline.publishedSizeBytes / 1_000_000).toFixed(1)} ميجابايت`;
  const dateLabel = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  }).format(new Date(`${baseline.publishedDate}T00:00:00Z`));
  const app = read('public/app.js');
  assert.ok(app.includes(`إصدار ${baseline.publishedVersionName} · ${sizeLabel} · ${dateLabel}`));
  // Honest install copy: Android warning explained, no safety promise,
  // no technical label on the user-facing button.
  assert.match(app, /تنزيل تطبيق أندرويد<\/a>/);
  assert.doesNotMatch(app, /تنزيل تطبيق أندرويد \(APK\)/);
  assert.match(app, /لو التحذير قال إن الملف ضار أو المصدر مختلف وقّف ومتثبّتش/);
  assert.doesNotMatch(app, /100% آمن|من غير أي تحذير|مش هيظهر تحذير/);
  // No stray debug APK beside the verified download.
  assert.equal(fs.existsSync(path.join(root, 'android/public/download/captain-ingobia.apk')), false);
});

test('publish guard rejects stray APKs outside the verified download paths', async () => {
  const { forbiddenPublishPaths } = await import('../scripts/check-publish-manifest.mjs');
  assert.deepEqual(forbiddenPublishPaths([
    { path: 'public/download/captain-ingobia.apk' },
    { path: 'docs/download/captain-ingobia.apk' },
    { path: 'android/public/download/captain-ingobia.apk' },
    { path: 'android/app/build/outputs/apk/debug/app-debug.apk' },
  ]), [
    'android/public/download/captain-ingobia.apk',
    'android/app/build/outputs/apk/debug/app-debug.apk',
  ]);
});

test('notification channels separate every category (Node + Worker)', async () => {
  const worker = await import('../worker/src/index.js');
  const expected = {
    orders: ['ingobia_orders', 'high', '10'],
    support: ['ingobia_support', 'normal', '5'],
    account: ['ingobia_account', 'normal', '5'],
    rewards: ['ingobia_rewards', 'normal', '5'],
    marketing: ['ingobia_marketing', 'normal', '5'],
  };
  for (const build of [providers.buildFcmHttpV1Message, worker.buildFcmHttpV1Message]) {
    for (const [category, [channel, priority, apnsPriority]] of Object.entries(expected)) {
      const message = build({ token: 't', category }).message;
      assert.equal(message.android.notification.channel_id, channel, category);
      assert.equal(message.android.priority, priority, category);
      assert.equal(message.apns.headers['apns-priority'], apnsPriority, category);
      assert.equal(message.android.notification.visibility, 'PRIVATE', category);
      assert.deepEqual(message.data, { type: 'update', category });
      assert.equal(message.notification.body, 'عندك تحديث جديد. افتح انجوبيا للتفاصيل.');
    }
  }
  const native = read('public/native-notifications.js');
  for (const channel of ['ingobia_orders', 'ingobia_support', 'ingobia_account', 'ingobia_rewards', 'ingobia_marketing']) {
    assert.match(native, new RegExp(channel));
  }
  assert.match(native, /visibility: 0/);
  assert.match(native, /isExactNotification: false/);
});

test('permissions are at-need and exact-alarm/boot permissions are removed', () => {
  const manifest = read('android/app/src/main/AndroidManifest.xml');
  assert.match(manifest, /ACCESS_FINE_LOCATION/);
  assert.match(manifest, /ACCESS_COARSE_LOCATION/);
  assert.doesNotMatch(manifest, /ACCESS_BACKGROUND_LOCATION/);
  assert.doesNotMatch(manifest, /android\.permission\.CAMERA/);
  assert.doesNotMatch(manifest, /REQUEST_INSTALL_PACKAGES/);
  assert.match(manifest, /SCHEDULE_EXACT_ALARM"[\s\S]{0,80}tools:node="remove"/);
  assert.match(manifest, /RECEIVE_BOOT_COMPLETED"[\s\S]{0,80}tools:node="remove"/);

  const native = read('public/native-notifications.js');
  // One shared Android notification permission, requested only in enable()
  // (the explicit tap), with a concrete settings path after denial.
  assert.equal((native.match(/requestPermissions\(\)/g) || []).length, 1);
  assert.match(native, /إعدادات الجهاز ← التطبيقات ← انجوبيا ← الإشعارات/);
  assert.match(native, /سمحت بالإشعارات؟ حاول تاني/);

  const app = read('public/app.js');
  assert.match(app, /navigator\.geolocation\.getCurrentPosition/);
  assert.match(app, /enableHighAccuracy: true/);
});

test('APK and PWA updates are manual, never silent', () => {
  const app = read('public/app.js');
  assert.match(app, /safeHttpsUrl\(update\.downloadUrl/);
  assert.match(app, />تنزيل التحديث<\/a>/);
  assert.match(app, /data-action="dismiss-update"/);
  assert.match(app, /applyButton\.addEventListener\('click', applyPwaUpdate\)/);
  assert.match(app, /if \(pwaUpdateApplying\) reloadForPwaUpdate\(\)/);
});
