'use strict';
// v2 public captain profile on tap: the server route and the old
// site already had the public file (completed total / calendar
// month / last 7 days, rank, revealed ratings, highest rank), but
// in v2 ranking rows and offer captain names were plain text.
// This wires the tap in v2 only, on the existing route: real
// orders only, honest period labels, public photo only when the
// captain chose to show it, no contact or private data.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const domain = require('../src/domain');

const root = path.join(__dirname, '..');
const copy = require(path.join(root, 'public/v2/copy.js'));
const app = fs.readFileSync(path.join(root, 'public/v2/app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/v2/styles.css'), 'utf8');
const index = fs.readFileSync(path.join(root, 'public/v2/index.html'), 'utf8');
const oldApp = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
const parity = fs.readFileSync(path.join(root, 'docs/V2-PARITY-AUDIT-AR.md'), 'utf8');

test('v2 captain profile UI: tap targets, honest periods, no private data', () => {
  const block = app.slice(app.indexOf('var captainProfileRegion'),
    app.indexOf('/* Legal pages inside v2:'));
  // Existing public route only; result bound to the requested captain.
  assert.ok(block.includes("api('/api/captains/' + encodeURIComponent(requestedId) + '/profile')"));
  assert.match(block, /String\(raw\.id \|\| ''\) !== String\(requestedId\)/);
  assert.ok(!/phone|email|earnings|vehiclePlate/.test(block));
  // Tap targets: ranking row, offer captain, assigned captain.
  assert.ok(index.includes('id="captainProfileRegion"'));
  assert.match(app, /class="rank-row rank-row-btn"[^>]*data-captain-profile=/);
  assert.ok((app.match(/data-captain-profile=/g) || []).length >= 3);
  assert.match(app, /openCaptainProfile\(el\.getAttribute\('data-captain-profile'\), 'rankings'\)/);
  assert.match(app, /openCaptainProfile\(el\.getAttribute\('data-captain-profile'\), 'orders'\)/);
  // Honest period labels: calendar month, last 7 days (never a
  // calendar-week claim), in v2 and corrected in the old site too.
  assert.equal(copy['captainProfile.monthly'], 'طلب الشهر ده');
  assert.equal(copy['captainProfile.last7'], 'طلب آخر 7 أيام');
  assert.match(copy['captainProfile.helpB'], /آخر 7 أيام/);
  assert.ok(!oldApp.includes('طلب الأسبوع ده'));
  assert.ok(oldApp.includes('طلب آخر 7 أيام'));
  // Help «؟», loading is not empty/new, failure and 404 are honest.
  assert.match(copy['captainProfile.helpA'], /طلبات حقيقية/);
  assert.match(copy['captainProfile.loading'], /جاري التحميل، يرجى الانتظار/);
  assert.match(copy['captainProfile.errorSub'], /مش معناه إن الكابتن مش موجود/);
  assert.ok(block.includes('captainProfile.notFound'));
  assert.ok(block.includes('captainProfile.newCaptain'));
  assert.match(copy['captainProfile.newCaptain'], /كابتن جديد/);
  // Photo only as a server-sent image data URL; counts fail closed.
  assert.match(block, /data:image\\\/\(png\|jpeg\|webp\)/);
  assert.match(block, /monthly > total \|\| last7 > total/);
  // Touch targets >=48px.
  assert.match(css, /\.rank-row\{[^}]*min-height:48px/);
  assert.match(css, /\.captain-name-btn\{min-height:48px/);
  assert.match(css, /#captainProfileRegion \.ghost-btn\{min-height:48px\}/);
  assert.match(parity, /ملف الكابتن العام والرتبة والتقييمات \| موجود/);
});

let sequence = 0;
async function scenario(world, kind) {
  const { req, register, sqlite } = world;
  sequence += 1;
  const captain = await register('captain', `محمود سرى ${sequence}`,
    { vehicleType: 'taxi', vehiclePlate: 'لوحةسرية9' });
  const customer = await register('customer', `عميل ${sequence}`);
  const fresh = await register('captain', `جديد ${sequence}`, { vehicleType: 'taxi' });

  const now = Date.now();
  const completedAts = [new Date(now).toISOString(),
    new Date(now - 10 * 86400000).toISOString(),
    new Date(now - 40 * 86400000).toISOString(),
    new Date(now).toISOString()];
  completedAts.forEach((at, i) => {
    sqlite.prepare(`INSERT INTO orders
      (id,customer_id,captain_id,type,place_name,pickup_address,dropoff_address,details,
       purchase_estimate,proposed_fare,final_fare,status,created_at,updated_at,completed_at)
      VALUES(?,?,?,'purchase','محل','أ','ب','غرض',100,50,50,'completed',?,?,?)`)
      .run(`v2prof-${kind}-${sequence}-${i}`, customer.user.id, captain.user.id, at, at, at);
  });
  const rating = (i, stars, comment) => sqlite.prepare(
    'INSERT INTO ratings(id,order_id,rater_id,ratee_id,stars,tags,comment,created_at) VALUES(?,?,?,?,?,?,?,?)')
    .run(`v2prof-r-${kind}-${sequence}-${i}`, `v2prof-${kind}-${sequence}-${i}`,
      customer.user.id, captain.user.id, stars, JSON.stringify(['الالتزام']),
      comment, completedAts[i]);
  rating(1, 4, 'جيد'); // reveal window passed
  rating(2, 5, 'ممتاز'); // reveal window passed
  rating(3, 1, 'تقييم مخفي سري'); // blind window, must not show
  [[1, 5], [2, 20], [1, 5], [2, 20]].forEach(([levelIndex, weighted], i) => {
    sqlite.prepare(`INSERT INTO rank_history
      (id,captain_id,order_id,level,level_index,weighted_orders,created_at)
      VALUES(?,?,NULL,?,?,?,?)`)
      .run(`v2prof-rank-${kind}-${sequence}-${i}`, captain.user.id,
        domain.ACTIVITY_RANK_LEVELS.captain[levelIndex].key, levelIndex, weighted,
        new Date(now - (4 - i) * 86400000).toISOString());
  });

  // Guest read: public DTO only, honest periods, revealed ratings.
  const res = await req(`/api/captains/${captain.user.id}/profile`);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const profile = res.data.captain;
  assert.equal(profile.firstName, 'محمود');
  assert.equal(profile.profilePhotoDataUrl, null, 'photo hidden unless captain shows it');
  const periods = domain.cairoEarningsPeriods();
  assert.equal(profile.completedOrders.total, 4);
  assert.equal(profile.completedOrders.monthly,
    completedAts.filter((at) => at >= periods.monthFrom).length);
  assert.equal(profile.completedOrders.weekly,
    completedAts.filter((at) => at >= periods.last7DaysFrom).length);
  assert.ok(profile.activityRank.label);
  assert.deepEqual(profile.highestActivityRank,
    { level: 'professional', label: 'محترف', levelIndex: 2, reachedCount: 2 });
  assert.equal(profile.rating.ratingsCount, 2);
  assert.equal(profile.ratings.length, 2);
  assert.ok(!('phone' in profile) && !('email' in profile));
  for (const secret of ['سرى', captain.phone, 'لوحةسرية9', 'تقييم مخفي سري',
    customer.user.id]) {
    assert.ok(!res.text.includes(secret), `${kind}: profile leaked ${secret}`);
  }

  // New captain: honest zeros, no invented rank history or ratings.
  const freshRes = await req(`/api/captains/${fresh.user.id}/profile`);
  assert.equal(freshRes.status, 200, JSON.stringify(freshRes.data));
  assert.deepEqual(freshRes.data.captain.completedOrders,
    { total: 0, monthly: 0, weekly: 0 });
  assert.equal(freshRes.data.captain.highestActivityRank, null);
  assert.deepEqual(freshRes.data.captain.ratings, []);

  // Customer and unknown ids are a plain 404.
  assert.equal((await req(`/api/captains/${customer.user.id}/profile`)).status, 404);
  assert.equal((await req('/api/captains/nope/profile')).status, 404);
}

async function nodeWorld(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-v2-prof-'));
  const dbPath = path.join(dir, 'test.sqlite');
  const server = createApp({ dbPath, allowDevAdminBootstrap: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (route, { method = 'GET', token, body } = {}) => {
    const res = await fetch(base + route, {
      method,
      headers: { 'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, data: JSON.parse(text || '{}'), text };
  };
  const register = async (role, name, extra = {}) => {
    sequence += 1;
    const phone = `010${String(77000000 + sequence)}`;
    const result = await req('/api/auth/register', {
      method: 'POST',
      body: { role, name, phone, gender: 'male',
        email: `v2prof-${sequence}@example.test`,
        password: 'password123', ...extra },
    });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    return { ...result.data, phone };
  };
  return { req, register, sqlite: new DatabaseSync(dbPath) };
}

function createFakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8'));
  const wrap = (sql, params = []) => {
    const stmt = sqlite.prepare(sql);
    return {
      sql, params,
      bind(...next) { return wrap(sql, next); },
      async run() { const r = stmt.run(...params); return { meta: { changes: Number(r.changes) } }; },
      async first() { return stmt.get(...params) || null; },
      async all() { return { results: stmt.all(...params) }; },
    };
  };
  return {
    sqlite,
    prepare: (sql) => wrap(sql),
    async batch(statements) {
      sqlite.exec('BEGIN');
      try {
        const results = [];
        for (const s of statements) results.push(await s.run());
        sqlite.exec('COMMIT');
        return results;
      } catch (error) { sqlite.exec('ROLLBACK'); throw error; }
    },
  };
}

async function workerWorld() {
  const worker = (await import('../worker/src/index.js')).default;
  const db = createFakeD1();
  const env = { DB: db, ADMIN_EMAIL: 'admin@v2prof.test',
    ADMIN_PASSWORD: 'admin-password-123' };
  const req = async (route, { method = 'GET', token, body } = {}) => {
    const res = await worker.fetch(new Request('https://api.example.com' + route, {
      method,
      headers: { 'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    }), env, { waitUntil() {} });
    const text = await res.text();
    return { status: res.status, data: JSON.parse(text || '{}'), text };
  };
  const register = async (role, name, extra = {}) => {
    sequence += 1;
    const phone = `010${String(78000000 + sequence)}`;
    const result = await req('/api/auth/register', {
      method: 'POST',
      body: { role, name, phone, gender: 'male',
        email: `v2prof-w-${sequence}@example.test`,
        password: 'password123', ...extra },
    });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    return { ...result.data, phone };
  };
  return { req, register, sqlite: db.sqlite };
}

test('v2 captain profile server: Node guest profile, periods, privacy', async (t) => {
  await scenario(await nodeWorld(t), 'node');
});

test('v2 captain profile server: Worker guest profile, periods, privacy', async () => {
  await scenario(await workerWorld(), 'worker');
});
