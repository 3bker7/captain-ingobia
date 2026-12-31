#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const configPath = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.join(root, 'android', 'app', 'google-services.json');
const expectedPackage = process.argv[3] || 'com.captainingobia.app';

function fail(message) {
  // Never echo the file contents: google-services.json is client
  // configuration, but release logs still do not need its keys/IDs.
  console.error(`Android release blocked: ${message}`);
  process.exit(1);
}

if (!fs.existsSync(configPath)) {
  fail(`google-services.json is missing at ${path.relative(root, configPath) || configPath}; `
    + `download the Firebase Android config for ${expectedPackage} before a release build.`);
}

let config;
try {
  config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
} catch {
  fail('google-services.json is not valid JSON; download it again from Firebase.');
}

const packages = Array.isArray(config?.client)
  ? config.client
    .map((client) => client?.client_info?.android_client_info?.package_name)
    .filter((packageName) => typeof packageName === 'string' && packageName)
  : [];

if (!packages.includes(expectedPackage)) {
  fail(`google-services.json has no Android client for ${expectedPackage}; `
    + 'the Firebase file belongs to a different package/app.');
}

console.log(`google-services.json OK for ${expectedPackage}.`);
