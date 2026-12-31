'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('production backup invokes the exact locked Wrangler, never a floating npx package', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-backup-wrangler-'));
  try {
    const bin = path.join(dir, 'bin');
    const out = path.join(dir, 'backups');
    const log = path.join(dir, 'npx-args.txt');
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'npx'), `#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$@" > ${JSON.stringify(log)}
output=''
while [ "$#" -gt 0 ]; do
  if [ "$1" = '--output' ]; then output="$2"; fi
  shift
done
printf 'CREATE TABLE probe (id INTEGER);\n' > "$output"
`, { mode: 0o755 });

    const run = spawnSync('bash', [path.join(root, 'scripts/backup-d1.sh')], {
      cwd: root,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        BACKUP_DIR: out,
        BACKUP_RETENTION_DAYS: '30',
      },
    });
    assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);

    const workerPkg = JSON.parse(read('worker/package.json'));
    const workerLock = JSON.parse(read('worker/package-lock.json'));
    const locked = workerLock.packages['node_modules/wrangler'].version;
    assert.equal(workerPkg.devDependencies.wrangler, locked,
      'worker/package.json must pin the exact Wrangler in the lockfile');

    const args = fs.readFileSync(log, 'utf8').trim().split('\n');
    assert.deepEqual(args.slice(0, 2), ['--yes', `wrangler@${locked}`],
      'backup of production data must not resolve a floating Wrangler release');

    const sql = fs.readdirSync(out).find((name) => name.endsWith('.sql'));
    assert.ok(sql, 'backup SQL was written');
    assert.equal(fs.statSync(path.join(out, sql)).mode & 0o777, 0o600);
    assert.ok(fs.existsSync(path.join(out, `${sql}.sha256`)), 'checksum sidecar was written');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('every production Wrangler Action step pins the locked Wrangler version', () => {
  const workerLock = JSON.parse(read('worker/package-lock.json'));
  const locked = workerLock.packages['node_modules/wrangler'].version;
  for (const file of fs.readdirSync(path.join(root, '.github/workflows'))) {
    const workflow = read(`.github/workflows/${file}`);
    const steps = workflow.split(/\n(?=      - (?:name:|uses:))/);
    for (const step of steps.filter((part) => part.includes('cloudflare/wrangler-action@'))) {
      assert.match(step, new RegExp(`wranglerVersion:\\s*['"]?${locked.replaceAll('.', '\\.')}['"]?\\s*$`, 'm'),
        `${file}: wrangler-action must not install a floating Wrangler`);
    }
  }
});
