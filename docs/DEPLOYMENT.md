# نشر كابتن انجوبيا وربط الخدمات

## المبدأ

- **GitHub**: مصدر الكود وCI.
- **Cloudflare Pages**: نشر واجهة الويب/PWA من `public/`.
- **Firebase Hosting**: نسخة واجهة بديلة/مرآة، مع قواعد Firestore وStorage مغلقة افتراضيًا.
- **API الإنتاجي**: Cloudflare Worker `captain-ingobia-api` + D1 `captain-ingobia` على `https://captain-ingobia-api.a7med3bker.workers.dev`.
- **API المحلي**: Node.js + SQLite للتشغيل والتطوير على جهاز/خادم واحد.
- لا تضع أي Token أو كلمة مرور أو مفتاح خدمة داخل Git.

## GitHub

المستودع المستهدف: `3bker7/captain-ingobia`.

CI يعمل تلقائيًا من `.github/workflows/ci.yml` ويشغّل الاختبارات وفحص الصياغة.

## Cloudflare Pages

الخيار الأفضل: من لوحة Cloudflare اختر Workers & Pages → Create → Pages → Connect to Git، واختر `3bker7/captain-ingobia`، ثم:

- Production branch: `main`
- Build command: اتركه فارغًا
- Build output directory: `public`
- Project name: `ingobia` (الدومين: `ingobia.pages.dev`)

بديل GitHub Actions موجود في `.github/workflows/deploy-cloudflare-pages.yml` ويحتاج Secrets في GitHub:

- `CLOUDFLARE_API_TOKEN` بصلاحية Cloudflare Pages Edit فقط قدر الإمكان.
- `CLOUDFLARE_ACCOUNT_ID`

الواجهة على `ingobia.pages.dev` تستخدم عنوان API الإنتاجي من `public/api-config.js`. كود Worker في `worker/src/index.js` ومخطط D1 في `worker/schema.sql` وإعداداته في `worker/wrangler.toml`. لا تضع `ADMIN_PASSWORD` في Git؛ اضبطه كـ Worker secret عند إنشاء حساب الإدارة.

## Firebase

المشروع المستقل تم إنشاؤه على خطة Spark:

- Project name: `Captain Ingobia`
- Project ID: `captain-ingobia`
- Web app: `Captain Ingobia Web`
- الإعداد العام موجود في `public/firebase-config.js`، و`.firebaserc` مضبوط على المشروع.

```bash
npx firebase-tools login
npx firebase-tools deploy --only hosting,firestore:rules,storage --project captain-ingobia
```

GitHub Actions اليدوي في `.github/workflows/deploy-firebase-hosting.yml` يحتاج:

- Secret: `FIREBASE_TOKEN` أو حساب خدمة بأقل صلاحيات ممكنة.
- Variable: `FIREBASE_PROJECT_ID`

### تفعيل تسجيل Google

الكود جاهز، لكن يجب التأكد في Firebase Console لمشروع `captain-ingobia`:

1. Authentication ← Sign-in method ← تفعيل **Google** واختيار بريد الدعم ثم Save.
2. Authentication ← Settings ← Authorized domains ← التأكد من وجود `ingobia.pages.dev`، وإضافته دون `https://` أو منفذ إن لم يكن موجودًا. أضف `localhost` فقط إذا أردت اختبار Google محليًا.
3. لا تضع أي مفتاح خدمة في الواجهة؛ الإعداد العام في `public/firebase-config.js` فقط، والخادم يتحقق من ID token عبر Google JWKS. متغير Worker الاختياري `FIREBASE_PROJECT_ID` قيمته الافتراضية في الكود `captain-ingobia`.

### ترحيلات D1

- `worker/migrations/0001_google_auth.sql` — جدول `auth_identities` لربط Google.
- `worker/migrations/0003_waslny_safety.sql` — نوع المستخدم وإيقاف الطلبات ومخالفات سلامة وصلني.
- `worker/migrations/0004_passenger_gender.sql` — الراكب الفعلي والركاب المحفوظون والمستلم.
- `worker/migrations/0005_hardening_indexes.sql` — فهارس الجلسات والطلبات والتدقيق والإشعارات.
- `worker/migrations/0009_trust_rank.sql` — أعمدة متابعة الثقة في `users` وجدول `trust_incidents` وفهارسه. الـ Worker ينشئها دفاعيًا وقت التشغيل أيضًا، لكن طبّق الترحيل صراحة على D1 الإنتاجي وتحقق منه قبل الاعتماد على مراجعة الوقائع إنتاجيًا.
- `worker/migrations/0002_rides.sql` — إعادة بناء جدول `orders` في قواعد D1 القديمة حتى يسمح قيد النوع بـ `ride`، مع أعمدة الركاب وتفضيل السيارة ومحطات التوقف. **يجب تشغيله على D1 الإنتاجي قبل قبول مشاوير**؛ الـ Worker يضيف الأعمدة تلقائيًا لكنه لا يستطيع تعديل قيد CHECK القديم.

قواعد Firestore وStorage مغلقة عمدًا: الخادم مصدر الحقيقة للفلوس والمزاد، ولا وصول مباشر من العميل حتى تُصمم قواعد دقيقة. FCM يحتاج مشروع Firebase ومفاتيح إشعارات وربط أجهزة المستخدمين؛ لا يُفعّل بمجرد وجود `firebase.json`.

## تشغيل API

على خادم واحد:

```bash
cp .env.example .env
# عدّل ADMIN_PASSWORD وSESSION_SECRET وDATABASE_PATH
npm start
```

أو Docker:

```bash
docker build -t captain-ingobia .
docker run -d --name captain-ingobia -p 3000:3000 -v captain-ingobia-data:/app/data --env-file .env captain-ingobia
```

