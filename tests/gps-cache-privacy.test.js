'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const domain = require('../src/domain');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const sha256 = (x) => crypto.createHash('sha256').update(String(x)).digest('hex');
const PLACE = { display_name: 'الزقازيق، الشرقية، مصر', lat: '30.5877', lon: '31.5020' };
const ADDRESS = 'حي الزهور، الزقازيق، الشرقية، مصر';

function mockNominatim(t) {
  const originalFetch = global.fetch;
  const state = { upstream: 0 };
  global.fetch = async (url, options) => {
    const href = String(url);
    if (!href.includes('nominatim.openstreetmap.org')) return originalFetch(url, options);
    state.upstream += 1;
    return { ok: true, json: async () => (href.includes('/search') ? [PLACE] : { display_name: ADDRESS }) };
  };
  t.after(() => { global.fetch = originalFetch; });
  return state;
}

function assertReverseRowsPrivate(rows, userIds) {
  for (const row of rows) {
    assert.match(row.key, /^reverse:[0-9a-f]{64}:[0-9a-f]{64}$/, 'opaque user+cell hash key');
    for (const leak of [...userIds, '30.58771', '31.50201', '30.5877', '31.5020']) {
      assert.ok(!row.key.includes(leak), `key leak ${leak}`);
      assert.ok(!row.value.includes(leak), `value leak ${leak}`);
    }
    const value = JSON.parse(row.value);
    assert.deepEqual(Object.keys(value).sort(), ['address', 'provider']);
    assert.equal(value.address, ADDRESS);
  }
}

