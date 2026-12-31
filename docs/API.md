# API — كابتن انجوبيا

كل الردود JSON. المصادقة إما Cookie آمن `__Host-ingobia_session` على HTTPS (الاسم القديم `ingobia_session` يُقرأ للترحيل ويُستخدم فقط في التطوير المحلي HTTP) أو `Authorization: Bearer <token>` لتطبيق Android. الجلسة 7 أيام خمول (تنزلق مع النشاط) وبحد أقصى مطلق 30 يومًا من الإنشاء؛ الدور الفعّال محفوظ لكل جلسة على حدة، وتبديل الدور يُدوّر الـtoken ويُلغي القديم (الرد يحمل `token` الجديد ويجب اعتماده)، وإلغاء أدوار أو إيقاف الحساب يحذف كل جلساته. CORS لأصول صريحة فقط (`https://ingobia.pages.dev` و`https://localhost`/`capacitor://localhost` لـCapacitor، وأي أصل إضافي بعينه في `CORS_ALLOWED_ORIGINS` دون wildcard أو نطاقات معاينة)، وأي طلب تعديل من متصفح بأصل غير مسموح يُرفض `403 code: origin_not_allowed` (طلبات Android بلا Origin وwebhooks الدفع الموقعة مستثناة).

## عام

- `GET /api/readiness` — جاهزية قاعدة البيانات ومخطط 0019 و`deliveryCodeConfigured` كقيمة منطقية فقط؛ `503` عند نقص المخطط.
- `GET /api/health` — حالة API وقاعدة البيانات والإصدار و`requestId`؛ يرجع `503` عند تعذر قاعدة البيانات.
- `GET /api/version` — نفس بيانات الإصدار/الصحة لفحوص النشر والمراقبة.
- `GET /api/config` — حدود الأجرة والنقاط وشرائح الرسوم وحالة مزودي الخرائط/الدفع/الإشعارات دون أسرار، و`androidApp` بأحدث `latestVersionCode/latestVersionName/downloadUrl` لتنبيه تحديث APK، و`trust` بحدود الثقة (`newUserCompletedOrders: 3`, `limitedPurchaseEgp: 500`, `purchasedPointsExcluded: true`)، و`deliveryCodeConfigured` (boolean فقط، دون قيمة السر).
- `GET /api/rankings/captains` — أفضل 100 بعد 50 طلبًا فعّالًا موثقًا (`effectiveCompletedOrders`؛ تكرار نفس العميل بعد أول 3 طلبات بوزن 0.25، فلا تكفي 50 طلبًا خامًا مع عميل واحد)؛ يرجع `minimumEffectiveCompletedOrders: 50`؛ كل صف يشمل `trust` والشارات دون بريد/هاتف/كود دعوة/إعفاءات.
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
- `POST /api/me/active-role` — `{ role: customer|captain|admin|support|developer }` لحساب مُنح تعدد الأدوار صراحة فقط؛ يرفض غير الممنوح بـ`403 code: role_switch_not_granted`، ويحفظ الدور في الجلسة الحالية فقط، ويُدوّر token الجلسة (القديم يموت فورًا والرد يحمل `token` الجديد) مع بقاء الحد المطلق 30 يومًا من إنشاء الجلسة الأصلي، ويسجل `role_switched` في التدقيق. جلسات الأجهزة الأخرى تحتفظ بدورها. التبديل لكابتن ينشئ محفظة النقاط إن غابت ويجعل التحقق `pending` إن كان `not_required`، ولا يتجاوز التحقق أو قواعد السلامة/النوع.
- `POST /api/admin/users/:id/multi-role` — للإدارة فقط: `{ roles: [...], enabled?: boolean }` لمنح/إلغاء تعدد الأدوار مع إبقاء الدور الأساسي، وتسجيل `multi_role_granted|multi_role_revoked` في التدقيق. وضع `support` يقرأ المستخدمين/الطلبات/الشكاوى ويحل الشكاوى/النزاعات فقط دون مال أو أسرار؛ وضع `developer` يقرأ لوحة تقنية/تصدير/تدقيق/حالة مزودين دون قيم أسرار، وتعديله الوحيد إنشاء/تعديل/حذف الكوبونات؛ وضع `admin` كامل.
- `POST /api/me/consent` — `{ versions: { privacy, customerTerms|captainGuide } }`؛ يقبل النسخ الحالية فقط ويسجل الموافقة والتدقيق.
- `GET /api/me/complaints` — شكاوى صاحب الحساب مع `slaDueAt/firstResponseAt/slaState` (`on_time|due_soon|overdue|closed`)؛ الهدف التشغيلي 72 ساعة.
- `GET /api/me/export` — تنزيل JSON كامل (`Cache-Control: no-store`) لبيانات صاحب الحساب: الحساب والأرصدة والموافقات والطلبات والعروض والشكاوى والتقييمات ووقائع الثقة والإشعارات وتسليماتها والعناوين/الركاب والسجل المالي والكوبونات وبيانات مستندات الكابتن الوصفية والهويات المرتبطة والجلسات (تواريخ فقط) ومشتريات النقاط واستخدام التفاوض والإحالات والمخالفات وأكواد التسليم (حالة فقط) وأجهزة الإشعار (بيانات وصفية) وسجل تدقيق صاحب الحساب. الخادم يجمع كل الصفحات داخليًا (1000/صفحة) ويرجع `exportMeta.complete=true/truncated=false/counts`. لا يتضمن صور المستندات أو بيانات الطرف الآخر الشخصية (اسم/هاتف/لوحة/معرّف) أو كلمات المرور أو tokens الجلسات/الإشعارات أو قيم/بصمات أكواد التسليم أو مراجع الدفع.
- `POST /api/me/delete-account` — `{ confirmation: "حذف حسابي" }` للعميل/الكابتن فقط؛ يرفض `409` مع `code/blockers[]` عند طلب نشط (`active_order`) أو شكوى مفتوحة (`open_complaint`) أو شراء نقاط معلق (`pending_point_purchase`) أو رصيد/نقاط/إعفاءات موجبة (`positive_balance`). عند السماح يحذف بترتيب FK: تسليمات الإشعارات أولًا ثم الإشعارات والأجهزة والجلسات والهويات المرتبطة والعناوين والركاب وصور المستندات، ويخفي هوية الحساب، مع بقاء سجلات الطلبات والمال والتدقيق اللازمة. مدد الاحتفاظ المقترحة في `docs/DATA-RETENTION-PROPOSALS.md` مقترحات للمراجعة القانونية وليست سياسة معتمدة.
- `GET|POST /api/me/documents` و`DELETE /api/me/documents/:id` — مستندات الكابتن الأربعة المطلوبة لكل وسيلة (بطاقة، رخصة قيادة، رخصة وسيلة، صورة وسيلة؛ الوسيلة غير المعروفة تأخذ الأربعة احتياطيًا). الرفع لا يعمل إلا عند `CAPTAIN_DOCUMENT_UPLOADS_ENABLED=1`؛ الصور JPG/PNG/WebP حتى 2MB مع فحص بنية الصورة وأبعادها (300×200 حد أدنى، 8000 بكسل/20MP حد أقصى) وSHA-256، وحد 12 رفعًا/ساعة و24 مستندًا محفوظًا/16MB للكابتن. رفع نسخة جديدة من نفس النوع يجعل القديمة `superseded` ويعيد الحساب إلى `pending` حتى مراجعة الجديدة؛ حذف مستند مقبول/قيد المراجعة يعيد الحساب إلى `pending` أيضًا. الرد يشمل `requiredDocuments/missingDocuments/documentStatuses/documentsComplete`. لا تظهر الصورة للعميل. التخزين الحالي data URL داخل قاعدة البيانات للتجربة فقط؛ مقترح R2 والتشفير في `docs/CAPTAIN-DOCUMENT-STORAGE-PROPOSAL.md` غير منفذ.
- `GET /api/me/notifications?unread=1` و`POST /api/me/notifications/:id/read` و`POST /api/me/notifications/read-all` — مركز إشعارات صاحب الحساب فقط.
- `POST|PATCH /api/me/phone` — `{ phone }` لإكمال رقم الهاتف بعد تسجيل Google قبل نشر طلب أو إرسال تحقق كابتن. تغيير الرقم يلغي توثيقه السابق.
- `POST /api/me/phone/verification/start` — ينشئ challenge مصري E.164 بحالة `pending_provider`؛ لا يدّعي إرسال OTP قبل adapter فعلي.
- `POST /api/me/phone/verification/verify` — `{ challengeId, code }`؛ يرفض بـ`409 verification_not_sent` إذا لم يُرسل رمز فعليًا.
- `POST /api/me/push-devices` و`POST /api/me/push-devices/unregister` و`DELETE /api/me/push-devices/:id` — تسجيل/إلغاء جهاز FCM دون إعادة token في الرد. إعادة ربط نفس token بحساب آخر تلغي pending الحساب السابق؛ الخروج مع `pushToken` يعطل الجهاز ويلغي pending.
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
- `POST /api/orders/:id/confirm-receipt` أو `/delivery-code` — صاحب الطلب فقط، `{ action: display|renew|support }` (الافتراضي `display`). لا يكمل الطلب أبدًا؛ يعرض كود تأكيد من 4 أرقام لصاحب الطلب، أو يجدد الكود فيبطل القديم، أو يفتح مراجعة دعم ويجمّد الكود. الكود صالح 30 دقيقة. في الإنتاج يلزم سر `DELIVERY_CODE_SECRET` بقيمة قوية لا تقل عن 16 حرفًا في مخزن الأسرار؛ غيابه أو قصره يوقف إنشاء/عرض/تجديد/تحقق الكود بخطأ `503` وكود `delivery_code_secret_not_configured` وحقل `config: DELIVERY_CODE_SECRET` (إغلاق آمن، دون بديل من `SESSION_SECRET`)، وتبقى مراجعة الدعم متاحة. البديل بدون سر للمحلي/الاختبار فقط (`ENVIRONMENT=development|dev|test|local` في Worker).
- `POST /api/orders/:id/delivery-code-verify` — الكابتن المسند فقط، `{ code }`. عند صحة الكود يُستهلك مرة واحدة ويكمل الطلب في Worker داخل batch ذري واحد (استهلاك الكود + الإكمال + خصم الإعفاء/رصيد الأجرة + سجل المال + التدقيق + الإشعارات) فلا يوجد طلب مكتمل بلا سجل مال؛ فشل الـbatch يترك الطلب `delivered` والكود فعّالًا لإعادة المحاولة، وإعادة التحقق على طلب مكتمل ينقصه سجل المال تصلح السجل من حقول الطلب دون خصم الأرصدة مرة ثانية وترجع `duplicatePrevented: true`. خمس محاولات خاطئة تقفل الكود وتلزم مراجعة الدعم؛ النزاع أو الإلغاء يجمّد الكود. لا يظهر الكود الصريح للكابتن أو في التدقيق/الإشعارات.
- `POST /api/orders/:id/cancel`
- `POST /api/orders/:id/dispute`
- `POST /api/orders/:id/rating` — بعد الاكتمال فقط ومرة واحدة لكل طرف.
- `POST /api/orders/:id/complaint` — `{ category: theft|fraud|safety|damage|delay|no_show|abuse|payment|quality|other, details }`؛ ينشئ شكوى وواقعة ثقة `reported` ويرجع `trustIncidentId`. لا أثر على الثقة قبل إثبات الإدارة.

