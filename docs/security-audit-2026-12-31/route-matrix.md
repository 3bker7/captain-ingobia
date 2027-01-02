# كابتن انجوبيا — Route / Capability / Ownership Matrix

- **التاريخ:** 2026-12-31
- **المصدر الحاكم:** `src/route-registry.js`؛ هذه الوثيقة مولدة منه بـ`node scripts/check-route-registry.mjs --write` ولا تُحرر يدويًا.
- **الجرد:** 150 صف method+path، 101 نمط route مستخرج برمجيًا من Node وWorker ومطابق بينهما.
- **بوابة fail-closed:** أي route pattern جديد أو محذوف أو action بديل جديد في أي خادم دون صف سجل يفشل `scripts/check-route-registry.mjs` واختبار `tests/route-capability-ownership.test.js`.
- **ملاحظة:** `cap:*` تعني قدرة فوق دور مميز نشط (support/admin/developer) ما لم يُذكر غير ذلك. الملكية قاعدة object-level مستقلة عن الدور.

## Namespace guards

| Prefix | Access | Note |
|---|---|---|
| `/api/admin/power/` | role:support,admin,developer | then route capability; unknown power route 404 |
| `/api/admin/` | role:support,admin,developer | then mapped capability; unknown admin route requires dashboard.view then 404 |
| `/api/admin/export/` | cap:exports.* | dataset capability derived from suffix |
| `/api/admin/coupons` | role+cap:admin,developer:coupons.* | support hard-denied before capability check |
| `/api/admin/documents` | cap:documents.view | review subroute upgrades to documents.review |
| `/api/admin/point-purchases` | cap:points.manage | support hard-denied in handler |
| `/api/admin/fee-tiers` | cap:fees.tiers | support hard-denied in handler |
| `/api/admin/incidents` | cap:trust.manage | customer/captain targets only |
| `/api/admin/complaints` | cap:complaints.manage | support complaint scope in handler |

## Routes

