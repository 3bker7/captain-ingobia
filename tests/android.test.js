const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('Android direct APK project and notification architecture are real', () => {
  const pkg = JSON.parse(read('package.json'));
  const capacitor = JSON.parse(read('capacitor.config.json'));
  const manifest = read('android/app/src/main/AndroidManifest.xml');
  const variables = read('android/variables.gradle');
  const native = read('public/native-notifications.js');
  const buildScript = read('scripts/build-android-apk.sh');
  const appGradle = read('android/app/build.gradle');
  const docs = read('docs/ANDROID.md');
  const app = read('public/app.js');

  assert.equal(capacitor.appId, 'com.captainingobia.app');
  assert.equal(pkg.dependencies['@capacitor/android'], '8.7.2');
  assert.ok(pkg.dependencies['@capacitor/push-notifications']);
  assert.ok(pkg.dependencies['@capacitor/local-notifications']);
  assert.match(variables, /minSdkVersion = 24/);
  assert.match(variables, /compileSdkVersion = 36/);
  assert.match(manifest, /POST_NOTIFICATIONS/);
  assert.match(manifest, /default_notification_channel_id/);
  assert.match(native, /PushNotifications\.register/);
  assert.match(native, /\/api\/me\/push-devices/);
  assert.match(native, /LocalNotifications\.schedule/);
  assert.match(appGradle, /versionCode 3/);
  assert.match(appGradle, /versionName "1\.2"/);
  assert.match(appGradle, /INGOBIA_RELEASE_CREDENTIALS_FILE/);
  assert.match(appGradle, /ingobia-release\.keystore/);
  assert.match(appGradle, /signingConfigs\.release/);
  assert.doesNotMatch(appGradle, /storePassword\s+['"][^'"]+['"]\s*\n\s*keyAlias 'captain-ingobia'/);
  assert.match(buildScript, /assembleRelease/);
  assert.doesNotMatch(buildScript, /assembleDebug/);
  assert.match(buildScript, /apksigner.*verify/);
  assert.match(buildScript, /Android Debug/);
  assert.match(docs, /not.*Play\s+release/i);
  assert.match(docs, /debug-signed Captain Ingobia APK must uninstall/);
  assert.match(app, /نسخة تجريبية قديمة.*احذفها الأول/);
  assert.match(docs, /google-services\.json/);
  assert.match(read('android/.gitignore'), /google-services\.json/);
  const googleServicesPath = path.join(root, 'android/app/google-services.json');
  if (fs.existsSync(googleServicesPath)) {
    const googleServices = JSON.parse(fs.readFileSync(googleServicesPath, 'utf8'));
    assert.equal(googleServices.project_info?.project_id, 'captain-ingobia');
    assert.equal(googleServices.project_info?.project_number, '790278270089');
    assert.deepEqual(
      googleServices.client?.map((client) => client.client_info?.android_client_info?.package_name),
      ['com.captainingobia.app'],
    );
  }
});