## نقاط الكابتن

- `GET /api/captain/points`
- `POST /api/captain/points/purchase` — `{ points, idempotencyKey, paymentReference? }` أو ترويسة `Idempotency-Key`؛ المفتاح إلزامي (8–160 حرفًا آمنًا) وإعادة نفس المفتاح/الطلب ترجع نفس الشراء، واستخدامه لطلب مختلف `409`. السعر 5 جنيهات للنقطة، والحساب النشط فقط، والطلب `pending` لمدة 24 ساعة ثم `expired`، مع `checkout.status` إما `pending_provider` أو `pending_manual_review`. لا نقاط قبل webhook موقّع مطابق أو تأكيد إدارة.
- `POST /api/webhooks/payment/:provider` — HMAC على raw body مع timestamp، وidempotency على `(provider,event_id)`. يلزم تطابق `provider` و`providerCheckoutId` المحفوظ والمبلغ والعملة؛ أي اختلاف `rejected_mismatch` بلا نقاط. الحالات المدعومة `confirmed/failed/expired/rejected/disputed/refunded/pending`؛ راجع `docs/PROVIDERS.md`.

## الكوبونات

- `GET /api/me/coupons` — رصيد أجرة العميل/الكابتن، الطلبات المعفاة، وسجل الكوبونات المفعّلة.
- `POST /api/me/coupons/redeem` — `{ code, idempotencyKey? }` أو هيدر `Idempotency-Key` للعميل أو الكابتن حسب جمهور الكوبون وحدوده وتاريخه. إعادة نفس المفتاح مع نفس الكوبون ترجع نفس `redemptionId` مع `duplicatePrevented: true` دون منح المكافأة ثانية (حتى مع التزامن)؛ نفس المفتاح مع كوبون مختلف يرجع `409 idempotency_key_conflict`. المكافأة: `fee_exempt_orders` أو `negotiation_points` أو `fare_credit`. رصيد الأجرة تتحمله المنصة، يُخصم من رصيد العميل عند اكتمال الطلب فقط، ولا ينقص أجرة الكابتن أو رسوم المنصة؛ يظهر في `fareCreditApplied` و`customerDueTotal` وسجل المال.
- `GET|POST /api/admin/coupons` و`PATCH|DELETE /api/admin/coupons/:id` — إنشاء/تحديد/تعديل/حذف الكوبونات للمدير والمطور فقط؛ خدمة العملاء ممنوعة ولا ترى الكوبونات في اللوحة. الحقول: `code,title,audience(customer|captain|both),rewardType,amount,maxRedemptions?,perUserLimit,startsAt?,expiresAt?,active`. كل إنشاء/تعديل/حذف/استرداد مدقق؛ الكوبون المستخدم يُعطّل بدل حذفه حفاظًا على السجل.

