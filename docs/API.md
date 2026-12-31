# API — كابتن انجوبيا

كل الردود JSON. المصادقة إما Cookie آمن `ingobia_session` أو `Authorization: Bearer <token>` لتطبيق Android.

## عام

- `GET /api/health` — حالة API وقاعدة البيانات والإصدار و`requestId`؛ يرجع `503` عند تعذر قاعدة البيانات.
- `GET /api/version` — نفس بيانات الإصدار/الصحة لفحوص النشر والمراقبة.
- `GET /api/config` — حدود الأجرة والنقاط وشرائح الرسوم وحالة مزودي الخرائط/الدفع/الإشعارات دون أسرار، و`androidApp` بأحدث `latestVersionCode/latestVersionName/downloadUrl` لتنبيه تحديث APK، و`trust` بحدود الثقة (`newUserCompletedOrders: 3`, `limitedPurchaseEgp: 500`, `purchasedPointsExcluded: true`).
- `GET /api/rankings/captains` — أفضل 100 بعد 50 طلبًا مكتملًا؛ كل صف يشمل `trust` والشارات دون بريد/هاتف/كود دعوة/إعفاءات.
- `GET /api/rankings/customers` — بعد 3 طلبات مكتملة ونقاط ثقة فعلية؛ نفس حماية الخصوصية.

## الثقة

كل مستخدم في `user`/`offer.captain`/`order.customer`/`order.captain`/الترتيب يحمل `trust`: `{ score|null, level, label, isNew, confidence, badges[], factors[], probation, explanation }`. قبل 3 طلبات مكتملة `score: null` والمستوى «جديد». العوامل عربية قصيرة: طلبات مكتملة، تقييم معدّل، إلغاء ذاتي، التزام بالوقت، تحقق وعمر حساب، وقائع مثبتة، ومنع تلاعب. شراء نقاط التفاوض مستبعد، وتكرار نفس الطرف مخفض الوزن. سبب المتابعة التفصيلي لصاحب الحساب والإدارة فقط. راجع `docs/TRUST.md`.
- `GET /api/places/search?q=...` — بحث أماكن للمستخدم المسجل، مع بديل إدخال يدوي عند الفشل.

## الحساب

