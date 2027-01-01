'use strict';
/* Design system v2 (owner 2027-01-01): badge never breaks, toast
   never covers, contrast measured, type never tiny, safe retry. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const css = fs.readFileSync(path.join(root, 'public/styles.css'), 'utf8');
const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
const v2 = css.slice(css.indexOf('Design system v2'));
assert.ok(v2.length > 500, 'v2 block present');
function tokens(block) {
  const out = {};
  for (const m of block.matchAll(/(--[\w-]+):(#[0-9a-f]{6})/gi)) out[m[1]] = m[2];
  return out;
}
const light = tokens(v2.slice(0, v2.indexOf('[data-theme="dark"]')));
const dark = tokens(v2.slice(v2.indexOf('[data-theme="dark"]')));
function lum(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
test('measured contrast >= 4.5 for every text pair, both themes', () => {
  const pairs = [['--text', '--surface'], ['--text', '--bg'], ['--muted', '--surface'],
    ['--muted', '--bg'], ['--on-primary', '--primary'], ['--primary-dark', '--primary-soft'],
    ['--accent-text', '--accent-soft'], ['--danger', '--danger-soft'], ['--text', '--surface-2']];
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    for (const [fg, bg] of pairs) {
      assert.ok(t[fg] && t[bg], `${name} ${fg}/${bg} tokens exist`);
      assert.ok(contrast(t[fg], t[bg]) >= 4.5, `${name} ${fg} on ${bg} = ${contrast(t[fg], t[bg]).toFixed(2)}`);
    }
  }
});
test('badge never breaks; role switch compact; nav does not eat screen', () => {
  assert.match(v2, /\.badge\{white-space:nowrap;flex:0 0 auto/);
  assert.match(v2, /\.role-switch-grid\{grid-template-columns:1fr 1fr/);
  assert.match(v2, /\.role-switch-btn\{min-height:56px/);
  assert.match(v2, /\.bottom-nav button\{min-height:52px/);
  assert.match(v2, /font-size:\.78rem/);
  assert.doesNotMatch(v2, /font-size:\.(6|7[0-4])rem/, 'no tiny type in v2');
});
test('toast small, closable, auto-dismisses, soft error colours', () => {
  assert.match(v2, /#toast\{width:min\(calc\(100% - 24px\),420px\);max-height:32dvh/);
  assert.match(v2, /#toast \.toast-close\{[^}]*width:44px;height:44px/);
  assert.match(v2, /#toast\.toast-error[^{]*\{background:var\(--danger-soft\);color:var\(--danger\)/);
  assert.match(app, /toast-close/);
  assert.match(app, /إغلاق التنبيه/);
  assert.match(app, /safeKind === 'error' \? 6000 : 3500/);
});
test('transient 5xx retries once for safe requests only', () => {
  assert.match(app, /safeRetry = \(!options\.method \|\| options\.method === 'GET' \|\| path === '\/api\/me\/active-role' \|\| path === '\/api\/auth\/logout'\)/);
  assert.match(app, /noTransientRetry: true/);
  assert.match(app, /مش متأكدين العملية وصلت ولا لأ؛ راجع الحالة قبل ما تعيدها/);
});
test('admin search understands تفعيل and reaches captain applications', () => {
  assert.match(app, /id:'captain-applications'[^}]*keywords:'تفعيل توظيف انضمام اعتماد قبول كابتن/);
  assert.match(app, /view:'captainApplications'/);
  assert.match(app, /if \(definition\.view\) \{ setView\(definition\.view\); return; \}/);
  assert.match(app, /data-view="captainApplications">طلبات توظيف كابتن — تفعيل واعتماد/);
  assert.doesNotMatch(app, /Ctrl K/);
  assert.doesNotMatch(app, /Enter لأول نتيجة أو الأسهم/);
  assert.match(app, /اكتب كلمة، ودوس على النتيجة\./);
});
