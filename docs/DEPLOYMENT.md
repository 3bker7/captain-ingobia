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

CI يعمل تلقائيًا من `.github/workflows/ci.yml` ويشغّل فحص أرقام الترحيلات ثم فحص الصياغة والاختبارات. `npm run check:migrations` يرفض أي رقم ترحيل مكرر جديد؛ الاستثناء الوحيد الموثق هو الزوج التاريخي الدقيق `0006_operations.sql` + `0006_provider_ready.sql`، ولا يجوز إضافة ملف ثالث برقم `0006` أو إعادة تسمية أحد الملفين قبل تسوية سجل الإنتاج للقراءة فقط كما هو موضح أدناه.

> **حالة مساري النشر الحالية:** يوجد مساران منفصلان للنشر: **GitHub Actions** في `.github/workflows/deploy-cloudflare-pages.yml` (تحقق ثم Worker ثم readiness/config ثم Pages عند نجاح التحقق وتوفر الأسرار)، و**Cloudflare Git integration** الذي قد يبني/ينشر Worker وPages مباشرة عند دفع `main`. المسار الثاني لا ينتظر نجاح GitHub Actions بالضرورة، لذلك نجاح أو فشل أحدهما لا يثبت حالة الآخر، وبوابة Actions وحدها ليست ضمانًا أن كودًا فاشل الاختبارات لن يصل إلى Cloudflare. توحيد مصدر النشر الإنتاجي وحماية `main` بفحوص إلزامية ما زالا عملًا تشغيليًا مطلوبًا قبل اعتماد الإطلاق؛ لم يتم تغيير إعدادات الإنتاج في هذه الشريحة.

## أمان نشر الإنتاج (GitHub Actions)

- **main فقط:** كل نشر إنتاجي (Cloudflare وFirebase) والرجوع اليدوي يفشل فورًا إن لم يكن `github.ref` هو `refs/heads/main`، فالتشغيل اليدوي من أي فرع آخر لا يصل إلى الإنتاج. الدفع التلقائي مقصور أصلًا على `main`.
- **تسلسل صارم:** كل سير إنتاجي في مجموعة `concurrency: production-deploy` مع `cancel-in-progress: false`؛ النشر الثاني ينتظر الأول ولا يُلغى نشر جارٍ في المنتصف فيترك Worker وPages على إصدارين مختلفين.
- **Artifact مختبر واحد:** يُبنى الويب مرة واحدة، ثم `npm run check` و`npm test`، ثم تُحزم الشجرة الناجحة نفسها (`public` + `functions` + `worker`) في `release-artifact.tar.gz` ببصمة SHA-256 مسجلة في ملخص التشغيل، ويُنشر Worker وPages من فكّ الحزمة فقط. لا checkout ثانٍ ولا إعادة بناء بعد الاختبارات.
- **تسجيل الإصدار السابق ورجوع حقيقي:** قبل لمس الإنتاج يقرأ `scripts/deployment-safety.mjs record-previous` إصدار Worker الحالي ونشر Pages الإنتاجي الحالي من Cloudflare API ويسجّل المعرّفات فقط (بلا أسرار) في ملخص التشغيل. عند فشل الجاهزية أو التحقق الحي بعد النشر، يرجع السير تلقائيًا بالجهة/الجهتين المنشورتين في هذا التشغيل إلى المعرّفات المسجلة (Pages عبر rollback deployment، وWorker عبر deployment بنسبة 100% للإصدار السابق). الرجوع اليدوي من سير `rollback-production.yml` بنسخ المعرّفات من ملخص أي نشر سابق؛ ترك حقل فارغًا يرجع بالجهة الأخرى فقط.
- **بوابة backup موثقة بلا أسرار:** قبل نشر Worker يصدّر السير D1 على الـrunner المؤقت فقط، يحسب SHA-256، ويشغّل `verify-backup-restore.mjs` (استعادة في الذاكرة + سلامة + مفاتيح أجنبية + جداول/فهارس حرجة)، ثم يحذف النسخة في الخطوة نفسها. لا تُرفع النسخة كـartifact أبدًا لأنها تحمل بيانات مستخدمين ومال؛ المسجل فقط بصمتها وعدد الصفوف. فشل التصدير أو البصمة أو الاستعادة يوقف النشر (fail closed). هذه البوابة لا تغني عن النسخة المشفرة خارج الموقع والتدريب الدوري أدناه.
- **Actions مثبتة بـSHA:** كل `uses:` في سير العمل مثبت ببصمة commit كاملة (40 حرفًا) مع تعليق الإصدار، ويحرسها اختبار `deployment-safety`؛ تحديثها يأتي عبر Dependabot كـPR مراجع.
- ما زال خارج هذه الشريحة: توحيد مسار النشر مع Cloudflare Git integration وحماية `main` بفحوص إلزامية وإعداد بيئة `production` في GitHub (مراجعون/أسرار البيئة) عمل حسابي؛ نجاح Actions لا يثبت ما نشره Git integration.

