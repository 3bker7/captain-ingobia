'use strict';

const state = {
  token: localStorage.getItem('ingobia_token') || '',
  apiBase: localStorage.getItem('ingobia_api_base') || window.CAPTAIN_INGOBIA_API_BASE || '',
  user: null, points: null, notifications: [], config: null,
  view: 'home', authMode: 'login', registerRole: 'customer',
  myOrders: [], openOrders: [], rankings: [], admin: null, places: [],
  invoiceByOrder: {},
};
const app = document.getElementById('app');
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const egp = (value) => value === null || value === undefined ? 'يحتاج إعداد إدارة' : `${Number(value).toLocaleString('ar-EG', { maximumFractionDigits: 2 })} جنيه`;
const statusLabels = {
  published: 'طلب منشور', offers_available: 'عروض متاحة', negotiating: 'تفاوض',
  awaiting_customer_approval: 'بانتظار موافقة العميل', captain_selected: 'تم اختيار الكابتن',
  en_route_pickup: 'الكابتن متجه للاستلام', arrived_pickup: 'وصل إلى المكان',
  awaiting_price_approval: 'بانتظار موافقة فرق السعر', purchased_or_received: 'تم الشراء أو الاستلام',
  en_route_customer: 'في الطريق إلى العميل', delivered: 'تم التسليم — بانتظار تأكيدك',
  completed: 'مكتمل', cancelled: 'ملغي', disputed: 'محل نزاع',
};
const timeline = ['published', 'offers_available', 'captain_selected', 'en_route_pickup', 'arrived_pickup', 'purchased_or_received', 'en_route_customer', 'delivered', 'completed'];

function toast(message) {
  const el = document.getElementById('toast');
  el.textContent = message; el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 4200);
}
async function api(path, options = {}) {
  const response = await fetch(`${state.apiBase}${path}`, {
    method: options.method || 'GET',
    headers: { 'Content-Type': 'application/json', ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}) },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'حدث خطأ غير متوقع');
  return data;
}
function formData(form) { return Object.fromEntries(new FormData(form).entries()); }
function setView(view) { state.view = view; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); }

async function boot() {
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('/sw.js').catch(() => {});
  try {
    state.config = await api('/api/config');
    if (state.token) await loadMe();
    await loadRankings();
    if (state.user) await loadOrders();
  } catch (error) { toast(error.message); }
  render();
  setInterval(async () => {
    if (!state.user || document.hidden) return;
    try { await loadMe(); await loadOrders(); render(false); } catch { /* keep current screen */ }
  }, 20000);
}
async function loadMe() {
  const data = await api('/api/me');
  state.user = data.user; state.points = data.points; state.notifications = data.notifications || [];
}
async function loadOrders() {
  const mine = await api('/api/orders/mine');
  state.myOrders = mine.orders;
  if (state.user?.role === 'captain' && state.user.verificationStatus === 'verified') {
    const open = await api('/api/orders/open');
    state.openOrders = open.orders; state.points = open.points;
  } else state.openOrders = [];
  if (state.user?.role === 'admin') state.admin = await api('/api/admin/dashboard');
}
async function loadRankings() {
  const data = await api('/api/rankings/captains').catch(() => ({ captains: [] }));
  state.rankings = data.captains || [];
}

function header() {
  const links = state.user ? [
    ['home', 'الرئيسية'], ['orders', state.user.role === 'captain' ? 'طلباتي والمتاح' : 'طلباتي'],
    ...(state.user.role === 'customer' ? [['create', 'طلب جديد']] : []),
    ...(state.user.role === 'captain' ? [['points', 'نقاطي وأرباحي']] : []),
    ['rankings', 'أفضل الكباتن'], ['profile', 'حسابي'],
    ...(state.user.role === 'admin' ? [['admin', 'الإدارة']] : []),
  ] : [['home', 'الرئيسية'], ['rankings', 'أفضل الكباتن'], ['auth', 'دخول / تسجيل']];
  return `<header class="topbar"><div class="topbar-inner">
    <a class="brand" href="#" data-view="home"><span class="brand-mark">إ</span> كابتن انجوبيا</a>
    <nav class="nav">${links.map(([view, label]) => `<button data-view="${view}" class="${state.view === view ? 'active' : ''}">${label}</button>`).join('')}
    ${state.user ? '<button data-action="logout">خروج</button>' : ''}</nav>
  </div></header>
  <nav class="bottom-nav">${links.slice(0, 5).map(([view, label]) => `<button data-view="${view}" class="${state.view === view ? 'active' : ''}">${label}</button>`).join('')}</nav>`;
}

function hero() {
  return `<section class="hero">
    <div class="hero-card"><span class="pill">العميل يحدد السعر • الكابتن يقبل أو يتفاوض</span>
      <h1>اطلب من أي مكان،<br>واختر الكابتن المناسب.</h1>
      <p>انجوبيا وسيط مباشر بينك وبين الكابتن. اكتب احتياجك، حدّد قيمة المشتريات وأجرة الكابتن منفصلتين، واستقبل العروض دون رسوم منصة على العميل.</p>
      <div class="actions">${state.user?.role === 'customer' ? '<button class="btn amber" data-view="create">انشر طلبًا الآن</button>' : state.user?.role === 'captain' ? '<button class="btn amber" data-view="orders">شاهد الطلبات المتاحة</button>' : '<button class="btn amber" data-view="auth">ابدأ الآن</button>'}
      <button class="btn light" data-view="rankings">أفضل 100 كابتن</button></div>
    </div>
    <div class="card"><h2>كيف تعمل انجوبيا؟</h2>
      <p><b>1.</b> العميل ينشر الطلب ويقترح أجرة لا تقل عن 30 جنيهًا.</p>
      <p><b>2.</b> الكابتن يقبل الأجرة مباشرة دون نقاط، أو يتفاوض بعرض أعلى أو أقل.</p>
      <p><b>3.</b> العميل يختار العرض، والكابتن يشتري أو يستلم ثم يوصّل.</p>
      <div class="notice success">رسوم المنصة من الكابتن فقط، وبعد نجاح التسليم. أجرة 30–49 جنيهًا معفاة بالكامل.</div>
    </div>
  </section>`;
}

