'use strict';
// Notifications audit 2 (2026-12-31): order-linked support/reward/marketing
// titles keep their own governance, every category has its own Android
// channel, and a push seen while the app is visibly open does not ring a
// second system notification.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const domain = require('../src/domain');
const providers = require('../src/providers');
const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('order-linked explicit categories keep preference/quiet governance (Node + Worker)', async () => {
  const worker = await import('../worker/src/index.js');
  const quiet = new Date('2026-12-31T20:30:00.000Z'); // 22:30 Africa/Cairo
  const cases = [
    ['رد من خدمة العملاء', 'ord_1', 'support'],
    ['تحديث على طلبك من خدمة العملاء', 'ord_1', 'support'],
    ['إعفاء من رسوم المنصة', 'ord_1', 'rewards'],
    ['تم تفعيل الكوبون', 'ord_1', 'rewards'],
    ['عرض خاص', 'ord_1', 'marketing'],
    // Critical order wording mentioning support stays essential.
    ['اتعينت على طلب من خدمة العملاء', 'ord_1', 'orders'],
    ['مراجعة دعم على التسليم', 'ord_1', 'orders'],
    ['عرض جديد على طلبك', 'ord_1', 'orders'],
    ['تم توثيق حسابك', null, 'account'],
  ];
  for (const categorize of [domain.notificationCategory, worker.notificationCategory]) {
    for (const [title, orderId, category] of cases) {
      assert.equal(categorize(title, orderId), category, title);
    }
  }
  for (const decide of [domain.notificationPushDecision, worker.notificationPushDecision]) {
    // A promo linked to an order is still opt-in marketing, never essential.
    assert.equal(decide({ category: domain.notificationCategory('عرض خاص', 'ord_1'),
      now: quiet }).reason, 'opt_out');
    // A reward linked to an order still waits out quiet hours.
    assert.equal(decide({ category: domain.notificationCategory('إعفاء من رسوم المنصة', 'ord_1'),
      now: quiet }).action, 'defer');
    // Support linked to an order still honors the support switch.
    assert.equal(decide({ category: domain.notificationCategory('رد من خدمة العملاء', 'ord_1'),
      preferences: { support: false }, now: quiet }).reason, 'opt_out');
    // Critical assignment bypasses support opt-out and quiet hours.
    const critical = decide({
      category: domain.notificationCategory('اتعينت على طلب من خدمة العملاء', 'ord_1'),
      title: 'اتعينت على طلب من خدمة العملاء',
      preferences: { support: false, quietHours: true }, now: quiet,
      recentOrderPushAt: quiet.toISOString(), orderPushCount: 99,
    });
    assert.deepEqual([critical.action, critical.reason], ['send', 'essential_critical']);
  }
});

test('every category has its own private generic Android channel (Node + Worker)', async () => {
  const worker = await import('../worker/src/index.js');
  const expected = {
    orders: ['ingobia_orders', 'high', '10'],
    support: ['ingobia_support', 'normal', '5'],
    account: ['ingobia_account', 'normal', '5'],
    rewards: ['ingobia_rewards', 'normal', '5'],
    marketing: ['ingobia_marketing', 'normal', '5'],
  };
  for (const build of [providers.buildFcmHttpV1Message, worker.buildFcmHttpV1Message]) {
    for (const [category, [channel, priority, apnsPriority]] of Object.entries(expected)) {
      const message = build({ token: 'device-token', category,
        title: 'عنوان حساس 0100', body: 'شارع ورقم', orderId: 'ord_secret' }).message;
      assert.equal(message.android.notification.channel_id, channel, category);
      assert.equal(message.android.priority, priority, category);
      assert.equal(message.apns.headers['apns-priority'], apnsPriority, category);
      assert.equal(message.android.notification.visibility, 'PRIVATE', category);
      assert.deepEqual(message.data, { type: 'update', category });
      assert.equal(message.notification.title, 'انجوبيا');
      assert.equal(JSON.stringify(message).includes('حساس'), false);
      assert.equal(JSON.stringify(message).includes('ord_secret'), false);
    }
    // Hostile/unknown category falls back to the account channel only.
    assert.equal(build({ token: 't', category: 'x"; DROP' })
      .message.android.notification.channel_id, 'ingobia_account');
  }
  const native = read('public/native-notifications.js');
  for (const channel of Object.values(expected).map(([id]) => id)) {
    assert.match(native, new RegExp(`id: '${channel}'`));
  }
  assert.doesNotMatch(native, /ingobia_offers/);
});

