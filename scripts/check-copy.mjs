#!/usr/bin/env node
/** فحص قاموس نصوص الواجهة الجديدة: مفتاح ناقص/فارغ، نص تقني،
    نص طويل، تكرار حرفي، أو نص عربي مكتوب داخل شاشة v2 = فشل. */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const copy = require(path.join(root, 'public/v2/copy.js'));

const BANNED = [
  'نزّله ع الشاشة', 'ضيفه على الشاشة', 'شات', 'رسوم المنصة', 'شريحة',
  'إعفاء', 'API', 'Token', 'Session', 'Server Error', 'Pending',
  'حدث خطأ', 'لا توجد بيانات', 'قريبًا', 'ادفع أونلاين', 'هنبعتلك كود',
];
const MAX_LEN = 90;
const errors = [];

const seen = new Map();
for (const [key, value] of Object.entries(copy)) {
  if (!value || !String(value).trim()) errors.push(`empty copy: ${key}`);
  if (String(value).length > MAX_LEN) errors.push(`copy too long (${value.length}): ${key}`);
  for (const word of BANNED) {
    if (String(value).includes(word)) errors.push(`banned copy "${word}" in ${key}`);
  }
  if (seen.has(value)) errors.push(`duplicate copy: ${key} = ${seen.get(value)}`);
  seen.set(value, key);
}

const appJs = fs.readFileSync(path.join(root, 'public/v2/app.js'), 'utf8');
const indexHtml = fs.readFileSync(path.join(root, 'public/v2/index.html'), 'utf8');
// Word-boundary t( only: createElement('a') is not a copy lookup.
for (const match of appJs.matchAll(/(?<![\w.])t\('([^']+)'\)/g)) {
  if (!(match[1] in copy)) errors.push(`missing copy key used in app.js: ${match[1]}`);
}
for (const match of indexHtml.matchAll(/data-copy(?:-aria)?="([^"]+)"/g)) {
  if (!(match[1] in copy)) errors.push(`missing copy key used in index.html: ${match[1]}`);
}
/* لا نص عربي مكتوب داخل منطق الشاشة؛ النصوص من القاموس فقط. */
const arabicInApp = appJs.replace(/\/\*[\s\S]*?\*\//g, '').match(/[\u0600-\u06FF]/);
if (arabicInApp) errors.push('Arabic literal inside public/v2/app.js outside comments');

if (errors.length) {
  console.error('FAIL copy gate:\n' + errors.join('\n'));
  process.exit(1);
}
console.log(`copy gate PASS: ${Object.keys(copy).length} keys`);
