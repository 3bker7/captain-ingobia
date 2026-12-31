'use strict';
// Instinct best-captains page, inspected: visible criteria, stable ties,
// privacy and no paid placement. Rejected: the proposed 20-order minimum
// (eligibility stays at 50 effective completed orders), any featured /
// subscription / paid ordering, and a card carrying phone or earnings.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const domain = require('../src/domain');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'public', 'app.js'), 'utf8');
let seq = 88000000;
const phone = () => `012${String(seq++).slice(-8)}`;
const stamp = () => new Date().toISOString();

function createFakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8'));
  const fake = {
    sqlite,
    prepare(sql) {
      let params = [];
      const statement = {
        bind(...values) { params = values.map((v) => (v === undefined ? null : v)); return statement; },
        async first() { return sqlite.prepare(sql).get(...params) || null; },
        async all() { return { results: sqlite.prepare(sql).all(...params) }; },
        async run() {
          const r = sqlite.prepare(sql).run(...params);
          return { success: true, meta: { changes: Number(r.changes || 0) } };
        },
        _sql: sql,
        _runSync() {
          const r = sqlite.prepare(sql).run(...params);
          return { success: true, meta: { changes: Number(r.changes || 0) } };
        },
      };
      return statement;
    },
    async batch(statements) {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const results = statements.map((s) => s._runSync());
        sqlite.exec('COMMIT');
        return results;
      } catch (e) { sqlite.exec('ROLLBACK'); throw e; }
    },
  };
  return fake;
}

