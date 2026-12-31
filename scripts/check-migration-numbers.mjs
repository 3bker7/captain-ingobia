#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const migrationsDir = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.join(root, 'worker', 'migrations');

// Historical production-safety exception: these two files already share 0006.
// Do not rename either one until the production d1_migrations ledger and the
// actual orders/schema state have been reconciled read-only; renaming an
// already-recorded migration can make Wrangler treat it as new and re-apply
// SQL that was not written to be idempotent. This allowlist is exact: a third
// 0006 file, a renamed legacy file, or any other duplicate number fails CI.
const LEGACY_DUPLICATES = new Map([
  ['0006', ['0006_operations.sql', '0006_provider_ready.sql']],
]);

const files = fs.readdirSync(migrationsDir)
  .filter((name) => name.endsWith('.sql'))
  .sort();
const errors = [];
const byNumber = new Map();

for (const file of files) {
  const match = /^(\d{4})_[a-z0-9]+(?:_[a-z0-9]+)*\.sql$/.exec(file);
  if (!match) {
    errors.push(`invalid migration filename: ${file} (expected NNNN_snake_case.sql)`);
    continue;
  }
  const group = byNumber.get(match[1]) || [];
  group.push(file);
  byNumber.set(match[1], group);
}

for (const [number, group] of byNumber) {
  if (group.length < 2) continue;
  const legacy = LEGACY_DUPLICATES.get(number);
  const exactLegacy = legacy
    && group.length === legacy.length
    && group.every((file, index) => file === legacy[index]);
  if (!exactLegacy) {
    errors.push(`duplicate migration number ${number}: ${group.join(', ')}`);
  }
}

const numbers = [...byNumber.keys()].map(Number).sort((a, b) => a - b);
if (numbers.length) {
  for (let expected = numbers[0]; expected <= numbers[numbers.length - 1]; expected += 1) {
    if (!byNumber.has(String(expected).padStart(4, '0'))) {
      errors.push(`missing migration number ${String(expected).padStart(4, '0')}`);
    }
  }
}
for (const file of files) {
  const content = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
  if (!content.trim()) errors.push(`empty migration file: ${file}`);
  if (!/\b(CREATE|ALTER|INSERT|UPDATE|DELETE|DROP|PRAGMA)\b/i.test(content)) {
    errors.push(`migration file has no SQL statement keyword: ${file}`);
  }
}

for (const [number, legacy] of LEGACY_DUPLICATES) {
  const group = byNumber.get(number) || [];
  const exactLegacy = group.length === legacy.length
    && group.every((file, index) => file === legacy[index]);
  if (!exactLegacy) {
    errors.push(
      `legacy migration exception ${number} changed: expected exactly ${legacy.join(', ')}; `
      + 'reconcile production d1_migrations read-only before renaming or adding files',
    );
  }
}

if (errors.length) {
  console.error('Migration numbering check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log(
  `Migration numbering OK: ${files.length} files; `
  + 'only documented legacy duplicate is 0006_operations.sql + 0006_provider_ready.sql.',
);
