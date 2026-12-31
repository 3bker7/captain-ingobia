'use strict';

/**
 * Provider-ready boundaries for payments, phone verification, and FCM.
 *
 * This module intentionally contains no vendor SDK calls and no secrets.
 * A future adapter implements one of the interfaces below after the business
 * account, contract, credentials, and vendor-specific signature rules exist.
 * Until then callers must keep work in a pending/manual state; they must never
 * report a checkout, OTP, or push as sent merely because env vars are present.
 */

const crypto = require('node:crypto');

const PAYMENT_PROVIDER_STATUSES = Object.freeze([
  'pending_provider', 'pending_manual_review', 'confirmed', 'rejected', 'expired', 'failed',
]);
const PUSH_DELIVERY_STATUSES = Object.freeze([
  'pending', 'pending_provider', 'skipped_provider_not_configured', 'batched', 'suppressed',
  'sent', 'failed', 'invalid_token', 'cancelled',
]);

class ProviderNotConfiguredError extends Error {
  constructor(kind) {
    super(`${kind} provider is not configured`);
    this.name = 'ProviderNotConfiguredError';
    this.code = 'provider_not_configured';
    this.kind = kind;
  }
}

class ProviderAdapterNotImplementedError extends Error {
  constructor(kind, provider) {
    super(`${kind} adapter for ${provider || 'configured provider'} is not implemented`);
    this.name = 'ProviderAdapterNotImplementedError';
    this.code = 'provider_adapter_not_implemented';
    this.kind = kind;
    this.provider = provider || null;
  }
}

const clean = (value) => String(value || '').trim();
const configuredName = (value) => clean(value).toLowerCase() || null;
const bool = (value) => ['1', 'true', 'yes', 'on'].includes(clean(value).toLowerCase());

function providerStatus(env = {}) {
  const paymentProvider = configuredName(env.PAYMENT_PROVIDER);
  const paymentConfigured = Boolean(
    paymentProvider && clean(env.PAYMENT_API_KEY) && clean(env.PAYMENT_WEBHOOK_SECRET),
  );
  const phoneProvider = configuredName(env.PHONE_VERIFICATION_PROVIDER || env.SMS_PROVIDER);
  const phoneConfigured = Boolean(
    phoneProvider
      && clean(env.PHONE_VERIFICATION_API_KEY || env.SMS_API_KEY)
      && clean(env.PHONE_VERIFICATION_SENDER_ID || env.SMS_SENDER_ID),
  );
  const fcmProjectId = clean(env.FCM_PROJECT_ID || env.FIREBASE_PROJECT_ID) || null;
  // FCM HTTP v1 uses a short-lived OAuth token derived from a service
  // account. A project id or the retired legacy server key alone is not
  // enough to claim push delivery is configured.
  const pushConfigured = Boolean(
    fcmProjectId
      && clean(env.FCM_SERVICE_ACCOUNT_EMAIL)
      && clean(env.FCM_SERVICE_ACCOUNT_PRIVATE_KEY),
  );

  return {
    payment: {
      provider: paymentProvider,
      // `configured` is the legacy alias for credentialsConfigured only.
      // Credentials alone never mean a checkout can be created: that also
      // requires a vendor adapter (adapterImplemented) implementing
      // createCheckout, which is what checkoutAvailable reports.
      configured: paymentConfigured,
      credentialsConfigured: paymentConfigured,
      adapterImplemented: false,
      checkoutAvailable: false,
      // The generic HMAC webhook contract below is implemented and the
      // endpoint verifies/processes events once credentials exist, even
      // though no vendor checkout adapter exists yet.
      webhookVerificationAvailable: paymentConfigured,
      mode: paymentConfigured ? 'provider_pending_adapter' : 'manual_admin_fallback',
      currency: clean(env.PAYMENT_CURRENCY || 'EGP').toUpperCase(),
      webhookPath: paymentProvider ? `/api/webhooks/payment/${paymentProvider}` : null,
    },
    phoneVerification: {
      provider: phoneProvider,
      configured: phoneConfigured,
      credentialsConfigured: phoneConfigured,
      adapterImplemented: false,
      sendAvailable: false,
      mode: phoneConfigured ? 'provider_pending_adapter' : 'manual_admin_fallback',
      required: bool(env.REQUIRE_PHONE_VERIFICATION),
      codeTtlSeconds: Math.min(900, Math.max(120, Number(env.PHONE_VERIFICATION_TTL_SECONDS || 600) || 600)),
      maxAttempts: Math.min(10, Math.max(3, Number(env.PHONE_VERIFICATION_MAX_ATTEMPTS || 5) || 5)),
    },
    push: {
      provider: 'fcm',
      projectId: fcmProjectId,
      configured: pushConfigured,
      credentialsConfigured: pushConfigured,
      adapterImplemented: true,
      deliveryAvailable: pushConfigured,
      mode: pushConfigured ? 'fcm_http_v1' : 'in_app_notifications_only',
      api: 'fcm-http-v1',
    },
  };
}

