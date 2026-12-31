'use strict';

const crypto = require('node:crypto');

const FIREBASE_JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
let jwksCache = { keys: null, expiresAt: 0 };
let jwksInFlight = null;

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
async function fetchJwks(fetchImpl = fetch, { force = false } = {}) {
  if (!force && jwksCache.keys && Date.now() < jwksCache.expiresAt) return jwksCache.keys;
  if (jwksInFlight) return jwksInFlight;
  jwksInFlight = (async () => {
    let response; let body;
    try {
      response = await fetchImpl(FIREBASE_JWKS_URL, { headers: { Accept: 'application/json' } });
      if (!response.ok) throw new Error('jwks_http_error');
      body = await response.json();
      if (!Array.isArray(body.keys)) throw new Error('jwks_invalid');
    } catch {
      if (jwksCache.keys) return jwksCache.keys;
      const error = authError('تعذر التحقق من حساب Google الآن');
      error.status = 503; error.code = 'google_backend_unavailable'; throw error;
    }
    const maxAge = Number(String(response.headers.get('cache-control') || '').match(/max-age=(\d+)/)?.[1] || 3600);
    jwksCache = { keys: body.keys, expiresAt: Date.now() + Math.max(60, maxAge) * 1000 };
    return body.keys;
  })().finally(() => { jwksInFlight = null; });
  return jwksInFlight;
}

async function verifyFirebaseGoogleIdToken(idToken, options = {}) {
  const projectId = options.projectId || process.env.FIREBASE_PROJECT_ID || 'captain-ingobia';
  const nowSeconds = Math.floor((options.nowMs ?? Date.now()) / 1000);
  const parts = String(idToken || '').split('.');
  if (parts.length !== 3) throw authError();
  const header = decodeJson(parts[0]);
  const payload = decodeJson(parts[1]);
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
  if (!email || payload.email_verified !== true) throw authError('يلزم بريد Google موثّق');
  let keys = options.jwks || await fetchJwks(options.fetchImpl);
  let jwk = keys.find((key) => key.kid === header.kid && key.kty === 'RSA');
  if (!jwk && !options.jwks) { keys = await fetchJwks(options.fetchImpl, { force: true }); jwk = keys.find((key) => key.kid === header.kid && key.kty === 'RSA'); }
  if (!jwk) throw authError();
  let valid = false;
  try {
    const publicKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
    valid = crypto.verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), publicKey, Buffer.from(parts[2], 'base64url'));
  } catch { valid = false; }
  if (!valid) throw authError();
  return {
    subject: payload.sub,
    email,
    name: String(payload.name || '').trim(),
    picture: typeof payload.picture === 'string' ? payload.picture : null,
  };
}

module.exports = { verifyFirebaseGoogleIdToken, FIREBASE_JWKS_URL };