## Cloudflare Pages

إعداد Cloudflare Git integration الحالي/المقصود تاريخيًا: من لوحة Cloudflare اختر Workers & Pages → Create → Pages → Connect to Git، واختر `3bker7/captain-ingobia`، ثم:

- Production branch: `main`
- Build command: اتركه فارغًا
- Build output directory: `public`
- Project name: `ingobia` (الدومين: `ingobia.pages.dev`)

بديل GitHub Actions موجود في `.github/workflows/deploy-cloudflare-pages.yml` ويحتاج Secrets في GitHub:

- `CLOUDFLARE_API_TOKEN` بصلاحية Cloudflare Pages Edit فقط قدر الإمكان.
- `CLOUDFLARE_ACCOUNT_ID`

الواجهة على `ingobia.pages.dev` تنادي API من نفس الأصل عبر `public/api-config.js` وPages Function، بينما Android/Capacitor ينادي Worker مباشرة كما هو مفصل في القسم التالي. كود Worker في `worker/src/index.js` ومخطط D1 في `worker/schema.sql` وإعداداته في `worker/wrangler.toml`. لا تضع `ADMIN_PASSWORD` في Git؛ اضبطه كـ Worker secret عند إنشاء حساب الإدارة.

## API بنفس الأصل وتسلسل نشر إصلاح المصادقة P0 (A1/A2/A3)

الويب لا ينادي `workers.dev` من المتصفح بعد الآن: `public/api-config.js` يعطي قاعدة فارغة (نفس الأصل) على Pages وإنتاجًا ومعاينات، و`functions/api/[[path]].js` يوكّل `/api/*` إلى الـWorker، و`public/_routes.json` يوجّه `/api` و`/api/*` للـFunction قبل الأصول الثابتة. أندرويد/Capacitor يبقى مباشرًا على `https://captain-ingobia-api.a7med3bker.workers.dev` بـBearer وrefresh في Keystore. مسار Google `/_/auth/*` لم يتغير. السبب: نداء المتصفح المباشر cross-site فلا يصل كوكي `SameSite=Lax` ويموت تجديد الجلسة (انظر `docs/security-audit-2026-12-31/auth-sessions.md`).

تسلسل النشر الآمن، بالترتيب، دون قفز خطوة:

