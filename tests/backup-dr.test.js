'use strict';
// Backup verify isolation + DR drill (audit DB-15): a backup dump is
// untrusted input and must never execute ATTACH/PRAGMA/etc. on this machine.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const schema = fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8');

function writeDump(dir, sql, name = 'backup.sql') {
  const file = path.join(dir, name);
  fs.writeFileSync(file, sql);
  fs.writeFileSync(`${file}.sha256`,
    `${crypto.createHash('sha256').update(sql).digest('hex')}  ${name}\n`);
  return file;
}
const verify = (file, extra = []) => spawnSync(process.execPath,
  [path.join(root, 'scripts/verify-backup-restore.mjs'), file, ...extra],
  { encoding: 'utf8' });

test('hostile dump statements are rejected before execution (DB-15)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-dr-'));
  try {
    const attached = path.join(dir, 'attached.db');
    const hostile = [
      `ATTACH DATABASE '${attached}' AS x; CREATE TABLE x.pwned(a);`,
      'PRAGMA journal_mode=WAL;',
      'PRAGMA writable_schema=ON;',
      "SELECT load_extension('evil');",
      'VACUUM INTO \'escape.db\';',
      'UPDATE users SET role=\'developer\';',
      'ALTER TABLE users ADD COLUMN backdoor TEXT;',
      '.shell rm -rf /',
      'WITH x AS (SELECT 1) DELETE FROM users;',
    ];
    for (const sql of hostile) {
      const file = writeDump(dir, `${schema}\n${sql}\n`);
      const result = verify(file);
      assert.notEqual(result.status, 0, `must reject: ${sql}`);
      assert.match(result.stderr, /refusing to execute backup/, sql);
    }
    assert.equal(fs.existsSync(attached), false, 'ATTACH must not create a file');
    assert.equal(fs.existsSync(path.join(dir, 'escape.db')), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('dump-shaped statements pass, including hostile-looking string literals', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-dr-'));
  try {
    const dump = 'PRAGMA defer_foreign_keys=TRUE;\nPRAGMA foreign_keys=OFF;\n'
      + `${schema}\n`
      + "INSERT INTO users(id,role,name,phone,password_hash,created_at) VALUES"
      + "('u1','customer','ATTACH DATABASE x; PRAGMA journal_mode=WAL;','0100','x','2026-01-01');\n"
      + 'PRAGMA foreign_keys=ON;\n';
    const result = verify(writeDump(dir, dump));
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /restore drill ok/);
    assert.match(result.stdout, /elapsedMs=\d+/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('restore goes to a new database only and fingerprints match a manifest', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-dr-'));
  try {
    const dump = `${schema}\n`
      + "INSERT INTO users(id,role,name,phone,password_hash,created_at) VALUES('u1','customer','t','0100','x','2026-01-01');\n";
    const file = writeDump(dir, dump);
    const restored = path.join(dir, 'restored-new.db');
    const manifest = path.join(dir, 'manifest.json');

    const first = verify(file, ['--restore-to', restored, '--manifest', manifest]);
    assert.equal(first.status, 0, first.stderr);
    assert.ok(fs.existsSync(restored));
    assert.equal(fs.statSync(restored).mode & 0o777, 0o600);
    const parsed = JSON.parse(fs.readFileSync(manifest, 'utf8'));
    assert.equal(parsed.tables.users.rows, 1);
    assert.match(parsed.schemaSha256, /^[0-9a-f]{64}$/);

    // Never over an existing database.
    const again = verify(file, ['--restore-to', restored]);
    assert.notEqual(again.status, 0);
    assert.match(again.stderr, /refusing to restore over existing file/);

    // Same dump proves equal to the manifest; a changed row does not.
    const match = verify(file, ['--expect-manifest', manifest]);
    assert.equal(match.status, 0, match.stderr);
    assert.match(match.stdout, /fingerprints: match/);

    const changed = writeDump(dir, dump.replace("'t'", "'changed'"), 'changed.sql');
    const mismatch = verify(changed, ['--expect-manifest', manifest]);
    assert.notEqual(mismatch.status, 0);
    assert.match(mismatch.stderr, /fingerprint mismatch.*users/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('backup script refuses zero retention and shallow backup dirs', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-dr-'));
  try {
    const run = (env) => spawnSync('bash', [path.join(root, 'scripts/backup-d1.sh')],
      { encoding: 'utf8', env: { ...process.env, ...env } });
    const zero = run({ BACKUP_DIR: path.join(dir, 'out'), BACKUP_RETENTION_DAYS: '0' });
    assert.notEqual(zero.status, 0);
    assert.match(zero.stderr, /positive integer/);
    const shallow = run({ BACKUP_DIR: '/tmp' });
    assert.notEqual(shallow.status, 0);
    assert.match(shallow.stderr, /refusing/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
