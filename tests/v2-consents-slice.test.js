'use strict';
// v2 account-consents slice: the legal documents a customer/captain
// accepted (privacy + customer terms / captain guide) were invisible
// in v2 except as a gate. This adds the account screen (state, read
// links, accept current versions, withdraw) plus the withdraw route
// on Node and Worker. Withdrawal reason is OPTIONAL by product
// decision; withdrawing stops service use until re-acceptance and
// deletes no data, and is refused during an active order.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');

const root = path.join(__dirname, '..');
const copy = require(path.join(root, 'public/v2/copy.js'));
const app = fs.readFileSync(path.join(root, 'public/v2/app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/v2/styles.css'), 'utf8');
const index = fs.readFileSync(path.join(root, 'public/v2/index.html'), 'utf8');
const parity = fs.readFileSync(path.join(root, 'docs/V2-PARITY-AUDIT-AR.md'), 'utf8');

test('v2 consents UI: account screen, accept, withdraw with optional reason', () => {
  const block = app.slice(app.indexOf('var consentsState'),
    app.indexOf('/* Captain application'));
  assert.equal(copy['consents.title'], 'موافقاتك');
  assert.match(index, /id="consentsRegion"/);
  // Customer/captain entry from the account; staff have no documents.
  assert.match(app, /user\.role === 'customer' \|\| user\.role === 'captain'[\s\S]{0,120}accountConsents/);
  assert.match(block, /\['customer', 'captain'\]\.indexOf\(currentUser\.role\)/);
  // Existing accept route + the new withdraw route; state from /api/me.
  for (const route of ["api('/api/me')", "api('/api/me/consent', {",
    "api('/api/me/consent/withdraw', {"]) {
    assert.ok(block.includes(route), route);
  }
  // Reason is optional in the payload, never a required field.
  assert.match(block, /reason: s\.reason \|\| undefined/);
  assert.match(copy['consents.reason'], /اختياري/);
  // Honest effect copy: service stops, no data-deletion promise.
  assert.match(copy['consents.helpB'], /مش بيمسح بياناتك/);
  assert.match(copy['consents.withdrawWarn'], /مش هتتمسح بالسحب/);
  assert.ok(!/هتتمسح بياناتك|حذف بياناتك/.test(
    Object.keys(copy).filter((k) => k.startsWith('consents.'))
      .map((k) => copy[k]).join(' ')));
  // Read links for each document; unknown documents never render raw.
  for (const href of ['/privacy', '/customer-terms', '/captain-guide']) {
    assert.ok(block.includes(`href: '${href}'`), href);
  }
  assert.match(block, /filter\(function \(doc\) \{ return CONSENT_DOCS\[doc\]; \}\)/);
  // State priority error -> loading -> empty -> content, honest copy.
  assert.match(block, /pickState\(\{\s*error: Boolean\(s\.error\) && !consent,\s*loading: s\.loading && !consent,\s*empty: Boolean\(consent && !consent\.required\.length\)/);
  assert.match(copy['consents.loading'], /جاري التحميل، يرجى الانتظار/);
  for (const key of ['consents.helpQ', 'consents.helpA', 'consents.helpB',
    'consents.emptyTitle', 'consents.active', 'consents.newVersion',
    'consents.notGiven', 'consents.accept', 'consents.accepted',
    'consents.withdraw', 'consents.withdrawTitle', 'consents.withdrawWarn',
    'consents.withdrawConfirm', 'consents.withdrawn',
    'consents.activeOrder', 'consents.notActive', 'consents.failed']) {
    assert.ok(copy[key], key);
    assert.ok(block.includes(key), key);
  }
  // Withdraw needs the in-card confirmation first.
  assert.match(block, /data-consent-withdraw-confirm/);
  assert.match(block, /confirmWithdraw/);
  // Named server answers are shown honestly.
  assert.match(block, /err\.code === 'consent_active_order'/);
  assert.match(block, /err\.code === 'consent_not_active'/);
  // State tied to its account; cleared on change/logout.
  assert.match(block, /s\.ownerId !== ownerId/);
  assert.match(app, /consentsState\.consent = null; consentsState\.ownerId = '';/);
  // Touch targets >=48px.
  assert.match(css, /#consentsRegion \.place-actions \.link-btn\{[^}]*min-height:48px/);
  assert.match(css, /\.place-actions \.ghost-btn\{[^}]*min-height:48px/);
  assert.match(parity, /موافقات الحساب في الحساب/);
});

async function nodeWorld() {
  const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (route, { method = 'GET', token, body } = {}) => {
    const res = await fetch(base + route, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
  return { req, close: () => new Promise((resolve) => server.close(resolve)) };
}

function createFakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8'));
  const wrap = (sql, params = []) => {
    const stmt = sqlite.prepare(sql);
    return {
      sql, params,
      bind(...next) { return wrap(sql, next); },
      async run() { const r = stmt.run(...params); return { meta: { changes: Number(r.changes) } }; },
      async first() { return stmt.get(...params) || null; },
      async all() { return { results: stmt.all(...params) }; },
    };
  };
  return {
    prepare: (sql) => wrap(sql),
    async batch(statements) {
      const results = [];
      sqlite.exec('BEGIN');
      try {
        for (const statement of statements) results.push(await statement.run());
        sqlite.exec('COMMIT');
      } catch (error) { sqlite.exec('ROLLBACK'); throw error; }
      return results;
    },
  };
}

async function workerWorld() {
  const worker = (await import('../worker/src/index.js')).default;
  const env = {
    DB: createFakeD1(), ADMIN_EMAIL: 'admin@consents.test',
    ADMIN_PASSWORD: 'admin-password-123',
  };
  const req = async (route, { method = 'GET', token, body } = {}) => {
    const res = await worker.fetch(new Request('https://api.example.com' + route, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    }), env, { waitUntil() {} });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
  return { req, close: async () => {} };
}

let sequence = 0;
async function register(req) {
  sequence += 1;
  const result = await req('/api/auth/register', {
    method: 'POST',
    body: {
      role: 'customer', gender: 'male', name: `عميل موافقات ${sequence}`,
      phone: `010${String(64000000 + sequence)}`,
      password: 'password123',
    },
  });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result.data;
}

const orderBody = {
  type: 'purchase', placeName: 'صيدلية', pickupAddress: 'الزقازيق',
  dropoffAddress: 'البيت', details: 'دواء', purchaseEstimate: 100,
  proposedFare: 50,
};

async function scenario(runtime, world) {
  const { req } = world;
  const guest = await req('/api/me/consent/withdraw', {
    method: 'POST', body: { document: 'privacy' },
  });
  assert.ok([401, 403].includes(guest.status), `${runtime}: guest ${guest.status}`);
  const owner = await register(req);
  const other = await register(req);
  let result = await req('/api/me', { token: owner.token });
  assert.equal(result.status, 200, runtime);
  assert.deepEqual(result.data.user.consent.required,
    ['privacy', 'customerTerms'], runtime);
  assert.equal(result.data.user.consent.needsConsent, false, runtime);

  // Unknown / not-my document and a bad reason are refused, nothing changes.
  for (const body of [
    { document: 'captainGuide' },
    { document: 'marketing' },
    { document: 'privacy', reason: 'x'.repeat(161) },
    { document: 'privacy', reason: 42 },
  ]) {
    const bad = await req('/api/me/consent/withdraw', {
      method: 'POST', token: owner.token, body,
    });
    assert.equal(bad.status, 422, `${runtime}: ${JSON.stringify(body)}`);
  }

  // An active order blocks withdrawal so it is never stranded.
  result = await req('/api/orders', {
    method: 'POST', token: owner.token, body: orderBody,
  });
  assert.equal(result.status, 201, `${runtime}: ${JSON.stringify(result.data)}`);
  const orderId = result.data.order.id;
  result = await req('/api/me/consent/withdraw', {
    method: 'POST', token: owner.token, body: { document: 'privacy' },
  });
  assert.equal(result.status, 409, runtime);
  assert.equal(result.data.code, 'consent_active_order', runtime);
  result = await req(`/api/orders/${orderId}/cancel`, {
    method: 'POST', token: owner.token, body: { reason: 'مش هكمل الطلب' },
  });
  assert.equal(result.status, 200, `${runtime}: ${JSON.stringify(result.data)}`);

  // Withdraw with NO reason: allowed, gate closes, data stays.
  result = await req('/api/me/consent/withdraw', {
    method: 'POST', token: owner.token, body: { document: 'privacy' },
  });
  assert.equal(result.status, 200, `${runtime}: ${JSON.stringify(result.data)}`);
  assert.equal(result.data.consent.needsConsent, true, runtime);
  assert.deepEqual(result.data.consent.missing, ['privacy'], runtime);
  result = await req('/api/orders', {
    method: 'POST', token: owner.token, body: orderBody,
  });
  assert.equal(result.status, 403, runtime);
  assert.equal(result.data.code, 'legal_consent_required', runtime);
  // Rights paths stay open while gated, and the other account is untouched.
  result = await req('/api/me', { token: owner.token });
  assert.equal(result.status, 200, runtime);
  result = await req('/api/me', { token: other.token });
  assert.equal(result.data.user.consent.needsConsent, false, runtime);

  // Withdrawing again is a named 409; withdrawing the second document
  // while gated still works (rights action, gate-exempt).
  result = await req('/api/me/consent/withdraw', {
    method: 'POST', token: owner.token, body: { document: 'privacy' },
  });
  assert.equal(result.status, 409, runtime);
  assert.equal(result.data.code, 'consent_not_active', runtime);
  result = await req('/api/me/consent/withdraw', {
    method: 'POST', token: owner.token,
    body: { document: 'customerTerms', reason: 'مش مقتنع بالبنود' },
  });
  assert.equal(result.status, 200, runtime);
  assert.deepEqual(result.data.consent.missing.sort(),
    ['customerTerms', 'privacy'], runtime);

  // Re-accepting the current versions reopens service use.
  const versions = {};
  for (const [doc, info] of Object.entries(result.data.consent.currentVersions)) {
    versions[doc] = info.version;
  }
  result = await req('/api/me/consent', {
    method: 'POST', token: owner.token, body: { versions },
  });
  assert.equal(result.status, 200, runtime);
  assert.equal(result.data.consent.needsConsent, false, runtime);
  result = await req('/api/orders', {
    method: 'POST', token: owner.token, body: orderBody,
  });
  assert.equal(result.status, 201, runtime);
}

test('account consent contracts on Node', async () => {
  const world = await nodeWorld();
  try { await scenario('node', world); } finally { await world.close(); }
});

test('account consent contracts on Worker', async () => {
  const world = await workerWorld();
  try { await scenario('worker', world); } finally { await world.close(); }
});
