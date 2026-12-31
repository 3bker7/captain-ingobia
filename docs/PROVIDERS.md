# مزودو الدفع والهاتف والإشعارات — Captain Ingobia

هذه الطبقة **جاهزة للربط** وليست ادعاءً بأن مزودًا يعمل. لا توجد أسرار في المستودع، ولا يُعتبر checkout أو رمز OTP أو إشعار FCM قد أُرسل لمجرد وجود متغيرات بيئة. حتى يكتمل حساب المزود والعقد والبيانات السرية ومحول vendor adapter واختباره في sandbox ثم production، يبقى شراء النقاط في `pending_manual_review` حتى يوجد checkout فعلي محفوظ (`provider_checkout_id`/`checkout_url`)، وعندها فقط `pending_provider`؛ وجود بيانات اعتماد وحده لا ينشئ checkout ولا يُعرض كأنه بانتظار بوابة. حالة OTP تبقى `pending_provider` بلا ادعاء إرسال. أما FCM فمحوله منفذ، لكنه لا يعمل إنتاجيًا حتى تسجيل تطبيق Android الحقيقي ووضع أسرار حساب الخدمة في Worker واختبار جهاز حقيقي.

## الحالة الحالية

- `GET /api/config` يعيد `providers.payment` و`providers.phoneVerification` و`providers.push` دون أي سر، مع فصل صريح: `credentialsConfigured` (بيانات اعتماد موجودة؛ `configured` اسم قديم لها فقط) و`adapterImplemented` (محول مزود منفذ) و`checkoutAvailable` للدفع (بيانات + محول checkout معًا) و`webhookVerificationAvailable` (عقد HMAC العام منفذ ويتحقق عند وجود بيانات الاعتماد) و`sendAvailable`/`deliveryAvailable` للهاتف/FCM، إضافة إلى `mode`. محول FCM HTTP v1 منفذ فعليًا، بينما الدفع وOTP ما زالا بلا adapter مزود، فـ`checkoutAvailable=false` حتى لو وُجدت بيانات اعتماد.
- شراء نقاط التفاوض ينشئ `point_purchases.status = pending` دائمًا لحساب نشط فقط، مع `provider_status` إما `pending_manual_review` (الوضع الحالي: لا checkout فعلي، ولا يُحفظ اسم مزود على الشراء) أو `pending_provider` فقط عند `checkoutAvailable` وإنشاء checkout حقيقي؛ صفوف قديمة تقول `pending_provider` بلا checkout id/url تُقرأ `pending_manual_review`، و`currency = EGP`، و`Idempotency-Key` إلزامي حتى لا يتكرر الشراء عند إعادة المحاولة، ومهلة 24 ساعة بعدها `expired` (كسولًا عند القراءة/الإجراء ودوريًا في Worker Cron).
- لا تُضاف النقاط إلا بعد webhook دفع موقّع ومطابق للمزود و`provider_checkout_id` المحفوظ والمبلغ والعملة، أو تأكيد إدارة يدوي بمرجع تحويل فريد. ممنوع تأكيد/مراجعة صاحب الشراء لشرائه بنفسه، ولا إضافة لحساب موقوف/محذوف. تنفيذ Worker batch ذري واحد بمطالبة مشروطة و`fulfillment_token`: claim + محفظة + ledger (`point_purchase:<id>`) + تدقيق + إشعار/outbox؛ فشل أي جزء يرجع بالكل، والتزامن يضيف مرة واحدة. الحالات بلا مزود: `pending → confirmed/rejected/failed/expired/disputed` و`confirmed/disputed → refunded/disputed`؛ الاسترداد يخصم النقاط ويسجل `point_purchase_refund:<id>`، وإن استُخدمت النقاط يبقى `disputed` للمراجعة بدل رصيد سالب.
- طلب التحقق من الهاتف ينشئ challenge بحالة `pending_provider` ولا يولّد أو يدّعي إرسال رمز قبل وجود adapter فعلي. التحقق برمز يعمل فقط عندما يحفظ adapter تجزئة الرمز `code_hash`؛ الرمز نفسه لا يُحفظ.
- تسجيل جهاز FCM يحفظ token على الخادم فقط ولا يعيده في API. الإشعارات الداخلية تنشئ صفوف outbox في `notification_deliveries` بحالة `pending_provider` أو `skipped_provider_not_configured`، ولا تُعلَّم `sent` قبل رد حقيقي من FCM.

## واجهات المحولات

التعريف المرجعي في `src/providers.js`، وWorker يحتوي مرآة خفيفة للحالة والتوقيع والتطبيع لأنه ملف واحد بلا اعتماديات.

