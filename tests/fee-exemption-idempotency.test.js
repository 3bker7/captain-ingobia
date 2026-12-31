'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');
let seq = 88000000;
const phone = () => `010${String(seq++).slice(-8)}`;

function fakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8'));
  const prepare = (sql) => {
    let params = [];
    const statement = {
      bind(...values) { params = values.map((v) => (v === undefined ? null : v)); return statement; },
      async first() { return sqlite.prepare(sql).get(...params) || null; },
      async all() { return { results: sqlite.prepare(sql).all(...params) }; },
      async run() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
      _runSync() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
    };
    return statement;
  };
  return { sqlite, prepare, async batch(statements) {
    sqlite.exec('BEGIN IMMEDIATE');
    try { const results = statements.map((s) => s._runSync()); sqlite.exec('COMMIT'); return results; }
    catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  } };
}

async function setup(kind, t) {
  let req; let admin; let sqlite;
  if (kind === 'node') {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-feeex-idem-'));
    const server = createApp({ dbPath: path.join(dir, 'test.sqlite'), allowDevAdminBootstrap: true,
      env: { DELIVERY_CODE_SECRET: 'feeex-idem-node-secret' } });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(async () => { await new Promise((r) => server.close(r)); fs.rmSync(dir, { recursive: true, force: true }); });
    const base = `http://127.0.0.1:${server.address().port}`;
    req = async (pathname, { method = 'GET', token, body, headers = {} } = {}) => {
      const response = await fetch(`${base}${pathname}`, { method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined });
      return { status: response.status, data: await response.json() };
    };
    admin = (await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } })).data;
    sqlite = server.db;
  } else {
    const worker = await import('../worker/src/index.js');
    const db = fakeD1(); sqlite = db.sqlite;
    const env = { DB: db, ADMIN_EMAIL: 'admin@feeex-idem.test', ADMIN_PASSWORD: 'admin-password-123',
      DELIVERY_CODE_SECRET: 'feeex-idem-worker-secret' };
    req = async (pathname, { method = 'GET', token, body, headers = {} } = {}) => {
      const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
        method, headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
          ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined }), env);
      return { status: response.status, data: await response.json() };
    };
    admin = (await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@feeex-idem.test', password: 'admin-password-123' } })).data;
  }
  const register = async () => {
    const r = await req('/api/auth/register', { method: 'POST',
      body: { role: 'customer', name: 'عميل', phone: phone(), password: 'password123', gender: 'male' } });
    assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data;
  };
  const grant = (body, headers) => req('/api/admin/power/fee-exemptions',
    { method: 'POST', token: admin.token, body, headers });
  const counts = (key) => ({
    grants: sqlite.prepare('SELECT COUNT(*) c FROM fee_exemptions WHERE idempotency_key=?').get(key).c,
    ledger: sqlite.prepare(`SELECT COUNT(*) c FROM ledger WHERE type='fee_exemption_granted'
      AND reference IN (SELECT 'fee_exemption:' || id FROM fee_exemptions WHERE idempotency_key=?)`).get(key).c,
    audit: sqlite.prepare(`SELECT COUNT(*) c FROM audit_log WHERE entity='fee_exemption' AND action='granted'
      AND entity_id IN (SELECT id FROM fee_exemptions WHERE idempotency_key=?)`).get(key).c,
  });
  return { req, admin, sqlite, register, grant, counts };
}

