'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const copy = require(path.join(root, 'public/v2/copy.js'));
const html = fs.readFileSync(path.join(root, 'public/v2/index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/v2/styles.css'), 'utf8');
const parity = fs.readFileSync(path.join(root, 'docs/V2-PARITY-AUDIT-AR.md'), 'utf8');

test('v2 marketing: one honest headline, install and captain actions', () => {
  assert.equal(copy['home.title'], 'عايز إيه النهاردة؟');
  assert.match(html, /<h1 id="homeTitle" data-copy="home\.title"><\/h1>/);
  assert.equal((html.match(/<h1/g) || []).length, 1);
  assert.ok(!html.includes('data-copy="brand.tagline"'));
  assert.ok(!html.includes('دي الواجهة الجديدة للتجربة'));
  assert.equal(copy['action.install'], 'ثبّت التطبيق');
  assert.equal(copy['action.captain'], 'قدّم كابتن');
  assert.match(html, /id="installBtn"/);
  assert.match(html, /id="captainBtn"/);
});

test('v2 marketing: fare explained with minimum 30 and no invented claims', () => {
  assert.match(copy['market.fareMin'], /30/);
  assert.match(copy['market.how2'], /30/);
  assert.match(copy['market.fareSeparate'], /لوحده/);
  assert.equal(copy['market.fareFee'], 'أول 3 طلبات مكتملة بلا رسوم تطبيق');
  assert.ok(!/200|300|2\.5%/.test(copy['market.fareFee']));
  const market = Object.entries(copy)
    .filter(([k]) => k.startsWith('market.'))
    .map(([, v]) => v).join(' ');
  for (const invented of ['شريك', 'مستخدم مسجل', 'دخل مضمون', 'ادفع أونلاين',
    'هنبعتلك كود', 'خريطة مباشرة', 'تتبع مباشر', 'الأسرع في مصر', 'آلاف']) {
    assert.ok(!market.includes(invented), invented);
  }
  assert.match(copy['market.faqPayA'], /مفيش دفع جوه التطبيق دلوقتي/);
  assert.match(copy['market.faqCaptainNote'], /مش تفعيل فوري/);
});

test('v2 marketing: short FAQ, no video or slider, touch targets', () => {
  assert.equal((html.match(/<details class="faq">/g) || []).length, 5);
  assert.ok(!/<video|<iframe|slider|carousel/i.test(html));
  assert.match(css, /\.faq summary\{[^}]*min-height:48px/);
  assert.match(css, /\.market-steps li\{[^}]*min-height:48px/);
  assert.match(css, /@media \(max-width:360px\)/);
});

test('v2 parity audit: every role covered, conversion blocked honestly', () => {
  for (const role of ['عميل / راكب', 'كابتن', 'دعم', 'مدير', 'مطور']) {
    assert.ok(parity.includes('## ' + role), role);
  }
  assert.match(parity, /لا تحويل ولا استبدال للنسخة الحالية قبل إثبات احمد كل دور على هاتفه/);
  assert.match(parity, /موانع تحويل فورية/);
  assert.match(parity, /شاشة عمل كابتن/);
  assert.match(parity, /إغلاق رحلة العميل/);
  assert.match(parity, /الشعار النهائي/);
});
