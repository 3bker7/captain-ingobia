'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const app = read('public/app.js');
const css = read('public/styles.css');
const index = read('public/index.html');
const redirects = read('public/_redirects');
const sw = read('public/sw.js');
const gradle = read('android/app/build.gradle');

test('review3 font is the device system Arabic stack with no webfont', () => {
  assert.doesNotMatch(index, /fonts\.googleapis\.com|fonts\.gstatic\.com|media="print"/);
  assert.doesNotMatch(`${index}\n${css}\n${app}`, /Readex Pro|Almarai|IBM Plex/);
  assert.match(css, /body\{[^}]*font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI","Noto Sans Arabic",Tahoma,Arial,sans-serif/);
  assert.match(css, /body\{background:radial-gradient[^}]*font-family:system-ui/);
});

test('review3 trust and account deletion are public shareable routes', () => {
  for (const [route, view, fn] of [
    ['/trust', 'trust', 'trustView'],
    ['/account-deletion', 'accountDeletion', 'accountDeletionView'],
  ]) {
    assert.ok(app.includes(`'${route}': '${view}'`), `missing initial route ${route}`);
    assert.ok(app.includes(`${view}: '${route}'`), `missing view route ${route}`);
    assert.ok(app.includes(`function ${fn}()`));
    assert.ok(redirects.includes(`${route} ${route}/index.html 200`), `missing direct shell rewrite ${route}`);
    assert.ok(redirects.includes(`${route}/ ${route}/index.html 200`), `missing trailing-slash shell rewrite ${route}`);
    assert.equal(read(`public${route}/index.html`), index, `${route} shell must match generated root shell`);
    assert.ok(sw.includes(`'${route}'`));
  }
  for (const copy of ['الثقة والأمان — إزاي بنحميك', '3 طلبات حقيقية', '50 طلبًا فعّالًا موثقًا', 'شراء نقاط التفاوض لا يرفع', 'فتح شكوى وحده لا يخفض الثقة', 'حذف حساب انجوبيا', 'تنفيذ الحذف نفسه يتم من داخل حسابك', 'طلب نشط أو نزاع مفتوح']) {
    assert.ok(app.includes(copy), `missing ${copy}`);
  }
  assert.match(app, /data-view="trust"/);
  assert.match(app, /data-view="accountDeletion"/);
  assert.match(app, /href="\/privacy"[^>]*>سياسة الخصوصية/);
  assert.match(app, /href="\/customer-terms"[^>]*>بنود العملاء/);
  assert.match(app, /href="\/captain-guide"[^>]*>دليل الكباتن/);
});

test('review3 home search prefills اشتريلي and can be cleared', () => {
  assert.match(app, /id="home-query"[^>]*value="\$\{esc\(state\.homeQuery\)\}"/);
  assert.match(app, /data-action="clear-home-search"[^>]*aria-label="مسح البحث"/);
  assert.match(app, /event\.target\.id === 'home-query'/);
  assert.match(app, /clear\.hidden = !event\.target\.value/);
  assert.match(app, /startCreate\(\{ type: 'purchase', details: query \}\)/);
  assert.match(app, /enterkeyhint="go"/);
});

test('review3 APK install card and native update check are distinct and versioned', () => {
  assert.match(app, /function installCard\(\)/);
  assert.match(app, /href="\/download\/captain-ingobia\.apk" download>تنزيل تطبيق أندرويد/);
  assert.match(app, /if \(isStandaloneApp\(\) \|\| isNativeApp\(\)\) return '';/);
  assert.match(app, /const BUNDLED_ANDROID_VERSION_CODE = 4;/);
  assert.match(app, /const BUNDLED_ANDROID_VERSION_NAME = '1\.3';/);
  assert.match(gradle, /versionCode 4/);
  assert.match(gradle, /versionName "1\.3"/);
  assert.match(app, /state\.config\?\.androidApp/);
  assert.match(app, /latestCode <= BUNDLED_ANDROID_VERSION_CODE/);
  assert.match(app, /data-action="dismiss-update"/);
  for (const file of ['src/server.js', 'worker/src/index.js']) {
    const source = read(file);
    assert.match(source, /androidApp/);
    assert.match(source, /ANDROID_LATEST_VERSION_CODE/);
    assert.match(source, /captain-ingobia\.apk/);
  }
});

test('review3 in-app browsers warn before Google without adding OTP', () => {
  for (const marker of ['WhatsApp', 'Instagram', 'FBAN|FBAV|FB_IAB', 'Messenger']) {
    assert.ok(app.includes(marker), `missing webview marker ${marker}`);
  }
  assert.match(app, /افتح انجوبيا في \$\{browser\} قبل تسجيل Google/);
  assert.match(app, /data-action="copy-site-link"/);
  assert.match(app, /navigator\.clipboard\.writeText\(url\)/);
  assert.match(app, /\$\{webviewWarning\(\)\}[\s\S]*\$\{roleChoice\(\)\}[\s\S]*\$\{googleButton\(\)\}/);
  assert.doesNotMatch(app, /رمز التحقق|one-time|OTP|phone-otp/i);
});


test('direct load, refresh, and shared trailing-slash public routes render their page, not home', async () => {
  const vm = require('node:vm');
  const runAt = async (pathname) => {
    const appEl = { innerHTML: '', classList: { add() {}, remove() {} }, style: {}, dataset: {}, focus() {} };
    const toastEl = { textContent: '', classList: { add() {}, remove() {} } };
    const storage = { getItem: () => null, setItem() {}, removeItem() {} };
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
    const location = { pathname, search: '', hostname: 'ingobia.pages.dev', protocol: 'https:', href: `https://ingobia.pages.dev${pathname}`, reload() {} };
    const window = {
      location,
      matchMedia: () => ({ matches: false, addEventListener() {} }),
      addEventListener() {},
      scrollTo() {},
      CAPTAIN_INGOBIA_API_BASE: 'https://api.example',
    };
    const fetch = async (url) => ({
      ok: true,
      status: 200,
      headers: { get: (name) => name.toLowerCase() === 'content-type' ? 'application/json' : null },
      json: async () => url.endsWith('/api/config') ? { feeTiers: [] } : { captains: [] },
    });
    const context = {
      console, document, window, location,
      navigator: { onLine: true, userAgent: 'Android Mobile', maxTouchPoints: 5 },
      localStorage: storage, sessionStorage: storage,
      history: { pushState() {}, replaceState() {} }, fetch,
      URL, URLSearchParams, FormData: class {}, CSS: { escape: (value) => String(value) },
      crypto: require('node:crypto').webcrypto, AbortController,
      setTimeout, clearTimeout, setInterval: () => 1, clearInterval() {}, confirm: () => false,
    };
    context.globalThis = context;
    vm.runInNewContext(app, context, { filename: 'app.js' });
    await new Promise((resolve) => setTimeout(resolve, 30));
    return appEl.innerHTML;
  };

  for (const pathname of ['/trust', '/trust/', '/trust/index.html']) {
    const html = await runAt(pathname);
    assert.match(html, /الثقة والأمان — إزاي بنحميك/, pathname);
    assert.doesNotMatch(html, /عايز إيه النهارده؟/, pathname);
  }
  for (const pathname of ['/account-deletion', '/account-deletion/', '/account-deletion/index.html']) {
    const html = await runAt(pathname);
    assert.match(html, /حذف حساب انجوبيا/, pathname);
    assert.doesNotMatch(html, /عايز إيه النهارده؟/, pathname);
  }
  assert.match(app, /function routeViewFromPath/);
  assert.match(app, /view: routeViewFromPath\(\)/);
  assert.match(app, /const nextView = \(KNOWN_VIEWS\.has\(stateView\) \? stateView : null\) \|\| routeViewFromPath\(\) \|\| 'home'/);
  assert.match(app, /state\.view = nextView/);
});
