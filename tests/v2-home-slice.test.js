'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const copy = require(path.join(root, 'public/v2/copy.js'));
const html = fs.readFileSync(path.join(root, 'public/v2/index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'public/v2/app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/v2/styles.css'), 'utf8');

function luminance(hex) {
  const c = hex.replace('#', '');
  const rgb = [0, 2, 4].map((i) => parseInt(c.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
function vars(block) {
  const out = {};
  for (const m of block.matchAll(/(--[\w-]+):\s*(#[0-9a-f]{6})/gi)) out[m[1]] = m[2];
  return out;
}

test('v2 copy: install wording and loading text are the owner-approved ones', () => {
  assert.equal(copy['action.install'], 'ثبّت التطبيق');
  assert.equal(copy['action.captain'], 'قدّم كابتن');
  assert.match(copy['state.loading'], /جاري التحميل، يرجى الانتظار/);
  for (const value of Object.values(copy)) {
    assert.ok(!value.includes('نزّله ع الشاشة'));
    assert.ok(value.length <= 90, value);
  }
});

test('v2 home: three services, one decision, temporary logo mark', () => {
  assert.equal(copy['service.ride.name'], 'وصلني');
  assert.equal(copy['service.buy.name'], 'اشتريلي');
  assert.equal(copy['service.deliver.name'], 'وصّل حاجة');
  assert.match(html, /class="logo"[^>]*>إ</);
  assert.match(html, /dir="rtl"/);
});

test('v2 states: error beats loading beats empty beats content', () => {
  const pick = (s) => (s.error ? 'error' : s.loading ? 'loading' : s.empty ? 'empty' : 'content');
  assert.equal(pick({ loading: true, empty: true }), 'loading');
  assert.equal(pick({ error: true, loading: true }), 'error');
  assert.match(app, /if \(s\.error\) return 'error';\s*\n\s*if \(s\.loading\) return 'loading';/);
  assert.match(app, /8000/); // slow reassurance, never silent endless loading
});

test('v2 contrast: text and muted pass 4.5 in light and dark', () => {
  const light = vars(css.match(/:root\{([\s\S]*?)\}/)[1]);
  const dark = vars(css.match(/data-theme="dark"\]\{([\s\S]*?)\}/)[1]);
  for (const theme of [light, dark]) {
    for (const surface of ['--bg', '--surface', '--surface-2']) {
      assert.ok(contrast(theme['--text'], theme[surface]) >= 4.5,
        `text on ${surface} = ${contrast(theme['--text'], theme[surface]).toFixed(2)}`);
      assert.ok(contrast(theme['--muted'], theme[surface]) >= 4.5,
        `muted on ${surface} = ${contrast(theme['--muted'], theme[surface]).toFixed(2)}`);
    }
    assert.ok(contrast(theme['--on-primary'], theme['--primary']) >= 4.5, 'primary button');
  }
});

test('v2 layout guards: touch targets, no horizontal overflow, reduced motion', () => {
  assert.match(css, /overflow-x:clip/);
  assert.match(css, /min-height:48px/);
  assert.match(css, /prefers-reduced-motion:reduce/);
  assert.match(css, /scale\(\.98\)/);
  assert.ok(!/100vw/.test(css));
});
