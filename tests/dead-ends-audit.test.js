'use strict';

/*
 * Dead-ends second verification (2026-12-31): every empty/error/locked
 * state must name why and offer a working exit. Confirmed gaps fixed:
 * ban appeal API existed with no screen reaching it (and its Google
 * button sent no identifier, so it always failed), the captain order-
 * suspension card had reason+until but no support route, and the legal
 * consent card lived only in the profile while the lock is hit on home.
 * Real app.js in mini-DOM against the real local API; not phone proof.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createApp } = require('../src/server');
const { launchApp, handledActions } = require('./helpers/e2e-harness');

const root = path.join(__dirname, '..');
const appSource = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');

let server; let base;
let banned; let captain; let consentCustomer;

async function req(pathname, { method = 'GET', token, body } = {}) {
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, data: await response.json().catch(() => ({})) };
}

async function register(role, phone) {
  const result = await req('/api/auth/register', {
    method: 'POST',
    body: { role, name: `${role} dead-end-2`, phone, password: 'password123', gender: 'male' },
  });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result.data;
}

test.before(async () => {
  server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;

  banned = await register('customer', '01088883001');
  server.db.prepare("UPDATE users SET status='suspended', ban_until=?, ban_reason=? WHERE id=?")
    .run(new Date(Date.now() + 7 * 86400000).toISOString(), 'سبب اختبار', banned.user.id);

  captain = await register('captain', '01088883002');
  server.db.prepare('UPDATE users SET order_suspended_until=?, suspension_reason=? WHERE id=?')
    .run(new Date(Date.now() + 3 * 86400000).toISOString(), 'إيقاف اختبار عن الطلبات', captain.user.id);

  consentCustomer = await register('customer', '01088883003');
  server.db.prepare('DELETE FROM consent_records WHERE user_id=?').run(consentCustomer.user.id);
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

test('suspended account reaches a working appeal form from sign-in', async () => {
  const ui = launchApp({ base, width: 320 });
  await ui.settle(300);
  await ui.clickView('profile');
  await ui.waitFor('auth view', () => ui.document.querySelector('#ban-appeal-form'));
  assert.match(ui.text(), /حسابك موقوف؟ قدّم اعتراض/);
  assert.deepEqual(ui.audit('dead-ends-2/auth'), []);

  ui.setValue('#appeal-identifier', '01088883001');
  ui.setValue('#appeal-password', 'password123');
  ui.setValue('#appeal-message', 'أعترض على الإيقاف وأطلب مراجعة السبب.');
  ui.document.querySelector('#ban-appeal-form button[type="submit"]').click();
  await ui.waitFor('appeal accepted', () => ui.text().includes('الاعتراض وصل لفريق الدعم للمراجعة'));
  const thread = server.db.prepare(
    "SELECT * FROM support_threads WHERE user_id=? AND category='appeal'",
  ).get(banned.user.id);
  assert.ok(thread, 'appeal thread created');
  assert.equal(thread.status, 'open');

  // Second appeal is a duplicate, said plainly, not a silent second thread.
  ui.setValue('#appeal-identifier', '+201088883001');
  ui.setValue('#appeal-password', 'password123');
  ui.setValue('#appeal-message', 'أعترض مرة أخرى على الإيقاف.');
  ui.document.querySelector('#ban-appeal-form button[type="submit"]').click();
  await ui.waitFor('duplicate appeal note', () => ui.text().includes('ما عملناش نسخة تانية'));
  const count = server.db.prepare(
    "SELECT COUNT(*) AS c FROM support_threads WHERE user_id=? AND category='appeal'",
  ).get(banned.user.id);
  assert.equal(count.c, 1);
});

test('appeal Google proof sends the identifier (was always 422)', () => {
  const handler = appSource.slice(appSource.indexOf("action === 'appeal-google'"));
  assert.match(handler.slice(0, 2200), /body: \{ identifier, idToken, message \}/);
  assert.match(handler.slice(0, 2200), /ingobiaGoogleCurrentToken/);
  assert.match(handler.slice(0, 2200), /saveBanAppealDraft\(\)/);
});

test('captain order suspension card opens linked support', async () => {
  const ui = launchApp({ base, token: captain.token, width: 320 });
  await ui.waitFor('suspension card', () => ui.text().includes('موقوف عن استقبال الطلبات'));
  assert.match(ui.text(), /إيقاف اختبار عن الطلبات/);
  assert.match(ui.text(), /بعد الوقت ده الطلبات هترجع تظهر/);
  const button = [...ui.document.querySelectorAll('[data-action="support-for-order"]')]
    .find((el) => el.textContent.includes('عن الإيقاف'));
  assert.ok(button, 'support exit on suspension card');
  assert.deepEqual(ui.audit('dead-ends-2/captain-home'), []);
  button.click();
  await ui.waitFor('support composer', () => ui.document.querySelector('#support-new-body'));
  assert.match(ui.document.querySelector('#support-new-body').value, /موقوف عن استقبال الطلبات/);
});

test('legal consent lock is escapable from home, not only profile', async () => {
  const ui = launchApp({ base, token: consentCustomer.token, width: 320 });
  await ui.waitFor('consent card on home', () => ui.document.querySelector('[data-action="accept-consent"]'));
  assert.match(ui.text(), /في تحديث للبنود محتاج موافقتك/);
  assert.deepEqual(ui.audit('dead-ends-2/consent-home'), []);
  ui.document.querySelector('[data-action="accept-consent"]').click();
  await ui.waitFor('consent accepted', () => !ui.document.querySelector('[data-action="accept-consent"]'));
  const rows = server.db.prepare('SELECT COUNT(*) AS c FROM consent_records WHERE user_id=?').get(consentCustomer.user.id);
  assert.ok(rows.c >= 2, 'consent recorded');
});

test('every rendered button action has a handler; no coming-soon button', () => {
  const rendered = new Set([...appSource.matchAll(/data-action="([a-z0-9-]+)"/g)].map((m) => m[1]));
  const handled = handledActions(appSource);
  assert.deepEqual([...rendered].filter((action) => !handled.has(action)), []);
  assert.doesNotMatch(appSource, /قريبًا|قريبا|TODO|lorem|نص تجريبي/);
});
