'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const domain = require('../src/domain');

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/styles.css'), 'utf8');

// Extract a top-level function/const segment from the readable source and
// evaluate it, so the test exercises the shipped code, not a copy.
function segment(startMarker, endMarker) {
  const start = app.indexOf(startMarker);
  const end = app.indexOf(endMarker, start);
  assert.ok(start >= 0 && end > start, `segment ${startMarker}`);
  return app.slice(start, end);
}

test('RTL search: hamza/alef/ta-marbuta/ya and Arabic digits fold together', () => {
  const pairs = [
    ['إبرة', 'ابره'], ['أحمد', 'احمد'], ['آية', 'ايه'], ['ٱلسلام', 'السلام'],
    ['مدرسة', 'مدرسه'], ['على', 'علي'], ['مسؤول', 'مسوول'], ['سائل', 'سايل'],
    ['إلْغَــاء', 'الغاء'], ['٠١٠٠١٢٣', '0100123'], ['۰۱۰۰۱۲۳', '0100123'],
    ['طلب ٥٠', 'طلب 50'],
  ];
  for (const [a, b] of pairs) {
    assert.equal(domain.normalizeArabicSearch(a), domain.normalizeArabicSearch(b), `${a} ~ ${b}`);
  }
  // SQL twin actually matches in SQLite, not just in JS.
  const db = new DatabaseSync(':memory:');
  db.exec("CREATE TABLE t (details TEXT); INSERT INTO t VALUES ('طلب إبرة قديم ٥٠'), ('حاجة تانية')");
  const sql = domain.arabicSearchSql('t.details');
  const rows = db.prepare(`SELECT details FROM t WHERE ${sql} LIKE ?`).all('%ابره%50%');
  assert.equal(rows.length, 1);
  assert.match(rows[0].details, /إبرة/);
});

test('RTL dates: displayed in Africa/Cairo, not the device timezone', () => {
  const helpers = new Function(
    `${segment("const CAIRO_TIME_ZONE", 'const asArray')}
     return { formatDateTime, formatDateOnly, formatTimeOnly };`)();
  // 21:30Z is 23:30 in Cairo the same day; a UTC device would show 21:30.
  assert.match(helpers.formatDateTime('2026-12-31T21:30:00Z'), /٣١.*١١:٣٠/);
  // 22:30Z is already 1 January in Cairo, still 31 December in UTC.
  assert.match(helpers.formatDateOnly('2026-12-31T22:30:00Z'), /١.*١.*٢٠٢٧/);
  assert.match(helpers.formatTimeOnly('2026-12-31T21:30:00Z'), /١١:٣٠/);
  assert.equal(helpers.formatDateTime('not-a-date'), '');
  // No device-timezone ar-EG formatting remains outside the helpers.
  assert.equal(app.split("toLocaleString('ar-EG'").length - 1, 1);
  assert.equal(app.split("toLocaleDateString('ar-EG'").length - 1, 2); // helper + legal shell
  assert.equal(app.split("toLocaleTimeString('ar-EG'").length - 1, 1);
});

test('RTL money/phone direction: negative stays negative, phones are LTR', () => {
  const { egp } = new Function(`${segment('const egp =', 'const statusLabels')} return { egp };`)();
  assert.equal(egp(50), '50 ج');
  assert.equal(egp(-50), '\u2066-50 ج\u2069');
  assert.equal(egp('abc'), 'غير محدد');
  assert.equal(egp(Infinity), 'غير محدد');
  assert.equal(egp(null), 'غير محدد');
  // Displayed phones are LTR isolates; phone inputs are LTR in CSS.
  assert.match(app, /order\.captain\.phone \? ` · <span dir="ltr">/);
  assert.match(app, /order\.customer\.phone \? ` · <span dir="ltr">/);
  assert.match(app, /<td data-label="الهاتف"><span dir="ltr">/);
  assert.match(css, /input\[inputmode="tel"\]\{[^}]*direction:ltr/);
});

test('RTL legal text: page shows its real version and update date', () => {
  const legalSegment = segment('const LEGAL_DOCUMENT_FALLBACK', 'function privacyView()');
  const render = (state) => new Function('state', `${legalSegment}; return legalShell;`)(state);
  const terms = render({ view: 'customerTerms', config: null })('بنود العملاء', '<p>x</p>');
  assert.match(terms, /نسخة <span dir="ltr">2026-12-31\.4<\/span>/);
  assert.match(terms, /٣١/);
  assert.doesNotMatch(terms, /30 ديسمبر 2026/);
  const privacy = render({ view: 'privacy', config: null })('سياسة الخصوصية', '<p>x</p>');
  assert.match(privacy, /2026-12-31\.1/);
  // Server config wins over the fallback when present.
  const fromConfig = render({
    view: 'captainGuide',
    config: { legalDocuments: { captainGuide: { version: '2027-01-15.1', updatedAt: '2027-01-15' } } },
  })('دليل الكباتن', '<p>x</p>');
  assert.match(fromConfig, /2027-01-15\.1/);
  // Fallback mirrors the server catalog, so offline text cannot drift.
  const fallback = new Function(`${legalSegment}; return LEGAL_DOCUMENT_FALLBACK;`)({ view: 'trust', config: null });
  assert.deepEqual(fallback, domain.LEGAL_DOCUMENTS);
  // Consent card names the exact version being accepted.
  assert.match(app, /consent\.currentVersions\?\.\[key\]\?\.version/);
});
