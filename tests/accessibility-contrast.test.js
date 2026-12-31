'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const css = fs.readFileSync(path.join(root, 'public/styles.css'), 'utf8');
const index = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');

// Collect custom properties in cascade order. The design-system :root blocks
// near the end of styles.css intentionally override the first theme blocks,
// so later declarations win here exactly as they do in the browser.
function themeVars() {
  const light = {};
  const dark = {};
  const blockPattern = /(^|\n)(:root|html\[data-theme="dark"\]|:root\[data-theme="dark"\])\{([^}]*)\}/g;
  for (const match of css.matchAll(blockPattern)) {
    const target = match[2].includes('dark') ? dark : light;
    for (const declaration of match[3].split(';')) {
      const pair = declaration.match(/^\s*(--[\w-]+)\s*:\s*(#[0-9a-f]{3,8})\s*$/i);
      if (pair) target[pair[1]] = pair[2].toLowerCase();
    }
  }
  // Dark inherits every light custom property it does not override.
  return { light, dark: { ...light, ...dark } };
}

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

function assertContrast(vars, foreground, background, label) {
  assert.ok(vars[foreground], `${label}: missing ${foreground}`);
  assert.ok(vars[background], `${label}: missing ${background}`);
  const ratio = contrast(vars[foreground], vars[background]);
  assert.ok(ratio >= 4.5, `${label}: ${vars[foreground]} on ${vars[background]} = ${ratio.toFixed(2)}:1, below 4.5:1`);
}

test('accessibility: button, skip link, geo error and trust text contrast >= 4.5 in both themes', () => {
  const themes = themeVars();

  // The old dark override paired #06231d text with a #0f766e background
  // (3.03:1) and also flattened amber/danger button backgrounds. It must
  // not come back; the primary button now uses the theme pair below.
  assert.doesNotMatch(css, /html\[data-theme="dark"\] \.btn(?:\s|:hover)?\{background:#0f766e\}/);
  assert.doesNotMatch(css, /html\[data-theme="dark"\] \.btn:hover\{background:#128276\}/);
  assert.match(css, /\.btn\{background:var\(--primary\);color:var\(--on-primary\)/);
  assert.match(css, /\.btn:hover\{background:var\(--primary-hover\)\}/);
  assert.match(css, /\.btn\.amber\{background:var\(--accent-button\);color:var\(--on-accent-button\)\}/);
  assert.match(css, /\.skip-link\{[^}]*background:var\(--primary\);color:var\(--on-primary\)/);
  assert.match(css, /\.skip-link:focus\{[^}]*color:var\(--on-primary\)\}/);
  assert.match(css, /\.geo-status\.error\{color:var\(--danger\)\}/);
  assert.match(css, /\.trust-chip\.bad,\.trust-probation\{color:var\(--danger\)\}/);
  assert.match(css, /\.trust-panel\{[^}]*background:var\(--surface-2\)/);
  assert.match(css, /\.trust-chip\{[^}]*background:var\(--surface\)/);

  for (const [theme, vars] of Object.entries(themes)) {
    assertContrast(vars, '--on-primary', '--primary', `${theme} primary button / skip link`);
    assertContrast(vars, '--on-primary', '--primary-hover', `${theme} primary button hover`);
    assertContrast(vars, '--on-accent-button', '--accent-button', `${theme} amber button`);
    assertContrast(vars, '--on-accent-button', '--accent-button-hover', `${theme} amber button hover`);
    // Geo status can sit on the page, a card, or an inset panel; trust
    // probation sits on the trust panel and bad chips on the chip surface.
    for (const surface of ['--bg', '--surface', '--surface-2']) {
      assertContrast(vars, '--danger', surface, `${theme} geo error / trust on ${surface}`);
    }
  }
});

test('accessibility: system Arabic font stack, no webfont download, sane weights', () => {
  // No Google Fonts (or any webfont) may block first paint; Arabic uses
  // the device system stack, which needs no licensed font asset.
  assert.doesNotMatch(index, /fonts\.googleapis\.com|fonts\.gstatic\.com|@font-face/);
  assert.doesNotMatch(css, /@font-face|fonts\.googleapis\.com|fonts\.gstatic\.com/);
  const stacks = [...css.matchAll(/body\{[^}]*font-family:([^;}]+)/g)].map((m) => m[1]);
  assert.ok(stacks.length >= 2, 'both body rules declare the font stack');
  // The governing typography layer routes body through --font-arabic;
  // resolve that token before checking the actual stack.
  const token = css.match(/--font-arabic:([^;}]+)/);
  assert.ok(token, '--font-arabic token must exist');
  for (const stack of stacks) {
    const resolved = stack === 'var(--font-arabic)' ? token[1] : stack;
    assert.match(resolved, /^system-ui,-apple-system/);
    assert.match(resolved, /"Noto Sans Arabic",Tahoma,Arial,sans-serif$/);
  }
  // System fonts map/synthesize these weights locally; CSS must not ask
  // for anything outside the normal 400-700 range.
  const used = [...new Set([...css.matchAll(/font-weight:\s*(\d+)/g)].map((match) => Number(match[1])))]
    .sort((a, b) => a - b);
  assert.deepEqual(used, [400, 500, 600, 700], 'CSS must not ask for an extreme weight such as 800');
});

test('accessibility: stepper labels stay readable on small phones', () => {
  const sizes = [...css.matchAll(/\.stepper small\{font-size:([\d.]+)rem/g)]
    .map((match) => Number(match[1]));
  assert.ok(sizes.length >= 2, 'base and small-phone stepper sizes must both be declared');
  assert.ok(Math.max(...sizes) >= 0.8, `base stepper label too small: ${sizes.join(', ')}rem`);
  assert.ok(Math.min(...sizes) >= 0.75, `small-phone stepper label too small: ${sizes.join(', ')}rem`);
});

test('identity: cream/green/gold-accent pairs meet WCAG AA in both themes', () => {
  const themes = themeVars();
  // Identity anchors: cream canvas in light, warm charcoal-green in dark.
  assert.equal(themes.light['--bg'], '#f7f3ea');
  assert.equal(themes.dark['--bg'], '#121a18');
  for (const [theme, vars] of Object.entries(themes)) {
    for (const surface of ['--bg', '--surface', '--surface-2', '--surface-3']) {
      assertContrast(vars, '--text', surface, `${theme} text on ${surface}`);
      assertContrast(vars, '--muted', surface, `${theme} muted on ${surface}`);
      // Essential control boundaries need 3:1 non-text contrast.
      const border = contrast(vars['--input-line'], vars[surface]);
      assert.ok(border >= 3, `${theme} input border on ${surface} = ${border.toFixed(2)}:1, below 3:1`);
    }
    assertContrast(vars, '--primary-dark', '--primary-soft', `${theme} selected green text`);
    assertContrast(vars, '--accent-text', '--accent-soft', `${theme} gold-accent text`);
    assertContrast(vars, '--accent-text', '--surface', `${theme} gold-accent text on card`);
    assertContrast(vars, '--success', '--bg', `${theme} success text`);
    assertContrast(vars, '--success', '--surface-2', `${theme} success text on inset`);
    assertContrast(vars, '--warn', '--warn-soft', `${theme} warning text`);
    assertContrast(vars, '--focus', '--bg', `${theme} focus ring`);
  }
  // Gold is an accent only: small text never sits in raw --accent, and
  // gold fills (badges/pills) always carry the dark on-accent text.
  assert.match(css, /\.order-age\.waiting\{color:var\(--accent-text\)\}/);
  assert.match(css, /\.delivery-code-value\{font-size:2\.625rem;color:var\(--accent-text\)\}/);
  assert.match(css, /\.icon-btn \.dot,\.active-money \.offer-count,\.unread-pill\{background:var\(--accent-button\);color:var\(--on-accent-button\)\}/);
  // Deep-green cards keep cream text in both themes; the dark mint
  // --primary-dark must never again pair with white earnings text.
  assert.match(css, /\.earnings-card,\.active-card\{background:#065f53;color:#fffcf6\}/);
  assert.match(css, /:root\[data-theme="dark"\] \.earnings-card,:root\[data-theme="dark"\] \.active-card\{background:#0d4f49;color:#f3efe6/);
  assert.ok(contrast('#fffcf6', '#065f53') >= 4.5);
  assert.ok(contrast('#f3efe6', '#0d4f49') >= 4.5);
  assert.ok(contrast('#d9efeb', '#065f53') >= 4.5);
  assert.ok(contrast('#c9dcd4', '#0d4f49') >= 4.5);
});

test('identity: Arabic system font, line-height and 200% zoom / 360px guards', () => {
  // Zoom is never blocked; 200% zoom lands on the small-viewport rules.
  assert.match(index, /name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"/);
  assert.doesNotMatch(index, /maximum-scale|user-scalable\s*=\s*no/);
  // Body text scales with the user's font size (rem, not px) at the
  // Arabic line-height from the design system; headings never tighten
  // Arabic letter-spacing.
  assert.match(css, /body\{font-size:1\.0625rem;line-height:1\.7\}/);
  assert.match(css, /h1\{line-height:1\.4;letter-spacing:0\}/);
  assert.match(css, /h2\{line-height:1\.45;letter-spacing:0\}/);
  assert.match(css, /h3\{line-height:1\.5;letter-spacing:0\}/);
  assert.doesNotMatch(css, /font-size:\d+px/);
  assert.match(css, /input,select,textarea\{font-size:1rem;border-color:var\(--input-line\)\}/);
  assert.match(css, /::placeholder\{color:var\(--muted\);opacity:1\}/);
  // Dense rows stack and nav labels wrap instead of clipping at 360px.
  assert.match(css, /\.bottom-nav button\{min-width:0;padding-inline:2px;line-height:1\.35;overflow-wrap:anywhere\}/);
  assert.match(css, /@media\(max-width:430px\)\{\s*\.home-links\{grid-template-columns:minmax\(0,1fr\)\}/);
  assert.match(css, /\.preview-money\{grid-template-columns:minmax\(0,1fr\)\}\s*\.captain-home \.stat-grid\{grid-template-columns:minmax\(0,1fr\)\}/);
  assert.match(css, /@media\(max-width:360px\)\{\s*\.bottom-nav button\{font-size:\.8rem\}/);
});