- `POST /api/auth/register` — `{ role: customer|captain, name, phone, email?, password, vehicleType?, vehiclePlate?, referralCode? }`
- `POST /api/auth/login` — `{ identifier, password }`
- `POST /api/auth/logout`
- `POST /api/auth/google` — `{ idToken, role: customer|captain, referralCode? }`. يتحقق الخادم من توقيع Firebase ID token ومصدره وجمهوره وانتهائه عبر Google JWKS، ولا يثق ببريد أو معرّف يرسله العميل وحده. مستخدم جديد يُنشأ عميلًا أو كابتنًا بانتظار التحقق؛ لا يمكن إنشاء إدارة عبر Google. إذا كان البريد مرتبطًا بحساب كلمة مرور غير مرتبط بـ Google يرجع `409` مع `code: account_exists` دون ربط تلقائي؛ يسجل المستخدم دخوله أولًا ثم يربط Google من حسابه. عند الربط أثناء تسجيل الدخول يبقى دور الحساب الحالي كما هو.
- `GET /api/me` — يشمل `unreadNotifications` و`user.consent` (`required/accepted/missing/needsConsent/currentVersions`) و`captainDocumentUploadsEnabled`. كما يشمل `user.role` (الدور الفعّال)، و`user.baseRole` (دور الحساب الأساسي الذي لا يتغير)، و`user.activeRole`، و`user.multiRoleEnabled`، و`user.grantedRoles`.
- `POST /api/me/active-role` — `{ role: customer|captain|admin|support|developer }` لحساب مُنح تعدد الأدوار صراحة فقط؛ يرفض غير الممنوح بـ`403 code: role_switch_not_granted`، ويحفظ `active_role` ويسجل `role_switched` في التدقيق. التبديل لكابتن ينشئ محفظة النقاط إن غابت ويجعل التحقق `pending` إن كان `not_required`، ولا يتجاوز التحقق أو قواعد السلامة/النوع.
- `POST /api/admin/users/:id/multi-role` — للإدارة فقط: `{ roles: [...], enabled?: boolean }` لمنح/إلغاء تعدد الأدوار مع إبقاء الدور الأساسي، وتسجيل `multi_role_granted|multi_role_revoked` في التدقيق. وضع `support` يقرأ المستخدمين/الطلبات/الشكاوى ويحل الشكاوى/النزاعات فقط دون مال أو أسرار؛ وضع `developer` يقرأ لوحة تقنية/تصدير/تدقيق/حالة مزودين دون قيم أسرار، وتعديله الوحيد إنشاء/تعديل/حذف الكوبونات؛ وضع `admin` كامل.
- `POST /api/me/consent` — `{ versions: { privacy, customerTerms|captainGuide } }`؛ يقبل النسخ الحالية فقط ويسجل الموافقة والتدقيق.
- `GET /api/me/complaints` — شكاوى صاحب الحساب مع `slaDueAt/firstResponseAt/slaState` (`on_time|due_soon|overdue|closed`)؛ الهدف التشغيلي 72 ساعة.
- `GET /api/me/export` — تنزيل JSON لبيانات صاحب الحساب والموافقات والطلبات والشكاوى والعناوين/الركاب المحفوظين والسجل المالي وبيانات مستندات الكابتن الوصفية فقط؛ لا يتضمن صور المستندات.
- `POST /api/me/delete-account` — `{ confirmation: "حذف حسابي" }` للعميل/الكابتن فقط؛ يرفض أثناء طلب نشط/نزاع، ويحذف الجلسات والهويات المرتبطة والعناوين والركاب وصور المستندات والإشعارات ويخفي هوية الحساب، مع بقاء سجلات الطلبات والمال والتدقيق اللازمة.
- `GET|POST /api/me/documents` و`DELETE /api/me/documents/:id` — مستندات الكابتن الأربعة. الرفع لا يعمل إلا عند `CAPTAIN_DOCUMENT_UPLOADS_ENABLED=1` في بيئة الخادم؛ الصور JPG/PNG/WebP حتى 2MB مع فحص المحتوى وSHA-256، ولا تظهر الصورة للعميل.
- `GET /api/me/notifications?unread=1` و`POST /api/me/notifications/:id/read` و`POST /api/me/notifications/read-all` — مركز إشعارات صاحب الحساب فقط.
- `POST|PATCH /api/me/phone` — `{ phone }` لإكمال رقم الهاتف بعد تسجيل Google قبل نشر طلب أو إرسال تحقق كابتن. تغيير الرقم يلغي توثيقه السابق.
- `POST /api/me/phone/verification/start` — ينشئ challenge مصري E.164 بحالة `pending_provider`؛ لا يدّعي إرسال OTP قبل adapter فعلي.
- `POST /api/me/phone/verification/verify` — `{ challengeId, code }`؛ يرفض بـ`409 verification_not_sent` إذا لم يُرسل رمز فعليًا.
- `POST /api/me/push-devices` و`DELETE /api/me/push-devices/:id` — تسجيل/تعطيل جهاز FCM دون إعادة token في الرد.
- `POST /api/me/verification` — كابتن فقط؛ يحفظ `documentReference?` ويعيد الحالة إلى `pending` ويمسح ملاحظة المراجعة السابقة.
- `GET|POST /api/me/passengers` و`DELETE /api/me/passengers/:id` — ركاب محفوظون لصاحب الحساب فقط (والإدارة للاطلاع): `{ name, relationship: self|son|daughter|husband|wife|relative|other, gender: male|female, phone? }`.

## الطلبات والمزاد

- `POST /api/orders` — عميل فقط.
  - شراء/توصيل: `type: purchase|pickup_delivery`, `placeName`, `pickupAddress`, `dropoffAddress`, `details`, `purchaseEstimate`, `proposedFare`, واختياريًا `recipientName`, `recipientPhone` عند الحجز لشخص آخر دون قاعدة نوع.
  - مشوار: `type: ride`, `pickupAddress` (الركوب), `dropoffAddress` (الوجهة), `vehicleType: taxi|private_car|microbus|motorcycle`, `passengerCount` ضمن سعة المركبة, `vehiclePreference: standard|comfort|family`, `stops?`, `proposedFare`. يمكن إعلان الراكب الفعلي بـ`passengerGender`, `passengerRelationship`, `passengerName?`, `passengerPhone?` أو اختيار `savedPassengerId`. الموتسيكل راكب واحد ويتطلب `passengerGender` صريحًا، ويكون لنفس النوع فقط في الاتجاهين ويتجاوز `preferredCaptainGender`. قيمة المشتريات تُتجاهل وتُحفظ صفرًا؛ الإجمالي هو الأجرة فقط.
  - الخادم يرفض أجرة أقل من 30 ويتجاهل أي رسوم/أجرة نهائية يرسلها العميل.
