const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const server = require('../src/server.js');

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');

function evaluateConst(name) {
  const start = app.indexOf(`const ${name} = `);
  assert.notEqual(start, -1, `${name} declaration exists`);
  const end = app.indexOf(';\n', start);
  assert.notEqual(end, -1, `${name} declaration terminates`);
  return JSON.parse(JSON.stringify(vm.runInNewContext(`${app.slice(start, end + 1)}\n${name};`)));
}

test('frontend capability fallbacks only name capabilities the server accepts', () => {
  const fallback = evaluateConst('FALLBACK_CAPABILITY_CATALOG');
  const serverKeys = new Set(server.CAPABILITY_CATALOG.map(([key]) => key));
  const fallbackKeys = fallback.map(([key]) => key);
  assert.equal(new Set(fallbackKeys).size, fallbackKeys.length, 'fallback keys are unique');
  assert.deepEqual(fallbackKeys.filter((key) => !serverKeys.has(key)), []);
});

test('frontend duplicated role and support defaults match the server contract', () => {
  assert.deepEqual(evaluateConst('PRIVILEGED_ROLES'), ['admin', 'support', 'developer']);
  assert.deepEqual(
    evaluateConst('SUPPORT_DEFAULT_CAPABILITIES'),
    server.ROLE_CAPABILITY_DEFAULTS.support,
  );
});

const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const providers = require('../src/providers.js');

test('provider status contracts include every status the code writes', () => {
  for (const status of ['batched', 'suppressed', 'cancelled']) {
    assert.ok(providers.PUSH_DELIVERY_STATUSES.includes(status), status);
  }
  assert.deepEqual(providers.PAYMENT_PROVIDER_STATUSES,
    ['pending_provider', 'pending_manual_review', 'confirmed', 'rejected', 'expired', 'failed']);
});

