'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/styles.css'), 'utf8');
const audit = fs.readFileSync(path.join(root, 'docs/INSTINCT-COVER-AUDIT-AR.md'), 'utf8');

test('instinct cover: one icon meaning per action across roles', () => {
  for (const name of ['ticket', 'gift', 'users', 'book', 'download', 'receipt']) {
    assert.match(app, new RegExp(`\\n  ${name}: '<(?:path|circle)`), `missing ${name} icon`);
  }
  assert.doesNotMatch(app, /menuRow\('support', 'bell'/);
  assert.match(app, /menuRow\('support', 'headset', 'خدمة العملاء'/);
  assert.match(app, /menuRow\('referral', 'gift', 'كود الدعوة'/);
  assert.match(app, /menuRow\('coupons', 'ticket', 'الكوبونات'/);
  assert.match(app, /menuRow\('captainGuide', 'book', 'دليل الكباتن'/);
  assert.match(app, /menuRow\('profilePassengers', 'users', 'الركاب المحفوظين'/);
  assert.match(app, /menuRow\('myComplaints', 'alert', 'شكاواي'/);
  assert.match(app, /\['exemptions', 'رسوم الكابتن', 'receipt'\]/);
  assert.match(app, /data-action="export-my-data">\$\{icon\('download'\)\}/);
  assert.doesNotMatch(app, /icon\('repeat'\)\}<b>\$\{state\.points/);
});

test('instinct cover: Arabic copy makes no unproven promise', () => {
  for (const copy of ['نفّذ طلبات', 'ابعت مشكلتك من هنا', 'صافي الطلبات المكتملة',
    'بثقة وطلبات حقيقية', 'العروض هتظهر هنا أول ما توصل']) {
    assert.ok(app.includes(copy), `missing honest copy: ${copy}`);
  }
  for (const copy of ['اشتغل واكسب', 'كلّمنا في أي وقت', 'هننبهك أول ما يوصل عرض',
    'صافي طلبات خلصت', 'حسب الأداء']) {
    assert.ok(!app.includes(copy), `unproven or broken copy remains: ${copy}`);
  }
});

test('instinct cover: admin/developer service status is readable before technical detail', () => {
  const cards = app.slice(app.indexOf('function providerStatusCards'), app.indexOf('function legacyAdminView'));
  for (const copy of ['الدفع الإلكتروني', 'تحقق الهاتف', 'إشعارات الجهاز',
    'متاحة للاستخدام', 'الإعداد موجود، التشغيل غير متاح', 'غير مفعّلة', 'التفاصيل التقنية']) {
    assert.ok(cards.includes(copy), `missing provider status copy: ${copy}`);
  }
  assert.match(cards, /payment\.checkoutAvailable/);
  assert.match(cards, /phone\.sendAvailable/);
  assert.match(cards, /push\.deliveryAvailable/);
  assert.ok(cards.indexOf('provider-status-grid') < cards.indexOf('provider-tech-details'));
  assert.match(app, /\$\{providerStatusCards\(d\.providers \|\| \{\}\)\}/);
  assert.doesNotMatch(app, /<pre class="tech-status">\$\{esc\(JSON\.stringify\(d\.providers/);
  assert.match(css, /\.provider-status-grid\{display:grid;grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
  assert.match(css, /@media\(max-width:640px\)\{\.provider-status-grid\{grid-template-columns:minmax\(0,1fr\)\}\}/);
  assert.match(css, /\.provider-tech-details summary\{min-height:44px/);
});

test('instinct cover: identity colours stay tokenised and motion stays light', () => {
  assert.match(css, /\.shortcut:nth-child\(3\) svg\{color:var\(--accent\)\}/);
  assert.match(css, /\.shortcut:nth-child\(4\) svg\{color:var\(--primary-dark\)\}/);
  assert.doesNotMatch(css, /\.shortcut:nth-child\([34]\) svg\{color:#/);
  assert.match(css, /\.bottom-nav\{backdrop-filter:none\}/);
  assert.match(css, /--motion-fast:100ms;--motion-base:160ms;--motion-enter:240ms/);
  assert.match(audit, /لم يتغير الشعار النهائي/);
  assert.match(audit, /إثبات احمد على الهاتف/);
});
