'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const flush = async () => {
  for (let i = 0; i < 8; i++) await new Promise((resolve) => setImmediate(resolve));
};

function runGoogleServicesCheck(contents) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-google-services-'));
  const file = path.join(dir, 'google-services.json');
  if (contents !== null) fs.writeFileSync(file, contents);
  try {
    return spawnSync(
      process.execPath,
      [path.join(root, 'scripts/check-android-google-services.mjs'), file],
      { cwd: root, encoding: 'utf8' },
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('Android release google-services gate fails missing, invalid, and package mismatch without echoing config values', () => {
  const missing = runGoogleServicesCheck(null);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /google-services\.json is missing/);

  const invalid = runGoogleServicesCheck('{not-json-with-fake-key-123');
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /not valid JSON/);
  assert.doesNotMatch(invalid.stderr, /fake-key-123/);

  const mismatch = runGoogleServicesCheck(JSON.stringify({
    project_info: { project_id: 'someone-else', project_number: '123' },
    client: [{
      client_info: { android_client_info: { package_name: 'com.example.other' } },
      api_key: [{ current_key: 'fake-key-must-not-print' }],
    }],
  }));
  assert.equal(mismatch.status, 1);
  assert.match(mismatch.stderr, /no Android client for com\.captainingobia\.app/);
  assert.doesNotMatch(mismatch.stderr, /fake-key-must-not-print|someone-else/);

  const valid = runGoogleServicesCheck(JSON.stringify({
    client: [{
      client_info: { android_client_info: { package_name: 'com.captainingobia.app' } },
      api_key: [{ current_key: 'fake-key-must-not-print' }],
    }],
  }));
  assert.equal(valid.status, 0, valid.stderr);
  assert.match(valid.stdout, /google-services\.json OK for com\.captainingobia\.app/);
  assert.doesNotMatch(valid.stdout, /fake-key-must-not-print/);

  const gradle = read('android/app/build.gradle');
  const buildScript = read('scripts/build-android-apk.sh');
  assert.match(gradle, /googleServicesReleaseError/);
  assert.match(gradle, /task\.name\.toLowerCase\(\)\.contains\('release'\)/);
  assert.match(gradle, /throw new GradleException\("Android release blocked:/);
  assert.doesNotMatch(gradle, /google-services plugin not applied\. Push Notifications won't work/);
  assert.match(buildScript, /node scripts\/check-android-google-services\.mjs/);
  assert.ok(
    buildScript.indexOf('check-android-google-services') < buildScript.indexOf('npx cap sync android'),
    'release script validates Firebase config before Capacitor sync/build',
  );
});

function runNativeBridge(fetchQueue) {
  const pluginListeners = {};
  const windowListeners = {};
  const timers = [];
  const intervals = [];
  const calls = [];
  const storageData = new Map([['ingobia_token', 'auth-a']]);
  const plugins = {
    PushNotifications: {
      addListener: async (name, handler) => { pluginListeners[name] = handler; },
      checkPermissions: async () => ({ receive: 'granted' }),
      requestPermissions: async () => ({ receive: 'granted' }),
      register: async () => {},
    },
    LocalNotifications: {
      addListener: async (name, handler) => { pluginListeners[name] = handler; },
      createChannel: async () => {},
      checkPermissions: async () => ({ display: 'granted' }),
      requestPermissions: async () => ({ display: 'granted' }),
      schedule: async () => {},
    },
    App: {
      addListener: async (name, handler) => { pluginListeners[name] = handler; },
      exitApp() {},
    },
  };
  const window = {
    Capacitor: {
      isNativePlatform: () => true,
      registerPlugin: (name) => plugins[name],
    },
    CAPTAIN_INGOBIA_API_BASE: 'https://api.example',
    addEventListener: (name, handler) => { windowListeners[name] = handler; },
    dispatchEvent() {},
  };
  const context = {
    console,
    window,
    document: {
      getElementById: () => null,
      querySelector: () => null,
      documentElement: {},
    },
    localStorage: {
      getItem: (key) => storageData.get(key) || null,
      setItem: (key, value) => storageData.set(key, String(value)),
      removeItem: (key) => storageData.delete(key),
    },
    location: { pathname: '/' },
    history: { back() {} },
    MutationObserver: class { observe() {} },
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
    fetch: async (url, options = {}) => {
      calls.push({ url: String(url), options });
      const next = fetchQueue.shift();
      if (!next) throw new Error('unexpected fetch');
      if (next instanceof Error) throw next;
      return next;
    },
    setTimeout: (fn, delay) => {
      const timer = { fn, delay, cleared: false, unref() {} };
      timers.push(timer);
      return timer;
    },
    clearTimeout: (timer) => { if (timer) timer.cleared = true; },
    setInterval: (...args) => { intervals.push(args); return intervals.length; },
    clearInterval() {},
  };
  context.globalThis = context;
  vm.runInNewContext(read('public/native-notifications.js'), context, { filename: 'native-notifications.js' });
  return { window, pluginListeners, windowListeners, timers, intervals, calls, storageData };
}

function registrationResponse(status, retryAfter = null) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => (name.toLowerCase() === 'retry-after' ? retryAfter : null) },
    json: async () => ({ device: { id: 'device-1' } }),
  };
}

