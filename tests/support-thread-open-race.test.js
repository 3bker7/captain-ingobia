'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const appSource = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');

function deferred() {
  let resolve; let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function jsonResponse(data, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => 'application/json' },
    json: async () => data,
  };
}

function threadPayload(id) {
  return {
    thread: { id, subject: `محادثة ${id}`, status: 'open', category: 'general' },
    messages: [{ id: `${id}-1`, body: `رسالة ${id}`, createdAt: '2026-12-31T10:00:00.000Z' }],
    messagesPagination: {
      latestCursor: `${id}-1`, olderCursor: null, hasOlder: false,
      canViewInternalNotes: false,
    },
    cannedReplies: [],
  };
}

// Runs the real public/app.js in a VM with a controlled fetch, so the
// ordering below is the production openSupportThread code path, not a
// reimplementation. A test hook appended to the source exposes the
// module-scope state/functions the assertions need.
function runApp() {
  const calls = [];
  const pending = new Map();
  const fetchImpl = (url, options = {}) => {
    const pathName = String(url).replace(/^https:\/\/api\.example/, '');
    calls.push({ path: pathName, method: options.method || 'GET' });
    if (pathName === '/api/config') return Promise.resolve(jsonResponse({}));
    if (pathName === '/api/rankings/captains') return Promise.resolve(jsonResponse({ rankings: [] }));
    if (pathName.endsWith('/read')) return Promise.resolve(jsonResponse({}));
    const gate = deferred();
    pending.set(pathName, gate);
    return gate.promise;
  };
  const appEl = { innerHTML: '', firstElementChild: null, classList: { add() {}, remove() {} }, style: {}, dataset: {}, focus() {} };
  const toastEl = { textContent: '', classList: { add() {}, remove() {} } };
  const storageData = new Map();
  const storage = {
    getItem: (key) => (storageData.has(key) ? storageData.get(key) : null),
    setItem: (key, value) => storageData.set(key, String(value)),
    removeItem: (key) => storageData.delete(key),
  };
  const document = {
    getElementById: (id) => (id === 'app' ? appEl : id === 'toast' ? toastEl : null),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    documentElement: { dataset: { theme: 'light' }, style: {} },
    activeElement: null,
    body: {},
    hidden: false,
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
    console, document, window, location: window.location,
    navigator: { onLine: true, userAgent: 'Android Mobile', maxTouchPoints: 5 },
    localStorage: storage, sessionStorage: storage,
    history: { pushState() {} }, fetch: fetchImpl,
    URLSearchParams, FormData: class {}, CSS: { escape: (s) => String(s) },
    CustomEvent: class { constructor(type) { this.type = type; } },
    crypto: require('node:crypto').webcrypto, AbortController,
    // Unref'd timers: the app's 20s home poll must not hold the test
    // process open after the assertions are done.
    setTimeout: (fn, ms, ...args) => { const timer = setTimeout(fn, ms, ...args); timer.unref?.(); return timer; },
    clearTimeout, setInterval: () => 1, clearInterval() {},
    confirm: () => false,
  };
  context.globalThis = context;
  const hook = '\n;globalThis.__supportRaceTest = { state, openSupportThread, setView, adoptAuthResult, invalidateSupportThreadOpen };';
  vm.runInNewContext(appSource + hook, context, { filename: 'app.js' });
  return { ...context.__supportRaceTest, calls, pending, windowListeners };
}

const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
};
const readCalls = (calls) => calls.filter((c) => c.path.endsWith('/read')).map((c) => c.path);

