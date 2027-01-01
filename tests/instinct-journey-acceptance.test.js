'use strict';
// Instinct journey acceptance: cart/meal/distance sorting are rejected;
// tap/time budgets, duplicate prevention and price-change approval are
// recorded acceptance gates (not claimed device measurements).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const app = read('public/app.js');
const server = read('src/server.js');
const worker = read('worker/src/index.js');
const doc = read('docs/INSTINCT-JOURNEY-ACCEPTANCE-AR.md');
const registry = read('docs/team-code-registry/TEAM-CODE-REGISTRY.md');

test('instinct journey: cart, meal catalogue and distance sorting stay rejected', () => {
  assert.match(doc, /لا سلة/);
  assert.match(doc, /لا كتالوج وجبات/);
  assert.match(doc, /لا «الأقرب»/);
  // No customer-facing cart/meal journey or distance sort in shipped UI.
  assert.doesNotMatch(app, /سلة الشراء|أضف للسلة|وجبات|منيو المطعم|الأقرب|distanceFromCaptain|sort[^;\n]*distance/i);
  assert.match(app, /\[\['newest', 'الأحدث'\], \['fare', 'أعلى أجرة'\]\]/);
  assert.match(app, /captainOrderSort === 'fare' \? 'fare' : 'newest'/);
  for (const src of [server, worker]) {
    assert.doesNotMatch(src, /distanceFromCaptainKm|ORDER BY[^;\n]*distance/i);
  }
});

test('instinct journey: tap and time budgets are explicit acceptance gates', () => {
  for (const gate of [
    'بدء طلب عميل من الرئيسية | ≤ 3 لمسات',
    'وصلني بالاختيارات الجاهزة | ≤ 5 لمسات',
    'فتح عرض عند العميل | ≤ 2 لمسة',
    'فتح طلب متاح عند الكابتن | ≤ 2 لمسة',
    'فتح محادثة دعم والرد | ≤ 3 لمسات',
    'وصول مدير/مطور لقسم معروف | ≤ 2 لمسة',
    '≥ 90%',
    'استجابة مرئية للضغط: ≤ 100ms',
    'عادة ≤ 250ms',
    'P95 < 300ms',
    'P75 < 2.5s',
    'لا تُغلق إلا بقياس وإثبات على هاتف احمد',
  ]) assert.ok(doc.includes(gate), gate);
  assert.doesNotMatch(app, /وصلني في 5 لمسات/, 'owner copy audit 2027-01-01');
});

test('instinct journey: duplicate prevention and price change require approval', () => {
  assert.match(doc, /مفتاح منع تكرار واحد لكل مسودة مطابقة/);
  assert.match(doc, /نفس المفتاح مع محتوى مختلف يرجع تعارضًا/);
  assert.match(doc, /زيادة قيمة الشراء الفعلية عن التقدير/);
  assert.match(doc, /إعادة الطلب لا تنقل الأجرة أو تقدير المشتريات القديم/);
  // Existing implementation anchors guarded by behavioural suites.
  assert.match(app, /One idempotency key per exact draft signature/);
  assert.match(app, /state\.orderCreateAttempt = resolvePersistedAttempt\('orderCreate', signature, state\.orderCreateAttempt\)/);
  assert.match(app, /proposedFare: ''/);
  assert.match(app, /data-action="price-approval"/);
  for (const src of [server, worker]) {
    assert.match(src, /duplicatePrevented: true/);
    assert.match(src, /order_idempotency_conflict/);
    assert.match(src, /awaiting_price_approval/);
  }
});

test('instinct journey: decision is recorded in the team registry', () => {
  assert.match(registry, /Instinct journey acceptance/);
  assert.match(registry, /cart\/meal\/distance sorting rejected/);
  assert.match(registry, /tap\/time budgets \+ duplicate prevention \+ price-change approval kept as acceptance/);
});
