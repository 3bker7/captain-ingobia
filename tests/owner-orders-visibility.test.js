'use strict';

/*
 * Owner defect 2026-12-31 22:12: «الطلبات لا تظهر حتى للمطور».
 * Regression journey, exactly as the owner walks it: a customer order
 * exists, the multi-role account switches customer -> developer from
 * the profile role switcher, then opens «كل الطلبات» — the other
 * customer's order must be visible. Admin sees all too; support
 * (orders.view_limited only, no orders.view) must NOT list it.
 * Real app.js (mini-DOM harness) against the real local API.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/server');
const { launchApp } = require('./helpers/e2e-harness');

test('developer/admin see every order after role switch; support does not list others', async (t) => {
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
  let seq = 72000000;
  const register = async (role = 'customer') => {
    const phone = `010${seq++}`;
    const r = await req('/api/auth/register', { method: 'POST',
      body: { role, name: `ظهور ${role}`, phone, password: 'password123', gender: 'male' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return { ...r.data, phone };
  };

  const customer = await register();
  const order = (await req('/api/orders', { method: 'POST', token: customer.token,
    body: { type: 'purchase', placeName: 'محل الظهور', pickupAddress: 'أ', dropoffAddress: 'ب',
      pickupLat: 30.5, pickupLng: 31.5, pickupPinConfirmed: true,
      dropoffLat: 30.4, dropoffLng: 31.4, dropoffPinConfirmed: true,
      details: 'طلب اختبار الظهور للمطور', quantity: '1', purchaseEstimate: 100, proposedFare: 60 } })).data.order;
  assert.ok(order.id);

  // Multi-role owner-like account: starts as customer, granted developer.
  const owner = await register();
  server.db.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, active_role='customer' WHERE id=?")
    .run(JSON.stringify(['customer', 'developer']), owner.user.id);
  const ownerLogin = (await req('/api/auth/login', { method: 'POST',
    body: { identifier: owner.phone, password: 'password123' } })).data;
  assert.equal(ownerLogin.user.role, 'customer');

  const ui = launchApp({ base, token: ownerLogin.token, width: 320 });
  await ui.waitFor('customer boot', () => ui.requests.some((r) => r.path === '/api/me' && r.status === 200)
    && ui.document.querySelector('.bottom-nav'));
  await ui.clickView('profile');
  await ui.click('[data-action="switch-role"][data-role="developer"]', 'switch to developer');
  await ui.waitFor('developer landing', () => ui.text().includes('افتح مطور')
    || ui.document.querySelector('[data-view="admin"]'));
  await ui.clickView('orders');
  await ui.waitFor('all orders list shows the customer order',
    () => ui.text().includes('طلب اختبار الظهور للمطور'));
  assert.match(ui.text(), /كل الطلبات/);
  assert.deepEqual(ui.audit('developer/orders'), []);

  // API scope per role, same order: admin all, support own-as-party only.
  const admin = (await req('/api/auth/login', { method: 'POST',
    body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } })).data;
  const adminMine = await req('/api/orders/mine?limit=30', { token: admin.token });
  assert.ok(adminMine.data.orders.some((o) => o.id === order.id), 'admin orders.view sees all');

  const supportSeed = await register();
  const mode = await req(`/api/admin/power/users/${supportSeed.user.id}/action`, { method: 'POST', token: admin.token,
    body: { action: 'mode', roles: ['customer', 'support'], activeRole: 'support', reason: 'تعيين دعم',
      expiresAt: new Date(Date.now() + 86400000).toISOString() } });
  assert.equal(mode.status, 200, JSON.stringify(mode.data));
  const support = (await req('/api/auth/login', { method: 'POST',
    body: { identifier: supportSeed.phone, password: 'password123' } })).data;
  const supportMine = await req('/api/orders/mine?limit=30', { token: support.token });
  assert.ok(!supportMine.data.orders.some((o) => o.id === order.id),
    'support without orders.view must not list other people orders');
});