/**
 * Interfaces (duck-typed):
 * PaymentAdapter.createCheckout({purchaseId, captainId, points, amount,
 *   currency, idempotencyKey, returnUrl}) -> {providerCheckoutId, checkoutUrl, status}
 * PaymentAdapter.verifyWebhook({rawBody, headers}) -> normalized event
 * PhoneAdapter.sendCode({phoneE164, code, challengeId, idempotencyKey})
 *   -> {providerMessageId, status}
 * PushAdapter.send({token, platform, title, body, data, idempotencyKey})
 *   -> {providerMessageId, status}
 */
function createProviderAdapters(env = {}, implementations = {}) {
  const status = providerStatus(env);
  if (implementations.payment) {
    status.payment.adapterImplemented = true;
    status.payment.checkoutAvailable = status.payment.credentialsConfigured;
  }
  if (implementations.phoneVerification) {
    status.phoneVerification.adapterImplemented = true;
    status.phoneVerification.sendAvailable = status.phoneVerification.credentialsConfigured;
  }
  const unavailable = (kind, configured, provider) => async () => {
    if (!configured) throw new ProviderNotConfiguredError(kind);
    throw new ProviderAdapterNotImplementedError(kind, provider);
  };
  return {
    status,
    payment: implementations.payment || {
      createCheckout: unavailable('payment', status.payment.configured, status.payment.provider),
      verifyWebhook: unavailable('payment', status.payment.configured, status.payment.provider),
    },
    phoneVerification: implementations.phoneVerification || {
      sendCode: unavailable(
        'phone_verification', status.phoneVerification.configured, status.phoneVerification.provider,
      ),
    },
    push: implementations.push || (status.push.configured
      ? createFcmPushAdapter(env)
      : { send: unavailable('push', false, 'fcm') }),
  };
}

function normalizeEgyptPhone(value) {
  let phone = clean(value).replace(/[\s().-]/g, '');
  if (phone.startsWith('0020')) phone = `+20${phone.slice(4)}`;
  else if (/^01\d{9}$/.test(phone)) phone = `+20${phone.slice(1)}`;
  else if (/^1[0125]\d{8}$/.test(phone)) phone = `+20${phone}`;
  else if (/^201\d{9}$/.test(phone)) phone = `+${phone}`;
  return /^\+20(10|11|12|15)\d{8}$/.test(phone) ? phone : null;
}

function timingSafeEqualText(a, b) {
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

/**
 * Generic HMAC contract for the future adapter. The signed payload is
 * `${timestamp}.${rawBody}` and the header is `sha256=<hex>`. Vendor
 * adapters may replace this with their documented scheme, but must verify
 * over the exact raw bytes before parsing/trusting the event.
 */
function signWebhookPayload(rawBody, secret, timestampSeconds) {
  return crypto.createHmac('sha256', String(secret))
    .update(`${timestampSeconds}.${rawBody}`).digest('hex');
}

function verifyHmacWebhook({ rawBody, signature, timestamp, secret, nowSeconds, toleranceSeconds = 300 }) {
  const ts = Number(timestamp);
  const now = Number(nowSeconds || Math.floor(Date.now() / 1000));
  if (!secret || !Number.isInteger(ts) || Math.abs(now - ts) > toleranceSeconds) return false;
  const provided = clean(signature).replace(/^sha256=/i, '').toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(provided)) return false;
  return timingSafeEqualText(provided, signWebhookPayload(rawBody, secret, ts));
}

