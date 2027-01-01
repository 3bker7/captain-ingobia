'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const root = path.join(__dirname, '..');
const now = () => new Date().toISOString();
const future = () => new Date(Date.now() + 30 * 86400000).toISOString();

function fakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8'));
  const prepare = (sql) => {
    let params = [];
    const statement = {
      bind(...values) { params = values.map((value) => value === undefined ? null : value); return statement; },
      async first() { return sqlite.prepare(sql).get(...params) || null; },
      async all() { return { results: sqlite.prepare(sql).all(...params) }; },
      async run() { const result = sqlite.prepare(sql).run(...params); return { meta: { changes: Number(result.changes) } }; },
    };
    return statement;
  };
  return { sqlite, prepare, async batch(items) {
    const out = []; sqlite.exec('BEGIN');
    try { for (const item of items) out.push(await item.run()); sqlite.exec('COMMIT'); }
    catch (error) { sqlite.exec('ROLLBACK'); throw error; }
    return out;
  } };
}

async function scenario({ req, db, admin, phoneBase }) {
  const register = async (phone) => {
    const result = await req('/api/auth/register', { method: 'POST',
      body: { role: 'customer', name: 'مستخدم اختبار', phone, password: 'password123', gender: 'male' } });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    return result.data;
  };
  const customer = await register(phoneBase);
  const staff = await register(String(Number(phoneBase) + 1).padStart(11, '0'));
  let result = await req(`/api/admin/power/users/${staff.user.id}/action`, { method: 'POST', token: admin.token,
    body: { action: 'mode', roles: ['customer', 'support'], activeRole: 'support', reason: 'تعيين دعم للاختبار', expiresAt: future() } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  const support = (await req('/api/auth/login', { method: 'POST',
    body: { identifier: String(Number(phoneBase) + 1).padStart(11, '0'), password: 'password123' } })).data;
  assert.equal(support.user.role, 'support');

  // Deliberately grant dangerous capabilities: role policy must still win.
  for (const capability of ['accounting.adjust', 'fees.exempt', 'fees.tiers', 'points.manage', 'notifications.manage']) {
    db.prepare(`INSERT INTO capability_grants(id,subject_type,subject_id,capability,granted_by,reason,expires_at,revoked_at,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?)`).run(`cap_${capability}`, 'user', support.user.id, capability,
      admin.user.id, 'اختبار حاجز السياسة', future(), null, now(), now());
  }

  db.prepare(`INSERT INTO orders(id,customer_id,captain_id,type,place_name,pickup_address,dropoff_address,details,notes,purchase_estimate,proposed_fare,final_fare,platform_fee,standard_platform_fee,status,created_at,updated_at)
    VALUES('ord_journey',?,?,'purchase','مكان سري','عنوان سري','عنوان سري','تفاصيل سرية','ملاحظة سرية',100,60,60,10,10,'completed',?,?)`)
    .run(customer.user.id, customer.user.id, now(), now());

  // Support may only discount this order's fee, with reason + manager note.
  result = await req('/api/admin/power/orders/ord_journey/action', { method: 'POST', token: support.token,
    body: { action: 'refund_fee', percent: 50, reason: 'تعويض تأخير', managerNote: 'راجعنا التأخير مع الكابتن', idempotencyKey: 'journey-refund-1' } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.equal(result.data.order.platformFee, 5);
  assert.equal(result.data.order.details, undefined, 'narrow support view must not leak order details');
  assert.equal(result.data.order.customer, undefined, 'narrow support view must not leak parties');
  let audit = db.prepare("SELECT metadata FROM audit_log WHERE entity='order' AND entity_id='ord_journey' AND action='power_refund_fee'").get();
  let metadata = JSON.parse(audit.metadata);
  assert.equal(metadata.reason, 'تعويض تأخير');
  assert.equal(metadata.managerNote, 'راجعنا التأخير مع الكابتن');
  assert.equal(metadata.originalFee, 10);
  assert.equal(metadata.currentFee, 10);
  assert.equal(metadata.nextFee, 5);
  assert.equal(metadata.cumulativeRelief, 5);

  // Manual amount edits are outside support policy even with accounting.adjust.
  result = await req('/api/admin/power/accounting/adjustments', { method: 'POST', token: support.token,
    body: { userId: customer.user.id, type: 'adjustment_credit', amount: 25, reason: 'محاولة تعديل مبلغ', idempotencyKey: 'journey-adjust-1' } });
  assert.equal(result.status, 403, JSON.stringify(result.data));
  assert.equal(result.data.code, 'support_fee_discount_limit');

  // General fee exemptions: support cannot revoke; admin revoke is reasoned,
  // effect-audited once, and a repeat is an explicit duplicate.
  result = await req('/api/admin/power/fee-exemptions', { method: 'POST', token: admin.token,
    body: { userId: customer.user.id, kind: 'orders', orders: 3, reason: 'مكافأة اختبار', idempotencyKey: 'journey-exemption-1' } });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  const exemptionId = result.data.exemption.id;
  result = await req(`/api/admin/power/fee-exemptions/${exemptionId}/revoke`, { method: 'POST', token: support.token,
    body: { reason: 'محاولة دعم' } });
  assert.equal(result.status, 403, JSON.stringify(result.data));
  result = await req(`/api/admin/power/fee-exemptions/${exemptionId}/revoke`, { method: 'POST', token: admin.token,
    body: { reason: 'انتهى سبب المكافأة' } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.equal(result.data.duplicatePrevented, false);
  result = await req(`/api/admin/power/fee-exemptions/${exemptionId}/revoke`, { method: 'POST', token: admin.token,
    body: { reason: 'تكرار نفس الإلغاء' } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.equal(result.data.duplicatePrevented, true);
  const revokeAudits = db.prepare("SELECT metadata FROM audit_log WHERE entity='fee_exemption' AND entity_id=? AND action='revoked'").all(exemptionId);
  assert.equal(revokeAudits.length, 1, 'duplicate revoke must not duplicate audit');
  metadata = JSON.parse(revokeAudits[0].metadata);
  assert.equal(metadata.fromStatus, 'active');
  assert.equal(metadata.toStatus, 'revoked');
  assert.equal(metadata.effect, 'stops_future_fee_exemption_without_deleting_history');

  // Fee tiers are amount policy: support forbidden, admin needs a reason.
  result = await req('/api/admin/fee-tiers', { method: 'POST', token: support.token,
    body: { minFare: 201, maxFare: 300, fee: 20, reason: 'محاولة دعم' } });
  assert.equal(result.status, 403, JSON.stringify(result.data));
  assert.equal(result.data.code, 'support_fee_tiers_forbidden');
  result = await req('/api/admin/fee-tiers', { method: 'POST', token: admin.token,
    body: { minFare: 201, maxFare: 300, fee: 20 } });
  assert.equal(result.status, 422, 'fee tier reason is mandatory');
  result = await req('/api/admin/fee-tiers', { method: 'POST', token: admin.token,
    body: { minFare: 201, maxFare: 300, fee: 20, reason: 'تغطية أجرة فوق 200' } });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  const tier = result.data.feeTiers.find((row) => row.minFare === 201);
  result = await req(`/api/admin/fee-tiers/${tier.id}/deactivate`, { method: 'POST', token: admin.token, body: {} });
  assert.equal(result.status, 422, 'fee tier deactivation reason is mandatory');
  result = await req(`/api/admin/fee-tiers/${tier.id}/deactivate`, { method: 'POST', token: admin.token,
    body: { reason: 'إنهاء شريحة الاختبار' } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  metadata = JSON.parse(db.prepare("SELECT metadata FROM audit_log WHERE entity='fee_tier' AND entity_id=? AND action='deactivated'").get(tier.id).metadata);
  assert.equal(metadata.reason, 'إنهاء شريحة الاختبار');
  assert.equal(metadata.fromStatus, 'active');
  assert.equal(metadata.toStatus, 'inactive');

  // Point purchase refund is manual money review: support forbidden even
  // with points.manage; admin refund deducts points and audits the effect.
  db.prepare('INSERT INTO point_wallets(captain_id,balance) VALUES(?,?) ON CONFLICT(captain_id) DO UPDATE SET balance=excluded.balance')
    .run(customer.user.id, 10);
  db.prepare(`INSERT INTO point_purchases(id,captain_id,points,amount,status,confirmed_by,confirmed_at,transfer_reference,created_at,updated_at)
    VALUES('pur_journey',?,10,50,'confirmed',?,?,'TRX-ORIGINAL',?,?)`)
    .run(customer.user.id, admin.user.id, now(), now(), now());
  result = await req('/api/admin/point-purchases/pur_journey/refund', { method: 'POST', token: support.token,
    body: { transferReference: 'TRX-SUPPORT', note: 'محاولة دعم' } });
  assert.equal(result.status, 403, JSON.stringify(result.data));
  assert.equal(result.data.code, 'support_purchase_review_forbidden');
  result = await req('/api/admin/point-purchases/pur_journey/refund', { method: 'POST', token: admin.token,
    body: { transferReference: 'TRX-REFUND', note: 'استرداد موثق للاختبار' } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.equal(result.data.purchase.status, 'refunded');
  assert.equal(db.prepare('SELECT balance FROM point_wallets WHERE captain_id=?').get(customer.user.id).balance, 0);
  metadata = JSON.parse(db.prepare("SELECT metadata FROM audit_log WHERE entity='point_purchase' AND entity_id='pur_journey' AND action='admin_refund'").get().metadata);
  assert.equal(metadata.fromStatus, 'confirmed');
  assert.equal(metadata.toStatus, 'refunded');
  assert.equal(metadata.effect, 'claws_back_unused_points_holds_spent_and_records_refund_ledger');
  assert.equal(metadata.note, 'استرداد موثق للاختبار');

  // Notification resend: failed only, reasoned, effect-audited; sent never.
  db.prepare(`INSERT INTO push_devices(id,user_id,provider,platform,token,token_hash,status,last_seen_at,created_at,updated_at)
    VALUES('dev_journey',?,'fcm','android','token-secret','hash-journey','active',?,?,?)`).run(customer.user.id, now(), now(), now());
  db.prepare("INSERT INTO notifications(id,user_id,title,body,is_read,created_at) VALUES('ntf_journey',?,'عنوان','نص',0,?)")
    .run(customer.user.id, now());
  db.prepare(`INSERT INTO notification_deliveries(id,notification_id,user_id,device_id,channel,status,attempts,last_error,created_at,updated_at)
    VALUES('dlv_failed','ntf_journey',?,'dev_journey','fcm','failed',2,'fcm_send_failed',?,?)`).run(customer.user.id, now(), now());
  db.prepare(`INSERT INTO push_devices(id,user_id,provider,platform,token,token_hash,status,last_seen_at,created_at,updated_at)
    VALUES('dev_journey_sent',?,'fcm','android','token-secret-sent','hash-journey-sent','active',?,?,?)`).run(customer.user.id, now(), now(), now());
  db.prepare("INSERT INTO notifications(id,user_id,title,body,is_read,created_at) VALUES('ntf_journey_sent',?,'عنوان','نص',0,?)")
    .run(customer.user.id, now());
  db.prepare(`INSERT INTO notification_deliveries(id,notification_id,user_id,device_id,channel,status,attempts,created_at,updated_at)
    VALUES('dlv_sent','ntf_journey_sent',?,'dev_journey_sent','fcm','sent',1,?,?)`).run(customer.user.id, now(), now());
  result = await req('/api/admin/power/notification-deliveries/dlv_failed/retry', { method: 'POST', token: support.token,
    body: { reason: 'الجهاز رجع متاح' } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.doesNotMatch(JSON.stringify(result.data), /token-secret/);
  metadata = JSON.parse(db.prepare("SELECT metadata FROM audit_log WHERE entity='notification_delivery' AND entity_id='dlv_failed' AND action='notification_delivery_retry'").get().metadata);
  assert.equal(metadata.fromStatus, 'failed');
  assert.equal(metadata.toStatus, 'pending_provider');
  assert.equal(metadata.effect, 'queues_one_retry_for_failed_delivery_only');
  result = await req('/api/admin/power/notification-deliveries/dlv_sent/retry', { method: 'POST', token: support.token,
    body: { reason: 'محاولة إعادة إرسال وصل' } });
  assert.equal(result.status, 409, JSON.stringify(result.data));
  assert.equal(result.data.code, 'notification_delivery_already_sent');
}

test('Node Instinct journey: reason/effect/audit and no permission leakage', async (t) => {
  const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await fetch(`${base}${pathname}`, { method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json() };
  };
  const admin = (await req('/api/auth/login', { method: 'POST',
    body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } })).data;
  await scenario({ req, db: server.db, admin, phoneBase: '01088880001' });
});

test('Worker Instinct journey: reason/effect/audit and no permission leakage', async () => {
  const worker = await import('../worker/src/index.js');
  const env = { DB: fakeD1(), ADMIN_EMAIL: 'admin@journey.test', ADMIN_PASSWORD: 'admin-password-123' };
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, { method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined }), env);
    return { status: response.status, data: await response.json() };
  };
  const admin = (await req('/api/auth/login', { method: 'POST',
    body: { identifier: 'admin@journey.test', password: 'admin-password-123' } })).data;
  await scenario({ req, db: env.DB.sqlite, admin, phoneBase: '01088880011' });
});

test('UI and servers use exact action capabilities and visible effects', () => {
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  const node = fs.readFileSync(path.join(root, 'src/server.js'), 'utf8');
  const worker = fs.readFileSync(path.join(root, 'worker/src/index.js'), 'utf8');
  assert.match(app, /const canEscalate = hasAnyCapability\(\['support\.escalate'\]\)/);
  assert.match(app, /const canRefundFee = hasAnyCapability\(\['fees\.adjust'\]\)/);
  assert.doesNotMatch(app, /canEscalate = canManageOrders \|\|/);
  assert.doesNotMatch(app, /canRefundFee = canManageOrders \|\|/);
  assert.match(app, /const canAdjustAccounting = !isSupportRole\(\) && hasAnyCapability\(\['accounting\.adjust'\]\)/);
  assert.match(app, /const canManageFeeTiers = !isSupport && hasAnyCapability\(\['fees\.tiers'\]\)/);
  assert.match(app, /const canManagePointPurchases = !isSupport && hasAnyCapability\(\['points\.manage'\]\)/);
  assert.match(app, /الإشعار اللي وصل قبل كده مش هيتبعت تاني/);
  assert.match(app, /غير المستخدم هيتخصم، والمستخدم هيبقى معلّقًا/);
  assert.match(app, /id="fee-tier-reason"/);
  for (const source of [node, worker]) {
    assert.match(source, /action === 'refund_fee' \? 'fees\.adjust'/);
    assert.match(source, /action === 'escalate' \? 'support\.escalate' : 'orders\.manage'/);
    assert.match(source, /support_purchase_review_forbidden/);
    assert.match(source, /support_fee_tiers_forbidden/);
    assert.match(source, /queues_one_retry_for_failed_delivery_only/);
  }
});
