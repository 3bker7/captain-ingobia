'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createApp } = require('../src/server');

const root = path.join(__dirname, '..');
const copy = require(path.join(root, 'public/v2/copy.js'));
const app = fs.readFileSync(path.join(root, 'public/v2/app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/v2/styles.css'), 'utf8');
const parity = fs.readFileSync(path.join(root, 'docs/V2-PARITY-AUDIT-AR.md'), 'utf8');

test('v2 admin missing: action search finds users coupons accounting complaints switches audit', () => {
  for (const word of ['كوبون', 'حظر', 'تسوية', 'شكوى', 'إيقاف', 'سجل']) {
    assert.ok(Object.values(copy).some((v) => v.includes(word)), word);
  }
  for (const id of ['users', 'coupons', 'accounting', 'complaints', 'switches', 'audit']) {
    assert.ok(app.includes(`id: '${id}'`), id);
  }
  assert.match(copy['admin.searchHint'], /كوبونات/);
  assert.match(copy['admin.actHiringWords'], /تفعيل/);
  assert.match(copy['admin.actFeesWords'], /رسوم/);
  assert.match(copy['admin.actCapsWords'], /صلاحيات/);
});

test('v2 admin missing: coupons and switches are role-gated in the UI too', () => {
  assert.match(app, /function adminActionVisible/);
  const visible = app.slice(app.indexOf('function adminActionVisible'),
    app.indexOf('function adminActionMatch'));
  assert.match(visible, /'admin', 'developer'/);
  assert.match(visible, /currentUser\.role === 'developer' && hasCap\('system\.manage'\)/);
  assert.match(copy['admin.couponsNote'], /الدعم ما يشوفهاش/);
  assert.match(copy['admin.switchesNote'], /القراءة والأمان شغالين/);
});

