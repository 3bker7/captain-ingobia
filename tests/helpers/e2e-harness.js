'use strict';

/*
 * Local E2E harness: the real public/app.js in node:vm + mini-DOM,
 * talking over real HTTP to a real local Node API server. No browser,
 * no layout, no phone claim — see docs/security-audit-2026-12-31/
 * e2e-performance.md for exactly what this does and does not prove.
 */

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { MiniDocument, MiniEvent, MiniFormData, accessibleName } = require('./mini-dom');

const root = path.join(__dirname, '..', '..');
const appSource = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');

const KNOWN_VIEWS = new Set([
  'home', 'auth', 'create', 'orders', 'points', 'rankings', 'profile',
  'admin', 'privacy', 'customerTerms', 'captainGuide', 'trust',
  'accountDeletion', 'profileData', 'profileAddresses',
  'profilePassengers', 'notifications', 'myComplaints', 'myTrust',
  'referral', 'coupons', 'helpPolicies', 'privacyData', 'support',
  'sessions', 'captainProfile', 'captainApplications',
]);
// Buttons wired by dataset key instead of data-action (click delegation
// checks these before [data-action]).
const DATASET_HANDLERS = [
  'registerRole', 'captainPreference', 'passengerPreset',
  'passengerGender', 'vehicleType', 'ordersFilter', 'captainOrderType',
  'captainOrderSort', 'orderType', 'fareOther', 'fareValue',
  'negotiatePlus', 'placeIndex', 'recentPlace',
];

