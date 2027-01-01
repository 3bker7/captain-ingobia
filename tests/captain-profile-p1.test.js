'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const domain = require('../src/domain');
const { pngDataUrl, approveCaptainDocuments } = require('./helpers/captain-documents');

const root = path.join(__dirname, '..');
const REQUIRED = ['national_id_front', 'national_id_back', 'selfie_front', 'selfie_left',
  'selfie_right', 'driving_license', 'vehicle_license', 'vehicle_photo'];

async function setup(t, kind) {
  let req; let db; let adminCreds;
  if (kind === 'node') {
    const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true,
      captainDocumentUploadsEnabled: true, env: { DELIVERY_CODE_SECRET: 'p1-node-secret' } });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise((resolve) => server.close(resolve)));
    const base = `http://127.0.0.1:${server.address().port}`;
    db = server.db; adminCreds = { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' };
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await fetch(`${base}${pathname}`, { method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined });
      const text = await response.text();
      return { status: response.status, data: JSON.parse(text), text };
    };
  } else {
    const worker = await import('../worker/src/index.js');
    const sqlite = new DatabaseSync(':memory:');
    sqlite.exec(fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8'));
    const prepare = (sql) => {
      let params = [];
      const statement = { bind(...values) { params = values.map((v) => v === undefined ? null : v); return statement; },
        async first() { return sqlite.prepare(sql).get(...params) || null; },
        async all() { return { results: sqlite.prepare(sql).all(...params) }; },
        async run() { const r = sqlite.prepare(sql).run(...params); return { meta: { changes: Number(r.changes) } }; },
        _runSync() { const r = sqlite.prepare(sql).run(...params); return { meta: { changes: Number(r.changes) } }; } };
      return statement;
    };
    const env = { DB: { sqlite, prepare, async batch(items) {
        sqlite.exec('BEGIN IMMEDIATE');
        try { const out = items.map((item) => item._runSync()); sqlite.exec('COMMIT'); return out; }
        catch (error) { sqlite.exec('ROLLBACK'); throw error; } } },
      ADMIN_EMAIL: 'admin@p1.test', ADMIN_PASSWORD: 'admin-password-123',
      CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1', DELIVERY_CODE_SECRET: 'p1-worker-secret' };
    db = sqlite; adminCreds = { identifier: 'admin@p1.test', password: 'admin-password-123' };
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, { method,
        headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined }), env);
      const text = await response.text();
      return { status: response.status, data: JSON.parse(text), text };
    };
  }
  let seq = kind === 'node' ? 41000000 : 42000000;
  const register = async (role, name, extra = {}) => {
    const phone = `010${seq++}`;
    const r = await req('/api/auth/register', { method: 'POST',
      body: { role, name, phone, password: 'password123', gender: 'male', ...extra } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return { ...r.data, phone };
  };
  const login = async (phone) => {
    const r = await req('/api/auth/login', { method: 'POST', body: { identifier: phone, password: 'password123' } });
    assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data;
  };
  const setRoles = async (account, roles, activeRole) => {
    db.prepare('UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role=? WHERE id=?')
      .run(JSON.stringify(roles), activeRole, account.user.id);
    return { ...(await login(account.phone)), phone: account.phone };
  };
  const grant = (userId, capability, effect = 'grant') => {
    const stamp = new Date().toISOString();
    db.prepare(`INSERT INTO capability_grants(id,subject_type,subject_id,capability,effect,granted_by,reason,expires_at,revoked_at,created_at,updated_at)
      VALUES(?,?,?,?,?,NULL,'اختبار',?,NULL,?,?)
      ON CONFLICT(subject_type,subject_id,capability) DO UPDATE SET effect=excluded.effect,expires_at=excluded.expires_at,revoked_at=NULL,updated_at=excluded.updated_at`)
      .run(`cap_${userId}_${capability}`, 'user', userId, capability, effect,
        new Date(Date.now() + 30 * 86400000).toISOString(), stamp, stamp);
  };
  const admin = (await req('/api/auth/login', { method: 'POST', body: adminCreds })).data;
  assert.ok(admin.token, 'admin login');
  return { req, db, register, setRoles, grant, admin };
}

async function completeRealOrder({ req }, customer, captain, label) {
  const created = await req('/api/orders', { method: 'POST', token: customer.token, body: {
    type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب',
    details: 'غرض', purchaseEstimate: 100, proposedFare: 50 } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const order = created.data.order;
  let r = await req(`/api/orders/${order.id}/offers`, { method: 'POST', token: captain.token,
    body: { kind: 'accept', idempotencyKey: `p1-${label}-${order.id}` } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  r = await req(`/api/orders/${order.id}/accept-offer`, { method: 'POST', token: customer.token,
    body: { offerId: r.data.offer.id } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  for (const status of ['en_route_pickup', 'arrived_pickup']) {
    r = await req(`/api/orders/${order.id}/transition`, { method: 'POST', token: captain.token, body: { status } });
    assert.equal(r.status, 200, `${status} ${JSON.stringify(r.data)}`);
  }
  r = await req(`/api/orders/${order.id}/purchase`, { method: 'POST', token: captain.token,
    body: { actualPurchaseAmount: 100 } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  for (const status of ['en_route_customer', 'delivered']) {
    r = await req(`/api/orders/${order.id}/transition`, { method: 'POST', token: captain.token, body: { status } });
    assert.equal(r.status, 200, `${status} ${JSON.stringify(r.data)}`);
  }
  r = await req(`/api/orders/${order.id}/confirm-receipt`, { method: 'POST', token: customer.token,
    body: { action: 'display' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await req(`/api/orders/${order.id}/delivery-code-verify`, { method: 'POST', token: captain.token,
    body: { code: r.data.deliveryCode } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.order.status, 'completed');
  return order;
}

async function scenario(t, kind) {
  const s = await setup(t, kind);
  const { req, db, admin } = s;
  const customer = await s.register('customer', 'عميل أول');
  const captain = await s.register('captain', 'أحمد نصر مصطفى',
    { vehicleType: 'taxi', vehiclePlate: 'لوحةسرية1' });

  // New required document set gates verification.
  let r = await req('/api/me/documents', { token: captain.token });
  assert.deepEqual(r.data.requiredDocuments, REQUIRED, kind);
  assert.deepEqual(r.data.missingDocuments, REQUIRED, kind);
  assert.ok(r.data.optionalDocuments.includes('profile_photo'), kind);
  await approveCaptainDocuments(req, captain.token, admin.token);
  r = await req(`/api/admin/users/${captain.user.id}/verify`, { method: 'POST', token: admin.token, body: {} });
  assert.equal(r.status, 200, JSON.stringify(r.data));

  // Legacy national_id (approved before the split) counts as the front.
  const legacy = await s.register('captain', 'كابتن قديم', { vehicleType: 'taxi' });
  const stamp = new Date().toISOString();
  db.prepare(`INSERT INTO captain_documents(id,captain_id,document_type,file_name,mime_type,size_bytes,sha256,data_url,status,created_at,updated_at)
    VALUES(?,?, 'national_id','national_id.png','image/png',10,?,'data:image/png;base64,AA==','approved',?,?)`)
    .run(`legacy-doc-${kind}`, legacy.user.id, `legacy-sha-${kind}`, stamp, stamp);
  for (const [index, documentType] of REQUIRED.filter((type) => type !== 'national_id_front').entries()) {
    const up = await req('/api/me/documents', { method: 'POST', token: legacy.token, body: {
      documentType, dataUrl: pngDataUrl(640, 400, 555000 + index * 104729 + kind.length),
      fileName: `${documentType}.png` } });
    assert.equal(up.status, 201, `${documentType} ${JSON.stringify(up.data)}`);
    const review = await req(`/api/admin/documents/${up.data.document.id}/review`,
      { method: 'POST', token: admin.token, body: { status: 'approved', note: 'واضحة' } });
    assert.equal(review.status, 200, JSON.stringify(review.data));
  }
  r = await req('/api/me/documents', { token: legacy.token });
  assert.deepEqual(r.data.missingDocuments, [], `${kind}: legacy front satisfies`);
  assert.equal(r.data.documentStatuses.national_id_front, 'approved', kind);
  assert.equal(r.data.documentsComplete, true, kind);
  r = await req(`/api/admin/users/${legacy.user.id}/verify`, { method: 'POST', token: admin.token, body: {} });
  assert.equal(r.status, 200, `${kind}: legacy captain verifies ${JSON.stringify(r.data)}`);

  // Completed orders + ratings fixtures (distinct customers).
  const others = [];
  for (let i = 0; i < 3; i += 1) others.push(await s.register('customer', `عميل ${i}`));
  const now = Date.now();
  const completedAts = [new Date(now).toISOString(), new Date(now - 10 * 86400000).toISOString(),
    new Date(now - 40 * 86400000).toISOString(), new Date(now).toISOString()];
  const raters = [customer, ...others];
  completedAts.forEach((completedAt, i) => {
    db.prepare(`INSERT INTO orders(id,customer_id,captain_id,type,place_name,pickup_address,dropoff_address,details,purchase_estimate,proposed_fare,final_fare,status,created_at,updated_at,completed_at)
      VALUES(?,?,?,'purchase','محل','أ','ب','غرض',100,50,50,'completed',?,?,?)`)
      .run(`p1-ord-${kind}-${i}`, raters[i].user.id, captain.user.id, completedAt, completedAt, completedAt);
  });
  const rating = (id, orderIdx, raterId, rateeId, stars, comment) => db.prepare(
    'INSERT INTO ratings(id,order_id,rater_id,ratee_id,stars,tags,comment,created_at) VALUES(?,?,?,?,?,?,?,?)')
    .run(id, `p1-ord-${kind}-${orderIdx}`, raterId, rateeId, stars,
      JSON.stringify(['الالتزام']), comment, completedAts[orderIdx]);
  rating(`p1-r-${kind}-0`, 0, customer.user.id, captain.user.id, 5, 'تعامل ممتاز');
  rating(`p1-r-${kind}-0b`, 0, captain.user.id, customer.user.id, 5, null); // pair -> revealed now
  rating(`p1-r-${kind}-1`, 1, others[0].user.id, captain.user.id, 4, 'جيد'); // window passed
  rating(`p1-r-${kind}-2`, 2, others[1].user.id, captain.user.id, 1, 'بطيء'); // window passed
  rating(`p1-r-${kind}-3`, 3, others[2].user.id, captain.user.id, 1, 'تقييم مخفي سري'); // blind window

  // Rank-history fixture: highest level_index 2 reached twice.
  [[1, 5], [2, 20], [1, 5], [2, 20]].forEach(([levelIndex, weighted], i) => {
    db.prepare('INSERT INTO rank_history(id,captain_id,order_id,level,level_index,weighted_orders,created_at) VALUES(?,?,NULL,?,?,?,?)')
      .run(`p1-rank-${kind}-${i}`, captain.user.id,
        domain.ACTIVITY_RANK_LEVELS.captain[levelIndex].key, levelIndex, weighted,
        new Date(now - (4 - i) * 86400000).toISOString());
  });

  // Profile photo: optional document; hidden by default even when approved.
  const photoUp = await req('/api/me/documents', { method: 'POST', token: captain.token, body: {
    documentType: 'profile_photo', dataUrl: pngDataUrl(640, 400, 987654), fileName: 'me.png' } });
  assert.equal(photoUp.status, 201, JSON.stringify(photoUp.data));
  assert.equal(photoUp.data.documentsComplete, true, 'profile_photo never blocks');
  r = await req(`/api/admin/documents/${photoUp.data.document.id}/review`,
    { method: 'POST', token: admin.token, body: { status: 'approved', note: 'واضحة' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));

  r = await req(`/api/captains/${captain.user.id}/profile`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.captain.profilePhotoDataUrl, null, `${kind}: hidden by default`);
  assert.equal(r.data.captain.avatar3dId, null, kind);

  // Presentation patch validation.
  for (const body of [{ profilePhotoVisibility: 'everyone' }, { avatar3dId: 'bad id!' },
    { avatar3dId: 42 }, { unknown: true }, {}]) {
    const bad = await req('/api/me/profile-presentation',
      { method: 'PATCH', token: captain.token, body });
    assert.equal(bad.status, 422, `${kind} ${JSON.stringify(body)}`);
    assert.equal(bad.data.code, 'profile_presentation_invalid', kind);
  }
  r = await req('/api/me/profile-presentation', { method: 'PATCH', token: captain.token,
    body: { profilePhotoVisibility: 'public', avatar3dId: 'avatar_3d-1' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.profilePresentation,
    { profilePhotoVisibility: 'public', avatar3dId: 'avatar_3d-1' }, kind);

  // Public profile allowlist + periods + revealed ratings + highest rank.
  r = await req(`/api/captains/${captain.user.id}/profile`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const profile = r.data.captain;
  assert.deepEqual(Object.keys(profile).sort(),
    ['activityRank', 'avatar3dId', 'completedOrders', 'firstName', 'highestActivityRank',
      'id', 'profilePhotoDataUrl', 'rating', 'ratings', 'timezone'], kind);
  assert.equal(profile.firstName, 'أحمد', kind);
  assert.ok(profile.profilePhotoDataUrl.startsWith('data:image/png;base64,'), kind);
  assert.equal(profile.avatar3dId, 'avatar_3d-1', kind);
  const periods = domain.cairoEarningsPeriods();
  assert.equal(profile.completedOrders.total, 4, kind);
  assert.equal(profile.completedOrders.monthly,
    completedAts.filter((at) => at >= periods.monthFrom).length, kind);
  assert.equal(profile.completedOrders.weekly,
    completedAts.filter((at) => at >= periods.last7DaysFrom).length, kind);
  assert.equal(profile.timezone, 'Africa/Cairo', kind);
  assert.deepEqual(profile.rating, { averageRating: 3.33, ratingsCount: 3 }, kind);
  assert.equal(profile.ratings.length, 3, kind);
  assert.deepEqual(Object.keys(profile.ratings[0]).sort(), ['comment', 'createdAt', 'stars', 'tags'], kind);
  assert.deepEqual(profile.highestActivityRank,
    { level: 'professional', label: 'محترف', levelIndex: 2, reachedCount: 2 }, kind);
  for (const secret of ['نصر مصطفى', captain.phone, 'لوحةسرية1', 'تقييم مخفي سري',
    customer.user.id, others[0].user.id]) {
    assert.ok(!r.text.includes(secret), `${kind}: profile leaked ${secret}`);
  }
  // Hidden again -> photo disappears; clearing avatar works.
  r = await req('/api/me/profile-presentation', { method: 'PATCH', token: captain.token,
    body: { profilePhotoVisibility: 'hidden', avatar3dId: null } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await req(`/api/captains/${captain.user.id}/profile`);
  assert.equal(r.data.captain.profilePhotoDataUrl, null, kind);
  assert.equal(r.data.captain.avatar3dId, null, kind);
  // Non-captain / unknown ids are a plain 404.
  assert.equal((await req(`/api/captains/${customer.user.id}/profile`)).status, 404, kind);
  assert.equal((await req('/api/captains/nope/profile')).status, 404, kind);

  // orders/mine: developer + orders.view sees all; support stays limited
  // even when granted orders.view; admin loses all-view on deny.
  const order = (await req('/api/orders', { method: 'POST', token: customer.token, body: {
    type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب',
    details: 'غرض', purchaseEstimate: 100, proposedFare: 50 } })).data.order;
  const developer = await s.setRoles(await s.register('customer', 'مطور'),
    ['customer', 'developer'], 'developer');
  const support = await s.setRoles(await s.register('customer', 'دعم'),
    ['customer', 'support'], 'support');
  s.grant(support.user.id, 'orders.view');
  const mineHas = async (token) =>
    (await req('/api/orders/mine?limit=100', { token })).data.orders.some((o) => o.id === order.id);
  assert.ok(await mineHas(developer.token), `${kind}: developer orders.view sees all`);
  assert.ok(!(await mineHas(support.token)), `${kind}: support stays limited`);
  assert.ok(await mineHas(admin.token), `${kind}: admin orders.view sees all`);
  s.grant(admin.user.id, 'orders.view', 'deny');
  assert.ok(!(await mineHas(admin.token)), `${kind}: admin without orders.view is own-as-party`);
  s.grant(developer.user.id, 'orders.view', 'deny');
  assert.ok(!(await mineHas(developer.token)), `${kind}: developer without orders.view is own-as-party`);

  // Rank history on real completion: baseline row, no row while level is
  // unchanged, new row when the level changes (4 seeded + 1 = committed).
  const fresh = await s.register('captain', 'كابتن جديد', { vehicleType: 'taxi' });
  db.prepare("UPDATE users SET verification_status='verified' WHERE id=?").run(fresh.user.id);
  await completeRealOrder(s, customer, fresh, `${kind}-fresh-1`);
  let history = db.prepare('SELECT level,level_index FROM rank_history WHERE captain_id=? ORDER BY created_at,id')
    .all(fresh.user.id).map((row) => ({ ...row }));
  assert.deepEqual(history, [{ level: 'start', level_index: 0 }], `${kind}: baseline row`);
  await completeRealOrder(s, customer, fresh, `${kind}-fresh-2`);
  history = db.prepare('SELECT level,level_index FROM rank_history WHERE captain_id=? ORDER BY created_at,id')
    .all(fresh.user.id).map((row) => ({ ...row }));
  assert.equal(history.length, 1, `${kind}: same level records nothing`);

  const climber = await s.register('captain', 'كابتن صاعد', { vehicleType: 'taxi' });
  db.prepare("UPDATE users SET verification_status='verified' WHERE id=?").run(climber.user.id);
  for (let i = 0; i < 4; i += 1) {
    const at = new Date(now - (i + 1) * 86400000).toISOString();
    db.prepare(`INSERT INTO orders(id,customer_id,captain_id,type,place_name,pickup_address,dropoff_address,details,purchase_estimate,proposed_fare,final_fare,status,created_at,updated_at,completed_at)
      VALUES(?,?,?,'purchase','محل','أ','ب','غرض',100,50,50,'completed',?,?,?)`)
      .run(`p1-climb-${kind}-${i}`, raters[i].user.id, climber.user.id, at, at, at);
  }
  await completeRealOrder(s, others[0], climber, `${kind}-climb`);
  history = db.prepare('SELECT level,level_index FROM rank_history WHERE captain_id=? ORDER BY created_at,id')
    .all(climber.user.id).map((row) => ({ ...row }));
  assert.deepEqual(history, [{ level: 'committed', level_index: 1 }],
    `${kind}: level change after completion recorded`);
  r = await req(`/api/captains/${climber.user.id}/profile`);
  assert.deepEqual(r.data.captain.highestActivityRank,
    { level: 'committed', label: 'ملتزم', levelIndex: 1, reachedCount: 1 }, kind);
}

test('P1 Node: documents, profile presentation/profile, orders/mine, rank history', async (t) => {
  await scenario(t, 'node');
});
test('P1 Worker: documents, profile presentation/profile, orders/mine, rank history', async (t) => {
  await scenario(t, 'worker');
});

test('migration 0043 widens document types, adds presentation columns and rank_history', () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY);
    INSERT INTO users VALUES ('cap-1');
    CREATE TABLE orders (id TEXT PRIMARY KEY);
    CREATE TABLE captain_documents (
      id TEXT PRIMARY KEY, captain_id TEXT NOT NULL REFERENCES users(id),
      document_type TEXT NOT NULL CHECK(document_type IN ('national_id','driving_license','vehicle_license','vehicle_photo','driver_operation_card','vehicle_operation_permit')),
      file_name TEXT, mime_type TEXT NOT NULL, size_bytes INTEGER NOT NULL, sha256 TEXT NOT NULL,
      data_url TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','superseded','expired')),
      review_note TEXT, reviewed_by TEXT, reviewed_at TEXT, expires_at TEXT, superseded_at TEXT,
      image_width INTEGER, image_height INTEGER, image_destroyed_at TEXT, image_destroyed_reason TEXT,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    INSERT INTO captain_documents(id,captain_id,document_type,mime_type,size_bytes,sha256,data_url,status,created_at,updated_at)
    VALUES ('doc-1','cap-1','national_id','image/png',10,'abc','data:image/png;base64,AA==','approved','2026-12-31','2026-12-31');
  `);
  sqlite.exec(fs.readFileSync(
    path.join(root, 'worker/migrations/0043_captain_profile_documents_rank_history.sql'), 'utf8'));
  assert.deepEqual(sqlite.prepare('SELECT id,document_type,status FROM captain_documents').all()
    .map((row) => ({ ...row })), [{ id: 'doc-1', document_type: 'national_id', status: 'approved' }]);
  for (const type of [...REQUIRED, 'profile_photo']) {
    sqlite.prepare(`INSERT INTO captain_documents
      (id,captain_id,document_type,mime_type,size_bytes,sha256,data_url,status,created_at,updated_at)
      VALUES (?,?,?,?,10,'abc','data:image/png;base64,AA==','pending','2026-12-31','2026-12-31')`)
      .run(`doc-${type}`, 'cap-1', type, 'image/png');
  }
  const user = sqlite.prepare('SELECT profile_photo_visibility, avatar3d_id FROM users WHERE id=?').get('cap-1');
  assert.equal(user.profile_photo_visibility, 'hidden');
  assert.equal(user.avatar3d_id, null);
  sqlite.prepare(`INSERT INTO rank_history(id,captain_id,order_id,level,level_index,weighted_orders,created_at)
    VALUES ('rank-1','cap-1',NULL,'start',0,1,'2026-12-31')`).run();
  assert.equal(sqlite.prepare('PRAGMA foreign_key_check').all().length, 0);
  sqlite.close();
});

test('profile presentation validator is strict', () => {
  assert.deepEqual(domain.validateProfilePresentationInput({ profilePhotoVisibility: 'public' }),
    { ok: true, patch: { profilePhotoVisibility: 'public' } });
  assert.deepEqual(domain.validateProfilePresentationInput({ avatar3dId: null }),
    { ok: true, patch: { avatar3dId: null } });
  for (const bad of [null, [], {}, { profilePhotoVisibility: 'PUBLIC' },
    { avatar3dId: '' }, { avatar3dId: 'x'.repeat(65) }, { name: 'x' }]) {
    assert.equal(domain.validateProfilePresentationInput(bad).ok, false, JSON.stringify(bad));
  }
});

test('Node init widens a pre-0043 captain_documents CHECK preserving rows', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-p1-old-db-'));
  const dbPath = path.join(dir, 'old.sqlite');
  const old = new DatabaseSync(dbPath);
  old.exec(`CREATE TABLE captain_documents (
      id TEXT PRIMARY KEY, captain_id TEXT NOT NULL,
      document_type TEXT NOT NULL CHECK(document_type IN ('national_id','driving_license','vehicle_license','vehicle_photo','driver_operation_card','vehicle_operation_permit')),
      file_name TEXT, mime_type TEXT NOT NULL, size_bytes INTEGER NOT NULL, sha256 TEXT NOT NULL,
      data_url TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
      review_note TEXT, reviewed_by TEXT, reviewed_at TEXT, expires_at TEXT, superseded_at TEXT,
      image_width INTEGER, image_height INTEGER, image_destroyed_at TEXT, image_destroyed_reason TEXT,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    INSERT INTO captain_documents(id,captain_id,document_type,mime_type,size_bytes,sha256,data_url,status,created_at,updated_at)
    VALUES ('old-doc','cap-old','national_id','image/png',10,'abc','data:image/png;base64,AA==','approved','2026-12-31','2026-12-31');`);
  old.close();
  const server = createApp({ dbPath, allowDevAdminBootstrap: true });
  t.after(async () => { await new Promise((resolve) => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true }); });
  const sql = server.db.prepare(
    "SELECT sql FROM sqlite_master WHERE type='table' AND name='captain_documents'").get().sql;
  assert.ok(sql.includes('selfie_front') && sql.includes('profile_photo'), sql);
  assert.equal(server.db.prepare('SELECT status FROM captain_documents WHERE id=?').get('old-doc').status,
    'approved');
  server.db.prepare(`INSERT INTO users(id,role,name,phone,password_hash,created_at)
    VALUES ('cap-old','captain','كابتن قديم','01000000001','x','2026-12-31')`).run();
  server.db.prepare(`INSERT INTO captain_documents(id,captain_id,document_type,mime_type,size_bytes,sha256,data_url,status,created_at,updated_at)
    VALUES ('new-doc','cap-old','selfie_left','image/png',10,'def','data:image/png;base64,AA==','pending','2026-12-31','2026-12-31')`).run();
  const userCols = server.db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
  assert.ok(userCols.includes('profile_photo_visibility') && userCols.includes('avatar3d_id'));
  assert.ok(server.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='rank_history'").get());
});
