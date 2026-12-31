'use strict';

/*
 * Device/browser matrix, local only (docs/security-audit-2026-12-31/
 * device-matrix.md). The real public/app.js runs in the VM/mini-DOM
 * harness; there is no layout, no Brave, no phone here, so width and
 * safe-area are CSS/viewport contracts and everything else is rendered
 * behaviour. Nothing in this file proves a real device.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { launchApp } = require('./helpers/e2e-harness');

const root = path.join(__dirname, '..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');
const heading = (ui) => ui.document.querySelector('#main-content h1')?.textContent || '';

test('standalone PWA: Android Back walks internal screens one by one, never exits the journey', async () => {
  const ui = launchApp({ base: 'http://127.0.0.1:9', width: 360, standalone: true });
  await ui.settle(500);
  assert.equal(heading(ui), 'انجوبيا');
  assert.doesNotMatch(ui.text(), /تثبيت انجوبيا/, 'installed app never offers to install itself');

  // Three screens deep inside one journey.
  const journey = [['create', /عايز إيه؟/], ['trust', /الثقة والأمان/], ['privacy', /سياسة الخصوصية/]];
  for (const [view, expected] of journey) {
    ui.document.querySelector(`[data-view="${view}"]`).click();
    await ui.settle(250);
    assert.match(heading(ui), expected, `${view} rendered`);
  }
  assert.equal(ui.history.length, 4, 'every internal screen is a history entry');

  // Back returns one screen at a time; the first Back must not leave.
  for (const expected of [/الثقة والأمان/, /عايز إيه؟/, /^انجوبيا$/]) {
    assert.equal(ui.history.back(), true, 'back stays inside the app');
    await ui.settle(200);
    assert.match(heading(ui), expected);
  }
  assert.equal(ui.history.forward(), true);
  await ui.settle(200);
  assert.match(heading(ui), /عايز إيه؟/, 'forward restores the next screen');
});

test('safe-area covers all four edges; 320-430 widths keep reflow contracts', async () => {
  const css = read('public/styles.css');
  const index = read('public/index.html');
  assert.match(index, /viewport-fit=cover/);
  for (const edge of ['top', 'bottom', 'left', 'right']) {
    assert.match(css, new RegExp(`env\\(safe-area-inset-${edge}`), `safe-area ${edge} used`);
  }
  assert.match(css, /\.topbar\{[^}]*padding-top:calc\(10px \+ env\(safe-area-inset-top/);
  assert.match(css, /\.bottom-nav\{[^}]*env\(safe-area-inset-bottom/);
  assert.match(css, /html,body\{max-width:100%;overflow-x:clip\}/, 'page never scrolls sideways');
  assert.match(css, /@media\(max-width:430px\)/);
  assert.match(css, /@media\(max-width:340px\)/);
  const wideFixed = [...css.matchAll(/(?:^|[;{])\s*(?:min-)?width:(\d+)px/g)]
    .map((match) => Number(match[1])).filter((width) => width > 320);
  assert.deepEqual(wideFixed, [620], 'only the data table is wider than 320px (it becomes cards)');

  for (const width of [320, 360, 390, 430]) {
    const ui = launchApp({ base: 'http://127.0.0.1:9', width });
    await ui.settle(400);
    assert.deepEqual(ui.audit(`guest@${width}`), [], `guest home clean at ${width}px`);
    ui.document.querySelector('[data-view="create"]').click();
    await ui.settle(200);
    assert.deepEqual(ui.audit(`create@${width}`), [], `create clean at ${width}px`);
    assert.match(heading(ui), /عايز إيه؟/);
  }
});

test('installed vs browser storage: separate storage is a separate sign-in, never promised otherwise', async () => {
  // Same browser profile (shared storage): preferences survive reopening.
  const profile = new Map([['ingobia_theme', 'dark']]);
  const tab = launchApp({ base: 'http://127.0.0.1:9', width: 360, storage: profile });
  await tab.settle(400);
  assert.equal(tab.storage.get('ingobia_theme'), 'dark');

  // Installed copy with its own storage (iOS model): starts as guest and
  // the install copy never claims the browser sign-in/draft carries over.
  const installed = launchApp({ base: 'http://127.0.0.1:9', width: 360, standalone: true });
  await installed.settle(400);
  assert.equal(installed.storage.get('ingobia_theme'), undefined, 'no shared storage assumed');
  assert.equal(installed.storage.get('ingobia_token'), undefined, 'no session assumed');
  const app = read('public/app.js');
  assert.doesNotMatch(app, /دخولك هيتنقل|مسودتك هتتنقل|هتلاقي نفسك داخل حسابك/,
    'install copy must not promise storage carry-over');
});

test('long-lived standalone session re-checks for a PWA update on return, throttled', async () => {
  let updateChecks = 0;
  const registration = {
    waiting: null,
    installing: null,
    addEventListener() {},
    update: async () => { updateChecks += 1; },
  };
  const serviceWorker = {
    controller: {},
    register: async () => registration,
    addEventListener() {},
  };
  const ui = launchApp({
    base: 'http://127.0.0.1:9', width: 360, standalone: true, serviceWorker,
  });
  await ui.settle(900);
  assert.equal(updateChecks, 0, 'registration itself is the launch check');

  // Returning to the foreground after hours must look for a new shell;
  // before this, only relaunching ever did.
  ui.advanceClock(2 * 60 * 60 * 1000); // two hours in the background
  ui.document.hidden = false;
  ui.document.dispatchEvent({ type: 'visibilitychange' });
  await ui.settle(100);
  assert.equal(updateChecks, 1, 'foreground return re-checks for an update');

  // Throttle: repeated returns / reconnects inside the hour do not spam.
  ui.document.dispatchEvent({ type: 'visibilitychange' });
  ui.context.dispatchEvent({ type: 'online' });
  await ui.settle(100);
  assert.equal(updateChecks, 1, 'update checks are throttled to hourly');
});

test('offline navigation serves the cached shell, never a white screen; API is not intercepted', async () => {
  const listeners = {};
  const shell = new Response('<!doctype html><title>انجوبيا</title>', {
    status: 200, headers: { 'content-type': 'text/html' },
  });
  const context = {
    console, URL, Response, setTimeout,
    fetch: async () => { throw new Error('offline'); },
    caches: {
      open: async () => ({ add: async () => {}, put: async () => {}, keys: async () => [] }),
      keys: async () => [],
      delete: async () => true,
      match: async (key) => (String(key).endsWith('/index.html') ? shell : null),
    },
  };
  context.self = {
    addEventListener: (type, handler) => { listeners[type] = handler; },
    location: { origin: 'https://ingobia.pages.dev' },
    clients: { claim: async () => {} },
    skipWaiting: async () => {},
  };
  vm.runInNewContext(read('public/sw.js'), context, { filename: 'sw.js' });

  let navigationResponse;
  listeners.fetch({
    request: { method: 'GET', mode: 'navigate', url: 'https://ingobia.pages.dev/' },
    respondWith: (promise) => { navigationResponse = promise; },
    waitUntil: () => {},
  });
  const response = await navigationResponse;
  assert.equal(response.status, 200);
  assert.match(await response.text(), /انجوبيا/, 'cached shell renders offline');

  let intercepted = false;
  listeners.fetch({
    request: { method: 'GET', mode: 'cors', url: 'https://ingobia.pages.dev/api/config' },
    respondWith: () => { intercepted = true; },
    waitUntil: () => {},
  });
  assert.equal(intercepted, false, 'API traffic is never served from cache');
});

test('Brave shields assumptions: same-origin API/auth, no cross-site cookie dependence', async () => {
  const apiConfig = read('public/api-config.js');
  assert.match(apiConfig, /isNativeShell[\s\S]*?: \(isLocalDev \? override : ''\)/,
    'web API base is same-origin (empty), so shields blocking cross-site cookies cannot break refresh');
  const googleAuth = read('public/google-auth.js');
  assert.match(googleAuth, /location\.hostname === 'ingobia\.pages\.dev' \? location\.hostname/,
    'Google auth handler is same-domain, not a third-party storage dependency');
  assert.ok(fs.existsSync(path.join(root, 'functions/api/[[path]].js')),
    'same-origin /api proxy exists');
  const index = read('public/index.html');
  assert.match(index, /connect-src 'self'/, 'CSP allows same-origin API under shields');

  // In-app browsers (where Google sign-in genuinely cannot complete)
  // warn with a copy-link path instead of a dead button.
  const ui = launchApp({
    base: 'http://127.0.0.1:9',
    width: 360,
    userAgent: 'Mozilla/5.0 (Linux; Android 13) WhatsApp/2.24',
  });
  await ui.settle(500);
  ui.document.querySelector('[data-view="profile"]').click();
  await ui.settle(300);
  assert.match(ui.text(), /افتح انجوبيا في Chrome قبل تسجيل Google/);
  assert.match(ui.text(), /نسخ رابط انجوبيا/);
});
