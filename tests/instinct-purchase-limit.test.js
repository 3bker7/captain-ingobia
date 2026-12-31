'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const { approveCaptainDocuments } = require('./helpers/captain-documents');
const root = path.join(__dirname, '..');

async function scenario(req, admin, suffix) {
  const register = async (role, phone) => {
    const r = await req('/api/auth/register', {
      method: 'POST',
      body: { role, name: role, phone, password: 'password123', gender: 'male', vehicleType: 'taxi' },
    });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  };
  const customer = await register('customer', `0107777${suffix}01`);
  const captain = await register('captain', `0107777${suffix}02`);
  const captain2 = await register('captain', `0107777${suffix}03`);
  for (const cap of [captain, captain2]) {
    await approveCaptainDocuments(req, cap.token, admin.token);
    const verified = await req(`/api/admin/users/${cap.user.id}/verify`, {
      method: 'POST', token: admin.token, body: {},
    });
    assert.equal(verified.status, 200, JSON.stringify(verified.data));
  }
  const baseOrder = {
    type: 'purchase', placeName: 'محل', pickupAddress: 'شارع الاستلام',
    dropoffAddress: 'شارع التوصيل', details: 'حاجة محددة', proposedFare: 50,
  };
  for (const body of [
    { ...baseOrder },
    { ...baseOrder, purchaseEstimate: '' },
    { ...baseOrder, purchaseLimit: null },
    { ...baseOrder, purchaseLimit: 150, purchaseEstimate: 200 },
  ]) {
    const rejected = await req('/api/orders', { method: 'POST', token: customer.token, body });
    assert.equal(rejected.status, 422, JSON.stringify(rejected.data));
  }
  const zero = await req('/api/orders', {
    method: 'POST', token: customer.token, body: { ...baseOrder, purchaseLimit: 0 },
  });
  assert.equal(zero.status, 201, JSON.stringify(zero.data));
  assert.equal(zero.data.order.purchaseLimit, 0, 'explicit zero is a real customer-written limit');

  const createBody = { ...baseOrder, purchaseLimit: 200, idempotencyKey: `purchase-limit-${suffix}-attempt` };
  const creates = await Promise.all(Array.from({ length: 5 }, () => req('/api/orders', {
    method: 'POST', token: customer.token, body: createBody,
  })));
  assert.equal(new Set(creates.map((r) => r.data.order.id)).size, 1, 'five presses create one order');
  const order = creates[0].data.order;
  assert.equal(order.purchaseLimit, 200);
  assert.equal(order.authorizedPurchaseLimit, 200);
  assert.equal(order.customerDueTotal, 250);

  const assign = async (orderId, cap, key) => {
    const offer = await req(`/api/orders/${orderId}/offers`, {
      method: 'POST', token: cap.token, body: { kind: 'accept', idempotencyKey: key },
    });
    assert.equal(offer.status, 201, JSON.stringify(offer.data));
    const accepted = await req(`/api/orders/${orderId}/accept-offer`, {
      method: 'POST', token: customer.token, body: { offerId: offer.data.offer.id },
    });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
    for (const status of ['en_route_pickup', 'arrived_pickup']) {
      const moved = await req(`/api/orders/${orderId}/transition`, {
        method: 'POST', token: cap.token, body: { status },
      });
      assert.equal(moved.status, 200, JSON.stringify(moved.data));
    }
  };
  await assign(order.id, captain, `purchase-limit-${suffix}-accept`);

  const proposalInvoice = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';
  const proposal = await req(`/api/orders/${order.id}/purchase`, {
    method: 'POST', token: captain.token,
    body: { actualPurchaseAmount: 230, invoiceData: proposalInvoice },
  });
  assert.equal(proposal.status, 200, JSON.stringify(proposal.data));
  assert.equal(proposal.data.needsApproval, true);
  assert.equal(proposal.data.overBy, 30);
  assert.equal(proposal.data.order.status, 'awaiting_price_approval');
  assert.equal(proposal.data.order.proposedPurchaseAmount, 230);
  assert.equal(proposal.data.order.finalPurchaseAmount, null, 'proposal is not a completed purchase');
  assert.equal(proposal.data.order.invoiceData, null,
    'an invoice sent with a pre-purchase proposal is not stored as final proof');
  assert.equal(proposal.data.order.customerDueTotal, 250, 'unapproved excess never enters the total');
  const duplicateProposal = await req(`/api/orders/${order.id}/purchase`, {
    method: 'POST', token: captain.token, body: { actualPurchaseAmount: 230 },
  });
  assert.equal(duplicateProposal.status, 409, 'duplicate proposal cannot move state twice');
  for (const body of [{}, { approved: 'true' }, { approved: 1 }]) {
    const malformed = await req(`/api/orders/${order.id}/price-approval`, {
      method: 'POST', token: customer.token, body,
    });
    assert.equal(malformed.status, 422,
      `malformed approval is not a destructive rejection: ${JSON.stringify(body)}`);
  }

  const approved = await req(`/api/orders/${order.id}/price-approval`, {
    method: 'POST', token: customer.token, body: { approved: true },
  });
  assert.equal(approved.status, 200, JSON.stringify(approved.data));
  assert.equal(approved.data.order.status, 'arrived_pickup', 'approval comes before buying');
  assert.equal(approved.data.order.authorizedPurchaseLimit, 230);
  assert.equal(approved.data.order.invoiceData, null,
    'approval does not resurrect the proposal invoice before the captain buys');
  assert.equal(approved.data.order.finalPurchaseAmount, null);
  assert.equal(approved.data.order.customerDueTotal, 280);
  assert.equal((await req(`/api/orders/${order.id}/price-approval`, {
    method: 'POST', token: customer.token, body: { approved: true },
  })).status, 409, 'second approval is rejected');

  const further = await req(`/api/orders/${order.id}/purchase`, {
    method: 'POST', token: captain.token, body: { actualPurchaseAmount: 240 },
  });
  assert.equal(further.data.needsApproval, true, 'amount above approved limit needs new approval');
  assert.equal(further.data.overBy, 10);
  assert.equal(further.data.order.customerDueTotal, 280);
  const rejected = await req(`/api/orders/${order.id}/price-approval`, {
    method: 'POST', token: customer.token, body: { approved: false },
  });
  assert.equal(rejected.data.order.status, 'arrived_pickup');
  assert.equal(rejected.data.order.actualPurchaseAmount, 230, 'rejection restores the previously approved limit');
  assert.equal(rejected.data.order.authorizedPurchaseLimit, 230);
  assert.equal(rejected.data.order.customerDueTotal, 280, 'rejected further excess is not charged in the total');

  const final = await req(`/api/orders/${order.id}/purchase`, {
    method: 'POST', token: captain.token, body: { actualPurchaseAmount: 180 },
  });
  assert.equal(final.data.needsApproval, false);
  assert.equal(final.data.order.status, 'purchased_or_received');
  assert.equal(final.data.order.invoiceData, null,
    'final recording without a new invoice never inherits a stale proposal invoice');
  assert.equal(final.data.order.finalPurchaseAmount, 180);
  assert.equal(final.data.order.customerDueTotal, 230);
  assert.equal((await req(`/api/orders/${order.id}/purchase`, {
    method: 'POST', token: captain.token, body: { actualPurchaseAmount: 180 },
  })).status, 409, 'duplicate final recording is rejected');

  const substituteOrderRes = await req('/api/orders', {
    method: 'POST', token: customer.token,
    body: { ...baseOrder, purchaseEstimate: 200, idempotencyKey: `purchase-substitute-${suffix}` },
  });
  const substituteOrder = substituteOrderRes.data.order;
  await assign(substituteOrder.id, captain2, `purchase-substitute-${suffix}-accept`);
  const substitute = await req(`/api/orders/${substituteOrder.id}/purchase`, {
    method: 'POST', token: captain2.token,
    body: { actualPurchaseAmount: 180, substituteText: 'بديل بنفس الاستخدام' },
  });
  assert.equal(substitute.data.needsApproval, true, 'substitute needs approval even within limit');
  assert.equal(substitute.data.overBy, 0);
  const substituteApproved = await req(`/api/orders/${substituteOrder.id}/price-approval`, {
    method: 'POST', token: customer.token, body: { approved: true },
  });
  assert.equal(substituteApproved.data.order.status, 'arrived_pickup');
  const substituteFinal = await req(`/api/orders/${substituteOrder.id}/purchase`, {
    method: 'POST', token: captain2.token,
    body: { actualPurchaseAmount: 180, substituteText: 'بديل بنفس الاستخدام' },
  });
  assert.equal(substituteFinal.data.needsApproval, false);
  assert.equal(substituteFinal.data.order.status, 'purchased_or_received');
}

