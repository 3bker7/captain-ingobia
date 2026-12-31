'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');

const root = path.join(__dirname, '..');
const now = '2026-12-31T00:00:00.000Z';

function seed(db, me, other, prefix) {
  db.exec('PRAGMA foreign_keys=ON');
  const orderId = `${prefix}-order`;
  db.prepare(`INSERT INTO orders(id,customer_id,captain_id,type,place_name,pickup_address,dropoff_address,details,purchase_estimate,proposed_fare,final_fare,passenger_name,passenger_phone,recipient_name,recipient_phone,status,created_at,updated_at,completed_at)
    VALUES(?,?,?,'purchase','مكان','أ','ب','طلب',100,50,50,'راكب خاص','01099999999','مستلم خاص','01088888888','completed',?,?,?)`)
    .run(orderId, me, other, now, now, now);
  db.prepare(`INSERT INTO offers(id,order_id,captain_id,kind,fare,status,idempotency_key,created_at,updated_at) VALUES(?,?,?,'accept',50,'accepted',?,?,?)`)
    .run(`${prefix}-offer`, orderId, other, `${prefix}-offer-key`, now, now);
  db.prepare(`INSERT INTO ratings(id,order_id,rater_id,ratee_id,stars,tags,comment,created_at) VALUES(?,?,?,?,5,'[]','جيد',?)`)
    .run(`${prefix}-rating`, orderId, me, other, now);
  db.prepare(`INSERT INTO complaints(id,order_id,reporter_id,against_id,category,details,status,created_at,updated_at) VALUES(?,?,?,?,?,'شكوى مفتوحة','open',?,?)`)
    .run(`${prefix}-complaint`, orderId, me, other, 'other', now, now);
  const insertNotification = db.prepare(`INSERT INTO notifications(id,user_id,title,body,order_id,is_read,created_at) VALUES(?,?, 'عنوان','نص',?,0,?)`);
  db.exec('BEGIN');
  for (let i = 0; i < 1005; i++) insertNotification.run(`${prefix}-notif-${i}`, me, orderId, now);
  db.exec('COMMIT');
  db.prepare(`INSERT INTO push_devices(id,user_id,provider,platform,token,token_hash,status,last_seen_at,created_at,updated_at)
    VALUES(?,?,'fcm','android','PUSH-TOKEN-SECRET','PUSH-HASH-SECRET','active',?,?,?)`).run(`${prefix}-device`, me, now, now, now);
  db.prepare(`INSERT INTO notification_deliveries(id,notification_id,user_id,device_id,channel,status,provider_message_id,attempts,last_error,created_at,updated_at)
    VALUES(?,?,?,?,'fcm','sent','PROVIDER-MSG-SECRET',1,'ERROR-SECRET',?,?)`).run(`${prefix}-delivery`, `${prefix}-notif-0`, me, `${prefix}-device`, now, now);
  db.prepare(`INSERT INTO auth_identities(provider,subject,user_id,email,created_at,updated_at) VALUES('google','SUBJECT-SECRET',?,'me@example.test',?,?)`).run(me, now, now);
  db.prepare(`INSERT INTO point_purchases(id,captain_id,points,amount,status,payment_reference,provider,provider_checkout_id,checkout_url,created_at,updated_at)
    VALUES(?,?,5,25,'pending','PAY-REF-SECRET','manual','CHECKOUT-SECRET','https://secret.example',?,?)`).run(`${prefix}-purchase`, me, now, now);
  db.prepare(`INSERT INTO point_wallets(captain_id,balance) VALUES(?,3) ON CONFLICT(captain_id) DO UPDATE SET balance=3`).run(me);
  db.prepare(`UPDATE users SET fare_credit_balance=10,fee_exempt_orders=2,name=? WHERE id=?`).run(' \t=HYPERLINK("x")', me);
  db.prepare(`INSERT INTO delivery_confirmation_codes(id,order_id,customer_id,captain_id,code_hash,code_salt,hash_algo,code_ciphertext,status,expires_at,created_at,updated_at)
    VALUES(?,?,?,?, 'HASH-SECRET','SALT-SECRET','hmac','CIPHER-SECRET','consumed',?,?,?)`).run(`${prefix}-code`, orderId, me, other, now, now, now);
  db.prepare(`INSERT INTO captain_documents(id,captain_id,document_type,file_name,mime_type,size_bytes,sha256,data_url,status,created_at,updated_at)
    VALUES(?,?,'national_id','id.png','image/png',10,'abc','data:image/png;base64,DOC-SECRET','pending',?,?)`).run(`${prefix}-doc`, me, now, now);
  db.prepare(`INSERT INTO negotiation_usage(captain_id,date_key,free_used,paid_used) VALUES(?,'2026-12-31',1,0)`).run(me);
  db.prepare(`INSERT INTO referral_rewards(id,referrer_id,referred_id,exempt_orders,status,created_at) VALUES(?,?,?,15,'granted',?)`).run(`${prefix}-ref`, other, me, now);
  return orderId;
}

