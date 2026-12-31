'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');

// Cancel/dispute audit: party cancel stops after purchase; staff with
// orders.manage can freeze via dispute instead of cancelling around the
// money question; no payer/settlement is invented. Complaint SLA is
// reply-or-resolve, so a first response does not hide an overdue decision.

function fakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8'));
  const prepare = (sql) => {
    let params = [];
    const st = {
      bind(...v) { params = v.map((x) => (x === undefined ? null : x)); return st; },
      async first() { return sqlite.prepare(sql).get(...params) || null; },
      async all() { return { results: sqlite.prepare(sql).all(...params) }; },
      async run() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
      _runSync() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
    };
    return st;
  };
  return { sqlite, prepare, async batch(list) {
    sqlite.exec('BEGIN IMMEDIATE');
    try { const r = list.map((s) => s._runSync()); sqlite.exec('COMMIT'); return r; }
    catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  } };
}

async function setup(kind, t) {
  if (kind === 'node') {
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
    const admin = (await req('/api/auth/login', { method: 'POST',
      body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } })).data;
    return { req, admin, sqlite: server.db,
      check: (nowMs) => server.checkObservabilityInvariants(nowMs) };
  }
  const worker = await import('../worker/src/index.js');
  const db = fakeD1();
  const env = { DB: db, ADMIN_EMAIL: 'admin@cancel-dispute.test', ADMIN_PASSWORD: 'admin-password-123' };
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method, headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
        ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined }), env);
    return { status: response.status, data: await response.json().catch(() => ({})) };
  };
  const admin = (await req('/api/auth/login', { method: 'POST',
    body: { identifier: 'admin@cancel-dispute.test', password: 'admin-password-123' } })).data;
  return { req, admin, sqlite: db.sqlite,
    check: (nowMs) => worker.processObservabilityInvariants(env, nowMs) };
}