test('FCM device registration backs off, honors Retry-After, and only a new account/token tries immediately', async () => {
  const env = runNativeBridge([
    registrationResponse(429, '120'),
    registrationResponse(500),
    new Error('offline'),
    registrationResponse(200),
    registrationResponse(200),
  ]);
  await flush();
  assert.equal(env.intervals.length, 0, 'no fixed-interval registration retry remains');

  await env.pluginListeners.registration({ value: 'fcm-token-1' });
  assert.equal(env.calls.length, 1);
  assert.equal(env.window.ingobiaNativeNotifications.status, 'server_pending');
  assert.equal(env.timers.at(-1).delay, 120_000, 'Retry-After wins over the 60s first backoff');

  await env.window.ingobiaNativeNotifications.reregister();
  env.windowListeners['ingobia:auth-changed']();
  await flush();
  assert.equal(env.calls.length, 1, 'same account/token cannot bypass backoff');

  env.storageData.set('ingobia_token', 'auth-b');
  env.windowListeners['ingobia:auth-changed']();
  await flush();
  assert.equal(env.calls.length, 2, 'account change rebinds immediately');
  assert.equal(env.calls[1].options.headers.Authorization, 'Bearer auth-b');
  assert.equal(env.timers.at(-1).delay, 60_000, 'new registration key starts its own backoff');

  env.timers.at(-1).fn();
  await flush();
  assert.equal(env.calls.length, 3);
  assert.equal(env.timers.at(-1).delay, 5 * 60_000, 'second failure backs off to five minutes');

  env.timers.at(-1).fn();
  await flush();
  assert.equal(env.calls.length, 4);
  assert.equal(env.window.ingobiaNativeNotifications.status, 'registered');

  await env.window.ingobiaNativeNotifications.reregister();
  assert.equal(env.calls.length, 4, 'successful registration is not resent');

  await env.pluginListeners.registration({ value: 'fcm-token-2' });
  assert.equal(env.calls.length, 5, 'rotated FCM token registers immediately');
  assert.match(env.calls[4].options.body, /fcm-token-2/);
});

test('FCM device registration backoff caps at thirty minutes and logout cancels the retry', async () => {
  const env = runNativeBridge([
    registrationResponse(500),
    registrationResponse(500),
    registrationResponse(500),
    registrationResponse(500),
    registrationResponse(500),
  ]);
  await flush();
  await env.pluginListeners.registration({ value: 'fcm-token' });
  const delays = [env.timers.at(-1).delay];
  for (let i = 0; i < 4; i++) {
    env.timers.at(-1).fn();
    await flush();
    delays.push(env.timers.at(-1).delay);
  }
  assert.deepEqual(delays, [60_000, 5 * 60_000, 15 * 60_000, 30 * 60_000, 30 * 60_000]);
  assert.equal(env.calls.length, 5, 'five failures over an hour-scale schedule, not every 15 seconds');

  const pendingRetry = env.timers.at(-1);
  env.window.ingobiaNativeNotifications.forgetLocal();
  assert.equal(pendingRetry.cleared, true, 'session end cancels the scheduled registration retry');
});

function deferred() {
  let resolve; let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function jsonResponse(data, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => (name.toLowerCase() === 'content-type' ? 'application/json' : null) },
    json: async () => data,
  };
}

