'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const css = fs.readFileSync(path.join(root, 'public/styles.css'), 'utf8');
const pages = ['public/index.html', 'public/trust/index.html', 'public/account-deletion/index.html']
  .map((file) => fs.readFileSync(path.join(root, file), 'utf8'));

test('typography: device Arabic system font only, no webfont download', () => {
  assert.doesNotMatch(css, /@font-face|fonts\.googleapis\.com|fonts\.gstatic\.com/);
  for (const page of pages) assert.doesNotMatch(page, /fonts\.googleapis\.com|fonts\.gstatic\.com|@font-face/);
  assert.match(css, /--font-arabic:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI","Noto Sans Arabic",Tahoma,Arial,sans-serif/);
  assert.match(css, /body\{font-family:var\(--font-arabic\);font-size:var\(--fs-body\);line-height:var\(--lh-body\)\}/);
  assert.match(css, /--fs-body:1\.0625rem/);
  assert.match(css, /--lh-body:1\.7/);
  const weights = [...css.matchAll(/font-weight:\s*(\d+)/g)].map((m) => Number(m[1]));
  assert.ok(weights.length > 0);
  assert.ok(Math.min(...weights) >= 400, `thin weight ${Math.min(...weights)} hurts Arabic legibility`);
  assert.ok(Math.max(...weights) <= 700);
});

test('typography: rem sizes only with a .75rem (12px) floor', () => {
  assert.doesNotMatch(css, /font-size:\s*[\d.]+px/);
  const sizes = [];
  for (const match of css.matchAll(/font-size:\s*([^;}]+)/g)) {
    const value = match[1].trim();
    if (value.startsWith('var(')) continue;
    const rem = value.match(/([\d.]+)rem/);
    assert.ok(rem, `font-size must be rem/clamp/var, got ${value}`);
    sizes.push(Number(rem[1]));
  }
  // The one font shorthand (admin kbd) is audited too.
  const shorthand = css.match(/font:700 ([\d.]+)rem\//);
  assert.ok(shorthand);
  sizes.push(Number(shorthand[1]));
  assert.ok(Math.min(...sizes) >= 0.75, `smallest font ${Math.min(...sizes)}rem is below the 12px floor`);
  assert.match(css, /--fs-caption:\.75rem;--fs-small:\.875rem/);
  assert.match(css, /input,select,textarea\{font-size:1rem\}/);
});

test('typography: Arabic text wraps, never clipped by nowrap/ellipsis', () => {
  assert.doesNotMatch(css, /text-overflow:\s*ellipsis/);
  // Only the screen-reader-only helper and the Latin keyboard hint may
  // keep nowrap; every Arabic label row wraps in full.
  const nowrap = [...css.matchAll(/([^{}]+)\{[^{}]*white-space:\s*nowrap/g)]
    .map((m) => m[1].trim().split('\n').pop().trim());
  assert.deepEqual(nowrap.sort(), ['.admin-command-head kbd', '.badge', '.role-switch-btn b', '.role-switch-btn small', '.sr-only']);
  for (const selector of ['.location-strip b', '.place-list small', '.sticky-total b',
    '.support-thread-main b', '.power-user-main b', '.active-search-chip span:first-child']) {
    assert.ok(css.includes(selector), `missing wrap rule for ${selector}`);
  }
  assert.match(css, /\.badge,\.support-chip,\.admin-chip,\.ux-chip,[\s\S]*?white-space:normal;overflow-wrap:anywhere/);
  assert.match(css, /p,li,dd,dt,td,th,label,summary,button,a\{overflow-wrap:break-word\}/);
});

test('typography: tabular figures where numbers align', () => {
  const block = css.match(/table,\.money-split,\.preview-money,\.offer-money,\.active-money,[\s\S]*?font-variant-numeric:tabular-nums;/);
  assert.ok(block, 'money/table/stat selectors must use tabular numbers');
  for (const selector of ['.earnings-card', '.stat-card', '.sticky-total', '.fee-line', '.tab-count']) {
    assert.ok(block[0].includes(selector), `tabular block missing ${selector}`);
  }
});

test('screens: 320px and 200% zoom layout guards, zoom never blocked', () => {
  for (const page of pages) {
    assert.match(page, /name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"/);
    assert.doesNotMatch(page, /maximum-scale|user-scalable\s*=\s*no/);
  }
  assert.match(css, /html,body\{max-width:100%;overflow-x:clip\}/);
  assert.match(css, /img,svg,video,canvas\{max-width:100%\}/);
  // 200% zoom halves the CSS viewport, landing on these existing rules:
  // tables become labelled cards and dense grids stack.
  assert.match(css, /@media\(max-width:640px\)\{[\s\S]*?\.table-scroll table\{min-width:0;display:block\}/);
  assert.match(css, /@media\(max-width:340px\)\{[\s\S]*?\.table-scroll td\{flex-direction:column/);
  assert.match(css, /@media\(max-width:340px\)\{[\s\S]*?\.tabs button,\.filter-tabs button\{flex:1 1 42%\}/);
  // Number circles grow with zoomed text instead of clipping it.
  assert.match(css, /\.rank-num,\.step-group-title span,\.admin-step>h3>span\{\s*width:auto;height:auto;min-width:34px;min-height:34px/);
});
