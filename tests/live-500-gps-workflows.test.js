'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

function fakeD1(sqlite) {
  const prepare = (sql) => {
    let params = [];
    const st = {
      bind(...v) { params = v.map((x) => x === undefined ? null : x); return st; },
      async first() {
        if (/UNION ALL/i.test(sql) && /pragma_table_info/i.test(sql)) throw new Error('too many terms in compound SELECT: SQLITE_ERROR');
        return sqlite.prepare(sql).get(...params) || null;
      },
      async all() {
        if (/UNION ALL/i.test(sql) && /pragma_table_info/i.test(sql)) throw new Error('too many terms in compound SELECT: SQLITE_ERROR');
        return { results: sqlite.prepare(sql).all(...params) };
      },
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

test('old D1 schema: health stays up, readiness reports missing, config runtime-ensures 0019', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(read('worker/schema.sql'));
  // Simulate production before 0017/0019 alters landed.
  for (const sql of [
    'DROP INDEX IF EXISTS idx_sessions_refresh','DROP INDEX IF EXISTS idx_sessions_user','DROP INDEX IF EXISTS idx_capability_subject','DROP INDEX IF EXISTS idx_support_threads_user','DROP INDEX IF EXISTS idx_support_threads_status','DROP INDEX IF EXISTS idx_support_messages_thread','DROP INDEX IF EXISTS idx_fee_exemptions_user','DROP TABLE capability_grants','DROP TABLE support_threads','DROP TABLE support_messages','DROP TABLE fee_exemptions','DROP TABLE system_settings',
    'ALTER TABLE sessions DROP COLUMN active_role','ALTER TABLE sessions DROP COLUMN last_seen_at','ALTER TABLE sessions DROP COLUMN refresh_hash',
    'ALTER TABLE sessions DROP COLUMN prev_refresh_hash','ALTER TABLE sessions DROP COLUMN refresh_expires_at','ALTER TABLE sessions DROP COLUMN device_label','ALTER TABLE sessions DROP COLUMN revoked_at',
    'ALTER TABLE users DROP COLUMN ban_until','ALTER TABLE users DROP COLUMN ban_reason','ALTER TABLE users DROP COLUMN closed_at','ALTER TABLE users DROP COLUMN force_profile_completion',
  ]) sqlite.exec(sql);
  const worker = await import('../worker/src/index.js');
  const env = { DB: fakeD1(sqlite), ENVIRONMENT: 'production', DELIVERY_CODE_SECRET: 'test-delivery-secret-123456' };
  const call = async (pathname) => {
    const res = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, { headers: { Origin: 'https://ingobia.pages.dev', 'X-Request-Id': 'test-request-500' } }), env);
    return { status: res.status, data: await res.json() };
  };
  const health = await call('/api/health');
  assert.equal(health.status, 200, JSON.stringify(health.data));
  assert.equal(health.data.requestId, 'test-request-500');
  const before = await call('/api/readiness');
  assert.equal(before.status, 503);
  assert.equal(before.data.schema, undefined, 'C-11: staff-only detail');
  assert.equal(before.data.deliveryCodeConfigured, undefined);
  const config = await call('/api/config');
  assert.equal(config.status, 200, JSON.stringify(config.data));
  assert.equal(config.data.deliveryCodeConfigured, undefined);
  const after = await call('/api/readiness');
  assert.equal(after.status, 200, JSON.stringify(after.data));
  assert.equal(after.data.schema, undefined, 'C-11: staff-only');
});

