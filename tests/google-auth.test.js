'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createApp, verifyFirebaseGoogleIdToken } = require('../src/server');

const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-key', alg: 'RS256', use: 'sig' };
const now = Math.floor(Date.now() / 1000);

function token(overrides = {}, headerOverrides = {}) {
  const header = { alg: 'RS256', kid: 'test-key', typ: 'JWT', ...headerOverrides };
  const payload = {
    iss: 'https://securetoken.google.com/captain-ingobia',
    aud: 'captain-ingobia',
    sub: 'google-subject-1',
    email: 'customer@example.com',
    email_verified: true,
    name: 'عميل Google',
    iat: now - 10,
    auth_time: now - 10,
    exp: now + 3600,
    firebase: { sign_in_provider: 'google.com' },
    ...overrides,
  };
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const unsigned = `${encode(header)}.${encode(payload)}`;
  const signature = crypto.sign('RSA-SHA256', Buffer.from(unsigned), privateKey).toString('base64url');
  return `${unsigned}.${signature}`;
}

async function withServer(fn) {
  const server = createApp({ dbPath: ':memory:', firebaseJwks: [jwk] });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (pathname, { method = 'GET', token: session, body } = {}) => {
    const response = await fetch(`${base}${pathname}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(session ? { Authorization: `Bearer ${session}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, data: await response.json() };
  };
  try { await fn(req, server); }
  finally { await new Promise((resolve) => server.close(resolve)); }
}

test('Firebase Google ID token verification rejects invalid signature, audience, issuer and expiry', async () => {
  const valid = await verifyFirebaseGoogleIdToken(token(), { jwks: [jwk] });
  assert.equal(valid.subject, 'google-subject-1');
  await assert.rejects(() => verifyFirebaseGoogleIdToken(`${token()}x`, { jwks: [jwk] }), /تعذر التحقق/);
  await assert.rejects(() => verifyFirebaseGoogleIdToken(token({ aud: 'other-project' }), { jwks: [jwk] }), /تعذر التحقق/);
  await assert.rejects(() => verifyFirebaseGoogleIdToken(token({ iss: 'https://securetoken.google.com/other' }), { jwks: [jwk] }), /تعذر التحقق/);
  await assert.rejects(() => verifyFirebaseGoogleIdToken(token({ exp: now - 1 }), { jwks: [jwk] }), /انتهت جلسة Google/);
  await assert.rejects(() => verifyFirebaseGoogleIdToken(token({ firebase: { sign_in_provider: 'password' } }), { jwks: [jwk] }), /تعذر التحقق/);
});

