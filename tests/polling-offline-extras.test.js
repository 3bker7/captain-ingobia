'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const app = read('public/app.js');
const index = read('public/index.html');
const css = read('public/styles.css');
const headers = read('public/_headers');
const server = read('src/server.js');

test('polling stops offline and catches up immediately on reconnect', () => {
  // The plan itself refuses to exist while offline, so no timer is armed.
  assert.match(app, /function pollPlan\(\) \{\n  if \(!state\.user \|\| document\.hidden \|\| !state\.online \|\| navigator\.onLine === false\) return null;/);
  // A timer armed before the connection dropped is cancelled on offline,
  // and the tick re-checks before running.
  const offline = app.slice(app.indexOf("addEventListener('offline'"), app.indexOf("addEventListener('beforeinstallprompt'"));
  assert.match(offline, /state\.online = false;/);
  assert.match(offline, /clearTimeout\(pollTimer\); pollTimer = null;/);
  assert.match(app, /if \(pollInFlight \|\| document\.hidden \|\| !state\.online \|\| navigator\.onLine === false\) \{ schedulePolling\(\); return; \}/);
  // Reconnect runs the page poll at once (delay 0) instead of waiting out
  // the cadence, without also firing a duplicate full refresh.
  const online = app.slice(app.indexOf("addEventListener('online'"), app.indexOf("addEventListener('offline'"));
  assert.match(online, /if \(pollPlan\(\)\) schedulePolling\(0\);/);
  assert.match(online, /else refresh\(\)\.catch\(\(\) => \{\}\);/);
  // Support polling and push-driven refresh obey the same offline stop.
  assert.match(app, /if \(!state\.user \|\| document\.hidden \|\| !state\.online \|\| navigator\.onLine === false \|\| supportPollInFlight\) return true;/);
  assert.match(app, /if \(!state\.user \|\| !state\.online \|\| navigator\.onLine === false\) return Promise\.resolve\(false\);/);
});

test('extras load on screen entry, never on every poll cycle', () => {
  // Polls refresh only core lists.
  const pollOrders = app.slice(app.indexOf('async function pollOrders()'), app.indexOf('async function pollAccount()'));
  assert.match(pollOrders, /await loadOrders\(\{ extras: false \}\);/);
  assert.doesNotMatch(pollOrders, /loadOrders\(\)/);
  // Every extras fetch is gated on the extras flag and split per page:
  // passengers/addresses/recent-places/complaints/coupons each load only
  // on the pages that render them.
  assert.match(app, /const wantPassengers = isCustomer && \['create', 'profile', 'profilePassengers'\]\.includes\(view\);/);
  assert.match(app, /const wantAddresses = isCustomer && \['home', 'create', 'profile', 'profileAddresses'\]\.includes\(view\);/);
  assert.match(app, /const wantRecentPlaces = isCustomer && \['home', 'create'\]\.includes\(view\);/);
  assert.match(app, /extras && \['profile', 'profileData'\]\.includes\(view\)\n          \? api\('\/api\/me\/documents'\)/);
  assert.match(app, /const wantComplaints = extras && state\.user[^;]*view === 'myComplaints';/);
  assert.match(app, /const wantCoupons = extras && state\.user[^;]*\['profile', 'coupons'\]\.includes\(view\);/);
  // My orders load only on pages that render them; captain open orders
  // stay home/orders-scoped.
  assert.match(app, /const wantMine = \['home', 'orders', 'points'\]\.includes\(view\)/);
  assert.match(app, /wantMine \? api\('\/api\/orders\/mine\?limit=30'\)\.then\(\(data\) => \(\{ data \}\)\)\.catch\(\(error\) => \(\{ error \}\)\) : Promise\.resolve\(null\)/);
  // Boot renders the signed-in screen before page data lands.
  assert.doesNotMatch(app, /await loadOrders\(\)\.catch\(\(\) => \{\}\);\n  \} catch \(error\) \{ if \(!state\.user\)/);
  // Rankings fetch only on their own page, never at boot for a link.
  assert.match(app, /if \(view === 'rankings'\) loadRankings\(\)/);
  assert.match(app, /wantOpen && state\.user\.verificationStatus === 'verified'\n          \? api\('\/api\/orders\/open\?limit=30'\)/);
  // Entering a screen that renders extras loads them, for both roles.
  const ensure = app.slice(app.indexOf('function ensureViewData(view)'), app.indexOf('/* ----- Login sessions ----- */'));
  assert.match(ensure, /const EXTRAS_VIEWS = \['home', 'create', 'profile', 'profileData',\n    'profileAddresses', 'profilePassengers', 'myComplaints', 'coupons', 'myTrust'\];/);
  assert.match(ensure, /EXTRAS_VIEWS\.includes\(view\) && \['customer', 'captain'\]\.includes\(state\.user\.role\)/);
  assert.match(ensure, /loadOrders\(\{ extras: true \}\)/);
  // An extras request arriving while an extras-free poll runs queues a
  // follow-up instead of joining a fetch that would skip the extras;
  // same for a request scoped to another screen/section/role generation
  // (owner defect: «كل الطلبات» joined the admin-scoped load and the
  // list stayed empty until the poll).
  assert.match(app, /let loadOrdersInFlightExtras = false;/);
  assert.match(app, /const extrasCovered = !extras \|\| loadOrdersInFlightExtras;/);
  assert.match(app, /if \(extrasCovered && loadOrdersScope\(\) === loadOrdersInFlightScope\) return loadOrdersInFlight;/);
  assert.match(app, /loadOrdersQueued = loadOrdersInFlight\.catch\(\(\) => \{\}\)\.then\(\(\) => \{/);
  // Account/role switch mid-flight discards the previous context's
  // payload (generation + account + role, stronger than account alone).
  assert.match(app, /const roleContext = currentRoleContext\(\);/);
  assert.match(app, /if \(!isCurrentRoleContext\(roleContext\)\) return;/);
});

test('Arabic font is the system stack; Google Fonts is gone from shell and CSP', () => {
  for (const source of [index, css, headers, server]) {
    assert.doesNotMatch(source, /fonts\.googleapis\.com|fonts\.gstatic\.com/);
  }
  assert.doesNotMatch(index, /id="font-css"|rel="preload"[^>]*as="style"[^>]*fonts/);
  assert.match(css, /font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI","Noto Sans Arabic",Tahoma,Arial,sans-serif/);
  // CSP no longer allows font/style origins nothing uses anymore.
  assert.match(headers, /style-src 'self' 'unsafe-inline'; font-src 'self' data:;/);
  assert.match(server, /"style-src 'self' 'unsafe-inline'"/);
  assert.match(server, /"font-src 'self' data:"/);
});

test('critical shell gzip stays within the weak-phone budget', () => {
  const zlib = require('node:zlib');
  const sw = read('public/sw.js');
  const core = [...sw.match(/const CORE_SHELL = \[([^\]]*)\];/)[1]
    .matchAll(/'([^']+)'/g)].map((entry) => entry[1]);
  let total = 0;
  for (const shellPath of core) {
    const file = shellPath === '/index.html' ? 'public/index.html' : `public${shellPath}`;
    total += zlib.gzipSync(fs.readFileSync(path.join(root, file)), { level: 9 }).length;
  }
  // Legal/admin text ships as lazy chunks in the optional shell, so the
  // critical core stays within budget without deleting any function.
  // The budget fails loudly if the critical shell bloats again.
  assert.ok(total < 140 * 1024, `critical shell gzip ${total} bytes exceeds 140 KB budget`);
});