function homeView() {
  const feeCards = (state.config?.feeTiers || []).map((t) => `<div class="card"><div class="stat">${t.fee === 0 ? 'إعفاء' : egp(t.fee)}</div><div class="stat-label">أجرة ${t.minFare}–${t.maxFare ?? 'أكثر'} جنيه</div></div>`).join('');
  return `${hero()}
    ${state.user ? dashboardSummary() : ''}
    <section class="grid">${feeCards}</section>
    <section class="card"><h2>قواعد واضحة من البداية</h2><div class="grid">
      <div><h3>3 مفاوضات مجانية يوميًا</h3><p class="muted">كل تفاوض فعلي يستهلك نقطة. القبول المباشر ومشاهدة الطلب لا يستهلكان أي نقطة. النقطة الإضافية بـ5 جنيهات.</p></div>
      <div><h3>المشتريات منفصلة</h3><p class="muted">قيمة المشتريات لا تدخل في حساب رسوم المنصة، وأي زيادة تحتاج موافقة العميل.</p></div>
      <div><h3>ترتيب لا يُشترى</h3><p class="muted">أفضل الكباتن بعد 50 طلبًا موثقًا، وبالأداء والتقييم والالتزام فقط.</p></div>
    </div></section>
    ${rankingsView(true)}`;
}
function dashboardSummary() {
  const active = state.myOrders.filter((o) => !['completed', 'cancelled'].includes(o.status)).length;
  return `<section class="grid">
    <div class="card"><div class="stat">${active}</div><div class="stat-label">طلبات نشطة</div></div>
    <div class="card"><div class="stat">${state.user.stats?.averageRating || '—'} ★</div><div class="stat-label">متوسط تقييمك (${state.user.stats?.ratingsCount || 0})</div></div>
    <div class="card"><div class="stat">${state.user.role === 'captain' ? (state.points?.freeRemaining ?? 0) : state.myOrders.length}</div><div class="stat-label">${state.user.role === 'captain' ? 'مفاوضات مجانية متبقية اليوم' : 'إجمالي طلباتك'}</div></div>
  </section>
  ${state.user.role === 'captain' && state.user.verificationStatus !== 'verified' ? '<div class="notice">حساب الكابتن بانتظار تحقق الإدارة من الهوية قبل استقبال الطلبات.</div>' : ''}`;
}

function authView() {
  const isLogin = state.authMode === 'login';
  return `<section class="grid2"><div class="card">
    <div class="tabs"><button data-auth-mode="login" class="${isLogin ? 'active' : ''}">تسجيل الدخول</button><button data-auth-mode="register" class="${!isLogin ? 'active' : ''}">حساب جديد</button></div>
    ${isLogin ? `<form id="login-form"><label>رقم الهاتف أو البريد</label><input name="identifier" required autocomplete="username">
      <label>كلمة المرور</label><input name="password" type="password" required autocomplete="current-password">
      <div class="actions"><button class="btn">دخول</button></div></form>`
    : `<form id="register-form">
      <label>نوع الحساب</label><select name="role" id="register-role"><option value="customer" ${state.registerRole === 'customer' ? 'selected' : ''}>عميل</option><option value="captain" ${state.registerRole === 'captain' ? 'selected' : ''}>كابتن</option></select>
      <label>الاسم</label><input name="name" required>
      <label>رقم الهاتف</label><input name="phone" required inputmode="tel" placeholder="01xxxxxxxxx">
      <label>البريد الإلكتروني (اختياري)</label><input name="email" type="email">
      <label>كلمة المرور</label><input name="password" type="password" required minlength="8">
      <div id="captain-fields" class="${state.registerRole === 'captain' ? '' : 'hidden'}">
        <label>وسيلة النقل</label><input name="vehicleType" placeholder="موتوسيكل / سيارة / دراجة">
        <label>رقم اللوحة عند الحاجة</label><input name="vehiclePlate">
        <label>كود دعوة كابتن (اختياري)</label><input name="referralCode" placeholder="ING-XXXXXXXX">
        <div class="notice">بعد التحقق وتنفيذ أول طلب مكتمل، يحصل الداعي والمدعو على إعفاء رسوم 15 طلبًا لكل منهما.</div>
      </div>
      <div class="actions"><button class="btn">إنشاء الحساب</button></div></form>`}
  </div><div class="card"><h2>حسابك في انجوبيا</h2><p class="muted">العميل ينشر ويختار. الكابتن يقبل أو يتفاوض وينفذ. الإدارة تتحقق من الهوية وتراجع الشكاوى والرسوم.</p>
  <div class="notice">التحقق من الهاتف والهوية والدفع والإشعارات يحتاج مزودي خدمة فعليين قبل الإطلاق التجاري؛ النسخة الحالية لا تدّعي تفعيلهم دون مفاتيح وحسابات.</div></div></section>`;
}