- `GET /api/orders/mine`
- `GET /api/orders/open?lat=&lng=` — كابتن موثق فقط. المشاوير لا تظهر إلا لكابتن لديه نوع سيارة ورقم لوحة مسجلان.
- `GET /api/orders/:id`
- `POST /api/orders/:id/offers` — `{ kind: accept|negotiate, fare?, idempotencyKey }`. القبول المباشر لا يستهلك نقطة؛ التفاوض يستهلك نقطة واحدة عند أول إرسال فعلي فقط.
- `POST /api/orders/:id/accept-offer` — عميل الطلب فقط؛ يثبت الكابتن والأجرة.
- `POST /api/orders/:id/reject-offer`
- `POST /api/orders/:id/transition` — مراحل الكابتن: `en_route_pickup`, `arrived_pickup`, `en_route_customer`, `delivered`. في المشوار تضاف `purchased_or_received` بمعنى ركوب العميل بعد `arrived_pickup` وقبل `en_route_customer`.
- `POST /api/orders/:id/purchase` — لا ينطبق على المشاوير (`422`). — `{ actualPurchaseAmount, invoiceData?, substituteText? }`. الزيادة أو البديل يفتحان موافقة العميل.
- `POST /api/orders/:id/price-approval` — `{ approved: boolean }`
- `POST /api/orders/:id/confirm-receipt` أو `/delivery-code` — صاحب الطلب فقط، `{ action: display|renew|support }` (الافتراضي `display`). لا يكمل الطلب أبدًا؛ يعرض كود تأكيد من 4 أرقام لصاحب الطلب، أو يجدد الكود فيبطل القديم، أو يفتح مراجعة دعم ويجمّد الكود. الكود صالح 30 دقيقة.
- `POST /api/orders/:id/delivery-code-verify` — الكابتن المسند فقط، `{ code }`. عند صحة الكود يُستهلك مرة واحدة ويكمل الطلب وتُحسب الرسوم/الإعفاء/رصيد الكوبون مرة واحدة. خمس محاولات خاطئة تقفل الكود وتلزم مراجعة الدعم؛ النزاع أو الإلغاء يجمّد الكود. لا يظهر الكود الصريح للكابتن أو في التدقيق/الإشعارات.
- `POST /api/orders/:id/cancel`
- `POST /api/orders/:id/dispute`
- `POST /api/orders/:id/rating` — بعد الاكتمال فقط ومرة واحدة لكل طرف.
- `POST /api/orders/:id/complaint` — `{ category: theft|fraud|safety|damage|delay|no_show|abuse|payment|quality|other, details }`؛ ينشئ شكوى وواقعة ثقة `reported` ويرجع `trustIncidentId`. لا أثر على الثقة قبل إثبات الإدارة.

## نقاط الكابتن

- `GET /api/captain/points`
- `POST /api/captain/points/purchase` — `{ points, idempotencyKey? }` أو ترويسة `Idempotency-Key`، السعر 5 جنيهات للنقطة، والحالة `pending` مع `checkout.status` إما `pending_provider` أو `pending_manual_review` حتى webhook موقّع مطابق أو تأكيد إدارة.
- `POST /api/webhooks/payment/:provider` — HMAC على raw body مع timestamp، وidempotency على `(provider,event_id)`؛ راجع `docs/PROVIDERS.md`.

## الكوبونات

- `GET /api/me/coupons` — رصيد أجرة العميل/الكابتن، الطلبات المعفاة، وسجل الكوبونات المفعّلة.
- `POST /api/me/coupons/redeem` — `{ code }` للعميل أو الكابتن حسب جمهور الكوبون وحدوده وتاريخه. المكافأة: `fee_exempt_orders` أو `negotiation_points` أو `fare_credit`. رصيد الأجرة تتحمله المنصة، يُخصم من رصيد العميل عند اكتمال الطلب فقط، ولا ينقص أجرة الكابتن أو رسوم المنصة؛ يظهر في `fareCreditApplied` و`customerDueTotal` وسجل المال.
- `GET|POST /api/admin/coupons` و`PATCH|DELETE /api/admin/coupons/:id` — إنشاء/تحديد/تعديل/حذف الكوبونات للمدير والمطور فقط؛ خدمة العملاء ممنوعة ولا ترى الكوبونات في اللوحة. الحقول: `code,title,audience(customer|captain|both),rewardType,amount,maxRedemptions?,perUserLimit,startsAt?,expiresAt?,active`. كل إنشاء/تعديل/حذف/استرداد مدقق؛ الكوبون المستخدم يُعطّل بدل حذفه حفاظًا على السجل.

## الإدارة