async function setupWorker() {
  const worker = await import('../worker/src/index.js');
  const db = createFakeD1();
  const env = { DB: db, ADMIN_EMAIL: 'admin@ranking.test', ADMIN_PASSWORD: 'admin-password-123',
    DELIVERY_CODE_SECRET: 'ranking-test-secret-0123456789abcdef' };
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method,
      headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
        ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }), env);
    return { status: response.status, data: await response.json() };
  };
  const register = async (name) => {
    const r = await req('/api/auth/register', { method: 'POST', body: {
      role: 'captain', name, phone: phone(), password: 'password123', gender: 'male',
      vehicleType: 'taxi', vehiclePlate: 'س ر ي 1234' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  };
  return { sqlite: db.sqlite, req, register };
}

async function setupNode(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-ranking-'));
  const dbPath = path.join(dir, 'test.sqlite');
  const server = createApp({ dbPath, allowDevAdminBootstrap: true });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(async () => {
    await new Promise((r) => server.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await fetch(`${base}${pathname}`, { method,
      headers: { 'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json() };
  };
  const register = async (name) => {
    const r = await req('/api/auth/register', { method: 'POST', body: {
      role: 'captain', name, phone: phone(), password: 'password123', gender: 'male',
      vehicleType: 'taxi', vehiclePlate: 'س ر ي 1234' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  };
  return { sqlite: new DatabaseSync(dbPath), req, register };
}

function seedCompleted(sqlite, captainId, customerIds, prefix) {
  const now = stamp();
  const insertUser = sqlite.prepare(`INSERT OR IGNORE INTO users
    (id,role,name,phone,password_hash,status,verification_status,gender,created_at)
    VALUES(?,'customer','seed',?,'x','active','not_required','male',?)`);
  const insertOrder = sqlite.prepare(`INSERT INTO orders
    (id,customer_id,captain_id,type,place_name,pickup_address,dropoff_address,details,
     purchase_estimate,proposed_fare,final_fare,status,platform_fee,standard_platform_fee,
     created_at,updated_at,completed_at)
    VALUES(?,?,?,'purchase','محل','أ','ب','غرض',200,50,50,'completed',10,10,?,?,?)`);
  customerIds.forEach((customerId, i) => {
    insertUser.run(customerId, `seed-${prefix}-${i}`, now);
    insertOrder.run(`${prefix}-${i}`, customerId, captainId, now, now, now);
  });
}

test('ranking domain: 50 stays, ties are fixed, public row is a whitelist', () => {
  assert.equal(domain.RANKING_MIN_COMPLETED, 50);
  const base = { rankingScore: 90, activityRank: { weightedOrders: 60 },
    stats: { completedOrders: 70, averageRating: 4.8, ratingsCount: 20 } };
  const ahmed = { ...base, id: 'cap-b', name: 'أحمد نصر' };
  const sara = { ...base, id: 'cap-a', name: 'سارة أحمد' };
  // Same data, either input order: the same winner, every refresh.
  assert.deepEqual([sara, ahmed].sort(domain.compareCaptainRanking).map((c) => c.id),
    [ahmed, sara].sort(domain.compareCaptainRanking).map((c) => c.id));
  // Score first, then effective orders, rating, rating count, completed.
  assert.ok(domain.compareCaptainRanking(
    { id: 'a', name: 'أ', rankingScore: 91 }, { id: 'b', name: 'ب', rankingScore: 90 }) < 0);
  assert.ok(domain.compareCaptainRanking(
    { id: 'a', name: 'أ', rankingScore: 90, activityRank: { weightedOrders: 61 } },
    { id: 'b', name: 'ب', rankingScore: 90, activityRank: { weightedOrders: 60 },
      stats: { averageRating: 5, ratingsCount: 99, completedOrders: 500 } }) < 0);
  const row = domain.publicCaptainRanking({
    id: 'cap-1', name: 'أحمد نصر مصطفى', phone: '01001234567', email: 'a@example.test',
    vehiclePlate: 'س ر ي 1234', address: 'شارع خاص', earnings: 9999,
    capabilities: ['accounting.view'], notificationPreferences: { marketing: true },
    fareCreditBalance: 50, feeExemptOrders: 3, createdAt: '2020-01-01',
    stats: { completedOrders: 124, averageRating: 4.8, ratingsCount: 40, selfCancellations: 2 },
    trust: { score: 92, label: 'نخبة الثقة', ratingsCount: 40, adjustedRating: 4.7,
      badges: [{ key: 'experienced', label: 'خبرة 50+ طلب', detail: 'private' }],
      probation: { active: true, reason: 'secret' } },
    rankingScore: 92, rankingEligible: true,
  });
  assert.deepEqual(Object.keys(row).sort(),
    ['id', 'name', 'rankingEligible', 'rankingScore', 'stats', 'trust']);
  assert.equal(row.name, 'أحمد', 'first name only');
  assert.deepEqual(Object.keys(row.stats).sort(), ['averageRating', 'completedOrders', 'ratingsCount']);
  assert.deepEqual(Object.keys(row.trust).sort(),
    ['adjustedRating', 'badges', 'label', 'ratingsCount', 'score']);
  assert.deepEqual(row.trust.badges, [{ key: 'experienced', label: 'خبرة 50+ طلب' }]);
  const serialized = JSON.stringify(row);
  for (const leak of ['01001234567', 'a@example.test', 'س ر ي', 'شارع خاص', '9999',
    'accounting.view', 'marketing', 'secret', 'نصر']) {
    assert.equal(serialized.includes(leak), false, `ranking row leaks ${leak}`);
  }
});

test('rankings page: criteria visible, honest loading/error/empty, no paid place', () => {
  const view = app.slice(app.indexOf('function rankingsView()'),
    app.indexOf('function menuRow('));
  assert.match(view, /شرط الظهور: 50 طلبًا فعّالًا موثقًا على الأقل/);
  assert.match(view, /تكرار نفس العميل بوزن أقل/);
  assert.match(view, /الكابتن الموقوف عن الطلبات مش بيظهر/);
  assert.match(view, /الترتيب بنقاط الثقة أولًا/);
  assert.match(view, /عند التعادل: الطلبات الفعّالة، ثم متوسط التقييم وعدد التقييمات، ثم الطلبات المكتملة، ثم الاسم الأول بترتيب ثابت/);
  assert.match(view, /مفيش ترتيب مدفوع ولا اشتراك ولا كابتن مميز، وشراء نقاط التفاوض لا يرفع الترتيب/);
  assert.doesNotMatch(view, /20 طلب|٢٠ طلب|هتلاقي أفضل كابتن|الأكثر ظهورًا/);
  // Loading is a labelled skeleton; failure is not an empty ranking.
  assert.match(view, /skeletonCards\(3, 'بنحمّل أفضل الكباتن'\)/);
  assert.match(view, /مش قادرين نجيب القايمة دلوقتي/);
  assert.match(view, /ده مش معناه إن مفيش كباتن وصلوا الحد/);
  assert.match(view, /data-action="rankings-retry"/);
  assert.match(view, /اللي ظاهر آخر قايمة وصلتنا/);
  assert.match(view, /لسه مفيش كباتن وصلوا الحد/);
  assert.match(app, /state\.rankingsError = 'مش قادرين نجيب القايمة دلوقتي\.'/);
  assert.doesNotMatch(app, /loadRankings\(\) \{[^}]*catch\(\(\) => \(\{ captains: \[\] \}\)\)/s);
  // Semantic ordered list; each card announces rank, name, score, record.
  assert.match(view, /<ol class="rank-list" aria-label="ترتيب أفضل الكباتن">/);
  assert.match(view, /aria-label="المركز \$\{i \+ 1\}/);
  assert.match(app, /لسه مفيش تقييمات ظاهرة/);
  assert.match(view, /ratingSummaryText\(c\.stats\)/);
});

async function rankingScenario(kind, setup) {
  const { sqlite, req, register } = setup;
  const ahmed = await register('أحمد نصر');
  const sara = await register('سارة أحمد');
  const farmed = await register('مزارع الطلبات');
  const suspended = await register('موقوف مؤقتًا');
  const diverse = (prefix) => Array.from({ length: 50 }, (_, i) => `${prefix}-customer-${i}`);
  seedCompleted(sqlite, ahmed.user.id, diverse(`${kind}-ahmed`), `${kind}-ahmed`);
  seedCompleted(sqlite, sara.user.id, diverse(`${kind}-sara`), `${kind}-sara`);
  // 50 raw orders with one customer are only 14.75 effective: below 50.
  seedCompleted(sqlite, farmed.user.id, Array(50).fill(`${kind}-only-customer`), `${kind}-farmed`);
  seedCompleted(sqlite, suspended.user.id, diverse(`${kind}-suspended`), `${kind}-suspended`);
  sqlite.prepare('UPDATE users SET order_suspended_until=? WHERE id=?')
    .run(new Date(Date.now() + 86400000).toISOString(), suspended.user.id);

  const first = await req('/api/rankings/captains');
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.equal(first.data.minimumEffectiveCompletedOrders, 50, kind);
  const ids = first.data.captains.map((c) => c.id);
  assert.equal(ids.includes(farmed.user.id), false, `${kind}: farmed 50 raw must not qualify`);
  assert.equal(ids.includes(suspended.user.id), false, `${kind}: order-suspended captain hidden`);
  assert.deepEqual(new Set(ids), new Set([ahmed.user.id, sara.user.id]), kind);
  // Identical records tie-break the same way on every refresh.
  const second = await req('/api/rankings/captains');
  assert.deepEqual(second.data.captains.map((c) => c.id), ids, `${kind}: stable tie order`);
  for (const row of first.data.captains) {
    assert.deepEqual(Object.keys(row).sort(),
      ['id', 'name', 'rankingEligible', 'rankingScore', 'stats', 'trust'], kind);
    assert.equal(row.name.includes(' '), false, `${kind}: first name only`);
    const serialized = JSON.stringify(row);
    for (const leak of ['س ر ي', 'vehiclePlate', 'phone', 'email', 'capabilities',
      'notificationPreferences', 'fareCreditBalance', 'feeExemptOrders', 'createdAt',
      'activityRank', 'probation']) {
      assert.equal(serialized.includes(leak), false, `${kind}: ranking leaks ${leak}`);
    }
  }
}

test('captain ranking Node: 50 effective, suspended hidden, whitelist, stable ties', async (t) => {
  await rankingScenario('node', await setupNode(t));
});

test('captain ranking Worker: 50 effective, suspended hidden, whitelist, stable ties', async () => {
  await rankingScenario('worker', await setupWorker());
});