```text
PaymentAdapter.createCheckout({ purchaseId, captainId, points, amount, currency,
  idempotencyKey, returnUrl })
  -> { providerCheckoutId, checkoutUrl, status }

PaymentAdapter.verifyWebhook({ rawBody, headers }) -> normalized event

PhoneAdapter.sendCode({ phoneE164, code, challengeId, idempotencyKey })
  -> { providerMessageId, status }

PushAdapter.send({ token, platform, title, body, data, idempotencyKey })
  -> { providerMessageId, status }
```

عند تنفيذ adapter حقيقي:

1. أعد استخدام `purchaseId` كمرجع merchant reference، ولا تثق بمبلغ أو حالة يرسلها المتصفح.
2. احفظ `provider_checkout_id` و`checkout_url` و`expires_at` فقط من رد المزود الموثق.
3. ولّد OTP عشوائيًا على الخادم، احفظ `hashPhoneCode(...)` فقط، ثم أرسله عبر المزود؛ عند فشل الإرسال علّم challenge كـ`failed` ولا تعرض نجاحًا.
4. أرسل FCM من outbox بخلفية مجدولة/queue، مع backoff وحد محاولات، وعلّم token غير الصالح `invalid_token` بناءً على رد FCM فقط.

## Webhook الدفع

المسار: `POST /api/webhooks/payment/:provider`

العقد العام الحالي قبل adapter خاص بمزود:

- التوقيع HMAC-SHA256 على النص الدقيق `${timestamp}.${rawBody}`.
- الترويسات: `X-Ingobia-Timestamp` و`X-Ingobia-Signature: sha256=<hex>` (وتقبل أيضًا أسماء `X-Payment-*`).
- نافذة قبول التوقيت 5 دقائق.
- جسم الحدث المطبع:

```json
{
  "id": "evt_unique_from_provider",
  "type": "payment.updated",
  "data": {
    "purchaseId": "pay_...",
    "providerCheckoutId": "provider-checkout-id",
    "amount": 5,
    "currency": "EGP",
    "status": "paid"
  }
}
```

- `provider_events` فريد على `(provider,event_id)` ويُطالب به قبل المعالجة (`status=processing` + `claim_token` + `claim_expires_at` بعد دقيقتين + `attempts`، ترحيل `0029_payment_webhook_claim.sql`): إعادة إرسال حدث منتهٍ ترجع `duplicate: true` ولا تضيف نقاطًا مرة أخرى؛ حدث `received`/`processing` عالق بعد تعطل Worker يُسترد عند إعادة الإرسال بعد انتهاء المطالبة (الصفوف القديمة بلا مطالبة تُسترد فورًا) ويُعالج فعليًا مع `reclaimed: true`، والمعالجة نفسها idempotent فلا إضافة مزدوجة؛ مطالبة نشطة ترجع `409 provider_event_in_progress` ليعيد المزود المحاولة. خطأ معالجة في Worker يحرر المطالبة (`received` + `last_error` رمز فقط) قبل إعادة رمي الخطأ، وفي Node ترجع المعاملة كلها فيبقى الحدث قابلًا للاسترداد.
- لا يُحفظ جسم الحدث الخام، بل `payload_hash` فقط. إعادة استخدام `event_id` نفسه بمحتوى موقّع مختلف ليست duplicate: ترجع `409 provider_event_payload_conflict` مع fraud flag وتدقيق `payment_webhook_payload_conflict` وبلا أي نقاط، في Node وWorker.
- حالة `paid/succeeded/confirmed` لا تؤكد الشراء إلا إذا طابقت المزود و`providerCheckoutId` المحفوظ أصلًا والمبلغ والعملة؛ حدث بلا checkout محفوظ أو بcheckout مختلف لا يضيف نقاطًا. عدم التطابق يسجل `rejected_mismatch` ويرفع fraud flag. `failed/expired/rejected/disputed/refunded` تنقل الحالة بنفس شروط التطابق، والاسترداد المزودي يخصم النقاط أو يحوّل لنزاع إن استُخدمت.
- إذا كان للمزود المختار مخطط توقيع مختلف، يجب أن يتحقق adapter منه على raw bytes قبل التطبيع، وألا يُضعف هذا العقد.

## التحقق من الهاتف

- التطبيع يقبل أرقام مصر المحمولة بصيغ `01...` و`201...` و`+20...` ويحفظ E.164.
- الحالات: `unverified`, `pending_provider`, `pending`, `verified`, `expired`, `failed`.
- تغيير رقم الهاتف يمسح `phone_verified_at` ويعيد الحالة إلى `unverified`.
- `REQUIRE_PHONE_VERIFICATION=1` يجعل إنشاء الطلب يتطلب رقمًا موثقًا. الافتراضي مغلق حتى لا ينكسر المستخدمون الحاليون قبل تفعيل مزود فعلي.
- بديل الإدارة: `POST /api/admin/users/:id/phone-verification/confirm|reject` مع `note` إلزامي وتدقيق وإشعار داخلي. هذا تأكيد يدوي، وليس إثبات OTP.

## FCM

