'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

function fakeD1(sqlite) {
  const prepare = (sql) => {
    let params = [];
    const statement = {
      bind(...values) { params = values.map((v) => (v === undefined ? null : v)); return statement; },
      async first() { return sqlite.prepare(sql).get(...params) || null; },
      async all() { return { results: sqlite.prepare(sql).all(...params) }; },
      async run() {
        const result = sqlite.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(result.changes || 0) } };
      },
      _run() {
        const result = sqlite.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(result.changes || 0) } };
      },
    };
    return statement;
  };
  return {
    prepare,
    async batch(statements) {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const out = statements.map((s) => s._run());
        sqlite.exec('COMMIT');
        return out;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

async function workerCall(sqlite, pathname) {
  const worker = await import('../worker/src/index.js');
  const response = await worker.default.fetch(
    new Request(`https://api.example.test${pathname}`, {
      headers: { Origin: 'https://ingobia.pages.dev' },
    }),
    { DB: fakeD1(sqlite), ENVIRONMENT: 'production', DELIVERY_CODE_SECRET: 'test-delivery-secret-123456' },
  );
  return { status: response.status, data: await response.json() };
}

test('expand-only guard: historical rebuilds reported, future destructive migration rejected', async () => {
  const compat = await import('../scripts/release-compatibility.mjs');
  const current = compat.checkMigrationsDir(path.join(root, 'worker', 'migrations'));
  assert.deepEqual(current.errors, []);
  assert.ok(current.historical.some((f) => f.file === '0002_rides.sql' && f.severity === 'destructive'));
  assert.ok(current.historical.some((f) => f.file === '0034_optional_operation_documents.sql'));

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-release-compat-'));
  try {
    const write = (name, sql) => fs.writeFileSync(path.join(dir, name), sql);
    write('0042_additive.sql', 'ALTER TABLE orders ADD COLUMN note2 TEXT;\nCREATE TABLE IF NOT EXISTS extra(id TEXT);\n');
    assert.deepEqual(compat.checkMigrationsDir(dir).errors, []);

    write('0043_drop.sql', 'ALTER TABLE orders DROP COLUMN note2;\n');
    assert.match(compat.checkMigrationsDir(dir).errors.join('\n'), /0043_drop\.sql: drop-column is not expand-only/);
    fs.rmSync(path.join(dir, '0043_drop.sql'));

    write('0043_not_null.sql', 'ALTER TABLE orders ADD COLUMN must_have TEXT NOT NULL;\n');
    assert.match(compat.checkMigrationsDir(dir).errors.join('\n'), /not-null-without-default/);
    fs.rmSync(path.join(dir, '0043_not_null.sql'));

    write('0043_unique.sql', 'CREATE UNIQUE INDEX idx_x ON orders(id);\n');
    assert.match(compat.checkMigrationsDir(dir).errors.join('\n'), /unique index can fail/);
    write('0043_unique.sql', '-- release-compat: unique-index duplicates-checked\nCREATE UNIQUE INDEX idx_x ON orders(id);\n');
    assert.deepEqual(compat.checkMigrationsDir(dir).errors, []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.scripts['check:release'], 'node scripts/release-compatibility.mjs');
  assert.match(pkg.scripts.check, /check:migrations && npm run check:release &&/);
});

test('monitoring window: version/schema/pages must hold for every sample', async () => {
  const compat = await import('../scripts/release-compatibility.mjs');
  const good = { configVersion: '1.3', readinessStatus: 200, schema: 'ok', pagesStatus: 200 };
  assert.equal(compat.evaluateReleaseSamples([good, good], { expectedVersion: '1.3' }).ok, true);
  assert.equal(compat.evaluateReleaseSamples([], {}).ok, false);
  const wrongVersion = compat.evaluateReleaseSamples([good, { ...good, configVersion: '1.2' }], { expectedVersion: '1.3' });
  assert.equal(wrongVersion.ok, false);
  assert.match(wrongVersion.failures.join('\n'), /config version 1\.2 != 1\.3/);
  const badSchema = compat.evaluateReleaseSamples([{ ...good, schema: 'missing' }], {});
  assert.match(badSchema.failures.join('\n'), /schema missing/);

  const safety = await import('../scripts/deployment-safety.mjs');
  const replies = [
    // warmup: old version still propagating, then a healthy window
    { version: '1.2' }, { schema: 'ok' }, 200,
    { version: '1.3' }, { schema: 'ok' }, 200,
    { version: '1.3' }, { schema: 'ok' }, 200,
  ];
  let cursor = 0;
  const fetchImpl = async () => {
    const reply = replies[cursor]; cursor += 1;
    if (typeof reply === 'number') return { status: reply, json: async () => ({}) };
    return { status: 200, json: async () => reply };
  };
  const samples = await safety.monitorRelease({
    configUrl: 'https://x/config', readinessUrl: 'https://x/readiness', pagesUrl: 'https://x/',
    expectedVersion: '1.3', samples: 2, intervalMs: 0, fetchImpl, sleep: async () => {},
  });
  assert.equal(samples.length, 2);
  await assert.rejects(
    safety.monitorRelease({
      configUrl: 'https://x/config', readinessUrl: 'https://x/readiness', pagesUrl: 'https://x/',
      expectedVersion: '9.9', samples: 1, intervalMs: 0,
      fetchImpl: async () => ({ status: 200, json: async () => ({ version: '1.3', schema: 'ok' }) }),
      sleep: async () => {},
    }),
    /monitoring window failed/,
  );
});

test('new code on old schema: runtime ensure heals additive gaps, readiness proves it', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(read('worker/schema.sql'));
  // Simulate the previous release's schema: newest additive objects absent.
  sqlite.exec('DROP TABLE deleted_identity_hashes');
  sqlite.exec('DROP INDEX idx_orders_completion_token');
  sqlite.exec('ALTER TABLE orders DROP COLUMN completion_token');
  const config = await workerCall(sqlite, '/api/config');
  assert.equal(config.status, 200, JSON.stringify(config.data));
  const ready = await workerCall(sqlite, '/api/readiness');
  assert.equal(ready.status, 200, JSON.stringify(ready.data));
  assert.equal(ready.data.ok, true, 'public readiness 200 is the schema proof; field is staff-only');
  const healed = sqlite.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='deleted_identity_hashes'",
  ).get();
  assert.ok(healed, 'ensure recreated the additive table');
});

test('new schema under old-code reads: additive objects and values are ignored, nothing lost', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(read('worker/schema.sql'));
  // A future expand step the previous code does not know about.
  sqlite.exec('ALTER TABLE orders ADD COLUMN future_flag TEXT');
  sqlite.exec('CREATE TABLE future_feature(id TEXT PRIMARY KEY, note TEXT)');
  sqlite.exec(`INSERT INTO users(id,role,name,phone,email,password_hash,created_at)
    VALUES('u1','customer','عميل','01000000001','u1@example.test','x','2026-12-31T00:00:00.000Z')`);
  sqlite.exec(`INSERT INTO orders(id,customer_id,type,place_name,pickup_address,dropoff_address,details,purchase_estimate,proposed_fare,status,completion_token,future_flag,created_at,updated_at)
    VALUES('o1','u1','purchase','مكان','أ','ب','حاجة',100,50,'published','tok-1','new-value','2026-12-31T00:00:00.000Z','2026-12-31T00:00:00.000Z')`);
  // Previous-code shaped read/write: only the columns it knows.
  const row = sqlite.prepare('SELECT id,status,proposed_fare FROM orders WHERE id=?').get('o1');
  assert.equal(row.status, 'published');
  sqlite.prepare("UPDATE orders SET status='cancelled', updated_at=? WHERE id=?")
    .run('2026-12-31T01:00:00.000Z', 'o1');
  const after = sqlite.prepare('SELECT status, completion_token, future_flag FROM orders WHERE id=?').get('o1');
  assert.equal(after.status, 'cancelled');
  assert.equal(after.completion_token, 'tok-1', 'newer data survives an old-code write');
  assert.equal(after.future_flag, 'new-value');
  const ready = await workerCall(sqlite, '/api/readiness');
  assert.equal(ready.status, 200, JSON.stringify(ready.data));
});

