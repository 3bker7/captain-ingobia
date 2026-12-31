'use strict';

/*
 * Onboarding audit, second pass (2026-12-31): skip is stored and never
 * a dead end, an existing account never flashes the explanation while
 * its orders load, an unverified captain is not promised available
 * orders by the slides (the honest documents/approval state stands
 * alone, with no invented approval time), and first-session prompts
 * do not stack. Mini-DOM + local API only — not a phone proof.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createApp } = require('../src/server');
const { launchApp } = require('./helpers/e2e-harness');

const root = path.join(__dirname, '..');
let seq = 77000000;
const phone = () => `010${String(seq++).slice(-8)}`;

async function setup(t) {
  const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(async () => { await new Promise((r) => server.close(r)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await fetch(`${base}${pathname}`, { method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json().catch(() => ({})) };
  };
  return { base, req };
}

test('new customer: explanation once, skip stored, usable home after skip and relaunch', async (t) => {
  const { base, req } = await setup(t);
  const customer = await req('/api/auth/register', { method: 'POST',
    body: { role: 'customer', name: 'عميلة جديدة', phone: phone(), password: 'password123', gender: 'female' } });
  assert.equal(customer.status, 201, JSON.stringify(customer.data));

  const storage = new Map();
  const ui = launchApp({ base, token: customer.data.token, width: 320, storage, onboardingSeen: false });
  await ui.settle(500);
  assert.ok(ui.document.querySelector('.onboarding-card'), 'first use shows the short explanation');
  assert.ok(ui.document.querySelector('[data-action="start-ride"]'), 'services stay usable beside it');

  await ui.click('[data-action="onboarding-skip"]');
  await ui.settle(150);
  assert.equal(ui.document.querySelector('.onboarding-card'), null, 'skip closes it at once');
  assert.equal(storage.get('ingobia_onboarding_seen_customer'), '1', 'skip is stored per role');
  assert.ok(ui.document.querySelector('[data-action="start-ride"]'), 'skip lands on a usable home, not a dead end');

  const relaunched = launchApp({ base, token: customer.data.token, width: 320, storage, onboardingSeen: false });
  await relaunched.settle(500);
  assert.equal(relaunched.document.querySelector('.onboarding-card'), null, 'never shows again on this device');
});

test('existing customer with a real order is never shown the explanation', async (t) => {
  const { base, req } = await setup(t);
  const customer = await req('/api/auth/register', { method: 'POST',
    body: { role: 'customer', name: 'عميل قديم', phone: phone(), password: 'password123', gender: 'male' } });
  assert.equal(customer.status, 201, JSON.stringify(customer.data));
  const order = await req('/api/orders', { method: 'POST', token: customer.data.token,
    body: { type: 'purchase', placeName: 'محل', pickupAddress: 'شارع أ', dropoffAddress: 'شارع ب',
      details: 'حاجة', purchaseEstimate: 100, proposedFare: 50,
      idempotencyKey: 'ob2-existing-order-123456' } });
  assert.equal(order.status, 201, JSON.stringify(order.data));

  const ui = launchApp({ base, token: customer.data.token, width: 320, onboardingSeen: false });
  await ui.settle(500);
  assert.equal(ui.document.querySelector('.onboarding-card'), null,
    'no marker needed: real orders mean not a first use');
});

test('unverified captain: honest documents state, no slides promising available orders', async (t) => {
  const { base, req } = await setup(t);
  const captain = await req('/api/auth/register', { method: 'POST',
    body: { role: 'captain', name: 'كابتن جديد', phone: phone(), password: 'password123', gender: 'male' } });
  assert.equal(captain.status, 201, JSON.stringify(captain.data));
  assert.notEqual(captain.data.user.verificationStatus, 'verified');

  const ui = launchApp({ base, token: captain.data.token, width: 320, onboardingSeen: false });
  await ui.settle(500);
  assert.equal(ui.document.querySelector('.onboarding-card'), null,
    'slides wait for verification instead of promising orders he cannot see');
  assert.match(ui.text(), /قبل ظهور الطلبات|بعد اعتماد التحقق/,
    'the explicit documents/approval state is what he sees');
  assert.doesNotMatch(ui.text(), /خلال 24 ساعة|خلال يوم|موافقة خلال/,
    'no invented approval time');
});

test('first-session prompts do not stack and minimum data stays minimum', () => {
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  assert.match(app, /installPromptEligible\(\) && !onboardingVisible\(\)/,
    'install banner waits while the explanation is showing');
  assert.match(app, /state\.user && !state\.ordersLoaded\) return false/,
    'signed-in explanation waits until orders are known (no flash)');
  // Minimum before the first order is name + phone + gender (gender is
  // product law for preference/safety); no photo, email, address or
  // preferences gate the first order.
  const gate = app.match(/const profileIncomplete =[\s\S]*?;\n/)[0];
  assert.match(gate, /needsPhone/);
  assert.match(gate, /needsGender/);
  assert.doesNotMatch(gate, /address|photo|email|preference/i);
});
