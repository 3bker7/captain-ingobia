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
    theme: '<circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.5 4.5l2 2M17.5 17.5l2 2M19.5 4.5l-2 2M6.5 17.5l-2 2"/>',
  };
  function icon(name) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ' +
      'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICONS[name] || '') + '</svg>';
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
  document.querySelectorAll('[data-soon]').forEach(function (el) {
    el.addEventListener('click', function () { showToast(t('nav.soon')); });
  });

  var deferredInstall = null;
  window.addEventListener('beforeinstallprompt', function (event) {
    event.preventDefault();
    deferredInstall = event;
  });
  var installMsg = document.getElementById('installMsg');
  document.getElementById('installBtn').addEventListener('click', function () {
    if (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) {
      installMsg.textContent = t('action.installDone');
      return;
    }
    if (!deferredInstall) {
      installMsg.textContent = t('action.installManual');
      return;
    }
    deferredInstall.prompt();
    deferredInstall.userChoice.then(function () { deferredInstall = null; });
  });

  var region = document.getElementById('stateRegion');
  var servicesEl = document.getElementById('services');
  var SERVICES = [
    { icon: 'ride', name: 'service.ride.name', sub: 'service.ride.sub' },
    { icon: 'buy', name: 'service.buy.name', sub: 'service.buy.sub' },
    { icon: 'deliver', name: 'service.deliver.name', sub: 'service.deliver.sub' },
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
      return '<a class="service" href="/"><span class="service-icon">' + icon(s.icon) +
        '</span><span><strong></strong><small></small></span></a>';
    }).join('');
    servicesEl.querySelectorAll('.service').forEach(function (el, i) {
      el.querySelector('strong').textContent = t(SERVICES[i].name);
      el.querySelector('small').textContent = t(SERVICES[i].sub);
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
      .then(function () {
        clearTimeout(slowTimer);
        renderState(pickState({}), false);
      })
      .catch(function () {
        clearTimeout(slowTimer);
        renderState(pickState({ error: true }), false);
      });
  }
  load();
})();
