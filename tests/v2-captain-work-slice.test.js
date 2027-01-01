'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const copy = require(path.join(root, 'public/v2/copy.js'));
const app = fs.readFileSync(path.join(root, 'public/v2/app.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'public/v2/index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/v2/styles.css'), 'utf8');
const parity = fs.readFileSync(path.join(root, 'docs/V2-PARITY-AUDIT-AR.md'), 'utf8');

test('v2 captain work: open suitable orders, free accept, negotiation cost stated', () => {
  assert.match(html, /id="workRegion"/);
  assert.match(app, /\/api\/orders\/open\?limit=30/);
  assert.match(app, /kind: 'accept'/);
  assert.match(app, /kind: 'negotiate'/);
  assert.match(app, /idempotencyKey: workAttemptKey/);
  assert.equal(copy['work.acceptFreeNote'], 'القبول بالأجرة المعروضة مجاني، بلا نقاط.');
  assert.match(copy['work.costNoneSub'], /5 ج/);
  assert.match(copy['work.genderMale'], /ملزم/);
  assert.match(copy['work.motoRule'], /راكب واحد/);
  // No customer identity is rendered for open orders.
  const openRender = app.slice(app.indexOf('function renderWorkOpen'),
    app.indexOf('function renderWorkMine'));
  assert.ok(!openRender.includes('customer.phone'));
  assert.ok(!openRender.includes('customer.name'));
});

test('v2 captain work: stages, purchase, delivery code, cancel and dispute', () => {
  for (const route of ['/transition', '/purchase', '/delivery-code-verify']) {
    assert.ok(app.includes(route), route);
  }
  assert.match(app, /data-work-panel/);
  assert.match(copy['work.codeHint'], /الكود من اللي استلم/);
  assert.match(copy['work.purchaseWait'], /ما تشتريش قبل موافقة العميل/);
  for (const stage of ['en_route_pickup', 'arrived_pickup', 'purchased_or_received',
    'en_route_customer', 'delivered']) {
    assert.ok(app.includes(stage), stage);
  }
});

test('v2 captain work: money and profile from server, rank from real orders', () => {
  assert.match(app, /\/api\/captain\/points/);
  assert.match(app, /\/api\/captains\/' \+ encodeURIComponent\(currentUser\.id\) \+ '\/profile/);
  assert.equal(copy['work.tabMoney'], 'فلوسك');
  assert.match(copy['work.moneyNote'], /مش وعد بموعد تحويل/);
  assert.match(copy['work.profileNote'], /طلبات حقيقية/);
  assert.match(copy['work.profileRatingWait'], /3 تقييمات/);
  assert.ok(!Object.values(copy).some((v) => v.includes('رسوم المنصة')));
});

test('v2 captain work: states priority, loading text, touch targets', () => {
  assert.match(copy['work.loading'], /جاري التحميل، يرجى الانتظار/);
  assert.match(app, /pickState\(\{\s*error: workState\.error/);
  assert.match(css, /\.work-tab\{[^}]*min-height:48px/);
  assert.match(css, /\.work-actions button\{min-height:48px\}/);
  assert.match(css, /@media \(max-width:360px\)\{\.work-card/);
});

test('v2 parity audit: captain work gap closed, conversion still blocked', () => {
  assert.match(parity, /موجود — شاشة عمل كابتن/);
  assert.match(parity, /لا تحويل ولا استبدال للنسخة الحالية قبل إثبات احمد/);
  assert.ok(!parity.includes('1. كابتن بلا شاشة عمل'));
});
