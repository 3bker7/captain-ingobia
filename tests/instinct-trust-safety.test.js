'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const app = read('public/app.js');
const sw = read('public/sw.js');
const redirects = read('public/_redirects');
const registry = read('docs/team-code-registry/TEAM-CODE-REGISTRY.md');

const trustView = app.slice(app.indexOf('function trustView()'), app.indexOf('function accountDeletionView()'));

test('Instinct trust/safety: every literal internal link resolves to a real route or file', () => {
  const routes = new Set(['/privacy', '/customer-terms', '/captain-guide', '/trust', '/account-deletion']);
  for (const route of routes) {
    assert.ok(redirects.includes(`${route} `), `missing redirect for ${route}`);
    assert.ok(app.includes(`'${route}':`), `missing public route view for ${route}`);
  }
  const hrefs = [...app.matchAll(/href="(\/[^"$]*)"/g)].map((m) => m[1]);
  assert.ok(hrefs.length > 0);
  for (const href of new Set(hrefs)) {
    if (routes.has(href)) continue;
    assert.ok(fs.existsSync(path.join(root, 'public', href)), `broken internal link: ${href}`);
  }
  // No external links on the public face to break or leak to.
  assert.doesNotMatch(trustView, /https?:\/\//);
});

test('Instinct trust/safety: every data-view target has a renderer', () => {
  const viewsBlock = app.slice(app.indexOf('const views = {'), app.indexOf('};', app.indexOf('const views = {')));
  const renderers = new Set([...viewsBlock.matchAll(/(\w+):/g)].map((m) => m[1]));
  const targets = [...app.matchAll(/data-view="([A-Za-z]+)"/g)].map((m) => m[1]);
  assert.ok(targets.length > 0);
  for (const target of new Set(targets)) {
    assert.ok(renderers.has(target), `data-view without renderer: ${target}`);
  }
  assert.match(trustView, /data-view="support"/, 'trust page must reach the real support channel');
  assert.match(app, /function supportView\(\) \{\s*if \(!state\.user\) return authView\(\);/);
});

test('Instinct trust/safety: no absolute promise, limits stated plainly', () => {
  for (const banned of ['100%', '١٠٠٪', 'آمن تمامًا', 'أمان مضمون', 'سلامة مضمونة',
    'تعويض مضمون', 'تأمين شامل', 'رد فوري', 'في أي وقت']) {
    assert.ok(!trustView.includes(banned), `absolute promise on trust page: ${banned}`);
  }
  assert.match(trustView, /ليست وعدًا بنتيجة/);
  assert.match(trustView, /هدف مش وعد بموعد أو نتيجة/);
  assert.match(trustView, /مفيش وسيلة إلكترونية بلا مخاطر تمامًا/);
  assert.match(trustView, /ما تديش كود التأكيد إلا بعد الاستلام أو الوصول/);
  assert.match(trustView, /بلّغ من الطلب لو حصلت مشكلة/);
});

test('Instinct trust/safety: account deletion needs typed phrase then explicit confirm', () => {
  assert.match(app, /اكتب «حذف حسابي» للتأكيد/);
  assert.match(app, /قد تبقى سجلات الطلبات والمال والتدقيق/);
  const handler = app.slice(app.indexOf("form.id === 'delete-account-form'"));
  const confirmAt = handler.indexOf('confirm(');
  const apiAt = handler.indexOf("api('/api/me/delete-account'");
  assert.ok(confirmAt >= 0 && apiAt > confirmAt, 'confirm must precede the delete request');
  assert.match(handler, /مش هتقدر ترجع الحساب بعد الحذف/);
  assert.match(handler, /قد تفضل من غير بيانات هويتك/);
});

test('Instinct trust/safety: trust text renders offline from the cached shell', () => {
  assert.match(sw, /CORE_SHELL = \[[^\]]*\/assets\/app\.[a-f0-9]{12}\.min\.js/);
  for (const route of ['/privacy', '/customer-terms', '/captain-guide', '/trust', '/account-deletion']) {
    assert.ok(sw.includes(`'${route}'`), `legal route not precached: ${route}`);
  }
  const boot = app.slice(app.indexOf('async function boot()'));
  assert.ok(boot.indexOf('render(false)') < boot.indexOf("api('/api/config')"),
    'first render (incl. legal text) must not wait on the network');
  // SLA copy has a local fallback, so the page is complete without config.
  assert.match(trustView, /complaintSlaHours \|\| 72/);
  assert.match(app, /connection-banner/);
});

test('Instinct trust/safety: contribution is registered', () => {
  assert.ok(registry.includes('instinct-trust-safety.test.js'));
});
