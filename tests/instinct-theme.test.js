'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { launchApp } = require('./helpers/e2e-harness');
const root = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
const app = read('public/app.js');
const css = read('public/styles.css');
const index = read('public/index.html');

function prepaint(stored, systemDark, throws = false) {
  const script = index.match(/<script>(\(function\(\)\{var p='system';[\s\S]*?)<\/script>/)[1];
  const themeMetas = [{}, {}];
  const metas = {
    'meta[name="color-scheme"]': {},
    'meta[name="apple-mobile-web-app-status-bar-style"]': {},
  };
  const document = {
    documentElement: { dataset: {}, style: {} },
    querySelector: (q) => metas[q],
    querySelectorAll: (q) => (q === 'meta[name="theme-color"]' ? themeMetas : []),
  };
  const window = { matchMedia: () => ({ matches: systemDark }) };
  const localStorage = { getItem: () => { if (throws) throw new Error('blocked'); return stored; } };
  vm.runInNewContext(script, { document, window, localStorage });
  return {
    ...document.documentElement.dataset,
    metas: themeMetas.map((meta) => meta.content),
    appleBar: metas['meta[name="apple-mobile-web-app-status-bar-style"]'].content,
  };
}

function luminance(hex) {
  const h = hex.replace('#', '');
  const rgb = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test('theme: light/dark/system preference, persisted, system follows device live', () => {
  assert.match(app, /THEME_PREFERENCES = \['light', 'dark', 'system'\]/);
  assert.match(app, /light: 'فاتح', dark: 'غامق', system: 'حسب التليفون'/);
  assert.match(app, /const saved = safeStorageSet\('ingobia_theme', next\)/);
  assert.match(app, /if \(themePreference\(\) === 'system'\) \{ applyTheme\('system'\); render\(false\); \}/);
  assert.match(app, /systemThemeQuery\?\.addListener\?\.\(onSystemThemeChange\)/);
  assert.match(app, /data-action="set-theme" data-theme-pref=/);
  assert.match(app, /aria-label="الشكل: \$\{THEME_LABELS\[value\]\}"/);
  assert.match(app, /hasAccountSection\('theme'\) \? themeChoiceCard\(\) : ''/);
  // No toast/message on switch: the handler only applies and rerenders.
  assert.match(app, /action === 'set-theme'\) \{ applyTheme\(button\.dataset\.themePref, true\); render\(false\); return; \}/);
  // A choice in another tab applies here; a blocked store keeps the
  // choice for this visit and says so instead of promising a save.
  assert.match(app, /window\.addEventListener\('storage', \(event\) => \{/);
  assert.match(app, /themePreferenceOverride = saved \? null : next/);
  assert.match(app, /مش قادرين نحفظ اختيارك على الجهاز ده/);
});

test('theme: pre-paint resolves stored/system before CSS, dark canvas prevents white flash', () => {
  assert.ok(index.indexOf('html[data-theme="dark"]{background:#121a18') < index.indexOf('/assets/styles.'));
  assert.ok(index.indexOf("localStorage.getItem('ingobia_theme')") < index.indexOf('/assets/styles.'));
  assert.match(index, /<meta name="color-scheme" content="light dark">/);
  assert.match(index, /<meta name="theme-color" media="\(prefers-color-scheme: light\)" content="#f7f3ea">/);
  assert.match(index, /<meta name="theme-color" media="\(prefers-color-scheme: dark\)" content="#121a18">/);
  assert.match(css, /:root\[data-theme="light"\]\{color-scheme:only light\}/);
  assert.match(css, /:root\[data-theme="dark"\]\{color-scheme:only dark;/);
  assert.deepEqual(prepaint('dark', false),
    { theme: 'dark', themePreference: 'dark', metas: ['#121a18', '#121a18'], appleBar: 'black' });
  assert.deepEqual(prepaint('light', true),
    { theme: 'light', themePreference: 'light', metas: ['#f7f3ea', '#f7f3ea'], appleBar: 'default' });
  assert.deepEqual(prepaint('system', true),
    { theme: 'dark', themePreference: 'system', metas: ['#121a18', '#121a18'], appleBar: 'black' });
  assert.deepEqual(prepaint(null, false),
    { theme: 'light', themePreference: 'system', metas: ['#f7f3ea', '#f7f3ea'], appleBar: 'default' });
  assert.deepEqual(prepaint('bogus', true),
    { theme: 'dark', themePreference: 'system', metas: ['#121a18', '#121a18'], appleBar: 'black' });
  // Blocked storage must not force light over a dark system.
  assert.equal(prepaint(null, true, true).theme, 'dark');
  assert.equal(prepaint(null, false, true).theme, 'light');
});

test('theme: meaning never rides on colour alone', () => {
  // Selected theme: check icon + aria-pressed + word, not just highlight.
  assert.match(app, /selected \? icon\('check'\) : ''/);
  assert.match(app, /aria-pressed="\$\{selected\}"/);
  // Toasts carry an icon plus the words themselves.
  assert.match(app, /icon\(safeKind === 'success' \? 'check' : safeKind === 'error' \? 'alert' : 'bell'\)/);
  assert.match(css, /\.theme-choice-btn\{min-height:52px/);
  assert.match(css, /@media\(max-width:340px\)\{\.theme-choice-row\{grid-template-columns:minmax\(0,1fr\)\}\}/);
});

test('theme: no inversion, forced colours win, non-text parts keep 3:1', () => {
  assert.doesNotMatch(css, /invert\(/);
  assert.match(css, /@media\(forced-colors:active\)\{\s*\.btn,\.hero-action,\.hero-action\.primary,\.shortcut,\.active-card,\.earnings-card\{forced-color-adjust:auto\}/);
  assert.match(css, /\.capability-switch>span:before\{background:var\(--on-primary\)\}/);
  // Switch knob against off/on tracks, both themes.
  assert.ok(contrast('#ffffff', '#8a7a5c') >= 3);
  assert.ok(contrast('#ffffff', '#087f6f') >= 3);
  assert.ok(contrast('#06231d', '#7d9187') >= 3);
  assert.ok(contrast('#06231d', '#63d6be') >= 3);
  // Inactive progress/stepper markers use the input boundary colour.
  assert.match(css, /\.stepper li:before\{background:var\(--input-line\)\}/);
  assert.match(css, /\.onboarding-dots i\{background:var\(--input-line\)\}/);
  assert.ok(contrast('#8a7a5c', '#fffcf6') >= 3);
  assert.ok(contrast('#7d9187', '#18221f') >= 3);
  // Disabled/busy labels stay readable.
  assert.match(css, /\.gender-choice button:disabled,\.google-btn:disabled\{opacity:\.72\}/);
});

test('theme: dark wordmark variant, status bars follow the resolved choice', () => {
  const lightLogo = read('public/logo-lockup.svg');
  const darkLogo = read('public/logo-lockup-dark.svg');
  assert.match(lightLogo, /fill="#0F766E">انجوبيا/);
  assert.match(darkLogo, /fill="#63D6BE">انجوبيا/);
  // The light wordmark on the dark topbar was 2.98:1; the dark variant
  // is a real second asset, never an inverted image.
  assert.ok(contrast('#0f766e', '#18221f') < 3);
  assert.ok(contrast('#63d6be', '#18221f') >= 4.5);
  assert.match(app, /currentTheme\(\) === 'dark' \? '\/logo-lockup-dark\.svg' : '\/logo-lockup\.svg'/);
  assert.match(read('public/sw.js'), /'\/logo-lockup-dark\.svg'/);
  // Web/iOS bars.
  assert.match(app, /querySelectorAll\('meta\[name="theme-color"\]'\)/);
  assert.match(app, /appleBar\.content = resolved === 'dark' \? 'black' : 'default'/);
  // Android bars: system resources plus the manual-override plugin.
  assert.match(read('android/app/src/main/res/values/styles.xml'), /android:statusBarColor">#F7F3EA/);
  assert.match(read('android/app/src/main/res/values-night/styles.xml'), /android:statusBarColor">#121A18/);
  assert.match(read('android/app/src/main/res/values-v27/styles.xml'), /windowLightNavigationBar">true/);
  assert.match(read('android/app/src/main/res/values-night-v27/styles.xml'), /windowLightNavigationBar">false/);
  // Capacitor's built-in SystemBars plugin carries the manual choice
  // to both Android bars; no custom native code to drift.
  assert.match(app, /registerPlugin\?\.\('SystemBars'\)/);
  assert.match(app, /setStyle\?\.\(\{ style: resolved === 'dark' \? 'DARK' : 'LIGHT' \}\)/);
  assert.equal(fs.existsSync(path.join(root,
    'android/app/src/main/java/com/captainingobia/app/NativeThemePlugin.java')), false);
  assert.equal(JSON.parse(read('capacitor.config.json')).backgroundColor, '#f7f3ea');
});

test('theme: blocked storage still flips, dark logo/meta follow, other tab syncs', async () => {
  class ThemeBlockedMap extends Map {
    set(key, value) {
      if (key === 'ingobia_theme') throw new Error('storage blocked');
      return super.set(key, value);
    }
  }
  const storage = new ThemeBlockedMap();
  const ui = launchApp({ base: 'http://127.0.0.1:9', width: 320, storage });
  await ui.settle(400);
  await ui.click('[data-action="toggle-theme"]', 'theme toggle with blocked storage');
  await ui.settle(100);
  assert.equal(ui.document.documentElement.dataset.theme, 'dark');
  assert.equal(ui.document.documentElement.dataset.themePreference, 'dark');
  assert.equal(storage.has('ingobia_theme'), false, 'nothing was falsely saved');
  assert.equal(ui.document.querySelector('.brand-lockup').getAttribute('src'), '/logo-lockup-dark.svg');
  assert.equal(ui.document.querySelector('meta[name="theme-color"]').content, '#121a18');
  // Another tab saves light; this tab follows without a reload.
  Map.prototype.set.call(storage, 'ingobia_theme', 'light');
  ui.context.dispatchEvent({ type: 'storage', key: 'ingobia_theme' });
  await ui.settle(100);
  assert.equal(ui.document.documentElement.dataset.theme, 'light');
  assert.equal(ui.document.querySelector('.brand-lockup').getAttribute('src'), '/logo-lockup.svg');
});
