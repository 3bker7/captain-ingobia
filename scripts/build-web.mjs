#!/usr/bin/env node
/**
 * Reproducible production web build.
 *
 * Readable sources stay in public/app.js and public/styles.css (tests and
 * day-to-day edits use those). The browser/PWA/APK shell loads only the
 * content-hashed minified copies in public/assets/, so Cloudflare Pages can
 * serve them immutable and the service worker precaches exactly one version.
 * No source maps are emitted or published.
 *
 * Usage:
 *   node scripts/build-web.mjs          # write optimized assets + references
 *   node scripts/build-web.mjs --check  # fail if committed assets are stale
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { build as esbuild, transform } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = path.join(root, 'public');
const assetsDir = path.join(publicDir, 'assets');
const checkOnly = process.argv.includes('--check');

const hash12 = (content) => createHash('sha256').update(content).digest('hex').slice(0, 12);
const gzipBytes = (content) => gzipSync(content, { level: 9 }).length;

const LEGAL_START = '// __LAZY_LEGAL_START__';
const LEGAL_END = '// __LAZY_LEGAL_END__';
const LEGAL_ASSET_PLACEHOLDER = '/assets/legal.__HASH__.min.js';
const ADMIN_START = '// __LAZY_ADMIN_START__';
const ADMIN_END = '// __LAZY_ADMIN_END__';
const ADMIN_ASSET_PLACEHOLDER = '/assets/admin-legacy.__HASH__.min.js';
const STAFF_START = '// __LAZY_STAFF_START__';
const STAFF_END = '// __LAZY_STAFF_END__';
const STAFF_ASSET_PLACEHOLDER = '/assets/staff.__HASH__.min.js';

// Legal/trust text is ~12 KB gzip that first paint never needs. The
// readable source stays in public/app.js between the markers above (so
// copy guards keep reading one canonical file), but the production core
// bundle replaces it with this loader and the text ships as a hashed
// lazy chunk, precached only in the PWA optional shell. Opening a legal
// page loads it once; a failed/offline load shows an honest retry card
// instead of a blank page, and the factory closes over the live state
// object so role/config changes after load are still honoured.
function legalLoaderSource() {
  return `
let legalViews = null;
let legalLoadPromise = null;
let legalLoadFailed = false;
const LEGAL_VIEW_NAMES = ['privacy', 'customerTerms', 'captainGuide', 'trust', 'accountDeletion'];
function loadLegalViews() {
  if (legalViews) return Promise.resolve(legalViews);
  if (legalLoadPromise) return legalLoadPromise;
  legalLoadFailed = false;
  legalLoadPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = '__LEGAL_ASSET_PATH__?r=2';
    script.async = true;
    script.onload = () => {
      try {
        const factory = window.__ingobiaLegalFactory;
        if (typeof factory !== 'function') throw new Error('legal chunk missing');
        legalViews = factory(state);
        resolve(legalViews);
      } catch (error) { reject(error); }
    };
    script.onerror = () => reject(new Error('legal chunk failed'));
    document.head.appendChild(script);
  }).then((views) => {
    if (LEGAL_VIEW_NAMES.includes(state.view)) render(false);
    return views;
  }).catch((error) => {
    legalLoadFailed = true;
    legalLoadPromise = null;
    if (LEGAL_VIEW_NAMES.includes(state.view)) render(false);
    throw error;
  });
  return legalLoadPromise;
}
window.__ingobiaRetryLegal = () => {
  legalLoadFailed = false;
  loadLegalViews().catch(() => {});
  render(false);
};
function legalView(name) {
  if (legalViews) return legalViews[name]();
  if (legalLoadFailed) {
    return '<section class="form-card" role="alert"><h1>انجوبيا</h1>'
      + '<p>الصفحة دي ما اتحمّلتش. اللي كتبته وطلبك المحفوظ مش هيضيعوا.</p>'
      + '<button type="button" class="btn wide" data-action="retry-legal">حاول تاني</button>'
      + '<button type="button" class="text-btn" data-view="home">رجوع للرئيسية</button></section>';
  }
  loadLegalViews().catch(() => {});
  return '<section class="form-card" aria-busy="true"><h1>انجوبيا</h1>'
    + '<p role="status">بنفتح الصفحة…</p></section>';
}
function privacyView() { return legalView('privacy'); }
function customerTermsView() { return legalView('customerTerms'); }
function captainGuideView() { return legalView('captainGuide'); }
function trustView() { return legalView('trust'); }
function accountDeletionView() { return legalView('accountDeletion'); }
`;
}

function splitLegal(appSource) {
  const starts = appSource.split(LEGAL_START).length - 1;
  const ends = appSource.split(LEGAL_END).length - 1;
  if (starts === 0 && ends === 0) {
    if (/function privacyView\(\)/.test(appSource)) {
      throw new Error('app.js has legal views but no lazy-legal markers');
    }
    // Synthetic/minimal shells (build tests) still get a valid chunk.
    return {
      coreSource: appSource,
      legalSource: 'window.__ingobiaLegalFactory = function () { return {}; };\n',
    };
  }
  if (starts !== 1 || ends !== 1) throw new Error('app.js must contain exactly one lazy-legal marker pair');
  const start = appSource.indexOf(LEGAL_START);
  const end = appSource.indexOf(LEGAL_END);
  if (end <= start) throw new Error('lazy-legal markers are out of order');
  const section = appSource.slice(start + LEGAL_START.length, end);
  for (const view of ['privacyView', 'customerTermsView', 'captainGuideView', 'trustView', 'accountDeletionView']) {
    if (!section.includes(`function ${view}()`)) throw new Error(`lazy-legal section is missing ${view}`);
  }
  return {
    coreSource: appSource.slice(0, start) + legalLoaderSource() + appSource.slice(end + LEGAL_END.length),
    legalSource: `window.__ingobiaLegalFactory = function (state) {\n${section}\n`
      + 'return { privacyView, customerTermsView, captainGuideView, trustView, accountDeletionView };\n};\n',
  };
}


// The legacy operations board is admin/support/developer-only weight
// (~5 KB gzip) that customer/captain first paint never needs. Same
// pattern as legal: canonical source stays in app.js between markers,
// production core keeps only this loader, and the board ships as a
// hashed lazy chunk in the PWA optional shell. Dependencies are passed
// explicitly so the chunk cannot silently reach core internals.
const ADMIN_DEPS = [
  'state', 'PRIVILEGED_ROLES', 'ROLE_LABELS', 'esc', 'egp', 'safeImageDataUrl',
  'loadMoreButton', 'ADMIN_LIST_SECTION_KEYS', 'userCapabilities',
  'hasAnyCapability', 'verificationLabel', 'adminCouponsCard',
  'documentStatusLabel', 'captainDocumentTypeLabel', 'complaintStatusLabel',
  'complaintSlaLabel', 'trustIncidentTypeLabel', 'trustSeverityLabel',
  'trustStatusLabel', 'formatDateTime', 'providerStatusCards', 'ledgerTypeLabel', 'powerUserStatusLabel',
];

function adminLoaderSource() {
  return `
let legacyAdminViewImpl = null;
let legacyAdminLoadPromise = null;
let legacyAdminLoadFailed = false;
function loadLegacyAdmin() {
  if (legacyAdminViewImpl) return Promise.resolve(legacyAdminViewImpl);
  if (legacyAdminLoadPromise) return legacyAdminLoadPromise;
  legacyAdminLoadFailed = false;
  legacyAdminLoadPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = '__ADMIN_ASSET_PATH__?r=2';
    script.async = true;
    script.onload = () => {
      try {
        const factory = window.__ingobiaAdminLegacyFactory;
        if (typeof factory !== 'function') throw new Error('admin chunk missing');
        legacyAdminViewImpl = factory({ ${ADMIN_DEPS.join(', ')} });
        resolve(legacyAdminViewImpl);
      } catch (error) { reject(error); }
    };
    script.onerror = () => reject(new Error('admin chunk failed'));
    document.head.appendChild(script);
  }).then((view) => {
    if (state.view === 'admin') render(false);
    return view;
  }).catch((error) => {
    legacyAdminLoadFailed = true;
    legacyAdminLoadPromise = null;
    if (state.view === 'admin') render(false);
    throw error;
  });
  return legacyAdminLoadPromise;
}
window.__ingobiaRetryAdminLegacy = () => {
  legacyAdminLoadFailed = false;
  loadLegacyAdmin().catch(() => {});
  render(false);
};
function legacyAdminView() {
  if (legacyAdminViewImpl) return legacyAdminViewImpl();
  if (legacyAdminLoadFailed) {
    return '<section class="form-card" role="alert"><h2>أدوات الإدارة</h2>'
      + '<p>الأدوات دي ما اتحمّلتش. بياناتك وطلباتك مش هيضيعوا.</p>'
      + '<button type="button" class="btn wide" data-action="retry-admin-legacy">حاول تاني</button></section>';
  }
  loadLegacyAdmin().catch(() => {});
  return '<section class="form-card" aria-busy="true"><h2>أدوات الإدارة</h2>'
    + '<p role="status">بنحمّل أدوات الإدارة…</p></section>';
}
`;
}

function splitAdmin(coreSource) {
  const starts = coreSource.split(ADMIN_START).length - 1;
  const ends = coreSource.split(ADMIN_END).length - 1;
  if (starts === 0 && ends === 0) {
    if (/function legacyAdminView\(\)/.test(coreSource)) {
      throw new Error('app.js has legacyAdminView but no lazy-admin markers');
    }
    return {
      coreSource,
      adminSource: 'window.__ingobiaAdminLegacyFactory = function () { return function () { return \'\'; }; };\n',
    };
  }
  if (starts !== 1 || ends !== 1) throw new Error('app.js must contain exactly one lazy-admin marker pair');
  const start = coreSource.indexOf(ADMIN_START);
  const end = coreSource.indexOf(ADMIN_END);
  if (end <= start) throw new Error('lazy-admin markers are out of order');
  const section = coreSource.slice(start + ADMIN_START.length, end);
  if (!section.includes('function legacyAdminView()')) {
    throw new Error('lazy-admin section is missing legacyAdminView');
  }
  return {
    coreSource: coreSource.slice(0, start) + adminLoaderSource() + coreSource.slice(end + ADMIN_END.length),
    adminSource: `window.__ingobiaAdminLegacyFactory = function (deps) {\nconst { ${ADMIN_DEPS.join(', ')} } = deps;\n${section}\nreturn legacyAdminView;\n};\n`,
  };
}

// The admin/developer/support power workspace is the largest staff-only
// section (~30 KB gzip). Customer/captain first paint and the support
// one-box entry never need it, so production core keeps only loaders and
// safe wrappers; the workspace ships as a hashed lazy chunk in the PWA
// runtime cache and loads when staff actually open it (or when support
// needs the staff transfer list). Canonical source stays in app.js
// between markers. Dependencies are explicit; every function declared in
// the section is exported back to the wrappers below.
const STAFF_DEPS = [
  'state', 'TERM_HELP', 'ACCOUNTING_ADJUSTMENT_TYPES', 'CAPTAIN_REQUIRED_DOCUMENTS', 'CAPTAIN_OPTIONAL_DOCUMENTS', 'OFFER_VEHICLE_LABELS', 'captainDocumentTypeLabel', 'documentStatusLabel', 'emptyState', 'loadAdminListSections', 'safeImageDataUrl', 'ADMIN_LIST_SECTION_KEYS',
  'POWER_SECTIONS', 'PRIVILEGED_ROLES', 'ROLE_LABELS',
  'SUPPORT_DEFAULT_CAPABILITIES', 'activeSearchChipsHtml', 'adminErrorHtml',
  'api', 'asArray', 'authView', 'canPowerSection', 'currentRoleContext',
  'downloadApiFile', 'effectivePowerSection', 'egp', 'esc',
  'feeTierAbove200', 'fieldErrorToast', 'firstCards', 'formatDateTime', 'helpBtn',
  'friendlyErrorMessage', 'hasAnyCapability', 'icon', 'idempotencyKey',
  'invalidateSupportThreadOpen', 'isCurrentRoleContext', 'isSupportRole',
  'legacyAdminView', 'loadMe', 'loadMoreButton', 'loadOrders',
  'loadSupportThreads', 'matchesArabicSearch', 'mergeFirstPage',
  'normalizeAdminSearch', 'orderTypeLabel', 'preferredScrollBehavior',
  'refresh', 'render', 'searchNoResultsHtml', 'skeletonCards',
  'statusLabel', 'supportInboxHtml', 'toast', 'userCapabilities', 'verificationLabel',
];

function staffLoaderSource() {
  return `
let staffWorkspace = null;
let staffLoadPromise = null;
let staffLoadFailed = false;
const staffScheduleTokens = {};
function loadStaffWorkspace() {
  if (staffWorkspace) return Promise.resolve(staffWorkspace);
  if (staffLoadPromise) return staffLoadPromise;
  staffLoadFailed = false;
  staffLoadPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = '__STAFF_ASSET_PATH__?r=2';
    script.async = true;
    script.onload = () => {
      try {
        const factory = window.__ingobiaStaffFactory;
        if (typeof factory !== 'function') throw new Error('staff chunk missing');
        staffWorkspace = factory({ ${STAFF_DEPS.join(', ')} });
        resolve(staffWorkspace);
      } catch (error) { reject(error); }
    };
    script.onerror = () => reject(new Error('staff chunk failed'));
    document.head.appendChild(script);
  }).then((workspace) => {
    if (['admin', 'support', 'captainApplications'].includes(state.view)) render(false);
    return workspace;
  }).catch((error) => {
    staffLoadFailed = true;
    staffLoadPromise = null;
    if (['admin', 'support', 'captainApplications'].includes(state.view)) render(false);
    throw error;
  });
  return staffLoadPromise;
}
window.__ingobiaRetryStaff = () => {
  staffLoadFailed = false;
  loadStaffWorkspace().catch(() => {});
  render(false);
};
function staffSync(name, fallback, args) {
  if (staffWorkspace) return staffWorkspace[name](...args);
  loadStaffWorkspace().catch(() => {});
  return fallback;
}
async function staffAsync(name, fallback, args, notify = false) {
  try {
    const workspace = await loadStaffWorkspace();
    return await workspace[name](...args);
  } catch (error) {
    if (notify) toast('أدوات الإدارة ما اتحمّلتش. جرّب تاني.', 'error');
    return fallback;
  }
}
function staffSchedule(name, args) {
  if (staffWorkspace) { staffWorkspace[name](...args); return; }
  const token = (staffScheduleTokens[name] || 0) + 1;
  staffScheduleTokens[name] = token;
  loadStaffWorkspace().then((workspace) => {
    if (staffScheduleTokens[name] === token) workspace[name](...args);
  }).catch(() => {});
}
function adminView() {
  if (staffWorkspace) return staffWorkspace.adminView();
  if (!state.user) return authView();
  const allowed = POWER_SECTIONS.filter(([key]) => canPowerSection(key));
  if (!allowed.length) return '<div class="empty-card"><b>الإدارة مش متاحة للحساب ده</b><small>لو ده غلط، كلّم خدمة العملاء.</small><button type="button" class="btn light small-btn" data-view="support">خدمة العملاء</button></div>';
  // Support inbox itself is core: staff can answer customers even while
  // (or if) the heavier power workspace chunk is still loading/offline.
  if (effectivePowerSection() === 'support') {
    loadStaffWorkspace().catch(() => {});
    return '<div class="power-workspace" data-power-section="support">'
      + '<section class="page-title"><small>' + esc(ROLE_LABELS[state.user.role] || 'الإدارة') + '</small><h1>أهلًا ' + esc(state.user.name) + '</h1></section>'
      + supportInboxHtml(true) + '</div>';
  }
  if (staffLoadFailed) {
    return '<section class="form-card" role="alert"><h1>أدوات الإدارة</h1>'
      + '<p>أدوات الإدارة ما اتحمّلتش. بياناتك وطلباتك مش هيضيعوا، وخدمة العملاء شغالة.</p>'
      + '<button type="button" class="btn wide" data-action="retry-staff">حاول تاني</button>'
      + '<button type="button" class="text-btn" data-view="support">خدمة العملاء</button></section>';
  }
  loadStaffWorkspace().catch(() => {});
  return '<section class="form-card" aria-busy="true"><h1>أدوات الإدارة</h1>'
    + '<p role="status">بنحمّل أدوات الإدارة…</p></section>';
}
function captainApplicationsView() {
  if (staffWorkspace) return staffWorkspace.captainApplicationsView();
  loadStaffWorkspace().catch(() => {});
  return '<section class="form-card" aria-busy="true"><h1>طلبات توظيف كابتن</h1><p role="status">بنحمّل طلبات التوظيف…</p></section>';
}
function loadCaptainApplications(options) { return staffAsync('loadCaptainApplications', undefined, [options]); }
function staffDocSearch(field) { return staffSync('staffDocSearch', undefined, [field]); }
function staffDocDelete(button) { return staffAsync('staffDocDelete', undefined, [button], true); }
function staffDocUpload(form, data) { return staffAsync('staffDocUpload', undefined, [form, data], true); }
function canUseAdminCommandPalette() { return ['admin', 'developer'].includes(state.user?.role); }
function powerUsers() {
  if (staffWorkspace) return staffWorkspace.powerUsers();
  const overview = state.powerOverview?.overview || state.powerOverview || {};
  const users = asArray(overview.users || state.powerOverview?.users);
  return users.length ? users : asArray(state.admin?.users);
}
function knownAdminUser(id) {
  if (staffWorkspace) return staffWorkspace.knownAdminUser(id);
  if (!id) return null;
  const buckets = state.adminUserSearch || {};
  const pools = [powerUsers(), asArray(buckets.users?.results),
    asArray(buckets.captains?.results), asArray(buckets.capability?.results),
    state.captainFeeSelectedUser ? [state.captainFeeSelectedUser] : []];
  for (const pool of pools) {
    const found = pool.find((user) => String(user.id) === String(id));
    if (found) return found;
  }
  return null;
}
function selectedCaptainFeeUser() {
  if (staffWorkspace) return staffWorkspace.selectedCaptainFeeUser();
  const user = knownAdminUser(state.powerSelectedUserId);
  return user && (user.role === 'captain' || asArray(user.grantedRoles).includes('captain')) ? user : null;
}
function captainOrders(captain) {
  if (staffWorkspace) return staffWorkspace.captainOrders(captain);
  if (!captain || String(state.captainFeeOrdersCaptainId) !== String(captain.id)) return [];
  return state.captainFeeOrders;
}
function powerFeeExemptions() {
  if (staffWorkspace) return staffWorkspace.powerFeeExemptions();
  const overview = state.powerOverview?.overview || state.powerOverview || {};
  const accounting = state.powerAccounting?.accounting || state.powerAccounting || {};
  return asArray(overview.feeExemptions || overview.exemptions || accounting.feeExemptions
    || accounting.exemptions || overview.accounting?.feeExemptions
    || overview.accounting?.exemptions);
}
function normalizeFeeExemption(item) {
  if (staffWorkspace) return staffWorkspace.normalizeFeeExemption(item);
  return { ...item, userId: item.userId || item.user_id, amount: Number(item.amount || 0),
    ordersTotal: Number(item.ordersTotal ?? item.orders_total ?? item.orders ?? 0),
    ordersRemaining: Number(item.ordersRemaining ?? item.orders_remaining ?? item.orders ?? 0),
    expiresAt: item.expiresAt || item.expires_at || null,
    startsAt: item.startsAt || item.starts_at || null, status: item.status || 'active' };
}
function ledgerTypeLabel(type) {
  if (staffWorkspace) return staffWorkspace.ledgerTypeLabel(type);
  loadStaffWorkspace().catch(() => {});
  return ACCOUNTING_ADJUSTMENT_TYPES.find(([value]) => value === type)?.[1] || 'حركة مالية';
}
function powerUserStatusLabel(user) {
  if (staffWorkspace) return staffWorkspace.powerUserStatusLabel(user);
  return ({ active: 'نشط', suspended: 'موقوف', banned: 'محظور', closed: 'مغلق', disabled: 'معطل' }[user.status] || 'بنتأكد من الحالة');
}
function discardCapabilityPending(actionLabel = 'تغيير الاختيار') {
  if (staffWorkspace) return staffWorkspace.discardCapabilityPending(actionLabel);
  if (!Object.keys(state.powerCapabilityPending).length) return true;
  if (!confirm('عندك تغييرات صلاحيات لسه ما اتحفظتش. ' + actionLabel + ' هيلغيها. أكمل؟')) return false;
  state.powerCapabilityPending = {}; state.powerCapabilityMessage = '';
  return true;
}
function capabilityModel() {
  return staffSync('capabilityModel', { subject: null, rows: [], onCount: 0, pendingRows: [] }, []);
}
function adminActionDefinitions() { return staffSync('adminActionDefinitions', [], []); }
function adminActionSearchResultsHtml() { return staffSync('adminActionSearchResultsHtml', '', []); }
function capabilityMatrixHtml() { return staffSync('capabilityMatrixHtml', '', []); }
function capabilitySubjectResultsHtml(model) {
  return staffSync('capabilitySubjectResultsHtml', '', model === undefined ? [] : [model]);
}
function captainFeeCaptainResultsHtml(captain) {
  return staffSync('captainFeeCaptainResultsHtml', '', captain === undefined ? [] : [captain]);
}
function powerUsersListHtml() { return staffSync('powerUsersListHtml', '', []); }
function captainOrderFeePreviewReady(order) {
  return staffSync('captainOrderFeePreviewReady', false, [order]);
}
function loadPowerOverview(options) {
  return staffAsync('loadPowerOverview', state.powerOverview, options === undefined ? [] : [options]);
}
function loadPowerAccounting(options) {
  return staffAsync('loadPowerAccounting', state.powerAccounting, options === undefined ? [] : [options]);
}
function loadTeamMetrics(options) {
  return staffAsync('loadTeamMetrics', false, options === undefined ? [] : [options]);
}
function loadSystemStatus() { return staffAsync('loadSystemStatus', false, []); }
function loadAdminUserSearch(bucket, options) {
  return staffAsync('loadAdminUserSearch', false, options === undefined ? [bucket] : [bucket, options]);
}
function loadCaptainFeeOrders(options) {
  return staffAsync('loadCaptainFeeOrders', false, options === undefined ? [] : [options], true);
}
function loadCaptainOrderFeePreview(order) {
  return staffAsync('loadCaptainOrderFeePreview', false, [order]);
}
function refreshCaptainFeeData() { return staffAsync('refreshCaptainFeeData', false, [], true); }
function saveCapabilityPending() { return staffAsync('saveCapabilityPending', false, [], true); }
function executeCaptainFeeGrant() { return staffAsync('executeCaptainFeeGrant', false, [], true); }
function executeCaptainFeeCancel(id) { return staffAsync('executeCaptainFeeCancel', false, [id], true); }
function executeCaptainOrderFee() { return staffAsync('executeCaptainOrderFee', false, [], true); }
function downloadAccountingCsv() { return staffAsync('downloadAccountingCsv', false, [], true); }
async function openAdminSection(section, anchor = '') {
  try {
    const workspace = await loadStaffWorkspace();
    return await workspace.openAdminSection(section, anchor);
  } catch (error) {
    if (effectivePowerSection() === 'support' && section !== 'support') invalidateSupportThreadOpen();
    state.powerSection = section;
    render(false);
    return false;
  }
}
function scheduleAdminUserSearch(bucket) { staffSchedule('scheduleAdminUserSearch', [bucket]); }
function scheduleCaptainFeeOrdersSearch() { staffSchedule('scheduleCaptainFeeOrdersSearch', []); }
function scheduleCaptainOrderFeePreview(order) { staffSchedule('scheduleCaptainOrderFeePreview', [order]); }
function cancelCaptainFeeOrdersSearch() {
  staffScheduleTokens.scheduleCaptainFeeOrdersSearch =
    (staffScheduleTokens.scheduleCaptainFeeOrdersSearch || 0) + 1;
  if (staffWorkspace) staffWorkspace.cancelCaptainFeeOrdersSearch();
}
function abortCaptainFeeOrdersSearch() {
  staffScheduleTokens.scheduleCaptainFeeOrdersSearch =
    (staffScheduleTokens.scheduleCaptainFeeOrdersSearch || 0) + 1;
  if (staffWorkspace) staffWorkspace.abortCaptainFeeOrdersSearch();
}
`;
}

function splitStaff(coreSource) {
  const starts = coreSource.split(STAFF_START).length - 1;
  const ends = coreSource.split(STAFF_END).length - 1;
  if (starts === 0 && ends === 0) {
    if (/function adminView\(\)/.test(coreSource)) {
      throw new Error('app.js has adminView but no lazy-staff markers');
    }
    return {
      coreSource,
      staffSource: 'window.__ingobiaStaffFactory = function () { return {}; };\n',
    };
  }
  if (starts !== 1 || ends !== 1) throw new Error('app.js must contain exactly one lazy-staff marker pair');
  const start = coreSource.indexOf(STAFF_START);
  const end = coreSource.indexOf(STAFF_END);
  if (end <= start) throw new Error('lazy-staff markers are out of order');
  const section = coreSource.slice(start + STAFF_START.length, end);
  for (const name of ['adminView', 'loadPowerOverview', 'openAdminSection']) {
    if (!section.includes(`function ${name}(`)) throw new Error(`lazy-staff section is missing ${name}`);
  }
  const exports = [...section.matchAll(/^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/gm)]
    .map((match) => match[1]);
  if (new Set(exports).size !== exports.length) throw new Error('lazy-staff section has duplicate function names');
  return {
    coreSource: coreSource.slice(0, start) + staffLoaderSource() + coreSource.slice(end + STAFF_END.length),
    staffSource: `window.__ingobiaStaffFactory = function (deps) {\nconst { ${STAFF_DEPS.join(', ')} } = deps;\n${section}\nreturn { ${exports.join(', ')} };\n};\n`,
  };
}

const bundleJs = (contents, sourcefile) => esbuild({
  stdin: { contents, loader: 'js', sourcefile },
  bundle: true,
  write: false,
  format: 'iife',
  minify: true,
  target: 'es2020',
  charset: 'utf8',
  legalComments: 'none',
  sourcemap: false,
});

async function optimized() {
  const appSource = fs.readFileSync(path.join(publicDir, 'app.js'), 'utf8');
  const cssSource = fs.readFileSync(path.join(publicDir, 'styles.css'), 'utf8');
  const legalSplit = splitLegal(appSource);
  const staffSplit = splitStaff(legalSplit.coreSource);
  const { coreSource, adminSource } = splitAdmin(staffSplit.coreSource);
  const legalSource = legalSplit.legalSource;
  const staffSource = staffSplit.staffSource;
  const [legalBundle, adminBundle, staffBundle, css] = await Promise.all([
    bundleJs(legalSource, 'legal.js'),
    bundleJs(adminSource, 'admin-legacy.js'),
    bundleJs(staffSource, 'staff.js'),
    transform(cssSource, {
      loader: 'css',
      minify: true,
      target: 'es2020',
      charset: 'utf8',
      legalComments: 'none',
      sourcemap: false,
    }),
  ]);
  const legal = { code: legalBundle.outputFiles[0].text };
  const legalName = `legal.${hash12(legal.code)}.min.js`;
  const legalPath = `/assets/${legalName}`;
  const admin = { code: adminBundle.outputFiles[0].text };
  const adminName = `admin-legacy.${hash12(admin.code)}.min.js`;
  const adminPath = `/assets/${adminName}`;
  const staff = { code: staffBundle.outputFiles[0].text };
  const staffName = `staff.${hash12(staff.code)}.min.js`;
  const staffPath = `/assets/${staffName}`;
  // app.js exports no globals and uses no inline handlers; an IIFE lets
  // esbuild safely mangle top-level names too, cutting parse size sharply.
  const appBundle = await bundleJs(
    coreSource.replaceAll('__LEGAL_ASSET_PATH__', legalPath).replaceAll('__ADMIN_ASSET_PATH__', adminPath).replaceAll('__STAFF_ASSET_PATH__', staffPath),
    'app.js',
  );
  const app = { code: appBundle.outputFiles[0].text };
  const appName = `app.${hash12(app.code)}.min.js`;
  const cssName = `styles.${hash12(css.code)}.min.css`;
  return {
    appSource,
    cssSource,
    legalSource,
    adminSource,
    staffSource,
    files: new Map([
      [appName, app.code],
      [legalName, legal.code],
      [adminName, admin.code],
      [staffName, staff.code],
      [cssName, css.code],
    ]),
    appPath: `/assets/${appName}`,
    legalPath,
    // v2 reads the same canonical legal chunk instead of copying the
    // legal text: the build publishes only its hashed path, and
    // --check fails if this generated pointer drifts from the chunk.
    v2LegalPathFile: `// Generated by scripts/build-web.mjs; do not edit.\nwindow.__ingobiaV2LegalPath = '${legalPath}';\n`,
    adminPath,
    staffPath,
    cssPath: `/assets/${cssName}`,
    // Assigned by cacheNameFor() once the normalized service worker and
    // every precached shell file are known.
    cacheName: '',
  };
}

function expectedIndex(html, build) {
  let cssRefs = 0;
  let appRefs = 0;
  const next = html
    .replace(/href="\/(?:assets\/styles\.[a-f0-9]{12}\.min\.css|styles\.css)"/g, () => {
      cssRefs += 1;
      return `href="${build.cssPath}"`;
    })
    .replace(/(href|src)="\/(?:assets\/app\.[a-f0-9]{12}\.min\.js|app\.js)"/g, (_match, attr) => {
      appRefs += 1;
      return `${attr}="${build.appPath}"`;
    });
  if (cssRefs !== 2 || appRefs !== 2) {
    throw new Error(`index.html must reference optimized CSS/JS twice each (preload + load); found CSS=${cssRefs}, JS=${appRefs}`);
  }
  return next;
}

const APP_ASSET_PLACEHOLDER = '/assets/app.__HASH__.min.js';
const CSS_ASSET_PLACEHOLDER = '/assets/styles.__HASH__.min.css';
const LEGAL_PLACEHOLDER = LEGAL_ASSET_PLACEHOLDER;
const ADMIN_PLACEHOLDER = ADMIN_ASSET_PLACEHOLDER;
const STAFF_PLACEHOLDER = STAFF_ASSET_PLACEHOLDER;

function normalizeAssetRefs(text) {
  return text
    // Root shell only: /v2/app.js and /v2/styles.css are their own files,
    // never the hashed legacy bundle, so a preceding path segment blocks it.
    .replace(/(?<![\w/-])\/(?:assets\/app\.[a-f0-9]{12}\.min\.js|app\.js)/g, APP_ASSET_PLACEHOLDER)
    .replace(/(?<![\w/-])\/(?:assets\/styles\.[a-f0-9]{12}\.min\.css|styles\.css)/g, CSS_ASSET_PLACEHOLDER)
    .replace(/\/(?:assets\/legal\.[a-f0-9]{12}\.min\.js|assets\/legal\.__HASH__\.min\.js)/g, LEGAL_PLACEHOLDER)
    .replace(/\/(?:assets\/admin-legacy\.[a-f0-9]{12}\.min\.js|assets\/admin-legacy\.__HASH__\.min\.js)/g, ADMIN_PLACEHOLDER)
    .replace(/\/(?:assets\/staff\.[a-f0-9]{12}\.min\.js|assets\/staff\.__HASH__\.min\.js)/g, STAFF_PLACEHOLDER);
}

function normalizedServiceWorker(sw) {
  return normalizeAssetRefs(sw).replace(/const CACHE = '[^']+';/, "const CACHE = '__CACHE__';");
}

function precacheShellPaths(normalizedSw) {
  const paths = [];
  for (const name of ['CORE_SHELL', 'OPTIONAL_SHELL']) {
    const match = normalizedSw.match(new RegExp(`const ${name} = \\[([^\\]]*)\\];`));
    if (!match) throw new Error(`sw.js must declare ${name} as a literal precache list`);
    paths.push(...[...match[1].matchAll(/'([^']+)'/g)].map((entry) => entry[1]));
  }
  if (!paths.length || paths.some((entry) => !entry.startsWith('/'))) {
    throw new Error('sw.js precache lists must contain absolute same-origin paths');
  }
  if (new Set(paths).size !== paths.length) {
    throw new Error('sw.js precache lists must not contain duplicate paths');
  }
  return paths;
}

function shellContent(shellPath, build, normalizedIndex) {
  if (shellPath === APP_ASSET_PLACEHOLDER) return build.files.get(path.basename(build.appPath));
  if (shellPath === CSS_ASSET_PLACEHOLDER) return build.files.get(path.basename(build.cssPath));
  if (shellPath === LEGAL_PLACEHOLDER) return build.files.get(path.basename(build.legalPath));
  if (shellPath === '/v2/legal-path.js') return build.v2LegalPathFile;
  if (shellPath === ADMIN_PLACEHOLDER) return build.files.get(path.basename(build.adminPath));
  if (shellPath === STAFF_PLACEHOLDER) return build.files.get(path.basename(build.staffPath));
  // SPA/legal routes are served the generated index shell (see
  // public/_redirects and the physical trust/account-deletion copies).
  if (['/', '/index.html', '/privacy', '/customer-terms', '/captain-guide', '/trust', '/account-deletion'].includes(shellPath)) {
    return normalizedIndex;
  }
  const file = path.resolve(publicDir, `.${shellPath}`);
  if (!file.startsWith(`${publicDir}${path.sep}`) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    throw new Error(`sw.js precaches ${shellPath}, but no matching public file exists`);
  }
  return fs.readFileSync(file);
}

// The cache name is a fingerprint of the whole offline shell, not just
// app/CSS: normalized service-worker logic + CORE/OPTIONAL lists, the
// generated app/CSS, the normalized index shell, and the bytes of every
// other precached file (manifest, icons, config/auth helpers). Changing
// only sw.js or only a shell file therefore produces a fresh cache, and
// --check fails until the build rewrites sw.js with that name.
function cacheNameFor(sw, indexExpected, build) {
  const normalizedSw = normalizedServiceWorker(sw);
  const normalizedIndex = normalizeAssetRefs(indexExpected);
  const hash = createHash('sha256');
  const add = (label, content) => {
    hash.update(label);
    hash.update('\0');
    hash.update(String(Buffer.byteLength(content)));
    hash.update('\0');
    hash.update(content);
    hash.update('\0');
  };
  add('app-path', build.appPath);
  add('css-path', build.cssPath);
  add('legal-path', build.legalPath);
  add('admin-path', build.adminPath);
  add('staff-path', build.staffPath);
  add('service-worker', normalizedSw);
  for (const shellPath of precacheShellPaths(normalizedSw)) {
    add(`shell:${shellPath}`, shellContent(shellPath, build, normalizedIndex));
  }
  return `ingobia-v18-${hash.digest('hex').slice(0, 8)}`;
}

function expectedServiceWorker(sw, build) {
  let cacheRefs = 0;
  let cssRefs = 0;
  let appRefs = 0;
  let legalRefs = 0;
  let adminRefs = 0;
  let staffRefs = 0;
  const next = sw
    .replace(/const CACHE = '[^']+';/, () => {
      cacheRefs += 1;
      return `const CACHE = '${build.cacheName}';`;
    })
    .replace(/'\/(?:assets\/styles\.[a-f0-9]{12}\.min\.css|styles\.css)'/g, () => {
      cssRefs += 1;
      return `'${build.cssPath}'`;
    })
    .replace(/'\/(?:assets\/app\.[a-f0-9]{12}\.min\.js|app\.js)'/g, () => {
      appRefs += 1;
      return `'${build.appPath}'`;
    })
    .replace(/'\/(?:assets\/legal\.[a-f0-9]{12}\.min\.js|assets\/legal\.__HASH__\.min\.js)'/g, () => {
      legalRefs += 1;
      return `'${build.legalPath}'`;
    })
    .replace(/'\/(?:assets\/admin-legacy\.[a-f0-9]{12}\.min\.js|assets\/admin-legacy\.__HASH__\.min\.js)'/g, () => {
      adminRefs += 1;
      return `'${build.adminPath}'`;
    })
    .replace(/'\/(?:assets\/staff\.[a-f0-9]{12}\.min\.js|assets\/staff\.__HASH__\.min\.js)'/g, () => {
      staffRefs += 1;
      return `'${build.staffPath}'`;
    });
  if (cacheRefs !== 1 || cssRefs !== 1 || appRefs !== 1 || legalRefs !== 1 || adminRefs !== 1 || staffRefs !== 1) {
    throw new Error(`sw.js must reference optimized CSS/JS/legal/admin/staff once each; found cache=${cacheRefs}, CSS=${cssRefs}, JS=${appRefs}, legal=${legalRefs}, admin=${adminRefs}, staff=${staffRefs}`);
  }
  return next;
}

// Every generated-looking file in public/assets/ is build output: the
// current hashed pair plus any stale hashed pair, source map, or temp
// file left by an earlier build/publish. Build mode deletes all but
// the current assets; --check fails listing them. This matters because
// manifest publishing only adds/updates files, so old hashed assets
// accumulate in the repo and used to fail CI as "stale" forever.
function generatedAssetNames() {
  if (!fs.existsSync(assetsDir)) return [];
  return fs.readdirSync(assetsDir)
    .filter((name) => /^(?:(?:app|legal|admin-legacy|staff)\..+\.min\.js|styles\..+\.min\.css)(?:\.map)?$/.test(name)
      || name.endsWith('.tmp'))
    .sort();
}

function report(build) {
  const rows = [
    ['app.js (critical core)', build.appSource, build.files.get(path.basename(build.appPath)), build.appPath],
    ['legal.js (lazy)', build.legalSource, build.files.get(path.basename(build.legalPath)), build.legalPath],
    ['admin-legacy.js (lazy)', build.adminSource, build.files.get(path.basename(build.adminPath)), build.adminPath],
    ['staff.js (lazy)', build.staffSource, build.files.get(path.basename(build.staffPath)), build.staffPath],
    ['styles.css', build.cssSource, build.files.get(path.basename(build.cssPath)), build.cssPath],
  ];
  for (const [label, before, after, servedPath] of rows) {
    const beforeRaw = Buffer.byteLength(before);
    const afterRaw = Buffer.byteLength(after);
    const beforeGzip = gzipBytes(before);
    const afterGzip = gzipBytes(after);
    const pct = ((1 - afterGzip / beforeGzip) * 100).toFixed(1);
    console.log(`${label}: ${beforeRaw} -> ${afterRaw} bytes; gzip ${beforeGzip} -> ${afterGzip} bytes (-${pct}%) at ${servedPath}`);
  }
  const beforeGzip = gzipBytes(build.appSource) + gzipBytes(build.cssSource);
  // Critical = core app + styles only; legal/admin/staff chunks are lazy/optional
  // and reported separately above, never counted as first-open weight.
  const afterGzip = gzipBytes(build.files.get(path.basename(build.appPath)))
    + gzipBytes(build.files.get(path.basename(build.cssPath)));
  console.log(`total app+styles gzip: ${beforeGzip} -> ${afterGzip} bytes (-${((1 - afterGzip / beforeGzip) * 100).toFixed(1)}%)`);
}

const build = await optimized();
for (const code of build.files.values()) {
  if (code.includes('sourceMappingURL')) throw new Error('source maps must not be published');
}

const indexPath = path.join(publicDir, 'index.html');
const v2LegalPathPath = path.join(publicDir, 'v2', 'legal-path.js');
const swPath = path.join(publicDir, 'sw.js');
// Physical shells make direct load/refresh/share of these public routes
// independent of Pages SPA rewrite/canonicalisation behaviour. They are
// exact copies of the generated root shell, so hashed assets cannot drift.
const routeShellPaths = ['trust', 'account-deletion'].map((route) => path.join(publicDir, route, 'index.html'));
const indexExpected = expectedIndex(fs.readFileSync(indexPath, 'utf8'), build);
const swSource = fs.readFileSync(swPath, 'utf8');
build.cacheName = cacheNameFor(swSource, indexExpected, build);
const swExpected = expectedServiceWorker(swSource, build);
const expectedNames = [...build.files.keys()].sort();

if (checkOnly) {
  const problems = [];
  if (fs.readFileSync(indexPath, 'utf8') !== indexExpected) problems.push('public/index.html does not reference the current optimized assets; run npm run build:web');
  if (fs.readFileSync(swPath, 'utf8') !== swExpected) problems.push('public/sw.js cache fingerprint/precache does not match the current service worker and shell; run npm run build:web');
  if (!fs.existsSync(v2LegalPathPath) || fs.readFileSync(v2LegalPathPath, 'utf8') !== build.v2LegalPathFile) {
    problems.push('public/v2/legal-path.js is missing or stale; run npm run build:web');
  }
  for (const routeShellPath of routeShellPaths) {
    if (!fs.existsSync(routeShellPath) || fs.readFileSync(routeShellPath, 'utf8') !== indexExpected) {
      problems.push(`${path.relative(root, routeShellPath)} is missing or stale; run npm run build:web`);
    }
  }
  const actualNames = generatedAssetNames();
  if (JSON.stringify(actualNames) !== JSON.stringify(expectedNames)) {
    problems.push(`public/assets generated files are stale (old hashed assets accumulate when publishing only adds files): expected ${expectedNames.join(', ')}, found ${actualNames.join(', ') || 'none'}; run npm run build:web to clean them`);
  }
  for (const [name, code] of build.files) {
    const file = path.join(assetsDir, name);
    if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== code) problems.push(`public/assets/${name} is missing or stale`);
  }
  if (fs.existsSync(assetsDir) && fs.readdirSync(assetsDir).some((name) => name.endsWith('.map'))) {
    problems.push('public/assets must not contain source maps');
  }
  if (problems.length) {
    console.error(problems.join('\n'));
    process.exit(1);
  }
  console.log('optimized web assets are current');
  report(build);
} else {
  fs.mkdirSync(assetsDir, { recursive: true });
  for (const [name, code] of build.files) {
    const file = path.join(assetsDir, name);
    const temp = `${file}.tmp`;
    fs.writeFileSync(temp, code);
    fs.renameSync(temp, file);
  }
  for (const name of generatedAssetNames()) {
    if (!build.files.has(name)) fs.rmSync(path.join(assetsDir, name));
  }
  fs.writeFileSync(indexPath, indexExpected);
  for (const routeShellPath of routeShellPaths) {
    fs.mkdirSync(path.dirname(routeShellPath), { recursive: true });
    fs.writeFileSync(routeShellPath, indexExpected);
  }
  fs.writeFileSync(swPath, swExpected);
  fs.writeFileSync(v2LegalPathPath, build.v2LegalPathFile);
  report(build);
}