test('deploy and rollback workflows monitor a window and roll back on failure', () => {
  const deploy = read('.github/workflows/deploy-cloudflare-pages.yml');
  assert.match(deploy, /Monitor live release window after deploy/);
  assert.match(deploy, /EXPECTED_VERSION: '1\.3'/);
  assert.match(deploy, /deployment-safety\.mjs monitor/);
  assert.ok(deploy.indexOf('deployment-safety.mjs monitor')
    < deploy.indexOf('Roll back to previous production release on failure'),
  'monitoring runs before the rollback handler can fire');
  assert.match(deploy, /if: failure\(\) && \(env\.WORKER_DEPLOYED == '1' \|\| env\.PAGES_DEPLOYED == '1'\)/);
  const rollback = read('.github/workflows/rollback-production.yml');
  assert.match(rollback, /Monitor live release window after rollback/);
  assert.match(rollback, /deployment-safety\.mjs monitor/);
});

test('minimum version floors stay server-decided and optional by default', async () => {
  const worker = await import('../worker/src/index.js');
  assert.equal(worker.androidAppConfig({}).minimumSupportedVersionCode, 0);
  assert.equal(worker.clientUpdateConfig({}).minimumSupportedVersion, '0.0');
  assert.equal(worker.androidAppConfig({ ANDROID_MIN_SUPPORTED_VERSION_CODE: '5' }).minimumSupportedVersionCode, 5);
  const app = read('public/app.js');
  assert.match(app, /minimumCode > BUNDLED_ANDROID_VERSION_CODE/);
  assert.match(app, /compareClientVersions\(CLIENT_VERSION, minimum\) === -1 \? 'required' : 'optional'/);
});
