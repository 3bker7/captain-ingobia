'use strict';

/*
 * Accessibility audit 2 (2026-12-31): selected-state semantics, stable
 * status announcements, focus preservation, complete orders tabs,
 * 44px targets/spacing, 200%-zoom wrapping instead of hidden swipe
 * rows, reduced motion, and swipe alternatives. Mini-DOM has no
 * layout/paint and is not TalkBack or a phone; احمد's device proof
 * remains open. See docs/security-audit-2026-12-31/accessibility-audit-2.md.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createApp } = require('../src/server');
const { launchApp } = require('./helpers/e2e-harness');
const { MiniEvent } = require('./helpers/mini-dom');

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/styles.css'), 'utf8');
const index = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
const harness = fs.readFileSync(path.join(root, 'tests/helpers/e2e-harness.js'), 'utf8');

let server; let base; let customer; let order;

async function req(pathname, { method = 'GET', token, body } = {}) {
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, data: await response.json().catch(() => ({})) };
}

test.before(async () => {
  server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true, env: {} });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  const registered = await req('/api/auth/register', {
    method: 'POST',
    body: { role: 'customer', name: 'عميل وصول', phone: '01088884001', password: 'password123', gender: 'female' },
  });
  assert.equal(registered.status, 201, JSON.stringify(registered.data));
  customer = registered.data;
  const created = await req('/api/orders', {
    method: 'POST', token: customer.token,
    body: {
      type: 'purchase', placeName: 'محل', pickupAddress: 'شارع أ', dropoffAddress: 'شارع ب',
      details: 'طلب لاختبار إعلان الحالة', purchaseEstimate: 200, proposedFare: 50,
    },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  order = created.data.order;
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

test('fare quick choices expose pressed state and stay in sync when typing', async () => {
  const ui = launchApp({ base: 'http://127.0.0.1:9', width: 320 });
  await ui.settle(500);
  ui.document.querySelector('[data-action="start-ride"]').click();
  await ui.settle(100);

  // Focus preservation covers summary too, not only data-action/id.
  const summary = [...ui.document.querySelectorAll('summary')]
    .find((el) => el.textContent.includes('تفاصيل متقدمة'));
  assert.ok(summary, 'ride advanced summary rendered');
  summary.focus();
  ui.document.querySelector('[data-action="toggle-theme"]').click();
  await ui.settle(50);
  assert.equal(ui.document.activeElement.tagName, 'SUMMARY');
  assert.match(ui.document.activeElement.textContent, /تفاصيل متقدمة/);

  ui.setValue('#pickup-address', 'شارع أ');
  ui.setValue('#dropoff-address', 'شارع ب');
  ui.document.querySelector('[data-action="create-next"]').click();
  await ui.settle(100);

  const fare50 = ui.document.querySelector('[data-fare-value="50"]');
  const fare70 = ui.document.querySelector('[data-fare-value="70"]');
  assert.equal(fare50.getAttribute('aria-pressed'), 'true', 'default fare state is announced');
  assert.equal(fare70.getAttribute('aria-pressed'), 'false');
  fare70.click();
  await ui.settle(50);
  assert.equal(ui.document.querySelector('[data-fare-value="70"]').getAttribute('aria-pressed'), 'true');
  assert.equal(ui.document.querySelector('[data-fare-value="50"]').getAttribute('aria-pressed'), 'false');

  ui.setValue('#proposed-fare', '50');
  assert.equal(fare50.getAttribute('aria-pressed'), 'true', 'typing syncs pressed state');
  assert.equal(fare70.getAttribute('aria-pressed'), 'false');
  assert.deepEqual(ui.audit('a11y2/create-fare'), []);
});

test('orders tabs are complete and poll status changes use the stable announcer', async () => {
  const ui = launchApp({ base, token: customer.token, width: 320 });
  await ui.waitFor('signed-in boot', () => (
    ui.requests.some((row) => row.path === '/api/me' && row.status === 200)
    && ui.document.querySelector('.bottom-nav')
  ));
  await ui.settle(300);
  await ui.clickView('orders');
  await ui.waitFor('orders tabs', () => ui.document.querySelector('[data-orders-filter="active"]'));

  const active = ui.document.querySelector('[data-orders-filter="active"]');
  const done = ui.document.querySelector('[data-orders-filter="done"]');
  assert.equal(active.getAttribute('aria-selected'), 'true');
  assert.equal(active.getAttribute('tabindex'), '0');
  assert.equal(done.getAttribute('aria-selected'), 'false');
  assert.equal(done.getAttribute('tabindex'), '-1');
  assert.equal(active.getAttribute('aria-controls'), 'orders-panel');
  assert.equal(ui.document.getElementById('orders-panel').getAttribute('aria-labelledby'), 'orders-tab-active');

  active.focus();
  active.dispatchEvent(new MiniEvent('keydown', { bubbles: true, key: 'ArrowLeft' }));
  await ui.settle(100);
  assert.equal(ui.document.querySelector('[data-orders-filter="done"]').getAttribute('aria-selected'), 'true');
  assert.equal(ui.document.activeElement.dataset.ordersFilter, 'done', 'RTL ArrowLeft focuses next tab');
  assert.equal(ui.document.getElementById('orders-panel').getAttribute('aria-labelledby'), 'orders-tab-done');
  assert.deepEqual(ui.audit('a11y2/orders-tabs'), []);

  const announcer = ui.document.getElementById('status-announcer');
  assert.ok(announcer, 'stable announcer exists outside recreated app content');
  assert.equal(announcer.getAttribute('aria-live'), 'polite');
  assert.equal(announcer.textContent, '');

  server.db.prepare("UPDATE orders SET status='cancelled', cancellation_reason='اختبار إعلان', cancelled_at=?, updated_at=? WHERE id=?")
    .run(new Date().toISOString(), new Date().toISOString(), order.id);
  ui.document.dispatchEvent({ type: 'visibilitychange' });
  await ui.waitFor('status announcement', () => announcer.textContent.includes('تغيرت حالة طلب اشتريلي'));
  assert.match(announcer.textContent, /اتلغى/);
});

test('selected admin chips and command results use truthful semantics', () => {
  for (const action of [
    'capability-reason-chip', 'captain-fee-value', 'captain-fee-reason-chip',
    'captain-order-fee-value',
  ]) {
    assert.match(app, new RegExp(`data-action="${action}"[^>]*aria-pressed=`), action);
    assert.match(app, new RegExp(`syncChoiceChips\\('\\[data-action="${action}"\\]'`), `${action} typing sync`);
  }
  assert.doesNotMatch(app, /role="listbox"|role="option"/,
    'command results are ordinary buttons, not a fake listbox');
  assert.match(app, /admin-action-results" role="group" aria-label="اختصارات الإدارة"/);
  assert.match(index, /id="status-announcer" class="sr-only" role="status" aria-live="polite" aria-atomic="true"/);
  assert.match(harness, /summary,\[role="button"\]/, 'role crawl audits summary names');
  assert.match(harness, /active button without pressed\/selected\/current state/,
    'future visual-only selected buttons fail the crawl');
});

test('44px targets, spacing, 200% wrapping and no swipe-only discovery', () => {
  assert.match(css, /\.btn,\.ghost,\.small-btn,\.text-btn,\.ux-chip,\.support-chip,\.admin-chip\{min-width:44px\}/);
  assert.match(css, /\.top-actions\{gap:8px\}/);
  assert.match(css, /\.bottom-nav\{gap:8px\}/);
  assert.match(css, /\.tabs,\.filter-tabs\{gap:8px;padding:6px\}/);
  assert.match(css, /@media\(max-width:640px\)\{[\s\S]*?\.support-status-chips,\.support-quick-chips,\.admin-chip-row,\.chip-row\{\s*flex-wrap:wrap;overflow:visible/);
  assert.match(css, /\.rail\{grid-auto-flow:row;grid-auto-columns:minmax\(0,1fr\);overflow:visible;scroll-snap-type:none\}/);
  assert.match(css, /\.admin-account-list,\.captain-order-list\{max-height:none;overflow:visible/);
  assert.match(css, /\.icon-btn \.dot\{height:auto;min-height:20px/);
  assert.match(css, /\.avatar\{width:auto;height:auto;min-width:44px;min-height:44px/);
  // No gesture handler owns an action; pointerdown only warms Firebase.
  assert.doesNotMatch(app, /touchstart|touchmove|touchend|pointermove|dragstart|swipe/i);
  assert.match(app, /Warm Firebase on intent only: auth screen idle, pointerdown, or focus/);
});

test('reduced motion stops CSS motion and JS smooth scrolling', () => {
  assert.match(css, /@media\(prefers-reduced-motion:reduce\)\{\s*html\{scroll-behavior:auto\}/);
  assert.match(css, /\*,\*::before,\*::after\{animation-duration:\.01ms!important;animation-iteration-count:1!important;transition-duration:\.01ms!important;scroll-behavior:auto!important\}/);
  assert.match(app, /preferredScrollBehavior = \(\) => window\.matchMedia\?\.\('\(prefers-reduced-motion: reduce\)'\)\.matches \? 'auto' : 'smooth'/);
  const scrollIntoViewCalls = [...app.matchAll(/scrollIntoView\(\{([^}]*)\}\)/g)].map((match) => match[1]);
  assert.ok(scrollIntoViewCalls.length >= 5);
  for (const call of scrollIntoViewCalls) assert.match(call, /preferredScrollBehavior\(\)/);
  assert.doesNotMatch(app, /\.animate\(/, 'no Web Animations bypass');
});