## الإدارة

- `GET /api/admin/dashboard` — يشمل مؤشرات النزاعات ومراجعة التحقق والاحتيال، و`stats.overdueComplaints` وشكاوى مرتبة بمهلة SLA، وقائمة `captainDocuments` الوصفية دون صور، و`stats.openTrustIncidents` و`stats.probationUsers` وقائمة `trustIncidents`.
- `GET /api/admin/documents/:id` — عرض صورة مستند للإدارة فقط مع تدقيق كل عرض؛ ممنوع على صاحب المستند نفسه حتى لو كان مديرًا (`403 self_review_forbidden`).
- `POST /api/admin/documents/:id/review` — `{ status: approved|rejected, note?, expiresAt? }` للمستند `pending` فقط؛ الرفض يتطلب سببًا، و`expiresAt` عند القبول يجب أن يكون مستقبليًا، وكل قرار مدقق ويُبلَّغ الكابتن. المستند المنتهي يتحول إلى `expired` ويعيد حسابًا موثقًا إلى `pending`.
- `POST /api/admin/users/:id/verify|reject-verification|request-verification-changes|suspend|activate|lift-order-suspension` — قرارات التحقق من `pending` فقط وممنوعة على الحساب نفسه؛ `verify` يتطلب قبول كل المستندات المطلوبة دون انتهاء، وإلا `409 captain_documents_incomplete` مع `missingDocuments/documentStatuses`. الرفض/طلب التعديل يتطلبان `note` ويُبلَّغ الكابتن.
- `POST /api/admin/point-purchases/:id/confirm|reject|fail|expire|refund|dispute` — بديل يدوي مدقق دون مزود. التأكيد والاسترداد يتطلبان `transferReference` فريدًا (والمطابق لمرجع الكابتن إن سجّله)، والرفض/الفشل/النزاع/الاسترداد يتطلب `note`. ممنوع على صاحب الشراء مراجعة شرائه بنفسه حتى لو متعدد الأدوار (`403 self_purchase_review_forbidden`)، ولا تُضاف نقاط لحساب غير نشط. التأكيد في Worker batch ذري واحد (claim+محفظة+ledger+تدقيق+إشعار/outbox) فلا إضافة مزدوجة ولا حالة مؤكدة بلا سجل. الاسترداد يخصم النقاط ويسجل ledger سالبًا؛ إن استُخدمت النقاط يتحول إلى `disputed` بدل رصيد سالب.
- `POST /api/admin/users/:id/phone-verification/confirm|reject` — بديل يدوي لتوثيق الهاتف، يتطلب `note`.
- `POST /api/admin/fee-tiers` — إضافة شريحة غير متداخلة، خصوصًا فوق 200 جنيه.
- `POST /api/admin/fee-tiers/:id/deactivate` — تعطيل شريحة مع تدقيق؛ الأجور داخلها تحتاج بديلًا قبل قبول عروضها.
- `POST /api/admin/incidents` — إنشاء واقعة ثقة إدارية `{ userId, type, severity, details, orderId?, evidenceNote?, decision?: proven, note? }`.
- `POST /api/admin/incidents/:id/review` — `{ decision: under_review|proven|rejected|resolved, note, type?, severity?, restriction?, probationDays?, pauseDays? }`؛ القرارات النهائية تتطلب `note`. الإثبات يطبق متابعة/قيدًا متناسبًا ويزامن الشكوى المرتبطة.
- `POST /api/admin/users/:id/lift-trust-probation` — رفع متابعة الثقة بسبب `note` مكتوب ومدقق.
- `POST /api/admin/complaints/:id/status` — `{ status, note?, outcome?: resume|cancel }`. الحالات النهائية تتطلب `note`؛ نزاع الطلب يعود لحالته قبل النزاع عند `resume` أو يُلغى عند `cancel`، ويُبلَّغ الطرفان.
- `GET /api/admin/export/orders|users|ledger|complaints.csv` — تصدير CSV إداري فقط، محدود ومدقق، `Cache-Control: no-store` في Node وWorker، مع حماية من صيغ جداول البيانات حتى بعد مسافات/تاب/رموز تحكم قبل `= + - @`.