test('openSupportThread race: slow A, fast B — B wins and only B is marked read', async () => {
  const env = runApp();
  await flush();
  env.state.user = { id: 'user-1', name: 'عميل', role: 'customer', capabilities: [] };
  env.state.view = 'support';
  env.state.supportThreads = [];

  const openA = env.openSupportThread('A');
  const openB = env.openSupportThread('B');
  assert.deepEqual(
    env.calls.filter((c) => c.path.startsWith('/api/support/threads/')).map((c) => c.path),
    ['/api/support/threads/A', '/api/support/threads/B'],
    'both opens are issued, A first',
  );

  // B answers first and applies.
  env.pending.get('/api/support/threads/B').resolve(jsonResponse(threadPayload('B')));
  assert.equal(await openB, true, 'newest open applies');
  assert.equal(env.state.supportThread.id, 'B');
  assert.deepEqual(env.state.supportMessages.map((m) => m.id), ['B-1']);
  assert.deepEqual(readCalls(env.calls), ['/api/support/threads/B/read']);

  // A answers late: discarded whole — no thread/messages swap, no read,
  // no error, and B's loading state is untouched.
  env.pending.get('/api/support/threads/A').resolve(jsonResponse(threadPayload('A')));
  assert.equal(await openA, false, 'stale open reports not applied');
  assert.equal(env.state.supportThread.id, 'B', 'late A must not replace B');
  assert.deepEqual(env.state.supportMessages.map((m) => m.id), ['B-1']);
  assert.deepEqual(readCalls(env.calls), ['/api/support/threads/B/read'], 'A is never marked read');
  assert.equal(env.state.supportError, '');
  assert.equal(env.state.supportLoading, false);
});

test('openSupportThread race: leaving support discards the late response and its read', async () => {
  const env = runApp();
  await flush();
  env.state.user = { id: 'user-1', name: 'عميل', role: 'customer', capabilities: [] };
  env.state.view = 'support';
  env.state.supportThreads = [];

  const openB = env.openSupportThread('B');
  env.pending.get('/api/support/threads/B').resolve(jsonResponse(threadPayload('B')));
  assert.equal(await openB, true);

  const openC = env.openSupportThread('C');
  env.setView('home');
  env.pending.get('/api/support/threads/C').resolve(jsonResponse(threadPayload('C')));
  assert.equal(await openC, false, 'open abandoned by navigation is stale');
  assert.equal(env.state.supportThread.id, 'B', 'late C must not resurrect after leaving');
  assert.deepEqual(env.state.supportMessages.map((m) => m.id), ['B-1'], 'displayed thread stays intact');
  assert.deepEqual(readCalls(env.calls), ['/api/support/threads/B/read'], 'C is never marked read');
});

test('openSupportThread race: account switch discards the previous account response', async () => {
  const env = runApp();
  await flush();
  env.state.user = { id: 'user-1', name: 'عميل', role: 'customer', capabilities: [] };
  env.state.view = 'support';
  env.state.supportThreads = [];

  const openA = env.openSupportThread('A');
  await env.adoptAuthResult({ user: { id: 'user-2', name: 'حساب تاني', role: 'customer', capabilities: [] } });
  env.pending.get('/api/support/threads/A').resolve(jsonResponse(threadPayload('A')));
  assert.equal(await openA, false, 'previous account open is stale');
  assert.equal(env.state.supportThread, null, 'previous account thread must not land');
  assert.equal(env.state.supportMessages.length, 0);
  assert.deepEqual(readCalls(env.calls), [], 'no read receipt for the previous account');

  // The new account can still open normally afterwards.
  const openB = env.openSupportThread('B');
  env.pending.get('/api/support/threads/B').resolve(jsonResponse(threadPayload('B')));
  assert.equal(await openB, true);
  assert.equal(env.state.supportThread.id, 'B');
  assert.deepEqual(readCalls(env.calls), ['/api/support/threads/B/read']);
});

test('openSupportThread race: stale error does not overwrite the current thread', async () => {
  const env = runApp();
  await flush();
  env.state.user = { id: 'user-1', name: 'عميل', role: 'customer', capabilities: [] };
  env.state.view = 'support';
  env.state.supportThreads = [];

  const openA = env.openSupportThread('A');
  const openB = env.openSupportThread('B');
  env.pending.get('/api/support/threads/B').resolve(jsonResponse(threadPayload('B')));
  assert.equal(await openB, true);
  env.pending.get('/api/support/threads/A').resolve(jsonResponse({ error: 'x' }, 500));
  // Transient-5xx safe retry (design v2): one quiet retry, also fails.
  await new Promise((resolve) => setTimeout(resolve, 800));
  env.pending.get('/api/support/threads/A').resolve(jsonResponse({ error: 'x' }, 500));
  assert.equal(await openA, false);
  assert.equal(env.state.supportThread.id, 'B');
  assert.equal(env.state.supportError, '', 'stale failure must not surface');
  assert.equal(env.state.supportLoading, false);
});
