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

  document.getElementById('captainBtn').addEventListener('click', function () {
    if (window.INGOBIA_V2.openCaptain) window.INGOBIA_V2.openCaptain();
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

  /* تسجيل الدخول وحالة الطلب على نفس الخادم الحالي.
     الواجهة تعرض وتطلب فقط؛ الخادم يقرر الصلاحية والمال وحالة الطلب.
     الجلسة كوكي HttpOnly على نفس الأصل، والتجديد الصامت يبقي الحساب
     مسجلًا؛ لا يُمسح الدخول إلا عند رمز نهاية جلسة صريح من الخادم. */
  var authRegion = document.getElementById('authRegion');
  var ordersRegion = document.getElementById('ordersRegion');
  var accountRegion = document.getElementById('accountRegion');
  var captainRegion = document.getElementById('captainRegion');
  var hiringRegion = document.getElementById('hiringRegion');
  var currentUser = null;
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
  var statusState = {
    id: '', loading: false, error: '', offline: false, order: null,
    slow: false, busyOffer: '', supportText: '', supportBusy: false,
    supportDone: false, supportError: '',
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
    document.querySelectorAll('[data-nav]').forEach(function (el) {
      var active = el.getAttribute('data-nav') === name ||
        (name === 'order' && el.getAttribute('data-nav') === 'home') ||
        (name === 'auth' && el.getAttribute('data-nav') === 'account') ||
        ((name === 'captain' || name === 'hiring') && el.getAttribute('data-nav') === 'account');
      el.classList.toggle('active', active);
      if (active) el.setAttribute('aria-current', 'page');
      else el.removeAttribute('aria-current');
    });
    if (name !== 'orders') stopStatusPoll();
    window.scrollTo(0, 0);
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
      try { localStorage.removeItem('ingobia-v2-last-order'); } catch (e) { /* ignore */ }
      lastOrderId = '';
    }
    currentUser = user || null;
    sessionChecked = true;
    try {
      localStorage.setItem('s', '1');
      if (user) localStorage.setItem('ingobia-v2-user-id', String(user.id));
    } catch (e) { /* ignore */ }
  }
  function clearLocalSession() {
    currentUser = null;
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
      '<p class="auth-links"><a href="/customer-terms" data-x="terms"></a>' +
      '<a href="/privacy" data-x="privacy"></a></p>';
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
      (hasCap('verification.review')
        ? '<button class="ghost-btn" type="button" id="accountHiring"></button>' : '') +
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
    var hiringBtn = accountRegion.querySelector('#accountHiring');
    if (hiringBtn) {
      hiringBtn.textContent = t('hiring.openFromAccount');
      hiringBtn.addEventListener('click', openHiring);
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

  function supportBoxHtml(orderId) {
    return '<section class="state-card support-card"><h2>' + esc(t('support.title')) + '</h2>' +
      '<p class="sub">' + esc(t('support.hint')) + '</p>' +
      (statusState.supportDone
        ? '<p class="preview-note" role="status">' + esc(t('support.sent')) + '</p>'
        : '<label class="field"><span>' + esc(t('support.callUs')) + '</span>' +
          '<textarea id="supportText" rows="3" maxlength="4000" placeholder="' +
          esc(t('support.placeholder')) + '">' + esc(statusState.supportText) + '</textarea></label>' +
          (statusState.supportError
            ? '<p class="field-error" role="alert">' + esc(t(statusState.supportError)) + '</p>' : '') +
          '<button class="big-btn" type="button" id="supportSend"' +
          (statusState.supportBusy ? ' disabled' : '') + '>' +
          esc(t(statusState.supportBusy ? 'support.sending' : 'support.send')) + '</button>') +
      '</section>';
  }
  function bindSupportBox(root, orderId) {
    var area = root.querySelector('#supportText');
    if (area) area.addEventListener('input', function () { statusState.supportText = area.value; });
    var send = root.querySelector('#supportSend');
    if (!send) return;
    send.addEventListener('click', function () {
      var text = String(statusState.supportText || '').trim();
      if (text.length < 2) {
        statusState.supportError = 'support.needText';
        if (orderId) renderStatus(); else renderAccount();
        return;
      }
      if (!navigator.onLine) {
        statusState.supportError = 'support.failed';
        if (orderId) renderStatus(); else renderAccount();
        return;
      }
      statusState.supportBusy = true;
      statusState.supportError = '';
      if (orderId) renderStatus(); else renderAccount();
      api('/api/support/threads', {
        method: 'POST',
        body: {
          subject: t(orderId ? 'support.aboutOrder' : 'support.general'),
          body: text, category: 'general', orderId: orderId || null,
        },
      }).then(function () {
        statusState.supportBusy = false;
        statusState.supportDone = true;
        statusState.supportText = '';
        if (orderId) renderStatus(); else renderAccount();
      }).catch(function () {
        statusState.supportBusy = false;
        statusState.supportError = 'support.failed';
        if (orderId) renderStatus(); else renderAccount();
      });
    });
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
        '<strong>' + esc(captain.name || t('status.captainIs')) + '</strong>' +
        '<span class="fare-big">' + esc(offer.fare) + ' ' + esc(t('order.currency')) + '</span></div>' +
        '<p class="sub">' + esc(facts.join(' — ')) + '</p>' +
        (offer.customerTotalBeforeFareCredit && order.type === 'purchase'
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
      html += '<p class="sub">' + esc(t('status.captainIs')) + ': ' + esc(order.captain.name) + '</p>';
    }
    html += '<p class="sub">' + esc(t(order.finalFare ? 'status.finalFare' : 'status.yourFare')) +
      ': ' + esc(order.finalFare || order.proposedFare) + ' ' + esc(t('order.currency')) + '</p>';
    if (order.type === 'purchase') {
      html += '<p class="sub">' + esc(t('status.purchaseLimitLine')) + ': ' +
        esc(order.purchaseLimit) + ' ' + esc(t('order.currency')) + '</p>';
    }
    html += '<p class="sub">' + esc(order.pickupAddress || '') + '</p>' +
      '<p class="sub">' + esc(order.dropoffAddress || '') + '</p></div>';
    html += offersHtml(order);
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
    lastOrderId = orderId;
    try { localStorage.setItem('ingobia-v2-last-order', orderId); } catch (e) { /* ignore */ }
    showView('orders');
    renderOrders();
    loadStatus(false);
    var host = ordersRegion.querySelector('#statusDetail');
    if (host) host.scrollIntoView({ block: 'start' });
  }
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

  window.INGOBIA_V2.openAuth = openAuth;
  window.INGOBIA_V2.openOrders = openOrders;
  window.INGOBIA_V2.openStatus = openStatus;
  window.INGOBIA_V2.stageOf = stageOf;
  window.INGOBIA_V2.statusKey = statusKey;
  window.INGOBIA_V2.openCaptain = openCaptain;
  window.INGOBIA_V2.openHiring = openHiring;
  window.INGOBIA_V2.missingCaptainDocs = missingCaptainDocs;
  window.INGOBIA_V2.hiringSearchMatch = hiringSearchMatch;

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
      } else if (wantedView === 'auth' || wantedView === 'account') {
        openAccount();
      }
    });
  });
  window.addEventListener('online', function () {
    if (!ordersRegion.hidden && statusState.id) loadStatus(false);
    else if (!ordersRegion.hidden) loadOrders(false);
  });
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && !ordersRegion.hidden && statusState.id) loadStatus(false);
  });
})();
