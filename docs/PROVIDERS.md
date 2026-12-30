# مزودو الدفع والهاتف والإشعارات — Captain Ingobia

هذه الطبقة **جاهزة للربط** وليست ادعاءً بأن مزودًا يعمل. لا توجد أسرار في المستودع، ولا يُعتبر checkout أو رمز OTP أو إشعار FCM قد أُرسل لمجرد وجود متغيرات بيئة. حتى يكتمل حساب المزود والعقد والبيانات السرية ومحول vendor adapter واختباره في sandbox ثم production، تبقى الحالات `pending_provider` أو `pending_manual_review` ويعمل تأكيد الإدارة اليدوي المدقق.

## الحالة الحالية

- `GET /api/config` يعيد `providers.payment` و`providers.phoneVerification` و`providers.push` دون أي سر، مع `configured` و`adapterImplemented: false` و`mode`.
- شراء نقاط التفاوض ينشئ `point_purchases.status = pending` دائمًا، مع `provider_status` إما `pending_provider` أو `pending_manual_review`، و`currency = EGP`، ودعم `Idempotency-Key` حتى لا يتكرر الشراء عند إعادة المحاولة.
- لا تُضاف النقاط إلا بعد webhook دفع موقّع ومطابق للمبلغ والعملة، أو تأكيد إدارة يدوي. التأكيد مشروط بأن الحالة ما زالت `pending`، وسجل ledger يستخدم مرجعًا فريدًا `point_purchase:<id>` لمنع الإضافة المزدوجة.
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

- `provider_events` فريد على `(provider,event_id)`؛ إعادة إرسال الحدث ترجع `duplicate: true` ولا تضيف نقاطًا مرة أخرى.
- لا يُحفظ جسم الحدث الخام، بل `payload_hash` فقط.
- حالة `paid/succeeded/confirmed` لا تؤكد الشراء إلا إذا طابقت المبلغ والعملة. عدم التطابق يسجل `rejected_mismatch` ويرفع fraud flag.
- إذا كان للمزود المختار مخطط توقيع مختلف، يجب أن يتحقق adapter منه على raw bytes قبل التطبيع، وألا يُضعف هذا العقد.

## التحقق من الهاتف

- التطبيع يقبل أرقام مصر المحمولة بصيغ `01...` و`201...` و`+20...` ويحفظ E.164.
- الحالات: `unverified`, `pending_provider`, `pending`, `verified`, `expired`, `failed`.
- تغيير رقم الهاتف يمسح `phone_verified_at` ويعيد الحالة إلى `unverified`.
- `REQUIRE_PHONE_VERIFICATION=1` يجعل إنشاء الطلب يتطلب رقمًا موثقًا. الافتراضي مغلق حتى لا ينكسر المستخدمون الحاليون قبل تفعيل مزود فعلي.
- بديل الإدارة: `POST /api/admin/users/:id/phone-verification/confirm|reject` مع `note` إلزامي وتدقيق وإشعار داخلي. هذا تأكيد يدوي، وليس إثبات OTP.

## FCM

- التسجيل: `POST /api/me/push-devices` بجسم `{ token, platform: android|ios|web }`.
- الإلغاء: `DELETE /api/me/push-devices/:id`.
- الإرسال المستهدف هو FCM HTTP v1، ويحتاج project id وservice account email/private key في أسرار الخادم فقط للحصول على OAuth token قصير العمر. وجود Firebase project id أو web config وحده لا يعني أن push مفعّل.
- لا تضع service account private key في تطبيق Android/Web أو Git. في Cloudflare يكون Worker secret، وفي Node يكون secret manager/بيئة تشغيل محمية.
- payload المرجعي يبنيه `buildFcmHttpV1Message` في `src/providers.js`.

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