test('v2 admin missing: same server contracts, history reversed never erased', () => {
  for (const route of [
    '/api/admin/power/users/', '/action', '/api/admin/coupons',
    '/api/admin/power/accounting?limit=30',
    '/api/admin/power/accounting/adjustments',
    'section=complaints', '/api/admin/complaints/', '/status',
    '/api/admin/power/incident-switches', 'section=audit',
  ]) assert.ok(app.includes(route), route);
  assert.match(app, /body\.idempotencyKey = adminState\.settleKey/);
  assert.match(app, /reversesEntryId/);
  assert.match(copy['admin.settleNote'], /مش بيتمسح|ما بيتمسحش/);
  assert.match(app, /pickState\(\{\s*error: Boolean\(s\.error\) && !adminHasContent\(\)/);
  assert.match(copy['admin.loading'], /جاري التحميل، يرجى الانتظار/);
  assert.match(css, /@media \(max-width:320px\)/);
  assert.match(css, /#adminRegion \.choice\{min-height:48px\}/);
  assert.ok(!/[؀-ۿ]/.test(app.replace(/\/\*[\s\S]*?\*\//g, '')),
    'no Arabic literal inside v2 app logic');
});

test('v2 parity audit: admin/developer gap closed, conversion still blocked', () => {
  assert.match(parity, /موجود — إدارة\/مطور الناقص/);
  assert.match(parity, /لا تحويل ولا استبدال للنسخة الحالية قبل إثبات احمد/);
});

/* Functional: the exact contracts the v2 screens call, on a local server. */
let server; let base; let adminToken; let customer; let supportUser;
let phoneSeq = 31000000;
const nextPhone = () => `012${String(phoneSeq++).padStart(8, '0')}`;
async function req(pathname, { method = 'GET', token, body } = {}) {
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers: { 'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, data: await response.json().catch(() => ({})) };
}
test.before(async () => {
  server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  const admin = await req('/api/auth/login', { method: 'POST',
    body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' } });
  assert.equal(admin.status, 200, JSON.stringify(admin.data));
  adminToken = admin.data.token;
  const reg = await req('/api/auth/register', { method: 'POST', body: {
    role: 'customer', name: 'عميل إدارة', phone: nextPhone(),
    password: 'password123', gender: 'male' } });
  assert.equal(reg.status, 201, JSON.stringify(reg.data));
  customer = reg.data;
});
test.after(async () => { await new Promise((resolve) => server.close(resolve)); });

test('users: search, mode switch, timed ban and reactivate with reason', async () => {
  let result = await req(
    '/api/admin/power/overview?section=users&usersLimit=20&usersQuery=' +
    encodeURIComponent('عميل إدارة'), { token: adminToken });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.ok(result.data.users.some((u) => u.id === customer.user.id));
  result = await req(`/api/admin/power/users/${customer.user.id}/action`,
    { method: 'POST', token: adminToken, body: {
      action: 'ban', permanent: false, durationHours: 168,
      reason: 'اختبار إيقاف أسبوع' } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.equal(result.data.user.status, 'suspended');
  result = await req(`/api/admin/power/users/${customer.user.id}/action`,
    { method: 'POST', token: adminToken, body: {
      action: 'reactivate', reason: 'رجوع بعد المراجعة' } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.equal(result.data.user.status, 'active');
});

test('coupons: create edit deactivate; support cannot see them', async () => {
  let result = await req('/api/admin/coupons', { method: 'POST',
    token: adminToken, body: { code: 'V2TEST5', title: 'خمس طلبات مجانية',
      audience: 'captain', rewardType: 'fee_exempt_orders', amount: 5,
      maxRedemptions: 100, perUserLimit: 1, active: true } });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  const couponId = result.data.coupon.id;
  result = await req(`/api/admin/coupons/${couponId}`, { method: 'PATCH',
    token: adminToken, body: { amount: 7 } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.equal(result.data.coupon.amount, 7);
  // Make a support account through mode switch, then prove hard denial.
  const reg = await req('/api/auth/register', { method: 'POST', body: {
    role: 'customer', name: 'دعم اختبار', phone: nextPhone(),
    password: 'password123', gender: 'female' } });
  supportUser = reg.data;
  result = await req(`/api/admin/power/users/${supportUser.user.id}/action`,
    { method: 'POST', token: adminToken, body: {
      action: 'mode', roles: ['customer', 'support'], activeRole: 'support',
      reason: 'تعيين دعم للاختبار',
      expiresAt: new Date(Date.now() + 30 * 86400000).toISOString() } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  const login = await req('/api/auth/login', { method: 'POST', body: {
    identifier: supportUser.user.phone, password: 'password123' } });
  assert.equal(login.status, 200, JSON.stringify(login.data));
  result = await req('/api/admin/coupons', { token: login.data.token });
  assert.equal(result.status, 403);
  result = await req(`/api/admin/coupons/${couponId}`,
    { method: 'DELETE', token: adminToken });
  assert.equal(result.status, 200, JSON.stringify(result.data));
});

test('accounting: settlement once by idempotency, reversal keeps history', async () => {
  const body = { type: 'adjustment_credit', amount: 20,
    userId: customer.user.id, reason: 'تسوية اختبار الواجهة',
    idempotencyKey: 'v2-admin-missing-settle-1' };
  let result = await req('/api/admin/power/accounting/adjustments',
    { method: 'POST', token: adminToken, body });
  assert.ok([200, 201].includes(result.status), JSON.stringify(result.data));
  const entryId = result.data.entry.id;
  result = await req('/api/admin/power/accounting/adjustments',
    { method: 'POST', token: adminToken, body });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.equal(result.data.duplicatePrevented, true);
  result = await req('/api/admin/power/accounting/adjustments',
    { method: 'POST', token: adminToken, body: {
      type: 'reversal', reversesEntryId: entryId,
      reason: 'عكس تسوية الاختبار',
      idempotencyKey: 'v2-admin-missing-reverse-1' } });
  assert.ok([200, 201].includes(result.status), JSON.stringify(result.data));
  result = await req('/api/admin/power/accounting?limit=30',
    { token: adminToken });
  assert.equal(result.status, 200);
  assert.ok(result.data.ledger.some((r) => r.id === entryId),
    'original entry stays in history');
  assert.ok(result.data.ledger.some((r) => r.type === 'reversal'));
  assert.ok('netPlatformFees' in result.data.summary);
});

test('complaints, incident switches and audit contracts', async () => {
  let result = await req('/api/admin/dashboard?section=complaints&limit=30',
    { token: adminToken });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.ok(Array.isArray(result.data.complaints));
  // Bootstrap account is admin; switches are developer-only, so switch
  // the test account to developer the same way the incident suite does.
  const me = await req('/api/me', { token: adminToken });
  server.db.prepare(
    "UPDATE users SET multi_role_enabled=1, granted_roles=?, " +
    "granted_role_expiries=NULL, active_role='admin' WHERE id=?")
    .run(JSON.stringify(['customer', 'admin', 'developer']), me.data.user.id);
  const dev = await req('/api/me/active-role', { method: 'POST',
    token: adminToken, body: { role: 'developer' } });
  assert.equal(dev.status, 200, JSON.stringify(dev.data));
  adminToken = dev.data.token;
  result = await req('/api/admin/power/incident-switches',
    { token: adminToken });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  const switches = result.data.switches || result.data.incidentSwitches;
  assert.deepEqual(switches.map((s) => s.name).sort(),
    ['coupons', 'money', 'newOrders', 'notifications']);
  result = await req('/api/admin/power/incident-switches',
    { method: 'POST', token: adminToken, body: {
      name: 'coupons', paused: true, reason: 'اختبار إيقاف الكوبونات' } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  result = await req('/api/admin/power/incident-switches',
    { method: 'POST', token: adminToken, body: {
      name: 'coupons', paused: false, reason: 'رجوع الكوبونات بعد الاختبار' } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  result = await req('/api/admin/dashboard?section=audit&limit=50',
    { token: adminToken });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.ok(result.data.audit.some((r) => r.entity === 'incident_switch'),
    'switch decision is in the audit log');
});
