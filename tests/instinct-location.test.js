'use strict';
// Instinct location proposal, inspected 2026-12-31.
// Kept: permission only on explicit press (never on app open), manual
// address always beside it, accuracy shown and >100m called unclear,
// pin unconfirmed until the user reviews/confirms, exact address/coords
// masked server-side before acceptance.
// Rejected: «نقرب لك الكابتن» / nearest-captain copy — no live captain
// location or proximity matching exists in the product.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const app = read('public/app.js');

test('location permission is requested only from explicit buttons, never on open', () => {
  assert.doesNotMatch(app, /watchPosition/);
  // definition + one stale-reading retry + four explicit button actions
  assert.equal((app.match(/geolocate\(/g) || []).length, 6);
  for (const action of ['geo-home', 'geo-address', 'geo-pickup', 'geo-dropoff']) {
    assert.match(app, new RegExp(`action === '${action}'[^\\n]*geolocate\\(`), action);
  }
  assert.match(app, /الإذن بيُطلب لما تدوس الزر بس، عشان نملأ العنوان\. تقدر تكتب العنوان بنفسك من غير إذن/);
  // one hint beside every geo button (home, ride pickup/dropoff,
  // purchase pickup/dropoff, saved address)
  assert.equal((app.match(/\$\{geoHintHtml\(\)\}/g) || []).length, 6);
  // manual alternative fields stay present beside the buttons
  for (const id of ['manual-location', 'pickup-address', 'dropoff-address']) {
    assert.match(app, new RegExp(`id="${id}"`), id);
  }
});

test('denied permission reassures and falls back to manual, no nearest claim', () => {
  assert.match(app, /مفيش مشكلة\. اكتب عنوانك بنفسك وهنكمل، أو فعّل إذن الموقع من إعدادات المتصفح لو حابب/);
  assert.doesNotMatch(app, /نقرب لك|أقرب كابتن|الطلبات القريبة|الأقرب لك/);
});

test('accuracy is shown, >100m is unclear, pin stays unconfirmed until review', () => {
  assert.match(app, /const lowAccuracy = accuracy === '' \|\| accuracy > 100/);
  assert.match(app, /مكانك مش واضح، اتأكد من العنوان المكتوب أو اتحرك لمكان مفتوح وجرّب تاني/);
  assert.match(app, /دقة الموقع حوالي \$\{Math\.round\(accuracy\)\} متر/);
  // a fresh GPS fix always resets confirmation; reverse geocode only
  // fills a placeholder label and never confirms the pin
  assert.match(app, /state\.draft\[`\$\{prefix\}PinConfirmed`\] = ''/);
  assert.match(app, /Pin stays unconfirmed: the user still reviews and confirms it/);
  assert.match(app, /راجع العنوان المكتوب قبل التأكيد/);
  // stale reading is retried once fresh, then disclosed
  assert.match(app, /\(ageUnknown \|\| ageMs > 60000\) && !retriedStale/);
  assert.match(app, /القراءة من حوالي/);
});

test('exact location stays masked before acceptance in Node and Worker', () => {
  for (const f of ['src/server.js', 'worker/src/index.js']) {
    const src = read(f);
    assert.match(src, /const exactLocation = privilegedViewer/, f);
    assert.match(src, /activeCaptainStages\.includes\(order\.status\)/, f);
    assert.match(src, /pickupAddress: exactLocation \? order\.pickup_address : pickupArea/, f);
    assert.match(src, /pickupAccuracy: null, dropoffAccuracy: null, coordinatesExact: false/, f);
    assert.match(src, /stops: exactLocation \? order\.stops : null/, f);
  }
  // behavioural proof lives in tests/gps-privacy.test.js (Node+Worker)
});
