# API — كابتن انجوبيا

كل الردود JSON. المصادقة إما Cookie آمن `ingobia_session` أو `Authorization: Bearer <token>` لتطبيق Android.

## عام

- `GET /api/health` — حالة API وقاعدة البيانات والإصدار و`requestId`؛ يرجع `503` عند تعذر قاعدة البيانات.
- `GET /api/version` — نفس بيانات الإصدار/الصحة لفحوص النشر والمراقبة.
- `GET /api/config` — حدود الأجرة والنقاط وشرائح الرسوم وحالة مزودي الخرائط/الدفع/الإشعارات دون أسرار.
- `GET /api/rankings/captains`
- `GET /api/rankings/customers`
- `GET /api/places/search?q=...` — بحث أماكن للمستخدم المسجل، مع بديل إدخال يدوي عند الفشل.

## الحساب

- `POST /api/auth/register` — `{ role: customer|captain, name, phone, email?, password, vehicleType?, vehiclePlate?, referralCode? }`
- `POST /api/auth/login` — `{ identifier, password }`
- `POST /api/auth/logout`
- `POST /api/auth/google` — `{ idToken, role: customer|captain, referralCode? }`. يتحقق الخادم من توقيع Firebase ID token ومصدره وجمهوره وانتهائه عبر Google JWKS، ولا يثق ببريد أو معرّف يرسله العميل وحده. مستخدم جديد يُنشأ عميلًا أو كابتنًا بانتظار التحقق؛ لا يمكن إنشاء إدارة عبر Google. إذا كان البريد مرتبطًا بحساب كلمة مرور غير مرتبط بـ Google يرجع `409` مع `code: account_exists` دون ربط تلقائي؛ يسجل المستخدم دخوله أولًا ثم يربط Google من حسابه. عند الربط أثناء تسجيل الدخول يبقى دور الحساب الحالي كما هو.
- `GET /api/me`
- `POST|PATCH /api/me/phone` — `{ phone }` لإكمال رقم الهاتف بعد تسجيل Google قبل نشر طلب أو إرسال تحقق كابتن.
- `POST /api/me/verification` — كابتن فقط.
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
- `POST /api/orders/:id/confirm-receipt` — يكمل الطلب ويحسب الرسوم مرة واحدة.
- `POST /api/orders/:id/cancel`
- `POST /api/orders/:id/dispute`
- `POST /api/orders/:id/rating` — بعد الاكتمال فقط ومرة واحدة لكل طرف.
- `POST /api/orders/:id/complaint`

## نقاط الكابتن

- `GET /api/captain/points`
- `POST /api/captain/points/purchase` — `{ points }`، السعر 5 جنيهات للنقطة، والحالة `pending` حتى تأكيد الدفع/الإدارة.

## الإدارة

- `GET /api/admin/dashboard`
- `POST /api/admin/users/:id/verify|suspend|activate`
- `POST /api/admin/point-purchases/:id/confirm|reject`
- `POST /api/admin/fee-tiers` — إضافة شريحة غير متداخلة، خصوصًا فوق 200 جنيه.
- `POST /api/admin/complaints/:id/status`

## حدود المعدل والطلبات

- ردود API تحمل `X-Request-Id`؛ أرسله في تقارير الأعطال دون بيانات حساسة.
- حدود منفصلة للتسجيل والدخول وGoogle وإنشاء الطلبات والعروض وشراء النقاط وبحث الأماكن والإدارة.
- عند التجاوز يرجع `429` مع `code: rate_limited` و`Retry-After` وترويسات `X-RateLimit-*`.
- حدود Worker داخل الذاكرة هي حماية إضافية فقط؛ حد الإنتاج العالمي يكون بقواعد Cloudflare WAF/Rate Limiting.

## أخطاء مهمة

- `402` عند انتهاء نقاط التفاوض.
- `409` عند تكرار عرض قائم أو تقييم أو انتقال مرحلة غير صالح.
- `422` عند أجرة أقل من 30 أو أجرة فوق 200 دون شريحة رسوم إدارية.
- `409` مع `code: account_exists` عند محاولة Google ببريد حساب قائم غير مرتبط.
- `403` عند تقديم كابتن غير موثق عرضًا، أو كابتن بلا سيارة/لوحة على مشوار.

## صفحات عامة

- `/privacy` — سياسة الخصوصية.
- `/customer-terms` — بنود العملاء (تشمل المشاوير).
- `/captain-guide` — دليل الكباتن (يشمل المشاوير والترخيص والتأمين).
