'use strict';
// v2 admin fee-tiers slice (levels above 200). The server already owned
// the table and routes (dashboard section=fee-tiers behind fees.view,
// create/deactivate behind fees.tiers, reason required and audited, fee
// fixed on the order at acceptance, a fare with no covering tier
// refused explicitly instead of charged a guessed fee) and the legacy
// UI already managed tiers; v2 admin had no way to reach them. This
// slice wires v2 to the same routes only, hard-blocks support from
// fees.view/fees.tiers even via a grant (admin/developer only), and
// tells the captain honestly when no tier covers a fare above 200.
// No rate is invented: tiers come from the server table alone.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { approveCaptainDocuments } = require('./helpers/captain-documents');
const { createApp } = require('../src/server');

const root = path.join(__dirname, '..');
const copy = require(path.join(root, 'public/v2/copy.js'));
const app = fs.readFileSync(path.join(root, 'public/v2/app.js'), 'utf8');
let seq = 79000000;
const phone = () => `010${String(seq++).slice(-8)}`;

test('v2 fee-tiers UI: admin/developer section, coverage, reasoned change', () => {
  for (const key of ['admin.actTiers', 'admin.actTiersSub',
    'admin.actTiersWords', 'admin.tierTitle', 'admin.tierHelpQ',
    'admin.tierHelpA', 'admin.tierHelpB', 'admin.tierCovered',
    'admin.tierNotCovered', 'admin.tierStartHint', 'admin.tierEmpty',
    'admin.tierOpen', 'admin.tierFeeIs', 'admin.tierFree',
    'admin.tierOffBtn', 'admin.tierOffReason', 'admin.tierAddTitle',
    'admin.tierMin', 'admin.tierMax', 'admin.tierFee',
    'admin.tierReason', 'admin.tierAddBtn', 'admin.tierNeedReason',
    'admin.tierBadNumbers', 'admin.tierOverlap',
    'admin.tierConfirmAdd', 'admin.tierConfirmOff', 'admin.tierAdded',
    'admin.tierStopped', 'admin.tierFailed', 'admin.tierForbidden',
    'admin.tierAlready', 'work.feeAbove200None']) {
    assert.ok(copy[key], key);
    assert.ok(app.includes(key), key);
  }
  assert.match(copy['admin.tierHelpQ'], /^؟/);
  // Same server routes as legacy; section, screen and both writes
  // require admin/developer plus the explicit fees.tiers capability.
  assert.ok(app.includes('/api/admin/dashboard?section=fee-tiers&limit=30'));
  assert.ok(app.includes("api('/api/admin/fee-tiers'"));
  assert.ok(app.includes("'/deactivate'"));
  assert.match(app, /a\.id === 'feeTiers'\) \{\s*return \['admin', 'developer'\]/);
  assert.match(app, /function adminFeeTiersHtml\(\) \{/);
  assert.match(app, /data-tier-off/);
  assert.match(app, /hasCap\('fees\.tiers'\)/);
  // Reason required before any request; overlap and changed state are
  // named honestly and refresh the list instead of claiming success.
  assert.match(app, /admin\.tierNeedReason/);
  assert.match(app, /'admin\.tierOverlap'/);
  assert.match(app, /'admin\.tierAlready'/);
  assert.match(app, /admin\.tierNotCovered/);
});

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
  let raw; let admin; let sqlite;
  if (kind === 'node') {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-tiers-'));
    const server = createApp({ dbPath: path.join(dir, 'test.sqlite'), allowDevAdminBootstrap: true, captainDocumentUploadsEnabled: true,
      env: { DELIVERY_CODE_SECRET: 'tiers-slice-node-secret', CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1' } });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(async () => { await new Promise((r) => server.close(r)); fs.rmSync(dir, { recursive: true, force: true }); });
    const base = `http://127.0.0.1:${server.address().port}`;
    raw = (pathname, { method = 'GET', token, body } = {}) => fetch(`${base}${pathname}`, { method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    sqlite = server.db;
    admin = await (await raw('/api/auth/login', { method: 'POST',
      body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } })).json();
  } else {
    const worker = await import('../worker/src/index.js');
    const db = fakeD1(); sqlite = db.sqlite;
    const env = { DB: db, ADMIN_EMAIL: 'admin@tiers-slice.test', ADMIN_PASSWORD: 'admin-password-123',
      DELIVERY_CODE_SECRET: 'tiers-slice-worker-secret', CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1' };
    raw = (pathname, { method = 'GET', token, body } = {}) => worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method, headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
        ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined }), env);
    admin = await (await raw('/api/auth/login', { method: 'POST',
      body: { identifier: 'admin@tiers-slice.test', password: 'admin-password-123' } })).json();
  }
  const req = async (pathname, options = {}) => {
    const response = await raw(pathname, options);
    return { status: response.status, data: await response.json() };
  };
  const register = async (role, name) => {
    const r = await req('/api/auth/register', { method: 'POST', body: {
      role, name, phone: phone(), password: 'password123', gender: 'male',
      ...(role === 'captain' ? { vehicleType: 'taxi' } : {}) } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  };
  return { req, admin, sqlite, register };
}

for (const kind of ['node', 'worker']) {
  test(`${kind}: tiers above 200 admin-only, reasoned, audited, never retroactive`, async (t) => {
    const s = await setup(kind, t);
    const customer = await s.register('customer', 'عميل أجرة كبيرة');
    const captain = await s.register('captain', 'كابتن أجرة كبيرة');
    await approveCaptainDocuments(s.req, captain.token, s.admin.token);
    const verified = await s.req(`/api/admin/users/${captain.user.id}/verify`, {
      method: 'POST', token: s.admin.token, body: {} });
    assert.equal(verified.status, 200, JSON.stringify(verified.data));
    const support = await s.register('customer', 'دعم ممنوع من المستويات');
    const stamp = new Date().toISOString();
    // Support with explicit fees.view + fees.tiers grants is still
    // hard-blocked everywhere, and never even holds the capabilities.
    s.sqlite.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role='support' WHERE id=?")
      .run(JSON.stringify(['customer', 'support']), support.user.id);
    const expiry = new Date(Date.now() + 30 * 86400000).toISOString();
    for (const [id, cap] of [['cap_tier_view', 'fees.view'], ['cap_tier_manage', 'fees.tiers']]) {
      s.sqlite.prepare(`INSERT INTO capability_grants(id,subject_type,subject_id,capability,granted_by,reason,expires_at,revoked_at,created_at,updated_at)
        VALUES(?, 'user', ?, ?, ?, 'محاولة منح', ?, NULL, ?, ?)`)
        .run(id, support.user.id, cap, s.admin.user.id, expiry, stamp, stamp);
    }
    const supportLogin = await s.req('/api/auth/login', { method: 'POST',
      body: { identifier: support.user.phone, password: 'password123' } });
    assert.equal(supportLogin.status, 200, JSON.stringify(supportLogin.data));
    const me = await s.req('/api/me', { token: supportLogin.data.token });
    for (const cap of ['fees.view', 'fees.tiers']) {
      assert.ok(!(me.data.user.capabilities || []).includes(cap),
        `${kind} support never holds ${cap}`);
    }

    const orderBody = { type: 'purchase', placeName: 'محل', pickupAddress: 'أ',
      dropoffAddress: 'ب', details: 'طلب', purchaseEstimate: 0, proposedFare: 250 };
    // No tier above 200 yet: the fare is refused explicitly, never
    // charged a guessed fee.
    const refused = await s.req('/api/orders', { method: 'POST',
      token: customer.token, body: orderBody });
    assert.equal(refused.status, 422, `${kind} uncovered fare refused`);

    const section = await s.req('/api/admin/dashboard?section=fee-tiers&limit=30',
      { token: s.admin.token });
    assert.equal(section.status, 200, JSON.stringify(section.data));
    assert.deepEqual(section.data.feeTiers.map((x) => [x.minFare, x.maxFare, x.fee]),
      [[30, 49, 0], [50, 100, 10], [101, 200, 15]],
      `${kind} server tiers are the only rates`);

    for (const token of [supportLogin.data.token, customer.token, captain.token]) {
      const list = await s.req('/api/admin/dashboard?section=fee-tiers&limit=30', { token });
      assert.equal(list.status, 403, `${kind} tier list gated`);
      assert.ok(!JSON.stringify(list.data).includes('minFare'),
        `${kind} no tier leak in refusal`);
      const create = await s.req('/api/admin/fee-tiers', { method: 'POST', token,
        body: { minFare: 200.01, maxFare: null, fee: 20, reason: 'محاولة غير مصرحة' } });
      assert.equal(create.status, 403, `${kind} tier create gated`);
      const off = await s.req(
        `/api/admin/fee-tiers/${section.data.feeTiers[0].id}/deactivate`,
        { method: 'POST', token, body: { reason: 'محاولة غير مصرحة' } });
      assert.equal(off.status, 403, `${kind} tier deactivate gated`);
    }

    // Reason and whole-pound fee are required; overlap is a conflict.
    const noReason = await s.req('/api/admin/fee-tiers', { method: 'POST',
      token: s.admin.token, body: { minFare: 200.01, maxFare: null, fee: 20, reason: '' } });
    assert.equal(noReason.status, 422, `${kind} reason required`);
    const fractional = await s.req('/api/admin/fee-tiers', { method: 'POST',
      token: s.admin.token,
      body: { minFare: 200.01, maxFare: null, fee: 20.5, reason: 'رسم كسري مرفوض' } });
    assert.equal(fractional.status, 422, `${kind} fractional fee refused`);
    const overlap = await s.req('/api/admin/fee-tiers', { method: 'POST',
      token: s.admin.token,
      body: { minFare: 150, maxFare: 300, fee: 20, reason: 'تداخل مرفوض' } });
    assert.equal(overlap.status, 409, `${kind} overlap refused`);

    const added = await s.req('/api/admin/fee-tiers', { method: 'POST',
      token: s.admin.token,
      body: { minFare: 200.01, maxFare: null, fee: 20, reason: 'تغطية أجرة فوق 200' } });
    assert.equal(added.status, 201, JSON.stringify(added.data));
    const tier = added.data.feeTiers.find((x) => x.minFare === 200.01);
    assert.ok(tier && tier.maxFare === null && tier.fee === 20,
      `${kind} above-200 tier active`);

    // The covered fare now publishes and is accepted at the tier fee;
    // the customer never sees the captain's fee.
    const created = await s.req('/api/orders', { method: 'POST',
      token: customer.token, body: orderBody });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const offer = await s.req(`/api/orders/${created.data.order.id}/offers`, {
      method: 'POST', token: captain.token,
      body: { kind: 'accept', idempotencyKey: `${kind}-tiers-accept` } });
    assert.equal(offer.status, 201, JSON.stringify(offer.data));
    const accepted = await s.req(`/api/orders/${created.data.order.id}/accept-offer`, {
      method: 'POST', token: customer.token, body: { offerId: offer.data.offer.id } });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
    assert.equal(accepted.data.order.platformFee ?? null, null,
      `${kind} fee never shown to the customer`);
    const row = () => s.sqlite.prepare(
      'SELECT standard_platform_fee FROM orders WHERE id=?')
      .get(created.data.order.id);
    assert.equal(Number(row().standard_platform_fee), 20,
      `${kind} fee snapshot at acceptance`);

    // Replacing the tier afterwards never reprices the accepted order.
    const offNoReason = await s.req(`/api/admin/fee-tiers/${tier.id}/deactivate`,
      { method: 'POST', token: s.admin.token, body: { reason: '' } });
    assert.equal(offNoReason.status, 422, `${kind} deactivate reason required`);
    const stopped = await s.req(`/api/admin/fee-tiers/${tier.id}/deactivate`,
      { method: 'POST', token: s.admin.token, body: { reason: 'استبدال المستوى' } });
    assert.equal(stopped.status, 200, JSON.stringify(stopped.data));
    assert.ok(!stopped.data.feeTiers.some((x) => x.id === tier.id),
      `${kind} stopped tier leaves the active list`);
    const again = await s.req(`/api/admin/fee-tiers/${tier.id}/deactivate`,
      { method: 'POST', token: s.admin.token, body: { reason: 'تكرار التوقيف' } });
    assert.equal(again.status, 404, `${kind} repeat deactivate refused`);
    const replaced = await s.req('/api/admin/fee-tiers', { method: 'POST',
      token: s.admin.token,
      body: { minFare: 200.01, maxFare: null, fee: 35, reason: 'مستوى أحدث فوق 200' } });
    assert.equal(replaced.status, 201, JSON.stringify(replaced.data));
    assert.equal(Number(row().standard_platform_fee), 20,
      `${kind} accepted order keeps its fee after tier change`);

    const audit = s.sqlite.prepare(
      "SELECT action, metadata FROM audit_log WHERE entity='fee_tier' ORDER BY created_at, id").all();
    assert.deepEqual(audit.map((a) => a.action), ['created', 'deactivated', 'created'],
      `${kind} every tier change audited`);
    assert.ok(audit.every((a) => /reason/.test(String(a.metadata || ''))),
      `${kind} audit carries the reason`);
  });
}
