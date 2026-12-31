'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

test('publish manifest rejects local and secret files', async () => {
  const { forbiddenPublishPaths } = await import('../scripts/check-publish-manifest.mjs');
  assert.deepEqual(forbiddenPublishPaths([
    { path: 'public/app.js' },
    { path: 'android/local.properties' },
    { path: '.env' },
    { path: '.env.example' },
    { path: 'release.keystore' },
    { path: 'android/app/google-services.json' },
  ]), ['android/local.properties', '.env', 'release.keystore', 'android/app/google-services.json']);
});
