'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const domain = require('../src/domain');

const root = path.join(__dirname, '..');
let server; let base; let seq = 71000000;
const phone = () => `010${String(seq++).padStart(8, '0')}`;
async function req(pathname, { method = 'GET', token, body } = {}) {
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: response.status, data, text };
}
async function register(role, name) {
  const result = await req('/api/auth/register', { method: 'POST', body: {
    role, name, phone: phone(), password: 'password123', gender: 'male',
    ...(role === 'captain' ? { vehicleType: 'taxi', vehiclePlate: 'أ ب ج 456' } : {}),
  } });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result.data;
}
const orderBody = {
  type: 'purchase', placeName: 'صيدلية', pickupAddress: 'الزقازيق', dropoffAddress: 'البيت',
  details: 'دواء', purchaseEstimate: 100, proposedFare: 50,
};

test.before(async () => {
  const dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ingobia-consent-')), 'test.sqlite');
  server = createApp({ dbPath, allowDevAdminBootstrap: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => { await new Promise((resolve) => server.close(resolve)); });

test('Node legal-consent gate blocks service use, keeps rights/exit paths open', async () => {
  const customer = await register('customer', 'عميل موافقة');
  let result = await req('/api/orders', { method: 'POST', token: customer.token, body: orderBody });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  const orderId = result.data.order.id;

  // Simulate a terms update the account has not accepted yet.
  server.db.prepare("UPDATE consent_records SET version='2026-12-30.1' WHERE user_id=? AND document='customerTerms'")
    .run(customer.user.id);

  result = await req('/api/orders', { method: 'POST', token: customer.token, body: orderBody });
  assert.equal(result.status, 403, JSON.stringify(result.data));
  assert.equal(result.data.code, 'legal_consent_required');
  assert.deepEqual(result.data.consent.missing, ['customerTerms']);
  assert.equal(result.data.consent.needsConsent, true);

  result = await req('/api/me/addresses', { method: 'POST', token: customer.token, body: {
    label: 'البيت', kind: 'home', address: 'شارع الاختبار', isDefault: true,
  } });
  assert.equal(result.status, 403);
  assert.equal(result.data.code, 'legal_consent_required');

  // Reading the terms/account, export and support stay open.
  result = await req('/api/me', { token: customer.token });
  assert.equal(result.status, 200);
  assert.equal(result.data.user.consent.needsConsent, true);
  result = await req('/api/config');
  assert.equal(result.status, 200);
  assert.equal(result.data.legalDocuments.customerTerms.version, domain.LEGAL_DOCUMENTS.customerTerms.version);
  result = await req('/api/me/export', { token: customer.token });
  assert.equal(result.status, 200, JSON.stringify(result.data).slice(0, 200));
  result = await req('/api/support/threads', { method: 'POST', token: customer.token,
    body: { subject: 'سؤال عن البنود', body: 'محتاج أفهم التحديث قبل الموافقة' } });
  assert.equal(result.status, 201, JSON.stringify(result.data));

  // Exiting an active order stays open; deletion reaches its own blockers
  // (open support thread), proving the consent gate did not intercept it.
  result = await req(`/api/orders/${orderId}/cancel`, { method: 'POST', token: customer.token,
    body: { reason: 'مش هكمل الطلب دلوقتي' } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  result = await req('/api/me/delete-account', { method: 'POST', token: customer.token,
    body: { confirmation: 'حذف حسابي' } });
  assert.equal(result.status, 409, JSON.stringify(result.data));
  assert.equal(result.data.code, 'open_support_thread');
  assert.ok(result.data.blockers.some((b) => b.code === 'open_support_thread'));

  // Consenting to the current versions reopens service use.
  const versions = Object.fromEntries(
    Object.entries(domain.LEGAL_DOCUMENTS).map(([k, v]) => [k, v.version]));
  result = await req('/api/me/consent', { method: 'POST', token: customer.token, body: { versions } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.equal(result.data.consent.needsConsent, false);
  result = await req('/api/orders', { method: 'POST', token: customer.token, body: orderBody });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  const secondOrderId = result.data.order.id;

  // Rollback safety: a newer-version record on top of an accepted current
  // version must not gate the account forever (re-accepting inserts
  // nothing under UNIQUE user/document/version).
  server.db.prepare('INSERT INTO consent_records VALUES(?,?,?,?,?,?)')
    .run('con-future-terms', customer.user.id, 'customerTerms', '2999-01-01.1', 'profile', new Date(Date.now() + 60000).toISOString());
  result = await req('/api/me', { token: customer.token });
  assert.equal(result.data.user.consent.needsConsent, false);
  result = await req('/api/orders', { method: 'POST', token: customer.token, body: orderBody });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  server.db.prepare("DELETE FROM orders WHERE id=?").run(result.data.order.id);
  server.db.prepare("DELETE FROM consent_records WHERE id='con-future-terms'").run();

  // Captain guide gate + disputed order cannot ordinary-cancel.
  const captain = await register('captain', 'كابتن موافقة');
  server.db.prepare("UPDATE consent_records SET version='2026-12-30.1' WHERE user_id=? AND document='captainGuide'")
    .run(captain.user.id);
  result = await req(`/api/orders/${secondOrderId}/offers`, { method: 'POST', token: captain.token,
    body: { fare: 50, kind: 'accept' } });
  assert.equal(result.status, 403, JSON.stringify(result.data));
  assert.equal(result.data.code, 'legal_consent_required');
  assert.deepEqual(result.data.consent.missing, ['captainGuide']);

  server.db.prepare("UPDATE orders SET captain_id=?, status='captain_selected' WHERE id=?")
    .run(captain.user.id, secondOrderId);
  result = await req(`/api/orders/${secondOrderId}/dispute`, { method: 'POST', token: customer.token,
    body: { reason: 'مشكلة في تنفيذ الطلب' } });
  assert.equal(result.status, 200, JSON.stringify(result.data).slice(0, 300));
  result = await req(`/api/orders/${secondOrderId}/cancel`, { method: 'POST', token: customer.token,
    body: { reason: 'عايز ألغي رغم النزاع' } });
  assert.equal(result.status, 409, JSON.stringify(result.data));
  assert.match(result.data.error, /نزاع مفتوح/);
});

test('Worker legal-consent gate parity with fake D1', async () => {
  const schema = fs.readFileSync(path.join(root, 'worker', 'schema.sql'), 'utf8');
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(schema);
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
  const env = { DB: db, ADMIN_EMAIL: 'admin@consent.test', ADMIN_PASSWORD: 'admin-password-123' };
  async function wreq(pathname, { method = 'GET', token, body } = {}) {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method,
      headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }), env);
    const text = await response.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: response.status, data, text };
  }

  const customer = await wreq('/api/auth/register', { method: 'POST', body: {
    role: 'customer', name: 'عميل Worker موافقة', phone: '01233333333', password: 'password123', gender: 'female',
  } });
  assert.equal(customer.status, 201, JSON.stringify(customer.data));
  sqlite.prepare("UPDATE consent_records SET version='2026-12-30.1' WHERE user_id=? AND document='customerTerms'")
    .run(customer.data.user.id);

  let result = await wreq('/api/orders', { method: 'POST', token: customer.data.token, body: orderBody });
  assert.equal(result.status, 403, JSON.stringify(result.data));
  assert.equal(result.data.code, 'legal_consent_required');
  assert.deepEqual(result.data.consent.missing, ['customerTerms']);

  result = await wreq('/api/me/export', { token: customer.data.token });
  assert.equal(result.status, 200, JSON.stringify(result.data).slice(0, 200));

  const versions = Object.fromEntries(
    Object.entries(worker.LEGAL_DOCUMENTS).map(([k, v]) => [k, v.version]));
  result = await wreq('/api/me/consent', { method: 'POST', token: customer.data.token, body: { versions } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.equal(result.data.consent.needsConsent, false);
  result = await wreq('/api/orders', { method: 'POST', token: customer.data.token, body: orderBody });
  assert.equal(result.status, 201, JSON.stringify(result.data));

  // Deletion is exempt from the gate even with stale consent.
  const second = await wreq('/api/auth/register', { method: 'POST', body: {
    role: 'customer', name: 'عميل حذف Worker', phone: '01244444444', password: 'password123', gender: 'male',
  } });
  assert.equal(second.status, 201, JSON.stringify(second.data));
  sqlite.prepare("DELETE FROM consent_records WHERE user_id=?").run(second.data.user.id);
  result = await wreq('/api/me/delete-account', { method: 'POST', token: second.data.token,
    body: { confirmation: 'حذف حسابي' } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  sqlite.close();
});

test('legal copy: deletion blockers, cancellation stages, captain documents', async () => {
  const app = fs.readFileSync(path.join(root, 'public', 'app.js'), 'utf8');
  for (const copy of [
    // every deletionBlockers code is named on the deletion page/card
    'طلب نشط أو نزاع مفتوح', 'شكوى مفتوحة', 'محادثة دعم لم تُغلق بعد',
    'عملية شراء نقاط معلقة أو متنازع عليها',
    'رصيد أجرة، أو نقاط تفاوض، أو إعفاءات رسوم متبقية',
    // cancellation stages matching the server, no invented amounts
    'الإلغاء حسب مرحلة الطلب', 'قبل اختيار كابتن',
    'بعد اختيار الكابتن وقبل الشراء أو الاستلام أو ركوب الراكب',
    'بعد الشراء أو الاستلام أو ركوب الراكب', 'لا يوجد إلغاء عادي',
    'طلب متنازع عليه', 'لا تخصم مبلغ إلغاء تلقائيًا',
    'عدم حضور العميل أو الكابتن',
    // captain documents named + responsibility
    'بطاقة الهوية: وجه وظهر', 'صور شخصية: وجه وجانبين', 'رخصة القيادة ورخصة الوسيلة وصورة الوسيلة',
    'اعتماد المنصة ليس بديلًا عن أي ترخيص أو تأمين يطلبه القانون',
    // gate error adopts consent state in the UI
    'legal_consent_required',
    // promise = implementation (legal-texts audit 2026-12-31)
    'ولا يراهم إلا صاحب الحساب', 'رصيد قائم أو قادم أو مبلغ مستحق',
    'لا تُفعّل أجرة أعلى من 200 جنيه', 'رصيد أجرة الكوبون',
    'أقل من 50 جنيهًا', 'أقل من 101 جنيه', 'مش بترجع لو العميل رفض العرض',
    'الفرق عليك ولا يُضاف على العميل', 'الطلبات الجديدة هتتوقف',
    'لو رفع صور المستندات مش متاح في حسابك',
  ]) assert.ok(app.includes(copy), `missing legal copy: ${copy}`);
  assert.equal(domain.LEGAL_DOCUMENTS.privacy.version, '2026-12-31.1');
  assert.equal(domain.LEGAL_DOCUMENTS.customerTerms.version, '2027-01-02.1');
  assert.equal(domain.LEGAL_DOCUMENTS.captainGuide.version, '2027-01-02.2');
  const worker = await import('../worker/src/index.js');
  assert.deepEqual(worker.LEGAL_DOCUMENTS, domain.LEGAL_DOCUMENTS);
});