test('GPS coordinates masked before captain selection, exact for owner and selected captain', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(read('worker/schema.sql'));
  const now = new Date().toISOString();
  const hash = (t) => crypto.createHash('sha256').update(t).digest('hex');
  sqlite.prepare("INSERT INTO users(id,role,name,phone,password_hash,status,verification_status,created_at) VALUES(?,?,?,?,?,'active',?,?)")
    .run('cust1','customer','عميل','01000000001','x','not_required',now);
  sqlite.prepare("INSERT INTO users(id,role,name,phone,password_hash,status,verification_status,vehicle_type,vehicle_plate,created_at) VALUES(?,?,?,?,?,'active','verified','taxi','ABC',?)")
    .run('cap1','captain','كابتن','01000000002','x',now);
  for (const [token, uid, role] of [['cust-token','cust1','customer'],['cap-token','cap1','captain']]) {
    sqlite.prepare('INSERT INTO sessions(token_hash,user_id,expires_at,created_at,active_role,last_seen_at,refresh_expires_at) VALUES(?,?,?,?,?,?,?)')
      .run(hash(token), uid, new Date(Date.now()+86400000).toISOString(), now, role, now, new Date(Date.now()+86400000).toISOString());
  }
  sqlite.prepare(`INSERT INTO orders(id,customer_id,type,place_name,pickup_address,dropoff_address,pickup_lat,pickup_lng,dropoff_lat,dropoff_lng,details,purchase_estimate,proposed_fare,status,created_at,updated_at)
    VALUES('ord1','cust1','purchase','محل','استلام','تسليم',30.58771,31.50201,30.04441,31.23571,'طلب',100,50,'published',?,?)`).run(now, now);
  const worker = await import('../worker/src/index.js');
  const env = { DB: fakeD1(sqlite), ENVIRONMENT: 'production', DELIVERY_CODE_SECRET: 'test-delivery-secret-123456' };
  const call = async (pathname, token) => {
    const res = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, { headers: { Origin: 'https://ingobia.pages.dev', Authorization: `Bearer ${token}` } }), env);
    return { status: res.status, data: await res.json() };
  };
  const open = await call('/api/orders/open', 'cap-token');
  assert.equal(open.status, 200, JSON.stringify(open.data));
  assert.equal(open.data.orders[0].coordinatesExact, false);
  assert.equal(open.data.orders[0].pickupLat, 30.6);
  assert.equal(open.data.orders[0].dropoffLng, 31.2);
  const mine = await call('/api/orders/mine', 'cust-token');
  assert.equal(mine.data.orders[0].coordinatesExact, true);
  assert.equal(mine.data.orders[0].pickupLat, 30.58771);
  sqlite.prepare("UPDATE orders SET captain_id='cap1', status='captain_selected' WHERE id='ord1'").run();
  const selected = await call('/api/orders/mine', 'cap-token');
  assert.equal(selected.data.orders[0].coordinatesExact, true);
  assert.equal(selected.data.orders[0].dropoffLat, 30.04441);
  sqlite.prepare("UPDATE orders SET status='completed' WHERE id='ord1'").run();
  const completed = await call('/api/orders/mine', 'cap-token');
  assert.equal(completed.data.orders[0].coordinatesExact, false);
});

test('logout clears local GPS/draft, stale GPS retries fresh, Android location compatible', () => {
  const app = read('public/app.js');
  assert.match(app, /safeStorageRemove\('ingobia_location'\);\s+safeStorageRemove\('ingobia_order_draft'\)/);
  assert.match(app, /\(ageUnknown \|\| ageMs > 60000\) && !retriedStale/);
  assert.match(app, /maximumAge: 0/);
  assert.match(app, /enableHighAccuracy: true/);
  const manifest = read('android/app/src/main/AndroidManifest.xml');
  assert.match(manifest, /ACCESS_COARSE_LOCATION/);
  assert.match(manifest, /ACCESS_FINE_LOCATION/);
});

test('workflows install deps, gate deploy, check secrets without printing values', () => {
  const ci = read('.github/workflows/ci.yml');
  const deploy = read('.github/workflows/deploy-cloudflare-pages.yml');
  assert.match(ci, /npm ci/);
  // Single tested-artifact job: check+test run before packaging/deploy.
  assert.ok(deploy.indexOf('- run: npm run check') < deploy.indexOf('Package the single tested release artifact'));
  assert.ok(deploy.indexOf('- run: npm test') < deploy.indexOf('Package the single tested release artifact'));
  assert.match(deploy, /npm ci/);
  assert.match(deploy, /CLOUDFLARE_API_TOKEN present: true/);
  assert.match(deploy, /d1 migrations list captain-ingobia --remote/);
  assert.match(deploy, /api\/readiness/);
  assert.doesNotMatch(deploy, /echo "\$CLOUDFLARE_API_TOKEN"/);
});
