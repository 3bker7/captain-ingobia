'use strict';
/*
 * Offline audit (2026-12-31): drafts, labelled last data, retry with
 * one key, money never queued, no silent loss.
 * OF-1 attempt keys survive reload/role-switch; OF-2 a queued stage
 * older than the 24h auto-send window is kept visible for a manual
 * send instead of being silently deleted; OF-3 the offline banner
 * never claims last data that never arrived this session.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('../src/server');
const { launchApp } = require('./helpers/e2e-harness');

const root = path.join(__dirname, '..');
const appSource = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');

function extract(startMarker, endMarker) {
  const start = appSource.indexOf(startMarker);
  const end = appSource.indexOf(endMarker, start);
  assert.ok(start >= 0 && end > start, `extract ${startMarker}`);
  return appSource.slice(start, end);
}

test('OF-1: attempt key survives a reload, editing or another account starts a new one', () => {
  const storage = new Map();
  const boot = (userId) => {
    const context = {
      state: { user: { id: userId } },
      ORDER_DRAFT_TTL_MS: 48 * 60 * 60 * 1000,
      safeStorageGet: (key) => (storage.has(key) ? storage.get(key) : null),
      safeStorageSet: (key, value) => { storage.set(key, String(value)); return true; },
      safeStorageRemove: (key) => storage.delete(key),
      idempotencyKey: () => `key-${Math.random().toString(36).slice(2)}-attempt`,
    };
    vm.createContext(context);
    vm.runInContext(extract('const PERSISTED_ATTEMPT_TTL_MS', 'function pointPrice()'), context);
    return context;
  };
  const signature = JSON.stringify({ userId: 'u1', draft: { dropoffAddress: 'شارع سرّي 9', proposedFare: '50' } });
  const first = boot('u1').resolvePersistedAttempt('orderCreate', signature, null);
  // Reload: fresh memory, same device storage, same exact draft.
  const retried = boot('u1').resolvePersistedAttempt('orderCreate', signature, null);
  assert.equal(retried.idempotencyKey, first.idempotencyKey, 'retry after reload reuses the one key');
  // The stored record carries no address/signature, only its hash.
  const stored = [...storage.values()].join(' ');
  assert.doesNotMatch(stored, /شارع سرّي/, 'signature PII is never persisted');
  // Editing the draft is a genuinely new attempt.
  const edited = boot('u1').resolvePersistedAttempt('orderCreate', `${signature} `, null);
  assert.notEqual(edited.idempotencyKey, first.idempotencyKey);
  // Another account on the same phone never inherits the key.
  const other = boot('u2').resolvePersistedAttempt('orderCreate', signature, null);
  assert.notEqual(other.idempotencyKey, first.idempotencyKey);
  // Success clears the record so a later identical order is new.
  const ctx = boot('u1');
  ctx.clearPersistedAttempt('orderCreate');
  assert.equal(storage.has('ingobia_attempt_orderCreate_u1'), false);
  // All four money/order attempts are wired through the helper.
  for (const kind of ['orderCreate', 'negotiate', 'directAccept', 'couponRedeem']) {
    assert.match(appSource, new RegExp(`resolvePersistedAttempt\\('${kind}'`));
    assert.match(appSource, new RegExp(`clearPersistedAttempt\\('${kind}'\\)`));
  }
});

test('OF-2: queued stage past the auto-send window is kept, future stamps clamped', () => {
  const context = {};
  vm.createContext(context);
  vm.runInContext(`
    const OFFLINE_STAGE_TTL_MS = 24 * 60 * 60 * 1000;
    const OFFLINE_STAGE_MAX_ITEMS = 20;
    const OFFLINE_STAGE_NEXT = { captain_selected: 'en_route_pickup', en_route_pickup: 'arrived_pickup' };
    ${extract('function normalizeOfflineStageQueue', 'function readOfflineStageQueue')}
    this.normalize = normalizeOfflineStageQueue;
  `, context);
  const now = Date.now();
  const items = context.normalize({
    accountId: 'cap1',
    items: [
      { orderId: 'o1', orderType: 'ride', fromStatus: 'captain_selected', toStatus: 'en_route_pickup', queuedAt: now - 25 * 60 * 60 * 1000, attempts: 0 },
      { orderId: 'o2', orderType: 'ride', fromStatus: 'en_route_pickup', toStatus: 'arrived_pickup', queuedAt: now + 60 * 60 * 1000, attempts: 0 },
    ],
  }, 'cap1', now);
  assert.equal(items.length, 2, 'stale stage is not silently deleted');
  assert.equal(items[1].queuedAt, now, 'future stamp clamped, not dropped');
  assert.match(appSource, /مستني من أكتر من يوم/, 'stale queue is surfaced for a manual send');
});

let server; let base; let captain; let customer;
test.before(async () => {
  server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true, captainDocumentUploadsEnabled: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  const register = async (role, phone) => {
    const response = await fetch(`${base}/api/auth/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role, name: role, phone, password: 'password123', gender: 'male',
        ...(role === 'captain' ? { vehicleType: 'taxi', vehiclePlate: 'أ ب ج 123' } : {}) }),
    });
    const data = await response.json();
    assert.equal(response.status, 201, JSON.stringify(data));
    return data;
  };
  captain = await register('captain', '01077772002');
  customer = await register('customer', '01077772001');
});
test.after(async () => { await new Promise((resolve) => server.close(resolve)); });

const profileCache = (user) => JSON.stringify({ savedAt: Date.now(), profile: {
  id: user.id, name: user.name, role: user.role, baseRole: user.role,
  grantedRoles: [user.role], verificationStatus: user.verificationStatus || 'pending',
} });

test('OF-2: stale queued stage stays visible online and is not auto-sent or deleted', async () => {
  const storage = new Map();
  storage.set('ingobia_profile_cache', profileCache(captain.user));
  storage.set('ingobia_offline_stage_queue_v1', JSON.stringify({
    accountId: captain.user.id,
    items: [{ key: `${captain.user.id}:ord_x:captain_selected:en_route_pickup`, orderId: 'ord_x',
      orderType: 'ride', fromStatus: 'captain_selected', toStatus: 'en_route_pickup',
      queuedAt: Date.now() - 25 * 60 * 60 * 1000, attempts: 0 }],
  }));
  const ui = launchApp({ base, token: captain.token, storage, width: 320 });
  await ui.settle(900);
  assert.match(ui.text(), /مستني من أكتر من يوم/, 'captain is told it waits for his manual send');
  assert.match(ui.text(), /ابعت دلوقتي/);
  assert.ok(storage.has('ingobia_offline_stage_queue_v1'), 'queue record survives');
  assert.equal(ui.requests.filter((row) => row.path.includes('/transition')).length, 0,
    'stale stage is never auto-sent');
  // OF-4: sync/flush recursion used to break /api/me revalidation for
  // every online captain, leaving the stuck-session banner up.
  assert.doesNotMatch(ui.text(), /لسه داخل حسابك/, 'online captain revalidation completes');
});

test('OF-3: offline banner after reload does not claim last data that never arrived', async () => {
  const storage = new Map();
  storage.set('ingobia_profile_cache', profileCache(customer.user));
  const ui = launchApp({ base, token: customer.token, storage, width: 320, online: false });
  await ui.settle(500);
  assert.match(ui.text(), /مفيش نت/);
  assert.match(ui.text(), /بياناتك هتظهر أول ما النت يرجع/);
  assert.doesNotMatch(ui.text(), /تراجع آخر طلبات وصلتنا/,
    'no last-data claim when nothing loaded this session');
});
