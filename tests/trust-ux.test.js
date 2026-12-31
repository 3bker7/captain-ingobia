'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');

const reorderSource = app.slice(app.indexOf('function reorderDraft(order)'),
  app.indexOf('const isActive ='));
const reorderDraft = new Function(`${reorderSource}; return reorderDraft;`)();

const oldOrder = (overrides = {}) => ({
  type: 'purchase', placeName: 'محل', pickupAddress: 'شارع الاستلام',
  pickupLat: 30.1, pickupLng: 31.2, dropoffAddress: 'شارع التوصيل',
  dropoffLat: 30.2, dropoffLng: 31.3, pickupPinConfirmed: true,
  dropoffPinConfirmed: true, pickupAccuracy: 12, dropoffAccuracy: 9,
  locationExact: true, details: 'لبن وخبز', quantity: '2', notes: 'بديل مقبول',
  purchaseEstimate: 200, proposedFare: 50, finalFare: 70, promisedMinutes: 30,
  passengerCount: 2, vehiclePreference: 'comfort', vehicleType: 'motorcycle',
  preferredCaptainGender: 'female', stops: 'وقفة',
  passengerGender: 'female', passengerRelationship: 'daughter',
  passengerName: 'راكبة قديمة', passengerPhone: '01000000000',
  recipientName: 'مستلم قديم', recipientPhone: '01100000000',
  ...overrides,
});

test('trust UX: rating has no preselected stars and choice is mandatory', () => {
  const form = app.slice(app.indexOf('function ratingComplaintForms(order)'),
    app.indexOf('function orderCard(order'));
  assert.match(form, /<select id="rating-stars-[^"]*" name="stars" required><option value="" selected>اختار النجوم بنفسك<\/option>/);
  assert.doesNotMatch(form, /<option>5<\/option>/);
  assert.doesNotMatch(form, /<option value="5" selected>/);
  // Optional tag is not preselected either, so no praise is invented.
  assert.match(form, /<select id="rating-tag-[^"]*" name="tag"><option value="" selected>من غير اختيار<\/option>/);
  const submit = app.slice(app.indexOf("form.classList.contains('rating-form')"),
    app.indexOf("form.classList.contains('complaint-form')"));
  assert.match(submit, /if \(!Number\.isInteger\(stars\) \|\| stars < 1 \|\| stars > 5\)/);
  assert.match(submit, /اختار عدد النجوم بنفسك الأول/);
  assert.match(submit, /tags: data\.tag \? \[data\.tag\] : \[\]/);
});

test('trust UX: reorder drops fare, estimate, pin confirmation and people data', () => {
  for (const type of ['purchase', 'ride', 'pickup_delivery']) {
    const draft = reorderDraft(oldOrder({ type }));
    assert.equal(draft.proposedFare, '', `${type} fare must be re-entered`);
    assert.equal(draft.purchaseEstimate, type === 'purchase' ? '' : '0',
      `${type} estimate must be re-entered`);
    assert.equal(draft.pickupPinConfirmed, '');
    assert.equal(draft.dropoffPinConfirmed, '');
    assert.equal(draft.pickupAccuracy, '');
    assert.equal(draft.dropoffAccuracy, '');
    assert.equal(draft.pickupSavedAddressId, '');
    assert.equal(draft.dropoffSavedAddressId, '');
    assert.equal(draft.passengerGender, '');
    assert.equal(draft.passengerRelationship, '');
    assert.equal(draft.passengerName, '');
    assert.equal(draft.passengerPhone, '');
    assert.equal(draft.savedPassengerId, '');
    assert.equal(draft.savePassenger, '');
    assert.equal(draft.recipientName, '');
    assert.equal(draft.recipientPhone, '');
    assert.equal(draft.promisedMinutes, '');
    // The need and place stay only as review material.
    assert.equal(draft.details, 'لبن وخبز');
    assert.equal(draft.pickupAddress, 'شارع الاستلام');
    assert.equal(draft.dropoffAddress, 'شارع التوصيل');
    assert.equal(draft.pickupLat, 30.1);
    assert.equal(draft.dropoffLng, 31.3);
  }
});

test('trust UX: reorder opens location review before the blank price step', () => {
  assert.match(app, /startCreate\(reorderDraft\(order\), order\.type === 'ride' \? 1 : 2, \{ reorderReview: true \}\)/);
  assert.doesNotMatch(app, /proposedFare: String\(order\.finalFare/);
  assert.doesNotMatch(app, /pickupPinConfirmed: order\.pickupPinConfirmed/);
  assert.match(app, /class="notice-card compact reorder-review" role="status"/);
  assert.match(app, /راجع الموقع وأكّد الدبوس بنفسك/);
  assert.match(app, /القديمة ما اتنقلتش/);
  assert.match(app, /placeholder="اكتب أجرتك"/);
  // A fresh start clears the review banner; only reorder sets it.
  assert.match(app, /state\.reorderReview = Boolean\(options\.reorderReview\)/);
});
