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
const sw = fs.readFileSync(path.join(root, 'public/sw.js'), 'utf8');
const headers = fs.readFileSync(path.join(root, 'public/_headers'), 'utf8');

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
    assert.ok(contrast(theme['--primary-ink'], theme['--surface']) >= 4.5, 'primary ink');
    assert.ok(contrast(theme['--danger'], theme['--surface']) >= 4.5, 'danger text');
    assert.ok(contrast(theme['--on-danger'], theme['--danger']) >= 4.5, 'danger fill');
  }
});

test('v2 layout guards: touch targets, no horizontal overflow, reduced motion', () => {
  assert.match(css, /overflow-x:clip/);
  assert.match(css, /min-height:48px/);
  assert.match(css, /prefers-reduced-motion:reduce/);
  assert.match(css, /scale\(\.98\)/);
  assert.ok(!/100vw/.test(css));
});

test('v2 home owner defect 2027-01-02: lively, compact, one goal first', () => {
  // احمد: «كمان معلومه شاشة الجديدة فيها حاجات محسنه بس ممله جدا جدا ومعقده»
  assert.ok(!html.includes('home.previewNote'));
  assert.ok(!Object.values(copy).some((v) => v.includes('دي الواجهة الجديدة للتجربة')));
  assert.equal((html.match(/data-copy="home\.title"/g) || []).length, 1);
  assert.ok(!html.includes('data-copy="brand.tagline"'));

  // Fixed professional order: question, services, first-three, folded help.
  const order = ['data-copy="home.title"', 'id="services"',
    'class="first-three"', 'data-copy="market.howTitle"',
    'data-copy="market.fareTitle"', 'id="installBtn"'];
  for (let i = 1; i < order.length; i++) {
    assert.ok(html.indexOf(order[i - 1]) < html.indexOf(order[i]), order[i]);
  }
  assert.equal((html.match(/<details class="home-details">/g) || []).length, 3);
  assert.ok(!/<section class="market-card" aria-labelledby="(howTitle|fareTitle|trustTitle)"/.test(html));

  // Services differ by icon and words only — one neutral surface for
  // all three (owner defect 2027-01-02 12:31, see the colour test below).
  for (const tone of ['ride', 'buy', 'deliver']) {
    assert.ok(!css.includes(`--${tone}-bg`), tone);
    assert.ok(!css.includes(`.service-${tone}`), tone);
  }
  assert.ok(!/tone:/.test(app.split('SERVICES = [')[1].split('];')[0]));
  assert.match(app, /class="service-go" aria-hidden="true"/);
  assert.match(app, /openOrder\(SERVICES\[i\]\.type\)/);

  // Compact first viewport budget: 64px services (still >=44px touch),
  // 8px gaps, compact hero; no return to the old 72px empty cards.
  assert.match(css, /\.services\{display:grid;gap:8px;margin:12px 0 10px\}/);
  assert.match(css, /\.service\{[^}]*min-height:64px/);
  assert.ok(!/\.service\{[^}]*min-height:72px/.test(css));
  assert.match(css, /\.skeleton div\{[^}]*height:64px/);
  assert.match(css, /@media \(max-width:390px\)/);
  assert.match(css, /@media \(max-width:360px\)/);
  const firstViewportBudget = 10 + 48 + 92 + 12 + (3 * 64) + (2 * 8) + 10 + 48;
  assert.ok(firstViewportBudget <= 440, String(firstViewportBudget));

  // Motion is one quiet entrance, transform/opacity only, reduced-motion
  // safe; no staggered per-card delay (owner defect 2027-01-02 12:31).
  assert.ok(!/animation-delay/.test(css));
  assert.match(css, /@keyframes rise\{from\{opacity:0;transform:translateY\(8px\)\}/);
  assert.match(css, /prefers-reduced-motion:reduce/);
  assert.match(copy['state.loading'], /جاري التحميل، يرجى الانتظار/);
  assert.equal(copy['market.fareFee'], 'أول 3 طلبات مكتملة بلا رسوم تطبيق');
});

test('v2 owner defect 2027-01-02 12:14: giant star / mixed cache generations', () => {
  // احمد: «ده طبيعي ؟؟» — a full-screen star plus the old fee-tier text,
  // one minute after the home slice published. Root cause was fresh
  // network-first HTML paired with stale-while-revalidate v2 CSS/copy,
  // and an SVG icon with no intrinsic size.
  assert.match(app, /<svg class="ingobia-icon" width="24" height="24" viewBox="0 0 24 24"/);
  assert.match(css, /svg\.ingobia-icon,\[data-icon\] svg\{\s*\n\s*width:24px;height:24px;max-width:24px;max-height:24px;flex:0 0 auto;\s*\n\}/);
  // Smaller intentional icons still win over the global cap.
  assert.match(css, /\.service-go svg\{width:20px;height:20px\}/);
  assert.match(css, /\.stage-dot svg\{width:18px;height:18px\}/);
  // Critical guard travels with the fresh HTML itself, before the
  // external stylesheet, so a stale cached CSS cannot enlarge an icon.
  assert.ok(html.indexOf('[data-icon] svg,.icon-btn svg{width:24px;height:24px;max-width:24px;max-height:24px}')
    < html.indexOf('<link rel="stylesheet" href="/v2/styles.css">'));
  assert.match(html, /\.first-three-icon\{flex:0 0 auto;width:28px;height:28px/);

  // Home copy carries no fee tiers (basis remains احمد's open decision).
  assert.equal(copy['market.fareFee'], 'أول 3 طلبات مكتملة بلا رسوم تطبيق');
  assert.ok(!/200|300|2\.5%/.test(copy['market.fareFee']));

  // Unhashed v2 shell files must be network-first in the worker and
  // no-cache over HTTP; cache is the offline fallback only.
  for (const p of ['/v2/app.js', '/v2/copy.js', '/v2/legal-path.js', '/v2/styles.css']) {
    assert.ok(sw.includes(`'${p}'`), p);
  }
  assert.match(sw, /const NETWORK_FIRST_PATHS = new Set\(\[[\s\S]*?'\/v2\/app\.js', '\/v2\/copy\.js', '\/v2\/legal-path\.js', '\/v2\/styles\.css'\]\);/);
  assert.match(headers, /\/v2\/\*\.js\n  Cache-Control: no-cache/);
  assert.match(headers, /\/v2\/\*\.css\n  Cache-Control: no-cache/);
  assert.ok(!/\/v2\/\*\.(?:js|css)\n  Cache-Control:[^\n]*stale-while-revalidate/.test(headers));

  // New worker activates immediately; registration bypasses HTTP cache
  // for the worker script and reloads a fresh mixed page exactly once.
  assert.match(sw, /\.then\(\(\) => self\.skipWaiting\(\)\)/);
  assert.match(app, /register\('\/sw\.js', \{ updateViaCache: 'none' \}\)/);
  assert.match(app, /registration\.update\(\)/);
  assert.match(app, /ingobia-sw-coherent-reload/);
  assert.match(sw, /const CACHE = 'ingobia-v18-[a-f0-9]{8}';/);
});

test('v2 owner defect 2027-01-02 12:31: too many colours, one restrained system', () => {
  // احمد: «ايه الالوان كتيره الي تعمي العين دي ومش مناسبه نهائي عاوزك
  // تقتبس تصميم اندرايف و طلبات و كريم و اوبر لانك سئ جدا» then ordered
  // a team review (Instinct/ChatGPT/Gemini) of colours, copy, shapes and
  // motion before any edit. Consensus implemented: neutral background and
  // surfaces, one brand colour, services differ by icon/words only.
  for (const banned of ['--ride-bg', '--buy-bg', '--deliver-bg', '--gold',
    '#7fd1ae', '#f2c14e', '#ffd166', '.home-route', 'animation-delay']) {
    assert.ok(!css.includes(banned), banned);
  }
  assert.ok(!html.includes('home-route'));
  assert.ok(!html.includes('data-copy="home.newLook"'));
  assert.ok(!('home.newLook' in copy));
  assert.ok(!('market.heroSub' in copy));

  // One token system in both themes; primary is the only brand hue and
  // danger is the only semantic hue, each with a readable on-colour.
  const light = vars(css.match(/:root\{([\s\S]*?)\}/)[1]);
  const dark = vars(css.match(/data-theme="dark"\]\{([\s\S]*?)\}/)[1]);
  for (const theme of [light, dark]) {
    for (const token of ['--bg', '--surface', '--surface-2', '--text',
      '--muted', '--border', '--primary', '--primary-ink', '--on-primary',
      '--danger', '--on-danger']) assert.ok(theme[token], token);
  }
  // Dark primary is a deep green fill, never the old wide mint block.
  assert.notEqual(dark['--primary'], '#7fd1ae');

  // Unified neutral service cards: same surface/border/radius, icon in a
  // quiet tinted square, muted go affordance, >=44px touch at 64px.
  assert.match(css, /\.service\{[^}]*min-height:64px[^}]*background:var\(--surface\);border:1px solid var\(--border\);border-radius:16px/);
  assert.match(css, /\.service-icon\{[^}]*background:var\(--surface-2\);color:var\(--primary-ink\)/);
  assert.match(css, /\.service-go\{[^}]*background:var\(--surface-2\);color:var\(--muted\)/);
  assert.match(app, /'<button class="service" type="button">/);

  // First-three is a quiet neutral strip, install a secondary row that
  // never competes with ordering; neither pulses nor glows.
  assert.match(css, /\.first-three\{[^}]*background:var\(--surface\);border:1px solid var\(--border\)/);
  assert.match(html, /<button class="action secondary" id="installBtn"/);
  assert.ok(!html.includes('class="action primary" id="installBtn"'));
  assert.match(css, /\.action\.secondary\{min-height:52px/);
  assert.ok(!/pulse|glow|shimmer/.test(css.split('.first-three{')[1].split('}')[0]));

  // Money and chips are neutral text; errors/destructive states use the
  // semantic danger colour with words, internal notes a muted dashed edge.
  assert.match(css, /\.fare-big\{color:var\(--text\)/);
  assert.match(css, /\.field-error\{color:var\(--danger\)/);
  assert.match(css, /\.danger-fill\{background:var\(--danger\);color:var\(--on-danger\)\}/);
  assert.match(css, /border:2px dashed var\(--muted\)/);

  // Short direct copy; fare/accept/negotiate/customer-decides rule stays
  // in the folded how-it-works and fare sections, not repeated in hero.
  assert.equal(copy['home.title'], 'عايز إيه النهاردة؟');
  assert.equal(copy['home.subtitle'], 'اختار الخدمة اللي محتاجها.');
  assert.equal(copy['service.ride.sub'], 'اطلب مشوارك.');
  assert.equal(copy['service.buy.sub'], 'قولنا عايز إيه.');
  assert.equal(copy['service.deliver.sub'], 'من مكان لمكان.');
  assert.match(copy['market.how3'], /الكابتن يقبل أو يفاوض، وانت اللي تقرر/);
  assert.equal(copy['market.fareFee'], 'أول 3 طلبات مكتملة بلا رسوم تطبيق');
  assert.equal(copy['action.install'], 'ثبّت التطبيق');

  // Fixed order kept: active order and update first, then question,
  // services, first-three, folded help, secondary actions, legal links.
  const order = ['id="activeOrderRegion"', 'id="apkUpdateRegion"',
    'data-copy="home.title"', 'id="services"', 'class="first-three"',
    'data-copy="market.howTitle"', 'data-copy="market.fareTitle"',
    'id="captainBtn"', 'id="rankingsBtn"', 'id="installBtn"',
    'data-copy="market.trustTitle"', 'class="legal-home-links"'];
  for (let i = 1; i < order.length; i++) {
    assert.ok(html.indexOf(order[i - 1]) < html.indexOf(order[i]), order[i]);
  }
  assert.match(css, /overflow-x:clip/);
  assert.match(css, /@media \(max-width:360px\)/);
  assert.match(css, /prefers-reduced-motion:reduce/);
  assert.match(html, /dir="rtl"/);
});
