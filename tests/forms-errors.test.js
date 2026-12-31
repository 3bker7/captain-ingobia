'use strict';

/*
 * Forms/errors audit (2026-12-31): double-tap on click actions, draft
 * save/remove, Egyptian names/addresses/phones with spaces and +20
 * spellings, and field-anchored errors that clear when fixed.
 * Real app.js in the mini-DOM harness against the real local API for the
 * UI parts; domain validation runs on Node and Worker copies alike.
 * Not a browser/phone proof — that remains احمد's phone.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const domain = require('../src/domain');
const { createApp } = require('../src/server');
const { approveCaptainDocuments } = require('./helpers/captain-documents');
const { launchApp } = require('./helpers/e2e-harness');

let worker;
test.before(async () => {
  worker = await import('../worker/src/index.js');
});

const PHONE_SPELLINGS = [
  '01012345678',
  '+201012345678',
  '+20 101 234 5678',
  '00201012345678',
  '0020 101-234-5678',
  '201012345678',
  '20 101 234 5678',
  '(010) 1234.5678',
  '٠١٠١٢٣٤٥٦٧٨',
  '+٢٠ ١٠١ ٢٣٤ ٥٦٧٨',
];

test('forms-errors: Egyptian contact phones normalize from every spelling', () => {
  for (const validate of [domain, worker]) {
    for (const spelling of PHONE_SPELLINGS) {
      assert.equal(validate.normalizeContactPhone(spelling), '01012345678', spelling);
      const delivery = validate.validateOrderInput({
        type: 'pickup_delivery', placeName: 'محل', pickupAddress: 'شارع أ',
        dropoffAddress: 'شارع ب', details: 'حاجة', proposedFare: 50,
        recipientName: 'أحمد محمود', recipientPhone: spelling,
      });
      assert.equal(delivery.ok, true, `${spelling}: ${delivery.errors}`);
      assert.equal(delivery.recipientPhone, '01012345678', spelling);
      const ride = validate.validateOrderInput({
        type: 'ride', pickupAddress: 'شارع أ', dropoffAddress: 'شارع ب',
        proposedFare: 50, passengerCount: 1, vehicleType: 'taxi',
        passengerGender: 'male', passengerName: 'أحمد محمود',
        passengerPhone: spelling,
      });
      assert.equal(ride.ok, true, `${spelling}: ${ride.errors}`);
      assert.equal(ride.passengerPhone, '01012345678', spelling);
    }
    // A genuinely wrong Egyptian number is still refused, not repaired.
    const bad = validate.validateOrderInput({
      type: 'pickup_delivery', placeName: 'محل', pickupAddress: 'شارع أ',
      dropoffAddress: 'شارع ب', details: 'حاجة', proposedFare: 50,
      recipientName: 'أحمد', recipientPhone: '+20 131 234 5678',
    });
    assert.equal(bad.ok, false);
  }
});

test('forms-errors: names and addresses collapse phone-keyboard spacing', () => {
  for (const validate of [domain, worker]) {
    const order = validate.validateOrderInput({
      type: 'pickup_delivery',
      placeName: '  سوبر   ماركت\tالنور ',
      pickupAddress: 'شارع  الجمهورية،   الزقازيق',
      dropoffAddress: ' شارع المحطة،\nالزقازيق ',
      details: 'علبة   لبن', proposedFare: 50,
      recipientName: '  أحمد   محمود  ', recipientPhone: '01012345678',
    });
    assert.equal(order.ok, true, order.errors.join());
    assert.equal(order.placeName, 'سوبر ماركت النور');
    assert.equal(order.pickupAddress, 'شارع الجمهورية، الزقازيق');
    assert.equal(order.dropoffAddress, 'شارع المحطة، الزقازيق');
    assert.equal(order.recipientName, 'أحمد محمود');

    const saved = validate.validateSavedAddress({
      label: '  بيت   أمي ', address: ' شارع   النيل،  الزقازيق ',
      kind: 'home', notes: 'الدور   التاني',
    });
    assert.equal(saved.ok, true, saved.errors.join());
    assert.equal(saved.label, 'بيت أمي');
    assert.equal(saved.address, 'شارع النيل، الزقازيق');
    assert.equal(saved.notes, 'الدور التاني');
    // A non-string label/address is refused, never stored as
    // "[object Object]".
    assert.equal(validate.validateSavedAddress({
      label: { x: 1 }, address: ['شارع'], kind: 'home',
    }).ok, false);
  }
});

let server; let base; let admin; let customer; let captain;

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

async function register(role, phone, extra = {}) {
  const result = await req('/api/auth/register', {
    method: 'POST',
    body: {
      role, name: `  ${role}   رحلة  `, phone, password: 'password123',
      gender: 'male', ...extra,
    },
  });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result.data;
}

test.before(async () => {
  server = createApp({
    dbPath: ':memory:', allowDevAdminBootstrap: true,
    captainDocumentUploadsEnabled: true,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  admin = (await req('/api/auth/login', {
    method: 'POST',
    body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' },
  })).data;
  customer = await register('customer', '01077770001');
  captain = await register('captain', '01077770002', { vehicleType: 'سيارة' });
  const verification = await req('/api/me/verification', {
    method: 'POST', token: captain.token,
    body: {
      phone: '01077770002', gender: 'male', vehicleType: 'taxi',
      vehiclePlate: 'أ ب ج 321', documentReference: 'FORMS-CAPTAIN-1',
    },
  });
  assert.equal(verification.status, 200, JSON.stringify(verification.data));
  await approveCaptainDocuments(req, captain.token, admin.token);
  const verified = await req(`/api/admin/users/${captain.user.id}/verify`, {
    method: 'POST', token: admin.token, body: {},
  });
  assert.equal(verified.status, 200, JSON.stringify(verified.data));
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

test('forms-errors: saved passenger dedupes across phone spellings and spacing', async () => {
  assert.equal(customer.user.name, 'customer رحلة', 'register name collapsed');
  const first = await req('/api/me/passengers', {
    method: 'POST', token: customer.token,
    body: {
      name: '  أحمد   محمود ', relationship: 'son', gender: 'male',
      phone: '+20 101 234 5678',
    },
  });
  assert.equal(first.status, 201, JSON.stringify(first.data));
  assert.equal(first.data.passenger.name, 'أحمد محمود');
  assert.equal(first.data.passenger.phone, '01012345678');
  const again = await req('/api/me/passengers', {
    method: 'POST', token: customer.token,
    body: {
      name: 'أحمد محمود', relationship: 'son', gender: 'male',
      phone: '٠١٠١٢٣٤٥٦٧٨',
    },
  });
  assert.equal(again.status, 200, JSON.stringify(again.data));
  assert.equal(again.data.duplicatePrevented, true);
  assert.equal(again.data.passenger.id, first.data.passenger.id);
  const list = await req('/api/me/passengers', { token: customer.token });
  assert.equal(list.data.passengers.length, 1);
});

async function boot(token) {
  const ui = launchApp({ base, token, width: 320 });
  await ui.waitFor('signed-in boot', () => (
    ui.requests.some((row) => row.path === '/api/me' && row.status === 200)
    && ui.document.querySelector('.bottom-nav')
  ));
  await ui.settle(250);
  return ui;
}

test('forms-errors: field error sits under its field and clears when fixed; draft removed after order success', async () => {
  const ui = await boot(customer.token);
  await ui.click('[data-action="start-purchase"]', 'start purchase');
  // Empty details: the error lands directly after the details field.
  await ui.click('[data-action="create-next"]', 'next with empty details');
  const details = ui.document.querySelector('#order-details');
  assert.ok(details.classList.contains('field-invalid'), 'details marked invalid');
  const note = details.nextElementSibling;
  assert.ok(note?.classList?.contains('field-error'), 'error note under the field');
  assert.match(note.textContent, /احتياجك/);
  // Fixing the field clears the error immediately.
  ui.setValue('#order-details', 'علبة لبن وخبز');
  assert.equal(details.classList.contains('field-invalid'), false);
  assert.equal(ui.document.querySelector('.field-error'), null);
  // The typed draft is persisted while creating…
  assert.ok(ui.storage.has('ingobia_order_draft'), 'draft saved during create');
  await ui.click('[data-action="create-next"]', 'create next 1');
  ui.setValue('#place-name', 'سوبر ماركت النور');
  ui.setValue('#pickup-address', 'شارع الجمهورية، الزقازيق');
  ui.setValue('#dropoff-address', 'شارع المحطة، الزقازيق');
  await ui.click('[data-action="create-next"]', 'create next 2');
  ui.setValue('#purchase-estimate', '200');
  ui.setValue('#proposed-fare', '50');
  const submit = ui.document.querySelector('#order-form button[type="submit"]');
  // Double-tap the submit: one order only.
  submit.click();
  submit.click();
  await ui.waitFor('order published', () => (
    ui.requests.some((row) => row.path === '/api/orders' && row.status === 201)
  ));
  await ui.settle(400);
  const creates = ui.requests.filter(
    (row) => row.method === 'POST' && row.path === '/api/orders',
  );
  assert.equal(creates.length, 1, `one create request, got ${creates.length}`);
  // …and removed from storage after success, not rewritten empty.
  assert.equal(ui.storage.has('ingobia_order_draft'), false, 'draft removed after success');
  assert.equal(ui.storage.has('ingobia_create_resume'), false, 'resume marker removed');
});

test('forms-errors: double-tap direct accept sends one offer', async () => {
  const mine = await req('/api/orders/mine', { token: customer.token });
  const orderId = mine.data.orders[0].id;
  const ui = await boot(captain.token);
  await ui.clickView('orders');
  const button = await ui.waitFor('direct accept button', () => (
    ui.document.querySelector(`[data-action="direct-accept"][data-order="${orderId}"]`)
  ));
  button.click();
  button.click();
  await ui.waitFor('offer sent', () => (
    ui.requests.some((row) => row.path === `/api/orders/${orderId}/offers` && row.status === 201)
  ));
  await ui.settle(400);
  const offers = ui.requests.filter(
    (row) => row.method === 'POST' && row.path === `/api/orders/${orderId}/offers`,
  );
  assert.equal(offers.length, 1, `one offer request, got ${offers.length}`);
  assert.equal(ui.document.querySelector('.field-error'), null);
});
