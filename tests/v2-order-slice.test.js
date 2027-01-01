'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const copy = require(path.join(root, 'public/v2/copy.js'));
const html = fs.readFileSync(path.join(root, 'public/v2/index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'public/v2/app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/v2/styles.css'), 'utf8');

test('v2 order: three steps named in owner words, services open the journey', () => {
  assert.equal(copy['order.step1'], 'منين لفين');
  assert.equal(copy['order.step2'], 'الأجرة');
  assert.equal(copy['order.step3'], 'مراجعة الطلب');
  assert.match(html, /id="orderRegion"/);
  assert.match(app, /openOrder\(SERVICES\[i\]\.type\)/);
  assert.ok(!/class="service" href/.test(app), 'services no longer dump into old UI');
});

test('v2 order: fare separate from purchase limit, minimum 30, more-than-105 kept', () => {
  assert.match(copy['order.purchaseLimitHint'], /من غير أجرة الكابتن/);
  assert.equal(copy['order.fareMore'], 'أكتر من 105');
  assert.match(app, /Number\(draft\.proposedFare\) >= 30/);
  assert.match(app, /purchaseEstimate: isBuy\(\)/);
});

test('v2 order: captain gender binding, motorcycle actual rider, one passenger', () => {
  assert.match(copy['order.captainGenderNote'], /ملزم/);
  assert.equal(copy['order.whoRides'], 'مين اللي هيركب؟');
  assert.match(app, /isMoto\(\) && draft\.passengerGender \? draft\.passengerGender/);
  assert.match(app, /passengerCount: isRide\(\) \? \(isMoto\(\) \? '1'/);
  assert.match(app, /needRider/);
});

test('v2 order: draft survives on device, one idempotency key per exact draft', () => {
  assert.match(app, /ingobia-v2-order-draft/);
  assert.match(app, /attemptSig === sig/);
  assert.match(app, /idempotencyKey = attemptKeyFor/);
  assert.match(copy['order.draftSaved'], /محفوظ على جهازك/);
  assert.match(app, /api\('\/api\/orders', \{/);
});

test('v2 order: loading, offline and failure never claim success or empty', () => {
  assert.match(copy['state.loadingOrder'], /جاري التحميل، يرجى الانتظار/);
  assert.match(copy['order.offline'], /مفيش نت/);
  assert.match(copy['order.sendFailed'], /ما اتبعتش/);
  assert.match(app, /pickState\(\{ error: Boolean\(sendError\), loading: sending \}\)/);
  assert.match(app, /8000/);
  for (const value of Object.values(copy)) {
    assert.ok(!/وقت وصول|ادفع|كود SMS|خريطة مباشرة/.test(value), value);
  }
});

test('v2 order layout: touch targets and no horizontal overflow guards stay', () => {
  assert.match(css, /\.big-btn\{[\s\S]*?min-height:56px/);
  assert.match(css, /\.choice\{[\s\S]*?min-height:56px/);
  assert.match(css, /\.field input[\s\S]*?min-height:52px/);
  assert.match(css, /overflow-x:clip/);
  assert.ok(!/100vw/.test(css));
});
