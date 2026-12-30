'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const domain = require('../src/domain');

test('minimum captain fare is 30 EGP and purchase money stays separate', () => {
  const base = { type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب', details: 'طلب', purchaseEstimate: 200 };
  assert.equal(domain.validateOrderInput({ ...base, proposedFare: 29 }).ok, false);
  assert.equal(domain.validateOrderInput({ ...base, proposedFare: 30 }).ok, true);
});

test('platform fee tiers and no invented tier above 200', () => {
  assert.equal(domain.feeForFare(30), 0);
  assert.equal(domain.feeForFare(49), 0);
  assert.equal(domain.feeForFare(50), 10);
  assert.equal(domain.feeForFare(100), 10);
  assert.equal(domain.feeForFare(101), 15);
  assert.equal(domain.feeForFare(200), 15);
  assert.equal(domain.feeForFare(201), null);
});

test('negotiation day resets by Africa/Cairo date', () => {
  assert.equal(domain.cairoDateKey(new Date('2026-12-30T21:30:00Z')), '2026-12-30');
  assert.equal(domain.cairoDateKey(new Date('2026-12-30T22:30:00Z')), '2026-12-31');
});

test('top captain eligibility starts at 50 completed orders and ignores purchased points', () => {
  assert.equal(domain.captainScore({ completedOrders: 49, averageRating: 5, purchasedPoints: 999 }), null);
  const low = domain.captainScore({ completedOrders: 50, averageRating: 3, cancellationRate: 0.2, provenComplaints: 2, purchasedPoints: 999 });
  const high = domain.captainScore({ completedOrders: 50, averageRating: 5, cancellationRate: 0, provenComplaints: 0, purchasedPoints: 0 });
  assert.ok(high > low);
});
