// CI gates / regression policy runner for Captain Ingobia.
//
// One registry classifies every tests/*.test.js file into exactly the
// layers below. `integration` is the catch-all, so a new test file can
// never silently escape CI: it lands in integration until someone
// deliberately reclassifies it.
//
// Policy enforced here (docs/security-audit-2026-12-31/ci-gates.md):
// - A layer with zero test files or zero executed tests FAILS.
// - Declared files vs executed tests are printed for every run, and
//   pass+fail+skip+todo+cancelled must equal the executed total.
// - Every skipped/todo test must carry a written reason in TAP output
//   (`# SKIP <reason>`); a bare skip fails the layer.
// - No hidden retries: one run, failure is failure. `--repeat N` is a
//   local flake hunt that fails if ANY repetition fails and reports
//   inconsistent results instead of masking them.
// - Each layer has a wall-clock budget; exceeding it fails the layer.
// - Coverage is NOT reported here: there is no measured baseline yet,
//   and this script never invents a number.
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const testsDir = join(root, 'tests');

// Order matters: first matching specific layer wins; integration is last.
export const LAYERS = [
  {
    name: 'fast',
    trigger: 'every push / pull request',
    budgetMinutes: 5,
    description: 'static checks (npm run check) + domain/build/publish guards',
    preCommand: ['npm', ['run', 'check']],
    pattern: /^(domain|frontend|performance-build|publish-guard|deployment-safety|security-hardening-ci|ci-gates)\.test\.js$/,
  },
  {
    name: 'security',
    trigger: 'every push / pull request (deep audit suites nightly = gap, see doc)',
    budgetMinutes: 15,
    description: 'auth, sessions, capabilities, roles, privacy, GPS, rate limits, IDOR',
    pattern: /security|auth|session|capabilit|role|privacy|gps|hardening|cyber|rate-limit|abuse|route-capability|legal-consent|account-export|google-return|google-signin|operational-monitoring|launch-readiness|saved-places/,
  },
  {
    name: 'property',
    trigger: 'every push / pull request (seeded, deterministic)',
    budgetMinutes: 15,
    description: 'property/boundary, fuzz + explicit mutant kills, state matrix, contract parity',
    pattern: /money-property|fuzz-mutation|math-logic|state-matrix|state-machine|contract-parity|node-worker-parity|parity-extended/,
  },
  {
    name: 'e2e',
    trigger: 'every push / pull request (local DOM/VM harness; real-browser E2E = gap)',
    budgetMinutes: 10,
    description: 'five-role journeys through the real app.js against a local API + accessibility audit',
    pattern: /e2e-performance|accessibility-audit|device-matrix|dead-ends|ux-final|order-tracking|onboarding-audit|search-filters|home-audit|offline-audit/,
  },
  {
    name: 'load',
    trigger: 'every push / pull request (local budgets; staging load = gap)',
    budgetMinutes: 10,
    description: 'polling budgets, local p95, backpressure, soak cleanup simulation',
    pattern: /load-soak|performance/,
  },
  {
    name: 'android',
    trigger: 'every push / pull request (node guards here + Gradle debug job in ci.yml)',
    budgetMinutes: 10,
    description: 'Android manifest/backup/FCM/release-gate guards; Gradle testDebugUnitTest+lintDebug+assembleDebug runs as its own CI job',
    pattern: /^android/,
  },
  {
    name: 'integration',
    trigger: 'every push / pull request',
    budgetMinutes: 20,
    description: 'catch-all: every remaining API/Worker/UI integration suite',
    pattern: null, // catch-all
  },
];

// Known gaps: layers or depths that do not exist yet. They are printed,
// never silently dropped. Keep in sync with ci-gates.md.
export const GAPS = [
  'coverage baseline: not measured yet (no script/CI gate); no percentage may be quoted until measured on a stable tree',
  'mutation score: only 15 explicit dangerous-mutant kill tests exist; no mutation tool / overall score',
  'real-browser E2E (Playwright) and TalkBack/device journeys: not present; e2e layer is a local DOM/VM harness',
  'staging load/soak against D1/Worker and Cloudflare plan limits: not measured; load layer is local only',
  'nightly deep property/fuzz with expanded cycles: not scheduled; seeded cycles run per push/PR only',
  'Android release build in CI: intentionally absent (no keystore/Firebase config in CI); debug build only',
];

export function listTestFiles() {
  return readdirSync(testsDir).filter((f) => f.endsWith('.test.js')).sort();
}

export function classify(files = listTestFiles()) {
  const byLayer = new Map(LAYERS.map((l) => [l.name, []]));
  for (const file of files) {
    const layer = LAYERS.find((l) => l.pattern && l.pattern.test(file))
      || LAYERS.find((l) => !l.pattern);
    byLayer.get(layer.name).push(file);
  }
  return byLayer;
}

