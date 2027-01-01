'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const domain = require('../src/domain');

const root = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const app = read('public/app.js');
const css = read('public/styles.css');

test('Instinct search: Arabic normalization folds hamza/ya/ta-marbuta/digits', () => {
  assert.equal(domain.normalizeArabicSearch('  إلْغَــاءُ   الإعْفَاءِ ٥٠٪ '), 'الغاء الاعفاء 50');
  assert.equal(domain.normalizeArabicSearch('مؤسسةٌ علىٰ مسؤولية'), 'موسسه علي مسووليه');
  assert.equal(domain.normalizeArabicSearch('كُوبُونات، صلاحيّة!'), 'كوبونات صلاحيه');
  assert.equal(domain.normalizeArabicSearch('۰۱۲۳'), '0123');
  assert.equal(domain.normalizeArabicSearch('أحمد ٠١٠٠'), domain.normalizeArabicSearch('احمد 0100'));
  // SQL twin only accepts a plain table.column, never user input.
  assert.match(domain.arabicSearchSql('o.details'), /lower\(COALESCE\(o\.details,''\)\)/);
  assert.throws(() => domain.arabicSearchSql('o.details; DROP TABLE orders'));
  assert.throws(() => domain.arabicSearchSql('details'));
});

test('Instinct search: client matcher, visible clearable chips, no-results word', () => {
  const segment = app.slice(app.indexOf('function normalizeArabicSearch'),
    app.indexOf('/* ----- Support chat'));
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const asArray = (value) => Array.isArray(value) ? value : [];
  const helpers = new Function('esc', 'asArray',
    `${segment}; return { normalizeArabicSearch, matchesArabicSearch, activeSearchChipsHtml, searchNoResultsHtml };`)(esc, asArray);
  assert.equal(helpers.normalizeArabicSearch('إبرة'), 'ابره');
  assert.equal(helpers.matchesArabicSearch(['أحمد', '01001234567'], 'احمد ٠١٠٠'), true);
  assert.equal(helpers.matchesArabicSearch(['أحمد', '01001234567'], 'احمد 0111'), false);
  assert.equal(helpers.matchesArabicSearch(['طلب إبرة قديم'], 'ابره قديم'), true);
  assert.equal(helpers.matchesArabicSearch(['أي حاجة'], ''), true);
  const chips = helpers.activeSearchChipsHtml([
    ['supportQuery', 'بحث', 'إبرة'], ['supportStatus', 'الحالة', 'مفتوحة'],
    ['ignored', 'بحث', ''],
  ]);
  assert.match(chips, /شغال دلوقتي/);
  assert.match(chips, /data-action="clear-search-filter" data-target="supportQuery"/);
  assert.match(chips, /data-target="supportQuery,supportStatus"[^>]*>مسح الكل</);
  assert.equal(helpers.activeSearchChipsHtml([['x', 'بحث', '']]), '');
  assert.match(helpers.searchNoResultsHtml('إبرة'), /مفيش نتايج لـ «إبرة»/);
  assert.match(css, /\.active-search-chip\{[^}]*min-height:44px/);
  assert.match(css, /\.active-search-chips\{[^}]*flex-wrap:wrap/);
});

test('Instinct search: every role search uses normalization + chips, customer stays filter-free', () => {
  for (const marker of [
    'matchesArabicSearch([thread.subject, supportRequesterName(thread)',
    'matchesArabicSearch(\n    [user.name, user.phone, user.email, user.id',
    "activeSearchChipsHtml([['powerUserQuery', 'بحث', state.powerUserQuery]])",
    "activeSearchChipsHtml([['capabilitySubjectQuery', 'بحث', state.powerCapabilitySubjectQuery]])",
    "activeSearchChipsHtml([['captainFeeQuery', 'بحث', state.captainFeeQuery]])",
    "activeSearchChipsHtml([['captainFeeOrdersQuery', 'بحث', state.captainFeeOrdersQuery]])",
    "activeSearchChipsHtml([['adminActionQuery', 'بحث', state.adminActionQuery]])",
    "['captainOrderType', 'النوع'",
    'search-result-count',
    "action === 'clear-search-filter'",
  ]) assert.ok(app.includes(marker), `missing ${marker}`);
  // Customer/captain support remains one message box with no search or
  // status filter; staff filtering stays staff-only after a role switch.
  const inbox = app.slice(app.indexOf('function supportInboxHtml'),
    app.indexOf('function supportNewThreadHtml'));
  assert.match(inbox, /const filters = staff \?/);
  const filtered = app.slice(app.indexOf('function filteredSupportThreads()'),
    app.indexOf('function supportActiveChipsHtml'));
  assert.match(filtered, /const query = staff \? state\.supportQuery : ''/);
  // Admin palette remains admin/developer + section-capability gated.
  assert.match(app, /function canUseAdminCommandPalette\(\) \{\s*return \['admin', 'developer'\]/);
  assert.match(app, /return actions\.filter\(\(action\) => action\.view \|\| canPowerSection\(action\.section\)\)/);
});

test('Instinct search: stale async search is cancelled, not just ignored', () => {
  assert.match(app, /placeSearchController\?\.abort\(\)/);
  assert.match(app, /captainFeeOrdersController\?\.abort\(\)/);
  assert.match(app, /error\?\.code === 'search_cancelled'/);
  assert.match(app, /generation !== placeSearchGeneration \|\| !isCurrentRoleContext\(roleContext\)/);
  assert.match(app, /signal: placeSearchController\?\.signal/);
  assert.match(app, /\{ signal: searchSignal \}/);
  // Role/account switch cancels in-flight searches and clears queries.
  const clear = app.slice(app.indexOf('function clearRoleScopedCache()'),
    app.indexOf('const app = document.getElementById'));
  assert.match(clear, /placeSearchController\?\.abort\(\)/);
  assert.match(clear, /abortCaptainFeeOrdersSearch\(\)/);
  assert.match(clear, /state\.supportQuery = ''|clearSupportThreadContext\(\)/);
  assert.match(clear, /state\.powerUserQuery = ''/);
  assert.match(clear, /state\.captainFeeOrdersQuery = ''/);
  // Captain fee orders keep the 300ms debounce.
  assert.match(app, /captainFeeOrdersSearchTimer = setTimeout\(\(\) => loadCaptainFeeOrders\(\)\.catch\(\(\) => \{\}\), 300\)/);
});

test('Instinct search: restaurant/distance/rating priority rejected', () => {
  const registry = read('docs/team-code-registry/TEAM-CODE-REGISTRY.md');
  assert.match(registry, /Instinct \| search-filters/);
  assert.match(registry, /مطاعم|restaurant/i);
  // Captain available orders still sort newest/highest fare only.
  const captain = app.slice(app.indexOf('function captainOpenOrdersView()'),
    app.indexOf('function ordersView()'));
  assert.match(captain, /\['newest', 'الأحدث'\], \['fare', 'أعلى أجرة'\]/);
  assert.doesNotMatch(captain, /الأقرب|distanceFromCaptain|lat\/lng/);
  // No restaurant/menu search surface was added for the customer.
  assert.doesNotMatch(app, /ابحث عن مطعم|نوع الأكل|مفتوح الآن/);
});
