'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
const esc = (value) => String(value ?? '').replace(/[&<>"']/g,
  (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const asArray = (value) => Array.isArray(value) ? value : [];
const segment = (from, to) => app.slice(app.indexOf(from), app.indexOf(to));

function loadUi(state, extra = {}) {
  const code = [
    segment('function normalizeArabicSearch', '/* ----- Support chat'),
    segment('function firstCards(', 'function openOrderPreview('),
    segment('function captainOpenOrdersView()', 'function ordersView()'),
    segment('function filteredSupportThreads()', 'function supportNewThreadHtml()'),
    segment('function capabilityMatrixHtml()', 'function capabilitySaveBarHtml()'),
    'return { captainOpenOrdersView, supportThreadListHtml, supportInboxHtml, capabilityMatrixHtml };',
  ].join('\n');
  return new Function('state', 'esc', 'asArray', 'icon', 'emptyState', 'orderCard',
    'skeletonCards', 'loadMoreButton', 'captainEmptyOrdersHtml', 'isSupportStaff',
    'SUPPORT_CATEGORY_LABELS', 'SUPPORT_STATUS_LABELS', 'supportRequesterName',
    'supportAssigneeName', 'supportThreadStatus', 'formatDateTime', 'capabilityModel',
    code)(
    state, esc, asArray, () => '<i></i>',
    (iconName, title, hint, action) => `<div class="empty"><b>${title}</b><small>${hint}</small>${action || ''}</div>`,
    (order) => `<article data-order="${order.id}"></article>`,
    () => '<div>loading</div>', () => '', () => '<div>empty-open</div>',
    extra.isSupportStaff || (() => true),
    { general: 'سؤال عام' },
    { open: 'مفتوحة', resolved: 'اتحلت', closed: 'مقفولة' },
    (thread) => thread.requester || '', () => '',
    (thread) => ({ open: 'مفتوحة', resolved: 'اتحلت', closed: 'مقفولة' }[thread.status] || thread.status),
    () => 'وقت',
    extra.capabilityModel || (() => ({ rows: [], onCount: 0 })),
  );
}

test('search/filters: captain type counts, written deterministic sort, named empty', () => {
  const state = {
    captainOrderTypeFilter: 'all', captainOrderSort: 'fare',
    openOrdersLoaded: true, openOrdersError: '', openOrdersHasMore: false,
    openOrders: [
      { id: 'old-high', type: 'purchase', proposedFare: 100, createdAt: '2026-12-31T10:00:00Z' },
      { id: 'new-high', type: 'purchase', proposedFare: 100, createdAt: '2026-12-31T11:00:00Z' },
      { id: 'low', type: 'pickup_delivery', proposedFare: 50, createdAt: '2026-12-31T12:00:00Z' },
    ],
  };
  const ui = loadUi(state);
  const html = ui.captainOpenOrdersView();
  assert.match(html, /الكل <span>3<\/span>/);
  assert.match(html, /اشتريلي <span>2<\/span>/);
  assert.match(html, /أعلى أجرة أولًا، وعند التساوي الأحدث/);
  assert.ok(html.indexOf('data-order="new-high"') < html.indexOf('data-order="old-high"'),
    'fare tie breaks by newest');
  state.captainOrderTypeFilter = 'ride';
  assert.match(ui.captainOpenOrdersView(), /مفيش طلبات «وصلني» دلوقتي/);
});

test('search/filters: support status counts and empty names search + status', () => {
  const state = {
    supportQuery: 'إبرة', supportStatusFilter: 'resolved', supportLoading: false,
    supportError: '', supportHasMore: true,
    supportThreads: [
      { id: '1', subject: 'مشكلة', status: 'open', requester: 'سارة' },
      { id: '2', subject: 'طلب', status: 'resolved', requester: 'عمر' },
      { id: '3', subject: 'سؤال', status: 'resolved', requester: 'منى' },
    ],
  };
  const ui = loadUi(state);
  assert.match(ui.supportThreadListHtml(), /مفيش نتايج لـ «بحث «إبرة» وحالة «اتحلت»»/);
  const inbox = ui.supportInboxHtml(true);
  assert.match(inbox, /الكل <span>3<\/span>/);
  assert.match(inbox, /مفتوحة <span>1<\/span>/);
  assert.match(inbox, /اتحلت <span>2<\/span>/);
  state.supportQuery = ''; state.supportStatusFilter = 'all';
  assert.match(ui.supportThreadListHtml(), /ظاهر 3 من 3 محادثة محمّلة · وفي أقدم/);
  assert.match(ui.supportThreadListHtml(), /المفتوحة والمنتظرة الأول/);
});

test('search/filters: capability filter counts follow search, empty names both', () => {
  const rows = [
    { key: 'fees.adjust', label: 'تعديل الرسوم', effect: 'يخفّض', group: 'المال', desiredOn: true, pending: null, locked: false, source: 'أساسية' },
    { key: 'fees.view', label: 'عرض الرسوم', effect: 'يشوف', group: 'المال', desiredOn: false, pending: null, locked: false, source: 'مش شغالة' },
    { key: 'users.ban', label: 'حظر', effect: 'يحظر', group: 'الناس', desiredOn: true, pending: null, locked: false, source: 'أساسية' },
  ];
  const state = { powerCapabilityQuery: 'رسوم', powerCapabilityFilter: 'off',
    powerCapabilityOpenGroup: '', powerCapabilitySaving: false };
  const ui = loadUi(state, { capabilityModel: () => ({ rows, onCount: 2, subject: { id: 'support' } }) });
  const html = ui.capabilityMatrixHtml();
  assert.match(html, /الكل <span>2<\/span>/);
  assert.match(html, /شغالة <span>1<\/span>/);
  assert.match(html, /مقفولة <span>1<\/span>/);
  assert.match(html, /مرتبة بمجموعاتها/);
  state.powerCapabilityQuery = 'كوبون';
  assert.match(ui.capabilityMatrixHtml(), /بحث «كوبون» وعرض «مقفولة»/);
});

test('search/filters: stale places, fallback wording, debounce and honest slice counts', () => {
  // Places: previous results clear before the request, provider failure
  // is never reported as "no results", count + provider order are shown.
  assert.match(app, /state\.places = \[\]; state\.placesAttribution = ''; state\.placesQuery = q;/);
  assert.match(app, /data\.fallbackReason === 'rate_limited'/);
  assert.match(app, /خدمة بحث الأماكن مش متاحة دلوقتي/);
  assert.match(app, /مرتبة بترتيب خدمة الخرائط/);
  // Server search stays debounced and labelled stale while it runs.
  assert.match(app, /captainFeeOrdersSearchTimer = setTimeout\(\(\) => loadCaptainFeeOrders\(\)\.catch\(\(\) => \{\}\), 300\)/);
  assert.match(app, /النتائج اللي تحت لسه بتتحدث/);
  // Local searches repaint only their result region, not the whole page.
  assert.match(app, /getElementById\('captain-fee-captain-results'\)/);
  assert.match(app, /getElementById\('capability-subject-results'\)/);
  // Sliced lists say shown-of-matched instead of claiming all are shown.
  assert.match(app, /ظاهر \$\{Math\.min\(users\.length, state\.cardLimits\?\.powerUsers \|\| 10\)\} من \$\{found\.total\} حساب مطابق/);
  assert.match(app, /ظاهر \$\{shownUsers\.length\} من \$\{found\.total\} حساب مطابق/);
  assert.match(app, /ظاهر \$\{shownCaptains\.length\} من \$\{found\.total\} كابتن مطابق/);
});
