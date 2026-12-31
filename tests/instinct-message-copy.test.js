'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const app = fs.readFileSync(path.join(__dirname, '..', 'public/app.js'), 'utf8');

test('Instinct message dictionary: plain words, no blame, no time promises', () => {
  for (const banned of ['بعد لحظات', 'في ثواني', 'جاري إكمال', 'جاري التحديث', 'محادثة مباشرة',
    'من الخادم', 'معاينة الخادم', 'أغلقت نافذة Google', 'إذن الموقع مرفوض', 'ملقيناش نتائج']) {
    assert.ok(!app.includes(banned), banned);
  }
  assert.match(app, /مقدرناش نوصل\. شوف النت وجرّب تاني\./);
  assert.match(app, /مفيش نتايج لـ «\$\{q\}»\. جرّب كلمة تانية أو اكتبه يدويًا/);
  assert.ok(!app.includes('esc(row.last_error)'), 'raw delivery error must not reach the admin face');
});

test('success and failure toasts read as success/failure without caller kind', () => {
  assert.match(app, /const inferred = \/\^\(تم\|اتحفظ/);
  assert.match(app, /\? 'success'/);
  assert.match(app, /\? 'error' : 'info'/);
  assert.match(app, /icon\(safeKind === 'success' \? 'check' : safeKind === 'error' \? 'alert' : 'bell'\)/);
});

test('dangerous actions confirm with their consequence', () => {
  for (const text of [
    'تحذف العنوان المحفوظ «${target?.label || \'ده\'}» نهائيًا من عناوينك المحفوظة؟ سجل طلباتك السابقة مش هيتغير',
    'تحذف الراكب المحفوظ «${target?.name || \'ده\'}» نهائيًا من ركابك المحفوظين؟ سجل طلباتك السابقة مش هيتغير',
    'مفيش أجرة هتتدفع، ومفيش رسوم منصة على طلب ما كملش، ومفيش مبلغ إلغاء. هنبلغ الطرف التاني بالسبب.',
    'تحذف حسابك نهائيًا؟ هتتقفل جلسات دخولك',
    'تحظر الحساب ده؟ مش هيقدر يستخدم انجوبيا',
    'تنهي كل جلسات الحساب ده؟ هيحتاج يسجل دخول من جديد',
    'تخفّض أو تسترد رسوم الطلب ده؟ هيتسجل التعديل في كشف الحساب',
  ]) assert.ok(app.includes(text), text);
  assert.ok(!app.includes("'تنفذ الإجراء ده على الحساب؟'") || app.includes('تحظر الحساب ده؟'));
});