للإنتاج الأكبر: انقل طبقة البيانات إلى PostgreSQL باستخدام `db/schema.sql` أو إلى Cloudflare Workers + D1، مع اختبارات التكامل نفسها قبل التبديل.

## Android

```bash
npm install @capacitor/core @capacitor/cli @capacitor/android
npx cap add android
npx cap sync android
npx cap open android
```

استخدم عنوان API HTTPS عامًا، وفعّل صلاحيات الموقع والكاميرا/الصور عند الحاجة فقط، وراجع سياسة خصوصية Google Play قبل النشر.

Cloudflare Git integration: the `captain-ingobia` repository must remain selected in the GitHub Cloudflare Workers and Pages app so pushes to `main` trigger both Pages and Worker builds.
After adding the repository to the Cloudflare GitHub app, the next push to `main` starts the first automatic Worker build.
Worker build settings must use root directory `worker`, install command `npm install`, and deploy command `npm run deploy` (or `npx wrangler deploy`). Wrangler is declared in `worker/package.json`; do not build the Worker from the repository root, whose `wrangler.toml` is the Pages configuration.

Pages serves `public/` directly. Readable `public/app.js`/`public/styles.css` remain the edited sources, but `public/index.html` and the service worker load only content-hashed minified copies from `public/assets/` (immutable cache headers, no source maps). After editing either source run `npm run build:web`; `npm run check:web` (also in `npm run check` and tests) fails if the committed optimized assets, HTML references, or SW precache are stale. Commit the generated asset with the source change so the existing Pages Git deployment needs no build command. Manifest publishing only adds/updates files and cannot delete the previous hashed pair, so old pairs accumulated in the repo and failed CI stale checks: `npm run build:web` now deletes every stale generated asset (old hashed pairs, maps, temp files), CI/deploy-verify run it before `npm run check`, the deploy job rebuilds before Pages so stale pairs are never deployed, and `scripts/check-publish-manifest.mjs` rejects manifests that republish an unreferenced hashed asset or touch web sources without the referenced pair.


## المراقبة والصحة

- افحص `GET https://captain-ingobia-api.a7med3bker.workers.dev/api/health` كل دقيقة من خدمة مراقبة خارجية؛ النجاح HTTP 200 و`status: "ok"` و`database: "ok"`.
- افحص `GET https://ingobia.pages.dev/` منفصلًا حتى تفرّق بين عطل الواجهة وعطل API.
- راقب أخطاء Worker وPages في Cloudflare، ونبّه عند 5xx متكرر أو فشل health مرتين متتاليتين.
- كل رد API يحمل `X-Request-Id`؛ سجلات الأخطاء JSON ولا تتضمن كلمات مرور أو رموز جلسة.
- حدّث `APP_VERSION` مع كل إصدار، واضبط `BUILD_SHA` في بيئة النشر إن أمكن حتى يظهر في `/api/version`.

## نسخ D1 الاحتياطي والاستعادة

قبل كل migration أو نشر حساس، ومن جهاز مصرح له فقط:

```bash
npm run backup:d1
```

ينشئ السكربت ملف SQL مؤرخًا وملف SHA-256 داخل `backups/d1/` (غير مرفوع إلى Git)، ويحتفظ محليًا 30 يومًا افتراضيًا. انسخ النسخة مشفرة إلى تخزين خارجي منفصل؛ النسخة على نفس الجهاز ليست خطة استعادة كاملة.

للاستعادة: أنشئ قاعدة D1 تجريبية أولًا، استورد النسخة إليها، شغّل فحوص السلامة وعدد الصفوف واختبارات API، ولا تستبدل الإنتاج إلا بعد نسخة احتياطية جديدة وخطة رجوع موثقة. لا تشغّل الاستيراد على الإنتاج مباشرة أثناء حادث دون تأكيد النطاق والوقت المستهدف.

## إنشاء الإدارة بأمان

- لا توجد كلمة مرور إدارة افتراضية في الإنتاج أو Node أو Worker.
- اضبط `ADMIN_EMAIL` و`ADMIN_PASSWORD` كأسرار بيئة فقط؛ كلمة المرور 12 حرفًا على الأقل، ولا تضعها في Git أو المحادثة.
- ينشأ الحساب مرة واحدة فقط عند غياب أي إدارة. إذا كان البريد مستخدمًا لحساب قائم، لا يرقّيه النظام تلقائيًا.
- بعد أول دخول، احذف `ADMIN_PASSWORD` من أسرار Worker/البيئة إن لم تعد هناك حاجة لإعادة الإنشاء، واحتفظ بها في مدير كلمات مرور.
- التطوير المحلي فقط: `INGOBIA_ALLOW_DEV_ADMIN=1` يفعّل حسابًا محليًا معروفًا؛ لا تفعّله أبدًا على خادم عام.

## حماية المعدل

حدود التطبيق منفصلة حسب العملية، لكن ذاكرة Worker ليست عالمية. قبل الإطلاق التجاري فعّل Cloudflare WAF/Rate Limiting على مسارات الدخول والتسجيل وGoogle وإنشاء الطلبات، مع تنبيهات عند موجات 401/403/429.

## Google sign-in on Cloudflare Pages

- Firebase Authentication: Google provider enabled; authorized domain `ingobia.pages.dev`.
- Google Cloud OAuth web client: authorized redirect URI must include `https://ingobia.pages.dev/__/auth/handler` before deploying the same-domain `authDomain` build.
- Pages Function `functions/__/auth/[[path]].js` transparently proxies `/__/auth/*` to `captain-ingobia.firebaseapp.com`; this is required for redirect sign-in in browsers blocking third-party storage.
- CSP must allow Firebase/Google Auth script, connect, frame, and form-action origins in `public/_headers`.
