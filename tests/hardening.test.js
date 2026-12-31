'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp, allowedCorsOrigin } = require('../src/server');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

async function withServer(options, fn) {
  const server = createApp({ dbPath: ':memory:', ...options });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (pathname, { method = 'GET', token, body, headers = {} } = {}) => {
    const response = await fetch(`${base}${pathname}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, headers: response.headers, data: await response.json().catch(() => ({})) };
  };
  try { await fn(req, server); }
  finally { await new Promise((resolve) => server.close(resolve)); }
}

test('Node admin bootstrap is explicit, strong, and audited', async () => {
  await withServer({}, async (req, server) => {
    assert.equal(server.db.prepare("SELECT COUNT(*) c FROM users WHERE role='admin'").get().c, 0);
    const login = await req('/api/auth/login', {
      method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' },
    });
    assert.equal(login.status, 401);
  });

  await withServer({ adminEmail: 'owner@example.com', adminPassword: 'short' }, async (req, server) => {
    assert.equal(server.db.prepare("SELECT COUNT(*) c FROM users WHERE role='admin'").get().c, 0);
  });

  await withServer({ allowDevAdminBootstrap: true }, async (req, server) => {
    const failed = await req('/api/auth/login', {
      method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'wrong-password' },
    });
    assert.equal(failed.status, 401);
    const login = await req('/api/auth/login', {
      method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' },
    });
    assert.equal(login.status, 200, JSON.stringify(login.data));
    const logout = await req('/api/auth/logout', { method: 'POST', token: login.data.token, body: {} });
    assert.equal(logout.status, 200);
    const actions = server.db.prepare(
      "SELECT action FROM audit_log WHERE action IN ('admin_bootstrapped','login_failed','login_success','logout') ORDER BY created_at, rowid",
    ).all().map((row) => row.action);
    assert.deepEqual(actions, ['admin_bootstrapped', 'login_failed', 'login_success', 'logout']);
  });
});

test('Node health/version, security headers, request ID, and CORS allowlist', async () => {
  assert.equal(allowedCorsOrigin('https://evil.example'), null);
  assert.equal(allowedCorsOrigin('https://ingobia.pages.dev'), 'https://ingobia.pages.dev');
  await withServer({}, async (req) => {
    const health = await req('/api/health', { headers: { Origin: 'https://evil.example', 'X-Request-Id': 'test-request-123' } });
    assert.equal(health.status, 200);
    assert.equal(health.data.status, 'ok');
    assert.equal(health.data.database, 'ok');
    assert.ok(health.data.version);
    assert.equal(health.data.requestId, 'test-request-123');
    assert.equal(health.headers.get('x-request-id'), 'test-request-123');
    assert.equal(health.headers.get('access-control-allow-origin'), null);
    assert.match(health.headers.get('content-security-policy'), /default-src 'none'/);
    assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(health.headers.get('cache-control'), 'no-store');

    const version = await req('/api/version', { headers: { Origin: 'https://ingobia.pages.dev' } });
    assert.equal(version.status, 200);
    assert.equal(version.headers.get('access-control-allow-origin'), 'https://ingobia.pages.dev');
    assert.match(version.headers.get('access-control-expose-headers'), /X-RateLimit-Remaining/);
  });
});

test('Node auth rate limit returns 429 with retry headers', async () => {
  await withServer({}, async (req) => {
    let last;
    for (let i = 0; i < 31; i++) {
      last = await req('/api/auth/register', { method: 'POST', body: { role: 'invalid' } });
    }
    assert.equal(last.status, 429);
    assert.equal(last.data.code, 'rate_limited');
    assert.ok(Number(last.headers.get('retry-after')) > 0);
    assert.equal(last.headers.get('x-ratelimit-limit'), '30');
    assert.equal(last.headers.get('x-ratelimit-remaining'), '0');
  });
});

function createFakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(read('worker/schema.sql'));
  function prepare(sql) {
    let params = [];
    const statement = {
      bind(...values) { params = values.map((value) => value === undefined ? null : value); return statement; },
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
  }
  return {
    sqlite,
    prepare,
    async batch(statements) {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const results = statements.map((statement) => statement._runSync());
        sqlite.exec('COMMIT');
        return results;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

test('Worker health/version, headers, CORS, weak-admin rejection, and audit', async () => {
  const worker = await import('../worker/src/index.js');
  const db = createFakeD1();
  const env = { DB: db, ADMIN_EMAIL: 'owner@example.com', ADMIN_PASSWORD: 'short' };
  const response = await worker.default.fetch(new Request('https://api.example.test/api/health', {
    headers: { Origin: 'https://evil.example', 'X-Request-Id': 'worker-request-123' },
  }), env);
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.status, 'ok');
  assert.equal(data.database, 'ok');
  assert.equal(data.requestId, 'worker-request-123');
  assert.equal(response.headers.get('access-control-allow-origin'), null);
  assert.match(response.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.match(response.headers.get('strict-transport-security'), /max-age=31536000/);
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) c FROM users WHERE role='admin'").get().c, 0);

  const strongDb = createFakeD1();
  const strongEnv = { DB: strongDb, ADMIN_EMAIL: 'owner@example.com', ADMIN_PASSWORD: 'a-strong-admin-password' };
  const version = await worker.default.fetch(new Request('https://api.example.test/api/version', {
    headers: { Origin: 'https://ingobia.pages.dev' },
  }), strongEnv);
  assert.equal(version.status, 200);
  assert.equal(version.headers.get('access-control-allow-origin'), 'https://ingobia.pages.dev');
  // Health/version are liveness only and must not run schema ensure/admin
  // bootstrap (that coupling caused the live 500); config triggers ensure.
  const config = await worker.default.fetch(new Request('https://api.example.test/api/config', {
    headers: { Origin: 'https://ingobia.pages.dev' },
  }), strongEnv);
  assert.equal(config.status, 200);
  assert.equal(strongDb.sqlite.prepare(
    "SELECT COUNT(*) c FROM audit_log WHERE action='admin_bootstrapped'",
  ).get().c, 1);
  assert.equal(worker.allowedCorsOrigin('https://app.example.com', {
    CORS_ALLOWED_ORIGINS: 'https://app.example.com',
  }), 'https://app.example.com');
});

test('PWA install/offline, Pages headers, Capacitor, backup, and operations docs', () => {
  const app = read('public/app.js');
  const sw = read('public/sw.js');
  const manifest = JSON.parse(read('public/manifest.webmanifest'));
  const headers = read('public/_headers');
  const capacitor = JSON.parse(read('capacitor.config.json'));
  const apiConfig = read('public/api-config.js');
  const backup = read('scripts/backup-d1.sh');
  const deployment = read('docs/DEPLOYMENT.md');
  const android = read('docs/ANDROID.md');

  assert.match(app, /beforeinstallprompt/);
  assert.match(app, /data-action="install-app"/);
  assert.match(app, /addEventListener\('offline'/);
  assert.match(app, /error\.code = 'offline'/);
  assert.match(sw, /ingobia-v18-[a-f0-9]{8}/);
  assert.match(sw, /request\.method !== 'GET'/);
  assert.match(sw, /url\.pathname\.startsWith\('\/api\/'\)/);
  assert.equal(manifest.id, '/');
  assert.ok(manifest.shortcuts.some((shortcut) => shortcut.url.includes('service=ride')));
  assert.ok(manifest.icons.some((icon) => icon.purpose === 'maskable'));
  assert.match(headers, /Content-Security-Policy:/);
  assert.match(headers, /script-src 'self' https:\/\/www\.gstatic\.com https:\/\/apis\.google\.com 'sha256-/);
  assert.match(headers, /Strict-Transport-Security:/);
  assert.equal(capacitor.server.cleartext, false);
  assert.equal(capacitor.android.allowMixedContent, false);
  assert.equal(capacitor.android.webContentsDebuggingEnabled, false);
  assert.match(apiConfig, /window\.Capacitor/);
  assert.match(backup, /wrangler@4\.177\.0 d1 export/);
  assert.match(backup, /--remote/);
  assert.match(backup, /sha256/);
  assert.match(deployment, /npm run backup:d1/);
  assert.match(deployment, /\/api\/health/);
  assert.match(android, /native Google\/Firebase Auth plugin/);
  assert.match(android, /Never commit/);
});