- `GET /api/admin/dashboard` — يشمل مؤشرات النزاعات ومراجعة التحقق والاحتيال، و`stats.overdueComplaints` وشكاوى مرتبة بمهلة SLA، وقائمة `captainDocuments` الوصفية دون صور، و`stats.openTrustIncidents` و`stats.probationUsers` وقائمة `trustIncidents`.
- `GET /api/admin/documents/:id` — عرض صورة مستند للإدارة فقط مع تدقيق كل عرض.
- `POST /api/admin/documents/:id/review` — `{ status: approved|rejected, note? }`؛ الرفض يتطلب سببًا ويُبلَّغ الكابتن.
- `POST /api/admin/users/:id/verify|reject-verification|request-verification-changes|suspend|activate|lift-order-suspension` — قرارات التحقق من `pending` فقط؛ الرفض/طلب التعديل يتطلبان `note` ويُبلَّغ الكابتن.
- `POST /api/admin/point-purchases/:id/confirm|reject` — بديل يدوي مدقق؛ التأكيد لا يضيف النقاط مرتين.
- `POST /api/admin/users/:id/phone-verification/confirm|reject` — بديل يدوي لتوثيق الهاتف، يتطلب `note`.
- `POST /api/admin/fee-tiers` — إضافة شريحة غير متداخلة، خصوصًا فوق 200 جنيه.
- `POST /api/admin/fee-tiers/:id/deactivate` — تعطيل شريحة مع تدقيق؛ الأجور داخلها تحتاج بديلًا قبل قبول عروضها.
- `POST /api/admin/incidents` — إنشاء واقعة ثقة إدارية `{ userId, type, severity, details, orderId?, evidenceNote?, decision?: proven, note? }`.
- `POST /api/admin/incidents/:id/review` — `{ decision: under_review|proven|rejected|resolved, note, type?, severity?, restriction?, probationDays?, pauseDays? }`؛ القرارات النهائية تتطلب `note`. الإثبات يطبق متابعة/قيدًا متناسبًا ويزامن الشكوى المرتبطة.
- `POST /api/admin/users/:id/lift-trust-probation` — رفع متابعة الثقة بسبب `note` مكتوب ومدقق.
- `POST /api/admin/complaints/:id/status` — `{ status, note?, outcome?: resume|cancel }`. الحالات النهائية تتطلب `note`؛ نزاع الطلب يعود لحالته قبل النزاع عند `resume` أو يُلغى عند `cancel`، ويُبلَّغ الطرفان.
- `GET /api/admin/export/orders|users|ledger|complaints.csv` — تصدير CSV إداري محدود ومدقق، مع حماية من صيغ جداول البيانات.

## حدود المعدل والطلبات

- ردود API تحمل `X-Request-Id`؛ أرسله في تقارير الأعطال دون بيانات حساسة.
- حدود منفصلة للتسجيل والدخول وGoogle وإنشاء الطلبات والعروض وشراء النقاط والتحقق من الهاتف وwebhooks وبحث الأماكن والإدارة.
- عند التجاوز يرجع `429` مع `code: rate_limited` و`Retry-After` وترويسات `X-RateLimit-*`.
- حدود Worker داخل الذاكرة هي حماية إضافية فقط؛ حد الإنتاج العالمي يكون بقواعد Cloudflare WAF/Rate Limiting.

## أخطاء مهمة

- `402` عند انتهاء نقاط التفاوض.
- `409` عند تكرار عرض قائم أو تقييم أو انتقال مرحلة غير صالح.
- `422` عند أجرة أقل من 30 أو أجرة فوق 200 دون شريحة رسوم إدارية.
- `409` مع `code: account_exists` عند محاولة Google ببريد حساب قائم غير مرتبط.
- `403` عند تقديم كابتن غير موثق عرضًا، أو كابتن بلا سيارة/لوحة على مشوار.
- `403` مع `code: trust_orders_paused` أثناء إيقاف طلبات بعد واقعة خطيرة مثبتة، و`code: trust_limited_value` عند تجاوز حد مشتريات 500 جنيه أثناء المتابعة المتوسطة.

## صفحات عامة

- `/privacy` — سياسة الخصوصية.
- `/customer-terms` — بنود العملاء (تشمل المشاوير).
- `/captain-guide` — دليل الكباتن (يشمل المشاوير والترخيص والتأمين).

## Saved addresses, recent places, pins
- `GET/POST /api/me/addresses`, `POST /api/me/addresses/:id/default`, `DELETE /api/me/addresses/:id` (customer, owner-only, max 20, one default).
- `GET /api/me/recent-places?limit=8` — only from the customer's real non-cancelled orders.
- Coordinates require `pickupPinConfirmed`/`dropoffPinConfirmed`; `0,0` and out-of-range rejected.
- `distanceKm`/`distanceFromCaptainKm` are straight-line estimates only, never road distance or ETA.
- `GET /api/places/search?q=&lat=&lng=` optional bias; failure returns manual fallback, never fake places.
