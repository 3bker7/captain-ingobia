'use strict';

/*
 * Local E2E + performance foundation (2026-12-31 software-testing order).
 *
 * The real public/app.js runs in node:vm on a small DOM (tests/helpers/
 * mini-dom.js) and talks over real HTTP to the real local Node API.
 * Five roles complete real journeys by clicking rendered buttons and
 * submitting rendered forms; every visited screen is audited for dead
 * ends, unnamed interactive elements and duplicate ids.
 *
 * This is NOT a browser and NOT a phone: no layout/paint, so 320px is
 * guarded here by CSS/viewport contracts plus a 320px-wide VM viewport,
 * and dark/RTL by theme/dir contracts plus a real theme toggle. Device
 * proof remains احمد's phone. Budgets below are local regression
 * budgets, never phone or production claims.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { gzipSync } = require('node:zlib');
const { createApp } = require('../src/server');
const { approveCaptainDocuments } = require('./helpers/captain-documents');
const { launchApp } = require('./helpers/e2e-harness');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

let server; let base;
let admin; let customer; let captain; let support; let developer;
const auditProblems = [];
const bootStats = {};

async function req(pathname, { method = 'GET', token, body } = {}) {
  const started = performance.now();
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  return { status: response.status, data, ms: performance.now() - started };
}

async function register(role, phone, extra = {}) {
  const result = await req('/api/auth/register', {
    method: 'POST',
    body: {
      role, name: `${role} رحلة`, phone, password: 'password123',
      gender: 'male', ...extra,
    },
  });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result.data;
}

function audit(ui, label) {
  auditProblems.push(...ui.audit(label));
}

async function bootRole(role, token, options = {}) {
  const ui = launchApp({ base, token, width: 320, ...options });
  // Bottom nav also renders for guests; signed-in boot is only proven
  // once /api/me answered 200 and the shell re-rendered as the user.
  await ui.waitFor(`${role} signed-in boot`, () => (
    ui.requests.some((row) => row.path === '/api/me' && row.status === 200)
    && ui.document.querySelector('.bottom-nav')
    && !ui.text().includes('تسجيل الدخول')
  ));
  await ui.settle(250);
  bootStats[role] = {
    firstRenderMs: Math.round(ui.firstRenderMs),
    requests: ui.requests.length,
    requestPaths: ui.requests.map((row) => `${row.method} ${row.path}`),
    domNodes: ui.document.querySelectorAll('*').length,
    htmlBytes: Buffer.byteLength(ui.document.body.innerHTML),
  };
  audit(ui, `${role}/home`);
  return ui;
}

test.before(async () => {
  server = createApp({
    dbPath: ':memory:', allowDevAdminBootstrap: true,
    captainDocumentUploadsEnabled: true, env: { CAPTAIN_DAILY_FREE_FEE_ORDERS: '0' },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;

  admin = (await req('/api/auth/login', {
    method: 'POST',
    body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' },
  })).data;
  assert.ok(admin.token, 'admin bootstrap login');

  customer = await register('customer', '01088880001');
  captain = await register('captain', '01088880002', { vehicleType: 'سيارة' });
  const verification = await req('/api/me/verification', {
    method: 'POST', token: captain.token,
    body: {
      phone: '01088880002', gender: 'male', vehicleType: 'taxi',
      vehiclePlate: 'أ ب ج 321', documentReference: 'E2E-CAPTAIN-1',
    },
  });
  assert.equal(verification.status, 200, JSON.stringify(verification.data));
  await approveCaptainDocuments(req, captain.token, admin.token);
  const verified = await req(`/api/admin/users/${captain.user.id}/verify`, {
    method: 'POST', token: admin.token, body: {},
  });
  assert.equal(verified.status, 200, JSON.stringify(verified.data));

  const supportAccount = await register('customer', '01088880003');
  const grantSupport = await req(`/api/admin/power/users/${supportAccount.user.id}/action`, {
    method: 'POST', token: admin.token,
    body: {
      action: 'mode', roles: ['customer', 'support'], activeRole: 'support',
      reason: 'تعيين دعم لرحلة E2E',
      expiresAt: new Date(Date.now() + 30 * 86400000).toISOString(),
    },
  });
  assert.equal(grantSupport.status, 200, JSON.stringify(grantSupport.data));
  support = (await req('/api/auth/login', {
    method: 'POST', body: { identifier: '01088880003', password: 'password123' },
  })).data;
  assert.equal(support.user.role, 'support');

  const developerAccount = await register('customer', '01088880004');
  server.db.prepare(
    "UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role='developer' WHERE id=?",
  ).run(JSON.stringify(['customer', 'developer']), developerAccount.user.id);
  developer = (await req('/api/auth/login', {
    method: 'POST', body: { identifier: '01088880004', password: 'password123' },
  })).data;
  assert.equal(developer.user.role, 'developer');
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

test('E2E five roles: customer order -> captain completion -> support -> admin fees -> developer capabilities', async () => {
  /* ---- customer creates a purchase order through the rendered UI ---- */
  const customerUi = await bootRole('customer', customer.token);
  assert.match(customerUi.text(), /وصلني/);
  assert.match(customerUi.text(), /اشتريلي/);
  await customerUi.click('[data-action="start-purchase"]', 'start purchase');
  audit(customerUi, 'customer/create-step1');
  customerUi.setValue('#order-details', 'علبة لبن وخبز بلدي');
  await customerUi.click('[data-action="create-next"]', 'create next 1');
  audit(customerUi, 'customer/create-step2');
  customerUi.setValue('#place-name', 'سوبر ماركت النور');
  customerUi.setValue('#pickup-address', 'شارع الجمهورية، الزقازيق');
  customerUi.setValue('#dropoff-address', 'شارع المحطة، الزقازيق');
  await customerUi.click('[data-action="create-next"]', 'create next 2');
  audit(customerUi, 'customer/create-step3');
  customerUi.setValue('#purchase-estimate', '200');
  customerUi.setValue('#proposed-fare', '50');
  const submit = customerUi.document.querySelector('#order-form button[type="submit"]');
  assert.ok(submit, 'order submit button exists');
  assert.match(submit.textContent, /ابعت للكباتن/);
  submit.click();
  await customerUi.waitFor('customer order published', () => (
    /مستني عروض|وصلت عروض|القرار عندك/.test(customerUi.text())
    && customerUi.text().includes('علبة لبن')
  ));
  audit(customerUi, 'customer/orders-waiting');
  const mine = await req('/api/orders/mine', { token: customer.token });
  assert.equal(mine.data.orders.length, 1);
  const orderId = mine.data.orders[0].id;
  assert.equal(mine.data.orders[0].status, 'published');
  assert.equal(mine.data.orders[0].proposedFare, 50);

  /* ---- captain accepts directly through the rendered UI ---- */
  const captainUi = await bootRole('captain', captain.token);
  await captainUi.clickView('orders');
  await captainUi.waitFor('captain sees open order', () => (
    captainUi.document.querySelector(`[data-action="direct-accept"][data-order="${orderId}"]`)
  ));
  audit(captainUi, 'captain/open-orders');
  assert.match(captainUi.text(), /رسوم المنصة 10/);
  assert.match(captainUi.text(), /صافيك 40/);
  await captainUi.click(`[data-action="direct-accept"][data-order="${orderId}"]`, 'direct accept');
  await captainUi.waitFor('captain offer sent', () => (
    captainUi.requests.some((row) => row.path === `/api/orders/${orderId}/offers` && row.status === 201)
  ));

  /* ---- customer chooses the captain ---- */
  await customerUi.click('[data-action="orders-refresh"]', 'customer refresh offers')
    .catch(() => customerUi.clickView('orders'));
  await customerUi.waitFor('customer sees offer', () => (
    customerUi.document.querySelector('[data-action="accept-offer"]')
  ));
  audit(customerUi, 'customer/offers');
  await customerUi.click('[data-action="accept-offer"]', 'accept offer');
  await customerUi.waitFor('captain selected', () => (
    customerUi.requests.some((row) => row.path.endsWith('/accept-offer') && row.status === 200)
  ));

  /* ---- captain executes: stages, purchase form, delivery ---- */
  await captainUi.clickView('orders');
  await captainUi.click('[data-action="orders-refresh"]', 'captain refresh assigned')
    .catch(() => {});
  const transition = async (status) => {
    await captainUi.waitFor(`transition to ${status}`, () => (
      captainUi.document.querySelector(`[data-action="transition"][data-status="${status}"]`)
    ));
    audit(captainUi, `captain/before-${status}`);
    await captainUi.click(`[data-action="transition"][data-status="${status}"]`, `transition ${status}`);
    await captainUi.waitFor(`transition ${status} accepted`, () => (
      captainUi.requests.some((row) => row.path.endsWith('/transition') && row.status === 200)
    ));
    await captainUi.settle(200);
  };
  await transition('en_route_pickup');
  await transition('arrived_pickup');
  await captainUi.waitFor('purchase form', () => captainUi.document.querySelector('.purchase-form'));
  audit(captainUi, 'captain/purchase-form');
  captainUi.setValue('.purchase-form [name="actualPurchaseAmount"]', '180');
  captainUi.document.querySelector('.purchase-form button[type="submit"], .purchase-form button:not([type])').click();
  await captainUi.waitFor('purchase recorded', () => (
    captainUi.requests.some((row) => row.path.endsWith('/purchase') && row.status === 200)
  ));
  await captainUi.settle(250);
  await transition('en_route_customer');
  await transition('delivered');

  /* ---- customer shows the delivery code, captain verifies it ---- */
  await customerUi.clickView('orders');
  await customerUi.click('[data-action="orders-refresh"]', 'customer refresh delivered')
    .catch(() => {});
  await customerUi.waitFor('delivery code button', () => (
    customerUi.document.querySelector('[data-action="delivery-code"]')
  ));
  audit(customerUi, 'customer/delivered');
  await customerUi.click('[data-action="delivery-code"]', 'show delivery code');
  const code = await customerUi.waitFor('delivery code value', () => {
    const value = customerUi.document.querySelector('.delivery-code-value')?.textContent.trim();
    return /^\d{4}$/.test(value || '') ? value : null;
  });

  await captainUi.clickView('orders');
  await captainUi.click('[data-action="orders-refresh"]', 'captain refresh delivered')
    .catch(() => {});
  await captainUi.waitFor('delivery code form', () => (
    captainUi.document.querySelector('.delivery-code-form')
  ));
  audit(captainUi, 'captain/delivery-code');
  captainUi.setValue('.delivery-code-form [name="code"]', code);
  captainUi.document.querySelector('.delivery-code-form button').click();
  await captainUi.waitFor('order completed for captain', () => (
    /خلص|مكتمل|صافي أرباحك 40/.test(captainUi.text())
  ));
  const completed = await req(`/api/orders/${orderId}`, { token: customer.token });
  assert.equal(completed.data.order.status, 'completed');
  assert.equal(completed.data.order.platformFee, null, 'customer never receives the captain fee');
  const captainCompleted = await req(`/api/orders/${orderId}`, { token: captain.token });
  assert.equal(captainCompleted.data.order.platformFee, 10);
  assert.equal(completed.data.order.finalFare, 50);

  await captainUi.clickView('points');
  await captainUi.waitFor('captain earnings net 40', () => /40/.test(captainUi.text()));
  audit(captainUi, 'captain/earnings');

  /* ---- customer opens support from one box; support claims + replies ---- */
  await customerUi.clickView('profile');
  await customerUi.waitFor('profile support link', () => (
    customerUi.document.querySelector('[data-view="support"]')
  ));
  audit(customerUi, 'customer/profile');
  await customerUi.click('[data-view="support"]', 'customer support');
  await customerUi.waitFor('support one box', () => (
    customerUi.document.querySelector('#support-new-body')
  ));
  audit(customerUi, 'customer/support');
  assert.equal(customerUi.document.querySelector('#support-search'), null,
    'customer support has no staff search/filter');
  customerUi.setValue('#support-new-body', 'الكابتن وصل بس عايز أتأكد من الرسوم');
  customerUi.document.querySelector('#support-new-form .support-send-row button').click();
  await customerUi.waitFor('support thread opened', () => (
    customerUi.document.querySelector('#support-message-form')
    || /محادثاتك السابقة/.test(customerUi.text())
  ));
  audit(customerUi, 'customer/support-thread');
  const threads = await req('/api/support/threads', { token: customer.token });
  assert.ok(threads.data.threads.length >= 1, 'support thread exists on server');

  const supportUi = await bootRole('support', support.token);
  await supportUi.clickView('admin');
  await supportUi.waitFor('support inbox', () => (
    supportUi.document.querySelector('[data-action="open-support-thread"]')
  ));
  audit(supportUi, 'support/inbox');
  await supportUi.click('[data-action="open-support-thread"]', 'open thread');
  await supportUi.waitFor('support thread tools', () => (
    supportUi.document.querySelector('#support-message-form')
  ));
  audit(supportUi, 'support/thread');
  const claim = supportUi.document.querySelector('[data-action="support-claim"]');
  if (claim && !claim.disabled) {
    claim.click();
    await supportUi.settle(300);
  }
  supportUi.setValue('#support-message-body', 'أهلًا بيك، رسوم المنصة على الكابتن بس وطلبك خلص.');
  supportUi.document.querySelector('#support-message-form button.btn.wide').click();
  await supportUi.waitFor('support reply sent', () => (
    supportUi.requests.some((row) => /\/support\/threads\/.+\/messages/.test(row.path) && row.status === 201)
  ));
  audit(supportUi, 'support/replied');

  /* ---- admin finds captain fees by plain Arabic search ---- */
  const adminUi = await bootRole('admin', admin.token);
  await adminUi.clickView('admin');
  await adminUi.waitFor('admin action search', () => (
    adminUi.document.querySelector('#admin-action-search')
  ));
  audit(adminUi, 'admin/home');
  adminUi.setValue('#admin-action-search', 'رسوم');
  await adminUi.waitFor('fee action result', () => (
    [...adminUi.document.querySelectorAll('[data-action="admin-action-open"]')]
      .some((button) => /رسوم|إعفاء/.test(button.textContent))
  ));
  audit(adminUi, 'admin/search-fees');
  const feeAction = [...adminUi.document.querySelectorAll('[data-action="admin-action-open"]')]
    .find((button) => /رسوم|إعفاء/.test(button.textContent));
  feeAction.click();
  await adminUi.settle(400);
  audit(adminUi, 'admin/fees');
  assert.match(adminUi.text(), /رسوم|إعفاء/);

  /* ---- developer reaches capabilities; support must not ---- */
  const developerUi = await bootRole('developer', developer.token);
  await developerUi.clickView('admin');
  await developerUi.waitFor('developer sections', () => (
    developerUi.document.querySelector('[data-action="power-section"][data-section="capabilities"]')
  ));
  audit(developerUi, 'developer/admin');
  await developerUi.click('[data-action="power-section"][data-section="capabilities"]', 'capabilities');
  await developerUi.settle(400);
  audit(developerUi, 'developer/capabilities');
  assert.match(developerUi.text(), /صلاحيات|اختر مين/);
  assert.equal(
    supportUi.document.querySelector('[data-action="power-section"][data-section="capabilities"]'),
    null,
    'support never sees the capabilities section',
  );

  /* ---- crawl remaining role screens for dead ends / unnamed controls ---- */
  const crawls = [
    [customerUi, 'customer', ['home', 'orders', 'create', 'profile', 'notifications', 'rankings', 'trust']],
    [captainUi, 'captain', ['home', 'orders', 'points', 'profile']],
    [supportUi, 'support', ['home', 'orders', 'admin', 'profile']],
    [adminUi, 'admin', ['home', 'orders', 'admin', 'profile']],
    [developerUi, 'developer', ['home', 'orders', 'admin', 'profile']],
  ];
  for (const [ui, role, views] of crawls) {
    for (const view of views) {
      const button = ui.document.querySelector(`.bottom-nav [data-view="${view}"]`)
        || ui.document.querySelector(`[data-view="${view}"]`);
      if (!button) continue;
      button.click();
      await ui.settle(250);
      audit(ui, `${role}/${view}`);
    }
  }
  // Every admin/developer section tab, one by one.
  for (const [ui, role] of [[adminUi, 'admin'], [developerUi, 'developer']]) {
    await ui.clickView('admin');
    await ui.settle(250);
    const sections = [...ui.document.querySelectorAll('[data-action="power-section"]')]
      .map((button) => button.dataset.section);
    assert.ok(sections.length >= 5, `${role} sees power sections`);
    for (const section of sections) {
      const tab = ui.document.querySelector(
        `[data-action="power-section"][data-section="${section}"]`,
      );
      if (!tab) continue;
      tab.click();
      await ui.settle(300);
      audit(ui, `${role}/section-${section}`);
    }
  }

  assert.deepEqual(auditProblems, [],
    `dead-end/unnamed/duplicate-id problems:\n${auditProblems.join('\n')}`);
});

