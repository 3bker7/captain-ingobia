const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const app = read('public/app.js');
const css = read('public/styles.css');
const marker = '/* Visual identity audit 2026-12-31';
const finalLayer = css.slice(css.indexOf(marker));

function mergedVars(theme) {
  const vars = {};
  const blocks = css.matchAll(/:root(?:\[data-theme="(light|dark)"\])?\{([^}]*)\}/g);
  for (const [, blockTheme, body] of blocks) {
    if (blockTheme && blockTheme !== theme) continue;
    for (const [, name, value] of body.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+)/g)) {
      vars[name] = value.trim();
    }
  }
  const resolve = (value, seen = new Set()) => {
    const match = /^var\((--[a-z0-9-]+)\)$/.exec(value || '');
    if (!match || seen.has(match[1])) return value;
    seen.add(match[1]);
    return resolve(vars[match[1]], seen);
  };
  return Object.fromEntries(Object.entries(vars).map(([name, value]) => [name, resolve(value)]));
}

function luminance(hex) {
  const rgb = [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16) / 255)
    .map((channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

function contrast(a, b) {
  const [lighter, darker] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (lighter + 0.05) / (darker + 0.05);
}

test('visual identity: every literal and dynamic icon name exists in one family', () => {
  const dictionary = app.slice(app.indexOf('const icons = {'), app.indexOf('};', app.indexOf('const icons = {')));
  const names = new Set([...dictionary.matchAll(/^ {2}([A-Za-z]+):/gm)].map((match) => match[1]));
  assert.equal(names.size, 36);
  const used = new Set();
  const collect = (pattern, source = app) => {
    for (const match of source.matchAll(pattern)) used.add(match[1]);
  };
  collect(/icon\('([A-Za-z]+)'/g);
  collect(/icon:\s*'([A-Za-z]+)'/g);
  collect(/emptyState\('([A-Za-z]+)'/g);
  collect(/menuRow\('[^']+',\s*'([A-Za-z]+)'/g);
  const sliceBetween = (start, end) => app.slice(app.indexOf(start), app.indexOf(end, app.indexOf(start)));
  collect(/\['([A-Za-z]+)',\s*'/g, sliceBetween('const ONBOARDING_SLIDES', '};'));
  collect(/\['([A-Za-z]+)',\s*'/g, sliceBetween('const shortcuts = [', '];'));
  collect(/\['([A-Za-z]+)',\s*'/g, sliceBetween('const benefits =', '];'));
  collect(/\['[^']+',\s*'[^']+',\s*'([A-Za-z]+)'\]/g, sliceBetween('function navItems()', 'function isStandaloneApp()'));
  collect(/\['[^']+',\s*'[^']+',\s*'([A-Za-z]+)'\]/g, sliceBetween('const POWER_SECTIONS = [', '];'));
  for (const name of ['headset', 'settings', 'wallet', 'shield', 'plus', 'sun', 'moon']) used.add(name);
  assert.deepEqual([...used].filter((name) => !names.has(name)), []);
  assert.match(app, /viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/);
  assert.doesNotMatch(app, /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
});

test('visual identity: icons carry Arabic text, icon-only controls are named', () => {
  // Visible text beside the glyph in the main navigation and services.
  assert.match(app, /\$\{icon\(ic\)\}<span>\$\{label\}<\/span>/);
  assert.match(app, /data-action="start-ride">\$\{icon\('car'\)\}<b>وصلني<\/b>/);
  assert.match(app, /data-action="start-purchase">\$\{icon\('bag'\)\}<b>اشتريلي<\/b>/);
  assert.match(app, /data-action="start-delivery">\$\{icon\('box'\)\}<b>وصّل حاجة<\/b>/);
  assert.match(app, /menuRow[\s\S]*?\$\{icon\(ic\)\}<span><b>\$\{title\}<\/b>/);
  // The three conventional icon-only controls plus brand and search-clear
  // keep a compact header without leaving meaning to the glyph alone.
  for (const label of ['انجوبيا — الرئيسية', 'الإشعارات', 'رجوع', 'مسح البحث']) {
    assert.match(app, new RegExp(`aria-label="[^"]*${label}`));
    assert.match(app, new RegExp(`<span class="sr-only">${label}</span>`));
  }
  assert.match(app, /data-action="toggle-theme" aria-label="\$\{label\}" title="\$\{label\}" aria-pressed="\$\{dark\}">\$\{icon\(dark \? 'sun' : 'moon'\)\}<span class="sr-only">\$\{label\}<\/span>/);
  assert.match(app, /data-view="notifications"[^>]*title="الإشعارات"/);
  assert.match(app, /data-action="create-back" aria-label="رجوع" title="رجوع"/);
  // Status is words first: delta direction and badges are never colour alone.
  assert.match(app, /delta > 0 \? 'أعلى' : 'أقل'/);
  assert.match(app, /class="badge \$\{[^}]*\}">\$\{actionNeeded \? 'محتاج قرارك · ' : ''\}\$\{statusLabel\(order\)\}/);
});

test('visual identity: one icon size scale with one optical exception', () => {
  assert.ok(css.indexOf(marker) > css.indexOf('.shortcut:nth-child(2) svg{color:var(--accent)}'));
  for (const [token, size] of [['--icon-sm', '16px'], ['--icon-md', '20px'], ['--icon-lg', '24px'], ['--icon-xl', '32px']]) {
    assert.match(finalLayer, new RegExp(`${token}:${size}`));
  }
  for (const token of ['--icon-sm', '--icon-md', '--icon-lg', '--icon-xl']) {
    assert.match(finalLayer, new RegExp(`width:var\\(${token}\\)`));
  }
  const widths = [...finalLayer.matchAll(/\.icon[^{]*\{[^}]*width:([^;}]+)/g)].map((match) => match[1].trim());
  assert.ok(widths.length >= 4);
  assert.deepEqual([...new Set(widths)].sort(), ['var(--icon-lg)', 'var(--icon-md)', 'var(--icon-sm)', 'var(--icon-xl)']);
  // Documented exception: the done-check inside the 20px stepper marker.
  assert.match(css, /\.stepper li\.done span \.icon\{width:11px;height:11px;stroke-width:2\.6\}/);
});

test('visual identity: no undefined colour token and gold keeps its meaning', () => {
  const defined = new Set([...css.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((match) => match[1]));
  const used = new Set([...css.matchAll(/var\((--[a-z0-9-]+)/g)].map((match) => match[1]));
  assert.deepEqual([...used].filter((name) => !defined.has(name)), []);
  assert.match(finalLayer, /--warn:var\(--accent-text\);--warn-soft:var\(--accent-soft\)/);
  assert.match(finalLayer, /\.shortcut svg,\.shortcut:nth-child\(2\) svg,\.shortcut:nth-child\(3\) svg,\s*\.shortcut:nth-child\(4\) svg,\.hero-action svg,\s*:root\[data-theme="dark"\] \.hero-action svg,\.auth-benefits \.icon,\s*:root\[data-theme="dark"\] \.auth-benefits \.icon\{color:var\(--primary\)\}/);
  assert.match(finalLayer, /\.bottom-nav \.center-action\.active\{background:var\(--primary-soft\);color:var\(--primary-dark\)\}/);
  assert.match(finalLayer, /#toast\.toast-success\{background:var\(--success\);color:var\(--on-success\)\}/);
  assert.match(finalLayer, /\.geo-status\.success\{color:var\(--success\)\}/);
  assert.match(finalLayer, /input\[type="checkbox"\],input\[type="radio"\],input\[type="range"\],progress\{accent-color:var\(--primary\)\}/);
  // Deep-surface text repairs: age pill and last-update line stay readable.
  assert.match(finalLayer, /\.active-card \.tracking-updated\{color:var\(--deep-muted\)\}/);
  assert.match(finalLayer, /\.active-top>span\.order-age\.waiting\{color:var\(--accent-text\)\}/);
});

test('visual identity: effective text and icon pairs meet contrast in both themes', () => {
  for (const theme of ['light', 'dark']) {
    const vars = mergedVars(theme);
    const textPairs = [
      ['--text', '--bg'], ['--muted', '--bg'], ['--primary-dark', '--primary-soft'],
      ['--accent-text', '--accent-soft'], ['--warn', '--warn-soft'],
      ['--danger', '--danger-soft'], ['--success', '--bg'],
      ['--on-success', '--success'], ['--on-danger', '--danger'],
      ['--deep-text', '--deep-surface'], ['--deep-muted', '--deep-surface'],
    ];
    for (const [foreground, background] of textPairs) {
      assert.ok(contrast(vars[foreground], vars[background]) >= 4.5,
        `${theme} ${foreground} on ${background}: ${contrast(vars[foreground], vars[background]).toFixed(2)}`);
    }
    assert.ok(contrast(vars['--primary'], vars['--surface']) >= 3, `${theme} primary icon`);
  }
});

test('visual identity: motion stays inside the token cap and logo stays temporary', () => {
  for (const theme of ['light', 'dark']) {
    const vars = mergedVars(theme);
    assert.equal(vars['--motion-fast'], '100ms');
    assert.equal(vars['--motion-base'], '160ms');
    assert.equal(vars['--motion-enter'], '240ms');
    assert.equal(vars['--motion-spin'], '800ms');
  }
  assert.match(css, /\.wrap>section,\.wrap>form,\.auth-wrap\{animation:none\}/);
  assert.match(css, /\.live-dot,\.dot,\.skeleton-line\{animation:none\}/);
  assert.match(css, /\.admin-command-palette \.admin-action-card\{animation:admin-command-in var\(--motion-base\) ease 1 both;animation-delay:calc\(min\(var\(--command-index,0\),4\)\*20ms\)\}/);
  assert.match(css, /\.btn\.danger[^{]*\{transition:none!important;animation:none!important\}/);
  assert.match(app, /preferredScrollBehavior = \(\) => window\.matchMedia\?\.\('\(prefers-reduced-motion: reduce\)'\)\.matches \? 'auto' : 'smooth'/);
  assert.doesNotMatch(app, /\.animate\(/);

  const logoDoc = read('docs/LOGO-DIRECTIONS-AR.md');
  assert.match(logoDoc, /لا يوجد شعار نهائي مختار/);
  assert.match(logoDoc, /يبقى كما هو/);
  assert.match(app, /logo-lockup-dark\.svg/);
  assert.match(app, /logo-lockup\.svg/);
  const manifest = JSON.parse(read('public/manifest.webmanifest'));
  assert.equal(manifest.background_color, '#f7f3ea');
  assert.equal(manifest.theme_color, '#f7f3ea');
});
