// Production API for Captain Ingobia. Local web development keeps same-origin
// API; Capacitor/native shells and the public Pages domain use the Worker API.
(function () {
  var host = window.location.hostname;
  var isNativeShell = Boolean(window.Capacitor)
    || window.location.protocol === 'capacitor:'
    || window.location.protocol === 'file:';
  window.CAPTAIN_INGOBIA_API_BASE = host === 'ingobia.pages.dev' || isNativeShell
    ? 'https://captain-ingobia-api.a7med3bker.workers.dev'
    : '';
})();