test('Node اشتريلي: explicit limit, approval before purchase, rejection clears total, no duplicates', async (t) => {
  const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true, captainDocumentUploadsEnabled: true });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await fetch(`${base}${pathname}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, data: await response.json() };
  };
  const admin = (await req('/api/auth/login', {
    method: 'POST', body: { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' },
  })).data;
  await scenario(req, admin, '11');
});

test('Worker اشتريلي: same limit and approval contract', async () => {
  const worker = await import('../worker/src/index.js');
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8'));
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
  const db = {
    prepare,
    async batch(statements) {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const results = statements.map((s) => s._runSync());
        sqlite.exec('COMMIT');
        return results;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
  const env = { DB: db, ADMIN_EMAIL: 'admin@purchase-limit.test', ADMIN_PASSWORD: 'admin-password-123', CAPTAIN_DOCUMENT_UPLOADS_ENABLED: '1' };
  const req = async (pathname, { method = 'GET', token, body } = {}) => {
    const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, {
      method,
      headers: {
        'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    }), env);
    return { status: response.status, data: await response.json() };
  };
  const admin = (await req('/api/auth/login', {
    method: 'POST', body: { identifier: 'admin@purchase-limit.test', password: 'admin-password-123' },
  })).data;
  await scenario(req, admin, '22');
});

test('اشتريلي UI: limit wording, no availability promise, offline writing saved, duplicate guard', () => {
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  for (const text of [
    'حد مبلغ المشتريات',
    'أعلى مبلغ للكابتن يشتري بيه من غير موافقتك',
    'السعر والتوفر مش مضمونين',
    'موافقة مطلوبة قبل الشراء',
    'ما تشتريش فوق الحد قبل الموافقة',
    'صورة الفاتورة بعد الشراء',
    'لو بعت سعر للموافقة، ارفع الفاتورة تاني مع السعر النهائي',
    'الإلغاء هنا مش بيسوّي تمن الشراء ولا بيعد بتعويض',
    'الطلب ما اتبعتش. اللي كتبته محفوظ',
    "if (form.dataset.submitting === '1') return;",
    "state.orderCreateAttempt = resolvePersistedAttempt('orderCreate', signature, state.orderCreateAttempt)",
  ]) assert.ok(app.includes(text), text);
  assert.doesNotMatch(app, /قيمة المشتريات المتوقعة/);
  assert.doesNotMatch(app, /الحاجة موجودة أكيد|السعر مضمون|متوفرة أكيد/);
});