1. **الـWorker أولًا** (كما يفعل سير Actions أصلًا: Worker ثم readiness/config ثم Pages): نسخة الـWorker الجديدة متوافقة رجعيًا مع الواجهة القديمة المباشرة (CORS وOrigin وrefresh cross-site كما هي)، فلا ينكسر مستخدم أثناء الانتقال. تحقق `/api/readiness` و`/api/config` على workers.dev.
2. **ربط الخدمة أو السر:** الأفضل service binding `API` → `captain-ingobia-api` المعلن في `wrangler.toml` الجذري؛ تأكد من لوحة Cloudflare أن ربط Pages طُبّق فعلًا بعد النشر. إن لم يُطبّق في مسار النشر المستخدم، اضبط السر نفسه `API_PROXY_SECRET` في بيئة Pages وفي Worker secrets (قيمة قوية مولّدة، لا تُكتب في Git أبدًا) حتى يمرر الـproxy IP العميل الحقيقي لحدود المعدل؛ بدونهما يعمل التجديد لكن بُعد الشبكة في حدود المعدل يصبح IP خروج الـproxy المشترك.
3. **Pages ثانيًا** بنفس الـartifact المختبر: الواجهة الجديدة تنادي نفس الأصل، والـFunction يوكّل. تحقق حيًا: `GET https://ingobia.pages.dev/api/config` يرد JSON لا HTML، وتسجيل دخول ثم انتهاء/إلغاء توكن الوصول يجدد صامتًا بالكوكي دون خروج، على Brave هاتف احمد تحديدًا.
4. **لا تقصّر توكن الوصول ولا تحذف `ingobia_token` من localStorage** إلا بعد نجاح الخطوة 3 وإثبات احمد على هاتفه؛ عندها فقط تصبح خطوة A2 (وصول 10–15 دقيقة في الذاكرة/كوكي HttpOnly وحده) آمنة دون قفل المستخدمين الحاليين.
5. **الرجوع:** نشر Pages السابق وحده يعيد الواجهة المباشرة القديمة (تعمل بالتوكن الطويل الحالي)، ونشر الـWorker السابق لا يكسر الواجهة الجديدة لأن الـproxy يوكّل لأي نسخة Worker تخدم `/api/*`؛ لا حاجة لرجوع متزامن للجهتين.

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

### ترحيلات D1 وتسوية الإنتاج

**لا تشغّل `wrangler d1 migrations apply` على الإنتاج بشكل أعمى، ولا تعِد تسمية أي ترحيل قائم قبل التسوية.** الـ Worker ينشئ جداول وأعمدة وفهارس دفاعيًا وقت التشغيل، لذلك قد يكون المخطط الفعلي متقدمًا عن سجل `d1_migrations`؛ عندها قد يفشل تطبيق لاحق بسبب عمود/جدول موجود، أو يعيد بناء جدول قديم ويفقد أعمدة وبيانات أحدث. أخطر مثالين معروفين:

- `worker/migrations/0002_rides.sql` يعيد بناء `orders` لتعديل قيد CHECK والسماح بـ `ride`. إن كان غير مسجل بينما أضاف التشغيل أعمدة/بيانات أحدث، فتطبيقه كما هو قد يفقدها؛ وإن كان مطبقًا فعلًا فلا يعاد.
- يوجد ملفان تاريخيان برقم واحد: `0006_operations.sql` و`0006_provider_ready.sql`. حارس CI يسمح بهذا الزوج الدقيق فقط ويرفض أي تكرار آخر، لكنه لا يصلح سجل الإنتاج. إعادة تسمية ملف مسجل قد تجعله يبدو جديدًا فيعاد تطبيق SQL غير مصمم لإعادة التطبيق.

قبل أي `apply` أو إعادة تسمية أو تعديل سجل، نفّذ تسوية **للقراءة فقط** من جهاز/حساب مصرح له، واحفظ النتائج مع وقتها دون أسرار:

```bash
cd worker
npm ci
./node_modules/.bin/wrangler d1 migrations list captain-ingobia --remote
./node_modules/.bin/wrangler d1 execute captain-ingobia --remote --command "SELECT name, applied_at FROM d1_migrations ORDER BY id;"
./node_modules/.bin/wrangler d1 execute captain-ingobia --remote --command "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name;"
./node_modules/.bin/wrangler d1 execute captain-ingobia --remote --command "PRAGMA table_info(orders);"
./node_modules/.bin/wrangler d1 execute captain-ingobia --remote --command "PRAGMA foreign_key_check;"
```

