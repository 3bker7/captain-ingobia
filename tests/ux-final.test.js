'use strict';

/*
 * ChatGPT final-UX review (2026-12-31) verified against the local tree:
 * orders failure was already explicit; the remaining confirmed defects
 * were browser Back not restoring internal views, admin dashboard
 * failure swallowed to bare dashes, and the captain empty list with no
 * manual refresh or last-update time. Real app.js in the mini-DOM
 * harness against the real local API, with a togglable failure proxy.
 * Not a browser/phone proof — that remains احمد's phone.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createApp } = require('../src/server');
const { approveCaptainDocuments } = require('./helpers/captain-documents');
const { launchApp } = require('./helpers/e2e-harness');

let server; let proxy; let base; let proxyBase;
let admin; let customer; let captain;
const failing = new Set();

async function req(pathname, { method = 'GET', token, body } = {}) {
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, data: await response.json().catch(() => ({})) };
}

async function boot(token) {
  const ui = launchApp({ base: proxyBase, token, width: 320 });
  await ui.waitFor('signed-in boot', () => (
    ui.requests.some((row) => row.path === '/api/me' && row.status === 200)
    && ui.document.querySelector('.bottom-nav')
  ));
  await ui.settle(300);
  return ui;
}

test.before(async () => {
  server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true, captainDocumentUploadsEnabled: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  proxy = http.createServer(async (incoming, outgoing) => {
    const url = new URL(incoming.url, base);
    if (failing.has(url.pathname)) {
      outgoing.writeHead(500, { 'Content-Type': 'application/json' });
      outgoing.end(JSON.stringify({ error: 'injected failure', code: 'injected' }));
      return;
    }
    const chunks = [];
    for await (const chunk of incoming) chunks.push(chunk);
    const response = await fetch(url, {
      method: incoming.method,
      headers: { ...incoming.headers, host: undefined },
      body: chunks.length ? Buffer.concat(chunks) : undefined,
    });
    outgoing.writeHead(response.status, Object.fromEntries(response.headers.entries()));
    outgoing.end(Buffer.from(await response.arrayBuffer()));
  });
  await new Promise((resolve) => proxy.listen(0, '127.0.0.1', resolve));
  proxyBase = `http://127.0.0.1:${proxy.address().port}`;

  admin = (await req('/api/auth/login', {
    method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' },
  })).data;
  assert.ok(admin.token);
  const register = async (role, phone, extra = {}) => {
    const result = await req('/api/auth/register', {
      method: 'POST',
      body: { role, name: `${role} ux`, phone, password: 'password123', gender: 'male', ...extra },
    });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    return result.data;
  };
  customer = await register('customer', '01088881001');
  captain = await register('captain', '01088881002', { vehicleType: 'سيارة' });
  const verification = await req('/api/me/verification', {
    method: 'POST', token: captain.token,
    body: { phone: '01088881002', gender: 'male', vehicleType: 'taxi', vehiclePlate: 'أ ب ج 654', documentReference: 'UX-CAPTAIN-1' },
  });
  assert.equal(verification.status, 200, JSON.stringify(verification.data));
  await approveCaptainDocuments(req, captain.token, admin.token);
  const verified = await req(`/api/admin/users/${captain.user.id}/verify`, { method: 'POST', token: admin.token, body: {} });
  assert.equal(verified.status, 200, JSON.stringify(verified.data));
});

test.after(async () => {
  await new Promise((resolve) => proxy.close(resolve));
  await new Promise((resolve) => server.close(resolve));
});

test('browser back restores the previous internal view, not home', async () => {
  const ui = await boot(customer.token);
  await ui.clickView('orders');
  await ui.settle(200);
  assert.equal(ui.context.history.state?.view, 'orders', 'internal view pushed as history entry');
  assert.match(ui.document.querySelector('#main-content h1').textContent, /طلباتي/);
  await ui.clickView('profile');
  await ui.settle(200);
  assert.equal(ui.context.history.state?.view, 'profile');
  ui.context.dispatchEvent({ type: 'popstate', state: { view: 'orders' } });
  await ui.settle(200);
  assert.match(ui.document.querySelector('#main-content h1').textContent, /طلباتي/, 'back restores orders');
  ui.context.dispatchEvent({ type: 'popstate', state: { view: 'home' } });
  await ui.settle(200);
  assert.doesNotMatch(ui.document.querySelector('#main-content h1').textContent, /طلباتي/);
  // Bogus state falls back to the public route, never a dead screen.
  ui.context.location.pathname = '/privacy';
  ui.context.dispatchEvent({ type: 'popstate', state: { view: 'not-a-view' } });
  await ui.settle(200);
  assert.match(ui.document.querySelector('#main-content h1').textContent, /سياسة الخصوصية/);
});

test('orders failure is an explicit retryable error, never a permanent skeleton', async () => {
  failing.add('/api/orders/mine');
  try {
    const ui = await boot(customer.token);
    await ui.waitFor('orders error after transient retry', () => ui.text().includes('طلباتك ما اتحدّثتش'));
    assert.match(ui.text(), /طلباتك ما اتحدّثتش/);
    assert.doesNotMatch(ui.text(), /بنحمّل طلباتك/);
    const retry = ui.document.querySelector('[data-action="orders-refresh"]');
    assert.ok(retry, 'retry button present');
    failing.delete('/api/orders/mine');
    retry.click();
    await ui.waitFor('orders recovered', () => !ui.text().includes('طلباتك ما اتحدّثتش'));
  } finally { failing.delete('/api/orders/mine'); }
});

test('admin dashboard failure shows error, retry and last successful update', async () => {
  failing.add('/api/admin/dashboard');
  try {
    const ui = await boot(admin.token);
    await ui.waitFor('admin error after transient retry', () => ui.text().includes('أرقام الإدارة ما اتحدّثتش'));
    assert.match(ui.text(), /أرقام الإدارة ما اتحدّثتش/);
    assert.match(ui.text(), /مش قادرين نجيب أرقام الإدارة دلوقتي/);
    const retry = ui.document.querySelector('[data-action="orders-refresh"]');
    assert.ok(retry, 'admin retry present');
    failing.delete('/api/admin/dashboard');
    retry.click();
    await ui.waitFor('admin recovered', () => (
      !ui.text().includes('أرقام الإدارة ما اتحدّثتش') && ui.text().includes('آخر تحديث للأرقام')
    ));
  } finally { failing.delete('/api/admin/dashboard'); }
});

test('captain empty list carries last-update time and a manual refresh', async () => {
  const ui = await boot(captain.token);
  assert.match(ui.text(), /مفيش طلبات دلوقتي/);
  assert.match(ui.text(), /آخر تحديث للقائمة:/);
  const refresh = [...ui.document.querySelectorAll('[data-action="orders-refresh"]')]
    .find((el) => el.textContent.includes('حدّث القائمة'));
  assert.ok(refresh, 'manual refresh in empty state');
  refresh.click();
  await ui.waitFor('refresh settled', () => ui.text().includes('مفيش طلبات دلوقتي')
    && ![...ui.document.querySelectorAll('[data-action="orders-refresh"]')].some((el) => el.disabled));
  assert.doesNotMatch(ui.text(), /الطلبات المتاحة ما اتحدّثتش/);
});