function createOrderView() {
  if (!state.user) return authView();
  if (state.user.role !== 'customer') return '<div class="card"><h2>إنشاء الطلب للعملاء فقط</h2></div>';
  return `<section class="card"><h2>انشر طلب شراء أو توصيل</h2>
  <form id="order-form">
    <div class="grid2"><div><label>نوع الطلب</label><select name="type"><option value="purchase">شراء غرض من مكان</option><option value="pickup_delivery">استلام غرض وتوصيله</option></select></div>
    <div><label>اسم المكان أو الجهة</label><input name="placeName" required placeholder="مثال: صيدلية أو مطعم أو محل"></div></div>
    <label>ابحث عن المكان بالاسم</label><div class="inline-form"><input id="place-query" placeholder="اكتب اسم المكان والمنطقة"><button type="button" class="btn light" data-action="search-places">بحث</button></div>
    <div id="place-results">${state.places.map((p, i) => `<button type="button" class="ghost place-result" data-place-index="${i}">${esc(p.name)}</button>`).join('')}</div>
    <div class="grid2"><div><label>عنوان الاستلام</label><input name="pickupAddress" id="pickup-address" required>
      <input type="hidden" name="pickupLat" id="pickup-lat"><input type="hidden" name="pickupLng" id="pickup-lng">
      <div class="actions"><button type="button" class="ghost" data-action="geo-pickup">استخدم موقعي للاستلام</button></div></div>
    <div><label>عنوان التسليم</label><input name="dropoffAddress" id="dropoff-address" required>
      <input type="hidden" name="dropoffLat" id="dropoff-lat"><input type="hidden" name="dropoffLng" id="dropoff-lng">
      <div class="actions"><button type="button" class="ghost" data-action="geo-dropoff">استخدم موقعي للتسليم</button></div></div></div>
    <label>تفاصيل الغرض المطلوب</label><textarea name="details" required placeholder="اكتب الطلب بوضوح"></textarea>
    <div class="grid2"><div><label>الكمية</label><input name="quantity" placeholder="مثال: 2"></div>
    <div><label>ملاحظات</label><input name="notes" placeholder="بدائل مقبولة أو تعليمات"></div></div>
    <div class="grid2"><div><label>قيمة المشتريات المتوقعة (جنيه)</label><input name="purchaseEstimate" id="purchase-estimate" type="number" min="0" step="0.01" required value="0"></div>
    <div><label>أجرة الكابتن المقترحة (جنيه)</label><input name="proposedFare" id="proposed-fare" type="number" min="30" step="0.01" required value="50"></div></div>
    <div class="notice success" id="order-total">الإجمالي المتوقع قبل أي فرق سعر معتمد: 50 جنيهًا. لا توجد رسوم منصة على العميل.</div>
    <label>الوقت المتوقع بالدقائق (اختياري)</label><input name="promisedMinutes" type="number" min="1">
    <div class="actions"><button class="btn">نشر الطلب واستقبال العروض</button></div>
  </form></section>`;
}

