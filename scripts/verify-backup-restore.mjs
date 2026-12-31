#!/usr/bin/env node
// Isolated restore drill for a D1 SQL backup.
//
// A backup file is UNTRUSTED input: a checksum sidecar sitting next to it
// proves nothing about who wrote either file (audit DB-15 proved a dump
// containing ATTACH DATABASE wrote a real file on disk when executed
// blindly). So this script never executes a dump as-is:
//   1. The SHA-256 sidecar must match (integrity against accidents).
//   2. Every statement is split out (string/comment aware) and checked
//      against an allowlist of dump statements. ATTACH/DETACH, dangerous
//      PRAGMAs, VACUUM, ALTER, UPDATE, SELECT, load_extension, dot-commands
//      and anything unrecognised are rejected before anything runs.
//   3. A SQLite authorizer denies ATTACH/DETACH/PRAGMA/load_extension at
//      the engine level as defence in depth, and defensive mode is on.
//   4. Restore goes to a throwaway in-memory database, or with
//      --restore-to <path> to a NEW file that must not already exist —
//      never over an existing database.
// It then checks integrity, foreign keys, critical tables and critical
// UNIQUE indexes, and fingerprints every table (row count + SHA-256 of
// canonical rows) plus the schema, so a restore can be proven equal to a
// recorded manifest with --expect-manifest.
// Reads no credentials and touches no network or production database.
//
// Usage:
//   node scripts/verify-backup-restore.mjs <backup.sql>
//        [--restore-to <new-database-file>]
//        [--manifest <out.json>] [--expect-manifest <in.json>]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const startedAt = Date.now();
const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
};
if (!file) {
  console.error('usage: node scripts/verify-backup-restore.mjs <backup.sql> [--restore-to <new-file>] [--manifest <out.json>] [--expect-manifest <in.json>]');
  process.exit(2);
}
const restoreTo = opt('--restore-to');
const manifestOut = opt('--manifest');
const manifestIn = opt('--expect-manifest');

const fail = (message) => { console.error(message); process.exit(1); };

const sqlBuffer = fs.readFileSync(file);
if (!sqlBuffer.length) fail('backup is empty');
const backupSha256 = crypto.createHash('sha256').update(sqlBuffer).digest('hex');

const sidecar = `${file}.sha256`;
if (!fs.existsSync(sidecar)) {
  fail('missing .sha256 sidecar: refusing to trust an unverified backup');
}
const expected = fs.readFileSync(sidecar, 'utf8').trim().split(/\s+/)[0].toLowerCase();
if (expected !== backupSha256) {
  fail('checksum mismatch: backup file does not match its .sha256 sidecar');
}
console.log('checksum: ok');

// --- Statement splitting (string / quoted-identifier / comment aware) ---
// Returns [{ code, raw }] where code has string literals blanked, so keyword
// checks cannot be fooled by (or falsely trigger on) literal contents.
function splitStatements(sql) {
  const statements = [];
  let code = '';
  let raw = '';
  let i = 0;
  const push = () => {
    if (code.trim()) statements.push({ code, raw });
    code = ''; raw = '';
  };
  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1] || '';
    if (ch === '-' && next === '-') { // line comment
      while (i < sql.length && sql[i] !== '\n') { raw += sql[i]; i += 1; }
      continue;
    }
    if (ch === '/' && next === '*') { // block comment
      raw += '/*'; i += 2;
      while (i < sql.length && !(sql[i] === '*' && sql[i + 1] === '/')) { raw += sql[i]; i += 1; }
      raw += '*/'; i += 2;
      code += ' ';
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') { // string / quoted ident
      const quote = ch;
      raw += ch; i += 1;
      while (i < sql.length) {
        raw += sql[i];
        if (sql[i] === quote) {
          if (sql[i + 1] === quote) { raw += sql[i + 1]; i += 2; continue; }
          i += 1; break;
        }
        i += 1;
      }
      code += quote === "'" ? "''" : '""';
      continue;
    }
    if (ch === '[') { // bracket-quoted identifier
      while (i < sql.length && sql[i] !== ']') { raw += sql[i]; i += 1; }
      raw += ']'; i += 1;
      code += '""';
      continue;
    }
    if (ch === ';') {
      raw += ch; code += ch; i += 1;
      // CREATE TRIGGER bodies contain their own semicolons; only the
      // closing END; terminates the statement.
      const inTrigger = /^\s*CREATE\s+TRIGGER\b/i.test(code) && !/\bEND\s*;?\s*$/i.test(code);
      if (!inTrigger) push();
      continue;
    }
    raw += ch; code += ch; i += 1;
  }
  push();
  return statements;
}

