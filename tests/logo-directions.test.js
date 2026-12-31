'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const doc = fs.readFileSync(path.join(root, 'docs/LOGO-DIRECTIONS-AR.md'), 'utf8');
const registry = fs.readFileSync(
  path.join(root, 'docs/team-code-registry/TEAM-CODE-REGISTRY.md'), 'utf8');
const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');

test('logo directions: Instinct candidates recorded, none selected, current mark untouched', () => {
  for (const copy of [
    'لا يوجد شعار نهائي مختار',
    'دبوس داخل مربع أخضر',
    'مرفوض من احمد',
    'ستة اتجاهات بمساعدة Gemini وFlow',
    'دائرة مقطوعة بشريط أصفر',
    '«ختم الكابتن»',
    'غير معتمد',
    'كابتن داخل عربية',
    'اختياره وحده',
  ]) {
    assert.ok(doc.includes(copy), `missing logo record: ${copy}`);
  }
  // The temporary lockup is still what the header renders; this slice
  // records candidates only and must not swap the published mark. The
  // dark file is the same temporary lockup with a readable wordmark
  // colour for the dark topbar, not a selected direction.
  assert.match(app, /'\/logo-lockup-dark\.svg' : '\/logo-lockup\.svg'/);
  assert.ok(fs.existsSync(path.join(root, 'public/logo-lockup.svg')));
  assert.ok(fs.existsSync(path.join(root, 'public/logo-lockup-dark.svg')));
  assert.ok(fs.existsSync(path.join(root, 'public/icon.svg')));
});

test('logo directions: 16/24/48, contrast and similarity gates precede Ahmed decision', () => {
  for (const copy of [
    '**16px**', '**24px**', '**48px**',
    '#f7f3ea', '#121a18', '**3:1**', '**4.5:1**',
    'نسخة أحادية اللون',
    'بحث صورة عكسي',
    'العلامات التجارية',
    'WIPO',
    'لا نسخ أصول أو ألوان أو تراكيب منافس',
    'بوابة القرار',
  ]) {
    assert.ok(doc.includes(copy), `missing logo gate: ${copy}`);
  }
  assert.match(registry, /Instinct logo directions recorded, none selected/);
  assert.match(registry, /docs\/LOGO-DIRECTIONS-AR\.md/);
});