إذا غاب جدول `d1_migrations` نفسه فهذا جزء من نتيجة التسوية، لا سبب لإنشائه أو تعبئته يدويًا فورًا. قارن بعدها، ملفًا ملفًا: أسماء `worker/migrations/`، سجل `d1_migrations`، تعريفات الجداول/القيود/الفهارس الفعلية، وما ينشئه runtime ensure. حدّد صراحة حالة `0002_rides.sql` وكلا ملفي `0006`، وافحص قابلية كل SQL للإعادة (`IF NOT EXISTS` وحده لا يكفي مع `ALTER TABLE` أو إعادة بناء جدول). قبل أي إصلاح إنتاجي لاحق: نسخة D1 احتياطية جديدة، استعادتها على قاعدة تجريبية، تجربة خطة التسوية والرجوع عليها، ثم قرار منفصل موثق. خطوة `d1 migrations list` في GitHub Actions قراءة فقط ولا تطبق ترحيلًا ولا تثبت أن المخطط يساوي الكود.

`GET /api/readiness` أصبح يفحص كل جداول المخطط الحالي وأعمدة حرجة عبر المستخدمين/الجلسات/الطلبات/العروض/المال/الكوبونات/كود التسليم/المستندات/الدعم/الإعفاءات/الصلاحيات/حدود المعدل، وفهارس سلامة وتشغيل أساسية، ويرجع `503` عند نقصها. لكنه لا يثبت سجل `d1_migrations` ولا كل تعريفات CHECK/FK ولا سلامة البيانات؛ لذلك نجاحه شرط لازم للنشر عبر Actions، وليس بديلًا عن تسوية D1 أعلاه.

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

Cloudflare Git integration is currently a second, separate publish path: pushes to `main` can trigger Pages and Worker builds directly, independently of the GitHub Actions verify gate. Do not treat an Actions failure as proof that Cloudflare did not publish, or an Actions success as proof of what the Git integration deployed. Before production launch, choose and document one production publish source, protect `main` with required checks, and disable or demote the other path to preview/manual use; that account-level change is not made by this repository slice. Worker build settings for the Git integration use root directory `worker`, install command `npm install`, and deploy command `npm run deploy` (or `npx wrangler deploy`). Wrangler is declared in `worker/package.json`; do not build the Worker from the repository root, whose `wrangler.toml` is the Pages configuration.

Pages serves `public/` directly. Readable `public/app.js`/`public/styles.css` remain the edited sources, but `public/index.html` and the service worker load only content-hashed minified copies from `public/assets/` (immutable cache headers on Pages and Node alike for the exact hashed pair only, no source maps; shell/`sw.js` revalidate with `no-cache`, other static files get one hour plus stale-while-revalidate). After editing either source run `npm run build:web`; `npm run check:web` (also in `npm run check` and tests) fails if the committed optimized assets, HTML references, or SW precache are stale. Commit the generated asset with the source change so the existing Pages Git deployment needs no build command. Manifest publishing only adds/updates files and cannot delete the previous hashed pair, so old pairs accumulated in the repo and failed CI stale checks: `npm run build:web` now deletes every stale generated asset (old hashed pairs, maps, temp files), CI/deploy-verify run it before `npm run check`, the deploy job rebuilds before Pages so stale pairs are never deployed, and `scripts/check-publish-manifest.mjs` rejects manifests that republish an unreferenced hashed asset or touch web sources without the referenced pair.


## المراقبة والصحة