function handledActions(source = appSource) {
  const handled = new Set();
  for (const match of source.matchAll(/action === '([^']+)'/g)) handled.add(match[1]);
  for (const match of source.matchAll(/\[((?:'[^']+',?\s*)+)\]\.includes\(action\)/g)) {
    for (const item of match[1].matchAll(/'([^']+)'/g)) handled.add(item[1]);
  }
  return handled;
}

function isHidden(el) {
  let node = el;
  while (node && node.nodeType === 1) {
    if (node.hasAttribute?.('hidden')) return true;
    if (node.classList?.contains('hidden')) return true;
    if (node.getAttribute?.('aria-hidden') === 'true') return true;
    node = node.parentElement;
  }
  return false;
}

/*
 * Audit one rendered screen for the failures source-regex tests cannot
 * see: duplicate ids, interactive elements with no accessible name, and
 * dead ends (a button/link whose action/view/href goes nowhere).
 */
function auditScreen(document, label, handled = handledActions()) {
  const problems = [];
  // The render error boundary is a dead end for the user even though it
  // has a retry button: any screen landing there is a confirmed defect.
  if ((document.body?.textContent || '').includes('حصلت مشكلة أثناء فتح الصفحة')) {
    problems.push(`${label}: render error boundary shown`);
  }
  const ids = new Map();
  for (const el of document.querySelectorAll('[id]')) {
    if (isHidden(el)) continue;
    ids.set(el.id, (ids.get(el.id) || 0) + 1);
  }
  for (const [id, count] of ids) {
    if (count > 1) problems.push(`${label}: duplicate id #${id} x${count}`);
  }
  const interactive = document.querySelectorAll('button,a[href],input,select,textarea,summary,[role="button"],[role="tab"],[role="switch"]');
  for (const el of interactive) {
    if (isHidden(el)) continue;
    if (el.tagName === 'INPUT' && el.type === 'hidden') continue;
    const name = accessibleName(el);
    const descriptor = `<${el.tagName.toLowerCase()}`
      + `${el.id ? ` #${el.id}` : ''}`
      + `${el.dataset?.action ? ` data-action="${el.dataset.action}"` : ''}`
      + `${el.dataset?.view ? ` data-view="${el.dataset.view}"` : ''}`
      + `${el.name ? ` name="${el.name}"` : ''}>`;
    if (!name) problems.push(`${label}: unnamed interactive ${descriptor}`);
    if (el.tagName === 'BUTTON' && el.classList?.contains('active')
      && !el.hasAttribute('aria-pressed') && !el.hasAttribute('aria-selected')
      && !el.hasAttribute('aria-current')) {
      problems.push(`${label}: active button without pressed/selected/current state ${descriptor} "${name}"`);
    }
    if (el.disabled) continue;
    if (el.tagName === 'A') {
      const href = el.getAttribute('href') || '';
      const view = el.dataset?.view;
      if (view && !KNOWN_VIEWS.has(view)) problems.push(`${label}: link to unknown view ${descriptor}`);
      else if (!view && !/^(https:\/\/|\/|#)/.test(href)) problems.push(`${label}: dead link ${descriptor} href="${href}"`);
      continue;
    }
    if (el.tagName !== 'BUTTON' && el.getAttribute('role') !== 'button') continue;
    const view = el.dataset?.view;
    const action = el.dataset?.action;
    if (view) {
      if (!KNOWN_VIEWS.has(view)) problems.push(`${label}: button to unknown view ${descriptor}`);
      continue;
    }
    if (action) {
      if (!handled.has(action)) problems.push(`${label}: dead button, no handler for ${descriptor}`);
      continue;
    }
    if (DATASET_HANDLERS.some((key) => el.dataset?.[key] !== undefined)) continue;
    if (el.type === 'submit' && el.form) continue;
    problems.push(`${label}: dead button with no action/view/submit ${descriptor} "${name}"`);
  }
  return problems;
}

function launchApp({ base, token = '', theme = '', width = 320, dark = false, standalone = false, userAgent = 'ingobia-mini-dom-e2e', storage: sharedStorage = null, online = true, serviceWorker = null, onboardingSeen = true, geolocation = null } = {}) {
  const document = new MiniDocument();
  if (dark || theme === 'dark') {
    document.documentElement.dataset.theme = 'dark';
    document.documentElement.dataset.themePreference = 'dark';
  }
  const storage = sharedStorage || new Map();
  if (token) storage.set('ingobia_token', token);
  if (theme) storage.set('ingobia_theme', theme);
  if (onboardingSeen) {
    storage.set('ingobia_onboarding_seen_customer', '1');
    storage.set('ingobia_onboarding_seen_captain', '1');
  }
  const session = new Map();
  const listeners = new Map();
  let clockOffsetMs = 0;
  class HarnessDate extends Date {
    constructor(...args) { super(...(args.length ? args : [Date.now() + clockOffsetMs])); }
    static now() { return Date.now() + clockOffsetMs; }
  }
  const requests = [];
  const cookieJar = new Map(token ? [['ingobia_session', token]] : []);
  const location = {
    pathname: '/', search: '', hash: '', href: `${base}/`,
    protocol: 'http:', hostname: '127.0.0.1', origin: base,
    reload() {}, assign() {},
  };
  const context = {
    console, document, location,
    history: (() => {
      // Real entry stack: Android/browser Back must walk internal
      // screens one by one (standalone PWA), not exit the journey.
      const entries = [{ state: null, url: `${base}/` }];
      let index = 0;
      const apply = (entry) => {
        const parsed = new URL(entry.url, base);
        location.pathname = parsed.pathname;
        location.search = parsed.search;
        location.href = parsed.href;
      };
      return {
        get state() { return entries[index].state; },
        get length() { return entries.length; },
        pushState(state, _title, url) {
          entries.splice(index + 1);
          entries.push({ state, url: new URL(url, base).href });
          index += 1;
          apply(entries[index]);
        },
        replaceState(state, _title, url) {
          entries[index] = { state, url: new URL(url, base).href };
          apply(entries[index]);
        },
        back() {
          if (index === 0) return false;
          index -= 1;
          apply(entries[index]);
          context.dispatchEvent({ type: 'popstate', state: entries[index].state });
          return true;
        },
        forward() {
          if (index >= entries.length - 1) return false;
          index += 1;
          apply(entries[index]);
          context.dispatchEvent({ type: 'popstate', state: entries[index].state });
          return true;
        },
      };
    })(),
    navigator: {
      onLine: online, language: 'ar-EG', maxTouchPoints: 5,
      userAgent,
      ...(serviceWorker ? { serviceWorker } : {}),
      clipboard: { writeText: async () => {} },
      ...(geolocation ? { geolocation } : {}),
    },
    localStorage: {
      getItem: (key) => (storage.has(key) ? storage.get(key) : null),
      setItem: (key, value) => storage.set(key, String(value)),
      removeItem: (key) => storage.delete(key),
    },
    sessionStorage: {
      getItem: (key) => (session.has(key) ? session.get(key) : null),
      setItem: (key, value) => session.set(key, String(value)),
      removeItem: (key) => session.delete(key),
    },
    fetch: async (url, options = {}) => {
      const full = new URL(url, base);
      const started = performance.now();
      try {
        // Cookie jar: the web session credential is the HttpOnly cookie
        // (access token is never persisted), so emulate the browser.
        const headers = { ...(options.headers || {}) };
        if (cookieJar.size && !headers.Cookie && !headers.cookie) {
          headers.Cookie = [...cookieJar].map(([k, v]) => `${k}=${v}`).join('; ');
        }
        const response = await fetch(full, { ...options, headers });
        for (const setCookie of response.headers.getSetCookie?.() || []) {
          const [pair] = setCookie.split(';');
          const eq = pair.indexOf('=');
          if (eq > 0) {
            const name = pair.slice(0, eq).trim(); const value = pair.slice(eq + 1).trim();
            if (value) cookieJar.set(name, value); else cookieJar.delete(name);
          }
        }
        requests.push({
          method: options.method || 'GET', path: full.pathname,
          status: response.status, ms: performance.now() - started,
        });
        return response;
      } catch (error) {
        requests.push({
          method: options.method || 'GET', path: full.pathname,
          status: 0, ms: performance.now() - started,
        });
        throw error;
      }
    },
    Event: MiniEvent, FormData: MiniFormData, URL, URLSearchParams, Date: HarnessDate,
    Blob, FileReader: class {}, Image: class {},
    crypto: globalThis.crypto, performance: globalThis.performance,
    setTimeout: (fn, ms, ...args) => {
      const timer = setTimeout(fn, ms, ...args);
      timer.unref?.();
      return timer;
    },
    clearTimeout,
    setInterval: (fn, ms, ...args) => {
      const timer = setInterval(fn, ms, ...args);
      timer.unref?.();
      return timer;
    },
    clearInterval,
    queueMicrotask,
    requestIdleCallback: (fn) => setTimeout(() => fn({ didTimeout: false, timeRemaining: () => 50 }), 0),
    cancelIdleCallback: clearTimeout,
    requestAnimationFrame: (fn) => setTimeout(() => fn(Date.now()), 0),
    matchMedia: (query) => ({
      matches: (dark && /prefers-color-scheme:\s*dark/.test(query))
        || (standalone && /display-mode:\s*standalone/.test(query)),
      media: query,
      addEventListener() {}, removeEventListener() {},
      addListener() {}, removeListener() {},
    }),
    confirm: () => true, prompt: () => '', alert: () => {},
    scrollTo: () => {}, innerWidth: width, innerHeight: 640,
    devicePixelRatio: 2, isSecureContext: true,
    CSS: { escape: (value) => String(value).replace(/[^a-zA-Z0-9_-]/g, '\\$&') },
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    IntersectionObserver: class { observe() {} disconnect() {} },
    MutationObserver: class { observe() {} disconnect() {} },
    ResizeObserver: class { observe() {} disconnect() {} },
  };
  context.window = context;
  context.self = context;
  context.globalThis = context;
  context.CAPTAIN_INGOBIA_API_BASE = base;
  context.addEventListener = (type, fn) => {
    if (!listeners.has(type)) listeners.set(type, []);
    listeners.get(type).push(fn);
  };
  context.removeEventListener = () => {};
  context.dispatchEvent = (event) => {
    for (const fn of listeners.get(event.type) || []) fn(event);
    return true;
  };
  vm.createContext(context);
  const bootStarted = performance.now();
  vm.runInContext(appSource, context, { filename: 'public/app.js' });
  const firstRenderMs = performance.now() - bootStarted;

  const ui = {
    document, context, requests, storage, firstRenderMs, history: context.history,
    advanceClock: (ms) => { clockOffsetMs += ms; },
    text: () => document.body.textContent.replace(/\s+/g, ' ').trim(),
    toast: () => document.getElementById('toast')?.textContent || '',
    audit: (label) => auditScreen(document, label),
    async waitFor(label, predicate, timeoutMs = 10000) {
      const deadline = Date.now() + timeoutMs;
      let lastError;
      while (Date.now() < deadline) {
        try {
          const value = predicate();
          if (value) return value;
        } catch (error) { lastError = error; }
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      throw new Error(
        `E2E timeout waiting for ${label}. toast="${ui.toast()}" `
        + `requests=${JSON.stringify(requests.slice(-12))} `
        + `text="${ui.text().slice(0, 600)}"${lastError ? ` lastError=${lastError.message}` : ''}`,
      );
    },
    async click(selector, label = selector) {
      const el = await ui.waitFor(`clickable ${label}`, () => {
        const found = document.querySelector(selector);
        return found && !found.disabled ? found : null;
      });
      el.click();
      return el;
    },
    async clickView(view) {
      return ui.click(`.bottom-nav [data-view="${view}"], [data-view="${view}"]`, `view ${view}`);
    },
    setValue(selector, value) {
      const el = document.querySelector(selector);
      if (!el) throw new Error(`E2E field not found: ${selector}; text="${ui.text().slice(0, 400)}"`);
      el.value = value;
      el.dispatchEvent(new MiniEvent('input', { bubbles: true }));
      el.dispatchEvent(new MiniEvent('change', { bubbles: true }));
      return el;
    },
    async settle(ms = 150) {
      await new Promise((resolve) => setTimeout(resolve, ms));
    },
  };
  return ui;
}

module.exports = { launchApp, auditScreen, handledActions, KNOWN_VIEWS, appSource };
