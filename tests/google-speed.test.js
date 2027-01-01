'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
const googleAuth = fs.readFileSync(path.join(root, 'public/google-auth.js'), 'utf8');
const workerSource = fs.readFileSync(path.join(root, 'worker/src/index.js'), 'utf8');

test('Google return starts config in parallel and does not block account on orders', () => {
  assert.match(app, /const googleReturn = readGooglePending\(\) && !safeStorageGet\(LOGOUT_PENDING_KEY\) \? consumeGoogleRedirect\(\)/);
  assert.match(app, /const configPromise = api\('\/api\/config'\)/);
  assert.match(app, /loadOrders\(\)\.then\(\(\) => render\(false\)\)/);
  assert.doesNotMatch(app, /clearGooglePending\(\);\s*try \{ await loadOrders/);
  assert.match(app, /let loadOrdersInFlight = null/);
});

test('Firebase preloads on auth intent and avoids forced token refresh', () => {
  assert.match(googleAuth, /ingobiaGooglePreload/);
  assert.match(app, /pointerdown[\s\S]*google-sign-in[\s\S]*ingobiaGooglePreload/);
  assert.match(app, /focusin[\s\S]*google-sign-in[\s\S]*ingobiaGooglePreload/);
  assert.doesNotMatch(googleAuth, /getIdToken\(true\)/);
  assert.match(googleAuth, /REDIRECT_FAST_FALLBACK_MS = 1800/);
  assert.match(googleAuth, /performance\.mark/);
});

test('Worker seed initialization is memoized and batched, JWKS has stale fallback', () => {
  assert.match(workerSource, /seedDataPromises = new WeakMap/);
  assert.match(workerSource, /await db\.batch\(schemaStatements\)/);
  assert.doesNotMatch(workerSource, /pragma_table_info\('users'\)[\s\S]{0,400}UNION ALL/, 'D1 rejects compound pragma SELECT');
  assert.doesNotMatch(workerSource, /SELECT name FROM pragma_table_info\('\$\{table\}'\)/,
    'cold init must not pay one D1 round trip per table');
  assert.match(workerSource, /schemaRowsFromMaster\(await db\.all\(SCHEMA_MASTER_SQL\)\)/);
  assert.doesNotMatch(workerSource, /JOIN pragma_/, 'D1 authorizer rejects pragma table functions');
  assert.match(workerSource, /firebaseJwksInFlight/);
  assert.match(workerSource,
    /if \(firebaseJwksCache\.keys && nowMs - firebaseJwksCache\.fetchedAt < JWKS_STALE_MAX_MS\) return firebaseJwksCache\.keys/,
    'stale JWKS fallback stays age-bounded, never indefinite');
});

test('simulated Worker Google exchange stays within a small D1 query budget', async () => {
  const { DatabaseSync } = require('node:sqlite');
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'speed-key', alg: 'RS256', use: 'sig' };
  const now = Math.floor(Date.now() / 1000);
  const enc = (v) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const unsigned = `${enc({ alg: 'RS256', kid: 'speed-key', typ: 'JWT' })}.${enc({
    iss: 'https://securetoken.google.com/captain-ingobia', aud: 'captain-ingobia',
    sub: 'speed-subject', email: 'speed@example.com', email_verified: true, name: 'Speed',
    iat: now, auth_time: now, exp: now + 3600, firebase: { sign_in_provider: 'google.com' },
  })}`;
  const idToken = `${unsigned}.${crypto.sign('RSA-SHA256', Buffer.from(unsigned), privateKey).toString('base64url')}`;
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8'));
  let queries = 0; let batches = 0; let roundTrips = 0;
  const prepare = (sql) => {
    let params = [];
    const statement = {
      bind(...values) { params = values; return statement; },
      async first() { queries++; roundTrips++; return sqlite.prepare(sql).get(...params) || null; },
      async all() { queries++; roundTrips++; return { results: sqlite.prepare(sql).all(...params) }; },
      async run() { queries++; roundTrips++; const r = sqlite.prepare(sql).run(...params); return { meta: { changes: Number(r.changes || 0) } }; },
      _run() { queries++; const r = sqlite.prepare(sql).run(...params); return { meta: { changes: Number(r.changes || 0) } }; },
    };
    return statement;
  };
  const env = { DB: { prepare, async batch(statements) { batches++; roundTrips++; return statements.map((s) => s._run()); } }, FIREBASE_JWKS: [jwk] };
  const worker = await import('../worker/src/index.js');
  const call = async () => {
    queries = 0; batches = 0; roundTrips = 0;
    const started = performance.now();
    const response = await worker.default.fetch(new Request('https://api.example.test/api/auth/google', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev' },
      body: JSON.stringify({ idToken, role: 'customer' }),
    }), env);
    return { status: response.status, ms: performance.now() - started, queries, batches, roundTrips };
  };
  const first = await call();
  const second = await call();
  assert.equal(first.status, 201);
  assert.equal(second.status, 200);
  // Before: 102 queries first / 97 returning. Cold init is batched and the
  // returning path must not repeat schema initialization at all.
  assert.ok(first.roundTrips < 35, `cold D1 round trips ${first.roundTrips}`);
  assert.ok(second.roundTrips < 25, `returning D1 round trips ${second.roundTrips}`);
  assert.ok(second.ms < 1000, `simulated returning exchange ${second.ms}ms`);
});
