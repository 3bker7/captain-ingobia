// Web: same-origin /api/* via Pages Function proxy (refresh cookie is
// SameSite=Lax, so cross-site workers.dev calls could never renew).
// Native shells call the Worker directly with Bearer/Keystore refresh.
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