test('foreground push event refreshes notifications/unread and coalesces bursts', async () => {
  const calls = [];
  const meRequests = [];
  const appEl = { innerHTML: '', firstElementChild: null, classList: { add() {}, remove() {} }, style: {}, dataset: {}, focus() {} };
  const toastEl = { textContent: '', classList: { add() {}, remove() {} } };
  const storageData = new Map();
  const storage = {
    getItem: (key) => storageData.get(key) || null,
    setItem: (key, value) => storageData.set(key, String(value)),
    removeItem: (key) => storageData.delete(key),
  };
  const windowListeners = {};
  const window = {
    location: { pathname: '/', search: '', hostname: 'ingobia.pages.dev', protocol: 'https:', reload() {} },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener: (type, handler) => { windowListeners[type] = handler; },
    dispatchEvent() {},
    scrollTo() {},
    isSecureContext: true,
    CAPTAIN_INGOBIA_API_BASE: 'https://api.example',
  };
  const context = {
    console,
    window,
    location: window.location,
    document: {
      getElementById: (id) => (id === 'app' ? appEl : id === 'toast' ? toastEl : null),
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener() {},
      documentElement: { dataset: { theme: 'light' }, style: {} },
      activeElement: null,
      body: {},
      hidden: false,
    },
    navigator: { onLine: true, userAgent: 'Android Mobile', maxTouchPoints: 5 },
    localStorage: storage,
    sessionStorage: storage,
    history: { pushState() {} },
    fetch: (url) => {
      const pathName = String(url).replace(/^https:\/\/api\.example/, '');
      calls.push(pathName);
      if (pathName === '/api/config') return Promise.resolve(jsonResponse({}));
      if (pathName === '/api/rankings/captains') return Promise.resolve(jsonResponse({ rankings: [] }));
      if (pathName === '/api/me') {
        const gate = deferred();
        meRequests.push(gate);
        return gate.promise;
      }
      return Promise.resolve(jsonResponse({}));
    },
    URLSearchParams,
    FormData: class {},
    CSS: { escape: (value) => String(value) },
    CustomEvent: class { constructor(type) { this.type = type; } },
    crypto: require('node:crypto').webcrypto,
    AbortController,
    setTimeout: (fn, ms, ...args) => { const timer = setTimeout(fn, ms, ...args); timer.unref?.(); return timer; },
    clearTimeout,
    setInterval: () => 1,
    clearInterval() {},
    confirm: () => false,
  };
  context.globalThis = context;
  const hook = '\n;globalThis.__pushRefreshTest = { state, refreshNotificationsFromPush };';
  vm.runInNewContext(read('public/app.js') + hook, context, { filename: 'app.js' });
  await flush();

  const { state } = context.__pushRefreshTest;
  state.user = { id: 'user-1', name: 'عميل', role: 'customer', capabilities: [] };
  state.token = 'auth-token';
  state.notifications = [];
  state.unreadNotifications = 0;
  assert.equal(typeof windowListeners['ingobia:push-received'], 'function');

  windowListeners['ingobia:push-received']();
  windowListeners['ingobia:push-received']();
  windowListeners['ingobia:push-received']();
  await flush();
  assert.equal(calls.filter((pathName) => pathName === '/api/me').length, 1, 'burst starts one refresh');

  meRequests[0].resolve(jsonResponse({
    user: state.user,
    points: null,
    notifications: [{ id: 'n1', title: 'تحديث', body: 'جديد', is_read: 0, created_at: new Date().toISOString() }],
    unreadNotifications: 1,
  }));
  await flush();
  assert.equal(state.unreadNotifications, 1);
  assert.equal(calls.filter((pathName) => pathName === '/api/me').length, 2, 'events during refresh queue one follow-up');

  meRequests[1].resolve(jsonResponse({
    user: state.user,
    points: null,
    notifications: [
      { id: 'n2', title: 'تحديث تاني', body: 'جديد', is_read: 0, created_at: new Date().toISOString() },
      { id: 'n1', title: 'تحديث', body: 'جديد', is_read: 0, created_at: new Date().toISOString() },
    ],
    unreadNotifications: 2,
  }));
  await flush();
  assert.equal(state.unreadNotifications, 2);
  assert.deepEqual(state.notifications.map((notification) => notification.id), ['n2', 'n1']);
});