## حدود المعدل والطلبات

- ردود API تحمل `X-Request-Id`؛ أرسله في تقارير الأعطال دون بيانات حساسة.
- حدود منفصلة للتسجيل والدخول وGoogle وإنشاء الطلبات والعروض وشراء النقاط والتحقق من الهاتف وwebhooks وبحث الأماكن والإدارة، إضافة إلى تفعيل الكوبونات (10/15 دقيقة لكل مستخدم)، إنشاء الشكاوى/النزاعات/مراجعة دعم التسليم (10/ساعة لكل مستخدم+طلب)، تسجيل/إلغاء أجهزة FCM (30/ساعة لكل مستخدم+جهاز)، التصدير الشخصي (5/ساعة)، وتصدير CSV الإداري (10/ساعة لكل مدير+مجموعة بيانات).
- العدّادات دائمة في SQLite/D1 (`rate_limit_counters`، migration `0018_rate_limits.sql`) بنافذة ثابتة وزيادة ذرية، فلا تضيع مع إعادة تشغيل العملية أو تغيّر Worker isolate. المفاتيح مركّبة ومهشّمة SHA-256: بُعد الموضوع (مستخدم/هوية/مزود/مستخدم+طلب/مستخدم+جهاز) يُفرض وحده فلا يلغيه تغيير الشبكة، وبُعد الموضوع+الشبكة يُفرض أيضًا؛ الباكتات المجهولة شبكية فقط. لا يُخزَّن IP أو موضوع خام.
- لا تُوثق ترويسات forwarded أبدًا: Node يستخدم عنوان مقبس الاتصال فقط، وWorker يستخدم `CF-Connecting-IP` فقط دون fallback إلى `X-Forwarded-For`، ولا يوجد وضع trusted-proxy (يشمل أمن الكوكي/HSTS في Node). تنظيف الصفوف المنتهية محدود (100 صف كحد أقصى في كل استدعاء) ولا يمس العدّادات النشطة أبدًا.
- عند التجاوز يرجع `429` مع `code: rate_limited` و`Retry-After` وترويسات `X-RateLimit-*`. قواعد Cloudflare WAF/Rate Limiting تبقى طبقة إضافية للإنتاج، لا بديلًا عن عدّادات D1.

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

