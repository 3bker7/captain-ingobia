'use strict';
// Role-journeys audit (2026-12-31): five roles, support solves/discounts,
// no captain online state, no nearest ordering, server-side rejection.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createApp } = require('../src/server');
const { launchApp } = require('./helpers/e2e-harness');
const root = path.join(__dirname, '..');

test('role journeys: five homes lead with the role job; server rejects cross-role actions', async (t) => {
  const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await fetch(`${base}${pathname}`, { method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json().catch(() => ({})) };
  };
  let seq = 71000000;
  const register = async (role = 'customer', extra = {}) => {
    const phone = `010${seq++}`;
    const r = await req('/api/auth/register', { method: 'POST',
      body: { role, name: `رحلة ${role}`, phone, password: 'password123', gender: 'male', ...extra } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return { ...r.data, phone };
  };
  const admin = (await req('/api/auth/login', { method: 'POST',
    body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } })).data;
  const accounts = { customer: await register(),
    captain: await register('captain', { vehicleType: 'car', vehiclePlate: 'أ ب ج 123' }), admin };
  server.db.prepare("UPDATE users SET verification_status='verified' WHERE id=?").run(accounts.captain.user.id);

  // Regression: assigning support used to 500 (the ban notification
  // template was evaluated for every power action, with no duration).
  const supportSeed = await register();
  const mode = await req(`/api/admin/power/users/${supportSeed.user.id}/action`, { method: 'POST', token: admin.token,
    body: { action: 'mode', roles: ['customer', 'support'], activeRole: 'support', reason: 'تعيين دعم',
      expiresAt: new Date(Date.now() + 86400000).toISOString() } });
  assert.equal(mode.status, 200, JSON.stringify(mode.data));
  accounts.support = (await req('/api/auth/login', { method: 'POST',
    body: { identifier: supportSeed.phone, password: 'password123' } })).data;
  assert.equal(accounts.support.user.role, 'support');

  const devSeed = await register();
  server.db.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, active_role='developer' WHERE id=?")
    .run(JSON.stringify(['customer', 'developer']), devSeed.user.id);
  accounts.developer = (await req('/api/auth/login', { method: 'POST',
    body: { identifier: devSeed.phone, password: 'password123' } })).data;
  assert.equal(accounts.developer.user.role, 'developer');

  const order = (await req('/api/orders', { method: 'POST', token: accounts.customer.token,
    body: { type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب',
      pickupLat: 30.5, pickupLng: 31.5, pickupPinConfirmed: true,
      dropoffLat: 30.4, dropoffLng: 31.4, dropoffPinConfirmed: true,
      details: 'حاجة', quantity: '1', purchaseEstimate: 100, proposedFare: 60 } })).data.order;
  assert.ok(order.id);
  assert.equal((await req('/api/support/threads', { method: 'POST', token: accounts.customer.token,
    body: { subject: 'مشكلة', body: 'محتاج مساعدة في الطلب', orderId: order.id } })).status, 201);

  const homes = {};
  for (const role of ['customer', 'captain', 'support', 'admin', 'developer']) {
    const ui = launchApp({ base, token: accounts[role].token, width: 320 });
    await ui.waitFor(`${role} boot`, () => ui.requests.some((r) => r.path === '/api/me' && r.status === 200)
      && ui.document.querySelector('.bottom-nav'));
    await ui.settle(400);
    homes[role] = {
      nav: [...ui.document.querySelectorAll('.bottom-nav button')].map((b) => b.textContent.trim()),
      buttons: [...ui.document.querySelectorAll('main button')].map((b) => b.textContent.trim().replace(/\s+/g, ' ')),
      text: ui.text(),
    };
    assert.deepEqual(ui.audit(`${role}/home`), [], role);
  }
  assert.deepEqual(homes.customer.nav, ['الرئيسية', 'طلباتي', 'اطلب', 'حسابي']);
  assert.ok(homes.customer.buttons.some((b) => b.includes('وصلني')));
  assert.deepEqual(homes.captain.nav, ['الرئيسية', 'الطلبات', 'أرباحي', 'حسابي']);
  assert.match(homes.captain.text, /صافيك50 ج/);
  assert.doesNotMatch(homes.captain.text, /متصل|غير متصل|الأقرب/);
  assert.deepEqual(homes.support.nav, ['الرئيسية', 'الطلبات', 'خدمة عملاء', 'حسابي']);
  assert.equal(homes.support.buttons[0], 'شات خدمة العملاء', 'support inbox is the first action');
  assert.ok(homes.support.buttons.some((b) => b.includes('1محادثات مستنية رد')));
  assert.doesNotMatch(homes.support.text, /تحقق مستني|كل الطلبات/);
  assert.deepEqual(homes.admin.nav, ['الرئيسية', 'كل الطلبات', 'مدير', 'حسابي']);
  assert.doesNotMatch(homes.admin.text, /طلبك النشط/, "someone else's order is not the admin's own");
  assert.deepEqual(homes.developer.nav, ['الرئيسية', 'كل الطلبات', 'مطور', 'حسابي']);
  assert.equal(homes.developer.buttons[0], 'افتح مطور');

  // Server rejection, not hidden UI.
  const forbidden = [
    ['customer', 'GET', '/api/orders/open'],
    ['customer', 'GET', '/api/admin/coupons'],
    ['captain', 'POST', '/api/orders', { type: 'purchase' }],
    ['captain', 'GET', '/api/admin/power/overview'],
    ['support', 'GET', '/api/admin/coupons'],
    ['support', 'GET', '/api/admin/documents/doc_x'],
    ['admin', 'POST', '/api/orders', { type: 'purchase' }],
    ['developer', 'GET', '/api/orders/open'],
  ];
  for (const [role, method, pathname, body] of forbidden) {
    const r = await req(pathname, { method, token: accounts[role].token, body });
    assert.equal(r.status, 403, `${role} ${method} ${pathname}: ${JSON.stringify(r.data)}`);
  }
  // Support fee discount still demands the manager note server-side.
  const noNote = await req(`/api/admin/power/orders/${order.id}/action`, { method: 'POST',
    token: accounts.support.token,
    body: { action: 'refund_fee', percent: 50, reason: 'تعويض', idempotencyKey: 'role-journey-1' } });
  assert.equal(noNote.status, 422, JSON.stringify(noNote.data));
  // Incident switches are developer-only server-side.
  assert.equal((await req('/api/admin/power/incident-switches', { token: accounts.admin.token })).status, 403);
  assert.equal((await req('/api/admin/power/incident-switches', { token: accounts.developer.token })).status, 200);
});

test('role journeys: route registry records delete-account for all five roles', () => {
  const registry = fs.readFileSync(path.join(root, 'src/route-registry.js'), 'utf8');
  assert.match(registry, /row\('POST', '\/api\/me\/delete-account', ALL,/);
  const matrix = fs.readFileSync(path.join(root, 'docs/security-audit-2026-12-31/route-matrix.md'), 'utf8');
  assert.match(matrix, /\/api\/me\/delete-account` \| role:customer,captain,support,admin,developer/);
});
