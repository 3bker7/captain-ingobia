const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/styles.css'), 'utf8');

test('current home shows a clear entry to the new look', () => {
  assert.match(app, /class="new-look-banner" href="\/v2\/"/);
  assert.match(app, /جرّب الشكل الجديد/);
  // home only, never on the auth screen, and no SPA data-view interception
  assert.match(app, /!authScreen && state\.view === 'home' \? `<a class="new-look-banner"/);
  assert.doesNotMatch(app, /new-look-banner"[^>]*data-view/);
});

test('new look banner is prominent and touchable', () => {
  assert.match(css, /\.new-look-banner\{[^}]*background:var\(--primary\)/);
  assert.match(css, /\.new-look-go\{[^}]*min-height:44px/);
});

test('install wording is ثبّت التطبيق, never على الشاشة', () => {
  assert.match(app, /<b>ثبّت التطبيق<\/b>/);
  assert.match(app, /data-action="install-app">ثبّت<\/button>/);
  assert.doesNotMatch(app, /تحب تضيف انجوبيا على الشاشة/);
});
