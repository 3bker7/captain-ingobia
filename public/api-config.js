// Production API for Captain Ingobia.
//
// Web (ingobia.pages.dev and its preview deployments) calls the API
// SAME-ORIGIN: /api/* is proxied to the API Worker by the Pages Function in
// functions/api/[[path]].js. Calling workers.dev directly from the browser
// is cross-site (pages.dev/workers.dev are public-suffix domains), so the
// SameSite=Lax refresh cookie was never sent and web session renewal was
// impossible (P0 A1, docs/security-audit-2026-12-31/auth-sessions.md).
// The SPA fallback must never answer /api/*: public/_routes.json routes
// /api/* to the Function before static assets.
//
// Native shells (Capacitor/Android) have no Pages origin, so they keep
// calling the Worker directly with Bearer + Keystore refresh, unchanged.
// A stale localStorage override from old builds must not redirect
// production traffic.
(function () {
  var host = window.location.hostname;
  var isNativeShell = Boolean(window.Capacitor)
    || window.location.protocol === 'capacitor:'
    || window.location.protocol === 'file:';
  var isLocalDev = host === 'localhost' || host === '127.0.0.1';
  var override = '';
  try { override = localStorage.getItem('ingobia_api_base') || ''; } catch (e) { override = ''; }
  if (!isLocalDev && override) {
    try { localStorage.removeItem('ingobia_api_base'); } catch (e) { /* ignore */ }
    override = '';
  }
  window.CAPTAIN_INGOBIA_API_BASE = isNativeShell
    ? 'https://captain-ingobia-api.a7med3bker.workers.dev'
    : (isLocalDev ? override : '');
})();
