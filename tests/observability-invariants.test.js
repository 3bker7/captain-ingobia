'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');
const iso = (ms) => new Date(ms).toISOString();

function captureConsole(fn) {
  const lines = [];
  const original = { log: console.log, warn: console.warn, error: console.error };
  for (const level of Object.keys(original)) console[level] = (...args) => lines.push(args.join(' '));
  return Promise.resolve().then(fn).finally(() => Object.assign(console, original)).then(() => lines);
}
function fakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8'));
  const prepare = (sql) => {
    let params = [];
    const st = {
      bind(...v) { params = v.map((x) => (x === undefined ? null : x)); return st; },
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
async function setup(kind, t) {
  let req; let admin; let sqlite; let server = null; let worker = null; let env = null;
  if (kind === 'node') {
    server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(() => new Promise((r) => server.close(r)));
    const base = `http://127.0.0.1:${server.address().port}`;
    req = async (pathname, { method = 'GET', body, headers = {} } = {}) => {
      const response = await fetch(`${base}${pathname}`, { method,
        headers: { 'Content-Type': 'application/json', ...headers },
        body: body ? JSON.stringify(body) : undefined });
      return { status: response.status, headers: response.headers, data: await response.json().catch(() => ({})) };
    };
    admin = (await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } })).data;
    sqlite = server.db;
  } else {
    worker = await import('../worker/src/index.js');
    const db = fakeD1(); sqlite = db.sqlite;
    env = { DB: db, ADMIN_EMAIL: 'admin@observe.test', ADMIN_PASSWORD: 'admin-password-123' };
    req = async (pathname, { method = 'GET', body, headers = {} } = {}) => {
      const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
        method, headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev', ...headers },
        body: body ? JSON.stringify(body) : undefined }), env);
      return { status: response.status, headers: response.headers, data: await response.json().catch(() => ({})) };
    };
    admin = (await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@observe.test', password: 'admin-password-123' } })).data;
  }
  const check = (nowMs) => (kind === 'node'
    ? server.checkObservabilityInvariants(nowMs)
    : worker.processObservabilityInvariants(env, nowMs));
  return { req, admin, sqlite, check };
}

