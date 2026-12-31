'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { createApp, verifyFirebaseGoogleIdToken } = require('../src/server');

const root = path.join(__dirname, '..');
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'audit-key', alg: 'RS256', use: 'sig' };
const now = Math.floor(Date.now() / 1000);

function token(overrides = {}) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const unsigned = `${encode({ alg: 'RS256', kid: 'audit-key', typ: 'JWT' })}.${encode({
    iss: 'https://securetoken.google.com/captain-ingobia',
    aud: 'captain-ingobia',
    sub: 'audit-subject',
    email: 'audit@example.com',
    email_verified: true,
    name: 'حساب تدقيق',
    iat: now - 10,
    auth_time: now - 10,
    exp: now + 3600,
    firebase: { sign_in_provider: 'google.com' },
    ...overrides,
  })}`;
  return `${unsigned}.${crypto.sign('RSA-SHA256', Buffer.from(unsigned), privateKey).toString('base64url')}`;
}

async function withNodeServer(fn) {
  const server = createApp({ dbPath: ':memory:', firebaseJwks: [jwk] });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (pathname, { method = 'GET', session, body } = {}) => {
    const response = await fetch(`${base}${pathname}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(session ? { Authorization: `Bearer ${session}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, data: await response.json() };
  };
  try { await fn(req, server); }
  finally { await new Promise((resolve) => server.close(resolve)); }
}

function workerHarness(sqlite) {
  const prepare = (sql) => {
    let params = [];
    const statement = {
      bind(...values) { params = values.map((v) => (v === undefined ? null : v)); return statement; },
      async first() { return sqlite.prepare(sql).get(...params) || null; },
      async all() { return { results: sqlite.prepare(sql).all(...params) }; },
      async run() {
        const result = sqlite.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(result.changes || 0) } };
      },
      _runSync() {
        const result = sqlite.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(result.changes || 0) } };
      },
    };
    return statement;
  };
  return {
    DB: {
      prepare,
      async batch(statements) {
        sqlite.exec('BEGIN IMMEDIATE');
        try {
          const results = statements.map((s) => s._runSync());
          sqlite.exec('COMMIT');
          return results;
        } catch (error) { sqlite.exec('ROLLBACK'); throw error; }
      },
    },
    FIREBASE_JWKS: [jwk],
  };
}

async function withWorker(fn) {
  const { DatabaseSync } = require('node:sqlite');
  const worker = await import('../worker/src/index.js');
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker', 'schema.sql'), 'utf8'));
  const env = workerHarness(sqlite);
  const call = async (pathname, { session, body } = {}) => {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://ingobia.pages.dev',
        ...(session ? { Authorization: `Bearer ${session}` } : {}),
      },
      body: JSON.stringify(body || {}),
    }), env);
    return { status: response.status, data: await response.json() };
  };
  await fn(call, sqlite);
}

test('unverified Google email is specific only after a valid signature (Node)', async () => {
  const unverified = token({ email_verified: false });
  await assert.rejects(
    () => verifyFirebaseGoogleIdToken(unverified, { jwks: [jwk] }),
    (error) => error.status === 401 && error.code === 'google_email_unverified',
  );
  await assert.rejects(
    () => verifyFirebaseGoogleIdToken(`${unverified}x`, { jwks: [jwk] }),
    (error) => error.status === 401 && error.code === 'invalid_google_token',
    'forged claims must not elicit the unverified-email answer',
  );
});

