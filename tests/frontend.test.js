'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/styles.css'), 'utf8');
const sw = fs.readFileSync(path.join(root, 'public/sw.js'), 'utf8');
const googleAuth = fs.readFileSync(path.join(root, 'public/google-auth.js'), 'utf8');
const redirects = fs.readFileSync(path.join(root, 'public/_redirects'), 'utf8');
const index = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');

test('home is rich, task-first, and free of explanatory walls', () => {
  for (const copy of ['عايز إيه النهارده؟', 'اشتريلي', 'وصّل حاجة', 'صيدلية', 'سوبر ماركت', 'اطلب تاني', 'أماكن طلبت منها']) {
    assert.match(app, new RegExp(copy));
  }
  assert.doesNotMatch(app, /كيف تعمل انجوبيا|قواعد واضحة من البداية|وسيط مباشر بينك وبين الكابتن/);
});

test('bottom navigation matches customer and captain roles', () => {
  assert.match(app, /\['home', 'الرئيسية'.*\['orders', 'طلباتي'.*\['create', 'اطلب'.*\['profile', 'حسابي'/s);
  assert.match(app, /\['home', 'الرئيسية'.*\['orders', 'الطلبات'.*\['points', 'أرباحي'.*\['profile', 'حسابي'/s);
});

test('create order has exactly three named steps and separate money', () => {
  assert.match(app, /\['عايز إيه؟', 'منين وفين؟', 'راجع المبلغ'\]/);
  assert.match(app, /data-step="1"/);
  assert.match(app, /data-step="2"/);
  assert.match(app, /data-step="3"/);
  assert.doesNotMatch(app, /data-step="4"/);
  assert.match(app, /تمن الحاجة لوحده، وأجرة الكابتن لوحدها/);
  assert.match(app, /ابعت للكباتن/);
});

test('standalone legal pages have shareable routes and formal copy', () => {
  for (const fn of ['privacyView', 'customerTermsView', 'captainGuideView']) {
    assert.match(app, new RegExp(`function ${fn}\\(\\)`));
  }
  for (const copy of ['سياسة الخصوصية', 'بنود العملاء', 'دليل الكباتن', '3 محاولات تفاوض مجانية', 'النقطة الإضافية بسعر 5 جنيهات']) {
    assert.ok(app.includes(copy), `missing ${copy}`);
  }
  for (const route of ['/privacy', '/customer-terms', '/captain-guide']) {
    assert.ok(app.includes(route), `missing route ${route}`);
    assert.ok(redirects.includes(`${route} /index.html 200`), `missing redirect ${route}`);
    assert.ok(sw.includes(route), `missing SW route ${route}`);
  }
});

test('public copy contains no owner or internal notes', () => {
  assert.doesNotMatch(app, /احمد|أحمد|مزودي خدمة فعليين|دون مفاتيح|حسابك في انجوبيا|العميل ينشر ويختار|عنوان API|الدفع لسه مش مفعّل|الصافي يحتاج إعداد إدارة|تشغيلية أولية/);
  assert.match(app, /المتابعة باستخدام Google/);
  assert.match(app, /أو بالبريد وكلمة المرور/);
});

test('Google sign-in uses Firebase popup with redirect fallback and backend exchange', () => {
  assert.match(googleAuth, /signInWithPopup/);
  assert.match(googleAuth, /signInWithRedirect/);
  assert.match(googleAuth, /getRedirectResult/);
  assert.match(googleAuth, /getIdToken\(true\)/);
  assert.match(app, /\/api\/auth\/google/);
  assert.match(app, /pendingCreate = false; state\.createStep = 3/);
  assert.match(index, /google-auth\.js/);
});

test('no fake trust, ETA, nearby-count, or featured-offer claims', () => {
  assert.doesNotMatch(app, /آمن 100%|ضمان الوصول|كباتن قريبين منك|الأفضل لك|عرض مميز|يصل خلال \d+ دقيقة/);
});

test('all existing API-backed actions remain wired', () => {
  const endpoints = [
    '/api/config', '/api/me', '/api/orders/mine', '/api/orders/open', '/api/rankings/captains',
    '/api/auth/login', '/api/auth/register', '/api/auth/google', '/api/auth/logout', '/api/me/profile', '/api/orders',
    '/offers', '/accept-offer', '/reject-offer', '/transition', '/purchase',
    '/price-approval', '/confirm-receipt', '/cancel', '/dispute', '/rating', '/complaint',
    '/api/captain/points/purchase', '/api/me/verification', '/api/places/search',
    '/api/admin/users/', '/api/admin/point-purchases/', '/api/admin/fee-tiers',
    '/api/admin/complaints/', '/api/admin/dashboard',
  ];
  for (const endpoint of endpoints) assert.ok(app.includes(endpoint), `missing ${endpoint}`);
  assert.match(app, /kind: 'accept', idempotencyKey: idempotencyKey\(\)/);
  assert.match(app, /kind: 'negotiate', fare: data\.fare, idempotencyKey: idempotencyKey\(\)/);
});

test('design tokens, touch targets, safe area, and cache version are present', () => {
  for (const token of ['#0f766e', '#0b4f49', '#f4f7f6', '#101816', '#f59e0b']) assert.ok(css.includes(token));
  assert.match(css, /min-height:44px/);
  assert.match(css, /env\(safe-area-inset-bottom\)/);
  assert.match(css, /prefers-reduced-motion:reduce/);
  assert.match(sw, /ingobia-v9/);
});

test('passenger ride is a primary service with 3-step creation and safety copy', () => {
  for (const copy of ['وصلني', 'تاكسي وعربية وميكروباص وموتسيكل', 'منين؟ لفين؟', 'أجرة وصلني اللي تقترحها', 'تأكيد وصلني', 'عربية ملاكي', 'ميكروباص', 'موتسيكل', 'الموتسيكل لنفس النوع فقط: الراكب مع كابتن راجل، والراكبة مع كابتن ست', 'مين اللي هيركب؟', 'ابني', 'بنتي', 'زوجي', 'زوجتي', 'قريب', 'شخص آخر', 'ركاب محفوظين', 'اسم المستلم', 'الراكب الفعلي',
    'عدد الركاب', 'راجع رقم لوحة السيارة', 'start-ride', "type: 'ride'"]) {
    assert.ok(app.includes(copy), `missing ride copy ${copy}`);
  }
  assert.match(app, /hero-actions three/);
  assert.match(app, /المشاوير والسلامة/);
  assert.match(app, /الترخيص والتأمين/);
  assert.doesNotMatch(app, /لا تقدم انجوبيا نقل أشخاص/);
});

test('theme toggle: system default, persistence, pre-paint, meta and color-scheme', () => {
  assert.match(index, /name="color-scheme" content="light dark"/);
  assert.match(index, /localStorage\.getItem\('ingobia_theme'\)/);
  assert.match(index, /prefers-color-scheme: dark/);
  assert.match(index, /document\.documentElement\.dataset\.theme/);
  assert.ok(index.indexOf('ingobia_theme') < index.indexOf('/styles.css'), 'pre-paint script must run before CSS');
  assert.match(app, /data-action="toggle-theme"/);
  assert.match(app, /تفعيل الوضع الليلي/);
  assert.match(app, /تفعيل الوضع النهاري/);
  assert.match(app, /localStorage\.setItem\('ingobia_theme', next\)/);
  assert.match(app, /document\.documentElement\.style\.colorScheme = next/);
  assert.match(app, /meta\[name="theme-color"\]/);
  assert.match(css, /html\[data-theme="dark"\]/);
  assert.match(css, /color-scheme:dark/);
  assert.match(css, /color-scheme:light/);
});


test('mobile audit: clear hierarchy, custom fare, collapsed optional ride fields, accessible shell', () => {
  assert.match(index, /skip-link/);
  assert.doesNotMatch(index, /id="app" aria-live/);
  assert.match(app, /id="main-content" tabindex="-1"/);
  assert.match(app, /home-assurance/);
  assert.doesNotMatch(app, /trust-card/);
  assert.match(app, /أكتر من 105 ج/);
  assert.match(css, /\.fare-chips \.fare-other\{grid-column:span 2/);
  assert.match(app, /بيانات الراكب الاختيارية/);
  assert.match(app, /محطة أو ملحوظة اختيارية/);
  assert.match(app, /aria-current="step"/);
  assert.match(app, /aria-describedby="fare-hint"/);
  assert.match(app, /prefers-color-scheme: dark/);
  assert.match(app, /addEventListener\?\.\('change'/);
  assert.equal((app.match(/data-register-gender=/g) || []).length, 2, 'one gender choice only');
});
