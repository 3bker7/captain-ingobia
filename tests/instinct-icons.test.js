const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/styles.css'), 'utf8');
const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
const registry = fs.readFileSync(path.join(root, 'docs/team-code-registry/TEAM-CODE-REGISTRY.md'), 'utf8');

test('Instinct icons: one 24/stroke-2 family, decorative hidden, standalone named', () => {
  assert.match(app, /viewBox="0 0 24 24"[^>]*stroke-width="2"/);
  assert.match(css, /^\.icon\{width:24px;height:24px/m);
  assert.match(app, /label \? `role="img" aria-label="\$\{esc\(label\)\}"` : 'aria-hidden="true" focusable="false"'/);
  // Unknown names must not silently become "home" and change meaning.
  assert.match(app, /\$\{icons\[name\] \|\| icons\.alert\}/);
  assert.doesNotMatch(app, /icons\[name\] \|\| icons\.home/);
  // Icon-only controls carry their own accessible names.
  assert.match(app, /data-action="toggle-theme" aria-label="\$\{label\}"/);
  assert.match(app, /data-view="notifications" aria-label="الإشعارات/);
  assert.match(app, /data-action="create-back" aria-label="رجوع"/);
  assert.match(app, /data-action="clear-home-search" aria-label="مسح البحث"/);
  // Search fields beside decorative icons are named, not placeholder-only.
  for (const label of ['بحث محادثات الدعم', 'بحث المستخدمين', 'بحث الصلاحيات', 'بحث الكباتن لرسومهم']) {
    assert.match(app, new RegExp(`aria-label="${label}"`));
  }
});

test('Instinct icons: RTL direction authored once and roles stay separated', () => {
  assert.match(html, /<html lang="ar" dir="rtl">/);
  assert.match(app, /chevron: '<path d="m14 6-6 6 6 6"\/>'/); // forward = left
  assert.match(app, /chevronBack: '<path d="m10 6 6 6-6 6"\/>'/); // back = right
  assert.match(app, /directionalIcons = new Set\(\['chevron', 'chevronBack', 'repeat'\]\)/);
  assert.match(css, /\[dir="rtl"\] \.icon-directional\{transform:none\}/);
  assert.doesNotMatch(css, /\.icon-directional\{[^}]*scaleX\(-1\)/);

  assert.match(app, /roleIcon = \(role\) => role === 'support' \? 'headset' : role === 'developer' \? 'settings' : role === 'captain' \? 'wallet' : role === 'admin' \? 'shield' : 'plus'/);
  assert.match(app, /\['admin', ROLE_LABELS\[state\.user\.role\], roleIcon\(state\.user\.role\)\]/);
  assert.match(app, /menuRow\('admin', roleIcon\(state\.user\.role\), ROLE_LABELS\[state\.user\.role\]/);
  assert.match(app, /\['points', 'أرباحي', 'wallet'\]/);
  assert.match(app, /\['create', 'اطلب', 'plus'\]/);
});

test('Instinct icons: cart, restaurant catalogue and JSX stay rejected', () => {
  assert.doesNotMatch(app, /\n  cart:|\n  food:|\['cart',|\['food',|سلة الشراء|أضف للسلة|منيو المطعم|قائمة مطاعم/);
  assert.match(app, /\['bag', 'أكل'/);
  assert.match(app, /\['store', 'سوبر ماركت'/);
  for (const dir of ['public', 'src', 'worker/src']) {
    const files = fs.readdirSync(path.join(root, dir));
    assert.ok(!files.some((file) => /\.(jsx|tsx)$/.test(file)), `${dir} must not gain JSX files`);
  }
  assert.match(registry, /Instinct icons \(inspected by بيرو\)/);
  assert.match(registry, /Rejected: cart\/restaurant\/JSX/);
});
