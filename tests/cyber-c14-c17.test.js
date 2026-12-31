'use strict';
// C-14..C-17 regressions (docs/security-audit-2026-12-31/cyber-api.md):
// login CSRF nonce gate, CSP mirror/hash/meta, CI build/deploy split,
// service-worker allowlist + profile-cache TTL/401 clearing.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const app = read('public/app.js');

// ---------- app.js VM harness (same shape as google-return.test.js) ----------
function storage(initial = {}) {
  const m = new Map(Object.entries(initial));
  return { map: m, getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function runApp({ search = '', local = {}, session = {}, fetchHandler, signOut } = {}) {
  const appEl = { innerHTML: '', classList: { add() {}, remove() {} }, style: {}, dataset: {}, focus() {} };
  const toastEl = { textContent: '', classList: { add() {}, remove() {} }, setAttribute() {} };
  const localStorage = storage(local);
  const sessionStorage = storage(session);
  const calls = [];
  const document = {
    getElementById: (id) => (id === 'app' ? appEl : id === 'toast' ? toastEl : null),
    querySelector: () => null, querySelectorAll: () => [], addEventListener() {},
    documentElement: { dataset: { theme: 'light' }, style: {} }, activeElement: null, body: {}, hidden: false,
  };
  const location = { pathname: '/', search, hostname: 'ingobia.pages.dev', protocol: 'https:',
    href: `https://ingobia.pages.dev/${search}`, reload() {} };
  const window = { location, matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener() {}, scrollTo() {}, CAPTAIN_INGOBIA_API_BASE: 'https://api.example',
    ingobiaGoogleRedirectToken: async () => 'firebase-token',
    ingobiaGoogleSignOut: signOut || (async () => {}) };
  const history = { pushState() {}, replaceState(_s, _t, url) {
    const u = new URL(url, 'https://ingobia.pages.dev');
    location.pathname = u.pathname; location.search = u.search; location.href = u.href;
  } };
  const user = { id: 'u1', name: 'احمد', role: 'customer', baseRole: 'customer',
    grantedRoles: ['customer'], needsPhone: false, needsGender: false, gender: 'male',
    verificationStatus: 'not_required' };
  const fetch = async (url, options = {}) => {
    calls.push({ url, options });
    if (fetchHandler) {
      const handled = await fetchHandler(url, options);
      if (handled) return handled;
    }
    let data = {};
    if (url.endsWith('/api/config')) data = { feeTiers: [] };
    else if (url.endsWith('/api/auth/google')) data = { token: 'session-token', user, points: null };
    else if (url.endsWith('/api/me')) data = { user, points: null, notifications: [], unreadNotifications: 0 };
    else if (url.includes('/api/orders/mine')) data = { orders: [] };
    return { ok: true, status: 200,
      headers: { get: (h) => (h.toLowerCase() === 'content-type' ? 'application/json' : null) },
      json: async () => data };
  };
  // Unref app timers (45s profile poll etc.) so they cannot hold the test
  // process open; the sleeps below keep the loop alive while they matter.
  const appSetTimeout = (fn, ms, ...args) => { const t = setTimeout(fn, ms, ...args); t.unref?.(); return t; };
  const context = { console, document, window, location,
    navigator: { onLine: true, userAgent: 'Android Mobile', maxTouchPoints: 5 },
    localStorage, sessionStorage, history, fetch, URL, URLSearchParams,
    FormData: class {}, CSS: { escape: (s) => String(s) },
    crypto: crypto.webcrypto, AbortController,
    setTimeout: appSetTimeout, clearTimeout, setInterval: () => 1, clearInterval() {},
    confirm: () => false };
  context.globalThis = context;
  vm.runInNewContext(app, context, { filename: 'app.js' });
  await sleep(120);
  return { appEl, localStorage, sessionStorage, calls, location };
}
const jsonError = (status, code) => ({ ok: false, status,
  headers: { get: (h) => (h.toLowerCase() === 'content-type' ? 'application/json' : null) },
  json: async () => ({ code, error: 'x' }) });
function storedPending(role = 'customer', startedAt = Date.now()) {
  const nonce = 'a'.repeat(32);
  return { attemptId: `${startedAt}-${nonce}`, nonce, startedAt, stage: 'redirecting', role, pendingCreate: false };
}

// ---------- C-14 ----------
test('C-14: crafted Google URL alone exchanges nothing (login CSRF)', async () => {
  const r = await runApp({ search: `?googleAuth=${Date.now()}-${'b'.repeat(32)}&googleRole=captain&googlePendingCreate=1` });
  assert.equal(r.calls.some((c) => c.url.endsWith('/api/auth/google')), false);
  assert.equal(r.localStorage.map.get('ingobia_token'), undefined);
  assert.doesNotMatch(r.location.search, /googleAuth/, 'foreign marker stripped');
});

test('C-14: URL marker mismatching the stored nonce is ignored, stored attempt kept', async () => {
  const pending = storedPending();
  const r = await runApp({
    search: `?googleAuth=${Date.now()}-${'c'.repeat(32)}&googleRole=captain`,
    local: { ingobia_google_pending: JSON.stringify(pending) },
  });
  assert.equal(r.calls.some((c) => c.url.endsWith('/api/auth/google')), false);
  assert.equal(r.localStorage.map.get('ingobia_google_pending'), JSON.stringify(pending),
    'real stored attempt survives a crafted link');
});

test('C-14: stored nonce + matching marker exchanges; role from storage, not URL', async () => {
  const pending = storedPending('customer');
  const r = await runApp({
    search: `?googleAuth=${pending.attemptId}&googleRole=captain`,
    local: { ingobia_google_pending: JSON.stringify(pending) },
  });
  const exchange = r.calls.find((c) => c.url.endsWith('/api/auth/google'));
  assert.ok(exchange, 'exchange runs for the stored attempt');
  assert.equal(JSON.parse(exchange.options.body).role, 'customer');
});

test('C-14: nonce is secure-random; persistence explicit; signOut wired into session end', () => {
  assert.match(app, /crypto\.getRandomValues\(bytes\)/);
  assert.doesNotMatch(app, /attemptId: `\$\{Date\.now\(\)\}-\$\{Math\.random/);
  const googleAuth = read('public/google-auth.js');
  assert.match(googleAuth, /setPersistence\(auth, browserLocalPersistence\)/);
  const clear = app.slice(app.indexOf('async function clearSessionLocal()'));
  assert.match(clear.slice(0, 4000), /await signOutFirebaseLocal\(\)/);
  assert.match(app, /action === 'google-cancel'[\s\S]{0,200}signOutFirebaseLocal/);
});

// ---------- C-15 ----------
test('C-15: inline-script CSP hash is computed and matches every policy copy', () => {
  const index = read('public/index.html');
  const inline = [...index.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.equal(inline.length, 1, 'exactly one inline script (theme boot)');
  const hash = crypto.createHash('sha256').update(inline[0]).digest('base64');
  const headersCsp = read('public/_headers').match(/Content-Security-Policy: (.+)/)[1].trim();
  assert.ok(headersCsp.includes(`'sha256-${hash}'`), '_headers hash matches computed');
  const server = read('src/server.js');
  assert.ok(server.includes(`'sha256-${hash}'`), 'Node WEB_CSP hash matches computed');
  const firebase = JSON.parse(read('firebase.json'));
  const mirror = firebase.hosting.headers.find((h) => h.source === '**');
  assert.ok(mirror, 'firebase.json has a ** header rule');
  const mirrorMap = Object.fromEntries(mirror.headers.map((h) => [h.key, h.value]));
  // Mirror equals the Cloudflare /* block, header for header.
  const pagesBlock = read('public/_headers').split('\n\n')[0];
  for (const line of pagesBlock.split('\n').slice(1)) {
    const [key, ...rest] = line.trim().split(': ');
    assert.equal(mirrorMap[key], rest.join(': '), `firebase mirror: ${key}`);
  }
  assert.equal(mirrorMap['Content-Security-Policy'], headersCsp);
  // Meta CSP for the native shell: same policy minus meta-inexpressible parts.
  const meta = index.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/);
  assert.ok(meta, 'index.html carries a CSP meta for native');
  const expectedMeta = headersCsp.split(';').map((d) => d.trim())
    .filter((d) => d && !d.startsWith('frame-ancestors') && d !== 'upgrade-insecure-requests')
    .join('; ');
  assert.equal(meta[1], expectedMeta);
  // Route shells are exact copies, so they carry the meta too.
  for (const shell of ['public/trust/index.html', 'public/account-deletion/index.html']) {
    assert.equal(read(shell), index, `${shell} is the generated shell`);
  }
});

// ---------- C-16 ----------
function jobSection(workflow, job) {
  const start = workflow.indexOf(`\n  ${job}:\n`);
  assert.ok(start >= 0, `job ${job} exists`);
  const rest = workflow.slice(start + 1);
  const next = rest.slice(1).search(/\n  [a-z][a-z-]*:\n/);
  return next < 0 ? rest : rest.slice(0, next + 1);
}
test('C-16: deploy workflows split build (no secrets) from deploy (no install)', () => {
  for (const file of ['deploy-cloudflare-pages.yml', 'deploy-firebase-hosting.yml']) {
    const workflow = read(`.github/workflows/${file}`);
    const build = jobSection(workflow, 'build');
    const deploy = jobSection(workflow, 'deploy');
    assert.match(deploy, /needs: build/, file);
    assert.match(deploy, /environment: production/, file);
    assert.doesNotMatch(build, /environment: production/, `${file}: build has no environment`);
    assert.doesNotMatch(build, /\$\{\{\s*secrets\./, `${file}: build job sees no secrets`);
    assert.match(build, /npm ci/, `${file}: install happens in build`);
    assert.doesNotMatch(deploy, /npm ci/, `${file}: deploy job installs nothing`);
    assert.match(build, /npm audit --audit-level=high/, `${file}: audit in deploy workflow build`);
    assert.match(build, /npm audit --prefix worker --audit-level=high/, file);
    assert.match(build, /upload-artifact@[0-9a-f]{40} # v/, file);
    assert.match(deploy, /download-artifact@[0-9a-f]{40} # v/, file);
    assert.match(deploy, /sha256sum -c .*\.sha256/, `${file}: artifact checksum verified in deploy`);
  }
  const cloudflare = read('.github/workflows/deploy-cloudflare-pages.yml');
  assert.match(cloudflare, /worker\/package-lock\.json/, 'artifact carries the Worker lockfile');
  // Wrangler pinned everywhere it runs, one version across deploy + backup.
  const versions = [...cloudflare.matchAll(/wranglerVersion: '([0-9.]+)'/g)].map((m) => m[1]);
  assert.ok(versions.length >= 4 && new Set(versions).size === 1, `wrangler pinned: ${versions}`);
  assert.match(read('scripts/backup-d1.sh'), new RegExp(`wrangler@${versions[0].replaceAll('.', '\\.')}\\b`));
  assert.doesNotMatch(read('scripts/backup-d1.sh'), /npx --yes wrangler(?!@)/);
});
test('C-16: every checkout in every workflow drops persisted credentials', () => {
  for (const file of fs.readdirSync(path.join(root, '.github/workflows'))) {
    const workflow = read(`.github/workflows/${file}`);
    const checkouts = workflow.match(/uses: actions\/checkout@/g) || [];
    const persisted = workflow.match(/persist-credentials: false/g) || [];
    assert.equal(persisted.length, checkouts.length, `${file}: ${checkouts.length} checkouts`);
    for (const line of workflow.split('\n').filter((l) => l.includes('uses:'))) {
      assert.match(line, /@[0-9a-f]{40} # v/, `${file}: unpinned action ${line.trim()}`);
    }
  }
});

// ---------- C-17 service worker ----------
function runServiceWorker() {
  const listeners = {};
  const store = new Map(); // url -> response-ish
  const cache = {
    add: async (p) => store.set(`https://ingobia.pages.dev${p}`, { ok: true, type: 'basic', body: p, clone() { return this; } }),
    put: async (key, res) => store.set(String(key), res),
    match: async (key) => store.get(String(key)) || undefined,
    keys: async () => [...store.keys()].map((url) => ({ url })),
    delete: async (key) => store.delete(key.url || String(key)),
  };
  const fetchCalls = [];
  const context = {
    console, URL, Response, setTimeout, clearTimeout,
    fetch: async (request) => {
      fetchCalls.push(request.url);
      return { ok: true, type: 'basic', body: `fresh:${request.url}`, clone() { return { ...this }; } };
    },
    caches: {
      open: async () => cache,
      keys: async () => ['ingobia-test'],
      delete: async () => true,
      match: async (key) => store.get(String(key)) || undefined,
    },
  };
  context.self = {
    addEventListener: (type, handler) => { listeners[type] = handler; },
    location: { origin: 'https://ingobia.pages.dev' },
    clients: { claim: async () => {} },
    skipWaiting: async () => {},
  };
  vm.runInNewContext(read('public/sw.js'), context, { filename: 'sw.js' });
  const dispatch = async (url, mode = 'cors') => {
    let responded = null;
    const waits = [];
    listeners.fetch({ request: { method: 'GET', url, mode },
      respondWith: (p) => { responded = p; }, waitUntil: (p) => waits.push(p) });
    const response = responded ? await responded : null;
    await Promise.allSettled(waits);
    return { handled: Boolean(responded), response };
  };
  return { store, dispatch, fetchCalls };
}

test('C-17: SW caches allowlisted paths only, query stripped from keys', async () => {
  const sw = runServiceWorker();
  const icon = await sw.dispatch('https://ingobia.pages.dev/icon.svg?v=random1');
  assert.equal(icon.handled, true);
  await sw.dispatch('https://ingobia.pages.dev/icon.svg?v=random2');
  assert.deepEqual([...sw.store.keys()], ['https://ingobia.pages.dev/icon.svg'],
    'query variants collapse to one entry');
  const other = await sw.dispatch('https://ingobia.pages.dev/some-random-page.js?x=1');
  assert.equal(other.handled, false, 'non-allowlisted path is never intercepted/cached');
  const api = await sw.dispatch('https://ingobia.pages.dev/api/me');
  assert.equal(api.handled, false);
});

test('C-17: auth/config helpers are network-first (fix lands first visit)', async () => {
  const sw = runServiceWorker();
  sw.store.set('https://ingobia.pages.dev/google-auth.js',
    { ok: true, type: 'basic', body: 'stale', clone() { return this; } });
  const res = await sw.dispatch('https://ingobia.pages.dev/google-auth.js');
  assert.match(res.response.body, /^fresh:/, 'network copy wins over cached');
  assert.match(sw.store.get('https://ingobia.pages.dev/google-auth.js').body, /^fresh:/);
});

test('C-17: cache is capped and trimming never evicts the core shell', async () => {
  const sw = runServiceWorker();
  const core = ['/index.html', '/api-config.js', '/firebase-config.js', '/google-auth.js'];
  for (const p of core) sw.store.set(`https://ingobia.pages.dev${p}`, { ok: true, type: 'basic', clone() { return this; } });
  for (let i = 0; i < 90; i++) {
    sw.store.set(`https://ingobia.pages.dev/assets/app.${String(i).padStart(12, '0')}.min.js`,
      { ok: true, type: 'basic', clone() { return this; } });
  }
  await sw.dispatch('https://ingobia.pages.dev/icon.svg');
  assert.ok(sw.store.size <= 80, `capped at 80, got ${sw.store.size}`);
  for (const p of core) assert.ok(sw.store.has(`https://ingobia.pages.dev${p}`), `core kept: ${p}`);
});

test('C-17: native never registers a SW and removes stale registrations/caches', () => {
  const register = app.slice(app.indexOf('function registerServiceWorker()'));
  const block = register.slice(0, register.indexOf('function whenIdle'));
  assert.match(block, /if \(isNativeClient\(\)\)/);
  assert.match(block, /getRegistrations/);
  assert.match(block, /unregister/);
  assert.match(block, /startsWith\('ingobia-'\)/);
});

// ---------- C-17 profile cache ----------
const profileWrapper = (savedAt) => JSON.stringify({ savedAt, profile: {
  id: 'u1', name: 'احمد', role: 'customer', baseRole: 'customer',
  grantedRoles: ['customer'], fareCreditBalance: 55 } });
const meFails = async (url) => (url.endsWith('/api/me') ? jsonError(500, 'service_unavailable') : null);

test('C-17: expired profile cache does not paint; fresh cache still restores instantly', async () => {
  const expired = await runApp({
    local: { ingobia_token: 't', ingobia_profile_cache: profileWrapper(Date.now() - 25 * 60 * 60 * 1000) },
    fetchHandler: meFails,
  });
  assert.doesNotMatch(expired.appEl.innerHTML, /احمد/, 'expired cache never paints a name');
  assert.equal(expired.localStorage.map.get('ingobia_profile_cache'), undefined, 'expired cache purged');
  const fresh = await runApp({
    local: { ingobia_token: 't', ingobia_profile_cache: profileWrapper(Date.now()) },
    fetchHandler: meFails,
  });
  assert.ok(fresh.localStorage.map.get('ingobia_profile_cache'), 'fresh cache retained through a transient failure');
  assert.match(fresh.appEl.innerHTML, /طلبك دلوقتي/, 'fresh cache restores the signed-in home instantly');
});

test('C-17+C-14: definitive 401 clears profile/token and signs Firebase out', async () => {
  let signOuts = 0;
  const r = await runApp({
    local: { ingobia_token: 't', ingobia_google_used: '1',
      ingobia_profile_cache: profileWrapper(Date.now()) },
    signOut: async () => { signOuts += 1; },
    fetchHandler: async (url) => {
      if (url.endsWith('/api/me')) return jsonError(401, 'authentication_required');
      if (url.endsWith('/api/auth/refresh')) return jsonError(401, 'session_revoked');
      return null;
    },
  });
  assert.equal(r.localStorage.map.get('ingobia_profile_cache'), undefined);
  assert.equal(r.localStorage.map.get('ingobia_token'), undefined);
  assert.equal(signOuts, 1, 'Firebase signed out with the app session');
  assert.doesNotMatch(r.appEl.innerHTML, /احمد/);
});
