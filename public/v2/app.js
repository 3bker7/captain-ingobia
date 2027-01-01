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
    { type: 'ride', icon: 'ride', name: 'service.ride.name', sub: 'service.ride.sub' },
    { type: 'purchase', icon: 'buy', name: 'service.buy.name', sub: 'service.buy.sub' },
    { type: 'pickup_delivery', icon: 'deliver', name: 'service.deliver.name', sub: 'service.deliver.sub' },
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
      return '<button class="service" type="button"><span class="service-icon">' + icon(s.icon) +
        '</span><span><strong></strong><small></small></span></button>';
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
      .then(function () {
        clearTimeout(slowTimer);
        renderState(pickState({}), false);
      })
      .catch(function () {
        clearTimeout(slowTimer);
        renderState(pickState({ error: true }), false);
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
      passengerGender: '', attemptKey: '', attemptSig: '',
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
        '<a class="big-btn" href="/" data-x="myOrders"></a>' +
        '<button class="ghost-btn" type="button" id="newOrderBtn" data-x="newOrder"></button></div>';
      orderRegion.querySelector('[data-x="sentTitle"]').textContent = t('order.sentTitle');
      orderRegion.querySelector('[data-x="sentSub"]').textContent = t('order.sentSub');
      orderRegion.querySelector('[data-x="myOrders"]').textContent = t('order.myOrders');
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
      body += field(toKey, 'dropoffAddress', draft.dropoffAddress, null, 'maxlength="300" autocomplete="street-address"');
      specs.push([toKey, null, 'order.toHint']);
      if (isRide()) {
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
          ? '<a class="big-btn" href="/" data-x="signIn"></a>' : '') + '</div>' : '') +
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
    if (signIn) signIn.textContent = t('order.signInCurrent');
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
    orderRegion.querySelectorAll('#orderForm input, #orderForm textarea').forEach(function (el) {
      el.addEventListener('input', function () { syncDraft(); saveDraft(); });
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
      passengerGender: isMoto() ? draft.passengerGender : '',
      passengerRelationship: '', passengerName: '', passengerPhone: '',
      savedPassengerId: '', recipientName: '', recipientPhone: '',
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
    fetch('/api/orders', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(payload),
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        return { ok: res.ok, status: res.status, data: data };
      });
    }).then(function (result) {
      clearTimeout(slowTimer);
      sending = false;
      if (result.ok) {
        sent = true;
        draftRestored = false;
        clearDraft();
        draft = blankOrder(draft.type);
        renderOrder();
        return;
      }
      sendError = result.status === 401 || result.status === 403
        ? 'order.needSignIn' : 'order.sendFailed';
      saveDraft();
      renderOrder();
    }).catch(function () {
      clearTimeout(slowTimer);
      sending = false;
      sendError = navigator.onLine ? 'order.sendFailed' : 'order.offline';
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
    window.scrollTo(0, 0);
  }
  window.INGOBIA_V2.openOrder = openOrder;
  window.INGOBIA_V2.validateStep = function (d, step) {
    var keep = draft;
    draft = Object.assign(blankOrder(d.type), d);
    var result = validateStep(step);
    draft = keep;
    return result;
  };

  load();
  var wanted = new URLSearchParams(location.search)['get']('service');
  if (wanted === 'ride' || wanted === 'purchase' || wanted === 'pickup_delivery') {
    openOrder(wanted);
  }
})();