function assertExport(result, other) {
  assert.equal(result.status, 200, JSON.stringify(result.data).slice(0, 500));
  assert.equal(result.headers.get('cache-control'), 'no-store');
  assert.equal(result.data.exportMeta.complete, true);
  assert.equal(result.data.exportMeta.truncated, false);
  assert.ok(result.data.notifications.length >= 1005, 'pagination returns beyond first 1000');
  assert.equal(result.data.exportMeta.counts.notifications, result.data.notifications.length);
  for (const key of ['authIdentities','sessions','pointPurchases','negotiationUsage','referralRewards','safetyViolations','fraudFlags','deliveryConfirmationCodes','pushDevices','notificationDeliveries','auditLog','balances']) {
    assert.ok(key in result.data, `missing ${key}`);
  }
  assert.equal(result.data.orders[0].captain.isSelf, false);
  assert.equal(result.data.orders[0].captain.name, undefined);
  assert.equal(result.data.complaints[0].direction, 'reported_by_me');
  assert.equal(result.data.ratings[0].direction, 'given_by_me');
  const text = JSON.stringify(result.data);
  for (const secret of [other.id, other.name, other.phone, other.plate, 'PUSH-TOKEN-SECRET','PUSH-HASH-SECRET','PROVIDER-MSG-SECRET','ERROR-SECRET','SUBJECT-SECRET','PAY-REF-SECRET','CHECKOUT-SECRET','HASH-SECRET','SALT-SECRET','CIPHER-SECRET','DOC-SECRET']) {
    assert.equal(text.includes(secret), false, `export leaked ${secret}`);
  }
}

