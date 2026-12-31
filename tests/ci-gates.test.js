const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');

async function gates() {
  return import(path.join(root, 'scripts', 'ci-gates.mjs'));
}

test('ci gates: every test file is classified exactly once and no layer is empty', async () => {
  const { LAYERS, classify, listTestFiles } = await gates();
  const files = listTestFiles();
  const byLayer = classify(files);
  const classified = [...byLayer.values()].flat();
  assert.equal(classified.length, files.length, 'classified count must equal files on disk');
  assert.equal(new Set(classified).size, files.length, 'no file may appear in two layers');
  assert.deepEqual([...classified].sort(), files, 'no test file may escape CI');
  for (const layer of LAYERS) {
    assert.ok(byLayer.get(layer.name).length > 0, `layer ${layer.name} must not be empty`);
    assert.ok(layer.budgetMinutes > 0, `layer ${layer.name} needs a time budget`);
  }
  const names = LAYERS.map((l) => l.name);
  for (const required of ['fast', 'integration', 'security', 'property', 'e2e', 'android', 'load']) {
    assert.ok(names.includes(required), `missing layer ${required}`);
  }
});

test('ci gates: zero executed tests, count mismatch and bare skips fail policy', async () => {
  const { LAYERS, evaluateRun } = await gates();
  const layer = LAYERS.find((l) => l.name === 'fast');
  const base = { layer, declaredFiles: ['domain.test.js'], exitCode: 0, durationMs: 1000 };

  const zero = evaluateRun({ ...base, tap: '# tests 0\n# pass 0\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n' });
  assert.ok(zero.problems.some((p) => p.includes('zero tests')), 'zero tests must fail');

  const mismatch = evaluateRun({ ...base, tap: '# tests 3\n# pass 2\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n' });
  assert.ok(mismatch.problems.some((p) => p.includes('count mismatch')), 'count mismatch must fail');

  const bareSkip = evaluateRun({
    ...base,
    tap: 'ok 1 - something # SKIP\n# tests 1\n# pass 0\n# fail 0\n# cancelled 0\n# skipped 1\n# todo 0\n',
  });
  assert.ok(bareSkip.problems.some((p) => p.includes('without written reason')), 'bare skip must fail');

  const reasonedSkip = evaluateRun({
    ...base,
    tap: 'ok 1 - something # SKIP needs staging D1, tracked in ci-gates.md\n# tests 1\n# pass 0\n# fail 0\n# cancelled 0\n# skipped 1\n# todo 0\n',
  });
  assert.deepEqual(reasonedSkip.problems, [], 'skip with written reason is reported, not hidden');

  const crash = evaluateRun({ ...base, exitCode: 1, tap: '# tests 1\n# pass 1\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n' });
  assert.ok(crash.problems.some((p) => p.includes('crash')), 'nonzero exit without recorded failure must fail');

  const overBudget = evaluateRun({
    ...base,
    durationMs: (layer.budgetMinutes + 1) * 60000,
    tap: '# tests 1\n# pass 1\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n',
  });
  assert.ok(overBudget.problems.some((p) => p.includes('budget')), 'exceeding layer budget must fail');
});

test('ci gates: workflow runs every layer without masking failures', async () => {
  const { LAYERS, GAPS } = await gates();
  const workflow = fs.readFileSync(path.join(root, '.github', 'workflows', 'ci.yml'), 'utf8');
  for (const layer of LAYERS) {
    assert.ok(workflow.includes(layer.name), `ci.yml must run layer ${layer.name}`);
  }
  assert.ok(workflow.includes('scripts/ci-gates.mjs run'), 'ci.yml must use the gates runner');
  assert.ok(!/^\s*continue-on-error\s*:/m.test(workflow), 'no layer may mask failure with continue-on-error');
  assert.ok(!/ci-gates\.mjs[^\n]*\|\|\s*true/.test(workflow), 'no layer may mask failure with || true');
  assert.ok(GAPS.length >= 5, 'known gaps must stay documented in the registry');
  const doc = fs.readFileSync(
    path.join(root, 'docs', 'security-audit-2026-12-31', 'ci-gates.md'), 'utf8',
  );
  for (const layer of LAYERS) assert.ok(doc.includes(layer.name), `ci-gates.md must document ${layer.name}`);
  assert.ok(!/\b\d{1,3}(\.\d+)?%\s*(coverage|تغطية)/i.test(doc), 'no invented coverage percentage');
});
