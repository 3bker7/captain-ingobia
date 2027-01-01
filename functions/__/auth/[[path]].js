// Transparent same-domain proxy for Firebase Auth helper pages.
// Required so signInWithRedirect works in browsers blocking third-party storage.
export async function onRequest(context) {
  const incoming = new URL(context.request.url);
  const upstream = new URL(incoming.pathname + incoming.search, 'https://captain-ingobia.firebaseapp.com');
  const headers = new Headers(context.request.headers);
  headers.delete('host');
  const response = await fetch(upstream, {
    method: context.request.method,
    headers,
    body: ['GET', 'HEAD'].includes(context.request.method) ? undefined : context.request.body,
    redirect: 'manual',
    signal: AbortSignal.timeout(30000),
  });
  const outHeaders = new Headers(response.headers);
  // Firebase helper must frame same-origin only; never drop framing
  // protection entirely (audit 2027-01-01).
  outHeaders.set('Content-Security-Policy', "frame-ancestors 'self'");
  outHeaders.set('X-Frame-Options', 'SAMEORIGIN');
  outHeaders.set('Cache-Control', 'no-store');
  outHeaders.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers: outHeaders });
}
