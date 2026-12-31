'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const domain = require('../src/domain');
const { createApp } = require('../src/server');

const at = (completed, role, extra = {}) => domain.activityRank({
  roleCompletedOrders: completed, effectiveCompletedOrders: completed, ...extra,
}, role, new Date('2026-12-31T00:00:00Z'));

test('activity rank customer and captain level boundaries', () => {
  assert.deepEqual([0, 2, 3, 7, 8, 19, 20, 49, 50].map((n) => at(n, 'customer').label),
    ['بداية', 'بداية', 'نشيط', 'نشيط', 'مستمر', 'مستمر', 'متمرس', 'متمرس', 'مميز']);
  assert.deepEqual([0, 4, 5, 19, 20, 49, 50, 99, 100].map((n) => at(n, 'captain').label),
    ['بداية', 'بداية', 'ملتزم', 'ملتزم', 'محترف', 'محترف', 'خبير', 'خبير', 'نخبة']);
  assert.equal(at(7, 'customer').ordersToNextLevel, 1);
  assert.equal(at(7, 'customer').nextLevel.label, 'مستمر');
  assert.equal(at(100, 'captain').progressPercent, 100);
});

test('activity rank is retained, unpurchasable, separate, and repeat-capped', () => {
  const old = at(50, 'customer', { recentCompletedOrders90d: 0, lastCompletedAt: '2025-01-01T00:00:00Z' });
  assert.equal(old.label, 'مميز');
  assert.equal(old.retained, true);
  assert.equal(old.activityBadge, null);
  const recent = at(3, 'customer', { recentCompletedOrders90d: 2, lastCompletedAt: '2026-12-01T00:00:00Z' });
  assert.equal(recent.activityBadge.label, 'نشط آخر 90 يوم');
  const farmed = domain.activityRank({ roleCompletedOrders: 50, effectiveCompletedOrders: 14.75, distinctCounterparties: 1 }, 'customer');
  assert.equal(farmed.completedOrders, 50);
  assert.equal(farmed.label, 'مستمر');
  for (const rank of [old, recent, farmed]) {
    assert.equal(rank.purchasable, false);
    assert.equal(rank.affectsFare, false);
    assert.equal(rank.affectsFees, false);
    assert.equal(rank.affectsPriority, false);
    assert.equal(rank.affectsTrust, false);
  }
});

test('worker activity rank parity and Arabic UI', async () => {
  const worker = await import('../worker/src/index.js');
  assert.deepEqual(worker.ACTIVITY_RANK_LEVELS, domain.ACTIVITY_RANK_LEVELS);
  assert.deepEqual(
    worker.activityRank({ roleCompletedOrders: 20, effectiveCompletedOrders: 20, recentCompletedOrders90d: 1 }, 'captain', new Date('2026-12-31T00:00:00Z')),
    at(20, 'captain', { recentCompletedOrders90d: 1 }),
  );
  const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  assert.match(app, /مستوى النشاط/);
  assert.match(app, /activityRankCard\(state\.user, true\)/);
  assert.match(app, /لا يؤثر في الأجرة أو الرسوم أو الأولوية أو الثقة/);
});

test('node config and me expose independent activity rank', async () => {
  const server = createApp({ dbPath: ':memory:' });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const config = await (await fetch(`${base}/api/config`)).json();
    assert.equal(config.activityRank.purchasable, false);
    assert.equal(config.activityRank.levels.customer[4].label, 'مميز');
    const registered = await (await fetch(`${base}/api/auth/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'customer', name: 'عميل نشاط', phone: '01112345678', password: 'password123', gender: 'male' }),
    })).json();
    assert.equal(registered.user.activityRank.label, 'بداية');
    assert.equal(registered.user.activityRank.ordersToNextLevel, 3);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
