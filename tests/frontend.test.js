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
  assert.match(app, /kind: 'accept', idempotencyKey: idempotencyKey\(\)/);
  assert.match(app, /kind: 'negotiate', fare: data\.fare, idempotencyKey: idempotencyKey\(\)/);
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
  assert.match(app, /document\.documentElement\.style\.colorScheme = next/);
  assert.match(app, /meta\[name="theme-color"\]/);
  assert.match(css, /html\[data-theme="dark"\]/);
  assert.match(css, /color-scheme:dark/);
  assert.match(css, /color-scheme:light/);
});


test('mobile audit: clear hierarchy, custom fare, collapsed optional ride fields, accessible shell', () => {
  assert.match(index, /skip-link/);
  assert.doesNotMatch(index, /id="app" aria-live/);
  assert.match(app, /id="main-content" tabindex="-1"/);
  assert.match(app, /home-assurance/);
  assert.doesNotMatch(app, /trust-card/);
  assert.match(app, /أكتر من 105 ج/);
  assert.match(css, /\.fare-chips \.fare-other\{grid-column:span 2/);
  assert.match(app, /بيانات الراكب الاختيارية/);
  assert.match(app, /محطة أو ملحوظة اختيارية/);
  assert.match(app, /aria-current="step"/);
  assert.match(app, /aria-describedby="fare-hint"/);
  assert.match(app, /prefers-color-scheme: dark/);
  assert.match(app, /addEventListener\?\.\('change'/);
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
  assert.match(app, /state\.view === 'home' && state\.installPrompt/);
  assert.doesNotMatch(app, /startCreate\(\{ type: 'pickup_delivery', purchaseEstimate: '0' \}\)/);
  assert.match(app, /id="purchase-estimate"[^>]*placeholder="مثال: 200"/);
  assert.match(app, /اكتب قيمة المشتريات المتوقعة، أو 0 لو مفيش قيمة/);
  assert.match(app, /لسه ناقص قيمة الحاجة/);
  assert.match(app, /نوع الراكب[\s\S]*راكب راجل[\s\S]*راكبة ست/);
  assert.match(app, /نوع الكابتن المفضل[\s\S]*كابتن راجل[\s\S]*كابتن ست/);
  assert.match(app, /\['نوع المركبة'/);
  assert.match(app, /\['مستوى المركبة'/);
  assert.match(app, /passengerRelationship === 'other' \? 'open'/);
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
  assert.match(app, /googlePendingFromUrl/);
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

test('production API base always targets Worker and auth proxy routes are explicit', () => {
  const vm = require('node:vm');
  const apiConfig = fs.readFileSync(path.join(root, 'public/api-config.js'), 'utf8');
  const runConfig = (hostname, stored) => {
    const store = new Map(stored ? [['ingobia_api_base', stored]] : []);
    const window = { location: { hostname, protocol: 'https:' } };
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
  assert.equal(runConfig('ingobia.pages.dev', '').base, 'https://captain-ingobia-api.a7med3bker.workers.dev');
  const stale = runConfig('ingobia.pages.dev', 'https://ingobia.pages.dev');
  assert.equal(stale.base, 'https://captain-ingobia-api.a7med3bker.workers.dev');
  assert.equal(stale.stored, undefined, 'stale production override is cleared');
  assert.equal(runConfig('abc123.ingobia.pages.dev', '').base, 'https://captain-ingobia-api.a7med3bker.workers.dev');
  assert.equal(runConfig('localhost', 'http://localhost:8787').base, 'http://localhost:8787');
  assert.doesNotMatch(app, /apiBase: localStorage\.getItem\('ingobia_api_base'\)/);
  assert.match(app, /SPA fallback HTML from Pages/);
  assert.match(app, /google_backend_unavailable/);
  const routes = JSON.parse(fs.readFileSync(path.join(root, 'public/_routes.json'), 'utf8'));
  assert.deepEqual(routes.include, ['/__/auth/*']);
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
  for (const forbidden of ['login-form', 'register-form', 'type="password"', 'كلمة المرور', 'حساب جديد', 'genderChoice', 'google-referral', 'رقم الهاتف']) {
    assert.ok(!auth.includes(forbidden), `auth must not show ${forbidden}`);
  }
  assert.doesNotMatch(app, /\/api\/auth\/(?:login|register)/);
  const server = fs.readFileSync(path.join(root, 'src/server.js'), 'utf8');
  const worker = fs.readFileSync(path.join(root, 'worker/src/index.js'), 'utf8');
  for (const backend of [server, worker]) {
    assert.match(backend, /\/api\/auth\/login/);
    assert.match(backend, /\/api\/auth\/register/);
  }
  for (const copy of ['كمّل بياناتك', 'عنوانك الأساسي', 'كمّل بيانات الكابتن', 'وسيلة النقل', 'رقم اللوحة', 'مستندات التحقق', 'حفظ وكمّل طلبك', 'عندك حساب؟ اختر نفس نوع الحساب وكمل']) {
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


test('startup performance: lazy Firebase, consistent swap font, idle rankings/SW, parallel boot', () => {
  // Firebase must not be a static import graph ahead of app.js paint.
  assert.doesNotMatch(googleAuth, /^import .*firebase/m);
  assert.match(googleAuth, /import\(FIREBASE_APP_URL\)/);
  assert.match(googleAuth, /import\(FIREBASE_AUTH_URL\)/);
  // One family loaded the same way every visit; display=swap avoids invisible text.
  assert.match(index, /rel="preload" href="https:\/\/fonts\.googleapis\.com[^>]*as="style"/);
  assert.match(index, /id="font-css"[^>]*rel="stylesheet"/);
  assert.doesNotMatch(index, /id="font-css"[^>]*media="print"/);
  assert.match(index, /IBM\+Plex\+Sans\+Arabic:wght@400;700&display=swap/);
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
  assert.match(boot, /whenIdle\(\(\) => \{\s*navigator\.serviceWorker\.register/);
  // Signed-in data loads in parallel, not sequentially.
  const loadOrders = app.slice(app.indexOf('async function loadOrdersOnce()'), app.indexOf('async function loadRankings()'));
  assert.match(loadOrders, /Promise\.all\(\[\s*api\('\/api\/orders\/mine\?limit=30'\)/);
  // SW: stale-while-revalidate static, timed navigation fallback, no APK/API.
  const swText = fs.readFileSync(path.join(root, 'public/sw.js'), 'utf8');
  assert.match(swText, /Stale-while-revalidate/);
  assert.match(swText, /NAVIGATION_TIMEOUT_MS = 2500/);
  assert.match(swText, /startsWith\('\/download\/'\)/);
});
