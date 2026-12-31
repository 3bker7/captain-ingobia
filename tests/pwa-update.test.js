'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');

function shellPaths(sw) {
  const paths = [];
  for (const name of ['CORE_SHELL', 'OPTIONAL_SHELL']) {
    const match = sw.match(new RegExp(`const ${name} = \\[([^\\]]*)\\];`));
    assert.ok(match, `${name} is a literal list`);
    paths.push(...[...match[1].matchAll(/'([^']+)'/g)].map((entry) => entry[1]));
  }
  return paths;
}

async function runInstall(failingPaths) {
  const listeners = {};
  const attempted = [];
  const context = {
    console,
    URL,
    Response,
    fetch: async () => new Response('', { status: 504 }),
    caches: {
      open: async () => ({
        add: async (shellPath) => {
          attempted.push(shellPath);
          if (failingPaths.has(shellPath)) throw new Error(`precache failed: ${shellPath}`);
        },
      }),
      keys: async () => [],
      match: async () => null,
    },
  };
  context.self = {
    addEventListener: (type, handler) => { listeners[type] = handler; },
    location: { origin: 'https://ingobia.pages.dev' },
    clients: { claim: async () => {} },
    skipWaiting: async () => {},
  };
  vm.runInNewContext(read('public/sw.js'), context, { filename: 'sw.js' });
  let installPromise;
  listeners.install({ waitUntil: (promise) => { installPromise = promise; } });
  const activate = () => {
    let activatePromise;
    listeners.activate({ waitUntil: (promise) => { activatePromise = promise; } });
    return activatePromise;
  };
  return { attempted, installPromise, activate };
}

test('PWA install waits for the critical shell only; optional fills after activation', async () => {
  const sw = read('public/sw.js');
  assert.match(sw, /Promise\.all\(CORE_SHELL\.map/);
  assert.doesNotMatch(sw, /allSettled\(OPTIONAL_SHELL/);
  const installBlock = sw.slice(sw.indexOf("addEventListener('install'"), sw.indexOf("addEventListener('message'"));
  assert.doesNotMatch(installBlock, /OPTIONAL_SHELL/, 'install never touches the optional shell');
  const [core, optional] = ['CORE_SHELL', 'OPTIONAL_SHELL'].map((name) => {
    const match = sw.match(new RegExp(`const ${name} = \\[([^\\]]*)\\];`));
    return [...match[1].matchAll(/'([^']+)'/g)].map((entry) => entry[1]);
  });
  for (const required of ['/index.html', '/api-config.js', '/firebase-config.js', '/google-auth.js']) {
    assert.ok(core.includes(required), `${required} is core`);
  }
  assert.ok(core.some((entry) => /^\/assets\/app\.[a-f0-9]{12}\.min\.js$/.test(entry)), 'hashed app is core');
  assert.ok(core.some((entry) => /^\/assets\/styles\.[a-f0-9]{12}\.min\.css$/.test(entry)), 'hashed styles are core');
  assert.ok(optional.some((entry) => /^\/assets\/legal\.[a-f0-9]{12}\.min\.js$/.test(entry)), 'lazy legal chunk is optional, not core');
  assert.ok(optional.some((entry) => /^\/assets\/admin-legacy\.[a-f0-9]{12}\.min\.js$/.test(entry)), 'lazy admin chunk is optional, not core');
  assert.ok(!core.some((entry) => /legal|admin-legacy/.test(entry)), 'lazy chunks never block install');
  assert.ok(optional.includes('/manifest.webmanifest'));
  assert.ok(optional.includes('/icon-512.png'));
  assert.ok(!core.includes('/'), 'root shell is not precached twice');

  const coreFailure = await runInstall(new Set(['/google-auth.js']));
  await assert.rejects(coreFailure.installPromise, /precache failed: \/google-auth\.js/);

  const optionalFailure = await runInstall(new Set(['/icon-512.png', '/privacy']));
  await optionalFailure.installPromise;
  assert.deepEqual(optionalFailure.attempted, core, 'install attempted the critical shell only');
  await optionalFailure.activate();
  // Optional precache runs behind activation, one file at a time; give
  // the background loop a tick to finish, failures included.
  for (let i = 0; i < 50 && optionalFailure.attempted.length < core.length + optional.length; i++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.deepEqual(optionalFailure.attempted, [...core, ...optional]);
});

test('cache fingerprint covers service-worker logic and every shell file', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-pwa-build-'));
  try {
    fs.mkdirSync(path.join(temp, 'scripts'), { recursive: true });
    fs.mkdirSync(path.join(temp, 'public'), { recursive: true });
    fs.copyFileSync(path.join(root, 'scripts/build-web.mjs'), path.join(temp, 'scripts/build-web.mjs'));
    fs.symlinkSync(path.join(root, 'node_modules'), path.join(temp, 'node_modules'), 'dir');
    fs.writeFileSync(path.join(temp, 'public/app.js'), "console.log('ingobia');\n");
    fs.writeFileSync(path.join(temp, 'public/styles.css'), 'body{margin:0}\n');
    fs.writeFileSync(path.join(temp, 'public/index.html'), [
      '<link rel="preload" href="/styles.css" as="style">',
      '<link rel="stylesheet" href="/styles.css">',
      '<link rel="preload" href="/app.js" as="script">',
      '<script src="/app.js" defer></script>',
      '',
    ].join('\n'));
    const sw = read('public/sw.js');
    fs.writeFileSync(path.join(temp, 'public/sw.js'), sw);
    for (const shellPath of shellPaths(sw)) {
      if (shellPath.startsWith('/assets/')
        || ['/', '/index.html', '/privacy', '/customer-terms', '/captain-guide', '/trust', '/account-deletion'].includes(shellPath)) continue;
      const file = path.join(temp, 'public', shellPath.slice(1));
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, `shell:${shellPath}\n`);
    }

    const build = (args = []) => execFileSync(process.execPath, ['scripts/build-web.mjs', ...args], {
      cwd: temp,
      encoding: 'utf8',
    });
    const cacheName = () => fs.readFileSync(path.join(temp, 'public/sw.js'), 'utf8')
      .match(/const CACHE = '([^']+)'/)[1];

    build();
    const initial = cacheName();
    assert.match(initial, /^ingobia-v18-[a-f0-9]{8}$/);
    build(['--check']);

    // Service-worker-only change: app/CSS are untouched.
    fs.appendFileSync(path.join(temp, 'public/sw.js'), '\n// update policy tweak\n');
    assert.throws(() => build(['--check']), /cache fingerprint\/precache/);
    build();
    const afterSwChange = cacheName();
    assert.notEqual(afterSwChange, initial, 'sw.js-only change gets a fresh cache');

    // Shell-file-only change: sw.js logic/list and app/CSS are untouched.
    fs.appendFileSync(path.join(temp, 'public/manifest.webmanifest'), ' ');
    assert.throws(() => build(['--check']), /cache fingerprint\/precache/);
    build();
    assert.notEqual(cacheName(), afterSwChange, 'shell-file-only change gets a fresh cache');
    build(['--check']);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('manifest, HTML, and app theme colors are unified', () => {
  const manifest = JSON.parse(read('public/manifest.webmanifest'));
  const index = read('public/index.html');
  const app = read('public/app.js');
  assert.equal(manifest.theme_color, '#f7f3ea');
  assert.equal(manifest.background_color, '#f7f3ea');
  assert.match(index, /<meta name="theme-color" media="\(prefers-color-scheme: light\)" content="#f7f3ea">/);
  assert.match(index, /<meta name="theme-color" media="\(prefers-color-scheme: dark\)" content="#121a18">/);
  assert.match(index, /ms\[i\]\.content=t==='dark'\?'#121a18':'#f7f3ea'/);
  assert.match(app, /meta\.content = resolved === 'dark' \? '#121a18' : '#f7f3ea'/);
});

class ElementMock {
  constructor(tagName) {
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.listeners = {};
    this.dataset = {};
    this.style = {};
    this.attributes = {};
    this.classList = { add() {}, remove() {} };
    this.className = '';
    this.textContent = '';
    this.innerHTML = '';
    this.disabled = false;
    this.removed = false;
    this.firstElementChild = null;
  }

  append(...children) { this.children.push(...children); }
  appendChild(child) { this.children.push(child); return child; }
  addEventListener(type, handler) { this.listeners[type] = handler; }
  click() { return this.listeners.click?.({ target: this }); }
  setAttribute(name, value) { this.attributes[name] = value; }
  remove() { this.removed = true; }
  focus() {}
  querySelector() { return null; }
}

function jsonResponse(data) {
  return {
    ok: true,
    status: 200,
    headers: { get: () => 'application/json' },
    json: async () => data,
  };
}

function runApp(config = {}, options = {}) {
  const appEl = new ElementMock('div');
  const toastEl = new ElementMock('div');
  const body = new ElementMock('body');
  const env = {
    formControls: [],
    disabledActions: [],
    disabledSubmit: null,
    busyElement: null,
    reloads: 0,
  };
  const storageData = new Map();
  const storage = {
    getItem: (key) => (storageData.has(key) ? storageData.get(key) : null),
    setItem: (key, value) => storageData.set(key, String(value)),
    removeItem: (key) => storageData.delete(key),
  };
  const worker = {
    state: 'installed',
    messages: [],
    listeners: {},
    addEventListener(type, handler) { this.listeners[type] = handler; },
    postMessage(message) { this.messages.push(message); },
  };
  const registration = {
    waiting: worker,
    installing: null,
    listeners: {},
    addEventListener(type, handler) { this.listeners[type] = handler; },
  };
  const serviceWorker = {
    controller: {},
    listeners: {},
    addEventListener(type, handler) { this.listeners[type] = handler; },
    register: async () => registration,
  };
  const document = {
    body,
    activeElement: null,
    hidden: false,
    documentElement: { dataset: { theme: 'light' }, style: {} },
    getElementById: (id) => (id === 'app' ? appEl : id === 'toast' ? toastEl : null),
    querySelector: (selector) => {
      if (selector === '[aria-busy="true"]') return env.busyElement;
      if (selector === 'form button[disabled]') return env.disabledSubmit;
      return null;
    },
    querySelectorAll: (selector) => {
      if (selector.startsWith('form input')) return env.formControls;
      if (selector === '[data-action][disabled]') return env.disabledActions;
      return [];
    },
    createElement: (tagName) => new ElementMock(tagName),
    addEventListener() {},
  };
  const windowListeners = {};
  const location = {
    pathname: '/',
    search: '',
    hostname: 'ingobia.pages.dev',
    protocol: 'https:',
    reload() { env.reloads += 1; },
  };
  const window = {
    location,
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener: (type, handler) => { windowListeners[type] = handler; },
    dispatchEvent() {},
    scrollTo() {},
    isSecureContext: true,
    CAPTAIN_INGOBIA_API_BASE: 'https://api.example',
    ...(options.native ? { Capacitor: { isNativePlatform: () => true } } : {}),
  };
  const context = {
    console,
    document,
    window,
    location,
    navigator: { onLine: true, userAgent: 'Android Mobile', maxTouchPoints: 5, serviceWorker },
    localStorage: storage,
    sessionStorage: storage,
    history: { pushState() {} },
    fetch: async (url) => jsonResponse(String(url).includes('/api/rankings/') ? { rankings: [] } : String(url).includes('/api/config') ? config : {}),
    URLSearchParams,
    FormData: class {},
    CSS: { escape: (value) => String(value) },
    CustomEvent: class { constructor(type) { this.type = type; } },
    crypto: require('node:crypto').webcrypto,
    AbortController,
    setTimeout: (fn, ms, ...args) => {
      const timer = setTimeout(fn, ms, ...args);
      timer.unref?.();
      return timer;
    },
    clearTimeout,
    setInterval: () => 1,
    clearInterval() {},
    confirm: () => false,
  };
  context.globalThis = context;
  const hook = '\n;globalThis.__pwaTest = { state, registerServiceWorker, showPwaUpdate, applyPwaUpdate, pwaUpdateBlocked, installPromptEligible, deferInstallPrompt, clientUpdateMode, refreshClientUpdatePolicy, flushDraftsForUpdate, androidUpdate, updateBanner, INSTALL_DEFER_MS, UPDATE_DEFER_MS };';
  vm.runInNewContext(read('public/app.js') + hook, context, { filename: 'app.js' });
  return {
    ...context.__pwaTest,
    env,
    body,
    toastEl,
    worker,
    registration,
    serviceWorker,
    windowListeners,
    storageData,
    banner: () => body.children.find((child) => child.className === 'pwa-update-banner' && !child.removed),
  };
}

const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
};

test('update button defers during unsaved/sensitive work, then activates and reloads once', async () => {
  const app = runApp();
  await flush();
  await app.registerServiceWorker();
  const banner = app.banner();
  assert.ok(banner, 'waiting worker shows an update banner outside #app');
  const [, applyButton, dismissButton] = banner.children;
  assert.equal(applyButton.textContent, 'تحديث الآن');
  assert.equal(dismissButton.textContent, 'بعدين');
  assert.equal(app.worker.messages.length, 0, 'showing the banner does not activate the update');
  assert.equal(app.env.reloads, 0);

  app.state.supportNewSending = true;
  assert.equal(app.pwaUpdateBlocked(), true);
  applyButton.click();
  assert.equal(app.worker.messages.length, 0, 'sensitive operation blocks activation');
  assert.match(app.toastEl.textContent, /خلّص اللي بتكتبه أو العملية الحالية/);

  app.state.supportNewSending = false;
  app.env.formControls = [{ type: 'text', tagName: 'INPUT', value: 'كتابة لسه ما اتحفظتش', defaultValue: '' }];
  applyButton.click();
  assert.equal(app.worker.messages.length, 0, 'unsaved form input blocks activation');
  assert.equal(app.banner(), banner, 'banner stays for a later explicit update');

  app.env.formControls = [];
  applyButton.click();
  assert.deepEqual(app.worker.messages.map((message) => message.type), ['SKIP_WAITING']);
  assert.equal(applyButton.disabled, true);
  assert.equal(applyButton.textContent, 'بنحدّث…');
  applyButton.click();
  assert.equal(app.worker.messages.length, 1, 'double click cannot activate twice');

  app.serviceWorker.listeners.controllerchange();
  app.serviceWorker.listeners.controllerchange();
  assert.equal(app.env.reloads, 1, 'controllerchange reloads exactly once after consent');
});

test('controllerchange from another tab does not reload until this tab consents; optional dismiss defers a day', async () => {
  const app = runApp();
  await flush();
  await app.registerServiceWorker();
  const banner = app.banner();
  assert.ok(banner);
  app.serviceWorker.listeners.controllerchange();
  assert.equal(app.env.reloads, 0, 'external activation must not interrupt this tab');
  banner.children[1].click();
  assert.equal(app.env.reloads, 1, 'explicit consent reloads onto the already-active update');
  assert.equal(app.worker.messages.length, 0);

  const dismissed = runApp();
  await flush();
  await dismissed.registerServiceWorker();
  const dismissedBanner = dismissed.banner();
  assert.ok(dismissedBanner);
  const beforeDismiss = Date.now();
  dismissedBanner.children[2].click();
  assert.equal(dismissedBanner.removed, true);
  assert.ok(dismissed.state.updateDeferredUntil >= beforeDismiss + dismissed.UPDATE_DEFER_MS);
  assert.equal(Number(dismissed.storageData.get('ingobia_update_deferred_until')), dismissed.state.updateDeferredUntil);
  dismissed.showPwaUpdate(dismissed.worker);
  assert.equal(dismissed.banner(), undefined, 'optional update stays deferred for a day');
  dismissed.state.updateDeferredUntil = Date.now() - 1;
  dismissed.showPwaUpdate(dismissed.worker);
  assert.ok(dismissed.banner(), 'optional update returns after the deferral day');
  assert.equal(dismissed.worker.messages.length, 0);
});


test('install prompt waits for a completed order or third use and defers 30 days', async () => {
  const app = runApp();
  await flush();
  app.state.installPrompt = { prompt() {}, userChoice: Promise.resolve({ outcome: 'dismissed' }) };
  app.state.installVisits = 1;
  app.state.myOrders = [];
  app.state.installDeferredUntil = 0;
  assert.equal(app.installPromptEligible(), false, 'never on first open');
  app.state.installVisits = 2;
  assert.equal(app.installPromptEligible(), false, 'not on second use without a completed order');
  app.state.myOrders = [{ id: 'done', status: 'completed' }];
  assert.equal(app.installPromptEligible(), true, 'eligible after a completed order');
  app.state.myOrders = [];
  app.state.installVisits = 3;
  assert.equal(app.installPromptEligible(), true, 'eligible on third use');
  const now = Date.now();
  assert.equal(app.deferInstallPrompt(now), now + app.INSTALL_DEFER_MS);
  assert.equal(app.INSTALL_DEFER_MS, 30 * 24 * 60 * 60 * 1000);
  assert.equal(Number(app.storageData.get('ingobia_install_deferred_until')), now + app.INSTALL_DEFER_MS);
  assert.equal(app.installPromptEligible(now + app.INSTALL_DEFER_MS - 1), false);
  assert.equal(app.installPromptEligible(now + app.INSTALL_DEFER_MS), true);
});

test('server floor makes the update required with no dismiss; drafts and active order survive applying it', async () => {
  const app = runApp({ clientUpdate: { latestVersion: '2.0', minimumSupportedVersion: '2.0' } });
  await flush();
  assert.equal(app.clientUpdateMode(), 'required');
  await app.registerServiceWorker();
  const banner = app.banner();
  assert.ok(banner, 'required update banner shows');
  assert.equal(banner.children.length, 2, 'required banner has no dismiss button');
  assert.equal(banner.children[1].textContent, 'حدّث دلوقتي');
  app.state.myOrders = [{ id: 'active-1', status: 'en_route_customer' }];
  app.state.draft = { ...app.state.draft, details: 'مسودة طلب محفوظة' };
  app.state.supportNewDraft = { subject: 'مشكلة', body: 'مسودة دعم محفوظة', category: 'general', orderId: '' };
  app.state.user = { id: 'user-1', role: 'customer' };
  await banner.children[1].click();
  assert.deepEqual(app.worker.messages.map((message) => message.type), ['SKIP_WAITING']);
  assert.match(app.storageData.get('ingobia_order_draft'), /مسودة طلب محفوظة/);
  assert.match(app.storageData.get('ingobia_support_new_draft'), /مسودة دعم محفوظة/);
  assert.equal(app.state.myOrders[0].status, 'en_route_customer', 'active order is untouched');
  app.serviceWorker.listeners.controllerchange();
  assert.equal(app.env.reloads, 1);
  assert.match(app.storageData.get('ingobia_order_draft'), /مسودة طلب محفوظة/, 'draft remains after reload trigger');
});

test('required update while offline keeps drafts and does not reload or pretend', async () => {
  const app = runApp({ clientUpdate: { latestVersion: '2.0', minimumSupportedVersion: '2.0' } });
  await flush();
  app.state.online = false;
  app.state.draft = { ...app.state.draft, details: 'مسودة قبل الانقطاع' };
  app.refreshClientUpdatePolicy();
  const banner = app.banner();
  assert.ok(banner, 'required banner is known from server policy even before a waiting worker');
  assert.equal(await app.applyPwaUpdate(), false);
  assert.equal(app.env.reloads, 0);
  assert.match(app.toastEl.textContent, /النت قطع/);
  assert.match(app.storageData.get('ingobia_order_draft'), /مسودة قبل الانقطاع/);
});

test('android required floor ignores dismissal; optional update defers instead of vanishing forever', async () => {
  const app = runApp({}, { native: true });
  await flush();
  app.state.config = { androidApp: { latestVersionCode: 5, latestVersionName: '1.4', minimumSupportedVersionCode: 5, downloadUrl: 'https://ingobia.pages.dev/download/captain-ingobia.apk' } };
  app.state.updateDismissedVersion = 5;
  app.state.updateDeferredUntil = Date.now() + app.UPDATE_DEFER_MS;
  assert.equal(app.androidUpdate().required, true, 'server floor overrides a previous dismissal');
  assert.doesNotMatch(app.updateBanner(), /dismiss-update/, 'required android banner has no dismiss');
  assert.match(app.updateBanner(), /لازم تحدّث انجوبيا عشان تكمل/);
  app.state.config.androidApp.minimumSupportedVersionCode = 4;
  assert.equal(app.androidUpdate(), null, 'optional android update stays deferred for the day');
  app.state.updateDeferredUntil = Date.now() - 1;
  assert.equal(app.androidUpdate().required, false, 'optional android update returns after deferral');
  assert.match(app.updateBanner(), /dismiss-update/);
});
