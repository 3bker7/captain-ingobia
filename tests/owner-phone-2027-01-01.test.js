'use strict';

/*
 * Owner phone defects 2027-01-01 14:53 (Brave, live site):
 * 1) «أدوات الإدارة ما اتحمّلتش» — the published app bundle referenced
 *    staff/admin lazy chunks that were never published; the missing
 *    URL returned SPA index HTML with HTTP 200 + immutable caching.
 *    Prevention: every asset referenced by index/app-bundle/sw exists
 *    on disk as real JS/CSS, generations match, lazy loaders use a
 *    cache-busting query so a poisoned URL is never refetched, and a
 *    real 404.html stops HTML masquerading as a script.
 * 2) Terms-update card: version strings broke across lines in narrow
 *    flex columns. Each document is now a full-width row, version
 *    nowrap, accept is a wide button below.
 * 3) Order card waiting 21h: unclear «حد الحاجة/الكابتن» labels and
 *    no stale-waiting explanation. Labels now say what the money is,
 *    and an old waiting order explains itself with existing exits.
 * Behavioural parts run the real app.js against the real local API.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createApp } = require('../src/server');
const { launchApp } = require('./helpers/e2e-harness');

const root = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const assetRefs = (text) => [...new Set([...text.matchAll(/\/assets\/[A-Za-z0-9._-]+\.min\.(?:js|css)/g)].map((m) => m[0]))];

test('every referenced hashed asset exists as real JS/CSS, one generation', () => {
  const index = read('public/index.html');
  const sw = read('public/sw.js');
  const indexAssets = assetRefs(index);
  assert.ok(indexAssets.length >= 2, 'index references app+styles');
  const appPath = indexAssets.find((p) => /\/app\./.test(p));
  assert.ok(appPath, 'index references the app bundle');
  const appBundle = read(`public${appPath}`);
  const all = new Set([...indexAssets, ...assetRefs(appBundle), ...assetRefs(sw)]);
  for (const asset of all) {
    const file = path.join(root, 'public', asset);
    assert.ok(fs.existsSync(file), `${asset} referenced but missing on disk (publish would break it live)`);
    const body = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(body, /^\s*<!doctype html/i, `${asset} must be JS/CSS, not HTML`);
  }
  // Lazy chunks the owner hit: staff + admin-legacy + legal all present.
  for (const kind of ['staff', 'admin-legacy', 'legal']) {
    assert.ok([...all].some((p) => p.includes(`/${kind}.`)), `${kind} chunk referenced`);
  }
  // Service worker precaches the same app generation the index loads.
  const swApp = assetRefs(sw).find((p) => /\/app\./.test(p));
  assert.equal(swApp, appPath, 'sw/index app generation mismatch');
  // Loaders cache-bust so an immutable-poisoned chunk URL is not reused.
  for (const kind of ['staff', 'admin-legacy', 'legal']) {
    assert.match(appBundle, new RegExp(`/assets/${kind}\\.[a-f0-9]+\\.min\\.js\\?r=2`), `${kind} loader cache-bust`);
  }
  // A real 404 page: missing files must not return index HTML as 200.
  assert.match(read('public/404.html'), /الصفحة دي مش موجودة/);
  // Post-publish live verification script exists and checks content type.
  const verify = read('scripts/verify-live-assets.mjs');
  assert.match(verify, /SPA fallback/);
  assert.match(verify, /mixed generations/);
});

test('consent card: full-width document rows, version never wraps', () => {
  const app = read('public/app.js');
  const css = read('public/styles.css');
  assert.match(app, /class="consent-docs"/);
  assert.match(app, /class="btn light consent-doc"/);
  assert.ok(app.includes('<bdi dir="ltr">${esc(version.replaceAll'), 'version in bdi');
  assert.match(app, /class="btn wide" data-action="accept-consent"/);
  assert.match(css, /\.consent-docs\{display:grid/);
  assert.match(css, /\.consent-doc small\{flex:none\}/);
  assert.ok(app.includes("replaceAll('-', '\\u2011')"), 'non-breaking hyphen in version');
  assert.match(css, /\.consent-doc\{justify-content:space-between/);
});

test('order money labels say what the money is; stale waiting explains itself', () => {
  const app = read('public/app.js');
  assert.doesNotMatch(app, /حد الحاجة <b>/);
  assert.match(app, /سعر الحاجة لحد <b>/);
  assert.match(app, /'أجرة الكابتن' : 'الأجرة'/);
  assert.match(app, /<small>أجرة الكابتن<\/small>/);
  assert.match(app, /function staleWaitingHtml\(order\)/);
  assert.match(app, /m >= 120/);
  assert.match(app, /الطلب مستني/);
  assert.match(app, /لسه مفيش كابتن اتختار/);
});

let server; let base; let customer; let admin;

async function req(pathname, { method = 'GET', token, body } = {}) {
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, data: await response.json().catch(() => ({})) };
}

test.before(async () => {
  server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  const reg = await req('/api/auth/register', {
    method: 'POST',
    body: { role: 'customer', name: 'عميل اختبار الهاتف', phone: '01088884001', password: 'password123', gender: 'male' },
  });
  assert.equal(reg.status, 201, JSON.stringify(reg.data));
  customer = reg.data;
  // Old purchase order still waiting for offers (21 hours), 200/110.
  const created = await req('/api/orders', {
    method: 'POST', token: customer.token,
    body: {
      type: 'purchase', details: 'طلب اختبار تشغيل', placeName: 'محل اختبار الإنتاج',
      pickupAddress: 'محل اختبار الإنتاج', dropoffAddress: 'الزقازيق',
      purchaseEstimate: 200, purchaseLimit: 200, proposedFare: 110,
    },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const old = new Date(Date.now() - 21 * 3600000).toISOString();
  server.db.prepare('UPDATE orders SET created_at=?, updated_at=? WHERE id=?')
    .run(old, old, created.data.order.id);
  // Terms update pending, like the owner's screenshot.
  server.db.prepare('DELETE FROM consent_records WHERE user_id=?').run(customer.user.id);
  const boot = await req('/api/auth/register', {
    method: 'POST',
    body: { role: 'customer', name: 'مدير اختبار الهاتف', phone: '01088884002', password: 'password123', gender: 'male' },
  });
  assert.equal(boot.status, 201, JSON.stringify(boot.data));
  server.db.prepare("UPDATE users SET role='admin', granted_roles='[\"admin\"]', active_role='admin' WHERE id=?")
    .run(boot.data.user.id);
  admin = boot.data;
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

test('customer home at 360px: consent rows + clear labels + stale notice', async () => {
  const ui = launchApp({ base, token: customer.token, width: 360 });
  await ui.settle(600);
  const text = ui.text();
  assert.match(text, /في تحديث للبنود محتاج موافقتك/);
  assert.ok(ui.document.querySelector('.consent-docs'), 'consent documents list');
  assert.ok(ui.document.querySelector('[data-action="accept-consent"]'), 'accept button');
  assert.match(text, /سعر الحاجة لحد 200 ج/);
  assert.match(text, /أجرة الكابتن 110 ج/);
  assert.doesNotMatch(text, /حد الحاجة/);
  assert.match(text, /الطلب مستني من 21 ساعة/);
  assert.match(text, /لسه مفيش كابتن اتختار/);
  assert.deepEqual(ui.audit('owner-phone/home'), []);
});

test('admin tools actually open at 360px (no failed-load card)', async () => {
  const ui = launchApp({ base, token: admin.token, width: 360 });
  await ui.settle(600);
  await ui.clickView('admin');
  await ui.settle(600);
  assert.doesNotMatch(ui.text(), /أدوات الإدارة ما اتحمّلتش/);
  assert.deepEqual(ui.audit('owner-phone/admin'), []);
});
