'use strict';
// v2 notification-preferences slice: the owner-only server route
// already existed (PUT /api/me/notification-preferences, essential
// order/account categories locked, marketing opt-in, quiet hours)
// and the old UI reached it; v2 had the in-app list but no switches.
// Turning a switch off only stops the device push; the in-app
// notification is always kept and no device delivery is promised.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');

const root = path.join(__dirname, '..');
const copy = require(path.join(root, 'public/v2/copy.js'));
const app = fs.readFileSync(path.join(root, 'public/v2/app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/v2/styles.css'), 'utf8');
const parity = fs.readFileSync(path.join(root, 'docs/V2-PARITY-AUDIT-AR.md'), 'utf8');

test('v2 notification prefs UI: switches, help, honest states', () => {
  const block = app.slice(app.indexOf('var notifState'),
    app.indexOf('var acctState'));
  assert.equal(copy['notifPrefs.title'], 'تنبيهات موبايلك');
  assert.match(app, /body \+= notifPrefsHtml\(\);/);
  // Existing owner-only route only, all four known keys, no essential
  // category is ever sent as switchable.
  assert.match(block, /api\('\/api\/me\/notification-preferences', \{ method: 'PUT', body: body \}\)/);
  assert.match(block, /\['support', 'rewards', 'marketing', 'quietHours'\]/);
  assert.ok(!/body\.orders|body\.account/.test(block));
  // Defaults mirror the server: marketing opt-in off, quiet on.
  assert.match(block, /\{ support: true, rewards: true, marketing: false, quietHours: true \}/);
  // Draft tied to the loading account; cleared on change/logout.
  assert.match(block, /prefsOwnerId !== ownerId/);
  assert.match(app, /notifState\.prefsDraft = null; notifState\.prefsOwnerId = '';/);
  // Plain-Arabic help, essential locked, in-app kept, honest states.
  for (const key of ['notifPrefs.helpQ', 'notifPrefs.helpA', 'notifPrefs.helpB',
    'notifPrefs.essential', 'notifPrefs.support', 'notifPrefs.supportHint',
    'notifPrefs.rewards', 'notifPrefs.rewardsHint', 'notifPrefs.marketing',
    'notifPrefs.marketingHint', 'notifPrefs.quiet', 'notifPrefs.quietHint',
    'notifPrefs.save', 'notifPrefs.saving', 'notifPrefs.saved',
    'notifPrefs.failed', 'notifPrefs.unsaved']) {
    assert.ok(copy[key], key);
    assert.ok(block.includes(key), key);
  }
  assert.match(block, /err\.status === 401 \|\| err\.status === 403/);
  assert.match(block, /prefsError = 'notifPrefs\.failed'/);
  assert.match(block, /currentUser\.notificationPreferences = saved;/);
  // Save only when changed and not already saving.
  assert.match(block, /notifState\.prefsBusy \|\| !notifPrefsDirty\(\)/);
  // Touch targets and small screens.
  assert.match(css, /\.notif-pref-row\{[^}]*min-height:48px/);
  assert.match(css, /\.notif-prefs-save\{min-height:48px/);
  assert.match(css, /@media \(max-width:360px\)\{\.notif-pref-row/);
  assert.match(parity, /تفضيلات الإشعارات/);
});

async function nodeWorld() {
  const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (route, { method = 'GET', token, body } = {}) => {
    const res = await fetch(base + route, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
  return { req, close: () => new Promise((resolve) => server.close(resolve)) };
}

function createFakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8'));
  const wrap = (sql, params = []) => {
    const stmt = sqlite.prepare(sql);
    return {
      sql, params,
      bind(...next) { return wrap(sql, next); },
      async run() { const r = stmt.run(...params); return { meta: { changes: Number(r.changes) } }; },
      async first() { return stmt.get(...params) || null; },
      async all() { return { results: stmt.all(...params) }; },
    };
  };
  return {
    prepare: (sql) => wrap(sql),
    async batch(statements) {
      const results = [];
      sqlite.exec('BEGIN');
      try {
        for (const statement of statements) results.push(await statement.run());
        sqlite.exec('COMMIT');
      } catch (error) { sqlite.exec('ROLLBACK'); throw error; }
      return results;
    },
  };
}

async function workerWorld() {
  const worker = (await import('../worker/src/index.js')).default;
  const env = {
    DB: createFakeD1(), ADMIN_EMAIL: 'admin@prefs.test',
    ADMIN_PASSWORD: 'admin-password-123', CORS_ORIGIN: 'https://ingobia.pages.dev',
  };
  const req = async (route, { method = 'GET', token, body } = {}) => {
    const res = await worker.fetch(new Request('https://api.example.com' + route, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    }), env, { waitUntil() {} });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
  return { req, close: async () => {} };
}

let sequence = 0;
async function register(req) {
  sequence += 1;
  const result = await req('/api/auth/register', {
    method: 'POST',
    body: {
      role: 'customer', name: `عميل تفضيلات ${sequence}`,
      phone: `010${String(62000000 + sequence)}`,
      password: 'password123', gender: 'male',
    },
  });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result.data;
}

async function scenario(runtime, world) {
  const { req } = world;
  const guest = await req('/api/me/notification-preferences', {
    method: 'PUT', body: { support: false },
  });
  assert.ok([401, 403].includes(guest.status), `${runtime}: guest ${guest.status}`);
  const owner = await register(req);
  const other = await register(req);
  assert.deepEqual(owner.user.notificationPreferences,
    { support: true, rewards: true, marketing: false, quietHours: true }, runtime);
  // Essential categories and non-booleans are refused, nothing changes.
  for (const body of [{ orders: false }, { account: false }, { rewards: 'no' }, { unknown: true }]) {
    const bad = await req('/api/me/notification-preferences', {
      method: 'PUT', token: owner.token, body,
    });
    assert.equal(bad.status, 422, `${runtime}: ${JSON.stringify(body)}`);
  }
  // Full v2 save shape persists and is the owner's alone.
  let result = await req('/api/me/notification-preferences', {
    method: 'PUT', token: owner.token,
    body: { support: false, rewards: true, marketing: true, quietHours: false },
  });
  assert.equal(result.status, 200, `${runtime}: ${JSON.stringify(result.data)}`);
  assert.deepEqual(result.data.notificationPreferences,
    { support: false, rewards: true, marketing: true, quietHours: false }, runtime);
  result = await req('/api/me', { token: owner.token });
  assert.deepEqual(result.data.user.notificationPreferences,
    { support: false, rewards: true, marketing: true, quietHours: false }, runtime);
  result = await req('/api/me', { token: other.token });
  assert.deepEqual(result.data.user.notificationPreferences,
    { support: true, rewards: true, marketing: false, quietHours: true },
    `${runtime}: other account untouched`);
  // Partial patch merges over the saved values.
  result = await req('/api/me/notification-preferences', {
    method: 'PUT', token: owner.token, body: { marketing: false },
  });
  assert.deepEqual(result.data.notificationPreferences,
    { support: false, rewards: true, marketing: false, quietHours: false }, runtime);
}

test('notification preferences contracts on Node', async () => {
  const world = await nodeWorld();
  try { await scenario('node', world); } finally { await world.close(); }
});

test('notification preferences contracts on Worker', async () => {
  const world = await workerWorld();
  try { await scenario('worker', world); } finally { await world.close(); }
});