for (const kind of ['node', 'worker']) {
  test(`${kind}: staff dispute freezes purchased order; decision notifies both; SLA overdue after first response`, async (t) => {
    const s = await setup(kind, t);
    let seq = kind === 'node' ? 51000000 : 52000000;
    const phone = () => `012${String(seq++).padStart(8, '0')}`;
    async function register(role, name) {
      const result = await s.req('/api/auth/register', { method: 'POST', body: {
        role, name, phone: phone(), password: 'password123', gender: 'male',
        ...(role === 'captain' ? { vehicleType: 'taxi', vehiclePlate: 'أ ب ج 123' } : {}),
      } });
      assert.equal(result.status, 201, JSON.stringify(result.data));
      return result.data;
    }
    const customer = await register('customer', 'عميل نزاع');
    const captain = await register('captain', 'كابتن نزاع');
    s.sqlite.prepare("UPDATE users SET verification_status='verified' WHERE id=?").run(captain.user.id);
    const created = await s.req('/api/orders', { method: 'POST', token: customer.token, body: {
      type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب',
      details: 'طلب شراء', purchaseEstimate: 120, proposedFare: 50,
    } });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const orderId = created.data.order.id;
    const offer = await s.req(`/api/orders/${orderId}/offers`, { method: 'POST', token: captain.token,
      body: { kind: 'accept', idempotencyKey: `cd-${orderId}` } });
    assert.equal(offer.status, 201, JSON.stringify(offer.data));
    assert.equal((await s.req(`/api/orders/${orderId}/accept-offer`, { method: 'POST',
      token: customer.token, body: { offerId: offer.data.offer.id } })).status, 200);
    const stamp = new Date().toISOString();
    s.sqlite.prepare(`UPDATE orders SET status='purchased_or_received', actual_purchase_amount=120,
      price_approval_status='approved', updated_at=? WHERE id=?`).run(stamp, orderId);
    s.sqlite.prepare(`INSERT INTO delivery_confirmation_codes
      (id,order_id,customer_id,captain_id,code_hash,code_salt,hash_algo,code_ciphertext,status,attempts,max_attempts,expires_at,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,NULL,'active',0,5,?,?,?)`)
      .run(`dcc_cd_${kind}`, orderId, customer.user.id, captain.user.id, 'hash', 'salt',
        'hmac-sha256', new Date(Date.now() + 1800000).toISOString(), stamp, stamp);

    // Ordinary party cancel is closed after purchase.
    let result = await s.req(`/api/orders/${orderId}/cancel`, { method: 'POST', token: customer.token,
      body: { reason: 'غيّرت رأيي بعد الشراء', category: 'changed_mind' } });
    assert.equal(result.status, 409, JSON.stringify(result.data));

    // Staff freeze instead of direct cancel; no trust incident, no ledger.
    result = await s.req(`/api/admin/power/orders/${orderId}/action`, { method: 'POST',
      token: s.admin.token, body: { action: 'dispute', reason: 'خلاف على مبلغ الشراء يحتاج مراجعة' } });
    assert.equal(result.status, 200, JSON.stringify(result.data));
    assert.ok(result.data.complaintId);
    let row = s.sqlite.prepare('SELECT * FROM orders WHERE id=?').get(orderId);
    assert.equal(row.status, 'disputed');
    assert.equal(row.pre_dispute_status, 'purchased_or_received');
    const complaint = s.sqlite.prepare('SELECT * FROM complaints WHERE id=?').get(result.data.complaintId);
    assert.equal(complaint.reporter_id, s.admin.user.id);
    assert.equal(complaint.against_id, null);
    assert.equal(complaint.category, 'dispute');
    assert.ok(complaint.sla_due_at > complaint.created_at);
    assert.equal(s.sqlite.prepare('SELECT COUNT(*) c FROM trust_incidents WHERE complaint_id=?')
      .get(complaint.id).c, 0, 'staff review alone accuses neither party');
    assert.equal(s.sqlite.prepare('SELECT status FROM delivery_confirmation_codes WHERE order_id=?')
      .get(orderId).status, 'frozen');
    assert.equal(s.sqlite.prepare('SELECT COUNT(*) c FROM ledger WHERE order_id=?').get(orderId).c, 0,
      'opening dispute invents no settlement');
    for (const uid of [customer.user.id, captain.user.id]) {
      assert.equal(s.sqlite.prepare("SELECT COUNT(*) c FROM notifications WHERE user_id=? AND title='اتفتح نزاع على طلبك'")
        .get(uid).c, 1);
    }
    const openAudit = JSON.parse(s.sqlite.prepare(
      "SELECT metadata FROM audit_log WHERE entity_id=? AND action='power_dispute'").get(orderId).metadata);
    assert.equal(openAudit.actualPurchaseAmount, 120);
    assert.equal(openAudit.finalFare, 50);

    result = await s.req(`/api/admin/power/orders/${orderId}/action`, { method: 'POST',
      token: s.admin.token, body: { action: 'dispute', reason: 'نزاع مكرر' } });
    assert.equal(result.status, 409);
    assert.equal(s.sqlite.prepare("SELECT COUNT(*) c FROM complaints WHERE order_id=? AND category='dispute'")
      .get(orderId).c, 1);

    // Written decision + explicit outcome; both parties notified once.
    result = await s.req(`/api/admin/complaints/${complaint.id}/status`, { method: 'POST',
      token: s.admin.token, body: { status: 'resolved', outcome: 'cancel',
        note: 'ثبت أن الشراء لم يطابق الطلب، فيُلغى الطلب وتُراجع التسوية من السجلات' } });
    assert.equal(result.status, 200, JSON.stringify(result.data));
    row = s.sqlite.prepare('SELECT * FROM orders WHERE id=?').get(orderId);
    assert.equal(row.status, 'cancelled');
    assert.equal(s.sqlite.prepare('SELECT COUNT(*) c FROM ledger WHERE order_id=?').get(orderId).c, 0,
      'decision records outcome without inventing who pays');
    for (const uid of [customer.user.id, captain.user.id]) {
      assert.equal(s.sqlite.prepare("SELECT COUNT(*) c FROM notifications WHERE user_id=? AND title='قرار الإدارة في الشكوى'")
        .get(uid).c, 1);
    }
    const decisionAudit = JSON.parse(s.sqlite.prepare(
      "SELECT metadata FROM audit_log WHERE entity_id=? AND action='dispute_resolved'").get(orderId).metadata);
    assert.equal(decisionAudit.actualPurchaseAmount, 120);
    assert.equal(decisionAudit.fromStatus, 'purchased_or_received');
    assert.match(decisionAudit.note, /ثبت/);

    // SLA target is reply OR resolve: first response alone must not hide
    // an unresolved complaint past its due time from observability.
    const nowMs = Date.now();
    const old = new Date(nowMs - 4 * 86400000).toISOString();
    const due = new Date(nowMs - 86400000).toISOString();
    s.sqlite.prepare(`INSERT INTO complaints(id,order_id,reporter_id,against_id,category,details,status,
      sla_due_at,first_response_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)`)
      .run(`cmp_sla_${kind}`, null, customer.user.id, captain.user.id, 'quality',
        'شكوى ردينا عليها ولسه ما اتحسمتش', 'reviewing', due, old, old, old);
    const metrics = await s.check(nowMs);
    assert.ok(metrics.metrics.complaintSlaOverdue >= 1, JSON.stringify(metrics));
    assert.ok(metrics.violations.includes('complaint_sla_overdue'));
  });
}

