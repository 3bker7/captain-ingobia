'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/styles.css'), 'utf8');
const sw = fs.readFileSync(path.join(root, 'public/sw.js'), 'utf8');
const googleAuth = fs.readFileSync(path.join(root, 'public/google-auth.js'), 'utf8');
const redirects = fs.readFileSync(path.join(root, 'public/_redirects'), 'utf8');
const index = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');

test('home is rich, task-first, and free of explanatory walls', () => {
  for (const copy of ['عايز إيه النهارده؟', 'اشتريلي', 'وصّل حاجة', 'صيدلية', 'سوبر ماركت', 'اطلب تاني', 'أماكن طلبت منها']) {
    assert.match(app, new RegExp(copy));
  }
  assert.doesNotMatch(app, /كيف تعمل انجوبيا|قواعد واضحة من البداية|وسيط مباشر بينك وبين الكابتن/);
});

test('bottom navigation matches customer and captain roles', () => {
  assert.match(app, /\['home', 'الرئيسية'.*\['orders', 'طلباتي'.*\['create', 'اطلب'.*\['profile', 'حسابي'/s);
  assert.match(app, /\['home', 'الرئيسية'.*\['orders', 'الطلبات'.*\['points', 'أرباحي'.*\['profile', 'حسابي'/s);
});

test('create order has exactly three named steps and separate money', () => {
  assert.match(app, /\['عايز إيه؟', 'منين وفين؟', 'راجع المبلغ'\]/);
  assert.match(app, /data-step="1"/);
  assert.match(app, /data-step="2"/);
  assert.match(app, /data-step="3"/);
  assert.doesNotMatch(app, /data-step="4"/);
  assert.match(app, /تمن الحاجة لوحده، وأجرة الكابتن لوحدها/);
  assert.match(app, /ابعت للكباتن/);
});

test('standalone legal pages have shareable routes and formal copy', () => {
  for (const fn of ['privacyView', 'customerTermsView', 'captainGuideView']) {
    assert.match(app, new RegExp(`function ${fn}\\(\\)`));
  }
  for (const copy of ['سياسة الخصوصية', 'بنود العملاء', 'دليل الكباتن', '3 محاولات تفاوض مجانية', 'النقطة الإضافية بسعر 5 جنيهات']) {
    assert.ok(app.includes(copy), `missing ${copy}`);
  }
  for (const route of ['/privacy', '/customer-terms', '/captain-guide']) {
    assert.ok(app.includes(route), `missing route ${route}`);
    assert.ok(redirects.includes(`${route} /index.html 200`), `missing redirect ${route}`);
    assert.ok(sw.includes(route), `missing SW route ${route}`);
  }
});

test('public copy contains no owner or internal notes', () => {
  assert.doesNotMatch(app, /احمد|أحمد|مزودي خدمة فعليين|دون مفاتيح|حسابك في انجوبيا|العميل ينشر ويختار|عنوان API|الدفع لسه مش مفعّل|الصافي يحتاج إعداد إدارة|تشغيلية أولية/);
  assert.match(app, /المتابعة باستخدام Google/);
});

test('Google sign-in uses Firebase popup with redirect fallback and backend exchange', () => {
  assert.match(googleAuth, /signInWithPopup/);
  assert.match(googleAuth, /signInWithRedirect/);
  assert.match(googleAuth, /window\.innerWidth <= 768/);
  assert.match(googleAuth, /max-width: 768px/);
  assert.match(googleAuth, /navigator\.maxTouchPoints/);
  assert.match(googleAuth, /getRedirectResult/);
  assert.match(googleAuth, /getIdToken\(false\)/);
  assert.match(app, /\/api\/auth\/google/);
  assert.match(app, /pendingCreate = false; state\.createStep = 3/);
  assert.match(index, /google-auth\.js/);
});

test('no fake trust, ETA, nearby-count, or featured-offer claims', () => {
  assert.doesNotMatch(app, /آمن 100%|ضمان الوصول|كباتن قريبين منك|الأفضل لك|عرض مميز|يصل خلال \d+ دقيقة/);
});

test('all existing API-backed actions remain wired', () => {
  const endpoints = [
    '/api/config', '/api/me', '/api/orders/mine', '/api/orders/open', '/api/rankings/captains',
    '/api/auth/google', '/api/auth/logout', '/api/me/profile', '/api/me/documents', '/api/orders',
    '/offers', '/accept-offer', '/reject-offer', '/transition', '/purchase',
    '/price-approval', '/confirm-receipt', '/cancel', '/dispute', '/rating', '/complaint',
    '/api/captain/points/purchase', '/api/me/verification', '/api/places/search',
    '/api/admin/users/', '/api/admin/point-purchases/', '/api/admin/fee-tiers',
    '/api/admin/complaints/', '/api/admin/dashboard',
  ];
  for (const endpoint of endpoints) assert.ok(app.includes(endpoint), `missing ${endpoint}`);
  assert.match(app, /kind: 'accept', idempotencyKey: state\.directAcceptAttempt\.idempotencyKey/);
  assert.match(app, /kind: 'negotiate', fare,\s+idempotencyKey: state\.negotiateOfferAttempt\.idempotencyKey/);
});

test('design tokens, touch targets, safe area, and cache version are present', () => {
  for (const token of ['#087f6f', '#f7f3ea', '#121a18', '#63d6be', '#ffc46b']) assert.ok(css.includes(token));
  assert.match(css, /min-height:44px/);
  assert.match(css, /env\(safe-area-inset-bottom\)/);
  assert.match(css, /prefers-reduced-motion:reduce/);
  assert.match(sw, /ingobia-v18-[a-f0-9]{8}/);
});

test('passenger ride is a primary service with 3-step creation and safety copy', () => {
  for (const copy of ['وصلني', 'تاكسي وعربية وميكروباص وموتسيكل', 'منين؟ لفين؟', 'أجرة وصلني اللي تقترحها', 'تأكيد وصلني', 'عربية ملاكي', 'ميكروباص', 'موتسيكل', 'الموتسيكل لنفس النوع فقط: الراكب مع كابتن راجل، والراكبة مع كابتن ست', 'مين اللي هيركب؟', 'ابني', 'بنتي', 'زوجي', 'زوجتي', 'قريب', 'شخص آخر', 'ركاب محفوظين', 'اسم المستلم', 'الراكب الفعلي',
    'عدد الركاب', 'راجع رقم لوحة السيارة', 'start-ride', "type: 'ride'"]) {
    assert.ok(app.includes(copy), `missing ride copy ${copy}`);
  }
  assert.match(app, /hero-actions three/);
  assert.match(app, /المشاوير والسلامة/);
  assert.match(app, /الترخيص والتأمين/);
  assert.doesNotMatch(app, /لا تقدم انجوبيا نقل أشخاص/);
});

test('theme toggle: system default, persistence, pre-paint, meta and color-scheme', () => {
  assert.match(index, /name="color-scheme" content="light dark"/);
  assert.match(index, /localStorage\.getItem\('ingobia_theme'\)/);
  assert.match(index, /prefers-color-scheme: dark/);
  assert.match(index, /document\.documentElement\.dataset\.theme/);
  assert.ok(index.indexOf('ingobia_theme') < index.indexOf('/assets/styles.'), 'pre-paint script must run before CSS');
  assert.match(app, /data-action="toggle-theme"/);
  assert.match(app, /تفعيل الوضع الليلي/);
  assert.match(app, /تفعيل الوضع النهاري/);
  assert.match(app, /safeStorageSet\('ingobia_theme', next\)/);
  assert.match(app, /document\.documentElement\.style\.colorScheme = resolved/);
  assert.match(app, /meta\[name="theme-color"\]/);
  assert.match(css, /html\[data-theme="dark"\]/);
  assert.match(css, /color-scheme:dark/);
  assert.match(css, /color-scheme:light/);
});


test('mobile audit: clear hierarchy, custom fare, collapsed optional ride fields, accessible shell', () => {
  assert.match(index, /skip-link/);
  assert.doesNotMatch(index, /id="app" aria-live/);
  assert.match(app, /id="main-content" tabindex="-1"/);
  assert.doesNotMatch(app, /home-assurance|home-search-hint/, 'owner copy audit: no repeated home explanation');
  assert.doesNotMatch(app, /trust-card/);
  assert.match(app, /أكتر من 105 ج/);
  assert.match(css, /\.fare-chips \.fare-other\{grid-column:span 2/);
  assert.match(app, /بيانات الراكب الاختيارية/);
  assert.match(app, /محطة أو ملحوظة اختيارية/);
  assert.match(app, /aria-current="step"/);
  assert.match(app, /aria-describedby="fare-hint"/);
  assert.match(app, /prefers-color-scheme: dark/);
  assert.match(app, /systemThemeQuery\?\.addEventListener\) systemThemeQuery\.addEventListener\('change', onSystemThemeChange\)/);
  assert.equal((app.match(/data-register-gender=/g) || []).length, 0, 'gender is completed inside, never on auth');
});

test('Google auth CSP, same-domain helper proxy, and Arabic-only errors', () => {
  const headers = fs.readFileSync(path.join(root, 'public/_headers'), 'utf8');
  const proxy = fs.readFileSync(path.join(root, 'functions/__/auth/[[path]].js'), 'utf8');
  assert.match(headers, /script-src[^;]*https:\/\/apis\.google\.com/);
  assert.match(headers, /connect-src[^;]*https:\/\/apis\.google\.com/);
  assert.match(headers, /connect-src[^;]*https:\/\/identitytoolkit\.googleapis\.com/);
  assert.match(headers, /frame-src 'self' https:\/\/accounts\.google\.com https:\/\/captain-ingobia\.firebaseapp\.com/);
  assert.match(googleAuth, /location\.hostname === 'ingobia\.pages\.dev'/);
  assert.doesNotMatch(googleAuth, /auth\/internal-error[\s\S]*signInWithRedirect/, 'internal-error must not auto-start a second attempt');
  assert.match(proxy, /captain-ingobia\.firebaseapp\.com/);
  assert.match(proxy, /redirect: 'manual'/);
  assert.match(sw, /__\/auth\//);
  for (const code of ['auth/internal-error','auth/popup-blocked','auth/too-many-requests','auth/web-storage-unsupported','auth/missing-initial-state']) {
    assert.ok(app.includes(code), `missing Arabic mapping ${code}`);
  }
  assert.doesNotMatch(app, /return messages\[error\?\.code\] \|\| error\?\.message/);
  assert.match(app, /Never expose Firebase\/Google technical text/);
});

test('PWA install genuine, manifest/icons/SW, no raw errors, design system', () => {
  const fs = require('node:fs'); const path = require('node:path');
  const root = path.join(__dirname, '..', 'public');
  const manifest = JSON.parse(fs.readFileSync(path.join(root,'manifest.webmanifest'),'utf8'));
  assert.equal(manifest.start_url,'/'); assert.equal(manifest.scope,'/'); assert.equal(manifest.display,'standalone');
  assert.ok(manifest.icons.some(i=>i.sizes==='192x192'&&i.type==='image/png'));
  assert.ok(manifest.icons.some(i=>i.purpose==='maskable'));
  for (const [f,dim] of [['icon-192.png',192],['icon-512.png',512],['icon-maskable-512.png',512],['apple-touch-icon.png',180]]) {
    const b=fs.readFileSync(path.join(root,f)); assert.equal(b.subarray(1,4).toString(),'PNG');
    assert.equal(b.readUInt32BE(16),dim); assert.equal(b.readUInt32BE(20),dim);
  }
  const sw=fs.readFileSync(path.join(root,'sw.js'),'utf8');
  assert.match(sw,/ingobia-v1[0-9]/); assert.match(sw,/icon-maskable-512/); assert.match(sw,/manifest\.webmanifest/);
  const app=fs.readFileSync(path.join(root,'app.js'),'utf8');
  assert.match(app,/state\.installPrompt \? '<button[^>]*install-app/);
  assert.match(app,/طريقة التثبيت على جهازي/); assert.match(app,/isStandaloneApp/);
  assert.match(app,/auth\/internal-error/); assert.doesNotMatch(app,/toast\(error\.message\)/);
  assert.match(app,/data-saved-address-prefix/); assert.match(app,/recent-places/); assert.match(app,/pin-confirm|PinConfirmed/);
  const css=fs.readFileSync(path.join(root,'styles.css'),'utf8');
  assert.match(css,/color-scheme:only light/); assert.match(css,/--toast-bg/);
  assert.match(css,/prefers-reduced-motion:reduce/); assert.match(css,/hero-ride/);
});

test('Instinct live review: install strip, estimate, gender labels, confirmation, other passenger, service order', () => {
  assert.match(app, /state\.view === 'home' && installPromptEligible\(\)/);
  assert.match(app, /startCreate\(\{ type: 'pickup_delivery', purchaseEstimate: '0' \}\)/); // delivery is fare-only, no shipment value
  assert.match(app, /id="purchase-estimate"[^>]*placeholder="مثال: 200"/);
  assert.match(app, /اكتب حد مبلغ المشتريات، أو 0 بنفسك لو مفيش مبلغ شراء/);
  assert.match(app, /لسه ناقص حد المشتريات/);
  assert.match(app, /نوع الراكب[\s\S]*راكب راجل[\s\S]*راكبة ست/);
  assert.match(app, /نوع الكابتن المفضل[\s\S]*كابتن راجل[\s\S]*كابتن ست/);
  assert.match(app, /\['نوع المركبة'/);
  assert.match(app, /\['مستوى المركبة'/);
  assert.match(app, /const rideAdvancedOpen = isMotorcycle \|\| state\.rideAdvancedOpen \|\| d\.passengerRelationship === 'other'/);
  assert.match(app, /اسم الشخص اللي هيركب/);
  assert.match(app, /if \(rel === 'other'\) document\.getElementById\('passenger-name'\)\?\.focus\(\)/);
  const homeOrder = [...app.matchAll(/data-action="start-(ride|purchase|delivery)"/g)].map((m) => m[1]);
  assert.deepEqual(homeOrder.slice(0, 3), ['ride', 'purchase', 'delivery']);
  const createOrder = [...app.matchAll(/data-order-type="(ride|purchase|pickup_delivery)"/g)].map((m) => m[1]);
  assert.deepEqual(createOrder.slice(0, 3), ['ride', 'purchase', 'pickup_delivery']);
  assert.match(app, /ride: 'وصلني', purchase: 'اشتريلي', pickup_delivery: 'وصّل حاجة'/);
  assert.match(app, /أكتر من 105 ج/);
  assert.doesNotMatch(app, /مبلغ تاني/);
  assert.doesNotMatch(app, /toast\(error\.message\)/);
});


test('Google auth is a single-attempt state machine with no automatic loop', () => {
  assert.match(app, /googleAuthState: 'idle'/);
  assert.match(app, /GOOGLE_PENDING_TTL_MS/);
  assert.match(app, /attemptId:/);
  assert.match(app, /if \(\['starting', 'redirecting', 'returning', 'exchanging', 'done'\]\.includes\(state\.googleAuthState\)\) return;/);
  assert.match(app, /Do not clear the pending attempt before token exchange succeeds/);
  assert.match(app, /googlePendingCreate/);
  assert.match(app, /localStorage, sessionStorage/);
  assert.match(app, /failGoogleReturn/);
  assert.match(app, /Backend success is the commit point/);
  assert.match(app, /loadOrders\(\)\.then\(\(\) => render\(false\)\)\.catch/);
  assert.match(googleAuth, /preferRedirect/);
  assert.match(googleAuth, /pointer: coarse/);
  assert.match(googleAuth, /authStateReady/);
  assert.match(googleAuth, /currentUser/);
  assert.match(googleAuth, /signInInFlight/);
  assert.match(googleAuth, /redirectResultInFlight/);
  assert.doesNotMatch(googleAuth, /auth\/internal-error/);
  for (const code of ['google_account_exists','google_identity_conflict','google_email_mismatch','google_account_suspended','invalid_google_token','google_backend_unavailable']) {
    assert.ok(app.includes(code), `missing human mapping ${code}`);
  }
});

test('production web API is same-origin via Pages proxy; native targets Worker directly', () => {
  const vm = require('node:vm');
  const apiConfig = fs.readFileSync(path.join(root, 'public/api-config.js'), 'utf8');
  const runConfig = (hostname, stored, native = false) => {
    const store = new Map(stored ? [['ingobia_api_base', stored]] : []);
    const window = { location: { hostname, protocol: 'https:' }, ...(native ? { Capacitor: {} } : {}) };
    const context = {
      window,
      localStorage: {
        getItem: (k) => store.get(k) || null,
        removeItem: (k) => store.delete(k),
      },
    };
    vm.runInNewContext(apiConfig, context);
    return { base: window.CAPTAIN_INGOBIA_API_BASE, stored: store.get('ingobia_api_base') };
  };
  // P0 A1: direct workers.dev from the browser is cross-site and the Lax
  // refresh cookie never arrives; web must stay same-origin ('' base) so
  // functions/api/[[path]].js proxies /api/* and the cookie round-trips.
  assert.equal(runConfig('ingobia.pages.dev', '').base, '');
  const stale = runConfig('ingobia.pages.dev', 'https://captain-ingobia-api.a7med3bker.workers.dev');
  assert.equal(stale.base, '');
  assert.equal(stale.stored, undefined, 'stale production override is cleared');
  assert.equal(runConfig('abc123.ingobia.pages.dev', '').base, '', 'preview deployments proxy same-origin too');
  assert.equal(runConfig('localhost', 'http://localhost:8787').base, 'http://localhost:8787');
  assert.equal(runConfig('localhost', '', true).base, 'https://captain-ingobia-api.a7med3bker.workers.dev', 'Android shell keeps direct Worker API');
  assert.doesNotMatch(app, /apiBase: localStorage\.getItem\('ingobia_api_base'\)/);
  assert.match(app, /SPA fallback HTML from Pages/);
  assert.match(app, /google_backend_unavailable/);
  const routes = JSON.parse(fs.readFileSync(path.join(root, 'public/_routes.json'), 'utf8'));
  assert.deepEqual(routes.include, ['/__/auth/*', '/api', '/api/*']);
  assert.doesNotMatch(redirects, /^\/\* /m, 'catch-all must not swallow /__/auth proxy');
  const workflow = fs.readFileSync(path.join(root, '.github/workflows/deploy-cloudflare-pages.yml'), 'utf8');
  assert.match(workflow, /'functions\/\*\*'/);
  assert.match(googleAuth, /POPUP_TIMEOUT_MS = 120000/);
  assert.match(googleAuth, /google_timeout/);
  assert.match(googleAuth, /Read config lazily/);
  assert.match(app, /data-action="google-cancel"/);
  assert.match(app, /إلغاء المحاولة/);
  assert.match(app, /googleAttemptId !== pending\.attemptId/);
});


test('auth is Google-only: role choice then Google, completion inside by role', () => {
  const authStart = app.indexOf('function roleChoice()');
  const authEnd = app.indexOf('const passengerPresets =', authStart);
  const auth = app.slice(authStart, authEnd);
  assert.match(auth, /عميل \/ راكب/);
  assert.match(auth, /data-register-role="captain"/);
  assert.match(auth, /googleButton\(\)/);
  assert.ok(auth.indexOf('roleChoice()') < auth.indexOf('googleButton()'), 'role choice must come before Google');
  const signIn = auth.slice(0, auth.indexOf('appeal'));
  for (const forbidden of ['login-form', 'register-form', 'type="password"', 'كلمة المرور', 'حساب جديد', 'genderChoice', 'google-referral', 'رقم الهاتف']) {
    assert.ok(!signIn.includes(forbidden), `sign-in must not show ${forbidden}`);
  }
  // The only password field is inside the folded ban-appeal proof-of-
  // ownership form, never a sign-in path.
  assert.equal((auth.match(/type="password"/g) || []).length, 1);
  assert.match(auth, /appeal-password/);
  assert.doesNotMatch(app, /\/api\/auth\/(?:login|register)/);
  const server = fs.readFileSync(path.join(root, 'src/server.js'), 'utf8');
  const worker = fs.readFileSync(path.join(root, 'worker/src/index.js'), 'utf8');
  for (const backend of [server, worker]) {
    assert.match(backend, /\/api\/auth\/login/);
    assert.match(backend, /\/api\/auth\/register/);
  }
  for (const copy of ['كمّل بياناتك', 'عنوانك الأساسي', 'كمّل بيانات الكابتن', 'وسيلة النقل', 'رقم اللوحة', 'مستندات التحقق', 'حفظ وكمّل طلبك', 'الدخول بـGoogle بس، ومش هنشوف كلمة مرورك']) {
    assert.ok(app.includes(copy), `missing completion copy ${copy}`);
  }
  assert.match(app, /profileIncomplete\(result\.user\)/);
  assert.match(app, /state\.pendingCreate = false; state\.createStep = 3/);
  assert.match(css, /\.auth-main\{[^}]*100dvh/);
  assert.match(css, /\.auth-role-choice\{[^}]*grid-template-columns:1fr 1fr/);
  assert.match(css, /@media\(max-width:340px\)/);
});

test('blank-page regression: shell renders even if API hangs, Google module is absent, or storage is blocked', async () => {
  const vm = require('node:vm');
  const runApp = ({ fetchImpl, storageThrows = false }) => {
    const appEl = { innerHTML: '', classList: { add() {}, remove() {} }, style: {}, dataset: {}, focus() {} };
    const toastEl = { textContent: '', classList: { add() {}, remove() {} } };
    const storage = {
      getItem() { if (storageThrows) throw new Error('storage blocked'); return null; },
      setItem() { if (storageThrows) throw new Error('storage blocked'); },
      removeItem() { if (storageThrows) throw new Error('storage blocked'); },
    };
    const document = {
      getElementById: (id) => (id === 'app' ? appEl : id === 'toast' ? toastEl : null),
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener() {},
      documentElement: { dataset: { theme: 'light' }, style: {} },
      activeElement: null,
      body: {},
      hidden: false,
    };
    const window = {
      location: { pathname: '/', search: '?v=blank-regression', hostname: 'ingobia.pages.dev', protocol: 'https:', reload() {} },
      matchMedia: () => ({ matches: false, addEventListener() {} }),
      addEventListener() {},
      scrollTo() {},
      CAPTAIN_INGOBIA_API_BASE: 'https://api.example',
      // Deliberately no ingobiaGoogleSignIn/RedirectToken: Google module failed or CSP blocked it.
    };
    const context = {
      console, document, window, location: window.location,
      navigator: { onLine: true, userAgent: 'Android Mobile', maxTouchPoints: 5 },
      localStorage: storage, sessionStorage: storage,
      history: { pushState() {} }, fetch: fetchImpl,
      URLSearchParams, FormData: class {}, CSS: { escape: (s) => String(s) },
      crypto: require('node:crypto').webcrypto, AbortController,
      setTimeout, clearTimeout, setInterval: () => 1, clearInterval() {}, confirm: () => false,
    };
    context.globalThis = context;
    vm.runInNewContext(app, context, { filename: 'app.js' });
    return appEl;
  };

  // API never answers: first paint must already have happened synchronously in boot().
  const hanging = runApp({ fetchImpl: () => new Promise(() => {}) });
  assert.match(hanging.innerHTML, /app-shell/);
  assert.match(hanging.innerHTML, /وصلني|اشتريلي/);
  assert.match(app, /download\/captain-ingobia\.apk/, 'Android APK download remains wired');

  const failed = runApp({ fetchImpl: async () => { throw new TypeError('Failed to fetch'); } });
  assert.match(failed.innerHTML, /app-shell/);

  const blockedStorage = runApp({ fetchImpl: () => new Promise(() => {}), storageThrows: true });
  assert.match(blockedStorage.innerHTML, /app-shell/);

  // Static fallback is visible before/without app.js, with a real retry link.
  assert.match(index, /جاري فتح انجوبيا/);
  assert.match(index, /href="\/"[^>]*>إعادة المحاولة/);
  // Boot paints before any API await; render failures show retry, never blank.
  const boot = app.slice(app.indexOf('async function boot()'), app.indexOf('async function loadMe()'));
  assert.ok(boot.indexOf('render(false);') < boot.indexOf("api('/api/config')"), 'shell must render before API load');
  assert.match(app, /function bootFallback\(\)/);
  assert.match(app, /data-action="reload-app"/);
  assert.match(app, /AbortController/);
  const headers = fs.readFileSync(path.join(root, 'public/_headers'), 'utf8');
  assert.match(headers, /\/\*\.js\n  Cache-Control: public, max-age=0, stale-while-revalidate=86400/);
  assert.match(headers, /\/\*\.css\n  Cache-Control: public, max-age=0, stale-while-revalidate=86400/);
  await new Promise((resolve) => setTimeout(resolve, 10));
});


test('startup performance: lazy Firebase, system font, idle rankings/SW, parallel boot', () => {
  // Firebase must not be a static import graph ahead of app.js paint.
  assert.doesNotMatch(googleAuth, /^import .*firebase/m);
  assert.match(googleAuth, /import\(FIREBASE_APP_URL\)/);
  assert.match(googleAuth, /import\(FIREBASE_AUTH_URL\)/);
  // System Arabic font stack: no Google Fonts request can block paint.
  assert.doesNotMatch(index, /fonts\.googleapis\.com|fonts\.gstatic\.com|id="font-css"/);
  assert.doesNotMatch(index, /Almarai/);
  assert.match(index, /rel="preload" href="\/assets\/app\.[a-f0-9]{12}\.min\.js" as="script"/);
  assert.match(index, /rel="preconnect" href="https:\/\/captain-ingobia-api\.a7med3bker\.workers\.dev"/);
  // Native bridge is not downloaded on web.
  assert.doesNotMatch(index, /<script src="\/native-notifications\.js"/);
  assert.match(app, /isNative.*native-notifications\.js/s);
  // Boot: paint first, config+session parallel, rankings/SW idle-deferred,
  // Google redirect return prioritized over other boot requests.
  const boot = app.slice(app.indexOf('async function boot()'), app.indexOf('async function loadMe()'));
  assert.ok(boot.indexOf('readGooglePending()') < boot.indexOf('render(false);'), 'pending Google return must paint auth, not guest home');
  assert.ok(boot.indexOf('consumeGoogleRedirect()') < boot.indexOf("api('/api/config')"));
  assert.match(boot, /Promise\.allSettled/);
  assert.doesNotMatch(boot, /await loadRankings\(\)/);
  assert.match(boot, /whenIdle\(registerServiceWorker, 3000\)/);
  // Signed-in data loads in parallel, not sequentially.
  const loadOrders = app.slice(app.indexOf('async function loadOrdersOnce('), app.indexOf('async function loadRankings()'));
  assert.match(loadOrders, /Promise\.all\(\[\s*wantMine \? api\('\/api\/orders\/mine\?limit=30'\)/);
  // SW: stale-while-revalidate static, timed navigation fallback, no APK/API.
  const swText = fs.readFileSync(path.join(root, 'public/sw.js'), 'utf8');
  assert.match(swText, /Stale-while-revalidate/);
  assert.match(swText, /NAVIGATION_TIMEOUT_MS = 2500/);
  assert.match(swText, /startsWith\('\/download\/'\)/);
});

test('support for customer/captain is one message box first, details folded, no search or status filter', () => {
  const view = app.slice(app.indexOf('function supportView()'), app.indexOf('/* ----- Privileged power area ----- */'));
  // Composer before previous conversations for non-staff.
  assert.ok(view.indexOf('supportNewThreadHtml()') < view.indexOf('supportInboxHtml()', view.indexOf('Customer/captain')),
    'message box must come before previous conversations');
  const composer = app.slice(app.indexOf('function supportNewThreadHtml()'), app.indexOf('function supportMessageHtml'));
  assert.match(composer, /اكتب مشكلتك/);
  assert.match(composer, /ابعت لخدمة العملاء/);
  assert.match(composer, /<details class="more-details support-more"/);
  assert.match(composer, /تفاصيل اختيارية/);
  // Only the message is required; subject/category/order are optional.
  assert.match(composer, /id="support-new-body"[^>]*required[^>]*maxlength="4000"/);
  assert.doesNotMatch(composer, /id="support-new-subject"[^>]*required/);
  assert.match(composer, /id="support-new-subject"[^>]*maxlength="140"/);
  assert.ok(composer.indexOf('support-new-body') < composer.indexOf('support-new-subject'),
    'message box before optional subject');
  // Common-problem chips fill only, never auto-send.
  assert.match(composer, /data-action="support-quick"/);
  const quick = app.slice(app.indexOf("action === 'support-quick'"), app.indexOf("action === 'open-support-thread'"));
  assert.doesNotMatch(quick, /api\(|requestSubmit|\.submit\(/);
  assert.match(quick, /!body\.value\.trim\(\)/, 'typed text is never overwritten');
  // No search/status filter for non-staff; staff keep both as chips.
  const inbox = app.slice(app.indexOf('function supportInboxHtml'), app.indexOf('function supportNewThreadHtml'));
  assert.match(inbox, /const filters = staff \?/);
  assert.match(inbox, /محادثاتك السابقة/);
  assert.doesNotMatch(app, /support-status-filter/);
  assert.match(inbox, /data-action="support-status-chip" data-status="all"[^>]*>الكل <span>/);
  for (const label of ['مفتوحة', 'بانتظار الرد', 'مع موظف', 'بانتظار العميل', 'بانتظار الفريق', 'اتحلت', 'مقفولة']) {
    assert.ok(app.includes(label), `missing staff status chip label ${label}`);
  }
  assert.match(css, /\.support-status-chips,\.support-quick-chips\{[^}]*overflow-x:auto/);
  assert.match(css, /\.support-chip\.active\{/);
  // Filtering itself is staff-only even if state survives a role switch.
  const filtered = app.slice(app.indexOf('function filteredSupportThreads()'), app.indexOf('function supportThreadListHtml'));
  assert.match(filtered, /const staff = isSupportStaff\(\)/);
  assert.match(filtered, /if \(staff && state\.supportStatusFilter/);
});

test('support composer derives subject, saves draft per account, and cannot double-send', () => {
  assert.match(app, /function supportSubjectFromBody\(body\)/);
  assert.match(app, /subject: state\.supportNewDraft\.subject \|\| supportSubjectFromBody\(bodyText\)/);
  assert.match(app, /رسالة لخدمة العملاء/);
  assert.match(app, /ingobia_support_new_draft/);
  assert.match(app, /function saveSupportNewDraft\(\)/);
  assert.match(app, /function clearSupportNewDraft\(\)/);
  // Draft cleared on send success and on every session end.
  assert.match(app, /clearSupportNewDraft\(\);\s*\n\s*await loadSupportThreads/);
  const clear = app.slice(app.indexOf('async function clearSessionLocal()'), app.indexOf('const AUTH_RESPONSE_PATH'));
  assert.match(clear, /purgeLocalDrafts\(\)/);
  const purge = app.slice(app.indexOf('function purgeLocalDrafts()'), app.indexOf('async function adoptAuthResult'));
  assert.match(purge, /safeStorageRemove\(SUPPORT_NEW_DRAFT_KEY\)/);
  assert.match(purge, /state\.supportNewDraft = emptySupportNewDraft\(\)/);
  // Double-send guard + sending label, draft kept on failure.
  assert.match(app, /if \(state\.supportNewSending\) return;/);
  assert.match(app, /بنبعت…/);
  assert.match(app, /مسودتك بتتحفظ على جهازك لحد ما تبعت/);
});

test('permissions are a plain three-step mobile flow with pending save and rollback', () => {
  const flow = app.slice(app.indexOf('function powerCapabilitiesHtml()'), app.indexOf('async function saveCapabilityPending()'));
  for (const copy of ['الصلاحيات لمين؟', 'المدة والسبب', 'شغّل أو اقفل', 'دور كامل', 'حساب واحد',
    'يوم', 'أسبوع', 'شهر', '90 يوم']) {
    assert.ok(flow.includes(copy), `missing capability flow copy ${copy}`);
  }
  assert.doesNotMatch(flow, /<select id="power-subject/);
  assert.match(flow, /capabilitySubjectResultsHtml\(model\)/);
  const subjectResults = app.slice(app.indexOf('function capabilitySubjectResultsHtml('),
    app.indexOf('function powerCapabilitiesHtml()'));
  assert.match(subjectResults, /admin-account-card/);
  assert.match(flow, /data-action="capability-duration"/);
  const matrix = app.slice(app.indexOf('function capabilityMatrixHtml()'), app.indexOf('function capabilitySaveBarHtml()'));
  assert.match(matrix, /صلاحية شغالة/);
  assert.match(matrix, /data-action="capability-filter"/);
  assert.match(matrix, /<details class="capability-group"/);
  assert.match(matrix, /capability-tech/);
  assert.match(matrix, /item\.effect/);
  assert.match(matrix, /أساسية للدور|item\.source/);
  assert.match(app, /CAPABILITY_EFFECTS/);
  assert.match(app, /ممنوعة عن خدمة العملاء/);
  assert.match(app, /capability-save-bar/);
  assert.match(app, /تغيير لسه ما اتحفظش/);
  const save = app.slice(app.indexOf('async function saveCapabilityPending()'), app.indexOf('function accountingData()'));
  assert.match(save, /for \(const change of changes\)/);
  assert.match(save, /rollbackFailed/);
  assert.match(save, /تراجع تلقائي بعد فشل حفظ الصلاحيات/);
  assert.match(save, /ما اتحفظش الكل/);
  assert.ok(save.indexOf("toast('اتحفظت الصلاحيات')") < save.indexOf('rollbackFailed'), 'success toast only on full success path');
  // Toggle only stages a change; it never calls the API directly.
  const toggle = app.slice(app.indexOf("classList?.contains('capability-toggle')"), app.indexOf("const savedSel"));
  assert.match(toggle, /powerCapabilityPending/);
  assert.doesNotMatch(toggle, /api\(/);
});

test('admin action search and captain fees are findable in plain Arabic', () => {
  for (const copy of ['عايز تعمل إيه؟', 'رسوم الكابتن', 'إعفاء أو خصم لكابتن',
    'إلغاء أو تعديل إعفاء', 'تعديل رسوم طلب', 'كشف حساب كابتن', 'حظر أو إغلاق حساب',
    'صلاحيات الفريق', 'الكوبونات']) assert.ok(app.includes(copy), `missing action ${copy}`);
  assert.match(app, /function normalizeAdminSearch/);
  assert.match(app, /keywords:'رسوم كابتن/);
  assert.match(app, /data-action="admin-action-open"/);
  assert.match(app, /captainFeeButtonsHtml/);
  for (const label of ['رسوم الكابتن', 'إعفاء / خصم', 'إلغاء إعفاء', 'كشف الحساب']) {
    assert.ok(app.includes(label), `missing captain button ${label}`);
  }
  const fees = app.slice(app.indexOf('function powerExemptionsHtml()'), app.indexOf('async function refreshCaptainFeeData()'));
  for (const copy of ['اختر الكابتن', 'إعفاءات', 'الحالية', 'تعديل', 'إلغاء الإعفاء',
    'إعفاء أو خصم جديد', 'عدد طلبات', 'مدة كاملة', 'نسبة خصم', 'مبلغ خصم',
    'النتيجة قبل التنفيذ', 'تعديل رسوم طلب معين', 'السجل المالي القديم ما بيتمسحش']) {
    assert.ok(fees.includes(copy), `missing captain fee copy ${copy}`);
  }
  assert.doesNotMatch(fees, /id="fee-adjustment-order"|رقم الطلب/);
  assert.match(fees, /captain-order-list/);
  assert.match(fees, /data-action="captain-order-fee-select"/);
  assert.match(fees, /خدمة العملاء ما تديش إعفاء عام/);
  assert.match(fees, /لحد 50٪ بملاحظة للمدير/);
  assert.match(app, /executeCaptainFeeGrant/);
  assert.match(app, /استبدال بإعفاء جديد/);
  assert.match(app, /الجديد والقديم ممكن يكونوا شغالين معًا/);
  assert.match(app, /power\/accounting\$\{state\.accountingUserId \? `\?userId=/);
});

test('admin/support/accounting/account layouts are dynamic on small phones', () => {
  assert.match(css, /overflow-x:clip/);
  assert.match(css, /min-height:100dvh/);
  assert.match(css, /clamp\(10px,4vw,16px\)/);
  assert.match(css, /env\(safe-area-inset-bottom,0px\)/);
  assert.match(css, /\.capability-save-bar\{[^}]*bottom:calc\(76px \+ env\(safe-area-inset-bottom,0px\)\)/);
  assert.match(css, /@media\(max-width:640px\)\{[\s\S]*\.two-cols,\.admin-form\{grid-template-columns:minmax\(0,1fr\)\}/);
  assert.match(css, /@media\(max-width:640px\)\{[\s\S]*\.table-scroll td:before\{content:attr\(data-label\)/);
  assert.match(css, /@media\(max-width:430px\)\{[\s\S]*\.admin-choice-grid\{grid-template-columns:minmax\(0,1fr\)\}/);
  assert.match(css, /@media\(max-width:360px\)/);
  assert.match(css, /\.admin-chip\{[^}]*min-height:48px|\.btn,\.ghost,\.admin-chip,\.support-chip\{min-height:48px\}/);
  for (const label of ['الوقت', 'النوع', 'المبلغ', 'الاسم', 'الدور', 'الهاتف', 'الحالة', 'الإجراء']) {
    assert.ok(app.includes(`data-label="${label}"`), `missing table card label ${label}`);
  }
});