| Method | Path | Access / capability | Ownership | Contract | Effects |
|---|---|---|---|---|---|
| GET | `/api/health` | public | none | health JSON; 503 if DB down | none |
| GET | `/api/version` | public | none | health/version JSON | none |
| GET | `/api/readiness` | public | none | schema readiness JSON; boolean secret presence only | none |
| GET | `/api/config` | public | none | public config, no secrets/codes | none |
| GET | `/api/rankings/captains` | public | none; allowlist DTO | captains[] first-name/trust only | none |
| GET | `/api/rankings/customers` | public | none; allowlist DTO | customers[] first-name/trust only | none |
| GET | `/api/captains/:id/profile` | public | active captain-role account only; allowlist DTO, photo only if owner-public + approved | captain first-name/photo/avatar/activity/completed periods/revealed ratings/highest rank | none |
| POST | `/api/webhooks/payment/:provider` | signed-webhook | provider event/checkout match | duplicate/conflict/processed JSON | claim, points/ledger/audit on valid event |
| POST | `/api/support/appeal` | public-appeal | identifier only; response does not confirm account | generic ok JSON | appeal thread/message/audit/notifications if suspended target exists |
| POST | `/api/auth/register` | public | new customer/captain only | auth payload; 409 duplicate identity | user/session/audit/referral pending |
| POST | `/api/auth/login` | public | credential owner | auth payload; generic credential error | session/audit |
| POST | `/api/auth/google` | public | verified Google identity | auth payload; role customer/captain | identity link/user/session/audit |
| POST | `/api/auth/logout` | signed-in | own session/device | ok JSON | session/device disable/audit |
| POST | `/api/auth/refresh` | signed-in | own refresh credential | rotated auth payload; 409 race | session rotation/audit |
| PATCH|POST | `/api/me/phone` | role:customer,captain,support,admin,developer | self only | own publicUser | profile/audit; offer invalidation on gender change |
| PATCH|POST | `/api/me/profile` | role:customer,captain,support,admin,developer | self only | own publicUser | profile/audit; offer invalidation on gender change |
| PATCH | `/api/me/profile-presentation` | role:customer,captain,support,admin,developer | self only; visibility/avatar3dId validated, no unknown keys | profilePresentation | presentation/audit |
| POST | `/api/me/active-role` | role:customer,captain,support,admin,developer | self; granted unexpired role only | rotated auth payload | active role/session rotation/audit |
| GET | `/api/me` | role:customer,captain,support,admin,developer | self only | own user/points/notifications | none |
| GET | `/api/me/referral` | role:captain | self; aggregate only | counts, no invitee PII | none |
| GET | `/api/me/coupons` | role:customer,captain | self only | own balances/redemptions | none |
| POST | `/api/me/coupons/redeem` | role:customer,captain | self only; idempotency key | reward or named coupon error | redemption/balance/ledger/audit/notification |
| POST | `/api/me/consent` | role:customer,captain | self only; current versions | consent state | consent records/audit |
| POST | `/api/me/consent/withdraw` | role:customer,captain | self only; own required document; optional reason; no active order | consent state or named 409/422 | current-version consent record delete/audit; no data deletion |
| GET | `/api/me/complaints` | role:customer,captain,support,admin,developer | reporter=self only | own complaints[] | none |
| GET | `/api/me/export` | role:customer,captain,support,admin,developer | self only; counterparty PII minimized | own export JSON with completeness meta | audit; rate limit |
| POST | `/api/me/delete-account` | role:customer,captain,support,admin,developer | self only; typed confirmation; blockers checked | ok or blocker code | anonymize/delete own data; retain financial/audit records |
| GET | `/api/me/documents` | role:captain | captain=self; metadata only | document state, no image data | expiry sweep/audit/notification |
| POST | `/api/me/documents` | role:captain | captain=self | document metadata | document replace/audit; verification reset; offer invalidation |
| DELETE | `/api/me/documents/:id` | role:captain | id AND captain=self | ok or 404 | document delete/audit; verification reset |
| PUT | `/api/me/notification-preferences` | role:customer,captain,support,admin,developer | self only; essential categories locked | preferences | user update/audit |
| GET | `/api/me/notifications` | role:customer,captain,support,admin,developer | user=self only | own notifications[] | none |
| POST | `/api/me/notifications/read-all` | role:customer,captain,support,admin,developer | user=self only | ok/unread count | own notifications read |
| POST | `/api/me/notifications/:id/read` | role:customer,captain,support,admin,developer | id AND user=self | ok/unread count or 404 | own notification read |
| POST | `/api/me/phone/verification/start` | role:customer,captain,support,admin,developer | self only | challenge state, no code | challenge/audit; rate limit |
| POST | `/api/me/phone/verification/verify` | role:customer,captain,support,admin,developer | challenge AND user=self | verified user or generic code error | phone verified/audit |
| POST | `/api/me/push-devices` | role:customer,captain,support,admin,developer | self; token hash unique to account | device state, no token echo | device register/audit |
| POST | `/api/me/push-devices/unregister` | role:customer,captain,support,admin,developer | token hash AND user=self | ok | device/deliveries disabled/audit |
| DELETE | `/api/me/push-devices/:id` | role:customer,captain,support,admin,developer | id AND user=self | ok or 404 | device/deliveries disabled/audit |
| GET | `/api/me/addresses` | role:customer | owner=self only | own addresses[] | none |
| POST | `/api/me/addresses` | role:customer | owner=self; dedupe within owner | address or duplicatePrevented | address/audit |
| POST | `/api/me/addresses/:id/default` | role:customer | id AND owner=self | address or 404 | default flags/audit |
| PATCH | `/api/me/addresses/:id` | role:customer | id AND owner=self | address or 404/422 duplicate | address update/audit |
| DELETE | `/api/me/addresses/:id` | role:customer | id AND owner=self | ok or 404 | address delete/audit |
| GET | `/api/me/recent-places` | role:customer | customer=self orders only | own recent places[] | none |
| GET | `/api/me/passengers` | role:customer | owner=self only, including admin/developer in customer mode | own passengers[] | none |
| POST | `/api/me/passengers` | role:customer | owner=self; dedupe within owner | passenger or duplicatePrevented | passenger/audit |
| DELETE | `/api/me/passengers/:id` | role:customer | id AND owner=self; no admin bypass | ok or 404 | passenger delete/audit |
| POST | `/api/me/verification` | role:captain | self only | own user | verification submission/audit; offer invalidation |
| GET | `/api/me/sessions` | role:customer,captain,support,admin,developer | user=self; stable ids only | own sessions[] | none |
| POST | `/api/me/sessions/revoke-others` | role:customer,captain,support,admin,developer | user=self except current session | ok/revoked count | sessions delete/audit |
| POST | `/api/me/sessions/revoke-all` | role:customer,captain,support,admin,developer | user=self including current session | ok/revoked count | sessions delete/audit/cookie clear |
| DELETE | `/api/me/sessions/:sessionId` | role:customer,captain,support,admin,developer | session belongs to self | ok or 404 | session delete/audit |
| GET | `/api/places/search` | role:customer,captain,support,admin,developer | self; per-account cache | places[]/manual fallback | cache/gate; rate limit |
| GET | `/api/places/reverse` | role:customer,captain,support,admin,developer | self; per-account cache | address/manual fallback | cache/gate; rate limit |
| POST | `/api/orders` | role:customer | customer=self; saved refs owner=self; idempotency per customer | order or duplicatePrevented/conflict | order/audit/fraud flag |
| GET | `/api/orders/mine` | role:customer,captain,support,admin,developer | customer own; captain assigned/offered; support own-as-party (limited even with orders.view); admin/developer all only with orders.view, else own-as-party | orders[] masked by viewer + captain summary | none |
| GET | `/api/orders/open` | role:captain | verified eligible captain; not own order; gender/vehicle/trust gates | masked open orders[] | offer expiry sweep |
| GET | `/api/orders/:id` | role:customer,captain,support,admin,developer | party, orders.view, or eligible captain for open order | order masked by viewer or 403 | none |
| POST | `/api/orders/:id/offers` | role:captain | eligible verified captain; not customer; idempotency per captain/order/fare | offer/points or named refusal with no debit | offer/point use/audit/notification |
| POST | `/api/orders/:id/accept-offer` | role:customer | customer=owner; offer belongs to order | assigned order | assignment/offers/audit/notifications |
| POST | `/api/orders/:id/reject-offer` | role:customer | customer=owner; offer belongs to order | order with recalculated status | offer reject/audit/notification |
| POST | `/api/orders/:id/transition` | role:captain | selected captain=self; state machine | order or 409 | stage/audit/notification; delivery code at delivered |
| POST | `/api/orders/:id/purchase` | role:captain | selected captain=self; purchase orders only | order/price approval state | purchase record/audit/notification |
| POST | `/api/orders/:id/price-approval` | role:customer | customer=owner | order | approved limit/substitute/audit/notification |
| POST | `/api/orders/:id/confirm-receipt` | role:customer | customer=owner | delivery confirmation state | code issue/renew/audit |
| POST | `/api/orders/:id/delivery-code` | role:customer | customer=owner only sees code | delivery confirmation state/code to owner | code issue/renew/audit |
| POST | `/api/orders/:id/delivery-code-verify` | role:captain | selected captain=self; code from recipient | completed order or named code error | completion/fee/exemption/coupon/ledger/audit/notifications once |
| POST | `/api/orders/:id/cancel` | role:customer,captain | party only; real reason; stage gate | cancelled order | cancel/offers/code freeze/audit/notifications |
| POST | `/api/orders/:id/dispute` | role:customer,captain | party only; real reason | disputed order/complaint | dispute/complaint/incident/code freeze/audit/notifications |
| POST | `/api/orders/:id/rating` | role:customer,captain | party only; completed; 7-day blind window | submitted state, no counterparty rating | rating/audit without stars/comment |
| POST | `/api/orders/:id/complaint` | role:customer,captain | party only | complaint | complaint/incident/audit/notifications |
| GET | `/api/captain/points` | role:captain | self only | own point state/purchases | purchase expiry sweep |
| POST | `/api/captain/points/purchase` | role:captain | self; locked amount; idempotency attempt | purchase or amount_changed/duplicatePrevented | purchase/audit; no card data |
| GET | `/api/support/threads` | role:customer,captain,support,admin,developer | owner own; support unassigned/own-assigned; admin/developer oversight with support.view | threads[] limited DTO/canned replies for staff | none |
| POST | `/api/support/threads` | role:customer,captain,support,admin,developer | self, or other user only with support.contact; order party=thread owner | thread | thread/message/events/audit/notifications |
| GET | `/api/support/threads/:id` | role:customer,captain,support,admin,developer | owner or accessible staff; internal notes need support.notes and non-owner staff | thread/messages/limited order context | none |
| POST | `/api/support/threads/:id/messages` | role:customer,captain,support,admin,developer | owner, or accessible staff with support.reply; internal needs support.notes | thread or closed/forbidden code | message/events/audit/notification |
| POST | `/api/support/threads/:id/read` | role:customer,captain,support,admin,developer | owner or accessible staff | ok | unread counters |
| POST | `/api/support/threads/:id/claim` | cap:support.assign | accessible thread; support barrier unassigned/own | thread or assigned conflict | assignment/events/audit |
| POST | `/api/support/threads/:id/transfer` | cap:support.assign | accessible thread; assignee privileged | thread | assignment/events/audit/notification |
| POST | `/api/support/threads/:id/status` | cap:support.manage | accessible thread; support barrier unassigned/own | thread | status/events/audit/notification |
| POST | `/api/support/threads/:id/escalate` | cap:support.escalate | accessible non-owner staff thread; support barrier unassigned/own; 1h dedupe | thread or duplicatePrevented | status waiting_staff/event/audit/manager notifications |
| POST | `/api/support/threads/:id/appeal-decision` | cap:support.manage+users.ban | appeal thread only; discipline hierarchy; decision lifted\|kept with reason | thread+decision | user activation when lifted/message/events/audit/notification |
| GET | `/api/admin/power/team-metrics` | cap:team.metrics.view | support own metrics; team only admin/developer or team.tasks.manage | aggregate metrics, no message text/customer identity | none |
| GET | `/api/team/tasks` | cap:team.tasks.use | own tasks; all only team.tasks.manage | tasks[] | none |
| POST | `/api/team/tasks` | cap:team.tasks.use | self; linked thread accessible; linked order requires orders.view or orders.view_limited | task or duplicatePrevented | task/audit |
| POST | `/api/team/tasks/:id/pause` | cap:team.tasks.use | own task or team.tasks.manage | task | task timing/audit |
| POST | `/api/team/tasks/:id/resume` | cap:team.tasks.use | own task or team.tasks.manage | task | task timing/audit |
| POST | `/api/team/tasks/:id/close` | cap:team.tasks.use | own task or team.tasks.manage | task | task timing/audit |
| GET | `/api/admin/power/overview` | role:support,admin,developer | section slices each capability-gated; users full only users.view else limited | section payload/myCapabilities | none |
| POST | `/api/admin/power/capabilities` | cap:capabilities.manage | no self/own-role grant by non-developer; coupons never to support-only account | grants[] | grant/revoke/audit/notification |
| POST | `/api/admin/power/users/:id/action` | cap:users.mode\|users.ban\|users.sessions\|users.manage | hierarchy: support cannot act on privileged/self; admin cannot act on developer; mode grants privileged roles only admin/developer | limited user unless users.view | mode/ban/close/reactivate/session/profile/audit/notification |
| POST | `/api/admin/power/fee-exemptions` | cap:fees.exempt | admin/developer only in effect; support hard-denied; idempotency | exemption or duplicatePrevented | exemption/ledger/audit/notification |
| POST | `/api/admin/power/fee-exemptions/:id/revoke` | cap:fees.exempt | admin/developer only in effect; support hard-denied | exemption/duplicatePrevented | revoke/audit, history retained |
| GET | `/api/admin/power/captains/:id/orders` | cap:fees.adjust | captain target; fee fields only | captain orders page/total | none |
| POST | `/api/admin/power/captains/:id/debt-settlements` | cap:accounting.adjust | captain target; not self; amount <= current debt; idempotency | settlement/captainDebt or named refusal | ledger settlement/debt mirror/audit/notification |
| POST | `/api/admin/power/orders/:id/fee-adjustment/preview` | cap:fees.adjust | order target; support cap previewed | fee preview, no write | none |
| POST | `/api/admin/power/orders/:id/fee-adjustment` | cap:fees.adjust | completed order; support cumulative <=50% + manager note; idempotency | reduction/limited order | fee/ledger/audit/manager notification |
| POST | `/api/admin/power/orders/:id/action` | cap:orders.manage\|support.escalate\|fees.adjust | action-specific cap; support fee refund <=50% + manager note | limited order unless orders.view/party | cancel/reassign/escalate/refund/audit/notifications |
| GET | `/api/admin/power/accounting/legacy-report` | cap:accounting.view | aggregate/read-only | legacy report | none |
| GET | `/api/admin/power/accounting/economy` | cap:accounting.view | aggregate/read-only; Cairo month | monthly economy report + ledger reconciliation | none |
| GET | `/api/admin/power/accounting` | cap:accounting.view | ledger scope by filters; statement user minimal DTO | summary/ledger page/statement | none |
| GET | `/api/admin/power/accounting/export.csv` | cap:accounting.export | ledger scope by filters; support hard-denied by capability absence/grant policy | CSV allowlist columns + completeness headers | audit; rate limit |
| POST | `/api/admin/power/accounting/adjustments` | cap:accounting.adjust | admin/developer only in effect; support hard-denied; idempotency/reversal rules | ledger entry/duplicatePrevented | settlement/ledger/audit/notification |
| POST | `/api/admin/power/notification-deliveries/:id/retry` | cap:notifications.manage | failed FCM delivery only; sent never resent | delivery summary without token | retry queue/audit |
| GET | `/api/admin/power/referral-reviews` | cap:referrals.manage | pending risk reviews; names/signals only | reviews[] | none |
| POST | `/api/admin/power/referral-reviews/:id/review` | cap:referrals.manage | reviewer not a party; reason required | decision/granted/reward | review/signals/audit; grant once if approved |
| POST | `/api/admin/power/notifications/send` | cap:notifications.send | one active non-self target; support customer/captain only; reason+rate limit | notificationId/userId | support-category notification/audit |
| GET | `/api/admin/power/incident-switches` | cap:system.manage | active developer role + system.manage only | switches[] | none |
| POST | `/api/admin/power/incident-switches` | cap:system.manage | known switch + boolean paused + reason | switch/switches[] | incident setting/audit |
| GET | `/api/admin/power/settings` | cap:settings.view | known catalog only; unknown rows counted hidden, never raw | settings[]/hiddenCount/canManage | none |
| POST | `/api/admin/power/settings` | cap:settings.manage (+system.manage for incident.kill.*) | non-cache setting keys only; catalog value validated; reason required | settings[]/hiddenCount | setting/audit |
| POST | `/api/admin/users/:id/multi-role` | cap:users.mode | admin/developer only; developer grant developer-only; admin/developer target developer-only | limited user unless users.view | roles/sessions/audit |
| GET | `/api/admin/export/orders.csv` | cap:exports.orders | all orders; support denied | CSV allowlist columns, formula-escaped | audit; rate limit |
| GET | `/api/admin/export/users.csv` | cap:exports.users | all users; support denied | CSV allowlist columns, formula-escaped | audit; rate limit |
| GET | `/api/admin/export/ledger.csv` | cap:exports.ledger | all ledger; support denied | CSV allowlist columns, formula-escaped | audit; rate limit |
| GET | `/api/admin/export/complaints.csv` | cap:exports.complaints | all complaints; support denied | CSV allowlist columns, formula-escaped | audit; rate limit |
| GET | `/api/admin/coupons` | role+cap:admin,developer:coupons.view | support hard-denied even if granted | coupons[] | none |
| POST | `/api/admin/coupons` | role+cap:admin,developer:coupons.manage | support hard-denied even if granted | coupon | coupon/audit |
| GET | `/api/admin/coupons/:id` | role+cap:admin,developer:coupons.view | support hard-denied even if granted | coupon or 404 | none |
| PATCH | `/api/admin/coupons/:id` | role+cap:admin,developer:coupons.manage | support hard-denied even if granted | coupon | coupon/audit |
| DELETE | `/api/admin/coupons/:id` | role+cap:admin,developer:coupons.manage | support hard-denied; used coupon deactivates | ok/deactivated | coupon delete/deactivate/audit |
| GET | `/api/admin/dashboard` | cap:dashboard.view | each section/key own cap; support scoped complaints/parties/orders | dashboard section/full legacy payload filtered by cap | document expiry sweep |
| POST | `/api/admin/users/:id/verify` | cap:verification.review | captain target; not self; documents approved | limited user unless users.view | verification/audit/notification/referral |
| POST | `/api/admin/users/:id/reject-verification` | cap:verification.review | captain target; not self; reason required | limited user unless users.view | verification/audit/notification; offer invalidation |
| POST | `/api/admin/users/:id/request-verification-changes` | cap:verification.review | captain target; not self; reason required | limited user unless users.view | verification/audit/notification; offer invalidation |
| POST | `/api/admin/users/:id/suspend` | cap:users.ban | non-privileged target only | limited user unless users.view | suspend/sessions/audit/notification |
| POST | `/api/admin/users/:id/activate` | cap:users.ban | hierarchy: support cannot activate privileged/self; admin cannot activate developer; deleted never | limited user unless users.view | activate/audit |
| POST | `/api/admin/users/:id/lift-order-suspension` | cap:users.ban | hierarchy: support cannot lift privileged/self; admin cannot lift developer | limited user unless users.view | suspension lift/audit |
| POST | `/api/admin/users/:id/lift-trust-probation` | cap:users.ban | hierarchy: support cannot lift privileged/self; admin cannot lift developer; reason required | limited user unless users.view | probation lift/audit/notification |
| POST | `/api/admin/users/:id/phone-verification/confirm` | cap:verification.review | target user; reason required; not self | limited user unless users.view | phone verified/challenges/audit/notification |
| POST | `/api/admin/users/:id/phone-verification/reject` | cap:verification.review | target user; reason required; not self | limited user unless users.view | phone failed/challenges/audit/notification |
| POST | `/api/admin/point-purchases/:id/confirm` | cap:points.manage | admin/developer only in effect; not own purchase | purchase | points/ledger/audit/notification once |
| POST | `/api/admin/point-purchases/:id/reject` | cap:points.manage | admin/developer only in effect; not own purchase; reason required | purchase | purchase state/audit/notification |
| POST | `/api/admin/point-purchases/:id/fail` | cap:points.manage | admin/developer only in effect; not own purchase; reason required | purchase | purchase state/audit/notification |
| POST | `/api/admin/point-purchases/:id/expire` | cap:points.manage | admin/developer only in effect; not own purchase | purchase | purchase state/audit/notification |
| POST | `/api/admin/point-purchases/:id/refund` | cap:points.manage | admin/developer only in effect; not own purchase; reason required | purchase | refund/dispute/ledger/audit/notification |
| POST | `/api/admin/point-purchases/:id/dispute` | cap:points.manage | admin/developer only in effect; not own purchase; reason required | purchase | purchase dispute/audit/notification |
| POST | `/api/admin/point-purchases/:id/resolve` | cap:points.manage | admin/developer only in effect; not own purchase; reason required; credited dispute only | purchase | re-credit clawed points, clear hold, audit/notification |
| POST | `/api/admin/fee-tiers` | cap:fees.tiers | admin/developer only in effect; support hard-denied; reason required | fee tier | tier/audit |
| POST | `/api/admin/fee-tiers/:id/deactivate` | cap:fees.tiers | admin/developer only in effect; support hard-denied; reason required | fee tier | tier deactivate/audit |
| POST | `/api/admin/users/:id/documents` | cap:documents.upload | developer/admin/support; captain target; not self; however sent outside system | document metadata + document state | upload on behalf/audit/notification; verification reset |
| DELETE | `/api/admin/users/:id/documents/:id` | cap:documents.upload | developer/admin/support; document belongs to captain; not self | ok or 404 | delete on behalf/audit; verification reset |
| GET | `/api/admin/documents/:id` | cap:documents.view | captain document; image only here | document + image data | audit view |
| POST | `/api/admin/documents/:id/review` | cap:documents.review | captain document; rejection reason required | document metadata | review/audit/notification; offer invalidation |
| POST | `/api/admin/incidents` | cap:trust.manage | customer/captain target; order party=target if linked | incident/limited user unless users.view | incident/audit |
| POST | `/api/admin/incidents/:id/review` | cap:trust.manage | incident target; decision rules | incident/limited user unless users.view | incident/probation/audit/notification |
| POST | `/api/admin/fraud-flags/:id/review` | cap:trust.manage | flag target; never self; reason required; no automatic penalty | flag status only | flag/audit |
| POST | `/api/admin/complaints/:id/status` | cap:complaints.manage | support scoped to own/unassigned complaint; outcome rules for disputes | complaint/limited order for support | complaint/order/incident/audit/notifications |

