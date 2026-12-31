'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { approveCaptainDocuments } = require('./helpers/captain-documents');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');

const root = path.join(__dirname, '..');
const ALL_ROLES = ['customer', 'captain', 'admin', 'support', 'developer'];

test('Node multi-role: grant, switch, captain wallet/verification, support/developer limits, persistence and audit', async (t) => {
  const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true, captainDocumentUploadsEnabled: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  async function req(pathname, { method = 'GET', token, body, raw = false } = {}) {
    const response = await fetch(`${base}${pathname}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, data: raw ? await response.text() : await response.json() };
  }
  const admin = await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } });
  assert.equal(admin.status, 200, JSON.stringify(admin.data));
  const owner = await req('/api/auth/register', { method: 'POST', body: {
    role: 'customer', name: 'صاحب الحساب', phone: '01099990001', email: 'owner-multi@example.test',
    password: 'password123', gender: 'male',
  } });
  assert.equal(owner.status, 201, JSON.stringify(owner.data));
  assert.equal(owner.data.user.baseRole, 'customer');
  assert.equal(owner.data.user.multiRoleEnabled, false);

  const denied = await req('/api/me/active-role', { method: 'POST', token: owner.data.token, body: { role: 'admin' } });
  assert.equal(denied.status, 403);
  assert.equal(denied.data.code, 'role_switch_not_granted');

  const developer = await req('/api/auth/register', { method: 'POST', body: {
    role: 'customer', name: 'مطور', phone: '01099990011', password: 'password123', gender: 'male',
  } });
  server.db.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role='developer' WHERE id=?")
    .run(JSON.stringify(['customer', 'developer']), developer.data.user.id);
  const developerLogin = await req('/api/auth/login', { method: 'POST', body: { identifier: '01099990011', password: 'password123' } });
  const grant = await req(`/api/admin/users/${owner.data.user.id}/multi-role`, {
    method: 'POST', token: developerLogin.data.token, body: { roles: ALL_ROLES, expiresAt: null },
  });
  assert.equal(grant.status, 200, JSON.stringify(grant.data));
  assert.equal(grant.data.user.baseRole, 'customer');
  assert.equal(grant.data.user.activeRole, 'customer');
  assert.deepEqual(grant.data.user.grantedRoles, ALL_ROLES);

  const order = await req('/api/orders', { method: 'POST', token: owner.data.token, body: {
    type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب',
    details: 'غرض', purchaseEstimate: 100, proposedFare: 50,
  } });
  assert.equal(order.status, 201, JSON.stringify(order.data));
  const complaint = await req(`/api/orders/${order.data.order.id}/complaint`, {
    method: 'POST', token: owner.data.token, body: { category: 'general', details: 'محتاج متابعة من خدمة العملاء' },
  });
  assert.equal(complaint.status, 201, JSON.stringify(complaint.data));

  const captainMode = await req('/api/me/active-role', { method: 'POST', token: owner.data.token, body: { role: 'captain' } });
  assert.equal(captainMode.status, 200, JSON.stringify(captainMode.data)); owner.data.token = captainMode.data.token;
  assert.equal(captainMode.data.user.role, 'captain');
  assert.equal(captainMode.data.user.baseRole, 'customer');
  assert.equal(captainMode.data.user.verificationStatus, 'pending');
  assert.equal(captainMode.data.points.freeRemaining, 3);
  const blockedOpen = await req('/api/orders/open', { token: owner.data.token });
  assert.equal(blockedOpen.status, 403, 'owner captain is not falsely verified');
  assert.equal(captainMode.data.user.consent.needsConsent, true, 'captain guide consent required after switch');
  const guideConsent = await req('/api/me/consent', { method: 'POST', token: owner.data.token, body: {
    versions: Object.fromEntries(Object.entries(captainMode.data.user.consent.currentVersions).map(([k, v]) => [k, v.version])),
  } });
  assert.equal(guideConsent.status, 200, JSON.stringify(guideConsent.data));
  assert.equal(guideConsent.data.consent.needsConsent, false);

  const submit = await req('/api/me/verification', { method: 'POST', token: owner.data.token, body: {
    phone: '01099990001', gender: 'male', vehicleType: 'taxi', vehiclePlate: 'أ ب ج 123', documentReference: 'DOC-OWNER-1',
  } });
  assert.equal(submit.status, 200, JSON.stringify(submit.data));
  await approveCaptainDocuments(req, owner.data.token, admin.data.token);
  const verify = await req(`/api/admin/users/${owner.data.user.id}/verify`, { method: 'POST', token: admin.data.token, body: {} });
  assert.equal(verify.status, 200, JSON.stringify(verify.data));
  assert.equal(verify.data.user.verificationStatus, 'verified');
  const open = await req('/api/orders/open', { token: owner.data.token });
  assert.equal(open.status, 200, JSON.stringify(open.data));
  assert.ok(!open.data.orders.some((row) => row.id === order.data.order.id), 'own customer order stays hidden in captain mode');

  const supportMode = await req('/api/me/active-role', { method: 'POST', token: owner.data.token, body: { role: 'support' } });
  assert.equal(supportMode.status, 200, JSON.stringify(supportMode.data)); owner.data.token = supportMode.data.token;
  const supportDashboard = await req('/api/admin/dashboard', { token: owner.data.token });
  assert.equal(supportDashboard.status, 200, JSON.stringify(supportDashboard.data).slice(0, 300));
  assert.ok(Array.isArray(supportDashboard.data.complaints));
  assert.ok(Array.isArray(supportDashboard.data.users));
  for (const key of ['ledger', 'pointPurchases', 'providers', 'audit', 'feeTiers', 'captainDocuments']) {
    assert.equal(supportDashboard.data[key], undefined, `support must not receive ${key}`);
  }
  assert.equal(supportDashboard.data.stats.platformFees, undefined);
  assert.equal((await req('/api/admin/export/ledger.csv', { token: owner.data.token, raw: true })).status, 403);
  assert.equal((await req('/api/admin/fee-tiers', { method: 'POST', token: owner.data.token, body: { minFare: 201, maxFare: 300, fee: 20 } })).status, 403);
  const complaintId = supportDashboard.data.complaints[0].id;
  const resolved = await req(`/api/admin/complaints/${complaintId}/status`, {
    method: 'POST', token: owner.data.token, body: { status: 'resolved', note: 'تم التواصل وحل المشكلة' },
  });
  assert.equal(resolved.status, 403, 'support cannot decide finally');
  const reviewing = await req(`/api/admin/complaints/${complaintId}/status`, {
    method: 'POST', token: owner.data.token, body: { status: 'reviewing', note: 'قيد المراجعة' },
  });
  assert.equal(reviewing.status, 200, JSON.stringify(reviewing.data));
  assert.equal(reviewing.data.complaint.assignedTo, owner.data.user.id);

  const developerMode = await req('/api/me/active-role', { method: 'POST', token: owner.data.token, body: { role: 'developer' } });
  assert.equal(developerMode.status, 200, JSON.stringify(developerMode.data)); owner.data.token = developerMode.data.token;
  const developerDashboard = await req('/api/admin/dashboard', { token: owner.data.token });
  assert.equal(developerDashboard.status, 200);
  assert.ok(Array.isArray(developerDashboard.data.audit));
  assert.ok(Array.isArray(developerDashboard.data.ledger), 'developer strong accounting');
  assert.ok(developerDashboard.data.providers);
  assert.doesNotMatch(JSON.stringify(developerDashboard.data.providers), /private_key|PRIVATE KEY|secret/i);
  const exported = await req('/api/admin/export/ledger.csv', { token: owner.data.token, raw: true });
  assert.equal(exported.status, 200, 'developer strong export');
  assert.equal((await req('/api/admin/fee-tiers', { method: 'POST', token: owner.data.token, body: { minFare: 301, maxFare: 400, fee: 25, reason: 'شريحة مطور للاختبار' } })).status, 201, 'developer fee tiers');

  const persisted = await req('/api/me', { token: owner.data.token });
  assert.equal(persisted.data.user.role, 'developer');
  assert.equal(persisted.data.user.baseRole, 'customer');
  assert.deepEqual(persisted.data.user.grantedRoles, ALL_ROLES);

  const adminMode = await req('/api/me/active-role', { method: 'POST', token: owner.data.token, body: { role: 'admin' } });
  assert.equal(adminMode.status, 200, JSON.stringify(adminMode.data)); owner.data.token = adminMode.data.token;
  const fullDashboard = await req('/api/admin/dashboard', { token: owner.data.token });
  assert.equal(fullDashboard.status, 200);
  assert.ok(fullDashboard.data.audit.some((row) => row.action === 'role_switched'));
  assert.ok(fullDashboard.data.audit.some((row) => row.action === 'multi_role_granted'));
  const ownerRow = fullDashboard.data.users.find((row) => row.id === owner.data.user.id);
  assert.equal(ownerRow.baseRole, 'customer');
  assert.equal(ownerRow.activeRole, 'admin');
});

function createFakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8'));
  function prepare(sql) {
    let params = [];
    const statement = {
      bind(...values) { params = values.map((value) => (value === undefined ? null : value)); return statement; },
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

test('Worker multi-role parity: denied switch, captain wallet, support/developer limits, persistence', async () => {
  const worker = await import('../worker/src/index.js');
  const db = createFakeD1();
  const env = { DB: db, ADMIN_EMAIL: 'admin@multi.test', ADMIN_PASSWORD: 'admin-password-123', CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1' };
  async function wreq(pathname, { method = 'GET', token, body, raw = false } = {}) {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method,
      headers: {
        'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    }), env);
    return { status: response.status, data: raw ? await response.text() : await response.json() };
  }
  const admin = await wreq('/api/auth/login', { method: 'POST', body: { identifier: 'admin@multi.test', password: 'admin-password-123' } });
  assert.equal(admin.status, 200, JSON.stringify(admin.data));
  const owner = await wreq('/api/auth/register', { method: 'POST', body: {
    role: 'customer', name: 'صاحب الحساب', phone: '01099990002', email: 'owner-worker@example.test',
    password: 'password123', gender: 'male',
  } });
  assert.equal(owner.status, 201, JSON.stringify(owner.data));
  const denied = await wreq('/api/me/active-role', { method: 'POST', token: owner.data.token, body: { role: 'developer' } });
  assert.equal(denied.status, 403);
  assert.equal(denied.data.code, 'role_switch_not_granted');
  const developer = await wreq('/api/auth/register', { method: 'POST', body: {
    role: 'customer', name: 'مطور', phone: '01099990012', password: 'password123', gender: 'male',
  } });
  db.sqlite.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role='developer' WHERE id=?")
    .run(JSON.stringify(['customer', 'developer']), developer.data.user.id);
  const developerLogin = await wreq('/api/auth/login', { method: 'POST', body: { identifier: '01099990012', password: 'password123' } });
  const grant = await wreq(`/api/admin/users/${owner.data.user.id}/multi-role`, {
    method: 'POST', token: developerLogin.data.token, body: { roles: ALL_ROLES, expiresAt: null },
  });
  assert.equal(grant.status, 200, JSON.stringify(grant.data));
  assert.equal(grant.data.user.baseRole, 'customer');

  const captainMode = await wreq('/api/me/active-role', { method: 'POST', token: owner.data.token, body: { role: 'captain' } });
  assert.equal(captainMode.status, 200, JSON.stringify(captainMode.data)); owner.data.token = captainMode.data.token;
  assert.equal(captainMode.data.user.verificationStatus, 'pending');
  assert.equal(captainMode.data.points.freeRemaining, 3);
  assert.equal((await wreq('/api/orders/open', { token: owner.data.token })).status, 403);

  owner.data.token = (await wreq('/api/me/active-role', { method: 'POST', token: owner.data.token, body: { role: 'support' } })).data.token;
  const supportDashboard = await wreq('/api/admin/dashboard', { token: owner.data.token });
  assert.equal(supportDashboard.status, 200);
  assert.equal(supportDashboard.data.ledger, undefined);
  assert.equal(supportDashboard.data.stats.platformFees, undefined);
  assert.equal((await wreq('/api/admin/export/ledger.csv', { token: owner.data.token, raw: true })).status, 403);

  owner.data.token = (await wreq('/api/me/active-role', { method: 'POST', token: owner.data.token, body: { role: 'developer' } })).data.token;
  const developerDashboard = await wreq('/api/admin/dashboard', { token: owner.data.token });
  assert.equal(developerDashboard.status, 200);
  assert.ok(Array.isArray(developerDashboard.data.audit));
  assert.ok(developerDashboard.data.providers);
  assert.equal((await wreq('/api/admin/export/users.csv', { token: owner.data.token, raw: true })).status, 200, 'developer strong export');
  assert.equal((await wreq('/api/admin/fee-tiers', {
    method: 'POST', token: owner.data.token, body: { minFare: 201, maxFare: 300, fee: 20, reason: 'شريحة مطور للاختبار' },
  })).status, 201, 'developer fee tiers');
  const persisted = await wreq('/api/me', { token: owner.data.token });
  assert.equal(persisted.data.user.role, 'developer');
  assert.equal(persisted.data.user.baseRole, 'customer');
});

test('multi-role UI, schemas and migration are present', () => {
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'public/styles.css'), 'utf8');
  for (const label of ['عميل', 'كابتن', 'مدير', 'خدمة عملاء', 'مطور', 'وضع الحساب', 'الوضع الحالي']) {
    assert.ok(app.includes(label), `missing ${label}`);
  }
  assert.match(app, /\/api\/me\/active-role/);
  assert.match(app, /data-action="switch-role"/);
  assert.match(css, /\.role-switch-grid/);
  for (const file of ['worker/schema.sql', 'db/schema.sql', 'worker/migrations/0010_multi_role.sql']) {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    assert.match(text, /multi_role_enabled/);
    assert.match(text, /granted_roles/);
    assert.match(text, /active_role/);
  }
});
