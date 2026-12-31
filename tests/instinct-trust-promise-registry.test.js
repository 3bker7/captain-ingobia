'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const domain = require('../src/domain.js');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const app = read('public/app.js');
const server = read('src/server.js');
const worker = read('worker/src/index.js');
const registry = read('docs/PROMISE-REGISTRY-AR.md');
const trustDoc = read('docs/TRUST.md');

test('Instinct trust: distance, cart and photo promises are rejected', () => {
  for (const rejected of ['المسافة', 'السلة', 'الصورة', 'أقرب كابتن', 'Checkout متجر', 'موثق بالصورة']) {
    assert.ok(registry.includes(rejected), `registry must reject: ${rejected}`);
  }
  assert.doesNotMatch(app, /أقرب كابتن|مطابقة الأقرب|أولوية مسافة|سلة الشراء|أضف للسلة|منيو المطعم|موثق بالصورة|صورة الكابتن ترفع الثقة/);
  assert.match(app, /ليست مسافة الطريق أو وقت الوصول/);
});

test('Instinct trust: every accepted public claim has evidence and a guard', () => {
  for (const claim of [
    'أنت تختار الكابتن والأجرة',
    'الثقة من طلبات حقيقية',
    'شراء نقاط التفاوض لا يرفع الثقة',
    'الشكوى وحدها لا تخفض الثقة',
    'هدف الرد أو حسم الشكوى خلال 72 ساعة',
    'بطاقة ثقة الطرف الآخر مختصرة وخاصة',
  ]) assert.ok(registry.includes(claim), `missing registered claim: ${claim}`);
  for (const evidence of ['tests/trust.test.js', 'tests/rating-fairness.test.js',
    'tests/delivery-code.test.js', 'tests/gps-privacy.test.js',
    'tests/instinct-trust-promise-registry.test.js']) {
    assert.ok(registry.includes(evidence), `missing evidence guard: ${evidence}`);
    assert.ok(fs.existsSync(path.join(root, evidence)), `evidence file missing: ${evidence}`);
  }
  assert.match(registry, /الدليل قبل النص/);
  assert.match(registry, /لا تُستخدم «مغلق» قبل إثباته/);
});

test('Instinct trust: public copy makes no false outcome, time or priority promise', () => {
  for (const copy of ['آمن 100%', 'أمان مضمون', 'رد فوري',
    'كلّمنا في أي وقت', 'اشتغل واكسب', 'دخل مضمون', 'أولوية مدفوعة',
    'هننبهك أول ما يوصل عرض']) {
    assert.ok(!app.includes(copy), `false promise remains: ${copy}`);
  }
  // «وصول مضمون» may appear only negated («مش وقت وصول مضمون»).
  assert.doesNotMatch(app, /(?<!مش وقت )وصول مضمون/);
  assert.match(app, /مش وقت وصول مضمون/);
  assert.match(app, /ليست وعدًا بنتيجة/);
  assert.match(app, /الهدف التشغيلي للرد أو الحسم خلال/);
  assert.match(app, /لا يؤثر في الأجرة أو الرسوم أو الأولوية أو الثقة/);
});

test('Instinct trust: counterparty profile and stats are privacy-minimised', () => {
  const full = domain.trustProfile({
    roleCompletedOrders: 12, effectiveCompletedOrders: 8, distinctCounterparties: 3,
    ratingsCount: 5, averageRating: 4.6, selfCancellations: 4, cancellationRate: 0.25,
    accountAgeDays: 321, verifiedIdentity: true, phoneVerified: true,
    provenIncidents: { serious: 1, medium: 2, minor: 3 },
    probationUntil: '2027-01-01T00:00:00.000Z', trustRestriction: 'limited_value',
    trustRestrictionReason: 'سبب خاص',
  }, 'captain', new Date('2026-12-31T10:00:00.000Z'));
  const pub = domain.publicTrustProfile(full);
  const text = JSON.stringify(pub);
  assert.equal(pub.probation.active, true);
  assert.equal(pub.probation.until, null);
  assert.equal(pub.probation.restriction, 'none');
  assert.equal(pub.probation.reason, null);
  assert.equal(pub.probation.limitedPurchaseEgp, null);
  assert.equal('effectiveCompletedOrders' in pub, false);
  assert.equal('distinctCounterparties' in pub, false);
  assert.doesNotMatch(text, /سبب خاص|321|4 إلغاء|1 خطيرة|2 متوسطة|3 بسيطة|limited_value|2027-01-01/);
  assert.ok(pub.factors.every((factor) => ['completed', 'rating'].includes(factor.key) || factor.value === null));

  const stats = domain.publicTrustStats({
    completedOrders: 12, customerCompletedOrders: 2, roleCompletedOrders: 12,
    averageRating: 4.6, ratingsCount: 5, selfCancellations: 4, accountAgeDays: 321,
    provenIncidents: { serious: 1 }, trustRestrictionReason: 'سبب خاص',
  });
  assert.deepEqual(Object.keys(stats).sort(), [
    'averageRating', 'completedOrders', 'customerCompletedOrders', 'effectiveRatingsCount', 'ratingsCount', 'roleCompletedOrders',
  ]);
});

test('Instinct trust: Node and Worker use counterparty view outside private account/admin paths', () => {
  for (const source of [server, worker]) {
    assert.match(source, /audience = 'counterparty'/);
    assert.match(source, /publicTrustProfile\(trust\)/);
    assert.match(source, /options\.trustAudience \|\| 'private'/);
    assert.match(source, /publicTrustStats\(/);
    assert.doesNotMatch(source, /includeTrustReason/);
  }
  assert.match(app, /بطاقة الطرف الآخر تعرض عوامل عامة فقط/);
  assert.match(trustDoc, /publicTrustProfile/);
  assert.match(trustDoc, /لا ترتيب بالمسافة، لا سلة، ولا صورة شخصية/);
});
