'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

function migrationCheck(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-migrations-'));
  try {
    const validNumbers = files.map((file) => /^(\d{4})_/.exec(file)?.[1]).filter(Boolean).map(Number);
    const max = Math.max(...validNumbers, 6);
    const all = new Set(files);
    for (let n = 1; n <= max; n += 1) {
      if (n === 6) continue;
      const prefix = `${String(n).padStart(4, '0')}_`;
      if (![...all].some((file) => file.startsWith(prefix))) all.add(`${prefix}fixture.sql`);
    }
    for (const file of all) fs.writeFileSync(path.join(dir, file), 'CREATE TABLE fixture(id TEXT);\n');
    return spawnSync(process.execPath, [path.join(root, 'scripts/check-migration-numbers.mjs'), dir], {
      encoding: 'utf8',
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function fakeD1(sqlite) {
  const prepare = (sql) => {
    let params = [];
    const statement = {
      bind(...values) { params = values.map((value) => value === undefined ? null : value); return statement; },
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
        const out = statements.map((statement) => statement._run());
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

test('migration numbering allows only the exact documented legacy 0006 pair', () => {
  const legacy = ['0006_operations.sql', '0006_provider_ready.sql'];
  const ok = migrationCheck([...legacy, '0028_next.sql']);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /only documented legacy duplicate/);

  const duplicate = migrationCheck([...legacy, '0028_first.sql', '0028_second.sql']);
  assert.notEqual(duplicate.status, 0);
  assert.match(duplicate.stderr, /duplicate migration number 0028/);

  const thirdLegacy = migrationCheck([...legacy, '0006_third.sql']);
  assert.notEqual(thirdLegacy.status, 0);
  assert.match(thirdLegacy.stderr, /duplicate migration number 0006|legacy migration exception 0006 changed/);

  const renamedLegacy = migrationCheck(['0006_operations.sql', '0028_provider_ready.sql']);
  assert.notEqual(renamedLegacy.status, 0);
  assert.match(renamedLegacy.stderr, /legacy migration exception 0006 changed/);

  const malformed = migrationCheck([...legacy, '28_next.sql']);
  assert.notEqual(malformed.status, 0);
  assert.match(malformed.stderr, /invalid migration filename/);
});

test('CI and deploy verify run the migration-number guard before check/test', () => {
  for (const file of ['.github/workflows/ci.yml', '.github/workflows/deploy-cloudflare-pages.yml']) {
    const workflow = read(file);
    assert.match(workflow, /npm run check:migrations/);
    // CI runs check inside the fast ci-gates layer; deploy runs it directly.
    const checkStep = workflow.includes('npm run check\n')
      ? workflow.indexOf('npm run check\n')
      : workflow.indexOf('scripts/ci-gates.mjs run');
    assert.ok(checkStep > 0, `${file} runs check directly or via ci-gates`);
    assert.ok(workflow.indexOf('npm run check:migrations') < checkStep);
  }
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.scripts['check:migrations'], 'node scripts/check-migration-numbers.mjs');
  assert.match(pkg.scripts.check, /^npm run check:migrations &&/);
});

test('Worker readiness requires critical tables, columns, and indexes', async () => {
  const ready = await workerReadiness();
  assert.equal(ready.status, 200, JSON.stringify(ready.data));
  assert.equal(ready.data.ok, true, 'public readiness hides schema (C-11); 200 is the proof');

  for (const [label, mutate] of [
    ['missing table', 'DROP TABLE trust_incidents'],
    ['missing order column', 'ALTER TABLE orders DROP COLUMN fare_credit_applied'],
    ['missing support column', 'ALTER TABLE support_messages DROP COLUMN body'],
    ['missing correctness index', 'DROP INDEX idx_delivery_codes_one_active'],
    ['missing session index', 'DROP INDEX idx_sessions_refresh'],
    ['missing one-open-appeal index', 'DROP INDEX idx_support_one_open_appeal'],
  ]) {
    const result = await workerReadiness(mutate);
    assert.equal(result.status, 503, `${label}: ${JSON.stringify(result.data)}`);
    assert.equal(result.data.ok, false, label);
  }
});

test('Node readiness is ok on a freshly initialized database', async () => {
  const server = createApp({ dbPath: ':memory:' });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/readiness`);
    const data = await response.json();
    assert.equal(response.status, 200, JSON.stringify(data));
    assert.equal(data.ok, true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('deployment docs forbid blind D1 apply and describe both publish paths', () => {
  const docs = read('docs/DEPLOYMENT.md');
  assert.match(docs, /لا تشغّل `wrangler d1 migrations apply` على الإنتاج/);
  assert.match(docs, /d1_migrations/);
  assert.match(docs, /0006_operations\.sql/);
  assert.match(docs, /0006_provider_ready\.sql/);
  assert.match(docs, /Cloudflare Git integration/);
  assert.match(docs, /GitHub Actions/);
  assert.match(docs, /مساران منفصلان/);
});

test('production deploys are main-only, serial, and SHA-pinned', async () => {
  const safety = await import('../scripts/deployment-safety.mjs');
  assert.equal(safety.assertMainRef('refs/heads/main'), true);
  for (const ref of ['refs/heads/dev', 'refs/tags/v1', '', undefined]) {
    assert.throws(() => safety.assertMainRef(ref), /main-only/);
  }
  for (const file of [
    '.github/workflows/deploy-cloudflare-pages.yml',
    '.github/workflows/deploy-firebase-hosting.yml',
    '.github/workflows/rollback-production.yml',
  ]) {
    const workflow = read(file);
    assert.match(workflow, /refs\/heads\/main/, file);
    assert.match(workflow, /concurrency:\n  group: production-deploy\n  cancel-in-progress: false/, file);
    assert.match(workflow, /environment: production/, file);
    for (const line of workflow.split('\n').filter((l) => l.includes('uses:'))) {
      assert.match(line, /@[0-9a-f]{40} # v/, `${file}: unpinned action: ${line.trim()}`);
    }
  }
  for (const file of ['.github/workflows/ci.yml']) {
    for (const line of read(file).split('\n').filter((l) => l.includes('uses:'))) {
      assert.match(line, /@[0-9a-f]{40} # v/, `${file}: unpinned action: ${line.trim()}`);
    }
  }
});

test('deploy ships one tested artifact and never rebuilds after tests', () => {
  const workflow = read('.github/workflows/deploy-cloudflare-pages.yml');
  const testAt = workflow.indexOf('npm test');
  const packageAt = workflow.indexOf('release-artifact.tar.gz');
  assert.ok(testAt > -1 && packageAt > testAt, 'artifact is packaged after tests');
  assert.equal(workflow.match(/npm run build:web/g).length, 1, 'exactly one build, before tests');
  assert.ok(workflow.indexOf('npm run build:web') < testAt);
  assert.match(workflow, /sha256sum -c release-artifact\.tar\.gz\.sha256/);
  assert.match(workflow, /workingDirectory: release\/worker/);
  assert.match(workflow, /pages deploy release\/public/);
  assert.doesNotMatch(workflow, /pages deploy public /);
  const firebase = read('.github/workflows/deploy-firebase-hosting.yml');
  assert.ok(firebase.indexOf('npm test') < firebase.indexOf('firebase-tools@16.0.1 deploy'));
  assert.equal(firebase.match(/npm run build:web/g).length, 1);
});

test('previous release is recorded and rollback is real for Worker and Pages', async () => {
  const safety = await import('../scripts/deployment-safety.mjs');
  assert.equal(safety.parseWorkerVersionId({
    result: { deployments: [{ versions: [{ version_id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', percentage: 100 }] }] },
  }), 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee');
  assert.equal(safety.parsePagesDeploymentId({
    result: [
      { id: 'preview-deployment-1', environment: 'preview', latest_stage: { status: 'success' } },
      { id: 'production-deployment-1', environment: 'production', latest_stage: { status: 'success' } },
    ],
  }), 'production-deployment-1');
  assert.throws(() => safety.parseWorkerVersionId({ result: { deployments: [] } }), /Worker version/);
  assert.throws(() => safety.validatePreviousRecord({ workerVersionId: 'x; rm -rf' }), /invalid/);
  assert.throws(() => safety.validatePreviousRecord({}), /no Worker version/);

  const workflow = read('.github/workflows/deploy-cloudflare-pages.yml');
  assert.ok(workflow.indexOf('record-previous previous-release.json')
    < workflow.indexOf('Deploy API Worker'), 'previous release recorded before deploy');
  assert.match(workflow, /if: failure\(\) && \(env\.WORKER_DEPLOYED == '1' \|\| env\.PAGES_DEPLOYED == '1'\)/);
  assert.match(workflow, /deployment-safety\.mjs rollback previous-release\.json/);
  const script = read('scripts/deployment-safety.mjs');
  assert.match(script, /\/deployments\/\$\{record\.pagesDeploymentId\}\/rollback/);
  assert.match(script, /strategy: 'percentage'/);
  assert.doesNotMatch(script, /console\.log\([^)]*token/i);
});

test('backup gate exports, restore-drills, and deletes the dump without uploading it', () => {
  const workflow = read('.github/workflows/deploy-cloudflare-pages.yml');
  const exportAt = workflow.indexOf('d1 export captain-ingobia --remote');
  const drillAt = workflow.indexOf('verify-backup-restore.mjs .deploy-backup.sql');
  const deployAt = workflow.indexOf('Deploy API Worker');
  assert.ok(exportAt > -1 && drillAt > exportAt && deployAt > drillAt,
    'backup gate runs before the Worker deploy');
  assert.match(workflow, /trap 'rm -f \.deploy-backup\.sql/);
  // C-16: the tested release artifact is uploaded between jobs, but the
  // D1 dump must never be part of any upload.
  assert.match(workflow, /upload-artifact@[0-9a-f]{40}/);
  assert.doesNotMatch(workflow, /path:[^\n]*\.deploy-backup/);
  assert.equal(workflow.includes('.deploy-backup.sql\n            release-artifact'), false);
  assert.match(workflow, /Backup SHA-256/);
});
