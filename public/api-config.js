// Production API for Captain Ingobia. The public Pages domain and native
// shells must always call the Worker API, never Pages SPA fallback (/api/*
// on ingobia.pages.dev returns index.html). A stale localStorage override
// from old builds must not redirect production traffic.
(function () {
  var host = window.location.hostname;
  var isNativeShell = Boolean(window.Capacitor)
    || window.location.protocol === 'capacitor:'
    || window.location.protocol === 'file:';
  var isProductionHost = host === 'ingobia.pages.dev' || host.endsWith('.ingobia.pages.dev');
  var isLocalDev = host === 'localhost' || host === '127.0.0.1';
  var override = '';
  try { override = localStorage.getItem('ingobia_api_base') || ''; } catch (e) { override = ''; }
  if (!isLocalDev && override) {
    try { localStorage.removeItem('ingobia_api_base'); } catch (e) { /* ignore */ }
    override = '';
  }
  window.CAPTAIN_INGOBIA_API_BASE = isProductionHost || isNativeShell
    ? 'https://captain-ingobia-api.a7med3bker.workers.dev'
    : (isLocalDev ? override : '');
})();
