'use strict';
// Instinct captain home: active work first, honest server earnings,
// error/empty states without promises. Rejected: an availability
// toggle (no such product state) and nearest-first ordering (no live
// captain location, no distance/rank/paid priority).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
const home = app.slice(app.indexOf('function captainHome()'),
  app.indexOf('function openOrderPreview'));

test('captain home: active work first, then error/loading, then summary', () => {
  const active = home.indexOf("activeFirstSection(assigned, 'شغلك دلوقتي')");
  assert.ok(active >= 0);
  assert.ok(active < home.indexOf('captain-summary'));
  assert.ok(active < home.indexOf('stat-grid'));
  // Own-orders/earnings failure is visible on home itself (it used to
  // show only on the points page), with retry, right after active work.
  assert.match(home, /state\.myOrdersError \? `<article class="notice-card compact" role="alert"><b>طلباتك وأرباحك ما اتحدّثتش<\/b>/);
  assert.ok(home.indexOf('طلباتك وأرباحك ما اتحدّثتش') < home.indexOf('captain-summary'));
  assert.match(home, /data-action="orders-refresh"/);
  assert.match(home, /حاول تاني/);
  // First load shows a labelled skeleton instead of implying no work.
  assert.match(home, /!state\.ordersLoaded && !assigned\.length \? `<section aria-busy="true">/);
  assert.match(home, /skeletonCards\(1, 'بنحمّل طلباتك وأرباحك'\)/);
  // Active card announces itself with its real status.
  assert.match(app, /aria-label="عندك طلب شغال، الحالة:/);
});

test('captain home: honest earnings and points, no invented zero', () => {
  // Net comes from the server summary only, never the loaded page.
  assert.match(home, /state\.myOrdersSummary\?\.netEarnings \?\? null/);
  assert.doesNotMatch(home, /completed\.reduce/);
  assert.match(home, /أرباحك مش ظاهرة دلوقتي/);
  // Stale server numbers are labelled stale on the stat and today line.
  assert.match(home, /state\.myOrdersError \? ' · آخر أرقام وصلتنا' : ''/);
  assert.match(home, /بتوقيت القاهرة\$\{state\.myOrdersError \? ' · آخر أرقام وصلتنا' : ''\}/);
  assert.match(home, /لسه مفيش أرباح النهارده/);
  // Points unknown is an explicit dash/label, not a fabricated 0.
  assert.match(home, /state\.points\?\.freeRemaining \?\? '—'/);
  assert.match(home, /التفاوض المجاني مش ظاهر دلوقتي/);
  assert.match(home, /نقاطك مش ظاهرة دلوقتي/);
  assert.doesNotMatch(home, /freeRemaining \?\? 0|points\?\.paidBalance \?\? 0/);
  // No income/order-count promise anywhere on captain home.
  assert.doesNotMatch(home, /هتكسب|دخل مضمون|طلبات مضمونة|عدد طلبات.*مضمون/);
});

test('captain home: empty/error without promise, no availability or nearest', () => {
  // Empty open list states the loaded truth; it promises no arrival.
  assert.match(home, /captainEmptyOrdersHtml\('دي آخر قائمة وصلتنا\.'\)/);
  assert.doesNotMatch(home, /أول ما توصل|هيظهر هنا|خليك جاهز/);
  // Empty only after a successful load; error and skeleton come first.
  assert.match(home, /!state\.openOrdersLoaded && !state\.openOrdersError \? `<section>\$\{sectionHead\('طلبات جديدة'\)\}\$\{skeletonCards\(2, 'بنحمّل الطلبات المتاحة'\)\}/);
  assert.ok(home.indexOf('بنحمّل الطلبات المتاحة') < home.indexOf('captainEmptyOrdersHtml'));
  // First-load open failure must not claim a previous list is shown.
  assert.match(app, /state\.openOrdersLoaded \? 'اللي ظاهر آخر قائمة وصلتنا' : 'لسه ما وصلتناش قائمة'/);
  // Verification copy states the rule, not a review-time promise.
  assert.match(home, /الطلبات المتاحة بتظهر بعد اعتماد التحقق/);
  assert.doesNotMatch(home, /سنراجع بياناتك/);
  // Rejected Instinct parts: availability toggle and nearest ordering.
  assert.doesNotMatch(home, /انت متاح|مش متاح دلوقتي|زر الإتاحة|حالة الإتاحة/);
  assert.doesNotMatch(app, /الأقرب|الطلبات القريبة|وسّع نطاقي|distanceFromCaptain/);
  assert.doesNotMatch(home, /مميز|الأكثر ظهورًا|أولوية مدفوعة|آخر فرصة/);
  // Open orders stay newest/highest-fare only, location never sent.
  assert.match(app, /const sorts = \[\['newest', 'الأحدث'\], \['fare', 'أعلى أجرة'\]\]/);
  assert.ok(app.includes("api('/api/orders/open?limit=30')"));
});
