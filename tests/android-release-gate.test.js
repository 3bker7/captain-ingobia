'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('Android release baseline pins published versionCode and signer certificate', () => {
  const baseline = JSON.parse(read('android/release-baseline.json'));
  assert.equal(baseline.applicationId, 'com.captainingobia.app');
  assert.ok(Number.isInteger(baseline.publishedVersionCode) && baseline.publishedVersionCode >= 1);
  // Public certificate fingerprint of the approved release signer.
  // Changing the signing key must be a deliberate, reviewed edit here.
  assert.equal(
    baseline.signerCertificateSha256,
    'f2bdfb26b5ca4c01b7c7e220d198e0d35381e6ed2c9047c1d9c903d8d0aac1fa',
  );
  const gradle = read('android/app/build.gradle');
  const versionCode = Number(gradle.match(/versionCode (\d+)/)?.[1]);
  assert.ok(versionCode >= baseline.publishedVersionCode, 'Gradle versionCode below published baseline');
  assert.match(read('scripts/check-version.mjs'), /release-baseline\.json/);
});

test('APK build verifies staged copy and signer pin before replacing published APK', () => {
  const script = read('scripts/build-android-apk.sh');
  const syntax = spawnSync('bash', ['-n', path.join(root, 'scripts/build-android-apk.sh')], { encoding: 'utf8' });
  assert.equal(syntax.status, 0, syntax.stderr);

  // versionCode increase is refused before SDK work / Capacitor sync.
  const gate = script.indexOf('is not greater than published');
  assert.ok(gate > -1 && gate < script.indexOf('npx cap sync android'), 'versionCode gate runs before sync');
  assert.match(script, /BASELINE_CERT_SHA256/);

  // The built APK is staged and verified; nothing copies the raw build
  // output over the published download.
  assert.doesNotMatch(script, /cp "\$SOURCE_APK" "\$APK_PUBLIC"/);
  assert.doesNotMatch(script, /cp "\$SOURCE_APK" docs\/download/);
  const verify = script.indexOf('apksigner" verify --verbose --print-certs "$APK_STAGED"');
  const install = script.indexOf('mv "$APK_INSTALL_TMP" "$APK_PUBLIC"');
  assert.ok(verify > -1 && install > verify, 'apksigner verify on staged APK precedes install');
  assert.match(script, /signer certificate does not match the approved pin/);
  assert.match(script, /does not increase over the APK it would replace/);
  // Explicit refusals (exit 1) also restore the previous APK: EXIT trap,
  // not only ERR.
  assert.match(script, /trap restore_on_failure EXIT/);
  // Baseline advances only in the same script after a verified install.
  assert.ok(script.indexOf('baseline.publishedVersionCode =') > install);
});

test('Android location is foreground-only and backup stays off', () => {
  const manifest = read('android/app/src/main/AndroidManifest.xml');
  assert.match(manifest, /ACCESS_COARSE_LOCATION/);
  assert.match(manifest, /ACCESS_FINE_LOCATION/);
  assert.doesNotMatch(manifest, /ACCESS_BACKGROUND_LOCATION/);
  assert.match(manifest, /android:allowBackup="false"/);
  assert.match(manifest, /android:dataExtractionRules="@xml\/data_extraction_rules"/);
  assert.match(manifest, /android:fullBackupContent="@xml\/backup_rules"/);
});

test('CI builds, lints and unit-tests Android debug without release secrets', () => {
  const ci = read('.github/workflows/ci.yml');
  assert.match(ci, /^ {2}android:$/m);
  assert.match(ci, /testDebugUnitTest lintDebug assembleDebug/);
  assert.doesNotMatch(ci, /assembleRelease/, 'CI must not build a release APK');
  assert.doesNotMatch(ci, /google-services\.json/, 'CI must not need the gitignored Firebase config');
  for (const match of ci.matchAll(/uses: ([^\s]+)/g)) {
    assert.match(match[1], /@[0-9a-f]{40}$/, `${match[1]} not SHA-pinned`);
  }
});
