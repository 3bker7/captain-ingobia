#!/usr/bin/env node
// Fail-closed route registry gate + route-matrix generator.
// Usage: node scripts/check-route-registry.mjs [--write]
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { ROUTES, NAMESPACE_GUARDS, extractRoutePatterns, registryPatterns } =
  require('../src/route-registry.js');

const servers = ['src/server.js', 'worker/src/index.js'];
const extracted = servers.map((file) => ({
  file,
  ...extractRoutePatterns(fs.readFileSync(path.join(root, file), 'utf8')),
}));
const registered = registryPatterns();
const errors = [];

for (const { file, patterns, guards } of extracted) {
  for (const pattern of patterns) {
    if (!registered.has(pattern)) errors.push(`${file}: route pattern missing from registry: ${pattern}`);
  }
  for (const pattern of registered) {
    if (!patterns.has(pattern)) errors.push(`${file}: registry pattern not implemented: ${pattern}`);
  }
  for (const guard of NAMESPACE_GUARDS.map((g) => g.prefix)) {
    if (!guards.has(guard)) errors.push(`${file}: namespace guard missing from extraction: ${guard}`);
  }
}
const [node, worker] = extracted;
for (const pattern of node.patterns) if (!worker.patterns.has(pattern)) errors.push(`Node-only route pattern: ${pattern}`);
for (const pattern of worker.patterns) if (!node.patterns.has(pattern)) errors.push(`Worker-only route pattern: ${pattern}`);
for (const [pattern, actions] of node.actions) {
  const other = worker.actions.get(pattern) || [];
  if (JSON.stringify(actions) !== JSON.stringify(other)) {
    errors.push(`Action alternatives differ for ${pattern}: Node=${actions} Worker=${other}`);
  }
  for (const action of actions) {
    const covered = ROUTES.some((route) => route.path.endsWith(`/${action}`)
      || route.path.includes(`:${action}`) || route.path.endsWith(`/${action}.csv`));
    if (!covered) errors.push(`Action missing from registry rows: ${pattern} -> ${action}`);
  }
}
const seen = new Set();
for (const route of ROUTES) {
  const key = `${route.method} ${route.path}`;
  if (seen.has(key)) errors.push(`Duplicate registry row: ${key}`);
  seen.add(key);
  for (const field of ['method', 'path', 'access', 'ownership', 'contract', 'effects']) {
    if (!String(route[field] || '').trim()) errors.push(`Registry row missing ${field}: ${key}`);
  }
}

function renderMatrix() {
  const esc = (value) => String(value).replaceAll('|', '\\|');
  const lines = [
    '# كابتن انجوبيا — Route / Capability / Ownership Matrix',
    '',
    '- **التاريخ:** 2026-12-31',
    '- **المصدر الحاكم:** `src/route-registry.js`؛ هذه الوثيقة مولدة منه بـ`node scripts/check-route-registry.mjs --write` ولا تُحرر يدويًا.',
    `- **الجرد:** ${ROUTES.length} صف method+path، ${registered.size} نمط route مستخرج برمجيًا من Node وWorker ومطابق بينهما.`,
    '- **بوابة fail-closed:** أي route pattern جديد أو محذوف أو action بديل جديد في أي خادم دون صف سجل يفشل `scripts/check-route-registry.mjs` واختبار `tests/route-capability-ownership.test.js`.',
    '- **ملاحظة:** `cap:*` تعني قدرة فوق دور مميز نشط (support/admin/developer) ما لم يُذكر غير ذلك. الملكية قاعدة object-level مستقلة عن الدور.',
    '',
    '## Namespace guards',
    '',
    '| Prefix | Access | Note |',
    '|---|---|---|',
    ...NAMESPACE_GUARDS.map((g) => `| \`${g.prefix}\` | ${esc(g.access)} | ${esc(g.note)} |`),
    '',
    '## Routes',
    '',
    '| Method | Path | Access / capability | Ownership | Contract | Effects |',
    '|---|---|---|---|---|---|',
    ...ROUTES.map((r) => `| ${r.method} | \`${r.path}\` | ${esc(r.access)} | ${esc(r.ownership)} | ${esc(r.contract)} | ${esc(r.effects)} |`),
    '',
    '## Findings fixed in this slice',
    '',
    '- **RM-01 (عالية):** support كان يقدر يحظر/يغلق/يعيد تفعيل/ينهي جلسات حساب admin عبر power، ويرفع إيقاف حساب مميز/نفسه عبر admin actions. أُضيفت هرمية actor×target في Node وWorker: support لا يتصرف على privileged/self، وadmin لا يتصرف على developer، ومنح دور مميز من power للمدير/المطور فقط.',
    '- **RM-02 (عالية/متوسطة):** `GET|DELETE /api/me/passengers` كان يكشف/يحذف ركاب الجميع للمدير بلا capability/سبب/masking. صار `/me` للمالك فقط في كل الأوضاع؛ أي بحث إداري مستقبلي يحتاج مسارًا منفصلًا بقدرة وسبب وتدقيق.',
    '- **RM-03 (متوسطة):** ردود power/admin/accounting/incident كانت ترجع `publicUser` الكامل (هاتف/بريد/لوحة/أرصدة/قدرات) لفاعل لا يملك `users.view`. صارت DTO محدودة، وكشف الحساب user مختصرًا.',
    '- **RM-04 (متوسطة):** ترتيب العملاء العام كان blacklist من `publicUser` ويترك `banReason`/حالة/بيانات حساب. صار allowlist بالاسم الأول والثقة فقط مثل الكباتن.',
    '- **RM-05 (متوسطة):** مهمة فريق تقدر تربط أي orderId موجود بلا فحص وصول (enumeration/ربط غير مصرح). صار الربط يتطلب `orders.view` أو `orders.view_limited`.',
    '- **RM-06 (متوسطة):** `GET /api/orders/mine` للمدير كان يعيد كل الطلبات بلا فحص `orders.view`. صار الكل فقط مع القدرة، وإلا طلبات الفاعل كطرف.',
    '',
    '## Residual risks recorded, not silently closed',
    '',
    '- deny صريح يزيل قدرة افتراضية من فرد/دور، لكن القدرات الافتراضية نفسها واسعة؛ تضييق defaults قرار منتج منفصل والسجل لا يدعي least-privilege كاملًا.',
    '- اعتراض الحظر العام ما زال بلا إثبات ملكية؛ الرد لا يؤكد وجود الحساب، لكن الانتحال/spam يحتاج proof/dedupe في شريحة مستقلة.',
    '- `users.view` نفسها قدرة واسعة ترجع DTO كاملًا؛ تضييقها أو تقسيمها يحتاج قرار منتج ومراجعة واجهات.',
    '- إثبات احمد على الهاتف ما زال مطلوبًا لأي تجربة owner-visible؛ هذه المصفوفة والاختبارات محلية فقط، بلا push أو إنتاج.',
    '',
  ];
  return lines.join('\n');
}

const matrixPath = path.join(root, 'docs/security-audit-2026-12-31/route-matrix.md');
if (process.argv.includes('--write')) {
  fs.mkdirSync(path.dirname(matrixPath), { recursive: true });
  fs.writeFileSync(matrixPath, renderMatrix());
} else if (!fs.existsSync(matrixPath) || fs.readFileSync(matrixPath, 'utf8') !== renderMatrix()) {
  errors.push('docs/security-audit-2026-12-31/route-matrix.md is stale; run node scripts/check-route-registry.mjs --write');
}

if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
console.log(`route registry ok: ${ROUTES.length} rows, ${registered.size} patterns, Node=Worker`);
