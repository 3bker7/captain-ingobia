// Production API for Captain Ingobia. Local development keeps same-origin API.
window.CAPTAIN_INGOBIA_API_BASE = window.location.hostname === 'ingobia.pages.dev'
  ? 'https://captain-ingobia-api.a7med3bker.workers.dev'
  : '';
