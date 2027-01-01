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
  // One channel per category: silencing support/rewards/marketing on the
  // device must not silence orders or account/security updates, and the
  // reverse must hold too. Offers/rewards stay below sounding importance.
  const CHANNELS = [
    { id: 'ingobia_orders', name: 'طلبات انجوبيا',
      description: 'عروض الكباتن وتحديثات الطلبات والمشاوير', importance: 5, vibration: true },
    { id: 'ingobia_support', name: 'خدمة العملاء',
      description: 'ردود ومحادثات خدمة العملاء', importance: 4, vibration: false },
    { id: 'ingobia_account', name: 'حسابك',
      description: 'تحديثات الحساب والتحقق والأمان', importance: 4, vibration: false },
    { id: 'ingobia_rewards', name: 'المكافآت',
      description: 'الكوبونات والإعفاءات ومكافآت الدعوة', importance: 3, vibration: false },
    { id: 'ingobia_marketing', name: 'العروض التسويقية',
      description: 'عروض اختيارية شغّلتها بنفسك', importance: 3, vibration: false },
  ];
  const channelForCategory = (category) => CHANNELS.some((channel) => channel.id === `ingobia_${category}`)
    ? `ingobia_${category}` : 'ingobia_account';
  let pendingToken = '';
  let lastSentToken = '';
  let lastSentAuthToken = '';
  let lastAuthToken = ''; // memory-only access token via auth-changed
  let registeredDeviceId = '';
  let status = 'not_enabled';
  let listenersReady = false;
  // Device registration retries are deliberately sparse: the API allows
  // 30 registrations/hour, so a fixed 15-second retry could exhaust the
  // quota in minutes during an outage. Failures back off 1m → 5m → 15m
  // → 30m (then stay at 30m), and a server Retry-After always wins when
  // it asks for a longer wait. A new FCM token or a different signed-in
  // account is a new registration key and may try immediately; retrying
  // the same key may not bypass the backoff.
  const REGISTRATION_RETRY_DELAYS_MS = [60_000, 5 * 60_000, 15 * 60_000, 30 * 60_000];
  let registrationInFlight = null;
  let registrationTimer = null;
  let registrationFailures = 0;
  let registrationBackoffKey = '';
  let registrationGeneration = 0;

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

  function registrationKey(token, authToken) {
    return `${authToken}\u0000${token}`;
  }

  function clearRegistrationRetry() {
    if (registrationTimer !== null) clearTimeout(registrationTimer);
    registrationTimer = null;
    registrationBackoffKey = '';
  }

  function resetRegistrationRetry() {
    clearRegistrationRetry();
    registrationFailures = 0;
  }

  function parseRetryAfterMs(value) {
    if (!value) return 0;
    const text = String(value).trim();
    if (/^\d+$/.test(text)) return Math.min(Number(text) * 1000, 24 * 60 * 60 * 1000);
    const retryAt = Date.parse(text);
    if (!Number.isFinite(retryAt)) return 0;
    return Math.min(Math.max(retryAt - Date.now(), 0), 24 * 60 * 60 * 1000);
  }

  function scheduleRegistrationRetry(token, key, retryAfterMs) {
    clearRegistrationRetry();
    const delayIndex = Math.min(registrationFailures - 1, REGISTRATION_RETRY_DELAYS_MS.length - 1);
    const delay = Math.max(REGISTRATION_RETRY_DELAYS_MS[Math.max(delayIndex, 0)], retryAfterMs || 0);
    registrationBackoffKey = key;
    registrationTimer = setTimeout(() => {
      registrationTimer = null;
      registrationBackoffKey = '';
      void sendTokenToServer(token);
    }, delay);
    registrationTimer?.unref?.();
  }

  async function sendTokenToServer(token) {
    const authToken = lastAuthToken || localStorage.getItem('ingobia_token') || '';
    if (!token) return false;
    if (!authToken) {
      // No quota is spent while signed out; ingobia:auth-changed (or the
      // storage event) triggers the first real attempt after sign-in.
      status = 'server_pending';
      updateCard();
      return false;
    }
    // Re-register on auth change: same FCM token + new account must rebind.
    if (token === lastSentToken && authToken === lastSentAuthToken) {
      resetRegistrationRetry();
      return false;
    }
    const key = registrationKey(token, authToken);
    if (registrationInFlight) {
      // Serialize registrations. If the account/token changed while one
      // was in flight, re-evaluate the latest pair afterwards instead
      // of losing the rebind or racing two POSTs.
      return registrationInFlight.then(() => {
        const latestAuthToken = lastAuthToken || localStorage.getItem('ingobia_token') || '';
        if (pendingToken && latestAuthToken
          && registrationKey(pendingToken, latestAuthToken) !== key) {
          return sendTokenToServer(pendingToken);
        }
        return false;
      });
    }
    if (registrationTimer !== null && registrationBackoffKey === key) return false;
    if (registrationBackoffKey && registrationBackoffKey !== key) resetRegistrationRetry();
    else clearRegistrationRetry();

    const generation = registrationGeneration;
    registrationInFlight = (async () => {
      try {
        const response = await fetch(`${apiBase()}/api/me/push-devices`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
          body: JSON.stringify({ token, platform: 'android' }),
        });
        if (!response.ok) {
          const error = new Error('push-device-registration-failed');
          error.status = response.status;
          error.retryAfterMs = parseRetryAfterMs(response.headers?.get?.('Retry-After'));
          throw error;
        }
        const payload = await response.json().catch(() => ({}));
        if (generation !== registrationGeneration) return false;
        registeredDeviceId = payload?.device?.id || registeredDeviceId;
        lastSentToken = token;
        lastSentAuthToken = authToken;
        resetRegistrationRetry();
        status = 'registered';
        updateCard();
        return true;
      } catch (error) {
        if (generation !== registrationGeneration) return false;
        registrationFailures += 1;
        status = 'server_pending';
        scheduleRegistrationRetry(token, key, error?.retryAfterMs || 0);
        updateCard();
        return false;
      } finally {
        registrationInFlight = null;
      }
    })();
    return registrationInFlight;
  }

  async function unregister() {
    registrationGeneration += 1;
    resetRegistrationRetry();
    const authToken = lastAuthToken || localStorage.getItem('ingobia_token') || '';
    const token = pendingToken || lastSentToken;
    try {
      if (authToken && token) await fetch(`${apiBase()}/api/me/push-devices/unregister`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
        body: JSON.stringify({ token, platform: 'android' }),
      });
    } catch { /* Server logout/delete also cancels; local state still clears. */ }
    lastSentToken = ''; lastSentAuthToken = ''; lastAuthToken = ''; registeredDeviceId = '';
    status = 'not_enabled'; updateCard();
    return true;
  }
  function forgetLocal() {
    registrationGeneration += 1;
    resetRegistrationRetry();
    lastSentToken = ''; lastSentAuthToken = ''; lastAuthToken = ''; registeredDeviceId = '';
    status = 'not_enabled'; updateCard();
  }

  async function createChannel() {
    // Separate channels: silencing offers must not silence order updates.
    for (const channel of CHANNELS) {
      try {
        await LocalNotifications.createChannel({
          ...channel,
          visibility: 0, // VISIBILITY_PRIVATE: hidden on secure lock screen
        });
      } catch { /* Older Android versions do not need channels. */ }
    }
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
    // Already looking at the app: the in-app toast + refresh is the alert.
    // Scheduling a sounding system notification too would ring twice for
    // one event. The shade copy is only for a hidden/background surface.
    if (document.visibilityState === 'visible') {
      toast(`${title} — ${body}`);
      return;
    }
    try {
      const permission = await LocalNotifications.checkPermissions();
      if (permission.display !== 'granted') return;
      await LocalNotifications.schedule({
        notifications: [{
          id: notificationId(notification?.id || `${title}:${body}`),
          title,
          body,
          channelId: channelForCategory(notification?.data?.category),
          smallIcon: 'ic_stat_ingobia',
          iconColor: '#0F766E',
          // Immediate foreground alert only: never ask Android for the
          // exact-alarm settings screen (plugin default is exact).
          isExactNotification: false,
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
      await sendTokenToServer(pendingToken);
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
    // Push and local alerts share Android's single notification
    // permission; request it once, only after this explicit tap.
    let pushPermission = await PushNotifications.checkPermissions();
    if (pushPermission.receive !== 'granted') pushPermission = await PushNotifications.requestPermissions();
    const localPermission = await LocalNotifications.checkPermissions();
    if (pushPermission.receive !== 'granted' || localPermission.display !== 'granted') {
      status = 'permission_denied';
      updateCard();
      toast('الإشعارات مقفولة. افتح إعدادات الجهاز ← التطبيقات ← انجوبيا ← الإشعارات واسمح بيها، وبعدين ارجع اضغط الزر.');
      return false;
    }
    status = 'registering';
    updateCard();
    await PushNotifications.register();
    if (pendingToken) await sendTokenToServer(pendingToken);
    updateCard();
    return true;
  }

  function statusText() {
    return {
      registered: 'الإشعارات مفعّلة على الجهاز ده.',
      registering: 'بنفعّل الإشعارات…',
      server_pending: 'الإشعارات جاهزة على الجهاز، وهنربطها بحسابك تلقائيًا.',
      firebase_not_ready: 'إشعارات التطبيق لسه بتتجهز. تحديثات الطلب هتظهر جوه انجوبيا.',
      permission_denied: 'الإشعارات مقفولة. افتح إعدادات الجهاز ← التطبيقات ← انجوبيا ← الإشعارات واسمح بيها، وبعدين ارجع اضغط الزر. تحديثات الطلب هتفضل ظاهرة جوه انجوبيا.',
    }[status] || 'فعّلها عشان توصلك العروض وتحديثات الطلب بسرعة.';
  }

  function updateCard() {
    const text = document.getElementById('native-notification-status');
    if (text) text.textContent = statusText();
    const button = document.getElementById('native-notification-enable');
    if (button) {
      button.hidden = status === 'registered';
      button.textContent = status === 'permission_denied'
        ? 'سمحت بالإشعارات؟ حاول تاني' : 'تفعيل الإشعارات';
    }
  }

  function injectCard() {
    if (document.getElementById('native-notifications-card')) { updateCard(); return; }
    const main = document.querySelector('#main-content .wrap, #main-content');
    const footer = document.querySelector('.site-footer');
    if (!main) return;
    const card = document.createElement('section');
    card.id = 'native-notifications-card';
    card.className = 'form-card install-card';
    // DOM construction with textContent: no innerHTML sink in this file.
    const heading = document.createElement('h2');
    heading.textContent = 'إشعارات التطبيق';
    const statusLine = document.createElement('p');
    statusLine.className = 'one-line';
    statusLine.id = 'native-notification-status';
    statusLine.textContent = statusText();
    const enableButton = document.createElement('button');
    enableButton.type = 'button';
    enableButton.className = 'btn wide';
    enableButton.id = 'native-notification-enable';
    enableButton.textContent = 'تفعيل الإشعارات';
    card.append(heading, statusLine, enableButton);
    if (footer?.parentElement) footer.parentElement.insertBefore(card, footer);
    else main.appendChild(card);
    card.querySelector('#native-notification-enable')?.addEventListener('click', () => {
      enable().catch(() => { status = 'firebase_not_ready'; updateCard(); });
    });
    updateCard();
  }

  window.addEventListener('ingobia:auth-changed', (event) => {
    lastAuthToken = typeof event?.detail === 'string' ? event.detail : '';
    if (pendingToken) void sendTokenToServer(pendingToken);
  });
  window.addEventListener('storage', (event) => {
    if (event.key === 'ingobia_token' && pendingToken) {
      void sendTokenToServer(pendingToken);
    }
  });
  const observer = new MutationObserver(() => injectCard());
  observer.observe(document.documentElement, { childList: true, subtree: true });
  injectCard();
  ensureListeners().then(createChannel).catch(() => {});

  window.ingobiaNativeNotifications = {
    isNative: true,
    enable,
    unregister,
    forgetLocal,
    reregister: () => pendingToken ? sendTokenToServer(pendingToken) : Promise.resolve(false),
    get status() { return status; },
  };
})();