test('Node GPS cache: reverse is per-user with no stored coordinates, expired purged, search distance recomputed', async (t) => {
  const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await fetch(`${base}${pathname}`, { method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json().catch(() => ({})) };
  };
  let seq = 0;
  const register = async () => {
    seq += 1;
    const r = await req('/api/auth/register', { method: 'POST', body: {
      role: 'customer', name: 'مستخدم', phone: `010888800${String(seq).padStart(2, '0')}`,
      password: 'password123', gender: 'male' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  };
  const a = await register();
  const b = await register();
  const mock = mockNominatim(t);
  const ageGate = () => server.db.prepare(
    "UPDATE system_settings SET value=? WHERE key='nominatim:gate'").run(JSON.stringify(Date.now() - 5000));
  const reverseRows = () => server.db.prepare(
    "SELECT key,value,updated_at FROM system_settings WHERE key LIKE 'reverse:%' ORDER BY key").all();

  const first = await req('/api/places/reverse?lat=30.58771&lng=31.50201', { token: a.token });
  assert.equal(first.data.address, ADDRESS);
  assert.equal(first.data.lat, 30.58771);
  assert.equal(mock.upstream, 1);
  assert.equal(reverseRows().length, 1);
  assertReverseRowsPrivate(reverseRows(), [a.user.id, b.user.id]);

  // Same user, same 4-decimal cell, different exact point: cache hit, and
  // the echoed coordinates are this request's, not stored ones.
  const hit = await req('/api/places/reverse?lat=30.587714&lng=31.502014', { token: a.token });
  assert.equal(hit.data.cached, true);
  assert.equal(hit.data.lat, 30.587714);
  assert.equal(mock.upstream, 1);

  // Another user at the identical point must not reuse A's entry.
  ageGate();
  const other = await req('/api/places/reverse?lat=30.58771&lng=31.50201', { token: b.token });
  assert.equal(other.data.address, ADDRESS);
  assert.notEqual(other.data.cached, true);
  assert.equal(mock.upstream, 2);
  assert.equal(reverseRows().length, 2);
  assertReverseRowsPrivate(reverseRows(), [a.user.id, b.user.id]);

  // Search: same 2-decimal cache cell, different exact bias. The cached
  // reply must recompute distance from the current bias, and the stored
  // value must carry no distance at all.
  ageGate();
  const search1 = await req('/api/places/search?q=الزقازيق&lat=30.591&lng=31.501', { token: a.token });
  assert.equal(search1.data.places[0].distanceKm,
    domain.haversineKm(30.591, 31.501, 30.5877, 31.5020));
  const search2 = await req('/api/places/search?q=الزقازيق&lat=30.5949&lng=31.5049', { token: a.token });
  assert.equal(search2.data.cached, true);
  assert.equal(search2.data.places[0].distanceKm,
    domain.haversineKm(30.5949, 31.5049, 30.5877, 31.5020));
  assert.notEqual(search2.data.places[0].distanceKm, search1.data.places[0].distanceKm);
  const storedSearch = server.db.prepare(
    "SELECT value FROM system_settings WHERE key LIKE 'search:%'").get();
  assert.ok(!('distanceKm' in JSON.parse(storedSearch.value).places[0]));

  // Periodic cleanup deletes expired reverse/search rows and legacy shared
  // reverse keys (raw coordinates) at any age; fresh rows survive.
  const old = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString();
  const insert = server.db.prepare('INSERT INTO system_settings VALUES(?,?,NULL,?)');
  insert.run(`reverse:${'a'.repeat(64)}:${'b'.repeat(64)}`, JSON.stringify({ address: 'قديم' }), old);
  insert.run('search:قديم:eg', JSON.stringify({ places: [] }), old);
  insert.run('reverse:30.5877,31.5020', JSON.stringify({ address: ADDRESS, lat: 30.58771, lng: 31.50201 }),
    new Date().toISOString());
  insert.run('search:جديد:eg', JSON.stringify({ places: [] }), new Date().toISOString());
  assert.ok(server.cleanupExpiredNominatimCache(true) >= 3);
  const keys = server.db.prepare(
    "SELECT key FROM system_settings WHERE key LIKE 'reverse:%' OR key LIKE 'search:%'").all().map((r) => r.key);
  assert.ok(!keys.some((k) => k.startsWith('reverse:') && k.includes(',')));
  assert.ok(!keys.includes('search:قديم:eg'));
  assert.ok(keys.includes('search:جديد:eg'));
  assert.equal(keys.filter((k) => k.startsWith('reverse:')).length, 2, 'fresh per-user rows survive');

  // An expired entry for the requesting user is deleted on read, not served.
  const aKey = `reverse:${sha256(a.user.id)}:${sha256('30.5877,31.5020')}`;
  server.db.prepare('UPDATE system_settings SET updated_at=? WHERE key=?').run(old, aKey);
  ageGate();
  const refreshed = await req('/api/places/reverse?lat=30.58771&lng=31.50201', { token: a.token });
  assert.notEqual(refreshed.data.cached, true);
  const row = server.db.prepare('SELECT updated_at FROM system_settings WHERE key=?').get(aKey);
  assert.ok(Date.now() - Date.parse(row.updated_at) < 60000, 'expired row replaced, not retained');
});

function fakeD1(sqlite) {
  const prepare = (sql) => {
    let params = [];
    const st = {
      bind(...v) { params = v.map((x) => x === undefined ? null : x); return st; },
      async first() { return sqlite.prepare(sql).get(...params) || null; },
      async all() { return { results: sqlite.prepare(sql).all(...params) }; },
      async run() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
      _run() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
    };
    return st;
  };
  return { prepare, async batch(statements) {
    sqlite.exec('BEGIN IMMEDIATE');
    try { const out = statements.map((s) => s._run()); sqlite.exec('COMMIT'); return out; }
    catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  } };
}

test('Worker GPS cache parity: per-user reverse, no stored coordinates, cron purge, distance recomputed', async (t) => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(read('worker/schema.sql'));
  const now = new Date().toISOString();
  const insertUser = sqlite.prepare(`INSERT INTO users(id,role,name,phone,password_hash,status,verification_status,gender,created_at)
    VALUES(?,'customer','عميل',?,'x','active','not_required','male',?)`);
  insertUser.run('cust1', '01000000001', now);
  insertUser.run('cust2', '01000000002', now);
  for (const [token, uid] of [['cust-token', 'cust1'], ['cust2-token', 'cust2']]) {
    sqlite.prepare('INSERT INTO sessions(token_hash,user_id,expires_at,created_at,active_role,last_seen_at,refresh_expires_at) VALUES(?,?,?,?,?,?,?)')
      .run(sha256(token), uid, new Date(Date.now() + 86400000).toISOString(), now, 'customer', now,
        new Date(Date.now() + 86400000).toISOString());
  }
  const worker = await import('../worker/src/index.js');
  const env = { DB: fakeD1(sqlite), ENVIRONMENT: 'production', DELIVERY_CODE_SECRET: 'test-delivery-secret-123456' };
  const call = async (pathname, token) => {
    const res = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      headers: { Origin: 'https://ingobia.pages.dev', Authorization: `Bearer ${token}` },
    }), env);
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
  const mock = mockNominatim(t);
  const ageGate = () => sqlite.prepare(
    "UPDATE system_settings SET value=? WHERE key='nominatim:gate'").run(JSON.stringify(Date.now() - 5000));
  const reverseRows = () => sqlite.prepare(
    "SELECT key,value,updated_at FROM system_settings WHERE key LIKE 'reverse:%' ORDER BY key").all();

  const first = await call('/api/places/reverse?lat=30.58771&lng=31.50201', 'cust-token');
  assert.equal(first.data.address, ADDRESS);
  assert.equal(mock.upstream, 1);
  assert.equal(reverseRows().length, 1);
  assertReverseRowsPrivate(reverseRows(), ['cust1', 'cust2']);

  const hit = await call('/api/places/reverse?lat=30.587714&lng=31.502014', 'cust-token');
  assert.equal(hit.data.cached, true);
  assert.equal(hit.data.lat, 30.587714);
  assert.equal(mock.upstream, 1);

  ageGate();
  const other = await call('/api/places/reverse?lat=30.58771&lng=31.50201', 'cust2-token');
  assert.notEqual(other.data.cached, true);
  assert.equal(mock.upstream, 2);
  assert.equal(reverseRows().length, 2);
  assertReverseRowsPrivate(reverseRows(), ['cust1', 'cust2']);

  ageGate();
  const search1 = await call('/api/places/search?q=الزقازيق&lat=30.591&lng=31.501', 'cust-token');
  assert.equal(search1.data.places[0].distanceKm, worker.haversineKm(30.591, 31.501, 30.5877, 31.5020));
  const search2 = await call('/api/places/search?q=الزقازيق&lat=30.5949&lng=31.5049', 'cust-token');
  assert.equal(search2.data.cached, true);
  assert.equal(search2.data.places[0].distanceKm, worker.haversineKm(30.5949, 31.5049, 30.5877, 31.5020));
  assert.notEqual(search2.data.places[0].distanceKm, search1.data.places[0].distanceKm);
  const storedSearch = sqlite.prepare("SELECT value FROM system_settings WHERE key LIKE 'search:%'").get();
  assert.ok(!('distanceKm' in JSON.parse(storedSearch.value).places[0]));

  // The minute cron purges expired reverse/search + legacy shared keys.
  const old = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString();
  const insert = sqlite.prepare('INSERT INTO system_settings VALUES(?,?,NULL,?)');
  insert.run(`reverse:${'a'.repeat(64)}:${'b'.repeat(64)}`, JSON.stringify({ address: 'قديم' }), old);
  insert.run('search:قديم:eg', JSON.stringify({ places: [] }), old);
  insert.run('reverse:30.5877,31.5020', JSON.stringify({ address: ADDRESS, lat: 30.58771, lng: 31.50201 }), now);
  insert.run('search:جديد:eg', JSON.stringify({ places: [] }), now);
  const pending = [];
  await worker.default.scheduled({}, env, { waitUntil: (p) => pending.push(p) });
  await Promise.all(pending);
  const keys = sqlite.prepare(
    "SELECT key FROM system_settings WHERE key LIKE 'reverse:%' OR key LIKE 'search:%'").all().map((r) => r.key);
  assert.ok(!keys.some((k) => k.startsWith('reverse:') && k.includes(',')));
  assert.ok(!keys.includes('search:قديم:eg'));
  assert.ok(keys.includes('search:جديد:eg'));
  assert.equal(keys.filter((k) => k.startsWith('reverse:')).length, 2, 'fresh per-user rows survive');

  // Expired entry for the requesting user is deleted on read, not served.
  const custKey = `reverse:${sha256('cust1')}:${sha256('30.5877,31.5020')}`;
  sqlite.prepare('UPDATE system_settings SET updated_at=? WHERE key=?').run(old, custKey);
  ageGate();
  const refreshed = await call('/api/places/reverse?lat=30.58771&lng=31.50201', 'cust-token');
  assert.notEqual(refreshed.data.cached, true);
  const row = sqlite.prepare('SELECT updated_at FROM system_settings WHERE key=?').get(custKey);
  assert.ok(Date.now() - Date.parse(row.updated_at) < 60000);
});

test('GPS cache cleanup is wired periodically in Node and Worker', () => {
  const node = read('src/server.js');
  const worker = read('worker/src/index.js');
  assert.match(node, /setInterval\(\(\) => \{\s*try \{ cleanupExpiredNominatimCache\(true\)/);
  assert.match(node, /NOMINATIM_CACHE_CLEANUP_MS/);
  assert.match(worker, /processNominatimCacheCleanup\(env\)/);
  assert.match(worker, /cleanupExpiredNominatimCache\(true\)/);
  for (const src of [node, worker]) {
    assert.doesNotMatch(src, /reverse:\$\{lat\.toFixed\(4\)\}/, 'no shared raw-coordinate reverse key');
    assert.match(src, /key LIKE 'reverse:%,%'/, 'legacy shared keys purged');
  }
});