for (const kind of ['node', 'worker']) {
  test(`${kind} cancel/dispute: strict types, terminal decision immutable, money frozen while disputed`, async (t) => {
    const s = await setup(kind, t);
    let seq = kind === 'node' ? 53000000 : 54000000;
    const register = async (role, name) => {
      const phone = `012${String(seq++).padStart(8, '0')}`;
      const result = await s.req('/api/auth/register', { method: 'POST', body: {
        role, name, phone, password: 'password123', gender: 'male',
        ...(role === 'captain' ? { vehicleType: 'taxi', vehiclePlate: 'أ ب ج 123' } : {}) } });
      assert.equal(result.status, 201, JSON.stringify(result.data));
      return { ...result.data, phone };
    };
    const customer = await register('customer', 'عميل إلغاء');
    const captain = await register('captain', 'كابتن خلاف');
    const supportSeed = await register('customer', 'دعم خلاف');
    s.sqlite.prepare("UPDATE users SET verification_status='verified' WHERE id=?").run(captain.user.id);
    s.sqlite.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role='support' WHERE id=?")
      .run(JSON.stringify(['support']), supportSeed.user.id);
    const supportLogin = await s.req('/api/auth/login', { method: 'POST',
      body: { identifier: supportSeed.phone, password: 'password123' } });
    assert.equal(supportLogin.status, 200, JSON.stringify(supportLogin.data));
    const support = supportLogin.data;

    const makeAcceptedOrder = async () => {
      const created = await s.req('/api/orders', { method: 'POST', token: customer.token, body: {
        type: 'purchase', placeName: 'محل', pickupAddress: 'الزقازيق', dropoffAddress: 'الحي',
        details: 'طلب اختبار', purchaseEstimate: 120, proposedFare: 60,
        preferredCaptainGender: 'any' } });
      assert.equal(created.status, 201, JSON.stringify(created.data));
      const orderId = created.data.order.id;
      const offer = await s.req(`/api/orders/${orderId}/offers`, { method: 'POST', token: captain.token,
        body: { kind: 'accept', idempotencyKey: `cd2-${orderId}` } });
      assert.equal(offer.status, 201, JSON.stringify(offer.data));
      const accepted = await s.req(`/api/orders/${orderId}/accept-offer`, { method: 'POST', token: customer.token,
        body: { offerId: offer.data.offer.id } });
      assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
      return orderId;
    };
    const orderId = await makeAcceptedOrder();
    const statusOf = (id) => s.sqlite.prepare('SELECT status FROM orders WHERE id=?').get(id).status;

    // Coerced JSON types must not become a real reason/category/details.
    let r = await s.req(`/api/orders/${orderId}/cancel`, { method: 'POST', token: customer.token,
      body: { reason: { text: 'سبب حقيقي واضح' }, category: 'other' } });
    assert.equal(r.status, 422); assert.equal(statusOf(orderId), 'captain_selected');
    r = await s.req(`/api/orders/${orderId}/cancel`, { method: 'POST', token: customer.token,
      body: { reason: 'سبب حقيقي واضح', category: ['other'] } });
    assert.equal(r.status, 422); assert.equal(r.data.code, 'cancellation_category_invalid');
    r = await s.req(`/api/orders/${orderId}/dispute`, { method: 'POST', token: customer.token,
      body: { reason: ['الكابتن اشترى غلط'] } });
    assert.equal(r.status, 422); assert.equal(statusOf(orderId), 'captain_selected');
    r = await s.req(`/api/orders/${orderId}/complaint`, { method: 'POST', token: customer.token,
      body: { category: ['quality'], details: { text: 'مشكلة حقيقية' } } });
    assert.equal(r.status, 422);
    assert.equal(s.sqlite.prepare('SELECT COUNT(*) c FROM complaints WHERE order_id=?').get(orderId).c, 0);

    // Ahmed law: support solves. Support may freeze/open the dispute and
    // review it; the final trust decision stays with trust.manage.
    s.sqlite.prepare("UPDATE orders SET status='purchased_or_received', actual_purchase_amount=120 WHERE id=?").run(orderId);
    r = await s.req(`/api/admin/power/orders/${orderId}/action`, { method: 'POST', token: support.token,
      body: { action: ['cancel'], reason: 'محاولة ملفوفة' } });
    assert.equal(r.status, 422); assert.equal(statusOf(orderId), 'purchased_or_received');
    r = await s.req(`/api/admin/power/orders/${orderId}/action`, { method: 'POST', token: support.token,
      body: { action: 'dispute', reason: 'هنراجع الشراء مع الطرفين' } });
    assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(statusOf(orderId), 'disputed');
    const complaint = s.sqlite.prepare('SELECT * FROM complaints WHERE order_id=? ORDER BY created_at DESC LIMIT 1').get(orderId);
    assert.ok(complaint); assert.equal(complaint.against_id, null);

    // Outcome is a final-decision field only: it cannot be parked on a
    // reviewing complaint where it would look decided without moving order.
    r = await s.req(`/api/admin/complaints/${complaint.id}/status`, { method: 'POST', token: s.admin.token,
      body: { status: 'reviewing', note: 'لسه بنراجع', outcome: 'cancel' } });
    assert.equal(r.status, 422); assert.equal(r.data.code, 'dispute_outcome_not_allowed');
    r = await s.req(`/api/admin/complaints/${complaint.id}/status`, { method: 'POST', token: support.token,
      body: { status: 'reviewing', note: 'بدأنا المراجعة' } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    r = await s.req(`/api/admin/complaints/${complaint.id}/status`, { method: 'POST', token: s.admin.token,
      body: { status: 'reviewing', note: 'مراجعة مكررة' } });
    assert.equal(r.status, 409); assert.equal(r.data.code, 'complaint_transition_invalid');
    assert.equal(s.sqlite.prepare('SELECT status,resolution_outcome FROM complaints WHERE id=?').get(complaint.id).resolution_outcome, null);
    assert.equal(statusOf(orderId), 'disputed');

    // No invented compensation: an order-linked manual settlement cannot
    // move money while the dispute is open. The payer decision is Ahmed's
    // and is recorded only after the dispute decision.
    const settlement = { type: 'adjustment_credit', userId: captain.user.id, orderId,
      amount: 120, reason: 'تسوية بعد قرار النزاع', idempotencyKey: `cancel-dispute-${kind}` };
    r = await s.req('/api/admin/power/accounting/adjustments', { method: 'POST', token: s.admin.token, body: settlement });
    assert.equal(r.status, 409); assert.equal(r.data.code, 'dispute_money_frozen');
    assert.equal(s.sqlite.prepare('SELECT COUNT(*) c FROM ledger WHERE order_id=?').get(orderId).c, 0);

    r = await s.req(`/api/admin/complaints/${complaint.id}/status`, { method: 'POST', token: s.admin.token,
      body: { status: 'resolved', outcome: 'cancel', note: { text: 'ثبت الشراء الخاطئ' } } });
    assert.equal(r.status, 422); assert.equal(statusOf(orderId), 'disputed');
    r = await s.req(`/api/admin/complaints/${complaint.id}/status`, { method: 'POST', token: s.admin.token,
      body: { status: 'resolved', outcome: ['cancel'], note: 'ثبت الشراء الخاطئ' } });
    assert.equal(r.status, 422); assert.equal(statusOf(orderId), 'disputed');
    r = await s.req(`/api/admin/complaints/${complaint.id}/status`, { method: 'POST', token: s.admin.token,
      body: { status: 'resolved', outcome: 'cancel', note: 'ثبت الشراء الخاطئ بعد مراجعة الطرفين' } });
    assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(statusOf(orderId), 'cancelled');

    // A terminal complaint is a decision record, not a toggle: reopening or
    // flipping it must not contradict the cancelled order or re-notify.
    const notesBefore = s.sqlite.prepare('SELECT COUNT(*) c FROM notifications').get().c;
    r = await s.req(`/api/admin/complaints/${complaint.id}/status`, { method: 'POST', token: s.admin.token,
      body: { status: 'reviewing', note: 'نعيد فتحها' } });
    assert.equal(r.status, 409); assert.equal(r.data.code, 'complaint_already_decided');
    r = await s.req(`/api/admin/complaints/${complaint.id}/status`, { method: 'POST', token: s.admin.token,
      body: { status: 'resolved', outcome: 'resume', note: 'نغير القرار' } });
    assert.equal(r.status, 409); assert.equal(r.data.code, 'complaint_already_decided');
    assert.equal(statusOf(orderId), 'cancelled');
    assert.equal(s.sqlite.prepare('SELECT COUNT(*) c FROM notifications').get().c, notesBefore);

    // After the decision the freeze lifts; the same settlement can be
    // recorded once and an exact retry is duplicate-prevented.
    r = await s.req('/api/admin/power/accounting/adjustments', { method: 'POST', token: s.admin.token, body: settlement });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    r = await s.req('/api/admin/power/accounting/adjustments', { method: 'POST', token: s.admin.token, body: settlement });
    assert.equal(r.status, 200); assert.equal(r.data.duplicatePrevented, true);
    assert.equal(s.sqlite.prepare('SELECT COUNT(*) c FROM ledger WHERE order_id=?').get(orderId).c, 1);

    // Delivery-code and confirm-receipt actions are strict too: an array
    // must not coerce into the support action or a valid-looking code, and
    // a malformed attempt must not burn one of the five attempts.
    const deliveredId = await makeAcceptedOrder();
    const stamp = new Date().toISOString();
    s.sqlite.prepare("UPDATE orders SET status='delivered' WHERE id=?").run(deliveredId);
    s.sqlite.prepare(`INSERT INTO delivery_confirmation_codes(id,order_id,customer_id,captain_id,code_hash,code_salt,hash_algo,status,attempts,max_attempts,expires_at,created_at,updated_at)
      VALUES(?,?,?,?,?,'salt','hmac-sha256','active',0,5,?,?,?)`)
      .run(`dcc_strict_${kind}`, deliveredId, customer.user.id, captain.user.id, '0'.repeat(64),
        new Date(Date.now() + 1800000).toISOString(), stamp, stamp);
    r = await s.req(`/api/orders/${deliveredId}/confirm-receipt`, { method: 'POST', token: customer.token,
      body: { action: ['support'], reason: 'الكود مش شغال' } });
    assert.equal(r.status, 422); assert.equal(statusOf(deliveredId), 'delivered');
    r = await s.req(`/api/orders/${deliveredId}/delivery-code-verify`, { method: 'POST', token: captain.token,
      body: { code: ['1234'] } });
    assert.equal(r.status, 422);
    assert.equal(s.sqlite.prepare('SELECT attempts FROM delivery_confirmation_codes WHERE id=?').get(`dcc_strict_${kind}`).attempts, 0);
  });
}

test('complaint UI follows capability and terminal state, outcome only at final decision', () => {
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  assert.match(app, /const canManageTrust = hasAnyCapability\(\['trust\.manage'\]\)/);
  assert.match(app, /\['proven','rejected','resolved'\]\.includes\(c\.status\)/);
  assert.match(app, /canManageTrust && c\.category === 'dispute'/);
  assert.doesNotMatch(app, /name="outcome" required/);
  assert.match(app, /terminalComplaint && data\.outcome \? \{ outcome: data\.outcome \}/);
  assert.match(app, /canManageTrust && !\['proven','rejected','resolved'\]\.includes\(i\.status\)/);
});