function orderCard(order, context = 'mine') {
  const isCustomer = state.user?.role === 'customer' && order.customer?.id === state.user.id;
  const isCaptain = state.user?.role === 'captain';
  const isAssignedCaptain = isCaptain && order.captain?.id === state.user.id;
  const currentIndex = timeline.indexOf(order.status);
  const offers = order.offers?.filter((o) => o.status === 'pending') || [];
  return `<article class="card order">
    <div class="order-head"><div><h3>${esc(order.placeName)} <span class="muted small">${order.type === 'purchase' ? 'شراء وتوصيل' : 'استلام وتوصيل'}</span></h3>
      <div class="muted">من: ${esc(order.pickupAddress)}<br>إلى: ${esc(order.dropoffAddress)}${order.distanceKm !== null ? `<br>المسافة التقريبية: ${order.distanceKm} كم` : ''}${order.distanceFromCaptainKm !== undefined && order.distanceFromCaptainKm !== null ? `<br>يبعد عنك: ${order.distanceFromCaptainKm} كم` : ''}</div></div>
      <span class="badge ${['cancelled', 'disputed'].includes(order.status) ? 'bad' : order.status === 'awaiting_price_approval' ? 'warn' : ''}">${statusLabels[order.status] || order.status}</span></div>
    <p><b>المطلوب:</b> ${esc(order.details)}${order.quantity ? ` — الكمية: ${esc(order.quantity)}` : ''}${order.notes ? `<br><span class="muted">${esc(order.notes)}</span>` : ''}</p>
    <div class="money-grid">
      <div class="money"><span>المشتريات المتوقعة</span><b>${egp(order.purchaseEstimate)}</b></div>
      <div class="money"><span>${order.finalFare ? 'أجرة الكابتن النهائية' : 'أجرة الكابتن المقترحة'}</span><b>${egp(order.finalFare || order.proposedFare)}</b></div>
      <div class="money"><span>إجمالي العميل المتوقع</span><b>${egp(order.estimatedCustomerTotal)}</b></div>
    </div>
    ${order.captain ? `<p><b>الكابتن:</b> ${esc(order.captain.name)} ${order.captain.stats?.averageRating ? `• ${order.captain.stats.averageRating} ★` : ''} ${order.captain.phone ? `• ${esc(order.captain.phone)}` : ''}</p>` : ''}
    ${order.actualPurchaseAmount !== null && order.actualPurchaseAmount !== undefined ? `<p><b>القيمة الفعلية:</b> ${egp(order.actualPurchaseAmount)}${order.substituteText ? `<br><b>بديل مقترح:</b> ${esc(order.substituteText)}` : ''}</p>${order.invoiceData ? `<p><a href="${order.invoiceData}" target="_blank" rel="noopener">عرض صورة الفاتورة</a></p>` : ''}` : ''}
    <div class="timeline">${timeline.map((s, i) => `<span class="${currentIndex >= i ? 'done' : ''}">${statusLabels[s]}</span>`).join('')}</div>

    ${isCustomer && offers.length ? `<h3>عروض الكباتن</h3>${offers.map((offer) => `<div class="offer"><div><b>${esc(offer.captain?.name || 'كابتن')}</b> ${offer.captain?.rankingEligible ? '<span class="badge">من أفضل الكباتن</span>' : ''}<br>
      ${offer.kind === 'accept' ? 'قبل أجرتك مباشرة' : 'عرض تفاوض'}: <b>${egp(offer.fare)}</b> • تقييمه ${offer.captain?.stats?.averageRating || 'جديد'} ★ • طلبات مكتملة ${offer.captain?.stats?.completedOrders || 0}</div>
      <div class="actions"><button class="btn" data-action="accept-offer" data-order="${order.id}" data-offer="${offer.id}">اختيار هذا الكابتن</button>
      <button class="btn danger" data-action="reject-offer" data-order="${order.id}" data-offer="${offer.id}">رفض</button></div></div>`).join('')}
      <p class="muted small">يمكنك الانتظار لعروض أخرى؛ لا يُثبّت أي كابتن إلا بموافقتك.</p>` : ''}

    ${context === 'open' && isCaptain ? `<div class="notice">صافيك عند قبول أجرة العميل: <b>${egp(netForFare(order.proposedFare))}</b> بعد رسوم المنصة. القبول المباشر لا يستهلك نقاطًا.</div>
      <div class="actions"><button class="btn" data-action="direct-accept" data-order="${order.id}">قبول أجرة العميل ${egp(order.proposedFare)}</button></div>
      <form class="negotiate-form inline-form" data-order="${order.id}"><div><label>أو تفاوض بأجرة مختلفة</label><input name="fare" type="number" min="30" step="0.01" required placeholder="الأجرة المطلوبة"></div>
      <button class="btn amber">إرسال التفاوض</button></form>
      <p class="muted small">المفاوضات المجانية المتبقية اليوم: ${state.points?.freeRemaining ?? 0} • نقاط مدفوعة: ${state.points?.paidBalance ?? 0}</p>` : ''}

    ${isAssignedCaptain ? captainActions(order) : ''}
    ${isCustomer ? customerActions(order) : ''}
    ${order.status === 'completed' && (isCustomer || isAssignedCaptain) ? ratingComplaintForms(order) : ''}
  </article>`;
}
function netForFare(fare) {
  const tier = (state.config?.feeTiers || []).find((t) => fare >= t.minFare && (t.maxFare === null || fare <= t.maxFare));
  return tier ? fare - tier.fee : null;
}
function captainActions(order) {
  const buttons = {
    captain_selected: ['en_route_pickup', 'بدأت التوجه للاستلام'],
    en_route_pickup: ['arrived_pickup', 'وصلت إلى المكان'],
    purchased_or_received: ['en_route_customer', 'في الطريق إلى العميل'],
    en_route_customer: ['delivered', 'سلّمت الطلب'],
  };
  let html = '<div class="actions">';
  if (buttons[order.status]) html += `<button class="btn" data-action="transition" data-order="${order.id}" data-status="${buttons[order.status][0]}">${buttons[order.status][1]}</button>`;
  if (!['completed', 'cancelled', 'delivered', 'en_route_customer', 'purchased_or_received'].includes(order.status)) {
    html += `<button class="btn danger" data-action="cancel-order" data-order="${order.id}">إلغاء</button>`;
  }
  html += `<button class="btn light" data-action="dispute-order" data-order="${order.id}">فتح نزاع</button></div>`;
  if (order.status === 'arrived_pickup') {
    html += `<form class="purchase-form" data-order="${order.id}"><h3>تسجيل الشراء أو الاستلام</h3>
      <label>القيمة الفعلية للمشتريات</label><input name="actualPurchaseAmount" type="number" min="0" step="0.01" required value="${order.purchaseEstimate}">
      <label>صورة الفاتورة</label><input name="invoice" type="file" accept="image/*" capture="environment">
      <label>بديل مقترح عند عدم التوفر (اختياري)</label><input name="substituteText">
      <div class="notice">إذا زادت القيمة عن التقدير أو اقترحت بديلًا، سنطلب موافقة العميل قبل إكمال التنفيذ.</div>
      <button class="btn">حفظ وإرسال</button></form>`;
  }
  if (order.status === 'awaiting_price_approval') html += '<div class="notice">بانتظار موافقة العميل على فرق السعر أو البديل.</div>';
  return html;
}
function customerActions(order) {
  let html = '<div class="actions">';
  if (order.status === 'awaiting_price_approval') {
    html += `<button class="btn" data-action="price-approval" data-order="${order.id}" data-approved="true">أوافق على فرق السعر / البديل</button>
             <button class="btn danger" data-action="price-approval" data-order="${order.id}" data-approved="false">أرفض</button>`;
  }
  if (order.status === 'delivered') html += `<button class="btn" data-action="confirm-receipt" data-order="${order.id}">تأكيد الاستلام وإكمال الطلب</button>`;
  if (!['completed', 'cancelled', 'purchased_or_received', 'en_route_customer', 'delivered'].includes(order.status)) {
    html += `<button class="btn danger" data-action="cancel-order" data-order="${order.id}">إلغاء الطلب</button>`;
  }
  if (order.captain) html += `<button class="btn light" data-action="dispute-order" data-order="${order.id}">فتح نزاع</button>`;
  return html + '</div>';
}
function ratingComplaintForms(order) {
  return `<div class="grid2"><form class="rating-form" data-order="${order.id}"><h3>قيّم الطرف الآخر</h3>
    <label>النجوم</label><select name="stars"><option>5</option><option>4</option><option>3</option><option>2</option><option>1</option></select>
    <label>ما الذي ميّز التجربة؟</label><select name="tag"><option>الالتزام</option><option>الاحترام</option><option>سرعة التنفيذ</option><option>وضوح التفاصيل</option><option>التعامل الجيد</option></select>
    <label>تعليق اختياري</label><input name="comment"><div class="actions"><button class="btn light">إرسال التقييم</button></div></form>
    <form class="complaint-form" data-order="${order.id}"><h3>تقديم شكوى</h3>
    <label>النوع</label><select name="category"><option value="delay">تأخير</option><option value="price">سعر</option><option value="behavior">تعامل</option><option value="quality">جودة</option><option value="other">أخرى</option></select>
    <label>التفاصيل</label><textarea name="details" required></textarea><div class="actions"><button class="btn danger">إرسال الشكوى</button></div></form></div>`;
}
function ordersView() {
  if (!state.user) return authView();
  const open = state.user.role === 'captain' ? `<h2>طلبات قريبة ومتاحة</h2>${state.openOrders.length ? state.openOrders.map((o) => orderCard(o, 'open')).join('') : '<div class="card muted">لا توجد طلبات مفتوحة الآن.</div>'}` : '';
  return `${open}<h2>${state.user.role === 'admin' ? 'كل الطلبات' : 'طلباتي وسجلّي'}</h2>
    ${state.myOrders.length ? state.myOrders.map((o) => orderCard(o)).join('') : '<div class="card muted">لا توجد طلبات بعد.</div>'}`;
}
function pointsView() {
  if (state.user?.role !== 'captain') return '<div class="card">هذه الصفحة للكباتن فقط.</div>';
  const p = state.points || {};
  return `<section class="grid">
    <div class="card"><div class="stat">${p.freeRemaining ?? 0} / ${p.freeTotal ?? 3}</div><div class="stat-label">مفاوضات مجانية متبقية اليوم (${esc(p.dateKey || '')} بتوقيت القاهرة)</div></div>
    <div class="card"><div class="stat">${p.paidBalance ?? 0}</div><div class="stat-label">نقاط تفاوض مدفوعة</div></div>
    <div class="card"><div class="stat">${state.user.feeExemptOrders || 0}</div><div class="stat-label">طلبات معفاة من رسوم المنصة</div></div></section>
  <section class="card"><h2>شراء نقاط تفاوض إضافية</h2><p class="muted">النقطة بـ5 جنيهات وتمنح محاولة تفاوض واحدة. شراء النقاط لا يؤثر على ترتيبك أو تقييمك.</p>
    <form id="buy-points-form" class="inline-form"><div><label>عدد النقاط</label><input name="points" type="number" min="1" max="100" value="1" required></div><button class="btn amber">إنشاء طلب شراء</button></form>
    ${state.config?.paymentProviderConfigured ? '' : '<div class="notice">بوابة الدفع غير مفعّلة في هذه النسخة؛ سيُسجّل الطلب بانتظار تأكيد الإدارة ولن تُضاف نقاط قبل التأكيد.</div>'}
  </section>
  <section class="card"><h2>كود دعوتك</h2><p>شارك الكود مع كابتن جديد: <b>${esc(state.user.referralCode)}</b></p><p class="muted">بعد تحققه وتنفيذ أول طلب مكتمل، يحصل كل منكما على إعفاء رسوم 15 طلبًا.</p></section>`;
}
function rankingsView(compact = false) {
  const list = state.rankings.slice(0, compact ? 5 : 100);
  return `<section class="card"><h2>أفضل 100 كابتن أسبوعيًا</h2>
    <p class="muted">الأهلية تبدأ عند 50 طلبًا ناجحًا موثقًا. الترتيب بالأداء والتقييم والالتزام والشكاوى المثبتة، ولا يمكن شراؤه.</p>
    ${list.length ? list.map((c, i) => `<div class="offer"><div class="rank"><span class="rank-num">${i + 1}</span><div><b>${esc(c.name)}</b><br><span class="muted">${c.stats.completedOrders} طلب مكتمل • ${c.stats.averageRating} ★</span></div></div><span class="badge">نقاط أداء ${c.rankingScore}</span></div>`).join('') : '<p class="muted">لا يوجد كابتن مؤهل بعد؛ أول ظهور بعد 50 طلبًا مكتملًا موثقًا.</p>'}
  </section>`;
}
function profileView() {
  if (!state.user) return authView();
  return `<section class="grid2"><div class="card"><h2>${esc(state.user.name)}</h2>
    <p><b>الدور:</b> ${{ customer: 'عميل', captain: 'كابتن', admin: 'إدارة' }[state.user.role]}<br><b>الهاتف:</b> ${esc(state.user.phone)}<br>
    <b>التحقق:</b> ${esc(state.user.verificationStatus)}<br><b>التقييم:</b> ${state.user.stats.averageRating || 'جديد'} ★</p>
    ${state.user.role === 'captain' ? `<form id="verification-form"><label>وسيلة النقل</label><input name="vehicleType" value="${esc(state.user.vehicleType || '')}">
      <label>رقم اللوحة</label><input name="vehiclePlate" value="${esc(state.user.vehiclePlate || '')}">
      <label>مرجع مستند الهوية للإدارة</label><input name="documentReference" placeholder="لا تكتب الرقم القومي هنا في النسخة التجريبية">
      <div class="actions"><button class="btn light">إرسال / تحديث التحقق</button></div></form>` : ''}
    <div class="actions"><button class="btn danger" data-action="logout">تسجيل الخروج</button></div></div>
  <div class="card"><h2>الإشعارات</h2>${state.notifications.length ? state.notifications.map((n) => `<div class="offer"><div><b>${esc(n.title)}</b><br><span class="muted">${esc(n.body)}</span></div></div>`).join('') : '<p class="muted">لا إشعارات بعد.</p>'}
    <h3>إعداد تطبيق Android</h3><p class="muted small">عند تشغيل الواجهة داخل Capacitor، ضع عنوان خادم انجوبيا العام هنا مرة واحدة.</p>
    <form id="api-base-form" class="inline-form"><div><label>عنوان API</label><input name="apiBase" value="${esc(state.apiBase)}" placeholder="https://api.example.com"></div><button class="btn light">حفظ</button></form>
  </div></section>`;
}
function adminView() {
  if (state.user?.role !== 'admin' || !state.admin) return '<div class="card">لوحة الإدارة غير متاحة لهذا الحساب.</div>';
  const d = state.admin;
  return `<h2>لوحة إدارة انجوبيا</h2><section class="grid">
    ${[['عملاء', d.stats.customers], ['كباتن', d.stats.captains], ['بانتظار التحقق', d.stats.pendingCaptains], ['طلبات', d.stats.orders], ['مكتملة', d.stats.completedOrders], ['شكاوى مفتوحة', d.stats.openComplaints], ['رسوم منصة محصلة', egp(d.stats.platformFees)], ['شراء نقاط معلق', d.stats.pendingPointPurchases]].map(([label, value]) => `<div class="card"><div class="stat">${value}</div><div class="stat-label">${label}</div></div>`).join('')}
  </section>
  <section class="card"><h2>المستخدمون والتحقق</h2><table><thead><tr><th>الاسم</th><th>الدور</th><th>الهاتف</th><th>الحالة</th><th>إجراء</th></tr></thead><tbody>
    ${d.users.map((u) => `<tr><td>${esc(u.name)}</td><td>${esc(u.role)}</td><td>${esc(u.phone)}</td><td>${esc(u.status)} / ${esc(u.verificationStatus)}</td><td>
      ${u.role === 'captain' && u.verificationStatus !== 'verified' ? `<button class="btn light" data-action="admin-verify" data-user="${u.id}">اعتماد الهوية</button>` : ''}
      ${u.role !== 'admin' ? `<button class="btn ${u.status === 'active' ? 'danger' : 'light'}" data-action="${u.status === 'active' ? 'admin-suspend' : 'admin-activate'}" data-user="${u.id}">${u.status === 'active' ? 'إيقاف' : 'تفعيل'}</button>` : ''}</td></tr>`).join('')}
  </tbody></table></section>
  <section class="card"><h2>شرائح رسوم المنصة</h2><p>${d.feeTiers.map((t) => `${t.minFare}–${t.maxFare ?? 'أكثر'}: ${egp(t.fee)}`).join(' • ')}</p>
    <form id="fee-tier-form" class="grid"><div><label>من أجرة</label><input name="minFare" type="number" min="30" required placeholder="201"></div>
    <div><label>إلى أجرة (اتركه فارغًا لما فوق)</label><input name="maxFare" type="number"></div>
    <div><label>رسوم المنصة</label><input name="fee" type="number" min="0" required></div><button class="btn">إضافة شريحة</button></form>
    <p class="muted small">لا توجد شريحة مخترعة فوق 200 جنيه؛ الإدارة تضيفها صراحة قبل تفعيل تلك الأجور.</p></section>
  <section class="card"><h2>طلبات شراء النقاط</h2>${d.pointPurchases.length ? d.pointPurchases.map((p) => `<div class="offer"><div>${p.points} نقطة • ${egp(p.amount)} • ${esc(p.status)}</div>${p.status === 'pending' ? `<div class="actions"><button class="btn" data-action="admin-confirm-purchase" data-id="${p.id}">تأكيد الدفع وإضافة النقاط</button><button class="btn danger" data-action="admin-reject-purchase" data-id="${p.id}">رفض</button></div>` : ''}</div>`).join('') : '<p class="muted">لا طلبات شراء.</p>'}</section>
  <section class="card"><h2>الشكاوى ومكافحة الاحتيال</h2>
    ${d.complaints.map((c) => `<div class="offer"><div><b>${esc(c.category)}</b> — ${esc(c.details)}<br><span class="muted">${esc(c.status)}</span></div>
      <form class="complaint-status-form inline-form" data-id="${c.id}"><select name="status"><option value="reviewing">قيد المراجعة</option><option value="proven">مثبتة</option><option value="rejected">مرفوضة</option><option value="resolved">تم الحل</option></select><button class="btn light">حفظ</button></form></div>`).join('') || '<p class="muted">لا شكاوى.</p>'}
    ${d.fraudFlags.map((f) => `<div class="notice">تنبيه احتيال: ${esc(f.reason)} (${esc(f.severity)})</div>`).join('')}
  </section>
  <section class="card"><h2>آخر سجل تدقيق</h2><table><thead><tr><th>الوقت</th><th>الكيان</th><th>الإجراء</th></tr></thead><tbody>
    ${d.audit.slice(0, 30).map((a) => `<tr><td>${esc(a.created_at)}</td><td>${esc(a.entity)}</td><td>${esc(a.action)}</td></tr>`).join('')}</tbody></table></section>`;
}
function policies() {
  return `<footer class="footer"><b>انجوبيا</b> — وسيط بين العميل والكابتن، دون أسطول أو متاجر متعاقدة في مرحلة الإطلاق.<br>
  <span class="small">لا نقل أشخاص في الإطلاق. المنتجات المحظورة أو المقيدة قانونيًا مستبعدة. التشغيل التجاري يحتاج مراجعة تراخيص وخصوصية وشروط استخدام وإلغاء ونزاعات في مصر قبل الإطلاق.</span></footer>`;
}
function render(scroll = true) {
  const views = { home: homeView, auth: authView, create: createOrderView, orders: ordersView, points: pointsView, rankings: () => rankingsView(), profile: profileView, admin: adminView };
  app.innerHTML = `${header()}<main class="wrap">${(views[state.view] || homeView)()}${policies()}</main>`;
  bindDynamic();
  if (!scroll) return;
}
function bindDynamic() {
  const total = () => {
    const purchase = Number(document.getElementById('purchase-estimate')?.value || 0);
    const fare = Number(document.getElementById('proposed-fare')?.value || 0);
    const el = document.getElementById('order-total');
    if (el) el.textContent = fare < 30 ? 'الحد الأدنى لأجرة الكابتن 30 جنيهًا.' : `الإجمالي المتوقع قبل أي فرق سعر معتمد: ${egp(purchase + fare)}. لا توجد رسوم منصة على العميل.`;
  };
  document.getElementById('purchase-estimate')?.addEventListener('input', total);
  document.getElementById('proposed-fare')?.addEventListener('input', total);
  document.getElementById('register-role')?.addEventListener('change', (event) => {
    state.registerRole = event.target.value; render(false);
  });
}
async function refresh(message) {
  if (message) toast(message);
  await loadMe().catch(() => {});
  await loadOrders().catch(() => {});
  await loadRankings().catch(() => {});
  render(false);
}
function idempotencyKey() {
  return globalThis.crypto?.randomUUID ? crypto.randomUUID() : `key-${Date.now()}-${Math.random()}`;
}
function geolocate(prefix) {
  if (!navigator.geolocation) return toast('الموقع الجغرافي غير متاح في هذا الجهاز؛ أدخل العنوان يدويًا.');
  navigator.geolocation.getCurrentPosition((position) => {
    document.getElementById(`${prefix}-lat`).value = position.coords.latitude;
    document.getElementById(`${prefix}-lng`).value = position.coords.longitude;
    const address = document.getElementById(`${prefix}-address`);
    if (!address.value) address.value = `موقع GPS: ${position.coords.latitude.toFixed(6)}, ${position.coords.longitude.toFixed(6)}`;
    toast('تم تحديد موقعك. راجع العنوان النصي قبل النشر.');
  }, () => toast('تعذر تحديد الموقع؛ أدخل العنوان يدويًا.'), { enableHighAccuracy: true, timeout: 10000 });
}

