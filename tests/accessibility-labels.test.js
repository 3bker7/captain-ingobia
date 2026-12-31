'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const app = fs.readFileSync(path.join(__dirname, '..', 'public/app.js'), 'utf8');

function assertLinked(prefix, ownerExpression) {
  const linked = new RegExp(
    `<label[^>]* for="${prefix}-\\$\\{esc\\(${ownerExpression}\\)\\}"[^>]*>[\\s\\S]{0,500}?` +
    `<(?:input|select|textarea) id="${prefix}-\\$\\{esc\\(${ownerExpression}\\)\\}"`,
  );
  assert.match(app, linked, `${prefix} label must point to its own field id`);
}

test('accessibility: pickup, delivery-code, rating and complaint fields have unique label links per order', () => {
  for (const prefix of [
    'purchase-actual',
    'purchase-invoice',
    'purchase-substitute',
    'delivery-code',
    'rating-stars',
    'rating-tag',
    'rating-comment',
    'complaint-category',
    'complaint-details',
    'negotiate-fare',
  ]) assertLinked(prefix, 'order\\.id');

  // The old unlinked labels made screen readers and label taps ambiguous,
  // especially when several order cards were on the same page.
  assert.doesNotMatch(app, /<label>(?:التمن الفعلي|صورة الفاتورة|بديل مقترح|كود التأكيد|أحسن حاجة؟|تعليق|نوع المشكلة|احكي باختصار|أو فاوض بنقطة واحدة)/);
});

test('accessibility: admin complaint fields have unique label links per complaint', () => {
  for (const prefix of ['complaint-status', 'complaint-outcome', 'complaint-note']) {
    assertLinked(prefix, 'c\\.id');
  }
});

test('accessibility: fee fields have explicit label links', () => {
  for (const id of [
    'fee-tier-min-fare',
    'fee-tier-max-fare',
    'fee-tier-fee',
    'captain-fee-search',
    'captain-fee-cancel-reason',
    'captain-fee-value',
    'captain-fee-reason',
    'captain-fee-orders-search',
    'captain-order-fee-value',
    'captain-order-fee-reason',
    'captain-order-fee-manager-note',
    'power-order-action-percent',
    'power-order-action-manager-note',
  ]) {
    assert.match(app, new RegExp(`<label[^>]* for="${id}"[^>]*>[\\s\\S]{0,300}?<(?:input|select|textarea) id="${id}"`), id);
  }
  assert.doesNotMatch(app, /<label>(?:من أجرة|لأجرة|الرسوم)<\/label>/);
});
