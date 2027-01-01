'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/styles.css'), 'utf8');

test('maximum UX: unified SVG icons and role-aware navigation', () => {
  for (const name of ['refresh', 'check', 'alert', 'sliders', 'headset', 'chart', 'settings']) {
    assert.match(app, new RegExp(`\\n  ${name}: '<(?:path|circle)`), `missing ${name} icon`);
  }
  assert.match(app, /check: '<path d="m5 12 4 4L19 6"\/>'/);
  assert.match(app, /i < index \? icon\('check'\) : ''/);
  assert.match(app, /loaded \? icon\('check'\) : ''/);
  assert.doesNotMatch(app, /✓/);
  assert.match(css, /\.stepper li\.done span \.icon\{width:11px;height:11px/);
  assert.match(app, /role === 'support' \? 'headset'/);
  assert.match(app, /role === 'developer' \? 'settings'/);
  assert.doesNotMatch(app, /data-view="support">\$\{icon\('bell'\)\}/);
});

test('maximum UX: previous orders tab has counts, refresh and useful empty state', () => {
  assert.match(app, /\['done', 'السابقة', previousMine\.length\]/);
  assert.match(app, /role="tablist" aria-label="\$\{seesAllOrders \? 'كل الطلبات' : 'طلباتي'\}"/);
  assert.match(app, /aria-selected="\$\{state\.ordersFilter === value\}"/);
  assert.match(app, /data-action="orders-refresh"/);
  assert.match(app, /آخر تحديث/);
  assert.match(app, /لسه مفيش طلبات سابقة/);
  assert.match(app, /state\.ordersRefreshing = true/);
  assert.match(app, /toast\('اتحدثت الطلبات', 'success'\)/);
});

test('maximum UX: captain filters, sorting, order age and waiting distinction', () => {
  for (const copy of ['نوع الطلب', 'الأحدث', 'أعلى أجرة', 'عمر الطلب', 'لسه مفيش عروض على طلبك', 'القرار عندك']) {
    assert.ok(app.includes(copy), `missing ${copy}`);
  }
  assert.match(app, /data-captain-order-type/);
  assert.match(app, /data-captain-order-sort/);
  assert.match(app, /orderAgeMinutes/);
  assert.match(app, /is-action-needed/);
  assert.match(app, /waiting-line \$\{offers\.length \? 'has-offers' : 'no-offers'\}/);
  assert.match(css, /\.order-age\.fresh/);
  assert.match(css, /\.order-age\.stale/);
});

test('maximum UX: reorder is explicit and review-first for completed or cancelled orders', () => {
  assert.match(app, /\['completed', 'cancelled'\]\.includes\(order\.status\) && isCustomer/);
  assert.match(app, /اطلب تاني<\/button>/);
  assert.match(app, /هنفتح مراجعة الموقع والسعر الأول/);
  assert.match(app, /راجع الموقع الأول، وبعدين اكتب السعر من جديد/);
  assert.doesNotMatch(app, /اطلب تاني بنفس التفاصيل/);
});

test('maximum UX: 320px stages, touch targets and reduced motion', () => {
  assert.match(app, /aria-current="step"/);
  assert.match(css, /\.stepper\{grid-template-columns:repeat\(5,minmax\(0,1fr\)\)/);
  assert.match(css, /@media\(max-width:360px\)\{[\s\S]*\.stepper small\{font-size:\.75rem/);
  assert.match(css, /\.ux-chip\{[^}]*min-height:48px/);
  assert.match(css, /\.support-chip\{[^}]*min-width:44px;min-height:44px/);
  assert.match(css, /\.capability-tech summary\{min-width:44px;min-height:44px/);
  for (const selector of ['support-chip', 'capability-tech summary']) {
    const heights = [...css.matchAll(new RegExp(`\\.${selector.replace(' ', ' ')}[^}]*?min-height:(\\d+)px`, 'g'))]
      .map((match) => Number(match[1]));
    assert.ok(heights.length > 0, `missing ${selector} touch target`);
    assert.ok(heights.every((height) => height >= 44), `${selector} touch target below 44px: ${heights}`);
  }
  assert.match(css, /@media\(prefers-reduced-motion:reduce\)\{[\s\S]*\.refresh-btn\.is-refreshing \.icon\{animation:none\}/);
  assert.match(css, /#toast\.toast-success/);
  assert.match(css, /#toast\.toast-error/);
});

test('design-system motion contract: no render entrance replay or moving decoration', () => {
  assert.match(css, /--motion-fast:100ms;--motion-base:160ms;--motion-enter:240ms/);
  assert.match(css, /\.wrap>section,\.wrap>form,\.auth-wrap\{animation:none\}/);
  assert.match(css, /\.live-dot,\.dot,\.skeleton-line\{animation:none\}/);
  assert.match(css, /\.capability-tech summary\{min-height:44px\}/);
  assert.doesNotMatch(css, /particle|confetti/i);
});

test('customer slice: named visible steps, screen-reader current step, separated money', () => {
  assert.match(app, /class="step-progress" aria-label="خطوة \$\{step\} من 3: \$\{titles\[step - 1\]\}"/);
  assert.match(app, /aria-current="step"/);
  assert.match(app, /<small>\$\{n\}\. \$\{title\}<\/small>/);
  assert.match(css, /\.create-wrap \.step-progress li\.current \.step-bar/);
  assert.match(css, /@media\(max-width:430px\)\{[\s\S]*\.order-card \.money-split\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)\}/);
  assert.match(css, /@media\(max-width:340px\)\{[\s\S]*\.create-wrap \.step-progress small\{font-size:\.76rem\}/);
  assert.match(app, /حد المشتريات \+ أجرة الكابتن/);
});

test('captain slice: ride preview uses pickup address and fare/net/route cards', () => {
  assert.match(app, /class="captain-home"/);
  assert.match(app, /const fromValue = order\.type === 'ride' \? order\.pickupAddress : order\.placeName/);
  const preview = app.slice(app.indexOf('function openOrderPreview(order)'), app.indexOf('function adminHome()'));
  assert.match(preview, /order\.type === 'ride' \? 'الركوب من'/);
  assert.match(preview, /<b>\$\{esc\(fromValue\)\}<\/b>/);
  assert.doesNotMatch(preview, /order\.type === 'ride' \? order\.placeName/);
  assert.match(app, /الركوب من/);
  assert.match(app, /preview-route/);
  assert.match(app, /<small>الأجرة<\/small>/);
  assert.match(app, /صافيك المتوقع' : 'صافيك'/);
  assert.match(app, /رسوم متوقعة بعد الإعفاء' : 'رسوم المنصة'/);
  assert.match(css, /@media\(max-width:560px\)\{[\s\S]*\.captain-home \.stat-grid/);
  assert.match(css, /@media\(max-width:340px\)\{[\s\S]*\.preview-money\{grid-template-columns:minmax\(0,1fr\)\}/);
});

test('support slice: isolated customer/captain scope, one box first, states and keyboard widths', () => {
  const view = app.slice(app.indexOf('function supportView()'), app.indexOf('/* ----- Privileged power area ----- */'));
  assert.match(view, /class="support-home"/);
  assert.ok(view.indexOf('support-home') < view.indexOf('supportNewThreadHtml()'));
  assert.ok(view.indexOf('supportNewThreadHtml()') < view.indexOf('supportInboxHtml()', view.indexOf('support-home')));
  const inbox = app.slice(app.indexOf('function supportInboxHtml'), app.indexOf('function supportNewThreadHtml'));
  assert.match(inbox, /const filters = staff \?/);
  assert.match(inbox, /aria-busy="\$\{state\.supportLoading\}"/);
  assert.match(inbox, /support-state-error" role="alert"/);
  assert.match(inbox, /skeletonCards\(3, 'بنحمّل المحادثات'\)/);
  assert.match(app, /empty-card support-empty" role="status"/);
  assert.match(app, /support-thread-view \$\{staff \? 'staff' : 'customer'\}/);
  assert.match(app, /id="support-new-body"[^>]*enterkeyhint="send"[^>]*aria-describedby="support-draft-note"/);
  assert.match(app, /id="support-message-body"[^>]*enterkeyhint="send"/);
  assert.match(css, /\.support-home,\.support-thread-view\.customer\{display:grid;gap:14px;min-width:0\}/);
  assert.match(css, /\.support-home textarea,\.support-thread-view\.customer textarea\{font-size:1rem/);
  assert.match(css, /@media\(max-width:560px\)\{[\s\S]*\.support-home \.two-cols\{grid-template-columns:minmax\(0,1fr\)\}/);
  assert.match(css, /@media\(max-width:340px\)\{[\s\S]*\.support-home \.support-thread-row\{flex-direction:column/);
  assert.match(css, /\.support-home \.support-more summary\{min-height:48px/);
});

test('admin/developer command palette: normalized Arabic, existing routes, staggered motion', () => {
  const normalizeSource = app.slice(app.indexOf('function normalizeArabicSearch'),
    app.indexOf('/* ----- Support chat'));
  const normalize = new Function(`${normalizeSource}; return normalizeAdminSearch;`)();
  assert.equal(normalize('  إلْغَــاءُ   الإعْفَاءِ ٥٠٪ '), 'الغاء الاعفاء 50');
  assert.equal(normalize('مؤسسةٌ علىٰ مسؤولية'), 'موسسه علي مسووليه');
  assert.equal(normalize('كُوبُونات، صلاحيّة!'), 'كوبونات صلاحيه');

  const palette = app.slice(app.indexOf('function canUseAdminCommandPalette'),
    app.indexOf('async function openAdminSection'));
  assert.match(palette, /\['admin', 'developer'\]\.includes\(state\.user\?\.role\)/);
  assert.match(palette, /if \(!canUseAdminCommandPalette\(\)\) return \[\]/);
  assert.match(palette, /if \(!canUseAdminCommandPalette\(\)\) return ''/);
  assert.match(palette, /canPowerSection\(action\.section\)/);
  assert.match(palette, /adminActionSearchScore/);
  assert.match(palette, /--command-index:\$\{index\}/);
  assert.match(palette, /aria-label="لوحة أوامر الإدارة والمطور"/);
  assert.doesNotMatch(palette, /\bapi\(|grantCapability|saveCapability/i);
  assert.match(app, /\(event\.ctrlKey \|\| event\.metaKey\) && event\.key\.toLowerCase\(\) === 'k'/);
  assert.match(app, /event\.key === 'Enter' && cards\[0\]/);
  assert.match(app, /event\.key === 'ArrowDown'/);
  assert.match(css, /\.admin-command-palette \.admin-action-card\{[^}]*animation:admin-command-in var\(--motion-base\) ease 1 both;animation-delay:calc\(min\(var\(--command-index,0\),4\)\*20ms\)/);
  assert.match(css, /@media\(prefers-reduced-motion:reduce\)\{\s*\.admin-command-palette \.admin-action-card,\.admin-command-empty\{animation:none\}/);
});

test('admin/developer workspace: isolated scope, icon tabs/search/quick links, capability-filtered routes', () => {
  for (const [key, label, sectionIcon] of [
    ['overview', 'النهارده', 'chart'], ['users', 'المستخدمون', 'user'],
    ['orders', 'مشكلة في طلب', 'orders'], ['capabilities', 'مين يقدر يعمل إيه', 'sliders'],
    ['accounting', 'المحاسبة', 'wallet'], ['support', 'محادثات العملاء', 'headset'],
    ['exemptions', 'رسوم الكابتن', 'receipt'],
  ]) assert.ok(app.includes(`['${key}', '${label}', '${sectionIcon}']`), `missing ${key} tab icon`);

  const admin = app.slice(app.indexOf('function adminView()'), app.indexOf('function legacyAdminView()'));
  assert.match(admin, /class="power-workspace" data-power-section="\$\{section\}"/);
  assert.match(admin, /allowed\.map\(\(\[key, label, sectionIcon\]\)/);
  assert.match(admin, /\$\{icon\(sectionIcon\)\}<span>\$\{label\}<\/span>/);
  assert.match(admin, /aria-current="page"/);
  assert.doesNotMatch(admin, /\bapi\(/);

  const overview = app.slice(app.indexOf('function powerOverviewHtml()'), app.indexOf('function powerUserStatusLabel'));
  assert.match(overview, /POWER_SECTIONS\.filter\(\(\[key\]\) => key !== 'overview' && canPowerSection\(key\)\)/);
  assert.match(overview, /class="btn light power-quick-link"[^>]*>\$\{icon\(sectionIcon\)\}<span>\$\{label\}<\/span>/);
  assert.match(app, /icon\('search', 'admin-search-icon'\)\}<input id="admin-action-search"/);
  assert.match(app, /return actions\.filter\(\(action\) => action\.view \|\| canPowerSection\(action\.section\)\)/);

  assert.match(css, /\.power-workspace\{display:grid;gap:14px;min-width:0\}/);
  assert.match(css, /\.power-workspace \.power-tabs button\{[^}]*min-height:48px/);
  assert.match(css, /\.power-workspace \.power-quick-link\{[^}]*min-height:48px/);
  assert.match(css, /:root\[data-theme="dark"\] \.power-workspace \.power-tabs button:not\(\.active\)/);
  assert.match(css, /@media\(max-width:360px\)\{[\s\S]*\.power-workspace \.power-quick-links\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(css, /@media\(max-width:340px\)\{[\s\S]*\.power-workspace \.power-quick-links\{grid-template-columns:minmax\(0,1fr\)\}/);
  assert.match(css, /@media\(prefers-reduced-motion:reduce\)\{\s*\.power-workspace \.power-tabs button,\.power-workspace \.power-quick-link,\.power-workspace \.admin-action-card\{transition:none;animation:none\}/);
});

test('Instinct UX proposal: sound parts only, no prolongation, bottom bar never hidden', () => {
  const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
  // Icons: 24 grid, stroke 2, base size 24 (contextual hero/center sizes stay).
  assert.match(app, /viewBox="0 0 24 24"[^>]*stroke-width="2"/);
  assert.match(css, /^\.icon\{width:24px;height:24px/m);
  assert.match(css, /\.bottom-nav button \.icon\{width:24px;height:24px/);
  // Motion tokens stay 100/160/240: raising press feedback to the proposed
  // 120ms floor and an uncapped 60ms stagger would only prolong response.
  // Command results run 160ms with at most 80ms delay, so delay plus
  // duration also stays inside the 240ms cap.
  assert.match(css, /--motion-fast:100ms;--motion-base:160ms;--motion-enter:240ms;--motion-spin:800ms/);
  assert.match(css, /animation-delay:calc\(min\(var\(--command-index,0\),4\)\*20ms\)/);
  assert.doesNotMatch(css, /transition:[^;}]*\b\d+(?:\.\d+)?(?:ms|s)\b/);
  assert.match(css, /\.live-dot,\.dot,\.skeleton-line\{animation:none\}/);
  // RTL: document direction plus directional chevrons (forward points left).
  assert.match(html, /<html lang="ar" dir="rtl">/);
  assert.match(app, /chevron: '<path d="m14 6-6 6 6 6"\/>'/);
  assert.match(app, /chevronBack: '<path d="m10 6 6 6-6 6"\/>'/);
  // Reduced motion kills transitions/animations and smooth scrolling.
  assert.match(css, /@media\(prefers-reduced-motion:reduce\)\{\*,\*::before,\*::after\{animation-duration:\.01ms!important;animation-iteration-count:1!important;transition-duration:\.01ms!important;scroll-behavior:auto!important\}\}/);
  // Bottom bar is never auto-hidden and content clears it incl. safe area.
  assert.doesNotMatch(css, /\.bottom-nav\{[^}]*translateY/);
  assert.match(css, /--safe-bottom:calc\(var\(--bottom-bar\) \+ 56px \+ env\(safe-area-inset-bottom,0px\)\)/);
  assert.match(css, /\.wrap\{padding-bottom:var\(--safe-bottom\)\}/);
  assert.match(css, /\.wrap\{padding-bottom:calc\(104px \+ env\(safe-area-inset-bottom,0px\)\)\}/);
  assert.match(css, /\.capability-save-bar\{[^}]*bottom:calc\(76px \+ env\(safe-area-inset-bottom,0px\)\)/);
});

test('Instinct motion audit: 240ms total, transform/opacity, once, dangerous still', () => {
  const audit = css.slice(css.indexOf('/* Instinct motion audit:'));
  assert.ok(audit.length > 0, 'missing final motion audit layer');
  // 160ms result motion + capped 80ms delay = 240ms maximum, once only.
  assert.match(audit, /\.admin-command-palette \.admin-action-card\{animation:admin-command-in var\(--motion-base\) ease 1 both;animation-delay:calc\(min\(var\(--command-index,0\),4\)\*20ms\)\}/);
  assert.match(audit, /\.admin-command-empty\{animation:admin-command-in var\(--motion-base\) ease 1 both\}/);
  assert.match(css, /\.wrap>section,\.wrap>form,\.auth-wrap\{animation:none\}/);
  assert.match(css, /\.live-dot,\.dot,\.skeleton-line\{animation:none\}/);
  // The governing layer animates transform/opacity or nothing at all;
  // colour, shadow, width and background-position never transition.
  for (const declaration of audit.matchAll(/transition:([^;}]+)/g)) {
    assert.doesNotMatch(declaration[1], /background|border|color|shadow|width|height|margin|padding|position/);
  }
  assert.match(audit, /transition:transform var\(--motion-fast\) ease,opacity var\(--motion-fast\) ease/);
  assert.match(audit, /\.activity-progress span[^\{]*\{transition:none\}/);
  // Dangerous/destructive controls do not scale, lift, fade or animate.
  assert.match(audit, /\.btn\.danger,\.danger-zone summary,[\s\S]*button\[data-action="team-task-close"\]\{transition:none!important;animation:none!important\}/);
  assert.match(audit, /\.btn\.danger:hover,\.btn\.danger:active[\s\S]*button\[data-action="team-task-close"\]:active\{transform:none!important;box-shadow:none!important\}/);
  // Reduced motion also governs programmatic scrolling; the refresh
  // spinner is the only repeating indicator and it stops too.
  assert.match(app, /const preferredScrollBehavior = \(\) => window\.matchMedia\?\.\('\(prefers-reduced-motion: reduce\)'\)\.matches \? 'auto' : 'smooth';/);
  assert.doesNotMatch(app, /scrollIntoView\(\{ behavior: ?'smooth'/);
  assert.equal((app.match(/behavior: ?preferredScrollBehavior\(\)/g) || []).length, 7);
  assert.match(audit, /@media\(prefers-reduced-motion:reduce\)\{[\s\S]*\.refresh-btn\.is-refreshing \.icon\{animation:none!important\}/);
  // Supermarket is a place shortcut with a storefront icon, not a cart.
  assert.match(app, /\n  store: '<path d="M4 10v10h16V10/);
  assert.match(app, /\['store', 'سوبر ماركت'/);
  assert.doesNotMatch(app, /\n  cart:|\['cart',|سلة الشراء|أضف للسلة/);
});

test('UX acceptance: admin sections form a visible phone grid and support chips hint at swiping', () => {
  const admin = app.slice(app.indexOf('function adminView()'), app.indexOf('function legacyAdminView()'));
  // Same capability-filtered routes; presentation only, no new permission/API.
  assert.match(admin, /const allowed = POWER_SECTIONS\.filter\(\(\[key\]\) => canPowerSection\(key\)\)/);
  assert.match(admin, /aria-label="أقسام الإدارة"/);
  assert.doesNotMatch(admin, /مرّر لعرض باقي الأقسام/);
  assert.doesNotMatch(admin, /\bapi\(|grantCapability|saveCapability/i);
  // Phone: all allowed sections visible in two columns, no scroll/mask/hint.
  assert.match(css, /@media\(max-width:640px\)\{\s*\.power-workspace \.power-tabs-hint\{display:none\}\s*\.power-workspace \.power-tabs\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\);gap:8px;overflow:visible;padding:2px;mask-image:none;-webkit-mask-image:none\}/);
  assert.match(css, /\.power-workspace \.power-tabs button\{width:100%;min-width:0;min-height:52px;padding:10px;border-radius:16px;white-space:normal\}/);
  assert.match(css, /\.power-workspace \.power-tabs button span\{min-width:0;overflow-wrap:anywhere;line-height:1\.45\}/);
  assert.match(css, /@media\(max-width:340px\)\{\s*\.power-workspace \.power-tabs\{gap:7px\}/);

  const inbox = app.slice(app.indexOf('function supportInboxHtml'), app.indexOf('function supportNewThreadHtml'));
  assert.match(inbox, /const filters = staff \?/);
  assert.ok(inbox.indexOf('support-chips-hint') < inbox.indexOf('support-status-chips'),
    'swipe hint must sit above the staff status chips');
  assert.match(inbox, /class="support-chips-hint" aria-hidden="true">مرّر يمين وشمال عشان تشوف كل الحالات/);
  assert.match(inbox, /aria-label="فلترة بحالة المحادثة، مرّر لعرض باقي الحالات"/);
  assert.match(css, /\.support-chips-hint\{display:block;color:var\(--muted\);font-size:\.82rem;line-height:1\.6;margin:0 2px\}/);
  // Customer/captain one-box screen gains no staff filter or swipe hint.
  const composer = app.slice(app.indexOf('function supportNewThreadHtml()'), app.indexOf('function supportMessageHtml'));
  assert.doesNotMatch(composer, /support-chips-hint|support-status-chip/);
});
