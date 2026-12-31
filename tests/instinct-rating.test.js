'use strict';
// Instinct post-order rating proposal, inspected: the blind window stays
// 7 days from completion (48 hours rejected), rating is once per party
// per order with a permanent no-nag «مش دلوقتي» skip on the device, star
// choices carry a spoken description, and an abusive comment (or one with
// a phone/email/link) is filtered before storage — stars still count,
// the filtered text is never stored, audited or returned.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const domain = require('../src/domain');
const { createApp } = require('../src/server');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
let seq = 99000000;
const phone = () => `010${String(seq++).slice(-8)}`;

function fakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(read('worker/schema.sql'));
  const prepare = (sql) => {
    let params = [];
    const statement = {
      bind(...values) { params = values.map((v) => (v === undefined ? null : v)); return statement; },
      async first() { return sqlite.prepare(sql).get(...params) || null; },
      async all() { return { results: sqlite.prepare(sql).all(...params) }; },
      async run() {
        const r = sqlite.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(r.changes || 0) } };
      },
      _runSync() {
        const r = sqlite.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(r.changes || 0) } };
      },
    };
    return statement;
  };
  return { sqlite, prepare, async batch(list) {
    sqlite.exec('BEGIN IMMEDIATE');
    try {
      const results = list.map((s) => s._runSync());
      sqlite.exec('COMMIT');
      return results;
    } catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  } };
}

async function setup(kind, t) {
  let req; let sqlite;
  if (kind === 'node') {
    const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(async () => { await new Promise((r) => server.close(r)); });
    const base = `http://127.0.0.1:${server.address().port}`;
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const res = await fetch(base + pathname, {
        method,
        headers: { 'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: res.status, data: await res.json().catch(() => ({})) };
    };
    sqlite = server.db;
  } else {
    const worker = await import('../worker/src/index.js');
    const db = fakeD1();
    sqlite = db.sqlite;
    const env = { DB: db, ADMIN_EMAIL: 'admin@rating2.test', ADMIN_PASSWORD: 'admin-password-123' };
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const res = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
        method,
        headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      }), env);
      return { status: res.status, data: await res.json().catch(() => ({})) };
    };
  }
  const register = async (role, extra = {}) => {
    const r = await req('/api/auth/register', {
      method: 'POST',
      body: { role, name: `${role} rating2`, phone: phone(), password: 'password123', gender: 'male', ...extra },
    });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  };
  return { req, sqlite, register };
}

async function scenario(kind, t) {
  const { req, sqlite, register } = await setup(kind, t);
  const customer = await register('customer');
  const captain = await register('captain', { vehicleType: 'taxi', vehiclePlate: 'أ ب ج 123' });
  const completedAt = new Date(Date.now() - 86400000).toISOString();
  const orderId = `${kind}-instinct-rating`;
  sqlite.prepare(`INSERT INTO orders(id,customer_id,captain_id,type,place_name,pickup_address,dropoff_address,
      details,purchase_estimate,proposed_fare,final_fare,status,created_at,updated_at,completed_at)
    VALUES(?,?,?,'purchase','محل','أ','ب','غرض',100,50,50,'completed',?,?,?)`)
    .run(orderId, customer.user.id, captain.user.id, completedAt, completedAt, completedAt);

  const abusive = 'تعامل شرموطة كلمني 01001234567';
  const first = await req(`/api/orders/${orderId}/rating`, {
    method: 'POST', token: customer.token, body: { stars: 1, comment: abusive },
  });
  assert.equal(first.status, 201, JSON.stringify(first.data));
  assert.equal(first.data.commentFiltered, true, kind);
  const stored = sqlite.prepare('SELECT stars,comment FROM ratings WHERE order_id=?').get(orderId);
  assert.equal(stored.stars, 1, kind);
  assert.equal(stored.comment, null, kind);
  const audit = sqlite.prepare(`SELECT metadata FROM audit_log WHERE entity='rating' AND entity_id=?`).get(orderId);
  assert.equal(String(audit.metadata).includes('شرموطة'), false, kind);
  assert.equal(String(audit.metadata).includes('01001234567'), false, kind);
  assert.match(String(audit.metadata), /commentFiltered/, kind);

  // Once only: a second rating for the same order is refused.
  const duplicate = await req(`/api/orders/${orderId}/rating`, {
    method: 'POST', token: customer.token, body: { stars: 5, comment: 'كويس' },
  });
  assert.equal(duplicate.status, 409, kind);

  // A clean comment from the other party is kept as written.
  const second = await req(`/api/orders/${orderId}/rating`, {
    method: 'POST', token: captain.token, body: { stars: 4, comment: 'تعامل محترم وواضح' },
  });
  assert.equal(second.status, 201, JSON.stringify(second.data));
  assert.equal(second.data.commentFiltered, false, kind);
  const kept = sqlite.prepare('SELECT comment FROM ratings WHERE order_id=? AND rater_id=?')
    .get(orderId, captain.user.id);
  assert.equal(kept.comment, 'تعامل محترم وواضح', kind);
}

