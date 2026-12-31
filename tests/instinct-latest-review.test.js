'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/styles.css'), 'utf8');
const doc = fs.readFileSync(path.join(root, 'docs/INSTINCT-LATEST-REVIEW-ACCEPTANCE-AR.md'), 'utf8');

function luminance(hex) {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? [...h].map((c) => c + c).join('') : h;
  const rgb = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function themeVars() {
  const light = {};
  const dark = {};
  const pattern = /(^|\n)(:root|html\[data-theme="dark"\]|:root\[data-theme="dark"\])\{([^}]*)\}/g;
  for (const match of css.matchAll(pattern)) {
    const target = match[2].includes('dark') ? dark : light;
    for (const declaration of match[3].split(';')) {
      const pair = declaration.match(/^\s*(--[\w-]+)\s*:\s*(#[0-9a-f]{3,8})\s*$/i);
      if (pair) target[pair[1]] = pair[2].toLowerCase();
    }
  }
  return { light, dark: { ...light, ...dark } };
}

test('Instinct latest review: distance sorting and JSX audit are explicitly rejected', () => {
  assert.match(doc, /ترتيب الطلبات بالمسافة أو «الأقرب»:\*\* مرفوض/);
  assert.match(doc, /JSX audit:\*\* مرفوض كوصف للفحص/);
  assert.match(doc, /إثبات احمد على الهاتف ما زال مطلوبًا/);

  // Captain sorting is newest/highest-fare only. No captain location is
  // requested or sent for ordering and no distance-from-captain is shown.
  assert.match(app, /state\.captainOrderSort === 'fare' \? 'fare' : 'newest'/);
  assert.doesNotMatch(app, /الأقرب|locateCaptainApprox|captainApproxLocation|distanceFromCaptain/);

  // The web UI is vanilla JavaScript template strings, not React/JSX.
  for (const dir of ['public', 'src', 'worker/src', 'tests']) {
    const files = fs.readdirSync(path.join(root, dir), { recursive: true });
    assert.ok(!files.some((file) => /\.(jsx|tsx)$/.test(String(file))), `${dir} must not gain JSX files`);
  }
  assert.doesNotMatch(app, /from ['"]react['"]|require\(['"]react['"]\)/);
});

test('Instinct latest review: honest touch, state and contrast acceptance checks', () => {
  // Final acceptance block pins every primary touch surface at >=44px,
  // including labels/summaries that previously relied on text height.
  const blockStart = css.indexOf('/* Instinct latest review acceptance:');
  const block = css.slice(blockStart, css.indexOf('/* Instinct motion audit:', blockStart));
  assert.ok(block.length > 0, 'missing latest-review acceptance CSS block');
  for (const selector of [
    '.btn', '.ghost', '.small-btn', '.text-btn', '.icon-btn', '.ux-chip',
    '.support-chip', '.admin-chip', '.bottom-nav button', '.filter-tabs button',
    '.power-tabs button', '.check-row', '.support-more summary',
    '.capability-tech summary', '.skip-link', 'input', 'select', 'textarea',
  ]) assert.ok(block.includes(selector), `touch acceptance missing ${selector}`);
  assert.match(block, /min-height:44px/);
  assert.match(block, /\.icon-btn\{width:44px;height:44px\}/);
  assert.match(block, /\.capability-switch\{width:60px;height:48px\}/);
  assert.doesNotMatch(block, /min-height:(?:[0-3]\d|4[0-3])px/);

  // Loading, empty, error and success are distinct, named states.
  assert.match(app, /skeleton-list" role="status" aria-label=/);
  assert.match(app, /aria-busy=/);
  assert.match(app, /empty-card support-empty" role="status"/);
  assert.match(app, /notice-card" role="alert"[\s\S]*حاول تاني/);
  assert.match(app, /toast\('اتحدثت الطلبات', 'success'\)/);
  assert.match(css, /#toast\.toast-success/);
  assert.match(css, /#toast\.toast-error/);
  assert.match(css, /@media\(prefers-reduced-motion:reduce\)/);

  // Contrast is calculated from the real theme tokens in both themes.
  for (const [theme, vars] of Object.entries(themeVars())) {
    for (const surface of ['--bg', '--surface', '--surface-2']) {
      assert.ok(contrast(vars['--text'], vars[surface]) >= 4.5, `${theme} text on ${surface}`);
      assert.ok(contrast(vars['--muted'], vars[surface]) >= 4.5, `${theme} muted on ${surface}`);
      assert.ok(contrast(vars['--danger'], vars[surface]) >= 4.5, `${theme} danger on ${surface}`);
      assert.ok(contrast(vars['--input-line'], vars[surface]) >= 3, `${theme} input border on ${surface}`);
    }
    assert.ok(contrast(vars['--on-primary'], vars['--primary']) >= 4.5, `${theme} primary button`);
    assert.ok(contrast(vars['--success'], vars['--bg']) >= 4.5, `${theme} success text`);
  }
});