- التسجيل: `POST /api/me/push-devices` بجسم `{ token, platform: android|ios|web }`.
- الإلغاء: `POST /api/me/push-devices/unregister` بالtoken أو `DELETE /api/me/push-devices/:id`؛ كلاهما يعطل الجهاز ويلغي pending لصاحبه.
- الخصوصية: payload دائمًا عام («انجوبيا / عندك تحديث جديد») و`data={type:update}` فقط، بلا title/body حساس أو orderId/notificationId؛ Android `visibility=PRIVATE` وقناة `VISIBILITY_PRIVATE`. التفاصيل داخل مركز الإشعارات بعد الدخول فقط.
- الملكية: الإرسال يشترط `d.user_id=p.user_id` و`n.user_id=d.user_id` عند الاختيار والمطالبة؛ إعادة ربط token لحساب آخر تلغي pending السابق ذريًا قبل الربط. حذف الحساب يحذف deliveries ثم devices ثم notifications.
- الإرسال المستهدف هو FCM HTTP v1، ويحتاج project id وservice account email/private key في أسرار الخادم فقط للحصول على OAuth token قصير العمر. وجود Firebase project id أو web config وحده لا يعني أن push مفعّل.
- لا تضع service account private key في تطبيق Android/Web أو Git. في Cloudflare يكون Worker secret، وفي Node يكون secret manager/بيئة تشغيل محمية.
- payload المرجعي يبنيه `buildFcmHttpV1Message` في `src/providers.js` ومرآته في Worker، مع قناة Android `ingobia_orders`.
- المرسل يوقّع JWT RS256 بمفتاح حساب الخدمة، يبدله من `https://oauth2.googleapis.com/token` بـOAuth access token قصير العمر لنطاق `https://www.googleapis.com/auth/firebase.messaging` فقط، ثم يرسل إلى `POST https://fcm.googleapis.com/v1/projects/captain-ingobia/messages:send`. لا يُسجل المفتاح أو access token أو device token في logs.
- Worker Cron كل دقيقة يعالج `notification_deliveries`: claim بمهلة خمس دقائق لمنع الإرسال المكرر، حتى 5 محاولات افتراضيًا، backoff مع احترام `Retry-After`، و`UNREGISTERED` يعلّم التسليم `invalid_token` ويعطل الجهاز. لا يتحول الصف إلى `sent` إلا بعد رد FCM باسم الرسالة.
- إعداد الإنتاج: `FCM_PROJECT_ID=captain-ingobia` متغير غير سري في `worker/wrangler.toml`؛ `FCM_SERVICE_ACCOUNT_EMAIL` و`FCM_SERVICE_ACCOUNT_PRIVATE_KEY` أسرار Worker فقط. خطوات Firebase/Android الكاملة في `docs/ANDROID.md`.

## متغيرات البيئة

راجع `.env.example`. الأسرار التالية توضع في secret store فقط، ولا تُنسخ في التوثيق أو المحادثات:

- `PAYMENT_PROVIDER`, `PAYMENT_API_KEY`, `PAYMENT_WEBHOOK_SECRET`, `PAYMENT_CURRENCY=EGP`
- `PHONE_VERIFICATION_PROVIDER`, `PHONE_VERIFICATION_API_KEY`, `PHONE_VERIFICATION_SENDER_ID`, `PHONE_VERIFICATION_PEPPER`
- `REQUIRE_PHONE_VERIFICATION`, `PHONE_VERIFICATION_TTL_SECONDS`, `PHONE_VERIFICATION_MAX_ATTEMPTS`
- `FCM_PROJECT_ID`, `FCM_SERVICE_ACCOUNT_EMAIL`, `FCM_SERVICE_ACCOUNT_PRIVATE_KEY`

## اختيار مزود مناسب لمصر

لم يتم إنشاء حساب أو إنفاق أو قبول شروط. قبل الاختيار يجب التحقق رسميًا من:

- الترخيص والتعاقد داخل مصر، والضرائب والفواتير، ومتطلبات KYC للنشاط.
- دعم EGP ووسائل الدفع المطلوبة فعليًا (بطاقات/محافظ/مرجع نقدي إن لزم)، والرسوم والحد الأدنى ومواعيد التسوية والاسترداد/النزاعات.
- webhook موقّع، idempotency، sandbox، وسياسة إعادة المحاولة.
- لمزود SMS: sender ID معتمد في مصر، تكلفة الرسالة، حدود المعدل، دعم العربية، وسجل التسليم، وحماية البيانات.
- بديل Firebase Phone Auth يحتاج تفعيل وفحص حصص/تكلفة وإساءة استخدام؛ لا يُفترض أنه مجاني أو متاح بلا حدود.
- مراجعة قانونية وخصوصية قبل الإطلاق التجاري، خصوصًا نقل الركاب والمدفوعات وبيانات الهوية/الموقع.