## Persistent sessions, capabilities, support chat, accounting (2026-12-31)
- Auth responses include `token` + rotating `refreshToken`; cookies `__Host-ingobia_session` + `__Host-ingobia_refresh` (HttpOnly, SameSite=Lax, 180-day absolute device session, 30-day sliding access). `POST /api/auth/refresh` rotates both; reuse of a rotated-out refresh token revokes the whole session family. Access idle expiry alone never kills the device session. `GET /api/me/sessions`, `DELETE /api/me/sessions/:id`, `POST /api/me/sessions/revoke-others`.
- Granular capabilities (`capabilities` on public user): catalog covers dashboard/users/mode/ban/sessions/verification/documents/orders/complaints/support/accounting/fees/points/coupons/referrals/trust/rank/notifications/exports/audit/settings/capabilities/system. Developer = all; admin = all except capabilities/system/settings manage by default; support = dashboard, limited users/orders, complaints, full support chat, notifications. `GET /api/admin/power/overview`; `POST /api/admin/power/capabilities` (developer/capabilities.manage; role or user subject, reason, optional expiry, immediate effect). Support can never create/edit coupons, even via grant. Final complaint/trust decisions need `trust.manage`.
- User power: `POST /api/admin/power/users/:id/action` with `mode|ban|close|reactivate|revoke_sessions|force_profile`, reason required, ban `durationHours` or `permanent`, auto-reactivation after timed ban, sessions revoked on ban/close, developer accounts protected from ban/close by others, captain mode still needs verification for orders.
- Support chat: `GET/POST /api/support/threads`, `GET /api/support/threads/:id`, `POST .../messages` (`internal:true` staff-only notes), `.../claim`, `.../transfer`, `.../status`, `.../read`; unread counts, SLA due (24h), first response, canned replies, notifications/FCM outbox, rate limit 60/hour/user.
- Support chat security: support agents see/act only on unassigned or own-assigned threads (colleague-assigned threads are hidden from their inbox and every direct action returns `403 support_thread_forbidden`); admin/developer keep full oversight; the thread owner always keeps access. Claim is conditional (race loser gets `409 support_thread_assigned`). Order context in chat is always the minimal `supportOrderView` for staff (id/type/status/fares/fee/dates only — no party ids, names, phones, addresses or details), even for admin/developer with `orders.view`; messages expose `mine`+role, never sender ids; owners never receive assignee identity. Attached orders must belong to the thread owner.
- Support message length is 4000 chars in UI (`maxlength`) and server alike; over-limit returns `422 support_message_too_long` (subject >140: `422 support_subject_too_long`) — never silently truncated. Closed threads: public replies (owner or staff) return `409 support_thread_closed` and never silently reopen; staff reopen explicitly via `.../status`. Internal notes remain allowed after close for the audit trail, do not reopen, do not notify the owner, and stay invisible to the owner.
- Support notifications are generic («محادثة دعم جديدة» / «رد من خدمة العملاء» + «افتح محادثة خدمة العملاء لعرض التفاصيل.») — subject/message content never enters notification title/body (FCM payload already generic). New unassigned threads notify staff; proactive assigned threads notify only the owner.
- Account export includes `supportThreads` (own threads with non-internal messages, direction/role only) and `supportMessagesSent` (messages authored in others' threads, no owner/subject); others' internal notes and staff/owner identities are excluded. Account deletion is blocked by an open support thread (`409 open_support_thread`); on deletion own threads/messages are deleted, messages authored elsewhere are anonymized, and assigned threads are unassigned. Worker support writes (thread/message/claim/transfer/status/appeal) are single D1 batches including audit + notification/outbox, with conditional guards re-checking assignment/status inside the batch.
- Accounting: `GET /api/admin/power/accounting` (by type, daily/monthly, balances, platform fees, fee adjustments, fare credits, point purchases/refunds, coupon costs), `POST /api/admin/power/accounting/adjustments` (reason + idempotency, immutable ledger, corrections as new entries), `GET /api/admin/power/accounting/export.csv` (capability + audit).
- Fee exemptions/adjustments: `POST /api/admin/power/fee-exemptions` kinds `orders|time|percent|fixed` with expiry/reason/idempotency, applied at order completion with ledger entry; `POST .../:id/revoke`; `POST /api/admin/power/orders/:id/fee-adjustment` modes `waive|reduce|refund|percent|fixed` with reason + idempotency. Migration `0019_power_support_accounting.sql`. An `orders` grant lives only in `fee_exemptions.orders_remaining` (it is not also added to `users.fee_exempt_orders`, which remains the referral/coupon counter; displayed `feeExemptOrders` is the sum). `captain_net_fare` is already fare minus charged fee, so `platform_fee`/`fee_exemption_applied` ledger rows are explanatory breakdowns excluded from accounting balances, daily/monthly/total and user statement balance; fee reductions/refunds still credit the captain once.
- Support power (Ahmed 2026-12-31 11:23): support defaults add `users.ban`, `orders.manage`, `fees.adjust`, `support.contact`, `support.escalate`. Proactive contact via `POST /api/support/threads {userId,...}`; order actions `POST /api/admin/power/orders/:id/action` (`cancel|reassign|escalate|refund_fee`). Support fee discount hard-capped at 50% server-side (`403 support_fee_discount_limit` above), mandatory `managerNote` (`422 manager_note_required`) notified to admin/developer inbox + ledger/audit; >50% needs admin/developer.
- GPS/location (free, no card): device Geolocation API one-tap «استخدم موقعي الحالي» with permission/denied/timeout/manual fallback and accuracy display; reverse address via public OpenStreetMap Nominatim only on user tap, server-cached (rounded coords), global <=1 req/s guard, identifying User-Agent, attribution «© OpenStreetMap contributors», no bulk/autocomplete/continuous tracking. `GET /api/places/reverse?lat=&lng=` (auth, 30/hour/user). Nominatim public policy: max 1 request/second for the whole app, attribution + identification required, cache results; at scale self-host or switch provider. Android declares coarse+fine location permissions.