- افحص `GET https://captain-ingobia-api.a7med3bker.workers.dev/api/health` كل دقيقة من خدمة مراقبة خارجية؛ النجاح HTTP 200 و`status: "ok"` و`database: "ok"`.
- افحص `GET https://ingobia.pages.dev/` منفصلًا حتى تفرّق بين عطل الواجهة وعطل API.
- راقب أخطاء Worker وPages في Cloudflare، ونبّه عند 5xx متكرر أو فشل health مرتين متتاليتين.
- كل رد API يحمل `X-Request-Id`؛ سجلات الأخطاء JSON ولا تتضمن كلمات مرور أو رموز جلسة.
- إصدار واحد في كل مكان: `package.json` هو المصدر، و`npm run check:version` (داخل `npm run check`) يفشل عند اختلاف Worker/Wrangler/`.env.example`/Android `versionName` أو أحدث APK. النشر عبر GitHub Actions يمرر `BUILD_SHA` من `github.sha` و`APP_VERSION` الحالي إلى Worker؛ لا تخترع SHA يدويًا.
- امتثال الإطلاق في مصر (ترخيص قانون 87 لسنة 2018 وحماية البيانات PDPL) قائمة أدلة مفتوحة في `docs/EGYPT-LAUNCH-COMPLIANCE.md`؛ «وصلني» لا تُعطَّل افتراضيًا، ولا يُدَّعى ترخيص قبل مستند رسمي.

## نسخ D1 الاحتياطي والاستعادة

قبل كل migration أو نشر حساس، ومن جهاز مصرح له فقط:

```bash
npm run backup:d1
```

ينشئ السكربت ملف SQL مؤرخًا وملف SHA-256 داخل `backups/d1/` (غير مرفوع إلى Git)، ويحتفظ محليًا 30 يومًا افتراضيًا. السكربت يرفض تصديرًا فارغًا أو لا يشبه SQL، ويفشل إن غابت أداة SHA-256 (لا نسخة بلا بصمة)، ويكتب الملفين بصلاحيات مالك فقط `0600` لأن النسخة تحمل بيانات مستخدمين ومال، ويعيد التحقق من البصمة بعد الكتابة.

النسخة على نفس الجهاز ليست خطة استعادة كاملة. بعد كل نسخة: شفّرها قبل أي نقل خارجي بمفتاح/كلمة مرور في مدير كلمات مرور فقط (لا في Git ولا المحادثة ولا متغيرات السكربت)، مثلًا `age -p` أو `gpg -c` على ملف النسخة وبصمته، وانسخ المشفّر إلى تخزين خارجي منفصل بحساب مختلف، واحتفظ بنسخ خارجية أطول من المحلية (يومية أسبوعًا، أسبوعية شهرًا، شهرية حسب اعتماد الاحتفاظ). جدولة النسخ (cron على جهاز مصرح له) والتنبيه عند فشلها عمل تشغيلي على الحساب، لا يفعّله السكربت وحده.

تحقق الاستعادة محليًا أولًا دون لمس الإنتاج:

```bash
npm run backup:verify -- backups/d1/<file>.sql
```

يتحقق من بصمة SHA-256، ويستعيد النسخة في قاعدة SQLite مؤقتة بالذاكرة، ويشغّل `integrity_check` و`foreign_key_check`، ويتأكد من الجداول الحرجة والفهارس الفريدة الحرجة وعدد الصفوف. نسخة بلا بصمة أو ببصمة مختلفة أو بفهرس حرج غير فريد تفشل ولا تُعتمد. كرر هذا التدريب دوريًا (شهريًا على الأقل وقبل كل migration حساس) وسجّل تاريخه ونتيجته؛ نسخة لم تُستعد تجريبيًا ليست نسخة مثبتة.

للاستعادة الفعلية: أنشئ قاعدة D1 تجريبية أولًا، استورد النسخة إليها، شغّل فحوص السلامة وعدد الصفوف واختبارات API، ولا تستبدل الإنتاج إلا بعد نسخة احتياطية جديدة وخطة رجوع موثقة. لا تشغّل الاستيراد على الإنتاج مباشرة أثناء حادث دون تأكيد النطاق والوقت المستهدف.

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