test('E2E dark + RTL + 320px contracts and a real theme toggle', async () => {
  const index = read('public/index.html');
  const css = read('public/styles.css');
  assert.match(index, /<html lang="ar" dir="rtl">/);
  assert.match(index, /name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"/);
  assert.match(index, /ingobia_theme/);
  assert.ok(index.indexOf('ingobia_theme') < index.indexOf('/assets/styles.'),
    'theme is decided before CSS paints (no white flash)');
  assert.match(css, /html,body\{max-width:100%;overflow-x:clip\}/);
  assert.match(css, /@media\(max-width:340px\)/);
  assert.match(css, /@media\(max-width:430px\)/);
  assert.match(css, /:root\[data-theme="dark"\]\{color-scheme:only dark/);
  assert.match(css, /env\(safe-area-inset-bottom/);
  // No fixed pixel width above a 320px phone outside scrollable tables.
  const wideFixed = [...css.matchAll(/(^|[;{])\s*(?:min-)?width:(\d+)px/g)]
    .map((match) => Number(match[2]))
    .filter((width) => width > 320);
  // The single exception is the data table, which only ever renders
  // inside .table-scroll (overflow-x:auto) or as labelled cards.
  assert.deepEqual(wideFixed, [620], `fixed widths above 320px: ${wideFixed}`);
  assert.match(css, /\.table-scroll\{overflow-x:auto/);
  assert.match(css, /table\{width:100%;border-collapse:collapse;min-width:620px\}/);

  const darkUi = launchApp({ base, token: customer.token, width: 320, dark: true, theme: 'dark' });
  await darkUi.waitFor('dark home', () => (
    darkUi.requests.some((row) => row.path === '/api/me' && row.status === 200)
    && darkUi.document.querySelector('.bottom-nav')
  ));
  await darkUi.settle(250);
  assert.equal(darkUi.document.documentElement.dataset.theme, 'dark');
  assert.deepEqual(darkUi.audit('customer/dark-home'), []);
  await darkUi.click('[data-action="toggle-theme"]', 'theme toggle');
  await darkUi.settle(100);
  assert.equal(darkUi.document.documentElement.dataset.theme, 'light',
    'theme toggle flips even from forced dark');
  assert.equal(darkUi.storage.get('ingobia_theme'), 'light');
});

test('performance budgets: critical shell, boot requests/render, local API p95', async () => {
  // Critical shell = exactly what the service worker precaches on install.
  const sw = read('public/sw.js');
  const coreMatch = sw.match(/const CORE_SHELL = \[([^\]]+)\]/);
  assert.ok(coreMatch, 'CORE_SHELL declared');
  const coreFiles = [...coreMatch[1].matchAll(/'([^']+)'/g)].map((match) => match[1]);
  let criticalGzip = 0;
  const perFile = {};
  for (const served of coreFiles) {
    const file = served === '/index.html' ? 'public/index.html' : `public${served}`;
    const bytes = fs.readFileSync(path.join(root, file));
    perFile[served] = gzipSync(bytes, { level: 9 }).length;
    criticalGzip += perFile[served];
  }
  assert.ok(criticalGzip < 140 * 1024,
    `critical shell gzip ${criticalGzip} exceeds 140KiB budget ${JSON.stringify(perFile)}`);
  const appCore = Object.entries(perFile).find(([name]) => name.includes('/assets/app.'));
  const styles = Object.entries(perFile).find(([name]) => name.includes('/assets/styles.'));
  assert.ok(appCore && appCore[1] <= 122880, `app core gzip ${appCore?.[1]} over 120KiB`);
  assert.ok(styles && styles[1] <= 24576, `styles gzip ${styles?.[1]} over 24KiB`);

  // Boot discipline per role, measured in the journey test above.
  for (const role of ['customer', 'captain', 'support', 'admin', 'developer']) {
    const stats = bootStats[role];
    assert.ok(stats, `${role} boot measured`);
    assert.ok(stats.requests <= 10,
      `${role} boot made ${stats.requests} requests: ${stats.requestPaths.join(', ')}`);
    assert.ok(stats.firstRenderMs < 1500,
      `${role} VM first render ${stats.firstRenderMs}ms (local parse/render budget, not a phone)`);
    assert.ok(stats.domNodes < 1500, `${role} home DOM ${stats.domNodes} nodes`);
  }

  // Local API latency on seeded data. p95 budget is a regression gate on
  // this machine class, not a production or phone promise.
  const percentile = (values, p) => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
  };
  const endpoints = [
    ['config', '/api/config', null],
    ['readiness', '/api/readiness', null],
    ['me-customer', '/api/me', customer.token],
    ['orders-mine', '/api/orders/mine', customer.token],
    ['orders-open', '/api/orders/open', captain.token],
    ['support-threads', '/api/support/threads', support.token],
    ['admin-overview', '/api/admin/power/overview?section=overview&usersLimit=50', admin.token],
  ];
  const report = {};
  for (const [name, pathname, token] of endpoints) {
    const samples = [];
    for (let i = 0; i < 25; i += 1) {
      const result = await req(pathname, { token });
      assert.equal(result.status, 200, `${name} ${JSON.stringify(result.data).slice(0, 200)}`);
      samples.push(result.ms);
    }
    report[name] = {
      p50: Math.round(percentile(samples, 50)),
      p95: Math.round(percentile(samples, 95)),
      max: Math.round(Math.max(...samples)),
    };
    assert.ok(report[name].p95 < 400,
      `${name} local p95 ${report[name].p95}ms over 400ms budget ${JSON.stringify(report[name])}`);
  }
  // Surface the measured numbers in test output for the audit doc.
  console.log(JSON.stringify({ criticalGzip, perFile, bootStats, apiMs: report }, null, 2));
});
