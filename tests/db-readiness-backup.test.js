'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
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

async function workerReadiness(mutate) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(read('worker/schema.sql'));
  if (mutate) sqlite.exec(mutate);
  const worker = await import('../worker/src/index.js');
  const response = await worker.default.fetch(
    new Request('https://api.example.test/api/readiness', {
      headers: { Origin: 'https://ingobia.pages.dev' },
    }),
    { DB: fakeD1(sqlite), ENVIRONMENT: 'production', DELIVERY_CODE_SECRET: 'test-delivery-secret-123456' },
  );
  return { status: response.status, data: await response.json() };
}

test('Worker readiness fails when a critical index exists but is not UNIQUE', async () => {
  const result = await workerReadiness(`
    DROP INDEX idx_point_purchases_transfer_reference;
    CREATE INDEX idx_point_purchases_transfer_reference
      ON point_purchases(transfer_reference) WHERE transfer_reference IS NOT NULL;`);
  assert.equal(result.status, 503, JSON.stringify(result.data));
  assert.equal(result.data.schema, undefined, 'C-11: staff-only');
});

test('Worker readiness fails when an inline UNIQUE constraint is missing', async () => {
  // Recreate ledger without UNIQUE(reference): same table/columns/indexes,
  // weaker constraint. Readiness must not call that ready.
  const result = await workerReadiness(`
    ALTER TABLE ledger RENAME TO ledger_old;
    CREATE TABLE ledger (
      id TEXT PRIMARY KEY, user_id TEXT, order_id TEXT, type TEXT NOT NULL,
      amount REAL NOT NULL, reference TEXT NOT NULL, metadata TEXT, created_at TEXT NOT NULL);
    DROP TABLE ledger_old;`);
  assert.equal(result.status, 503, JSON.stringify(result.data));
  assert.equal(result.data.schema, undefined, 'C-11: staff-only');
});

