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

const PAYMENT_STATUSES = Object.freeze([
  'pending', 'pending_provider', 'pending_manual_review', 'confirmed', 'rejected', 'expired',
]);
const PHONE_VERIFICATION_STATUSES = Object.freeze([
  'unverified', 'pending_provider', 'pending', 'verified', 'expired', 'failed',
]);
const PUSH_DELIVERY_STATUSES = Object.freeze([
  'pending', 'pending_provider', 'skipped_provider_not_configured', 'sent', 'failed', 'invalid_token',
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
      configured: paymentConfigured,
      adapterImplemented: false,
      mode: paymentConfigured ? 'provider_pending_adapter' : 'manual_admin_fallback',
      currency: clean(env.PAYMENT_CURRENCY || 'EGP').toUpperCase(),
      webhookPath: paymentProvider ? `/api/webhooks/payment/${paymentProvider}` : null,
    },
    phoneVerification: {
      provider: phoneProvider,
      configured: phoneConfigured,
      adapterImplemented: false,
      mode: phoneConfigured ? 'provider_pending_adapter' : 'manual_admin_fallback',
      required: bool(env.REQUIRE_PHONE_VERIFICATION),
      codeTtlSeconds: Math.min(900, Math.max(120, Number(env.PHONE_VERIFICATION_TTL_SECONDS || 600) || 600)),
      maxAttempts: Math.min(10, Math.max(3, Number(env.PHONE_VERIFICATION_MAX_ATTEMPTS || 5) || 5)),
    },
    push: {
      provider: 'fcm',
      projectId: fcmProjectId,
      configured: pushConfigured,
      adapterImplemented: false,
      mode: pushConfigured ? 'provider_pending_adapter' : 'in_app_notifications_only',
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
    push: implementations.push || {
      send: unavailable('push', status.push.configured, 'fcm'),
    },
  };
}

function normalizeEgyptPhone(value) {
  let phone = clean(value).replace(/[\s()-]/g, '');
  if (phone.startsWith('0020')) phone = `+20${phone.slice(4)}`;
  else if (/^01\d{9}$/.test(phone)) phone = `+20${phone.slice(1)}`;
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
    : ['failed', 'cancelled', 'canceled', 'rejected', 'declined'].includes(rawStatus)
      ? 'rejected'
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

function buildFcmHttpV1Message({ token, title, body, data = {}, notificationId, orderId }) {
  const stringData = {};
  for (const [key, value] of Object.entries({ ...data, notificationId, orderId })) {
    if (value !== undefined && value !== null && value !== '') stringData[key] = String(value);
  }
  return {
    message: {
      token,
      notification: { title: String(title || ''), body: String(body || '') },
      data: stringData,
      android: { priority: 'high' },
      apns: { headers: { 'apns-priority': '10' } },
    },
  };
}

module.exports = {
  PAYMENT_STATUSES,
  PHONE_VERIFICATION_STATUSES,
  PUSH_DELIVERY_STATUSES,
  ProviderNotConfiguredError,
  ProviderAdapterNotImplementedError,
  providerStatus,
  createProviderAdapters,
  normalizeEgyptPhone,
  signWebhookPayload,
  verifyHmacWebhook,
  normalizePaymentWebhookEvent,
  hashSecretValue,
  hashPhoneCode,
  verifyPhoneCodeHash,
  validatePushDevice,
  buildFcmHttpV1Message,
};
