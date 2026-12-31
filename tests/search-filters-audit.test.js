'use strict';
// Second search/filters verification (2026-12-31): honest counts,
// useful empty states. A no-query empty is not a search miss, a
// loaded-page filter never claims global absence while older pages
// exist, and server search rejects over-long queries instead of
// silently truncating words (which inflated the reported total).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');

const root = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const app = read('public/app.js');
const esc = (value) => String(value ?? '').replace(/[&<>"']/g,
  (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const asArray = (value) => Array.isArray(value) ? value : [];
const segment = (from, to) => app.slice(app.indexOf(from), app.indexOf(to));

function loadUi(state, extra = {}) {
  const code = [
    segment('function normalizeArabicSearch', '/* ----- Support chat'),
    segment('function captainOpenOrdersView()', '// Point-purchase attempt'),
    segment('function filteredSupportThreads()', 'function supportNewThreadHtml()'),
    segment('function powerUsersListHtml()', 'function powerSelectedUserHtml()'),
    segment('function capabilityMatrixHtml()', 'function capabilitySaveBarHtml()'),
    segment('function capabilitySubjectResultsHtml(', 'function powerCapabilitiesHtml()'),
    segment('function captainFeeCaptainResultsHtml(', 'function powerExemptionsHtml()'),
    segment('function adminActionSearchScore(', 'function adminActionSearchHtml()'),
    `return { captainOpenOrdersView, ordersView, supportThreadListHtml,
      powerUsersListHtml, capabilityMatrixHtml, capabilitySubjectResultsHtml,
      captainFeeCaptainResultsHtml, adminActionSearchResultsHtml };`,
  ].join('\n');
  const slot = extra.slot || { loading: false, error: '', hasMore: false };
  return new Function('state', 'esc', 'asArray', 'icon', 'emptyState', 'orderCard',
    'skeletonCards', 'loadMoreButton', 'captainEmptyOrdersHtml', 'isSupportStaff',
    'SUPPORT_CATEGORY_LABELS', 'SUPPORT_STATUS_LABELS', 'supportRequesterName',
    'supportAssigneeName', 'supportThreadStatus', 'formatDateTime', 'capabilityModel',
    'sectionHead', 'isActive', 'elapsed', 'formatTimeOnly', 'PRIVILEGED_ROLES',
    'adminUserSearchResults', 'filteredPowerUsers', 'powerUsers', 'captainFeeUsers',
    'isCaptainUser', 'ROLE_LABELS', 'powerUserStatusLabel', 'hasAnyCapability',
    'captainFeeButtonsHtml', 'adminActionDefinitions', 'selectedCaptainFeeUser', code)(
    state, esc, asArray, () => '<i></i>',
    (iconName, title, hint, action) => `<div class="empty"><b>${title}</b><small>${hint}</small>${action || ''}</div>`,
    (order) => `<article data-order="${order.id}"></article>`,
    () => '<div>loading</div>',
    (kind, hasMore, label) => (hasMore ? `<button data-load-more="${kind}">${label}</button>` : ''),
    () => '<div>empty-open</div>', () => true,
    { general: 'سؤال عام' },
    { open: 'مفتوحة', resolved: 'اتحلت', closed: 'مقفولة' },
    (thread) => thread.requester || '', () => '',
    (thread) => ({ open: 'مفتوحة', resolved: 'اتحلت', closed: 'مقفولة' }[thread.status] || thread.status),
    () => 'وقت',
    extra.capabilityModel || (() => ({ rows: [], onCount: 0, subject: { id: 'support' } })),
    (title) => `<h2>${title}</h2>`,
    (order) => !['completed', 'cancelled'].includes(order.status),
    () => 'من شوية', () => '١٢:٠٠', ['admin', 'support', 'developer'],
    () => ({ users: extra.foundUsers || [], total: extra.foundTotal ?? (extra.foundUsers || []).length,
      server: true, slot }),
    () => [], () => [], () => [],
    (user) => user?.role === 'captain',
    { customer: 'عميل', captain: 'كابتن' }, () => 'نشط', () => false, () => '',
    extra.adminActionDefinitions || (() => []), () => null);
}

test('search audit UI: loaded-page filter empty never claims global absence', () => {
  const state = {
    user: { role: 'customer', verificationStatus: 'verified' },
    captainOrderTypeFilter: 'ride', captainOrderSort: 'newest',
    openOrdersLoaded: true, openOrdersError: '', openOrdersHasMore: true,
    openOrders: [{ id: 'p1', type: 'purchase', proposedFare: 50, createdAt: '2026-12-31T10:00:00Z' }],
    ordersFilter: 'active', ordersLoaded: true, ordersRefreshing: false,
    ordersLoading: false, ordersRefreshedAt: 1, myOrdersError: '',
    myOrdersHasMore: true,
    myOrders: [{ id: 'done1', status: 'completed', type: 'purchase' }],
    supportQuery: 'إبرة', supportStatusFilter: 'all', supportHasMore: true,
    supportThreads: [{ id: '1', subject: 'مشكلة', status: 'open', requester: 'سارة' }],
  };
  const ui = loadUi(state);
  const captain = ui.captainOpenOrdersView();
  assert.match(captain, /مفيش طلبات «وصلني» في المحمّلة دلوقتي/);
  assert.match(captain, /data-load-more="open"/);
  const mine = ui.ordersView();
  assert.match(mine, /مفيش طلب شغال في المحمّلة/);
  assert.match(mine, /في أقدم لسه ما اتحمّلش/);
  const support = ui.supportThreadListHtml();
  assert.match(support, /مفيش نتايج لـ «بحث «إبرة»»/);
  assert.match(support, /البحث في المحادثات المحمّلة بس، وفي أقدم/);
  // Without older pages the plain global empty returns.
  state.openOrdersHasMore = false; state.myOrdersHasMore = false; state.supportHasMore = false;
  assert.match(ui.captainOpenOrdersView(), /مفيش طلبات «وصلني» دلوقتي/);
  assert.doesNotMatch(ui.ordersView(), /في المحمّلة/);
  assert.doesNotMatch(ui.supportThreadListHtml(), /المحمّلة بس/);
});

test('search audit UI: no-query empty is genuine, loading/error never say no results', () => {
  const state = {
    powerUserQuery: '', powerCapabilitySubjectQuery: '', captainFeeQuery: '',
    powerCapabilityQuery: '', powerCapabilityFilter: 'all',
    powerCapabilityOpenGroup: '', powerCapabilitySaving: false,
    adminActionQuery: '', powerSelectedUserId: '',
  };
  let ui = loadUi(state);
  assert.match(ui.powerUsersListHtml(), /لسه مفيش حسابات ظاهرة/);
  assert.doesNotMatch(ui.powerUsersListHtml(), /مفيش نتايج/);
  assert.match(ui.capabilitySubjectResultsHtml(), /لسه مفيش حسابات ظاهرة/);
  assert.match(ui.captainFeeCaptainResultsHtml(), /لسه مفيش كباتن ظاهرين/);
  assert.match(ui.adminActionSearchResultsHtml(), /مفيش إجراءات متاحة لصلاحياتك/);
  // Capability count is shown-of-total even while searching.
  const rows = [
    { key: 'fees.adjust', label: 'تعديل الرسوم', effect: 'يخفّض', group: 'المال', desiredOn: true, pending: null, locked: false, source: 'أساسية' },
    { key: 'users.ban', label: 'حظر', effect: 'يحظر', group: 'الناس', desiredOn: true, pending: null, locked: false, source: 'أساسية' },
  ];
  state.powerCapabilityQuery = 'رسوم';
  ui = loadUi(state, { capabilityModel: () => ({ rows, onCount: 2, subject: { id: 'support' } }) });
  assert.match(ui.capabilityMatrixHtml(), /ظاهر 1 من 2 صلاحية/);
  // A real search miss still names the query.
  state.powerUserQuery = 'إبرة';
  assert.match(loadUi(state).powerUsersListHtml(), /مفيش نتايج لـ «إبرة»/);
  // Loading or error with nothing shown: no empty claim, no 0-of-0 count.
  for (const slot of [{ loading: true, error: '', hasMore: false },
    { loading: false, error: 'تعذر البحث', hasMore: false }]) {
    const busy = loadUi(state, { slot });
    assert.doesNotMatch(busy.powerUsersListHtml(), /مفيش نتايج|لسه مفيش/);
    assert.doesNotMatch(busy.capabilitySubjectResultsHtml(), /مفيش نتايج|ظاهر 0 من 0/);
    assert.doesNotMatch(busy.captainFeeCaptainResultsHtml(), /مفيش نتايج|ظاهر 0 من 0/);
  }
  // Places provider cap is labelled first-6, not a total.
  assert.match(app, /أول 6 أماكن/);
});

// ---- server: over-long search is rejected, never truncated ----
let seq = 99000000;
const phone = () => `010${String(seq++).slice(-8)}`;
function fakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(read('worker/schema.sql'));
  const prepare = (sql) => {
    let params = [];
    const statement = {
      bind(...values) { params = values.map((v) => (v === undefined ? null : v)); return statement; },
      async first() { return sqlite.prepare(sql).get(...params) || null; },
      async all() { return { results: sqlite.prepare(sql).all(...params) }; },
      async run() {
        const r = sqlite.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(r.changes || 0) } };
      },
      _runSync() {
        const r = sqlite.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(r.changes || 0) } };
      },
    };
    return statement;
  };
  return { sqlite, prepare, async batch(statements) {
    sqlite.exec('BEGIN IMMEDIATE');
    try {
      const results = statements.map((s) => s._runSync());
      sqlite.exec('COMMIT');
      return results;
    } catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  } };
}