export function parseTap(tap) {
  const summary = {};
  for (const key of ['tests', 'pass', 'fail', 'cancelled', 'skipped', 'todo']) {
    const m = tap.match(new RegExp(`^# ${key} (\\d+)\\s*$`, 'm'));
    summary[key] = m ? Number(m[1]) : null;
  }
  const skips = [];
  for (const line of tap.split('\n')) {
    const m = line.match(/^ok \d+ - (.+?) # (SKIP|TODO)\s*(.*)$/i);
    if (m) skips.push({ name: m[1], kind: m[2].toUpperCase(), reason: (m[3] || '').trim() });
  }
  return { summary, skips };
}

// Returns a list of policy violations (empty = layer passes policy).
export function evaluateRun({ layer, declaredFiles, tap, exitCode, durationMs }) {
  const problems = [];
  const { summary, skips } = parseTap(tap);
  if (declaredFiles.length === 0) problems.push(`layer ${layer.name}: zero test files declared`);
  for (const file of declaredFiles) {
    if (!existsSync(join(testsDir, file))) problems.push(`layer ${layer.name}: declared file missing: ${file}`);
    else if (!/\btest\s*\(/.test(readFileSync(join(testsDir, file), 'utf8'))) {
      problems.push(`layer ${layer.name}: file declares no test(): ${file}`);
    }
  }
  if (summary.tests === null) problems.push(`layer ${layer.name}: no TAP summary (runner crashed?)`);
  else {
    if (summary.tests === 0) problems.push(`layer ${layer.name}: zero tests executed`);
    const accounted = ['pass', 'fail', 'cancelled', 'skipped', 'todo']
      .reduce((sum, k) => sum + (summary[k] || 0), 0);
    if (accounted !== summary.tests) {
      problems.push(`layer ${layer.name}: count mismatch executed=${summary.tests} accounted=${accounted}`);
    }
    if ((summary.fail || 0) > 0) problems.push(`layer ${layer.name}: ${summary.fail} failing test(s)`);
    if ((summary.cancelled || 0) > 0) problems.push(`layer ${layer.name}: ${summary.cancelled} cancelled test(s)`);
  }
  for (const skip of skips) {
    if (!skip.reason) problems.push(`layer ${layer.name}: ${skip.kind} without written reason: ${skip.name}`);
  }
  if (exitCode !== 0 && (summary.fail || 0) === 0) {
    problems.push(`layer ${layer.name}: runner exit ${exitCode} with no recorded failure (crash/timeout)`);
  }
  const budgetMs = layer.budgetMinutes * 60_000;
  if (durationMs > budgetMs) {
    problems.push(`layer ${layer.name}: exceeded budget ${layer.budgetMinutes}m (took ${(durationMs / 60000).toFixed(1)}m)`);
  }
  return { problems, summary, skips };
}

function runLayerOnce(layer, files) {
  const started = Date.now();
  const result = spawnSync(
    process.execPath,
    ['--test', '--test-reporter=tap', ...files.map((f) => join('tests', f))],
    { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  const tap = `${result.stdout || ''}\n${result.stderr || ''}`;
  return { tap, exitCode: result.status ?? 1, durationMs: Date.now() - started };
}

function printList() {
  const byLayer = classify();
  const all = listTestFiles();
  console.log(`ci-gates: ${all.length} test files classified into ${LAYERS.length} layers`);
  for (const layer of LAYERS) {
    const files = byLayer.get(layer.name);
    console.log(`\n[${layer.name}] ${files.length} files, budget ${layer.budgetMinutes}m, ${layer.trigger}`);
    console.log(`  ${layer.description}`);
    for (const f of files) console.log(`  - tests/${f}`);
  }
  console.log('\nKnown gaps (documented, not hidden):');
  for (const gap of GAPS) console.log(`  GAP: ${gap}`);
  console.log('\nCoverage: not measured — no baseline exists, no percentage is claimed.');
}

function main(argv) {
  const [command, layerName, ...rest] = argv;
  if (command === '--list' || command === 'list' || !command) { printList(); return 0; }
  if (command !== 'run' || !layerName) {
    console.error('usage: node scripts/ci-gates.mjs --list | run <layer> [--repeat N]');
    return 2;
  }
  const layer = LAYERS.find((l) => l.name === layerName);
  if (!layer) { console.error(`unknown layer: ${layerName}`); return 2; }
  const repeatIdx = rest.indexOf('--repeat');
  const repeat = repeatIdx >= 0 ? Math.max(1, Number(rest[repeatIdx + 1]) || 1) : 1;
  const files = classify().get(layer.name);
  console.log(`ci-gates[${layer.name}]: declared ${files.length} files, budget ${layer.budgetMinutes}m, repeat ${repeat}`);
  if (layer.preCommand) {
    const [cmd, args] = layer.preCommand;
    console.log(`ci-gates[${layer.name}]: pre-command ${cmd} ${args.join(' ')}`);
    const pre = spawnSync(cmd, args, { cwd: root, stdio: 'inherit' });
    if (pre.status !== 0) { console.error(`ci-gates[${layer.name}]: pre-command failed`); return 1; }
  }
  const outcomes = [];
  for (let i = 1; i <= repeat; i += 1) {
    const run = runLayerOnce(layer, files);
    const { problems, summary, skips } = evaluateRun({ layer, declaredFiles: files, ...run });
    console.log(
      `ci-gates[${layer.name}] run ${i}/${repeat}: declaredFiles=${files.length} executed=${summary.tests} `
      + `pass=${summary.pass} fail=${summary.fail} skipped=${summary.skipped} todo=${summary.todo} `
      + `cancelled=${summary.cancelled} duration=${(run.durationMs / 1000).toFixed(1)}s`,
    );
    for (const skip of skips) console.log(`  ${skip.kind}: ${skip.name} — reason: ${skip.reason || '(missing)'}`);
    if (problems.length) {
      // Show the failing TAP lines so CI logs are actionable.
      for (const line of run.tap.split('\n')) if (/^not ok /.test(line)) console.log(`  ${line}`);
      for (const p of problems) console.error(`  POLICY FAIL: ${p}`);
    }
    outcomes.push(problems.length === 0);
  }
  const inconsistent = outcomes.some(Boolean) && outcomes.some((o) => !o);
  if (inconsistent) console.error(`ci-gates[${layer.name}]: FLAKY — inconsistent results across ${repeat} runs; treat as failure, quarantine with owner+deadline`);
  return outcomes.every(Boolean) ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exit(main(process.argv.slice(2)));
}
