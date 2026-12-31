// Same-origin API proxy (P0 A1, docs/security-audit-2026-12-31/auth-sessions.md).
//
// The web app is served from ingobia.pages.dev while the API Worker lives on
// captain-ingobia-api.a7med3bker.workers.dev. pages.dev and workers.dev are
// both public-suffix domains, so a direct browser call is cross-site: the
// SameSite=Lax refresh cookie is never sent, Brave blocks the third-party
// cookie anyway, and the Worker rejects Sec-Fetch-Site: cross-site refresh.
// Web session renewal was therefore impossible in production.
//
// This Pages Function makes /api/* same-origin: the browser sends the
// host-only pages.dev cookies here, and we forward the request to the API
// Worker (service binding when configured, public workers.dev URL as the
// fallback) preserving Cookie/Authorization and every Set-Cookie, so the
// refresh cookie actually round-trips. Android keeps calling the Worker
// directly (public/api-config.js) and is untouched by this proxy.
//
// Trust rules:
// - Origin is canonicalized ONLY for this project's own Pages origins
//   (production + preview deployments of the same project). A foreign
//   Origin is forwarded untouched and the Worker rejects it as before.
// - Client-supplied proxy-identity headers are always stripped. The real
//   client IP is forwarded for rate limiting only together with the
//   API_PROXY_SECRET shared secret (Pages env + Worker env); without the
//   secret the Worker ignores the forwarded IP and uses CF-Connecting-IP,
//   exactly as before this proxy existed.
const UPSTREAM = 'https://captain-ingobia-api.a7med3bker.workers.dev';
const CANONICAL_ORIGIN = 'https://ingobia.pages.dev';

function isProjectOrigin(origin) {
  try {
    const url = new URL(origin);
    return url.protocol === 'https:'
      && (url.hostname === 'ingobia.pages.dev' || url.hostname.endsWith('.ingobia.pages.dev'));
  } catch { return false; }
}

export async function onRequest(context) {
  const incoming = new URL(context.request.url);
  const upstream = new URL(incoming.pathname + incoming.search, UPSTREAM);
  const headers = new Headers(context.request.headers);
  headers.delete('host');
  const clientIp = headers.get('cf-connecting-ip') || '';
  headers.delete('x-ingobia-proxy-secret');
  headers.delete('x-ingobia-client-ip');
  const origin = headers.get('origin');
  if (origin && isProjectOrigin(origin)) headers.set('origin', CANONICAL_ORIGIN);

  const useBinding = Boolean(context.env && context.env.API && typeof context.env.API.fetch === 'function');
  if (!useBinding) {
    // Public-URL hop: Cloudflare rewrites cf-* at the Worker edge, so drop
    // them here and carry the client IP only under the shared secret.
    for (const name of [...headers.keys()]) {
      if (name.startsWith('cf-')) headers.delete(name);
    }
    const secret = context.env && context.env.API_PROXY_SECRET;
    if (secret && clientIp) {
      headers.set('x-ingobia-proxy-secret', secret);
      headers.set('x-ingobia-client-ip', clientIp);
    }
  }
  // With the service binding there is no public hop: the original
  // cf-connecting-ip header reaches the Worker unchanged.

  // C-18: bound the upstream hop so a hanging Worker cannot pin the proxy.
  const init = { method: context.request.method, headers, redirect: 'manual',
    signal: AbortSignal.timeout(30000) };
  if (!['GET', 'HEAD'].includes(context.request.method)) init.body = context.request.body;
  const response = useBinding
    ? await context.env.API.fetch(new Request(upstream, init))
    : await fetch(upstream, init);

  const outHeaders = new Headers(response.headers);
  // Preserve EVERY Set-Cookie (session + refresh). A plain Headers copy can
  // fold them into one comma-joined value, which browsers then misparse.
  const setCookies = typeof response.headers.getSetCookie === 'function'
    ? response.headers.getSetCookie() : [];
  if (setCookies.length) {
    outHeaders.delete('set-cookie');
    for (const cookie of setCookies) outHeaders.append('set-cookie', cookie);
  }
  // The body stream is passed through (fetch already decoded it), so the
  // upstream length/encoding hop headers must not be replayed.
  outHeaders.delete('content-length');
  outHeaders.delete('content-encoding');
  outHeaders.delete('transfer-encoding');
  outHeaders.delete('connection');
  outHeaders.set('Cache-Control', 'no-store');
  return new Response(response.body, {
    status: response.status, statusText: response.statusText, headers: outHeaders,
  });
}
