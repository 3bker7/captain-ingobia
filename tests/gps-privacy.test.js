'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

async function nodeSetup(t) {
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
  const admin = (await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } })).data;
  let seq = 0;
  const register = async (role = 'customer') => {
    seq += 1;
    const phone = `010999900${String(seq).padStart(2, '0')}`;
    const r = await req('/api/auth/register', { method: 'POST', body: { role, name: 'مستخدم', phone, password: 'password123', gender: 'male' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return { ...r.data, phone };
  };
  return { server, req, admin, register };
}

test('Node GPS privacy: exact address/coords/accuracy only owner, orders.view, selected active captain', async (t) => {
  const { server, req, admin, register } = await nodeSetup(t);
  const customer = await register();
  const captain = await register('captain');
  server.db.prepare("UPDATE users SET verification_status='verified', vehicle_type='taxi', vehicle_plate='ABC' WHERE id=?").run(captain.user.id);
  const created = await req('/api/orders', { method: 'POST', token: customer.token, body: {
    type: 'purchase', placeName: 'صيدلية سرية', pickupAddress: '12 شارع سري، حي الزهور، الزقازيق، الشرقية، مصر',
    dropoffAddress: '5 شارع البيت، حي النور، الزقازيق، الشرقية، مصر',
    pickupLat: 30.58771, pickupLng: 31.50201, pickupPinConfirmed: true, pickupAccuracy: 18.26,
    dropoffLat: 30.04441, dropoffLng: 31.23571, dropoffPinConfirmed: true, dropoffAccuracy: 42,
    details: 'دواء', purchaseEstimate: 100, proposedFare: 50,
  } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const order = created.data.order;
  assert.equal(order.locationExact, true);
  assert.equal(order.pickupAccuracy, 18.3);
  assert.equal(order.dropoffAccuracy, 42);
  assert.match(order.pickupAddress, /شارع سري/);
  const row = server.db.prepare('SELECT pickup_accuracy,dropoff_accuracy FROM orders WHERE id=?').get(order.id);
  assert.deepEqual({ ...row }, { pickup_accuracy: 18.3, dropoff_accuracy: 42 });

  const open = await req('/api/orders/open', { token: captain.token });
  assert.equal(open.status, 200, JSON.stringify(open.data));
  const openOrder = open.data.orders.find((o) => o.id === order.id);
  assert.ok(openOrder);
  assert.equal(openOrder.locationExact, false);
  assert.equal(openOrder.coordinatesExact, false);
  assert.equal(openOrder.pickupLat, 30.6);
  assert.equal(openOrder.pickupAccuracy, null);
  assert.equal(openOrder.dropoffAccuracy, null);
  for (const leak of ['شارع سري', 'شارع البيت', 'صيدلية سرية', '5 شارع']) {
    assert.ok(!JSON.stringify(openOrder).includes(leak), `open order leak ${leak}`);
  }
  assert.match(openOrder.pickupArea, /الزقازيق/);
  assert.match(openOrder.dropoffArea, /الشرقية/);

  // Admin has orders.view by default; support (orders.view_limited) does not.
  const adminView = await req(`/api/orders/${order.id}`, { token: admin.token });
  assert.equal(adminView.data.order.locationExact, true);
  assert.match(adminView.data.order.dropoffAddress, /شارع البيت/);
  const staff = await register();
  await req(`/api/admin/power/users/${staff.user.id}/action`, { method: 'POST', token: admin.token,
    body: { action: 'mode', roles: ['customer', 'support'], activeRole: 'support', reason: 'تعيين دعم', expiresAt: new Date(Date.now() + 30 * 86400000).toISOString() } });
  const support = (await req('/api/auth/login', { method: 'POST', body: { identifier: staff.phone, password: 'password123' } })).data;
  assert.equal((await req(`/api/orders/${order.id}`, { token: support.token })).status, 403);
  // Support + accounting.view reaches only the ledger: the dashboard no
  // longer carries this order at all (orders need orders.view/_limited
  // complaint scope), so no location leaks through accounting.
  const now = new Date().toISOString();
  const grant = server.db.prepare(`INSERT INTO capability_grants(id,subject_type,subject_id,capability,granted_by,reason,expires_at,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?)`);
  grant.run('cap_acc', 'user', support.user.id, 'accounting.view', admin.user.id, 'اختبار', new Date(Date.now() + 86400000).toISOString(), now, now);
  const dash = await req('/api/admin/dashboard', { token: support.token });
  const dashOrder = (dash.data.orders || []).find((o) => o.id === order.id);
  assert.equal(dashOrder, undefined);
  assert.ok(!JSON.stringify(dash.data).includes('شارع سري'));
  grant.run('cap_ov', 'user', support.user.id, 'orders.view', admin.user.id, 'اختبار', new Date(Date.now() + 86400000).toISOString(), now, now);
  const grantedView = await req(`/api/orders/${order.id}`, { token: support.token });
  assert.equal(grantedView.data.order.locationExact, true);
  assert.equal(grantedView.data.order.pickupAccuracy, 18.3);

  // Selected captain: exact only while active.
  server.db.prepare("UPDATE orders SET captain_id=?, status='captain_selected' WHERE id=?").run(captain.user.id, order.id);
  const selected = await req('/api/orders/mine', { token: captain.token });
  assert.equal(selected.data.orders[0].locationExact, true);
  assert.match(selected.data.orders[0].pickupAddress, /شارع سري/);
  server.db.prepare("UPDATE orders SET status='completed' WHERE id=?").run(order.id);
  const completed = await req('/api/orders/mine', { token: captain.token });
  assert.equal(completed.data.orders[0].locationExact, false);
  assert.ok(!JSON.stringify(completed.data.orders[0]).includes('شارع سري'));
  // Owner keeps exact after completion.
  const mine = await req('/api/orders/mine', { token: customer.token });
  assert.equal(mine.data.orders[0].locationExact, true);

  // Accuracy validation: invalid / without coordinates rejected.
  for (const patch of [{ pickupAccuracy: -1 }, { pickupAccuracy: 'abc' }, { pickupAccuracy: 100001 },
    { pickupLat: '', pickupLng: '', pickupPinConfirmed: '', pickupAccuracy: 10 }]) {
    const bad = await req('/api/orders', { method: 'POST', token: customer.token, body: {
      type: 'purchase', placeName: 'محل', pickupAddress: 'أ، ب، ج، د', dropoffAddress: 'أ، ب، ج، د',
      pickupLat: 30.5, pickupLng: 31.5, pickupPinConfirmed: true, dropoffLat: 30.4, dropoffLng: 31.4,
      dropoffPinConfirmed: true, details: 'طلب', purchaseEstimate: 10, proposedFare: 50, ...patch,
    } });
    assert.equal(bad.status, 422, JSON.stringify(patch));
  }
});

test('Node Nominatim: atomic shared gate for search+reverse, cache first, manual fallback', async (t) => {
  const { server, req, register } = await nodeSetup(t);
  const user = await register();
  const originalFetch = global.fetch;
  let upstream = 0;
  global.fetch = async (url, options) => {
    const href = String(url);
    if (!href.includes('nominatim.openstreetmap.org')) return originalFetch(url, options);
    upstream += 1;
    assert.match(options.headers['User-Agent'], /CaptainIngobia/);
    const payload = href.includes('/search')
      ? [{ display_name: 'الزقازيق، الشرقية، مصر', lat: '30.5877', lon: '31.5020' }]
      : { display_name: 'حي الزهور، الزقازيق، الشرقية، مصر' };
    return { ok: true, json: async () => payload };
  };
  t.after(() => { global.fetch = originalFetch; });
  const [search, reverse] = await Promise.all([
    req('/api/places/search?q=الزقازيق', { token: user.token }),
    req('/api/places/reverse?lat=30.58771&lng=31.50201', { token: user.token }),
  ]);
  assert.equal(upstream, 1, 'search+reverse share one atomic gate');
  const limited = [search.data, reverse.data].filter((d) => d.fallbackReason === 'rate_limited');
  assert.equal(limited.length, 1);
  // Age the gate, let the loser through, then both answers are cached.
  server.db.prepare("UPDATE system_settings SET value=? WHERE key='nominatim:gate'").run(JSON.stringify(Date.now() - 5000));
  if (search.data.fallbackReason) await req('/api/places/search?q=الزقازيق', { token: user.token });
  if (reverse.data.fallbackReason) await req('/api/places/reverse?lat=30.58771&lng=31.50201', { token: user.token });
  assert.equal(upstream, 2);
  const cachedSearch = await req('/api/places/search?q=الزقازيق', { token: user.token });
  const cachedReverse = await req('/api/places/reverse?lat=30.58771&lng=31.50201', { token: user.token });
  assert.equal(cachedSearch.data.cached, true);
  assert.equal(cachedReverse.data.cached, true);
  assert.equal(upstream, 2, 'cache does not consume the gate or upstream');
  assert.equal(cachedSearch.data.attribution, '© OpenStreetMap contributors');
});

function fakeD1(sqlite) {
  const prepare = (sql) => {
    let params = [];
    const st = {
      bind(...v) { params = v.map((x) => x === undefined ? null : x); return st; },
      async first() { return sqlite.prepare(sql).get(...params) || null; },
      async all() { return { results: sqlite.prepare(sql).all(...params) }; },
      async run() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
      _run() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
    };
    return st;
  };
  return { prepare, async batch(statements) {
    sqlite.exec('BEGIN IMMEDIATE');
    try { const out = statements.map((s) => s._run()); sqlite.exec('COMMIT'); return out; }
    catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  } };
}

test('Worker GPS privacy + Nominatim gate/cache parity', async (t) => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(read('worker/schema.sql'));
  const now = new Date().toISOString();
  const hash = (x) => crypto.createHash('sha256').update(x).digest('hex');
  const insertUser = sqlite.prepare(`INSERT INTO users(id,role,name,phone,password_hash,status,verification_status,vehicle_type,vehicle_plate,gender,created_at)
    VALUES(?,?,?,?,?,'active',?,?,?,?,?)`);
  insertUser.run('cust1', 'customer', 'عميل', '01000000001', 'x', 'not_required', null, null, 'male', now);
  insertUser.run('cap1', 'captain', 'كابتن', '01000000002', 'x', 'verified', 'taxi', 'ABC', 'male', now);
  insertUser.run('adm1', 'admin', 'مدير', '01000000003', 'x', 'not_required', null, null, 'male', now);
  insertUser.run('sup1', 'customer', 'دعم', '01000000004', 'x', 'not_required', null, null, 'male', now);
  sqlite.prepare("UPDATE users SET multi_role_enabled=1, granted_roles='[\"customer\",\"support\"]', active_role='support' WHERE id='sup1'").run();
  for (const [token, uid, role] of [['cust-token', 'cust1', 'customer'], ['cap-token', 'cap1', 'captain'], ['adm-token', 'adm1', 'admin'], ['sup-token', 'sup1', 'support']]) {
    sqlite.prepare('INSERT INTO sessions(token_hash,user_id,expires_at,created_at,active_role,last_seen_at,refresh_expires_at) VALUES(?,?,?,?,?,?,?)')
      .run(hash(token), uid, new Date(Date.now() + 86400000).toISOString(), now, role, now, new Date(Date.now() + 86400000).toISOString());
  }
  sqlite.prepare(`INSERT INTO orders(id,customer_id,type,place_name,pickup_address,dropoff_address,pickup_lat,pickup_lng,dropoff_lat,dropoff_lng,pickup_accuracy,dropoff_accuracy,details,purchase_estimate,proposed_fare,status,created_at,updated_at)
    VALUES('ord1','cust1','purchase','صيدلية سرية','12 شارع سري، حي الزهور، الزقازيق، الشرقية، مصر','5 شارع البيت، حي النور، الزقازيق، الشرقية، مصر',30.58771,31.50201,30.04441,31.23571,18.3,42,'دواء',100,50,'published',?,?)`).run(now, now);
  const worker = await import('../worker/src/index.js');
  for (const [uid, docs] of [['cust1', ['privacy', 'customerTerms']], ['cap1', ['privacy', 'captainGuide']]]) {
    for (const doc of docs) {
      sqlite.prepare('INSERT INTO consent_records VALUES(?,?,?,?,?,?)')
        .run(`con-${uid}-${doc}`, uid, doc, worker.LEGAL_DOCUMENTS[doc].version, 'register', now);
    }
  }
  const env = { DB: fakeD1(sqlite), ENVIRONMENT: 'production', DELIVERY_CODE_SECRET: 'test-delivery-secret-123456' };
  const call = async (pathname, token, method = 'GET', body) => {
    const res = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method, headers: { Origin: 'https://ingobia.pages.dev', Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    }), env);
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
  const open = await call('/api/orders/open', 'cap-token');
  assert.equal(open.status, 200, JSON.stringify(open.data));
  assert.equal(open.data.orders[0].locationExact, false);
  assert.equal(open.data.orders[0].pickupAccuracy, null);
  assert.ok(!JSON.stringify(open.data.orders[0]).includes('شارع سري'));
  assert.match(open.data.orders[0].pickupArea, /الزقازيق/);
  const adminView = await call('/api/orders/ord1', 'adm-token');
  assert.equal(adminView.data.order.locationExact, true);
  assert.equal(adminView.data.order.pickupAccuracy, 18.3);
  assert.equal((await call('/api/orders/ord1', 'sup-token')).status, 403, 'support limited has no exact location');
  sqlite.prepare("UPDATE orders SET captain_id='cap1', status='en_route_pickup' WHERE id='ord1'").run();
  const selected = await call('/api/orders/mine', 'cap-token');
  assert.equal(selected.data.orders[0].locationExact, true);
  assert.match(selected.data.orders[0].dropoffAddress, /شارع البيت/);
  sqlite.prepare("UPDATE orders SET status='completed' WHERE id='ord1'").run();
  const completed = await call('/api/orders/mine', 'cap-token');
  assert.equal(completed.data.orders[0].locationExact, false);

  // Accuracy persisted through Worker order creation + validation.
  const created = await call('/api/orders', 'cust-token', 'POST', {
    type: 'purchase', placeName: 'محل', pickupAddress: 'أ، ب، ج، د', dropoffAddress: 'أ، ب، ج، د',
    pickupLat: 30.5, pickupLng: 31.5, pickupPinConfirmed: true, pickupAccuracy: 9.94,
    dropoffLat: 30.4, dropoffLng: 31.4, dropoffPinConfirmed: true, dropoffAccuracy: 25,
    details: 'طلب', purchaseEstimate: 10, proposedFare: 50,
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(created.data.order.pickupAccuracy, 9.9);
  const bad = await call('/api/orders', 'cust-token', 'POST', {
    type: 'purchase', placeName: 'محل', pickupAddress: 'أ، ب، ج، د', dropoffAddress: 'أ، ب، ج، د',
    pickupLat: 30.5, pickupLng: 31.5, pickupPinConfirmed: true, pickupAccuracy: 0,
    details: 'طلب', purchaseEstimate: 10, proposedFare: 50,
  });
  assert.equal(bad.status, 422);

  const originalFetch = global.fetch;
  let upstream = 0;
  global.fetch = async (url, options) => {
    const href = String(url);
    if (!href.includes('nominatim.openstreetmap.org')) return originalFetch(url, options);
    upstream += 1;
    assert.match(options.headers['User-Agent'], /CaptainIngobia/);
    return { ok: true, json: async () => (href.includes('/search')
      ? [{ display_name: 'الزقازيق، الشرقية، مصر', lat: '30.5877', lon: '31.5020' }]
      : { display_name: 'حي الزهور، الزقازيق، الشرقية، مصر' }) };
  };
  t.after(() => { global.fetch = originalFetch; });
  const [search, reverse] = await Promise.all([
    call('/api/places/search?q=الزقازيق', 'cust-token'),
    call('/api/places/reverse?lat=30.58771&lng=31.50201', 'cust-token'),
  ]);
  assert.equal(upstream, 1, 'Worker search+reverse share one atomic gate');
  assert.equal([search.data, reverse.data].filter((d) => d.fallbackReason === 'rate_limited').length, 1);
  sqlite.prepare("UPDATE system_settings SET value=? WHERE key='nominatim:gate'").run(JSON.stringify(Date.now() - 5000));
  if (search.data.fallbackReason) await call('/api/places/search?q=الزقازيق', 'cust-token');
  if (reverse.data.fallbackReason) await call('/api/places/reverse?lat=30.58771&lng=31.50201', 'cust-token');
  assert.equal(upstream, 2);
  assert.equal((await call('/api/places/search?q=الزقازيق', 'cust-token')).data.cached, true);
  assert.equal((await call('/api/places/reverse?lat=30.58771&lng=31.50201', 'cust-token')).data.cached, true);
  assert.equal(upstream, 2);
});

test('frontend: one-shot GPS generation cancels on logout/navigation/leave, accuracy exact-only', () => {
  const app = read('public/app.js');
  assert.doesNotMatch(app, /watchPosition/);
  assert.match(app, /let geolocationGeneration = 0/);
  assert.match(app, /function cancelGeolocationRequests\(\) \{\s*geolocationGeneration \+= 1/);
  assert.match(app, /async function clearSessionLocal\(\) \{\s*cancelGeolocationRequests\(\);/);
  assert.match(app, /if \(state\.view !== view\) cancelGeolocationRequests\(\)/);
  assert.match(app, /addEventListener\('popstate', \(event\) => \{\s*cancelGeolocationRequests\(\)/);
  assert.match(app, /addEventListener\('pagehide', cancelGeolocationRequests\)/);
  assert.match(app, /addEventListener\('pagehide', invalidateSupportThreadOpen\)/);
  assert.match(app, /addEventListener\('beforeunload', cancelGeolocationRequests\)/);
  assert.match(app, /addEventListener\('beforeunload', invalidateSupportThreadOpen\)/);
  assert.match(app, /generation !== geolocationGeneration \|\| state\.view !== viewAtStart/);
  assert.match(app, /reverseGeocode\(prefix, lat, lng, generation\)/);
  assert.match(app, /order\.locationExact && order\.pickupAccuracy/);
  assert.match(app, /order\.locationExact && order\.dropoffAccuracy/);
  for (const f of ['src/server.js', 'worker/src/index.js']) {
    assert.match(read(f), /key NOT LIKE 'reverse:%'/, `${f} settings must not expose location cache`);
  }
  const migration = read('worker/migrations/0020_gps_accuracy.sql');
  assert.match(migration, /pickup_accuracy/);
  assert.match(migration, /dropoff_accuracy/);
});