for (const kind of ['node', 'worker']) {
  test(`${kind}: requestId boundary is safe and logs carry no PII/query/body/coords`, async (t) => {
    const s = await setup(kind, t);
    let good; let bad;
    const lines = await captureConsole(async () => {
      good = await s.req('/api/config?email=secret@example.com&lat=30.123456&lng=31.654321',
        { headers: { 'X-Request-Id': 'req-observe-1234' } });
      bad = await s.req('/api/auth/login?phone=01001234567', { method: 'POST',
        headers: { 'X-Request-Id': 'bad id; secret@example.com' },
        body: { identifier: 'secret@example.com', password: 'hunter2-secret', lat: 30.123456 } });
    });
    assert.equal(good.headers.get('x-request-id'), 'req-observe-1234');
    assert.match(bad.headers.get('x-request-id'), /^[0-9a-f-]{36}$/);
    const entries = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } })
      .filter((e) => e?.event === 'http_request_completed');
    assert.ok(entries.some((e) => e.requestId === 'req-observe-1234' && e.path === '/api/config'));
    assert.ok(entries.some((e) => e.requestId === bad.headers.get('x-request-id')));
    for (const secret of ['secret@example.com', '01001234567', 'hunter2-secret', '30.123456', '31.654321', 'bad id']) {
      assert.equal(lines.join('\n').includes(secret), false, secret);
    }
  });

  test(`${kind}: invariant sweep is quiet when clean, alerts once per broken invariant`, async (t) => {
    const s = await setup(kind, t);
    const nowMs = Date.now();
    const cleanLines = await captureConsole(async () => {
      const clean = await s.check(nowMs);
      assert.deepEqual(clean.violations, []);
      assert.deepEqual(Object.values(clean.metrics), [0, 0, 0, 0, 0, 0, 0, 0, 0]);
    });
    assert.ok(cleanLines.some((l) => l.includes('observability_invariants') && l.includes('invariants_ok')));
    assert.equal(s.sqlite.prepare("SELECT COUNT(*) c FROM notifications WHERE title='تنبيه تشغيل داخلي'").get().c, 0);

    // Local fault injection only: corrupt rows a bug/race could leave.
    const uid = s.admin.user.id;
    const old = iso(nowMs - 2 * 86400000);
    s.sqlite.prepare(`INSERT INTO orders(id,customer_id,captain_id,type,place_name,pickup_address,dropoff_address,
      pickup_lat,pickup_lng,details,purchase_estimate,proposed_fare,final_fare,platform_fee,fare_credit_applied,
      status,created_at,updated_at,completed_at)
      VALUES('ord_fault',?,?,'purchase','secret place','secret@example.com 01001234567','x',30.123456,31.654321,
      'secret body',0,50,50,60,70,'completed',?,?,?)`).run(uid, uid, old, old, old);
    s.sqlite.prepare(`INSERT INTO orders(id,customer_id,type,place_name,pickup_address,dropoff_address,details,
      purchase_estimate,proposed_fare,status,created_at,updated_at)
      VALUES('ord_stuck',?,'purchase','x','x','x','x',0,50,'published',?,?)`).run(uid, old, old);
    s.sqlite.prepare(`INSERT INTO coupons(id,code,title,audience,reward_type,amount,per_user_limit,redemption_count,created_at,updated_at)
      VALUES('cpn_fault','FAULT','x','customer','fare_credit',10,1,2,?,?)`).run(old, old);
    for (let i = 0; i < 2; i += 1) {
      s.sqlite.prepare(`INSERT INTO coupon_redemptions(id,coupon_id,user_id,reward_type,amount,idempotency_key,created_at)
        VALUES(?,?,?,?,?,?,?)`).run(`red_${i}`, 'cpn_fault', uid, 'fare_credit', 10, `fault-${i}`, old);
    }
    for (let i = 0; i < 50; i += 1) {
      s.sqlite.prepare('INSERT INTO audit_log VALUES(?,?,?,?,?,?,?)')
        .run(`aud_fault_${i}`, uid, 'user', uid, 'login_failed', '{"method":"password"}', iso(nowMs - 60000));
    }
    s.sqlite.prepare(`INSERT INTO push_devices(id,user_id,platform,token,token_hash,status,last_seen_at,created_at,updated_at)
      VALUES('dev_fault',?,'android','secret-device-token','hash-fault','active',?,?,?)`).run(uid, old, old, old);
    for (let i = 0; i < 20; i += 1) {
      s.sqlite.prepare('INSERT INTO notifications(id,user_id,title,body,is_read,created_at) VALUES(?,?,?,?,0,?)')
        .run(`ntf_fault_${i}`, uid, 'x', 'x', old);
      s.sqlite.prepare(`INSERT INTO notification_deliveries(id,notification_id,user_id,device_id,channel,status,attempts,created_at,updated_at)
        VALUES(?,?,?,'dev_fault','fcm','failed',5,?,?)`).run(`dlv_fault_${i}`, `ntf_fault_${i}`, uid, old, iso(nowMs - 60000));
    }

    let result;
    const lines = await captureConsole(async () => { result = await s.check(nowMs); });
    assert.deepEqual(result.violations.sort(), [
      'auth_failure_spike', 'duplicate_coupon_effect', 'fcm_failure_spike',
      'money_conservation_diff', 'negative_captain_net', 'stuck_order',
    ].sort());
    assert.ok(result.metrics.negativeNet >= 1 && result.metrics.duplicateCoupon >= 1
      && result.metrics.conservationOrders >= 1 && result.metrics.stuckOrders >= 1);
    assert.equal(result.metrics.authFailures1h, 50);
    assert.equal(result.metrics.fcmFailed1h, 20);
    const alerts = s.sqlite.prepare(
      "SELECT body FROM notifications WHERE user_id=? AND title='تنبيه تشغيل داخلي'").all(uid);
    assert.equal(alerts.length, 6, 'one deduped internal alert per broken invariant');
    for (const secret of ['secret@example.com', '01001234567', 'secret body', '30.123456', 'secret-device-token', 'ord_fault']) {
      assert.equal(lines.join('\n').includes(secret), false, `log ${secret}`);
      assert.equal(alerts.map((a) => a.body).join('\n').includes(secret), false, `alert ${secret}`);
    }
    await captureConsole(async () => { await s.check(nowMs); });
    assert.equal(s.sqlite.prepare(
      "SELECT COUNT(*) c FROM notifications WHERE user_id=? AND title='تنبيه تشغيل داخلي'").get(uid).c,
    6, 'second sweep inside the hour does not spam');
  });
}