function normalizePaymentWebhookEvent(payload = {}) {
  const data = payload.data && typeof payload.data === 'object' ? payload.data : payload;
  const rawStatus = clean(data.status || payload.status).toLowerCase();
  const status = ['paid', 'succeeded', 'success', 'confirmed', 'completed'].includes(rawStatus)
    ? 'confirmed'
    : ['expired', 'expiry'].includes(rawStatus) ? 'expired'
      : ['failed', 'failure', 'declined'].includes(rawStatus) ? 'failed'
        : ['refunded', 'refund', 'refund_succeeded'].includes(rawStatus) ? 'refunded'
          : ['disputed', 'dispute', 'chargeback', 'chargeback_opened'].includes(rawStatus) ? 'disputed'
            : ['cancelled', 'canceled', 'rejected'].includes(rawStatus) ? 'rejected'
              : ['pending', 'processing', 'authorized'].includes(rawStatus) ? 'pending' : null;
  const amount = Number(data.amount ?? payload.amount);
  return {
    eventId: clean(payload.id || payload.eventId || data.eventId) || null,
    type: clean(payload.type || payload.eventType || 'payment.updated') || 'payment.updated',
    purchaseId: clean(data.purchaseId || data.merchantReference || payload.purchaseId) || null,
    providerCheckoutId: clean(data.providerCheckoutId || data.checkoutId || data.transactionId) || null,
    amount: Number.isFinite(amount) ? Math.round(amount * 100) / 100 : null,
    currency: clean(data.currency || payload.currency || 'EGP').toUpperCase(),
    status,
  };
}

function hashSecretValue(value, pepper = '') {
  return crypto.createHash('sha256').update(`${pepper}:${String(value || '')}`).digest('hex');
}

function hashPhoneCode({ challengeId, phoneE164, code, pepper = '' }) {
  return hashSecretValue(`${challengeId}:${phoneE164}:${clean(code)}`, pepper);
}

function verifyPhoneCodeHash({ challengeId, phoneE164, code, expectedHash, pepper = '' }) {
  return timingSafeEqualText(
    hashPhoneCode({ challengeId, phoneE164, code, pepper }), expectedHash,
  );
}

function validatePushDevice(input = {}) {
  const token = clean(input.token);
  const platform = clean(input.platform || 'android').toLowerCase();
  if (token.length < 20 || token.length > 4096 || /\s/.test(token)) {
    return { ok: false, error: 'رمز جهاز الإشعارات غير صحيح' };
  }
  if (!['android', 'ios', 'web'].includes(platform)) {
    return { ok: false, error: 'منصة جهاز الإشعارات غير صحيحة' };
  }
  return { ok: true, token, platform, tokenHash: hashSecretValue(token) };
}

// Privacy: lock-screen/FCM payload is always generic. Sensitive title/body,
// orderId and notificationId stay in the authenticated in-app inbox only.
// A category-only tag/collapse key replaces the previous generic alert of
// the same category instead of stacking duplicates (including an ambiguous
// retry after FCM accepted but the local sent-update was lost).
function buildFcmHttpV1Message({ token, category }) {
  const safeCategory = ['orders', 'support', 'account', 'rewards', 'marketing']
    .includes(category) ? category : 'account';
  const collapseKey = `ingobia-${safeCategory}`;
  // One Android channel per category lets the user silence support,
  // rewards or marketing on the device without silencing orders/account.
  // Only the non-sensitive category travels in data so the foreground
  // bridge can pick the same channel.
  const channelId = `ingobia_${safeCategory}`;
  const urgent = safeCategory === 'orders';
  return {
    message: {
      token,
      notification: { title: 'انجوبيا', body: 'عندك تحديث جديد. افتح انجوبيا للتفاصيل.' },
      data: { type: 'update', category: safeCategory },
      android: {
        priority: urgent ? 'high' : 'normal',
        collapse_key: collapseKey,
        notification: { channel_id: channelId, icon: 'ic_stat_ingobia', color: '#0F766E',
          visibility: 'PRIVATE', tag: collapseKey },
      },
      apns: { headers: { 'apns-priority': urgent ? '10' : '5', 'apns-collapse-id': collapseKey } },
    },
  };
}

class FcmDeliveryError extends Error {
  constructor(message, { status = null, code = 'fcm_send_failed', retryAfterSeconds = null } = {}) {
    super(message);
    this.name = 'FcmDeliveryError';
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
    this.invalidToken = code === 'UNREGISTERED';
    this.retryable = status === 429 || status >= 500 || code === 'QUOTA_EXCEEDED' || code === 'UNAVAILABLE';
  }
}

function normalizePrivateKey(value) {
  return clean(value).replace(/\\n/g, '\n');
}

function base64Url(value) {
  return Buffer.from(value).toString('base64url');
}

function parseRetryAfter(value, nowMs = Date.now()) {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds);
  const when = Date.parse(value);
  return Number.isFinite(when) ? Math.max(0, Math.ceil((when - nowMs) / 1000)) : null;
}

function fcmErrorCode(payload, status) {
  const details = payload?.error?.details;
  if (Array.isArray(details)) {
    const fcmError = details.find((item) => item?.errorCode);
    if (fcmError?.errorCode) return String(fcmError.errorCode);
  }
  return String(payload?.error?.status || `HTTP_${status || 'NETWORK'}`);
}

