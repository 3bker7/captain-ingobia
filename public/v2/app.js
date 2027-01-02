/* الواجهة الجديدة — شريحة الأساس والرئيسية.
   كل نص ظاهر من copy.js، والخادم الحالي هو صاحب القرار؛
   هذه الواجهة تعرض وتطلب فقط، ولا تحسب مالًا ولا تمنح صلاحية. */
(function () {
  'use strict';
  var copy = window.INGOBIA_COPY || {};
  function t(key) { return copy[key] || key; }

  var ICONS = {
    ride: '<circle cx="7" cy="17" r="2"/><circle cx="17" cy="17" r="2"/><path d="M5 17h-1v-5l2-5h9l3 5h1v5h-2M7 12h11"/>',
    buy: '<path d="M4 9h16l-1.5 10h-13z"/><path d="M8 9a4 4 0 0 1 8 0"/>',
    deliver: '<path d="M4 8l8-4 8 4v8l-8 4-8-4z"/><path d="M4 8l8 4 8-4M12 12v8"/>',
    install: '<path d="M12 4v10M7 10l5 5 5-5"/><path d="M5 20h14"/>',
    captain: '<path d="M5 13a7 7 0 0 1 14 0z"/><path d="M3 13h18"/>',
    home: '<path d="M4 11l8-7 8 7"/><path d="M6 10v10h12V10"/>',
    orders: '<path d="M7 3h10v18l-2-1.5L13 21l-1-1.5L11 21l-2-1.5L7 21z"/><path d="M10 8h4M10 12h4"/>',
    account: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 5-6 8-6s6.5 2 8 6"/>',
    check: '<path d="M5 13l4 4L19 7"/>',
    support: '<path d="M4 12a8 8 0 0 1 16 0"/><path d="M4 12v3a2 2 0 0 0 2 2h1v-7H6a2 2 0 0 0-2 2zM20 12v3a2 2 0 0 1-2 2h-1v-7h1a2 2 0 0 1 2 2z"/><path d="M17 19a4 4 0 0 1-4 2"/>',
    bell: '<path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 3h-15z"/><path d="M10 21a2.2 2.2 0 0 0 4 0"/>',
    pin: '<path d="M12 21s-7-5.5-7-11a7 7 0 0 1 14 0c0 5.5-7 11-7 11z"/><circle cx="12" cy="10" r="2.6"/>',
    theme: '<circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.5 4.5l2 2M17.5 17.5l2 2M19.5 4.5l-2 2M6.5 17.5l-2 2"/>',
    star: '<path d="M12 3l2.7 5.6 6.1.8-4.5 4.2 1.1 6-5.4-2.9-5.4 2.9 1.1-6L3.2 9.4l6.1-.8z"/>',
    go: '<path d="M15 5l-7 7 7 7"/>',
  };
  function icon(name) {
    // Explicit intrinsic size: an icon must stay icon-sized even if it is
    // briefly paired with an older cached stylesheet during an update.
    return '<svg class="ingobia-icon" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ' +
      'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + (ICONS[name] || '') + '</svg>';
  }

  /* أولوية حالات لا تُكسر: خطأ ← طلب جارٍ ← فراغ ← محتوى.
     الفراغ لا يظهر أبدًا أثناء طلب جارٍ. */
  function pickState(s) {
    if (s.error) return 'error';
    if (s.loading) return 'loading';
    if (s.empty) return 'empty';
    return 'content';
  }
  window.INGOBIA_V2 = { pickState: pickState };

  document.querySelectorAll('[data-copy]').forEach(function (el) {
    el.textContent = t(el.getAttribute('data-copy'));
  });
  document.querySelectorAll('[data-copy-aria]').forEach(function (el) {
    el.setAttribute('aria-label', t(el.getAttribute('data-copy-aria')));
  });
  document.querySelectorAll('[data-icon]').forEach(function (el) {
    el.innerHTML = icon(el.getAttribute('data-icon'));
  });
  document.title = t('brand.name');

  var themeBtn = document.getElementById('themeBtn');
  themeBtn.innerHTML = icon('theme');
  function applyTheme(name) {
    document.documentElement.setAttribute('data-theme', name);
    try { localStorage.setItem('ingobia-v2-theme', name); } catch (e) { /* ignore */ }
  }
  var savedTheme = null;
  try { savedTheme = localStorage.getItem('ingobia-v2-theme'); } catch (e) { /* ignore */ }
  if (savedTheme === 'dark' || savedTheme === 'light') applyTheme(savedTheme);
  else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) applyTheme('dark');
  themeBtn.addEventListener('click', function () {
    applyTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');
  });

  var toast = document.getElementById('toast');
  var toastTimer = null;
  function showToast(text) {
    toast.textContent = text;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toast.hidden = true; }, 2600);
  }

  /* تثبيت صادق: الزر يظهر فقط لما المتصفح يعرض التثبيت فعلًا
     (beforeinstallprompt)، ومن غيره إرشاد يدوي حسب الجهاز،
     والمثبت أصلًا لا يُعرض عليه زر وهمي. */
  var deferredInstall = null;
  var installBtn = document.getElementById('installBtn');
  var installMsg = document.getElementById('installMsg');
  function isInstalledApp() {
    return Boolean((window.matchMedia
      && window.matchMedia('(display-mode: standalone)').matches)
      || window.navigator.standalone);
  }
  function isAppleTouchDevice() {
    var ua = window.navigator.userAgent || '';
    return /iphone|ipad|ipod/i.test(ua)
      || (window.navigator.platform === 'MacIntel'
        && window.navigator.maxTouchPoints > 1);
  }
  function renderInstall() {
    if (isInstalledApp()) {
      installBtn.hidden = true;
      installMsg.textContent = t('action.installDone');
      return;
    }
    installBtn.hidden = !deferredInstall;
    installMsg.textContent = deferredInstall ? ''
      : t(isAppleTouchDevice() ? 'action.installIos' : 'action.installManual');
  }
  window.addEventListener('beforeinstallprompt', function (event) {
    event.preventDefault();
    deferredInstall = event;
    renderInstall();
  });
  window.addEventListener('appinstalled', function () {
    deferredInstall = null;
    installBtn.hidden = true;
    installMsg.textContent = t('action.installDone');
  });
  installBtn.addEventListener('click', function () {
    if (!deferredInstall) { renderInstall(); return; }
    var promptEvent = deferredInstall;
    deferredInstall = null;
    installBtn.hidden = true;
    promptEvent.prompt();
    promptEvent.userChoice.then(function (choice) {
      installMsg.textContent = t(choice && choice.outcome === 'accepted'
        ? 'action.installStarted' : 'action.installDismissed');
    }).catch(function () { renderInstall(); });
  });
  renderInstall();
  if ('serviceWorker' in window.navigator
    && window.location.protocol.indexOf('http') === 0) {
    var swLoadedAt = Date.now();
    var hadSwController = Boolean(window.navigator.serviceWorker.controller);
    window.navigator.serviceWorker.addEventListener('controllerchange', function () {
      // A page that started under the previous worker may have mixed
      // generations of HTML/CSS/copy. Reload once, only while it is still
      // fresh, so the new worker serves one coherent generation. Drafts
      // and the signed-in session are preserved; no user data is cleared.
      if (!hadSwController || Date.now() - swLoadedAt > 20000) return;
      try {
        if (window.sessionStorage.getItem('ingobia-sw-coherent-reload') === '1') return;
        window.sessionStorage.setItem('ingobia-sw-coherent-reload', '1');
      } catch (e) { /* reload guard is best-effort */ }
      window.location.reload();
    });
    window.navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
      .then(function (registration) {
        function activateWaiting() {
          if (registration.waiting && window.navigator.serviceWorker.controller) {
            registration.waiting.postMessage({ type: 'SKIP_WAITING' });
          }
        }
        activateWaiting();
        registration.addEventListener('updatefound', function () {
          var installing = registration.installing;
          if (!installing) return;
          installing.addEventListener('statechange', function () {
            if (installing.state === 'installed') activateWaiting();
          });
        });
        return registration.update();
      })
      .catch(function () {
        /* التثبيت اليدوي يفضل متاحًا لو التسجيل فشل */
      });
  }


  /* تنبيه تحديث APK داخل التطبيق الأصلي بس: النسخة الحالية من الجهاز
     نفسه (Capacitor App)، والأحدث وحد الإلزام ورابط التنزيل من إعدادات
     الخادم بس، بلا نسخة أو رابط مكتوبين هنا وبلا تنزيل تلقائي.
     التأجيل يوم واحد للاختياري بس وبنفس مفاتيح الواجهة الحالية؛
     الإلزامي بقاعدة خادم صريحة (حد أدنى أعلى من الحالية) لا يتأجل. */
  function isNativeApp() {
    var cap = window.Capacitor;
    return Boolean((cap && cap.isNativePlatform && cap.isNativePlatform())
      || window.location.protocol === 'capacitor:'
      || window.location.protocol === 'file:');
  }
  var apkUpdateState = {
    loading: isNativeApp(), error: false, decision: null,
    currentName: '', seq: 0,
  };
  function apkVersionCode(value) {
    var code = Number(value);
    return Number.isInteger(code) && code > 0 ? code : 0;
  }
  function apkVersionName(value) {
    var name = String(value == null ? '' : value).trim();
    return /^[0-9]+(\.[0-9]+){0,3}$/.test(name) ? name : '';
  }
  function apkDownloadUrl(value) {
    try {
      var url = new URL(String(value || ''));
      if (url.protocol !== 'https:' || url.username || url.password) return '';
      return url.href;
    } catch (e) { return ''; }
  }
  function apkUpdateDecision(currentCode, androidApp, dismissedVersion,
    deferredUntil, now) {
    var current = apkVersionCode(currentCode);
    var app = androidApp && typeof androidApp === 'object' ? androidApp : {};
    var latest = apkVersionCode(app.latestVersionCode);
    var minimum = Number(app.minimumSupportedVersionCode);
    if (!current || !latest || !Number.isInteger(minimum) || minimum < 0) {
      return { kind: 'invalid' };
    }
    if (latest <= current) {
      return minimum > current ? { kind: 'invalid' }
        : { kind: 'upToDate', currentCode: current, latestCode: latest };
    }
    var latestName = apkVersionName(app.latestVersionName);
    var downloadUrl = apkDownloadUrl(app.downloadUrl);
    if (!latestName || !downloadUrl || minimum > latest) {
      return { kind: 'invalid' };
    }
    var required = minimum > current;
    if (!required && Number(dismissedVersion || 0) >= latest
      && Number(deferredUntil || 0) > now) {
      return { kind: 'deferred', currentCode: current, latestCode: latest };
    }
    return {
      kind: required ? 'required' : 'optional',
      currentCode: current, latestCode: latest, latestName: latestName,
      downloadUrl: downloadUrl,
    };
  }
  function apkHelpHtml() {
    return '<details class="faq"><summary>' + esc(t('apkUpdate.helpQ')) +
      '</summary><p>' + esc(t('apkUpdate.helpA')) + '</p><p>' +
      esc(t('apkUpdate.helpB')) + '</p></details>';
  }
  function renderApkUpdate() {
    var host = document.getElementById('apkUpdateRegion');
    if (!host) return;
    if (!isNativeApp()) { host.innerHTML = ''; return; }
    var s = apkUpdateState;
    var d = s.decision;
    if (d && d.kind === 'deferred' && !s.error) { host.innerHTML = ''; return; }
    var html = '';
    if (s.loading && !d) {
      html = '<div class="apk-update">' +
        loadingCard('apkUpdate.loading', false) + apkHelpHtml() + '</div>';
    } else if (s.error && !d) {
      html = '<div class="apk-update"><div class="state-card error-card" ' +
        'role="alert"><p><strong>' + esc(t('apkUpdate.errorTitle')) +
        '</strong></p><p class="sub">' + esc(t('apkUpdate.errorSub')) +
        '</p><button class="retry-btn" type="button" id="apkUpdateRetry">' +
        esc(t('action.retry')) + '</button></div>' + apkHelpHtml() + '</div>';
    } else if (d && d.kind === 'upToDate') {
      html = '<div class="apk-update"><div class="state-card" role="status">' +
        '<p><strong>' + esc(t('apkUpdate.upToDate')) + '</strong></p>' +
        (s.currentName ? '<p class="sub">' + esc(t('apkUpdate.current')) +
          ': <span dir="ltr">' + esc(s.currentName) + '</span></p>' : '') +
        '</div>' + apkHelpHtml() + '</div>';
    } else if (d && (d.kind === 'optional' || d.kind === 'required')) {
      var required = d.kind === 'required';
      html = '<div class="apk-update"><div class="state-card' +
        (required ? ' error-card' : '') + '" role="' +
        (required ? 'alert' : 'status') + '"><p><strong>' +
        esc(t(required ? 'apkUpdate.requiredTitle' : 'apkUpdate.title')) +
        '</strong></p><p class="sub">' +
        esc(t(required ? 'apkUpdate.requiredSub' : 'apkUpdate.optionalSub')) +
        '</p><p class="sub">' + esc(t('apkUpdate.current')) +
        ': <span dir="ltr">' + esc(s.currentName || d.currentCode) +
        '</span> — ' + esc(t('apkUpdate.latest')) +
        ': <span dir="ltr">' + esc(d.latestName) + '</span></p>' +
        (s.error ? '<p class="sub" role="alert">' +
          esc(t('apkUpdate.errorSub')) + '</p>' : '') +
        '<div class="offer-actions"><a class="big-btn" href="' +
        esc(d.downloadUrl) + '" download>' + esc(t('apkUpdate.download')) +
        '</a>' + (required ? '' :
          '<button class="ghost-btn" type="button" id="apkUpdateLater">' +
          esc(t('apkUpdate.later')) + '</button>') +
        '</div></div>' + apkHelpHtml() + '</div>';
    }
    host.innerHTML = html;
    var retry = host.querySelector('#apkUpdateRetry');
    if (retry) retry.addEventListener('click', function () { loadApkUpdate(); });
    var later = host.querySelector('#apkUpdateLater');
    if (later) later.addEventListener('click', function () {
      try {
        localStorage.setItem('ingobia_update_dismissed_version',
          String(d.latestCode));
        localStorage.setItem('ingobia_update_deferred_until',
          String(Date.now() + 24 * 60 * 60 * 1000));
      } catch (e) { /* التأجيل على الجهاز بس */ }
      s.decision = { kind: 'deferred', latestCode: d.latestCode };
      renderApkUpdate();
      showToast(t('apkUpdate.deferred'));
    });
  }
  function loadApkUpdate(knownConfig) {
    if (!isNativeApp()) { renderApkUpdate(); return Promise.resolve(); }
    var s = apkUpdateState;
    if (s.loading && !knownConfig && s.seq > 0) return Promise.resolve();
    s.loading = true;
    s.seq += 1;
    var seq = s.seq;
    renderApkUpdate();
    var appPlugin = window.Capacitor && window.Capacitor.Plugins
      && window.Capacitor.Plugins.App;
    var currentPromise = appPlugin && appPlugin.getInfo
      ? appPlugin.getInfo()
      : Promise.reject(new Error('app_info_unavailable'));
    var configPromise = knownConfig ? Promise.resolve(knownConfig)
      : fetch('/api/config', { headers: { accept: 'application/json' } })
        .then(function (res) {
          if (!res.ok) throw new Error('config');
          return res.json();
        });
    return Promise.all([currentPromise, configPromise])
      .then(function (pair) {
        if (seq !== s.seq) return;
        var info = pair[0] || {};
        var dismissed = 0;
        var deferredUntil = 0;
        try {
          dismissed = Number(localStorage.getItem(
            'ingobia_update_dismissed_version') || 0);
          deferredUntil = Number(localStorage.getItem(
            'ingobia_update_deferred_until') || 0);
        } catch (e) { /* بلا تأجيل محفوظ */ }
        var decision = apkUpdateDecision(info.build,
          pair[1] && pair[1].androidApp, dismissed, deferredUntil, Date.now());
        s.loading = false;
        if (decision.kind === 'invalid') {
          s.error = true;
          renderApkUpdate();
          return;
        }
        s.error = false;
        s.currentName = apkVersionName(info.version);
        s.decision = decision;
        renderApkUpdate();
      })
      .catch(function () {
        if (seq !== s.seq) return;
        s.loading = false;
        s.error = true;
        renderApkUpdate();
      });
  }
  window.addEventListener('online', function () { loadApkUpdate(); });
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) loadApkUpdate();
  });
  renderApkUpdate();

  document.getElementById('captainBtn').addEventListener('click', function () {
    if (window.INGOBIA_V2.openCaptain) window.INGOBIA_V2.openCaptain();
  });

  var region = document.getElementById('stateRegion');
  var servicesEl = document.getElementById('services');
  var SERVICES = [
    { type: 'ride', icon: 'ride', tone: 'ride', name: 'service.ride.name', sub: 'service.ride.sub' },
    { type: 'purchase', icon: 'buy', tone: 'buy', name: 'service.buy.name', sub: 'service.buy.sub' },
    { type: 'pickup_delivery', icon: 'deliver', tone: 'deliver', name: 'service.deliver.name', sub: 'service.deliver.sub' },
  ];

  function renderState(state, slow) {
    if (state === 'loading') {
      region.innerHTML =
        '<div class="state-card" role="status"><div class="spinner" aria-hidden="true"></div>' +
        '<p><strong></strong></p>' + (slow ? '<p class="slow"></p>' : '') +
        '<div class="skeleton" aria-hidden="true"><div></div><div></div><div></div></div></div>';
      region.querySelector('strong').textContent = t('state.loadingHome');
      if (slow) region.querySelector('.slow').textContent = t('state.slow');
      servicesEl.hidden = true;
      return;
    }
    if (state === 'error') {
      region.innerHTML =
        '<div class="state-card" role="alert"><p><strong></strong></p><p class="sub"></p>' +
        '<button class="retry-btn" type="button"></button></div>';
      region.querySelector('strong').textContent = t('state.errorTitle');
      region.querySelector('.sub').textContent = t('state.errorSub');
      var btn = region.querySelector('.retry-btn');
      btn.textContent = t('action.retry');
      btn.addEventListener('click', load);
      servicesEl.hidden = true;
      return;
    }
    if (state === 'empty') {
      region.innerHTML = '<div class="state-card"><p><strong></strong></p><p class="sub"></p></div>';
      region.querySelector('strong').textContent = t('state.emptyTitle');
      region.querySelector('.sub').textContent = t('state.emptySub');
      servicesEl.hidden = true;
      return;
    }
    region.innerHTML = '';
    servicesEl.hidden = false;
    servicesEl.innerHTML = SERVICES.map(function (s) {
      return '<button class="service service-' + s.tone + '" type="button"><span class="service-icon">' + icon(s.icon) +
        '</span><span class="service-copy"><strong></strong><small></small></span>' +
        '<span class="service-go" aria-hidden="true">' + icon('go') + '</span></button>';
    }).join('');
    servicesEl.querySelectorAll('.service').forEach(function (el, i) {
      el.querySelector('strong').textContent = t(SERVICES[i].name);
      el.querySelector('small').textContent = t(SERVICES[i].sub);
      el.addEventListener('click', function () { openOrder(SERVICES[i].type); });
    });
  }

  function load() {
    renderState(pickState({ loading: true }), false);
    var slowTimer = setTimeout(function () {
      renderState(pickState({ loading: true }), true);
    }, 8000);
    fetch('/api/config', { headers: { accept: 'application/json' } })
      .then(function (res) {
        if (!res.ok) throw new Error('config');
        return res.json();
      })
      .then(function (config) {
        clearTimeout(slowTimer);
        renderState(pickState({}), false);
        loadApkUpdate(config);
      })
      .catch(function () {
        clearTimeout(slowTimer);
        renderState(pickState({ error: true }), false);
        if (isNativeApp()) {
          apkUpdateState.loading = false;
          apkUpdateState.error = true;
          renderApkUpdate();
        }
      });
  }
  /* رحلة اطلب بثلاث خطوات على نفس الخادم الحالي.
     الواجهة تجمع وتعرض فقط؛ الخادم يقرر الصلاحية والمال وحالة الطلب.
     المسودة على الجهاز تنجو من الدخول والفشل وانقطاع النت،
     ومفتاح عدم التكرار واحد لكل مسودة بعينها فلا طلب مكرر عند إعادة الإرسال. */
  var DRAFT_KEY = 'ingobia-v2-order-draft';
  var homeRegion = document.getElementById('homeRegion');
  var orderRegion = document.getElementById('orderRegion');
  var VEHICLES = [
    { value: 'taxi', name: 'order.vehicleTaxi', sub: 'order.vehicleTaxiSub', cap: 4 },
    { value: 'private_car', name: 'order.vehicleCar', sub: 'order.vehicleCarSub', cap: 4 },
    { value: 'microbus', name: 'order.vehicleMicro', sub: 'order.vehicleMicroSub', cap: 14 },
    { value: 'motorcycle', name: 'order.vehicleMoto', sub: 'order.vehicleMotoSub', cap: 1 },
  ];
  function blankOrder(type) {
    return {
      type: type || 'ride', step: 1, placeName: '', pickupAddress: '', dropoffAddress: '',
      details: '', notes: '', purchaseEstimate: '', proposedFare: '50',
      passengerCount: '1', vehicleType: 'taxi', preferredCaptainGender: 'any',
      passengerGender: '', savedPassengerId: '', passengerName: '',
      passengerPhone: '', passengerRelationship: '',
      attemptKey: '', attemptSig: '',
      pickupLat: '', pickupLng: '', pickupAccuracy: '', pickupPinConfirmed: false,
      dropoffLat: '', dropoffLng: '', dropoffAccuracy: '', dropoffPinConfirmed: false,
    };
  }
  function loadDraft() {
    try {
      var raw = localStorage.getItem(DRAFT_KEY);
      if (!raw) return null;
      var d = JSON.parse(raw);
      if (!d || typeof d !== 'object') return null;
      return Object.assign(blankOrder(d.type), d);
    } catch (e) { return null; }
  }
  var draft = loadDraft();
  var draftRestored = Boolean(draft && (draft.pickupAddress || draft.dropoffAddress || draft.details));
  if (!draft) draft = blankOrder('ride');
  var sending = false;
  var sendError = '';
  var sent = false;

  function saveDraft() {
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify(draft)); } catch (e) { /* ignore */ }
  }
  function clearDraft() {
    try { localStorage.removeItem(DRAFT_KEY); } catch (e) { /* ignore */ }
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function money(v) { return esc(v) + ' ' + t('order.currency'); }
  function isRide() { return draft.type === 'ride'; }
  function isBuy() { return draft.type === 'purchase'; }
  function isMoto() { return isRide() && draft.vehicleType === 'motorcycle'; }
  function vehicle() {
    return VEHICLES.filter(function (v) { return v.value === draft.vehicleType; })[0] || VEHICLES[0];
  }
  function captainGender() {
    return isMoto() && draft.passengerGender ? draft.passengerGender : draft.preferredCaptainGender;
  }

  /* Device location, only on an explicit tap: the browser asks its own
     permission, we never track, and the typed address always stays
     editable. The pin rides with the order/saved place only while the
     address text it was captured for is unchanged; editing the text
     drops the pin instead of pointing at the previous place. The
     street name comes from the server's OpenStreetMap/Nominatim
     reverse route (signed-in only); without it the pin still works
     and the person writes the address by hand. No map or live
     tracking is promised anywhere here. */
  var geoState = {
    pickup: { kind: '', msgKey: '', accuracy: null, attribution: '', text: '' },
    dropoff: { kind: '', msgKey: '', accuracy: null, attribution: '', text: '' },
    place: { kind: '', msgKey: '', accuracy: null, attribution: '', text: '' },
  };
  var geoGeneration = 0;
  /* A restored draft pin belongs to its restored address text. */
  ['pickup', 'dropoff'].forEach(function (target) {
    if (draft[target + 'Lat'] !== '' && draft[target + 'Lat'] != null) {
      geoState[target].text = draft[target + 'Address'] || '';
    }
  });
  function geoPinOf(target) {
    if (target === 'place') {
      var f = typeof placesState !== 'undefined' && placesState ? placesState.form : null;
      return f && f.lat !== '' && f.lat != null
        ? { lat: f.lat, lng: f.lng, confirmed: Boolean(f.pinConfirmed) } : null;
    }
    return draft[target + 'Lat'] !== '' && draft[target + 'Lat'] != null
      ? { lat: draft[target + 'Lat'], lng: draft[target + 'Lng'],
          confirmed: Boolean(draft[target + 'PinConfirmed']) } : null;
  }
  function geoHtml(target) {
    var s = geoState[target];
    var pin = geoPinOf(target);
    var html = '<div class="geo-row"><button class="ghost-btn geo-btn" type="button" data-geo="' +
      target + '"' + (s.kind === 'loading' ? ' disabled' : '') + '>' + icon('pin') +
      '<span>' + esc(t('geo.useMine')) + '</span></button>' +
      '<small class="geo-hint">' + esc(t('geo.hint')) + '</small></div>';
    if (s.msgKey) {
      html += '<p class="geo-status' + (s.kind === 'error' || s.kind === 'warn' ? ' geo-warn' : '') +
        '" role="' + (s.kind === 'error' ? 'alert' : 'status') + '" data-geo-status="' + target + '">' +
        esc(t(s.msgKey)) +
        (s.accuracy ? ' ' + esc(t('geo.accuracy')) + ' ' + Math.round(s.accuracy) + ' ' +
          esc(t('geo.meters')) + '.' : '') +
        (s.attribution ? ' <small class="geo-attribution" dir="ltr">' + esc(s.attribution) +
          '</small>' : '') + '</p>';
    }
    if (pin) {
      html += '<label class="place-default-check geo-confirm"><input type="checkbox" data-geo-confirm="' +
        target + '"' + (pin.confirmed ? ' checked' : '') + '><span>' +
        esc(t('geo.confirmPin')) + '</span></label>';
    }
    return html;
  }
  function geoSetPin(target, lat, lng, accuracy) {
    if (target === 'place') {
      placesState.form.lat = lat;
      placesState.form.lng = lng;
      placesState.form.pinConfirmed = false;
      return;
    }
    draft[target + 'Lat'] = lat;
    draft[target + 'Lng'] = lng;
    draft[target + 'Accuracy'] = accuracy == null ? '' : accuracy;
    draft[target + 'PinConfirmed'] = false;
    saveDraft();
  }
  function geoDropPin(target) {
    if (target === 'place') {
      if (placesState.form) {
        placesState.form.lat = '';
        placesState.form.lng = '';
        placesState.form.pinConfirmed = false;
      }
      return;
    }
    draft[target + 'Lat'] = '';
    draft[target + 'Lng'] = '';
    draft[target + 'Accuracy'] = '';
    draft[target + 'PinConfirmed'] = false;
    saveDraft();
  }
  function geoTextOf(target) {
    return target === 'place'
      ? (placesState.form ? placesState.form.address : '')
      : draft[target + 'Address'];
  }
  function geoSetText(target, text) {
    if (target === 'place') placesState.form.address = text;
    else { draft[target + 'Address'] = text; saveDraft(); }
    geoState[target].text = text;
  }
  function requestGeo(target, rerender, focusInput) {
    var s = geoState[target];
    var generation = ++geoGeneration;
    if (!window.isSecureContext) {
      s.kind = 'error'; s.msgKey = 'geo.insecure'; s.accuracy = null;
      rerender(); if (focusInput) focusInput();
      return;
    }
    if (!navigator.geolocation) {
      s.kind = 'error'; s.msgKey = 'geo.unavailable'; s.accuracy = null;
      rerender(); if (focusInput) focusInput();
      return;
    }
    var startText = geoTextOf(target);
    s.kind = 'loading'; s.msgKey = 'geo.loading'; s.accuracy = null; s.attribution = '';
    rerender();
    navigator.geolocation.getCurrentPosition(function (position) {
      if (generation !== geoGeneration) return;
      var lat = Number(position && position.coords && position.coords.latitude);
      var lng = Number(position && position.coords && position.coords.longitude);
      if (!Number.isFinite(lat) || lat < -90 || lat > 90 ||
          !Number.isFinite(lng) || lng < -180 || lng > 180 || (lat === 0 && lng === 0)) {
        s.kind = 'error'; s.msgKey = 'geo.unavailable'; s.accuracy = null;
        rerender(); if (focusInput) focusInput();
        return;
      }
      var rawAccuracy = Number(position.coords.accuracy);
      var accuracy = Number.isFinite(rawAccuracy) && rawAccuracy > 0 && rawAccuracy <= 100000
        ? rawAccuracy : null;
      var low = accuracy === null || accuracy > 100;
      var nowText = geoTextOf(target);
      if (nowText !== startText && nowText.trim() !== '') {
        s.kind = 'warn'; s.msgKey = 'geo.changedWhile'; s.accuracy = null;
        rerender();
        return;
      }
      geoSetPin(target, lat, lng, accuracy);
      if (!nowText.trim()) geoSetText(target, t('geo.myLocation'));
      else geoState[target].text = nowText;
      s.kind = low ? 'warn' : 'done';
      s.msgKey = low ? 'geo.doneLow' : 'geo.done';
      s.accuracy = accuracy;
      rerender();
      if (!currentUser) {
        s.msgKey = low ? 'geo.noAddressLow' : 'geo.noAddress';
        rerender();
        return;
      }
      api('/api/places/reverse?lat=' + encodeURIComponent(lat) +
        '&lng=' + encodeURIComponent(lng)).then(function (data) {
        if (generation !== geoGeneration) return;
        var pin = geoPinOf(target);
        if (!pin || Number(pin.lat) !== lat || Number(pin.lng) !== lng) return;
        s.attribution = (data && data.attribution) || '';
        var address = data && typeof data.address === 'string' ? data.address.trim() : '';
        if (address && !data.fallback) {
          if (geoTextOf(target) === t('geo.myLocation') || !geoTextOf(target).trim()) {
            geoSetText(target, address.slice(0, 300));
          }
          s.msgKey = low ? 'geo.doneLow' : 'geo.done';
        } else {
          s.msgKey = low ? 'geo.noAddressLow' : 'geo.noAddress';
        }
        rerender();
      }).catch(function () {
        if (generation !== geoGeneration) return;
        s.msgKey = low ? 'geo.noAddressLow' : 'geo.noAddress';
        rerender();
      });
    }, function (error) {
      if (generation !== geoGeneration) return;
      s.kind = 'error'; s.accuracy = null;
      s.msgKey = error && error.code === 1 ? 'geo.denied'
        : error && error.code === 3 ? 'geo.timeout' : 'geo.unavailable';
      rerender(); if (focusInput) focusInput();
    }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 });
  }
  function bindGeo(root, rerender, focusFor) {
    root.querySelectorAll('[data-geo]').forEach(function (el) {
      el.addEventListener('click', function () {
        var target = el.getAttribute('data-geo');
        if (target !== 'place') syncDraft();
        else syncPlaceForm();
        requestGeo(target, rerender, focusFor ? focusFor(target) : null);
      });
    });
    root.querySelectorAll('[data-geo-confirm]').forEach(function (el) {
      el.addEventListener('change', function () {
        var target = el.getAttribute('data-geo-confirm');
        if (target === 'place') {
          if (placesState.form) placesState.form.pinConfirmed = el.checked;
        } else {
          draft[target + 'PinConfirmed'] = el.checked;
          saveDraft();
        }
      });
    });
  }
  /* Place search by typing, order addresses only: the server route
     already exists (signed-in, per-account cache, one shared
     Nominatim gate, Egypt only, manual fallback) and the old UI
     reached it for the pickup place only. Picking a result sets the
     address text plus an unconfirmed pin: the customer still ticks
     the same confirmation as a GPS pin, and editing the text drops
     it. No accuracy or arrival promise is made; a shown distance is
     the server straight-line estimate only. Guests keep manual
     entry and are offered sign-in instead of a dead search box. */
  var placeSearchState = {
    pickup: { query: '', loading: false, results: null, msgKey: '', attribution: '', generation: 0 },
    dropoff: { query: '', loading: false, results: null, msgKey: '', attribution: '', generation: 0 },
  };
  function placeSearchHtml(target) {
    if (!currentUser) {
      return '<div class="place-search"><p class="geo-hint">' +
        esc(t('placeSearch.signIn')) + '</p>' +
        '<button class="ghost-btn geo-btn" type="button" data-place-search-signin="1">' +
        esc(t('placeSearch.signInBtn')) + '</button></div>';
    }
    var st = placeSearchState[target];
    var html = '<div class="place-search">' +
      '<label class="field place-search-field"><span>' + esc(t('placeSearch.label')) +
      '</span><input data-place-search-query="' + target + '" maxlength="120" value="' +
      esc(st.query) + '" placeholder="' + esc(t('placeSearch.placeholder')) +
      '" autocomplete="off"></label>' +
      '<div class="place-search-row"><button class="ghost-btn geo-btn" type="button" ' +
      'data-place-search="' + target + '"' + (st.loading ? ' disabled' : '') + '>' +
      icon('pin') + '<span>' + esc(t(st.loading ? 'placeSearch.loading' : 'placeSearch.button')) +
      '</span></button><small class="geo-hint">' + esc(t('placeSearch.hint')) + '</small></div>' +
      '<details class="faq"><summary>' + esc(t('placeSearch.helpQ')) +
      '</summary><p>' + esc(t('placeSearch.helpA')) + '</p><p>' +
      esc(t('placeSearch.helpB')) + '</p></details>';
    if (st.loading) {
      html += '<p class="geo-status" role="status">' + esc(t('placeSearch.loading')) + '</p>';
    } else if (st.msgKey) {
      html += '<p class="geo-status geo-warn" role="status" data-place-search-status="' +
        target + '">' + esc(t(st.msgKey)) + '</p>';
    } else if (st.results && st.results.length) {
      html += '<p class="geo-status" role="status">' + esc(t('placeSearch.results')) + '</p>' +
        st.results.map(function (place, index) {
          var distance = typeof place.distanceKm === 'number' && isFinite(place.distanceKm)
            ? ' ' + esc(t('placeSearch.distance')) + ' ' +
              (place.distanceKm < 1 ? place.distanceKm.toFixed(2)
                : place.distanceKm.toFixed(1)) + ' ' + esc(t('placeSearch.kmStraight'))
            : '';
          return '<button class="ghost-btn place-result" type="button" data-place-result="' +
            target + ':' + index + '">' + icon('pin') + '<span><strong>' +
            esc(place.shortName || place.name) + '</strong><small>' + esc(place.name) +
            distance + '</small></span></button>';
        }).join('');
    }
    if (st.attribution) {
      html += '<p class="geo-status"><small class="geo-attribution" dir="ltr">' +
        esc(st.attribution) + '</small></p>';
    }
    return html + '</div>';
  }
  function runPlaceSearch(target) {
    var st = placeSearchState[target];
    var input = orderRegion.querySelector('[data-place-search-query="' + target + '"]');
    var query = input ? input.value.trim() : st.query.trim();
    st.query = query;
    syncDraft();
    if (query.length < 2) { st.msgKey = 'placeSearch.needQuery'; st.results = null; renderOrder(); return; }
    if (query.length > 120) { st.msgKey = 'placeSearch.tooLong'; st.results = null; renderOrder(); return; }
    if (!currentUser) { saveDraft(); openAuth('order'); return; }
    var generation = ++st.generation;
    st.loading = true; st.results = null; st.msgKey = ''; st.attribution = '';
    renderOrder();
    var bias = geoPinOf(target) || geoPinOf(target === 'pickup' ? 'dropoff' : 'pickup');
    var path = '/api/places/search?q=' + encodeURIComponent(query) +
      (bias ? '&lat=' + encodeURIComponent(bias.lat) + '&lng=' + encodeURIComponent(bias.lng) : '');
    api(path).then(function (data) {
      if (generation !== st.generation) return;
      st.loading = false;
      st.attribution = data && typeof data.attribution === 'string' ? data.attribution : '';
      var rows = data && Array.isArray(data.places) ? data.places : [];
      st.results = rows.filter(function (place) {
        return place && typeof place.name === 'string' && place.name.trim() &&
          isFinite(Number(place.lat)) && Number(place.lat) >= -90 && Number(place.lat) <= 90 &&
          isFinite(Number(place.lng)) && Number(place.lng) >= -180 && Number(place.lng) <= 180;
      }).slice(0, 6).map(function (place) {
        return { name: place.name.trim().slice(0, 300),
          shortName: typeof place.shortName === 'string' ? place.shortName.trim().slice(0, 120) : '',
          lat: Number(place.lat), lng: Number(place.lng),
          distanceKm: typeof place.distanceKm === 'number' && isFinite(place.distanceKm)
            ? place.distanceKm : null };
      });
      st.msgKey = st.results.length ? ''
        : data && data.fallbackReason === 'rate_limited' ? 'placeSearch.busy'
        : data && data.fallbackReason ? 'placeSearch.unavailable' : 'placeSearch.none';
      renderOrder();
    }).catch(function (err) {
      if (generation !== st.generation) return;
      st.loading = false; st.results = null;
      if (err && (err.status === 401 || err.status === 403)) { saveDraft(); openAuth('order'); return; }
      st.msgKey = err && err.status === 429 ? 'placeSearch.busy' : 'placeSearch.failed';
      renderOrder();
    });
  }
  function pickPlaceResult(target, index) {
    var st = placeSearchState[target];
    var place = st.results && st.results[index];
    if (!place) return;
    syncDraft();
    draft[target + 'Address'] = place.name;
    geoSetPin(target, place.lat, place.lng, null);
    geoState[target].text = place.name;
    geoState[target].kind = 'warn';
    geoState[target].msgKey = 'placeSearch.chosen';
    geoState[target].accuracy = null;
    geoState[target].attribution = st.attribution;
    if (target === 'pickup' && !isRide()) {
      draft.placeName = (place.shortName || place.name.split(',')[0]).trim().slice(0, 120);
    }
    st.results = null; st.msgKey = '';
    saveDraft(); renderOrder();
    var address = orderRegion.querySelector('[name="' + target + 'Address"]');
    if (address) address.focus();
  }
  function bindPlaceSearch(root) {
    root.querySelectorAll('[data-place-search-signin]').forEach(function (el) {
      el.addEventListener('click', function () { syncDraft(); saveDraft(); openAuth('order'); });
    });
    root.querySelectorAll('[data-place-search]').forEach(function (el) {
      el.addEventListener('click', function () {
        runPlaceSearch(el.getAttribute('data-place-search'));
      });
    });
    root.querySelectorAll('[data-place-search-query]').forEach(function (el) {
      el.addEventListener('keydown', function (event) {
        if (event.key === 'Enter') {
          event.preventDefault();
          runPlaceSearch(el.getAttribute('data-place-search-query'));
        }
      });
    });
    root.querySelectorAll('[data-place-result]').forEach(function (el) {
      el.addEventListener('click', function () {
        var value = el.getAttribute('data-place-result');
        var cut = value.indexOf(':');
        pickPlaceResult(value.slice(0, cut), Number(value.slice(cut + 1)));
      });
    });
  }
  /* Saved passengers + recent places, order step only: both server
     routes already exist and are owner-only (GET /api/me/passengers,
     GET /api/me/recent-places from the customer's own orders); the
     old UI reached them and v2 did not. Rows stay tied to the
     account that loaded them, so another account on this device
     never sees them; guests and non-customers simply get manual
     entry. A picked recent place fills the address and keeps its
     pin only when the customer had confirmed that pin before; a
     picked passenger fills name/phone/relationship/gender and the
     server re-checks ownership and the actual passenger on submit.
     Managing the saved list itself stays out of this slice. */
  var recentPlacesState = { rows: null, ownerId: '', loading: false, failed: false };
  var savedPassengersState = { rows: null, ownerId: '', loading: false, failed: false };
  function ownRows(state) {
    return Boolean(currentUser && currentUser.role === 'customer' && state.rows
      && state.ownerId === String(currentUser.id));
  }
  function loadOwnRows(state, path, pick) {
    if (!currentUser || currentUser.role !== 'customer') return;
    if (state.ownerId !== String(currentUser.id)) {
      state.rows = null;
      state.ownerId = String(currentUser.id);
      state.failed = false;
    }
    if (state.loading || state.rows) return;
    var ownerId = state.ownerId;
    state.loading = true;
    state.failed = false;
    api(path).then(function (data) {
      if (state.ownerId !== ownerId) return;
      state.loading = false;
      state.rows = pick(data);
      if (!orderRegion.hidden && draft.step === 1) renderOrder();
    }).catch(function (err) {
      if (state.ownerId !== ownerId) return;
      state.loading = false;
      if (err && (err.status === 401 || err.status === 403)) return;
      state.failed = true;
      if (!orderRegion.hidden && draft.step === 1) renderOrder();
    });
  }
  function loadRecentAndPassengers() {
    loadOwnRows(recentPlacesState, '/api/me/recent-places?limit=8', function (data) {
      var rows = data && Array.isArray(data.places) ? data.places : [];
      return rows.filter(function (place) {
        return place && (place.kind === 'pickup' || place.kind === 'dropoff')
          && typeof place.address === 'string' && place.address.trim();
      }).slice(0, 8).map(function (place) {
        return { kind: place.kind, name: String(place.name || place.address).trim().slice(0, 120),
          address: place.address.trim().slice(0, 300),
          lat: isFinite(Number(place.lat)) && place.lat != null ? Number(place.lat) : null,
          lng: isFinite(Number(place.lng)) && place.lng != null ? Number(place.lng) : null,
          pinConfirmed: Boolean(place.pinConfirmed) };
      });
    });
    if (isRide()) {
      loadOwnRows(savedPassengersState, '/api/me/passengers', function (data) {
        var rows = data && Array.isArray(data.passengers) ? data.passengers : [];
        return rows.filter(function (passenger) {
          return passenger && passenger.id != null
            && typeof passenger.name === 'string' && passenger.name.trim()
            && (passenger.gender === 'male' || passenger.gender === 'female');
        }).slice(0, 20).map(function (passenger) {
          return { id: String(passenger.id), name: passenger.name.trim().slice(0, 80),
            relationship: String(passenger.relationship || 'other'),
            gender: passenger.gender,
            phone: typeof passenger.phone === 'string' ? passenger.phone.slice(0, 20) : '' };
        });
      });
    }
  }
  function recentPlacesHtml(target) {
    if (!currentUser || currentUser.role !== 'customer') return '';
    var state = recentPlacesState;
    if (state.ownerId !== String(currentUser.id)) return '';
    var rows = ownRows(state)
      ? state.rows.filter(function (place) { return place.kind === target; }).slice(0, 4) : [];
    if (!rows.length && !state.loading && !state.failed) return '';
    var html = '<div class="place-chips recent-chips"><span class="place-chips-label">' +
      esc(t('recentPlaces.label')) + '</span>';
    if (state.loading && !rows.length) {
      html += '<small class="geo-hint" role="status">' + esc(t('recentPlaces.loading')) + '</small>';
    } else if (state.failed && !rows.length) {
      html += '<small class="geo-hint" role="status">' + esc(t('recentPlaces.failed')) + '</small>' +
        '<button type="button" class="chip place-chip" data-recent-retry="1">' +
        esc(t('recentPlaces.retry')) + '</button>';
    } else {
      html += rows.map(function (place) {
        var index = state.rows.indexOf(place);
        return '<button type="button" class="chip place-chip" data-recent-place="' +
          target + ':' + index + '">' + esc(place.name) + '</button>';
      }).join('') +
        '<details class="faq"><summary>' + esc(t('recentPlaces.helpQ')) +
        '</summary><p>' + esc(t('recentPlaces.helpA')) + '</p><p>' +
        esc(t('recentPlaces.helpB')) + '</p></details>';
    }
    return html + '</div>';
  }
  function passengerRelKey(relationship) {
    return { self: 'savedPassenger.relSelf', son: 'savedPassenger.relSon',
      daughter: 'savedPassenger.relDaughter', husband: 'savedPassenger.relHusband',
      wife: 'savedPassenger.relWife', relative: 'savedPassenger.relRelative' }[relationship]
      || 'savedPassenger.relOther';
  }
  function savedPassengersHtml() {
    if (!isRide() || !currentUser || currentUser.role !== 'customer') return '';
    var state = savedPassengersState;
    if (state.ownerId !== String(currentUser.id)) return '';
    var rows = ownRows(state) ? state.rows : [];
    if (!rows.length && !state.loading && !state.failed) return '';
    var html = '<div class="place-chips passenger-chips"><span class="place-chips-label">' +
      esc(t('savedPassenger.label')) + '</span>';
    if (state.loading && !rows.length) {
      html += '<small class="geo-hint" role="status">' + esc(t('savedPassenger.loading')) + '</small>';
    } else if (state.failed && !rows.length) {
      html += '<small class="geo-hint" role="status">' + esc(t('savedPassenger.failed')) + '</small>' +
        '<button type="button" class="chip place-chip" data-passenger-retry="1">' +
        esc(t('savedPassenger.retry')) + '</button>';
    } else {
      html += rows.map(function (passenger) {
        var active = String(draft.savedPassengerId) === passenger.id;
        return '<button type="button" class="chip place-chip' + (active ? ' active' : '') +
          '" data-saved-passenger="' + esc(passenger.id) + '" aria-pressed="' + active + '">' +
          esc(passenger.name) + ' · ' + esc(t(passengerRelKey(passenger.relationship))) +
          ' · ' + esc(t(passenger.gender === 'female' ? 'order.riderFemale' : 'order.riderMale')) +
          '</button>';
      }).join('');
      if (draft.savedPassengerId) {
        html += '<small class="geo-hint" role="status">' + esc(t('savedPassenger.selected')) +
          ' ' + esc(draft.passengerName) + '</small>' +
          '<button type="button" class="chip place-chip" data-saved-passenger-clear="1">' +
          esc(t('savedPassenger.clear')) + '</button>';
      }
      html += '<details class="faq"><summary>' + esc(t('savedPassenger.helpQ')) +
        '</summary><p>' + esc(t('savedPassenger.helpA')) + '</p><p>' +
        esc(t('savedPassenger.helpB')) + '</p></details>';
    }
    return html + '</div>';
  }
  function bindRecentAndPassengers(root) {
    root.querySelectorAll('[data-recent-place]').forEach(function (el) {
      el.addEventListener('click', function () {
        var value = el.getAttribute('data-recent-place');
        var cut = value.indexOf(':');
        var target = value.slice(0, cut);
        var place = ownRows(recentPlacesState)
          ? recentPlacesState.rows[Number(value.slice(cut + 1))] : null;
        if (!place || place.kind !== target) return;
        syncDraft();
        draft[target + 'Address'] = place.address;
        if (place.lat != null && place.lng != null && place.pinConfirmed) {
          draft[target + 'Lat'] = place.lat;
          draft[target + 'Lng'] = place.lng;
          draft[target + 'Accuracy'] = '';
          draft[target + 'PinConfirmed'] = true;
        } else {
          draft[target + 'Lat'] = '';
          draft[target + 'Lng'] = '';
          draft[target + 'Accuracy'] = '';
          draft[target + 'PinConfirmed'] = false;
        }
        geoState[target].text = place.address;
        geoState[target].msgKey = '';
        geoState[target].kind = '';
        if (target === 'pickup' && !isRide()) draft.placeName = place.name.slice(0, 120);
        saveDraft(); renderOrder();
        showToast(t('recentPlaces.filled'));
      });
    });
    root.querySelectorAll('[data-saved-passenger]').forEach(function (el) {
      el.addEventListener('click', function () {
        var passenger = ownRows(savedPassengersState)
          ? savedPassengersState.rows.filter(function (row) {
            return row.id === el.getAttribute('data-saved-passenger');
          })[0] : null;
        if (!passenger) return;
        syncDraft();
        draft.savedPassengerId = passenger.id;
        draft.passengerName = passenger.name;
        draft.passengerPhone = passenger.phone;
        draft.passengerRelationship = passenger.relationship;
        draft.passengerGender = passenger.gender;
        saveDraft(); renderOrder();
      });
    });
    root.querySelectorAll('[data-saved-passenger-clear]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncDraft();
        draft.savedPassengerId = '';
        draft.passengerName = '';
        draft.passengerPhone = '';
        draft.passengerRelationship = '';
        if (isMoto()) draft.passengerGender = '';
        saveDraft(); renderOrder();
      });
    });
    root.querySelectorAll('[data-recent-retry]').forEach(function (el) {
      el.addEventListener('click', function () {
        recentPlacesState.rows = null;
        loadRecentAndPassengers();
        renderOrder();
      });
    });
    root.querySelectorAll('[data-passenger-retry]').forEach(function (el) {
      el.addEventListener('click', function () {
        savedPassengersState.rows = null;
        loadRecentAndPassengers();
        renderOrder();
      });
    });
  }
  /* Editing the address text after a pin was captured drops the pin
     in place (no re-render, so typing never loses focus). */
  function geoAddressEdited(target, value, root) {
    if (!geoPinOf(target) || value === geoState[target].text) return false;
    geoDropPin(target);
    var s = geoState[target];
    s.kind = 'warn'; s.msgKey = 'geo.pinDropped'; s.accuracy = null; s.attribution = '';
    var status = root.querySelector('[data-geo-status="' + target + '"]');
    if (status) { status.textContent = t('geo.pinDropped'); status.className = 'geo-status geo-warn'; }
    var confirm = root.querySelector('[data-geo-confirm="' + target + '"]');
    if (confirm && confirm.parentNode) confirm.parentNode.remove();
    return true;
  }

  function field(labelKey, name, value, hintKey, attrs) {
    return '<label class="field"><span></span>' +
      '<input name="' + name + '" value="' + esc(value) + '" ' + (attrs || '') + '>' +
      (hintKey ? '<small></small>' : '') + '</label>';
  }
  function fillFields(root, specs) {
    root.querySelectorAll('.field').forEach(function (el, i) {
      el.querySelector('span').textContent = t(specs[i][0]);
      var small = el.querySelector('small');
      if (small && specs[i][1]) small.textContent = t(specs[i][1]);
      var input = el.querySelector('input,textarea');
      if (specs[i][2]) input.setAttribute('placeholder', t(specs[i][2]));
    });
  }
  function choiceGroup(labelKey, options, current, dataName, disabledFor) {
    return '<div class="choice-block"><p class="choice-label" data-label="' + labelKey + '"></p>' +
      '<div class="choice-grid" role="group">' + options.map(function (o) {
        var active = o.value === current;
        var disabled = disabledFor && disabledFor(o.value);
        return '<button type="button" class="choice' + (active ? ' active' : '') + '" data-' + dataName +
          '="' + o.value + '" aria-pressed="' + active + '"' + (disabled ? ' disabled' : '') +
          '><strong></strong>' + (o.sub ? '<small></small>' : '') + '</button>';
      }).join('') + '</div></div>';
  }
  function fillChoices(root) {
    root.querySelectorAll('.choice-label').forEach(function (el) {
      el.textContent = t(el.getAttribute('data-label'));
    });
  }

  function stepDots() {
    var titles = ['order.step1', 'order.step2', 'order.step3'];
    return '<ol class="step-dots">' + titles.map(function (key, i) {
      var n = i + 1;
      return '<li class="' + (n < draft.step ? 'done' : n === draft.step ? 'current' : '') + '"' +
        (n === draft.step ? ' aria-current="step"' : '') + '><span class="step-bar"></span><small data-step-title="' +
        key + '"></small></li>';
    }).join('') + '</ol>';
  }

  function renderOrder() {
    homeRegion.hidden = true;
    orderRegion.hidden = false;
    if (sent) {
      orderRegion.innerHTML =
        '<div class="state-card success-card" role="status"><p><strong data-x="sentTitle"></strong></p>' +
        '<p class="sub" data-x="sentSub"></p>' +
        '<button class="big-btn" type="button" id="seeStatusBtn" data-x="seeStatus"></button>' +
        '<a class="ghost-btn link-btn" href="/" data-x="myOrders"></a>' +
        '<button class="ghost-btn" type="button" id="newOrderBtn" data-x="newOrder"></button></div>';
      orderRegion.querySelector('[data-x="sentTitle"]').textContent = t('order.sentTitle');
      orderRegion.querySelector('[data-x="sentSub"]').textContent = t('order.sentSub');
      orderRegion.querySelector('[data-x="myOrders"]').textContent = t('order.myOrders');
      var statusBtn = orderRegion.querySelector('#seeStatusBtn');
      statusBtn.textContent = t('order.seeStatus');
      statusBtn.addEventListener('click', function () {
        if (lastOrderId) openStatus(lastOrderId);
        else openOrders();
      });
      var nb = orderRegion.querySelector('#newOrderBtn');
      nb.textContent = t('order.newOrder');
      nb.addEventListener('click', function () {
        sent = false; draft = blankOrder(draft.type); saveDraft(); renderOrder();
      });
      return;
    }
    var state = pickState({ error: Boolean(sendError), loading: sending });
    var body = '';
    var specs = [];
    if (state === 'loading') {
      body = '<div class="state-card" role="status"><div class="spinner" aria-hidden="true"></div>' +
        '<p><strong data-x="loading"></strong></p>' +
        '<div class="skeleton" aria-hidden="true"><div></div><div></div></div></div>';
    } else if (draft.step === 1) {
      var fromKey = isRide() ? 'order.fromRide' : isBuy() ? 'order.fromBuy' : 'order.fromDeliver';
      var toKey = isRide() ? 'order.toRide' : isBuy() ? 'order.toBuy' : 'order.toDeliver';
      if (!isRide()) {
        body += '<label class="field"><span></span><textarea name="details" rows="2"></textarea></label>';
        specs.push([isBuy() ? 'order.detailsBuy' : 'order.detailsDeliver', null,
          isBuy() ? 'order.detailsBuyHint' : 'order.detailsDeliverHint']);
        body += field(isBuy() ? 'order.placeBuy' : 'order.placeDeliver', 'placeName', draft.placeName, null, 'maxlength="120"');
        specs.push([isBuy() ? 'order.placeBuy' : 'order.placeDeliver', null, null]);
      }
      body += field(fromKey, 'pickupAddress', draft.pickupAddress, null, 'maxlength="300" autocomplete="street-address"');
      specs.push([fromKey, null, 'order.fromHint']);
      body += geoHtml('pickup');
      body += placeSearchHtml('pickup');
      body += placeChipsHtml('pickupAddress');
      body += recentPlacesHtml('pickup');
      body += field(toKey, 'dropoffAddress', draft.dropoffAddress, null, 'maxlength="300" autocomplete="street-address"');
      specs.push([toKey, null, 'order.toHint']);
      body += geoHtml('dropoff');
      body += placeSearchHtml('dropoff');
      body += placeChipsHtml('dropoffAddress');
      body += recentPlacesHtml('dropoff');
      if (isRide()) {
        body += savedPassengersHtml();
        body += choiceGroup('order.vehicle', VEHICLES, draft.vehicleType, 'vehicle', null);
        if (isMoto()) {
          body += '<p class="safety-note" data-x="motoSafety"></p>';
          body += choiceGroup('order.whoRides', [
            { value: 'male', name: 'order.riderMale' },
            { value: 'female', name: 'order.riderFemale' },
          ], draft.passengerGender, 'rider', null);
        } else {
          body += field('order.passengers', 'passengerCount', draft.passengerCount, null,
            'type="number" min="1" max="' + vehicle().cap + '" step="1" inputmode="numeric"');
          specs.push(['order.passengers', null, null]);
        }
      }
      body += field('order.notes', 'notes', draft.notes, null, 'maxlength="300"');
      specs.push(['order.notes', null, null]);
    } else if (draft.step === 2) {
      if (isBuy()) {
        body += field('order.purchaseLimit', 'purchaseEstimate', draft.purchaseEstimate, 'order.purchaseLimitHint',
          'type="number" min="0" max="1000000" step="0.01" inputmode="decimal"');
        specs.push(['order.purchaseLimit', 'order.purchaseLimitHint', null]);
        body += '<p class="hint-line" data-x="limitZero"></p>';
      }
      body += field('order.fare', 'proposedFare', draft.proposedFare, 'order.fareHint',
        'type="number" min="30" max="100000" step="0.01" inputmode="decimal"');
      specs.push(['order.fare', 'order.fareHint', null]);
      var fare = Number(draft.proposedFare || 0);
      body += '<div class="fare-chips" role="group">' + [30, 40, 50, 70, 100].map(function (v) {
        return '<button type="button" class="chip' + (fare === v ? ' active' : '') +
          '" data-fare="' + v + '" aria-pressed="' + (fare === v) + '">' + v + ' ' + t('order.currency') + '</button>';
      }).join('') + '<button type="button" class="chip' + (fare > 105 ? ' active' : '') +
        '" data-fare-more="1" aria-pressed="' + (fare > 105) + '" data-x="fareMore"></button></div>';
      body += '<p class="hint-line" data-x="fareMin"></p>';
      body += choiceGroup('order.captainGender', [
        { value: 'any', name: 'order.captainAny' },
        { value: 'male', name: 'order.captainMale' },
        { value: 'female', name: 'order.captainFemale' },
      ], captainGender(), 'captain-gender', function (value) {
        return isMoto() && draft.passengerGender && value !== draft.passengerGender;
      });
      body += '<p class="hint-line" data-x="genderNote"></p>';
    } else {
      var rows = [];
      rows.push(['order.reviewFrom', draft.placeName ? draft.placeName + ' — ' + draft.pickupAddress : draft.pickupAddress]);
      rows.push(['order.reviewTo', draft.dropoffAddress]);
      if (!isRide()) rows.push(['order.reviewWhat', draft.details]);
      if (isRide()) rows.push(['order.reviewVehicle', t(vehicle().name) +
        (isMoto() ? '' : ' — ' + draft.passengerCount)]);
      rows.push(['order.reviewCaptain', t(captainGender() === 'male' ? 'order.captainMale'
        : captainGender() === 'female' ? 'order.captainFemale' : 'order.captainAny')]);
      if (isBuy()) rows.push(['order.purchaseLimit', money(draft.purchaseEstimate || 0)]);
      rows.push(['order.fare', money(draft.proposedFare)]);
      if (isBuy()) {
        rows.push(['order.totalMax',
          money((Number(draft.purchaseEstimate || 0) + Number(draft.proposedFare || 0)).toFixed(2).replace(/\.00$/, ''))]);
      }
      body = '<div class="review-card">' + rows.map(function (r) {
        return '<div class="review-row"><span data-review="' + r[0] + '"></span><strong>' + esc(r[1]) + '</strong></div>';
      }).join('') + '</div><p class="hint-line" data-x="draftSaved"></p>';
    }

    orderRegion.innerHTML =
      '<div class="order-head"><button class="ghost-btn small" type="button" id="orderBack"></button>' +
      '<div><small data-x="stepOf"></small><h1 data-x="title"></h1></div></div>' +
      stepDots() +
      (draftRestored && draft.step === 1 ? '<p class="preview-note" data-x="restored"></p>' : '') +
      (state === 'error' ? '<div class="state-card error-card" role="alert"><p><strong data-x="sendError"></strong></p>' +
        (sendError === 'order.needSignIn'
          ? '<button class="big-btn" type="button" id="signInHereBtn" data-x="signIn"></button>' : '') + '</div>' : '') +
      '<form id="orderForm" novalidate>' + body +
      '<p class="field-error" id="orderFieldError" role="alert" hidden></p>' +
      (state === 'loading' ? '' :
        '<button class="big-btn" type="submit" id="orderNext"></button>') +
      '</form>';

    orderRegion.querySelector('[data-x="title"]').textContent =
      t(draft.step === 1 ? 'order.step1' : draft.step === 2 ? 'order.step2' : 'order.step3');
    orderRegion.querySelector('[data-x="stepOf"]').textContent =
      t('order.title') + ' — ' + t('order.stepOf') + ' ' + draft.step + ' ' + t('order.of') + ' 3';
    orderRegion.querySelectorAll('[data-step-title]').forEach(function (el) {
      el.textContent = t(el.getAttribute('data-step-title'));
    });
    var back = orderRegion.querySelector('#orderBack');
    back.textContent = t('order.back');
    back.addEventListener('click', function () {
      syncDraft();
      if (draft.step > 1) { draft.step -= 1; saveDraft(); renderOrder(); }
      else { orderRegion.hidden = true; homeRegion.hidden = false; }
    });
    var restored = orderRegion.querySelector('[data-x="restored"]');
    if (restored) restored.textContent = t('order.draftRestored');
    var errEl = orderRegion.querySelector('[data-x="sendError"]');
    if (errEl) errEl.textContent = t(sendError);
    var signIn = orderRegion.querySelector('[data-x="signIn"]');
    if (signIn) {
      signIn.textContent = t('order.signInHere');
      signIn.addEventListener('click', function () { saveDraft(); openAuth('order'); });
    }
    var loadingEl = orderRegion.querySelector('[data-x="loading"]');
    if (loadingEl) loadingEl.textContent = t('state.loadingOrder');
    fillFields(orderRegion, specs);
    fillChoices(orderRegion);
    var details = orderRegion.querySelector('textarea[name="details"]');
    if (details) details.value = draft.details;
    orderRegion.querySelectorAll('.choice').forEach(function (el) {
      var value = el.getAttribute('data-vehicle') || el.getAttribute('data-rider') ||
        el.getAttribute('data-captain-gender');
      var pools = VEHICLES.concat([
        { value: 'male', name: 'order.riderMale' }, { value: 'female', name: 'order.riderFemale' },
        { value: 'any', name: 'order.captainAny' },
      ]);
      var found = pools.filter(function (p) { return p.value === value; })[0];
      if (el.hasAttribute('data-captain-gender')) {
        found = { name: value === 'any' ? 'order.captainAny'
          : value === 'male' ? 'order.captainMale' : 'order.captainFemale' };
      }
      if (found) el.querySelector('strong').textContent = t(found.name);
      var small = el.querySelector('small');
      if (small && found && found.sub) small.textContent = t(found.sub);
    });
    var motoNote = orderRegion.querySelector('[data-x="motoSafety"]');
    if (motoNote) motoNote.textContent = t('order.motoSafety');
    var limitZero = orderRegion.querySelector('[data-x="limitZero"]');
    if (limitZero) limitZero.textContent = t('order.purchaseLimitZero');
    var fareMin = orderRegion.querySelector('[data-x="fareMin"]');
    if (fareMin) fareMin.textContent = t('order.fareMin');
    var fareMore = orderRegion.querySelector('[data-x="fareMore"]');
    if (fareMore) fareMore.textContent = t('order.fareMore');
    var genderNote = orderRegion.querySelector('[data-x="genderNote"]');
    if (genderNote) genderNote.textContent = t('order.captainGenderNote');
    var draftSaved = orderRegion.querySelector('[data-x="draftSaved"]');
    if (draftSaved) draftSaved.textContent = t('order.draftSaved');
    orderRegion.querySelectorAll('[data-review]').forEach(function (el) {
      el.textContent = t(el.getAttribute('data-review'));
    });

    orderRegion.querySelectorAll('[data-place-fill]').forEach(function (el) {
      el.addEventListener('click', function () {
        var fill = el.getAttribute('data-place-fill');
        var cut = fill.indexOf(':');
        var place = (placesState.rows || []).filter(function (row) {
          return String(row.id) === fill.slice(cut + 1);
        })[0];
        if (!place) return;
        syncDraft();
        var target = fill.slice(0, cut).replace('Address', '');
        draft[fill.slice(0, cut)] = place.address || '';
        if (place.lat != null && place.lng != null && place.pinConfirmed) {
          draft[target + 'Lat'] = place.lat;
          draft[target + 'Lng'] = place.lng;
          draft[target + 'Accuracy'] = '';
          draft[target + 'PinConfirmed'] = true;
        } else {
          draft[target + 'Lat'] = '';
          draft[target + 'Lng'] = '';
          draft[target + 'Accuracy'] = '';
          draft[target + 'PinConfirmed'] = false;
        }
        geoState[target].text = place.address || '';
        geoState[target].msgKey = '';
        geoState[target].kind = '';
        saveDraft(); renderOrder();
        showToast(t('places.filled'));
      });
    });
    orderRegion.querySelectorAll('[data-vehicle]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncDraft();
        draft.vehicleType = el.getAttribute('data-vehicle');
        if (draft.vehicleType === 'motorcycle') draft.passengerCount = '1';
        else if (Number(draft.passengerCount || 1) > vehicle().cap) {
          draft.passengerCount = String(vehicle().cap);
        }
        saveDraft(); renderOrder();
      });
    });
    orderRegion.querySelectorAll('[data-rider]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncDraft();
        draft.passengerGender = el.getAttribute('data-rider');
        saveDraft(); renderOrder();
      });
    });
    orderRegion.querySelectorAll('[data-captain-gender]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncDraft();
        draft.preferredCaptainGender = el.getAttribute('data-captain-gender');
        saveDraft(); renderOrder();
      });
    });
    orderRegion.querySelectorAll('[data-fare]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncDraft();
        draft.proposedFare = el.getAttribute('data-fare');
        saveDraft(); renderOrder();
      });
    });
    var moreBtn = orderRegion.querySelector('[data-fare-more]');
    if (moreBtn) moreBtn.addEventListener('click', function () {
      syncDraft();
      if (!(Number(draft.proposedFare) > 105)) draft.proposedFare = '110';
      saveDraft(); renderOrder();
      var input = orderRegion.querySelector('[name="proposedFare"]');
      if (input) { input.focus(); input.select(); }
    });
    bindGeo(orderRegion, renderOrder, function (target) {
      return function () {
        var input = orderRegion.querySelector('[name="' + target + 'Address"]');
        if (input) input.focus();
      };
    });
    bindPlaceSearch(orderRegion);
    bindRecentAndPassengers(orderRegion);
    orderRegion.querySelectorAll('#orderForm input, #orderForm textarea').forEach(function (el) {
      el.addEventListener('input', function () {
        if (el.name === 'pickupAddress' || el.name === 'dropoffAddress') {
          geoAddressEdited(el.name.replace('Address', ''), el.value, orderRegion);
        }
        syncDraft(); saveDraft();
      });
    });
    var next = orderRegion.querySelector('#orderNext');
    if (next) {
      next.textContent = t(draft.step === 3 ? 'order.send' : 'order.next');
      next.disabled = sending;
    }
    orderRegion.querySelector('#orderForm').addEventListener('submit', function (event) {
      event.preventDefault();
      if (sending) return;
      syncDraft(); saveDraft();
      var problem = validateStep(draft.step);
      if (problem) { showFieldError(problem); return; }
      if (draft.step < 3) {
        draft.step += 1; draftRestored = false; sendError = '';
        saveDraft(); renderOrder();
        window.scrollTo(0, 0);
        return;
      }
      submitOrder();
    });
  }

  function syncDraft() {
    orderRegion.querySelectorAll('#orderForm input, #orderForm textarea').forEach(function (el) {
      if (el.name && el.name in draft) draft[el.name] = el.value;
    });
  }
  function showFieldError(key) {
    var el = orderRegion.querySelector('#orderFieldError');
    if (el) { el.textContent = t(key); el.hidden = false; }
    showToast(t(key));
  }
  function validateStep(step) {
    if (step === 1) {
      if (!isRide() && !String(draft.details).trim()) return 'order.needDetails';
      if (!isRide() && !String(draft.placeName).trim()) return 'order.needPlace';
      if (!String(draft.pickupAddress).trim()) return 'order.needFrom';
      if (!String(draft.dropoffAddress).trim()) return 'order.needTo';
      if ((draft.pickupLat !== '' && draft.pickupLat != null && !draft.pickupPinConfirmed) ||
          (draft.dropoffLat !== '' && draft.dropoffLat != null && !draft.dropoffPinConfirmed)) {
        return 'geo.needConfirm';
      }
      if (isMoto() && !draft.passengerGender) return 'order.needRider';
    }
    if (step === 2 || step === 3) {
      if (isBuy() && (String(draft.purchaseEstimate).trim() === '' ||
        !(Number(draft.purchaseEstimate) >= 0))) return 'order.needLimit';
      if (!(Number(draft.proposedFare) >= 30)) return 'order.needFare';
    }
    if (step === 3) return validateStep(1);
    return '';
  }

  function orderPayload() {
    return {
      type: draft.type,
      placeName: isRide() ? '' : draft.placeName.trim(),
      pickupAddress: draft.pickupAddress.trim(),
      dropoffAddress: draft.dropoffAddress.trim(),
      details: isRide() ? '' : draft.details.trim(),
      quantity: '',
      notes: draft.notes.trim(),
      purchaseEstimate: isBuy() ? String(Number(draft.purchaseEstimate)) : '0',
      proposedFare: String(Number(draft.proposedFare)),
      promisedMinutes: '',
      passengerCount: isRide() ? (isMoto() ? '1' : String(Math.min(
        Math.max(1, Number(draft.passengerCount) || 1), vehicle().cap))) : '1',
      vehiclePreference: 'standard',
      vehicleType: isRide() ? draft.vehicleType : 'taxi',
      preferredCaptainGender: captainGender(),
      stops: '',
      passengerGender: isRide() ? draft.passengerGender : '',
      passengerRelationship: isRide() ? draft.passengerRelationship : '',
      passengerName: isRide() ? draft.passengerName : '',
      passengerPhone: isRide() ? draft.passengerPhone : '',
      savedPassengerId: isRide() ? draft.savedPassengerId : '',
      recipientName: '', recipientPhone: '',
      pickupLat: draft.pickupLat === '' || draft.pickupLat == null ? '' : draft.pickupLat,
      pickupLng: draft.pickupLng === '' || draft.pickupLng == null ? '' : draft.pickupLng,
      pickupAccuracy: draft.pickupAccuracy === '' || draft.pickupAccuracy == null
        ? '' : draft.pickupAccuracy,
      pickupPinConfirmed: Boolean(draft.pickupPinConfirmed),
      dropoffLat: draft.dropoffLat === '' || draft.dropoffLat == null ? '' : draft.dropoffLat,
      dropoffLng: draft.dropoffLng === '' || draft.dropoffLng == null ? '' : draft.dropoffLng,
      dropoffAccuracy: draft.dropoffAccuracy === '' || draft.dropoffAccuracy == null
        ? '' : draft.dropoffAccuracy,
      dropoffPinConfirmed: Boolean(draft.dropoffPinConfirmed),
    };
  }
  function attemptKeyFor(payload) {
    var sig = JSON.stringify(payload);
    if (draft.attemptKey && draft.attemptSig === sig) return draft.attemptKey;
    draft.attemptSig = sig;
    draft.attemptKey = window.crypto && crypto.randomUUID
      ? crypto.randomUUID()
      : 'v2-' + Date.now() + '-' + Math.random().toString(36).slice(2);
    saveDraft();
    return draft.attemptKey;
  }
  function submitOrder() {
    if (!navigator.onLine) {
      sendError = 'order.offline';
      renderOrder();
      return;
    }
    var payload = orderPayload();
    payload.idempotencyKey = attemptKeyFor(payload);
    sending = true;
    sendError = '';
    renderOrder();
    var slowTimer = setTimeout(function () {
      if (sending) showToast(t('state.slow'));
    }, 8000);
    api('/api/orders', {
      method: 'POST',
      body: payload,
    }).then(function (data) {
      clearTimeout(slowTimer);
      sending = false;
      sent = true;
      draftRestored = false;
      if (data && data.order && data.order.id) {
        lastOrderId = data.order.id;
        try { localStorage.setItem('ingobia-v2-last-order', lastOrderId); } catch (e) { /* ignore */ }
      }
      clearDraft();
      draft = blankOrder(draft.type);
      ['pickup', 'dropoff'].forEach(function (target) {
        placeSearchState[target].query = '';
        placeSearchState[target].results = null;
        placeSearchState[target].msgKey = '';
        placeSearchState[target].generation += 1;
      });
      renderOrder();
    }).catch(function (err) {
      clearTimeout(slowTimer);
      sending = false;
      sendError = err && (err.status === 401 || err.status === 403)
        ? 'order.needSignIn'
        : !navigator.onLine || (err && err.code === 'offline')
          ? 'order.offline' : 'order.sendFailed';
      saveDraft();
      renderOrder();
    });
  }

  function openOrder(type) {
    if (draft.type !== type && !draft.pickupAddress && !draft.dropoffAddress && !draft.details) {
      draft = blankOrder(type);
    } else {
      draft.type = type;
    }
    if (!draft.step || draft.step < 1 || draft.step > 3) draft.step = 1;
    sent = false;
    sendError = '';
    saveDraft();
    renderOrder();
    if (currentUser && currentUser.role === 'customer' && !placesForCurrentUser()) {
      loadPlaces(false, true);
    }
    loadRecentAndPassengers();
    window.scrollTo(0, 0);
  }
  window.INGOBIA_V2.openOrder = openOrder;
  window.INGOBIA_V2.requestGeo = requestGeo;
  window.INGOBIA_V2.validateStep = function (d, step) {
    var keep = draft;
    draft = Object.assign(blankOrder(d.type), d);
    var result = validateStep(step);
    draft = keep;
    return result;
  };

  /* تسجيل الدخول وحالة الطلب على نفس الخادم الحالي.
     الواجهة تعرض وتطلب فقط؛ الخادم يقرر الصلاحية والمال وحالة الطلب.
     الجلسة كوكي HttpOnly على نفس الأصل، والتجديد الصامت يبقي الحساب
     مسجلًا؛ لا يُمسح الدخول إلا عند رمز نهاية جلسة صريح من الخادم. */
  var authRegion = document.getElementById('authRegion');
  var ordersRegion = document.getElementById('ordersRegion');
  var accountRegion = document.getElementById('accountRegion');
  var captainRegion = document.getElementById('captainRegion');
  var hiringRegion = document.getElementById('hiringRegion');
  var chatRegion = document.getElementById('chatRegion');
  var adminRegion = document.getElementById('adminRegion');
  var currentUser = null;
  var supportUserState = {
    ownerId: '', query: '', searched: false, loading: false,
    error: '', offline: false, rows: null, selected: null,
    message: '', banHours: 24, banReason: '', confirmBan: false,
    busy: '', notice: '',
  };
  var sessionChecked = false;
  var authChoice = '';
  try { authChoice = localStorage.getItem('ingobia-v2-auth-choice') || ''; } catch (e) { /* ignore */ }
  if (authChoice !== 'customer' && authChoice !== 'captain') authChoice = '';
  var authBusy = false;
  var authError = '';
  var authNotice = '';
  var returnAfterAuth = '';
  var lastOrderId = '';
  try { lastOrderId = localStorage.getItem('ingobia-v2-last-order') || ''; } catch (e) { /* ignore */ }
  var ordersState = { loading: false, error: '', offline: false, rows: null, slow: false };
  var activeHomeState = {
    ownerKey: '', loading: false, error: '', offline: false, rows: null, seq: 0,
  };
  var statusState = {
    id: '', loading: false, error: '', offline: false, order: null,
    slow: false, busyOffer: '', supportText: '', supportBusy: false,
    supportDone: false, supportError: '',
    panel: '', panelCategory: 'other', panelReason: '', panelBusy: false,
    panelError: '', code: '', codeBusy: false, codeError: '',
    ratingStars: 0, ratingComment: '', ratingBusy: false, ratingError: '', ratingConfirm: false,
    ratingDone: '', complaintCategory: 'other', complaintText: '',
    complaintBusy: false, complaintError: '', complaintDone: false, invoiceBusy: false, invoiceError: '',
  };
  var statusTimer = null;
  var SESSION_END_CODES = ['authentication_required', 'session_expired', 'session_revoked', 'account_banned'];

  function showView(name) {
    homeRegion.hidden = name !== 'home';
    orderRegion.hidden = name !== 'order';
    authRegion.hidden = name !== 'auth';
    ordersRegion.hidden = name !== 'orders';
    accountRegion.hidden = name !== 'account';
    captainRegion.hidden = name !== 'captain';
    hiringRegion.hidden = name !== 'hiring';
    chatRegion.hidden = name !== 'chat';
    adminRegion.hidden = name !== 'admin';
    var workEl = document.getElementById('workRegion');
    if (workEl) workEl.hidden = name !== 'work';
    var notifEl = document.getElementById('notifRegion');
    if (notifEl) notifEl.hidden = name !== 'notif';
    var acctEl = document.getElementById('acctRegion');
    if (acctEl) acctEl.hidden = name !== 'acct';
    var placesEl = document.getElementById('placesRegion');
    if (placesEl) placesEl.hidden = name !== 'places';
    var passengersEl = document.getElementById('passengersRegion');
    if (passengersEl) passengersEl.hidden = name !== 'passengers';
    var consentsEl = document.getElementById('consentsRegion');
    if (consentsEl) consentsEl.hidden = name !== 'consents';
    var legalEl = document.getElementById('legalRegion');
    if (legalEl) legalEl.hidden = name !== 'legal';
    var rankingsEl = document.getElementById('rankingsRegion');
    if (rankingsEl) rankingsEl.hidden = name !== 'rankings';
    var captainProfileEl = document.getElementById('captainProfileRegion');
    if (captainProfileEl) captainProfileEl.hidden = name !== 'captainProfile';
    document.querySelectorAll('[data-nav]').forEach(function (el) {
      var active = el.getAttribute('data-nav') === name ||
        (name === 'order' && el.getAttribute('data-nav') === 'home') ||
        (name === 'legal' && el.getAttribute('data-nav') === 'home') ||
        (name === 'rankings' && el.getAttribute('data-nav') === 'home') ||
        (name === 'captainProfile' && el.getAttribute('data-nav') === 'home') ||
        (name === 'auth' && el.getAttribute('data-nav') === 'account') ||
        ((name === 'captain' || name === 'hiring' || name === 'chat' || name === 'admin' || name === 'work' || name === 'notif' || name === 'acct' || name === 'places' || name === 'passengers' || name === 'consents') && el.getAttribute('data-nav') === 'account');
      el.classList.toggle('active', active);
      if (active) el.setAttribute('aria-current', 'page');
      else el.removeAttribute('aria-current');
    });
    if (name !== 'orders') stopStatusPoll();
    if (name !== 'chat') stopChatPoll();
    window.scrollTo(0, 0);
    if (name === 'home') { renderActiveHome(); loadActiveHome(); loadApkUpdate(); }
  }
  document.querySelectorAll('[data-nav]').forEach(function (el) {
    el.addEventListener('click', function () {
      var target = el.getAttribute('data-nav');
      if (target === 'home') showView('home');
      else if (target === 'orders') openOrders();
      else openAccount();
    });
  });

  function apiError(status, code) {
    var err = new Error(code || 'request_failed');
    err.status = status;
    err.code = code || '';
    return err;
  }
  function apiOnce(path, options) {
    options = options || {};
    if (!navigator.onLine) return Promise.reject(apiError(0, 'offline'));
    var controller = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, options.timeoutMs || 12000) : null;
    return fetch(path, {
      method: options.method || 'GET',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', accept: 'application/json' },
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: controller ? controller.signal : undefined,
    }).then(function (res) {
      var type = res.headers['get']('content-type') || '';
      if (type.indexOf('application/json') === -1) throw apiError(res.status, 'service_unavailable');
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) throw apiError(res.status, data && data.code);
        return data;
      });
    }).catch(function (err) {
      if (err && err.name === 'AbortError') throw apiError(0, 'timeout');
      if (err && typeof err.status === 'number') throw err;
      throw apiError(0, navigator.onLine ? 'network' : 'offline');
    }).then(function (data) {
      if (timer) clearTimeout(timer);
      return data;
    }, function (err) {
      if (timer) clearTimeout(timer);
      throw err;
    });
  }
  var refreshPromise = null;
  function refreshSession() {
    if (refreshPromise) return refreshPromise;
    refreshPromise = apiOnce('/api/auth/refresh', { method: 'POST', body: {} })
      .then(function (data) {
        if (data && data.user) adoptUser(data.user);
        return data;
      })
      .catch(function (err) {
        if (err && err.status === 409) {
          return new Promise(function (resolve) { setTimeout(resolve, 350); })
            .then(function () { return apiOnce('/api/auth/refresh', { method: 'POST', body: {} }); })
            .then(function (data) {
              if (data && data.user) adoptUser(data.user);
              return data;
            });
        }
        if (err && SESSION_END_CODES.indexOf(err.code) !== -1) clearLocalSession();
        throw err;
      })
      .then(function (data) { refreshPromise = null; return data; },
        function (err) { refreshPromise = null; throw err; });
    return refreshPromise;
  }
  function api(path, options) {
    options = options || {};
    return apiOnce(path, options).catch(function (err) {
      var safeRetry = (!options.method || options.method === 'GET') &&
        err && (err.status >= 500 || err.code === 'service_unavailable') && !options.noRetry;
      if (safeRetry) {
        return new Promise(function (resolve) { setTimeout(resolve, 700); })
          .then(function () { return api(path, Object.assign({}, options, { noRetry: true })); });
      }
      var mayRefresh = err && !options.skipAuthRefresh &&
        !/^\/api\/auth\/(login|google|refresh|logout)/.test(path) &&
        (err.status === 401 || (path === '/api/me' && err.status === 403));
      if (!mayRefresh) throw err;
      return refreshSession().then(function () { return apiOnce(path, options); });
    });
  }
  function adoptUser(user) {
    var previousId = '';
    try { previousId = localStorage.getItem('ingobia-v2-user-id') || ''; } catch (e) { /* ignore */ }
    if (previousId && user && String(previousId) !== String(user.id)) {
      /* حساب مختلف على نفس الجهاز: مسودة الحساب السابق لا تنتقل إليه.
         أول دخول لزائر يبقي مسودته كما هي. */
      clearDraft();
      draft = blankOrder(draft.type);
      recentPlacesState.rows = null; recentPlacesState.ownerId = '';
      savedPassengersState.rows = null; savedPassengersState.ownerId = '';
    passengersManageState.rows = null; passengersManageState.ownerId = '';
    passengersManageState.form = null; passengersManageState.confirmDeleteId = '';
    consentsState.consent = null; consentsState.ownerId = '';
    consentsState.confirmWithdraw = ''; consentsState.reason = '';
      notifState.prefsDraft = null; notifState.prefsOwnerId = '';
      notifState.rows = null; notifState.unread = 0;
      resetSupportUserState();
      resetSupportOrderState();
      resetActiveHome();
      try { localStorage.removeItem('ingobia-v2-last-order'); } catch (e) { /* ignore */ }
      lastOrderId = '';
    }
    currentUser = user || null;
    sessionChecked = true;
    if (!homeRegion.hidden) { renderActiveHome(); loadActiveHome(); }
    try {
      localStorage.setItem('s', '1');
      if (user) localStorage.setItem('ingobia-v2-user-id', String(user.id));
    } catch (e) { /* ignore */ }
  }
  function clearLocalSession() {
    currentUser = null;
    recentPlacesState.rows = null; recentPlacesState.ownerId = '';
    savedPassengersState.rows = null; savedPassengersState.ownerId = '';
    passengersManageState.rows = null; passengersManageState.ownerId = '';
    passengersManageState.form = null; passengersManageState.confirmDeleteId = '';
    consentsState.consent = null; consentsState.ownerId = '';
    consentsState.confirmWithdraw = ''; consentsState.reason = '';
    notifState.prefsDraft = null; notifState.prefsOwnerId = '';
    notifState.rows = null; notifState.unread = 0;
    resetSupportUserState();
    resetSupportOrderState();
    resetActiveHome();
    try {
      localStorage.removeItem('s');
      localStorage.removeItem('ingobia-v2-user-id');
    } catch (e) { /* ignore */ }
  }
  function loadSession() {
    return api('/api/me').then(function (data) {
      if (data && data.user) adoptUser(data.user);
      else { currentUser = null; sessionChecked = true; }
      return currentUser;
    }).catch(function (err) {
      sessionChecked = true;
      if (err && (err.status === 401 || err.status === 403) &&
        SESSION_END_CODES.indexOf(err.code) !== -1) clearLocalSession();
      return null;
    });
  }
  function roleLabel(user) {
    return t(user && user.role === 'captain' ? 'account.roleCaptain'
      : user && user.role === 'support' ? 'account.roleSupport'
      : user && user.role === 'admin' ? 'account.roleAdmin'
      : user && user.role === 'developer' ? 'account.roleDeveloper'
      : 'account.roleCustomer');
  }
  function profileIncomplete(user) {
    return Boolean(user && ['customer', 'captain'].indexOf(user.role) !== -1 &&
      (user.needsPhone || user.needsGender ||
        (user.gender && ['male', 'female'].indexOf(user.gender) === -1)));
  }

  /* محاولة Google بنفس بوابة المحاولة المخزنة في النسخة الحالية:
     رابط مصنوع وحده لا يبدّل حسابًا؛ العودة تُستهلك فقط لمحاولة
     بدأها هذا المتصفح بضغطة صريحة وبرقم عشوائي مطابق. */
  var GOOGLE_PENDING_KEY = 'ingobia_google_pending';
  var GOOGLE_PENDING_TTL_MS = 10 * 60 * 1000;
  function googleNonce() {
    var bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.prototype.map.call(bytes, function (b) {
      return b.toString(16).padStart(2, '0');
    }).join('');
  }
  function validPending(pending) {
    return Boolean(pending && typeof pending === 'object' &&
      typeof pending.attemptId === 'string' && pending.attemptId.length >= 8 &&
      typeof pending.nonce === 'string' && /^[a-f0-9]{32,}$/.test(pending.nonce) &&
      pending.attemptId.slice(-pending.nonce.length) === pending.nonce &&
      isFinite(Number(pending.startedAt)) &&
      Number(pending.startedAt) <= Date.now() + 60000);
  }
  function readGooglePending() {
    var candidates = [];
    [localStorage, sessionStorage].forEach(function (store) {
      try {
        var pending = JSON.parse(store.getItem(GOOGLE_PENDING_KEY) || 'null');
        if (validPending(pending)) candidates.push(pending);
      } catch (e) { /* try the other store */ }
    });
    var urlAttempt = '';
    try { urlAttempt = new URLSearchParams(location.search)['get']('googleAuth') || ''; } catch (e) { /* ignore */ }
    if (!candidates.length) {
      if (urlAttempt) clearGoogleUrl();
      return null;
    }
    candidates.sort(function (a, b) { return Number(b.startedAt) - Number(a.startedAt); });
    var pending = candidates[0];
    if (urlAttempt && urlAttempt !== pending.attemptId) return null;
    pending.role = pending.role === 'captain' ? 'captain' : 'customer';
    pending.expired = Date.now() - Number(pending.startedAt) > GOOGLE_PENDING_TTL_MS;
    return pending;
  }
  function writeGooglePending(pending) {
    var value = JSON.stringify(pending);
    [localStorage, sessionStorage].forEach(function (store) {
      try { store.setItem(GOOGLE_PENDING_KEY, value); } catch (e) { /* other store remains */ }
    });
    try { localStorage.setItem('ingobia_google_used', '1'); } catch (e) { /* ignore */ }
    try {
      var url = new URL(location.href);
      url.searchParams.set('googleAuth', pending.attemptId);
      url.searchParams.set('googleRole', pending.role);
      history.replaceState(history.state, '', url.pathname + url.search + url.hash);
    } catch (e) { /* storage mirror is the recovery path */ }
  }
  function clearGoogleUrl() {
    try {
      var url = new URL(location.href);
      if (!url.searchParams.has('googleAuth')) return;
      url.searchParams.delete('googleAuth');
      url.searchParams.delete('googleRole');
      url.searchParams.delete('googlePendingCreate');
      history.replaceState(history.state, '', url.pathname + url.search + url.hash);
    } catch (e) { /* cosmetic */ }
  }
  function clearGooglePending() {
    [sessionStorage, localStorage].forEach(function (store) {
      try { store.removeItem(GOOGLE_PENDING_KEY); } catch (e) { /* ignore */ }
    });
    clearGoogleUrl();
  }
  function waitForGoogleFn(name) {
    return new Promise(function (resolve) {
      var tries = 0;
      (function check() {
        if (window[name]) { resolve(window[name]); return; }
        tries += 1;
        if (tries > 100) { resolve(null); return; }
        setTimeout(check, 25);
      })();
    });
  }
  function isGoogleCancel(err) {
    var code = String(err && err.code || '');
    return code === 'auth/popup-closed-by-user' ||
      code === 'auth/cancelled-popup-request' ||
      code === 'auth/user-cancelled' || code === 'google_cancelled';
  }
  function authErrorKey(err) {
    if (!navigator.onLine || (err && err.code === 'offline')) return 'auth.offline';
    var code = String(err && err.code || '');
    if (code === 'account_banned' || code === 'google_account_suspended') return 'auth.banned';
    if (code === 'google_account_exists' || code === 'google_identity_conflict' ||
      code === 'google_email_mismatch' || code === 'google_email_unverified') return 'auth.emailTaken';
    if (err && err.status >= 500) return 'auth.ourProblem';
    return 'auth.failed';
  }
  function finishGoogleExchange(idToken, role) {
    var attempt = function () {
      return apiOnce('/api/auth/google', {
        method: 'POST', body: { idToken: idToken, role: role }, timeoutMs: 15000,
      });
    };
    return attempt().catch(function (err) {
      if (err && (err.status >= 500 || err.code === 'timeout' || err.code === 'network')) {
        return new Promise(function (resolve) { setTimeout(resolve, 700); }).then(attempt);
      }
      throw err;
    }).then(function (data) {
      if (!data || !data.user || !data.user.id) throw apiError(0, 'google_malformed_success');
      adoptUser(data.user);
      clearGooglePending();
      return data.user;
    });
  }
  function afterSignIn(user) {
    authBusy = false;
    authError = '';
    if (user.role === 'captain' && user.verificationStatus &&
      user.verificationStatus !== 'verified') {
      authNotice = 'auth.captainPending';
    } else if (profileIncomplete(user)) {
      authNotice = 'auth.completeProfile';
    } else {
      authNotice = '';
    }
    showToast(t('auth.welcome'));
    if (returnAfterAuth === 'order') {
      returnAfterAuth = '';
      draft.step = 3;
      saveDraft();
      showView('order');
      renderOrder();
      return;
    }
    if (returnAfterAuth === 'orders') {
      returnAfterAuth = '';
      openOrders();
      return;
    }
    if (returnAfterAuth === 'captain') {
      returnAfterAuth = '';
      openCaptain();
      return;
    }
    if (returnAfterAuth === 'hiring') {
      returnAfterAuth = '';
      openHiring();
      return;
    }
    if (returnAfterAuth === 'chat') {
      returnAfterAuth = '';
      openChat(chatState.orderId || '');
      return;
    }
    if (returnAfterAuth === 'admin') {
      returnAfterAuth = '';
      openAdmin();
      return;
    }
    renderAccount();
    showView('account');
  }
  function startGoogleSignIn() {
    if (authBusy) return;
    if (!authChoice) { showToast(t('auth.chooseFirst')); return; }
    if (!navigator.onLine) { authError = 'auth.offline'; renderAuth(); return; }
    authBusy = true;
    authError = '';
    authNotice = '';
    saveDraft();
    renderAuth();
    var nonce = googleNonce();
    var pending = {
      attemptId: Date.now() + '-' + nonce, nonce: nonce,
      startedAt: Date.now(), stage: 'starting', role: authChoice,
      pendingCreate: returnAfterAuth === 'order', returnTo: 'v2',
    };
    writeGooglePending(pending);
    waitForGoogleFn('ingobiaGoogleSignIn').then(function (signIn) {
      if (!signIn) throw apiError(0, 'google/not-configured');
      return signIn();
    }).then(function (idToken) {
      if (!idToken) {
        /* تحويل كامل الصفحة يغادر الآن؛ المحاولة المخزنة تُستهلك عند العودة. */
        pending.stage = 'redirecting';
        writeGooglePending(pending);
        return null;
      }
      return finishGoogleExchange(idToken, pending.role);
    }).then(function (user) {
      if (user) afterSignIn(user);
    }).catch(function (err) {
      authBusy = false;
      clearGooglePending();
      if (window.ingobiaGoogleSignOut) window.ingobiaGoogleSignOut().catch(function () {});
      if (isGoogleCancel(err)) {
        /* الإلغاء مش غلطة: رجوع صامت لنفس الشاشة والاختيار محفوظ. */
        authError = '';
        renderAuth();
        return;
      }
      authError = authErrorKey(err);
      renderAuth();
    });
  }
  function consumeGoogleReturn() {
    var pending = readGooglePending();
    if (!pending) return Promise.resolve(false);
    authChoice = pending.role;
    if (pending.pendingCreate) returnAfterAuth = 'order';
    if (pending.expired) {
      clearGooglePending();
      authError = 'auth.failed';
      renderAuth();
      showView('auth');
      return Promise.resolve(true);
    }
    authBusy = true;
    renderAuth();
    showView('auth');
    if (window.ingobiaGooglePreload) window.ingobiaGooglePreload();
    return waitForGoogleFn('ingobiaGoogleRedirectToken').then(function (getToken) {
      if (!getToken) throw apiError(0, 'google/not-configured');
      return getToken();
    }).then(function (idToken) {
      if (!idToken) {
        /* عودة بلا حساب مختار: إلغاء، رجوع صامت والاختيار محفوظ. */
        authBusy = false;
        clearGooglePending();
        authError = '';
        renderAuth();
        return null;
      }
      return finishGoogleExchange(idToken, pending.role);
    }).then(function (user) {
      if (user) afterSignIn(user);
      return true;
    }).catch(function (err) {
      authBusy = false;
      clearGooglePending();
      if (window.ingobiaGoogleSignOut) window.ingobiaGoogleSignOut().catch(function () {});
      authError = isGoogleCancel(err) ? '' : authErrorKey(err);
      renderAuth();
      showView('auth');
      return true;
    });
  }
  function renderAuth() {
    var state = pickState({ error: Boolean(authError), loading: authBusy });
    authRegion.innerHTML =
      '<div class="order-head"><button class="ghost-btn small" type="button" id="authBack"></button>' +
      '<div><h1 data-x="title"></h1><small data-x="subtitle"></small></div></div>' +
      '<div class="choice-grid auth-choices" role="group">' +
      '<button type="button" class="choice auth-choice' + (authChoice === 'customer' ? ' active' : '') +
      '" data-auth-choice="customer" aria-pressed="' + (authChoice === 'customer') + '"' +
      (authBusy ? ' disabled' : '') + '><strong data-x="wantOrder"></strong><small data-x="wantOrderSub"></small></button>' +
      '<button type="button" class="choice auth-choice' + (authChoice === 'captain' ? ' active' : '') +
      '" data-auth-choice="captain" aria-pressed="' + (authChoice === 'captain') + '"' +
      (authBusy ? ' disabled' : '') + '><strong data-x="wantCaptain"></strong><small data-x="wantCaptainSub"></small></button>' +
      '</div>' +
      (state === 'loading'
        ? '<div class="state-card" role="status"><div class="spinner" aria-hidden="true"></div>' +
          '<p><strong data-x="signingIn"></strong></p></div>'
        : '<button class="big-btn google-btn" type="button" id="googleBtn"' +
          (authChoice ? '' : ' disabled') + '><span data-x="google"></span></button>' +
          '<p class="hint-line" data-x="googleNote"></p>' +
          (authChoice ? '' : '<p class="hint-line" data-x="chooseFirst"></p>')) +
      (state === 'error'
        ? '<div class="state-card error-card" role="alert"><p><strong data-x="authError"></strong></p></div>'
        : '') +
      (authNotice ? '<p class="preview-note" data-x="authNotice"></p>' : '') +
      '<p class="auth-links"><a href="/customer-terms" data-x="terms" ' +
      'data-legal-doc="customerTerms" data-legal-return="auth"></a>' +
      '<a href="/privacy" data-x="privacy" data-legal-doc="privacy" ' +
      'data-legal-return="auth"></a></p>';
    var fill = function (name, key) {
      var el = authRegion.querySelector('[data-x="' + name + '"]');
      if (el) el.textContent = t(key);
    };
    fill('title', 'auth.title');
    fill('subtitle', 'auth.subtitle');
    fill('wantOrder', 'auth.wantOrder');
    fill('wantOrderSub', 'auth.wantOrderSub');
    fill('wantCaptain', 'auth.wantCaptain');
    fill('wantCaptainSub', 'auth.wantCaptainSub');
    fill('signingIn', 'auth.signingIn');
    fill('google', 'auth.google');
    fill('googleNote', 'auth.googleNote');
    fill('chooseFirst', 'auth.chooseFirst');
    fill('authError', authError);
    fill('authNotice', authNotice);
    fill('terms', 'auth.terms');
    fill('privacy', 'auth.privacy');
    var back = authRegion.querySelector('#authBack');
    back.textContent = t('auth.backHome');
    back.addEventListener('click', function () { showView('home'); });
    authRegion.querySelectorAll('[data-auth-choice]').forEach(function (el) {
      el.addEventListener('click', function () {
        authChoice = el.getAttribute('data-auth-choice');
        authError = '';
        try { localStorage.setItem('ingobia-v2-auth-choice', authChoice); } catch (e) { /* ignore */ }
        if (window.ingobiaGooglePreload) window.ingobiaGooglePreload();
        renderAuth();
      });
    });
    var googleBtn = authRegion.querySelector('#googleBtn');
    if (googleBtn) googleBtn.addEventListener('click', startGoogleSignIn);
  }
  function openAuth(returnTo) {
    returnAfterAuth = returnTo || '';
    authError = '';
    renderAuth();
    showView('auth');
    if (window.ingobiaGooglePreload) window.ingobiaGooglePreload();
  }

  function renderAccount() {
    if (!currentUser) { openAuth(''); return; }
    var user = currentUser;
    accountRegion.innerHTML =
      '<h1 data-x="title"></h1>' +
      '<div class="state-card account-card"><p><strong data-x="name"></strong></p>' +
      '<p class="sub" data-x="role"></p><p class="sub" data-x="stay"></p>' +
      (authNotice ? '<p class="preview-note" data-x="notice"></p>' : '') +
      '<button class="big-btn" type="button" id="accountOrders"></button>' +
      '<button class="ghost-btn" type="button" id="accountCaptain"></button>' +
      '<button class="ghost-btn" type="button" id="accountWork"></button>' +
      (hasCap('verification.review')
        ? '<button class="ghost-btn" type="button" id="accountHiring"></button>' : '') +
      '<button class="ghost-btn" type="button" id="accountNotif"></button>' +
      '<button class="ghost-btn" type="button" id="accountData"></button>' +
      (user.role === 'customer'
        ? '<button class="ghost-btn" type="button" id="accountPlaces"></button>' +
          '<button class="ghost-btn" type="button" id="accountPassengers"></button>' : '') +
      (user.role === 'customer' || user.role === 'captain'
        ? '<button class="ghost-btn" type="button" id="accountConsents"></button>' : '') +
      '<button class="ghost-btn" type="button" id="accountRankings"></button>' +
      '<button class="ghost-btn" type="button" id="accountChat"></button>' +
      (isStaff()
        ? '<button class="ghost-btn" type="button" id="accountAdmin"></button>' : '') +
      '<a class="ghost-btn link-btn" href="/" data-x="openCurrent"></a>' +
      '<button class="ghost-btn" type="button" id="signOutBtn"></button></div>' +
      supportBoxHtml('');
    accountRegion.querySelector('[data-x="title"]').textContent = t('account.title');
    accountRegion.querySelector('[data-x="name"]').textContent = user.name || '';
    accountRegion.querySelector('[data-x="role"]').textContent = roleLabel(user);
    accountRegion.querySelector('[data-x="stay"]').textContent = t('account.staySignedIn');
    var notice = accountRegion.querySelector('[data-x="notice"]');
    if (notice) notice.textContent = t(authNotice);
    var ordersBtn = accountRegion.querySelector('#accountOrders');
    ordersBtn.textContent = t('orders.title');
    ordersBtn.addEventListener('click', openOrders);
    var captainBtn = accountRegion.querySelector('#accountCaptain');
    captainBtn.textContent = t('captain.openFromAccount');
    captainBtn.addEventListener('click', openCaptain);
    var workBtn = accountRegion.querySelector('#accountWork');
    workBtn.textContent = t('work.openFromAccount');
    workBtn.addEventListener('click', openWork);
    var hiringBtn = accountRegion.querySelector('#accountHiring');
    if (hiringBtn) {
      hiringBtn.textContent = t('hiring.openFromAccount');
      hiringBtn.addEventListener('click', openHiring);
    }
    var notifBtn = accountRegion.querySelector('#accountNotif');
    notifBtn.innerHTML = icon('bell') + ' ' + esc(t('notif.openFromAccount')) +
      (notifState.unread ? ' (' + esc(notifState.unread) + ')' : '');
    notifBtn.addEventListener('click', openNotif);
    var dataBtn = accountRegion.querySelector('#accountData');
    dataBtn.textContent = t('acct.openFromAccount');
    dataBtn.addEventListener('click', openAcct);
    var placesBtn = accountRegion.querySelector('#accountPlaces');
    if (placesBtn) {
      placesBtn.textContent = t('places.openFromAccount');
      placesBtn.addEventListener('click', openPlaces);
    }
    var passengersBtn = accountRegion.querySelector('#accountPassengers');
    if (passengersBtn) {
      passengersBtn.textContent = t('passengers.openFromAccount');
      passengersBtn.addEventListener('click', openPassengers);
    }
    var consentsBtn = accountRegion.querySelector('#accountConsents');
    if (consentsBtn) {
      consentsBtn.textContent = t('consents.openFromAccount');
      consentsBtn.addEventListener('click', openConsents);
    }
    var rankingsBtn = accountRegion.querySelector('#accountRankings');
    rankingsBtn.textContent = t('rankings.openFromAccount');
    rankingsBtn.addEventListener('click', function () { openRankings('account'); });
    var chatBtn = accountRegion.querySelector('#accountChat');
    chatBtn.textContent = t(isStaff() ? 'chat.openSupportFromAccount' : 'chat.openFromAccount');
    chatBtn.addEventListener('click', function () { openChat(''); });
    var adminBtn = accountRegion.querySelector('#accountAdmin');
    if (adminBtn) {
      adminBtn.textContent = t('admin.openFromAccount');
      adminBtn.addEventListener('click', openAdmin);
    }
    accountRegion.querySelector('[data-x="openCurrent"]').textContent = t('account.openCurrent');
    var outBtn = accountRegion.querySelector('#signOutBtn');
    outBtn.textContent = t('account.signOut');
    outBtn.addEventListener('click', function () {
      outBtn.disabled = true;
      apiOnce('/api/auth/logout', { method: 'POST', body: {} }).catch(function () {})
        .then(function () {
          clearLocalSession();
          clearGooglePending();
          if (window.ingobiaGoogleSignOut) window.ingobiaGoogleSignOut().catch(function () {});
          authNotice = '';
          showToast(t('account.signedOut'));
          showView('home');
        });
    });
    bindSupportBox(accountRegion, '');
  }
  function openAccount() {
    if (currentUser) { renderAccount(); showView('account'); return; }
    if (!sessionChecked) {
      authBusy = true;
      renderAuth();
      showView('auth');
      loadSession().then(function (user) {
        authBusy = false;
        if (user) { renderAccount(); showView('account'); }
        else renderAuth();
      });
      return;
    }
    openAuth('');
  }

  function serviceName(type) {
    return t(type === 'purchase' ? 'service.buy.name'
      : type === 'pickup_delivery' ? 'service.deliver.name' : 'service.ride.name');
  }
  function statusKey(status) {
    return {
      published: 'status.published',
      offers_available: 'status.offersAvailable',
      negotiating: 'status.negotiating',
      awaiting_customer_approval: 'status.awaitingApproval',
      captain_selected: 'status.captainSelected',
      en_route_pickup: 'status.enRoutePickup',
      arrived_pickup: 'status.arrivedPickup',
      awaiting_price_approval: 'status.awaitingPrice',
      purchased_or_received: 'status.purchased',
      en_route_customer: 'status.enRouteCustomer',
      delivered: 'status.delivered',
      completed: 'status.completed',
      cancelled: 'status.cancelled',
      disputed: 'status.disputed',
    }[status] || 'status.unknown';
  }
  function stageOf(status) {
    if (status === 'published') return 1;
    if (['offers_available', 'negotiating', 'awaiting_customer_approval'].indexOf(status) !== -1) return 2;
    if (['captain_selected', 'en_route_pickup', 'arrived_pickup', 'awaiting_price_approval'].indexOf(status) !== -1) return 3;
    if (['purchased_or_received', 'en_route_customer', 'delivered'].indexOf(status) !== -1) return 4;
    if (status === 'completed') return 5;
    return 0;
  }
  function formatWhen(iso) {
    if (!iso) return '';
    var date = new Date(iso);
    if (isNaN(date.getTime())) return '';
    try {
      return new Intl.DateTimeFormat('ar-EG', {
        timeZone: 'Africa/Cairo', day: 'numeric', month: 'long',
        hour: 'numeric', minute: '2-digit',
      }).format(date);
    } catch (e) { return ''; }
  }
  function loadingCard(key, slow) {
    return '<div class="state-card" role="status"><div class="spinner" aria-hidden="true"></div>' +
      '<p><strong>' + esc(t(key)) + '</strong></p>' +
      (slow ? '<p class="slow">' + esc(t('state.slow')) + '</p>' : '') +
      '<div class="skeleton" aria-hidden="true"><div></div><div></div></div></div>';
  }
  function errorCard(titleKey, retryId) {
    return '<div class="state-card error-card" role="alert"><p><strong>' + esc(t(titleKey)) +
      '</strong></p><p class="sub">' + esc(t('state.errorSub')) + '</p>' +
      '<button class="retry-btn" type="button" id="' + retryId + '">' + esc(t('action.retry')) + '</button></div>';
  }

  function renderOrders() {
    var s = ordersState;
    var state = pickState({
      error: Boolean(s.error) && !s.rows,
      loading: s.loading && !s.rows,
      empty: Boolean(s.rows && !s.rows.length),
    });
    var body = '<div class="order-head"><div><h1>' + esc(t('orders.title')) + '</h1></div>' +
      '<button class="ghost-btn small" type="button" id="ordersRefresh">' + esc(t('orders.refresh')) + '</button></div>';
    if (s.offline && s.rows) body += '<p class="preview-note">' + esc(t('orders.offline')) + '</p>';
    if (state === 'loading') body += loadingCard('orders.loading', s.slow);
    else if (state === 'error') body += errorCard(s.error, 'ordersRetry');
    else if (state === 'empty') {
      body += '<div class="state-card"><p><strong>' + esc(t('orders.emptyTitle')) +
        '</strong></p><p class="sub">' + esc(t('orders.emptySub')) + '</p></div>';
    } else if (s.rows) {
      body += '<div class="orders-list">' + s.rows.map(function (order) {
        var fare = order.finalFare || order.proposedFare;
        return '<button type="button" class="order-card" data-order-id="' + esc(order.id) + '">' +
          '<span class="order-card-top"><strong>' + esc(serviceName(order.type)) + '</strong>' +
          '<span class="status-chip">' + esc(t(statusKey(order.status))) + '</span></span>' +
          '<span class="order-card-sub">' + esc(order.pickupAddress || '') + '</span>' +
          '<span class="order-card-sub">' + esc(t('orders.fare')) + ': ' + esc(fare) + ' ' +
          esc(t('order.currency')) + ' — ' + esc(t('orders.lastUpdate')) + ' ' +
          esc(formatWhen(order.updatedAt)) + '</span></button>';
      }).join('') + '</div>';
    }
    if (statusState.id) body += '<div id="statusDetail"></div>';
    ordersRegion.innerHTML = body;
    var refresh = ordersRegion.querySelector('#ordersRefresh');
    if (refresh) refresh.addEventListener('click', function () { loadOrders(true); });
    var retry = ordersRegion.querySelector('#ordersRetry');
    if (retry) retry.addEventListener('click', function () { loadOrders(true); });
    ordersRegion.querySelectorAll('[data-order-id]').forEach(function (el) {
      el.addEventListener('click', function () { openStatus(el.getAttribute('data-order-id')); });
    });
    if (statusState.id) renderStatus();
  }
  function loadOrders(manual) {
    if (ordersState.loading) return Promise.resolve();
    ordersState.loading = true;
    ordersState.error = '';
    ordersState.slow = false;
    renderOrders();
    var slowTimer = setTimeout(function () {
      if (ordersState.loading && !ordersState.rows) {
        ordersState.slow = true;
        renderOrders();
      }
    }, 8000);
    return api('/api/orders/mine').then(function (data) {
      clearTimeout(slowTimer);
      ordersState.loading = false;
      ordersState.offline = false;
      ordersState.rows = (data && data.orders) || [];
      renderOrders();
    }).catch(function (err) {
      clearTimeout(slowTimer);
      ordersState.loading = false;
      if (err && (err.status === 401 || err.status === 403)) {
        openAuth('orders');
        return;
      }
      ordersState.offline = !navigator.onLine || (err && err.code === 'offline');
      ordersState.error = ordersState.offline ? 'orders.offline' : 'orders.errorTitle';
      renderOrders();
      if (manual) showToast(t(ordersState.error));
    });
  }
  function openOrders() {
    showView('orders');
    if (!currentUser && !sessionChecked) {
      ordersState.loading = true;
      renderOrders();
      loadSession().then(function (user) {
        ordersState.loading = false;
        if (user) loadOrders(false);
        else openAuth('orders');
      });
      return;
    }
    if (!currentUser) { openAuth('orders'); return; }
    loadOrders(false);
  }


  /* الطلب النشط أولًا في الرئيسية: بطاقة من رد الخادم الطازج فقط،
     بلا بيانات محلية أو قديمة. التحميل والفشل لا يعنيان «لا طلب»؛
     الرد الناجح الفارغ وحده يخفي القسم. البطاقة تُنقّى قبل الحالة:
     العميل بلا رسم كابتن ولا هاتف/بريد، والكابتن بلا بيانات عميل
     زائدة (اسم بس، بلا هاتف/بريد/راكب/مستلم). */
  var ACTIVE_HOME_STATUSES = ['published', 'offers_available', 'negotiating',
    'awaiting_customer_approval', 'captain_selected', 'en_route_pickup',
    'arrived_pickup', 'awaiting_price_approval', 'purchased_or_received',
    'en_route_customer', 'delivered', 'disputed'];
  function resetActiveHome() {
    activeHomeState.ownerKey = '';
    activeHomeState.loading = false;
    activeHomeState.error = '';
    activeHomeState.offline = false;
    activeHomeState.rows = null;
    activeHomeState.seq += 1;
    renderActiveHome();
  }
  function activeHomeCard(order, meId) {
    if (!order || ACTIVE_HOME_STATUSES.indexOf(order.status) === -1) return null;
    var asCustomer = Boolean(order.customer && String(order.customer.id) === String(meId));
    var asCaptain = Boolean(order.captain && String(order.captain.id) === String(meId));
    if (!asCustomer && !asCaptain) return null;
    var offers = asCustomer ? (order.offers || []).filter(function (offer) {
      return offer.status === 'pending' &&
        !(offer.expiresAt && new Date(offer.expiresAt).getTime() <= Date.now());
    }).length : 0;
    return {
      id: String(order.id),
      type: order.type,
      status: order.status,
      relation: asCustomer ? 'customer' : 'captain',
      pickupAddress: order.pickupAddress || '',
      dropoffAddress: order.dropoffAddress || '',
      placeName: order.placeName || '',
      fare: order.finalFare != null ? order.finalFare : order.proposedFare,
      finalFare: order.finalFare != null,
      purchaseLimit: order.type === 'purchase' ? order.purchaseLimit : null,
      counterpartName: asCustomer
        ? (order.captain && order.captain.name) || ''
        : (order.customer && order.customer.name) || '',
      offersWaiting: offers,
      updatedAt: order.updatedAt || '',
    };
  }
  function activeHomeStatusKey(card) {
    if (card.relation === 'customer') return statusKey(card.status);
    return {
      captain_selected: 'activeHome.capSelected',
      en_route_pickup: 'activeHome.capEnRoute',
      arrived_pickup: 'activeHome.capArrived',
      awaiting_price_approval: 'activeHome.capPrice',
      purchased_or_received: 'activeHome.capPurchased',
      en_route_customer: 'activeHome.capToCustomer',
      delivered: 'activeHome.capDelivered',
      disputed: 'activeHome.capDisputed',
    }[card.status] || 'status.unknown';
  }
  function renderActiveHome() {
    var host = document.getElementById('activeOrderRegion');
    if (!host) return;
    var s = activeHomeState;
    var hint = false;
    try { hint = localStorage.getItem('s') === '1'; } catch (e) { /* ignore */ }
    if (!currentUser && !(hint && !sessionChecked)) { host.innerHTML = ''; return; }
    if (s.rows && !s.rows.length && !s.loading && !s.error) {
      host.innerHTML = '';
      return;
    }
    var titleKey = s.rows && s.rows.length && s.rows[0].relation === 'captain'
      ? 'activeHome.titleCaptain' : 'activeHome.titleCustomer';
    var html = '<div class="active-home"><div class="order-card-top">' +
      '<h2>' + esc(t(titleKey)) + '</h2>' +
      (s.rows && s.rows.length
        ? '<button class="ghost-btn small" type="button" id="activeHomeRefresh">' +
          esc(t('orders.refresh')) + '</button>' : '') + '</div>';
    if (s.loading && !s.rows) {
      html += loadingCard('activeHome.loading', false);
    } else if (s.error && !s.rows) {
      html += '<div class="state-card error-card" role="alert"><p><strong>' +
        esc(t(s.offline ? 'activeHome.offline' : 'activeHome.errorTitle')) +
        '</strong></p><p class="sub">' + esc(t('activeHome.errorSub')) + '</p>' +
        '<button class="retry-btn" type="button" id="activeHomeRetry">' +
        esc(t('action.retry')) + '</button></div>';
    } else if (s.rows) {
      if (s.error) {
        html += '<p class="preview-note" role="alert">' +
          esc(t('activeHome.stale')) + '</p>';
      }
      html += s.rows.map(function (card) {
        var from = card.type === 'ride' ? card.pickupAddress
          : (card.placeName || card.pickupAddress);
        var cardHtml = '<article class="state-card active-home-card">' +
          '<p><strong>' + esc(serviceName(card.type)) + '</strong> ' +
          '<span class="status-chip">' + esc(t(activeHomeStatusKey(card))) +
          '</span></p>' +
          '<p class="sub">' + esc(from) + '</p>' +
          '<p class="sub">' + esc(card.dropoffAddress) + '</p>';
        if (card.counterpartName) {
          cardHtml += '<p class="sub">' +
            esc(t(card.relation === 'customer' ? 'status.captainIs' : 'account.roleCustomer')) +
            ': ' + esc(card.counterpartName) + '</p>';
        }
        if (card.purchaseLimit != null) {
          cardHtml += '<p class="sub">' + esc(t('status.purchaseLimitLine')) +
            ': ' + esc(card.purchaseLimit) + ' ' + esc(t('order.currency')) + '</p>';
        }
        cardHtml += '<p class="sub">' +
          esc(t(card.finalFare ? 'status.finalFare' : 'status.yourFare')) +
          ': ' + esc(card.fare) + ' ' + esc(t('order.currency')) +
          (card.updatedAt ? ' — ' + esc(t('orders.lastUpdate')) + ' ' +
            esc(formatWhen(card.updatedAt)) : '') + '</p>';
        if (card.offersWaiting) {
          cardHtml += '<p class="hint-line">' + esc(card.offersWaiting) + ' ' +
            esc(t('activeHome.offersWaiting')) + '</p>';
        }
        cardHtml += '<div class="offer-actions">' +
          '<button class="big-btn" type="button" data-active-open="' +
          esc(card.id) + '" data-active-relation="' + esc(card.relation) +
          '" data-active-status="' + esc(card.status) + '">' +
          esc(t('activeHome.open')) + '</button>' +
          '<button class="ghost-btn" type="button" data-active-chat="' +
          esc(card.id) + '">' + esc(t('activeHome.chat')) + '</button></div>' +
          '</article>';
        return cardHtml;
      }).join('');
    }
    html += '<details class="faq"><summary>' + esc(t('activeHome.helpQ')) +
      '</summary><p>' + esc(t('activeHome.helpA')) + '</p><p>' +
      esc(t('activeHome.helpB')) + '</p></details></div>';
    host.innerHTML = html;
    var retry = host.querySelector('#activeHomeRetry');
    if (retry) retry.addEventListener('click', function () { loadActiveHome(true); });
    var refresh = host.querySelector('#activeHomeRefresh');
    if (refresh) refresh.addEventListener('click', function () { loadActiveHome(true); });
    host.querySelectorAll('[data-active-open]').forEach(function (el) {
      el.addEventListener('click', function () {
        var workStages = ['captain_selected', 'en_route_pickup', 'arrived_pickup',
          'awaiting_price_approval', 'purchased_or_received',
          'en_route_customer', 'delivered'];
        if (el.getAttribute('data-active-relation') === 'captain' &&
            workStages.indexOf(el.getAttribute('data-active-status')) !== -1) {
          openWork();
        } else {
          openStatus(el.getAttribute('data-active-open'));
        }
      });
    });
    host.querySelectorAll('[data-active-chat]').forEach(function (el) {
      el.addEventListener('click', function () {
        openChat(el.getAttribute('data-active-chat'));
      });
    });
  }
  function loadActiveHome(manual) {
    if (!currentUser) { renderActiveHome(); return Promise.resolve(); }
    var s = activeHomeState;
    var ownerKey = String(currentUser.id) + ':' + currentUser.role;
    if (s.ownerKey !== ownerKey) {
      s.ownerKey = ownerKey;
      s.rows = null;
      s.error = '';
    }
    if (s.loading && !manual) return Promise.resolve();
    s.loading = true;
    s.seq += 1;
    var seq = s.seq;
    renderActiveHome();
    return api('/api/orders/mine?limit=30').then(function (data) {
      if (seq !== s.seq || !currentUser ||
          String(currentUser.id) + ':' + currentUser.role !== ownerKey) return;
      s.loading = false;
      s.error = '';
      s.offline = false;
      var seen = {};
      s.rows = ((data && data.orders) || []).map(function (order) {
        return activeHomeCard(order, currentUser.id);
      }).filter(function (card) {
        if (!card || seen[card.id]) return false;
        seen[card.id] = true;
        return true;
      });
      renderActiveHome();
    }).catch(function (err) {
      if (seq !== s.seq) return;
      s.loading = false;
      if (err && (err.status === 401 || err.status === 403)) {
        s.rows = null;
        s.error = '';
        renderActiveHome();
        return;
      }
      s.offline = !navigator.onLine || (err && err.code === 'offline');
      s.error = 'activeHome.errorTitle';
      renderActiveHome();
    });
  }

  function supportBoxHtml(orderId) {
    return '<section class="state-card support-card"><h2>' + esc(t('support.title')) + '</h2>' +
      '<p class="sub">' + esc(t('support.hint')) + '</p>' +
      '<button class="big-btn" type="button" id="openChatBtn">' +
      esc(t('support.callUs')) + '</button></section>';
  }
  function bindSupportBox(root, orderId) {
    var btn = root.querySelector('#openChatBtn');
    if (btn) btn.addEventListener('click', function () { openChat(orderId || ''); });
  }

  /* رقم التواصل بعد قبول العرض فقط: الخادم Node+Worker بيحجب الرقم
     قبل القبول وبعد الإنهاء/الإلغاء من الرد نفسه؛ هنا بنعرض بس اللي
     وصل فعلًا في طلب جارٍ لصاحبه أو كابتنه المعيّن، بلا رقم مخزّن
     محليًا وبلا نسخ جماعي. الرقم في رابط tel: للاتصال بس. */
  var CONTACT_ACTIVE = ['captain_selected', 'en_route_pickup', 'arrived_pickup',
    'awaiting_price_approval', 'purchased_or_received', 'en_route_customer',
    'delivered'];
  function validContactPhone(phone) {
    var clean = String(phone || '').replace(/[\s()-]/g, '');
    return /^\+?\d{10,15}$/.test(clean) ? clean : '';
  }
  function contactCallHtml(phone, labelKey) {
    var clean = validContactPhone(phone);
    if (!clean) return '';
    return '<a class="big-btn contact-call" href="tel:' + esc(clean) + '">' +
      esc(t(labelKey)) + ' · <span dir="ltr">' + esc(clean) + '</span></a>';
  }
  function contactHelpHtml() {
    return '<details class="faq"><summary>' + esc(t('contact.helpQ')) +
      '</summary><p>' + esc(t('contact.helpA')) + '</p><p>' +
      esc(t('contact.helpB')) + '</p></details>';
  }
  function customerContactHtml(order) {
    if (!isOwnCustomerOrder(order)) return '';
    if (!order.captain) {
      return '<p class="hint-line">' + esc(t('contact.beforeAccept')) + '</p>';
    }
    if (['completed', 'cancelled'].indexOf(order.status) !== -1) {
      return '<p class="hint-line">' + esc(t('contact.hiddenAfterEnd')) + '</p>';
    }
    if (CONTACT_ACTIVE.indexOf(order.status) === -1) return '';
    var call = contactCallHtml(order.captain.phone, 'contact.callCaptain');
    if (!call) {
      return '<p class="hint-line">' + esc(t('contact.unavailable')) + '</p>';
    }
    return '<div class="contact-card">' + call + contactHelpHtml() + '</div>';
  }

  function offersHtml(order) {
    var offers = (order.offers || []).filter(function (offer) {
      return offer.status === 'pending' || offer.status === 'expired';
    });
    var decidable = ['published', 'offers_available', 'negotiating', 'awaiting_customer_approval']
      .indexOf(order.status) !== -1;
    if (!decidable && !offers.length) return '';
    var html = '<section class="offers"><h2>' + esc(t('offers.title')) + '</h2>';
    if (!offers.length) {
      html += '<div class="state-card"><p>' + esc(t('offers.none')) + '</p></div>';
    }
    html += offers.map(function (offer) {
      var captain = offer.captain || {};
      var stats = captain.stats || {};
      var expired = offer.status === 'expired';
      var busy = statusState.busyOffer === offer.id;
      var facts = [];
      if (Number(stats.completedOrders || 0) > 0) {
        facts.push(stats.completedOrders + ' ' + t('offers.completedOrders'));
      } else {
        facts.push(t('offers.newCaptain'));
      }
      if (Number(stats.ratingsCount || 0) >= 3 && stats.averageRating) {
        facts.push(t('offers.rating') + ' ' + stats.averageRating);
      }
      return '<div class="state-card offer-card"><div class="order-card-top">' +
        (captain.id
          ? '<button class="captain-name-btn" type="button" data-captain-profile="' +
            esc(captain.id) + '" aria-label="' + esc(t('captainProfile.open')) + ': ' +
            esc(captain.name || t('status.captainIs')) + '">' +
            esc(captain.name || t('status.captainIs')) + '</button>'
          : '<strong>' + esc(captain.name || t('status.captainIs')) + '</strong>') +
        '<span class="fare-big">' + esc(offer.fare) + ' ' + esc(t('order.currency')) + '</span></div>' +
        '<p class="sub">' + esc(facts.join(' — ')) + '</p>' +
        (offer.customerFeeFreeApplied
          ? '<p class="sub">' + esc(t('offers.freeFirst')) + '</p>'
          : offer.customerFee != null
            ? '<p class="sub">' + esc(t('offers.appFee')) + ': ' +
              esc(offer.customerFee) + ' ' + esc(t('order.currency')) + '</p>' : '') +
        (offer.customerTotalBeforeFareCredit != null
          ? '<p class="sub">' + esc(t('offers.total')) + ': ' +
            esc(offer.customerTotalBeforeFareCredit) + ' ' + esc(t('order.currency')) + '</p>' : '') +
        (expired
          ? '<p class="hint-line">' + esc(t('offers.expired')) + '</p>'
          : decidable
            ? '<div class="offer-actions">' +
              '<button class="big-btn" type="button" data-accept-offer="' + esc(offer.id) + '"' +
              (statusState.busyOffer ? ' disabled' : '') + '>' +
              esc(t(busy ? 'offers.busy' : 'offers.accept')) + '</button>' +
              '<button class="ghost-btn" type="button" data-reject-offer="' + esc(offer.id) + '"' +
              (statusState.busyOffer ? ' disabled' : '') + '>' + esc(t('offers.reject')) + '</button></div>'
            : '') +
        '</div>';
    }).join('');
    return html + '</section>';
  }
  function renderStatus() {
    var host = ordersRegion.querySelector('#statusDetail');
    if (!host) return;
    var s = statusState;
    var state = pickState({
      error: Boolean(s.error) && !s.order,
      loading: s.loading && !s.order,
    });
    if (state === 'loading') { host.innerHTML = loadingCard('status.loading', s.slow); return; }
    if (state === 'error') {
      host.innerHTML = errorCard(s.error, 'statusRetry');
      var retry = host.querySelector('#statusRetry');
      if (retry) retry.addEventListener('click', function () { loadStatus(true); });
      return;
    }
    if (!s.order) { host.innerHTML = ''; return; }
    var order = s.order;
    var stage = stageOf(order.status);
    var stageTitles = ['status.stage1', 'status.stage2', 'status.stage3', 'status.stage4', 'status.stage5'];
    var html = '<section class="status-detail"><div class="order-head"><div>' +
      '<h2>' + esc(t('status.title')) + ' — ' + esc(serviceName(order.type)) + '</h2>' +
      '<small>' + esc(t('orders.lastUpdate')) + ' ' + esc(formatWhen(order.updatedAt)) + '</small></div>' +
      '<button class="ghost-btn small" type="button" id="statusRefresh">' + esc(t('orders.refresh')) + '</button></div>';
    if (s.offline) html += '<p class="preview-note">' + esc(t('status.offlineKeep')) + '</p>';
    if (s.error) html += '<p class="preview-note" role="alert">' + esc(t(s.error)) + '</p>';
    html += '<ol class="stage-list">' + stageTitles.map(function (key, i) {
      var n = i + 1;
      var cls = stage && n < stage ? 'done' : n === stage ? 'current' : '';
      return '<li class="' + cls + '"' + (n === stage ? ' aria-current="step"' : '') +
        '><span class="stage-dot" aria-hidden="true">' + (stage && n < stage ? icon('check') : n) +
        '</span><span>' + esc(t(key)) + '</span></li>';
    }).join('') + '</ol>';
    html += '<div class="state-card"><p><strong>' + esc(t(statusKey(order.status))) + '</strong></p>';
    if (order.captain && order.captain.name) {
      html += '<p class="sub">' + esc(t('status.captainIs')) + ': ' +
        (order.captain.id
          ? '<button class="captain-name-btn" type="button" data-captain-profile="' +
            esc(order.captain.id) + '" aria-label="' + esc(t('captainProfile.open')) +
            ': ' + esc(order.captain.name) + '">' + esc(order.captain.name) + '</button>'
          : esc(order.captain.name)) + '</p>';
    }
    html += '<p class="sub">' + esc(t(order.finalFare ? 'status.finalFare' : 'status.yourFare')) +
      ': ' + esc(order.finalFare || order.proposedFare) + ' ' + esc(t('order.currency')) + '</p>';
    if (order.customerFeeFreeApplied) {
      html += '<p class="sub">' + esc(t('offers.freeFirst')) + '</p>';
    } else if (order.customerFee != null) {
      html += '<p class="sub">' + esc(t('offers.appFee')) + ': ' +
        esc(order.customerFee) + ' ' + esc(t('order.currency')) +
        (order.customerFeeEstimated ? ' (' + esc(t('status.appFeeEstimate')) + ')' : '') + '</p>';
    }
    if (order.estimatedCustomerTotal != null && order.status !== 'completed') {
      html += '<p class="sub">' + esc(t('status.totalWithFee')) + ': ' +
        esc(order.estimatedCustomerTotal) + ' ' + esc(t('order.currency')) + '</p>';
    }
    if (order.type === 'purchase') {
      html += '<p class="sub">' + esc(t('status.purchaseLimitLine')) + ': ' +
        esc(order.purchaseLimit) + ' ' + esc(t('order.currency')) + '</p>';
    }
    html += '<p class="sub">' + esc(order.pickupAddress || '') + '</p>' +
      '<p class="sub">' + esc(order.dropoffAddress || '') + '</p>' +
      customerContactHtml(order) + '</div>';
    html += offersHtml(order);
    html += closeActionsHtml(order);
    html += supportBoxHtml(order.id);
    html += '</section>';
    host.innerHTML = html;
    var refresh = host.querySelector('#statusRefresh');
    if (refresh) refresh.addEventListener('click', function () { loadStatus(true); });
    host.querySelectorAll('[data-accept-offer]').forEach(function (el) {
      el.addEventListener('click', function () { decideOffer(el.getAttribute('data-accept-offer'), true); });
    });
    host.querySelectorAll('[data-reject-offer]').forEach(function (el) {
      el.addEventListener('click', function () { decideOffer(el.getAttribute('data-reject-offer'), false); });
    });
    host.querySelectorAll('[data-captain-profile]').forEach(function (el) {
      el.addEventListener('click', function () {
        openCaptainProfile(el.getAttribute('data-captain-profile'), 'orders');
      });
    });
    bindCloseActions(host, order);
    bindSupportBox(host, order.id);
  }
  function decideOffer(offerId, accept) {
    if (statusState.busyOffer) return;
    statusState.busyOffer = offerId;
    statusState.error = '';
    renderStatus();
    api('/api/orders/' + encodeURIComponent(statusState.id) + (accept ? '/accept-offer' : '/reject-offer'), {
      method: 'POST', body: { offerId: offerId },
    }).then(function (data) {
      statusState.busyOffer = '';
      if (data && data.order) statusState.order = data.order;
      if (accept) showToast(t('offers.chosen'));
      renderStatus();
      loadOrders(false);
    }).catch(function () {
      statusState.busyOffer = '';
      statusState.error = 'offers.failed';
      renderStatus();
      loadStatus(false);
    });
  }
  /* إغلاق رحلة العميل على نفس عقود الخادم: إلغاء بسبب، كود استلام
     لصاحب الطلب فقط، تقييم بعد الإكمال، إعادة طلب بمسودة جديدة،
     نزاع وشكوى بسبب. الواجهة تعرض وتطلب؛ الخادم يقرر الحالة والمال. */
  var CANCEL_CATEGORIES = [
    ['changed_mind', 'close.catChangedMind'],
    ['wrong_details', 'close.catWrongDetails'],
    ['captain_delay', 'close.catCaptainDelay'],
    ['captain_unavailable', 'close.catCaptainUnavailable'],
    ['safety', 'close.catSafety'],
    ['other', 'close.catOther'],
  ];
  var COMPLAINT_CATEGORIES = [
    ['theft', 'close.catTheft'], ['fraud', 'close.catFraud'],
    ['safety', 'close.catSafety'], ['damage', 'close.catDamage'],
    ['delay', 'close.catDelay'], ['no_show', 'close.catNoShow'],
    ['abuse', 'close.catAbuse'], ['payment', 'close.catPayment'],
    ['quality', 'close.catQuality'], ['other', 'close.catOther'],
  ];
  function isOwnCustomerOrder(order) {
    return Boolean(currentUser && order && order.customer &&
      String(order.customer.id) === String(currentUser.id));
  }
  function closeActionsHtml(order) {
    if (!isOwnCustomerOrder(order)) return '';
    var s = statusState;
    var html = '';
    if (order.status === 'delivered') {
      var dc = order.deliveryConfirmation || {};
      html += '<section class="state-card close-card"><h2>' + esc(t('close.codeTitle')) + '</h2>';
      if (dc.locked) {
        html += '<p class="sub">' + esc(t('close.codeLocked')) + '</p>';
      } else if (s.code) {
        html += '<p class="delivery-code" dir="ltr">' + esc(s.code) + '</p>' +
          '<p class="sub">' + esc(t('close.codeHint')) + '</p>' +
          '<p class="hint-line">' + esc(t('close.codeValid')) + '</p>';
      } else {
        html += '<p class="sub">' + esc(t('close.codeHint')) + '</p>';
      }
      if (!dc.locked && typeof dc.attemptsRemaining === 'number') {
        html += '<p class="hint-line">' + esc(dc.attemptsRemaining) + ' ' +
          esc(t('close.codeAttempts')) + '</p>';
      }
      if (s.codeError) html += '<p class="preview-note" role="alert">' + esc(t(s.codeError)) + '</p>';
      html += '<div class="close-actions">' +
        (dc.locked ? '' : '<button class="big-btn" type="button" id="closeCodeBtn"' +
          (s.codeBusy ? ' disabled' : '') + '>' +
          esc(t(s.codeBusy ? 'close.codeBusy' : s.code ? 'close.codeRenew' : 'close.codeShow')) +
          '</button>') +
        '<button class="ghost-btn" type="button" id="closeCodeSupportBtn"' +
        (s.codeBusy ? ' disabled' : '') + '>' + esc(t('close.codeSupport')) + '</button></div>' +
        '<p class="hint-line">' + esc(t('close.codeSupportHint')) + '</p></section>';
    }
    if (order.status === 'completed') {
      html += invoiceHtml(order) + ratingHtml(order) + complaintHtml(order);
    }
    if (order.status === 'completed' || order.status === 'cancelled') {
      html += '<section class="state-card close-card"><button class="big-btn" type="button" ' +
        'id="closeReorderBtn">' + esc(t('close.reorder')) + '</button>' +
        '<p class="sub">' + esc(t('close.reorderHint')) + '</p>' +
        '<p class="hint-line">' + esc(t('close.reorderNote')) + '</p></section>';
    }
    /* Customer cancel after acceptance: server phase allowlist only
       (unknown/started phases fail closed; dispute stays for those). */
    var cancellable = ['published', 'offers_available', 'negotiating',
      'awaiting_customer_approval', 'captain_selected', 'en_route_pickup',
      'arrived_pickup', 'awaiting_price_approval'].indexOf(order.status) !== -1;
    var disputable = Boolean(order.captain) &&
      ['completed', 'cancelled', 'disputed'].indexOf(order.status) === -1;
    if (cancellable || disputable) {
      html += '<div class="close-actions">' +
        (cancellable ? '<button class="ghost-btn danger-btn" type="button" id="closeCancelOpen">' +
          esc(t('work.cancel')) + '</button>' : '') +
        (disputable ? '<button class="ghost-btn" type="button" id="closeDisputeOpen">' +
          esc(t('work.dispute')) + '</button>' : '') + '</div>';
    }
    if (s.panel === 'cancel' && cancellable) html += cancelPanelHtml(order);
    if (s.panel === 'dispute' && disputable) html += disputePanelHtml(order);
    return html;
  }
  function cancelPanelHtml(order) {
    var s = statusState;
    var moneyKey = !order.captain ? 'close.cancelNoCaptain'
      : order.type === 'purchase' && order.priceApprovalStatus === 'approved'
        ? 'close.cancelBought' : 'close.cancelWithCaptain';
    return '<section class="state-card close-card"><h2>' + esc(t('close.cancelTitle')) + '</h2>' +
      '<p class="sub">' + esc(t('close.cancelHint')) + '</p>' +
      '<p class="hint-line">' + esc(t(moneyKey)) + '</p>' +
      '<details class="faq"><summary>' + esc(t('close.cancelHelpQ')) +
      '</summary><p>' + esc(t('close.cancelHelpA')) + '</p><p>' +
      esc(t('close.cancelHelpB')) + '</p></details>' +
      '<div class="fare-chips" role="group">' + CANCEL_CATEGORIES.map(function (c) {
        return '<button type="button" class="chip' + (s.panelCategory === c[0] ? ' active' : '') +
          '" data-cancel-cat="' + c[0] + '" aria-pressed="' + (s.panelCategory === c[0]) + '">' +
          esc(t(c[1])) + '</button>';
      }).join('') + '</div>' +
      '<label class="field"><span>' + esc(t('close.reasonLabel')) + '</span>' +
      '<input id="closePanelReason" maxlength="500" value="' + esc(s.panelReason) +
      '" placeholder="' + esc(t('close.reasonHint')) + '"></label>' +
      (s.panelError ? '<p class="preview-note" role="alert">' + esc(t(s.panelError)) + '</p>' : '') +
      '<div class="close-actions"><button class="ghost-btn" type="button" id="closePanelBack"' +
      (s.panelBusy ? ' disabled' : '') + '>' + esc(t('close.back')) + '</button>' +
      '<button class="big-btn danger-fill" type="button" id="closeCancelConfirm"' +
      (s.panelBusy ? ' disabled' : '') + '>' +
      esc(t(s.panelBusy ? 'close.cancelBusy' : 'close.cancelConfirm')) + '</button></div></section>';
  }
  function disputePanelHtml(order) {
    var s = statusState;
    return '<section class="state-card close-card"><h2>' + esc(t('close.disputeTitle')) + '</h2>' +
      '<p class="sub">' + esc(t('close.disputeHint')) + '</p>' +
      '<p class="hint-line">' + esc(t('close.disputeNoPromise')) + '</p>' +
      '<label class="field"><span>' + esc(t('close.disputeReason')) + '</span>' +
      '<input id="closePanelReason" maxlength="500" value="' + esc(s.panelReason) +
      '" placeholder="' + esc(t('close.disputeReasonHint')) + '"></label>' +
      (s.panelError ? '<p class="preview-note" role="alert">' + esc(t(s.panelError)) + '</p>' : '') +
      '<div class="close-actions"><button class="ghost-btn" type="button" id="closePanelBack"' +
      (s.panelBusy ? ' disabled' : '') + '>' + esc(t('close.back')) + '</button>' +
      '<button class="big-btn danger-fill" type="button" id="closeDisputeConfirm"' +
      (s.panelBusy ? ' disabled' : '') + '>' +
      esc(t(s.panelBusy ? 'close.disputeBusy' : 'close.disputeConfirm')) + '</button></div></section>';
  }
  /* Invoice of a finished order, owner only: server numbers as-is.
     Fare, purchase price and the customer app fee stay separate
     lines; the captain's own fee never enters the customer total
     and is not shown here. A missing line says so honestly. */
  function invoiceHtml(order) {
    var s = statusState;
    function amount(v) {
      return (v === null || v === undefined || v === '' || !isFinite(Number(v)))
        ? null : Number(v);
    }
    function line(labelKey, value, strong) {
      return '<div class="invoice-line' + (strong ? ' invoice-total' : '') +
        '"><span>' + esc(t(labelKey)) + '</span><b>' +
        (value === null ? '—' : esc(value) + ' ' + esc(t('order.currency'))) +
        '</b></div>';
    }
    var fare = amount(order.finalFare !== null && order.finalFare !== undefined
      ? order.finalFare : order.proposedFare);
    var purchase = order.type === 'purchase'
      ? amount(order.finalPurchaseAmount !== null &&
          order.finalPurchaseAmount !== undefined
          ? order.finalPurchaseAmount : order.actualPurchaseAmount) : null;
    var credit = amount(order.fareCreditApplied);
    var total = amount(order.customerDueTotal);
    var html = '<section class="state-card close-card invoice-card"><h2>' +
      esc(t('invoice.title')) + '</h2>';
    if (order.completedAt) {
      html += '<p class="sub">' + esc(t('invoice.doneAt')) + ' ' +
        esc(formatWhen(order.completedAt)) + '</p>';
    }
    html += line('order.fare', fare, false);
    if (order.type === 'purchase') {
      html += line('invoice.purchase', purchase, false);
      if (purchase === null) {
        html += '<p class="hint-line">' + esc(t('invoice.purchaseMissing')) + '</p>';
      }
    }
    if (order.customerFeeFreeApplied) {
      html += '<div class="invoice-line"><span>' + esc(t('offers.freeFirst')) +
        '</span><b>0 ' + esc(t('order.currency')) + '</b></div>';
    } else if (amount(order.customerFee) !== null) {
      html += line('offers.appFee', amount(order.customerFee), false);
    }
    if (credit !== null && credit > 0) {
      html += '<div class="invoice-line"><span>' + esc(t('invoice.credit')) +
        '</span><b>-' + esc(credit) + ' ' + esc(t('order.currency')) + '</b></div>';
    }
    html += line('invoice.total', total, true);
    if (total === null) {
      html += '<p class="hint-line">' + esc(t('invoice.totalMissing')) + '</p>';
    }
    html += '<p class="hint-line">' + esc(t('invoice.feeNote')) + '</p>';
    if (order.type === 'purchase') {
      var img = safeInvoiceImage(order.invoiceData);
      if (img) {
        html += '<figure class="invoice-figure"><img src="' + esc(img) +
          '" alt="' + esc(t('invoice.photoAlt')) +
          '" loading="lazy" decoding="async"><figcaption>' +
          esc(t('invoice.photoCaption')) + '</figcaption></figure>';
      } else if (order.hasInvoice) {
        if (s.invoiceError) {
          html += '<p class="preview-note" role="alert">' +
            esc(t(s.invoiceError)) + '</p>';
        }
        html += '<button class="ghost-btn invoice-load" type="button" ' +
          'id="invoiceLoadBtn"' + (s.invoiceBusy ? ' disabled' : '') + '>' +
          esc(t(s.invoiceBusy ? 'invoice.photoBusy' : 'invoice.photoLoad')) +
          '</button>';
      } else {
        html += '<p class="hint-line">' + esc(t('invoice.photoMissing')) + '</p>';
      }
    }
    return html + '</section>';
  }
  function safeInvoiceImage(value) {
    var v = String(value || '');
    return /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v) ? v : '';
  }
  function ratingHtml(order) {
    var s = statusState;
    var html = '<section class="state-card close-card"><h2>' + esc(t('close.ratingTitle')) + '</h2>';
    if (s.ratingDone) {
      return html + '<p class="sub">' + esc(t(s.ratingDone)) + '</p></section>';
    }
    if (order.myRatingSubmitted) {
      return html + '<p class="sub">' + esc(t('close.ratingAlready')) + '</p></section>';
    }
    var ends = order.ratingWindowEndsAt ? Date.parse(order.ratingWindowEndsAt) : NaN;
    if (!isFinite(ends)) {
      return html + '<p class="sub">' + esc(t('close.ratingWindowUnknown')) + '</p></section>';
    }
    if (ends <= Date.now()) {
      return html + '<p class="sub">' + esc(t('close.ratingWindowClosed')) + '</p></section>';
    }
    if (s.ratingConfirm && s.ratingStars) {
      return html + '<p class="sub">' + esc(t('close.star' + s.ratingStars)) + '</p>' +
        '<p class="hint-line">' + esc(t('close.ratingConfirm')) + '</p>' +
        (s.ratingError ? '<p class="preview-note" role="alert">' + esc(t(s.ratingError)) + '</p>' : '') +
        '<div class="close-actions"><button class="ghost-btn" type="button" id="closeRatingBack"' +
        (s.ratingBusy ? ' disabled' : '') + '>' + esc(t('close.ratingBack')) + '</button>' +
        '<button class="big-btn" type="button" id="closeRatingConfirm"' +
        (s.ratingBusy ? ' disabled' : '') + '>' +
        esc(t(s.ratingBusy ? 'close.ratingBusy' : 'close.ratingConfirmSend')) +
        '</button></div></section>';
    }
    html += '<details class="faq"><summary>' + esc(t('close.ratingHelpQ')) +
      '</summary><p>' + esc(t('close.ratingHelpA')) + '</p><p>' +
      esc(t('close.ratingHelpB')) + '</p></details>' +
      '<p class="sub">' + esc(t('close.ratingHint')) + '</p>' +
      '<p class="hint-line">' + esc(t('close.ratingBlind')) + '</p>' +
      '<p class="choice-label">' + esc(t('close.ratingStars')) + '</p>' +
      '<div class="fare-chips" role="group">' + [5, 4, 3, 2, 1].map(function (n) {
        return '<button type="button" class="chip' + (s.ratingStars === n ? ' active' : '') +
          '" data-rating-stars="' + n + '" aria-pressed="' + (s.ratingStars === n) + '">' +
          esc(t('close.star' + n)) + '</button>';
      }).join('') + '</div>' +
      '<label class="field"><span>' + esc(t('close.ratingComment')) + '</span>' +
      '<input id="closeRatingComment" maxlength="500" value="' + esc(s.ratingComment) + '"></label>' +
      (s.ratingError ? '<p class="preview-note" role="alert">' + esc(t(s.ratingError)) + '</p>' : '') +
      '<button class="big-btn" type="button" id="closeRatingSend"' +
      (s.ratingBusy ? ' disabled' : '') + '>' +
      esc(t(s.ratingBusy ? 'close.ratingBusy' : 'close.ratingSend')) + '</button></section>';
    return html;
  }
  function complaintHtml(order) {
    var s = statusState;
    var html = '<section class="state-card close-card"><h2>' + esc(t('close.complaintTitle')) + '</h2>';
    if (s.complaintDone) {
      return html + '<p class="sub">' + esc(t('close.complaintDone')) + '</p></section>';
    }
    html += '<label class="field"><span>' + esc(t('close.complaintCategory')) + '</span>' +
      '<select id="closeComplaintCategory">' + COMPLAINT_CATEGORIES.map(function (c) {
        return '<option value="' + c[0] + '"' +
          (s.complaintCategory === c[0] ? ' selected' : '') + '>' + esc(t(c[1])) + '</option>';
      }).join('') + '</select></label>' +
      '<label class="field"><span>' + esc(t('close.complaintDetails')) + '</span>' +
      '<textarea id="closeComplaintText" maxlength="2000" rows="3">' +
      esc(s.complaintText) + '</textarea></label>' +
      '<p class="hint-line">' + esc(t('close.complaintHint')) + '</p>' +
      (s.complaintError ? '<p class="preview-note" role="alert">' + esc(t(s.complaintError)) + '</p>' : '') +
      '<button class="ghost-btn danger-btn" type="button" id="closeComplaintSend"' +
      (s.complaintBusy ? ' disabled' : '') + '>' +
      esc(t(s.complaintBusy ? 'close.complaintBusy' : 'close.complaintSend')) + '</button></section>';
    return html;
  }
  function reorderFrom(order) {
    /* مسودة جديدة: الأماكن والمطلوب بس؛ الأجرة وسعر الحاجة والراكب
       والمستلم لا يتنقلوا، والعميل يراجع ويكتب أجرة النهارده بنفسه. */
    draft = blankOrder(order.type);
    draft.placeName = order.placeName || '';
    draft.pickupAddress = order.pickupAddress || '';
    draft.dropoffAddress = order.dropoffAddress || '';
    ['pickup', 'dropoff'].forEach(function (target) {
      draft[target + 'Lat'] = '';
      draft[target + 'Lng'] = '';
      draft[target + 'Accuracy'] = '';
      draft[target + 'PinConfirmed'] = false;
      geoState[target].msgKey = '';
      geoState[target].kind = '';
      geoState[target].text = '';
    });
    draft.details = order.details || '';
    draft.notes = order.notes || '';
    draft.vehicleType = order.vehicleType || 'taxi';
    draft.preferredCaptainGender = order.preferredCaptainGender || 'any';
    draft.passengerCount = String(order.passengerCount || 1);
    draft.proposedFare = '';
    draft.purchaseEstimate = '';
    draft.step = 1;
    sent = false;
    sendError = '';
    draftRestored = false;
    saveDraft();
    renderOrder();
    window.scrollTo(0, 0);
  }
  function bindCloseActions(host, order) {
    var s = statusState;
    function on(id, fn) {
      var el = host.querySelector('#' + id);
      if (el) el.addEventListener('click', fn);
    }
    on('closeCancelOpen', function () {
      s.panel = s.panel === 'cancel' ? '' : 'cancel';
      s.panelError = '';
      renderStatus();
    });
    on('closeDisputeOpen', function () {
      s.panel = s.panel === 'dispute' ? '' : 'dispute';
      s.panelError = '';
      renderStatus();
    });
    on('closePanelBack', function () { s.panel = ''; s.panelError = ''; renderStatus(); });
    host.querySelectorAll('[data-cancel-cat]').forEach(function (el) {
      el.addEventListener('click', function () {
        var input = host.querySelector('#closePanelReason');
        if (input) s.panelReason = input.value;
        s.panelCategory = el.getAttribute('data-cancel-cat');
        renderStatus();
      });
    });
    function panelReason() {
      var input = host.querySelector('#closePanelReason');
      return input ? input.value.trim() : s.panelReason.trim();
    }
    on('closeCancelConfirm', function () {
      if (s.panelBusy) return;
      var reason = panelReason();
      if (reason.length < 3) { s.panelError = 'close.needReason'; renderStatus(); return; }
      s.panelBusy = true;
      s.panelError = '';
      renderStatus();
      api('/api/orders/' + encodeURIComponent(order.id) + '/cancel', {
        method: 'POST', body: { reason: reason, category: s.panelCategory },
      }).then(function (data) {
        s.panelBusy = false;
        s.panel = '';
        s.panelReason = '';
        if (data && data.order) s.order = data.order;
        showToast(t('close.cancelDone'));
        renderStatus();
        loadOrders(false);
      }).catch(function () {
        s.panelBusy = false;
        s.panelError = 'close.cancelFailed';
        renderStatus();
        loadStatus(false);
      });
    });
    on('closeDisputeConfirm', function () {
      if (s.panelBusy) return;
      var reason = panelReason();
      if (reason.length < 3) { s.panelError = 'close.needReason'; renderStatus(); return; }
      s.panelBusy = true;
      s.panelError = '';
      renderStatus();
      api('/api/orders/' + encodeURIComponent(order.id) + '/dispute', {
        method: 'POST', body: { reason: reason },
      }).then(function (data) {
        s.panelBusy = false;
        s.panel = '';
        s.panelReason = '';
        if (data && data.order) s.order = data.order;
        showToast(t('close.disputeDone'));
        renderStatus();
        loadOrders(false);
      }).catch(function () {
        s.panelBusy = false;
        s.panelError = 'close.disputeFailed';
        renderStatus();
        loadStatus(false);
      });
    });
    on('closeCodeBtn', function () {
      if (s.codeBusy) return;
      s.codeBusy = true;
      s.codeError = '';
      renderStatus();
      api('/api/orders/' + encodeURIComponent(order.id) + '/confirm-receipt', {
        method: 'POST', body: { action: s.code ? 'renew' : 'display' },
      }).then(function (data) {
        s.codeBusy = false;
        if (data && data.deliveryCode) s.code = data.deliveryCode;
        if (data && data.order) s.order = data.order;
        renderStatus();
      }).catch(function () {
        s.codeBusy = false;
        s.codeError = 'close.codeFailed';
        renderStatus();
        loadStatus(false);
      });
    });
    on('closeCodeSupportBtn', function () {
      if (s.codeBusy) return;
      s.codeBusy = true;
      s.codeError = '';
      renderStatus();
      api('/api/orders/' + encodeURIComponent(order.id) + '/confirm-receipt', {
        method: 'POST', body: { action: 'support' },
      }).then(function (data) {
        s.codeBusy = false;
        s.code = '';
        if (data && data.order) s.order = data.order;
        showToast(t('close.codeSupportDone'));
        renderStatus();
        loadOrders(false);
      }).catch(function () {
        s.codeBusy = false;
        s.codeError = 'close.codeFailed';
        renderStatus();
        loadStatus(false);
      });
    });
    host.querySelectorAll('[data-rating-stars]').forEach(function (el) {
      el.addEventListener('click', function () {
        var input = host.querySelector('#closeRatingComment');
        if (input) s.ratingComment = input.value;
        s.ratingStars = Number(el.getAttribute('data-rating-stars'));
        s.ratingConfirm = false;
        s.ratingError = '';
        renderStatus();
      });
    });
    on('closeRatingBack', function () {
      if (s.ratingBusy) return;
      s.ratingConfirm = false;
      s.ratingError = '';
      renderStatus();
    });
    on('closeRatingSend', function () {
      if (s.ratingBusy) return;
      if (!s.ratingStars) { s.ratingError = 'close.ratingNeedStars'; renderStatus(); return; }
      var input = host.querySelector('#closeRatingComment');
      s.ratingComment = input ? input.value : s.ratingComment;
      s.ratingConfirm = true;
      s.ratingError = '';
      renderStatus();
    });
    on('closeRatingConfirm', function () {
      if (s.ratingBusy || !s.ratingConfirm || !s.ratingStars) return;
      s.ratingBusy = true;
      s.ratingError = '';
      renderStatus();
      api('/api/orders/' + encodeURIComponent(order.id) + '/rating', {
        method: 'POST',
        body: { stars: s.ratingStars, tags: [], comment: s.ratingComment.trim() },
      }).then(function (data) {
        s.ratingBusy = false;
        s.ratingConfirm = false;
        s.ratingDone = data && data.commentFiltered
          ? 'close.ratingFiltered' : 'close.ratingDone';
        showToast(t(s.ratingDone));
        renderStatus();
        loadStatus(false);
      }).catch(function () {
        s.ratingBusy = false;
        s.ratingConfirm = false;
        s.ratingError = 'close.ratingFailed';
        renderStatus();
      });
    });
    on('closeComplaintSend', function () {
      if (s.complaintBusy) return;
      var cat = host.querySelector('#closeComplaintCategory');
      var text = host.querySelector('#closeComplaintText');
      s.complaintCategory = cat ? cat.value : s.complaintCategory;
      s.complaintText = text ? text.value : s.complaintText;
      if (s.complaintText.trim().length < 3) {
        s.complaintError = 'close.complaintNeedText';
        renderStatus();
        return;
      }
      s.complaintBusy = true;
      s.complaintError = '';
      renderStatus();
      api('/api/orders/' + encodeURIComponent(order.id) + '/complaint', {
        method: 'POST',
        body: { category: s.complaintCategory, details: s.complaintText.trim() },
      }).then(function () {
        s.complaintBusy = false;
        s.complaintDone = true;
        s.complaintText = '';
        showToast(t('close.complaintDone'));
        renderStatus();
      }).catch(function () {
        s.complaintBusy = false;
        s.complaintError = 'close.complaintFailed';
        renderStatus();
      });
    });
    on('invoiceLoadBtn', function () {
      if (s.invoiceBusy) return;
      s.invoiceBusy = true;
      s.invoiceError = '';
      renderStatus();
      api('/api/orders/' + encodeURIComponent(order.id)).then(function (data) {
        s.invoiceBusy = false;
        if (data && data.order) s.order = data.order;
        if (!data || !data.order || !safeInvoiceImage(data.order.invoiceData)) {
          s.invoiceError = 'invoice.photoFailed';
        }
        renderStatus();
      }).catch(function () {
        s.invoiceBusy = false;
        s.invoiceError = 'invoice.photoFailed';
        renderStatus();
      });
    });
    on('closeReorderBtn', function () { reorderFrom(order); });
  }
  function stopStatusPoll() {
    if (statusTimer) { clearTimeout(statusTimer); statusTimer = null; }
  }
  function scheduleStatusPoll() {
    stopStatusPoll();
    if (!statusState.id || !statusState.order) return;
    if (['completed', 'cancelled'].indexOf(statusState.order.status) !== -1) return;
    statusTimer = setTimeout(function () {
      if (document.hidden || ordersRegion.hidden) { scheduleStatusPoll(); return; }
      loadStatus(false);
    }, 15000);
  }
  function loadStatus(manual) {
    if (!statusState.id || statusState.loading) return Promise.resolve();
    statusState.loading = true;
    if (manual) statusState.error = '';
    statusState.slow = false;
    renderStatus();
    var slowTimer = setTimeout(function () {
      if (statusState.loading && !statusState.order) {
        statusState.slow = true;
        renderStatus();
      }
    }, 8000);
    return api('/api/orders/' + encodeURIComponent(statusState.id)).then(function (data) {
      clearTimeout(slowTimer);
      statusState.loading = false;
      statusState.offline = false;
      statusState.error = '';
      statusState.order = (data && data.order) || null;
      renderStatus();
      scheduleStatusPoll();
    }).catch(function (err) {
      clearTimeout(slowTimer);
      statusState.loading = false;
      if (err && (err.status === 401 || err.status === 403)) {
        openAuth('orders');
        return;
      }
      statusState.offline = !navigator.onLine || (err && err.code === 'offline');
      statusState.error = statusState.offline && statusState.order
        ? '' : statusState.offline ? 'orders.offline' : 'status.errorTitle';
      renderStatus();
      scheduleStatusPoll();
    });
  }
  function openStatus(orderId) {
    statusState.id = orderId;
    statusState.order = null;
    statusState.error = '';
    statusState.supportDone = false;
    statusState.supportError = '';
    statusState.panel = '';
    statusState.panelReason = '';
    statusState.panelError = '';
    statusState.code = '';
    statusState.codeError = '';
    statusState.ratingStars = 0;
    statusState.ratingComment = '';
    statusState.ratingError = '';
    statusState.ratingDone = '';
    statusState.ratingConfirm = false;
    statusState.complaintText = '';
    statusState.complaintError = '';
    statusState.complaintDone = false;
    statusState.invoiceBusy = false;
    statusState.invoiceError = '';
    lastOrderId = orderId;
    try { localStorage.setItem('ingobia-v2-last-order', orderId); } catch (e) { /* ignore */ }
    showView('orders');
    renderOrders();
    loadStatus(false);
    var host = ordersRegion.querySelector('#statusDetail');
    if (host) host.scrollIntoView({ block: 'start' });
  }
  /* إشعارات داخل الحساب وحساب كامل على نفس الخادم: جرس وقائمة وآخر
     تحديث بلا وعد إشعار هاتف، وبيانات وجلسات وحذف بتحذير وخطوات
     كما ينفذها الخادم. لا يُعرض إلا ما يرجعه الخادم لصاحب الحساب. */
  var notifRegion = document.getElementById('notifRegion');
  var acctRegion = document.getElementById('acctRegion');
  var notifState = {
    loading: false, error: '', offline: false, slow: false,
    rows: null, unread: 0, busy: false,
    prefsOwnerId: '', prefsDraft: null, prefsBusy: false,
    prefsError: '', prefsSaved: false,
  };
  /* Notification preferences reuse the existing owner-only server
     route as-is (PUT /api/me/notification-preferences, essential
     order/account categories locked server-side, marketing opt-in).
     The draft is tied to the loading account and cleared on account
     change/logout; turning a switch off only stops the device push,
     the in-app notification is always kept, and no device delivery
     is promised here. */
  var NOTIF_PREF_KEYS = ['support', 'rewards', 'marketing', 'quietHours'];
  function notifPrefsDefaults() {
    return { support: true, rewards: true, marketing: false, quietHours: true };
  }
  function syncNotifPrefsDraft() {
    if (!currentUser) return null;
    var ownerId = String(currentUser.id);
    if (notifState.prefsOwnerId !== ownerId || !notifState.prefsDraft) {
      var saved = currentUser.notificationPreferences || {};
      var draft = notifPrefsDefaults();
      NOTIF_PREF_KEYS.forEach(function (key) {
        if (typeof saved[key] === 'boolean') draft[key] = saved[key];
      });
      notifState.prefsDraft = draft;
      notifState.prefsOwnerId = ownerId;
      notifState.prefsError = '';
      notifState.prefsSaved = false;
    }
    return notifState.prefsDraft;
  }
  function notifPrefsDirty() {
    var draft = syncNotifPrefsDraft();
    if (!draft || !currentUser) return false;
    var saved = currentUser.notificationPreferences || {};
    var base = notifPrefsDefaults();
    return NOTIF_PREF_KEYS.some(function (key) {
      var current = typeof saved[key] === 'boolean' ? saved[key] : base[key];
      return draft[key] !== current;
    });
  }
  function notifPrefsHtml() {
    var draft = syncNotifPrefsDraft();
    if (!draft) return '';
    var rows = [
      ['support', 'notifPrefs.support', 'notifPrefs.supportHint'],
      ['rewards', 'notifPrefs.rewards', 'notifPrefs.rewardsHint'],
      ['marketing', 'notifPrefs.marketing', 'notifPrefs.marketingHint'],
      ['quietHours', 'notifPrefs.quiet', 'notifPrefs.quietHint'],
    ];
    var html = '<section class="state-card notif-prefs"><h2>' +
      esc(t('notifPrefs.title')) + '</h2>' +
      '<p class="hint-line">' + esc(t('notifPrefs.essential')) + '</p>' +
      rows.map(function (row) {
        return '<label class="notif-pref-row"><span><strong>' +
          esc(t(row[1])) + '</strong><small>' + esc(t(row[2])) +
          '</small></span><input type="checkbox" data-notif-pref="' + row[0] + '"' +
          (draft[row[0]] ? ' checked' : '') +
          (notifState.prefsBusy ? ' disabled' : '') +
          ' aria-label="' + esc(t(row[1])) + '"></label>';
      }).join('') +
      '<details class="faq"><summary>' + esc(t('notifPrefs.helpQ')) +
      '</summary><p>' + esc(t('notifPrefs.helpA')) + '</p><p>' +
      esc(t('notifPrefs.helpB')) + '</p></details>';
    if (notifState.prefsError) {
      html += '<p class="geo-status geo-warn" role="alert">' +
        esc(t(notifState.prefsError)) + '</p>';
    } else if (notifState.prefsSaved && !notifPrefsDirty()) {
      html += '<p class="geo-status" role="status">' +
        esc(t('notifPrefs.saved')) + '</p>';
    } else if (notifPrefsDirty()) {
      html += '<p class="geo-status" role="status">' +
        esc(t('notifPrefs.unsaved')) + '</p>';
    }
    html += '<button class="ghost-btn notif-prefs-save" type="button" id="notifPrefsSave"' +
      (notifState.prefsBusy || !notifPrefsDirty() ? ' disabled' : '') + '>' +
      esc(t(notifState.prefsBusy ? 'notifPrefs.saving' : 'notifPrefs.save')) +
      '</button></section>';
    return html;
  }
  function saveNotifPrefs() {
    var draft = syncNotifPrefsDraft();
    if (!draft || notifState.prefsBusy || !notifPrefsDirty()) return;
    var ownerId = String(currentUser.id);
    var body = {};
    NOTIF_PREF_KEYS.forEach(function (key) { body[key] = draft[key] === true; });
    notifState.prefsBusy = true;
    notifState.prefsError = '';
    notifState.prefsSaved = false;
    renderNotif();
    api('/api/me/notification-preferences', { method: 'PUT', body: body })
      .then(function (data) {
        notifState.prefsBusy = false;
        if (!currentUser || String(currentUser.id) !== ownerId) return;
        var saved = (data && data.notificationPreferences) || body;
        currentUser.notificationPreferences = saved;
        notifState.prefsDraft = null;
        syncNotifPrefsDraft();
        notifState.prefsSaved = true;
        showToast(t('notifPrefs.saved'));
        renderNotif();
      })
      .catch(function (err) {
        notifState.prefsBusy = false;
        if (err && (err.status === 401 || err.status === 403)) {
          openAuth('account');
          return;
        }
        notifState.prefsError = 'notifPrefs.failed';
        renderNotif();
      });
  }
  function openNotif() {
    if (!currentUser) { openAuth('account'); return; }
    showView('notif');
    loadNotif(false);
  }
  function loadNotif(manual) {
    if (notifState.loading) return Promise.resolve();
    notifState.loading = true;
    notifState.error = '';
    notifState.slow = false;
    renderNotif();
    var slowTimer = setTimeout(function () {
      if (notifState.loading && !notifState.rows) {
        notifState.slow = true;
        renderNotif();
      }
    }, 8000);
    return api('/api/me/notifications').then(function (data) {
      clearTimeout(slowTimer);
      notifState.loading = false;
      notifState.offline = false;
      notifState.rows = (data && data.notifications) || [];
      notifState.unread = Number(data && data.unreadNotifications) || 0;
      renderNotif();
    }).catch(function (err) {
      clearTimeout(slowTimer);
      notifState.loading = false;
      if (err && (err.status === 401 || err.status === 403)) { openAuth('account'); return; }
      notifState.offline = !navigator.onLine || (err && err.code === 'offline');
      notifState.error = notifState.offline && notifState.rows
        ? '' : notifState.offline ? 'notif.offline' : 'notif.errorTitle';
      renderNotif();
      if (manual) showToast(t('notif.failed'));
    });
  }
  function renderNotif() {
    if (!notifRegion) return;
    var s = notifState;
    var state = pickState({
      error: Boolean(s.error) && !s.rows,
      loading: s.loading && !s.rows,
      empty: Boolean(s.rows && !s.rows.length),
    });
    var body = '<div class="order-head"><button class="ghost-btn small" type="button" ' +
      'id="notifBack">' + esc(t('captain.backAccount')) + '</button><div><h1>' +
      esc(t('notif.title')) + '</h1><small>' +
      esc(s.unread ? s.unread + ' ' + t('notif.unreadCount') : t('notif.allRead')) +
      '</small></div><button class="ghost-btn small" type="button" id="notifRefresh">' +
      esc(t('orders.refresh')) + '</button></div>';
    if (s.offline && s.rows) body += '<p class="preview-note">' + esc(t('notif.offline')) + '</p>';
    body += notifPrefsHtml();
    if (state === 'loading') body += loadingCard('notif.loading', s.slow);
    else if (state === 'error') body += errorCard(s.error, 'notifRetry');
    else if (state === 'empty') {
      body += '<div class="state-card"><p><strong>' + esc(t('notif.emptyTitle')) +
        '</strong></p><p class="sub">' + esc(t('notif.emptySub')) + '</p></div>';
    } else if (s.rows) {
      if (s.unread) {
        body += '<button class="ghost-btn" type="button" id="notifReadAll"' +
          (s.busy ? ' disabled' : '') + '>' + esc(t('notif.readAll')) + '</button>';
      }
      body += '<div class="orders-list">' + s.rows.map(function (n) {
        var unread = !n.is_read;
        return '<button type="button" class="order-card notif-card' + (unread ? ' unread' : '') +
          '" data-notif-id="' + esc(n.id) + '"' +
          (n.order_id ? ' data-notif-order="' + esc(n.order_id) + '"' : '') + '>' +
          '<span class="order-card-top"><strong>' + esc(n.title || '') + '</strong>' +
          (unread ? '<span class="status-chip">' + esc(t('notif.new')) + '</span>' : '') +
          '</span><span class="order-card-sub">' + esc(n.body || '') + '</span>' +
          '<span class="order-card-sub">' + esc(t('orders.lastUpdate')) + ' ' +
          esc(formatWhen(n.created_at)) + '</span></button>';
      }).join('') + '</div>';
    }
    body += '<p class="hint-line">' + esc(t('notif.note')) + '</p>';
    notifRegion.innerHTML = body;
    var back = notifRegion.querySelector('#notifBack');
    if (back) back.addEventListener('click', openAccount);
    notifRegion.querySelectorAll('[data-notif-pref]').forEach(function (el) {
      el.addEventListener('change', function () {
        var draft = syncNotifPrefsDraft();
        if (!draft) return;
        draft[el.getAttribute('data-notif-pref')] = el.checked === true;
        notifState.prefsError = '';
        notifState.prefsSaved = false;
        renderNotif();
      });
    });
    var prefsSave = notifRegion.querySelector('#notifPrefsSave');
    if (prefsSave) prefsSave.addEventListener('click', saveNotifPrefs);
    var refresh = notifRegion.querySelector('#notifRefresh');
    if (refresh) refresh.addEventListener('click', function () { loadNotif(true); });
    var retry = notifRegion.querySelector('#notifRetry');
    if (retry) retry.addEventListener('click', function () { loadNotif(true); });
    var readAll = notifRegion.querySelector('#notifReadAll');
    if (readAll) readAll.addEventListener('click', function () {
      if (s.busy) return;
      s.busy = true;
      renderNotif();
      api('/api/me/notifications/read-all', { method: 'POST', body: {} })
        .then(function () { s.busy = false; return loadNotif(false); })
        .catch(function () { s.busy = false; showToast(t('notif.failed')); renderNotif(); });
    });
    notifRegion.querySelectorAll('[data-notif-id]').forEach(function (el) {
      el.addEventListener('click', function () {
        var orderId = el.getAttribute('data-notif-order');
        api('/api/me/notifications/' + encodeURIComponent(el.getAttribute('data-notif-id')) +
          '/read', { method: 'POST', body: {} })
          .then(function (data) {
            if (data && typeof data.unreadNotifications === 'number') {
              notifState.unread = data.unreadNotifications;
            }
          }).catch(function () { /* القراءة لا تمنع فتح الطلب */ })
          .then(function () {
            if (orderId) openStatus(orderId);
            else loadNotif(false);
          });
      });
    });
  }
  var acctState = {
    loading: false, error: '', offline: false, slow: false, sessions: null,
    sessionConfirm: '',
    busy: '', formError: '', deleteError: '', deleteText: '', deletePassword: '',
    exportError: '', exportPassword: '',
    form: { name: '', phone: '', gender: '' },
  };
  function openAcct() {
    if (!currentUser) { openAuth('account'); return; }
    acctState.form = {
      name: currentUser.name || '',
      phone: currentUser.phone || '',
      gender: currentUser.gender || '',
    };
    acctState.formError = '';
    acctState.deleteError = '';
    acctState.exportError = '';
    acctState.exportPassword = '';
    acctState.sessionConfirm = '';
    showView('acct');
    renderAcct();
    loadSessions();
  }
  function loadSessions() {
    if (acctState.loading) return Promise.resolve();
    acctState.loading = true;
    acctState.error = '';
    acctState.slow = false;
    renderAcct();
    var slowTimer = setTimeout(function () {
      if (acctState.loading && !acctState.sessions) {
        acctState.slow = true;
        renderAcct();
      }
    }, 8000);
    return api('/api/me/sessions').then(function (data) {
      clearTimeout(slowTimer);
      acctState.loading = false;
      acctState.offline = false;
      acctState.sessions = (data && data.sessions) || [];
      renderAcct();
    }).catch(function (err) {
      clearTimeout(slowTimer);
      acctState.loading = false;
      if (err && (err.status === 401 || err.status === 403)) { openAuth('account'); return; }
      acctState.offline = !navigator.onLine || (err && err.code === 'offline');
      acctState.error = 'acct.sessionsError';
      renderAcct();
    });
  }
  function renderAcct() {
    if (!acctRegion || !currentUser) return;
    var s = acctState;
    var user = currentUser;
    var body = '<div class="order-head"><button class="ghost-btn small" type="button" ' +
      'id="acctBack">' + esc(t('captain.backAccount')) + '</button><div><h1>' +
      esc(t('acct.title')) + '</h1><small>' + esc(roleLabel(user)) + '</small></div></div>';
    body += '<section class="state-card close-card">' +
      '<label class="field"><span>' + esc(t('acct.name')) + '</span>' +
      '<input id="acctName" maxlength="80" value="' + esc(s.form.name) + '"></label>' +
      '<label class="field"><span>' + esc(t('acct.phone')) + '</span>' +
      '<input id="acctPhone" inputmode="tel" dir="ltr" value="' + esc(s.form.phone) +
      '" placeholder="' + esc(t('acct.phoneHint')) + '"></label>' +
      '<p class="hint-line">' + esc(t(user.phoneVerified
        ? 'acct.phoneVerified' : 'acct.phoneUnverified')) + '</p>' +
      '<p class="choice-label">' + esc(t('acct.gender')) + '</p>' +
      '<div class="fare-chips" role="group">' +
      [['male', 'acct.genderMale'], ['female', 'acct.genderFemale']].map(function (g) {
        return '<button type="button" class="chip' + (s.form.gender === g[0] ? ' active' : '') +
          '" data-acct-gender="' + g[0] + '" aria-pressed="' + (s.form.gender === g[0]) + '">' +
          esc(t(g[1])) + '</button>';
      }).join('') + '</div>' +
      '<p class="hint-line">' + esc(t('acct.genderHint')) + '</p>' +
      (user.email ? '<p class="sub">' + esc(t('acct.email')) + ': ' + esc(user.email) + '</p>' : '') +
      (s.formError ? '<p class="preview-note" role="alert">' + esc(t(s.formError)) + '</p>' : '') +
      '<button class="big-btn" type="button" id="acctSave"' +
      (s.busy === 'save' ? ' disabled' : '') + '>' +
      esc(t(s.busy === 'save' ? 'acct.saving' : 'acct.save')) + '</button></section>';
    var sessState = pickState({
      error: Boolean(s.error) && !s.sessions,
      loading: s.loading && !s.sessions,
      empty: Boolean(s.sessions && !s.sessions.length),
    });
    body += '<section class="close-card"><h2>' + esc(t('acct.sessionsTitle')) + '</h2>' +
      '<details class="faq"><summary>' + esc(t('acct.sessionsHelpQ')) +
      '</summary><p>' + esc(t('acct.sessionsHelpA')) + '</p><p>' +
      esc(t('acct.sessionsHelpB')) + '</p></details>';
    if (sessState === 'loading') body += loadingCard('acct.sessionsLoading', s.slow);
    else if (sessState === 'error') body += errorCard(s.error, 'acctSessionsRetry');
    else if (sessState === 'empty') {
      body += '<div class="state-card"><p>' + esc(t('acct.sessionsEmpty')) + '</p></div>';
    } else if (s.sessions) {
      body += '<div class="orders-list">' + s.sessions.map(function (sess) {
        return '<div class="state-card session-card"><div class="order-card-top"><strong>' +
          esc(sess.deviceLabel || '') + '</strong>' +
          (sess.current ? '<span class="status-chip">' + esc(t('acct.sessionCurrent')) +
            '</span>' : '') + '</div>' +
          '<p class="sub">' + esc(t('acct.sessionLastSeen')) + ' ' +
          esc(formatWhen(sess.lastSeenAt)) + '</p>' +
          (sess.current ? '' : s.sessionConfirm === sess.id
            ? '<p class="hint-line">' + esc(t('acct.sessionCloseConfirm')) + '</p>' +
              '<button class="ghost-btn" type="button" data-session-confirm-back' +
              (s.busy ? ' disabled' : '') + '>' + esc(t('acct.sessionConfirmBack')) +
              '</button><button class="ghost-btn danger-btn" type="button" ' +
              'data-session-close-confirm="' + esc(sess.id) + '"' +
              (s.busy ? ' disabled' : '') + '>' + esc(t('acct.sessionConfirmSend')) +
              '</button>'
            : '<button class="ghost-btn danger-btn" type="button" ' +
              'data-session-close="' + esc(sess.id) + '"' +
              (s.busy ? ' disabled' : '') + '>' + esc(t('acct.sessionClose')) + '</button>') +
          '</div>';
      }).join('') + '</div>';
      if (s.sessions.length > 1) {
        body += s.sessionConfirm === 'others'
          ? '<p class="hint-line">' + esc(t('acct.revokeOthersConfirm')) + '</p>' +
            '<button class="ghost-btn" type="button" data-session-confirm-back' +
            (s.busy ? ' disabled' : '') + '>' + esc(t('acct.sessionConfirmBack')) +
            '</button><button class="ghost-btn danger-btn" type="button" ' +
            'id="acctRevokeOthersConfirm"' + (s.busy ? ' disabled' : '') + '>' +
            esc(t('acct.sessionConfirmSend')) + '</button>'
          : '<button class="ghost-btn danger-btn" type="button" id="acctRevokeOthers"' +
            (s.busy ? ' disabled' : '') + '>' + esc(t('acct.revokeOthers')) + '</button>';
      }
      body += s.sessionConfirm === 'all'
        ? '<p class="hint-line">' + esc(t('acct.revokeAllConfirm')) + '</p>' +
          '<button class="ghost-btn" type="button" data-session-confirm-back' +
          (s.busy ? ' disabled' : '') + '>' + esc(t('acct.sessionConfirmBack')) +
          '</button><button class="ghost-btn danger-btn" type="button" ' +
          'id="acctRevokeAllConfirm"' + (s.busy ? ' disabled' : '') + '>' +
          esc(t('acct.sessionConfirmSend')) + '</button>'
        : '<button class="ghost-btn danger-btn" type="button" id="acctRevokeAll"' +
          (s.busy ? ' disabled' : '') + '>' + esc(t('acct.revokeAll')) + '</button>';
    }
    body += '</section>';
    body += '<section class="state-card close-card"><h2>' +
      esc(t('acct.exportTitle')) + '</h2>' +
      '<p class="sub">' + esc(t('acct.exportSub')) + '</p>' +
      '<details class="faq"><summary>' + esc(t('acct.exportHelpQ')) +
      '</summary><p>' + esc(t('acct.exportHelpA')) + '</p><p>' +
      esc(t('acct.exportHelpB')) + '</p></details>' +
      '<label class="field"><span>' + esc(t('acct.exportPassword')) + '</span>' +
      '<input id="acctExportPassword" type="password" autocomplete="current-password" value="' +
      esc(s.exportPassword) + '"></label>' +
      (s.exportError ? '<p class="preview-note" role="alert">' + esc(t(s.exportError)) + '</p>' : '') +
      '<button class="big-btn" type="button" id="acctExportSend"' +
      (s.busy === 'export' ? ' disabled' : '') + '>' +
      esc(t(s.busy === 'export' ? 'acct.exportBusy' : 'acct.exportSend')) +
      '</button></section>';
    body += '<section class="state-card close-card danger-zone"><h2>' +
      esc(t('acct.deleteTitle')) + '</h2>' +
      '<p class="sub">' + esc(t('acct.deleteWarn')) + '</p>' +
      '<p class="hint-line">' + esc(t('acct.deleteKeep')) + '</p>' +
      '<label class="field"><span>' + esc(t('acct.deleteType')) + '</span>' +
      '<input id="acctDeleteText" autocomplete="off" value="' + esc(s.deleteText) + '"></label>' +
      '<label class="field"><span>' + esc(t('acct.deletePassword')) + '</span>' +
      '<input id="acctDeletePassword" type="password" autocomplete="current-password" value="' +
      esc(s.deletePassword) + '"></label>' +
      (s.deleteError ? '<p class="preview-note" role="alert">' + esc(t(s.deleteError)) + '</p>' : '') +
      '<button class="big-btn danger-fill" type="button" id="acctDeleteSend"' +
      (s.busy === 'delete' ? ' disabled' : '') + '>' +
      esc(t(s.busy === 'delete' ? 'acct.deleteBusy' : 'acct.deleteSend')) + '</button></section>';
    acctRegion.innerHTML = body;
    bindAcct();
  }
  function syncAcctForm() {
    var name = acctRegion.querySelector('#acctName');
    var phone = acctRegion.querySelector('#acctPhone');
    if (name) acctState.form.name = name.value;
    if (phone) acctState.form.phone = phone.value;
  }
  function bindAcct() {
    var s = acctState;
    var back = acctRegion.querySelector('#acctBack');
    if (back) back.addEventListener('click', openAccount);
    acctRegion.querySelectorAll('[data-acct-gender]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncAcctForm();
        s.form.gender = el.getAttribute('data-acct-gender');
        renderAcct();
      });
    });
    var save = acctRegion.querySelector('#acctSave');
    if (save) save.addEventListener('click', function () {
      if (s.busy) return;
      syncAcctForm();
      if (s.form.name.trim().length < 2) { s.formError = 'acct.needName'; renderAcct(); return; }
      if (s.form.phone.trim().length < 10) { s.formError = 'acct.needPhone'; renderAcct(); return; }
      s.busy = 'save';
      s.formError = '';
      renderAcct();
      api('/api/me/profile', {
        method: 'POST',
        body: {
          name: s.form.name.trim(), phone: s.form.phone.trim(),
          gender: s.form.gender || undefined,
        },
      }).then(function (data) {
        s.busy = '';
        if (data && data.user) adoptUser(data.user);
        showToast(t('acct.saved'));
        renderAcct();
      }).catch(function () {
        s.busy = '';
        s.formError = 'acct.saveFailed';
        renderAcct();
      });
    });
    var retry = acctRegion.querySelector('#acctSessionsRetry');
    if (retry) retry.addEventListener('click', loadSessions);
    acctRegion.querySelectorAll('[data-session-confirm-back]').forEach(function (el) {
      el.addEventListener('click', function () {
        if (s.busy) return;
        s.sessionConfirm = '';
        renderAcct();
      });
    });
    acctRegion.querySelectorAll('[data-session-close]').forEach(function (el) {
      el.addEventListener('click', function () {
        if (s.busy) return;
        s.sessionConfirm = el.getAttribute('data-session-close');
        renderAcct();
      });
    });
    acctRegion.querySelectorAll('[data-session-close-confirm]').forEach(function (el) {
      el.addEventListener('click', function () {
        if (s.busy) return;
        s.busy = 'session';
        renderAcct();
        api('/api/me/sessions/' + encodeURIComponent(el.getAttribute('data-session-close-confirm')),
          { method: 'DELETE' })
          .then(function () {
            s.busy = '';
            s.sessionConfirm = '';
            showToast(t('acct.sessionClosed'));
            return loadSessions();
          })
          .catch(function () {
            s.busy = '';
            showToast(t('acct.sessionFailed'));
            renderAcct();
          });
      });
    });
    var revoke = acctRegion.querySelector('#acctRevokeOthers');
    if (revoke) revoke.addEventListener('click', function () {
      if (s.busy) return;
      s.sessionConfirm = 'others';
      renderAcct();
    });
    var revokeConfirm = acctRegion.querySelector('#acctRevokeOthersConfirm');
    if (revokeConfirm) revokeConfirm.addEventListener('click', function () {
      if (s.busy) return;
      s.busy = 'session';
      renderAcct();
      api('/api/me/sessions/revoke-others', { method: 'POST', body: {} })
        .then(function () {
          s.busy = '';
          s.sessionConfirm = '';
          showToast(t('acct.revokeOthersDone'));
          return loadSessions();
        })
        .catch(function () {
          s.busy = '';
          showToast(t('acct.sessionFailed'));
          renderAcct();
        });
    });
    var revokeAll = acctRegion.querySelector('#acctRevokeAll');
    if (revokeAll) revokeAll.addEventListener('click', function () {
      if (s.busy) return;
      s.sessionConfirm = 'all';
      renderAcct();
    });
    var revokeAllConfirm = acctRegion.querySelector('#acctRevokeAllConfirm');
    if (revokeAllConfirm) revokeAllConfirm.addEventListener('click', function () {
      if (s.busy) return;
      s.busy = 'session';
      renderAcct();
      api('/api/me/sessions/revoke-all', { method: 'POST', body: {} })
        .then(function () {
          s.busy = '';
          s.sessionConfirm = '';
          s.sessions = null;
          clearLocalSession();
          clearGooglePending();
          if (window.ingobiaGoogleSignOut) window.ingobiaGoogleSignOut().catch(function () {});
          showToast(t('acct.revokeAllDone'));
          showView('home');
        })
        .catch(function () {
          s.busy = '';
          showToast(t('acct.sessionFailed'));
          renderAcct();
        });
    });
    var exportBtn = acctRegion.querySelector('#acctExportSend');
    if (exportBtn) exportBtn.addEventListener('click', function () {
      if (s.busy) return;
      var passEl = acctRegion.querySelector('#acctExportPassword');
      s.exportPassword = passEl ? passEl.value : '';
      if (!navigator.onLine) {
        s.exportError = 'acct.exportFailed';
        renderAcct();
        return;
      }
      s.busy = 'export';
      s.exportError = '';
      renderAcct();
      var headers = { accept: 'application/json' };
      if (s.exportPassword) headers['x-current-password'] = s.exportPassword;
      var controller = typeof AbortController === 'function' ? new AbortController() : null;
      var timer = controller ? setTimeout(function () { controller.abort(); }, 30000) : null;
      fetch('/api/me/export', {
        credentials: 'include',
        headers: headers,
        signal: controller ? controller.signal : undefined,
      }).then(function (res) {
        return res.text().then(function (text) {
          return { res: res, text: text };
        });
      }).then(function (result) {
        if (timer) clearTimeout(timer);
        s.busy = '';
        var data = null;
        try { data = JSON.parse(result.text); } catch (e) { data = null; }
        if (!result.res.ok || !data) {
          var code = data && data.code;
          if (code === 'step_up_required') s.exportError = 'acct.exportStepUp';
          else if (result.res.status === 429) s.exportError = 'acct.exportRate';
          else if (result.res.status === 401 || result.res.status === 403) {
            s.exportPassword = '';
            openAuth('account');
            return;
          } else s.exportError = 'acct.exportFailed';
          renderAcct();
          return;
        }
        /* لا ينزل إلا ملف صاحب الحساب الحالي نفسه. */
        if (!data.account || String(data.account.id) !== String(currentUser.id)) {
          s.exportError = 'acct.exportFailed';
          renderAcct();
          return;
        }
        var truncated = Boolean(data.exportMeta && data.exportMeta.truncated);
        var url = URL.createObjectURL(new Blob([result.text],
          { type: 'application/json;charset=utf-8' }));
        var link = document.createElement('a');
        link.href = url;
        link.download = 'ingobia-my-data.json';
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
        s.exportPassword = '';
        showToast(t(truncated ? 'acct.exportTruncated' : 'acct.exportDone'));
        renderAcct();
      }).catch(function () {
        if (timer) clearTimeout(timer);
        s.busy = '';
        s.exportError = 'acct.exportFailed';
        renderAcct();
      });
    });
    var del = acctRegion.querySelector('#acctDeleteSend');
    if (del) del.addEventListener('click', function () {
      if (s.busy) return;
      var text = acctRegion.querySelector('#acctDeleteText');
      var pass = acctRegion.querySelector('#acctDeletePassword');
      s.deleteText = text ? text.value : '';
      s.deletePassword = pass ? pass.value : '';
      if (s.deleteText.trim() !== t('acct.deletePhrase')) {
        s.deleteError = 'acct.deleteNeedPhrase';
        renderAcct();
        return;
      }
      s.busy = 'delete';
      s.deleteError = '';
      renderAcct();
      api('/api/me/delete-account', {
        method: 'POST',
        body: {
          confirmation: s.deleteText.trim(),
          password: s.deletePassword || undefined,
        },
      }).then(function () {
        s.busy = '';
        s.deletePassword = '';
        clearLocalSession();
        clearGooglePending();
        if (window.ingobiaGoogleSignOut) window.ingobiaGoogleSignOut().catch(function () {});
        showToast(t('acct.deleteDone'));
        showView('home');
      }).catch(function () {
        s.busy = '';
        s.deleteError = 'acct.deleteBlocked';
        renderAcct();
      });
    });
  }
  /* Saved places on the same server: the customer's own addresses
     only (GET/POST/PATCH/DELETE /api/me/addresses, default first as
     the server orders them). The server owns the cap and validation;
     this screen shows its answer and never invents a limit. Rows are
     tied to the account that loaded them, so a different account on
     the same device never sees the previous one's places. */
  var placesRegion = document.getElementById('placesRegion');
  var placesState = {
    loading: false, error: '', offline: false, slow: false,
    rows: null, ownerId: '', busy: '', formError: '',
    form: null, confirmDeleteId: '',
  };
  function placesForCurrentUser() {
    return Boolean(currentUser && placesState.rows
      && placesState.ownerId === String(currentUser.id));
  }
  function placeChipsHtml(fieldName) {
    if (!placesForCurrentUser() || !placesState.rows.length) return '';
    return '<div class="place-chips"><span class="place-chips-label">' +
      esc(t('places.useInOrder')) + '</span>' +
      placesState.rows.map(function (row) {
        return '<button type="button" class="chip place-chip" data-place-fill="' +
          fieldName + ':' + esc(row.id) + '">' + esc(row.label || '') + '</button>';
      }).join('') + '</div>';
  }
  function openPlaces() {
    if (!currentUser) { openAuth('account'); return; }
    placesState.form = null;
    placesState.confirmDeleteId = '';
    placesState.formError = '';
    showView('places');
    loadPlaces(false);
  }
  function loadPlaces(manual, quiet) {
    if (!currentUser) return Promise.resolve();
    if (placesState.ownerId !== String(currentUser.id)) {
      placesState.rows = null;
      placesState.ownerId = String(currentUser.id);
    }
    if (placesState.loading) return Promise.resolve();
    placesState.loading = true;
    placesState.error = '';
    placesState.slow = false;
    renderPlaces();
    var slowTimer = setTimeout(function () {
      if (placesState.loading && !placesState.rows) {
        placesState.slow = true;
        renderPlaces();
      }
    }, 8000);
    return api('/api/me/addresses').then(function (data) {
      clearTimeout(slowTimer);
      placesState.loading = false;
      placesState.offline = false;
      placesState.rows = (data && data.addresses) || [];
      renderPlaces();
      if (!orderRegion.hidden && draft.step === 1) renderOrder();
    }).catch(function (err) {
      clearTimeout(slowTimer);
      placesState.loading = false;
      if (err && (err.status === 401 || err.status === 403)) {
        if (!quiet) openAuth('account');
        return;
      }
      placesState.offline = !navigator.onLine || (err && err.code === 'offline');
      placesState.error = placesState.offline && placesState.rows
        ? '' : placesState.offline ? 'places.offline' : 'places.errorTitle';
      renderPlaces();
      if (manual) showToast(t('places.failed'));
    });
  }
  function placeFormHtml() {
    var s = placesState;
    var f = s.form;
    var editing = Boolean(f.id);
    var alreadyDefault = editing && (s.rows || []).some(function (row) {
      return String(row.id) === String(f.id) && row.isDefault;
    });
    return '<section class="state-card close-card"><h2>' +
      esc(t(editing ? 'places.edit' : 'places.addTitle')) + '</h2>' +
      '<label class="field"><span>' + esc(t('places.label')) + '</span>' +
      '<input id="placeLabel" maxlength="60" value="' + esc(f.label) +
      '" placeholder="' + esc(t('places.labelHint')) + '"></label>' +
      '<label class="field"><span>' + esc(t('places.address')) + '</span>' +
      '<textarea id="placeAddress" rows="2" maxlength="300" placeholder="' +
      esc(t('places.addressHint')) + '">' + esc(f.address) + '</textarea></label>' +
      geoHtml('place') +
      '<label class="field"><span>' + esc(t('places.note')) + '</span>' +
      '<input id="placeNote" maxlength="200" value="' + esc(f.notes) +
      '" placeholder="' + esc(t('places.noteHint')) + '"></label>' +
      (alreadyDefault
        ? '<p class="hint-line"><span class="status-chip">' +
          esc(t('places.defaultBadge')) + '</span></p>'
        : '<label class="place-default-check"><input type="checkbox" id="placeDefault"' +
          (f.isDefault ? ' checked' : '') + '><span>' +
          esc(t('places.makeDefault')) + '</span></label>') +
      (s.formError ? '<p class="preview-note" role="alert">' +
        esc(t(s.formError)) + '</p>' : '') +
      '<button class="big-btn" type="button" id="placeSave"' +
      (s.busy === 'save' ? ' disabled' : '') + '>' +
      esc(t(s.busy === 'save' ? 'places.saving' : 'places.save')) + '</button>' +
      '<button class="ghost-btn" type="button" id="placeCancel">' +
      esc(t('places.cancel')) + '</button></section>';
  }
  function renderPlaces() {
    if (!placesRegion || !currentUser) return;
    var s = placesState;
    var state = pickState({
      error: Boolean(s.error) && !s.rows,
      loading: s.loading && !s.rows,
      empty: Boolean(s.rows && !s.rows.length),
    });
    var body = '<div class="order-head"><button class="ghost-btn small" type="button" ' +
      'id="placesBack">' + esc(t('captain.backAccount')) + '</button><div><h1>' +
      esc(t('places.title')) + '</h1><small>' + esc(t('places.sub')) +
      '</small></div><button class="ghost-btn small" type="button" id="placesRefresh">' +
      esc(t('orders.refresh')) + '</button></div>';
    if (s.offline && s.rows) {
      body += '<p class="preview-note">' + esc(t('places.offline')) + '</p>';
    }
    if (s.form) body += placeFormHtml();
    if (state === 'loading') body += loadingCard('places.loading', s.slow);
    else if (state === 'error') body += errorCard(s.error, 'placesRetry');
    else if (state === 'empty') {
      body += '<div class="state-card"><p><strong>' + esc(t('places.emptyTitle')) +
        '</strong></p><p class="sub">' + esc(t('places.emptySub')) + '</p></div>';
    } else if (s.rows) {
      body += '<div class="orders-list">' + s.rows.map(function (row) {
        var confirming = s.confirmDeleteId === String(row.id);
        return '<div class="state-card session-card place-card">' +
          '<div class="order-card-top"><strong>' + esc(row.label || '') + '</strong>' +
          (row.isDefault ? '<span class="status-chip">' +
            esc(t('places.defaultBadge')) + '</span>' : '') + '</div>' +
          '<p class="sub">' + esc(row.address || '') + '</p>' +
          (row.notes ? '<p class="sub">' + esc(row.notes) + '</p>' : '') +
          (confirming
            ? '<p><strong>' + esc(t('places.deleteTitle')) + '</strong></p>' +
              '<p class="sub">' + esc(t('places.deleteWarn')) + '</p>' +
              '<div class="place-actions">' +
              '<button class="ghost-btn danger-btn" type="button" data-place-delete-confirm="' +
              esc(row.id) + '"' + (s.busy ? ' disabled' : '') + '>' +
              esc(t('places.deleteConfirm')) + '</button>' +
              '<button class="ghost-btn" type="button" data-place-delete-cancel="1">' +
              esc(t('places.deleteCancel')) + '</button></div>'
            : '<div class="place-actions">' +
              (row.isDefault ? '' :
                '<button class="ghost-btn" type="button" data-place-default="' +
                esc(row.id) + '"' + (s.busy ? ' disabled' : '') + '>' +
                esc(t('places.makeDefault')) + '</button>') +
              '<button class="ghost-btn" type="button" data-place-edit="' +
              esc(row.id) + '"' + (s.busy ? ' disabled' : '') + '>' +
              esc(t('places.edit')) + '</button>' +
              '<button class="ghost-btn danger-btn" type="button" data-place-delete="' +
              esc(row.id) + '"' + (s.busy ? ' disabled' : '') + '>' +
              esc(t('places.delete')) + '</button></div>') +
          '</div>';
      }).join('') + '</div>';
    }
    if (!s.form && state !== 'loading' && state !== 'error') {
      body += '<button class="big-btn" type="button" id="placeAdd">' +
        esc(t('places.add')) + '</button>';
    }
    placesRegion.innerHTML = body;
    bindPlaces();
  }
  function syncPlaceForm() {
    var s = placesState;
    if (!s.form) return;
    var label = placesRegion.querySelector('#placeLabel');
    var address = placesRegion.querySelector('#placeAddress');
    var note = placesRegion.querySelector('#placeNote');
    var def = placesRegion.querySelector('#placeDefault');
    if (label) s.form.label = label.value;
    if (address) s.form.address = address.value;
    if (note) s.form.notes = note.value;
    if (def) s.form.isDefault = def.checked;
  }
  function bindPlaces() {
    var s = placesState;
    var back = placesRegion.querySelector('#placesBack');
    if (back) back.addEventListener('click', openAccount);
    var refresh = placesRegion.querySelector('#placesRefresh');
    if (refresh) refresh.addEventListener('click', function () { loadPlaces(true); });
    var retry = placesRegion.querySelector('#placesRetry');
    if (retry) retry.addEventListener('click', function () { loadPlaces(true); });
    var add = placesRegion.querySelector('#placeAdd');
    if (add) add.addEventListener('click', function () {
      s.form = { id: '', label: '', address: '', notes: '', isDefault: false,
        lat: '', lng: '', pinConfirmed: false };
      geoState.place.msgKey = ''; geoState.place.kind = ''; geoState.place.text = '';
      s.formError = '';
      s.confirmDeleteId = '';
      renderPlaces();
      var input = placesRegion.querySelector('#placeLabel');
      if (input) input.focus();
    });
    var cancel = placesRegion.querySelector('#placeCancel');
    if (cancel) cancel.addEventListener('click', function () {
      s.form = null;
      s.formError = '';
      renderPlaces();
    });
    var save = placesRegion.querySelector('#placeSave');
    if (save) save.addEventListener('click', function () {
      if (s.busy === 'save') return;
      syncPlaceForm();
      if (s.form.label.trim().length < 2) {
        s.formError = 'places.needLabel'; renderPlaces(); return;
      }
      if (s.form.address.trim().length < 3) {
        s.formError = 'places.needAddress'; renderPlaces(); return;
      }
      var editing = Boolean(s.form.id);
      var payload = {
        label: s.form.label.trim(),
        address: s.form.address.trim(),
        notes: s.form.notes.trim(),
        isDefault: Boolean(s.form.isDefault),
        lat: s.form.lat === '' || s.form.lat == null ? null : s.form.lat,
        lng: s.form.lng === '' || s.form.lng == null ? null : s.form.lng,
        pinConfirmed: Boolean(s.form.pinConfirmed),
      };
      s.busy = 'save';
      s.formError = '';
      renderPlaces();
      api(editing
        ? '/api/me/addresses/' + encodeURIComponent(s.form.id)
        : '/api/me/addresses', {
        method: editing ? 'PATCH' : 'POST',
        body: payload,
      }).then(function () {
        s.busy = '';
        s.form = null;
        showToast(t(editing ? 'places.updated' : 'places.saved'));
        return loadPlaces(false);
      }).catch(function (err) {
        s.busy = '';
        if (err && (err.status === 401 || err.status === 403)) { openAuth('account'); return; }
        s.formError = 'places.failed';
        renderPlaces();
      });
    });
    placesRegion.querySelectorAll('[data-place-edit]').forEach(function (el) {
      el.addEventListener('click', function () {
        var row = (s.rows || []).filter(function (r) {
          return String(r.id) === el.getAttribute('data-place-edit');
        })[0];
        if (!row) return;
        s.form = {
          id: row.id, label: row.label || '', address: row.address || '',
          notes: row.notes || '', isDefault: Boolean(row.isDefault),
          lat: row.lat == null ? '' : row.lat,
          lng: row.lng == null ? '' : row.lng,
          pinConfirmed: Boolean(row.pinConfirmed),
        };
        geoState.place.msgKey = ''; geoState.place.kind = '';
        geoState.place.text = row.address || '';
        s.formError = '';
        s.confirmDeleteId = '';
        renderPlaces();
        window.scrollTo(0, 0);
      });
    });
    placesRegion.querySelectorAll('[data-place-default]').forEach(function (el) {
      el.addEventListener('click', function () {
        if (s.busy) return;
        s.busy = 'default';
        renderPlaces();
        api('/api/me/addresses/' + encodeURIComponent(el.getAttribute('data-place-default')) +
          '/default', { method: 'POST', body: {} })
          .then(function () {
            s.busy = '';
            showToast(t('places.defaultDone'));
            return loadPlaces(false);
          })
          .catch(function () {
            s.busy = '';
            showToast(t('places.failed'));
            renderPlaces();
          });
      });
    });
    placesRegion.querySelectorAll('[data-place-delete]').forEach(function (el) {
      el.addEventListener('click', function () {
        s.confirmDeleteId = el.getAttribute('data-place-delete');
        renderPlaces();
      });
    });
    placesRegion.querySelectorAll('[data-place-delete-cancel]').forEach(function (el) {
      el.addEventListener('click', function () {
        s.confirmDeleteId = '';
        renderPlaces();
      });
    });
    bindGeo(placesRegion, renderPlaces, function () {
      return function () {
        var input = placesRegion.querySelector('#placeAddress');
        if (input) input.focus();
      };
    });
    var placeAddressInput = placesRegion.querySelector('#placeAddress');
    if (placeAddressInput) {
      placeAddressInput.addEventListener('input', function () {
        geoAddressEdited('place', placeAddressInput.value, placesRegion);
        syncPlaceForm();
      });
    }
    placesRegion.querySelectorAll('[data-place-delete-confirm]').forEach(function (el) {
      el.addEventListener('click', function () {
        if (s.busy) return;
        s.busy = 'delete';
        renderPlaces();
        api('/api/me/addresses/' +
          encodeURIComponent(el.getAttribute('data-place-delete-confirm')), {
          method: 'DELETE',
        }).then(function () {
          s.busy = '';
          s.confirmDeleteId = '';
          if (s.form && String(s.form.id) ===
              el.getAttribute('data-place-delete-confirm')) s.form = null;
          showToast(t('places.deleted'));
          return loadPlaces(false);
        }).catch(function () {
          s.busy = '';
          showToast(t('places.failed'));
          renderPlaces();
        });
      });
    });
  }

  /* Saved-passenger management on the same server: the customer's own
     list only (GET/POST/DELETE /api/me/passengers, customer role,
     owner=self with no admin bypass). The server owns validation, the
     cap and duplicate merging; this screen shows its answer honestly
     and never invents a limit. Rows and the add form stay tied to the
     account that loaded them, and a successful change refreshes the
     order-step chips cache for the same account. */
  var passengersRegion = document.getElementById('passengersRegion');
  var passengersManageState = {
    loading: false, error: '', offline: false, slow: false,
    rows: null, ownerId: '', busy: '', formError: '',
    form: null, confirmDeleteId: '',
  };
  var PASSENGER_RELS = ['self', 'son', 'daughter', 'husband', 'wife', 'relative', 'other'];
  function sanitizePassengers(data) {
    var rows = data && Array.isArray(data.passengers) ? data.passengers : [];
    return rows.filter(function (passenger) {
      return passenger && passenger.id != null
        && typeof passenger.name === 'string' && passenger.name.trim()
        && (passenger.gender === 'male' || passenger.gender === 'female');
    }).map(function (passenger) {
      return { id: String(passenger.id), name: passenger.name.trim().slice(0, 80),
        relationship: PASSENGER_RELS.indexOf(passenger.relationship) !== -1
          ? passenger.relationship : 'other',
        gender: passenger.gender,
        phone: typeof passenger.phone === 'string' ? passenger.phone.slice(0, 20) : '' };
    });
  }
  function openPassengers() {
    if (!currentUser) { openAuth('account'); return; }
    if (currentUser.role !== 'customer') { openAccount(); return; }
    passengersManageState.form = null;
    passengersManageState.confirmDeleteId = '';
    passengersManageState.formError = '';
    showView('passengers');
    loadPassengers(false);
  }
  function loadPassengers(manual) {
    if (!currentUser || currentUser.role !== 'customer') return Promise.resolve();
    var s = passengersManageState;
    if (s.ownerId !== String(currentUser.id)) {
      s.rows = null;
      s.ownerId = String(currentUser.id);
      s.form = null;
      s.confirmDeleteId = '';
    }
    if (s.loading) return Promise.resolve();
    s.loading = true;
    s.error = '';
    s.slow = false;
    renderPassengers();
    var ownerId = s.ownerId;
    var slowTimer = setTimeout(function () {
      if (s.loading && !s.rows && s.ownerId === ownerId) {
        s.slow = true;
        renderPassengers();
      }
    }, 8000);
    return api('/api/me/passengers').then(function (data) {
      clearTimeout(slowTimer);
      if (s.ownerId !== ownerId) return;
      s.loading = false;
      s.offline = false;
      s.rows = sanitizePassengers(data);
      savedPassengersState.rows = s.rows;
      savedPassengersState.ownerId = ownerId;
      savedPassengersState.failed = false;
      renderPassengers();
    }).catch(function (err) {
      clearTimeout(slowTimer);
      if (s.ownerId !== ownerId) return;
      s.loading = false;
      if (err && (err.status === 401 || err.status === 403)) {
        openAuth('account');
        return;
      }
      s.offline = !navigator.onLine || (err && err.code === 'offline');
      s.error = s.offline && s.rows ? ''
        : s.offline ? 'passengers.offline' : 'passengers.errorTitle';
      renderPassengers();
      if (manual) showToast(t('passengers.failed'));
    });
  }
  function passengerFormHtml() {
    var s = passengersManageState;
    var f = s.form;
    return '<section class="state-card close-card"><h2>' +
      esc(t('passengers.addTitle')) + '</h2>' +
      '<label class="field"><span>' + esc(t('passengers.name')) + '</span>' +
      '<input id="passengerName" maxlength="80" value="' + esc(f.name) +
      '" placeholder="' + esc(t('passengers.nameHint')) + '"></label>' +
      '<p class="choice-label">' + esc(t('passengers.relationship')) + '</p>' +
      '<div class="fare-chips" role="group">' +
      PASSENGER_RELS.map(function (rel) {
        return '<button type="button" class="chip' +
          (f.relationship === rel ? ' active' : '') +
          '" data-passenger-rel="' + rel + '" aria-pressed="' +
          (f.relationship === rel) + '">' +
          esc(t(passengerRelKey(rel))) + '</button>';
      }).join('') + '</div>' +
      '<p class="choice-label">' + esc(t('passengers.gender')) + '</p>' +
      '<div class="fare-chips" role="group">' +
      [['male', 'order.riderMale'], ['female', 'order.riderFemale']].map(function (g) {
        return '<button type="button" class="chip' + (f.gender === g[0] ? ' active' : '') +
          '" data-passenger-gender="' + g[0] + '" aria-pressed="' +
          (f.gender === g[0]) + '">' + esc(t(g[1])) + '</button>';
      }).join('') + '</div>' +
      '<p class="hint-line">' + esc(t('passengers.genderHint')) + '</p>' +
      '<label class="field"><span>' + esc(t('passengers.phone')) + '</span>' +
      '<input id="passengerPhone" inputmode="tel" dir="ltr" value="' + esc(f.phone) +
      '" placeholder="' + esc(t('passengers.phoneHint')) + '"></label>' +
      (s.formError ? '<p class="preview-note" role="alert">' +
        esc(t(s.formError)) + '</p>' : '') +
      '<button class="big-btn" type="button" id="passengerSave"' +
      (s.busy === 'save' ? ' disabled' : '') + '>' +
      esc(t(s.busy === 'save' ? 'passengers.saving' : 'passengers.save')) + '</button>' +
      '<button class="ghost-btn" type="button" id="passengerCancel">' +
      esc(t('passengers.cancel')) + '</button></section>';
  }
  function renderPassengers() {
    if (!passengersRegion || !currentUser) return;
    var s = passengersManageState;
    var state = pickState({
      error: Boolean(s.error) && !s.rows,
      loading: s.loading && !s.rows,
      empty: Boolean(s.rows && !s.rows.length),
    });
    var body = '<div class="order-head"><button class="ghost-btn small" type="button" ' +
      'id="passengersBack">' + esc(t('captain.backAccount')) + '</button><div><h1>' +
      esc(t('passengers.title')) + '</h1><small>' + esc(t('passengers.sub')) +
      '</small></div><button class="ghost-btn small" type="button" id="passengersRefresh">' +
      esc(t('orders.refresh')) + '</button></div>' +
      '<details class="faq"><summary>' + esc(t('passengers.helpQ')) +
      '</summary><p>' + esc(t('passengers.helpA')) + '</p><p>' +
      esc(t('passengers.helpB')) + '</p></details>';
    if (s.offline && s.rows) {
      body += '<p class="preview-note">' + esc(t('passengers.offline')) + '</p>';
    }
    if (s.form) body += passengerFormHtml();
    if (state === 'loading') body += loadingCard('passengers.loading', s.slow);
    else if (state === 'error') body += errorCard(s.error, 'passengersRetry');
    else if (state === 'empty') {
      body += '<div class="state-card"><p><strong>' + esc(t('passengers.emptyTitle')) +
        '</strong></p><p class="sub">' + esc(t('passengers.emptySub')) + '</p></div>';
    } else if (s.rows) {
      body += '<div class="orders-list">' + s.rows.map(function (row) {
        var confirming = s.confirmDeleteId === row.id;
        return '<div class="state-card session-card passenger-card">' +
          '<div class="order-card-top"><strong>' + esc(row.name) + '</strong>' +
          '<span class="status-chip">' + esc(t(passengerRelKey(row.relationship))) +
          '</span></div>' +
          '<p class="sub">' +
          esc(t(row.gender === 'female' ? 'order.riderFemale' : 'order.riderMale')) +
          (row.phone ? ' · <span dir="ltr">' + esc(row.phone) + '</span>' : '') + '</p>' +
          (confirming
            ? '<p><strong>' + esc(t('passengers.deleteTitle')) + '</strong></p>' +
              '<p class="sub">' + esc(t('passengers.deleteWarn')) + '</p>' +
              '<div class="place-actions">' +
              '<button class="ghost-btn danger-btn" type="button" data-passenger-delete-confirm="' +
              esc(row.id) + '"' + (s.busy ? ' disabled' : '') + '>' +
              esc(t('passengers.deleteConfirm')) + '</button>' +
              '<button class="ghost-btn" type="button" data-passenger-delete-cancel="1">' +
              esc(t('passengers.deleteCancel')) + '</button></div>'
            : '<div class="place-actions">' +
              '<button class="ghost-btn danger-btn" type="button" data-passenger-delete="' +
              esc(row.id) + '"' + (s.busy ? ' disabled' : '') + '>' +
              esc(t('passengers.delete')) + '</button></div>') +
          '</div>';
      }).join('') + '</div>';
    }
    if (!s.form && state !== 'loading' && state !== 'error') {
      body += '<button class="big-btn" type="button" id="passengerAdd">' +
        esc(t('passengers.add')) + '</button>';
    }
    passengersRegion.innerHTML = body;
    bindPassengers();
  }
  function syncPassengerForm() {
    var s = passengersManageState;
    if (!s.form) return;
    var name = passengersRegion.querySelector('#passengerName');
    var phone = passengersRegion.querySelector('#passengerPhone');
    if (name) s.form.name = name.value;
    if (phone) s.form.phone = phone.value;
  }
  function bindPassengers() {
    var s = passengersManageState;
    var back = passengersRegion.querySelector('#passengersBack');
    if (back) back.addEventListener('click', openAccount);
    var refresh = passengersRegion.querySelector('#passengersRefresh');
    if (refresh) refresh.addEventListener('click', function () { loadPassengers(true); });
    var retry = passengersRegion.querySelector('#passengersRetry');
    if (retry) retry.addEventListener('click', function () { loadPassengers(true); });
    var add = passengersRegion.querySelector('#passengerAdd');
    if (add) add.addEventListener('click', function () {
      s.form = { name: '', relationship: 'other', gender: '', phone: '' };
      s.formError = '';
      s.confirmDeleteId = '';
      renderPassengers();
      var input = passengersRegion.querySelector('#passengerName');
      if (input) input.focus();
    });
    var cancel = passengersRegion.querySelector('#passengerCancel');
    if (cancel) cancel.addEventListener('click', function () {
      s.form = null;
      s.formError = '';
      renderPassengers();
    });
    passengersRegion.querySelectorAll('[data-passenger-rel]').forEach(function (el) {
      el.addEventListener('click', function () {
        if (!s.form) return;
        syncPassengerForm();
        s.form.relationship = el.getAttribute('data-passenger-rel');
        if (s.form.relationship === 'son' || s.form.relationship === 'husband') {
          s.form.gender = 'male';
        } else if (s.form.relationship === 'daughter' || s.form.relationship === 'wife') {
          s.form.gender = 'female';
        }
        renderPassengers();
      });
    });
    passengersRegion.querySelectorAll('[data-passenger-gender]').forEach(function (el) {
      el.addEventListener('click', function () {
        if (!s.form) return;
        syncPassengerForm();
        s.form.gender = el.getAttribute('data-passenger-gender');
        renderPassengers();
      });
    });
    var save = passengersRegion.querySelector('#passengerSave');
    if (save) save.addEventListener('click', function () {
      if (s.busy === 'save' || !s.form) return;
      syncPassengerForm();
      if (s.form.name.trim().length < 2) {
        s.formError = 'passengers.needName'; renderPassengers(); return;
      }
      if (s.form.gender !== 'male' && s.form.gender !== 'female') {
        s.formError = 'passengers.needGender'; renderPassengers(); return;
      }
      var phone = s.form.phone.replace(/[\s()-]/g, '');
      if (phone && !/^\+?\d{10,15}$/.test(phone)) {
        s.formError = 'passengers.needPhone'; renderPassengers(); return;
      }
      s.busy = 'save';
      s.formError = '';
      renderPassengers();
      api('/api/me/passengers', {
        method: 'POST',
        body: {
          name: s.form.name.trim(),
          relationship: s.form.relationship,
          gender: s.form.gender,
          phone: phone || undefined,
        },
      }).then(function (data) {
        s.busy = '';
        s.form = null;
        showToast(t(data && data.duplicatePrevented
          ? 'passengers.merged' : 'passengers.saved'));
        return loadPassengers(false);
      }).catch(function (err) {
        s.busy = '';
        if (err && (err.status === 401 || err.status === 403)) { openAuth('account'); return; }
        if (err && err.code === 'saved_passenger_limit') s.formError = 'passengers.limit';
        else if (err && err.status === 422) s.formError = 'passengers.check';
        else s.formError = 'passengers.failed';
        renderPassengers();
      });
    });
    passengersRegion.querySelectorAll('[data-passenger-delete]').forEach(function (el) {
      el.addEventListener('click', function () {
        s.confirmDeleteId = el.getAttribute('data-passenger-delete');
        renderPassengers();
      });
    });
    passengersRegion.querySelectorAll('[data-passenger-delete-cancel]').forEach(function (el) {
      el.addEventListener('click', function () {
        s.confirmDeleteId = '';
        renderPassengers();
      });
    });
    passengersRegion.querySelectorAll('[data-passenger-delete-confirm]').forEach(function (el) {
      el.addEventListener('click', function () {
        if (s.busy) return;
        s.busy = 'delete';
        renderPassengers();
        api('/api/me/passengers/' +
          encodeURIComponent(el.getAttribute('data-passenger-delete-confirm')), {
          method: 'DELETE',
        }).then(function () {
          s.busy = '';
          s.confirmDeleteId = '';
          showToast(t('passengers.deleted'));
          return loadPassengers(false);
        }).catch(function (err) {
          s.busy = '';
          s.confirmDeleteId = '';
          if (err && (err.status === 401 || err.status === 403)) { openAuth('account'); return; }
          showToast(t(err && err.status === 404
            ? 'passengers.gone' : 'passengers.failed'));
          if (err && err.status === 404) { loadPassengers(false); return; }
          renderPassengers();
        });
      });
    });
  }

  /* Account consents on the same server: the legal documents the
     signed-in customer/captain must accept (privacy + customer terms
     or captain guide). State comes from /api/me; accepting posts the
     current versions to the existing route, and withdrawing posts to
     the withdraw route with an OPTIONAL reason (product decision:
     nobody is forced to explain). Withdrawing stops service use
     until re-acceptance and deletes no data; the copy says exactly
     that and promises no deletion. State stays tied to its account. */
  var consentsRegion = document.getElementById('consentsRegion');
  var consentsState = {
    loading: false, error: '', offline: false, slow: false,
    consent: null, ownerId: '', busy: '', confirmWithdraw: '', reason: '',
  };
  var CONSENT_DOCS = {
    privacy: { name: 'consents.docPrivacy', href: '/privacy' },
    customerTerms: { name: 'consents.docCustomerTerms', href: '/customer-terms' },
    captainGuide: { name: 'consents.docCaptainGuide', href: '/captain-guide' },
  };
  function sanitizeConsent(data) {
    var consent = data && typeof data === 'object' ? data : {};
    var required = (Array.isArray(consent.required) ? consent.required : [])
      .filter(function (doc) { return CONSENT_DOCS[doc]; });
    var accepted = {};
    required.forEach(function (doc) {
      var row = consent.accepted && consent.accepted[doc];
      if (row && typeof row.version === 'string') {
        accepted[doc] = { version: row.version,
          acceptedAt: typeof row.acceptedAt === 'string' ? row.acceptedAt : '' };
      }
    });
    var versions = {};
    required.forEach(function (doc) {
      var current = consent.currentVersions && consent.currentVersions[doc];
      if (current && typeof current.version === 'string') {
        versions[doc] = current.version;
      }
    });
    var missing = required.filter(function (doc) {
      return !accepted[doc] || accepted[doc].version !== versions[doc];
    });
    return { required: required, accepted: accepted, versions: versions,
      missing: missing };
  }
  function openConsents() {
    if (!currentUser) { openAuth('account'); return; }
    if (['customer', 'captain'].indexOf(currentUser.role) === -1) {
      openAccount(); return;
    }
    consentsState.confirmWithdraw = '';
    consentsState.reason = '';
    showView('consents');
    loadConsents(false);
  }
  function loadConsents(manual) {
    if (!currentUser ||
        ['customer', 'captain'].indexOf(currentUser.role) === -1) {
      return Promise.resolve();
    }
    var s = consentsState;
    if (s.ownerId !== String(currentUser.id)) {
      s.consent = null;
      s.ownerId = String(currentUser.id);
      s.confirmWithdraw = '';
      s.reason = '';
    }
    if (s.loading) return Promise.resolve();
    s.loading = true;
    s.error = '';
    s.slow = false;
    renderConsents();
    var ownerId = s.ownerId;
    var slowTimer = setTimeout(function () {
      if (s.loading && !s.consent && s.ownerId === ownerId) {
        s.slow = true;
        renderConsents();
      }
    }, 8000);
    return api('/api/me').then(function (data) {
      clearTimeout(slowTimer);
      if (s.ownerId !== ownerId) return;
      s.loading = false;
      s.offline = false;
      s.consent = sanitizeConsent(data && data.user && data.user.consent);
      if (currentUser && String(currentUser.id) === ownerId) {
        currentUser.consent = data.user.consent;
      }
      renderConsents();
    }).catch(function (err) {
      clearTimeout(slowTimer);
      if (s.ownerId !== ownerId) return;
      s.loading = false;
      if (err && (err.status === 401 || err.status === 403)) {
        openAuth('account');
        return;
      }
      s.offline = !navigator.onLine || (err && err.code === 'offline');
      s.error = s.offline && s.consent ? ''
        : s.offline ? 'consents.offline' : 'consents.errorTitle';
      renderConsents();
      if (manual) showToast(t('consents.failed'));
    });
  }
  function consentDate(iso) {
    var when = new Date(iso);
    if (!iso || isNaN(when.getTime())) return '';
    try { return when.toLocaleDateString('ar-EG'); }
    catch (e) { return iso.slice(0, 10); }
  }
  function renderConsents() {
    if (!consentsRegion || !currentUser) return;
    var s = consentsState;
    var consent = s.consent;
    var state = pickState({
      error: Boolean(s.error) && !consent,
      loading: s.loading && !consent,
      empty: Boolean(consent && !consent.required.length),
    });
    var body = '<div class="order-head"><button class="ghost-btn small" type="button" ' +
      'id="consentsBack">' + esc(t('captain.backAccount')) + '</button><div><h1>' +
      esc(t('consents.title')) + '</h1><small>' + esc(t('consents.sub')) +
      '</small></div><button class="ghost-btn small" type="button" id="consentsRefresh">' +
      esc(t('orders.refresh')) + '</button></div>' +
      '<details class="faq"><summary>' + esc(t('consents.helpQ')) +
      '</summary><p>' + esc(t('consents.helpA')) + '</p><p>' +
      esc(t('consents.helpB')) + '</p></details>';
    if (s.offline && consent) {
      body += '<p class="preview-note">' + esc(t('consents.offline')) + '</p>';
    }
    if (state === 'loading') body += loadingCard('consents.loading', s.slow);
    else if (state === 'error') body += errorCard(s.error, 'consentsRetry');
    else if (state === 'empty') {
      body += '<div class="state-card"><p><strong>' +
        esc(t('consents.emptyTitle')) + '</strong></p><p class="sub">' +
        esc(t('consents.emptySub')) + '</p></div>';
    } else if (consent) {
      body += '<div class="orders-list">' + consent.required.map(function (doc) {
        var def = CONSENT_DOCS[doc];
        var accepted = consent.accepted[doc];
        var active = consent.missing.indexOf(doc) === -1;
        var confirming = s.confirmWithdraw === doc;
        var status = active ? 'consents.active'
          : accepted ? 'consents.newVersion' : 'consents.notGiven';
        return '<div class="state-card session-card consent-card">' +
          '<div class="order-card-top"><strong>' + esc(t(def.name)) +
          '</strong><span class="status-chip">' + esc(t(status)) +
          '</span></div>' +
          (accepted && consentDate(accepted.acceptedAt)
            ? '<p class="sub">' + esc(t('consents.acceptedOn')) + ' ' +
              esc(consentDate(accepted.acceptedAt)) + '</p>' : '') +
          '<div class="place-actions">' +
          '<a class="ghost-btn link-btn" href="' + def.href + '" ' +
          'data-legal-doc="' + doc + '" data-legal-return="consents">' +
          esc(t('consents.read')) + '</a>' +
          (active && !confirming
            ? '<button class="ghost-btn danger-btn" type="button" ' +
              'data-consent-withdraw="' + doc + '"' +
              (s.busy ? ' disabled' : '') + '>' +
              esc(t('consents.withdraw')) + '</button>' : '') +
          '</div>' +
          (confirming
            ? '<p><strong>' + esc(t('consents.withdrawTitle')) +
              '</strong></p><p class="sub">' +
              esc(t('consents.withdrawWarn')) + '</p>' +
              '<label class="field"><span>' + esc(t('consents.reason')) +
              '</span><input id="consentReason" maxlength="160" value="' +
              esc(s.reason) + '" placeholder="' +
              esc(t('consents.reasonHint')) + '"></label>' +
              '<div class="place-actions">' +
              '<button class="ghost-btn danger-btn" type="button" ' +
              'data-consent-withdraw-confirm="' + doc + '"' +
              (s.busy ? ' disabled' : '') + '>' +
              esc(t(s.busy === 'withdraw' ? 'consents.withdrawing'
                : 'consents.withdrawConfirm')) + '</button>' +
              '<button class="ghost-btn" type="button" ' +
              'data-consent-withdraw-cancel="1"' +
              (s.busy ? ' disabled' : '') + '>' +
              esc(t('consents.withdrawCancel')) + '</button></div>'
            : '') +
          '</div>';
      }).join('') + '</div>';
      if (consent.missing.length) {
        body += '<button class="big-btn" type="button" id="consentAccept"' +
          (s.busy ? ' disabled' : '') + '>' +
          esc(t(s.busy === 'accept' ? 'consents.accepting'
            : 'consents.accept')) + '</button>';
      }
    }
    consentsRegion.innerHTML = body;
    bindConsents();
  }
  function bindConsents() {
    var s = consentsState;
    var back = consentsRegion.querySelector('#consentsBack');
    if (back) back.addEventListener('click', openAccount);
    var refresh = consentsRegion.querySelector('#consentsRefresh');
    if (refresh) refresh.addEventListener('click', function () {
      loadConsents(true);
    });
    var retry = consentsRegion.querySelector('#consentsRetry');
    if (retry) retry.addEventListener('click', function () {
      loadConsents(true);
    });
    var accept = consentsRegion.querySelector('#consentAccept');
    if (accept) accept.addEventListener('click', function () {
      if (s.busy || !s.consent) return;
      s.busy = 'accept';
      renderConsents();
      api('/api/me/consent', {
        method: 'POST', body: { versions: s.consent.versions },
      }).then(function (data) {
        s.busy = '';
        s.consent = sanitizeConsent(data && data.consent);
        showToast(t('consents.accepted'));
        renderConsents();
      }).catch(function (err) {
        s.busy = '';
        if (err && (err.status === 401 ||
            SESSION_END_CODES.indexOf(err.code) !== -1)) {
          openAuth('account'); return;
        }
        if (err && err.status === 409) {
          showToast(t('consents.acceptStale'));
          loadConsents(false);
          return;
        }
        showToast(t('consents.failed'));
        renderConsents();
      });
    });
    consentsRegion.querySelectorAll('[data-consent-withdraw]')
      .forEach(function (el) {
        el.addEventListener('click', function () {
          s.confirmWithdraw = el.getAttribute('data-consent-withdraw');
          s.reason = '';
          renderConsents();
        });
      });
    consentsRegion.querySelectorAll('[data-consent-withdraw-cancel]')
      .forEach(function (el) {
        el.addEventListener('click', function () {
          s.confirmWithdraw = '';
          s.reason = '';
          renderConsents();
        });
      });
    consentsRegion.querySelectorAll('[data-consent-withdraw-confirm]')
      .forEach(function (el) {
        el.addEventListener('click', function () {
          if (s.busy) return;
          var doc = el.getAttribute('data-consent-withdraw-confirm');
          var input = consentsRegion.querySelector('#consentReason');
          s.reason = input ? input.value.trim() : '';
          s.busy = 'withdraw';
          renderConsents();
          api('/api/me/consent/withdraw', {
            method: 'POST',
            body: { document: doc,
              reason: s.reason || undefined },
          }).then(function (data) {
            s.busy = '';
            s.confirmWithdraw = '';
            s.reason = '';
            s.consent = sanitizeConsent(data && data.consent);
            showToast(t('consents.withdrawn'));
            renderConsents();
          }).catch(function (err) {
            s.busy = '';
            if (err && (err.status === 401 ||
                SESSION_END_CODES.indexOf(err.code) !== -1)) {
              openAuth('account'); return;
            }
            if (err && err.code === 'consent_active_order') {
              showToast(t('consents.activeOrder'));
            } else if (err && err.code === 'consent_not_active') {
              showToast(t('consents.notActive'));
              s.confirmWithdraw = '';
              s.reason = '';
              loadConsents(false);
              return;
            } else {
              showToast(t('consents.failed'));
            }
            renderConsents();
          });
        });
      });
  }

  /* Captain trust ranking inside v2: the public list the current
     site shows, on the same server route. Trust comes from real
     completed orders only; the server decides eligibility, order,
     score and the minimum shown. No paid place, and buying
     negotiation points never raises trust or rank. Guests and every
     role may read it; nothing private is in the server DTO. */
  var rankingsRegion = document.getElementById('rankingsRegion');
  var rankingsState = {
    loading: false, error: '', offline: false, slow: false,
    rows: null, minimum: null, returnTo: 'home', seq: 0,
  };
  function sanitizeRankingRow(row) {
    if (!row || typeof row !== 'object') return null;
    var name = typeof row.name === 'string' ? row.name.trim() : '';
    if (!name) return null;
    var stats = row.stats && typeof row.stats === 'object' ? row.stats : {};
    var trust = row.trust && typeof row.trust === 'object' ? row.trust : {};
    function count(value) {
      var n = Number(value);
      return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
    }
    var average = Number(stats.averageRating);
    var score = trust.score === null || trust.score === undefined
      ? Number(row.rankingScore) : Number(trust.score);
    var badges = (Array.isArray(trust.badges) ? trust.badges : [])
      .map(function (badge) {
        return badge && typeof badge.label === 'string' ? badge.label.trim() : '';
      })
      .filter(function (label) { return Boolean(label); })
      .slice(0, 3);
    return {
      id: typeof row.id === 'string' && row.id.trim() ? row.id.trim() : '',
      name: name,
      completed: count(stats.completedOrders),
      averageRating: stats.averageRating === null ||
        stats.averageRating === undefined || !Number.isFinite(average)
        ? null : average,
      ratingsCount: count(stats.ratingsCount),
      trustScore: Number.isFinite(score) ? score : null,
      trustLabel: typeof trust.label === 'string' ? trust.label.trim() : '',
      badges: badges,
    };
  }
  function openRankings(returnTo) {
    rankingsState.returnTo = returnTo === 'account' ? 'account' : 'home';
    showView('rankings');
    loadRankings(false);
  }
  function loadRankings(manual) {
    var s = rankingsState;
    if (s.loading) return Promise.resolve();
    s.loading = true;
    s.error = '';
    s.slow = false;
    var seq = ++s.seq;
    renderRankings();
    var slowTimer = setTimeout(function () {
      if (s.loading && !s.rows && s.seq === seq) {
        s.slow = true;
        renderRankings();
      }
    }, 8000);
    return api('/api/rankings/captains').then(function (data) {
      clearTimeout(slowTimer);
      if (s.seq !== seq) return;
      if (!data || !Array.isArray(data.captains)) {
        throw apiError(0, 'rankings_unavailable');
      }
      s.loading = false;
      s.offline = false;
      s.rows = data.captains.map(sanitizeRankingRow)
        .filter(function (row) { return Boolean(row); })
        .slice(0, 100);
      var minimum = Number(data.minimumCompletedOrders);
      s.minimum = Number.isFinite(minimum) && minimum > 0
        ? Math.floor(minimum) : null;
      renderRankings();
    }).catch(function (err) {
      clearTimeout(slowTimer);
      if (s.seq !== seq) return;
      s.loading = false;
      s.offline = !navigator.onLine || (err && err.code === 'offline');
      s.error = s.offline ? 'rankings.offline' : 'rankings.errorTitle';
      renderRankings();
      if (manual) showToast(t('rankings.errorTitle'));
    });
  }
  function rankingRatingText(row) {
    if (row.averageRating !== null) {
      return t('rankings.rating') + ' ' + row.averageRating.toFixed(1) +
        ' ' + t('rankings.ratingOf') + ' (' + row.ratingsCount + ')';
    }
    if (row.ratingsCount > 0) {
      return row.ratingsCount + ' · ' + t('rankings.ratingWait');
    }
    return t('rankings.noRating');
  }
  function renderRankings() {
    if (!rankingsRegion) return;
    var s = rankingsState;
    var state = pickState({
      error: Boolean(s.error) && !s.rows,
      loading: s.loading && !s.rows,
      empty: Boolean(s.rows && !s.rows.length),
    });
    var body = '<div class="order-head">' +
      '<button class="ghost-btn small" type="button" id="rankingsBack">' +
      esc(t('order.back')) + '</button>' +
      '<h1>' + esc(t('rankings.title')) + '</h1>' +
      '<button class="ghost-btn small" type="button" id="rankingsRefresh"' +
      (s.loading ? ' disabled aria-busy="true"' : '') + '>' +
      esc(t('orders.refresh')) + '</button></div>' +
      '<p class="sub">' + esc(t('rankings.sub')) + '</p>' +
      (s.minimum
        ? '<p class="sub">' + esc(t('rankings.minBefore')) + ' ' +
          esc(s.minimum) + ' ' + esc(t('rankings.minAfter')) + '</p>'
        : '') +
      '<details class="faq"><summary>' + esc(t('rankings.helpQ')) +
      '</summary><p>' + esc(t('rankings.helpA')) + '</p><p>' +
      esc(t('rankings.helpB')) + '</p></details>';
    if (s.rows && s.error) {
      body += '<p class="preview-note" role="alert">' +
        esc(t(s.offline ? 'rankings.offline' : 'rankings.stale')) + '</p>';
    }
    if (state === 'loading') body += loadingCard('rankings.loading', s.slow);
    else if (state === 'error') {
      body += '<div class="state-card error-card" role="alert"><p><strong>' +
        esc(t(s.error)) + '</strong></p><p class="sub">' +
        esc(t('rankings.errorSub')) + '</p>' +
        '<button class="retry-btn" type="button" id="rankingsRetry">' +
        esc(t('action.retry')) + '</button></div>';
    } else if (state === 'empty') {
      body += '<div class="state-card"><p><strong>' +
        esc(t('rankings.emptyTitle')) + '</strong></p><p class="sub">' +
        esc(t('rankings.emptySub')) + '</p></div>';
    } else if (s.rows) {
      body += '<ol class="rank-list" aria-label="' + esc(t('rankings.title')) +
        '">' + s.rows.map(function (row, index) {
          var rowOpen = row.id
            ? '<li><button class="rank-row rank-row-btn" type="button" ' +
              'data-captain-profile="' + esc(row.id) + '" aria-label="' +
              esc(t('captainProfile.open')) + ': ' + esc(row.name) + '">'
            : '<li class="rank-row">';
          var rowClose = row.id ? '</button></li>' : '</li>';
          return rowOpen +
            '<span class="rank-num" aria-label="' + esc(t('rankings.position')) +
            ' ' + (index + 1) + '">' + (index + 1) + '</span>' +
            '<span class="rank-main"><strong>' + esc(row.name) + '</strong>' +
            '<small>' + esc(row.completed) + ' ' + esc(t('work.moneyOrders')) +
            ' · ' + esc(rankingRatingText(row)) +
            (row.trustLabel ? ' · ' + esc(row.trustLabel) : '') + '</small>' +
            (row.badges.length
              ? '<span class="rank-badges">' + row.badges.map(function (label) {
                  return '<span class="rank-badge">' + esc(label) + '</span>';
                }).join('') + '</span>'
              : '') +
            '</span>' +
            (row.trustScore !== null
              ? '<b class="rank-score" aria-label="' + esc(t('rankings.trust')) +
                ' ' + esc(row.trustScore) + '/100">' + esc(row.trustScore) +
                '/100</b>'
              : '<small class="rank-score">' + esc(t('rankings.trustNew')) +
                '</small>') +
            rowClose;
        }).join('') + '</ol>';
    }
    rankingsRegion.innerHTML = body;
    var back = rankingsRegion.querySelector('#rankingsBack');
    if (back) back.addEventListener('click', function () {
      if (s.returnTo === 'account' && currentUser) openAccount();
      else showView('home');
    });
    var refresh = rankingsRegion.querySelector('#rankingsRefresh');
    if (refresh) refresh.addEventListener('click', function () {
      loadRankings(true);
    });
    var retry = rankingsRegion.querySelector('#rankingsRetry');
    if (retry) retry.addEventListener('click', function () {
      loadRankings(true);
    });
    rankingsRegion.querySelectorAll('[data-captain-profile]').forEach(function (el) {
      el.addEventListener('click', function () {
        openCaptainProfile(el.getAttribute('data-captain-profile'), 'rankings');
      });
    });
  }
  var rankingsHomeBtn = document.getElementById('rankingsBtn');
  if (rankingsHomeBtn) {
    rankingsHomeBtn.addEventListener('click', function () {
      openRankings('home');
    });
  }
  window.INGOBIA_V2.openRankings = openRankings;


  /* Public captain profile on tap: tapping a captain in the ranking
     or on an offer opens his public file from the existing server
     route only. Completed orders total / calendar month / last 7
     days exactly as the server counts them, rank, revealed ratings
     and highest rank reached — real orders only. The public photo
     shows only when the server sends it (the captain chose to show
     it); no contact detail or private data is read or rendered,
     and loading never reads as a new or missing captain. */
  var captainProfileRegion = document.getElementById('captainProfileRegion');
  var captainProfileState = {
    id: '', returnTo: 'rankings', loading: false, error: '',
    notFound: false, offline: false, slow: false, profile: null, seq: 0,
  };
  function sanitizeCaptainProfile(raw, requestedId) {
    if (!raw || typeof raw !== 'object') return null;
    if (String(raw.id || '') !== String(requestedId)) return null;
    var name = typeof raw.firstName === 'string' ? raw.firstName.trim() : '';
    if (!name) return null;
    var orders = raw.completedOrders && typeof raw.completedOrders === 'object'
      ? raw.completedOrders : {};
    function count(value) {
      var n = Number(value);
      return Number.isInteger(n) && n >= 0 ? n : null;
    }
    var total = count(orders.total);
    var monthly = count(orders.monthly);
    var last7 = count(orders.weekly);
    if (total === null || monthly === null || last7 === null ||
        monthly > total || last7 > total) return null;
    var photo = typeof raw.profilePhotoDataUrl === 'string' &&
      /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(raw.profilePhotoDataUrl)
      ? raw.profilePhotoDataUrl : '';
    var rank = raw.activityRank && typeof raw.activityRank === 'object'
      ? raw.activityRank : {};
    var highest = raw.highestActivityRank &&
      typeof raw.highestActivityRank === 'object' ? raw.highestActivityRank : null;
    var rating = raw.rating && typeof raw.rating === 'object' ? raw.rating : {};
    var ratingsCount = count(rating.ratingsCount);
    if (ratingsCount === null) return null;
    var average = rating.averageRating === null ||
      rating.averageRating === undefined ? null : Number(rating.averageRating);
    if (average !== null && (!Number.isFinite(average) ||
        average < 1 || average > 5)) return null;
    var ratings = (Array.isArray(raw.ratings) ? raw.ratings : [])
      .map(function (item) {
        if (!item || typeof item !== 'object') return null;
        var stars = Number(item.stars);
        if (!Number.isInteger(stars) || stars < 1 || stars > 5) return null;
        return {
          stars: stars,
          tags: (Array.isArray(item.tags) ? item.tags : [])
            .filter(function (tag) { return typeof tag === 'string' && tag.trim(); })
            .map(function (tag) { return tag.trim(); }).slice(0, 5),
          comment: typeof item.comment === 'string' ? item.comment.trim() : '',
          createdAt: typeof item.createdAt === 'string' ? item.createdAt : '',
        };
      })
      .filter(function (item) { return Boolean(item); })
      .slice(0, 20);
    return {
      id: String(raw.id),
      firstName: name,
      photo: photo,
      rankLabel: typeof rank.label === 'string' ? rank.label.trim() : '',
      highestLabel: highest && typeof highest.label === 'string'
        ? highest.label.trim() : '',
      highestReached: highest ? count(highest.reachedCount) : null,
      total: total, monthly: monthly, last7: last7,
      averageRating: average, ratingsCount: ratingsCount,
      ratings: ratings,
    };
  }
  function openCaptainProfile(id, returnTo) {
    var cleanId = typeof id === 'string' ? id.trim() : '';
    if (!cleanId) return;
    captainProfileState.id = cleanId;
    captainProfileState.returnTo = returnTo === 'orders' ? 'orders' : 'rankings';
    captainProfileState.profile = null;
    captainProfileState.error = '';
    captainProfileState.notFound = false;
    showView('captainProfile');
    loadCaptainProfile();
  }
  function loadCaptainProfile() {
    var s = captainProfileState;
    if (!s.id || s.loading) return Promise.resolve();
    s.loading = true;
    s.error = '';
    s.notFound = false;
    s.slow = false;
    var seq = ++s.seq;
    var requestedId = s.id;
    renderCaptainProfile();
    var slowTimer = setTimeout(function () {
      if (s.loading && !s.profile && s.seq === seq) {
        s.slow = true;
        renderCaptainProfile();
      }
    }, 8000);
    return api('/api/captains/' + encodeURIComponent(requestedId) + '/profile')
      .then(function (data) {
        clearTimeout(slowTimer);
        if (s.seq !== seq || s.id !== requestedId) return;
        var profile = sanitizeCaptainProfile(data && data.captain, requestedId);
        if (!profile) throw apiError(0, 'captain_profile_unavailable');
        s.loading = false;
        s.offline = false;
        s.profile = profile;
        renderCaptainProfile();
      }).catch(function (err) {
        clearTimeout(slowTimer);
        if (s.seq !== seq || s.id !== requestedId) return;
        s.loading = false;
        s.offline = !navigator.onLine || (err && err.code === 'offline');
        s.notFound = Boolean(err && err.status === 404);
        s.error = s.notFound ? 'captainProfile.notFound'
          : 'captainProfile.errorTitle';
        renderCaptainProfile();
      });
  }
  function renderCaptainProfile() {
    if (!captainProfileRegion) return;
    var s = captainProfileState;
    var body = '<div class="order-head">' +
      '<button class="ghost-btn small" type="button" id="captainProfileBack">' +
      esc(t('order.back')) + '</button>' +
      '<h1>' + esc(t('captainProfile.title')) + '</h1>' +
      '<button class="ghost-btn small" type="button" id="captainProfileRefresh"' +
      (s.loading ? ' disabled aria-busy="true"' : '') + '>' +
      esc(t('orders.refresh')) + '</button></div>' +
      '<details class="faq"><summary>' + esc(t('captainProfile.helpQ')) +
      '</summary><p>' + esc(t('captainProfile.helpA')) + '</p><p>' +
      esc(t('captainProfile.helpB')) + '</p></details>';
    if (s.loading && !s.profile) {
      body += loadingCard('captainProfile.loading', s.slow);
    } else if (!s.profile) {
      body += '<div class="state-card error-card" role="alert"><p><strong>' +
        esc(t(s.error || 'captainProfile.errorTitle')) + '</strong></p>' +
        (s.notFound ? '' : '<p class="sub">' +
          esc(t('captainProfile.errorSub')) + '</p>') +
        '<button class="retry-btn" type="button" id="captainProfileRetry">' +
        esc(t('action.retry')) + '</button></div>';
    } else {
      var c = s.profile;
      body += '<section class="state-card captain-profile-card">' +
        '<div class="captain-profile-head">' +
        (c.photo
          ? '<img class="captain-profile-photo" src="' + esc(c.photo) +
            '" alt="" loading="lazy" decoding="async">'
          : '<span class="captain-profile-initial" aria-hidden="true">' +
            esc(c.firstName.charAt(0)) + '</span>') +
        '<div><h2>' + esc(c.firstName) + '</h2>' +
        (c.rankLabel
          ? '<p class="sub">' + esc(t('captainProfile.rank')) + ': <strong>' +
            esc(c.rankLabel) + '</strong></p>'
          : '') +
        (c.highestLabel
          ? '<p class="sub">' + esc(t('captainProfile.highest')) + ': <strong>' +
            esc(c.highestLabel) + '</strong>' +
            (c.highestReached === 1
              ? ' · ' + esc(t('captainProfile.reachedOnce'))
              : c.highestReached > 1
                ? ' · ' + esc(t('captainProfile.reachedBefore')) + ' ' +
                  esc(c.highestReached) + ' ' +
                  esc(t('captainProfile.reachedTimes'))
                : '') + '</p>'
          : '<p class="sub">' + esc(t('captainProfile.noHighest')) + '</p>') +
        '</div></div>' +
        '<p class="sub">' + esc(t('captainProfile.firstNameNote')) + '</p>' +
        (c.total === 0
          ? '<p><strong>' + esc(t('captainProfile.newCaptain')) + '</strong></p>'
          : '') +
        '<div class="captain-profile-stats">' +
        '<div><b>' + esc(c.total) + '</b><small>' +
        esc(t('captainProfile.total')) + '</small></div>' +
        '<div><b>' + esc(c.monthly) + '</b><small>' +
        esc(t('captainProfile.monthly')) + '</small></div>' +
        '<div><b>' + esc(c.last7) + '</b><small>' +
        esc(t('captainProfile.last7')) + '</small></div>' +
        '</div></section>';
      body += '<section class="state-card"><h2>' +
        esc(t('captainProfile.ratingsTitle')) + '</h2>';
      if (c.averageRating !== null && c.ratingsCount > 0) {
        body += '<p><strong>' + esc(t('rankings.rating')) + ' ' +
          esc(c.averageRating.toFixed(1)) + ' ' +
          esc(t('rankings.ratingOf')) + '</strong> · ' +
          esc(t('order.of')) + ' ' +
          esc(c.ratingsCount) + ' ' +
          esc(t(c.ratingsCount === 1
            ? 'captainProfile.ratingOne' : 'captainProfile.ratingMany')) + '</p>';
      } else if (c.ratingsCount > 0) {
        body += '<p class="sub">' + esc(c.ratingsCount) + ' ' +
          esc(t(c.ratingsCount === 1
            ? 'captainProfile.ratingOne' : 'captainProfile.ratingMany')) +
          ' · ' + esc(t('captainProfile.ratingWait')) + '</p>';
      } else {
        body += '<p class="sub">' + esc(t('captainProfile.noRatings')) + '</p>';
      }
      if (c.ratings.length) {
        if (c.ratingsCount > c.ratings.length) {
          body += '<p class="sub">' +
            esc(t('captainProfile.latestRatings')) + '</p>';
        }
        body += c.ratings.map(function (item) {
          return '<article class="captain-rating-item"><p><strong ' +
            'aria-label="' + esc(t('offers.rating')) + ' ' +
            esc(item.stars) + ' ' + esc(t('captainProfile.starsOf')) + '">' +
            esc(item.stars) + '/5</strong>' +
            (item.createdAt
              ? ' <small>' + esc(formatWhen(item.createdAt)) + '</small>' : '') +
            '</p>' +
            (item.tags.length
              ? '<p class="sub">' + esc(item.tags.join(' · ')) + '</p>' : '') +
            (item.comment ? '<p>' + esc(item.comment) + '</p>' : '') +
            '</article>';
        }).join('');
      }
      body += '</section>';
    }
    captainProfileRegion.innerHTML = body;
    var back = captainProfileRegion.querySelector('#captainProfileBack');
    if (back) back.addEventListener('click', function () {
      if (s.returnTo === 'orders') openOrders();
      else showView('rankings');
    });
    var refresh = captainProfileRegion.querySelector('#captainProfileRefresh');
    if (refresh) refresh.addEventListener('click', function () {
      loadCaptainProfile();
    });
    var retry = captainProfileRegion.querySelector('#captainProfileRetry');
    if (retry) retry.addEventListener('click', function () {
      loadCaptainProfile();
    });
  }
  window.INGOBIA_V2.openCaptainProfile = openCaptainProfile;

  /* Legal pages inside v2: privacy, customer terms and the captain
     guide, readable by guests too (public documents, no sign-in).
     The text is NOT copied here: the build points v2 at the same
     canonical lazy legal chunk the current site loads, generated
     from the one source in public/app.js, so the two can never
     drift. Versions come fresh from the public /api/config; if that
     check fails the page still opens with the chunk's known version
     and says so, instead of hiding legal text over metadata. Search
     filters whole sections and never hides the version line. */
  var legalRegion = document.getElementById('legalRegion');
  var LEGAL_DOCS = {
    privacy: { name: 'consents.docPrivacy', view: 'privacyView' },
    customerTerms: { name: 'consents.docCustomerTerms', view: 'customerTermsView' },
    captainGuide: { name: 'consents.docCaptainGuide', view: 'captainGuideView' },
  };
  var legalState = {
    doc: '', returnTo: 'home', loading: false, error: '', slow: false,
    html: '', versionKnown: true, query: '', seq: 0,
  };
  var legalFactory = null;
  var legalLoadPromise = null;
  function loadLegalScript(src) {
    return new Promise(function (resolve, reject) {
      var script = document.createElement('script');
      script.src = src;
      script.async = true;
      script.onload = function () { resolve(); };
      script.onerror = function () { reject(new Error('legal load failed')); };
      document.head.appendChild(script);
    });
  }
  function loadLegalFactory() {
    if (legalFactory) return Promise.resolve(legalFactory);
    if (legalLoadPromise) return legalLoadPromise;
    legalLoadPromise = loadLegalScript('/v2/legal-path.js').then(function () {
      var path = window.__ingobiaV2LegalPath;
      if (!/^\/assets\/legal\.[a-f0-9]{12}\.min\.js$/.test(String(path || ''))) {
        throw new Error('legal path missing');
      }
      return loadLegalScript(path);
    }).then(function () {
      if (typeof window.__ingobiaLegalFactory !== 'function') {
        throw new Error('legal chunk missing');
      }
      legalFactory = window.__ingobiaLegalFactory;
      return legalFactory;
    }).catch(function (err) {
      legalLoadPromise = null;
      throw err;
    });
    return legalLoadPromise;
  }
  function sanitizeLegalDocuments(data) {
    var docs = data && data.legalDocuments;
    if (!docs || typeof docs !== 'object') return null;
    var clean = {};
    Object.keys(LEGAL_DOCS).forEach(function (doc) {
      var row = docs[doc];
      if (row && typeof row.version === 'string' &&
          typeof row.updatedAt === 'string') {
        clean[doc] = { version: row.version, updatedAt: row.updatedAt };
      }
    });
    return Object.keys(clean).length ? clean : null;
  }
  function openLegal(doc, returnTo) {
    if (!LEGAL_DOCS[doc]) return;
    legalState.doc = doc;
    legalState.returnTo = ['home', 'auth', 'consents'].indexOf(returnTo) !== -1
      ? returnTo : 'home';
    legalState.query = '';
    legalState.html = '';
    legalState.error = '';
    showView('legal');
    loadLegal();
  }
  function loadLegal() {
    var s = legalState;
    if (!LEGAL_DOCS[s.doc]) return Promise.resolve();
    var seq = ++s.seq;
    var doc = s.doc;
    s.loading = true;
    s.error = '';
    s.slow = false;
    renderLegal();
    var slowTimer = setTimeout(function () {
      if (s.loading && s.seq === seq) { s.slow = true; renderLegal(); }
    }, 8000);
    var configPromise = fetch('/api/config', { headers: { accept: 'application/json' } })
      .then(function (res) {
        if (!res.ok) throw new Error('config');
        return res.json();
      })
      .then(sanitizeLegalDocuments)
      .catch(function () { return null; });
    return Promise.all([loadLegalFactory(), configPromise]).then(function (parts) {
      clearTimeout(slowTimer);
      if (s.seq !== seq) return;
      var views = parts[0]({ view: doc, config: { legalDocuments: parts[1] } });
      var html = views && typeof views[LEGAL_DOCS[doc].view] === 'function'
        ? views[LEGAL_DOCS[doc].view]() : '';
      s.loading = false;
      if (!html) { s.error = 'legal.errorTitle'; renderLegal(); return; }
      s.html = html;
      s.versionKnown = Boolean(parts[1] && parts[1][doc]);
      renderLegal();
    }).catch(function () {
      clearTimeout(slowTimer);
      if (s.seq !== seq) return;
      s.loading = false;
      s.error = 'legal.errorTitle';
      renderLegal();
    });
  }
  function normalizeLegalSearch(text) {
    return String(text || '')
      .replace(/[\u064B-\u0652\u0640]/g, '')
      .replace(/[\u0625\u0623\u0622]/g, '\u0627')
      .replace(/\u0649/g, '\u064A')
      .replace(/\u0629/g, '\u0647')
      .replace(/\u0624/g, '\u0648')
      .replace(/\u0626/g, '\u064A')
      .toLowerCase();
  }
  function groupLegalSections(article) {
    var nav = article.querySelector('.legal-links');
    var nodes = [];
    Array.prototype.forEach.call(article.children, function (node) {
      if (node !== nav && !node.classList.contains('legal-updated') &&
          node.tagName !== 'H1' && !node.classList.contains('text-btn')) {
        nodes.push(node);
      }
    });
    var group = null;
    nodes.forEach(function (node) {
      if (!group || node.tagName === 'H2') {
        group = document.createElement('div');
        group.className = 'legal-group';
        article.insertBefore(group, nav);
      }
      group.appendChild(node);
    });
  }
  function filterLegalSections() {
    var s = legalState;
    var tokens = normalizeLegalSearch(s.query).split(/\s+/).filter(Boolean);
    var shown = 0;
    legalRegion.querySelectorAll('.legal-group').forEach(function (group) {
      var text = normalizeLegalSearch(group.textContent);
      var match = tokens.every(function (token) {
        return text.indexOf(token) !== -1;
      });
      group.hidden = !match;
      if (match) shown += 1;
    });
    var empty = legalRegion.querySelector('#legalNoResults');
    if (empty) empty.hidden = shown !== 0;
  }
  function renderLegal() {
    if (!legalRegion || !LEGAL_DOCS[legalState.doc]) return;
    var s = legalState;
    var state = pickState({
      error: Boolean(s.error) && !s.html,
      loading: s.loading && !s.html,
    });
    var body = '<div class="order-head"><button class="ghost-btn small" type="button" ' +
      'id="legalBack">' + esc(t('order.back')) + '</button><div><h1>' +
      esc(t(LEGAL_DOCS[s.doc].name)) + '</h1></div></div>' +
      '<details class="faq"><summary>' + esc(t('legal.helpQ')) +
      '</summary><p>' + esc(t('legal.helpA')) + '</p></details>';
    if (state === 'loading') body += loadingCard('legal.loading', s.slow);
    else if (state === 'error') {
      body += '<div class="state-card error-card" role="alert"><p><strong>' +
        esc(t('legal.errorTitle')) + '</strong></p><p class="sub">' +
        esc(t('legal.errorSub')) + '</p>' +
        '<button class="retry-btn" type="button" id="legalRetry">' +
        esc(t('legal.retry')) + '</button></div>';
    } else if (s.html) {
      body += '<label class="field legal-search"><span>' +
        esc(t('legal.searchLabel')) + '</span>' +
        '<input id="legalSearch" type="search" value="' + esc(s.query) +
        '" placeholder="' + esc(t('legal.searchHint')) + '"></label>' +
        (s.versionKnown ? ''
          : '<p class="preview-note">' + esc(t('legal.versionUnknown')) + '</p>') +
        '<div id="legalBody">' + s.html + '</div>' +
        '<div class="state-card" id="legalNoResults" hidden><p><strong>' +
        esc(t('legal.noResults')) + '</strong></p>' +
        '<button class="retry-btn" type="button" id="legalClearSearch">' +
        esc(t('legal.clearSearch')) + '</button></div>';
    }
    legalRegion.innerHTML = body;
    var article = legalRegion.querySelector('article.legal');
    if (article) groupLegalSections(article);
    if (s.html) filterLegalSections();
    bindLegal();
  }
  function bindLegal() {
    var s = legalState;
    var back = legalRegion.querySelector('#legalBack');
    if (back) back.addEventListener('click', function () {
      showView(s.returnTo);
    });
    var retry = legalRegion.querySelector('#legalRetry');
    if (retry) retry.addEventListener('click', function () { loadLegal(); });
    var search = legalRegion.querySelector('#legalSearch');
    if (search) search.addEventListener('input', function () {
      s.query = search.value;
      filterLegalSections();
    });
    var clear = legalRegion.querySelector('#legalClearSearch');
    if (clear) clear.addEventListener('click', function () {
      s.query = '';
      renderLegal();
      var input = legalRegion.querySelector('#legalSearch');
      if (input) input.focus();
    });
  }
  document.addEventListener('click', function (event) {
    var link = event.target && event.target.closest
      ? event.target.closest('[data-legal-doc]') : null;
    if (link && LEGAL_DOCS[link.getAttribute('data-legal-doc')]) {
      event.preventDefault();
      openLegal(link.getAttribute('data-legal-doc'),
        link.getAttribute('data-legal-return'));
      return;
    }
    var nav = event.target && event.target.closest
      ? event.target.closest('#legalRegion [data-view]') : null;
    if (!nav) return;
    var view = nav.getAttribute('data-view');
    if (LEGAL_DOCS[view]) {
      event.preventDefault();
      openLegal(view, legalState.returnTo);
    } else if (view === 'home') {
      event.preventDefault();
      showView(legalState.returnTo);
    }
    /* trust / account-deletion keep their standalone pages. */
  });

  /* Captain application + hiring queue on the same server.
     The server owns role, document, permission and appointment decisions;
     this screen only collects, previews and displays. Document images are
     never stored on the device: previews live in memory only, and admin
     image bytes come from the audited documents.view route on demand. */
  function hasCap(cap) {
    return Boolean(currentUser && Array.isArray(currentUser.capabilities) &&
      currentUser.capabilities.indexOf(cap) !== -1);
  }
  var CAPTAIN_DOCS = [
    { type: 'national_id_front', name: 'captain.doc.idFront', hint: 'captain.doc.idFrontHint', step: 2 },
    { type: 'national_id_back', name: 'captain.doc.idBack', hint: 'captain.doc.idBackHint', step: 2 },
    { type: 'selfie_front', name: 'captain.doc.selfieFront', hint: 'captain.doc.selfieFrontHint', step: 2 },
    { type: 'selfie_right', name: 'captain.doc.selfieRight', hint: 'captain.doc.selfieRightHint', step: 2 },
    { type: 'selfie_left', name: 'captain.doc.selfieLeft', hint: 'captain.doc.selfieLeftHint', step: 2 },
    { type: 'driving_license', name: 'captain.doc.drivingLicense', hint: 'captain.doc.drivingLicenseHint', step: 3 },
    { type: 'vehicle_license', name: 'captain.doc.vehicleLicense', hint: 'captain.doc.vehicleLicenseHint', step: 3 },
    { type: 'vehicle_photo', name: 'captain.doc.vehiclePhoto', hint: 'captain.doc.vehiclePhotoHint', step: 3 },
    { type: 'profile_photo', name: 'captain.doc.profilePhoto', hint: 'captain.doc.profilePhotoHint', step: 3, optional: true },
    { type: 'driver_operation_card', name: 'captain.doc.operationCard', hint: 'captain.doc.operationCardHint', step: 3, optional: true },
    { type: 'vehicle_operation_permit', name: 'captain.doc.operationPermit', hint: 'captain.doc.operationPermitHint', step: 3, optional: true },
  ];
  var REQUIRED_DOC_TYPES = CAPTAIN_DOCS.filter(function (d) { return !d.optional; })
    .map(function (d) { return d.type; });
  function docDef(type) {
    return CAPTAIN_DOCS.filter(function (d) { return d.type === type; })[0] ||
      { type: type, name: type === 'national_id' ? 'captain.doc.legacyId' : 'captain.doc.unknown', hint: '' };
  }
  function docLabel(type) { return t(docDef(type).name); }
  function docStatusKey(status) {
    return {
      pending: 'captain.status.pending', approved: 'captain.status.approved',
      rejected: 'captain.status.rejected', expired: 'captain.status.expired',
      superseded: 'captain.status.superseded',
    }[status] || 'captain.status.unknown';
  }
  function currentDoc(documents, type) {
    var rows = (documents || []).filter(function (d) { return d.status !== 'superseded'; });
    var found = rows.filter(function (d) { return d.documentType === type; })[0];
    if (!found && type === 'national_id_front') {
      found = rows.filter(function (d) { return d.documentType === 'national_id'; })[0];
    }
    return found || null;
  }
  /* Missing for submission means not uploaded yet (or rejected/expired).
     Pending is uploaded: approval is the admin step after submission. */
  function missingCaptainDocs(data) {
    if (!data) return REQUIRED_DOC_TYPES.slice();
    var required = Array.isArray(data.requiredDocuments) && data.requiredDocuments.length
      ? data.requiredDocuments : REQUIRED_DOC_TYPES;
    return required.filter(function (type) {
      var doc = currentDoc(data.documents, type);
      return !doc || doc.status === 'rejected' || doc.status === 'expired';
    });
  }
  function missingText(types) {
    return t('captain.missingPrefix') +
      types.map(docLabel).join(t('common.listSeparator')) + t('captain.missingSuffix');
  }
  function safeDocImage(value) {
    return typeof value === 'string' &&
      /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(value) ? value : '';
  }

  var captainState = {
    loading: false, error: '', offline: false, slow: false, data: null,
    step: 1, busyDoc: '', busySubmit: false, notice: '', fieldError: '',
    previews: {}, gate: '',
    form: { phone: '', gender: '', vehicleType: '', vehiclePlate: '', photoVisibility: 'hidden' },
  };
  function syncCaptainFormFromUser() {
    if (!currentUser) return;
    var f = captainState.form;
    if (!f.phone) f.phone = currentUser.phone || '';
    if (!f.gender) f.gender = currentUser.gender || '';
    if (!f.vehicleType) f.vehicleType = currentUser.vehicleType || '';
    if (!f.vehiclePlate) f.vehiclePlate = currentUser.vehiclePlate || '';
    f.photoVisibility = currentUser.profilePhotoVisibility === 'public' ? 'public' : 'hidden';
  }
  function captainGate() {
    if (!currentUser) return 'signin';
    if (currentUser.role === 'captain') return '';
    if (Array.isArray(currentUser.grantedRoles) &&
      currentUser.grantedRoles.indexOf('captain') !== -1) return 'switch';
    return 'customer';
  }
  function openCaptain() {
    showView('captain');
    if (!sessionChecked) {
      captainState.loading = true;
      renderCaptain();
      loadSession().then(function () {
        captainState.loading = false;
        openCaptain();
      });
      return;
    }
    var gate = captainGate();
    captainState.gate = gate;
    if (gate === 'switch') {
      captainState.loading = true;
      renderCaptain();
      api('/api/me/active-role', { method: 'POST', body: { role: 'captain' } })
        .then(function (data) {
          if (data && data.user) adoptUser(data.user);
          captainState.loading = false;
          openCaptain();
        })
        .catch(function () {
          captainState.loading = false;
          captainState.error = 'captain.errorTitle';
          renderCaptain();
        });
      return;
    }
    if (gate) { renderCaptain(); return; }
    syncCaptainFormFromUser();
    renderCaptain();
    loadCaptainDocs();
  }
  function loadCaptainDocs() {
    if (captainState.loading && captainState.data) return;
    captainState.loading = true;
    captainState.error = '';
    captainState.offline = false;
    captainState.slow = false;
    renderCaptain();
    var slowTimer = setTimeout(function () {
      captainState.slow = true;
      if (!captainRegion.hidden) renderCaptain();
    }, 8000);
    api('/api/me/documents').then(function (data) {
      clearTimeout(slowTimer);
      captainState.loading = false;
      captainState.data = data;
      renderCaptain();
    }).catch(function (err) {
      clearTimeout(slowTimer);
      captainState.loading = false;
      captainState.offline = !navigator.onLine || (err && err.code === 'offline');
      captainState.error = captainState.offline ? 'captain.offline' : 'captain.errorTitle';
      renderCaptain();
    });
  }
  function captainStepDots() {
    var titles = ['captain.step1', 'captain.step2', 'captain.step3'];
    return '<ol class="step-dots">' + titles.map(function (key, i) {
      var n = i + 1;
      return '<li class="' + (n < captainState.step ? 'done' : n === captainState.step ? 'current' : '') + '"' +
        (n === captainState.step ? ' aria-current="step"' : '') +
        '><span class="step-bar"></span><small>' + esc(t(key)) + '</small></li>';
    }).join('') + '</ol>';
  }
  function docSlotHtml(def) {
    var data = captainState.data || {};
    var doc = currentDoc(data.documents, def.type);
    var preview = safeDocImage(captainState.previews[def.type]);
    var busy = captainState.busyDoc === def.type;
    var status = busy ? t('captain.doc.uploading')
      : doc ? t(docStatusKey(doc.status)) +
          (doc.status === 'rejected' && doc.reviewNote ? ' — ' + doc.reviewNote : '')
      : t('captain.status.missing');
    return '<div class="doc-slot">' +
      '<div class="doc-slot-head"><strong>' + esc(t(def.name)) + '</strong>' +
      '<span class="status-chip">' + esc(status) + '</span></div>' +
      (def.hint ? '<p class="hint-line">' + esc(t(def.hint)) + '</p>' : '') +
      (preview ? '<img class="doc-preview" src="' + preview + '" alt="' +
        esc(t('captain.doc.previewAlt')) + '">' : '') +
      '<div class="doc-actions">' +
      '<label class="doc-choose"><span>' +
      esc(t(doc ? 'captain.doc.replace' : 'captain.doc.choose')) + '</span>' +
      '<input type="file" accept="image/jpeg,image/png,image/webp" data-doc-input="' +
      def.type + '"' + (busy || data.uploadsEnabled === false ? ' disabled' : '') + '></label>' +
      (doc ? '<button class="ghost-btn doc-delete" type="button" data-doc-delete="' +
        esc(doc.id) + '" data-doc-type="' + def.type + '"' +
        (busy ? ' disabled' : '') + '>' + esc(t('captain.doc.delete')) + '</button>' : '') +
      '</div></div>';
  }
  function renderCaptain() {
    var s = captainState;
    var head = '<div class="order-head"><button class="ghost-btn small" type="button" id="captainBack">' +
      esc(t('captain.backAccount')) + '</button><div><h1>' + esc(t('captain.title')) +
      '</h1><small>' + esc(t('captain.subtitle')) + '</small></div></div>';
    var body = '';
    var state = pickState({
      error: Boolean(s.error) && !s.data,
      loading: s.loading && !s.data,
      empty: false,
    });
    if (s.gate === 'signin' || s.gate === 'customer') {
      body = '<div class="state-card"><p><strong>' +
        esc(t(s.gate === 'signin' ? 'captain.needSignIn' : 'captain.customerAccount')) +
        '</strong></p><button class="big-btn" type="button" id="captainSignIn">' +
        esc(t('captain.signInCaptain')) + '</button></div>';
    } else if (state === 'loading') {
      body = loadingCard(s.gate === 'switch' ? 'captain.switching' : 'captain.loading', s.slow);
    } else if (state === 'error') {
      body = errorCard(s.error, 'captainRetry');
    } else {
      var user = currentUser || {};
      var statusKey = user.verificationStatus === 'verified' ? 'captain.verified'
        : user.verificationStatus === 'changes_requested' ? 'captain.changesRequested'
        : user.verificationStatus === 'rejected' ? 'captain.rejectedReview'
        : 'captain.pendingReview';
      body += '<p class="preview-note">' + esc(t(statusKey)) + '</p>';
      if (user.verificationNote) {
        body += '<div class="state-card"><p><strong>' + esc(t('captain.adminNote')) +
          '</strong></p><p class="sub">' + esc(user.verificationNote) + '</p></div>';
      }
      if (s.notice) body += '<p class="preview-note" role="status">' + esc(t(s.notice)) + '</p>';
      if (s.error && s.data) {
        body += '<div class="state-card error-card" role="alert"><p><strong>' +
          esc(t(s.error)) + '</strong></p></div>';
      }
      if (s.data && s.data.uploadsEnabled === false) {
        body += '<p class="preview-note">' + esc(t('captain.uploadsClosed')) + '</p>';
      }
      body += captainStepDots();
      if (s.step === 1) {
        body += '<label class="field"><span>' + esc(t('captain.phone')) + '</span>' +
          '<input name="captainPhone" inputmode="tel" autocomplete="tel" maxlength="20" value="' +
          esc(s.form.phone) + '"><small>' + esc(t('captain.phoneHint')) + '</small></label>';
        body += choiceGroup('captain.gender', [
          { value: 'male', name: 'captain.genderMale' },
          { value: 'female', name: 'captain.genderFemale' },
        ], s.form.gender, 'captain-gender', null);
        body += choiceGroup('captain.vehicle', VEHICLES, s.form.vehicleType, 'captain-vehicle', null);
        body += '<label class="field"><span>' + esc(t('captain.plate')) + '</span>' +
          '<input name="captainPlate" maxlength="30" value="' + esc(s.form.vehiclePlate) +
          '"><small>' + esc(t('captain.plateHint')) + '</small></label>';
      } else if (s.step === 2) {
        body += '<p class="hint-line">' + esc(t('captain.documentsNote')) + '</p>' +
          '<p class="hint-line">' + esc(t('captain.documentsNote2')) + '</p>';
        body += CAPTAIN_DOCS.filter(function (d) { return d.step === 2; }).map(docSlotHtml).join('');
      } else {
        body += CAPTAIN_DOCS.filter(function (d) { return d.step === 3; }).map(docSlotHtml).join('');
        body += choiceGroup('captain.photoVisibility', [
          { value: 'public', name: 'captain.photoPublic', sub: 'captain.photoPublicSub' },
          { value: 'hidden', name: 'captain.photoHidden', sub: 'captain.photoHiddenSub' },
        ], s.form.photoVisibility, 'photo-visibility', null);
        var missing = missingCaptainDocs(s.data);
        if (missing.length) {
          body += '<p class="field-error" role="alert">' + esc(missingText(missing)) + '</p>';
        }
      }
      if (s.fieldError) {
        body += '<p class="field-error" role="alert">' + esc(s.fieldError) + '</p>';
      }
      body += '<div class="doc-nav">';
      if (s.step > 1) {
        body += '<button class="ghost-btn" type="button" id="captainPrev">' +
          esc(t('order.back')) + '</button>';
      }
      if (s.step < 3) {
        body += '<button class="big-btn" type="button" id="captainNext">' +
          esc(t('order.next')) + '</button>';
      } else {
        body += '<button class="big-btn" type="button" id="captainSubmit"' +
          (s.busySubmit || Boolean(s.busyDoc) ? ' disabled' : '') + '>' +
          esc(t(s.busySubmit ? 'captain.submitting'
            : user.verificationStatus === 'verified' ? 'captain.savePhotoChoice'
            : 'captain.submit')) + '</button>';
      }
      body += '</div>';
    }
    captainRegion.innerHTML = head + body;
    var back = captainRegion.querySelector('#captainBack');
    if (back) back.addEventListener('click', openAccount);
    var signIn = captainRegion.querySelector('#captainSignIn');
    if (signIn) signIn.addEventListener('click', function () {
      authChoice = 'captain';
      try { localStorage.setItem('ingobia-v2-auth-choice', 'captain'); } catch (e) { /* ignore */ }
      openAuth('captain');
    });
    var retry = captainRegion.querySelector('#captainRetry');
    if (retry) retry.addEventListener('click', function () { openCaptain(); });
    fillChoices(captainRegion);
    captainRegion.querySelectorAll('.choice').forEach(function (el) {
      var gender = el.getAttribute('data-captain-gender');
      var vehicleValue = el.getAttribute('data-captain-vehicle');
      var visibility = el.getAttribute('data-photo-visibility');
      var pool = VEHICLES.concat([
        { value: 'male', name: 'captain.genderMale' },
        { value: 'female', name: 'captain.genderFemale' },
        { value: 'public', name: 'captain.photoPublic', sub: 'captain.photoPublicSub' },
        { value: 'hidden', name: 'captain.photoHidden', sub: 'captain.photoHiddenSub' },
      ]);
      var value = gender || vehicleValue || visibility;
      var found = pool.filter(function (p) { return p.value === value; })[0];
      if (found) {
        el.querySelector('strong').textContent = t(found.name);
        var small = el.querySelector('small');
        if (small && found.sub) small.textContent = t(found.sub);
      }
      el.addEventListener('click', function () {
        syncCaptainInputs();
        if (gender) s.form.gender = gender;
        if (vehicleValue) s.form.vehicleType = vehicleValue;
        if (visibility) s.form.photoVisibility = visibility;
        s.fieldError = '';
        renderCaptain();
      });
    });
    captainRegion.querySelectorAll('[data-doc-input]').forEach(function (input) {
      input.addEventListener('change', function () {
        var file = input.files && input.files[0];
        if (file) uploadCaptainDoc(input.getAttribute('data-doc-input'), file);
      });
    });
    captainRegion.querySelectorAll('[data-doc-delete]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        deleteCaptainDoc(btn.getAttribute('data-doc-delete'), btn.getAttribute('data-doc-type'));
      });
    });
    var prev = captainRegion.querySelector('#captainPrev');
    if (prev) prev.addEventListener('click', function () {
      syncCaptainInputs(); s.step -= 1; s.fieldError = ''; renderCaptain(); window.scrollTo(0, 0);
    });
    var next = captainRegion.querySelector('#captainNext');
    if (next) next.addEventListener('click', function () {
      syncCaptainInputs();
      var problem = validateCaptainStep(s.step);
      if (problem) { s.fieldError = problem; renderCaptain(); return; }
      s.fieldError = ''; s.step += 1; renderCaptain(); window.scrollTo(0, 0);
    });
    var submit = captainRegion.querySelector('#captainSubmit');
    if (submit) submit.addEventListener('click', submitCaptain);
  }
  function syncCaptainInputs() {
    var phone = captainRegion.querySelector('[name="captainPhone"]');
    var plate = captainRegion.querySelector('[name="captainPlate"]');
    if (phone) captainState.form.phone = phone.value;
    if (plate) captainState.form.vehiclePlate = plate.value;
  }
  function validateCaptainStep(step) {
    var f = captainState.form;
    if (step === 1) {
      var digits = String(f.phone || '').replace(/\D/g, '');
      if (digits.length < 10 || digits.length > 15) return t('captain.needPhone');
      if (f.gender !== 'male' && f.gender !== 'female') return t('captain.needGender');
      if (!f.vehicleType) return t('captain.needVehicle');
      if (!String(f.vehiclePlate || '').trim()) return t('captain.needPlate');
    }
    if (step === 2) {
      var missing = missingCaptainDocs(captainState.data).filter(function (type) {
        return docDef(type).step === 2;
      });
      if (missing.length) return missingText(missing);
    }
    return '';
  }
  function uploadCaptainDoc(type, file) {
    var s = captainState;
    var allowed = ['image/jpeg', 'image/png', 'image/webp'].indexOf(file.type) !== -1 ||
      (!file.type && /\.(jpe?g|png|webp)$/i.test(file.name || ''));
    if (!allowed) { s.fieldError = docLabel(type) + ': ' + t('captain.doc.badType'); renderCaptain(); return; }
    if (!file.size || file.size > 2000000) {
      s.fieldError = docLabel(type) + ': ' + t('captain.doc.tooBig'); renderCaptain(); return;
    }
    s.busyDoc = type;
    s.fieldError = '';
    s.notice = '';
    var reader = new FileReader();
    reader.onload = function () {
      var dataUrl = String(reader.result || '');
      if (safeDocImage(dataUrl)) s.previews[type] = dataUrl;
      renderCaptain();
      api('/api/me/documents', {
        method: 'POST', timeoutMs: 30000,
        body: { documentType: type, dataUrl: dataUrl, fileName: file.name },
      }).then(function () {
        s.busyDoc = '';
        s.notice = 'captain.doc.uploaded';
        loadCaptainDocs();
      }).catch(function (err) {
        s.busyDoc = '';
        if (err && err.code === 'captain_document_duplicate') {
          s.notice = 'captain.doc.alreadyThere';
          loadCaptainDocs();
          return;
        }
        s.fieldError = docLabel(type) + ': ' + t(
          !navigator.onLine || (err && err.code === 'offline')
            ? 'captain.offline' : 'captain.doc.uploadFailed');
        renderCaptain();
      });
    };
    reader.onerror = function () {
      s.busyDoc = '';
      s.fieldError = docLabel(type) + ': ' + t('captain.doc.uploadFailed');
      renderCaptain();
    };
    reader.readAsDataURL(file);
    renderCaptain();
  }
  function deleteCaptainDoc(id, type) {
    if (!window.confirm(t('captain.doc.deleteConfirm'))) return;
    captainState.busyDoc = type;
    renderCaptain();
    api('/api/me/documents/' + encodeURIComponent(id), { method: 'DELETE' })
      .then(function () {
        captainState.busyDoc = '';
        delete captainState.previews[type];
        captainState.notice = 'captain.doc.deleted';
        loadCaptainDocs();
      })
      .catch(function () {
        captainState.busyDoc = '';
        captainState.fieldError = docLabel(type) + ': ' + t('captain.doc.deleteFailed');
        renderCaptain();
      });
  }
  function submitCaptain() {
    var s = captainState;
    syncCaptainInputs();
    var problem = validateCaptainStep(1);
    if (problem) { s.step = 1; s.fieldError = problem; renderCaptain(); return; }
    var missing = missingCaptainDocs(s.data);
    if (missing.length) {
      s.fieldError = missingText(missing);
      renderCaptain();
      return;
    }
    s.busySubmit = true;
    s.fieldError = '';
    s.notice = '';
    renderCaptain();
    api('/api/me/profile-presentation', {
      method: 'PATCH', body: { profilePhotoVisibility: s.form.photoVisibility },
    }).then(function () {
      if (currentUser && currentUser.verificationStatus === 'verified') return null;
      return api('/api/me/verification', {
        method: 'POST',
        body: {
          phone: s.form.phone, gender: s.form.gender,
          vehicleType: s.form.vehicleType, vehiclePlate: s.form.vehiclePlate,
        },
      });
    }).then(function (data) {
      s.busySubmit = false;
      if (data && data.user) adoptUser(data.user);
      s.notice = currentUser && currentUser.verificationStatus === 'verified'
        ? 'captain.savedPhotoChoice' : 'captain.submitted';
      renderCaptain();
      loadCaptainDocs();
    }).catch(function (err) {
      s.busySubmit = false;
      s.fieldError = t(!navigator.onLine || (err && err.code === 'offline')
        ? 'captain.offline' : 'captain.submitFailed');
      renderCaptain();
    });
  }

  var hiringState = {
    loading: false, error: '', offline: false, slow: false, rows: null,
    pagination: null, search: '', busy: '', confirmId: '', notice: '',
    preview: { id: '', dataUrl: '' }, docNotes: {},
  };
  function hiringSearchMatch(row, query) {
    var q = String(query || '').trim().toLowerCase();
    if (!q) return true;
    var vehicle = VEHICLES.filter(function (v) { return v.value === row.vehicleType; })[0];
    var hay = [row.name, row.phone, row.vehiclePlate,
      vehicle ? t(vehicle.name) : row.vehicleType].join(' ').toLowerCase();
    return hay.indexOf(q) !== -1;
  }
  function openHiring() {
    showView('hiring');
    if (!sessionChecked) {
      hiringState.loading = true;
      renderHiring();
      loadSession().then(function () {
        hiringState.loading = false;
        openHiring();
      });
      return;
    }
    if (!currentUser) { openAuth('hiring'); return; }
    renderHiring();
    loadHiring(false);
  }
  function loadHiring(append) {
    var s = hiringState;
    if (s.loading) return;
    s.loading = true;
    s.error = '';
    s.offline = false;
    s.slow = false;
    renderHiring();
    var slowTimer = setTimeout(function () {
      s.slow = true;
      if (!hiringRegion.hidden) renderHiring();
    }, 8000);
    var cursor = append && s.pagination && s.pagination.nextCursor
      ? '&cursor=' + encodeURIComponent(s.pagination.nextCursor) : '';
    api('/api/admin/dashboard?section=captain-applications&limit=30' + cursor)
      .then(function (data) {
        clearTimeout(slowTimer);
        s.loading = false;
        var rows = Array.isArray(data.captainApplications) ? data.captainApplications : [];
        s.rows = append && s.rows ? s.rows.concat(rows) : rows;
        s.pagination = data.pagination && data.pagination.captainApplications || null;
        renderHiring();
      })
      .catch(function (err) {
        clearTimeout(slowTimer);
        s.loading = false;
        s.offline = !navigator.onLine || (err && err.code === 'offline');
        s.error = err && err.status === 403 ? 'hiring.forbidden'
          : s.offline ? 'hiring.offline' : 'hiring.errorTitle';
        renderHiring();
      });
  }
  function applicantCardHtml(u) {
    var s = hiringState;
    var docs = (u.documents || []).filter(function (d) { return d.status !== 'superseded'; });
    var vehicle = VEHICLES.filter(function (v) { return v.value === u.vehicleType; })[0];
    var missing = Array.isArray(u.missingDocuments) ? u.missingDocuments : [];
    var isSelf = currentUser && String(u.id) === String(currentUser.id);
    var canDecide = hasCap('verification.review');
    var acceptDisabled = !u.documentsComplete || isSelf || !canDecide || Boolean(s.busy);
    var html = '<article class="state-card applicant-card">' +
      '<div class="doc-slot-head"><strong>' + esc(u.name || t('hiring.applicant')) + '</strong>' +
      '<span class="status-chip">' + esc(t('hiring.waiting')) + '</span></div>';
    if (u.phone) {
      html += '<p class="sub">' + esc(t('hiring.phone')) + ': <span dir="ltr">' +
        esc(u.phone) + '</span></p>';
    }
    if (vehicle || u.vehiclePlate) {
      html += '<p class="sub">' + esc(t('hiring.vehicle')) + ': ' +
        esc(vehicle ? t(vehicle.name) : '') +
        (u.vehiclePlate ? ' — ' + esc(t('hiring.plate')) + ': ' + esc(u.vehiclePlate) : '') + '</p>';
    }
    if (u.createdAt) {
      html += '<p class="sub">' + esc(t('hiring.appliedAt')) + ': ' +
        esc(formatWhen(u.createdAt)) + '</p>';
    }
    if (u.verificationNote) {
      html += '<p class="sub">' + esc(t('captain.adminNote')) + ': ' +
        esc(u.verificationNote) + '</p>';
    }
    html += '<h2>' + esc(t('hiring.documents')) + '</h2>';
    if (u.documentsHidden) {
      html += '<p class="hint-line">' + esc(t('hiring.documentsHidden')) + '</p>';
    } else if (!docs.length) {
      html += '<p class="hint-line">' + esc(t('hiring.noDocuments')) + '</p>';
    } else {
      html += docs.map(function (doc) {
        var preview = s.preview.id === doc.id ? safeDocImage(s.preview.dataUrl) : '';
        var row = '<div class="doc-slot"><div class="doc-slot-head"><strong>' +
          esc(docLabel(doc.documentType)) + '</strong><span class="status-chip">' +
          esc(t(docStatusKey(doc.status))) + '</span></div>';
        if (doc.submissionSource === 'staff') {
          row += '<p class="sub">' + esc(t('hiring.staffUploaded')) + '</p>';
        }
        if (doc.reviewNote) row += '<p class="sub">' + esc(doc.reviewNote) + '</p>';
        if (preview) {
          row += '<img class="doc-preview" src="' + preview + '" alt="' +
            esc(t('hiring.photoAlt')) + '">';
        }
        row += '<div class="doc-actions">';
        if (hasCap('documents.view') && !doc.imageDestroyedAt) {
          row += '<button class="ghost-btn doc-delete" type="button" data-view-doc="' +
            esc(doc.id) + '"' + (s.busy ? ' disabled' : '') + '>' +
            esc(t(preview ? 'hiring.hidePhoto' : 'hiring.viewPhoto')) + '</button>';
        }
        if (hasCap('documents.upload') && !isSelf) {
          row += '<button class="ghost-btn doc-delete" type="button" data-delete-staff-doc="' +
            esc(doc.id) + '" data-captain-id="' + esc(u.id) + '"' + (s.busy ? ' disabled' : '') + '>' +
            esc(t('hiring.deleteDoc')) + '</button>';
        }
        row += '</div>';
        if (hasCap('documents.review') && doc.status === 'pending' && !isSelf) {
          row += '<label class="field"><span>' + esc(t('hiring.docNote')) + '</span>' +
            '<input data-doc-note="' + esc(doc.id) + '" maxlength="300" value="' +
            esc(s.docNotes[doc.id] || '') + '"><small>' + esc(t('hiring.docNoteHint')) +
            '</small></label><div class="doc-actions">' +
            '<button class="retry-btn" type="button" data-approve-doc="' + esc(doc.id) + '"' +
            (s.busy ? ' disabled' : '') + '>' + esc(t('hiring.approveDoc')) + '</button>' +
            '<button class="ghost-btn doc-delete" type="button" data-reject-doc="' + esc(doc.id) + '"' +
            (s.busy ? ' disabled' : '') + '>' + esc(t('hiring.rejectDoc')) + '</button></div>';
        }
        return row + '</div>';
      }).join('');
    }
    if (hasCap('documents.upload') && !isSelf) {
      html += '<div class="doc-slot"><strong>' + esc(t('hiring.uploadTitle')) + '</strong>' +
        '<p class="sub">' + esc(t('hiring.uploadHint')) + '</p>' +
        '<label class="field"><span>' + esc(t('hiring.uploadDoc')) + '</span>' +
        '<select data-staff-doc-type="' + esc(u.id) + '">' +
        CAPTAIN_DOCS.map(function (d) {
          return '<option value="' + esc(d.type) + '">' + esc(t(d.name)) + '</option>';
        }).join('') + '</select></label>' +
        '<label class="field"><span>' + esc(t('hiring.uploadFile')) + '</span>' +
        '<input type="file" accept="image/jpeg,image/png,image/webp" data-staff-doc-file="' + esc(u.id) + '"></label>' +
        '<label class="field"><span>' + esc(t('hiring.profileVisibility')) + '</span>' +
        '<select data-staff-doc-visibility="' + esc(u.id) + '">' +
        '<option value="hidden">' + esc(t('hiring.visibilityHidden')) + '</option>' +
        '<option value="public">' + esc(t('hiring.visibilityPublic')) + '</option></select></label>' +
        '<button class="retry-btn" type="button" data-upload-staff-doc="' + esc(u.id) + '"' +
        (s.busy ? ' disabled' : '') + '>' + esc(t('hiring.uploadButton')) + '</button></div>';
    }
    html += missing.length
      ? '<p class="field-error">' + esc(t('hiring.notApprovedPrefix') +
          missing.map(docLabel).join(t('common.listSeparator'))) + '</p>'
      : '<p class="hint-line">' + esc(t('hiring.allApproved')) + '</p>';
    if (isSelf) html += '<p class="hint-line">' + esc(t('hiring.selfReview')) + '</p>';
    else if (!canDecide) html += '<p class="hint-line">' + esc(t('hiring.noDecisionCap')) + '</p>';
    else if (!u.documentsComplete) {
      html += '<p class="hint-line">' + esc(t('hiring.acceptDisabled')) + '</p>';
    }
    if (s.confirmId === u.id) {
      html += '<div class="state-card error-card" role="alert"><p><strong>' +
        esc(t('hiring.confirmPrefix') + (u.name || t('hiring.applicant')) +
          t('hiring.confirmSuffix')) + '</strong></p>' +
        '<button class="big-btn" type="button" data-confirm-appoint="' + esc(u.id) + '"' +
        (s.busy ? ' disabled' : '') + '>' +
        esc(t(s.busy === 'appoint:' + u.id ? 'hiring.appointing' : 'hiring.confirmAccept')) +
        '</button><button class="ghost-btn" type="button" data-cancel-appoint="1">' +
        esc(t('hiring.cancelConfirm')) + '</button></div>';
    } else {
      html += '<button class="big-btn" type="button" data-accept-appoint="' + esc(u.id) + '"' +
        (acceptDisabled ? ' disabled aria-disabled="true"' : '') + '>' +
        esc(t('hiring.acceptAppoint')) + '</button>';
    }
    return html + '</article>';
  }
  function renderHiring() {
    var s = hiringState;
    var head = '<div class="order-head"><button class="ghost-btn small" type="button" id="hiringBack">' +
      esc(t('captain.backAccount')) + '</button><div><h1>' + esc(t('hiring.title')) +
      '</h1><small>' + esc(t('hiring.subtitle')) + '</small></div></div>';
    var filtered = s.rows ? s.rows.filter(function (row) {
      return hiringSearchMatch(row, s.search);
    }) : null;
    var state = pickState({
      error: Boolean(s.error) && !s.rows,
      loading: s.loading && !s.rows,
      empty: Boolean(filtered && !filtered.length),
    });
    var body = '';
    if (s.notice) body += '<p class="preview-note" role="status">' + esc(t(s.notice)) + '</p>';
    if (s.error && s.rows) {
      body += '<div class="state-card error-card" role="alert"><p><strong>' +
        esc(t(s.error)) + '</strong></p></div>';
    }
    if (state === 'loading') body += loadingCard('hiring.loading', s.slow);
    else if (state === 'error') body += errorCard(s.error, 'hiringRetry');
    else {
      body += '<label class="field"><span>' + esc(t('hiring.search')) + '</span>' +
        '<input id="hiringSearch" type="search" value="' + esc(s.search) + '">' +
        '<small>' + esc(t('hiring.searchHint')) + '</small></label>' +
        '<button class="ghost-btn" type="button" id="hiringRefresh"' +
        (s.loading ? ' disabled' : '') + '>' + esc(t('hiring.refresh')) + '</button>';
      if (state === 'empty') {
        body += '<div class="state-card"><p><strong>' +
          esc(t(s.search ? 'hiring.noSearchResults' : 'hiring.emptyTitle')) + '</strong></p>' +
          (s.search ? '' : '<p class="sub">' + esc(t('hiring.emptySub')) + '</p>') + '</div>';
      } else {
        body += filtered.map(applicantCardHtml).join('');
      }
      if (s.pagination && s.pagination.hasMore) {
        body += '<button class="ghost-btn" type="button" id="hiringMore"' +
          (s.loading ? ' disabled' : '') + '>' + esc(t('hiring.loadMore')) + '</button>';
      }
    }
    hiringRegion.innerHTML = head + body;
    var back = hiringRegion.querySelector('#hiringBack');
    if (back) back.addEventListener('click', openAccount);
    var retry = hiringRegion.querySelector('#hiringRetry');
    if (retry) retry.addEventListener('click', function () { loadHiring(false); });
    var refresh = hiringRegion.querySelector('#hiringRefresh');
    if (refresh) refresh.addEventListener('click', function () { loadHiring(false); });
    var more = hiringRegion.querySelector('#hiringMore');
    if (more) more.addEventListener('click', function () { loadHiring(true); });
    var search = hiringRegion.querySelector('#hiringSearch');
    if (search) search.addEventListener('input', function () {
      s.search = search.value;
      var pos = search.selectionStart;
      renderHiring();
      var again = hiringRegion.querySelector('#hiringSearch');
      if (again) { again.focus(); again.setSelectionRange(pos, pos); }
    });
    hiringRegion.querySelectorAll('[data-doc-note]').forEach(function (input) {
      input.addEventListener('input', function () {
        s.docNotes[input.getAttribute('data-doc-note')] = input.value;
      });
    });
    hiringRegion.querySelectorAll('[data-view-doc]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        viewHiringDoc(btn.getAttribute('data-view-doc'));
      });
    });
    hiringRegion.querySelectorAll('[data-approve-doc]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        reviewHiringDoc(btn.getAttribute('data-approve-doc'), 'approved');
      });
    });
    hiringRegion.querySelectorAll('[data-reject-doc]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        reviewHiringDoc(btn.getAttribute('data-reject-doc'), 'rejected');
      });
    });
    hiringRegion.querySelectorAll('[data-upload-staff-doc]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        uploadStaffDoc(btn.getAttribute('data-upload-staff-doc'));
      });
    });
    hiringRegion.querySelectorAll('[data-delete-staff-doc]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        deleteStaffDoc(btn.getAttribute('data-captain-id'), btn.getAttribute('data-delete-staff-doc'));
      });
    });
    hiringRegion.querySelectorAll('[data-accept-appoint]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        s.confirmId = btn.getAttribute('data-accept-appoint');
        s.notice = '';
        renderHiring();
      });
    });
    hiringRegion.querySelectorAll('[data-cancel-appoint]').forEach(function (btn) {
      btn.addEventListener('click', function () { s.confirmId = ''; renderHiring(); });
    });
    hiringRegion.querySelectorAll('[data-confirm-appoint]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        appointCaptain(btn.getAttribute('data-confirm-appoint'));
      });
    });
  }
  function viewHiringDoc(id) {
    var s = hiringState;
    if (s.preview.id === id) {
      s.preview = { id: '', dataUrl: '' };
      renderHiring();
      return;
    }
    s.busy = 'view:' + id;
    s.notice = 'hiring.photoLoading';
    renderHiring();
    api('/api/admin/documents/' + encodeURIComponent(id)).then(function (data) {
      s.busy = '';
      s.notice = '';
      var image = data && data.document ? safeDocImage(data.document.dataUrl) : '';
      if (!image) { s.error = 'hiring.photoFailed'; renderHiring(); return; }
      s.preview = { id: id, dataUrl: image };
      renderHiring();
    }).catch(function () {
      s.busy = '';
      s.notice = '';
      s.error = 'hiring.photoFailed';
      renderHiring();
    });
  }
  function reviewHiringDoc(id, status) {
    var s = hiringState;
    var note = String(s.docNotes[id] || '').trim();
    if (status === 'rejected' && note.length < 3) {
      s.error = 'hiring.needDocNote';
      renderHiring();
      return;
    }
    s.busy = 'doc:' + id;
    s.error = '';
    renderHiring();
    api('/api/admin/documents/' + encodeURIComponent(id) + '/review', {
      method: 'POST', body: { status: status, note: note || null },
    }).then(function () {
      s.busy = '';
      delete s.docNotes[id];
      if (s.preview.id === id) s.preview = { id: '', dataUrl: '' };
      s.notice = 'hiring.docSaved';
      loadHiring(false);
    }).catch(function () {
      s.busy = '';
      s.error = 'hiring.docFailed';
      renderHiring();
    });
  }
  function uploadStaffDoc(captainId) {
    var s = hiringState;
    var typeEl = hiringRegion.querySelector('[data-staff-doc-type="' + captainId + '"]');
    var fileEl = hiringRegion.querySelector('[data-staff-doc-file="' + captainId + '"]');
    var sourceEl = hiringRegion.querySelector('[data-staff-doc-source="' + captainId + '"]');
    var visEl = hiringRegion.querySelector('[data-staff-doc-visibility="' + captainId + '"]');
    var file = fileEl && fileEl.files && fileEl.files[0];
    if (!file) { s.error = 'hiring.needFile'; renderHiring(); return; }
    if (!file.size || file.size > 2000000) { s.error = 'hiring.uploadFailed'; renderHiring(); return; }
    s.busy = 'upload:' + captainId;
    s.error = '';
    renderHiring();
    var reader = new FileReader();
    reader.onload = function () {
      api('/api/admin/users/' + encodeURIComponent(captainId) + '/documents', {
        method: 'POST', timeoutMs: 30000,
        body: { documentType: typeEl ? typeEl.value : '', dataUrl: String(reader.result || ''),
          fileName: file.name,
          profilePhotoVisibility: visEl ? visEl.value : 'hidden' },
      }).then(function () {
        s.busy = '';
        s.notice = 'hiring.uploaded';
        loadHiring(false);
      }).catch(function () {
        s.busy = '';
        s.error = 'hiring.uploadFailed';
        renderHiring();
      });
    };
    reader.onerror = function () { s.busy = ''; s.error = 'hiring.uploadFailed'; renderHiring(); };
    reader.readAsDataURL(file);
  }
  function deleteStaffDoc(captainId, docId) {
    if (!window.confirm(t('hiring.deleteConfirm'))) return;
    var s = hiringState;
    s.busy = 'delete:' + docId;
    renderHiring();
    api('/api/admin/users/' + encodeURIComponent(captainId) + '/documents/' +
      encodeURIComponent(docId), { method: 'DELETE' }).then(function () {
      s.busy = '';
      s.notice = 'hiring.deleted';
      loadHiring(false);
    }).catch(function () {
      s.busy = '';
      s.error = 'hiring.uploadFailed';
      renderHiring();
    });
  }
  function appointCaptain(id) {
    var s = hiringState;
    s.busy = 'appoint:' + id;
    s.error = '';
    renderHiring();
    api('/api/admin/users/' + encodeURIComponent(id) + '/verify', {
      method: 'POST', body: {},
    }).then(function () {
      s.busy = '';
      s.confirmId = '';
      s.rows = (s.rows || []).filter(function (row) { return String(row.id) !== String(id); });
      s.notice = 'hiring.appointed';
      renderHiring();
      loadHiring(false);
    }).catch(function () {
      s.busy = '';
      s.error = 'hiring.appointFailed';
      renderHiring();
      loadHiring(false);
    });
  }

  /* Full chat, support inbox and a safe-minimum admin/developer home on
     the same server. The server owns access, assignment, money and
     capability decisions; this screen only displays and requests.
     Internal notes are visually separate and the server never returns
     them to the thread owner. No instant-reply promise is made. */
  function isStaff() {
    return Boolean(currentUser &&
      ['support', 'admin', 'developer'].indexOf(currentUser.role) !== -1);
  }
  function capLabel(key) {
    return copy['cap.' + key] ? t('cap.' + key) : key;
  }
  function newClientKey() {
    return window.crypto && crypto.randomUUID
      ? crypto.randomUUID()
      : 'v2-' + Date.now() + '-' + Math.random().toString(36).slice(2);
  }
  function secretLike(text) {
    var digits = String(text || '').replace(/[\s-]/g, '');
    if (/\d{13,19}/.test(digits)) return true;
    return /(password|otp|pin code|cvv)/i.test(String(text || ''));
  }
  var chatState = {
    loading: false, error: '', offline: false, rows: null, slow: false,
    query: '', filter: 'all', orderId: '', threadId: '', thread: null,
    messages: null, threadLoading: false, threadError: '', draft: '',
    internal: false, pending: [], busy: '', notice: '', staffUsers: null,
    transferTo: '', escalateReason: '', feePercent: '50', feeReason: '',
    threadOrder: null,
    managerNote: '', feePreview: null, feeKey: '', feeSig: '',
  };
  var chatTimer = null;
  function stopChatPoll() {
    if (chatTimer) { clearTimeout(chatTimer); chatTimer = null; }
  }
  function scheduleChatPoll() {
    stopChatPoll();
    if (!chatState.threadId) return;
    chatTimer = setTimeout(function () {
      if (document.hidden || chatRegion.hidden) { scheduleChatPoll(); return; }
      loadChatThread(chatState.threadId, false);
    }, 15000);
  }
  function threadStatusKey(status) {
    return {
      open: 'chat.statusOpen', pending: 'chat.statusPending',
      assigned: 'chat.statusAssigned',
      waiting_customer: 'chat.statusWaitingCustomer',
      waiting_staff: 'chat.statusWaitingStaff',
      resolved: 'chat.statusResolved', closed: 'chat.statusClosed',
    }[status] || 'chat.statusPending';
  }
  function threadBucket(row) {
    if (['resolved', 'closed'].indexOf(row.status) !== -1) return 'done';
    if (row.status === 'waiting_customer') return 'waitingThem';
    return 'waitingUs';
  }
  function chatSearchMatch(row, query) {
    var q = String(query || '').trim().toLowerCase();
    if (!q) return true;
    var hay = [row.subject, row.lastMessage, row.preview,
      row.user && row.user.name, row.assigneeName, row.orderId]
      .join(' ').toLowerCase();
    return q.split(/\s+/).every(function (w) { return hay.indexOf(w) !== -1; });
  }
  function openChat(orderId) {
    chatState.orderId = orderId || '';
    if (!currentUser && !sessionChecked) {
      chatState.loading = true;
      renderChat();
      showView('chat');
      loadSession().then(function (user) {
        chatState.loading = false;
        if (user) loadChatList();
        else openAuth('chat');
      });
      return;
    }
    if (!currentUser) { openAuth('chat'); return; }
    showView('chat');
    loadChatList();
  }
  function loadChatList() {
    if (chatState.loading) return Promise.resolve();
    chatState.loading = true;
    chatState.error = '';
    chatState.slow = false;
    renderChat();
    var slowTimer = setTimeout(function () {
      if (chatState.loading && !chatState.rows) {
        chatState.slow = true;
        renderChat();
      }
    }, 8000);
    return api('/api/support/threads?limit=50').then(function (data) {
      clearTimeout(slowTimer);
      chatState.loading = false;
      chatState.offline = false;
      chatState.rows = (data && data.threads) || [];
      renderChat();
    }).catch(function (err) {
      clearTimeout(slowTimer);
      chatState.loading = false;
      if (err && (err.status === 401 || err.status === 403)) {
        openAuth('chat');
        return;
      }
      chatState.offline = !navigator.onLine || (err && err.code === 'offline');
      chatState.error = chatState.offline ? 'chat.offline' : 'chat.errorTitle';
      renderChat();
    });
  }
  function loadChatThread(id, manual) {
    if (!id || chatState.threadLoading) return Promise.resolve();
    chatState.threadId = id;
    chatState.threadLoading = true;
    if (manual) chatState.threadError = '';
    renderChat();
    return api('/api/support/threads/' + encodeURIComponent(id) + '?limit=100')
      .then(function (data) {
        chatState.threadLoading = false;
        chatState.offline = false;
        chatState.threadError = '';
        chatState.thread = (data && data.thread) || null;
        chatState.threadOrder = cleanSupportOrder(data && data.order);
        chatState.messages = (data && data.messages) || [];
        renderChat();
        scheduleChatPoll();
        api('/api/support/threads/' + encodeURIComponent(id) + '/read',
          { method: 'POST', body: {} }).catch(function () {});
      }).catch(function (err) {
        chatState.threadLoading = false;
        if (err && (err.status === 401 || err.status === 403)) {
          openAuth('chat');
          return;
        }
        chatState.offline = !navigator.onLine || (err && err.code === 'offline');
        chatState.threadError = chatState.offline && chatState.messages
          ? '' : chatState.offline ? 'chat.offline' : 'chat.threadError';
        renderChat();
        scheduleChatPoll();
      });
  }
  function chatComposerHtml() {
    var thread = chatState.thread;
    var closed = thread && thread.status === 'closed';
    if (closed) {
      return '<div class="state-card"><p><strong>' + esc(t('chat.closed')) +
        '</strong></p><p class="sub">' + esc(t('chat.closedHint')) + '</p>' +
        '<button class="big-btn" type="button" id="chatNewAfterClose">' +
        esc(t('chat.newMessage')) + '</button></div>';
    }
    var staffThread = isStaff() && thread && thread.userId !== (currentUser && currentUser.id);
    return '<form id="chatComposer" class="chat-composer">' +
      (staffThread && hasCap('support.notes')
        ? '<label class="internal-toggle"><input type="checkbox" id="chatInternal"' +
          (chatState.internal ? ' checked' : '') + '> <span>' +
          esc(t('chat.writeInternal')) + '</span></label>'
        : '') +
      (chatState.internal
        ? '<p class="internal-banner">' + esc(t('chat.internalOn')) + '</p>' : '') +
      '<label class="field"><span>' +
      esc(t(chatState.internal ? 'chat.internalNote'
        : staffThread ? 'chat.writeReply' : 'chat.newMessage')) + '</span>' +
      '<textarea id="chatDraft" rows="2" maxlength="4000" placeholder="' +
      esc(t('chat.placeholder')) + '">' + esc(chatState.draft) + '</textarea></label>' +
      '<p class="hint-line">' + esc(t('chat.noSecrets')) + '</p>' +
      '<button class="big-btn" type="submit" id="chatSend"' +
      (chatState.busy === 'send' ? ' disabled' : '') + '>' +
      esc(t(chatState.busy === 'send' ? 'chat.sending' : 'chat.send')) +
      '</button></form>';
  }
  function chatToolsHtml() {
    var thread = chatState.thread;
    if (!isStaff() || !thread || thread.userId === (currentUser && currentUser.id)) return '';
    var html = '<details class="chat-tools"><summary>' + esc(t('chat.tools')) + '</summary>';
    if (hasCap('support.assign') && thread.assignedTo !== currentUser.id) {
      html += '<button class="ghost-btn" type="button" id="chatClaim"' +
        (chatState.busy ? ' disabled' : '') + '>' + esc(t('chat.claim')) + '</button>';
    }
    if (hasCap('support.assign')) {
      html += '<label class="field"><span>' + esc(t('chat.transfer')) + '</span>' +
        '<select id="chatTransferTo"><option value=""></option>' +
        (chatState.staffUsers || []).filter(function (u) {
          return ['support', 'admin', 'developer'].indexOf(u.role) !== -1 ||
            (u.grantedRoles || []).some(function (r) {
              return ['support', 'admin', 'developer'].indexOf(r) !== -1;
            });
        }).map(function (u) {
          return '<option value="' + esc(u.id) + '"' +
            (chatState.transferTo === u.id ? ' selected' : '') + '>' +
            esc(u.name || '') + ' — ' + esc(roleLabel(u)) + '</option>';
        }).join('') + '</select></label>' +
        '<button class="ghost-btn" type="button" id="chatTransfer"' +
        (chatState.busy ? ' disabled' : '') + '>' + esc(t('chat.transfer')) + '</button>';
    }
    if (hasCap('support.manage')) {
      html += '<div class="offer-actions">' +
        '<button class="ghost-btn" type="button" data-chat-status="resolved">' +
        esc(t('chat.markResolved')) + '</button>' +
        '<button class="ghost-btn" type="button" data-chat-status="closed">' +
        esc(t('chat.markClosed')) + '</button>' +
        '<button class="ghost-btn" type="button" data-chat-status="open">' +
        esc(t('chat.reopen')) + '</button></div>';
    }
    if (hasCap('support.escalate')) {
      html += '<label class="field"><span>' + esc(t('chat.escalateReason')) + '</span>' +
        '<input id="chatEscalateReason" maxlength="300" value="' +
        esc(chatState.escalateReason) + '"></label>' +
        '<button class="ghost-btn" type="button" id="chatEscalate"' +
        (chatState.busy ? ' disabled' : '') + '>' + esc(t('chat.escalate')) + '</button>';
    }
    if (thread.orderId && hasCap('fees.adjust')) {
      html += '<section class="fee-box"><h2>' + esc(t('chat.feeDiscount')) + '</h2>' +
        '<label class="field"><span>' + esc(t('chat.feePercent')) + '</span>' +
        '<input id="chatFeePercent" type="number" min="1" max="50" step="1" inputmode="numeric" value="' +
        esc(chatState.feePercent) + '"><small>' + esc(t('chat.feePercentHint')) +
        '</small></label>' +
        '<label class="field"><span>' + esc(t('chat.feeReason')) + '</span>' +
        '<input id="chatFeeReason" maxlength="300" value="' +
        esc(chatState.feeReason) + '"></label>' +
        '<label class="field"><span>' + esc(t('chat.managerNote')) + '</span>' +
        '<input id="chatManagerNote" maxlength="500" value="' +
        esc(chatState.managerNote) + '"></label>' +
        (chatState.feePreview
          ? '<p class="preview-note">' + esc(t('chat.feePreviewLine')) + ': ' +
            esc(chatState.feePreview.reduction) + ' ' + esc(t('order.currency')) +
            ' — ' + esc(t('chat.feeAfterLine')) + ': ' +
            esc(chatState.feePreview.nextFee) + ' ' + esc(t('order.currency')) + '</p>'
          : '') +
        '<div class="offer-actions">' +
        '<button class="ghost-btn" type="button" id="chatFeePreviewBtn">' +
        esc(t('chat.feePreview')) + '</button>' +
        '<button class="big-btn" type="button" id="chatFeeApply"' +
        (chatState.busy ? ' disabled' : '') + '>' + esc(t('chat.feeApply')) +
        '</button></div></section>';
    }
    return html + '</details>';
  }
  var supportOrderState = null;
  function resetSupportOrderState() {
    supportOrderState = {
      ownerId: '', threadId: '', action: 'cancel', reason: '',
      captainQuery: '', captains: null, captain: null, searched: false,
      searchLoading: false, searchError: '', confirm: false,
      busy: false, notice: '',
    };
  }
  resetSupportOrderState();
  var SUPPORT_ORDER_CANCELLABLE = [
    'published', 'offers_available', 'negotiating',
    'awaiting_customer_approval', 'captain_selected', 'en_route_pickup',
    'arrived_pickup', 'awaiting_price_approval', 'purchased_or_received',
    'en_route_customer', 'delivered',
  ];
  var SUPPORT_ORDER_REASSIGNABLE = [
    'captain_selected', 'en_route_pickup', 'arrived_pickup',
  ];
  function cleanSupportOrder(order) {
    if (!order || !order.id) return null;
    /* Server-passed money only, shown as-is; never calculated here. */
    return {
      id: order.id, type: order.type || '', status: order.status || '',
      proposedFare: order.proposedFare == null ? null : order.proposedFare,
      finalFare: order.finalFare == null ? null : order.finalFare,
      platformFee: order.platformFee == null ? null : order.platformFee,
    };
  }
  function canUseSupportOrderPanel() {
    var thread = chatState.thread;
    return isStaff() && hasCap('orders.manage') && Boolean(thread) &&
      Boolean(thread.orderId) &&
      thread.userId !== (currentUser && currentUser.id);
  }
  function supportOrderErrorKey(err, fallback) {
    var code = String((err && err.code) || '');
    if (code === 'captain_already_assigned') return 'supportOrder.sameCaptain';
    if (code === 'captain_suspended') return 'supportOrder.captainSuspended';
    if (code === 'reassign_fare_missing') return 'supportOrder.fareMissing';
    if (code === 'order_status_changed') return 'supportOrder.statusChanged';
    if (err && err.status === 403) return 'supportOrder.notAllowed';
    if (err && err.status === 404) return 'supportOrder.notFound';
    if (err && err.status === 422) return 'supportOrder.captainInvalid';
    if (!navigator.onLine || (err && err.code === 'offline')) {
      return 'supportOrder.offline';
    }
    return fallback;
  }
  function syncSupportOrderInputs() {
    var reason = chatRegion.querySelector('#supportOrderReason');
    if (reason) supportOrderState.reason = reason.value;
    var query = chatRegion.querySelector('#supportOrderCaptainQuery');
    if (query) supportOrderState.captainQuery = query.value;
  }
  function supportOrderMoneyHtml(order) {
    var lines = [
      ['supportOrder.proposedFare', order.proposedFare],
      ['status.finalFare', order.finalFare],
      ['supportOrder.platformFee', order.platformFee],
    ].filter(function (line) { return line[1] != null; });
    if (!lines.length) {
      return '<p class="sub">' + esc(t('supportOrder.moneyUnavailable')) +
        '</p>';
    }
    return lines.map(function (line) {
      return '<p class="sub">' + esc(t(line[0])) + ': ' +
        money(line[1]) + '</p>';
    }).join('') + '<p class="sub">' + esc(t('supportOrder.moneyNote')) +
      '</p>';
  }
  function supportOrderPanelHtml() {
    if (!canUseSupportOrderPanel()) return '';
    var ownerId = currentUser ? String(currentUser.id) : '';
    if (supportOrderState.ownerId !== ownerId ||
        supportOrderState.threadId !== chatState.threadId) {
      resetSupportOrderState();
      supportOrderState.ownerId = ownerId;
      supportOrderState.threadId = chatState.threadId;
    }
    var s = supportOrderState;
    var order = chatState.threadOrder;
    var html = '<section class="state-card support-user-card">' +
      '<h2>' + esc(t('supportOrder.title')) + '</h2>' +
      '<p class="sub">' + esc(t('supportOrder.sub')) + '</p>' +
      '<details class="faq"><summary>' + esc(t('supportOrder.helpQ')) +
      '</summary><p>' + esc(t('supportOrder.helpA')) + '</p><p>' +
      esc(t('supportOrder.helpB')) + '</p><p>' +
      esc(t('supportOrder.helpC')) + '</p></details>';
    if (s.notice) {
      html += '<p class="preview-note" role="status">' +
        esc(t(s.notice)) + '</p>';
    }
    if (!order) {
      if (chatState.threadLoading) {
        return html + loadingCard('supportOrder.loadingOrder', false) +
          '</section>';
      }
      return html + errorCard('supportOrder.orderMissing',
        'supportOrderReload') + '</section>';
    }
    html += '<p class="sub">' + esc(t('supportOrder.status')) + ': ' +
      esc(t(statusKey(order.status))) + '</p>' +
      supportOrderMoneyHtml(order);
    if (['completed', 'cancelled'].indexOf(order.status) !== -1) {
      return html + '<p class="preview-note">' +
        esc(t('supportOrder.done')) + '</p></section>';
    }
    if (order.status === 'disputed') {
      return html + '<p class="preview-note">' +
        esc(t('supportOrder.disputed')) + '</p></section>';
    }
    var cancellable =
      SUPPORT_ORDER_CANCELLABLE.indexOf(order.status) !== -1;
    var reassignable =
      SUPPORT_ORDER_REASSIGNABLE.indexOf(order.status) !== -1;
    if (!cancellable && !reassignable) {
      return html + '<p class="preview-note">' +
        esc(t('supportOrder.statusChanged')) + '</p></section>';
    }
    if (s.action === 'reassign' && !reassignable) s.action = 'cancel';
    html += '<div class="choice-grid">' +
      [['cancel', 'work.cancel', cancellable],
       ['reassign', 'supportOrder.reassign', reassignable]]
        .map(function (choice) {
          return '<button type="button" class="choice' +
            (s.action === choice[0] ? ' active' : '') +
            '" data-support-order-action="' + choice[0] +
            '" aria-pressed="' + (s.action === choice[0]) + '"' +
            (choice[2] && !s.busy ? '' : ' disabled') + '><strong>' +
            esc(t(choice[1])) + '</strong></button>';
        }).join('') + '</div>';
    if (!reassignable) {
      html += '<p class="sub">' + esc(t('supportOrder.reassignBlocked')) +
        '</p>';
    }
    if (s.action === 'reassign') {
      html += '<label class="field"><span>' +
        esc(t('supportOrder.captainSearch')) +
        '</span><input id="supportOrderCaptainQuery" type="search" ' +
        'maxlength="100" value="' + esc(s.captainQuery) +
        '" placeholder="' + esc(t('supportOrder.captainHint')) +
        '"></label>' +
        '<button class="ghost-btn" type="button" ' +
        'id="supportOrderFindCaptain"' +
        (s.searchLoading || s.busy ? ' disabled' : '') + '>' +
        esc(t(s.searchLoading ? 'supportOrder.searching'
          : 'supportOrder.findCaptain')) + '</button>';
      var cState = pickState({
        error: Boolean(s.searchError) && !s.captains,
        loading: s.searchLoading && !s.captains,
        empty: Boolean(s.searched && s.captains && !s.captains.length),
      });
      if (cState === 'loading') {
        html += loadingCard('supportOrder.searching', false);
      } else if (cState === 'error') {
        html += errorCard(s.searchError, 'supportOrderCaptainRetry');
      } else if (cState === 'empty') {
        html += '<div class="state-card"><p>' +
          esc(t('supportOrder.noCaptain')) + '</p></div>';
      } else if (s.captains && s.captains.length) {
        if (s.searchLoading) {
          html += '<p class="preview-note" role="status">' +
            esc(t('supportOrder.searching')) + '</p>';
        }
        if (s.searchError) {
          html += '<p class="preview-note" role="alert">' +
            esc(t(s.searchError)) + ' ' +
            esc(t('supportUser.stale')) + '</p>' +
            '<button class="ghost-btn" type="button" ' +
            'id="supportOrderCaptainRetry">' +
            esc(t('action.retry')) + '</button>';
        }
        html += '<div class="orders-list">' + s.captains.map(function (c) {
          var picked = s.captain && String(s.captain.id) === String(c.id);
          return '<button type="button" class="order-card ' +
            'support-user-row' + (picked ? ' picked' : '') +
            '" data-support-order-captain="' + esc(c.id) +
            '" aria-pressed="' + Boolean(picked) + '">' +
            '<span class="order-card-top"><strong>' + esc(c.name) +
            '</strong></span></button>';
        }).join('') + '</div>';
      }
      if (s.captain) {
        html += '<p class="sub">' + esc(t('supportOrder.newCaptain')) +
          ': ' + esc(s.captain.name) + '</p>';
      }
    }
    html += '<label class="field"><span>' + esc(t('supportOrder.reason')) +
      '</span><input id="supportOrderReason" maxlength="500" value="' +
      esc(s.reason) + '" placeholder="' +
      esc(t('supportOrder.reasonHint')) + '"></label>';
    if (s.confirm) {
      html += '<div class="state-card support-user-confirm">' +
        '<p><strong>' + esc(t('supportOrder.confirmTitle')) +
        '</strong></p><p>' +
        esc(t(s.action === 'cancel' ? 'work.cancel'
          : 'supportOrder.reassign')) + ' — ' +
        esc(t(statusKey(order.status))) +
        (s.action === 'reassign' && s.captain
          ? ' — ' + esc(s.captain.name) : '') + '</p><p>' +
        esc(s.reason.trim()) + '</p>' + supportOrderMoneyHtml(order) +
        '<div class="offer-actions">' +
        '<button class="big-btn" type="button" id="supportOrderConfirm"' +
        (s.busy ? ' disabled' : '') + '>' +
        esc(t(s.busy ? 'supportOrder.working'
          : s.action === 'cancel' ? 'supportOrder.confirmCancel'
          : 'supportOrder.confirmReassign')) + '</button>' +
        '<button class="ghost-btn" type="button" id="supportOrderBack"' +
        (s.busy ? ' disabled' : '') + '>' +
        esc(t('supportOrder.back')) + '</button></div></div>';
    } else {
      html += '<button class="big-btn" type="button" ' +
        'id="supportOrderReview"' + (s.busy ? ' disabled' : '') + '>' +
        esc(t('supportOrder.review')) + '</button>';
    }
    return html + '</section>';
  }
  function searchSupportOrderCaptains() {
    var s = supportOrderState;
    if (s.searchLoading || s.busy) return;
    syncSupportOrderInputs();
    var query = String(s.captainQuery || '').trim();
    if (!query) {
      s.notice = 'supportOrder.needCaptainName';
      renderChat();
      return;
    }
    s.searchLoading = true;
    s.searchError = '';
    s.notice = '';
    renderChat();
    api('/api/admin/power/overview?section=users&usersLimit=20&usersQuery=' +
      encodeURIComponent(query)).then(function (data) {
      s.searchLoading = false;
      if (!data || !Array.isArray(data.users)) {
        throw new Error('support-order-captain-search');
      }
      s.searched = true;
      /* Contact data is stripped before state; only verified active
         captains are offered, and the server re-checks eligibility. */
      s.captains = data.users.map(cleanSupportUser).filter(function (u) {
        return u && (u.role === 'captain' ||
          (u.grantedRoles || []).indexOf('captain') !== -1) &&
          u.verificationStatus === 'verified' && u.status === 'active';
      });
      if (s.captain && !s.captains.some(function (c) {
        return String(c.id) === String(s.captain.id);
      })) s.captain = null;
      renderChat();
    }).catch(function (err) {
      s.searchLoading = false;
      s.searchError = supportOrderErrorKey(err,
        'supportUser.failed');
      renderChat();
    });
  }
  function runSupportOrderAction() {
    var s = supportOrderState;
    var thread = chatState.thread;
    if (s.busy || !thread || !thread.orderId) return;
    syncSupportOrderInputs();
    var action = s.action;
    var orderId = thread.orderId;
    var body = { action: action, reason: String(s.reason || '').trim() };
    if (action === 'reassign') body.captainId = s.captain && s.captain.id;
    s.busy = true;
    s.notice = '';
    renderChat();
    var finish = function (order, doneKey) {
      s.busy = false;
      s.confirm = false;
      s.reason = '';
      s.captain = null;
      s.notice = doneKey;
      if (order) chatState.threadOrder = cleanSupportOrder(order);
      renderChat();
      loadChatThread(chatState.threadId, false);
      loadChatList();
    };
    api('/api/admin/power/orders/' + encodeURIComponent(orderId) +
      '/action', { method: 'POST', body: body }).then(function (data) {
      finish(data && data.order,
        action === 'cancel' ? 'supportOrder.cancelDone'
          : 'supportOrder.reassignDone');
    }).catch(function (err) {
      if (err && err.status >= 400 && err.status < 500) {
        s.busy = false;
        s.confirm = false;
        s.notice = supportOrderErrorKey(err, 'supportOrder.failed');
        renderChat();
        loadChatThread(chatState.threadId, false);
        return;
      }
      /* Unknown outcome: re-read before claiming anything. A cancel is
         proven by the cancelled status; a reassign is never claimed
         from the limited order view alone. */
      api('/api/support/threads/' +
        encodeURIComponent(chatState.threadId) + '?limit=100')
        .then(function (data) {
          var order = cleanSupportOrder(data && data.order);
          if (order) chatState.threadOrder = order;
          if (action === 'cancel' && order &&
              order.status === 'cancelled') {
            finish(order, 'supportOrder.cancelDone');
            return;
          }
          s.busy = false;
          s.confirm = false;
          s.notice = 'supportOrder.unknown';
          renderChat();
        }).catch(function () {
          s.busy = false;
          s.confirm = false;
          s.notice = supportOrderErrorKey(err, 'supportOrder.unknown');
          renderChat();
        });
    });
  }
  function bindSupportOrderPanel() {
    var s = supportOrderState;
    var reload = chatRegion.querySelector('#supportOrderReload');
    if (reload) reload.addEventListener('click', function () {
      loadChatThread(chatState.threadId, true);
    });
    chatRegion.querySelectorAll('[data-support-order-action]')
      .forEach(function (el) {
        el.addEventListener('click', function () {
          syncSupportOrderInputs();
          s.action = el.getAttribute('data-support-order-action');
          s.confirm = false;
          s.notice = '';
          renderChat();
        });
      });
    var find = chatRegion.querySelector('#supportOrderFindCaptain');
    if (find) find.addEventListener('click', searchSupportOrderCaptains);
    var retry = chatRegion.querySelector('#supportOrderCaptainRetry');
    if (retry) retry.addEventListener('click', searchSupportOrderCaptains);
    chatRegion.querySelectorAll('[data-support-order-captain]')
      .forEach(function (el) {
        el.addEventListener('click', function () {
          syncSupportOrderInputs();
          var id = el.getAttribute('data-support-order-captain');
          s.captain = (s.captains || []).filter(function (c) {
            return String(c.id) === String(id);
          })[0] || null;
          s.confirm = false;
          renderChat();
        });
      });
    var reason = chatRegion.querySelector('#supportOrderReason');
    if (reason) reason.addEventListener('input', function () {
      s.reason = reason.value;
    });
    var query = chatRegion.querySelector('#supportOrderCaptainQuery');
    if (query) query.addEventListener('input', function () {
      s.captainQuery = query.value;
    });
    var review = chatRegion.querySelector('#supportOrderReview');
    if (review) review.addEventListener('click', function () {
      syncSupportOrderInputs();
      if (String(s.reason || '').trim().length < 3) {
        s.notice = 'supportOrder.needReason';
      } else if (s.action === 'reassign' && !s.captain) {
        s.notice = 'supportOrder.needCaptain';
      } else {
        s.notice = '';
        s.confirm = true;
      }
      renderChat();
    });
    var back = chatRegion.querySelector('#supportOrderBack');
    if (back) back.addEventListener('click', function () {
      syncSupportOrderInputs();
      s.confirm = false;
      renderChat();
    });
    var confirm = chatRegion.querySelector('#supportOrderConfirm');
    if (confirm) confirm.addEventListener('click', runSupportOrderAction);
  }
  function resetSupportUserState() {
    supportUserState = {
      ownerId: '', query: '', searched: false, loading: false,
      error: '', offline: false, rows: null, selected: null,
      message: '', banHours: 24, banReason: '', confirmBan: false,
      busy: '', notice: '',
    };
  }
  function cleanSupportUser(user) {
    if (!user || !user.id) return null;
    return {
      id: user.id, name: user.name || '', role: user.role || 'customer',
      status: user.status || '', activeRole: user.activeRole || '',
      grantedRoles: Array.isArray(user.grantedRoles) ? user.grantedRoles : [],
      banUntil: user.banUntil || null,
      verificationStatus: user.verificationStatus || '',
    };
  }
  function canUseSupportUserPanel() {
    return isStaff() && hasCap('dashboard.view') &&
      (hasCap('users.view_limited') || hasCap('users.view')) &&
      (hasCap('support.contact') || hasCap('users.ban'));
  }
  function supportUserBlocked(user) {
    if (!user || !currentUser) return 'supportUser.pick';
    if (String(user.id) === String(currentUser.id)) return 'supportUser.self';
    var roles = [user.role, user.activeRole].concat(user.grantedRoles || []);
    if (currentUser.role === 'support' && roles.some(function (role) {
      return ['support', 'admin', 'developer'].indexOf(role) !== -1;
    })) return 'supportUser.teamOnly';
    return '';
  }
  function supportUserErrorKey(err, fallback) {
    if (err && err.status === 403) return 'supportUser.notAllowed';
    if (err && err.status === 404) return 'supportUser.notFound';
    if (err && err.status === 429) return 'supportUser.tooMany';
    if (!navigator.onLine || (err && err.code === 'offline')) {
      return 'supportUser.offline';
    }
    return fallback;
  }
  function syncSupportUserInputs() {
    var query = chatRegion.querySelector('#supportUserQuery');
    if (query) supportUserState.query = query.value;
    var message = chatRegion.querySelector('#supportUserMessage');
    if (message) supportUserState.message = message.value;
    var reason = chatRegion.querySelector('#supportUserBanReason');
    if (reason) supportUserState.banReason = reason.value;
  }
  function supportBanLabel(hours) {
    return hours === 168 ? 'admin.banWeek'
      : hours === 720 ? 'admin.banMonth' : 'admin.banDay';
  }
  function supportUserLine(user) {
    return esc(roleLabel(user)) + ' — ' + esc(t(userStatusKey(user.status))) +
      (user.banUntil
        ? ' — ' + esc(t('supportUser.banUntil')) + ' ' +
          esc(formatWhen(user.banUntil))
        : '');
  }
  function supportUserPanelHtml() {
    if (!canUseSupportUserPanel()) return '';
    var ownerId = currentUser ? String(currentUser.id) : '';
    if (supportUserState.ownerId !== ownerId) {
      resetSupportUserState();
      supportUserState.ownerId = ownerId;
    }
    var s = supportUserState;
    var html = '<section class="state-card support-user-card">' +
      '<h2>' + esc(t('supportUser.title')) + '</h2>' +
      '<p class="sub">' + esc(t('supportUser.sub')) + '</p>' +
      '<details class="faq"><summary>' + esc(t('supportUser.helpQ')) +
      '</summary><p>' + esc(t('supportUser.helpA')) + '</p><p>' +
      esc(t('supportUser.helpB')) + '</p><p>' +
      esc(t('supportUser.helpC')) + '</p></details>';
    if (s.notice) {
      html += '<p class="preview-note" role="status">' +
        esc(t(s.notice)) + '</p>';
    }
    html += '<label class="field"><span>' + esc(t('supportUser.search')) +
      '</span><input id="supportUserQuery" type="search" maxlength="100" value="' +
      esc(s.query) + '" placeholder="' + esc(t('supportUser.searchHint')) +
      '"></label>' +
      '<button class="big-btn" type="button" id="supportUserFind"' +
      (s.loading || s.busy ? ' disabled' : '') + '>' +
      esc(t(s.loading ? 'supportUser.loading' : 'supportUser.find')) +
      '</button>';
    var state = pickState({
      error: Boolean(s.error) && !s.rows,
      loading: s.loading && !s.rows,
      empty: Boolean(s.searched && s.rows && !s.rows.length),
    });
    if (state === 'loading') html += loadingCard('supportUser.loading', false);
    else if (state === 'error') html += errorCard(s.error, 'supportUserRetry');
    else if (state === 'empty') {
      html += '<div class="state-card"><p>' +
        esc(t('supportUser.empty')) + '</p></div>';
    } else if (s.rows && s.rows.length) {
      if (s.loading) {
        html += '<p class="preview-note" role="status">' +
          esc(t('supportUser.loading')) + '</p>';
      }
      if (s.error) {
        html += '<p class="preview-note" role="alert">' +
          esc(t(s.error)) + ' ' + esc(t('supportUser.stale')) + '</p>' +
          '<button class="ghost-btn" type="button" id="supportUserRetry">' +
          esc(t('action.retry')) + '</button>';
      }
      html += '<div class="orders-list">' + s.rows.map(function (user) {
        var picked = s.selected && String(s.selected.id) === String(user.id);
        return '<button type="button" class="order-card support-user-row' +
          (picked ? ' picked' : '') + '" data-support-user="' +
          esc(user.id) + '" aria-pressed="' + Boolean(picked) + '">' +
          '<span class="order-card-top"><strong>' + esc(user.name) +
          '</strong></span><span class="order-card-sub">' +
          supportUserLine(user) + '</span></button>';
      }).join('') + '</div>';
    }
    if (!s.selected) return html + '</section>';
    var user = s.selected;
    var blocked = supportUserBlocked(user);
    html += '<section class="support-user-picked"><h3>' +
      esc(t('supportUser.selected')) + ': ' + esc(user.name) + '</h3>' +
      '<p class="sub">' + supportUserLine(user) + '</p>';
    if (blocked) {
      html += '<p class="preview-note">' + esc(t(blocked)) + '</p>';
    } else {
      if (hasCap('support.contact')) {
        html += '<label class="field"><span>' +
          esc(t('supportUser.message')) + '</span>' +
          '<textarea id="supportUserMessage" rows="3" maxlength="4000" ' +
          'placeholder="' + esc(t('supportUser.messageHint')) + '">' +
          esc(s.message) + '</textarea></label>' +
          '<p class="hint-line">' + esc(t('chat.noSecrets')) + '</p>' +
          '<button class="big-btn" type="button" id="supportUserSend"' +
          (s.busy ? ' disabled' : '') + '>' +
          esc(t(s.busy === 'send' ? 'supportUser.sending'
            : 'supportUser.send')) + '</button>';
      }
      if (hasCap('users.ban')) {
        html += '<h3>' + esc(t('supportUser.banTitle')) + '</h3>' +
          '<div class="choice-grid">' + [24, 168, 720].map(function (hours) {
            return '<button type="button" class="choice' +
              (s.banHours === hours ? ' active' : '') +
              '" data-support-ban-hours="' + hours + '" aria-pressed="' +
              (s.banHours === hours) + '"><strong>' +
              esc(t(supportBanLabel(hours))) + '</strong></button>';
          }).join('') + '</div>' +
          '<label class="field"><span>' + esc(t('supportUser.banReason')) +
          '</span><input id="supportUserBanReason" maxlength="500" value="' +
          esc(s.banReason) + '" placeholder="' +
          esc(t('supportUser.banReasonHint')) + '"></label>';
        if (s.confirmBan) {
          html += '<div class="state-card support-user-confirm">' +
            '<p><strong>' + esc(t('supportUser.banConfirmTitle')) +
            '</strong></p><p>' + esc(user.name) + ' — ' +
            esc(t(supportBanLabel(s.banHours))) + ' — ' +
            esc(s.banReason.trim()) + '</p><p class="sub">' +
            esc(t('supportUser.banConfirmSub')) + '</p>' +
            '<div class="offer-actions">' +
            '<button class="big-btn" type="button" id="supportUserBanConfirm"' +
            (s.busy ? ' disabled' : '') + '>' +
            esc(t(s.busy === 'ban' ? 'supportUser.banning'
              : 'supportUser.banConfirm')) + '</button>' +
            '<button class="ghost-btn" type="button" id="supportUserBanBack"' +
            (s.busy ? ' disabled' : '') + '>' +
            esc(t('supportUser.banBack')) + '</button></div></div>';
        } else {
          html += '<button class="ghost-btn" type="button" ' +
            'id="supportUserBanReview"' + (s.busy ? ' disabled' : '') +
            '>' + esc(t('supportUser.banReview')) + '</button>';
        }
      }
    }
    return html + '</section></section>';
  }
  function searchSupportUsers() {
    var s = supportUserState;
    if (s.loading || s.busy) return;
    syncSupportUserInputs();
    var query = String(s.query || '').trim();
    if (!query) {
      s.notice = 'supportUser.needName';
      renderChat();
      return;
    }
    s.loading = true;
    s.error = '';
    s.notice = '';
    renderChat();
    api('/api/admin/power/overview?section=users&usersLimit=20&usersQuery=' +
      encodeURIComponent(query)).then(function (data) {
      s.loading = false;
      if (!data || !Array.isArray(data.users)) {
        throw new Error('support-user-search');
      }
      s.rows = data.users.map(cleanSupportUser).filter(Boolean);
      s.searched = true;
      s.error = '';
      if (s.selected) {
        s.selected = s.rows.filter(function (user) {
          return String(user.id) === String(s.selected.id);
        })[0] || null;
        if (!s.selected) {
          s.message = ''; s.banReason = ''; s.confirmBan = false;
        }
      }
      renderChat();
    }).catch(function (err) {
      s.loading = false;
      if (err && err.status === 401) { openAuth('chat'); return; }
      if (err && err.status === 403) {
        s.rows = null; s.selected = null; s.searched = false;
      }
      s.error = supportUserErrorKey(err, 'supportUser.failed');
      renderChat();
    });
  }
  function sendSupportUserMessage() {
    var s = supportUserState;
    if (s.busy || !s.selected) return;
    syncSupportUserInputs();
    var message = String(s.message || '').trim();
    if (message.length < 2) {
      s.notice = 'supportUser.needMessage';
      renderChat();
      return;
    }
    if (secretLike(message)) {
      s.notice = 'chat.secretBlocked';
      renderChat();
      return;
    }
    var targetId = s.selected.id;
    var subject = t('supportUser.subject');
    s.busy = 'send';
    s.notice = '';
    renderChat();
    api('/api/support/threads', { method: 'POST', body: {
      userId: targetId, subject: subject, body: message,
      category: 'general',
    } }).then(function (data) {
      s.busy = '';
      s.message = '';
      var threadId = data && data.thread && data.thread.id;
      if (threadId) {
        chatState.pending = [];
        chatState.messages = null;
        chatState.thread = null;
        loadChatThread(threadId, true);
        if (!chatState.staffUsers) loadStaffUsers();
      } else {
        s.notice = 'supportUser.sendFailed';
        renderChat();
      }
      loadChatList();
    }).catch(function (err) {
      var unknown = !err || !err.status || err.status >= 500;
      var check = unknown
        ? api('/api/support/threads?limit=50')
        : Promise.reject(err);
      check.then(function (data) {
        var landed = ((data && data.threads) || []).filter(function (row) {
          return row.subject === subject && row.lastMessage === message &&
            String(row.assignedTo) === String(currentUser && currentUser.id) &&
            row.user && s.selected && row.user.name === s.selected.name;
        })[0];
        if (!landed) throw new Error('not-landed');
        s.busy = '';
        s.message = '';
        chatState.pending = [];
        chatState.messages = null;
        chatState.thread = null;
        loadChatThread(landed.id, true);
        loadChatList();
      }).catch(function () {
        s.busy = '';
        if (err && err.status === 401) { openAuth('chat'); return; }
        s.notice = supportUserErrorKey(err, 'supportUser.sendFailed');
        renderChat();
      });
    });
  }
  function banSupportUser() {
    var s = supportUserState;
    if (s.busy || !s.selected) return;
    syncSupportUserInputs();
    var reason = String(s.banReason || '').trim();
    if (reason.length < 3) {
      s.confirmBan = false;
      s.notice = 'supportUser.needReason';
      renderChat();
      return;
    }
    var targetId = s.selected.id;
    var beforeBanUntil = s.selected.banUntil || '';
    s.busy = 'ban';
    s.notice = '';
    renderChat();
    api('/api/admin/power/users/' + encodeURIComponent(targetId) + '/action',
      { method: 'POST', body: {
        action: 'ban', durationHours: s.banHours, reason: reason,
      } }).then(function (data) {
      s.busy = '';
      s.confirmBan = false;
      s.banReason = '';
      var updated = cleanSupportUser(data && data.user);
      if (updated) {
        s.selected = updated;
        if (s.rows) {
          s.rows = s.rows.map(function (user) {
            return String(user.id) === String(updated.id) ? updated : user;
          });
        }
      }
      s.notice = 'supportUser.banDone';
      renderChat();
    }).catch(function (err) {
      var unknown = !err || !err.status || err.status >= 500;
      var check = unknown
        ? api('/api/admin/power/overview?section=users&usersLimit=20&usersQuery=' +
            encodeURIComponent(targetId))
        : Promise.reject(err);
      check.then(function (data) {
        var found = ((data && data.users) || []).map(cleanSupportUser)
          .filter(function (user) {
            return user && String(user.id) === String(targetId);
          })[0];
        if (!found || found.status !== 'suspended' || !found.banUntil ||
            found.banUntil === beforeBanUntil) {
          throw new Error('not-landed');
        }
        s.busy = '';
        s.confirmBan = false;
        s.banReason = '';
        s.selected = found;
        if (s.rows) {
          s.rows = s.rows.map(function (user) {
            return String(user.id) === String(found.id) ? found : user;
          });
        }
        s.notice = 'supportUser.banDone';
        renderChat();
      }).catch(function () {
        s.busy = '';
        if (err && err.status === 401) { openAuth('chat'); return; }
        s.notice = supportUserErrorKey(err, 'supportUser.banFailed');
        renderChat();
      });
    });
  }
  function bindSupportUserPanel() {
    var s = supportUserState;
    var query = chatRegion.querySelector('#supportUserQuery');
    if (query) {
      query.addEventListener('input', function () { s.query = query.value; });
      query.addEventListener('keydown', function (event) {
        if (event.key === 'Enter') {
          event.preventDefault();
          searchSupportUsers();
        }
      });
    }
    var find = chatRegion.querySelector('#supportUserFind');
    if (find) find.addEventListener('click', searchSupportUsers);
    var retry = chatRegion.querySelector('#supportUserRetry');
    if (retry) retry.addEventListener('click', searchSupportUsers);
    chatRegion.querySelectorAll('[data-support-user]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncSupportUserInputs();
        var picked = (s.rows || []).filter(function (user) {
          return String(user.id) === el.getAttribute('data-support-user');
        })[0];
        if (!picked) return;
        if (!s.selected || String(s.selected.id) !== String(picked.id)) {
          s.message = ''; s.banReason = ''; s.confirmBan = false;
        }
        s.selected = picked;
        s.notice = '';
        renderChat();
      });
    });
    var message = chatRegion.querySelector('#supportUserMessage');
    if (message) message.addEventListener('input', function () {
      s.message = message.value;
    });
    var send = chatRegion.querySelector('#supportUserSend');
    if (send) send.addEventListener('click', sendSupportUserMessage);
    chatRegion.querySelectorAll('[data-support-ban-hours]')
      .forEach(function (el) {
        el.addEventListener('click', function () {
          syncSupportUserInputs();
          s.banHours = Number(el.getAttribute('data-support-ban-hours'));
          s.confirmBan = false;
          renderChat();
        });
      });
    var reason = chatRegion.querySelector('#supportUserBanReason');
    if (reason) reason.addEventListener('input', function () {
      s.banReason = reason.value;
    });
    var review = chatRegion.querySelector('#supportUserBanReview');
    if (review) review.addEventListener('click', function () {
      syncSupportUserInputs();
      if (String(s.banReason || '').trim().length < 3) {
        s.notice = 'supportUser.needReason';
      } else {
        s.notice = '';
        s.confirmBan = true;
      }
      renderChat();
    });
    var back = chatRegion.querySelector('#supportUserBanBack');
    if (back) back.addEventListener('click', function () {
      syncSupportUserInputs();
      s.confirmBan = false;
      renderChat();
    });
    var confirm = chatRegion.querySelector('#supportUserBanConfirm');
    if (confirm) confirm.addEventListener('click', banSupportUser);
  }
  function renderChat() {
    var s = chatState;
    var staff = isStaff();
    var html = '<div class="order-head"><div><h1>' + esc(t('chat.title')) + '</h1>' +
      '<small>' + esc(t(staff ? 'chat.staffSubtitle' : 'chat.subtitle')) +
      '</small></div><button class="ghost-btn small" type="button" id="chatRefresh">' +
      esc(t('chat.refresh')) + '</button></div>';
    if (s.notice) html += '<p class="preview-note" role="status">' + esc(t(s.notice)) + '</p>';
    if (s.threadId) {
      var thread = s.thread;
      html += '<button class="ghost-btn small" type="button" id="chatBack">' +
        esc(t('chat.backList')) + '</button>';
      if (thread) {
        html += '<div class="state-card"><p><strong>' + esc(thread.subject || '') +
          '</strong></p><p class="sub">' + esc(t(threadStatusKey(thread.status))) +
          (thread.orderId ? ' — ' + esc(t('chat.aboutOrderLine')) : '') +
          (staff && thread.user && thread.user.name
            ? ' — ' + esc(thread.user.name) : '') +
          (staff ? ' — ' + esc(thread.assigneeName
            ? t('chat.assignee') + ' ' + thread.assigneeName
            : t('chat.unassigned')) : '') + '</p></div>';
      }
      var tState = pickState({
        error: Boolean(s.threadError) && !s.messages,
        loading: s.threadLoading && !s.messages,
      });
      if (tState === 'loading') html += loadingCard('chat.loadingThread', false);
      else if (tState === 'error') html += errorCard(s.threadError, 'chatThreadRetry');
      else if (s.messages) {
        if (s.offline) html += '<p class="preview-note">' + esc(t('chat.offlineKeep')) + '</p>';
        if (thread && thread.status === 'resolved') {
          html += '<p class="preview-note">' + esc(t('chat.resolved')) + '</p>';
        }
        html += '<div class="chat-messages">' + s.messages.map(function (m) {
          var who = m.internal ? t('chat.internalNote')
            : m.mine ? t('chat.you')
            : ['support', 'admin', 'developer'].indexOf(m.senderRole) !== -1
              ? t('chat.team') : t('chat.customer');
          return '<div class="chat-bubble' + (m.mine ? ' mine' : '') +
            (m.internal ? ' internal' : '') + '"><small>' + esc(who) + ' — ' +
            esc(formatWhen(m.createdAt)) + '</small><p>' + esc(m.body) + '</p></div>';
        }).join('') + s.pending.map(function (p) {
          return '<div class="chat-bubble mine pending' +
            (p.internal ? ' internal' : '') + '"><small>' + esc(t('chat.you')) +
            ' — ' + esc(t(p.failed ? 'chat.failedMark' : 'chat.sending')) +
            '</small><p>' + esc(p.body) + '</p>' +
            (p.failed
              ? '<button class="ghost-btn small" type="button" data-chat-retry="' +
                esc(p.clientId) + '">' + esc(t('chat.retrySend')) + '</button>'
              : '') + '</div>';
        }).join('') + '</div>';
      }
      html += chatToolsHtml();
      html += supportOrderPanelHtml();
      html += chatComposerHtml();
    } else {
      if (staff) html += supportUserPanelHtml();
      html += '<label class="field"><span>' + esc(t('chat.search')) + '</span>' +
        '<input id="chatSearch" type="search" value="' + esc(s.query) +
        '" placeholder="' + esc(t('chat.searchHint')) + '"></label>';
      html += '<div class="fare-chips" role="group">' +
        [['all', 'chat.filterAll'], ['waitingUs', 'chat.filterWaitingUs'],
         ['waitingThem', 'chat.filterWaitingThem'], ['done', 'chat.filterDone']]
        .map(function (f) {
          return '<button type="button" class="chip' +
            (s.filter === f[0] ? ' active' : '') + '" data-chat-filter="' + f[0] +
            '" aria-pressed="' + (s.filter === f[0]) + '">' + esc(t(f[1])) + '</button>';
        }).join('') + '</div>';
      var state = pickState({
        error: Boolean(s.error) && !s.rows,
        loading: s.loading && !s.rows,
        empty: Boolean(s.rows && !s.rows.length),
      });
      if (state === 'loading') html += loadingCard('chat.loading', s.slow);
      else if (state === 'error') html += errorCard(s.error, 'chatRetry');
      else if (state === 'empty') {
        html += '<div class="state-card"><p><strong>' +
          esc(t(staff ? 'chat.staffEmptyTitle' : 'chat.emptyTitle')) +
          '</strong></p><p class="sub">' +
          esc(t(staff ? 'chat.staffEmptySub' : 'chat.emptySub')) + '</p></div>';
      } else if (s.rows) {
        if (s.offline) html += '<p class="preview-note">' + esc(t('chat.offline')) + '</p>';
        var visible = s.rows.filter(function (row) {
          return (s.filter === 'all' || threadBucket(row) === s.filter) &&
            chatSearchMatch(row, s.query);
        });
        html += visible.length
          ? '<div class="orders-list">' + visible.map(function (row) {
              return '<button type="button" class="order-card" data-chat-thread="' +
                esc(row.id) + '"><span class="order-card-top"><strong>' +
                esc(row.subject || '') + '</strong><span class="status-chip">' +
                esc(t(threadStatusKey(row.status))) + '</span></span>' +
                '<span class="order-card-sub">' + esc(row.lastMessage || '') + '</span>' +
                '<span class="order-card-sub">' +
                esc(staff && row.user && row.user.name ? row.user.name + ' — ' : '') +
                esc(formatWhen(row.lastMessageAt || row.updatedAt)) +
                (Number(row.unread || 0) > 0
                  ? ' — ' + esc(t('chat.unread')) : '') +
                '</span></button>';
            }).join('') + '</div>'
          : '<div class="state-card"><p>' + esc(t('chat.noSearch')) + '</p></div>';
      }
      if (!staff || s.orderId) {
        html += '<section class="state-card support-card"><h2>' +
          esc(t('chat.newMessage')) + '</h2><p class="sub">' +
          esc(t('chat.newHint')) + '</p>' + chatComposerHtml() + '</section>';
      }
    }
    chatRegion.innerHTML = html;
    bindChat();
  }
  function syncChatInputs() {
    syncSupportUserInputs();
    syncSupportOrderInputs();
    var draft = chatRegion.querySelector('#chatDraft');
    if (draft) chatState.draft = draft.value;
    var internal = chatRegion.querySelector('#chatInternal');
    if (internal) chatState.internal = internal.checked;
    var transfer = chatRegion.querySelector('#chatTransferTo');
    if (transfer) chatState.transferTo = transfer.value;
    var escReason = chatRegion.querySelector('#chatEscalateReason');
    if (escReason) chatState.escalateReason = escReason.value;
    var pct = chatRegion.querySelector('#chatFeePercent');
    if (pct) chatState.feePercent = pct.value;
    var feeReason = chatRegion.querySelector('#chatFeeReason');
    if (feeReason) chatState.feeReason = feeReason.value;
    var note = chatRegion.querySelector('#chatManagerNote');
    if (note) chatState.managerNote = note.value;
  }
  function bindChat() {
    var refresh = chatRegion.querySelector('#chatRefresh');
    if (refresh) refresh.addEventListener('click', function () {
      if (chatState.threadId) loadChatThread(chatState.threadId, true);
      loadChatList();
    });
    var retry = chatRegion.querySelector('#chatRetry');
    if (retry) retry.addEventListener('click', loadChatList);
    var threadRetry = chatRegion.querySelector('#chatThreadRetry');
    if (threadRetry) threadRetry.addEventListener('click', function () {
      loadChatThread(chatState.threadId, true);
    });
    var back = chatRegion.querySelector('#chatBack');
    if (back) back.addEventListener('click', function () {
      chatState.threadId = '';
      chatState.thread = null;
      chatState.threadOrder = null;
      chatState.messages = null;
      chatState.pending = [];
      chatState.internal = false;
      stopChatPoll();
      renderChat();
      loadChatList();
    });
    var search = chatRegion.querySelector('#chatSearch');
    if (search) search.addEventListener('input', function () {
      chatState.query = search.value;
      var pos = search.selectionStart;
      renderChat();
      var again = chatRegion.querySelector('#chatSearch');
      if (again) { again.focus(); again.setSelectionRange(pos, pos); }
    });
    chatRegion.querySelectorAll('[data-chat-filter]').forEach(function (el) {
      el.addEventListener('click', function () {
        chatState.filter = el.getAttribute('data-chat-filter');
        renderChat();
      });
    });
    chatRegion.querySelectorAll('[data-chat-thread]').forEach(function (el) {
      el.addEventListener('click', function () {
        chatState.pending = [];
        chatState.messages = null;
        chatState.thread = null;
        loadChatThread(el.getAttribute('data-chat-thread'), true);
        if (isStaff() && !chatState.staffUsers) loadStaffUsers();
      });
    });
    var draft = chatRegion.querySelector('#chatDraft');
    if (draft) draft.addEventListener('input', function () { chatState.draft = draft.value; });
    var internal = chatRegion.querySelector('#chatInternal');
    if (internal) internal.addEventListener('change', function () {
      syncChatInputs();
      renderChat();
    });
    var composer = chatRegion.querySelector('#chatComposer');
    if (composer) composer.addEventListener('submit', function (event) {
      event.preventDefault();
      syncChatInputs();
      sendChatMessage(null);
    });
    chatRegion.querySelectorAll('[data-chat-retry]').forEach(function (el) {
      el.addEventListener('click', function () {
        var pending = chatState.pending.filter(function (p) {
          return p.clientId === el.getAttribute('data-chat-retry');
        })[0];
        if (pending) sendChatMessage(pending);
      });
    });
    var newAfterClose = chatRegion.querySelector('#chatNewAfterClose');
    if (newAfterClose) newAfterClose.addEventListener('click', function () {
      chatState.threadId = '';
      chatState.thread = null;
      chatState.messages = null;
      renderChat();
    });
    bindSupportUserPanel();
    bindSupportOrderPanel();
    bindChatTools();
  }
  function loadStaffUsers() {
    return api('/api/admin/power/overview?section=support').then(function (data) {
      chatState.staffUsers = (data && data.users) || [];
      if (!chatRegion.hidden && chatState.threadId) renderChat();
    }).catch(function () { chatState.staffUsers = []; });
  }
  function chatAction(path, body, doneKey, failKey) {
    if (chatState.busy) return;
    syncChatInputs();
    chatState.busy = 'tool';
    chatState.notice = '';
    renderChat();
    api(path, { method: 'POST', body: body || {} }).then(function (data) {
      chatState.busy = '';
      chatState.notice = doneKey;
      if (data && data.thread) chatState.thread = data.thread;
      renderChat();
      loadChatThread(chatState.threadId, false);
      loadChatList();
    }).catch(function () {
      chatState.busy = '';
      chatState.notice = failKey;
      renderChat();
    });
  }
  function bindChatTools() {
    var id = chatState.threadId;
    if (!id) return;
    var base = '/api/support/threads/' + encodeURIComponent(id);
    var claim = chatRegion.querySelector('#chatClaim');
    if (claim) claim.addEventListener('click', function () {
      chatAction(base + '/claim', {}, 'chat.claimed', 'chat.claimFailed');
    });
    var transfer = chatRegion.querySelector('#chatTransfer');
    if (transfer) transfer.addEventListener('click', function () {
      syncChatInputs();
      if (!chatState.transferTo) {
        chatState.notice = 'chat.transferPick';
        renderChat();
        return;
      }
      chatAction(base + '/transfer', { assigneeId: chatState.transferTo },
        'chat.transferred', 'chat.transferFailed');
    });
    chatRegion.querySelectorAll('[data-chat-status]').forEach(function (el) {
      el.addEventListener('click', function () {
        chatAction(base + '/status', { status: el.getAttribute('data-chat-status') },
          'chat.statusSaved', 'chat.statusFailed');
      });
    });
    var escalate = chatRegion.querySelector('#chatEscalate');
    if (escalate) escalate.addEventListener('click', function () {
      syncChatInputs();
      if (String(chatState.escalateReason).trim().length < 3) {
        chatState.notice = 'chat.needEscalateReason';
        renderChat();
        return;
      }
      chatAction(base + '/escalate', { reason: chatState.escalateReason.trim() },
        'chat.escalated', 'chat.escalateFailed');
    });
    var previewBtn = chatRegion.querySelector('#chatFeePreviewBtn');
    if (previewBtn) previewBtn.addEventListener('click', function () {
      feePreview(chatState.thread.orderId, chatState, 'chat');
    });
    var applyBtn = chatRegion.querySelector('#chatFeeApply');
    if (applyBtn) applyBtn.addEventListener('click', function () {
      feeApply(chatState.thread.orderId, chatState, 'chat');
    });
  }
  function feeBody(state) {
    return {
      mode: state.feeMode || 'percent',
      percent: Number(state.feePercent),
      amount: state.feeMode === 'reduce' ? Number(state.feeAmount) : undefined,
    };
  }
  function feePreview(orderId, state, where) {
    syncChatInputs();
    if (where === 'admin') syncAdminInputs();
    api('/api/admin/power/orders/' + encodeURIComponent(orderId) +
      '/fee-adjustment/preview', { method: 'POST', body: feeBody(state) })
      .then(function (data) {
        state.feePreview = data && data.feeAdjustmentPreview;
        state.notice = state.feePreview && !state.feePreview.allowed
          ? 'chat.feeNotEligible' : '';
        if (where === 'chat') renderChat(); else renderAdmin();
      }).catch(function () {
        state.notice = 'chat.feeFailed';
        if (where === 'chat') renderChat(); else renderAdmin();
      });
  }
  function feeApply(orderId, state, where) {
    if (state.busy) return;
    syncChatInputs();
    if (where === 'admin') syncAdminInputs();
    var render = where === 'chat' ? renderChat : renderAdmin;
    if (String(state.feeReason || '').trim().length < 3) {
      state.notice = 'chat.needFeeReason';
      render();
      return;
    }
    if (currentUser && currentUser.role === 'support' &&
      String(state.managerNote || '').trim().length < 3) {
      state.notice = 'chat.needManagerNote';
      render();
      return;
    }
    var body = feeBody(state);
    body.reason = state.feeReason.trim();
    body.managerNote = String(state.managerNote || '').trim();
    if (state.feePreview) body.expectedCurrentFee = state.feePreview.currentFee;
    var sig = JSON.stringify([orderId, body]);
    if (!state.feeKey || state.feeSig !== sig) {
      state.feeKey = newClientKey();
      state.feeSig = sig;
    }
    body.idempotencyKey = state.feeKey;
    state.busy = 'fee';
    state.notice = '';
    render();
    api('/api/admin/power/orders/' + encodeURIComponent(orderId) + '/fee-adjustment',
      { method: 'POST', body: body }).then(function () {
        state.busy = '';
        state.feePreview = null;
        state.feeKey = '';
        state.feeSig = '';
        state.notice = 'chat.feeDone';
        render();
        if (where === 'admin' && adminState.captain) loadCaptainOrders();
      }).catch(function () {
        state.busy = '';
        state.notice = 'chat.feeFailed';
        render();
      });
  }
  function sendChatMessage(retryPending) {
    if (chatState.busy === 'send') return;
    var pending = retryPending;
    if (!pending) {
      var text = String(chatState.draft || '').trim();
      if (text.length < 2) {
        chatState.notice = 'chat.needText';
        renderChat();
        return;
      }
      if (secretLike(text)) {
        chatState.notice = 'chat.secretBlocked';
        renderChat();
        return;
      }
      pending = {
        clientId: newClientKey(), body: text,
        internal: Boolean(chatState.internal), failed: false,
      };
      chatState.pending.push(pending);
      chatState.draft = '';
    } else {
      pending.failed = false;
    }
    chatState.busy = 'send';
    chatState.notice = '';
    renderChat();
    var finish = function (threadId) {
      chatState.busy = '';
      chatState.pending = chatState.pending.filter(function (p) {
        return p.clientId !== pending.clientId;
      });
      chatState.notice = pending.internal ? '' : 'chat.noInstantPromise';
      if (threadId && threadId !== chatState.threadId) {
        chatState.messages = null;
        loadChatThread(threadId, true);
      } else {
        renderChat();
        loadChatThread(chatState.threadId, false);
      }
      loadChatList();
    };
    var fail = function () {
      /* Unknown outcome: reload first; if the same message already
         landed, treat it as sent instead of duplicating it. */
      var check = chatState.threadId
        ? api('/api/support/threads/' + encodeURIComponent(chatState.threadId) + '?limit=100')
        : Promise.reject(new Error('no-thread'));
      check.then(function (data) {
        var landed = ((data && data.messages) || []).some(function (m) {
          return m.mine && m.body === pending.body &&
            Boolean(m.internal) === pending.internal;
        });
        if (landed) {
          chatState.messages = data.messages;
          chatState.thread = data.thread;
          finish(chatState.threadId);
          return;
        }
        throw new Error('not-landed');
      }).catch(function () {
        chatState.busy = '';
        pending.failed = true;
        chatState.draft = pending.body;
        chatState.notice = 'chat.sendFailed';
        renderChat();
      });
    };
    if (!navigator.onLine) { fail(); return; }
    if (chatState.threadId) {
      api('/api/support/threads/' + encodeURIComponent(chatState.threadId) + '/messages', {
        method: 'POST',
        body: { body: pending.body, internal: pending.internal },
      }).then(function () { finish(chatState.threadId); }).catch(fail);
    } else {
      api('/api/support/threads', {
        method: 'POST',
        body: {
          subject: t(chatState.orderId ? 'support.aboutOrder' : 'support.general'),
          body: pending.body, category: 'general',
          orderId: chatState.orderId || null,
        },
      }).then(function (data) {
        finish(data && data.thread && data.thread.id);
      }).catch(fail);
    }
  }

  /* Admin/developer safe minimum: action search, orders, captain fees
     and free-order grants, capability steps. Every decision is the
     server's; financial history is reversed, never erased here. */
  var adminState = {
    loading: false, error: '', offline: false, slow: false, query: '',
    section: '', orders: null, ordersQuery: '', captainQuery: '',
    captains: null, captain: null, captainOrders: null,
    feeMode: 'percent', feePercent: '25', feeAmount: '', feeReason: '',
    managerNote: '', feePreview: null, feeKey: '', feeSig: '',
    feeOrderId: '', grantCount: '5', grantReason: '', grantKey: '',
    grantSig: '', exemptions: null, revokeReason: '',
    catalog: null, grants: null, users: null, capSubjectType: 'user',
    capUserQuery: '', capUserId: '', capRole: 'support', capKey: '',
    capAction: 'grant', capReason: '', capDays: '30', busy: '', notice: '',
    usersList: null, userQuery: '', userSel: null, userRoles: [],
    userReason: '', banDur: '168', roleDays: '30',
    coupons: null, couponEditId: '', couponCode: '', couponTitle: '',
    couponAudience: 'both', couponReward: 'fee_exempt_orders',
    couponAmount: '5', couponMax: '', couponPerUser: '1',
    couponExpires: '', couponActive: true,
    acctSummary: null, ledger: null, ledgerQuery: '',
    settleType: 'adjustment_credit', settleAmount: '', settleUser: '',
    settleOrder: '', settleEntry: '', settleReason: '',
    settleKey: '', settleSig: '',
    complaints: null, complaintQuery: '', complaintFilter: 'all',
    complaintNotes: {}, complaintOutcomes: {},
    fraudFlags: null, fraudQuery: '', fraudFilter: 'open',
    fraudNotes: {},
    trustIncidents: null, trustQuery: '', trustFilter: 'open',
    trustNotes: {}, trustOutcomes: {},
    feeTiers: null, tierMin: '', tierMax: '', tierFee: '',
    tierReason: '', tierOffReasons: {},
    purchases: null, purchQuery: '', purchFilter: 'disputed',
    purchNotes: {}, purchRefs: {},
    settings: null, settingsHidden: 0, settingsCanManage: false,
    settingValues: {}, settingReasons: {},
    notifDeliveries: null, notifQuery: '', notifFilter: 'failed',
    notifReasons: {},
    teamMetrics: null, teamDays: 30, teamTasks: null,
    teamCanManage: false, teamTasksTruncated: false, teamQuery: '',
    teamFilter: 'open', teamTitle: '', teamCategory: 'support',
    teamPartialError: '',
    switches: null, switchReason: '',
    auditRows: null, auditQuery: '',
    exportBusy: '', exportNotice: '',
  };
  /* Admin CSV downloads reuse the existing server exports as-is: each
     dataset needs its own capability, the server escapes spreadsheet
     formulas, caps rows and declares completeness in headers. This
     screen only shows datasets the signed-in account may download. */
  var EXPORT_DATASETS = [
    { id: 'accounting', cap: 'accounting.export', label: 'admin.exportAccounting',
      path: '/api/admin/power/accounting/export.csv',
      file: 'ingobia-accounting.csv', cursor: true },
    { id: 'orders', cap: 'exports.orders', label: 'admin.exportOrders',
      path: '/api/admin/export/orders.csv', file: 'ingobia-orders.csv' },
    { id: 'users', cap: 'exports.users', label: 'admin.exportUsers',
      path: '/api/admin/export/users.csv', file: 'ingobia-users.csv' },
    { id: 'ledger', cap: 'exports.ledger', label: 'admin.exportLedger',
      path: '/api/admin/export/ledger.csv', file: 'ingobia-ledger.csv',
      cursor: true },
    { id: 'complaints', cap: 'exports.complaints',
      label: 'admin.exportComplaints',
      path: '/api/admin/export/complaints.csv',
      file: 'ingobia-complaints.csv' },
  ];
  var ADMIN_ACTIONS = [
    { id: 'orders', name: 'admin.actOrders', sub: 'admin.actOrdersSub',
      words: 'admin.actOrdersWords' },
    { id: 'hiring', name: 'admin.actHiring', sub: 'admin.actHiringSub',
      words: 'admin.actHiringWords' },
    { id: 'fees', name: 'admin.actFees', sub: 'admin.actFeesSub',
      words: 'admin.actFeesWords' },
    { id: 'feeTiers', name: 'admin.actTiers', sub: 'admin.actTiersSub',
      words: 'admin.actTiersWords' },
    { id: 'caps', name: 'admin.actCaps', sub: 'admin.actCapsSub',
      words: 'admin.actCapsWords' },
    { id: 'support', name: 'admin.actSupport', sub: 'admin.actSupportSub',
      words: 'admin.actSupportWords' },
    { id: 'users', name: 'admin.actUsers', sub: 'admin.actUsersSub',
      words: 'admin.actUsersWords' },
    { id: 'coupons', name: 'admin.actCoupons', sub: 'admin.actCouponsSub',
      words: 'admin.actCouponsWords' },
    { id: 'accounting', name: 'admin.actAccounting',
      sub: 'admin.actAccountingSub', words: 'admin.actAccountingWords' },
    { id: 'exports', name: 'admin.actExports',
      sub: 'admin.actExportsSub', words: 'admin.actExportsWords' },
    { id: 'complaints', name: 'admin.actComplaints',
      sub: 'admin.actComplaintsSub', words: 'admin.actComplaintsWords' },
    { id: 'fraud', name: 'admin.actFraud', sub: 'admin.actFraudSub',
      words: 'admin.actFraudWords' },
    { id: 'trust', name: 'admin.actTrust', sub: 'admin.actTrustSub',
      words: 'admin.actTrustWords' },
    { id: 'purchases', name: 'admin.actPurchases',
      sub: 'admin.actPurchasesSub', words: 'admin.actPurchasesWords' },
    { id: 'settings', name: 'admin.actSettings',
      sub: 'admin.actSettingsSub', words: 'admin.actSettingsWords' },
    { id: 'notif', name: 'admin.actNotif',
      sub: 'admin.actNotifSub', words: 'admin.actNotifWords' },
    { id: 'team', name: 'admin.actTeam',
      sub: 'admin.actTeamSub', words: 'admin.actTeamWords' },
    { id: 'switches', name: 'admin.actSwitches',
      sub: 'admin.actSwitchesSub', words: 'admin.actSwitchesWords' },
    { id: 'audit', name: 'admin.actAudit', sub: 'admin.actAuditSub',
      words: 'admin.actAuditWords' },
  ];
  function adminActionVisible(a) {
    if (!currentUser) return false;
    if (a.id === 'coupons') {
      return ['admin', 'developer'].indexOf(currentUser.role) !== -1;
    }
    if (a.id === 'fraud') return hasCap('trust.manage');
    if (a.id === 'trust') {
      return ['admin', 'developer'].indexOf(currentUser.role) !== -1 &&
        hasCap('trust.manage');
    }
    if (a.id === 'feeTiers') {
      return ['admin', 'developer'].indexOf(currentUser.role) !== -1 &&
        hasCap('fees.tiers');
    }
    if (a.id === 'purchases') {
      return currentUser.role !== 'support' && hasCap('points.manage');
    }
    if (a.id === 'settings') return hasCap('settings.view');
    if (a.id === 'notif') return hasCap('notifications.manage');
    if (a.id === 'team') {
      return hasCap('team.metrics.view') || hasCap('team.tasks.use');
    }
    if (a.id === 'switches') {
      return currentUser.role === 'developer' && hasCap('system.manage');
    }
    if (a.id === 'exports') {
      return EXPORT_DATASETS.some(function (d) { return hasCap(d.cap); });
    }
    return true;
  }
  function adminActionMatch(action, query) {
    var q = String(query || '').trim().toLowerCase();
    if (!q) return true;
    var hay = (t(action.name) + ' ' + t(action.sub) + ' ' + t(action.words)).toLowerCase();
    return q.split(/\s+/).every(function (w) { return hay.indexOf(w) !== -1; });
  }
  function openAdmin() {
    if (!currentUser && !sessionChecked) {
      adminState.loading = true;
      renderAdmin();
      showView('admin');
      loadSession().then(function (user) {
        adminState.loading = false;
        if (user) openAdmin();
        else openAuth('admin');
      });
      return;
    }
    if (!currentUser) { openAuth('admin'); return; }
    showView('admin');
    renderAdmin();
  }
  function loadAdminOrders() {
    adminState.loading = true;
    adminState.error = '';
    renderAdmin();
    api('/api/admin/dashboard?section=orders&ordersLimit=30').then(function (data) {
      adminState.loading = false;
      adminState.orders = (data && data.orders) || [];
      renderAdmin();
    }).catch(function (err) {
      adminState.loading = false;
      adminState.offline = !navigator.onLine || (err && err.code === 'offline');
      adminState.error = adminState.offline ? 'admin.offline' : 'admin.errorTitle';
      renderAdmin();
    });
  }
  function searchAdminUsers(query, role, done) {
    var path = '/api/admin/power/overview?section=users&usersLimit=20' +
      '&usersQuery=' + encodeURIComponent(query || '') +
      (role ? '&usersRole=' + encodeURIComponent(role) : '');
    api(path).then(function (data) {
      done((data && data.users) || []);
    }).catch(function () { done([]); });
  }
  function loadCaptainOrders() {
    if (!adminState.captain) return;
    adminState.loading = true;
    renderAdmin();
    api('/api/admin/power/captains/' + encodeURIComponent(adminState.captain.id) +
      '/orders?limit=30').then(function (data) {
        adminState.loading = false;
        adminState.captainOrders = (data && data.orders) || [];
        adminState.captainDebt = (data && data.captainDebt) || null;
        renderAdmin();
      }).catch(function () {
        adminState.loading = false;
        adminState.error = 'admin.errorTitle';
        renderAdmin();
      });
    api('/api/admin/power/overview?section=exemptions').then(function (data) {
      adminState.exemptions = ((data && data.feeExemptions) || []).filter(function (g) {
        return adminState.captain && g.user_id === adminState.captain.id;
      });
      renderAdmin();
    }).catch(function () {});
  }
  function loadAdminCaps() {
    adminState.loading = true;
    renderAdmin();
    api('/api/admin/power/overview?section=capabilities').then(function (data) {
      adminState.loading = false;
      adminState.catalog = (data && data.capabilities) || [];
      adminState.grants = (data && data.grants) || [];
      adminState.users = (data && data.users) || [];
      renderAdmin();
    }).catch(function () {
      adminState.loading = false;
      adminState.error = 'admin.errorTitle';
      renderAdmin();
    });
  }
  function adminHasContent() {
    var s = adminState;
    return Boolean(s.orders || s.captainOrders || s.catalog || s.usersList ||
      s.coupons || s.ledger || s.complaints || s.fraudFlags ||
      s.trustIncidents || s.purchases || s.feeTiers ||
      s.settings || s.notifDeliveries || s.teamMetrics || s.teamTasks ||
      s.switches || s.auditRows);
  }
  function loadAdminSection(id) {
    var s = adminState;
    s.loading = true; s.error = ''; renderAdmin();
    var slowTimer = setTimeout(function () {
      s.slow = true; if (s.loading) renderAdmin();
    }, 8000);
    var done = function () {
      clearTimeout(slowTimer); s.loading = false; s.slow = false; renderAdmin();
    };
    var fail = function (err) {
      clearTimeout(slowTimer); s.loading = false; s.slow = false;
      s.offline = !navigator.onLine || (err && err.code === 'offline');
      s.error = err && err.status === 403 ? 'admin.sectionForbidden'
        : s.offline ? 'admin.offline' : 'admin.errorTitle';
      renderAdmin();
    };
    if (id === 'team') {
      var jobs = [];
      if (hasCap('team.metrics.view')) {
        jobs.push(api('/api/admin/power/team-metrics?days=' + s.teamDays)
          .then(function (data) { s.teamMetrics = (data && data.metrics) || null; })
          .catch(function (err) { throw err; }));
      }
      if (hasCap('team.tasks.use')) {
        jobs.push(api('/api/team/tasks').then(function (data) {
          s.teamTasks = (data && data.tasks) || [];
          s.teamCanManage = Boolean(data && data.canManage);
          s.teamTasksTruncated = Boolean(data && data.truncated);
        }).catch(function (err) { throw err; }));
      }
      if (!jobs.length) { fail({ status: 403 }); return; }
      s.teamPartialError = '';
      var settled = jobs.map(function (job) {
        return job.then(function () { return null; },
          function (err) { return err || {}; });
      });
      Promise.all(settled).then(function (errs) {
        var failed = errs.filter(Boolean);
        if (failed.length && failed.length === errs.length) {
          fail(failed[0]); return;
        }
        if (failed.length) {
          s.teamPartialError = failed[0].status === 403
            ? 'admin.teamForbidden'
            : failed[0].status === 429 ? 'admin.teamTooMany'
            : 'admin.teamPartial';
        }
        done();
      });
      return;
    }
    if (id === 'users') {
      searchAdminUsers(s.userQuery, '', function (users) {
        s.usersList = users; done();
      });
      return;
    }
    var path = id === 'coupons' ? '/api/admin/coupons'
      : id === 'accounting' ? '/api/admin/power/accounting?limit=30'
      : id === 'complaints' ? '/api/admin/dashboard?section=complaints&limit=30'
      : id === 'fraud' ? '/api/admin/dashboard?section=fraud&limit=30'
      : id === 'trust' ? '/api/admin/dashboard?section=trust&limit=30'
      : id === 'feeTiers'
        ? '/api/admin/dashboard?section=fee-tiers&limit=30'
      : id === 'purchases' ? '/api/admin/dashboard?section=purchases&limit=30'
      : id === 'settings' ? '/api/admin/power/settings'
      : id === 'notif'
        ? '/api/admin/dashboard?section=notification-deliveries&limit=30'
      : id === 'switches' ? '/api/admin/power/incident-switches'
      : '/api/admin/dashboard?section=audit&limit=50';
    api(path).then(function (data) {
      if (id === 'coupons') s.coupons = (data && data.coupons) || [];
      else if (id === 'accounting') {
        s.acctSummary = (data && data.summary) || {};
        s.ledger = (data && data.ledger) || [];
      } else if (id === 'complaints') {
        s.complaints = (data && data.complaints) || [];
      } else if (id === 'fraud') {
        s.fraudFlags = (data && data.fraudFlags) || [];
      } else if (id === 'trust') {
        s.trustIncidents = (data && data.trustIncidents) || [];
      } else if (id === 'feeTiers') {
        s.feeTiers = (data && data.feeTiers) || [];
      } else if (id === 'purchases') {
        s.purchases = (data && data.pointPurchases) || [];
      } else if (id === 'settings') {
        s.settings = (data && data.settings) || [];
        s.settingsHidden = Number((data && data.hiddenCount) || 0);
        s.settingsCanManage = Boolean(data && data.canManage);
      } else if (id === 'notif') {
        s.notifDeliveries = (data && data.notificationDeliveries) || [];
      } else if (id === 'switches') {
        s.switches = (data && (data.switches || data.incidentSwitches)) || [];
      } else s.auditRows = (data && data.audit) || [];
      done();
    }).catch(fail);
  }
  function renderAdmin() {
    var s = adminState;
    var html = '<div class="order-head"><div><h1>' + esc(t('admin.title')) + '</h1>' +
      '<small>' + esc(t('admin.subtitle')) + '</small></div></div>';
    if (!isStaff()) {
      html += '<div class="state-card"><p><strong>' + esc(t('admin.forbidden')) +
        '</strong></p></div>';
      adminRegion.innerHTML = html;
      return;
    }
    if (s.notice) html += '<p class="preview-note" role="status">' + esc(t(s.notice)) + '</p>';
    if (!s.section) {
      html += '<label class="field"><span>' + esc(t('admin.searchAction')) + '</span>' +
        '<input id="adminSearch" type="search" value="' + esc(s.query) +
        '" placeholder="' + esc(t('admin.searchHint')) + '"></label>';
      var visible = ADMIN_ACTIONS.filter(function (a) {
        return adminActionVisible(a) && adminActionMatch(a, s.query);
      });
      html += visible.length
        ? '<div class="services">' + visible.map(function (a) {
            return '<button class="service" type="button" data-admin-action="' + a.id +
              '"><span><strong>' + esc(t(a.name)) + '</strong><small>' +
              esc(t(a.sub)) + '</small></span></button>';
          }).join('') + '</div>'
        : '<div class="state-card"><p>' + esc(t('admin.noAction')) + '</p></div>';
    } else {
      html += '<button class="ghost-btn small" type="button" id="adminBack">' +
        esc(t('admin.backActions')) + '</button>';
      var state = pickState({
        error: Boolean(s.error) && !adminHasContent(),
        loading: s.loading && !adminHasContent(),
      });
      if (state === 'loading') html += loadingCard('admin.loading', s.slow);
      else if (state === 'error') html += errorCard(s.error, 'adminRetry');
      else if (s.section === 'orders') html += adminOrdersHtml();
      else if (s.section === 'fees') html += adminFeesHtml();
      else if (s.section === 'caps') html += adminCapsHtml();
      else if (s.section === 'users') html += adminUsersHtml();
      else if (s.section === 'coupons') html += adminCouponsHtml();
      else if (s.section === 'accounting') html += adminAccountingHtml();
      else if (s.section === 'exports') html += adminExportsHtml();
      else if (s.section === 'complaints') html += adminComplaintsHtml();
      else if (s.section === 'fraud') html += adminFraudHtml();
      else if (s.section === 'trust') html += adminTrustHtml();
      else if (s.section === 'feeTiers') html += adminFeeTiersHtml();
      else if (s.section === 'purchases') html += adminPurchasesHtml();
      else if (s.section === 'settings') html += adminSettingsHtml();
      else if (s.section === 'notif') html += adminNotifHtml();
      else if (s.section === 'team') html += adminTeamHtml();
      else if (s.section === 'switches') html += adminSwitchesHtml();
      else if (s.section === 'audit') html += adminAuditHtml();
    }
    adminRegion.innerHTML = html;
    bindAdmin();
  }
  function adminOrdersHtml() {
    var s = adminState;
    var html = '<h2>' + esc(t('admin.ordersTitle')) + '</h2>' +
      '<label class="field"><span>' + esc(t('admin.ordersSearch')) + '</span>' +
      '<input id="adminOrdersSearch" type="search" value="' + esc(s.ordersQuery) +
      '"></label>';
    if (!s.orders) return html;
    var q = s.ordersQuery.trim().toLowerCase();
    var rows = s.orders.filter(function (o) {
      if (!q) return true;
      return [o.id, serviceName(o.type), t(statusKey(o.status)),
        o.pickupAddress, o.dropoffAddress].join(' ').toLowerCase().indexOf(q) !== -1;
    });
    if (!rows.length) {
      return html + '<div class="state-card"><p>' + esc(t('admin.ordersEmpty')) + '</p></div>';
    }
    return html + '<div class="orders-list">' + rows.map(function (o) {
      return '<div class="order-card"><span class="order-card-top"><strong>' +
        esc(serviceName(o.type)) + '</strong><span class="status-chip">' +
        esc(t(statusKey(o.status))) + '</span></span>' +
        '<span class="order-card-sub">' + esc(o.pickupAddress || '') + '</span>' +
        '<span class="order-card-sub">' + esc(t('orders.fare')) + ': ' +
        esc(o.finalFare || o.proposedFare) + ' ' + esc(t('order.currency')) +
        ' — ' + esc(formatWhen(o.updatedAt || o.createdAt)) + '</span></div>';
    }).join('') + '</div>';
  }
  function adminFeesHtml() {
    var s = adminState;
    var html = '<h2>' + esc(t('admin.actFees')) + '</h2>' +
      '<p class="hint-line">' + esc(t('admin.historyNote')) + '</p>' +
      '<label class="field"><span>' + esc(t('admin.captainSearch')) + '</span>' +
      '<input id="adminCaptainSearch" type="search" value="' + esc(s.captainQuery) +
      '"></label><button class="ghost-btn" type="button" id="adminCaptainFind">' +
      esc(t('admin.captainSearch')) + '</button>';
    if (s.captains) {
      html += s.captains.length
        ? '<div class="orders-list">' + s.captains.map(function (u) {
            return '<button type="button" class="order-card" data-admin-captain="' +
              esc(u.id) + '"><strong>' + esc(u.name || '') + '</strong>' +
              '<span class="order-card-sub">' + esc(u.phoneMasked || u.phone || '') +
              '</span></button>';
          }).join('') + '</div>'
        : '<div class="state-card"><p>' + esc(t('admin.captainPick')) + '</p></div>';
    }
    if (!s.captain) return html;
    html += '<div class="state-card"><p><strong>' + esc(s.captain.name || '') +
      '</strong></p><p class="sub">' + esc(t('admin.captainOrders')) + '</p></div>';
    if (s.captainOrders && !s.captainOrders.length) {
      html += '<div class="state-card"><p>' + esc(t('admin.noCaptainOrders')) + '</p></div>';
    }
    if (s.captainOrders) {
      html += s.captainOrders.map(function (o) {
        var p = o.feeAdjustmentPreview || {};
        var open = s.feeOrderId === o.id;
        var card = '<div class="state-card"><div class="order-card-top"><strong>' +
          esc(serviceName(o.type)) + ' — ' + esc(t(statusKey(o.status))) +
          '</strong><span class="fare-big">' + esc(o.platformFee) + ' ' +
          esc(t('order.currency')) + '</span></div>' +
          '<p class="sub">' + esc(t('admin.feeNow')) + ': ' + esc(o.platformFee) +
          ' — ' + esc(t('admin.feeOriginal')) + ': ' + esc(o.standardPlatformFee) +
          ' — ' + esc(t('admin.feeReliefBefore')) + ': ' + esc(p.priorRelief || 0) +
          '</p><p class="sub">' + esc(t('admin.orderCustomerFee')) + ': ' +
          esc(o.customerFee || 0) + ' — ' + esc(t('admin.orderDebtDue')) +
          ': ' + esc(o.debtDue || 0) + '</p>' +
          '<p class="sub">' + esc(formatWhen(o.completedAt || o.createdAt)) + '</p>' +
          '<button class="ghost-btn" type="button" data-fee-order="' + esc(o.id) + '">' +
          esc(t('chat.feeDiscount')) + '</button>';
        if (open && hasCap('fees.adjust')) {
          card += '<div class="choice-grid">' +
            [['percent', 'admin.feeModePercent'], ['reduce', 'admin.feeModeReduce'],
             ['waive', 'admin.feeModeWaive']].map(function (m) {
              return '<button type="button" class="choice' +
                (s.feeMode === m[0] ? ' active' : '') + '" data-fee-mode="' + m[0] +
                '"><strong>' + esc(t(m[1])) + '</strong></button>';
            }).join('') + '</div>' +
            (s.feeMode === 'percent'
              ? '<label class="field"><span>' + esc(t('chat.feePercent')) + '</span>' +
                '<input id="adminFeePercent" type="number" min="1" max="100" step="1" value="' +
                esc(s.feePercent) + '"></label>'
              : s.feeMode === 'reduce'
                ? '<label class="field"><span>' + esc(t('admin.feeAmount')) + '</span>' +
                  '<input id="adminFeeAmount" type="number" min="0" step="0.01" value="' +
                  esc(s.feeAmount) + '"></label>'
                : '') +
            '<label class="field"><span>' + esc(t('chat.feeReason')) + '</span>' +
            '<input id="adminFeeReason" maxlength="300" value="' + esc(s.feeReason) +
            '"></label>' +
            '<label class="field"><span>' + esc(t('chat.managerNote')) + '</span>' +
            '<input id="adminManagerNote" maxlength="500" value="' +
            esc(s.managerNote) + '"></label>' +
            (s.feePreview
              ? '<p class="preview-note">' + esc(t('chat.feePreviewLine')) + ': ' +
                esc(s.feePreview.reduction) + ' ' + esc(t('order.currency')) +
                ' — ' + esc(t('chat.feeAfterLine')) + ': ' +
                esc(s.feePreview.nextFee) + ' ' + esc(t('order.currency')) + '</p>'
              : '') +
            '<div class="offer-actions">' +
            '<button class="ghost-btn" type="button" id="adminFeePreviewBtn">' +
            esc(t('chat.feePreview')) + '</button>' +
            '<button class="big-btn" type="button" id="adminFeeApply"' +
            (s.busy ? ' disabled' : '') + '>' + esc(t('chat.feeApply')) +
            '</button></div>';
        }
        return card + '</div>';
      }).join('');
    }
    if (s.captainDebt) {
      var cDebt = s.captainDebt;
      html += '<section class="state-card"><h2>' + esc(t('admin.debtTitle')) +
        '</h2><p><strong>' + esc(t('admin.debtDue')) + ': ' + esc(cDebt.debt) +
        ' ' + esc(t('order.currency')) + '</strong></p><p class="sub">' +
        esc(t('admin.debtAccrued')) + ': ' + esc(cDebt.accrued) + ' · ' +
        esc(t('admin.debtSettled')) + ': ' + esc(cDebt.settled) + ' · ' +
        esc(t('admin.debtLimit')) + ': ' + esc(cDebt.limit) + ' · ' +
        esc(t('admin.dailyFreeLeft')) + ': ' +
        esc(cDebt.dailyFree ? cDebt.dailyFree.remainingToday : 0) + '/3</p>' +
        (cDebt.blocked ? '<p class="preview-note" role="alert">' +
          esc(t('admin.debtBlocked')) + '</p>' : '') +
        (hasCap('accounting.adjust')
          ? '<label class="field"><span>' + esc(t('admin.debtSettleAmount')) +
            '</span><input id="adminDebtAmount" type="number" min="0" step="0.01" value="' +
            esc(s.debtAmount || '') + '"></label>' +
            '<label class="field"><span>' + esc(t('admin.debtSettleMethod')) +
            '</span><select id="adminDebtMethod">' +
            [['cash', 'admin.debtMethodCash'], ['instapay', 'admin.debtMethodInstapay'],
             ['wallet', 'admin.debtMethodWallet'], ['bank', 'admin.debtMethodBank'],
             ['other', 'admin.debtMethodOther']].map(function (m) {
              return '<option value="' + m[0] + '"' +
                ((s.debtMethod || 'cash') === m[0] ? ' selected' : '') + '>' +
                esc(t(m[1])) + '</option>';
            }).join('') + '</select></label>' +
            '<label class="field"><span>' + esc(t('admin.debtSettleReference')) +
            '</span><input id="adminDebtReference" maxlength="120" value="' +
            esc(s.debtReference || '') + '"></label>' +
            '<button class="big-btn" type="button" id="adminDebtSettle"' +
            (s.busy ? ' disabled' : '') + '>' +
            esc(t('admin.debtSettleApply')) + '</button>'
          : '') + '</section>';
    }
    if (hasCap('fees.exempt') && currentUser.role !== 'support') {
      html += '<section class="state-card"><h2>' + esc(t('admin.grantFree')) + '</h2>' +
        '<label class="field"><span>' + esc(t('admin.grantCount')) + '</span>' +
        '<input id="adminGrantCount" type="number" min="1" max="100" step="1" value="' +
        esc(s.grantCount) + '"></label>' +
        '<label class="field"><span>' + esc(t('admin.grantReason')) + '</span>' +
        '<input id="adminGrantReason" maxlength="300" value="' + esc(s.grantReason) +
        '"></label><button class="big-btn" type="button" id="adminGrantApply"' +
        (s.busy ? ' disabled' : '') + '>' + esc(t('admin.grantApply')) +
        '</button></section>';
    }
    html += '<section><h2>' + esc(t('admin.freeList')) + '</h2>';
    if (s.exemptions && s.exemptions.length) {
      html += s.exemptions.map(function (g) {
        var statusKey2 = g.status === 'active' ? 'admin.freeStatusActive'
          : g.status === 'revoked' ? 'admin.freeStatusRevoked' : 'admin.freeStatusOther';
        return '<div class="state-card"><p><strong>' + esc(g.orders_total) + ' — ' +
          esc(t(statusKey2)) + '</strong></p><p class="sub">' +
          esc(t('admin.freeRemaining')) + ': ' + esc(g.orders_remaining) +
          ' — ' + esc(formatWhen(g.created_at)) + '</p>' +
          (g.status === 'active' && hasCap('fees.exempt') &&
            currentUser.role !== 'support'
            ? '<label class="field"><span>' + esc(t('admin.revokeReason')) + '</span>' +
              '<input data-revoke-reason="' + esc(g.id) + '" maxlength="300" value="' +
              esc(s.revokeReason) + '"></label>' +
              '<button class="ghost-btn" type="button" data-revoke-free="' + esc(g.id) +
              '">' + esc(t('admin.revokeFree')) + '</button>'
            : '') + '</div>';
      }).join('');
    } else if (s.exemptions) {
      html += '<div class="state-card"><p>' + esc(t('admin.freeEmpty')) + '</p></div>';
    }
    return html + '</section>';
  }
  function adminCapsHtml() {
    var s = adminState;
    var mine = (currentUser && currentUser.capabilities) || [];
    var html = '<h2>' + esc(t('admin.capsTitle')) + '</h2>';
    if (!hasCap('capabilities.manage')) {
      return html + '<p class="hint-line">' + esc(t('admin.capsNoManage')) + '</p>' +
        '<section class="state-card"><h2>' + esc(t('admin.capsMine')) + '</h2>' +
        '<p class="sub">' + esc(t('admin.capsMineHint')) + '</p>' +
        mine.map(function (key) {
          return '<p class="sub">' + esc(capLabel(key)) + '</p>';
        }).join('') + '</section>';
    }
    html += '<h2>' + esc(t('admin.capsStep1')) + '</h2><div class="choice-grid">' +
      [['user', 'admin.capsPerson'], ['role', 'admin.capsRole']].map(function (m) {
        return '<button type="button" class="choice' +
          (s.capSubjectType === m[0] ? ' active' : '') + '" data-cap-subject="' + m[0] +
          '"><strong>' + esc(t(m[1])) + '</strong></button>';
      }).join('') + '</div>';
    if (s.capSubjectType === 'user') {
      html += '<label class="field"><span>' + esc(t('admin.capsSearchPerson')) +
        '</span><input id="adminCapUserSearch" type="search" value="' +
        esc(s.capUserQuery) + '"></label>' +
        '<button class="ghost-btn" type="button" id="adminCapUserFind">' +
        esc(t('admin.capsSearchPerson')) + '</button>' +
        ((s.users || []).map(function (u) {
          return '<button type="button" class="order-card" data-cap-user="' + esc(u.id) +
            '"><strong>' + esc(u.name || '') + '</strong>' +
            '<span class="order-card-sub">' + esc(roleLabel(u)) +
            (s.capUserId === u.id ? ' — ' + esc(t('chat.sentMark')) : '') +
            '</span></button>';
        }).join(''));
    } else {
      html += '<div class="choice-grid">' +
        [['support', 'account.roleSupport'], ['admin', 'account.roleAdmin'],
         ['developer', 'account.roleDeveloper']].map(function (r) {
          return '<button type="button" class="choice' +
            (s.capRole === r[0] ? ' active' : '') + '" data-cap-role="' + r[0] +
            '"><strong>' + esc(t(r[1])) + '</strong></button>';
        }).join('') +
        (workState.feeTiers.some(function (tier) {
          return Number(tier.minFare) <= 200.01 &&
            (tier.maxFare == null || Number(tier.maxFare) > 200);
        }) ? '' : '<p>' + esc(t('work.feeAbove200None')) + '</p>') +
        '</div>';
    }
    html += '<h2>' + esc(t('admin.capsStep2')) + '</h2><div class="orders-list">' +
      (s.catalog || []).map(function (c) {
        return '<button type="button" class="order-card" data-cap-key="' + esc(c.key) +
          '"><strong>' + esc(capLabel(c.key)) + '</strong>' +
          (s.capKey === c.key
            ? '<span class="order-card-sub">' + esc(t('chat.sentMark')) + '</span>' : '') +
          '</button>';
      }).join('') + '</div>';
    html += '<h2>' + esc(t('admin.capsStep3')) + '</h2><div class="choice-grid">' +
      [['grant', 'admin.capsGrant'], ['revoke', 'admin.capsRevoke'],
       ['deny', 'admin.capsDeny']].map(function (m) {
        return '<button type="button" class="choice' +
          (s.capAction === m[0] ? ' active' : '') + '" data-cap-action="' + m[0] +
          '"><strong>' + esc(t(m[1])) + '</strong></button>';
      }).join('') + '</div>' +
      '<p class="choice-label">' + esc(t('admin.capsDays')) + '</p>' +
      '<div class="choice-grid">' +
      [['7', 'admin.capsDays7'], ['30', 'admin.capsDays30'],
       ['90', 'admin.capsDays90']].map(function (m) {
        return '<button type="button" class="choice' +
          (s.capDays === m[0] ? ' active' : '') + '" data-cap-days="' + m[0] +
          '"><strong>' + esc(t(m[1])) + '</strong></button>';
      }).join('') + '</div>' +
      '<label class="field"><span>' + esc(t('admin.capsReason')) + '</span>' +
      '<input id="adminCapReason" maxlength="300" value="' + esc(s.capReason) +
      '"></label><button class="big-btn" type="button" id="adminCapApply"' +
      (s.busy ? ' disabled' : '') + '>' + esc(t('admin.capsConfirm')) + '</button>';
    return html;
  }

  function userStatusKey(status) {
    return status === 'active' ? 'admin.statusActive'
      : status === 'suspended' ? 'admin.statusSuspended'
      : status === 'closed' ? 'admin.statusClosed'
      : status === 'banned' ? 'admin.statusBanned'
      : status === 'deleted' ? 'admin.statusDeleted' : 'admin.statusOther';
  }
  function roleNameKey(role) {
    return role === 'captain' ? 'account.roleCaptain'
      : role === 'support' ? 'account.roleSupport'
      : role === 'admin' ? 'account.roleAdmin'
      : role === 'developer' ? 'account.roleDeveloper'
      : 'account.roleCustomer';
  }
  function adminUsersHtml() {
    var s = adminState;
    var html = '<h2>' + esc(t('admin.usersTitle')) + '</h2>' +
      '<label class="field"><span>' + esc(t('admin.usersSearch')) + '</span>' +
      '<input id="adminUserSearch" type="search" value="' + esc(s.userQuery) +
      '"></label><button class="ghost-btn" type="button" id="adminUserFind">' +
      esc(t('admin.usersFind')) + '</button>';
    if (s.usersList) {
      html += s.usersList.length
        ? '<div class="orders-list">' + s.usersList.map(function (u) {
            return '<button type="button" class="order-card" data-admin-user="' +
              esc(u.id) + '"><strong>' + esc(u.name || '') + '</strong>' +
              '<span class="order-card-sub">' + esc(roleLabel(u)) + ' — ' +
              esc(t(userStatusKey(u.status))) + ' — ' +
              esc(u.phoneMasked || u.phone || u.email || '') +
              '</span></button>';
          }).join('') + '</div>'
        : '<div class="state-card"><p>' + esc(t('admin.usersEmpty')) + '</p></div>';
    }
    if (!s.userSel) return html;
    var u = s.userSel;
    html += '<section class="state-card"><h2>' + esc(u.name || '') + '</h2>' +
      '<p class="sub">' + esc(t('admin.userStatus')) + ': ' +
      esc(t(userStatusKey(u.status))) + ' — ' + esc(roleLabel(u)) + '</p>' +
      '<p class="choice-label">' + esc(t('admin.userRoles')) + '</p>' +
      '<div class="choice-grid">' +
      ['customer', 'captain', 'support', 'admin', 'developer'].map(function (r) {
        return '<button type="button" class="choice' +
          (s.userRoles.indexOf(r) !== -1 ? ' active' : '') +
          '" data-user-role="' + r + '"><strong>' + esc(t(roleNameKey(r))) +
          '</strong></button>';
      }).join('') + '</div>' +
      (s.userRoles.some(function (r) {
        return ['support', 'admin', 'developer'].indexOf(r) !== -1;
      }) ? '<p class="choice-label">' + esc(t('admin.capsDays')) + '</p>' +
        '<div class="choice-grid">' +
        [['7', 'admin.capsDays7'], ['30', 'admin.capsDays30'],
         ['90', 'admin.capsDays90']].map(function (m) {
          return '<button type="button" class="choice' +
            (s.roleDays === m[0] ? ' active' : '') + '" data-role-days="' +
            m[0] + '"><strong>' + esc(t(m[1])) + '</strong></button>';
        }).join('') + '</div>' : '') +
      '<label class="field"><span>' + esc(t('admin.userReason')) + '</span>' +
      '<input id="adminUserReason" maxlength="300" value="' + esc(s.userReason) +
      '"></label>' +
      '<button class="big-btn" type="button" id="adminUserMode"' +
      (s.busy ? ' disabled' : '') + '>' + esc(t('admin.userModeApply')) +
      '</button>' +
      '<h2>' + esc(t('admin.banTitle')) + '</h2><div class="choice-grid">' +
      [['24', 'admin.banDay'], ['168', 'admin.banWeek'],
       ['720', 'admin.banMonth'], ['permanent', 'admin.banPermanent']]
        .map(function (m) {
          return '<button type="button" class="choice' +
            (s.banDur === m[0] ? ' active' : '') + '" data-ban-dur="' + m[0] +
            '"><strong>' + esc(t(m[1])) + '</strong></button>';
        }).join('') + '</div>' +
      '<div class="offer-actions">' +
      '<button class="ghost-btn" type="button" id="adminUserBan"' +
      (s.busy ? ' disabled' : '') + '>' + esc(t('admin.banApply')) + '</button>' +
      '<button class="ghost-btn" type="button" id="adminUserReactivate"' +
      (s.busy ? ' disabled' : '') + '>' + esc(t('admin.reactivate')) +
      '</button></div><div class="offer-actions">' +
      '<button class="ghost-btn" type="button" id="adminUserSessions"' +
      (s.busy ? ' disabled' : '') + '>' + esc(t('admin.revokeSessions')) +
      '</button>' +
      '<button class="ghost-btn" type="button" id="adminUserClose"' +
      (s.busy ? ' disabled' : '') + '>' + esc(t('admin.closeAccount')) +
      '</button></div></section>';
    return html;
  }
  function adminCouponsHtml() {
    var s = adminState;
    if (['admin', 'developer'].indexOf(currentUser.role) === -1) {
      return '<div class="state-card"><p><strong>' +
        esc(t('admin.sectionForbidden')) + '</strong></p></div>';
    }
    var html = '<h2>' + esc(t('admin.couponsTitle')) + '</h2>' +
      '<p class="hint-line">' + esc(t('admin.couponsNote')) + '</p>' +
      '<p class="hint-line">' + esc(t('admin.couponCreditNote')) + '</p>' +
      '<section class="state-card"><h2>' +
      esc(t(s.couponEditId ? 'admin.couponEdit' : 'admin.couponNew')) + '</h2>' +
      '<label class="field"><span>' + esc(t('admin.couponCode')) + '</span>' +
      '<input id="couponCode" maxlength="40" value="' + esc(s.couponCode) +
      '"></label>' +
      '<label class="field"><span>' + esc(t('admin.couponTitle')) + '</span>' +
      '<input id="couponTitle" maxlength="120" value="' + esc(s.couponTitle) +
      '"></label>' +
      '<p class="choice-label">' + esc(t('admin.couponAudience')) + '</p>' +
      '<div class="choice-grid">' +
      [['customer', 'admin.couponAudCustomer'],
       ['captain', 'admin.couponAudCaptain'],
       ['both', 'admin.couponAudBoth']].map(function (m) {
        return '<button type="button" class="choice' +
          (s.couponAudience === m[0] ? ' active' : '') +
          '" data-coupon-aud="' + m[0] + '"><strong>' + esc(t(m[1])) +
          '</strong></button>';
      }).join('') + '</div>' +
      '<p class="choice-label">' + esc(t('admin.couponReward')) + '</p>' +
      '<div class="choice-grid">' +
      [['fee_exempt_orders', 'admin.couponRewardFree'],
       ['negotiation_points', 'admin.couponRewardPoints'],
       ['fare_credit', 'admin.couponRewardCredit']].map(function (m) {
        return '<button type="button" class="choice' +
          (s.couponReward === m[0] ? ' active' : '') +
          '" data-coupon-reward="' + m[0] + '"><strong>' + esc(t(m[1])) +
          '</strong></button>';
      }).join('') + '</div>' +
      '<label class="field"><span>' + esc(t('admin.couponAmount')) + '</span>' +
      '<input id="couponAmount" type="number" min="1" step="1" value="' +
      esc(s.couponAmount) + '"></label>' +
      '<label class="field"><span>' + esc(t('admin.couponMax')) + '</span>' +
      '<input id="couponMax" type="number" min="1" step="1" value="' +
      esc(s.couponMax) + '"></label>' +
      '<label class="field"><span>' + esc(t('admin.couponPerUser')) + '</span>' +
      '<input id="couponPerUser" type="number" min="1" max="10" step="1" value="' +
      esc(s.couponPerUser) + '"></label>' +
      '<label class="field"><span>' + esc(t('admin.couponExpires')) + '</span>' +
      '<input id="couponExpires" type="date" value="' + esc(s.couponExpires) +
      '"></label>' +
      '<div class="choice-grid">' +
      '<button type="button" class="choice' + (s.couponActive ? ' active' : '') +
      '" data-coupon-active="1"><strong>' + esc(t('admin.couponActive')) +
      '</strong></button>' +
      '<button type="button" class="choice' + (!s.couponActive ? ' active' : '') +
      '" data-coupon-active="0"><strong>' + esc(t('admin.couponInactive')) +
      '</strong></button></div>' +
      '<button class="big-btn" type="button" id="couponSave"' +
      (s.busy ? ' disabled' : '') + '>' + esc(t('admin.couponSave')) +
      '</button></section>';
    if (s.coupons && !s.coupons.length) {
      html += '<div class="state-card"><p>' + esc(t('admin.couponEmpty')) +
        '</p></div>';
    }
    if (s.coupons) {
      html += s.coupons.map(function (c) {
        return '<div class="state-card"><div class="order-card-top"><strong>' +
          esc(c.code) + ' — ' + esc(c.title) + '</strong>' +
          '<span class="status-chip">' +
          esc(t(c.active ? 'admin.couponActive' : 'admin.couponInactive')) +
          '</span></div><p class="sub">' + esc(c.amount) + ' — ' +
          esc(t('admin.couponUsed')) + ' ' + esc(c.redemptionCount || 0) + ' ' +
          esc(t('admin.couponTimes')) + '</p>' +
          '<div class="offer-actions">' +
          '<button class="ghost-btn" type="button" data-coupon-edit="' +
          esc(c.id) + '">' + esc(t('admin.couponEdit')) + '</button>' +
          (c.active
            ? '<button class="ghost-btn" type="button" data-coupon-off="' +
              esc(c.id) + '">' + esc(t('admin.couponDeactivate')) + '</button>'
            : '') + '</div></div>';
      }).join('');
    }
    return html;
  }
  function adminAccountingHtml() {
    var s = adminState;
    var sum = s.acctSummary || {};
    var line = function (key, value) {
      return '<p class="sub">' + esc(t(key)) + ': <strong>' + esc(value || 0) +
        ' ' + esc(t('order.currency')) + '</strong></p>';
    };
    var html = '<h2>' + esc(t('admin.acctTitle')) + '</h2>' +
      '<p class="hint-line">' + esc(t('admin.historyNote')) + '</p>' +
      '<section class="state-card">' +
      line('admin.acctNetFees', sum.netPlatformFees) +
      line('work.customerFees', sum.customerFees) +
      line('admin.acctDebtAccrued', sum.captainDebtAccrued) +
      line('admin.acctDebtSettled', sum.captainDebtSettled) +
      line('admin.acctDebtOutstanding', sum.captainDebtOutstanding) +
      line('admin.acctStandardFees', sum.standardPlatformFees) +
      line('admin.acctRelief', sum.feeExemptionRelief) +
      line('admin.acctAdjustments', sum.feeAdjustments) +
      line('admin.acctPoints', sum.pointPurchases) +
      '<p class="sub">' + esc(t('admin.acctGrants')) + ': <strong>' +
      esc(sum.exemptionsGranted || 0) + '</strong></p></section>' +
      '<section class="state-card"><h2>' + esc(t('admin.settleTitle')) +
      '</h2><p class="hint-line">' + esc(t('admin.settleNote')) + '</p>' +
      '<div class="choice-grid">' +
      [['adjustment_credit', 'admin.settleCredit'],
       ['adjustment_debit', 'admin.settleDebit'],
       ['reversal', 'admin.settleReversal']].map(function (m) {
        return '<button type="button" class="choice' +
          (s.settleType === m[0] ? ' active' : '') +
          '" data-settle-type="' + m[0] + '"><strong>' + esc(t(m[1])) +
          '</strong></button>';
      }).join('') + '</div>' +
      (s.settleType === 'reversal'
        ? '<label class="field"><span>' + esc(t('admin.settleEntry')) +
          '</span><input id="settleEntry" value="' + esc(s.settleEntry) +
          '"></label>'
        : '<label class="field"><span>' + esc(t('admin.settleAmount')) +
          '</span><input id="settleAmount" type="number" min="0" step="0.01" value="' +
          esc(s.settleAmount) + '"></label>' +
          '<label class="field"><span>' + esc(t('admin.settleUser')) +
          '</span><input id="settleUser" value="' + esc(s.settleUser) +
          '"></label>' +
          '<label class="field"><span>' + esc(t('admin.settleOrder')) +
          '</span><input id="settleOrder" value="' + esc(s.settleOrder) +
          '"></label>') +
      '<label class="field"><span>' + esc(t('admin.settleReason')) + '</span>' +
      '<input id="settleReason" maxlength="300" value="' + esc(s.settleReason) +
      '"></label>' +
      '<button class="big-btn" type="button" id="settleApply"' +
      (s.busy ? ' disabled' : '') + '>' + esc(t('admin.settleApply')) +
      '</button></section>' +
      '<h2>' + esc(t('admin.ledgerTitle')) + '</h2>' +
      '<label class="field"><span>' + esc(t('admin.ledgerSearch')) + '</span>' +
      '<input id="ledgerSearch" type="search" value="' + esc(s.ledgerQuery) +
      '"></label>';
    if (s.ledger && !s.ledger.length) {
      html += '<div class="state-card"><p>' + esc(t('admin.ledgerEmpty')) +
        '</p></div>';
    }
    if (s.ledger) {
      var q = s.ledgerQuery.trim().toLowerCase();
      html += s.ledger.filter(function (r) {
        return !q || [r.id, r.type, r.user_id, r.order_id, r.reference]
          .join(' ').toLowerCase().indexOf(q) !== -1;
      }).map(function (r) {
        return '<div class="state-card"><div class="order-card-top"><strong>' +
          esc(r.type) + '</strong><span class="fare-big">' + esc(r.amount) +
          ' ' + esc(t('order.currency')) + '</span></div>' +
          '<p class="sub">' + esc(formatWhen(r.created_at)) + ' — ' +
          esc(r.id) + '</p>' +
          (r.type !== 'reversal'
            ? '<button class="ghost-btn" type="button" data-ledger-reverse="' +
              esc(r.id) + '">' + esc(t('admin.settleReverseThis')) + '</button>'
            : '') + '</div>';
      }).join('');
    }
    return html;
  }
  function adminExportsHtml() {
    var s = adminState;
    var allowed = EXPORT_DATASETS.filter(function (d) { return hasCap(d.cap); });
    var html = '<h2>' + esc(t('admin.exportsTitle')) + '</h2>' +
      '<details class="faq"><summary>' + esc(t('admin.exportsHelpQ')) +
      '</summary><p>' + esc(t('admin.exportsHelpA')) + '</p><p>' +
      esc(t('admin.exportsHelpB')) + '</p></details>';
    if (s.exportNotice) {
      html += '<p class="preview-note" role="status">' +
        esc(t(s.exportNotice)) + '</p>';
    }
    if (!allowed.length) {
      return html + '<div class="state-card"><p>' +
        esc(t('admin.exportsNone')) + '</p></div>';
    }
    return html + '<div class="services">' + allowed.map(function (d) {
      var busy = s.exportBusy === d.id;
      return '<button class="service" type="button" data-admin-export="' +
        d.id + '"' + (s.exportBusy ? ' disabled' : '') + '><span><strong>' +
        esc(t(busy ? 'admin.exportBusy' : d.label)) +
        '</strong></span></button>';
    }).join('') + '</div>';
  }
  function downloadAdminCsv(dataset) {
    var s = adminState;
    if (s.exportBusy || !hasCap(dataset.cap)) return;
    if (!navigator.onLine) {
      s.exportNotice = 'admin.exportFailed';
      renderAdmin();
      return;
    }
    s.exportBusy = dataset.id;
    s.exportNotice = '';
    renderAdmin();
    var chunks = [];
    var rows = 0;
    var truncated = false;
    var finish = function (notice) {
      s.exportBusy = '';
      s.exportNotice = notice;
      renderAdmin();
    };
    var save = function () {
      var url = URL.createObjectURL(new Blob(
        ['\ufeff' + chunks.join('\n')], { type: 'text/csv;charset=utf-8' }));
      var link = document.createElement('a');
      link.href = url;
      link.download = dataset.file;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
      finish(truncated ? 'admin.exportTruncated'
        : rows === 0 ? 'admin.exportEmpty' : 'admin.exportDone');
    };
    var page = function (cursor, pageNo) {
      var path = dataset.path;
      if (dataset.cursor) {
        path += '?limit=5000' + (cursor
          ? '&cursor=' + encodeURIComponent(cursor) : '');
      }
      var controller = typeof AbortController === 'function'
        ? new AbortController() : null;
      var timer = controller
        ? setTimeout(function () { controller.abort(); }, 60000) : null;
      fetch(path, {
        credentials: 'include',
        headers: { accept: 'text/csv' },
        signal: controller ? controller.signal : undefined,
      }).then(function (res) {
        return res.text().then(function (text) {
          return { res: res, text: text };
        });
      }).then(function (result) {
        if (timer) clearTimeout(timer);
        var res = result.res;
        if (!res.ok) {
          if (res.status === 401) { s.exportBusy = ''; openAuth('admin'); return; }
          finish(res.status === 403 ? 'admin.exportForbidden'
            : res.status === 429 ? 'admin.exportRate' : 'admin.exportFailed');
          return;
        }
        var type = res.headers.get('content-type') || '';
        if (type.indexOf('text/csv') === -1) {
          finish('admin.exportFailed');
          return;
        }
        var text = result.text.replace(/^\ufeff/, '');
        if (pageNo > 0) text = text.replace(/^.*\r?\n/, '');
        if (text) chunks.push(text.replace(/\r?\n$/, ''));
        var count = Number(res.headers.get('x-export-row-count') ||
          res.headers.get('x-accounting-export-row-count') || 0);
        if (isFinite(count)) rows += count;
        if (dataset.cursor) {
          var complete = res.headers.get(
            'x-accounting-export-is-complete') === 'true';
          var next = res.headers.get('x-accounting-export-next-cursor');
          if (!complete && next && pageNo < 199) { page(next, pageNo + 1); return; }
          /* Never present a partial file as complete. */
          truncated = !complete;
        } else {
          truncated = res.headers.get('x-export-truncated') === 'true' ||
            res.headers.get('x-export-is-complete') === 'false';
        }
        save();
      }).catch(function () {
        if (timer) clearTimeout(timer);
        finish('admin.exportFailed');
      });
    };
    page(null, 0);
  }
  function complaintStatusKey(status) {
    return status === 'open' ? 'admin.complaintOpen'
      : status === 'reviewing' ? 'admin.complaintReviewing'
      : status === 'proven' ? 'admin.complaintProven'
      : status === 'rejected' ? 'admin.complaintRejected'
      : 'admin.complaintResolved';
  }
  function adminComplaintsHtml() {
    var s = adminState;
    var html = '<h2>' + esc(t('admin.complaintsTitle')) + '</h2>' +
      '<label class="field"><span>' + esc(t('admin.complaintsSearch')) +
      '</span><input id="complaintSearch" type="search" value="' +
      esc(s.complaintQuery) + '"></label><div class="choice-grid">' +
      [['all', 'admin.complaintAll'], ['open', 'admin.complaintOpen'],
       ['reviewing', 'admin.complaintReviewing'],
       ['proven', 'admin.complaintProven'],
       ['rejected', 'admin.complaintRejected'],
       ['resolved', 'admin.complaintResolved']].map(function (m) {
        return '<button type="button" class="choice' +
          (s.complaintFilter === m[0] ? ' active' : '') +
          '" data-complaint-filter="' + m[0] + '"><strong>' + esc(t(m[1])) +
          '</strong></button>';
      }).join('') + '</div>';
    if (s.complaints && !s.complaints.length) {
      html += '<div class="state-card"><p>' + esc(t('admin.complaintsEmpty')) +
        '</p></div>';
    }
    if (s.complaints) {
      var q = s.complaintQuery.trim().toLowerCase();
      var supportOnly = currentUser.role === 'support' && !hasCap('trust.manage');
      html += s.complaints.filter(function (c) {
        if (s.complaintFilter !== 'all' && c.status !== s.complaintFilter) {
          return false;
        }
        return !q || [c.id, c.category, c.details, c.order_id]
          .join(' ').toLowerCase().indexOf(q) !== -1;
      }).map(function (c) {
        var open = c.status === 'open' || c.status === 'reviewing';
        var card = '<div class="state-card"><div class="order-card-top">' +
          '<strong>' + esc(t(c.category === 'dispute'
            ? 'admin.complaintDispute' : 'admin.complaintGeneral')) +
          '</strong><span class="status-chip">' +
          esc(t(complaintStatusKey(c.status))) + '</span></div>' +
          '<p class="sub">' + esc(c.details || '') + '</p>' +
          '<p class="sub">' + esc(formatWhen(c.created_at)) + '</p>';
        if (open) {
          card += '<label class="field"><span>' +
            esc(t('admin.complaintNote')) + '</span>' +
            '<input data-complaint-note="' + esc(c.id) + '" maxlength="1000" value="' +
            esc(s.complaintNotes[c.id] || '') + '"></label>';
          if (c.category === 'dispute' && !supportOnly) {
            card += '<p class="choice-label">' +
              esc(t('admin.complaintOutcome')) + '</p><div class="choice-grid">' +
              [['resume', 'admin.complaintResume'],
               ['cancel', 'admin.complaintCancelOrder']].map(function (m) {
                return '<button type="button" class="choice' +
                  (s.complaintOutcomes[c.id] === m[0] ? ' active' : '') +
                  '" data-complaint-outcome="' + esc(c.id) + ':' + m[0] +
                  '"><strong>' + esc(t(m[1])) + '</strong></button>';
              }).join('') + '</div>';
          }
          card += '<div class="offer-actions">';
          if (c.status === 'open') {
            card += '<button class="ghost-btn" type="button" data-complaint-act="' +
              esc(c.id) + ':reviewing">' + esc(t('admin.complaintReviewBtn')) +
              '</button>';
          }
          if (!supportOnly) {
            card += '<button class="ghost-btn" type="button" data-complaint-act="' +
              esc(c.id) + ':proven">' + esc(t('admin.complaintProveBtn')) +
              '</button>' +
              '<button class="ghost-btn" type="button" data-complaint-act="' +
              esc(c.id) + ':rejected">' + esc(t('admin.complaintRejectBtn')) +
              '</button>' +
              '<button class="ghost-btn" type="button" data-complaint-act="' +
              esc(c.id) + ':resolved">' + esc(t('admin.complaintResolveBtn')) +
              '</button>';
          }
          card += '</div>';
        }
        return card + '</div>';
      }).join('');
    }
    return html;
  }
  /* Fraud review signals reuse the existing server queue and review
     route as-is (trust.manage, never own flag, reason required, no
     automatic penalty). Known server reason codes get plain Arabic;
     a plain-Arabic server reason shows as written; any other code is
     never shown raw. */
  var FRAUD_REASON_KEYS = {
    completed_financials_review_required: 'admin.fraudReasonFinancials',
    coupon_shared_identity_review: 'admin.fraudReasonCouponIdentity',
    captain_document_shared_across_accounts: 'admin.fraudReasonDocumentShared',
    cancellation_burst_review: 'admin.fraudReasonCancelBurst',
    rating_collusion_review: 'admin.fraudReasonRatingCollusion',
    'Payment webhook checkout/amount/currency mismatch':
      'admin.fraudReasonPaymentMismatch',
    'Payment webhook event id reused with different payload':
      'admin.fraudReasonPaymentReuse',
  };
  function fraudReasonLabel(reason) {
    var key = FRAUD_REASON_KEYS[reason];
    if (key) return t(key);
    if (/[\u0600-\u06FF]/.test(String(reason || ''))) return String(reason);
    return t('admin.fraudReasonOther');
  }
  function adminFraudHtml() {
    var s = adminState;
    if (!hasCap('trust.manage')) {
      return '<div class="state-card"><p><strong>' +
        esc(t('admin.sectionForbidden')) + '</strong></p></div>';
    }
    var html = '<h2>' + esc(t('admin.fraudTitle')) + '</h2>' +
      '<details class="faq"><summary>' + esc(t('admin.fraudHelpQ')) +
      '</summary><p>' + esc(t('admin.fraudHelpA')) + '</p><p>' +
      esc(t('admin.fraudHelpB')) + '</p></details>' +
      '<label class="field"><span>' + esc(t('admin.fraudSearch')) +
      '</span><input id="fraudSearch" type="search" value="' +
      esc(s.fraudQuery) + '"></label><div class="choice-grid">' +
      [['open', 'admin.fraudOpen'], ['all', 'admin.fraudAll'],
       ['dismissed', 'admin.fraudDismissed'],
       ['confirmed', 'admin.fraudConfirmed']].map(function (m) {
        return '<button type="button" class="choice' +
          (s.fraudFilter === m[0] ? ' active' : '') +
          '" data-fraud-filter="' + m[0] + '"><strong>' + esc(t(m[1])) +
          '</strong></button>';
      }).join('') + '</div>';
    if (!s.fraudFlags) return html;
    if (!s.fraudFlags.length) {
      return html + '<div class="state-card"><p>' +
        esc(t('admin.fraudEmpty')) + '</p></div>';
    }
    var q = s.fraudQuery.trim().toLowerCase();
    var rows = s.fraudFlags.filter(function (f) {
      if (s.fraudFilter !== 'all' && f.status !== s.fraudFilter) return false;
      return !q || [f.user_name, fraudReasonLabel(f.reason)]
        .join(' ').toLowerCase().indexOf(q) !== -1;
    });
    if (!rows.length) {
      return html + '<div class="state-card"><p>' +
        esc(t('admin.fraudNoMatch')) + '</p></div>';
    }
    var severityKey = function (sev) {
      return sev === 'high' ? 'admin.fraudSeverityHigh'
        : sev === 'medium' ? 'admin.fraudSeverityMedium'
        : sev === 'low' ? 'admin.fraudSeverityLow'
        : 'admin.fraudSeverityOther';
    };
    var statusKey = function (status) {
      return status === 'dismissed' ? 'admin.fraudDismissed'
        : status === 'confirmed' ? 'admin.fraudConfirmed'
        : 'admin.fraudOpen';
    };
    return html + rows.map(function (f) {
      var card = '<div class="state-card"><div class="order-card-top">' +
        '<strong>' + esc(fraudReasonLabel(f.reason)) + '</strong>' +
        '<span class="status-chip">' + esc(t(statusKey(f.status))) +
        '</span></div>' +
        '<p class="sub">' + esc(t('admin.fraudAccount')) + ': ' +
        esc(f.user_name || t('admin.fraudUnknownAccount')) + '</p>' +
        '<p class="sub">' + esc(t(severityKey(f.severity))) +
        (f.order_id ? ' — ' + esc(t('admin.fraudLinkedOrder')) : '') +
        ' — ' + esc(formatWhen(f.created_at)) + '</p>';
      if (f.status === 'open') {
        if (currentUser && f.user_id === currentUser.id) {
          card += '<p class="sub">' + esc(t('admin.fraudOwnFlag')) + '</p>';
        } else {
          card += '<label class="field"><span>' +
            esc(t('admin.fraudDecisionReason')) + '</span>' +
            '<input data-fraud-note="' + esc(f.id) +
            '" maxlength="500" value="' +
            esc(s.fraudNotes[f.id] || '') + '"></label>' +
            '<div class="offer-actions">' +
            '<button class="ghost-btn" type="button" data-fraud-act="' +
            esc(f.id) + ':dismissed"' + (s.busy ? ' disabled' : '') + '>' +
            esc(t('admin.fraudDismissBtn')) + '</button>' +
            '<button class="ghost-btn" type="button" data-fraud-act="' +
            esc(f.id) + ':confirmed"' + (s.busy ? ' disabled' : '') + '>' +
            esc(t('admin.fraudConfirmBtn')) + '</button></div>';
        }
      }
      return card + '</div>';
    }).join('');
  }
  /* Trust incidents reuse the existing server queue and review route
     as-is (trust.manage, admin/developer only, support hard-blocked
     server-side, reason required, probation/restriction decided by
     the server policy, disputed order needs an explicit outcome).
     Names and linked order status come from the server payload. */
  var TRUST_TYPE_KEYS = {
    theft: 'close.catTheft', fraud: 'close.catFraud',
    safety: 'admin.trustTypeSafety', damage: 'close.catDamage',
    delay: 'close.catDelay', no_show: 'close.catNoShow',
    abuse: 'admin.trustTypeAbuse', payment: 'admin.trustTypePayment',
    quality: 'close.catQuality', other: 'admin.trustTypeOther',
  };
  function adminTrustHtml() {
    var s = adminState;
    if (['admin', 'developer'].indexOf(currentUser.role) === -1 ||
        !hasCap('trust.manage')) {
      return '<div class="state-card"><p><strong>' +
        esc(t('admin.trustForbidden')) + '</strong></p></div>';
    }
    var html = '<h2>' + esc(t('admin.trustTitle')) + '</h2>' +
      '<details class="faq"><summary>' + esc(t('admin.trustHelpQ')) +
      '</summary><p>' + esc(t('admin.trustHelpA')) + '</p><p>' +
      esc(t('admin.trustHelpB')) + '</p></details>' +
      '<label class="field"><span>' + esc(t('admin.trustSearch')) +
      '</span><input id="trustSearch" type="search" value="' +
      esc(s.trustQuery) + '"></label><div class="choice-grid">' +
      [['open', 'admin.teamOpen'], ['all', 'admin.trustAll'],
       ['proven', 'admin.complaintProven'],
       ['rejected', 'admin.complaintRejected'],
       ['resolved', 'admin.trustResolved']].map(function (m) {
        return '<button type="button" class="choice' +
          (s.trustFilter === m[0] ? ' active' : '') +
          '" data-trust-filter="' + m[0] + '"><strong>' + esc(t(m[1])) +
          '</strong></button>';
      }).join('') + '</div>';
    if (!s.trustIncidents) return html;
    if (!s.trustIncidents.length) {
      return html + '<div class="state-card"><p>' +
        esc(t('admin.trustEmpty')) + '</p></div>';
    }
    var statusKey = function (status) {
      return status === 'reported' ? 'admin.trustReported'
        : status === 'under_review' ? 'captain.status.pending'
        : status === 'proven' ? 'admin.complaintProven'
        : status === 'rejected' ? 'admin.complaintRejected'
        : 'admin.trustResolved';
    };
    var severityKey = function (sev) {
      return sev === 'serious' ? 'admin.trustSeveritySerious'
        : sev === 'medium' ? 'admin.trustSeverityMedium'
        : 'admin.trustSeverityMinor';
    };
    var q = s.trustQuery.trim().toLowerCase();
    var rows = s.trustIncidents.filter(function (i) {
      if (s.trustFilter === 'open' &&
          ['reported', 'under_review'].indexOf(i.status) === -1) {
        return false;
      }
      if (s.trustFilter !== 'all' && s.trustFilter !== 'open' &&
          i.status !== s.trustFilter) return false;
      return !q || [i.userName, i.reporterName,
        t(TRUST_TYPE_KEYS[i.type] || 'admin.trustTypeOther'), i.details]
        .join(' ').toLowerCase().indexOf(q) !== -1;
    });
    if (!rows.length) {
      return html + '<div class="state-card"><p>' +
        esc(t('admin.trustNoMatch')) + '</p></div>';
    }
    return html + rows.map(function (i) {
      var terminal = ['proven', 'rejected', 'resolved']
        .indexOf(i.status) !== -1;
      var card = '<div class="state-card"><div class="order-card-top">' +
        '<strong>' +
        esc(t(TRUST_TYPE_KEYS[i.type] || 'admin.trustTypeOther')) +
        '</strong><span class="status-chip">' +
        esc(t(statusKey(i.status))) + '</span></div>' +
        '<p class="sub">' + esc(t('admin.trustAccount')) + ': ' +
        esc(i.userName || t('admin.trustUnknownName')) +
        (i.reporterName ? ' — ' + esc(t('admin.trustReporter')) + ': ' +
          esc(i.reporterName) : '') + '</p>' +
        '<p class="sub">' + esc(t(severityKey(i.severity))) +
        (i.orderId ? ' — ' + esc(t('admin.fraudLinkedOrder')) : '') +
        ' — ' + esc(formatWhen(i.createdAt)) + '</p>';
      if (i.details) {
        card += '<p class="sub">' + esc(t('admin.trustDetails')) + ': ' +
          esc(i.details) + '</p>';
      }
      if (i.evidenceNote) {
        card += '<p class="sub">' + esc(t('admin.trustEvidence')) + ': ' +
          esc(i.evidenceNote) + '</p>';
      }
      if (i.reviewNote) {
        card += '<p class="sub">' + esc(t('admin.trustReviewNote')) +
          ': ' + esc(i.reviewNote) + '</p>';
      }
      if (i.status === 'proven' && i.probationUntil) {
        var restrictionKey = i.restriction === 'orders_paused'
          ? 'admin.trustRestrictionPaused'
          : i.restriction === 'limited_value'
            ? 'admin.trustRestrictionLimited'
            : 'admin.trustRestrictionMonitoring';
        card += '<p class="sub">' + esc(t(restrictionKey)) + ' — ' +
          esc(t('admin.trustProbationUntil')) + ' ' +
          esc(formatWhen(i.probationUntil)) + '</p>';
      }
      if (currentUser && i.userId === currentUser.id) {
        card += '<p class="sub">' + esc(t('admin.trustOwnIncident')) +
          '</p>';
        return card + '</div>';
      }
      if (terminal) {
        card += '<p class="sub">' + esc(t('admin.trustCorrectNote')) +
          '</p>';
      }
      if (i.orderStatus === 'disputed' && !terminal) {
        card += '<p class="sub"><strong>' +
          esc(t('admin.complaintOutcome')) +
          '</strong></p><div class="choice-grid">' +
          [['resume', 'admin.complaintResume'],
           ['cancel', 'admin.complaintCancelOrder']].map(function (m) {
            return '<button type="button" class="choice' +
              (s.trustOutcomes[i.id] === m[0] ? ' active' : '') +
              '" data-trust-outcome="' + esc(i.id) + ':' + m[0] +
              '"><strong>' + esc(t(m[1])) + '</strong></button>';
          }).join('') + '</div>';
      }
      var acts = [];
      if (i.status === 'reported') {
        acts.push(['under_review', 'admin.complaintReviewBtn']);
      }
      [['proven', 'admin.trustProveBtn'],
       ['rejected', 'admin.trustRejectBtn'],
       ['resolved', 'admin.trustResolveBtn']].forEach(function (a) {
        if (a[0] !== i.status) acts.push(a);
      });
      card += '<label class="field"><span>' +
        esc(t('admin.trustDecisionReason')) + '</span>' +
        '<input data-trust-note="' + esc(i.id) +
        '" maxlength="1000" value="' +
        esc(s.trustNotes[i.id] || '') + '"></label>' +
        '<div class="offer-actions">' + acts.map(function (a) {
          return '<button class="ghost-btn" type="button" ' +
            'data-trust-act="' + esc(i.id) + ':' + a[0] + '"' +
            (s.busy ? ' disabled' : '') + '>' +
            esc(t(a[1])) + '</button>';
        }).join('') + '</div>';
      return card + '</div>';
    }).join('');
  }
  /* Fee tiers reuse the existing server table and routes as-is
     (dashboard section=fee-tiers behind fees.view, create/deactivate
     behind fees.tiers, admin/developer only, support hard-blocked
     server-side even via a grant, reason required and audited, the
     fee is fixed on the order at acceptance so a tier change never
     reprices an accepted order). No rate is invented here: every
     number shown or sent is typed by the admin or read from the
     server, and a fare with no covering tier is refused by the
     server instead of being charged a guessed fee. The fee is the
     captain's alone and is never rendered on a customer screen. */
  function adminFeeTiersHtml() {
    var s = adminState;
    if (['admin', 'developer'].indexOf(currentUser.role) === -1 ||
        !hasCap('fees.tiers')) {
      return '<div class="state-card"><p><strong>' +
        esc(t('admin.tierForbidden')) + '</strong></p></div>';
    }
    var html = '<h2>' + esc(t('admin.tierTitle')) + '</h2>' +
      '<details class="faq"><summary>' + esc(t('admin.tierHelpQ')) +
      '</summary><p>' + esc(t('admin.tierHelpA')) + '</p><p>' +
      esc(t('admin.tierHelpB')) + '</p></details>';
    if (!s.feeTiers) return html;
    var covered = s.feeTiers.some(function (tier) {
      return Number(tier.minFare) <= 200.01 &&
        (tier.maxFare == null || Number(tier.maxFare) > 200);
    });
    html += '<div class="state-card"><p>' +
      (covered ? esc(t('admin.tierCovered'))
        : '<strong>' + esc(t('admin.tierNotCovered')) + '</strong> ' +
          esc(t('admin.tierStartHint'))) + '</p></div>';
    if (!s.feeTiers.length) {
      html += '<div class="state-card"><p>' +
        esc(t('admin.tierEmpty')) + '</p></div>';
    }
    html += s.feeTiers.map(function (tier) {
      return '<div class="state-card"><div class="order-card-top">' +
        '<strong>' + esc(t('work.feeRange')) + ' ' +
        esc(tier.minFare) + ' ' + esc(t('work.feeTo')) + ' ' +
        (tier.maxFare == null ? esc(t('admin.tierOpen'))
          : esc(tier.maxFare)) + ' ' + esc(t('order.currency')) +
        '</strong><span class="status-chip">' +
        esc(t('admin.tierFeeIs')) + ': ' +
        (Number(tier.fee) === 0 ? esc(t('admin.tierFree'))
          : money(tier.fee)) + '</span></div>' +
        '<label class="field"><span>' +
        esc(t('admin.tierOffReason')) + '</span>' +
        '<input data-tier-off-reason="' + esc(tier.id) +
        '" maxlength="500" value="' +
        esc(s.tierOffReasons[tier.id] || '') + '"></label>' +
        '<button class="ghost-btn" type="button" data-tier-off="' +
        esc(tier.id) + '"' + (s.busy ? ' disabled' : '') + '>' +
        esc(t('admin.tierOffBtn')) + '</button></div>';
    }).join('');
    html += '<div class="state-card"><h3>' +
      esc(t('admin.tierAddTitle')) + '</h3>' +
      '<label class="field"><span>' + esc(t('admin.tierMin')) +
      '</span><input id="tierMin" type="number" min="30" step="0.01" ' +
      'inputmode="decimal" value="' + esc(s.tierMin) + '"></label>' +
      '<label class="field"><span>' + esc(t('admin.tierMax')) +
      '</span><input id="tierMax" type="number" min="30" step="0.01" ' +
      'inputmode="decimal" value="' + esc(s.tierMax) + '"></label>' +
      '<label class="field"><span>' + esc(t('admin.tierFee')) +
      '</span><input id="tierFee" type="number" min="0" step="1" ' +
      'inputmode="numeric" value="' + esc(s.tierFee) + '"></label>' +
      '<label class="field"><span>' + esc(t('admin.tierReason')) +
      '</span><input id="tierReason" maxlength="500" value="' +
      esc(s.tierReason) + '"></label>' +
      '<button class="ghost-btn" type="button" id="tierAdd"' +
      (s.busy ? ' disabled' : '') + '>' +
      esc(t('admin.tierAddBtn')) + '</button></div>';
    return html;
  }
  /* Disputed point purchases reuse the existing server queue and
     decision routes as-is (points.manage, support hard-blocked, never
     own purchase, reason required, transfer reference for confirm and
     refund, unused points clawed and used points held by the server).
     A non-Arabic server status reason is never shown raw. */
  function adminPurchasesHtml() {
    var s = adminState;
    if (currentUser.role === 'support' || !hasCap('points.manage')) {
      return '<div class="state-card"><p><strong>' +
        esc(t('admin.sectionForbidden')) + '</strong></p></div>';
    }
    var html = '<h2>' + esc(t('admin.purchTitle')) + '</h2>' +
      '<details class="faq"><summary>' + esc(t('admin.purchHelpQ')) +
      '</summary><p>' + esc(t('admin.purchHelpA')) + '</p><p>' +
      esc(t('admin.purchHelpB')) + '</p></details>' +
      '<label class="field"><span>' + esc(t('admin.purchSearch')) +
      '</span><input id="purchSearch" type="search" value="' +
      esc(s.purchQuery) + '"></label><div class="choice-grid">' +
      [['disputed', 'admin.purchDisputed'],
       ['pending', 'admin.purchPending'],
       ['confirmed', 'admin.purchConfirmed'],
       ['all', 'admin.purchAll']].map(function (m) {
        return '<button type="button" class="choice' +
          (s.purchFilter === m[0] ? ' active' : '') +
          '" data-purch-filter="' + m[0] + '"><strong>' + esc(t(m[1])) +
          '</strong></button>';
      }).join('') + '</div>';
    if (!s.purchases) return html;
    if (!s.purchases.length) {
      return html + '<div class="state-card"><p>' +
        esc(t('admin.purchEmpty')) + '</p></div>';
    }
    var q = s.purchQuery.trim().toLowerCase();
    var rows = s.purchases.filter(function (p) {
      if (s.purchFilter !== 'all' && p.status !== s.purchFilter) return false;
      return !q || String(p.captain_name || '').toLowerCase()
        .indexOf(q) !== -1;
    });
    if (!rows.length) {
      return html + '<div class="state-card"><p>' +
        esc(t('admin.purchNoMatch')) + '</p></div>';
    }
    var statusKey = function (status) {
      return status === 'disputed' ? 'admin.purchDisputed'
        : status === 'pending' ? 'admin.purchPending'
        : status === 'confirmed' ? 'admin.purchConfirmed'
        : status === 'rejected' ? 'admin.purchStatusRejected'
        : status === 'refunded' ? 'admin.purchStatusRefunded'
        : status === 'expired' ? 'admin.purchStatusExpired'
        : status === 'failed' ? 'admin.purchStatusFailed'
        : 'admin.purchStatusOther';
    };
    return html + rows.map(function (p) {
      var card = '<div class="state-card"><div class="order-card-top">' +
        '<strong>' + esc(p.points) + ' ' + esc(t('admin.purchPoints')) +
        ' · ' + esc(p.amount) + ' ' + esc(t('order.currency')) +
        '</strong><span class="status-chip">' +
        esc(t(statusKey(p.status))) + '</span></div>' +
        '<p class="sub">' + esc(t('admin.purchCaptain')) + ': ' +
        esc(p.captain_name || t('admin.purchUnknownCaptain')) +
        ' — ' + esc(formatWhen(p.created_at)) + '</p>';
      if (Number(p.held_points || 0) > 0) {
        card += '<p class="sub">' + esc(t('admin.purchHeld')) + ': ' +
          esc(p.held_points) + '</p>';
      }
      if (Number(p.clawed_points || 0) > 0) {
        card += '<p class="sub">' + esc(t('admin.purchClawed')) + ': ' +
          esc(p.clawed_points) + '</p>';
      }
      if (p.status_reason &&
          /[\u0600-\u06FF]/.test(String(p.status_reason))) {
        card += '<p class="sub">' + esc(p.status_reason) + '</p>';
      }
      var acts = [];
      if (['pending', 'disputed'].indexOf(p.status) !== -1 &&
          !p.confirmed_at) {
        acts = [['confirm', 'admin.purchConfirmBtn'],
          ['reject', 'admin.purchRejectBtn']];
        if (p.status === 'pending') {
          acts.push(['dispute', 'admin.purchDisputeBtn']);
        }
      } else if (['confirmed', 'disputed'].indexOf(p.status) !== -1 &&
          p.confirmed_at) {
        acts = [['refund', 'admin.purchRefundBtn']];
        if (p.status === 'confirmed') {
          acts.push(['dispute', 'admin.purchDisputeBtn']);
        }
        if (p.status === 'disputed') {
          acts.push(['resolve', 'admin.purchResolveBtn']);
        }
      }
      if (acts.length) {
        if (currentUser && p.captain_id === currentUser.id) {
          card += '<p class="sub">' + esc(t('admin.purchOwn')) + '</p>';
        } else {
          card += '<label class="field"><span>' +
            esc(t('admin.purchReason')) + '</span>' +
            '<input data-purch-note="' + esc(p.id) +
            '" maxlength="500" value="' +
            esc(s.purchNotes[p.id] || '') + '"></label>' +
            '<label class="field"><span>' +
            esc(t('admin.purchReference')) + '</span>' +
            '<input data-purch-ref="' + esc(p.id) +
            '" maxlength="120" value="' +
            esc(s.purchRefs[p.id] || '') + '"></label>' +
            '<div class="offer-actions">' + acts.map(function (a) {
              return '<button class="ghost-btn" type="button" ' +
                'data-purch-act="' + esc(p.id) + ':' + a[0] + '"' +
                (s.busy ? ' disabled' : '') + '>' +
                esc(t(a[1])) + '</button>';
            }).join('') + '</div>';
        }
      }
      return card + '</div>';
    }).join('');
  }
  function adminSettingValueText(entry) {
    if (!entry.valueValid) return t('admin.settingsInvalid');
    if (entry.type === 'boolean' || typeof entry.value === 'boolean') {
      return t(entry.value ? 'admin.settingsOn' : 'admin.settingsOff');
    }
    return entry.value === null || entry.value === undefined
      ? t('admin.settingsInvalid') : String(entry.value);
  }
  function adminSettingsHtml() {
    var s = adminState;
    if (!hasCap('settings.view')) {
      return '<div class="state-card"><p><strong>' +
        esc(t('admin.settingsForbidden')) + '</strong></p></div>';
    }
    var html = '<h2>' + esc(t('admin.settingsTitle')) + '</h2>' +
      '<details class="faq"><summary>' + esc(t('admin.settingsHelpQ')) +
      '</summary><p>' + esc(t('admin.settingsHelpA')) + '</p><p>' +
      esc(t('admin.settingsHelpB')) + '</p></details>';
    if (!s.settings) return html;
    if (!s.settingsCanManage) {
      html += '<p class="hint-line">' + esc(t('admin.settingsViewOnly')) + '</p>';
    }
    if (!s.settings.length) {
      html += '<div class="state-card"><p>' +
        esc(t('admin.settingsEmpty')) + '</p></div>';
    } else {
      html += s.settings.map(function (entry) {
        var card = '<div class="state-card"><div class="order-card-top">' +
          '<strong>' + esc(entry.label || '') + '</strong>' +
          '<span class="status-chip">' +
          esc(adminSettingValueText(entry)) + '</span></div>' +
          '<p class="sub">' + esc(t('admin.settingsCurrent')) + ': ' +
          esc(adminSettingValueText(entry)) + '</p>' +
          '<p class="sub">' + esc(t('admin.settingsUpdated')) + ': ' +
          esc(formatWhen(entry.updatedAt)) + '</p>';
        if (s.settingsCanManage) {
          var draft = s.settingValues[entry.key];
          var current = draft !== undefined ? draft
            : entry.type === 'boolean' ? String(Boolean(entry.value))
            : entry.value === null || entry.value === undefined ? ''
            : String(entry.value);
          card += '<label class="field"><span>' +
            esc(t('admin.settingsNew')) + '</span>' +
            (entry.type === 'boolean'
              ? '<select data-setting-value="' + esc(entry.key) + '">' +
                '<option value="true"' +
                (current === 'true' ? ' selected' : '') + '>' +
                esc(t('admin.settingsOn')) + '</option>' +
                '<option value="false"' +
                (current === 'false' ? ' selected' : '') + '>' +
                esc(t('admin.settingsOff')) + '</option></select>'
              : '<input data-setting-value="' + esc(entry.key) + '"' +
                (entry.type === 'number'
                  ? ' type="number" inputmode="decimal"' : '') +
                ' value="' + esc(current) + '">') +
            '</label><label class="field"><span>' +
            esc(t('admin.settingsReason')) + '</span>' +
            '<input data-setting-reason="' + esc(entry.key) +
            '" maxlength="300" value="' +
            esc(s.settingReasons[entry.key] || '') + '"></label>' +
            '<button class="ghost-btn" type="button" data-setting-save="' +
            esc(entry.key) + '"' + (s.busy ? ' disabled' : '') + '>' +
            esc(t('admin.settingsSave')) + '</button>';
        }
        return card + '</div>';
      }).join('');
    }
    if (s.settingsHidden > 0) {
      html += '<p class="hint-line">' + esc(t('admin.settingsHidden')) +
        ': ' + esc(s.settingsHidden) + '</p>';
    }
    return html;
  }
  /* Failed-notification resend reuses the existing server queue and
     retry route as-is (notifications.manage, failed FCM only, reason
     required, max 3 manual retries counted in audit, already-sent
     never resent, incident switch honoured server-side). Known
     failure codes get plain Arabic; any other code is never raw. */
  var NOTIF_ERROR_KEYS = {
    attempts_exhausted: 'admin.notifErrExhausted',
    fcm_send_failed: 'admin.notifErrSend',
    QUOTA_EXCEEDED: 'admin.notifErrQuota',
    UNAVAILABLE: 'admin.notifErrUnavailable',
    UNREGISTERED: 'admin.notifErrInvalid',
    invalid_token: 'admin.notifErrInvalid',
  };
  function notifErrorLabel(code) {
    var key = NOTIF_ERROR_KEYS[code];
    return t(key || 'admin.notifErrOther');
  }
  function adminNotifHtml() {
    var s = adminState;
    if (!hasCap('notifications.manage')) {
      return '<div class="state-card"><p><strong>' +
        esc(t('admin.sectionForbidden')) + '</strong></p></div>';
    }
    var html = '<h2>' + esc(t('admin.notifTitle')) + '</h2>' +
      '<details class="faq"><summary>' + esc(t('admin.notifHelpQ')) +
      '</summary><p>' + esc(t('admin.notifHelpA')) + '</p><p>' +
      esc(t('admin.notifHelpB')) + '</p></details>' +
      '<label class="field"><span>' + esc(t('admin.notifSearch')) +
      '</span><input id="notifSearch" type="search" value="' +
      esc(s.notifQuery) + '"></label><div class="choice-grid">' +
      [['failed', 'admin.notifFailed'], ['all', 'admin.notifAll'],
       ['sent', 'admin.notifSent'],
       ['waiting', 'admin.notifWaiting']].map(function (m) {
        return '<button type="button" class="choice' +
          (s.notifFilter === m[0] ? ' active' : '') +
          '" data-notif-filter="' + m[0] + '"><strong>' + esc(t(m[1])) +
          '</strong></button>';
      }).join('') + '</div>';
    if (!s.notifDeliveries) return html;
    if (!s.notifDeliveries.length) {
      return html + '<div class="state-card"><p>' +
        esc(t('admin.notifEmpty')) + '</p></div>';
    }
    var q = s.notifQuery.trim().toLowerCase();
    var rows = s.notifDeliveries.filter(function (d) {
      if (s.notifFilter === 'failed' && d.status !== 'failed') return false;
      if (s.notifFilter === 'sent' && d.status !== 'sent') return false;
      if (s.notifFilter === 'waiting' &&
          ['pending', 'pending_provider'].indexOf(d.status) === -1) {
        return false;
      }
      return !q || [d.user_name, d.notification_title]
        .join(' ').toLowerCase().indexOf(q) !== -1;
    });
    if (!rows.length) {
      return html + '<div class="state-card"><p>' +
        esc(t('admin.notifNoMatch')) + '</p></div>';
    }
    var statusKey = function (status) {
      return status === 'failed' ? 'admin.notifStatusFailed'
        : status === 'sent' ? 'admin.notifStatusSent'
        : status === 'pending' || status === 'pending_provider'
          ? 'admin.notifStatusPending'
        : status === 'invalid_token' ? 'admin.notifStatusInvalid'
        : status === 'suppressed' ? 'admin.notifStatusSuppressed'
        : status === 'batched' ? 'admin.notifStatusBatched'
        : status === 'cancelled' ? 'admin.notifStatusCancelled'
        : 'admin.notifStatusOther';
    };
    return html + rows.map(function (d) {
      var manualRetries = Number(d.manual_retries || 0);
      var card = '<div class="state-card"><div class="order-card-top">' +
        '<strong>' +
        esc(d.notification_title || t('admin.notifUnknownTitle')) +
        '</strong><span class="status-chip">' +
        esc(t(statusKey(d.status))) + '</span></div>' +
        '<p class="sub">' + esc(t('admin.notifRecipient')) + ': ' +
        esc(d.user_name || t('admin.notifUnknownRecipient')) + '</p>' +
        '<p class="sub">' + esc(t('admin.notifAttempts')) + ': ' +
        esc(Number(d.attempts || 0)) + ' — ' +
        esc(t('admin.notifManualRetries')) + ': ' + esc(manualRetries) +
        ' — ' + esc(formatWhen(d.updated_at || d.created_at)) + '</p>';
      if (d.status === 'failed') {
        card += '<p class="sub">' + esc(notifErrorLabel(d.last_error)) +
          '</p>';
        if (manualRetries >= 3) {
          card += '<p class="sub">' + esc(t('admin.notifRetryLimit')) +
            '</p>';
        } else {
          card += '<label class="field"><span>' +
            esc(t('admin.notifReason')) + '</span>' +
            '<input data-notif-reason="' + esc(d.id) +
            '" maxlength="500" value="' +
            esc(s.notifReasons[d.id] || '') + '"></label>' +
            '<div class="offer-actions">' +
            '<button class="ghost-btn" type="button" data-notif-retry="' +
            esc(d.id) + '"' + (s.busy ? ' disabled' : '') + '>' +
            esc(t('admin.notifRetryBtn')) + '</button></div>';
        }
      }
      return card + '</div>';
    }).join('');
  }
  /* Team measurement + task sessions reuse the existing server routes
     as-is (team.metrics.view for metrics, team.tasks.use for own
     sessions, team.tasks.manage to see/touch others; ordinary support
     is explicitly granted the first two and the server scopes them to
     own work). Names only, never raw account ids; unknown category or
     status is a generic Arabic line, never the raw code. */
  var TEAM_CATEGORIES = ['support', 'orders', 'verification',
    'accounting', 'development', 'other'];
  function teamDuration(seconds) {
    if (seconds === null || seconds === undefined ||
        !isFinite(Number(seconds))) return t('admin.teamNoSample');
    var n = Math.max(0, Math.round(Number(seconds)));
    if (n < 60) return n + ' ' + t('admin.teamSeconds');
    if (n < 3600) return Math.round(n / 60) + ' ' + t('admin.teamMinutes');
    if (n < 86400) {
      return (Math.round(n / 360) / 10) + ' ' + t('admin.teamHours');
    }
    return (Math.round(n / 8640) / 10) + ' ' + t('admin.teamDaysUnit');
  }
  function teamRate(value) {
    return value === null || value === undefined
      ? t('admin.teamNoSample') : value + '%';
  }
  function teamStat(labelKey, value) {
    return '<div class="state-card"><p class="sub">' + esc(t(labelKey)) +
      '</p><p><strong>' + esc(value) + '</strong></p></div>';
  }
  function adminTeamHtml() {
    var s = adminState;
    if (!hasCap('team.metrics.view') && !hasCap('team.tasks.use')) {
      return '<div class="state-card"><p><strong>' +
        esc(t('admin.sectionForbidden')) + '</strong></p></div>';
    }
    var html = '<h2>' + esc(t('admin.teamTitle')) + '</h2>' +
      '<details class="faq"><summary>' + esc(t('admin.teamHelpQ')) +
      '</summary><p>' + esc(t('admin.teamHelpA')) + '</p><p>' +
      esc(t('admin.teamHelpB')) + '</p></details>';
    if (s.teamPartialError) {
      html += '<div class="state-card" role="alert"><p>' +
        esc(t(s.teamPartialError)) + '</p></div>';
    }
    if (hasCap('team.metrics.view')) {
      html += '<div class="choice-grid">' + [7, 30, 90].map(function (d) {
        return '<button type="button" class="choice' +
          (s.teamDays === d ? ' active' : '') + '" data-team-days="' + d +
          '"><strong>' + esc(t('admin.teamLastDays')) + ' ' + d + ' ' +
          esc(t('admin.teamDaysUnit')) + '</strong></button>';
      }).join('') + '</div>';
      var m = s.teamMetrics;
      if (m) {
        var sup = m.support || {}; var tk = m.tasks || {};
        var sla = sup.sla || {}; var meas = m.measurement || {};
        var trunc = meas.truncated || {};
        html += '<p class="hint-line">' + esc(t(m.scope === 'team'
          ? 'admin.teamScopeTeam' : 'admin.teamScopeOwn')) + ' — ' +
          esc(formatWhen(meas.periodStart)) + ' ← ' +
          esc(formatWhen(m.generatedAt)) + '</p>';
        if (trunc.threads || trunc.events || trunc.tasks) {
          html += '<p class="hint-line">' +
            esc(t('admin.teamTruncated')) + '</p>';
        }
        html += teamStat('admin.teamThreads', Number(sup.threads || 0)) +
          teamStat('admin.teamOpen', Number(sup.open || 0) + ' — ' +
            t('admin.teamUnassigned') + ': ' + Number(sup.unassigned || 0)) +
          teamStat('admin.teamFirstReply',
            teamDuration(sup.firstResponse && sup.firstResponse.medianSeconds)) +
          teamStat('admin.teamAssignTime',
            teamDuration(sup.assignment && sup.assignment.medianSeconds)) +
          teamStat('admin.teamResolveTime',
            teamDuration(sup.resolution && sup.resolution.medianSeconds)) +
          teamStat('admin.teamSla', teamRate(sla.rate) + ' — ' +
            t('admin.teamSlaMet') + ': ' + Number(sla.met || 0) + ' - ' +
            t('admin.teamSlaLate') + ': ' + Number(sla.breached || 0) +
            ' - ' + t('admin.teamSlaOverdue') + ': ' +
            Number(sla.pendingOverdue || 0)) +
          teamStat('admin.teamReopened', Number(sup.reopened || 0) +
            ' (' + teamRate(sup.reopenRate) + ')') +
          teamStat('admin.teamClosedNoReply',
            Number(sup.closedWithoutReply || 0) + ' (' +
            teamRate(sup.closedWithoutReplyRate) + ')') +
          teamStat('admin.teamTaskSessions', Number(tk.sessions || 0) +
            ' — ' + t('admin.teamTaskRunning') + ': ' +
            Number(tk.running || 0) + ' - ' + t('admin.teamTaskPaused') +
            ': ' + Number(tk.paused || 0) + ' - ' +
            t('admin.teamTaskClosed') + ': ' + Number(tk.closed || 0)) +
          teamStat('admin.teamTaskTime', teamDuration(tk.totalSeconds) +
            (Number(tk.staleRunning || 0)
              ? ' — ' + t('admin.teamTaskStale') + ': ' +
                Number(tk.staleRunning)
              : ''));
        if (!sla.decisionReady) {
          html += '<p class="hint-line">' +
            esc(t('admin.teamSmallSample')) + '</p>';
        }
        var staff = Array.isArray(m.staff) ? m.staff : [];
        if (staff.length) {
          html += '<h3>' + esc(t('admin.teamStaffTitle')) + '</h3>' +
            staff.map(function (row) {
              return '<div class="state-card"><p><strong>' +
                esc(row.name || t('admin.teamUnknownMember')) +
                '</strong></p><p class="sub">' +
                esc(t('admin.teamStaffAssigned')) + ': ' +
                esc(Number(row.assigned || 0)) + ' — ' +
                esc(t('admin.teamStaffReplies')) + ': ' +
                esc(Number(row.firstResponses || 0) +
                  Number(row.staffReplies || 0)) + ' — ' +
                esc(t('admin.teamStaffResolved')) + ': ' +
                esc(Number(row.resolved || 0)) + ' — ' +
                esc(t('admin.teamClosedNoReply')) + ': ' +
                esc(Number(row.closedWithoutReply || 0)) + ' — ' +
                esc(t('admin.teamTaskSessions')) + ': ' +
                esc(Number(row.taskSessions || 0)) + ' (' +
                esc(teamDuration(row.taskSeconds)) + ')</p></div>';
            }).join('');
        }
        if (m.onboarding) {
          var ob = m.onboarding;
          var cohortLine = function (labelKey, c) {
            if (!c || c.suppressed) {
              return '<p class="sub">' + esc(t(labelKey)) + ': ' +
                esc(t('admin.teamCohortHidden')) + '</p>';
            }
            return '<p class="sub">' + esc(t(labelKey)) + ': ' +
              esc(Number(c.completed || 0)) + ' / ' +
              esc(Number(c.accounts || 0)) + ' (' +
              esc(teamRate(c.completionRate)) + ')' +
              (c.medianSeconds === null || c.medianSeconds === undefined
                ? '' : ' — ' + esc(teamDuration(c.medianSeconds))) +
              '</p>';
          };
          html += '<div class="state-card"><p><strong>' +
            esc(t('admin.teamOnboardingTitle')) + '</strong></p>' +
            cohortLine('admin.teamObCustomer', ob.customer) +
            cohortLine('admin.teamObCaptainOffer', ob.captainFirstOffer) +
            cohortLine('admin.teamObCaptainAccepted',
              ob.captainFirstAccepted) +
            cohortLine('admin.teamObCaptainVerified', ob.captainVerified) +
            '</div>';
        }
        if (m.retention) {
          var rt = m.retention;
          var retLine = function (labelKey, cmp) {
            var cur = cmp && cmp.current; var prev = cmp && cmp.previous;
            if (!cur || cur.suppressed) {
              return '<p class="sub">' + esc(t(labelKey)) + ': ' +
                esc(t('admin.teamCohortHidden')) + '</p>';
            }
            return '<p class="sub">' + esc(t(labelKey)) + ': ' +
              esc(teamRate(cur.returnRate)) + ' — ' +
              esc(t('admin.teamRetentionPrev')) + ': ' +
              esc(prev && !prev.suppressed
                ? teamRate(prev.returnRate) : t('admin.teamCohortHidden')) +
              (cmp.decisionReady &&
                cmp.deltaPercentagePoints !== null &&
                cmp.deltaPercentagePoints !== undefined
                ? ' — ' + esc(t('admin.teamRetentionDelta')) + ': ' +
                  esc(cmp.deltaPercentagePoints)
                : ' — ' + esc(t('admin.teamSmallSample'))) + '</p>';
          };
          html += '<div class="state-card"><p><strong>' +
            esc(t('admin.teamRetentionTitle')) + '</strong></p>' +
            retLine('admin.teamRetCustomer', rt.customer) +
            retLine('admin.teamRetCaptain', rt.captain) +
            retLine('admin.teamRetCoupon', rt.coupon) + '</div>';
        }
      }
    }
    if (hasCap('team.tasks.use')) {
      html += '<h3>' + esc(t('admin.teamTasksTitle')) + '</h3>';
      var ownRunning = (s.teamTasks || []).some(function (task) {
        return task.status === 'running' && currentUser &&
          String(task.userId) === String(currentUser.id);
      });
      if (ownRunning) {
        html += '<p class="hint-line">' +
          esc(t('admin.teamOwnRunning')) + '</p>';
      } else {
        html += '<label class="field"><span>' +
          esc(t('admin.teamTaskName')) + '</span>' +
          '<input id="teamTaskTitle" maxlength="120" value="' +
          esc(s.teamTitle) + '"></label>' +
          '<label class="field"><span>' +
          esc(t('admin.teamTaskCategory')) + '</span>' +
          '<select id="teamTaskCategory">' + TEAM_CATEGORIES.map(
            function (c) {
              return '<option value="' + c + '"' +
                (s.teamCategory === c ? ' selected' : '') + '>' +
                esc(t('admin.teamCat.' + c)) + '</option>';
            }).join('') + '</select></label>' +
          '<div class="offer-actions"><button class="ghost-btn" ' +
          'type="button" id="teamTaskStart"' +
          (s.busy ? ' disabled' : '') + '>' +
          esc(t('admin.teamTaskStart')) + '</button></div>';
      }
      html += '<label class="field"><span>' +
        esc(t('admin.teamSearch')) + '</span>' +
        '<input id="teamSearch" type="search" value="' +
        esc(s.teamQuery) + '"></label><div class="choice-grid">' +
        [['open', 'admin.teamFilterOpen'],
         ['running', 'admin.teamTaskRunning'],
         ['paused', 'admin.teamTaskPaused'],
         ['closed', 'admin.teamTaskClosed'],
         ['all', 'admin.teamFilterAll']].map(function (f) {
          return '<button type="button" class="choice' +
            (s.teamFilter === f[0] ? ' active' : '') +
            '" data-team-filter="' + f[0] + '"><strong>' +
            esc(t(f[1])) + '</strong></button>';
        }).join('') + '</div>';
      if (s.teamTasksTruncated) {
        html += '<p class="hint-line">' +
          esc(t('admin.teamTasksTruncated')) + '</p>';
      }
      if (s.teamTasks) {
        if (!s.teamTasks.length) {
          html += '<div class="state-card"><p>' +
            esc(t('admin.teamTasksEmpty')) + '</p></div>';
        } else {
          var q = s.teamQuery.trim().toLowerCase();
          var rows = s.teamTasks.filter(function (task) {
            if (s.teamFilter === 'open' && task.status === 'closed') {
              return false;
            }
            if (['running', 'paused', 'closed'].indexOf(s.teamFilter) !== -1 &&
                task.status !== s.teamFilter) return false;
            return !q || [task.title, task.userName].join(' ')
              .toLowerCase().indexOf(q) !== -1;
          });
          if (!rows.length) {
            html += '<div class="state-card"><p>' +
              esc(t('admin.teamNoMatch')) + '</p></div>';
          } else {
            html += rows.map(function (task) {
              var mine = currentUser &&
                String(task.userId) === String(currentUser.id);
              var canTouch = mine || s.teamCanManage;
              var statusKey = task.status === 'running'
                ? 'admin.teamTaskRunning'
                : task.status === 'paused' ? 'admin.teamTaskPaused'
                : task.status === 'closed' ? 'admin.teamTaskClosed'
                : 'admin.teamTaskOther';
              var card = '<div class="state-card">' +
                '<div class="order-card-top"><strong>' +
                esc(task.title || t('admin.teamTaskUntitled')) +
                '</strong><span class="status-chip">' +
                esc(t(statusKey)) + '</span></div>' +
                '<p class="sub">' +
                esc(task.userName || t('admin.teamUnknownMember')) +
                ' — ' + esc(t(TEAM_CATEGORIES.indexOf(task.category) !== -1
                  ? 'admin.teamCat.' + task.category
                  : 'admin.teamCat.other')) + ' — ' +
                esc(teamDuration(task.elapsedSeconds)) +
                (task.stale ? ' — ' + esc(t('admin.teamTaskStaleOne'))
                  : '') + '</p>' +
                '<p class="sub">' + esc(formatWhen(task.startedAt)) +
                '</p>';
              if (canTouch && task.status !== 'closed') {
                card += '<div class="offer-actions">';
                if (task.status === 'running') {
                  card += '<button class="ghost-btn" type="button" ' +
                    'data-team-act="' + esc(task.id) + ':pause"' +
                    (s.busy ? ' disabled' : '') + '>' +
                    esc(t('admin.teamTaskPause')) + '</button>';
                }
                if (task.status === 'paused') {
                  card += '<button class="ghost-btn" type="button" ' +
                    'data-team-act="' + esc(task.id) + ':resume"' +
                    (s.busy ? ' disabled' : '') + '>' +
                    esc(t('admin.teamTaskResume')) + '</button>';
                }
                card += '<button class="ghost-btn" type="button" ' +
                  'data-team-act="' + esc(task.id) + ':close"' +
                  (s.busy ? ' disabled' : '') + '>' +
                  esc(t('admin.teamTaskClose')) + '</button></div>';
              }
              return card + '</div>';
            }).join('');
          }
        }
      }
    }
    return html;
  }

  function adminSwitchesHtml() {
    var s = adminState;
    if (currentUser.role !== 'developer' || !hasCap('system.manage')) {
      return '<div class="state-card"><p><strong>' +
        esc(t('admin.sectionForbidden')) + '</strong></p></div>';
    }
    var names = { money: 'admin.switchMoney', coupons: 'admin.switchCoupons',
      notifications: 'admin.switchNotifications',
      newOrders: 'admin.switchNewOrders' };
    var html = '<h2>' + esc(t('admin.switchesTitle')) + '</h2>' +
      '<p class="hint-line">' + esc(t('admin.switchesNote')) + '</p>' +
      '<label class="field"><span>' + esc(t('admin.switchReason')) + '</span>' +
      '<input id="switchReason" maxlength="300" value="' + esc(s.switchReason) +
      '"></label>';
    if (s.switches) {
      html += s.switches.map(function (sw) {
        return '<div class="state-card"><div class="order-card-top"><strong>' +
          esc(t(names[sw.name] || 'admin.actSwitches')) + '</strong>' +
          '<span class="status-chip">' +
          esc(t(sw.paused ? 'admin.switchPaused' : 'admin.switchRunning')) +
          '</span></div>' +
          (sw.reason ? '<p class="sub">' + esc(sw.reason) + '</p>' : '') +
          '<p class="sub">' + esc(formatWhen(sw.updatedAt)) + '</p>' +
          '<button class="ghost-btn" type="button" data-switch-toggle="' +
          esc(sw.name) + ':' + (sw.paused ? 'resume' : 'pause') + '"' +
          (s.busy ? ' disabled' : '') + '>' +
          esc(t(sw.paused ? 'admin.switchResume' : 'admin.switchPause')) +
          '</button></div>';
      }).join('');
    }
    return html;
  }
  function adminAuditHtml() {
    var s = adminState;
    var html = '<h2>' + esc(t('admin.auditTitle')) + '</h2>' +
      '<label class="field"><span>' + esc(t('admin.auditSearch')) + '</span>' +
      '<input id="auditSearch" type="search" value="' + esc(s.auditQuery) +
      '"></label>';
    if (s.auditRows && !s.auditRows.length) {
      html += '<div class="state-card"><p>' + esc(t('admin.auditEmpty')) +
        '</p></div>';
    }
    if (s.auditRows) {
      var q = s.auditQuery.trim().toLowerCase();
      html += s.auditRows.filter(function (r) {
        return !q || [r.actor_id, r.entity, r.entity_id, r.action, r.metadata]
          .join(' ').toLowerCase().indexOf(q) !== -1;
      }).map(function (r) {
        return '<div class="state-card"><p><strong>' + esc(r.action) +
          '</strong></p><p class="sub">' + esc(t('admin.auditEntity')) + ': ' +
          esc(r.entity) + ' — ' + esc(r.entity_id || '') + '</p>' +
          '<p class="sub">' + esc(t('admin.auditActor')) + ': ' +
          esc(r.actor_id || '') + ' — ' + esc(formatWhen(r.created_at)) +
          '</p></div>';
      }).join('');
    }
    return html;
  }
  function syncAdminInputs() {
    var elVal = function (id) {
      var el = adminRegion.querySelector(id);
      return el ? el.value : null;
    };
    var v;
    v = elVal('#adminCaptainSearch'); if (v !== null) adminState.captainQuery = v;
    v = elVal('#adminFeePercent'); if (v !== null) adminState.feePercent = v;
    v = elVal('#adminFeeAmount'); if (v !== null) adminState.feeAmount = v;
    v = elVal('#adminFeeReason'); if (v !== null) adminState.feeReason = v;
    v = elVal('#adminManagerNote'); if (v !== null) adminState.managerNote = v;
    v = elVal('#adminGrantCount'); if (v !== null) adminState.grantCount = v;
    v = elVal('#adminGrantReason'); if (v !== null) adminState.grantReason = v;
    v = elVal('#adminDebtAmount'); if (v !== null) adminState.debtAmount = v;
    v = elVal('#adminDebtMethod'); if (v !== null) adminState.debtMethod = v;
    v = elVal('#adminDebtReference'); if (v !== null) adminState.debtReference = v;
    v = elVal('#adminCapUserSearch'); if (v !== null) adminState.capUserQuery = v;
    v = elVal('#adminCapReason'); if (v !== null) adminState.capReason = v;
    var revoke = adminRegion.querySelector('[data-revoke-reason]');
    if (revoke) adminState.revokeReason = revoke.value;
    v = elVal('#adminUserSearch'); if (v !== null) adminState.userQuery = v;
    v = elVal('#adminUserReason'); if (v !== null) adminState.userReason = v;
    v = elVal('#couponCode'); if (v !== null) adminState.couponCode = v;
    v = elVal('#couponTitle'); if (v !== null) adminState.couponTitle = v;
    v = elVal('#couponAmount'); if (v !== null) adminState.couponAmount = v;
    v = elVal('#couponMax'); if (v !== null) adminState.couponMax = v;
    v = elVal('#couponPerUser'); if (v !== null) adminState.couponPerUser = v;
    v = elVal('#couponExpires'); if (v !== null) adminState.couponExpires = v;
    v = elVal('#settleAmount'); if (v !== null) adminState.settleAmount = v;
    v = elVal('#settleUser'); if (v !== null) adminState.settleUser = v;
    v = elVal('#settleOrder'); if (v !== null) adminState.settleOrder = v;
    v = elVal('#settleEntry'); if (v !== null) adminState.settleEntry = v;
    v = elVal('#settleReason'); if (v !== null) adminState.settleReason = v;
    v = elVal('#ledgerSearch'); if (v !== null) adminState.ledgerQuery = v;
    v = elVal('#complaintSearch');
    if (v !== null) adminState.complaintQuery = v;
    v = elVal('#switchReason'); if (v !== null) adminState.switchReason = v;
    adminRegion.querySelectorAll('[data-setting-value]').forEach(function (el) {
      adminState.settingValues[el.getAttribute('data-setting-value')] = el.value;
    });
    adminRegion.querySelectorAll('[data-setting-reason]').forEach(function (el) {
      adminState.settingReasons[el.getAttribute('data-setting-reason')] = el.value;
    });
    v = elVal('#auditSearch'); if (v !== null) adminState.auditQuery = v;
    adminRegion.querySelectorAll('[data-complaint-note]').forEach(function (el) {
      adminState.complaintNotes[el.getAttribute('data-complaint-note')] = el.value;
    });
    v = elVal('#fraudSearch'); if (v !== null) adminState.fraudQuery = v;
    adminRegion.querySelectorAll('[data-fraud-note]').forEach(function (el) {
      adminState.fraudNotes[el.getAttribute('data-fraud-note')] = el.value;
    });
    v = elVal('#trustSearch'); if (v !== null) adminState.trustQuery = v;
    adminRegion.querySelectorAll('[data-trust-note]').forEach(function (el) {
      adminState.trustNotes[el.getAttribute('data-trust-note')] = el.value;
    });
    v = elVal('#tierMin'); if (v !== null) adminState.tierMin = v;
    v = elVal('#tierMax'); if (v !== null) adminState.tierMax = v;
    v = elVal('#tierFee'); if (v !== null) adminState.tierFee = v;
    v = elVal('#tierReason'); if (v !== null) adminState.tierReason = v;
    adminRegion.querySelectorAll('[data-tier-off-reason]')
      .forEach(function (el) {
        adminState.tierOffReasons[el.getAttribute('data-tier-off-reason')] =
          el.value;
      });
    v = elVal('#purchSearch'); if (v !== null) adminState.purchQuery = v;
    adminRegion.querySelectorAll('[data-purch-note]').forEach(function (el) {
      adminState.purchNotes[el.getAttribute('data-purch-note')] = el.value;
    });
    adminRegion.querySelectorAll('[data-purch-ref]').forEach(function (el) {
      adminState.purchRefs[el.getAttribute('data-purch-ref')] = el.value;
    });
    v = elVal('#notifSearch'); if (v !== null) adminState.notifQuery = v;
    v = elVal('#teamSearch'); if (v !== null) adminState.teamQuery = v;
    v = elVal('#teamTaskTitle'); if (v !== null) adminState.teamTitle = v;
    v = elVal('#teamTaskCategory');
    if (v !== null) adminState.teamCategory = v;
    adminRegion.querySelectorAll('[data-notif-reason]').forEach(function (el) {
      adminState.notifReasons[el.getAttribute('data-notif-reason')] = el.value;
    });
  }
  function bindAdmin() {
    var search = adminRegion.querySelector('#adminSearch');
    if (search) search.addEventListener('input', function () {
      adminState.query = search.value;
      var pos = search.selectionStart;
      renderAdmin();
      var again = adminRegion.querySelector('#adminSearch');
      if (again) { again.focus(); again.setSelectionRange(pos, pos); }
    });
    adminRegion.querySelectorAll('[data-admin-action]').forEach(function (el) {
      el.addEventListener('click', function () {
        var id = el.getAttribute('data-admin-action');
        adminState.notice = '';
        adminState.error = '';
        if (id === 'hiring') { openHiring(); return; }
        if (id === 'support') { openChat(''); return; }
        adminState.section = id;
        renderAdmin();
        if (id === 'orders') loadAdminOrders();
        else if (id === 'caps') loadAdminCaps();
        else if (id === 'fees' || id === 'exports') renderAdmin();
        else loadAdminSection(id);
      });
    });
    var back = adminRegion.querySelector('#adminBack');
    if (back) back.addEventListener('click', function () {
      syncAdminInputs();
      adminState.section = '';
      adminState.error = '';
      renderAdmin();
    });
    var retry = adminRegion.querySelector('#adminRetry');
    if (retry) retry.addEventListener('click', function () {
      if (adminState.section === 'orders') loadAdminOrders();
      else if (adminState.section === 'caps') loadAdminCaps();
      else if (adminState.section === 'exports' ||
        adminState.section === 'fees') renderAdmin();
      else if (adminState.section) loadAdminSection(adminState.section);
      else renderAdmin();
    });
    adminRegion.querySelectorAll('[data-admin-export]').forEach(function (el) {
      el.addEventListener('click', function () {
        var id = el.getAttribute('data-admin-export');
        var dataset = EXPORT_DATASETS.filter(function (d) {
          return d.id === id;
        })[0];
        if (dataset) downloadAdminCsv(dataset);
      });
    });
    var ordersSearch = adminRegion.querySelector('#adminOrdersSearch');
    if (ordersSearch) ordersSearch.addEventListener('input', function () {
      adminState.ordersQuery = ordersSearch.value;
      var pos = ordersSearch.selectionStart;
      renderAdmin();
      var again = adminRegion.querySelector('#adminOrdersSearch');
      if (again) { again.focus(); again.setSelectionRange(pos, pos); }
    });
    var captainFind = adminRegion.querySelector('#adminCaptainFind');
    if (captainFind) captainFind.addEventListener('click', function () {
      syncAdminInputs();
      adminState.loading = true;
      renderAdmin();
      searchAdminUsers(adminState.captainQuery, 'captain', function (users) {
        adminState.loading = false;
        adminState.captains = users;
        renderAdmin();
      });
    });
    adminRegion.querySelectorAll('[data-admin-captain]').forEach(function (el) {
      el.addEventListener('click', function () {
        var id = el.getAttribute('data-admin-captain');
        adminState.captain = (adminState.captains || []).filter(function (u) {
          return u.id === id;
        })[0] || { id: id };
        adminState.captainOrders = null;
        adminState.exemptions = null;
        loadCaptainOrders();
      });
    });
    adminRegion.querySelectorAll('[data-fee-order]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncAdminInputs();
        var id = el.getAttribute('data-fee-order');
        adminState.feeOrderId = adminState.feeOrderId === id ? '' : id;
        adminState.feePreview = null;
        renderAdmin();
      });
    });
    adminRegion.querySelectorAll('[data-fee-mode]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncAdminInputs();
        adminState.feeMode = el.getAttribute('data-fee-mode');
        adminState.feePreview = null;
        renderAdmin();
      });
    });
    var feePreviewBtn = adminRegion.querySelector('#adminFeePreviewBtn');
    if (feePreviewBtn) feePreviewBtn.addEventListener('click', function () {
      feePreview(adminState.feeOrderId, adminState, 'admin');
    });
    var feeApplyBtn = adminRegion.querySelector('#adminFeeApply');
    if (feeApplyBtn) feeApplyBtn.addEventListener('click', function () {
      feeApply(adminState.feeOrderId, adminState, 'admin');
    });
    var grantBtn = adminRegion.querySelector('#adminGrantApply');
    if (grantBtn) grantBtn.addEventListener('click', function () {
      syncAdminInputs();
      if (String(adminState.grantReason).trim().length < 3 ||
        !(Number(adminState.grantCount) >= 1)) {
        adminState.notice = 'admin.grantFailed';
        renderAdmin();
        return;
      }
      var body = {
        userId: adminState.captain.id, kind: 'orders',
        orders: Number(adminState.grantCount),
        reason: adminState.grantReason.trim(),
      };
      var sig = JSON.stringify(body);
      if (!adminState.grantKey || adminState.grantSig !== sig) {
        adminState.grantKey = newClientKey();
        adminState.grantSig = sig;
      }
      body.idempotencyKey = adminState.grantKey;
      adminState.busy = 'grant';
      renderAdmin();
      api('/api/admin/power/fee-exemptions', { method: 'POST', body: body })
        .then(function () {
          adminState.busy = '';
          adminState.grantKey = '';
          adminState.grantSig = '';
          adminState.notice = 'admin.grantDone';
          renderAdmin();
          loadCaptainOrders();
        }).catch(function () {
          adminState.busy = '';
          adminState.notice = 'admin.grantFailed';
          renderAdmin();
        });
    });
    var debtBtn = adminRegion.querySelector('#adminDebtSettle');
    if (debtBtn) debtBtn.addEventListener('click', function () {
      var amountEl = adminRegion.querySelector('#adminDebtAmount');
      var methodEl = adminRegion.querySelector('#adminDebtMethod');
      var refEl = adminRegion.querySelector('#adminDebtReference');
      adminState.debtAmount = amountEl ? amountEl.value : '';
      adminState.debtMethod = methodEl ? methodEl.value : 'cash';
      adminState.debtReference = refEl ? refEl.value : '';
      if (!(Number(adminState.debtAmount) > 0) || !adminState.captain) {
        adminState.notice = 'admin.debtSettleFailed';
        renderAdmin();
        return;
      }
      var body = { amount: Number(adminState.debtAmount),
        method: adminState.debtMethod, reference: adminState.debtReference };
      var sig = JSON.stringify(body) + adminState.captain.id;
      if (!adminState.debtKey || adminState.debtSig !== sig) {
        adminState.debtKey = newClientKey();
        adminState.debtSig = sig;
      }
      body.idempotencyKey = adminState.debtKey;
      adminState.busy = 'debt';
      renderAdmin();
      api('/api/admin/power/captains/' +
        encodeURIComponent(adminState.captain.id) + '/debt-settlements',
        { method: 'POST', body: body }).then(function (data) {
          adminState.busy = '';
          adminState.debtKey = '';
          adminState.debtSig = '';
          adminState.debtAmount = '';
          adminState.debtReference = '';
          if (data && data.captainDebt) adminState.captainDebt = data.captainDebt;
          adminState.notice = 'admin.debtSettleDone';
          renderAdmin();
          loadCaptainOrders();
        }).catch(function () {
          adminState.busy = '';
          adminState.notice = 'admin.debtSettleFailed';
          renderAdmin();
        });
    });
    adminRegion.querySelectorAll('[data-revoke-free]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncAdminInputs();
        if (String(adminState.revokeReason).trim().length < 3) {
          adminState.notice = 'admin.revokeFailed';
          renderAdmin();
          return;
        }
        adminState.busy = 'revoke';
        renderAdmin();
        api('/api/admin/power/fee-exemptions/' +
          encodeURIComponent(el.getAttribute('data-revoke-free')) + '/revoke', {
            method: 'POST', body: { reason: adminState.revokeReason.trim() },
          }).then(function () {
            adminState.busy = '';
            adminState.notice = 'admin.revokeDone';
            renderAdmin();
            loadCaptainOrders();
          }).catch(function () {
            adminState.busy = '';
            adminState.notice = 'admin.revokeFailed';
            renderAdmin();
          });
      });
    });
    adminRegion.querySelectorAll('[data-cap-subject]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncAdminInputs();
        adminState.capSubjectType = el.getAttribute('data-cap-subject');
        renderAdmin();
      });
    });
    adminRegion.querySelectorAll('[data-cap-role]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncAdminInputs();
        adminState.capRole = el.getAttribute('data-cap-role');
        renderAdmin();
      });
    });
    adminRegion.querySelectorAll('[data-cap-key]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncAdminInputs();
        adminState.capKey = el.getAttribute('data-cap-key');
        renderAdmin();
      });
    });
    adminRegion.querySelectorAll('[data-cap-action]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncAdminInputs();
        adminState.capAction = el.getAttribute('data-cap-action');
        renderAdmin();
      });
    });
    adminRegion.querySelectorAll('[data-cap-days]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncAdminInputs();
        adminState.capDays = el.getAttribute('data-cap-days');
        renderAdmin();
      });
    });
    adminRegion.querySelectorAll('[data-cap-user]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncAdminInputs();
        adminState.capUserId = el.getAttribute('data-cap-user');
        renderAdmin();
      });
    });
    var capFind = adminRegion.querySelector('#adminCapUserFind');
    if (capFind) capFind.addEventListener('click', function () {
      syncAdminInputs();
      searchAdminUsers(adminState.capUserQuery, '', function (users) {
        adminState.users = users;
        renderAdmin();
      });
    });
    var capApply = adminRegion.querySelector('#adminCapApply');
    if (capApply) capApply.addEventListener('click', function () {
      syncAdminInputs();
      var subjectId = adminState.capSubjectType === 'role'
        ? adminState.capRole : adminState.capUserId;
      if (!subjectId || !adminState.capKey ||
        String(adminState.capReason).trim().length < 3) {
        adminState.notice = 'admin.capsNeedPick';
        renderAdmin();
        return;
      }
      adminState.busy = 'cap';
      renderAdmin();
      api('/api/admin/power/capabilities', {
        method: 'POST',
        body: {
          subjectType: adminState.capSubjectType, subjectId: subjectId,
          capability: adminState.capKey, action: adminState.capAction,
          reason: adminState.capReason.trim(),
          expiresAt: adminState.capAction === 'revoke' ? null
            : new Date(Date.now() + Number(adminState.capDays) * 86400000).toISOString(),
        },
      }).then(function () {
        adminState.busy = '';
        adminState.notice = 'admin.capsDone';
        renderAdmin();
        loadSession();
      }).catch(function () {
        adminState.busy = '';
        adminState.notice = 'admin.capsFailed';
        renderAdmin();
      });
    });
    var userFind = adminRegion.querySelector('#adminUserFind');
    if (userFind) userFind.addEventListener('click', function () {
      syncAdminInputs(); loadAdminSection('users');
    });
    adminRegion.querySelectorAll('[data-admin-user]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncAdminInputs();
        var id = el.getAttribute('data-admin-user');
        adminState.userSel = (adminState.usersList || []).filter(function (u) {
          return u.id === id;
        })[0] || { id: id };
        adminState.userRoles = (adminState.userSel.grantedRoles ||
          [adminState.userSel.role]).slice();
        renderAdmin();
      });
    });
    adminRegion.querySelectorAll('[data-user-role]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncAdminInputs();
        var r = el.getAttribute('data-user-role');
        var i = adminState.userRoles.indexOf(r);
        if (i === -1) adminState.userRoles.push(r);
        else adminState.userRoles.splice(i, 1);
        renderAdmin();
      });
    });
    adminRegion.querySelectorAll('[data-ban-dur]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncAdminInputs();
        adminState.banDur = el.getAttribute('data-ban-dur');
        renderAdmin();
      });
    });
    var userAction = function (action, extra) {
      syncAdminInputs();
      if (String(adminState.userReason).trim().length < 3) {
        adminState.notice = 'admin.userNeedReason'; renderAdmin(); return;
      }
      if (!window.confirm(t('admin.userConfirm'))) return;
      var body = { action: action, reason: adminState.userReason.trim() };
      Object.keys(extra || {}).forEach(function (k) { body[k] = extra[k]; });
      adminState.busy = 'user'; renderAdmin();
      api('/api/admin/power/users/' +
        encodeURIComponent(adminState.userSel.id) + '/action',
        { method: 'POST', body: body }).then(function (data) {
          adminState.busy = '';
          if (data && data.user) adminState.userSel = data.user;
          adminState.notice = 'admin.userDone'; renderAdmin();
          loadAdminSection('users');
        }).catch(function () {
          adminState.busy = ''; adminState.notice = 'admin.userFailed';
          renderAdmin();
        });
    };
    var bindUserBtn = function (id, fn) {
      var el = adminRegion.querySelector(id);
      if (el) el.addEventListener('click', fn);
    };
    adminRegion.querySelectorAll('[data-role-days]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncAdminInputs();
        adminState.roleDays = el.getAttribute('data-role-days');
        renderAdmin();
      });
    });
    bindUserBtn('#adminUserMode', function () {
      userAction('mode', { roles: adminState.userRoles.slice(),
        activeRole: adminState.userRoles[0],
        expiresAt: new Date(Date.now() +
          Number(adminState.roleDays) * 86400000).toISOString() });
    });
    bindUserBtn('#adminUserBan', function () {
      userAction('ban', adminState.banDur === 'permanent'
        ? { permanent: true }
        : { permanent: false, durationHours: Number(adminState.banDur) });
    });
    bindUserBtn('#adminUserReactivate', function () {
      userAction('reactivate', {});
    });
    bindUserBtn('#adminUserSessions', function () {
      userAction('revoke_sessions', {});
    });
    bindUserBtn('#adminUserClose', function () { userAction('close', {}); });
    adminRegion.querySelectorAll('[data-coupon-aud]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncAdminInputs();
        adminState.couponAudience = el.getAttribute('data-coupon-aud');
        renderAdmin();
      });
    });
    adminRegion.querySelectorAll('[data-coupon-reward]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncAdminInputs();
        adminState.couponReward = el.getAttribute('data-coupon-reward');
        renderAdmin();
      });
    });
    adminRegion.querySelectorAll('[data-coupon-active]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncAdminInputs();
        adminState.couponActive =
          el.getAttribute('data-coupon-active') === '1';
        renderAdmin();
      });
    });
    adminRegion.querySelectorAll('[data-coupon-edit]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncAdminInputs();
        var c = (adminState.coupons || []).filter(function (x) {
          return x.id === el.getAttribute('data-coupon-edit');
        })[0];
        if (!c) return;
        adminState.couponEditId = c.id;
        adminState.couponCode = c.code; adminState.couponTitle = c.title;
        adminState.couponAudience = c.audience;
        adminState.couponReward = c.rewardType;
        adminState.couponAmount = String(c.amount);
        adminState.couponMax = c.maxRedemptions ? String(c.maxRedemptions) : '';
        adminState.couponPerUser = String(c.perUserLimit || 1);
        adminState.couponExpires = c.expiresAt ? c.expiresAt.slice(0, 10) : '';
        adminState.couponActive = Boolean(c.active);
        renderAdmin(); window.scrollTo(0, 0);
      });
    });
    adminRegion.querySelectorAll('[data-coupon-off]').forEach(function (el) {
      el.addEventListener('click', function () {
        if (!window.confirm(t('admin.couponConfirmOff'))) return;
        adminState.busy = 'coupon'; renderAdmin();
        api('/api/admin/coupons/' +
          encodeURIComponent(el.getAttribute('data-coupon-off')),
          { method: 'DELETE' }).then(function () {
            adminState.busy = ''; adminState.notice = 'admin.couponDone';
            renderAdmin(); loadAdminSection('coupons');
          }).catch(function () {
            adminState.busy = ''; adminState.notice = 'admin.couponFailed';
            renderAdmin();
          });
      });
    });
    var couponSave = adminRegion.querySelector('#couponSave');
    if (couponSave) couponSave.addEventListener('click', function () {
      syncAdminInputs();
      var body = {
        code: adminState.couponCode.trim().toUpperCase(),
        title: adminState.couponTitle.trim(),
        audience: adminState.couponAudience,
        rewardType: adminState.couponReward,
        amount: Number(adminState.couponAmount),
        maxRedemptions: adminState.couponMax
          ? Number(adminState.couponMax) : null,
        perUserLimit: Number(adminState.couponPerUser) || 1,
        expiresAt: adminState.couponExpires
          ? new Date(adminState.couponExpires + 'T23:59:59').toISOString()
          : null,
        active: adminState.couponActive,
      };
      adminState.busy = 'coupon'; renderAdmin();
      api(adminState.couponEditId
        ? '/api/admin/coupons/' + encodeURIComponent(adminState.couponEditId)
        : '/api/admin/coupons', {
          method: adminState.couponEditId ? 'PATCH' : 'POST', body: body,
        }).then(function () {
          adminState.busy = ''; adminState.couponEditId = '';
          adminState.notice = 'admin.couponDone'; renderAdmin();
          loadAdminSection('coupons');
        }).catch(function () {
          adminState.busy = ''; adminState.notice = 'admin.couponFailed';
          renderAdmin();
        });
    });
    adminRegion.querySelectorAll('[data-settle-type]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncAdminInputs();
        adminState.settleType = el.getAttribute('data-settle-type');
        renderAdmin();
      });
    });
    adminRegion.querySelectorAll('[data-ledger-reverse]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncAdminInputs();
        adminState.settleType = 'reversal';
        adminState.settleEntry = el.getAttribute('data-ledger-reverse');
        renderAdmin(); window.scrollTo(0, 0);
      });
    });
    var settleApply = adminRegion.querySelector('#settleApply');
    if (settleApply) settleApply.addEventListener('click', function () {
      syncAdminInputs();
      var body = { type: adminState.settleType,
        reason: adminState.settleReason.trim() };
      if (adminState.settleType === 'reversal') {
        body.reversesEntryId = adminState.settleEntry.trim();
      } else {
        body.amount = Number(adminState.settleAmount);
        if (adminState.settleUser.trim()) {
          body.userId = adminState.settleUser.trim();
        }
        if (adminState.settleOrder.trim()) {
          body.orderId = adminState.settleOrder.trim();
        }
      }
      if (body.reason.length < 3) {
        adminState.notice = 'admin.settleFailed'; renderAdmin(); return;
      }
      var sig = JSON.stringify(body);
      if (!adminState.settleKey || adminState.settleSig !== sig) {
        adminState.settleKey = newClientKey(); adminState.settleSig = sig;
      }
      body.idempotencyKey = adminState.settleKey;
      adminState.busy = 'settle'; renderAdmin();
      api('/api/admin/power/accounting/adjustments',
        { method: 'POST', body: body }).then(function () {
          adminState.busy = ''; adminState.settleKey = '';
          adminState.settleSig = ''; adminState.notice = 'admin.settleDone';
          renderAdmin(); loadAdminSection('accounting');
        }).catch(function () {
          adminState.busy = ''; adminState.notice = 'admin.settleFailed';
          renderAdmin();
        });
    });
    var ledgerSearch = adminRegion.querySelector('#ledgerSearch');
    if (ledgerSearch) ledgerSearch.addEventListener('input', function () {
      adminState.ledgerQuery = ledgerSearch.value;
      var pos = ledgerSearch.selectionStart; renderAdmin();
      var again = adminRegion.querySelector('#ledgerSearch');
      if (again) { again.focus(); again.setSelectionRange(pos, pos); }
    });
    var complaintSearch = adminRegion.querySelector('#complaintSearch');
    if (complaintSearch) complaintSearch.addEventListener('input', function () {
      syncAdminInputs();
      adminState.complaintQuery = complaintSearch.value;
      var pos = complaintSearch.selectionStart; renderAdmin();
      var again = adminRegion.querySelector('#complaintSearch');
      if (again) { again.focus(); again.setSelectionRange(pos, pos); }
    });
    adminRegion.querySelectorAll('[data-complaint-filter]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncAdminInputs();
        adminState.complaintFilter = el.getAttribute('data-complaint-filter');
        renderAdmin();
      });
    });
    adminRegion.querySelectorAll('[data-complaint-outcome]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncAdminInputs();
        var parts = el.getAttribute('data-complaint-outcome').split(String.fromCharCode(58));
        adminState.complaintOutcomes[parts[0]] = parts[1];
        renderAdmin();
      });
    });
    adminRegion.querySelectorAll('[data-complaint-act]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncAdminInputs();
        var parts = el.getAttribute('data-complaint-act').split(String.fromCharCode(58));
        var body = { status: parts[1],
          note: (adminState.complaintNotes[parts[0]] || '').trim() };
        if (adminState.complaintOutcomes[parts[0]]) {
          body.outcome = adminState.complaintOutcomes[parts[0]];
        }
        adminState.busy = 'complaint'; renderAdmin();
        api('/api/admin/complaints/' + encodeURIComponent(parts[0]) + '/status',
          { method: 'POST', body: body }).then(function () {
            adminState.busy = ''; adminState.notice = 'admin.complaintDone';
            renderAdmin(); loadAdminSection('complaints');
          }).catch(function () {
            adminState.busy = ''; adminState.notice = 'admin.complaintFailed';
            renderAdmin();
          });
      });
    });
    var fraudSearch = adminRegion.querySelector('#fraudSearch');
    if (fraudSearch) fraudSearch.addEventListener('input', function () {
      syncAdminInputs();
      adminState.fraudQuery = fraudSearch.value;
      var pos = fraudSearch.selectionStart; renderAdmin();
      var again = adminRegion.querySelector('#fraudSearch');
      if (again) { again.focus(); again.setSelectionRange(pos, pos); }
    });
    adminRegion.querySelectorAll('[data-fraud-filter]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncAdminInputs();
        adminState.fraudFilter = el.getAttribute('data-fraud-filter');
        renderAdmin();
      });
    });
    adminRegion.querySelectorAll('[data-fraud-act]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncAdminInputs();
        if (!hasCap('trust.manage') || adminState.busy) return;
        var parts = el.getAttribute('data-fraud-act').split(String.fromCharCode(58));
        var reason = (adminState.fraudNotes[parts[0]] || '').trim();
        if (reason.length < 3) {
          adminState.notice = 'admin.fraudNeedReason';
          renderAdmin();
          return;
        }
        if (!window.confirm(t('admin.fraudConfirm'))) return;
        adminState.busy = 'fraud'; renderAdmin();
        api('/api/admin/fraud-flags/' + encodeURIComponent(parts[0]) + '/review',
          { method: 'POST', body: { decision: parts[1], reason: reason } })
          .then(function () {
            adminState.busy = ''; adminState.notice = 'admin.fraudDone';
            delete adminState.fraudNotes[parts[0]];
            renderAdmin(); loadAdminSection('fraud');
          }).catch(function (err) {
            adminState.busy = '';
            if (err && err.status === 409) {
              adminState.notice = 'admin.fraudAlready';
              renderAdmin(); loadAdminSection('fraud');
              return;
            }
            adminState.notice = err && err.status === 403
              ? 'admin.fraudForbidden' : 'admin.fraudFailed';
            renderAdmin();
          });
      });
    });
    var trustSearch = adminRegion.querySelector('#trustSearch');
    if (trustSearch) trustSearch.addEventListener('input', function () {
      syncAdminInputs();
      adminState.trustQuery = trustSearch.value;
      var pos = trustSearch.selectionStart; renderAdmin();
      var again = adminRegion.querySelector('#trustSearch');
      if (again) { again.focus(); again.setSelectionRange(pos, pos); }
    });
    adminRegion.querySelectorAll('[data-trust-filter]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncAdminInputs();
        adminState.trustFilter = el.getAttribute('data-trust-filter');
        renderAdmin();
      });
    });
    adminRegion.querySelectorAll('[data-trust-outcome]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncAdminInputs();
        var parts = el.getAttribute('data-trust-outcome')
          .split(String.fromCharCode(58));
        adminState.trustOutcomes[parts[0]] = parts[1];
        renderAdmin();
      });
    });
    adminRegion.querySelectorAll('[data-trust-act]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncAdminInputs();
        if (['admin', 'developer'].indexOf(currentUser.role) === -1 ||
            !hasCap('trust.manage') || adminState.busy) return;
        var parts = el.getAttribute('data-trust-act')
          .split(String.fromCharCode(58));
        var note = (adminState.trustNotes[parts[0]] || '').trim();
        if (note.length < 3) {
          adminState.notice = 'admin.trustNeedReason';
          renderAdmin();
          return;
        }
        var incident = (adminState.trustIncidents || []).filter(
          function (i) { return i.id === parts[0]; })[0];
        var body = { decision: parts[1], note: note };
        if (incident && incident.orderStatus === 'disputed' &&
            parts[1] !== 'under_review') {
          if (!adminState.trustOutcomes[parts[0]]) {
            adminState.notice = 'admin.trustNeedOutcome';
            renderAdmin();
            return;
          }
          body.outcome = adminState.trustOutcomes[parts[0]];
        }
        if (!window.confirm(t('admin.trustConfirm'))) return;
        adminState.busy = 'trust'; renderAdmin();
        api('/api/admin/incidents/' + encodeURIComponent(parts[0]) +
          '/review', { method: 'POST', body: body })
          .then(function () {
            adminState.busy = ''; adminState.notice = 'admin.trustDone';
            delete adminState.trustNotes[parts[0]];
            delete adminState.trustOutcomes[parts[0]];
            renderAdmin(); loadAdminSection('trust');
          }).catch(function (err) {
            adminState.busy = '';
            if (err && err.status === 409) {
              adminState.notice = 'admin.trustAlready';
              renderAdmin(); loadAdminSection('trust');
              return;
            }
            adminState.notice = err && err.status === 403
              ? 'admin.trustForbidden' : 'admin.trustFailed';
            renderAdmin();
          });
      });
    });
    var tierAdd = adminRegion.querySelector('#tierAdd');
    if (tierAdd) tierAdd.addEventListener('click', function () {
      syncAdminInputs();
      if (['admin', 'developer'].indexOf(currentUser.role) === -1 ||
          !hasCap('fees.tiers') || adminState.busy) return;
      var minFare = Number(adminState.tierMin);
      var maxFare = String(adminState.tierMax).trim() === ''
        ? null : Number(adminState.tierMax);
      var fee = Number(adminState.tierFee);
      var reason = adminState.tierReason.trim();
      if (reason.length < 3) {
        adminState.notice = 'admin.tierNeedReason';
        renderAdmin();
        return;
      }
      if (!Number.isFinite(minFare) || minFare < 30 ||
          !Number.isInteger(fee) || fee < 0 || fee > minFare ||
          (maxFare !== null &&
            (!Number.isFinite(maxFare) || maxFare < minFare))) {
        adminState.notice = 'admin.tierBadNumbers';
        renderAdmin();
        return;
      }
      if (!window.confirm(t('admin.tierConfirmAdd'))) return;
      adminState.busy = 'feeTiers'; renderAdmin();
      api('/api/admin/fee-tiers', { method: 'POST', body: {
        minFare: minFare, maxFare: maxFare, fee: fee, reason: reason,
      } }).then(function (data) {
        adminState.busy = ''; adminState.notice = 'admin.tierAdded';
        adminState.feeTiers = (data && data.feeTiers) || [];
        adminState.tierMin = ''; adminState.tierMax = '';
        adminState.tierFee = ''; adminState.tierReason = '';
        renderAdmin();
      }).catch(function (err) {
        adminState.busy = '';
        adminState.notice = err && err.status === 409
          ? 'admin.tierOverlap'
          : err && err.status === 403
            ? 'admin.tierForbidden' : 'admin.tierFailed';
        renderAdmin();
        if (err && err.status === 409) loadAdminSection('feeTiers');
      });
    });
    adminRegion.querySelectorAll('[data-tier-off]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncAdminInputs();
        if (['admin', 'developer'].indexOf(currentUser.role) === -1 ||
            !hasCap('fees.tiers') || adminState.busy) return;
        var tierId = el.getAttribute('data-tier-off');
        var reason = (adminState.tierOffReasons[tierId] || '').trim();
        if (reason.length < 3) {
          adminState.notice = 'admin.tierNeedReason';
          renderAdmin();
          return;
        }
        if (!window.confirm(t('admin.tierConfirmOff'))) return;
        adminState.busy = 'feeTiers'; renderAdmin();
        api('/api/admin/fee-tiers/' + encodeURIComponent(tierId) +
          '/deactivate', { method: 'POST', body: { reason: reason } })
          .then(function (data) {
            adminState.busy = ''; adminState.notice = 'admin.tierStopped';
            adminState.feeTiers = (data && data.feeTiers) || [];
            delete adminState.tierOffReasons[tierId];
            renderAdmin();
          }).catch(function (err) {
            adminState.busy = '';
            if (err && err.status === 409) {
              adminState.notice = 'admin.tierAlready';
              renderAdmin(); loadAdminSection('feeTiers');
              return;
            }
            adminState.notice = err && err.status === 403
              ? 'admin.tierForbidden' : 'admin.tierFailed';
            renderAdmin();
          });
      });
    });
    var purchSearch = adminRegion.querySelector('#purchSearch');
    if (purchSearch) purchSearch.addEventListener('input', function () {
      syncAdminInputs();
      adminState.purchQuery = purchSearch.value;
      var pos = purchSearch.selectionStart; renderAdmin();
      var again = adminRegion.querySelector('#purchSearch');
      if (again) { again.focus(); again.setSelectionRange(pos, pos); }
    });
    adminRegion.querySelectorAll('[data-purch-filter]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncAdminInputs();
        adminState.purchFilter = el.getAttribute('data-purch-filter');
        renderAdmin();
      });
    });
    adminRegion.querySelectorAll('[data-purch-act]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncAdminInputs();
        if (currentUser.role === 'support' ||
            !hasCap('points.manage') || adminState.busy) return;
        var parts = el.getAttribute('data-purch-act')
          .split(String.fromCharCode(58));
        var note = (adminState.purchNotes[parts[0]] || '').trim();
        var reference = (adminState.purchRefs[parts[0]] || '').trim();
        if (parts[1] !== 'confirm' && note.length < 3) {
          adminState.notice = 'admin.purchNeedReason';
          renderAdmin();
          return;
        }
        if (['confirm', 'refund'].indexOf(parts[1]) !== -1 &&
            reference.length < 4) {
          adminState.notice = 'admin.purchNeedReference';
          renderAdmin();
          return;
        }
        if (!window.confirm(t('admin.purchConfirm'))) return;
        adminState.busy = 'purchases'; renderAdmin();
        api('/api/admin/point-purchases/' + encodeURIComponent(parts[0]) +
          '/' + parts[1],
          { method: 'POST',
            body: { note: note, transferReference: reference } })
          .then(function () {
            adminState.busy = ''; adminState.notice = 'admin.purchDone';
            delete adminState.purchNotes[parts[0]];
            delete adminState.purchRefs[parts[0]];
            renderAdmin(); loadAdminSection('purchases');
          }).catch(function (err) {
            adminState.busy = '';
            if (err && err.status === 409) {
              adminState.notice = 'admin.purchAlready';
              renderAdmin(); loadAdminSection('purchases');
              return;
            }
            adminState.notice = err && err.status === 403
              ? 'admin.purchForbidden' : 'admin.purchFailed';
            renderAdmin();
          });
      });
    });
    var notifSearch = adminRegion.querySelector('#notifSearch');
    if (notifSearch) notifSearch.addEventListener('input', function () {
      syncAdminInputs();
      adminState.notifQuery = notifSearch.value;
      var pos = notifSearch.selectionStart; renderAdmin();
      var again = adminRegion.querySelector('#notifSearch');
      if (again) { again.focus(); again.setSelectionRange(pos, pos); }
    });
    adminRegion.querySelectorAll('[data-notif-filter]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncAdminInputs();
        adminState.notifFilter = el.getAttribute('data-notif-filter');
        renderAdmin();
      });
    });
    adminRegion.querySelectorAll('[data-notif-retry]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncAdminInputs();
        if (!hasCap('notifications.manage') || adminState.busy) return;
        var deliveryId = el.getAttribute('data-notif-retry');
        var reason = (adminState.notifReasons[deliveryId] || '').trim();
        if (reason.length < 3) {
          adminState.notice = 'admin.notifNeedReason';
          renderAdmin();
          return;
        }
        if (!window.confirm(t('admin.notifConfirm'))) return;
        adminState.busy = 'notif'; renderAdmin();
        api('/api/admin/power/notification-deliveries/' +
          encodeURIComponent(deliveryId) + '/retry',
          { method: 'POST', body: { reason: reason } })
          .then(function () {
            adminState.busy = ''; adminState.notice = 'admin.notifDone';
            delete adminState.notifReasons[deliveryId];
            renderAdmin(); loadAdminSection('notif');
          }).catch(function (err) {
            adminState.busy = '';
            if (err && err.status === 409) {
              adminState.notice = 'admin.notifAlready';
              renderAdmin(); loadAdminSection('notif');
              return;
            }
            adminState.notice = err && err.status === 403
              ? 'admin.notifForbidden'
              : err && err.status === 429 ? 'admin.notifTooMany'
              : err && err.status === 503 ? 'admin.notifPaused'
              : 'admin.notifFailedMsg';
            renderAdmin();
          });
      });
    });

    adminRegion.querySelectorAll('[data-team-days]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncAdminInputs();
        adminState.teamDays = Number(el.getAttribute('data-team-days')) || 30;
        loadAdminSection('team');
      });
    });
    adminRegion.querySelectorAll('[data-team-filter]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncAdminInputs();
        adminState.teamFilter = el.getAttribute('data-team-filter');
        renderAdmin();
      });
    });
    var teamSearch = adminRegion.querySelector('#teamSearch');
    if (teamSearch) teamSearch.addEventListener('input', function () {
      syncAdminInputs();
      adminState.teamQuery = teamSearch.value;
      var pos = teamSearch.selectionStart; renderAdmin();
      var again = adminRegion.querySelector('#teamSearch');
      if (again) { again.focus(); again.setSelectionRange(pos, pos); }
    });
    var teamStart = adminRegion.querySelector('#teamTaskStart');
    if (teamStart) teamStart.addEventListener('click', function () {
      syncAdminInputs();
      if (!hasCap('team.tasks.use') || adminState.busy) return;
      var title = String(adminState.teamTitle || '').trim();
      if (title.length < 3) {
        adminState.notice = 'admin.teamNeedTitle'; renderAdmin(); return;
      }
      adminState.busy = 'team'; renderAdmin();
      api('/api/team/tasks', { method: 'POST', body: {
        title: title, category: adminState.teamCategory,
        idempotencyKey: newClientKey(),
      } }).then(function () {
        adminState.busy = ''; adminState.teamTitle = '';
        adminState.notice = 'admin.teamStarted';
        renderAdmin(); loadAdminSection('team');
      }).catch(function (err) {
        adminState.busy = '';
        if (err && err.status === 409) {
          adminState.notice = 'admin.teamAlready';
          renderAdmin(); loadAdminSection('team'); return;
        }
        adminState.notice = err && err.status === 403
          ? 'admin.teamForbidden'
          : err && err.status === 429 ? 'admin.teamTooMany'
          : 'admin.teamFailed';
        renderAdmin();
      });
    });
    adminRegion.querySelectorAll('[data-team-act]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncAdminInputs();
        if (!hasCap('team.tasks.use') || adminState.busy) return;
        var parts = el.getAttribute('data-team-act')
          .split(String.fromCharCode(58));
        var verb = parts[parts.length - 1];
        var taskId = parts.slice(0, -1).join(String.fromCharCode(58));
        if (['pause', 'resume', 'close'].indexOf(verb) === -1) return;
        if (verb === 'close' &&
            !window.confirm(t('admin.teamCloseConfirm'))) return;
        adminState.busy = 'team'; renderAdmin();
        api('/api/team/tasks/' + encodeURIComponent(taskId) + '/' + verb,
          { method: 'POST', body: {} }).then(function () {
            adminState.busy = ''; adminState.notice = 'admin.teamDone';
            renderAdmin(); loadAdminSection('team');
          }).catch(function (err) {
            adminState.busy = '';
            if (err && err.status === 409) {
              adminState.notice = 'admin.teamAlready';
              renderAdmin(); loadAdminSection('team'); return;
            }
            adminState.notice = err && err.status === 403
              ? 'admin.teamForbidden'
              : err && err.status === 429 ? 'admin.teamTooMany'
              : 'admin.teamFailed';
            renderAdmin();
          });
      });
    });
    adminRegion.querySelectorAll('[data-setting-save]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncAdminInputs();
        if (!hasCap('settings.manage') || !adminState.settingsCanManage ||
            adminState.busy) return;
        var key = el.getAttribute('data-setting-save');
        var entry = (adminState.settings || []).filter(function (item) {
          return item.key === key;
        })[0];
        if (!entry) return;
        var reason = String(adminState.settingReasons[key] || '').trim();
        if (reason.length < 3) {
          adminState.notice = 'admin.settingsNeedReason';
          renderAdmin();
          return;
        }
        var raw = adminState.settingValues[key];
        var value = entry.type === 'boolean' ? raw === 'true'
          : entry.type === 'number' ? Number(raw) : String(raw || '').trim();
        if (!window.confirm(t('admin.settingsConfirm') + '\n' +
            entry.label + ': ' + adminSettingValueText(entry) +
            ' \u2190 ' + (entry.type === 'boolean'
              ? t(value ? 'admin.settingsOn' : 'admin.settingsOff')
              : String(value)))) return;
        adminState.busy = 'settings'; renderAdmin();
        api('/api/admin/power/settings', {
          method: 'POST', body: { key: key, value: value, reason: reason },
        }).then(function (data) {
          adminState.busy = '';
          adminState.settings = (data && data.settings) || adminState.settings;
          adminState.settingsHidden =
            Number((data && data.hiddenCount) || 0);
          delete adminState.settingValues[key];
          delete adminState.settingReasons[key];
          adminState.notice = 'admin.settingsDone'; renderAdmin();
        }).catch(function (err) {
          adminState.busy = '';
          adminState.notice = err && err.status === 403
            ? 'admin.settingsForbidden' : 'admin.settingsFailed';
          renderAdmin();
        });
      });
    });
    adminRegion.querySelectorAll('[data-switch-toggle]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncAdminInputs();
        if (String(adminState.switchReason).trim().length < 3) {
          adminState.notice = 'admin.switchFailed'; renderAdmin(); return;
        }
        if (!window.confirm(t('admin.switchConfirm'))) return;
        var parts = el.getAttribute('data-switch-toggle').split(String.fromCharCode(58));
        adminState.busy = 'switch'; renderAdmin();
        api('/api/admin/power/incident-switches', {
          method: 'POST',
          body: { name: parts[0], paused: parts[1] === 'pause',
            reason: adminState.switchReason.trim() },
        }).then(function (data) {
          adminState.busy = '';
          adminState.switches = (data && (data.switches ||
            data.incidentSwitches)) || adminState.switches;
          adminState.notice = 'admin.switchDone'; renderAdmin();
        }).catch(function () {
          adminState.busy = ''; adminState.notice = 'admin.switchFailed';
          renderAdmin();
        });
      });
    });
    var auditSearch = adminRegion.querySelector('#auditSearch');
    if (auditSearch) auditSearch.addEventListener('input', function () {
      adminState.auditQuery = auditSearch.value;
      var pos = auditSearch.selectionStart; renderAdmin();
      var again = adminRegion.querySelector('#auditSearch');
      if (again) { again.focus(); again.setSelectionRange(pos, pos); }
    });
  }

  /* Captain work screen on the same server: open suitable orders,
     free accept or paid negotiation, execution stages, cancel/dispute,
     money, and profile/rank. The server filters eligibility (gender,
     motorcycle passenger, vehicle, suspension) and decides money;
     this screen only displays and requests. */
  var workRegion = document.getElementById('workRegion');
  var workState = {
    tab: 'open', loading: false, error: '', offline: false, slow: false,
    open: null, mine: null, summary: null, points: null, profile: null,
    feeTiers: null, suspension: null, busy: '', notice: '', panel: '',
    fares: {}, reasons: {}, codes: {}, purchase: {},
    purchases: null, pointsError: false, buyOwnerId: '',
    summaryError: false, summaryOwnerId: '',
    buyCount: '1', buyReference: '', buyConfirm: false, buyBusy: false,
    buyAttempt: null, buyUncertain: false, buyError: '',
  };
  var WORK_ACTIVE = ['captain_selected', 'en_route_pickup', 'arrived_pickup',
    'awaiting_price_approval', 'purchased_or_received', 'en_route_customer', 'delivered'];
  function workNextStage(order) {
    var ride = order.type === 'ride';
    return {
      captain_selected: ['en_route_pickup', ride ? 'work.stageGoPickupRide' : 'work.stageGoPickup'],
      en_route_pickup: ['arrived_pickup', ride ? 'work.stageArrivedRide' : 'work.stageArrived'],
      arrived_pickup: ['purchased_or_received', ride ? 'work.stagePickedRide' : 'work.stageReceived'],
      purchased_or_received: ['en_route_customer', 'work.stageGoCustomer'],
      en_route_customer: ['delivered', 'work.stageDelivered'],
    }[order.status] || null;
  }
  window.INGOBIA_V2.workNextStage = workNextStage;
  function workAttemptKey(sig) {
    var store = {};
    try { store = JSON.parse(localStorage.getItem('ingobia-v2-work-attempts') || '{}'); } catch (e) { store = {}; }
    if (!store[sig]) {
      store[sig] = 'v2-' + Date.now().toString(36) + '-' +
        Math.random().toString(36).slice(2, 12);
      try { localStorage.setItem('ingobia-v2-work-attempts', JSON.stringify(store)); } catch (e) { /* ignore */ }
    }
    return store[sig];
  }
  function clearWorkAttempt(sig) {
    try {
      var store = JSON.parse(localStorage.getItem('ingobia-v2-work-attempts') || '{}');
      delete store[sig];
      localStorage.setItem('ingobia-v2-work-attempts', JSON.stringify(store));
    } catch (e) { /* ignore */ }
  }
  function openWork() {
    showView('work');
    if (!sessionChecked) {
      workState.loading = true;
      renderWork();
      loadSession().then(function () { workState.loading = false; openWork(); });
      return;
    }
    if (!currentUser) { openAuth('captain'); return; }
    var gate = captainGate();
    if (gate === 'switch') {
      workState.loading = true;
      renderWork();
      api('/api/me/active-role', { method: 'POST', body: { role: 'captain' } })
        .then(function (data) {
          if (data && data.user) adoptUser(data.user);
          workState.loading = false;
          openWork();
        })
        .catch(function () {
          workState.loading = false;
          workState.error = 'work.errorTitle';
          renderWork();
        });
      return;
    }
    renderWork();
    if (!gate) loadWork();
  }
  function loadWork() {
    if (workState.loading) return;
    workState.loading = true;
    workState.error = '';
    workState.offline = false;
    workState.slow = false;
    var slowTimer = setTimeout(function () {
      workState.slow = true;
      if (!workRegion.hidden) renderWork();
    }, 8000);
    var ownerAtLoad = currentUser ? currentUser.id : '';
    var verified = currentUser && currentUser.verificationStatus === 'verified';
    var openReq = verified
      ? api('/api/orders/open?limit=30').then(function (d) { return { d: d }; },
          function (e) { return { e: e }; })
      : Promise.resolve({ d: { orders: [] } });
    Promise.all([
      openReq,
      api('/api/orders/mine?limit=30').then(function (d) { return { d: d }; },
        function (e) { return { e: e }; }),
      api('/api/captain/points').then(function (d) { return { d: d }; },
        function (e) { return { e: e }; }),
      api('/api/captains/' + encodeURIComponent(currentUser.id) + '/profile')
        .then(function (d) { return { d: d }; }, function (e) { return { e: e }; }),
      api('/api/config').then(function (d) { return { d: d }; },
        function (e) { return { e: e }; }),
    ]).then(function (results) {
      clearTimeout(slowTimer);
      workState.loading = false;
      var failed = results.filter(function (r) { return r.e; });
      if (results[0].d) {
        workState.open = results[0].d.orders || [];
        workState.suspension = results[0].d.orderSuspension || null;
        if (results[0].d.points) workState.points = results[0].d.points;
      }
      if (results[1].d) {
        workState.mine = results[1].d.orders || [];
        if (results[1].d.summary) {
          workState.summary = results[1].d.summary;
          workState.summaryOwnerId = ownerAtLoad;
          workState.summaryError = false;
        }
      } else if (currentUser && currentUser.id === ownerAtLoad) {
        /* Keep the last server summary only as clearly-stale
           numbers; never present it as current. */
        workState.summaryError = true;
      }
      if (results[2].d && results[2].d.points) workState.points = results[2].d.points;
      if (currentUser && currentUser.id === ownerAtLoad) {
        workState.pointsError = Boolean(results[2].e);
        if (results[2].d) workState.purchases = results[2].d.purchases || [];
      }
      if (results[3].d) workState.profile = results[3].d.captain || null;
      if (results[4].d) workState.feeTiers = results[4].d.feeTiers || null;
      if (failed.length && !workState.open && !workState.mine) {
        workState.offline = !navigator.onLine;
        workState.error = 'work.errorTitle';
      } else if (failed.length) {
        workState.offline = !navigator.onLine;
      }
      renderWork();
    });
  }
  function workCostKey() {
    var cost = workState.points && workState.points.nextNegotiationCost;
    if (!cost) return 'work.costFree';
    return cost.kind === 'paid' ? 'work.costPaid'
      : cost.kind === 'unavailable' ? 'work.costNone' : 'work.costFree';
  }
  function workOrderHead(order, fareKey, fareValue) {
    var html = '<div class="work-card"><p><strong>' + esc(serviceName(order.type)) +
      '</strong> · ' + esc(t(statusKey(order.status))) + '</p>' +
      '<p class="work-fare">' + esc(t(fareKey)) + ': ' + money(fareValue) + '</p>';
    if (order.type === 'purchase' && order.purchaseEstimate != null) {
      html += '<p>' + esc(t('order.purchaseLimit')) + ': ' + money(order.purchaseEstimate) + '</p>';
    }
    html += '<p>' + esc(t('order.of')) + ': ' + esc(order.placeName ? order.placeName + ' — ' : '') +
      esc(order.pickupAddress || '') + '</p>' +
      '<p>' + esc(t('work.to')) + ': ' + esc(order.dropoffAddress || '') + '</p>';
    if (order.details) html += '<p>' + esc(t('work.what')) + ': ' + esc(order.details) + '</p>';
    if (order.type === 'ride') {
      html += '<p>' + esc(t('order.passengers')) + ': ' + esc(order.passengerCount || 1) + '</p>';
      if (order.vehicleType === 'motorcycle') {
        html += '<p class="preview-note">' + esc(t('work.motoRule')) + '</p>';
      }
    }
    return html;
  }
  function renderWorkOpen() {
    if (workState.suspension) {
      return '<div class="state-card"><p><strong>' + esc(t('work.suspended')) +
        '</strong></p><p class="sub">' + esc(t('work.suspendedSub')) + '</p></div>';
    }
    var rows = workState.open || [];
    if (!rows.length) {
      return '<div class="state-card"><p><strong>' + esc(t('work.openEmpty')) +
        '</strong></p><p class="sub">' + esc(t('work.openEmptySub')) + '</p></div>';
    }
    var costKey = workCostKey();
    return rows.map(function (order) {
      var genderKey = order.preferredCaptainGender === 'male' ? 'work.genderMale'
        : order.preferredCaptainGender === 'female' ? 'work.genderFemale' : 'work.genderAny';
      var busy = workState.busy === order.id;
      return workOrderHead(order, 'work.fareOffered', order.proposedFare) +
        '<p>' + esc(t(genderKey)) + '</p>' +
        '<p class="sub">' + esc(formatWhen(order.createdAt)) + '</p>' +
        '<div class="work-actions">' +
        '<button class="big-btn" type="button" data-work-accept="' + esc(order.id) + '"' +
        (busy ? ' disabled' : '') + '>' + esc(t('work.acceptFree')) + '</button>' +
        '<p class="sub">' + esc(t('work.acceptFreeNote')) + '</p>' +
        '<label class="field"><span>' + esc(t('work.negotiateFare')) + '</span>' +
        '<input type="number" min="30" inputmode="numeric" data-work-fare="' + esc(order.id) +
        '" value="' + esc(workState.fares[order.id] || '') + '"></label>' +
        '<p class="sub">' + esc(t(costKey)) +
        (costKey === 'work.costNone' ? ' ' + esc(t('work.costNoneSub')) : '') + '</p>' +
        '<button class="ghost-btn" type="button" data-work-negotiate="' + esc(order.id) + '"' +
        (busy || costKey === 'work.costNone' ? ' disabled' : '') + '>' +
        esc(t('work.negotiateSend')) + '</button></div></div>';
    }).join('');
  }
  function renderWorkMine() {
    var rows = (workState.mine || []).filter(function (o) {
      return WORK_ACTIVE.indexOf(o.status) !== -1 && o.captain && o.captain.id === currentUser.id;
    });
    if (!rows.length) {
      return '<div class="state-card"><p><strong>' + esc(t('work.mineEmpty')) +
        '</strong></p><p class="sub">' + esc(t('work.mineEmptySub')) + '</p></div>';
    }
    return rows.map(function (order) {
      var busy = workState.busy === order.id;
      var next = workNextStage(order);
      var html = workOrderHead(order, 'status.finalFare',
        order.finalFare != null ? order.finalFare : order.proposedFare);
      if (order.customer && order.customer.name) {
        html += '<p>' + esc(order.customer.name) + '</p>';
      }
      var contactCalls = contactCallHtml(order.customer && order.customer.phone,
        'contact.callCustomer') +
        contactCallHtml(order.passengerPhone, 'contact.callPassenger') +
        contactCallHtml(order.recipientPhone, 'contact.callRecipient');
      html += contactCalls
        ? '<div class="contact-card">' + contactCalls + contactHelpHtml() + '</div>'
        : '<p class="hint-line">' + esc(t('contact.unavailable')) + '</p>';
      html += '<div class="work-actions">';
      if (next && !(order.type === 'purchase' && order.status === 'arrived_pickup')) {
        html += '<button class="big-btn" type="button" data-work-stage="' + esc(order.id) +
          '" data-work-next="' + esc(next[0]) + '"' + (busy ? ' disabled' : '') + '>' +
          esc(t(next[1])) + '</button>';
      }
      if (order.type === 'purchase' && order.status === 'arrived_pickup') {
        html += '<label class="field"><span>' + esc(t('work.purchaseAmount')) + '</span>' +
          '<input type="number" min="0" inputmode="decimal" data-work-purchase="' + esc(order.id) +
          '" value="' + esc(workState.purchase[order.id] || '') + '"></label>' +
          '<button class="big-btn" type="button" data-work-purchase-send="' + esc(order.id) + '"' +
          (busy ? ' disabled' : '') + '>' + esc(t('work.purchaseSend')) + '</button>';
      }
      if (order.status === 'awaiting_price_approval') {
        html += '<p class="preview-note">' + esc(t('work.purchaseWait')) + '</p>';
      }
      if (order.status === 'delivered') {
        html += '<p><strong>' + esc(t('work.codeTitle')) + '</strong></p>' +
          '<p class="sub">' + esc(t('work.codeHint')) + '</p>' +
          '<label class="field"><span>' + esc(t('work.codeTitle')) + '</span>' +
          '<input type="text" inputmode="numeric" maxlength="4" data-work-code="' + esc(order.id) +
          '" value="' + esc(workState.codes[order.id] || '') + '"></label>' +
          '<button class="big-btn" type="button" data-work-code-send="' + esc(order.id) + '"' +
          (busy ? ' disabled' : '') + '>' + esc(t('work.codeSend')) + '</button>';
      }
      if (['completed', 'cancelled', 'disputed'].indexOf(order.status) === -1) {
        /* Captain cancel before execution reopens the order for other
           captains (server rule); after it started there is no cancel
           button, only dispute/support. Reason is mandatory and never
           reaches the customer. */
        var reopenable = ['captain_selected', 'en_route_pickup', 'arrived_pickup']
          .indexOf(order.status) !== -1;
        html += (reopenable
          ? '<button class="ghost-btn" type="button" data-work-panel="cancel:' + esc(order.id) +
            '">' + esc(t('work.cancelReopen')) + '</button>'
          : '<p class="hint-line">' + esc(t('work.cancelStarted')) + '</p>') +
          '<button class="ghost-btn" type="button" data-work-panel="dispute:' + esc(order.id) +
          '">' + esc(t('work.dispute')) + '</button>';
        var panel = workState.panel.split(String.fromCharCode(58));
        if (panel[1] === order.id && panel[0] === 'cancel' && reopenable) {
          html += '<p><strong>' + esc(t('work.cancelReopenConfirm')) + '</strong></p>' +
            '<details class="faq"><summary>' + esc(t('work.cancelReopenHelpQ')) +
            '</summary><p>' + esc(t('work.cancelReopenHelpA')) + '</p><p>' +
            esc(t('work.cancelReopenHelpB')) + '</p></details>' +
            '<label class="field"><span>' + esc(t('work.cancelReasonRequired')) + '</span>' +
            '<input type="text" maxlength="300" data-work-reason="' + esc(order.id) +
            '" value="' + esc(workState.reasons[order.id] || '') + '"></label>' +
            '<button class="big-btn" type="button" data-work-reason-send="cancel:' +
            esc(order.id) + '"' + (busy ? ' disabled' : '') + '>' +
            esc(t('work.cancelSend')) + '</button>';
        } else if (panel[1] === order.id && panel[0] === 'dispute') {
          html += '<label class="field"><span>' + esc(t('work.reason')) + '</span>' +
            '<input type="text" maxlength="300" data-work-reason="' + esc(order.id) +
            '" value="' + esc(workState.reasons[order.id] || '') + '"></label>' +
            '<button class="big-btn" type="button" data-work-reason-send="dispute:' +
            esc(order.id) + '"' + (busy ? ' disabled' : '') + '>' +
            esc(t('work.disputeSend')) + '</button>';
        }
      }
      return html + '</div></div>';
    }).join('');
  }
  function workStat(value, labelKey) {
    return '<div class="work-stat"><b>' + esc(value) + '</b><small>' +
      esc(t(labelKey)) + '</small></div>';
  }
  function renderWorkMoney() {
    /* Server summary only, bound to this account: fare, platform
       fee deducted and net per Cairo period (today / last 7 days /
       this month / total) exactly as the server aggregates them.
       Nothing is summed here from the loaded order page, the fee
       is the captain's only and never reaches the customer, and
       loading/failure never read as zero earnings. */
    var s = workState.summaryOwnerId === currentUser.id
      ? workState.summary : null;
    var p = workState.points || {};
    var html = '<details class="faq"><summary>' + esc(t('work.moneyHelpQ')) +
      '</summary><p>' + esc(t('work.moneyHelpA')) + '</p><p>' +
      esc(t('work.moneyHelpB')) + '</p></details>';
    if (!s) {
      html += workState.loading
        ? loadingCard('state.loading', false)
        : errorCard('work.moneyError', 'workMoneyRetry');
    } else if (!s.completedOrders) {
      if (workState.summaryError) {
        html += '<p class="preview-note" role="alert">' +
          esc(t('work.moneyStale')) + '</p>';
      }
      html += '<div class="state-card"><p><strong>' + esc(t('work.moneyNone')) +
        '</strong></p></div>';
    } else {
      if (workState.summaryError) {
        html += '<p class="preview-note" role="alert">' +
          esc(t('work.moneyStale')) + '</p>';
      }
      html += '<div class="work-stats">' +
        workStat(money(s.netEarnings), 'work.moneyNet') +
        workStat(money(s.grossFare), 'work.moneyGross') +
        workStat(money(s.platformFees), 'work.moneyFees') +
        workStat(money(s.feeRelief || 0), 'work.moneyRelief') +
        workStat(s.completedOrders, 'work.moneyOrders') + '</div>';
      var periods = s.periods || {};
      [['today', 'work.moneyToday'], ['last7Days', 'work.moneyWeek'],
       ['month', 'work.moneyMonth'], ['total', 'work.moneyTotal']].forEach(function (pair) {
        var period = periods[pair[0]];
        if (!period) return;
        var valid = [period.grossFare, period.platformFees,
          period.netEarnings, period.completedOrders]
          .every(function (v) { return typeof v === 'number' && isFinite(v); });
        html += '<div class="work-card"><p><strong>' + esc(t(pair[1])) +
          '</strong></p>';
        if (!valid) {
          html += '<p class="sub" role="alert">' +
            esc(t('work.moneyError')) + '</p>';
        } else if (!period.completedOrders &&
            !period.priorOrderFeeAdjustments) {
          html += '<p class="sub">' + esc(t('work.moneyPeriodNone')) + '</p>';
        } else {
          html += '<p>' + esc(t('order.step2')) + ' ' +
            money(period.grossFare) + ' · ' + esc(t('admin.tierFeeIs')) + ' ' +
            money(period.platformFees) + ' · ' +
            esc(t('work.moneyNetShort')) + ' <strong>' +
            money(period.netEarnings) + '</strong> · ' +
            esc(period.completedOrders) + ' ' +
            esc(t('work.moneyOrders')) + '</p>';
          if (period.feeRelief) {
            html += '<p class="sub">' + esc(t('work.moneyRelief')) + ': ' +
              money(period.feeRelief) + '</p>';
          }
          if (period.customerFees) {
            html += '<p class="sub">' + esc(t('work.customerFees')) + ': ' +
              money(period.customerFees) + ' · ' + esc(t('work.debtPeriod')) +
              ': ' + money(period.debtAccrued || 0) + '</p>';
          }
          if (period.priorOrderFeeAdjustments) {
            html += '<p class="sub">' + esc(t('work.moneyAdj')) + ': ' +
              money(period.priorOrderFeeAdjustments) + '</p>';
          }
        }
        html += '</div>';
      });
    }
    if (s && s.captainDebt) {
      var debt = s.captainDebt;
      html += '<div class="work-card"><p><strong>' + esc(t('work.debtTitle')) +
        ': ' + money(debt.debt) + '</strong></p>' +
        '<p class="sub">' + esc(t('work.debtAccrued')) + ': ' + money(debt.accrued) +
        ' · ' + esc(t('work.debtSettled')) + ': ' + money(debt.settled) +
        ' · ' + esc(t('work.debtLimit')) + ': ' + money(debt.limit) +
        ' · ' + esc(t('work.dailyFreeLeft')) + ': ' +
        esc(debt.dailyFree ? debt.dailyFree.remainingToday : 0) + '/3</p>' +
        (debt.blocked ? '<p class="preview-note" role="alert">' +
          esc(t('work.debtBlocked')) + '</p>' : '') +
        '<p class="sub">' + esc(t('work.debtNote')) + '</p></div>';
    }
    html += '<div class="work-stats">' +
      workStat((p.freeRemaining != null ? p.freeRemaining : 0) + '/' + (p.freeTotal || 3),
        'work.freeLeft') +
      workStat(p.paidBalance || 0, 'work.paidPoints') +
      workStat(currentUser.feeExemptOrders || 0, 'work.freeOrders') +
      (p.heldPoints ? workStat(p.heldPoints, 'work.heldPoints') : '') + '</div>' +
      '<p class="preview-note">' + esc(t('work.moneyNote')) + '</p>';
    html += renderBuyPoints();
    if (workState.feeTiers && workState.feeTiers.length) {
      html += '<div class="work-card"><p><strong>' + esc(t('work.feeTiers')) + '</strong></p>' +
        workState.feeTiers.map(function (tier) {
          return '<p>' + esc(t('work.feeRange')) + ' ' + esc(tier.minFare) + ' ' +
            esc(t('work.feeTo')) + ' ' + esc(tier.maxFare == null ? '+' : tier.maxFare) +
            ': <strong>' + (tier.fee === 0 ? esc(t('work.feeFree')) : money(tier.fee)) +
            '</strong></p>';
        }).join('') + '</div>';
    }
    return html;
  }
  /* Captain points purchase on the existing server route: the price
     and the point count limits come from the server state, points are
     added only after payment confirmation, and an interrupted send is
     resent as the identical attempt so the server dedupes it. */
  function buyPrice() {
    var price = workState.points && workState.points.extraPointPrice;
    return (typeof price === 'number' && price > 0) ? price : null;
  }
  function buyStatusKey(status) {
    return {
      pending: 'work.buyStatusPending',
      confirmed: 'work.buyStatusConfirmed',
      rejected: 'work.buyStatusRejected',
      disputed: 'work.buyStatusDisputed',
      refunded: 'work.buyStatusRefunded',
      expired: 'work.buyStatusExpired',
    }[status] || 'work.buyStatusUnknown';
  }
  function renderBuyPoints() {
    if (workState.buyOwnerId !== currentUser.id) {
      workState.buyOwnerId = currentUser.id;
      workState.purchases = null;
      workState.buyCount = '1';
      workState.buyReference = '';
      workState.buyConfirm = false;
      workState.buyAttempt = null;
      workState.buyUncertain = false;
      workState.buyError = '';
    }
    var price = buyPrice();
    var count = Number(workState.buyCount);
    var validCount = Number.isInteger(count) && count >= 1 && count <= 100;
    var html = '<div class="work-card work-buy"><p><strong>' +
      esc(t('work.buyTitle')) + '</strong></p>' +
      '<details class="faq"><summary>' + esc(t('work.buyHelpQ')) +
      '</summary><p>' + esc(t('work.buyHelpA')) + '</p><p>' +
      esc(t('work.buyHelpB')) + '</p></details>';
    if (workState.buyError) {
      html += '<p class="preview-note" role="alert">' +
        esc(t(workState.buyError)) + '</p>';
    }
    if (workState.buyUncertain && workState.buyAttempt) {
      html += '<p><strong>' + esc(t('work.buyUncertain')) + '</strong></p>' +
        '<p class="sub">' + esc(t('work.buyUncertainSub')) + '</p>' +
        '<div class="work-actions"><button class="big-btn" type="button" ' +
        'id="workBuyResend"' + (workState.buyBusy ? ' disabled' : '') + '>' +
        esc(t(workState.buyBusy ? 'work.buyBusy' : 'work.buyResend')) +
        '</button></div>';
    } else if (price === null) {
      html += '<p class="sub">' + esc(t('work.buyPriceMissing')) + '</p>' +
        '<div class="work-actions"><button class="ghost-btn" type="button" ' +
        'id="workBuyRetry">' + esc(t('action.retry')) + '</button></div>';
    } else if (workState.buyConfirm) {
      html += '<p><strong>' + esc(t('work.buyConfirmTitle')) + '</strong></p>' +
        '<p>' + esc(t('work.buyTotal')) + ' <strong>' +
        money(validCount ? count * price : 0) + '</strong> ' +
        esc(t('work.buyTotalFor')) + ' ' + esc(validCount ? count : 0) + ' ' +
        esc(t('admin.purchPoints')) + '.</p>' +
        '<div class="work-actions">' +
        '<button class="big-btn" type="button" id="workBuyConfirm"' +
        (workState.buyBusy ? ' disabled' : '') + '>' +
        esc(t(workState.buyBusy ? 'work.buyBusy' : 'work.buyConfirm')) +
        '</button>' +
        '<button class="ghost-btn" type="button" id="workBuyBack"' +
        (workState.buyBusy ? ' disabled' : '') + '>' +
        esc(t('work.buyBack')) + '</button></div>';
    } else {
      html += '<p>' + esc(t('work.buyPrice')) + ': <strong>' + money(price) +
        '</strong></p>' +
        '<label class="field"><span>' + esc(t('work.buyCount')) + '</span>' +
        '<input type="number" min="1" max="100" step="1" inputmode="numeric" ' +
        'id="workBuyCount" value="' + esc(workState.buyCount) + '">' +
        '<small>' + esc(t('work.buyCountHint')) + '</small></label>' +
        '<label class="field"><span>' + esc(t('work.buyReference')) + '</span>' +
        '<input type="text" maxlength="120" autocomplete="off" ' +
        'id="workBuyReference" value="' + esc(workState.buyReference) + '">' +
        '<small>' + esc(t('work.buyReferenceHint')) + '</small></label>' +
        '<p aria-live="polite" id="workBuyTotal">' + esc(t('work.buyTotal')) +
        ' <strong>' + money(validCount ? count * price : 0) + '</strong> ' +
        esc(t('work.buyTotalFor')) + ' ' + esc(validCount ? count : 0) + ' ' +
        esc(t('admin.purchPoints')) + '.</p>' +
        '<div class="work-actions"><button class="big-btn" type="button" ' +
        'id="workBuyStart">' + esc(t('work.buyStart')) + '</button></div>';
    }
    html += '<p><strong>' + esc(t('work.buyHistory')) + '</strong></p>';
    if (workState.purchases === null) {
      html += workState.pointsError
        ? '<p class="sub" role="alert">' + esc(t('work.buyHistoryError')) +
          '</p><div class="work-actions"><button class="ghost-btn" ' +
          'type="button" id="workBuyHistoryRetry">' +
          esc(t('action.retry')) + '</button></div>'
        : '<p class="sub" aria-busy="true">' +
          esc(t('work.buyHistoryLoading')) + '</p>';
    } else if (!workState.purchases.length) {
      html += '<p class="sub">' + esc(t('work.buyHistoryEmpty')) + '</p>';
    } else {
      html += workState.purchases.slice(0, 10).map(function (row) {
        return '<p>' + esc(row.points) + ' ' + esc(t('admin.purchPoints')) +
          ' · ' + money(row.amount) + ' · ' +
          esc(t(buyStatusKey(row.status))) +
          (row.status === 'pending' && row.expires_at
            ? ' · ' + esc(t('work.buyExpires')) + ' ' +
              esc(formatWhen(row.expires_at))
            : '') + '</p>';
      }).join('');
    }
    return html + '</div>';
  }
  function sendBuyPoints() {
    if (workState.buyBusy) return;
    var attempt = workState.buyAttempt;
    if (!attempt) return;
    workState.buyBusy = true;
    workState.buyError = '';
    renderWork();
    api('/api/captain/points/purchase', {
      method: 'POST',
      body: {
        points: attempt.count,
        paymentReference: attempt.reference || undefined,
        expectedAmount: attempt.amount,
        idempotencyKey: workAttemptKey(attempt.sig),
      },
    }).then(function (data) {
      workState.buyBusy = false;
      clearWorkAttempt(attempt.sig);
      workState.buyAttempt = null;
      workState.buyUncertain = false;
      workState.buyConfirm = false;
      workState.buyCount = '1';
      workState.buyReference = '';
      workState.notice = data && data.duplicatePrevented
        ? 'work.buyAlready' : 'work.buyDone';
      showToast(t(workState.notice));
      loadWork();
    }).catch(function (err) {
      workState.buyBusy = false;
      if (!err || !err.status || err.code === 'offline' ||
          err.code === 'service_unavailable') {
        workState.buyUncertain = true;
        renderWork();
        return;
      }
      clearWorkAttempt(attempt.sig);
      workState.buyAttempt = null;
      workState.buyConfirm = false;
      workState.buyError = err.code === 'amount_changed'
        ? 'work.buyAmountChanged'
        : err.code === 'card_data_forbidden' ? 'work.buyCardData'
        : err.code === 'transfer_reference_invalid'
          ? 'work.buyBadReference'
          : err.code === 'points_invalid' ? 'work.buyBadCount'
          : 'work.buyFailed';
      renderWork();
      if (err.code === 'amount_changed') loadWork();
    });
  }
  function renderWorkProfile() {
    var profile = workState.profile;
    if (!profile) {
      return '<div class="state-card"><p><strong>' + esc(t('work.profileEmpty')) +
        '</strong></p></div>';
    }
    var done = profile.completedOrders || {};
    var rating = profile.rating || {};
    var rank = profile.activityRank || {};
    var highest = profile.highestActivityRank || {};
    return '<div class="work-card"><p><strong>' + esc(profile.firstName || '') +
      '</strong></p><div class="work-stats">' +
      workStat(done.total || 0, 'work.profileCompleted') +
      workStat(done.monthly || 0, 'work.moneyMonth') +
      workStat(done.weekly || 0, 'work.moneyWeek') +
      workStat(rating.ratingsCount >= 3 ? rating.averageRating : '—', 'work.profileRating') +
      '</div>' +
      (rating.ratingsCount >= 3 ? '' :
        '<p class="sub">' + esc(t('work.profileRatingWait')) + '</p>') +
      '<p>' + esc(t('work.profileRank')) + ': <strong>' + esc(rank.label || '—') +
      '</strong></p>' +
      (highest.label ? '<p>' + esc(t('work.profileHighest')) + ': <strong>' +
        esc(highest.label) + '</strong> · ' + esc(highest.reachedCount || 0) + ' ' +
        esc(t('work.profileHighestTimes')) + '</p>' : '') +
      '<p class="preview-note">' + esc(t('work.profileNote')) + '</p></div>';
  }
  function renderWork() {
    var gate = currentUser ? captainGate() : 'signin';
    var tabs = [['open', 'work.tabOpen'], ['mine', 'work.tabMine'],
      ['money', 'work.tabMoney'], ['profile', 'work.tabProfile']];
    var html = '<h1>' + esc(t('work.title')) + '</h1>';
    if (workState.notice) {
      html += '<p class="preview-note" role="status">' + esc(t(workState.notice)) + '</p>';
    }
    if (gate === 'customer') {
      html += '<div class="state-card"><p><strong>' + esc(t('work.notCaptain')) +
        '</strong></p><p class="sub">' + esc(t('work.notCaptainSub')) + '</p>' +
        '<button class="big-btn" type="button" id="workApply">' +
        esc(t('action.captain')) + '</button></div>';
      workRegion.innerHTML = html;
      workRegion.querySelector('#workApply').addEventListener('click', openCaptain);
      return;
    }
    if (currentUser && currentUser.verificationStatus !== 'verified') {
      html += '<div class="state-card"><p><strong>' + esc(t('work.pendingReview')) +
        '</strong></p><p class="sub">' + esc(t('work.pendingReviewSub')) + '</p>' +
        '<button class="big-btn" type="button" id="workDocs">' +
        esc(t('captain.openFromAccount')) + '</button></div>';
      workRegion.innerHTML = html;
      workRegion.querySelector('#workDocs').addEventListener('click', openCaptain);
      return;
    }
    html += '<div class="work-tabs" role="tablist">' + tabs.map(function (tab) {
      return '<button class="work-tab' + (workState.tab === tab[0] ? ' active' : '') +
        '" type="button" role="tab" aria-selected="' + (workState.tab === tab[0]) +
        '" data-work-tab="' + tab[0] + '">' + esc(t(tab[1])) + '</button>';
    }).join('') + '</div>' +
      '<button class="ghost-btn" type="button" id="workRefresh">' +
      esc(t('work.refresh')) + '</button>';
    var hasContent = workState.open || workState.mine;
    var state = pickState({
      error: workState.error && !hasContent,
      loading: workState.loading && !hasContent,
      empty: false,
    });
    if (state === 'loading') html += loadingCard('work.loading', workState.slow);
    else if (state === 'error') html += errorCard('work.errorTitle', 'workRetry');
    else {
      if (workState.offline) {
        html += '<p class="preview-note">' + esc(t('work.offlineKeep')) + '</p>';
      }
      html += workState.tab === 'mine' ? renderWorkMine()
        : workState.tab === 'money' ? renderWorkMoney()
        : workState.tab === 'profile' ? renderWorkProfile()
        : renderWorkOpen();
    }
    workRegion.innerHTML = html;
    bindWork();
  }
  function syncWorkInputs() {
    workRegion.querySelectorAll('[data-work-fare]').forEach(function (el) {
      workState.fares[el.getAttribute('data-work-fare')] = el.value;
    });
    workRegion.querySelectorAll('[data-work-reason]').forEach(function (el) {
      workState.reasons[el.getAttribute('data-work-reason')] = el.value;
    });
    workRegion.querySelectorAll('[data-work-code]').forEach(function (el) {
      workState.codes[el.getAttribute('data-work-code')] = el.value;
    });
    workRegion.querySelectorAll('[data-work-purchase]').forEach(function (el) {
      workState.purchase[el.getAttribute('data-work-purchase')] = el.value;
    });
  }
  function workAction(orderId, request, doneKey, failKey) {
    if (workState.busy) return;
    syncWorkInputs();
    workState.busy = orderId;
    workState.notice = '';
    renderWork();
    request.then(function (data) {
      workState.busy = '';
      workState.notice = doneKey;
      if (data && data.points) workState.points = data.points;
      showToast(t(doneKey));
      loadWork();
    }).catch(function () {
      workState.busy = '';
      workState.notice = failKey;
      renderWork();
    });
  }
  function bindWork() {
    workRegion.querySelectorAll('[data-work-tab]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncWorkInputs();
        workState.tab = el.getAttribute('data-work-tab');
        renderWork();
      });
    });
    var refresh = workRegion.querySelector('#workRefresh');
    if (refresh) refresh.addEventListener('click', loadWork);
    var retry = workRegion.querySelector('#workRetry');
    if (retry) retry.addEventListener('click', loadWork);
    var moneyRetry = workRegion.querySelector('#workMoneyRetry');
    if (moneyRetry) moneyRetry.addEventListener('click', loadWork);
    workRegion.querySelectorAll('[data-work-accept]').forEach(function (el) {
      el.addEventListener('click', function () {
        var id = el.getAttribute('data-work-accept');
        var sig = currentUser.id + ':' + id + ':accept';
        workAction(id, api('/api/orders/' + encodeURIComponent(id) + '/offers', {
          method: 'POST',
          body: { kind: 'accept', idempotencyKey: workAttemptKey(sig) },
        }).then(function (data) { clearWorkAttempt(sig); return data; }),
        'work.acceptSent', 'work.offerFailed');
      });
    });
    workRegion.querySelectorAll('[data-work-negotiate]').forEach(function (el) {
      el.addEventListener('click', function () {
        var id = el.getAttribute('data-work-negotiate');
        syncWorkInputs();
        var fare = Number(workState.fares[id]);
        if (!Number.isFinite(fare) || fare < 30) {
          workState.notice = 'work.fareTooLow';
          renderWork();
          return;
        }
        var sig = currentUser.id + ':' + id + ':negotiate:' + fare;
        workAction(id, api('/api/orders/' + encodeURIComponent(id) + '/offers', {
          method: 'POST',
          body: { kind: 'negotiate', fare: fare, idempotencyKey: workAttemptKey(sig) },
        }).then(function (data) { clearWorkAttempt(sig); return data; }),
        'work.offerSent', 'work.offerFailed');
      });
    });
    workRegion.querySelectorAll('[data-work-stage]').forEach(function (el) {
      el.addEventListener('click', function () {
        var id = el.getAttribute('data-work-stage');
        var next = el.getAttribute('data-work-next');
        var order = (workState.mine || []).filter(function (o) { return o.id === id; })[0];
        workAction(id, api('/api/orders/' + encodeURIComponent(id) + '/transition', {
          method: 'POST',
          body: {
            status: next,
            idempotencyKey: currentUser.id + ':' + id + ':' +
              (order ? order.status : '') + ':' + next,
          },
        }), 'work.stageDone', 'work.stageFailed');
      });
    });
    workRegion.querySelectorAll('[data-work-purchase-send]').forEach(function (el) {
      el.addEventListener('click', function () {
        var id = el.getAttribute('data-work-purchase-send');
        syncWorkInputs();
        workAction(id, api('/api/orders/' + encodeURIComponent(id) + '/purchase', {
          method: 'POST',
          body: { actualPurchaseAmount: Number(workState.purchase[id]) },
        }), 'work.stageDone', 'work.actionFailed');
      });
    });
    workRegion.querySelectorAll('[data-work-code-send]').forEach(function (el) {
      el.addEventListener('click', function () {
        var id = el.getAttribute('data-work-code-send');
        syncWorkInputs();
        workAction(id, api('/api/orders/' + encodeURIComponent(id) +
          '/delivery-code-verify', {
          method: 'POST',
          body: { code: String(workState.codes[id] || '').trim() },
        }), 'work.stageDone', 'work.codeFailed');
      });
    });
    workRegion.querySelectorAll('[data-work-panel]').forEach(function (el) {
      el.addEventListener('click', function () {
        syncWorkInputs();
        var panel = el.getAttribute('data-work-panel');
        workState.panel = workState.panel === panel ? '' : panel;
        renderWork();
      });
    });
    var buyCount = workRegion.querySelector('#workBuyCount');
    if (buyCount) buyCount.addEventListener('input', function () {
      workState.buyCount = buyCount.value;
      var price = buyPrice();
      var count = Number(buyCount.value);
      var total = workRegion.querySelector('#workBuyTotal');
      if (total && price !== null) {
        var valid = Number.isInteger(count) && count >= 1 && count <= 100;
        total.innerHTML = esc(t('work.buyTotal')) + ' <strong>' +
          money(valid ? count * price : 0) + '</strong> ' +
          esc(t('work.buyTotalFor')) + ' ' + esc(valid ? count : 0) + ' ' +
          esc(t('admin.purchPoints')) + '.';
      }
    });
    var buyReference = workRegion.querySelector('#workBuyReference');
    if (buyReference) buyReference.addEventListener('input', function () {
      workState.buyReference = buyReference.value;
    });
    var buyStart = workRegion.querySelector('#workBuyStart');
    if (buyStart) buyStart.addEventListener('click', function () {
      var count = Number(workState.buyCount);
      if (!Number.isInteger(count) || count < 1 || count > 100) {
        workState.buyError = 'work.buyBadCount';
        renderWork();
        return;
      }
      workState.buyError = '';
      workState.buyConfirm = true;
      renderWork();
    });
    var buyBack = workRegion.querySelector('#workBuyBack');
    if (buyBack) buyBack.addEventListener('click', function () {
      workState.buyConfirm = false;
      renderWork();
    });
    var buyConfirmBtn = workRegion.querySelector('#workBuyConfirm');
    if (buyConfirmBtn) buyConfirmBtn.addEventListener('click', function () {
      var price = buyPrice();
      var count = Number(workState.buyCount);
      if (price === null || !Number.isInteger(count) ||
          count < 1 || count > 100) {
        workState.buyConfirm = false;
        workState.buyError = price === null
          ? 'work.buyPriceMissing' : 'work.buyBadCount';
        renderWork();
        return;
      }
      var reference = String(workState.buyReference || '').trim();
      workState.buyAttempt = {
        count: count,
        reference: reference,
        amount: count * price,
        sig: currentUser.id + ':buy-points:' + count + ':' +
          (count * price) + ':' + reference,
      };
      sendBuyPoints();
    });
    var buyResend = workRegion.querySelector('#workBuyResend');
    if (buyResend) buyResend.addEventListener('click', sendBuyPoints);
    var buyRetry = workRegion.querySelector('#workBuyRetry');
    if (buyRetry) buyRetry.addEventListener('click', loadWork);
    var buyHistoryRetry = workRegion.querySelector('#workBuyHistoryRetry');
    if (buyHistoryRetry) buyHistoryRetry.addEventListener('click', loadWork);
    workRegion.querySelectorAll('[data-work-reason-send]').forEach(function (el) {
      el.addEventListener('click', function () {
        var parts = el.getAttribute('data-work-reason-send').split(String.fromCharCode(58));
        var kind = parts[0];
        var id = parts.slice(1).join(':');
        syncWorkInputs();
        var reason = String(workState.reasons[id] || '').trim();
        if (reason.length < 3) {
          workState.notice = 'work.reason';
          renderWork();
          return;
        }
        workState.panel = '';
        workAction(id, api('/api/orders/' + encodeURIComponent(id) + '/' + kind, {
          method: 'POST',
          body: kind === 'cancel' ? { reason: reason, category: 'other' } : { reason: reason },
        }), kind === 'cancel' ? 'work.cancelReopenDone' : 'work.disputeDone', 'work.actionFailed');
      });
    });
  }

  window.INGOBIA_V2.openAuth = openAuth;
  window.INGOBIA_V2.openWork = openWork;
  window.INGOBIA_V2.openOrders = openOrders;
  window.INGOBIA_V2.openStatus = openStatus;
  window.INGOBIA_V2.stageOf = stageOf;
  window.INGOBIA_V2.statusKey = statusKey;
  window.INGOBIA_V2.openCaptain = openCaptain;
  window.INGOBIA_V2.openHiring = openHiring;
  window.INGOBIA_V2.missingCaptainDocs = missingCaptainDocs;
  window.INGOBIA_V2.hiringSearchMatch = hiringSearchMatch;
  window.INGOBIA_V2.openChat = openChat;
  window.INGOBIA_V2.openAdmin = openAdmin;
  window.INGOBIA_V2.openNotif = openNotif;
  window.INGOBIA_V2.openAcct = openAcct;
  window.INGOBIA_V2.openPlaces = openPlaces;
  window.INGOBIA_V2.reorderFrom = reorderFrom;
  window.INGOBIA_V2.chatSearchMatch = chatSearchMatch;
  window.INGOBIA_V2.adminActionMatch = adminActionMatch;
  window.INGOBIA_V2.secretLike = secretLike;
  window.INGOBIA_V2.activeHomeCard = activeHomeCard;
  window.INGOBIA_V2.apkUpdateDecision = apkUpdateDecision;

  load();
  var params = new URLSearchParams(location.search);
  var wanted = params['get']('service');
  var wantedView = params['get']('view');
  var wantedOrder = params['get']('order');
  consumeGoogleReturn().then(function (handled) {
    if (handled) return;
    var hasSessionHint = false;
    try { hasSessionHint = localStorage.getItem('s') === '1'; } catch (e) { /* ignore */ }
    var restore = hasSessionHint ? loadSession() : Promise.resolve(null);
    return restore.then(function () {
      if (wanted === 'ride' || wanted === 'purchase' || wanted === 'pickup_delivery') {
        openOrder(wanted);
      } else if (wantedOrder) {
        if (currentUser) openStatus(wantedOrder);
        else openAuth('orders');
      } else if (wantedView === 'orders') {
        openOrders();
      } else if (wantedView === 'captain') {
        openCaptain();
      } else if (wantedView === 'hiring') {
        openHiring();
      } else if (wantedView === 'chat' || wantedView === 'support') {
        openChat('');
      } else if (wantedView === 'work') {
        openWork();
      } else if (wantedView === 'admin') {
        openAdmin();
      } else if (wantedView === 'notifications') {
        openNotif();
      } else if (wantedView === 'account-data') {
        openAcct();
      } else if (wantedView === 'rankings') {
        openRankings('home');
      } else if (wantedView === 'places') {
        openPlaces();
      } else if (wantedView === 'auth' || wantedView === 'account') {
        openAccount();
      }
    });
  });
  window.addEventListener('online', function () {
    if (!chatRegion.hidden && chatState.threadId) loadChatThread(chatState.threadId, false);
    else if (!chatRegion.hidden) loadChatList();
    else if (!ordersRegion.hidden && statusState.id) loadStatus(false);
    else if (!ordersRegion.hidden) loadOrders(false);
    else if (!homeRegion.hidden) loadActiveHome();
  });
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && !ordersRegion.hidden && statusState.id) loadStatus(false);
    else if (!document.hidden && !homeRegion.hidden && currentUser) loadActiveHome();
  });
})();
