'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createApp } = require('../src/server');
const { launchApp } = require('./helpers/e2e-harness');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

async function setup(t) {
  const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await fetch(`${base}${pathname}`, { method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json().catch(() => ({})) };
  };
  return { base, req };
}

test('GPS is press-only, fresh, honest about unknown accuracy, and stale saved label is not current', async (t) => {
  const { base } = await setup(t);
  const calls = [];
  const positions = [
    { coords: { latitude: 30.58, longitude: 31.50, accuracy: 20 }, timestamp: Date.now() - 120000 },
    { coords: { latitude: 30.5877, longitude: 31.5020, accuracy: 0 }, timestamp: Date.now() },
  ];
  const geolocation = {
    getCurrentPosition(ok, fail, options) {
      calls.push(options);
      ok(positions.shift());
    },
  };
  const storage = new Map();
  const ui = launchApp({ base, storage, geolocation });
  await ui.settle(300);
  assert.equal(calls.length, 0, 'no GPS request on app open');
  await ui.click('[data-action="toggle-location"]');
  await ui.settle(100);
  assert.equal(calls.length, 0, 'opening the location editor does not request GPS');
  await ui.click('[data-action="geo-home"]');
  await ui.settle(200);
  assert.equal(calls.length, 2, 'stale reading retries once');
  assert.ok(calls.every((o) => o.maximumAge === 0 && o.enableHighAccuracy === true));
  assert.match(ui.text(), /دقة الموقع غير معروفة/);
  const saved = JSON.parse(storage.get('ingobia_location')).value;
  assert.equal(saved.label, 'موقعي الحالي');
  assert.equal(saved.accuracy, '', 'zero accuracy is unknown, never stored as a valid measurement');
  assert.equal(saved.source, 'gps');
  assert.ok(Math.abs(Date.now() - saved.capturedAt) < 10000);

  const wrapper = JSON.parse(storage.get('ingobia_location'));
  wrapper.value.capturedAt = Date.now() - 20 * 60 * 1000;
  storage.set('ingobia_location', JSON.stringify(wrapper));
  const resumed = launchApp({ base, storage, geolocation });
  await resumed.settle(300);
  assert.match(resumed.text(), /موقع محفوظ سابقًا/);
  assert.doesNotMatch(resumed.document.querySelector('.location-strip').textContent, /موقعي الحالي/);
});

test('invalid GPS coordinates fall back to manual entry without storing a pin', async (t) => {
  const { base } = await setup(t);
  const storage = new Map();
  const geolocation = {
    getCurrentPosition(ok) {
      ok({ coords: { latitude: 999, longitude: 31.5, accuracy: 5 }, timestamp: Date.now() });
    },
  };
  const ui = launchApp({ base, storage, geolocation });
  await ui.settle(300);
  await ui.click('[data-action="toggle-location"]');
  await ui.click('[data-action="geo-home"]');
  await ui.settle(200);
  assert.match(ui.text(), /اكتب العنوان يدويًا/);
  assert.equal(storage.has('ingobia_location'), false);
});

test('editing a saved-address text clears its GPS pin instead of keeping exact coords for another place', async (t) => {
  const { base, req } = await setup(t);
  const registered = await req('/api/auth/register', { method: 'POST', body: {
    role: 'customer', name: 'عميل', phone: '01077770001', password: 'password123', gender: 'male',
  } });
  assert.equal(registered.status, 201, JSON.stringify(registered.data));
  const originalFetch = global.fetch;
  global.fetch = async (url, options) => {
    if (String(url).includes('nominatim.openstreetmap.org')) {
      return { ok: true, json: async () => ({ display_name: 'حي الزهور، الزقازيق، الشرقية، مصر' }) };
    }
    return originalFetch(url, options);
  };
  t.after(() => { global.fetch = originalFetch; });
  const geolocation = {
    getCurrentPosition(ok) {
      ok({ coords: { latitude: 30.5877, longitude: 31.5020, accuracy: 12 }, timestamp: Date.now() });
    },
  };
  const ui = launchApp({ base, token: registered.data.token, geolocation });
  await ui.settle(500);
  await ui.click('[data-view="profileAddresses"]');
  await ui.settle(300);
  ui.setValue('#saved-address-form [name="address"]', 'شارع البحر');
  await ui.click('[data-action="geo-address"]');
  await ui.settle(300);
  assert.ok(ui.document.querySelector('#saved-address-form .pin-confirm'), 'pin confirmation appears after GPS');
  ui.setValue('#saved-address-form [name="address"]', 'شارع مختلف تمامًا');
  await ui.settle(100);
  assert.equal(ui.document.querySelector('#saved-address-form .pin-confirm'), null);
  assert.match(ui.text(), /شيلنا دبوس الموقع السابق/);
});

test('location law guards: no watch/background permission, exact location masked before acceptance', () => {
  const app = read('public/app.js');
  const manifest = read('android/app/src/main/AndroidManifest.xml');
  assert.doesNotMatch(app, /watchPosition/);
  assert.equal((app.match(/getCurrentPosition/g) || []).length, 1, 'one one-shot GPS call site');
  assert.match(app, /maximumAge: 0/);
  assert.doesNotMatch(manifest, /ACCESS_BACKGROUND_LOCATION|FOREGROUND_SERVICE_LOCATION/);
  assert.match(manifest, /ACCESS_COARSE_LOCATION/);
  assert.match(manifest, /ACCESS_FINE_LOCATION/);
  for (const f of ['src/server.js', 'worker/src/index.js']) {
    const src = read(f);
    assert.match(src, /pickupAccuracy: null, dropoffAccuracy: null, coordinatesExact: false/, f);
    assert.match(src, /Math\.round\(Number\(v\) \* 10\) \/ 10/, `${f} masks coordinates to 1 decimal before acceptance`);
  }
});