// --- Allowlist: only what a D1/SQLite dump legitimately contains ---
const SAFE_PRAGMAS = new Set(['foreign_keys', 'defer_foreign_keys']);
function classify(code) {
  const head = code.trim().replace(/;$/, '').trim();
  if (!head) return 'empty';
  if (head.startsWith('.')) return null; // sqlite3 dot-command
  if (/\bload_extension\s*\(/i.test(head)) return null;
  let m;
  if (/^CREATE\s+(UNIQUE\s+)?(TABLE|INDEX|VIEW|TRIGGER)\b/i.test(head)) return 'create';
  if (/^INSERT\s+(OR\s+(REPLACE|IGNORE|ABORT|FAIL|ROLLBACK)\s+)?INTO\b/i.test(head)) return 'insert';
  if (/^(BEGIN(\s+(DEFERRED|IMMEDIATE|EXCLUSIVE))?(\s+TRANSACTION)?|COMMIT|END(\s+TRANSACTION)?)$/i.test(head)) return 'transaction';
  if (/^DROP\s+(TABLE|INDEX|VIEW|TRIGGER)\s+IF\s+EXISTS\b/i.test(head)) return 'drop';
  if (/^DELETE\s+FROM\s+"?sqlite_sequence"?$/i.test(head)) return 'sequence-reset';
  if ((m = head.match(/^PRAGMA\s+([a-z_]+)\s*=\s*(ON|OFF|TRUE|FALSE|0|1)$/i))
    && SAFE_PRAGMAS.has(m[1].toLowerCase())) return 'pragma';
  return null;
}

const statements = splitStatements(sqlBuffer.toString('utf8'));
for (const [index, statement] of statements.entries()) {
  if (!classify(statement.code)) {
    const preview = statement.code.trim().replace(/\s+/g, ' ').slice(0, 80);
    fail(`refusing to execute backup: statement ${index + 1} is not an allowed dump statement: ${preview}`);
  }
}
console.log(`statements: ${statements.length} allowed, 0 rejected`);

// --- Restore target: memory, or a brand-new file only ---
let dbPath = ':memory:';
if (restoreTo) {
  if (fs.existsSync(restoreTo)) {
    fail(`refusing to restore over existing file: ${restoreTo} (restore always goes to a new database)`);
  }
  const parent = path.dirname(path.resolve(restoreTo));
  if (!fs.existsSync(parent)) fail(`restore target directory does not exist: ${parent}`);
  dbPath = restoreTo;
}

const db = new DatabaseSync(dbPath);
try { db.enableDefensive(true); } catch { /* older Node: authorizer still guards */ }
// Engine-level defence in depth, independent of the allowlist above.
// Action codes: 19=PRAGMA, 24=ATTACH, 25=DETACH, 31=FUNCTION.
db.setAuthorizer((action, arg1) => {
  if (action === 24 || action === 25) return 1;
  if (action === 19 && !SAFE_PRAGMAS.has(String(arg1 || '').toLowerCase())) return 1;
  if (action === 31 && String(arg1 || '').toLowerCase() === 'load_extension') return 1;
  return 0;
});
try {
  for (const statement of statements) db.exec(statement.raw);
} catch (error) {
  db.close();
  if (restoreTo) fs.rmSync(restoreTo, { force: true });
  fail(`restore failed: ${String(error?.message || error).slice(0, 300)}`);
}
db.setAuthorizer(null);
if (restoreTo) { try { fs.chmodSync(restoreTo, 0o600); } catch { /* best effort */ } }

const integrity = db.prepare('PRAGMA integrity_check').get();
if (!integrity || Object.values(integrity)[0] !== 'ok') {
  fail(`integrity_check failed: ${JSON.stringify(integrity)}`);
}
const fkViolations = db.prepare('PRAGMA foreign_key_check').all();
if (fkViolations.length) fail(`foreign_key_check failed: ${fkViolations.length} violation(s)`);

const CRITICAL_TABLES = ['users', 'sessions', 'orders', 'offers', 'ledger',
  'point_purchases', 'audit_log', 'complaints', 'support_threads', 'fee_exemptions'];
const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name));
const missingTables = CRITICAL_TABLES.filter((t) => !tables.has(t));
if (missingTables.length) fail(`missing critical tables: ${missingTables.join(', ')}`);

