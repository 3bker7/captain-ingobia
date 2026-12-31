'use strict';

/*
 * Home audit (2026-12-31): first click before data lands, honest
 * offline wording per role, clear services with no cart/menu/nearest
 * and no competing first-use prompts, and trust shown with its counts
 * and no technical wording. Real app.js in the mini-DOM harness
 * against the real local API, with a delaying proxy so the first
 * click provably happens before /api/me and orders return.
 * Not a browser/phone proof — that remains احمد's phone.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createApp } = require('../src/server');
const { launchApp } = require('./helpers/e2e-harness');

let server; let proxy; let base; let proxyBase;
let customer; let captain;
const delayed = new Set();

async function req(pathname, { method = 'GET', token, body } = {}) {
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, data: await response.json().catch(() => ({})) };
}

test.before(async () => {
  server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true, captainDocumentUploadsEnabled: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  proxy = http.createServer(async (incoming, outgoing) => {
    const url = new URL(incoming.url, base);
    const chunks = [];
    for await (const chunk of incoming) chunks.push(chunk);
    if (delayed.has(url.pathname)) await new Promise((resolve) => setTimeout(resolve, 900));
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

  const register = async (role, phone, extra = {}) => {
    const result = await req('/api/auth/register', {
      method: 'POST',
      body: { role, name: `${role} رئيسية`, phone, password: 'password123', gender: 'male', ...extra },
    });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    return result.data;
  };
  customer = await register('customer', '01077771001');
  captain = await register('captain', '01077771002', { vehicleType: 'taxi', vehiclePlate: 'أ ب ج 123' });
});

test.after(async () => {
  await new Promise((resolve) => proxy.close(resolve));
  await new Promise((resolve) => server.close(resolve));
});

test('first click before data lands starts the service and survives the data arriving', async () => {
  delayed.add('/api/me'); delayed.add('/api/config'); delayed.add('/api/orders/mine');
  try {
    const ui = launchApp({ base: proxyBase, token: customer.token, width: 320 });
    // Synchronous first paint: services are already clickable buttons,
    // in product order, before any boot request has returned.
    const services = [...ui.document.querySelectorAll('.hero-action b')].map((el) => el.textContent);
    assert.deepEqual(services, ['وصلني', 'اشتريلي', 'وصّل حاجة']);
    assert.equal(ui.requests.filter((row) => row.status === 200).length, 0, 'no data has landed yet');
    ui.document.querySelector('[data-action="start-ride"]').click();
    assert.match(ui.text(), /وصلني جديد/, 'first click opens the ride form at once');
    await ui.settle(2200);
    assert.match(ui.text(), /وصلني جديد/, 'late boot data does not bounce the user back home');
    assert.deepEqual(ui.audit('create after late data'), []);
  } finally {
    delayed.clear();
  }
});

test('guest offline home is honest, service-first, with no cart/menu/nearest', async () => {
  const ui = launchApp({ base, width: 320, online: false });
  await ui.settle(300);
  const text = ui.text();
  assert.match(text, /مفيش نت/);
  assert.match(text, /تجهّز طلبك هنا وتبعته لما النت يرجع/, 'guest is told the draft waits for the network');
  assert.doesNotMatch(text, /آخر طلبات وأرباح/, 'a guest has no orders or earnings to review');
  for (const service of ['وصلني', 'اشتريلي', 'وصّل حاجة']) assert.ok(text.includes(service), service);
  assert.doesNotMatch(text, /سلة|أضف للسلة|قائمة طعام|منيو|الأقرب|أقرب كابتن/);
  assert.deepEqual(ui.audit('guest offline home'), []);
  ui.document.querySelector('[data-action="start-purchase"]').click();
  await ui.settle(150);
  assert.match(ui.text(), /طلب جديد/, 'offline first click still opens the draft form');
  assert.match(ui.text(), /مفيش نت/, 'offline banner stays honest inside the form');
});

test('new customer home shows one first-use prompt at a time, services clear', async () => {
  const ui = launchApp({ base, token: customer.token, width: 320, onboardingSeen: false });
  await ui.waitFor('orders loaded', () => ui.requests.some((row) => row.path === '/api/orders/mine' && row.status === 200));
  await ui.settle(400);
  let text = ui.text();
  assert.match(text, /شرح سريع/, 'onboarding is the first-use prompt');
  assert.doesNotMatch(text, /معاك كود كوبون/, 'marketing card does not compete with onboarding');
  assert.doesNotMatch(text, /احفظ عنوانك الأول/, 'save-address prompt does not compete with onboarding');
  const services = [...ui.document.querySelectorAll('.hero-action b')].map((el) => el.textContent);
  assert.deepEqual(services, ['وصلني', 'اشتريلي', 'وصّل حاجة']);
  assert.deepEqual(ui.audit('new customer home'), []);

  ui.document.querySelector('[data-action="onboarding-skip"]').click();
  await ui.settle(200);
  text = ui.text();
  assert.doesNotMatch(text, /شرح سريع/);
  assert.match(text, /معاك كود كوبون/, 'marketing may appear only after onboarding ends');
  assert.match(text, /احفظ عنوانك الأول/, 'save-address prompt may appear only after onboarding ends');
});

test('unverified captain home never shows a forever-loading open-orders counter', async () => {
  const ui = launchApp({ base, token: captain.token, width: 320, onboardingSeen: false });
  await ui.waitFor('captain boot', () => ui.requests.some((row) => row.path === '/api/me' && row.status === 200));
  await ui.settle(500);
  const text = ui.text();
  assert.match(text, /طلبات متاحة بعد التحقق/, 'counter says why there is no number yet');
  assert.doesNotMatch(text, /…\s*طلبات متاحة محمّلة/, 'no eternal loading ellipsis');
  assert.deepEqual(ui.audit('unverified captain home'), []);
});

test('trust from home carries its counts and no technical wording', async () => {
  const ui = launchApp({ base, width: 320 });
  await ui.settle(300);
  await ui.click('[data-view="rankings"]', 'best captains');
  await ui.waitFor('rankings settled', () => /50 طلبًا|طلب خلص/.test(ui.text()));
  let text = ui.text();
  assert.match(text, /50 طلبًا فعّالًا موثقًا/, 'ranking threshold is a stated count');
  assert.doesNotMatch(text, /undefined|null|NaN/);

  ui.context.dispatchEvent({ type: 'popstate', state: { view: 'home' } });
  await ui.settle(150);
  await ui.click('[data-view="trust"]', 'trust and safety');
  await ui.settle(200);
  text = ui.text();
  assert.match(text, /الثقة والأمان/);
  assert.match(text, /3 طلبات حقيقية/, 'new-account trust threshold is a stated count');
  assert.match(text, /50 طلبًا/, 'ranking eligibility count is stated');
  assert.doesNotMatch(text, /undefined|null|NaN|\bAPI\b|GPS|endpoint/i);
  assert.deepEqual(ui.audit('trust page'), []);
});
