'use strict';

/*
 * Forms/errors second audit (2026-12-31): trunkless Egyptian phone
 * (1012345678) and dotted account phone must be the same identity as
 * 010…/+20…, Arabic-Indic money must read as money, and multi-field
 * validation must focus the FIRST bad field, not the last.
 * Real app.js in mini-DOM against the real local API for UI parts.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const domain = require('../src/domain');
const providers = require('../src/providers');
const { createApp } = require('../src/server');
const { launchApp } = require('./helpers/e2e-harness');
const { MiniEvent } = require('./helpers/mini-dom');

let worker;
test.before(async () => { worker = await import('../worker/src/index.js'); });

test('forms-audit: trunkless and dotted Egyptian phones are one identity', () => {
  for (const validate of [domain, worker]) {
    assert.equal(validate.normalizeContactPhone('1012345678'), '01012345678');
    assert.equal(validate.normalizeContactPhone('١٠١٢٣٤٥٦٧٨'), '01012345678');
    assert.equal(validate.normalizeContactPhone('(010) 1234.5678'), '01012345678');
    const delivery = validate.validateOrderInput({
      type: 'pickup_delivery', placeName: 'محل', pickupAddress: 'شارع أ',
      dropoffAddress: 'شارع ب', details: 'حاجة', proposedFare: 50,
      recipientName: 'أحمد محمود', recipientPhone: '1012345678',
    });
    assert.equal(delivery.ok, true, delivery.errors.join());
    assert.equal(delivery.recipientPhone, '01012345678');
    // Genuinely wrong numbers stay refused: bad prefix, missing digit,
    // 11 digits starting 12.
    for (const bad of ['1312345678', '101234567', '12123456789']) {
      const refused = validate.validateOrderInput({
        type: 'pickup_delivery', placeName: 'محل', pickupAddress: 'شارع أ',
        dropoffAddress: 'شارع ب', details: 'حاجة', proposedFare: 50,
        recipientName: 'أحمد', recipientPhone: bad,
      });
      assert.equal(refused.ok, false, bad);
    }
  }
  for (const normalize of [providers.normalizeEgyptPhone, worker.normalizeEgyptPhone]) {
    assert.equal(normalize('1012345678'), '+201012345678');
    assert.equal(normalize('(010) 1234.5678'), '+201012345678');
    assert.equal(normalize('1312345678'), null);
  }
  assert.equal(worker.normalizeAccountPhone('1012345678'), '+201012345678');
  assert.equal(worker.normalizeAccountPhone('(010) 1234.5678'), '+201012345678');
  assert.ok(worker.accountPhoneVariants('+201012345678').includes('1012345678'),
    'legacy trunkless rows are found as the same account');
});

test('forms-audit: Arabic-Indic money reads as money, garbage still refused', () => {
  for (const validate of [domain, worker]) {
    assert.equal(validate.money('٥٠'), 50);
    assert.equal(validate.money('٥٠٫٥'), 50.5);
    assert.equal(validate.money('١٬٢٥٠٫٧٥'), 1250.75);
    assert.equal(validate.money('۵۰'), 50);
    assert.equal(validate.money('٥٠ جنيه'), null);
    assert.equal(validate.money('٥٠٫٥٫٥'), null);
    const order = validate.validateOrderInput({
      type: 'purchase', placeName: 'محل', pickupAddress: 'شارع أ',
      dropoffAddress: 'شارع ب', details: 'حاجة',
      purchaseEstimate: '٢٠٠', proposedFare: '٥٠٫٥',
    });
    assert.equal(order.ok, true, order.errors.join());
    assert.equal(order.proposedFare, 50.5);
    assert.equal(order.purchaseEstimate, 200);
  }
});

let server; let base; let customer;
async function req(pathname, { method = 'GET', token, body } = {}) {
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, data: await response.json().catch(() => ({})) };
}

test.before(async () => {
  server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  const registered = await req('/api/auth/register', {
    method: 'POST',
    body: {
      role: 'customer', name: 'عميل النماذج', phone: '1077770001',
      password: 'password123', gender: 'male',
    },
  });
  assert.equal(registered.status, 201, JSON.stringify(registered.data));
  assert.equal(registered.data.user.phone, '+201077770001',
    'trunkless registration stores the canonical number');
  customer = registered.data;
});

test.after(async () => { await new Promise((resolve) => server.close(resolve)); });

test('forms-audit: same number in another spelling cannot re-register; login accepts all', async () => {
  const duplicate = await req('/api/auth/register', {
    method: 'POST',
    body: {
      role: 'customer', name: 'عميل تاني', phone: '01077770001',
      password: 'password123', gender: 'male',
    },
  });
  assert.equal(duplicate.status, 409, JSON.stringify(duplicate.data));
  for (const identifier of ['1077770001', '(010) 7777.0001', '١٠٧٧٧٧٠٠٠١', '+20 107 777 0001']) {
    const login = await req('/api/auth/login', {
      method: 'POST', body: { identifier, password: 'password123' },
    });
    assert.equal(login.status, 200, `${identifier}: ${JSON.stringify(login.data)}`);
    assert.equal(login.data.user.id, customer.user.id, identifier);
  }
});

test('forms-audit: UI accepts trunkless recipient and Arabic fare; first bad field keeps focus', async () => {
  const ui = launchApp({ base, token: customer.token, width: 320 });
  await ui.waitFor('signed-in boot', () => (
    ui.requests.some((row) => row.path === '/api/me' && row.status === 200)
    && ui.document.querySelector('.bottom-nav')
  ));
  await ui.settle(250);
  await ui.click('[data-action="start-purchase"]', 'start purchase');
  ui.setValue('#order-details', 'علبة لبن');
  await ui.click('[data-action="create-next"]', 'create next 1');
  ui.setValue('#place-name', 'سوبر ماركت النور');
  ui.setValue('#pickup-address', 'شارع الجمهورية، الزقازيق');
  ui.setValue('#dropoff-address', 'شارع المحطة، الزقازيق');
  ui.setValue('#recipient-name', 'أحمد محمود');
  ui.setValue('#recipient-phone', '1012345678');
  await ui.click('[data-action="create-next"]', 'create next 2');
  const estimate = await ui.waitFor('step 3', () => ui.document.querySelector('#purchase-estimate'));
  ui.setValue('#purchase-estimate', '٢٠٠');
  ui.setValue('#proposed-fare', '٥٠٫٥');
  assert.equal(estimate.value, '200', 'Arabic purchase estimate normalized in place');
  assert.equal(ui.document.querySelector('#proposed-fare').value, '50.5',
    'Arabic fare with decimal separator normalized in place');

  // Multi-field validation: browser fires invalid per bad field in DOM
  // order; focus must stay on the first, with an error under each.
  await ui.clickView('profile');
  await ui.click('[data-view="profileAddresses"]', 'addresses view');
  const form = await ui.waitFor('saved address form', () => ui.document.querySelector('#saved-address-form'));
  const label = form.querySelector('[name="label"]');
  const address = form.querySelector('[name="address"]');
  label.dispatchEvent(new MiniEvent('invalid', { bubbles: true, cancelable: true }));
  address.dispatchEvent(new MiniEvent('invalid', { bubbles: true, cancelable: true }));
  assert.equal(ui.document.activeElement, label, 'focus stays on first bad field');
  assert.ok(label.nextElementSibling?.classList?.contains('field-error'));
  assert.ok(address.nextElementSibling?.classList?.contains('field-error'));
});