document.addEventListener('click', async (event) => {
  const viewButton = event.target.closest('[data-view]');
  if (viewButton) { event.preventDefault(); setView(viewButton.dataset.view); return; }
  const authButton = event.target.closest('[data-auth-mode]');
  if (authButton) { state.authMode = authButton.dataset.authMode; render(false); return; }
  const placeButton = event.target.closest('[data-place-index]');
  if (placeButton) {
    const place = state.places[Number(placeButton.dataset.placeIndex)];
    document.getElementById('pickup-address').value = place.name;
    document.getElementById('pickup-lat').value = place.lat;
    document.getElementById('pickup-lng').value = place.lng;
    document.querySelector('[name="placeName"]').value = place.name.split(',')[0];
    return;
  }
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const action = button.dataset.action;
  try {
    button.disabled = true;
    if (action === 'logout') {
      await api('/api/auth/logout', { method: 'POST', body: {} }).catch(() => {});
      state.token = ''; state.user = null; localStorage.removeItem('ingobia_token'); state.view = 'home'; render();
    }
    if (action === 'search-places') {
      const q = document.getElementById('place-query').value;
      const data = await api(`/api/places/search?q=${encodeURIComponent(q)}`);
      state.places = data.places || []; render(false);
      document.getElementById('place-query').value = q;
      if (!state.places.length) toast('لم نجد نتائج؛ أدخل المكان يدويًا.');
    }
    if (action === 'geo-pickup') geolocate('pickup');
    if (action === 'geo-dropoff') geolocate('dropoff');
    if (action === 'direct-accept') {
      await api(`/api/orders/${button.dataset.order}/offers`, { method: 'POST', body: { kind: 'accept', idempotencyKey: idempotencyKey() } });
      await refresh('تم إرسال قبولك للعميل دون استهلاك نقاط.');
    }
    if (action === 'accept-offer') {
      await api(`/api/orders/${button.dataset.order}/accept-offer`, { method: 'POST', body: { offerId: button.dataset.offer } });
      await refresh('تم اختيار الكابتن وتثبيت الأجرة.');
    }
    if (action === 'reject-offer') {
      await api(`/api/orders/${button.dataset.order}/reject-offer`, { method: 'POST', body: { offerId: button.dataset.offer } });
      await refresh('تم رفض العرض؛ يمكنك انتظار عروض أخرى.');
    }
    if (action === 'transition') {
      await api(`/api/orders/${button.dataset.order}/transition`, { method: 'POST', body: { status: button.dataset.status } });
      await refresh('تم تحديث مرحلة الطلب.');
    }
    if (action === 'price-approval') {
      await api(`/api/orders/${button.dataset.order}/price-approval`, { method: 'POST', body: { approved: button.dataset.approved === 'true' } });
      await refresh('تم تسجيل قرارك بشأن فرق السعر.');
    }
    if (action === 'confirm-receipt') {
      await api(`/api/orders/${button.dataset.order}/confirm-receipt`, { method: 'POST', body: {} });
      await refresh('اكتمل الطلب. يمكنك تقييم الكابتن الآن.');
    }
    if (action === 'cancel-order') {
      if (!confirm('هل تريد إلغاء الطلب؟')) return;
      await api(`/api/orders/${button.dataset.order}/cancel`, { method: 'POST', body: { reason: 'إلغاء من المستخدم' } });
      await refresh('تم إلغاء الطلب.');
    }
    if (action === 'dispute-order') {
      const reason = prompt('اكتب سبب النزاع باختصار');
      if (!reason) return;
      await api(`/api/orders/${button.dataset.order}/dispute`, { method: 'POST', body: { reason } });
      await refresh('تم فتح النزاع للإدارة.');
    }
    if (action === 'admin-verify') { await api(`/api/admin/users/${button.dataset.user}/verify`, { method: 'POST', body: {} }); await refresh('تم اعتماد الكابتن.'); }
    if (action === 'admin-suspend') { await api(`/api/admin/users/${button.dataset.user}/suspend`, { method: 'POST', body: {} }); await refresh('تم إيقاف الحساب.'); }
    if (action === 'admin-activate') { await api(`/api/admin/users/${button.dataset.user}/activate`, { method: 'POST', body: {} }); await refresh('تم تفعيل الحساب.'); }
    if (action === 'admin-confirm-purchase') { await api(`/api/admin/point-purchases/${button.dataset.id}/confirm`, { method: 'POST', body: {} }); await refresh('تم تأكيد الشراء وإضافة النقاط.'); }
    if (action === 'admin-reject-purchase') { await api(`/api/admin/point-purchases/${button.dataset.id}/reject`, { method: 'POST', body: {} }); await refresh('تم رفض طلب الشراء.'); }
  } catch (error) { toast(error.message); }
  finally { button.disabled = false; }
});

