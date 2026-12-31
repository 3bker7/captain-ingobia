'use strict';
/*
 * Native notification bridge for the Capacitor Android app.
 *
 * Web/PWA keeps its existing in-app notifications. In the APK this file:
 * - asks for notification permission only after the user taps enable;
 * - registers the FCM token with the existing authenticated API;
 * - turns foreground pushes into visible local notifications;
 * - opens "طلباتي" when a notification is tapped.
 *
 * It never invents a token or claims FCM is active. Without the real
 * android/app/google-services.json from Firebase, registration can fail and
 * the UI says notifications are not ready yet in plain Arabic.
 */
(function () {
  const capacitor = window.Capacitor;
  const isNative = Boolean(capacitor?.isNativePlatform?.());
  if (!isNative || typeof capacitor.registerPlugin !== 'function') {
    window.ingobiaNativeNotifications = { isNative: false, status: 'web' };
    return;
  }

  const PushNotifications = capacitor.registerPlugin('PushNotifications');
  const LocalNotifications = capacitor.registerPlugin('LocalNotifications');
  const App = capacitor.registerPlugin('App');
  const CHANNEL_ID = 'ingobia_orders';
  let pendingToken = '';
  let lastSentToken = '';
  let lastSentAuthToken = '';
  let registeredDeviceId = '';
  let status = 'not_enabled';
  let listenersReady = false;

  function toast(message) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => el.classList.remove('show'), 4200);
  }

  function apiBase() {
    return window.CAPTAIN_INGOBIA_API_BASE || 'https://captain-ingobia-api.a7med3bker.workers.dev';
  }

  async function sendTokenToServer(token) {
    const authToken = localStorage.getItem('ingobia_token') || '';
    // Re-register on auth change: same FCM token + new account must rebind.
    if (!token || !authToken || (token === lastSentToken && authToken === lastSentAuthToken)) return false;
    const response = await fetch(`${apiBase()}/api/me/push-devices`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ token, platform: 'android' }),
    });
    if (!response.ok) throw new Error('push-device-registration-failed');
    const payload = await response.json().catch(() => ({}));
    registeredDeviceId = payload?.device?.id || registeredDeviceId;
    lastSentToken = token;
    lastSentAuthToken = authToken;
    status = 'registered';
    updateCard();
    return true;
  }

  async function unregister() {
    const authToken = localStorage.getItem('ingobia_token') || '';
    const token = pendingToken || lastSentToken;
    try {
      if (authToken && token) await fetch(`${apiBase()}/api/me/push-devices/unregister`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
        body: JSON.stringify({ token, platform: 'android' }),
      });
    } catch { /* Server logout/delete also cancels; local state still clears. */ }
    lastSentToken = ''; lastSentAuthToken = ''; registeredDeviceId = '';
    status = 'not_enabled'; updateCard();
    return true;
  }
  function forgetLocal() {
    lastSentToken = ''; lastSentAuthToken = ''; registeredDeviceId = '';
    status = 'not_enabled'; updateCard();
  }

  async function createChannel() {
    try {
      await LocalNotifications.createChannel({
        id: CHANNEL_ID,
        name: 'طلبات انجوبيا',
        description: 'عروض الكباتن وتحديثات الطلبات والمشاوير',
        importance: 5,
        visibility: 0, // VISIBILITY_PRIVATE: hidden on secure lock screen
        vibration: true,
      });
    } catch { /* Older Android versions do not need channels. */ }
  }

  function notificationId(value) {
    let hash = 0;
    for (const char of String(value || Date.now())) hash = ((hash << 5) - hash + char.charCodeAt(0)) | 0;
    return Math.abs(hash % 2000000000) || 1;
  }

  async function showForegroundNotification(notification) {
    // Generic only: never render sensitive push title/body/data.
    const title = 'انجوبيا';
    const body = 'عندك تحديث جديد. افتح انجوبيا للتفاصيل.';
    toast(`${title} — ${body}`);
    try {
      const permission = await LocalNotifications.checkPermissions();
      if (permission.display !== 'granted') return;
      await LocalNotifications.schedule({
        notifications: [{
          id: notificationId(notification?.id || `${title}:${body}`),
          title,
          body,
          channelId: CHANNEL_ID,
          smallIcon: 'ic_stat_ingobia',
          iconColor: '#0F766E',
          extra: {},
        }],
      });
    } catch { /* The in-app toast above is the honest fallback. */ }
  }

  function openOrders() {
    const ordersButton = document.querySelector('[data-view="orders"]');
    if (ordersButton) ordersButton.click();
  }

  async function ensureListeners() {
    if (listenersReady) return;
    listenersReady = true;
    await PushNotifications.addListener('registration', async (token) => {
      pendingToken = String(token?.value || '');
      try { await sendTokenToServer(pendingToken); }
      catch { status = 'server_pending'; updateCard(); }
    });
    await PushNotifications.addListener('registrationError', () => {
      status = 'firebase_not_ready';
      updateCard();
    });
    await PushNotifications.addListener('pushNotificationReceived', (notification) => {
      showForegroundNotification(notification);
      window.dispatchEvent(new CustomEvent('ingobia:push-received', { detail: { type: 'update' } }));
    });
    await PushNotifications.addListener('pushNotificationActionPerformed', openOrders);
    await LocalNotifications.addListener('localNotificationActionPerformed', openOrders);
    await App.addListener('backButton', ({ canGoBack }) => {
      if (canGoBack || location.pathname !== '/') history.back();
      else App.exitApp();
    });
  }

  async function enable() {
    await ensureListeners();
    await createChannel();
    let pushPermission = await PushNotifications.checkPermissions();
    if (pushPermission.receive !== 'granted') pushPermission = await PushNotifications.requestPermissions();
    let localPermission = await LocalNotifications.checkPermissions();
    if (localPermission.display !== 'granted') localPermission = await LocalNotifications.requestPermissions();
    if (pushPermission.receive !== 'granted' || localPermission.display !== 'granted') {
      status = 'permission_denied';
      updateCard();
      toast('فعّل إذن الإشعارات من إعدادات الجهاز عشان توصلك تحديثات الطلب.');
      return false;
    }
    status = 'registering';
    updateCard();
    await PushNotifications.register();
    if (pendingToken) await sendTokenToServer(pendingToken).catch(() => { status = 'server_pending'; });
    updateCard();
    return true;
  }

  function statusText() {
    return {
      registered: 'الإشعارات مفعّلة على الجهاز ده.',
      registering: 'بنفعّل الإشعارات…',
      server_pending: 'الإشعارات جاهزة على الجهاز، وهنربطها بحسابك أول ما تسجل دخول.',
      firebase_not_ready: 'إشعارات التطبيق لسه بتتجهز. تحديثات الطلب هتظهر جوه انجوبيا.',
      permission_denied: 'الإشعارات مقفولة من إعدادات الجهاز.',
    }[status] || 'فعّلها عشان توصلك العروض وتحديثات الطلب بسرعة.';
  }

  function updateCard() {
    const text = document.getElementById('native-notification-status');
    if (text) text.textContent = statusText();
    const button = document.getElementById('native-notification-enable');
    if (button) button.hidden = status === 'registered';
  }

  function injectCard() {
    if (document.getElementById('native-notifications-card')) { updateCard(); return; }
    const main = document.querySelector('#main-content .wrap, #main-content');
    const footer = document.querySelector('.site-footer');
    if (!main) return;
    const card = document.createElement('section');
    card.id = 'native-notifications-card';
    card.className = 'form-card install-card';
    card.innerHTML = `<h2>إشعارات التطبيق</h2><p class="one-line" id="native-notification-status">${statusText()}</p><button type="button" class="btn wide" id="native-notification-enable">تفعيل الإشعارات</button>`;
    if (footer?.parentElement) footer.parentElement.insertBefore(card, footer);
    else main.appendChild(card);
    card.querySelector('#native-notification-enable')?.addEventListener('click', () => {
      enable().catch(() => { status = 'firebase_not_ready'; updateCard(); });
    });
    updateCard();
  }

  window.addEventListener('ingobia:auth-changed', () => {
    if (pendingToken) sendTokenToServer(pendingToken).catch(() => { status = 'server_pending'; updateCard(); });
  });
  window.addEventListener('storage', (event) => {
    if (event.key === 'ingobia_token' && pendingToken) {
      sendTokenToServer(pendingToken).catch(() => { status = 'server_pending'; updateCard(); });
    }
  });
  const observer = new MutationObserver(() => injectCard());
  observer.observe(document.documentElement, { childList: true, subtree: true });
  injectCard();
  ensureListeners().then(createChannel).catch(() => {});
  setInterval(() => {
    if (pendingToken) sendTokenToServer(pendingToken).catch(() => {});
  }, 15000);

  window.ingobiaNativeNotifications = {
    isNative: true,
    enable,
    unregister,
    forgetLocal,
    reregister: () => pendingToken ? sendTokenToServer(pendingToken) : Promise.resolve(false),
    get status() { return status; },
  };
})();