async function setup(kind, t) {
  let req; let admin;
  if (kind === 'node') {
    const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(() => new Promise((r) => server.close(r)));
    const base = `http://127.0.0.1:${server.address().port}`;
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await fetch(`${base}${pathname}`, { method,
        headers: { 'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined });
      return { status: response.status, data: await response.json() };
    };
    admin = (await req('/api/auth/login', { method: 'POST',
      body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } })).data;
  } else {
    const worker = await import('../worker/src/index.js');
    const env = { DB: fakeD1(), ADMIN_EMAIL: 'admin@admin-dev.test',
      ADMIN_PASSWORD: 'admin-password-123' };
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
        method,
        headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined }), env);
      return { status: response.status, data: await response.json() };
    };
    admin = (await req('/api/auth/login', { method: 'POST',
      body: { identifier: 'admin@admin-dev.test', password: 'admin-password-123' } })).data;
  }
  const register = async (role, name) => {
    const r = await req('/api/auth/register', { method: 'POST', body: {
      role, name, phone: phone(), password: 'password123', gender: 'male',
      ...(role === 'captain' ? { vehicleType: 'taxi' } : {}) } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  };
  return { req, admin, register };
}

for (const kind of ['node', 'worker']) {
  test(`${kind}: server search rejects >6 words / >100 chars, Arabic still matches`, async (t) => {
    const s = await setup(kind, t);
    const captain = await s.register('captain', 'كابتن إبرة');
    const overview = (q) => s.req(
      `/api/admin/power/overview?section=users&usersQuery=${encodeURIComponent(q)}`,
      { token: s.admin.token });
    // Arabic normalization: hamza-less query finds the needle, total honest.
    let r = await overview('ابره');
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.pagination.users.total, 1);
    assert.equal(r.data.users[0].id, captain.user.id);
    // Six words still work; the seventh is no longer silently ignored
    // (it would have broadened the match and inflated the total).
    r = await overview('ابره كابتن نشط واحد اتنين تلاته');
    assert.equal(r.status, 200, JSON.stringify(r.data));
    r = await overview('ابره كابتن نشط واحد اتنين تلاته اربعه');
    assert.equal(r.status, 422, JSON.stringify(r.data));
    assert.equal(r.data.code, 'search_query_too_long');
    r = await overview('ا'.repeat(101));
    assert.equal(r.status, 422, JSON.stringify(r.data));
    assert.equal(r.data.code, 'search_query_too_long');
    // Captain fee-orders search follows the same rule.
    const feeOrders = (q) => s.req(
      `/api/admin/power/captains/${captain.user.id}/orders?q=${encodeURIComponent(q)}`,
      { token: s.admin.token });
    r = await feeOrders('خلص اشتريلي');
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.total, 0);
    r = await feeOrders('واحد اتنين تلاته اربعه خمسه سته سبعه');
    assert.equal(r.status, 422, JSON.stringify(r.data));
    assert.equal(r.data.code, 'search_query_too_long');
  });
}
