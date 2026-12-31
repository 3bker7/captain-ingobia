'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp, validatePreflight, WEB_CSP } = require('../src/server');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

function fakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(read('worker/schema.sql'));
  const prepare = (sql) => {
    let params = [];
    const st = {
      bind(...v) { params = v.map((x) => x === undefined ? null : x); return st; },
      async first() { return sqlite.prepare(sql).get(...params) || null; },
      async all() { return { results: sqlite.prepare(sql).all(...params) }; },
      async run() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
      _runSync() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
    };
    return st;
  };
  return { sqlite, prepare, async batch(list) {
    sqlite.exec('BEGIN IMMEDIATE');
    try { const r = list.map((s) => s._runSync()); sqlite.exec('COMMIT'); return r; }
    catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  } };
}

test('validatePreflight allows only served methods/headers (Node + Worker)', async () => {
  const worker = await import('../worker/src/index.js');
  for (const validate of [validatePreflight, worker.validatePreflight]) {
    assert.equal(validate('POST', 'content-type, authorization'), true);
    assert.equal(validate('DELETE', 'x-ingobia-client, idempotency-key, x-request-id'), true);
    assert.equal(validate(null, null), true, 'plain OPTIONS without preflight headers');
    assert.equal(validate('', ''), true);
    assert.equal(validate('TRACE', null), false);
    assert.equal(validate('CONNECT', null), false);
    assert.equal(validate('POST', 'x-evil-header'), false);
    assert.equal(validate('POST', 'content-type, x-evil-header'), false);
  }
});

test('Node preflight: good 204, TRACE/bad header/evil origin 403', async () => {
  const server = createApp({ dbPath: ':memory:' });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const good = await fetch(`${base}/api/orders`, { method: 'OPTIONS', headers: {
      Origin: 'https://ingobia.pages.dev',
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'content-type, authorization, x-ingobia-client',
    } });
    assert.equal(good.status, 204);
    assert.equal(good.headers.get('access-control-allow-origin'), 'https://ingobia.pages.dev');
    assert.match(good.headers.get('vary') || '', /Access-Control-Request-Method/);
    assert.match(good.headers.get('vary') || '', /Access-Control-Request-Headers/);

    for (const headers of [
      { 'Access-Control-Request-Method': 'TRACE' },
      { 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'x-evil-header' },
    ]) {
      const bad = await fetch(`${base}/api/orders`, { method: 'OPTIONS',
        headers: { Origin: 'https://ingobia.pages.dev', ...headers } });
      assert.equal(bad.status, 403, JSON.stringify(headers));
      assert.equal((await bad.json()).code, 'preflight_not_allowed');
    }
    const evil = await fetch(`${base}/api/orders`, { method: 'OPTIONS', headers: {
      Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' } });
    assert.equal(evil.status, 403);
    assert.equal((await evil.json()).code, 'origin_not_allowed');
  } finally { await new Promise((r) => server.close(r)); }
});

test('Worker preflight: good 204, TRACE/bad header/evil origin 403', async () => {
  const worker = await import('../worker/src/index.js');
  const call = (headers) => worker.default.fetch(
    new Request('https://api.example.test/api/orders', { method: 'OPTIONS', headers }), { DB: fakeD1() });
  const good = await call({ Origin: 'https://ingobia.pages.dev',
    'Access-Control-Request-Method': 'PATCH',
    'Access-Control-Request-Headers': 'content-type, idempotency-key' });
  assert.equal(good.status, 204);
  assert.match(good.headers.get('vary') || '', /Access-Control-Request-Headers/);
  for (const headers of [
    { 'Access-Control-Request-Method': 'TRACE' },
    { 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'x-evil-header' },
  ]) {
    const bad = await call({ Origin: 'https://ingobia.pages.dev', ...headers });
    assert.equal(bad.status, 403, JSON.stringify(headers));
    assert.equal((await bad.json()).code, 'preflight_not_allowed');
  }
  const evil = await call({ Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' });
  assert.equal(evil.status, 403);
  assert.equal((await evil.json()).code, 'origin_not_allowed');
});

test('Pages _headers CSP and Node WEB_CSP are identical', async () => {
  const pagesCsp = read('public/_headers').match(/^\s*Content-Security-Policy:\s*(.+)$/m)[1].trim();
  assert.equal(WEB_CSP, pagesCsp);
  const server = createApp({ dbPath: ':memory:' });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const home = await fetch(`http://127.0.0.1:${server.address().port}/`);
    assert.equal(home.status, 200);
    assert.equal(home.headers.get('content-security-policy'), pagesCsp);
  } finally { await new Promise((r) => server.close(r)); }
});

test('API responses are no-store, incl. config and captain rankings (Node + Worker)', async () => {
  for (const file of ['src/server.js', 'worker/src/index.js']) {
    assert.equal(read(file).includes("'Cache-Control': 'private"), false, `${file}: no cacheable API override`);
  }
  const server = createApp({ dbPath: ':memory:' });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    for (const p of ['/api/config', '/api/rankings/captains', '/api/health']) {
      const res = await fetch(base + p);
      assert.equal(res.status, 200, p);
      assert.equal(res.headers.get('cache-control'), 'no-store', p);
    }
  } finally { await new Promise((r) => server.close(r)); }

  const worker = await import('../worker/src/index.js');
  const env = { DB: fakeD1() };
  for (const p of ['/api/config', '/api/rankings/captains', '/api/health']) {
    const res = await worker.default.fetch(new Request(`https://api.example.test${p}`), env);
    assert.equal(res.status, 200, p);
    assert.equal(res.headers.get('cache-control'), 'no-store', p);
  }
});

test('rate-limit expiry cleanup is scheduled, not on the request path', () => {
  const node = read('src/server.js');
  const worker = read('worker/src/index.js');
  // Exactly one DELETE per runtime, inside the cleanup helper.
  assert.equal(node.split('DELETE FROM rate_limit_counters').length - 1, 1);
  assert.equal(worker.split('DELETE FROM rate_limit_counters').length - 1, 1);
  assert.match(node, /function cleanupExpiredRateLimitCounters/);
  assert.match(node, /runOperationalTask\('rate_limit_cleanup', \(\) => cleanupExpiredRateLimitCounters\(\)\)/);
  assert.match(worker, /export async function processRateLimitCleanup/);
  assert.match(worker, /\['rate_limit_cleanup', \(\) => processRateLimitCleanup\(env\)\]/);
  // The request-path rateLimit bodies contain no DELETE.
  for (const src of [node, worker]) {
    const body = src.slice(src.indexOf('function rateLimit(') >= 0
      ? src.indexOf('function rateLimit(') : src.indexOf('async function rateLimit('));
    assert.equal(body.slice(0, body.indexOf('let highest')).includes('DELETE FROM'), false);
  }
});
