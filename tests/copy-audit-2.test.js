'use strict';

/*
 * Copy audit 2 (2026-12-31, Instinct criteria): simple Arabic on screen,
 * no technical/English leak, no invented promise or placeholder, and a
 * customer/captain error says what to do next (imperative), in both
 * servers. Established product/legal terms (رسوم المنصة، سياسة الخصوصية،
 * التحقق، صلاحيات الموظفين) are product law, not leaks — see
 * docs/security-audit-2026-12-31/copy-audit-2.md.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const app = read('public/app.js');
const server = read('src/server.js');
const worker = read('worker/src/index.js');
const domain = read('src/domain.js');
const surfaces = { app, server, worker, domain };

// Brand / format names a user genuinely sees on their own device.
const ALLOWED_LATIN = new Set([
  'Google', 'GPS', 'APK', 'PWA', 'CSV', 'SLA', 'InstaPay', 'WhatsApp',
  'Telegram', 'Android', 'iPhone', 'JavaScript', 'Brave', 'Chrome', 'Edge',
  'Safari', 'Firefox', 'FCM', 'JPG', 'PNG', 'WebP', 'JPEG', 'Dock', 'WELCOME',
]);

function arabicStrings(source) {
  const out = [];
  for (const line of source.split('\n')) {
    if (/^\s*(\/\/|\*)/.test(line)) continue;
    for (const m of line.matchAll(/(['"`])((?:(?!\1).){2,400})\1/g)) {
      let s = m[2];
      if (s.includes('<')) continue; // HTML templates: tags/attrs are not copy
      if (/\)\.|\/g,|[A-Za-z]+\(/.test(s)) continue; // regex/code fragment, not copy
      s = s.replace(/\$\{[^}]*\}/g, '');
      // A nested template can leave an unclosed ${… behind; that tail is
      // code, not copy.
      if (s.includes('${')) s = s.slice(0, s.indexOf('${'));
      if (/[؀-ۿ]/.test(s)) out.push(s);
    }
  }
  return out;
}

test('no English technical word inside an Arabic user string', () => {
  for (const [name, source] of Object.entries(surfaces)) {
    for (const s of arabicStrings(source)) {
      // Operator-only lines (console env names, SQL, secret env name whose
      // client code maps to Arabic) are not screen copy.
      if (/ADMIN_|DELIVERY_CODE_SECRET|UPDATE |SET |WHERE |http:\/\//.test(s)) continue;
      const latin = (s.match(/[A-Za-z]{2,}/g) || [])
        .filter((w) => !ALLOWED_LATIN.has(w));
      assert.deepEqual(latin, [], `${name}: ${s.slice(0, 120)}`);
    }
  }
});

test('no invented promise, placeholder or superlative ships', () => {
  for (const [name, source] of Object.entries(surfaces)) {
    for (const bad of ['آمن 100', 'مضمون 100', 'خلال 24 ساعة', 'مجانًا للأبد',
      'مجاني للأبد', 'TODO', 'lorem', 'نص تجريبي', 'الأسرع في مصر',
      'الأفضل في مصر', '98%', '98٪']) {
      assert.ok(!source.includes(bad), `${name}: ${bad}`);
    }
  }
  // «مضمون» only ever appears negated (not guaranteed), never as a promise.
  for (const m of app.matchAll(/.{0,24}مضمون.{0,10}/g)) {
    assert.match(m[0], /مش|لا |غير/, m[0]);
  }
});

test('customer/captain errors say what to do, identically in both servers', () => {
  const imperative = [
    'اكتب رقم هاتف صحيح، زي 01012345678',
    'راجع البريد واكتبه كاملًا بعلامة @',
    'راجع كود الدعوة واكتبه زي ما وصلك، أو سيبه فاضي وكمل',
    'راجع كود الكوبون واكتبه زي ما وصلك؛ لو لسه مش شغال كلّم خدمة العملاء',
    'اكتب رمز التحقق زي ما وصلك في الرسالة',
    'اكتب رقم هاتف الراكب صحيحًا أو سيبه فاضي',
    'اختار صلة الراكب من القائمة',
    'الطلب ده محتاج مركبة تانية؛ اختار طلب يناسب مركبتك المسجلة',
    'اختار راكبًا محفوظًا من قائمتك أو اكتب بياناته من جديد',
    'اختار عنوانًا محفوظًا من قائمتك أو اكتبه من جديد',
    'كود التأكيد بيظهر بعد الوصول؛ حدّث الطلب وجرّب تاني',
    'حدّث الطلب وشوف مرحلته الحالية قبل الإكمال',
  ];
  for (const msg of imperative) {
    assert.ok(server.includes(msg), `server: ${msg}`);
    assert.ok(worker.includes(msg), `worker: ${msg}`);
  }
  const generic = [
    "'رقم الهاتف غير صحيح'", "'البريد الإلكتروني غير صحيح'",
    "'كود الدعوة غير صحيح'", "'الكوبون غير متاح'",
    "'رمز التحقق غير صحيح'", "'رقم هاتف الراكب غير صحيح'",
    "'صلة الراكب غير صحيحة'", "'الراكب المحفوظ غير صحيح'",
    "'العنوان المحفوظ غير صحيح'", "'كود التأكيد غير متاح الآن'",
    "'لا يمكن إكمال الطلب الآن'", 'كود الدعوة مش صحيح',
  ];
  for (const [name, source] of Object.entries(surfaces)) {
    for (const msg of generic) assert.ok(!source.includes(msg), `${name}: ${msg}`);
  }
  // The phone field-error mapper still finds its field for the new wording.
  assert.match(app, /\/رقم هاتف\|رقم الهاتف\|رقم التليفون\//);
});

test('export and accounting copy is Arabic, digits use one shape', () => {
  for (const source of [domain, worker]) {
    assert.ok(source.includes('قيود صاحب الحساب المالية مع بيانات وصفية منقاة'));
    assert.ok(source.includes('كلمات المرور ورموز الجلسات والإشعارات أسرار مصادقة'));
    assert.ok(!/metadata منقاة|أو checkout|دون token|وtokens/.test(source));
  }
  for (const source of [server, worker]) {
    assert.ok(source.includes('احتمال إعفاء مكرر بعدد الطلبات يحتاج مراجعة'));
    assert.ok(!source.includes('possibleDoubleOrdersExemptions احتمال'));
  }
  assert.ok(app.includes('المكافآت والعروض تستنى من 9 بالليل لـ9 الصبح'));
  assert.ok(!app.includes('٩ بالليل'));
  assert.ok(app.includes('المخطط وترحيلاته'));
  assert.ok(!/قائمة migrations|المخطط \/ migrations|تطبّقش migration/.test(app));
});