document.addEventListener('submit', async (event) => {
  const form = event.target;
  if (!form.id && !form.className) return;
  event.preventDefault();
  const data = formData(form);
  try {
    if (form.id === 'login-form' || form.id === 'register-form') {
      const result = await api(form.id === 'login-form' ? '/api/auth/login' : '/api/auth/register', { method: 'POST', body: data });
      state.token = result.token; state.user = result.user; state.points = result.points;
      localStorage.setItem('ingobia_token', state.token);
      await loadOrders(); state.view = result.user.role === 'admin' ? 'admin' : 'orders'; render();
      toast(`أهلًا بك في كابتن انجوبيا، ${result.user.name}`);
    }
    if (form.id === 'order-form') {
      await api('/api/orders', { method: 'POST', body: data });
      state.view = 'orders'; await refresh('تم نشر طلبك؛ عروض الكباتن ستظهر هنا.');
    }
    if (form.classList.contains('negotiate-form')) {
      const result = await api(`/api/orders/${form.dataset.order}/offers`, { method: 'POST', body: { kind: 'negotiate', fare: data.fare, idempotencyKey: idempotencyKey() } });
      state.points = result.points; await refresh('تم إرسال عرض التفاوض واستهلاك نقطة واحدة.');
    }
    if (form.classList.contains('purchase-form')) {
      const file = form.querySelector('[name="invoice"]').files[0];
      let invoiceData = '';
      if (file) invoiceData = await new Promise((resolve, reject) => {
        const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(file);
      });
      const result = await api(`/api/orders/${form.dataset.order}/purchase`, { method: 'POST', body: { actualPurchaseAmount: data.actualPurchaseAmount, substituteText: data.substituteText, invoiceData } });
      await refresh(result.needsApproval ? 'أُرسل فرق السعر لموافقة العميل.' : 'تم تسجيل الشراء أو الاستلام.');
    }
    if (form.classList.contains('rating-form')) {
      await api(`/api/orders/${form.dataset.order}/rating`, { method: 'POST', body: { stars: Number(data.stars), tags: [data.tag], comment: data.comment } });
      await refresh('تم إرسال التقييم.');
    }
    if (form.classList.contains('complaint-form')) {
      await api(`/api/orders/${form.dataset.order}/complaint`, { method: 'POST', body: data });
      await refresh('تم إرسال الشكوى للإدارة.');
    }
    if (form.id === 'buy-points-form') {
      const result = await api('/api/captain/points/purchase', { method: 'POST', body: { points: Number(data.points) } });
      toast(result.message); await refresh();
    }
    if (form.id === 'verification-form') {
      await api('/api/me/verification', { method: 'POST', body: data });
      await refresh('تم إرسال بيانات التحقق للإدارة.');
    }
    if (form.id === 'api-base-form') {
      state.apiBase = String(data.apiBase || '').replace(/\/$/, '');
      localStorage.setItem('ingobia_api_base', state.apiBase); toast('تم حفظ عنوان API.');
    }
    if (form.id === 'fee-tier-form') {
      await api('/api/admin/fee-tiers', { method: 'POST', body: { minFare: data.minFare, maxFare: data.maxFare || null, fee: data.fee } });
      state.config = await api('/api/config'); await refresh('تمت إضافة شريحة الرسوم.');
    }
    if (form.classList.contains('complaint-status-form')) {
      await api(`/api/admin/complaints/${form.dataset.id}/status`, { method: 'POST', body: { status: data.status } });
      await refresh('تم تحديث حالة الشكوى.');
    }
  } catch (error) { toast(error.message); }
});

boot();