test('no silently-overridden duplicate function declarations remain', () => {
  const declarations = (file) => {
    const names = [...fs.readFileSync(path.join(root, file), 'utf8')
      .matchAll(/^(?:async )?function ([A-Za-z_$][\w$]*)\s*\(/gm)].map((m) => m[1]);
    return names.filter((name, index) => names.indexOf(name) !== index);
  };
  assert.deepEqual(declarations('src/domain.js'), []);
  assert.deepEqual(declarations('src/server.js'), []);
});

test('secret scan catches keys and tokens outside the old extension/path blind spots', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-secrets-'));
  try {
    fs.mkdirSync(path.join(dir, 'nested/assets'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'key.pem'),
      '-----BEGIN PRIVATE KEY-----\n'+'A'.repeat(64)+'\n-----END PRIVATE KEY-----\n');
    fs.writeFileSync(path.join(dir, 'nested/assets/config.ts'),
      `export const token = 'ghp_${'A'.repeat(36)}';\n`);
    let output = '';
    assert.throws(() => execFileSync(process.execPath,
      [path.join(root, 'scripts/check-secrets.mjs'), dir], { encoding: 'utf8' }),
      (error) => { output = `${error.stdout || ''}${error.stderr || ''}`; return true; });
    assert.match(output, /key\.pem/);
    assert.match(output, /config\.ts/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('migration guard rejects numbering gaps and non-SQL files', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-migrations-'));
  try {
    fs.writeFileSync(path.join(dir, '0001_ok.sql'), 'CREATE TABLE t(id TEXT);\n');
    fs.writeFileSync(path.join(dir, '0003_bad.sql'), 'not sql at all\n');
    let output = '';
    assert.throws(() => execFileSync(process.execPath,
      [path.join(root, 'scripts/check-migration-numbers.mjs'), dir], { encoding: 'utf8' }),
      (error) => { output = `${error.stdout || ''}${error.stderr || ''}`; return true; });
    assert.match(output, /missing migration number 0002/);
    assert.match(output, /no SQL statement keyword/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('node: non-object JSON bodies are a clean 400, and wished time never feeds trust', async () => {
  const appServer = server.createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
  await new Promise((resolve) => appServer.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${appServer.address().port}`;
  try {
    for (const raw of ['null', '[]', '"text"', '42']) {
      const response = await fetch(`${base}/api/auth/login`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: raw,
      });
      assert.equal(response.status, 400, raw);
      await response.json();
    }
    const register = async (role, phone) => {
      const response = await fetch(`${base}/api/auth/register`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role, name: role, phone, password: 'password123', gender: 'male',
          ...(role === 'captain' ? { vehicleType: 'taxi', vehiclePlate: 'أ ب ج 1' } : {}) }),
      });
      assert.equal(response.status, 201);
      return response.json();
    };
    const customer = await register('customer', '01230000001');
    const captain = await register('captain', '01230000002');
    const old = new Date(Date.now() - 7 * 86400000).toISOString();
    const done = new Date(Date.now() - 6 * 86400000).toISOString();
    for (let i = 0; i < 3; i += 1) {
      appServer.db.prepare(`INSERT INTO orders(id,customer_id,captain_id,type,place_name,pickup_address,
        dropoff_address,details,purchase_estimate,proposed_fare,final_fare,status,promised_minutes,
        created_at,updated_at,completed_at) VALUES(?,?,?,'purchase','x','a','b','d',100,50,50,
        'completed',1,?,?,?)`).run(`ord_wish_${i}`, customer.user.id, captain.user.id, old, done, done);
    }
    const me = await fetch(`${base}/api/me`, { headers: { Authorization: `Bearer ${captain.token}` } });
    assert.equal(me.status, 200);
    const data = await me.json();
    const punctuality = data.user.trust.factors.find((f) => f.key === 'punctuality');
    assert.equal(punctuality.value, null, 'wished-for minutes are not a captain promise');
    assert.doesNotMatch(punctuality.detail, /متفق عليه/);
  } finally { await new Promise((resolve) => appServer.close(resolve)); }
});

test('worker: non-object JSON bodies are a clean 400', async () => {
  const { default: worker } = await import('../worker/src/index.js');
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8'));
  const env = { DB: {
    prepare(sql) {
      const statement = sqlite.prepare(sql);
      return { bind(...params) { this.params = params; return this; },
        async first() { return statement.get(...(this.params || [])) ?? null; },
        async all() { return { results: statement.all(...(this.params || [])) }; },
        async run() { const r = statement.run(...(this.params || []));
          return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; } };
    },
    async batch(statements) {
      const out = [];
      for (const statement of statements) out.push(await statement.run());
      return out;
    },
  } };
  for (const raw of ['null', '[]', '"text"', '42']) {
    const response = await worker.fetch(new Request('https://api.example/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: raw,
    }), env);
    assert.equal(response.status, 400, raw);
    await response.json();
  }
  sqlite.close();
});

test('frontend capability effects describe team capabilities and support defaults have one source', () => {
  const effects = evaluateConst('CAPABILITY_EFFECTS');
  for (const key of ['team.metrics.view', 'team.tasks.use', 'team.tasks.manage']) {
    assert.equal(typeof effects[key], 'string', key);
    assert.ok(effects[key].length > 10, key);
  }
  assert.match(app, /const SUPPORT_CAPABILITY_DEFAULTS = SUPPORT_DEFAULT_CAPABILITIES;/);
});

test('node fee-tier seeding does not resurrect tiers an admin disabled', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-fee-seed-'));
  const dbPath = path.join(dir, 'test.sqlite');
  try {
    const first = server.createApp({ dbPath, allowDevAdminBootstrap: true });
    assert.equal(first.db.prepare('SELECT COUNT(*) c FROM fee_tiers WHERE active=1').get().c, 3);
    first.db.prepare('UPDATE fee_tiers SET active=0').run();
    first.db.close();
    const second = server.createApp({ dbPath, allowDevAdminBootstrap: true });
    assert.equal(second.db.prepare('SELECT COUNT(*) c FROM fee_tiers WHERE active=1').get().c, 0);
    assert.equal(second.db.prepare('SELECT COUNT(*) c FROM fee_tiers').get().c, 3);
    second.db.close();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
