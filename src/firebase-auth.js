'use strict';

const crypto = require('node:crypto');

const FIREBASE_JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
// C-18 bounds: a hanging JWKS endpoint must not hang sign-in, an unknown
// kid must not force an upstream fetch per attempt, and stale keys are
// only a bounded outage bridge, never an indefinite trust extension.
const JWKS_FETCH_TIMEOUT_MS = 5000;
const JWKS_FORCE_COOLDOWN_MS = 60 * 1000;
const JWKS_NEGATIVE_CACHE_MS = 60 * 1000;
const JWKS_STALE_MAX_MS = 24 * 60 * 60 * 1000;
const JWKS_MAX_AGE_CAP_SECONDS = 6 * 60 * 60;
let jwksCache = { keys: null, expiresAt: 0, fetchedAt: 0 };
let jwksInFlight = null;
let jwksLastForceAt = 0;
const jwksNegativeKids = new Map();

function resetJwksCacheForTests() {
  jwksCache = { keys: null, expiresAt: 0, fetchedAt: 0 };
  jwksInFlight = null;
  jwksLastForceAt = 0;
  jwksNegativeKids.clear();
}

function authError(message = 'تعذر التحقق من حساب Google') {
  const error = new Error(message);
  error.status = 401;
  error.code = 'invalid_google_token';
  return error;
}
function decodeJson(segment) {
  try { return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8')); }
  catch { throw authError(); }
}
async function fetchJwks(fetchImpl = fetch, { force = false, nowMs = Date.now() } = {}) {
  if (!force && jwksCache.keys && nowMs < jwksCache.expiresAt) return jwksCache.keys;
  if (jwksInFlight) return jwksInFlight;
  jwksInFlight = (async () => {
    let response; let body;
    try {
      response = await fetchImpl(FIREBASE_JWKS_URL, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(JWKS_FETCH_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error('jwks_http_error');
      body = await response.json();
      if (!Array.isArray(body.keys)) throw new Error('jwks_invalid');
    } catch {
      // Stale keys bridge a transient outage only within a hard age bound.
      if (jwksCache.keys && nowMs - jwksCache.fetchedAt < JWKS_STALE_MAX_MS) return jwksCache.keys;
      const error = authError('تعذر التحقق من حساب Google الآن');
      error.status = 503; error.code = 'google_backend_unavailable'; throw error;
    }
    const maxAge = Number(String(response.headers.get('cache-control') || '').match(/max-age=(\d+)/)?.[1] || 3600);
    const ttlSeconds = Math.min(JWKS_MAX_AGE_CAP_SECONDS, Math.max(60, maxAge));
    jwksCache = { keys: body.keys, expiresAt: nowMs + ttlSeconds * 1000, fetchedAt: nowMs };
    return body.keys;
  })().finally(() => { jwksInFlight = null; });
  return jwksInFlight;
}

async function verifyFirebaseGoogleIdToken(idToken, options = {}) {
  const projectId = options.projectId || process.env.FIREBASE_PROJECT_ID || 'captain-ingobia';
  const nowMs = options.nowMs ?? Date.now();
  const nowSeconds = Math.floor(nowMs / 1000);
  const parts = String(idToken || '').split('.');
  if (parts.length !== 3) throw authError();
  const header = decodeJson(parts[0]);
  const payload = decodeJson(parts[1]);
  if (!header || typeof header !== 'object' || Array.isArray(header)
    || !payload || typeof payload !== 'object' || Array.isArray(payload)) throw authError();
  if (header.alg !== 'RS256' || !header.kid) throw authError();
  if (payload.aud !== projectId) throw authError();
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) throw authError();
  if (!payload.sub || typeof payload.sub !== 'string') throw authError();
  if (!Number.isFinite(payload.exp) || payload.exp <= nowSeconds) throw authError('انتهت جلسة Google، حاول مرة أخرى');
  if (!Number.isFinite(payload.iat) || payload.iat > nowSeconds + 60) throw authError();
  if (!Number.isFinite(payload.auth_time) || payload.auth_time > nowSeconds + 60) throw authError();
  const provider = payload.firebase?.sign_in_provider;
  if (provider !== 'google.com') throw authError();
  const email = String(payload.email || '').trim().toLowerCase();
  let keys = options.jwks || await fetchJwks(options.fetchImpl, { nowMs });
  let jwk = keys.find((key) => key.kid === header.kid && key.kty === 'RSA');
  if (!jwk && !options.jwks) {
    // Key rotation: refresh once instead of rejecting a valid new token,
    // but bounded (C-18): a kid already proven unknown is negative-cached
    // and forced refreshes are cooled down, so random-kid floods cannot
    // turn into an upstream fetch per attempt.
    const negativeUntil = jwksNegativeKids.get(header.kid) || 0;
    if (negativeUntil <= nowMs && nowMs - jwksLastForceAt >= JWKS_FORCE_COOLDOWN_MS) {
      jwksLastForceAt = nowMs;
      keys = await fetchJwks(options.fetchImpl, { force: true, nowMs });
      jwk = keys.find((key) => key.kid === header.kid && key.kty === 'RSA');
    }
    if (!jwk) {
      if (jwksNegativeKids.size >= 256) jwksNegativeKids.clear();
      jwksNegativeKids.set(header.kid, nowMs + JWKS_NEGATIVE_CACHE_MS);
    }
  }
  if (!jwk) throw authError();
  let valid = false;
  try {
    const publicKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
    valid = crypto.verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), publicKey, Buffer.from(parts[2], 'base64url'));
  } catch { valid = false; }
  if (!valid) throw authError();
  // Specific only after the signature proves these claims are Google's:
  // a forged token must not be able to elicit an account-state answer.
  if (!email || payload.email_verified !== true) {
    const error = authError('بريد Google ده مش موثّق. وثّقه أو جرّب حساب Google تاني.');
    error.code = 'google_email_unverified';
    throw error;
  }
  return {
    subject: payload.sub,
    // auth_time (seconds) lets step-up checks require a *recent* Google
    // sign-in, not merely an unexpired ID token minted from an old session.
    authTime: payload.auth_time,
    email,
    name: String(payload.name || '').trim(),
    picture: typeof payload.picture === 'string' ? payload.picture : null,
  };
}

module.exports = {
  verifyFirebaseGoogleIdToken, FIREBASE_JWKS_URL,
  JWKS_FETCH_TIMEOUT_MS, JWKS_FORCE_COOLDOWN_MS, JWKS_NEGATIVE_CACHE_MS,
  JWKS_STALE_MAX_MS, resetJwksCacheForTests,
};