for (const kind of ['node', 'worker']) {
  test(`${kind} fee-exemption grant idempotency binds user/kind/amount/orders/starts/expires/reason`, async (t) => {
    const s = await setup(kind, t);
    const target = await s.register();
    const other = await s.register();
    const startsMs = Date.now() + 86400000;
    const expiresMs = Date.now() + 30 * 86400000;
    const base = { userId: target.user.id, kind: 'percent', amount: 50, orders: 7,
      startsAt: new Date(startsMs).toISOString(), expiresAt: new Date(expiresMs).toISOString(),
      reason: 'تعويض تأخير', idempotencyKey: `${kind}-feeex-bind` };

    const first = await s.grant(base);
    assert.equal(first.status, 201, JSON.stringify(first.data));
    assert.deepEqual(s.counts(base.idempotencyKey), { grants: 1, ledger: 1, audit: 1 });
    const notifications = s.sqlite.prepare(
      "SELECT COUNT(*) c FROM notifications WHERE user_id=? AND title='إعفاء من رسوم المنصة'").get(target.user.id).c;
    assert.equal(notifications, 1);

    // Exact retry (equivalent date/number formatting, trimmed reason):
    // duplicate, same grant, no new grant/ledger/audit/notification.
    const sameInstantPlus2 = new Date(startsMs + 2 * 3600000).toISOString().replace('Z', '+02:00');
    const retry = await s.grant({ ...base, amount: '50.00', orders: '7', startsAt: sameInstantPlus2, reason: '  تعويض تأخير  ' });
    assert.equal(retry.status, 200, JSON.stringify(retry.data));
    assert.equal(retry.data.duplicatePrevented, true);
    assert.equal(retry.data.exemption.id, first.data.exemption.id);
    assert.deepEqual(s.counts(base.idempotencyKey), { grants: 1, ledger: 1, audit: 1 });
    assert.equal(s.sqlite.prepare(
      "SELECT COUNT(*) c FROM notifications WHERE user_id=? AND title='إعفاء من رسوم المنصة'").get(target.user.id).c, 1);

    // Every bound field mutated under the same key: 409, nothing new lands.
    const mutations = [
      { userId: other.user.id },
      { kind: 'fixed' },
      { amount: 51 },
      { orders: 8 },
      { startsAt: new Date(startsMs + 3600000).toISOString() },
      { expiresAt: new Date(expiresMs + 3600000).toISOString() },
      { reason: 'سبب مختلف' },
    ];
    for (const mutation of mutations) {
      const r = await s.grant({ ...base, ...mutation });
      assert.equal(r.status, 409, `${JSON.stringify(mutation)} -> ${JSON.stringify(r.data)}`);
      assert.equal(r.data.code, 'idempotency_conflict');
    }
    assert.deepEqual(s.counts(base.idempotencyKey), { grants: 1, ledger: 1, audit: 1 });

    // Orders kind: both the orders count and the amount input are bound.
    const ordersBase = { userId: target.user.id, kind: 'orders', orders: 3, amount: 999,
      reason: 'مكافأة', idempotencyKey: `${kind}-feeex-orders-bind` };
    assert.equal((await s.grant(ordersBase)).status, 201);
    assert.equal((await s.grant(ordersBase)).data.duplicatePrevented, true);
    for (const mutation of [{ orders: 4 }, { amount: 1000 }, { kind: 'time', expiresAt: base.expiresAt }]) {
      const r = await s.grant({ ...ordersBase, ...mutation });
      assert.equal(r.status, 409, `${JSON.stringify(mutation)} -> ${JSON.stringify(r.data)}`);
      assert.equal(r.data.code, 'idempotency_conflict');
    }
    assert.deepEqual(s.counts(ordersBase.idempotencyKey), { grants: 1, ledger: 1, audit: 1 });

    // Legacy grant (no input fingerprint in ledger metadata): exact stored
    // operation duplicates, a different amount conflicts.
    const stamp = new Date().toISOString();
    s.sqlite.prepare(`INSERT INTO fee_exemptions(id,user_id,kind,amount,orders_total,orders_remaining,
      starts_at,expires_at,status,reason,created_by,idempotency_key,created_at,updated_at)
      VALUES(?,?,?,?,0,0,NULL,?,'active',?,?,?,?,?)`)
      .run(`feeex_legacy_${kind}`, target.user.id, 'percent', 25, base.expiresAt, 'منح قديم',
        s.admin.user.id, `${kind}-feeex-legacy`, stamp, stamp);
    s.sqlite.prepare('INSERT INTO ledger VALUES(?,?,?,?,?,?,?,?)')
      .run(`led_legacy_${kind}`, target.user.id, null, 'fee_exemption_granted', 0,
        `fee_exemption:feeex_legacy_${kind}`,
        JSON.stringify({ kind: 'percent', amount: 25, orders: 0, expiresAt: base.expiresAt, reason: 'منح قديم' }), stamp);
    const legacyBase = { userId: target.user.id, kind: 'percent', amount: 25,
      expiresAt: base.expiresAt, reason: 'منح قديم', idempotencyKey: `${kind}-feeex-legacy` };
    const legacyRetry = await s.grant(legacyBase);
    assert.equal(legacyRetry.status, 200, JSON.stringify(legacyRetry.data));
    assert.equal(legacyRetry.data.duplicatePrevented, true);
    const legacyConflict = await s.grant({ ...legacyBase, amount: 26 });
    assert.equal(legacyConflict.status, 409);
    assert.equal(legacyConflict.data.code, 'idempotency_conflict');
    assert.equal(s.counts(legacyBase.idempotencyKey).grants, 1);

    // Concurrent exact grants: one lands, one duplicates, side effects once.
    const raceBase = { userId: target.user.id, kind: 'fixed', amount: 4,
      reason: 'سباق متطابق', idempotencyKey: `${kind}-feeex-race-same` };
    const raceSame = await Promise.all([s.grant(raceBase), s.grant(raceBase)]);
    assert.deepEqual(raceSame.map((r) => r.status).sort(), [200, 201], JSON.stringify(raceSame.map((r) => r.data)));
    assert.equal(raceSame.filter((r) => r.data.duplicatePrevented).length, 1);
    assert.deepEqual(s.counts(raceBase.idempotencyKey), { grants: 1, ledger: 1, audit: 1 });

    // Concurrent different grants under one key: one lands, one conflicts.
    const raceDiffBase = { userId: target.user.id, kind: 'percent', amount: 10,
      reason: 'سباق مختلف', idempotencyKey: `${kind}-feeex-race-diff` };
    const raceDiff = await Promise.all([
      s.grant(raceDiffBase), s.grant({ ...raceDiffBase, amount: 20 })]);
    assert.deepEqual(raceDiff.map((r) => r.status).sort(), [201, 409], JSON.stringify(raceDiff.map((r) => r.data)));
    assert.equal(raceDiff.find((r) => r.status === 409).data.code, 'idempotency_conflict');
    assert.deepEqual(s.counts(raceDiffBase.idempotencyKey), { grants: 1, ledger: 1, audit: 1 });
  });
}
