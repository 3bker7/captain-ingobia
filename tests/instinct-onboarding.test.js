'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const app = read('public/app.js');
const css = read('public/styles.css');
const registry = read('docs/team-code-registry/TEAM-CODE-REGISTRY.md');
const problems = read('docs/PROBLEMS-AND-SOLUTIONS.md');

function onboardingHarness({ user = null, stored = {}, ordersLoaded = false, myOrders = [] } = {}) {
  const start = app.indexOf('const ONBOARDING_SLIDES = {');
  const end = app.indexOf('function homeCustomer() {', start);
  assert.ok(start >= 0 && end > start, 'onboarding segment exists');
  const storage = new Map(Object.entries(stored));
  const state = {
    user, view: 'home', ordersLoaded, myOrders,
    onboardingStepByRole: {}, onboardingHiddenRoles: {},
  };
  const context = {
    state,
    safeStorageGet: (key) => storage.get(key) ?? null,
    safeStorageSet: (key, value) => { storage.set(key, value); return true; },
    icon: (name) => `<svg data-icon="${name}"></svg>`,
    esc: (value) => String(value),
  };
  vm.createContext(context);
  vm.runInContext(
    `${app.slice(start, end)}\n`
    + 'globalThis.__onboarding = { ONBOARDING_SLIDES, onboardingRole, onboardingSeen, finishOnboarding, advanceOnboarding, onboardingCard };',
    context,
  );
  return { ...context.__onboarding, state, storage };
}

test('Instinct onboarding: exactly three honest slides per customer/captain role', () => {
  const { ONBOARDING_SLIDES } = onboardingHarness();
  assert.deepEqual(Object.keys(ONBOARDING_SLIDES).sort(), ['captain', 'customer']);
  for (const slides of Object.values(ONBOARDING_SLIDES)) assert.equal(slides.length, 3);
  const copy = JSON.stringify(ONBOARDING_SLIDES);
  assert.doesNotMatch(copy, /قريب|الأقرب|تتبع|مباشر|نفس اليوم|أسرع|أرخص|هيوصل|مضمون/);
  assert.match(copy, /الأجرة اللي تقترحها/);
  assert.match(copy, /رسوم المنصة وصافيك ظاهرين قبل القبول أو التفاوض/);
  assert.match(copy, /بعد ما تخلص طلب/);
});

test('guest sees customer explanation without a registration gate; skip is permanent per role', () => {
  const guest = onboardingHarness();
  assert.equal(guest.onboardingRole(), 'customer');
  const html = guest.onboardingCard();
  assert.match(html, /خطوة 1 من 3/);
  assert.match(html, /data-action="onboarding-skip"[^>]*>تخطي</);
  assert.match(html, /data-action="onboarding-next"[^>]*>التالي</);
  assert.doesNotMatch(html, /سجّل|تسجيل الدخول|Google/);

  guest.finishOnboarding('customer');
  assert.equal(guest.storage.get('ingobia_onboarding_seen_customer'), '1');
  assert.equal(guest.onboardingCard(), '');

  // The same device still gets the different captain explanation once,
  // after verification: before it, the slides would promise available
  // orders an unverified captain cannot see.
  guest.state.user = { id: 'captain-1', role: 'captain', verificationStatus: 'pending' };
  guest.state.ordersLoaded = true;
  assert.equal(guest.onboardingCard(), '');
  guest.state.user.verificationStatus = 'verified';
  assert.match(guest.onboardingCard(), /شوف الطلبات المتاحة/);
  guest.advanceOnboarding('captain');
  assert.match(guest.onboardingCard(), /خطوة 2 من 3/);
  guest.advanceOnboarding('captain');
  assert.match(guest.onboardingCard(), /خطوة 3 من 3/);
  assert.match(guest.onboardingCard(), />ابدأ</);
  guest.advanceOnboarding('captain');
  assert.equal(guest.storage.get('ingobia_onboarding_seen_captain'), '1');
  assert.equal(guest.onboardingCard(), '');
});

test('stored marker survives a fresh load; existing orders and privileged roles are not nagged', () => {
  const returning = onboardingHarness({
    user: { id: 'customer-1', role: 'customer' },
    stored: { ingobia_onboarding_seen_customer: '1' },
  });
  assert.equal(returning.onboardingCard(), '');

  const existing = onboardingHarness({
    user: { id: 'customer-2', role: 'customer' },
    ordersLoaded: true,
    myOrders: [{ id: 'order-1', status: 'completed' }],
  });
  assert.equal(existing.onboardingCard(), '');

  for (const role of ['support', 'admin', 'developer']) {
    const staff = onboardingHarness({ user: { id: `${role}-1`, role } });
    assert.equal(staff.onboardingRole(), '');
    assert.equal(staff.onboardingCard(), '');
  }
});

test('onboarding is home-only, below the primary action, accessible and quiet on small screens', () => {
  const customerHome = app.slice(app.indexOf('function homeCustomer() {'), app.indexOf('function captainHome() {'));
  // No explanation screen/card before the first order: search and the
  // three service actions render before the optional explanation.
  assert.ok(customerHome.indexOf('id="home-search"') < customerHome.indexOf('${onboardingCard()}'));
  assert.ok(customerHome.indexOf('hero-actions three') < customerHome.indexOf('${onboardingCard()}'));
  const captainHome = app.slice(app.indexOf('function captainHome() {'), app.indexOf('function openOrderPreview(order) {'));
  assert.ok(captainHome.indexOf("activeFirstSection(assigned, 'شغلك دلوقتي')") < captainHome.indexOf('${onboardingCard()}'));
  assert.ok(captainHome.indexOf('طلبات جديدة') < captainHome.indexOf('${onboardingCard()}'));
  assert.match(app, /aria-labelledby="onboarding-title"/);
  assert.match(app, /aria-live="polite"/);
  assert.match(app, /aria-label="تخطي الشرح ومش هيظهر تاني"/);
  assert.match(app, /action === 'onboarding-skip'\) \{ finishOnboarding\(button\.dataset\.role\); render\(false\); return; \}/);
  assert.doesNotMatch(app, /safeStorageRemove\(`ingobia_onboarding_seen_/);
  assert.match(css, /\.onboarding-actions button\{min-height:48px/);
  assert.match(css, /@media\(max-width:340px\)\{\.onboarding-card/);
  assert.match(css, /@media\(prefers-reduced-motion:reduce\)\{\.onboarding-card/);
});

test('Instinct onboarding slice is registered with rejected promises', () => {
  assert.match(registry, /Instinct first-use onboarding/);
  assert.match(problems, /أول استخدام: شرح مكرر أو وعود قرب وتتبع وأرباح نفس اليوم/);
});
