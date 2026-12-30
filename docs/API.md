# API — كابتن انجوبيا

كل الردود JSON. المصادقة إما Cookie آمن `ingobia_session` أو `Authorization: Bearer <token>` لتطبيق Android.

## عام

- `GET /api/health`
- `GET /api/config` — حدود الأجرة والنقاط وشرائح الرسوم وحالة مزودي الخرائط/الدفع/الإشعارات دون أسرار.
- `GET /api/rankings/captains`
- `GET /api/rankings/customers`
- `GET /api/places/search?q=...` — بحث أماكن للمستخدم المسجل، مع بديل إدخال يدوي عند الفشل.

## الحساب

- `POST /api/auth/register` — `{ role: customer|captain, name, phone, email?, password, vehicleType?, vehiclePlate?, referralCode? }`
- `POST /api/auth/login` — `{ identifier, password }`
- `POST /api/auth/logout`
- `GET /api/me`
- `POST /api/me/verification` — كابتن فقط.

## الطلبات والمزاد

- `POST /api/orders` — عميل فقط. الحقول الإلزامية: `type`, `placeName`, `pickupAddress`, `dropoffAddress`, `details`, `purchaseEstimate`, `proposedFare`. الخادم يرفض أجرة أقل من 30 ويتجاهل أي رسوم/أجرة نهائية يرسلها العميل.
- `GET /api/orders/mine`
- `GET /api/orders/open?lat=&lng=` — كابتن موثق فقط.
- `GET /api/orders/:id`
- `POST /api/orders/:id/offers` — `{ kind: accept|negotiate, fare?, idempotencyKey }`. القبول المباشر لا يستهلك نقطة؛ التفاوض يستهلك نقطة واحدة عند أول إرسال فعلي فقط.
- `POST /api/orders/:id/accept-offer` — عميل الطلب فقط؛ يثبت الكابتن والأجرة.
- `POST /api/orders/:id/reject-offer`
- `POST /api/orders/:id/transition` — مراحل الكابتن: `en_route_pickup`, `arrived_pickup`, `en_route_customer`, `delivered`.
- `POST /api/orders/:id/purchase` — `{ actualPurchaseAmount, invoiceData?, substituteText? }`. الزيادة أو البديل يفتحان موافقة العميل.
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

## أخطاء مهمة

- `402` عند انتهاء نقاط التفاوض.
- `409` عند تكرار عرض قائم أو تقييم أو انتقال مرحلة غير صالح.
- `422` عند أجرة أقل من 30 أو أجرة فوق 200 دون شريحة رسوم إدارية.
