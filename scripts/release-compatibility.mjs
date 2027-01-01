#!/usr/bin/env node
// Release compatibility guard: code rollback is only real while the schema
// stays readable by the previous code. That means expand-only migrations:
// additive tables/columns/indexes first, backfill second, and any contract
// step (drop/rename/rebuild) in a later release after the old code is gone.
//
// Historical migrations up to 0041 are reported, not re-judged: several
// rebuild tables (0002/0015/0034) and must never be re-applied blindly
// (docs/DEPLOYMENT.md). Every migration after that baseline must be
// expand-only or carry an explicit reviewed marker for the risky part.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const EXPAND_ONLY_BASELINE = 41;

const stripComments = (sql) => sql
  .replace(/--[^\n]*/g, ' ')
  .replace(/\/\*[\s\S]*?\*\//g, ' ');

export function classifyMigration(sql) {
  const body = stripComments(String(sql || ''));
  const findings = [];
  const destructive = [
    [/\bDROP\s+TABLE\b/i, 'drop-table'],
    [/\bDROP\s+COLUMN\b/i, 'drop-column'],
    [/\bRENAME\s+(?:TO|COLUMN)\b/i, 'rename'],
    [/\bCREATE\s+TABLE\s+(?!IF\s+NOT\s+EXISTS\b)[A-Za-z_][\w]*_new\b/i, 'table-rebuild'],
    [/\bALTER\s+TABLE\s+\w+\s+ALTER\b/i, 'alter-column'],
  ];
  for (const [pattern, kind] of destructive) {
    if (pattern.test(body)) findings.push({ kind, severity: 'destructive' });
  }
  // ADD COLUMN ... NOT NULL without DEFAULT breaks old-code inserts that do
  // not know the column, and fails outright on a populated table.
  for (const match of body.matchAll(/ADD\s+COLUMN\s+[^;]+/gi)) {
    if (/\bNOT\s+NULL\b/i.test(match[0]) && !/\bDEFAULT\b/i.test(match[0])) {
      findings.push({ kind: 'not-null-without-default', severity: 'destructive' });
    }
  }
  if (/\bCREATE\s+UNIQUE\s+INDEX\b/i.test(body)) {
    findings.push({ kind: 'unique-index', severity: 'review' });
  }
  if (/^\s*(?:UPDATE|DELETE)\b/im.test(body)) {
    findings.push({ kind: 'data-write', severity: 'review' });
  }
  return findings;
}

export function checkMigrationsDir(dir) {
  const files = fs.readdirSync(dir).filter((name) => name.endsWith('.sql')).sort();
  const errors = [];
  const historical = [];
  for (const file of files) {
    const number = Number(/^(\d{4})_/.exec(file)?.[1] || 0);
    const sql = fs.readFileSync(path.join(dir, file), 'utf8');
    const findings = classifyMigration(sql);
    if (number <= EXPAND_ONLY_BASELINE) {
      for (const finding of findings) historical.push({ file, ...finding });
      continue;
    }
    for (const finding of findings) {
      if (finding.severity === 'destructive' && /release-compat:\s*enum-widening rebuild reviewed/.test(sql)
        && ['drop-table','rename','table-rebuild'].includes(finding.kind)) {
        historical.push({ file, ...finding, reviewed: true });
      } else if (finding.severity === 'destructive') {
        errors.push(
          `${file}: ${finding.kind} is not expand-only; split it into expand -> backfill -> `
          + 'contract in a later release after the previous code is retired',
        );
      } else if (finding.kind === 'unique-index'
        && !/release-compat:\s*unique-index duplicates-checked/.test(sql)) {
        errors.push(
          `${file}: unique index can fail on existing duplicates; check duplicates first and `
          + 'mark it with "-- release-compat: unique-index duplicates-checked"',
        );
      } else if (finding.kind === 'data-write'
        && !/release-compat:\s*backfill reviewed/.test(sql)) {
        errors.push(
          `${file}: data-write migration must be idempotent and old-code safe; mark it with `
          + '"-- release-compat: backfill reviewed" after proving both',
        );
      }
    }
  }
  return { files, errors, historical };
}

// Monitoring-window verdict for a fresh deploy. Strict on purpose: a sample
// with the wrong version, a non-ok schema, or a failed page means the new
// release is not proven, and the workflow rolls back instead of declaring
// success on a single lucky curl.
export function evaluateReleaseSamples(samples, { expectedVersion = null } = {}) {
  const failures = [];
  if (!Array.isArray(samples) || samples.length === 0) {
    return { ok: false, failures: ['no monitoring samples'] };
  }
  samples.forEach((sample, index) => {
    const label = `sample ${index + 1}`;
    if (sample.readinessStatus !== 200) failures.push(`${label}: readiness HTTP ${sample.readinessStatus}`);
    // Public readiness hides the schema field (C-11); HTTP 200 already
    // means schema ok, 503 means missing. Fail only on a disclosed bad value.
    if (sample.schema && sample.schema !== 'ok') failures.push(`${label}: schema ${sample.schema}`);
    if (sample.pagesStatus !== 200) failures.push(`${label}: pages HTTP ${sample.pagesStatus}`);
    if (expectedVersion && sample.configVersion !== expectedVersion) {
      failures.push(`${label}: config version ${sample.configVersion || 'unknown'} != ${expectedVersion}`);
    }
  });
  return { ok: failures.length === 0, failures };
}

async function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const dir = process.argv[2] ? path.resolve(process.argv[2]) : path.join(root, 'worker', 'migrations');
  const { files, errors, historical } = checkMigrationsDir(dir);
  const destructiveHistorical = historical.filter((f) => f.severity === 'destructive');
  if (errors.length) {
    console.error('Release compatibility check failed:');
    for (const error of errors) console.error(`- ${error}`);
    process.exit(1);
  }
  console.log(
    `Release compatibility OK: ${files.length} migrations; expand-only enforced after `
    + `${String(EXPAND_ONLY_BASELINE).padStart(4, '0')}; `
    + `${destructiveHistorical.length} historical destructive step(s) reported, never re-applied blindly.`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(String(error?.message || error));
    process.exit(1);
  });
}
