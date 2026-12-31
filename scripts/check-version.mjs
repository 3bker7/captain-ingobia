// One release identity everywhere: package.json is the source of truth and
// the Worker, Wrangler vars, env example, Android versionName and the
// latest-APK defaults must all agree with it. BUILD_SHA is injected at
// deploy time (GitHub Actions passes github.sha to the Worker); this check
// only proves the wiring exists, never invents a SHA.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';

const read = (path) => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const pkg = JSON.parse(read('package.json'));
const lock = JSON.parse(read('package-lock.json'));
const version = pkg.version;
assert.match(version, /^\d+\.\d+(\.\d+)?$/, 'package version shape');
assert.equal(lock.version, version, 'package-lock root version drift');
assert.equal(lock.packages[''].version, version, 'package-lock packages[""] version drift');

const worker = read('worker/src/index.js');
assert.ok(worker.includes(`export const APP_VERSION = '${version}';`), 'worker APP_VERSION drift');
assert.ok(worker.includes(`latestVersionName: env.ANDROID_LATEST_VERSION_NAME || '${version}'`), 'worker Android latest name drift');
const server = read('src/server.js');
assert.ok(server.includes("require('../package.json').version"), 'Node must read version from package.json');
assert.ok(server.includes(`latestVersionName: process.env.ANDROID_LATEST_VERSION_NAME || '${version}'`), 'Node Android latest name drift');
assert.ok(read('worker/wrangler.toml').includes(`APP_VERSION = "${version}"`), 'wrangler APP_VERSION drift');
const envExample = read('.env.example');
assert.ok(envExample.includes(`APP_VERSION=${version}`), '.env.example APP_VERSION drift');
assert.ok(envExample.includes(`ANDROID_LATEST_VERSION_NAME=${version}`), '.env.example Android name drift');

const gradle = read('android/app/build.gradle');
const versionName = gradle.match(/versionName "([^"]+)"/)?.[1];
const versionCode = Number(gradle.match(/versionCode (\d+)/)?.[1]);
assert.equal(versionName, version, 'Android versionName drift');
assert.ok(Number.isInteger(versionCode) && versionCode > 0, 'Android versionCode missing');
assert.ok(envExample.includes(`ANDROID_LATEST_VERSION_CODE=${versionCode}`), '.env.example Android code drift');
assert.ok(server.includes(`ANDROID_LATEST_VERSION_CODE || ${versionCode}`), 'Node Android latest code drift');
assert.ok(worker.includes(`ANDROID_LATEST_VERSION_CODE || ${versionCode}`), 'worker Android latest code drift');

// Published-APK baseline: Gradle may equal it (that APK is the published
// one) or exceed it (next release prepared), never go below it. The build
// script additionally refuses to build at or below the baseline and pins
// the signer certificate recorded here.
const baseline = JSON.parse(read('android/release-baseline.json'));
assert.equal(baseline.applicationId, 'com.captainingobia.app', 'baseline applicationId drift');
assert.ok(gradle.includes(`applicationId ${baseline.applicationId}`) || gradle.includes(`expectedApplicationId = '${baseline.applicationId}'`), 'Gradle applicationId drift from baseline');
assert.ok(Number.isInteger(baseline.publishedVersionCode) && baseline.publishedVersionCode >= 1, 'baseline publishedVersionCode missing');
assert.ok(versionCode >= baseline.publishedVersionCode, 'Android versionCode below published baseline');
if (versionCode === baseline.publishedVersionCode) {
  assert.equal(versionName, baseline.publishedVersionName, 'published versionName drift at baseline versionCode');
}
assert.match(baseline.signerCertificateSha256, /^[0-9a-f]{64}$/, 'baseline signer certificate pin shape');

// Displayed download identity must equal the file actually served:
// version, rounded size and date on the install card are checked against
// the baseline, and both APK copies against its recorded size/SHA-256.
assert.ok(Number.isInteger(baseline.publishedSizeBytes) && baseline.publishedSizeBytes > 0,
  'baseline publishedSizeBytes missing');
assert.match(baseline.publishedDate || '', /^\d{4}-\d{2}-\d{2}$/, 'baseline publishedDate shape');
assert.match(baseline.publishedSha256 || '', /^[0-9a-f]{64}$/, 'baseline publishedSha256 shape');
for (const apkPath of ['public/download/captain-ingobia.apk', 'docs/download/captain-ingobia.apk']) {
  const bytes = fs.readFileSync(new URL(`../${apkPath}`, import.meta.url));
  assert.equal(bytes.length, baseline.publishedSizeBytes, `${apkPath} size drift from baseline`);
  assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),
    baseline.publishedSha256, `${apkPath} SHA-256 drift from baseline`);
}
assert.ok(read('public/download/captain-ingobia.apk.sha256')
  .startsWith(`${baseline.publishedSha256}  `), 'APK .sha256 file drift from baseline');
const sizeLabel = `${(baseline.publishedSizeBytes / 1_000_000).toFixed(1)} ميجابايت`;
const dateLabel = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
  day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
}).format(new Date(`${baseline.publishedDate}T00:00:00Z`));
assert.ok(read('public/app.js').includes(
  `إصدار ${baseline.publishedVersionName} · ${sizeLabel} · ${dateLabel}`),
  'install card version/size/date drift from published APK baseline');

// BUILD_SHA wiring: both runtimes expose it, deploy injects the exact SHA.
assert.ok(server.includes('process.env.BUILD_SHA'), 'Node BUILD_SHA wiring missing');
assert.ok(worker.includes('env.BUILD_SHA'), 'Worker BUILD_SHA wiring missing');
const deploy = read('.github/workflows/deploy-cloudflare-pages.yml');
assert.ok(deploy.includes('BUILD_SHA:${{ github.sha }}'), 'deploy must inject BUILD_SHA from github.sha');
assert.ok(deploy.includes(`APP_VERSION:${version}`), 'deploy APP_VERSION drift');

console.log(`version check ok: ${version} (Android versionCode ${versionCode}), BUILD_SHA wired`);