test('Node: creation needs explicit customer/captain and link never merges by email', async () => {
  await withNodeServer(async (req, server) => {
    for (const role of [undefined, 'admin', 'support', 'developer']) {
      const rejected = await req('/api/auth/google', {
        method: 'POST',
        body: { idToken: token({ sub: 'role-choice', email: 'role-choice@example.com' }), role },
      });
      assert.equal(rejected.status, 422, JSON.stringify(rejected.data));
      assert.equal(rejected.data.code, 'google_role_invalid');
    }
    const created = await req('/api/auth/google', {
      method: 'POST',
      body: { idToken: token({ sub: 'role-choice', email: 'role-choice@example.com' }), role: 'captain' },
    });
    assert.equal(created.status, 201, 'rejected roles created no account');
    assert.equal(created.data.user.role, 'captain');
    assert.equal(created.data.user.multiRoleEnabled, false);
    assert.deepEqual(created.data.user.grantedRoles, ['captain']);

    const owner = await req('/api/auth/register', {
      method: 'POST',
      body: {
        role: 'customer', name: 'صاحب البريد', phone: '01011112222',
        email: 'owner@example.com', password: 'password123', gender: 'female',
      },
    });
    assert.equal(owner.status, 201, JSON.stringify(owner.data));
    const current = await req('/api/auth/register', {
      method: 'POST',
      body: {
        role: 'customer', name: 'حساب بلا بريد', phone: '01033334444',
        password: 'password123', gender: 'male',
      },
    });
    assert.equal(current.status, 201, JSON.stringify(current.data));

    const conflict = await req('/api/auth/google', {
      method: 'POST',
      session: current.data.token,
      body: {
        idToken: token({ sub: 'owner-google', email: 'owner@example.com' }),
        role: 'customer',
      },
    });
    assert.equal(conflict.status, 409, JSON.stringify(conflict.data));
    assert.equal(conflict.data.code, 'google_account_exists');
    assert.equal(
      server.db.prepare("SELECT COUNT(*) c FROM auth_identities WHERE subject='owner-google'").get().c,
      0,
      'no partial identity link survives the conflict',
    );
    const currentRow = server.db.prepare('SELECT email FROM users WHERE id=?').get(current.data.user.id);
    assert.equal(currentRow.email, null, 'the other account email is not stolen');
  });
});

test('Worker: creation needs explicit customer/captain and link never merges by email', async () => {
  await withWorker(async (call, sqlite) => {
    const unverified = await call('/api/auth/google', {
      body: { idToken: token({ email_verified: false }), role: 'customer' },
    });
    assert.equal(unverified.status, 401, JSON.stringify(unverified.data));
    assert.equal(unverified.data.code, 'google_email_unverified');

    for (const role of [undefined, 'admin', 'support', 'developer']) {
      const rejected = await call('/api/auth/google', {
        body: { idToken: token({ sub: 'worker-role', email: 'worker-role@example.com' }), role },
      });
      assert.equal(rejected.status, 422, JSON.stringify(rejected.data));
      assert.equal(rejected.data.code, 'google_role_invalid');
    }
    const created = await call('/api/auth/google', {
      body: { idToken: token({ sub: 'worker-role', email: 'worker-role@example.com' }), role: 'customer' },
    });
    assert.equal(created.status, 201, 'rejected roles created no account');
    assert.equal(created.data.user.role, 'customer');
    assert.equal(created.data.user.multiRoleEnabled, false);
    assert.deepEqual(created.data.user.grantedRoles, ['customer']);

    const owner = await call('/api/auth/register', {
      body: {
        role: 'customer', name: 'صاحب البريد', phone: '01011112222',
        email: 'worker-owner@example.com', password: 'password123', gender: 'female',
      },
    });
    assert.equal(owner.status, 201, JSON.stringify(owner.data));
    const current = await call('/api/auth/register', {
      body: {
        role: 'customer', name: 'حساب بلا بريد', phone: '01033334444',
        password: 'password123', gender: 'male',
      },
    });
    assert.equal(current.status, 201, JSON.stringify(current.data));

    const conflict = await call('/api/auth/google', {
      session: current.data.token,
      body: {
        idToken: token({ sub: 'worker-owner-google', email: 'worker-owner@example.com' }),
        role: 'customer',
      },
    });
    assert.equal(conflict.status, 409, JSON.stringify(conflict.data));
    assert.equal(conflict.data.code, 'google_account_exists');
    assert.equal(
      sqlite.prepare("SELECT COUNT(*) c FROM auth_identities WHERE subject='worker-owner-google'").get().c,
      0,
      'no partial identity link survives the conflict',
    );
    assert.equal(
      sqlite.prepare('SELECT email FROM users WHERE id=?').get(current.data.user.id).email,
      null,
      'the other account email is not stolen',
    );
  });
});

test('Google provider asks for no extra scopes and the draft is saved before redirect', () => {
  const googleAuth = fs.readFileSync(path.join(root, 'public', 'google-auth.js'), 'utf8');
  const app = fs.readFileSync(path.join(root, 'public', 'app.js'), 'utf8');
  assert.doesNotMatch(googleAuth, /addScope\s*\(/, 'default Firebase profile/email scopes only');
  assert.match(googleAuth, /setCustomParameters\(\{ prompt: 'select_account' \}\)/);
  const click = app.slice(app.indexOf("action === 'google-sign-in'"));
  assert.ok(click.indexOf('saveDraft();') > -1);
  assert.ok(click.indexOf('saveDraft();') < click.indexOf('writeGooglePending(pending);'),
    'draft persistence precedes the redirect attempt');
  assert.match(app, /google_email_unverified: 'بريد Google ده مش موثّق/);
});