async function assertGuardsThenDelete(req, token, db, me, prefix) {
  let result = await req('/api/me/delete-account', { method: 'POST', token, body: { confirmation: 'حذف حسابي' } });
  assert.equal(result.status, 409, JSON.stringify(result.data));
  assert.deepEqual(result.data.blockers.map((b) => b.code), ['open_complaint','pending_point_purchase','positive_balance']);
  db.prepare(`UPDATE complaints SET status='resolved' WHERE id=?`).run(`${prefix}-complaint`);
  db.prepare(`UPDATE point_purchases SET status='rejected' WHERE id=?`).run(`${prefix}-purchase`);
  db.prepare(`UPDATE users SET fare_credit_balance=0,fee_exempt_orders=0 WHERE id=?`).run(me);
  db.prepare(`UPDATE point_wallets SET balance=0 WHERE captain_id=?`).run(me);
  result = await req('/api/me/delete-account', { method: 'POST', token, body: { confirmation: 'حذف حسابي' } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  for (const [table, column] of [['notification_deliveries','user_id'],['notifications','user_id'],['push_devices','user_id'],['sessions','user_id'],['auth_identities','user_id'],['captain_documents','captain_id']]) {
    assert.equal(db.prepare(`SELECT COUNT(*) c FROM ${table} WHERE ${column}=?`).get(me).c, 0, `${table} not deleted`);
  }
  assert.equal(db.prepare('SELECT status FROM users WHERE id=?').get(me).status, 'deleted');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
}

test('Node account export completeness/privacy, deletion guards/FK order, CSV whitespace-control injection', async () => {
  const dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-export-')), 'test.sqlite');
  const server = createApp({ dbPath, allowDevAdminBootstrap: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await fetch(`${base}${pathname}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await response.text(); let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: response.status, headers: response.headers, data, text };
  };
  try {
    const admin = await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } });
    const me = await req('/api/auth/register', { method: 'POST', body: { role: 'customer', name: 'أنا', phone: '01012345678', password: 'password123', gender: 'male' } });
    const other = await req('/api/auth/register', { method: 'POST', body: { role: 'captain', name: 'كابتن سري جدا', phone: '01087654321', password: 'password123', gender: 'male', vehicleType: 'taxi', vehiclePlate: 'سر 999' } });
    assert.equal(me.status, 201, JSON.stringify(me.data)); assert.equal(other.status, 201, JSON.stringify(other.data));
    const db = new DatabaseSync(dbPath);
    seed(db, me.data.user.id, other.data.user.id, 'node');
    const exported = await req('/api/me/export', { token: me.data.token });
    assertExport(exported, { id: other.data.user.id, name: 'كابتن سري جدا', phone: '01087654321', plate: 'سر 999' });
    const csv = await req('/api/admin/export/users.csv', { token: admin.data.token });
    assert.equal(csv.status, 200); assert.equal(csv.headers.get('cache-control'), 'no-store');
    assert.ok(csv.text.includes(`"' \t=HYPERLINK`), 'CSV formula after whitespace/tab is neutralized');
    await assertGuardsThenDelete(req, me.data.token, db, me.data.user.id, 'node');
    db.close();
  } finally { await new Promise((resolve) => server.close(resolve)); }
});

test('Worker account export completeness/privacy, deletion guards/FK order, CSV/no-store', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker', 'schema.sql'), 'utf8'));
  const prepare = (sql) => {
    let params = [];
    const statement = {
      bind(...values) { params = values.map((v) => v === undefined ? null : v); return statement; },
      async first() { return sqlite.prepare(sql).get(...params) || null; },
      async all() { return { results: sqlite.prepare(sql).all(...params) }; },
      async run() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
      _runSync() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
    };
    return statement;
  };
  const db = { prepare, async batch(statements) {
    sqlite.exec('BEGIN IMMEDIATE');
    try { const out = statements.map((s) => s._runSync()); sqlite.exec('COMMIT'); return out; }
    catch (error) { sqlite.exec('ROLLBACK'); throw error; }
  } };
  const worker = await import('../worker/src/index.js');
  const env = { DB: db, ADMIN_EMAIL: 'admin@export.test', ADMIN_PASSWORD: 'admin-password-123' };
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method, headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }), env);
    const text = await response.text(); let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: response.status, headers: response.headers, data, text };
  };
  const admin = await req('/api/auth/login', { method: 'POST', body: { identifier: 'admin@export.test', password: 'admin-password-123' } });
  const me = await req('/api/auth/register', { method: 'POST', body: { role: 'customer', name: 'أنا', phone: '01112345678', password: 'password123', gender: 'male' } });
  const other = await req('/api/auth/register', { method: 'POST', body: { role: 'captain', name: 'كابتن سري جدا', phone: '01187654321', password: 'password123', gender: 'male', vehicleType: 'taxi', vehiclePlate: 'سر 999' } });
  assert.equal(me.status, 201, JSON.stringify(me.data)); assert.equal(other.status, 201, JSON.stringify(other.data));
  seed(sqlite, me.data.user.id, other.data.user.id, 'worker');
  const exported = await req('/api/me/export', { token: me.data.token });
  assertExport(exported, { id: other.data.user.id, name: 'كابتن سري جدا', phone: '01187654321', plate: 'سر 999' });
  const csv = await req('/api/admin/export/users.csv', { token: admin.data.token });
  assert.equal(csv.status, 200); assert.equal(csv.headers.get('cache-control'), 'no-store');
  assert.ok(csv.text.includes(`"' \t=HYPERLINK`), 'Worker CSV formula after whitespace/tab is neutralized');
  await assertGuardsThenDelete(req, me.data.token, sqlite, me.data.user.id, 'worker');
  sqlite.close();
});
