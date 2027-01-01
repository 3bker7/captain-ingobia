const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const app = fs.readFileSync('public/app.js', 'utf8');

test('decision first, accept/negotiate from home', () => {
  assert.match(app, /decision-strip/);
  const preview = app.slice(app.indexOf('function openOrderPreview'), app.indexOf('function adminHome'));
  assert.match(preview, /captainDecisionBox\(order\)/);
  assert.doesNotMatch(preview, /شوف الطلب واقبل أو فاوض/);
});
test('no raw coordinates or duplicate pickup location', () => {
  assert.doesNotMatch(app, /toFixed\(5\)/);
  assert.match(app, /order\.pickupAddress !== order\.placeName/);
});
test('fixed help explanation and help inside cards', () => {
  assert.match(app, /term-help-bar/);
  assert.match(app, /helpBtn\('صافيك'\)/);
  assert.match(app, /helpBtn\('رسوم المنصة'\)/);
});
test('overview four numbers, rest folded', () => {
  assert.match(app, /entries\.slice\(0,4\)/);
  assert.match(app, /أرقام تانية/);
});
test('support scope filters and reply/note switch', () => {
  assert.match(app, /supportScopeFilter/);
  assert.match(app, /المسندة ليا/);
  assert.match(app, /reply-mode-switch/);
  assert.match(app, /رد للعميل/);
});
test('search by name not raw id, preview before execute', () => {
  assert.doesNotMatch(app, /placeholder="رقم الطلب"/);
  assert.doesNotMatch(app, /placeholder="رقم حساب الكابتن"/);
  assert.doesNotMatch(app, /placeholder="رقم حساب الموظف"/);
  assert.match(app, /اختار الطلب بالاسم/);
  assert.match(app, /معاينة قبل التنفيذ/);
});
test('team explanation folded, first 10 cards', () => {
  assert.match(app, /team-explain/);
  assert.match(app, /firstCards\(sorted, 'open'\)/);
  assert.match(app, /firstCards\(mine, 'mine'\)/);
  assert.match(app, /firstCards\(threads, 'support'\)/);
  assert.match(app, /عرض 10 كمان/);
});
