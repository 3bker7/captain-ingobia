'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { createApp, RATE_LIMITS } = require('../src/server');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const sha256 = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');

async function withNode(fn) {
  const server = createApp({ dbPath: ':memory:' });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (p, { method = 'GET', token, body, headers = {} } = {}) => {
    const res = await fetch(base + p, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, headers: res.headers, data: await res.json().catch(() => ({})) };
  };
  try { await fn(req, server); } finally { await new Promise((r) => server.close(r)); }
}
async function registerNode(req, n) {
  const r = await req('/api/auth/register', { method: 'POST', body: {
    role: 'customer', name: `عميل ${n}`, phone: `0100000400${n}`,
    email: `rate${n}@example.com`, password: 'password123', gender: 'male',
  } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
}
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

test('rate-limit config covers coupon/complaint/FCM/export and no trusted-proxy code remains', async () => {
  assert.deepEqual(RATE_LIMITS['coupon-redeem'], { limit: 10, windowMs: 900000 });
  assert.deepEqual(RATE_LIMITS.complaint, { limit: 10, windowMs: 3600000 });
  assert.deepEqual(RATE_LIMITS['fcm-device'], { limit: 30, windowMs: 3600000 });
  assert.deepEqual(RATE_LIMITS.export, { limit: 5, windowMs: 3600000 });
  assert.deepEqual(RATE_LIMITS['admin-export'], { limit: 10, windowMs: 3600000 });
  const worker = await import('../worker/src/index.js');
  assert.deepEqual(worker.RATE_LIMITS, RATE_LIMITS);
  for (const file of ['src/server.js', 'worker/src/index.js', '.env.example']) {
    const src = read(file);
    assert.equal(src.includes('TRUST_PROXY'), false, file);
    assert.equal(/headers(?:\.get\(|\[)['"]x-forwarded/i.test(src), false, file);
  }
  for (const file of ['src/server.js', 'worker/src/index.js']) {
    const src = read(file);
    assert.equal(src.includes('authAttempts'), false, file);
    assert.equal(src.includes('rateBuckets'), false, file);
    assert.match(src, /rate_limit_counters/);
    assert.match(src, /LIMIT 100/); // bounded expiry cleanup, never clear-all
  }
  for (const file of ['worker/schema.sql', 'db/schema.sql', 'worker/migrations/0018_rate_limits.sql']) {
    assert.match(read(file), /CREATE TABLE IF NOT EXISTS rate_limit_counters/, file);
    assert.match(read(file), /idx_rate_limit_counters_reset/, file);
  }
});

test('Node: XFF spoofing cannot mint buckets; counters are durable rows with hashed keys', async () => {
  await withNode(async (req, server) => {
    // Seed >100 expired rows plus one active row: requests must NOT clean
    // up (scheduled purge only), and the purge must never clear active
    // counters.
    const insert = server.db.prepare(`INSERT INTO rate_limit_counters(bucket,key_hash,window_start,count,reset_at,updated_at)
      VALUES('seed',?,0,1,?,?)`);
    for (let i = 0; i < 150; i++) insert.run(sha256(`expired-${i}`), Date.now() - 1000, Date.now());
    insert.run(sha256('active-seed'), Date.now() + 3600000, Date.now());
    let last;
    for (let i = 0; i < 31; i++) {
      last = await req('/api/auth/register', { method: 'POST', body: { role: 'invalid' },
        headers: { 'X-Forwarded-For': `203.0.113.${i}`, 'X-Forwarded-Proto': 'https' } });
      if (i === 0) {
        // No expiry DELETE on the request path: all expired rows remain.
        assert.equal(server.db.prepare("SELECT COUNT(*) c FROM rate_limit_counters WHERE bucket='seed' AND reset_at<=?").get(Date.now()).c, 150);
      }
    }
    assert.equal(last.status, 429);
    assert.equal(last.data.code, 'rate_limited');
    assert.equal(last.headers.get('x-ratelimit-limit'), '30');
    const rows = server.db.prepare("SELECT * FROM rate_limit_counters WHERE bucket='register'").all();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].count, 31);
    assert.match(rows[0].key_hash, /^[0-9a-f]{64}$/);
    assert.equal(JSON.stringify(rows).includes('203.0.113'), false);
    assert.equal(JSON.stringify(rows).includes('127.0.0.1'), false);
    // The scheduled purge drains every expired row; the active seed
    // survives it (never clear-all).
    assert.equal(server.cleanupExpiredRateLimitCounters(), 150);
    assert.equal(server.db.prepare("SELECT COUNT(*) c FROM rate_limit_counters WHERE bucket='seed' AND reset_at<=?").get(Date.now()).c, 0);
    assert.equal(server.db.prepare("SELECT count FROM rate_limit_counters WHERE bucket='seed' AND key_hash=?").get(sha256('active-seed')).count, 1);
  });
});

test('Node: coupon, export, FCM-device and complaint limits are per-user composite', async () => {
  await withNode(async (req, server) => {
    const user = await registerNode(req, 1);
    // Coupon guessing: 10 attempts, 11th limited (subject dimension).
    let last;
    for (let i = 0; i < 11; i++) {
      last = await req('/api/me/coupons/redeem', { method: 'POST', token: user.token, body: { code: `GUESS${i}` } });
    }
    assert.equal(last.status, 429, JSON.stringify(last.data));
    assert.equal(server.db.prepare("SELECT MAX(count) c FROM rate_limit_counters WHERE bucket='coupon-redeem'").get().c, 11);
    // Personal export: 5/hour.
    for (let i = 0; i < 5; i++) {
      assert.equal((await req('/api/me/export', { token: user.token })).status, 200);
    }
    assert.equal((await req('/api/me/export', { token: user.token })).status, 429);
    // FCM device register: 30/hour for user+device.
    const token = 'rate-limit-device-token-abcdefghijklmnopqrstuvwxyz';
    for (let i = 0; i < 30; i++) {
      const r = await req('/api/me/push-devices', { method: 'POST', token: user.token, body: { token, platform: 'android' } });
      assert.ok([200, 201].includes(r.status), JSON.stringify(r.data));
    }
    assert.equal((await req('/api/me/push-devices', { method: 'POST', token: user.token, body: { token, platform: 'android' } })).status, 429);
    // Complaint creation attempts on one order: 10/hour user+order.
    const captain = await registerNode(req, 2);
    const now = new Date().toISOString();
    server.db.prepare(`INSERT INTO orders(id,customer_id,captain_id,type,place_name,pickup_address,dropoff_address,details,purchase_estimate,proposed_fare,status,created_at,updated_at)
      VALUES('ord_rate',?,?,'purchase','x','a','b','d',10,50,'published',?,?)`).run(user.user.id, captain.user.id, now, now);
    for (let i = 0; i < 10; i++) {
      const r = await req('/api/orders/ord_rate/complaint', { method: 'POST', token: user.token, body: { category: 'nonsense', details: 'تفاصيل كافية' } });
      assert.equal(r.status, 422, JSON.stringify(r.data));
    }
    assert.equal((await req('/api/orders/ord_rate/complaint', { method: 'POST', token: user.token, body: { category: 'delay', details: 'تفاصيل كافية' } })).status, 429);
    // A different user is not blocked by this user's subject counter.
    const other = await registerNode(req, 3);
    assert.equal((await req('/api/me/export', { token: other.token })).status, 200);
  });
});

test('Worker: D1 counters persist, XFF is ignored, user limit survives IP rotation', async () => {
  const worker = await import('../worker/src/index.js');
  const db = fakeD1();
  const env = { DB: db };
  const call = async (p, { method = 'GET', token, body, ip, xff } = {}) => {
    const res = await worker.default.fetch(new Request(`https://api.example.test${p}`, {
      method,
      headers: { 'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(ip ? { 'CF-Connecting-IP': ip } : {}),
        ...(xff ? { 'X-Forwarded-For': xff } : {}) },
      body: body ? JSON.stringify(body) : undefined }), env);
    return { status: res.status, headers: res.headers, data: await res.json().catch(() => ({})) };
  };
  // Expired counters are purged by the scheduled job, not by requests.
  const seed = db.sqlite.prepare(`INSERT INTO rate_limit_counters(bucket,key_hash,window_start,count,reset_at,updated_at)
    VALUES('seed',?,0,1,?,?)`);
  for (let i = 0; i < 150; i++) seed.run(sha256(`w-expired-${i}`), Date.now() - 1000, Date.now());
  seed.run(sha256('w-active-seed'), Date.now() + 3600000, Date.now());
  // Anonymous register bucket: same CF IP, rotating spoofed XFF -> still 429.
  let last;
  for (let i = 0; i < 31; i++) {
    last = await call('/api/auth/register', { method: 'POST', body: { role: 'invalid' }, ip: '198.51.100.7', xff: `203.0.113.${i}` });
  }
  assert.equal(last.status, 429);
  assert.equal(db.sqlite.prepare("SELECT MAX(count) c FROM rate_limit_counters WHERE bucket='register'").get().c, 31);
  // 31 rate-limited requests deleted nothing; the scheduled purge does.
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) c FROM rate_limit_counters WHERE bucket='seed' AND reset_at<=?").get(Date.now()).c, 150);
  assert.equal(await worker.processRateLimitCleanup(env), 150);
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) c FROM rate_limit_counters WHERE bucket='seed' AND reset_at<=?").get(Date.now()).c, 0);
  assert.equal(db.sqlite.prepare("SELECT count FROM rate_limit_counters WHERE bucket='seed' AND key_hash=?").get(sha256('w-active-seed')).count, 1);
  // Authenticated coupon limit is subject-keyed: rotating CF IP cannot reset it.
  const reg = await call('/api/auth/register', { method: 'POST', ip: '198.51.100.8', body: {
    role: 'customer', name: 'عميل عامل', phone: '01000004999', email: 'wrate@example.com', password: 'password123', gender: 'female',
  } });
  assert.equal(reg.status, 201, JSON.stringify(reg.data));
  for (let i = 0; i < 11; i++) {
    last = await call('/api/me/coupons/redeem', { method: 'POST', token: reg.data.token,
      body: { code: `GUESS${i}` }, ip: `198.51.100.${20 + i}`, xff: '203.0.113.99' });
  }
  assert.equal(last.status, 429, JSON.stringify(last.data));
  const couponRows = db.sqlite.prepare("SELECT * FROM rate_limit_counters WHERE bucket='coupon-redeem'").all();
  assert.ok(couponRows.some((r) => r.count === 11), JSON.stringify(couponRows));
  assert.equal(JSON.stringify(couponRows).includes('198.51.100'), false);
  assert.equal(JSON.stringify(couponRows).includes(reg.data.user.id), false);
  // Export + FCM buckets exist in D1 too.
  for (let i = 0; i < 6; i++) last = await call('/api/me/export', { token: reg.data.token, ip: '198.51.100.50' });
  assert.equal(last.status, 429);
  const deviceToken = 'worker-rate-device-token-abcdefghijklmnopqrstuvwxyz';
  for (let i = 0; i < 31; i++) {
    last = await call('/api/me/push-devices', { method: 'POST', token: reg.data.token,
      body: { token: deviceToken, platform: 'android' }, ip: '198.51.100.51' });
  }
  assert.equal(last.status, 429, JSON.stringify(last.data));
});