const CRITICAL_UNIQUE_INDEXES = ['idx_sessions_session_id', 'idx_sessions_refresh',
  'idx_orders_customer_idempotency', 'idx_offers_one_pending',
  'idx_saved_addresses_one_default', 'idx_coupon_redemptions_idempotency',
  'idx_delivery_codes_one_active', 'idx_point_purchases_idempotency',
  'idx_point_purchases_transfer_reference', 'idx_point_purchases_provider_checkout',
  'idx_referral_rewards_grant_token', 'idx_complaints_one_open_dispute'];
const uniqueNamed = new Set(db.prepare("SELECT name, sql FROM sqlite_master WHERE type='index'").all()
  .filter((r) => /^CREATE UNIQUE INDEX/i.test(String(r.sql || '').trim()))
  .map((r) => r.name));
const missingUnique = CRITICAL_UNIQUE_INDEXES.filter((i) => !uniqueNamed.has(i));
if (missingUnique.length) fail(`missing/non-unique critical indexes: ${missingUnique.join(', ')}`);

// --- Fingerprints: schema + every table's canonical rows ---
const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');
const schemaRows = db.prepare(
  "SELECT type, name, tbl_name, COALESCE(sql,'') AS sql FROM sqlite_master ORDER BY type, name",
).all();
const schemaSha256 = sha256(schemaRows.map((r) => `${r.type}|${r.name}|${r.tbl_name}|${r.sql}`).join('\n'));

const canonicalValue = (value) => {
  if (value === null) return 'null';
  if (value instanceof Uint8Array) return `blob:${Buffer.from(value).toString('base64')}`;
  return `${typeof value}:${String(value)}`;
};
const tableFingerprints = {};
for (const table of [...tables].sort()) {
  const rows = db.prepare(`SELECT * FROM "${table.replace(/"/g, '""')}"`).all();
  const rowHashes = rows.map((row) => sha256(
    Object.keys(row).sort().map((k) => `${k}=${canonicalValue(row[k])}`).join('|'),
  )).sort();
  tableFingerprints[table] = { rows: rows.length, sha256: sha256(rowHashes.join('\n')) };
}

const manifest = {
  version: 1,
  backupSha256,
  schemaSha256,
  tables: tableFingerprints,
  elapsedMs: Date.now() - startedAt,
};

if (manifestIn) {
  const expectedManifest = JSON.parse(fs.readFileSync(manifestIn, 'utf8'));
  const mismatches = [];
  if (expectedManifest.schemaSha256 !== schemaSha256) mismatches.push('schema');
  const names = new Set([...Object.keys(expectedManifest.tables || {}), ...Object.keys(tableFingerprints)]);
  for (const name of names) {
    const a = expectedManifest.tables?.[name];
    const b = tableFingerprints[name];
    if (!a || !b || a.rows !== b.rows || a.sha256 !== b.sha256) mismatches.push(name);
  }
  if (mismatches.length) fail(`fingerprint mismatch against manifest: ${mismatches.join(', ')}`);
  console.log('fingerprints: match expected manifest');
}
if (manifestOut) {
  fs.writeFileSync(manifestOut, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
  console.log(`manifest: written to ${manifestOut}`);
}

const counts = {};
for (const table of CRITICAL_TABLES) counts[table] = tableFingerprints[table].rows;
console.log(`restore drill ok: integrity ok, foreign keys ok, schema ${schemaSha256.slice(0, 12)}, `
  + `rows ${JSON.stringify(counts)}, elapsedMs=${manifest.elapsedMs}`
  + (restoreTo ? `, restored to new database ${restoreTo}` : ''));
db.close();
