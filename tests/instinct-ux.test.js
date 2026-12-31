'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');
const root=path.join(__dirname,'..');const read=f=>fs.readFileSync(path.join(root,f),'utf8');
const css=read('public/styles.css');const app=read('public/app.js');

function lum(hex) {
  const h = hex.replace('#', '');
  const rgb = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}
const contrast = (a, b) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test('instinct UX: وصلني contrast >= 4.5 in light and dark', () => {
  for (const [fg, bg] of [
    ['#ffffff', '#065f53'], ['#ffffff', '#087f6f'],
    ['#f3f6f4', '#163a30'], ['#f3f6f4', '#123f35'],
    ['#c9dcd4', '#163a30'], ['#c9dcd4', '#123f35'], ['#8fe3d0', '#163a30'],
  ]) assert.ok(contrast(fg, bg) >= 4.5, `${fg} on ${bg} = ${contrast(fg, bg)}`);
  assert.match(css, /:root\[data-theme="dark"\] \.hero-actions\.three \.hero-action\.hero-ride\{background:linear-gradient\(120deg,#163a30/);
});

test('instinct UX: secondary text contrast and size', () => {
  assert.ok(contrast('#4d5f59', '#f7f3ea') >= 4.5);
  assert.ok(contrast('#c2d0c9', '#121a18') >= 4.5);
  assert.match(css, /body\{font-size:17px;line-height:1\.6\}/);
  assert.match(css, /\.one-line[^{]*\{font-size:\.94rem/);
});

test('instinct UX: bottom nav cannot cover step 3 last field', () => {
  assert.match(css, /--safe-bottom:calc\(var\(--bottom-bar\) \+ 56px \+ env\(safe-area-inset-bottom/);
  assert.match(css, /\.wrap\{padding-bottom:var\(--safe-bottom\)\}/);
  assert.match(css, /scroll-padding-bottom:calc\(168px/);
  assert.match(css, /\.sticky-actions\{bottom:calc\(84px \+ env\(safe-area-inset-bottom/);
});

test('instinct UX: auth fills space, step3 grouped with sticky total, rich home kept', () => {
  assert.match(app, /auth-benefits/);
  assert.match(css, /\.auth-wrap\{background:var\(--surface\)/);
  assert.match(app, /step-group-title"><span>1<\/span> المبلغ/);
  assert.match(app, /step-group-title"><span>3<\/span> الملخص/);
  assert.match(app, /id="sticky-total"/);
  assert.match(app, /getElementById\('sticky-total'\)/);
  for (const kept of ['home-search', 'hero-ride', 'shortcut-row', 'home-links']) assert.match(app, new RegExp(kept));
});
