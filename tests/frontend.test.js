'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/styles.css'), 'utf8');
const sw = fs.readFileSync(path.join(root, 'public/sw.js'), 'utf8');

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

test('legal detail lives in dedicated privacy and terms views', () => {
  assert.match(app, /function privacyView\(\)/);
  assert.match(app, /function termsView\(\)/);
  assert.match(app, /سياسة الخصوصية/);
  assert.match(app, /الشروط والأحكام/);
});

test('no fake trust, ETA, nearby-count, or featured-offer claims', () => {
  assert.doesNotMatch(app, /آمن 100%|ضمان الوصول|كباتن قريبين منك|الأفضل لك|عرض مميز|يصل خلال \d+ دقيقة/);
});

test('all existing API-backed actions remain wired', () => {
  const endpoints = [
    '/api/config', '/api/me', '/api/orders/mine', '/api/orders/open', '/api/rankings/captains',
    '/api/auth/login', '/api/auth/register', '/api/auth/logout', '/api/orders',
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
  for (const token of ['#0f766e', '#f4f7f6', '#253b37', '#f2a93b']) assert.ok(css.includes(token));
  assert.match(css, /min-height:44px/);
  assert.match(css, /env\(safe-area-inset-bottom\)/);
  assert.match(css, /prefers-reduced-motion:reduce/);
  assert.match(sw, /ingobia-v2/);
});
