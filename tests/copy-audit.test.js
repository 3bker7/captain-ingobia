'use strict';

/*
 * Copy leak audit (2026-12-31, Instinct criteria): no undefined/null/NaN,
 * status code or technical field name reaches the user; a failure says
 * whether the action happened; an empty screen names the next step;
 * trust copy carries its mechanism and no invented statistic.
 * The sanitizers/labels are executed, not regex-matched.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
const server = fs.readFileSync(path.join(root, 'src/server.js'), 'utf8');
const worker = fs.readFileSync(path.join(root, 'worker/src/index.js'), 'utf8');

function extract(source, startMarker) {
  const start = source.indexOf(startMarker);
  assert.ok(start >= 0, startMarker);
  let depth = 0; let seen = false;
  for (let i = start; i < source.length; i++) {
    if (source[i] === '{') { depth++; seen = true; }
    if (source[i] === '}') { depth--; if (seen && depth === 0) return source.slice(start, i + 1); }
  }
  throw new Error(`unbalanced ${startMarker}`);
}

const patternLine = app.split('\n').find((line) => line.startsWith('const TECHNICAL_ERROR_PATTERN'));
const sandbox = {};
const code = [
  patternLine,
  extract(app, 'function safeUserMessage'),
  extract(app, 'function friendlyErrorMessage'),
  extract(app, 'function failureOutcomeNote'),
  extract(app, 'function trustIncidentTypeLabel'),
  extract(app, 'function trustSeverityLabel'),
  extract(app, 'function trustStatusLabel'),
  extract(app, 'function trustRestrictionLabel'),
  extract(app, 'function pointPurchaseStatusLabel'),
  extract(app, 'function complaintStatusLabel'),
  'return { safeUserMessage, friendlyErrorMessage, failureOutcomeNote, trustIncidentTypeLabel,',
  '  trustSeverityLabel, trustStatusLabel, trustRestrictionLabel, pointPurchaseStatusLabel, complaintStatusLabel };',
].join('\n');
// eslint-disable-next-line no-new-func
Object.assign(sandbox, new Function(code)());

test('technical leaks never reach the user; plain Arabic with real amounts passes', () => {
  const leaks = [
    'undefined', 'القيمة null', 'النتيجة NaN', '[object Object]',
    'خطأ 500 في الخدمة', 'HTTP 403', 'error: 422',
    'حقل captain_id غير صحيح', 'requestId: abc', 'token منتهي',
    'UNIQUE constraint failed', 'foreign key mismatch',
    'Cannot read properties of undefined', 'auth/internal-error',
    'SQLITE_BUSY: database is locked', 'stack trace هنا',
  ];
  for (const leak of leaks) {
    assert.equal(sandbox.safeUserMessage(leak), 'حصلت مشكلة. جرّب تاني.', leak);
  }
  // Legitimate Arabic copy must survive: amounts that look like status
  // codes, brand names, percentages that are real policy.
  for (const ok of [
    'الحد الأقصى لقيمة المشتريات 500 جنيه',
    'خدمة العملاء تخفض لحد 50٪ بس',
    'سجّل الدخول باستخدام Google',
    'أقل أجرة للكابتن 30 ج',
  ]) assert.equal(sandbox.safeUserMessage(ok), ok, ok);
});

test('failure copy says whether the action happened', () => {
  assert.match(sandbox.failureOutcomeNote({ status: 422 }), /ما اتنفذتش/);
  assert.match(sandbox.failureOutcomeNote({ status: 403 }), /ما اتنفذتش/);
  assert.match(sandbox.failureOutcomeNote({ status: 500 }), /مش متأكدين العملية وصلت ولا لأ/);
  assert.match(sandbox.failureOutcomeNote({}), /قبل ما تعيدها عشان ما تتكررش/);
  assert.match(app, /summary\.textContent = `\$\{message\} \$\{failureOutcomeNote\(error\)\}/);
});

test('enum labels are Arabic and unknown values never render raw', () => {
  assert.equal(sandbox.trustIncidentTypeLabel('theft'), 'سرقة');
  assert.equal(sandbox.trustIncidentTypeLabel('dispute'), 'نزاع طلب');
  assert.equal(sandbox.trustIncidentTypeLabel('brand_new_code'), 'شكوى');
  assert.equal(sandbox.trustSeverityLabel('high'), 'خطيرة');
  assert.equal(sandbox.trustSeverityLabel('low'), 'بسيطة');
  assert.equal(sandbox.trustStatusLabel('whatever_next'), 'بنتأكد من الحالة');
  assert.equal(sandbox.complaintStatusLabel('whatever_next'), 'بنتأكد من الحالة');
  assert.equal(sandbox.trustRestrictionLabel('orders_paused'), 'إيقاف طلبات مؤقت');
  assert.equal(sandbox.pointPurchaseStatusLabel('pending'), 'مستني التأكيد');
  for (const raw of ['esc(c.category)', 'esc(u.status)', 'esc(p.status)', 'esc(row.type)',
    'esc(f.severity)', 'esc(i.restriction)', 'ROLE_LABELS[user.role] || user.role',
    'audience[c.audience] || c.audience', 'نسخة JSON']) {
    assert.ok(!app.includes(raw), `raw leak back: ${raw}`);
  }
});

test('empty screens name the next step', () => {
  for (const text of [
    'افتح الشكوى من الطلب نفسه وهتظهر هنا',
    'إشعارات طلباتك وحسابك هتظهر هنا أول ما توصل',
    'لو معاك كود، اكتبه فوق وفعّله وهيظهر هنا',
    'اكتب رسالتك تحت وابعتها، وهتظهر هنا مع الرد',
    'أنشئ أول كوبون من النموذج اللي تحت',
  ]) assert.ok(app.includes(text), text);
});

test('no invented trust statistic; server and worker sanitizers match the client', () => {
  for (const invented of ['الأسرع في مصر', 'مضمون 100', '98%', '98٪', 'آلاف الكباتن',
    'رضا عملائنا', 'الأفضل في مصر']) {
    assert.ok(!app.includes(invented), invented);
  }
  const technicalOf = (source) => source.split('\n')
    .find((line) => line.includes('const technical = /')).trim();
  assert.equal(technicalOf(server), technicalOf(worker));
  assert.match(technicalOf(server), /\\bnull\\b/);
  assert.match(technicalOf(server), /\[a-z\]\+_\[a-z_\]\+/);
});
