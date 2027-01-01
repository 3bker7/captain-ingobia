'use strict';

/*
 * Automated accessibility audit (2026-12-31). The real public/app.js is
 * rendered in the mini-DOM harness and crawled as a guest; CSS contracts
 * cover what a DOM without layout cannot measure (touch size, 320px /
 * 200% reflow, contrast, reduced motion). This is NOT TalkBack, NOT a
 * browser and NOT a phone: no layout/paint is measured here, and device
 * proof remains احمد's phone. See
 * docs/security-audit-2026-12-31/accessibility.md.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { launchApp } = require('./helpers/e2e-harness');
const { accessibleName } = require('./helpers/mini-dom');

const root = path.join(__dirname, '..');
const css = fs.readFileSync(path.join(root, 'public/styles.css'), 'utf8');
const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
const index = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');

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

test('a11y rendered guest crawl: every interactive element is named, focus lands on the heading', async () => {
  // Unreachable API on purpose: guest screens still render and the boot
  // failure toast must announce as an alert, not polite status.
  const ui = launchApp({ base: 'http://127.0.0.1:9', width: 320 });
  await ui.settle(600);
  const toast = ui.document.getElementById('toast');
  assert.ok(toast.textContent.trim(), 'boot failure toast shown');
  assert.equal(toast.getAttribute('role'), 'alert', 'error toast interrupts');
  assert.equal(toast.getAttribute('aria-live'), 'assertive');

  for (const view of ['home', 'create', 'auth', 'privacy', 'trust']) {
    const button = ui.document.querySelector(`[data-view="${view}"]`);
    if (button) {
      button.click();
      await ui.settle(250);
    }
    assert.deepEqual(ui.audit(`guest/${view}`), [], `guest/${view} unnamed/dead/duplicate`);
    const interactive = ui.document.querySelectorAll(
      'button,a[href],input,select,textarea,summary,[role="button"]',
    );
    assert.ok(interactive.length >= 8, `guest/${view} rendered interactive elements`);
    for (const el of interactive) {
      if (el.tagName === 'INPUT' && el.type === 'hidden') continue;
      assert.ok(accessibleName(el), `guest/${view}: unnamed <${el.tagName.toLowerCase()}>`);
      assert.ok(!(Number(el.tabIndex) > 0), `guest/${view}: positive tabindex breaks focus order`);
    }
    const heading = ui.document.querySelector('#main-content h1');
    assert.ok(heading, `guest/${view} has an h1`);
    assert.equal(ui.document.activeElement, heading,
      `guest/${view}: focus lands on the new heading, not <body>`);
    // Exactly one h1 per screen keeps the heading outline sane.
    assert.equal(ui.document.querySelectorAll('h1').length, 1, `guest/${view} one h1`);
  }

  // Browser back/forward (popstate) replaces the DOM too: focus must
  // land on the restored view's heading, not fall back to <body>.
  ui.context.location.pathname = '/privacy';
  ui.context.dispatchEvent({ type: 'popstate' });
  await ui.settle(150);
  const restored = ui.document.querySelector('#main-content h1');
  assert.match(restored.textContent, /سياسة الخصوصية/);
  assert.equal(ui.document.activeElement, restored, 'popstate focus lands on heading');
});

test('a11y focus order and announcements: no positive tabindex, live regions for status and error', () => {
  assert.doesNotMatch(app, /tabindex="[1-9]/, 'no positive tabindex in templates');
  assert.doesNotMatch(index, /tabindex="[1-9]/, 'no positive tabindex in shell');
  assert.match(index, /<a class="skip-link" href="#main-content">/);
  assert.match(index, /<div id="toast" role="status" aria-live="polite"><\/div>/);
  // Toast upgrades itself to alert/assertive only for errors.
  assert.match(app, /el\.setAttribute\?\.\('role', safeKind === 'error' \? 'alert' : 'status'\)/);
  assert.match(app, /el\.setAttribute\?\.\('aria-live', safeKind === 'error' \? 'assertive' : 'polite'\)/);
  // Field and form errors announce and are wired to their field.
  assert.match(app, /note\.setAttribute\('role', 'alert'\)/);
  assert.match(app, /field\.setAttribute\('aria-invalid', 'true'\)/);
  assert.match(app, /summary\.setAttribute\('role', 'alert'\)/);
  // Loading states are named, not silent spinners.
  assert.match(app, /skeleton-list" role="status" aria-label=/);
  assert.match(app, /aria-busy/);
  // Current page/step are programmatic, not colour alone.
  assert.match(app, /aria-current="page"/);
  assert.match(app, /aria-current="step"/);
});

test('a11y touch targets: nothing interactive below 24px, primary surfaces at least 44px', () => {
  // The checkbox itself was 22x22 (below the 24px WCAG minimum) even
  // though its label row is 44px; the governing layer now fixes it.
  assert.match(css, /\.check-row input\{width:24px;height:24px;min-height:24px\}/);
  assert.match(css, /\.check-row[^{]*\{[^}]*min-height:44px/);
  assert.match(css, /details>summary\{min-height:44px\}/);
  assert.match(css, /\.inline-link\{min-height:44px/);
  assert.match(css, /\.icon-btn\{[^}]*width:44px;height:44px/);
  assert.match(css, /\.capability-switch\{width:60px;height:48px\}/);
  assert.match(css, /\.search-clear\{[^}]*width:44px;height:44px/);
  // No interactive selector may declare a sub-24px box. Decorative
  // icons/dots inside a named, full-size control are not targets.
  const interactive = /(button|input|select|textarea|summary|\.btn|\.ghost|\.chip|\.switch|\.check-row|\.menu-row|\.shortcut|\.hero-action|\.icon-btn|\.text-btn|\.skip-link|\.search-clear|\.notice-line|\.place-result|\.support-thread-row|\.admin-action-card|\.admin-account-card|\.theme-choice-btn|\.location-strip|\.offers-banner)/;
  // styles.css is layered: a later rule for the same selector wins, so
  // only the final declared size per selector+property is the target.
  const finalSizes = new Map();
  for (const match of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = match[1].trim().split('\n').pop().trim();
    if (!interactive.test(selector) || selector.includes('.icon') || selector.includes(':after')) continue;
    for (const declaration of match[2].split(';')) {
      const size = declaration.match(/^\s*(min-height|height|min-width|width)\s*:\s*([\d.]+)px\s*$/);
      if (size) finalSizes.set(`${selector}|${size[1]}`, Number(size[2]));
    }
  }
  for (const [key, value] of finalSizes) {
    assert.ok(value >= 24, `${key} ends at ${value}px, below the 24px minimum`);
  }
});

test('a11y 320px and 200% zoom: reflow contracts, no clipping, zoom never blocked', () => {
  assert.match(index, /name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"/);
  assert.doesNotMatch(index, /maximum-scale|user-scalable\s*=\s*no/);
  assert.match(css, /html,body\{max-width:100%;overflow-x:clip\}/);
  // The only fixed width above 320px is the data table, which becomes
  // labelled cards at <=640px (the 200%-zoom layout) instead of scrolling.
  const wideFixed = [...css.matchAll(/(^|[;{])\s*(?:min-)?width:(\d+)px/g)]
    .map((match) => Number(match[2]))
    .filter((width) => width > 320);
  assert.deepEqual(wideFixed, [620], `fixed widths above 320px: ${wideFixed}`);
  assert.match(css, /@media\(max-width:640px\)\{[\s\S]*?\.table-scroll table\{min-width:0;display:block\}/);
  assert.match(css, /@media\(max-width:340px\)/);
  assert.match(css, /@media\(max-width:360px\)/);
  assert.match(css, /@media\(max-width:430px\)/);
  // Arabic text wraps; it is never clipped by nowrap/ellipsis. The only
  // nowrap left is the screen-reader-only helper and the keyboard hint.
  const nowrap = [...css.matchAll(/([^{}]+)\{[^}]*white-space:nowrap[^}]*\}/g)]
    .map((match) => match[1].trim().split('\n').pop().trim());
  assert.deepEqual(nowrap.sort(), ['.admin-command-head kbd', '.badge', '.role-switch-btn b', '.role-switch-btn small', '.sr-only'].sort());
  assert.doesNotMatch(css, /text-overflow:ellipsis/);
  // Type scales in rem with a .75rem floor so 200% text zoom has room.
  assert.doesNotMatch(css, /font-size:\d+px/);
  const sizes = [...css.matchAll(/font-size:([\d.]+)rem/g)].map((match) => Number(match[1]));
  assert.ok(Math.min(...sizes) >= 0.75, `smallest font ${Math.min(...sizes)}rem below .75rem`);
});

test('a11y contrast: text, placeholder, focus and meaningful icons in both themes', () => {
  const themes = themeVars();
  for (const [theme, vars] of Object.entries(themes)) {
    for (const surface of ['--bg', '--surface', '--surface-2']) {
      assert.ok(contrast(vars['--text'], vars[surface]) >= 4.5, `${theme} text on ${surface}`);
      assert.ok(contrast(vars['--muted'], vars[surface]) >= 4.5,
        `${theme} muted/placeholder on ${surface} = ${contrast(vars['--muted'], vars[surface]).toFixed(2)}`);
      // Focus outline and meaningful (non-decorative) icons: 3:1.
      assert.ok(contrast(vars['--focus'], vars[surface]) >= 3, `${theme} focus on ${surface}`);
      assert.ok(contrast(vars['--primary'], vars[surface]) >= 3, `${theme} primary icon on ${surface}`);
      assert.ok(contrast(vars['--accent'], vars[surface]) >= 3, `${theme} accent icon on ${surface}`);
      assert.ok(contrast(vars['--input-line'], vars[surface]) >= 3, `${theme} input border on ${surface}`);
    }
    assert.ok(contrast(vars['--danger'], vars['--danger-soft']) >= 4.5, `${theme} danger text`);
    assert.ok(contrast(vars['--accent-text'], vars['--accent-soft']) >= 4.5, `${theme} gold-accent text`);
    assert.ok(contrast(vars['--on-primary'], vars['--primary']) >= 4.5, `${theme} primary button`);
  }
  // Field focus keeps a real outline; the soft ring alone is too pale.
  assert.match(css, /input:focus-visible,select:focus-visible,textarea:focus-visible\{outline:3px solid var\(--focus\);outline-offset:2px\}/);
  assert.match(css, /::placeholder\{color:var\(--muted\);opacity:1\}/);
});

test('a11y reduced motion: system setting stops animation, transition and smooth scroll', () => {
  assert.match(css, /@media\(prefers-reduced-motion:reduce\)\{\s*html\{scroll-behavior:auto\}/);
  assert.match(css, /\*,\*:before,\*:after\{transition:none!important;animation:none!important\}/);
  assert.match(css, /@media\(prefers-reduced-motion:reduce\)\{\*,\*::before,\*::after\{animation-duration:\.01ms!important;animation-iteration-count:1!important;transition-duration:\.01ms!important;scroll-behavior:auto!important\}\}/);
  // The only repeating motion left in normal mode is the refresh
  // spinner during a real load; decorative pulse/shimmer are off.
  assert.match(css, /\.live-dot,\.dot,\.skeleton-line\{animation:none\}/);
  assert.match(css, /\.refresh-btn\.is-refreshing \.icon\{animation:ux-spin var\(--motion-spin\) linear infinite\}/);
  assert.match(css, /@media\(prefers-reduced-motion:reduce\)\{[\s\S]*?\.refresh-btn\.is-refreshing \.icon\{animation:none!important\}/);
});