test('runtime ALTER definitions carry the migration CHECK constraints', () => {
  for (const file of ['src/server.js', 'worker/src/index.js']) {
    const source = read(file);
    assert.match(source, /pickup_accuracy>0 AND pickup_accuracy<=100000/, file);
    assert.match(source, /dropoff_accuracy>0 AND dropoff_accuracy<=100000/, file);
    assert.match(source, /ride_vehicle_type IN \('taxi','private_car','microbus','motorcycle'\)/, file);
    assert.match(source, /preferred_captain_gender IN \('any','male','female'\)/, file);
    assert.match(source, /passenger_gender IN \('male','female'\)/, file);
    assert.match(source, /pickup_pin_confirmed IN \(0,1\)/, file);
    assert.match(source, /gender IS NULL OR gender IN \('male','female'\)/, file);
  }
  // Canonical schema matches migration 0003 for ride_vehicle_type.
  assert.match(read('worker/schema.sql'),
    /ride_vehicle_type TEXT CHECK\(ride_vehicle_type IS NULL OR ride_vehicle_type IN/);
});

test('backup script checksum-verifies, locks permissions, and rejects garbage exports', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-backup-'));
  try {
    const bin = path.join(dir, 'bin');
    fs.mkdirSync(bin);
    const stub = (body) => {
      fs.writeFileSync(path.join(bin, 'npx'), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
    };
    const runBackup = () => spawnSync('bash', [path.join(root, 'scripts/backup-d1.sh')], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, BACKUP_DIR: path.join(dir, 'out') },
    });

    stub('while [ $# -gt 0 ]; do if [ "$1" = "--output" ]; then out="$2"; fi; shift; done\n'
      + 'printf "CREATE TABLE users (id TEXT PRIMARY KEY);\\n" > "$out"');
    const ok = runBackup();
    assert.equal(ok.status, 0, ok.stderr);
    const files = fs.readdirSync(path.join(dir, 'out'));
    const sqlFile = files.find((f) => f.endsWith('.sql'));
    assert.ok(sqlFile, files.join(','));
    assert.ok(files.includes(`${sqlFile}.sha256`));
    assert.equal(fs.statSync(path.join(dir, 'out', sqlFile)).mode & 0o777, 0o600);
    const digest = crypto.createHash('sha256')
      .update(fs.readFileSync(path.join(dir, 'out', sqlFile))).digest('hex');
    assert.match(fs.readFileSync(path.join(dir, 'out', `${sqlFile}.sha256`), 'utf8'),
      new RegExp(`^${digest}\\s`));

    stub('while [ $# -gt 0 ]; do if [ "$1" = "--output" ]; then out="$2"; fi; shift; done\n'
      + 'printf "not a dump" > "$out"');
    const bad = runBackup();
    assert.notEqual(bad.status, 0);
    assert.equal(fs.readdirSync(path.join(dir, 'out')).filter((f) => f.endsWith('.sql')).length, 1,
      'garbage export must not be kept as a second backup');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('restore drill verifies checksum, integrity, and critical unique indexes locally', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-restore-'));
  try {
    const dump = `${read('worker/schema.sql')}\n`
      + "INSERT INTO users(id,role,name,phone,password_hash,created_at) VALUES('u1','customer','t','0100','x','2026-01-01');\n";
    const file = path.join(dir, 'backup.sql');
    fs.writeFileSync(file, dump);
    const digest = crypto.createHash('sha256').update(dump).digest('hex');
    fs.writeFileSync(`${file}.sha256`, `${digest}  backup.sql\n`);
    const verify = () => spawnSync(process.execPath,
      [path.join(root, 'scripts/verify-backup-restore.mjs'), file], { encoding: 'utf8' });

    const ok = verify();
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /restore drill ok/);
    assert.match(ok.stdout, /"users":1/);

    fs.appendFileSync(file, '-- tampered\n');
    const tampered = verify();
    assert.notEqual(tampered.status, 0);
    assert.match(tampered.stderr, /checksum mismatch/);

    // A dump whose critical index lost its UNIQUE must fail the drill even
    // with a matching checksum.
    const weak = dump.replace(
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_delivery_codes_one_active',
      'CREATE INDEX IF NOT EXISTS idx_delivery_codes_one_active');
    fs.writeFileSync(file, weak);
    fs.writeFileSync(`${file}.sha256`,
      `${crypto.createHash('sha256').update(weak).digest('hex')}  backup.sql\n`);
    const weakResult = verify();
    assert.notEqual(weakResult.status, 0);
    assert.match(weakResult.stderr, /idx_delivery_codes_one_active/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('stale same-named indexes are repaired by runtime ensure (live 503 regression)', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(read('worker/schema.sql'));
  // Recreate the exact pre-repair live D1 shapes.
  sqlite.exec(`
    DROP INDEX idx_sessions_user;
    CREATE INDEX idx_sessions_user ON sessions(user_id);
    DROP INDEX idx_fee_tiers_active_min;
    CREATE INDEX idx_fee_tiers_active_min ON fee_tiers(active, min_fare);
    DROP INDEX idx_fraud_flags_status_created;
    CREATE INDEX idx_fraud_flags_status_created ON fraud_flags(status, created_at DESC);
  `);
  const worker = await import('../worker/src/index.js');
  const env = { DB: fakeD1(sqlite), ENVIRONMENT: 'production', DELIVERY_CODE_SECRET: 'test-delivery-secret-123456' };
  const before = await worker.default.fetch(
    new Request('https://api.example.test/api/readiness', { headers: { Origin: 'https://ingobia.pages.dev' } }), env);
  assert.equal(before.status, 503);
  // Any ordinary API route runs runtime ensure, which must heal the indexes.
  const config = await worker.default.fetch(
    new Request('https://api.example.test/api/config', { headers: { Origin: 'https://ingobia.pages.dev' } }), env);
  assert.equal(config.status, 200);
  const after = await worker.default.fetch(
    new Request('https://api.example.test/api/readiness', { headers: { Origin: 'https://ingobia.pages.dev' } }), env);
  assert.equal(after.status, 200);
  assert.equal((await after.json()).ok, true);
});