test('Google creates customer, preserves role on return, and requires completed profile before ordering', async () => {
  await withServer(async (req) => {
    const created = await req('/api/auth/google', {
      method: 'POST', body: { idToken: token(), role: 'customer' },
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    assert.equal(created.data.user.role, 'customer');
    assert.equal(created.data.user.authProvider, 'google');
    assert.equal(created.data.user.needsPhone, true);
    assert.equal(created.data.user.needsGender, true);
    assert.equal(created.data.user.phone, '');

    const blocked = await req('/api/orders', {
      method: 'POST', token: created.data.token,
      body: {
        type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب',
        details: 'طلب', purchaseEstimate: 100, proposedFare: 50,
      },
    });
    assert.equal(blocked.status, 422);

    const returned = await req('/api/auth/google', {
      method: 'POST', body: { idToken: token(), role: 'captain' },
    });
    assert.equal(returned.status, 200);
    assert.equal(returned.data.user.id, created.data.user.id);
    assert.equal(returned.data.user.role, 'customer', 'existing role must be preserved');

    const phone = await req('/api/me/phone', {
      method: 'POST', token: returned.data.token, body: { phone: '01012345678' },
    });
    assert.equal(phone.status, 200, JSON.stringify(phone.data));
    assert.equal(phone.data.user.needsPhone, false);
    assert.equal(phone.data.user.needsGender, true);

    const genderBlocked = await req('/api/orders', {
      method: 'POST', token: returned.data.token,
      body: {
        type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب',
        details: 'طلب', purchaseEstimate: 100, proposedFare: 50,
      },
    });
    assert.equal(genderBlocked.status, 422);
    assert.match(genderBlocked.data.error, /النوع/);

    const completed = await req('/api/me/profile', {
      method: 'POST', token: returned.data.token,
      body: { name: 'عميل مكتمل', phone: '01012345678', gender: 'male' },
    });
    assert.equal(completed.status, 200, JSON.stringify(completed.data));
    assert.equal(completed.data.user.name, 'عميل مكتمل');
    assert.equal(completed.data.user.needsPhone, false);
    assert.equal(completed.data.user.needsGender, false);

    const ordered = await req('/api/orders', {
      method: 'POST', token: returned.data.token,
      body: {
        type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب',
        details: 'طلب', purchaseEstimate: 100, proposedFare: 50,
      },
    });
    assert.equal(ordered.status, 201, JSON.stringify(ordered.data));
  });
});

test('Google creates captain pending verification and cannot create admin', async () => {
  await withServer(async (req) => {
    const captain = await req('/api/auth/google', {
      method: 'POST',
      body: {
        idToken: token({ sub: 'google-captain', email: 'captain@example.com', name: 'كابتن Google' }),
        role: 'captain',
      },
    });
    assert.equal(captain.status, 201, JSON.stringify(captain.data));
    assert.equal(captain.data.user.role, 'captain');
    assert.equal(captain.data.user.verificationStatus, 'pending');
    assert.equal(captain.data.points.freeRemaining, 3);
    const open = await req('/api/orders/open', { token: captain.data.token });
    assert.equal(open.status, 403, 'captain must not see offers before verification');

    const adminAttempt = await req('/api/auth/google', {
      method: 'POST',
      body: {
        idToken: token({ sub: 'google-admin', email: 'admin2@example.com', name: 'محاولة إدارة' }),
        role: 'admin',
      },
    });
    assert.equal(adminAttempt.status, 422);
  });
});

test('existing email is not auto-linked; signed-in owner can link Google safely', async () => {
  await withServer(async (req) => {
    const existing = await req('/api/auth/register', {
      method: 'POST',
      body: {
        role: 'customer', name: 'عميل حالي', phone: '01098765432',
        email: 'customer@example.com', password: 'password123', gender: 'female',
      },
    });
    assert.equal(existing.status, 201, JSON.stringify(existing.data));

    const blocked = await req('/api/auth/google', {
      method: 'POST', body: { idToken: token(), role: 'captain' },
    });
    assert.equal(blocked.status, 409);
    assert.equal(blocked.data.code, 'google_account_exists');

    const linked = await req('/api/auth/google', {
      method: 'POST', token: existing.data.token, body: { idToken: token(), role: 'captain' },
    });
    assert.equal(linked.status, 200, JSON.stringify(linked.data));
    assert.equal(linked.data.user.id, existing.data.user.id);
    assert.equal(linked.data.user.role, 'customer');
    assert.equal(linked.data.user.authProvider, 'google');
  });
});


test('Google return prunes expired temporary roles before the first response (Node)', async () => {
  await withServer(async (req, server) => {
    const created = await req('/api/auth/google', {
      method: 'POST', body: { idToken: token({ sub: 'google-expired-role', email: 'expired-role@example.com' }), role: 'customer' },
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const adminExpiry = new Date(Date.now() + 7 * 86400000).toISOString();
    server.db.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=?, active_role='support' WHERE id=?")
      .run(JSON.stringify(['customer', 'support', 'admin']),
        JSON.stringify({ support: new Date(Date.now() - 86400000).toISOString(), admin: adminExpiry }),
        created.data.user.id);
    const returned = await req('/api/auth/google', {
      method: 'POST', body: { idToken: token({ sub: 'google-expired-role', email: 'expired-role@example.com' }), role: 'customer' },
    });
    assert.equal(returned.status, 200, JSON.stringify(returned.data));
    assert.equal(returned.data.user.role, 'customer', 'expired active support role must not surface');
    assert.ok(!returned.data.user.grantedRoles.includes('support'));
    assert.ok(returned.data.user.grantedRoles.includes('admin'), 'unexpired grant survives');
    assert.equal(returned.data.user.grantedRoleExpiries.admin, adminExpiry);
    const row = server.db.prepare('SELECT granted_roles, granted_role_expiries, active_role FROM users WHERE id=?').get(created.data.user.id);
    assert.ok(!JSON.parse(row.granted_roles).includes('support'), 'pruned in DB before response');
    assert.equal(row.active_role, 'customer');
  });
});

test('Worker verifies Google token and creates linked session', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { DatabaseSync } = require('node:sqlite');
  const worker = await import('../worker/src/index.js');
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(__dirname, '..', 'worker', 'schema.sql'), 'utf8'));
  const prepare = (sql) => {
    let params = [];
    const statement = {
      bind(...values) { params = values.map((v) => v === undefined ? null : v); return statement; },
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
  const env = {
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
  const call = async (body) => {
    const response = await worker.default.fetch(new Request('https://api.example.test/api/auth/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev' },
      body: JSON.stringify(body),
    }), env);
    return { status: response.status, data: await response.json() };
  };
  const invalid = await call({ idToken: token({ aud: 'wrong' }), role: 'customer' });
  assert.equal(invalid.status, 401);
  assert.equal(invalid.data.code, 'invalid_google_token');
  const created = await call({ idToken: token(), role: 'customer' });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(created.data.user.authProvider, 'google');
  const returned = await call({ idToken: token(), role: 'captain' });
  assert.equal(returned.status, 200);
  assert.equal(returned.data.user.role, 'customer');
  // Regression: the linked-account lookup must carry granted_role_expiries
  // into sendAuth/prune. A partial projection once made an expired
  // temporary support grant look permanent in the first auth response.
  const adminExpiry = new Date(Date.now() + 7 * 86400000).toISOString();
  sqlite.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=?, active_role='support' WHERE id=?")
    .run(JSON.stringify(['customer', 'support', 'admin']),
      JSON.stringify({ support: new Date(Date.now() - 86400000).toISOString(), admin: adminExpiry }),
      created.data.user.id);
  const pruned = await call({ idToken: token(), role: 'customer' });
  assert.equal(pruned.status, 200, JSON.stringify(pruned.data));
  assert.equal(pruned.data.user.role, 'customer', 'expired active support role must not surface');
  assert.ok(!pruned.data.user.grantedRoles.includes('support'));
  assert.ok(pruned.data.user.grantedRoles.includes('admin'), 'unexpired grant survives');
  assert.equal(pruned.data.user.grantedRoleExpiries.admin, adminExpiry);
  const prunedRow = sqlite.prepare('SELECT granted_roles, granted_role_expiries, active_role FROM users WHERE id=?').get(created.data.user.id);
  assert.ok(!JSON.parse(prunedRow.granted_roles).includes('support'), 'pruned in DB before response');
  assert.equal(prunedRow.active_role, 'customer');
  assert.ok(!(pruned.data.user.capabilities || []).some((c) => String(c).startsWith('support.')),
    'no support capabilities from the expired grant');
  const [raceA, raceB] = await Promise.all([
    call({ idToken: token({ sub: 'worker-race', email: 'worker-race@example.com' }), role: 'customer', gender: 'female' }),
    call({ idToken: token({ sub: 'worker-race', email: 'worker-race@example.com' }), role: 'customer', gender: 'female' }),
  ]);
  assert.deepEqual([raceA.status, raceB.status].sort(), [200, 201]);
  assert.equal(raceA.data.user.id, raceB.data.user.id);
  assert.equal(sqlite.prepare("SELECT COUNT(*) c FROM consent_records WHERE user_id=?").get(raceA.data.user.id).c, 2);
  assert.equal(sqlite.prepare("SELECT COUNT(*) c FROM audit_log WHERE entity_id=? AND action='registered_google'").get(raceA.data.user.id).c, 1);
});

test('duplicate Google exchanges resolve to one account with structured codes', async () => {
  await withServer(async (req) => {
    const body = { idToken: token({ sub: 'google-race', email: 'race@example.com' }), role: 'customer', gender: 'male' };
    const [first, second] = await Promise.all([
      req('/api/auth/google', { method: 'POST', body }),
      req('/api/auth/google', { method: 'POST', body }),
    ]);
    assert.deepEqual([first.status, second.status].sort(), [200, 201]);
    assert.equal(first.data.user.id, second.data.user.id);
    assert.equal(first.data.user.gender, 'male');

    const invalid = await req('/api/auth/google', { method: 'POST', body: { idToken: 'bad', role: 'customer' } });
    assert.equal(invalid.status, 401);
  assert.equal(invalid.data.code, 'invalid_google_token');
    assert.equal(invalid.data.code, 'invalid_google_token');

    const badRole = await req('/api/auth/google', {
      method: 'POST',
      body: { idToken: token({ sub: 'google-role', email: 'role@example.com' }), role: 'admin' },
    });
    assert.equal(badRole.status, 422);
    assert.equal(badRole.data.code, 'google_role_invalid');
  });
});