## Findings fixed in this slice

- **RM-01 (عالية):** support كان يقدر يحظر/يغلق/يعيد تفعيل/ينهي جلسات حساب admin عبر power، ويرفع إيقاف حساب مميز/نفسه عبر admin actions. أُضيفت هرمية actor×target في Node وWorker: support لا يتصرف على privileged/self، وadmin لا يتصرف على developer، ومنح دور مميز من power للمدير/المطور فقط.
- **RM-02 (عالية/متوسطة):** `GET|DELETE /api/me/passengers` كان يكشف/يحذف ركاب الجميع للمدير بلا capability/سبب/masking. صار `/me` للمالك فقط في كل الأوضاع؛ أي بحث إداري مستقبلي يحتاج مسارًا منفصلًا بقدرة وسبب وتدقيق.
- **RM-03 (متوسطة):** ردود power/admin/accounting/incident كانت ترجع `publicUser` الكامل (هاتف/بريد/لوحة/أرصدة/قدرات) لفاعل لا يملك `users.view`. صارت DTO محدودة، وكشف الحساب user مختصرًا.
- **RM-04 (متوسطة):** ترتيب العملاء العام كان blacklist من `publicUser` ويترك `banReason`/حالة/بيانات حساب. صار allowlist بالاسم الأول والثقة فقط مثل الكباتن.
- **RM-05 (متوسطة):** مهمة فريق تقدر تربط أي orderId موجود بلا فحص وصول (enumeration/ربط غير مصرح). صار الربط يتطلب `orders.view` أو `orders.view_limited`.
- **RM-06 (متوسطة):** `GET /api/orders/mine` للمدير كان يعيد كل الطلبات بلا فحص `orders.view`. صار الكل فقط مع القدرة، وإلا طلبات الفاعل كطرف.

## Residual risks recorded, not silently closed

- deny صريح يزيل قدرة افتراضية من فرد/دور، لكن القدرات الافتراضية نفسها واسعة؛ تضييق defaults قرار منتج منفصل والسجل لا يدعي least-privilege كاملًا.
- اعتراض الحظر العام ما زال بلا إثبات ملكية؛ الرد لا يؤكد وجود الحساب، لكن الانتحال/spam يحتاج proof/dedupe في شريحة مستقلة.
- `users.view` نفسها قدرة واسعة ترجع DTO كاملًا؛ تضييقها أو تقسيمها يحتاج قرار منتج ومراجعة واجهات.
- إثبات احمد على الهاتف ما زال مطلوبًا لأي تجربة owner-visible؛ هذه المصفوفة والاختبارات محلية فقط، بلا push أو إنتاج.
