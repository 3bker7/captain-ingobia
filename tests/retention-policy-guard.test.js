'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');

// Instinct retention proposal (2026-12-31): conflicts rejected, fair copy kept.
test('retention copy never promises nearest-captain matching or priority', () => {
  assert.doesNotMatch(app, /أقرب كابتن|مطابقة الأقرب|أولوية مطابقة|أولوية في المطابقة/);
  assert.match(app, /لا يؤثر في الأجرة أو الرسوم أو الأولوية أو الثقة/);
});

test('retention copy keeps approved rank thresholds and free negotiation', () => {
  assert.match(app, /لك 3 محاولات تفاوض مجانية كل يوم بتوقيت القاهرة/);
  assert.match(app, /شراء النقاط لا يؤثر في تقييمك أو ترتيبك/);
  assert.doesNotMatch(app, /تفاوض مجاني إضافي|محاولات إضافية عند مستوى/);
});

test('coupons stay approved rewards only, never a price-percentage discount', () => {
  for (const reward of ['fare_credit', 'fee_exempt_orders', 'negotiation_points']) {
    assert.match(app, new RegExp(reward));
  }
  assert.doesNotMatch(app, /percent_discount|percentage_discount|خصم \d+٪|خصم \d+%/);
});