function runNativeBridge() {
  const listeners = {};
  const scheduled = [];
  const channels = [];
  const toastEl = { textContent: '', classList: { add() {}, remove() {} } };
  const document = {
    visibilityState: 'visible',
    getElementById: (id) => (id === 'toast' ? toastEl : null),
    querySelector: () => null,
    documentElement: {},
  };
  const plugins = {
    PushNotifications: {
      addListener: async (name, handler) => { listeners[name] = handler; },
      checkPermissions: async () => ({ receive: 'granted' }),
      requestPermissions: async () => ({ receive: 'granted' }),
      register: async () => {},
    },
    LocalNotifications: {
      addListener: async (name, handler) => { listeners[name] = handler; },
      createChannel: async (channel) => { channels.push(channel); },
      checkPermissions: async () => ({ display: 'granted' }),
      schedule: async (input) => { scheduled.push(input); },
    },
    App: { addListener: async () => {}, exitApp() {} },
  };
  const window = {
    Capacitor: { isNativePlatform: () => true, registerPlugin: (name) => plugins[name] },
    addEventListener() {},
    dispatchEvent() {},
  };
  const context = {
    console, window, document,
    localStorage: { getItem: () => null },
    location: { pathname: '/' },
    history: { back() {} },
    MutationObserver: class { observe() {} },
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
    fetch: async () => { throw new Error('no fetch expected'); },
    setTimeout: () => ({ unref() {} }),
    clearTimeout() {},
  };
  context.globalThis = context;
  vm.runInNewContext(read('public/native-notifications.js'), context,
    { filename: 'native-notifications.js' });
  return { listeners, scheduled, channels, document, toastEl };
}

test('foreground push rings once: visible app toasts, hidden surface uses its channel', async () => {
  const env = runNativeBridge();
  for (let i = 0; i < 8; i++) await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(env.channels.map((channel) => channel.id), [
    'ingobia_orders', 'ingobia_support', 'ingobia_account',
    'ingobia_rewards', 'ingobia_marketing',
  ]);
  assert.ok(env.channels.every((channel) => channel.visibility === 0));
  assert.equal(env.channels.find((c) => c.id === 'ingobia_rewards').importance, 3);
  assert.equal(env.channels.find((c) => c.id === 'ingobia_marketing').importance, 3);

  await env.listeners.pushNotificationReceived({
    id: 'push-1', title: 'سر', body: 'عنوان', data: { category: 'orders' },
  });
  for (let i = 0; i < 4; i++) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(env.scheduled.length, 0, 'visible app must not also ring a system notification');
  assert.match(env.toastEl.textContent, /عندك تحديث جديد/);
  assert.equal(env.toastEl.textContent.includes('سر'), false);

  env.document.visibilityState = 'hidden';
  await env.listeners.pushNotificationReceived({
    id: 'push-2', title: 'سر', body: 'عنوان', data: { category: 'support' },
  });
  for (let i = 0; i < 4; i++) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(env.scheduled.length, 1);
  const [notification] = env.scheduled[0].notifications;
  assert.equal(notification.channelId, 'ingobia_support');
  assert.equal(notification.title, 'انجوبيا');
  assert.equal(notification.body.includes('عنوان'), false);
  assert.equal(notification.isExactNotification, false);
});