test('rating domain: 7 days kept, 48 hours rejected, abusive comment filtered', () => {
  const completed = '2026-12-24T10:00:00.000Z';
  assert.equal(domain.RATING_WINDOW_DAYS, 7);
  // At +48h a lone rating is still blind; it reveals at +7 days or when
  // both parties have rated.
  assert.equal(domain.isRatingRevealed(completed, 1, new Date('2026-12-26T10:00:00.000Z')), false);
  assert.equal(domain.isRatingRevealed(completed, 1, new Date('2026-12-31T10:00:00.000Z')), true);
  for (const comment of ['تعامل شرموطة', 'ششرموووطة', 'fuck this', 'كلمني 01001234567',
    'كلمني ٠١٠٠١٢٣٤٥٦٧', 'ابعتلي على a@b.com', 'زور www.example.com',
    'كلمني 0100.123.4567', 'حسابي @captain_private', 'ابعتلي a (at) b (dot) com']) {
    const r = domain.validateRatingInput({ stars: 2, comment });
    assert.equal(r.ok, true, comment);
    assert.equal(r.comment, null, comment);
    assert.equal(r.commentFiltered, true, comment);
  }
  const clean = domain.validateRatingInput({ stars: 5, comment: 'تعامل محترم ووصل في معاده' });
  assert.equal(clean.comment, 'تعامل محترم ووصل في معاده');
  assert.equal(clean.commentFiltered, false);
});

test('Node rating: filtered comment dropped, once only, clean comment kept', async (t) => {
  await scenario('node', t);
});

test('Worker rating: filtered comment dropped, once only, clean comment kept', async (t) => {
  await scenario('worker', t);
});

test('rating UI: no-nag skip, spoken star descriptions, no discount/priority promise', () => {
  const app = read('public/app.js');
  const form = app.slice(app.indexOf('function ratingComplaintForms(order)'),
    app.indexOf('function orderCard(order'));
  assert.match(form, /data-action="skip-rating"/);
  assert.match(form, /مش دلوقتي/);
  assert.match(form, /مش هنسألك تاني على الأوردر ده/);
  assert.match(form, /ratingSkipped\(order\.id\)/);
  for (const label of ['5 من 5 — ممتاز', '4 من 5 — كويس', '3 من 5 — مقبول',
    '2 من 5 — ضعيف', '1 من 5 — سيء']) {
    assert.ok(form.includes(label), label);
  }
  assert.match(form, /7 أيام/);
  assert.doesNotMatch(form, /48 ساعة|٤٨ ساعة/);
  assert.match(form, /مش مربوط بخصم ولا أولوية/);
  assert.match(form, /التعليق المسيء أو اللي فيه رقم تليفون أو بيانات تواصل مش هيتنشر/);
  assert.match(form, /اسم اللي قيّم مش بيظهر للطرف التاني/);
  assert.match(form, /في مشكلة أو إساءة؟ بلّغ هنا/);
  assert.match(form, /value="abuse">تعامل مسيء/);
  // Skip is account-tied on the device, like the marketing hide.
  assert.match(app, /ingobia_rating_skip_\$\{state\.user\?\.\id/);
  assert.match(app, /action === 'skip-rating'/);
  // No rating-for-discount or rating-for-priority promise anywhere in UI.
  assert.doesNotMatch(app, /قيّم عشان تاخد خصم|تقييمك بيأثر على ترتيبك|قيّم كمان مرة/);
  assert.match(app, /التعليق ده مش هيتنشر/);
});
