'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { approveCaptainDocuments } = require('./helpers/captain-documents');
const { createApp } = require('../src/server');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
let seq = 41000000;
const nextPhone = () => `010${String(seq++).slice(-8)}`;

function fakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(read('worker/schema.sql'));
  const prepare = (sql) => {
    let params = [];
    const statement = {
      bind(...values) { params = values.map((v) => (v === undefined ? null : v)); return statement; },
      async first() { return sqlite.prepare(sql).get(...params) || null; },
      async all() { return { results: sqlite.prepare(sql).all(...params) }; },
      async run() {
        const r = sqlite.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(r.changes || 0) } };
      },
      _runSync() {
        const r = sqlite.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(r.changes || 0) } };
      },
    };
    return statement;
  };
  return { sqlite, prepare, async batch(list) {
    sqlite.exec('BEGIN IMMEDIATE');
    try {
      const results = list.map((s) => s._runSync());
      sqlite.exec('COMMIT');
      return results;
    } catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  } };
}

async function setup(kind, t) {
  let req; let admin;
  if (kind === 'node') {
    const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true,
      captainDocumentUploadsEnabled: true, env: { DELIVERY_CODE_SECRET: 'referral-node-secret' } });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(async () => { await new Promise((r) => server.close(r)); });
    const base = `http://127.0.0.1:${server.address().port}`;
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const res = await fetch(base + pathname, { method,
        headers: { 'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined });
      return { status: res.status, data: await res.json().catch(() => ({})) };
    };
    admin = (await req('/api/auth/login', { method: 'POST',
      body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } })).data;
  } else {
    const worker = await import('../worker/src/index.js');
    const env = { DB: fakeD1(), ADMIN_EMAIL: 'admin@referral.test',
      ADMIN_PASSWORD: 'admin-password-123', CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1',
      DELIVERY_CODE_SECRET: 'referral-worker-secret' };
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const res = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
        method,
        headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined }), env);
      return { status: res.status, data: await res.json().catch(() => ({})) };
    };
    admin = (await req('/api/auth/login', { method: 'POST',
      body: { identifier: 'admin@referral.test', password: 'admin-password-123' } })).data;
  }
  assert.ok(admin.token, JSON.stringify(admin));
  const register = async (role, extra = {}) => {
    const r = await req('/api/auth/register', { method: 'POST', body: {
      role, name: role, phone: nextPhone(), password: 'password123', gender: 'male', ...extra } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  };
  const makeCaptain = async (extra = {}) => {
    const captain = await register('captain', { vehicleType: 'taxi', ...extra });
    await approveCaptainDocuments(req, captain.token, admin.token);
    const verified = await req(`/api/admin/users/${captain.user.id}/verify`,
      { method: 'POST', token: admin.token, body: {} });
    assert.equal(verified.status, 200, JSON.stringify(verified.data));
    return captain;
  };
  return { req, register, makeCaptain };
}

for (const kind of ['node', 'worker']) {
  test(`${kind}: referral summary is aggregate-only and registration alone grants nothing`, async (t) => {
    const s = await setup(kind, t);
    const referrer = await s.makeCaptain();
    const code = referrer.user.referralCode;
    assert.ok(code);
    const invited = await s.register('captain', { vehicleType: 'taxi', referralCode: code });

    const summary = await s.req('/api/me/referral', { token: referrer.token });
    assert.equal(summary.status, 200, JSON.stringify(summary.data));
    assert.deepEqual(summary.data, { invited: 1, awaiting: 1, inReview: 0,
      granted: 0, rejected: 0, exemptOrders: 15 });
    // No invited-captain identity, phone, earnings or order count leaks.
    const raw = JSON.stringify(summary.data);
    assert.equal(raw.includes(invited.user.id), false);
    assert.equal(/phone|name|earn|ordersCompleted/i.test(raw), false);

    // Registration alone never credits the exemption.
    const me = await s.req('/api/me', { token: referrer.token });
    assert.equal(me.data.user.feeExemptOrders, 0);

    // The summary is the captain code owner's own view only.
    const customer = await s.register('customer');
    const denied = await s.req('/api/me/referral', { token: customer.token });
    assert.equal(denied.status, 403);
  });
}

test('referral terms come before share, with no income promise and offline-safe copy', () => {
  const app = read('public/app.js');
  const view = app.slice(app.indexOf('function referralView()'), app.indexOf('function helpPoliciesView()'));
  assert.ok(view.indexOf('شروط الدعوة قبل ما تشارك') >= 0);
  assert.ok(view.indexOf('شروط الدعوة قبل ما تشارك') < view.indexOf('share-referral'),
    'terms must render before the share button');
  assert.match(view, /التسجيل لوحده ما يحسبش المكافأة/);
  assert.match(view, /مفيش وعد بدخل أو عدد طلبات/);
  assert.match(view, /دعوة نفسك أو حساب مكرر ما تتحسبش/);
  assert.match(view, /كل كابتن مدعو يتحسب مرة واحدة بس/);
  assert.match(view, /اتحسبت/);
  assert.match(view, /ملغية/);
  assert.equal(/هتكسب|دخل مضمون|أرباح مضمونة/.test(view), false);
  // Code is spelled for screen readers; share falls back to local copy.
  assert.match(view, /code\.split\(''\)\.join\(' '\)/);
  assert.match(app, /navigator\.share/);
  assert.match(app, /معرفناش ننسخ الكود/);
});

test('self and duplicate referral can never grant twice', () => {
  for (const file of ['src/server.js', 'worker/src/index.js']) {
    const src = read(file);
    assert.match(src, /referred_by === captain\.id|referred_by===captain\.id/, file);
    assert.match(src, /\/api\/me\/referral/, file);
  }
  for (const file of ['db/schema.sql', 'worker/schema.sql']) {
    assert.match(read(file), /referred_id TEXT NOT NULL UNIQUE/, file);
  }
});
