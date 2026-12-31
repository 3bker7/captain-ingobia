const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
const home = app.slice(app.indexOf('function homeCustomer()'), app.indexOf('function captainHome()'));

test('Instinct home: active first, rich home, no Cairo-only or order-only', () => {
  assert.ok(home.indexOf("activeFirstSection(active, 'طلبك دلوقتي')") < home.indexOf('locationStrip()'));
  assert.ok(home.indexOf("activeFirstSection(active, 'طلبك دلوقتي')") < home.indexOf('hero-actions'));
  for (const keep of ['وصلني', 'اشتريلي', 'وصّل حاجة', 'محتاج إيه؟', 'أفضل الكباتن', 'الثقة والأمان', 'التطبيق', 'خدمة العملاء', 'اطلب تاني']) {
    assert.ok(home.includes(keep), keep);
  }
  assert.doesNotMatch(home, /توصيل في القاهرة|القاهرة بس|مشوار، شراء، أو شيب/);
  assert.doesNotMatch(home, /الأكثر طلب|قسم مميز|سلايدر|إعلان مدفوع|أولوية مدفوعة/);
  assert.doesNotMatch(home, /وقت وصول مضمون|هيوصل في \d|في \d+ دقيقة/);
});

test('Instinct home: loading skeleton ends in honest error or empty state', () => {
  assert.match(home, /state\.user && state\.myOrdersError/);
  assert.match(home, /طلباتك ما اتحدّثتش/);
  assert.match(home, /data-action="orders-refresh"/);
  assert.match(home, /حاول تاني/);
  // Skeleton only while there is no error to show instead.
  assert.match(home, /: state\.user && !state\.ordersLoaded \? `<section aria-busy="true">/);
  assert.match(home, /skeletonCards\(1, 'بنحمّل طلباتك'\)/);
  assert.match(home, /state\.ordersLoaded && !active\.length && !completed\.length/);
  assert.match(home, /لسه مفيش طلبات/);
  // Customer mine-failure must not be worded as captain earnings.
  assert.match(app, /مش قادرين نجيب طلباتك دلوقتي\. الخدمات تحت شغالة/);
  // Refresh must not claim success when the load recorded an error.
  assert.match(app, /if \(state\.myOrdersError \|\| state\.openOrdersError \|\| state\.adminError\) toast\(/);
});

test('Instinct home: saved addresses quick row is capped and optional', () => {
  assert.match(home, /عناوينك السريعة/);
  assert.match(home, /state\.savedAddresses\.slice\(0, 3\)/);
  assert.match(home, /احفظ عنوانك الأول/);
  assert.match(home, /data-view="profileAddresses">أضف عنوان/);
  assert.match(app, /aria-label="عندك طلب شغال، الحالة:/);
});
