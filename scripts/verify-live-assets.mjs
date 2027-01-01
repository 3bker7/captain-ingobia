#!/usr/bin/env node
/**
 * Post-publish live asset verification (owner defect 2027-01-01).
 * A publish once shipped index+app+styles without the staff/admin lazy
 * chunks and with a stale service worker: the missing chunk URL
 * returned the SPA index HTML with HTTP 200 + immutable caching, so
 * "أدوات الإدارة ما اتحمّلتش" on the owner's phone while readiness
 * stayed green. This check fetches the live shell, follows every
 * hashed asset it references (index, app bundle lazy chunks, service
 * worker precache) and fails unless each one is served as real
 * JS/CSS — never HTML masquerading as a script.
 * Usage: node scripts/verify-live-assets.mjs [baseUrl]
 */
const base = (process.argv[2] || 'https://ingobia.pages.dev').replace(/\/$/, '');
const bust = `livecheck=${Date.now()}`;

async function fetchText(path) {
  const url = `${base}${path}${path.includes('?') ? '&' : '?'}${bust}`;
  const res = await fetch(url, { headers: { 'cache-control': 'no-cache' } });
  return { status: res.status, type: res.headers.get('content-type') || '', text: await res.text() };
}

const assetRefs = (text) => [...new Set([...text.matchAll(/\/assets\/[A-Za-z0-9._-]+\.min\.(?:js|css)/g)].map((m) => m[0]))];

const problems = [];
const checked = new Set();

async function checkAsset(path) {
  if (checked.has(path)) return '';
  checked.add(path);
  const { status, type, text } = await fetchText(path);
  const wantCss = path.endsWith('.css');
  const okType = wantCss ? type.includes('text/css') : /javascript|ecmascript/.test(type);
  if (status !== 200 || !okType || /^\s*<!doctype html/i.test(text)) {
    problems.push(`${path}: HTTP ${status}, content-type ${type || 'none'}${/^\s*<!doctype html/i.test(text) ? ' (HTML body — SPA fallback, file missing)' : ''}`);
    return '';
  }
  console.log(`ok ${path} (${type.split(';')[0]}, ${text.length} bytes)`);
  return text;
}

const index = await fetchText('/');
if (index.status !== 200) problems.push(`/: HTTP ${index.status}`);
const indexAssets = assetRefs(index.text);
if (!indexAssets.length) problems.push('/: no hashed assets referenced');
let appText = '';
for (const path of indexAssets) {
  const text = await checkAsset(path);
  if (/\/app\.[a-f0-9]+\.min\.js$/.test(path)) appText = text;
}
// Lazy chunks referenced only from inside the app bundle (staff/admin/legal).
for (const path of assetRefs(appText)) await checkAsset(path);
// Service worker precache must reference the same generation of assets.
const sw = await fetchText('/sw.js');
if (sw.status !== 200) problems.push(`/sw.js: HTTP ${sw.status}`);
for (const path of assetRefs(sw.text)) await checkAsset(path);
const swApp = assetRefs(sw.text).find((p) => /\/app\./.test(p));
const indexApp = indexAssets.find((p) => /\/app\./.test(p));
if (swApp && indexApp && swApp !== indexApp) {
  problems.push(`service worker precaches ${swApp} but index loads ${indexApp} (mixed generations)`);
}
for (const path of ['/api/readiness', '/api/config']) {
  const { status } = await fetchText(path);
  if (status !== 200) problems.push(`${path}: HTTP ${status}`);
  else console.log(`ok ${path} (200)`);
}

if (problems.length) {
  console.error(`FAIL live asset verification (${base}):\n- ${problems.join('\n- ')}`);
  process.exit(1);
}
console.log(`PASS live asset verification: ${checked.size} assets consistent at ${base}`);