/**
 * Real FCM HTTP v1 sender. The service-account private key is read only from
 * server env/secret storage, used to sign a short-lived OAuth JWT assertion,
 * and never returned or logged. fetchImpl/now are injectable for tests.
 */
// C-18: every upstream call is time-bounded so a hanging OAuth/FCM
// endpoint cannot stall the outbox worker indefinitely.
const FCM_UPSTREAM_TIMEOUT_MS = 10000;
function createFcmPushAdapter(env = {}, { fetchImpl = globalThis.fetch, now = () => Date.now(), timeoutMs = FCM_UPSTREAM_TIMEOUT_MS } = {}) {
  const upstreamTimeoutMs = Math.min(30000, Math.max(1000, Number(timeoutMs) || FCM_UPSTREAM_TIMEOUT_MS));
  const projectId = clean(env.FCM_PROJECT_ID || env.FIREBASE_PROJECT_ID);
  const clientEmail = clean(env.FCM_SERVICE_ACCOUNT_EMAIL);
  const privateKey = normalizePrivateKey(env.FCM_SERVICE_ACCOUNT_PRIVATE_KEY);
  if (!projectId || !clientEmail || !privateKey) throw new ProviderNotConfiguredError('push');
  if (typeof fetchImpl !== 'function') throw new Error('fetch is required for FCM HTTP v1');
  let cachedToken = null;
  let cachedTokenExpiresAt = 0;
  let tokenRequest = null;

  async function accessToken() {
    if (cachedToken && cachedTokenExpiresAt - now() > 60_000) return cachedToken;
    if (tokenRequest) return tokenRequest;
    tokenRequest = (async () => {
      const iat = Math.floor(now() / 1000);
      const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
      const claims = base64Url(JSON.stringify({
        iss: clientEmail,
        scope: 'https://www.googleapis.com/auth/firebase.messaging',
        aud: 'https://oauth2.googleapis.com/token',
        iat,
        exp: iat + 3600,
      }));
      const unsigned = `${header}.${claims}`;
      let signature;
      try {
        signature = crypto.sign('RSA-SHA256', Buffer.from(unsigned), privateKey).toString('base64url');
      } catch {
        throw new FcmDeliveryError('FCM service-account private key is invalid', { code: 'FCM_INVALID_PRIVATE_KEY' });
      }
      const response = await fetchImpl('https://oauth2.googleapis.com/token', {
        method: 'POST',
        signal: AbortSignal.timeout(upstreamTimeoutMs),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion: `${unsigned}.${signature}`,
        }).toString(),
      }).catch(() => { throw new FcmDeliveryError('FCM OAuth request failed', { code: 'UNAVAILABLE' }); });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.access_token) {
        throw new FcmDeliveryError('FCM OAuth token exchange failed', {
          status: response.status,
          code: fcmErrorCode(payload, response.status),
          retryAfterSeconds: parseRetryAfter(response.headers?.get?.('retry-after'), now()),
        });
      }
      cachedToken = payload.access_token;
      cachedTokenExpiresAt = now() + Math.max(60, Number(payload.expires_in || 3600)) * 1000;
      return cachedToken;
    })();
    try { return await tokenRequest; } finally { tokenRequest = null; }
  }

  return {
    async send(input = {}) {
      const token = await accessToken();
      const response = await fetchImpl(
        `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/messages:send`,
        {
          method: 'POST',
          signal: AbortSignal.timeout(upstreamTimeoutMs),
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(buildFcmHttpV1Message(input)),
        },
      ).catch(() => { throw new FcmDeliveryError('FCM send request failed', { code: 'UNAVAILABLE' }); });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.name) {
        throw new FcmDeliveryError('FCM rejected the notification', {
          status: response.status,
          code: fcmErrorCode(payload, response.status),
          retryAfterSeconds: parseRetryAfter(response.headers?.get?.('retry-after'), now()),
        });
      }
      return { providerMessageId: payload.name, status: 'sent' };
    },
  };
}

module.exports = {
  PAYMENT_PROVIDER_STATUSES,
  PUSH_DELIVERY_STATUSES,
  providerStatus,
  createProviderAdapters,
  normalizeEgyptPhone,
  signWebhookPayload,
  verifyHmacWebhook,
  normalizePaymentWebhookEvent,
  hashSecretValue,
  verifyPhoneCodeHash,
  validatePushDevice,
  buildFcmHttpV1Message,
  createFcmPushAdapter,
};
