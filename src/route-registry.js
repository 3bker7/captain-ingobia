'use strict';

// Route/capability/ownership registry for Captain Ingobia.
//
// This is the fail-closed inventory for the hand-written Node and Worker
// route chains. scripts/check-route-registry.mjs extracts route patterns
// from both servers and fails when either server gains, loses or renames a
// pattern without a registry row. The generated human-readable matrix is
// docs/security-audit-2026-12-31/route-matrix.md.
//
// access: public | signed-in | role:<roles> | cap:<capability> |
//         role+cap:<roles>:<capability> | signed-webhook | public-appeal
// ownership is the object-level rule, not merely the role rule. contract is
// the response/error shape family; effects names durable side effects.

const row = (method, path, access, ownership, contract, effects) =>
  ({ method, path, access, ownership, contract, effects });

const ALL = 'role:customer,captain,support,admin,developer';
const PRIV = 'role:support,admin,developer';
const CUST_CAP = 'role:customer,captain';

const ROUTES = [
  // Public / provider entry points
  row('GET', '/api/health', 'public', 'none', 'health JSON; 503 if DB down', 'none'),
  row('GET', '/api/version', 'public', 'none', 'health/version JSON', 'none'),
  row('GET', '/api/readiness', 'public', 'none', 'schema readiness JSON; boolean secret presence only', 'none'),
  row('GET', '/api/config', 'public', 'none', 'public config, no secrets/codes', 'none'),
  row('GET', '/api/rankings/captains', 'public', 'none; allowlist DTO', 'captains[] first-name/trust only', 'none'),
  row('GET', '/api/rankings/customers', 'public', 'none; allowlist DTO', 'customers[] first-name/trust only', 'none'),
  row('GET', '/api/captains/:id/profile', 'public', 'active captain-role account only; allowlist DTO, photo only if owner-public + approved', 'captain first-name/photo/avatar/activity/completed periods/revealed ratings/highest rank', 'none'),
  row('POST', '/api/webhooks/payment/:provider', 'signed-webhook', 'provider event/checkout match', 'duplicate/conflict/processed JSON', 'claim, points/ledger/audit on valid event'),
  row('POST', '/api/support/appeal', 'public-appeal', 'identifier only; response does not confirm account', 'generic ok JSON', 'appeal thread/message/audit/notifications if suspended target exists'),

  // Authentication and own account
  row('POST', '/api/auth/register', 'public', 'new customer/captain only', 'auth payload; 409 duplicate identity', 'user/session/audit/referral pending'),
  row('POST', '/api/auth/login', 'public', 'credential owner', 'auth payload; generic credential error', 'session/audit'),
  row('POST', '/api/auth/google', 'public', 'verified Google identity', 'auth payload; role customer/captain', 'identity link/user/session/audit'),
  row('POST', '/api/auth/logout', 'signed-in', 'own session/device', 'ok JSON', 'session/device disable/audit'),
  row('POST', '/api/auth/refresh', 'signed-in', 'own refresh credential', 'rotated auth payload; 409 race', 'session rotation/audit'),
  row('PATCH|POST', '/api/me/phone', ALL, 'self only', 'own publicUser', 'profile/audit; offer invalidation on gender change'),
  row('PATCH|POST', '/api/me/profile', ALL, 'self only', 'own publicUser', 'profile/audit; offer invalidation on gender change'),
  row('PATCH', '/api/me/profile-presentation', ALL, 'self only; visibility/avatar3dId validated, no unknown keys', 'profilePresentation', 'presentation/audit'),
  row('POST', '/api/me/active-role', ALL, 'self; granted unexpired role only', 'rotated auth payload', 'active role/session rotation/audit'),
  row('GET', '/api/me', ALL, 'self only', 'own user/points/notifications', 'none'),
  row('GET', '/api/me/referral', 'role:captain', 'self; aggregate only', 'counts, no invitee PII', 'none'),
  row('GET', '/api/me/coupons', CUST_CAP, 'self only', 'own balances/redemptions', 'none'),
  row('POST', '/api/me/coupons/redeem', CUST_CAP, 'self only; idempotency key', 'reward or named coupon error', 'redemption/balance/ledger/audit/notification'),
  row('POST', '/api/me/consent', CUST_CAP, 'self only; current versions', 'consent state', 'consent records/audit'),
  row('POST', '/api/me/consent/withdraw', CUST_CAP, 'self only; own required document; optional reason; no active order', 'consent state or named 409/422', 'current-version consent record delete/audit; no data deletion'),
  row('GET', '/api/me/complaints', ALL, 'reporter=self only', 'own complaints[]', 'none'),
  row('GET', '/api/me/export', ALL, 'self only; counterparty PII minimized', 'own export JSON with completeness meta', 'audit; rate limit'),
  row('POST', '/api/me/delete-account', ALL, 'self only; typed confirmation; blockers checked', 'ok or blocker code', 'anonymize/delete own data; retain financial/audit records'),
  row('GET', '/api/me/documents', 'role:captain', 'captain=self; metadata only', 'document state, no image data', 'expiry sweep/audit/notification'),
  row('POST', '/api/me/documents', 'role:captain', 'captain=self', 'document metadata', 'document replace/audit; verification reset; offer invalidation'),
  row('DELETE', '/api/me/documents/:id', 'role:captain', 'id AND captain=self', 'ok or 404', 'document delete/audit; verification reset'),
  row('PUT', '/api/me/notification-preferences', ALL, 'self only; essential categories locked', 'preferences', 'user update/audit'),
  row('GET', '/api/me/notifications', ALL, 'user=self only', 'own notifications[]', 'none'),
  row('POST', '/api/me/notifications/read-all', ALL, 'user=self only', 'ok/unread count', 'own notifications read'),
  row('POST', '/api/me/notifications/:id/read', ALL, 'id AND user=self', 'ok/unread count or 404', 'own notification read'),
  row('POST', '/api/me/phone/verification/start', ALL, 'self only', 'challenge state, no code', 'challenge/audit; rate limit'),
  row('POST', '/api/me/phone/verification/verify', ALL, 'challenge AND user=self', 'verified user or generic code error', 'phone verified/audit'),
  row('POST', '/api/me/push-devices', ALL, 'self; token hash unique to account', 'device state, no token echo', 'device register/audit'),
  row('POST', '/api/me/push-devices/unregister', ALL, 'token hash AND user=self', 'ok', 'device/deliveries disabled/audit'),
  row('DELETE', '/api/me/push-devices/:id', ALL, 'id AND user=self', 'ok or 404', 'device/deliveries disabled/audit'),
  row('GET', '/api/me/addresses', 'role:customer', 'owner=self only', 'own addresses[]', 'none'),
  row('POST', '/api/me/addresses', 'role:customer', 'owner=self; dedupe within owner', 'address or duplicatePrevented', 'address/audit'),
  row('POST', '/api/me/addresses/:id/default', 'role:customer', 'id AND owner=self', 'address or 404', 'default flags/audit'),
  row('PATCH', '/api/me/addresses/:id', 'role:customer', 'id AND owner=self', 'address or 404/422 duplicate', 'address update/audit'),
  row('DELETE', '/api/me/addresses/:id', 'role:customer', 'id AND owner=self', 'ok or 404', 'address delete/audit'),
  row('GET', '/api/me/recent-places', 'role:customer', 'customer=self orders only', 'own recent places[]', 'none'),
  row('GET', '/api/me/passengers', 'role:customer', 'owner=self only, including admin/developer in customer mode', 'own passengers[]', 'none'),
  row('POST', '/api/me/passengers', 'role:customer', 'owner=self; dedupe within owner', 'passenger or duplicatePrevented', 'passenger/audit'),
  row('DELETE', '/api/me/passengers/:id', 'role:customer', 'id AND owner=self; no admin bypass', 'ok or 404', 'passenger delete/audit'),
  row('POST', '/api/me/verification', 'role:captain', 'self only', 'own user', 'verification submission/audit; offer invalidation'),
  row('GET', '/api/me/sessions', ALL, 'user=self; stable ids only', 'own sessions[]', 'none'),
  row('POST', '/api/me/sessions/revoke-others', ALL, 'user=self except current session', 'ok/revoked count', 'sessions delete/audit'),
  row('POST', '/api/me/sessions/revoke-all', ALL, 'user=self including current session', 'ok/revoked count', 'sessions delete/audit/cookie clear'),
  row('DELETE', '/api/me/sessions/:sessionId', ALL, 'session belongs to self', 'ok or 404', 'session delete/audit'),
  row('GET', '/api/places/search', ALL, 'self; per-account cache', 'places[]/manual fallback', 'cache/gate; rate limit'),
  row('GET', '/api/places/reverse', ALL, 'self; per-account cache', 'address/manual fallback', 'cache/gate; rate limit'),

  // Orders and captain work
  row('POST', '/api/orders', 'role:customer', 'customer=self; saved refs owner=self; idempotency per customer', 'order or duplicatePrevented/conflict', 'order/audit/fraud flag'),
  row('GET', '/api/orders/mine', ALL, 'customer own; captain assigned/offered; support own-as-party (limited even with orders.view); admin/developer all only with orders.view, else own-as-party', 'orders[] masked by viewer + captain summary', 'none'),
  row('GET', '/api/orders/open', 'role:captain', 'verified eligible captain; not own order; gender/vehicle/trust gates', 'masked open orders[]', 'offer expiry sweep'),
  row('GET', '/api/orders/:id', ALL, 'party, orders.view, or eligible captain for open order', 'order masked by viewer or 403', 'none'),
  row('POST', '/api/orders/:id/offers', 'role:captain', 'eligible verified captain; not customer; idempotency per captain/order/fare', 'offer/points or named refusal with no debit', 'offer/point use/audit/notification'),
  row('POST', '/api/orders/:id/accept-offer', 'role:customer', 'customer=owner; offer belongs to order', 'assigned order', 'assignment/offers/audit/notifications'),
  row('POST', '/api/orders/:id/reject-offer', 'role:customer', 'customer=owner; offer belongs to order', 'order with recalculated status', 'offer reject/audit/notification'),
  row('POST', '/api/orders/:id/transition', 'role:captain', 'selected captain=self; state machine', 'order or 409', 'stage/audit/notification; delivery code at delivered'),
  row('POST', '/api/orders/:id/purchase', 'role:captain', 'selected captain=self; purchase orders only', 'order/price approval state', 'purchase record/audit/notification'),
  row('POST', '/api/orders/:id/price-approval', 'role:customer', 'customer=owner', 'order', 'approved limit/substitute/audit/notification'),
  row('POST', '/api/orders/:id/confirm-receipt', 'role:customer', 'customer=owner', 'delivery confirmation state', 'code issue/renew/audit'),
  row('POST', '/api/orders/:id/delivery-code', 'role:customer', 'customer=owner only sees code', 'delivery confirmation state/code to owner', 'code issue/renew/audit'),
  row('POST', '/api/orders/:id/delivery-code-verify', 'role:captain', 'selected captain=self; code from recipient', 'completed order or named code error', 'completion/fee/exemption/coupon/ledger/audit/notifications once'),
  row('POST', '/api/orders/:id/cancel', CUST_CAP, 'party only; real reason; stage gate', 'cancelled order', 'cancel/offers/code freeze/audit/notifications'),
  row('POST', '/api/orders/:id/dispute', CUST_CAP, 'party only; real reason', 'disputed order/complaint', 'dispute/complaint/incident/code freeze/audit/notifications'),
  row('POST', '/api/orders/:id/rating', CUST_CAP, 'party only; completed; 7-day blind window', 'submitted state, no counterparty rating', 'rating/audit without stars/comment'),
  row('POST', '/api/orders/:id/complaint', CUST_CAP, 'party only', 'complaint', 'complaint/incident/audit/notifications'),
  row('GET', '/api/captain/points', 'role:captain', 'self only', 'own point state/purchases', 'purchase expiry sweep'),
  row('POST', '/api/captain/points/purchase', 'role:captain', 'self; locked amount; idempotency attempt', 'purchase or amount_changed/duplicatePrevented', 'purchase/audit; no card data'),

  // Support chat and team tasks
  row('GET', '/api/support/threads', ALL, 'owner own; support unassigned/own-assigned; admin/developer oversight with support.view', 'threads[] limited DTO/canned replies for staff', 'none'),
  row('POST', '/api/support/threads', ALL, 'self, or other user only with support.contact; order party=thread owner', 'thread', 'thread/message/events/audit/notifications'),
  row('GET', '/api/support/threads/:id', ALL, 'owner or accessible staff; internal notes need support.notes and non-owner staff', 'thread/messages/limited order context', 'none'),
  row('POST', '/api/support/threads/:id/messages', ALL, 'owner, or accessible staff with support.reply; internal needs support.notes', 'thread or closed/forbidden code', 'message/events/audit/notification'),
  row('POST', '/api/support/threads/:id/read', ALL, 'owner or accessible staff', 'ok', 'unread counters'),
  row('POST', '/api/support/threads/:id/claim', 'cap:support.assign', 'accessible thread; support barrier unassigned/own', 'thread or assigned conflict', 'assignment/events/audit'),
  row('POST', '/api/support/threads/:id/transfer', 'cap:support.assign', 'accessible thread; assignee privileged', 'thread', 'assignment/events/audit/notification'),
  row('POST', '/api/support/threads/:id/status', 'cap:support.manage', 'accessible thread; support barrier unassigned/own', 'thread', 'status/events/audit/notification'),
  row('POST', '/api/support/threads/:id/escalate', 'cap:support.escalate', 'accessible non-owner staff thread; support barrier unassigned/own; 1h dedupe', 'thread or duplicatePrevented', 'status waiting_staff/event/audit/manager notifications'),
  row('POST', '/api/support/threads/:id/appeal-decision', 'cap:support.manage+users.ban', 'appeal thread only; discipline hierarchy; decision lifted|kept with reason', 'thread+decision', 'user activation when lifted/message/events/audit/notification'),
  row('GET', '/api/admin/power/team-metrics', 'cap:team.metrics.view', 'support own metrics; team only admin/developer or team.tasks.manage', 'aggregate metrics, no message text/customer identity', 'none'),
  row('GET', '/api/team/tasks', 'cap:team.tasks.use', 'own tasks; all only team.tasks.manage', 'tasks[]', 'none'),
  row('POST', '/api/team/tasks', 'cap:team.tasks.use', 'self; linked thread accessible; linked order requires orders.view or orders.view_limited', 'task or duplicatePrevented', 'task/audit'),
  row('POST', '/api/team/tasks/:id/pause', 'cap:team.tasks.use', 'own task or team.tasks.manage', 'task', 'task timing/audit'),
  row('POST', '/api/team/tasks/:id/resume', 'cap:team.tasks.use', 'own task or team.tasks.manage', 'task', 'task timing/audit'),
  row('POST', '/api/team/tasks/:id/close', 'cap:team.tasks.use', 'own task or team.tasks.manage', 'task', 'task timing/audit'),

  // Power/admin: every row also requires a privileged active role.
  row('GET', '/api/admin/power/overview', PRIV, 'section slices each capability-gated; users full only users.view else limited', 'section payload/myCapabilities', 'none'),
  row('POST', '/api/admin/power/capabilities', 'cap:capabilities.manage', 'no self/own-role grant by non-developer; coupons never to support-only account', 'grants[]', 'grant/revoke/audit/notification'),
  row('POST', '/api/admin/power/users/:id/action', 'cap:users.mode|users.ban|users.sessions|users.manage', 'hierarchy: support cannot act on privileged/self; admin cannot act on developer; mode grants privileged roles only admin/developer', 'limited user unless users.view', 'mode/ban/close/reactivate/session/profile/audit/notification'),
  row('POST', '/api/admin/power/fee-exemptions', 'cap:fees.exempt', 'admin/developer only in effect; support hard-denied; idempotency', 'exemption or duplicatePrevented', 'exemption/ledger/audit/notification'),
  row('POST', '/api/admin/power/fee-exemptions/:id/revoke', 'cap:fees.exempt', 'admin/developer only in effect; support hard-denied', 'exemption/duplicatePrevented', 'revoke/audit, history retained'),
  row('GET', '/api/admin/power/captains/:id/orders', 'cap:fees.adjust', 'captain target; fee fields only', 'captain orders page/total', 'none'),
  row('POST', '/api/admin/power/captains/:id/debt-settlements', 'cap:accounting.adjust', 'captain target; not self; amount <= current debt; idempotency', 'settlement/captainDebt or named refusal', 'ledger settlement/debt mirror/audit/notification'),
  row('POST', '/api/admin/power/orders/:id/fee-adjustment/preview', 'cap:fees.adjust', 'order target; support cap previewed', 'fee preview, no write', 'none'),
  row('POST', '/api/admin/power/orders/:id/fee-adjustment', 'cap:fees.adjust', 'completed order; support cumulative <=50% + manager note; idempotency', 'reduction/limited order', 'fee/ledger/audit/manager notification'),
  row('POST', '/api/admin/power/orders/:id/action', 'cap:orders.manage|support.escalate|fees.adjust', 'action-specific cap; support fee refund <=50% + manager note', 'limited order unless orders.view/party', 'cancel/reassign/escalate/refund/audit/notifications'),
  row('GET', '/api/admin/power/accounting/legacy-report', 'cap:accounting.view', 'aggregate/read-only', 'legacy report', 'none'),
  row('GET', '/api/admin/power/accounting/economy', 'cap:accounting.view', 'aggregate/read-only; Cairo month', 'monthly economy report + ledger reconciliation', 'none'),
  row('GET', '/api/admin/power/accounting', 'cap:accounting.view', 'ledger scope by filters; statement user minimal DTO', 'summary/ledger page/statement', 'none'),
  row('GET', '/api/admin/power/accounting/export.csv', 'cap:accounting.export', 'ledger scope by filters; support hard-denied by capability absence/grant policy', 'CSV allowlist columns + completeness headers', 'audit; rate limit'),
  row('POST', '/api/admin/power/accounting/adjustments', 'cap:accounting.adjust', 'admin/developer only in effect; support hard-denied; idempotency/reversal rules', 'ledger entry/duplicatePrevented', 'settlement/ledger/audit/notification'),
  row('POST', '/api/admin/power/notification-deliveries/:id/retry', 'cap:notifications.manage', 'failed FCM delivery only; sent never resent', 'delivery summary without token', 'retry queue/audit'),
  row('GET', '/api/admin/power/referral-reviews', 'cap:referrals.manage', 'pending risk reviews; names/signals only', 'reviews[]', 'none'),
  row('POST', '/api/admin/power/referral-reviews/:id/review', 'cap:referrals.manage', 'reviewer not a party; reason required', 'decision/granted/reward', 'review/signals/audit; grant once if approved'),
  row('POST', '/api/admin/power/notifications/send', 'cap:notifications.send', 'one active non-self target; support customer/captain only; reason+rate limit', 'notificationId/userId', 'support-category notification/audit'),
  row('GET', '/api/admin/power/incident-switches', 'cap:system.manage', 'active developer role + system.manage only', 'switches[]', 'none'),
  row('POST', '/api/admin/power/incident-switches', 'cap:system.manage', 'known switch + boolean paused + reason', 'switch/switches[]', 'incident setting/audit'),
  row('GET', '/api/admin/power/settings', 'cap:settings.view', 'known catalog only; unknown rows counted hidden, never raw', 'settings[]/hiddenCount/canManage', 'none'),
  row('POST', '/api/admin/power/settings', 'cap:settings.manage (+system.manage for incident.kill.*)', 'non-cache setting keys only; catalog value validated; reason required', 'settings[]/hiddenCount', 'setting/audit'),

  row('POST', '/api/admin/users/:id/multi-role', 'cap:users.mode', 'admin/developer only; developer grant developer-only; admin/developer target developer-only', 'limited user unless users.view', 'roles/sessions/audit'),
  row('GET', '/api/admin/export/orders.csv', 'cap:exports.orders', 'all orders; support denied', 'CSV allowlist columns, formula-escaped', 'audit; rate limit'),
  row('GET', '/api/admin/export/users.csv', 'cap:exports.users', 'all users; support denied', 'CSV allowlist columns, formula-escaped', 'audit; rate limit'),
  row('GET', '/api/admin/export/ledger.csv', 'cap:exports.ledger', 'all ledger; support denied', 'CSV allowlist columns, formula-escaped', 'audit; rate limit'),
  row('GET', '/api/admin/export/complaints.csv', 'cap:exports.complaints', 'all complaints; support denied', 'CSV allowlist columns, formula-escaped', 'audit; rate limit'),
  row('GET', '/api/admin/coupons', 'role+cap:admin,developer:coupons.view', 'support hard-denied even if granted', 'coupons[]', 'none'),
  row('POST', '/api/admin/coupons', 'role+cap:admin,developer:coupons.manage', 'support hard-denied even if granted', 'coupon', 'coupon/audit'),
  row('GET', '/api/admin/coupons/:id', 'role+cap:admin,developer:coupons.view', 'support hard-denied even if granted', 'coupon or 404', 'none'),
  row('PATCH', '/api/admin/coupons/:id', 'role+cap:admin,developer:coupons.manage', 'support hard-denied even if granted', 'coupon', 'coupon/audit'),
  row('DELETE', '/api/admin/coupons/:id', 'role+cap:admin,developer:coupons.manage', 'support hard-denied; used coupon deactivates', 'ok/deactivated', 'coupon delete/deactivate/audit'),
  row('GET', '/api/admin/dashboard', 'cap:dashboard.view', 'each section/key own cap; support scoped complaints/parties/orders', 'dashboard section/full legacy payload filtered by cap', 'document expiry sweep'),
  row('POST', '/api/admin/users/:id/verify', 'cap:verification.review', 'captain target; not self; documents approved', 'limited user unless users.view', 'verification/audit/notification/referral'),
  row('POST', '/api/admin/users/:id/reject-verification', 'cap:verification.review', 'captain target; not self; reason required', 'limited user unless users.view', 'verification/audit/notification; offer invalidation'),
  row('POST', '/api/admin/users/:id/request-verification-changes', 'cap:verification.review', 'captain target; not self; reason required', 'limited user unless users.view', 'verification/audit/notification; offer invalidation'),
  row('POST', '/api/admin/users/:id/suspend', 'cap:users.ban', 'non-privileged target only', 'limited user unless users.view', 'suspend/sessions/audit/notification'),
  row('POST', '/api/admin/users/:id/activate', 'cap:users.ban', 'hierarchy: support cannot activate privileged/self; admin cannot activate developer; deleted never', 'limited user unless users.view', 'activate/audit'),
  row('POST', '/api/admin/users/:id/lift-order-suspension', 'cap:users.ban', 'hierarchy: support cannot lift privileged/self; admin cannot lift developer', 'limited user unless users.view', 'suspension lift/audit'),
  row('POST', '/api/admin/users/:id/lift-trust-probation', 'cap:users.ban', 'hierarchy: support cannot lift privileged/self; admin cannot lift developer; reason required', 'limited user unless users.view', 'probation lift/audit/notification'),
  row('POST', '/api/admin/users/:id/phone-verification/confirm', 'cap:verification.review', 'target user; reason required; not self', 'limited user unless users.view', 'phone verified/challenges/audit/notification'),
  row('POST', '/api/admin/users/:id/phone-verification/reject', 'cap:verification.review', 'target user; reason required; not self', 'limited user unless users.view', 'phone failed/challenges/audit/notification'),
  row('POST', '/api/admin/point-purchases/:id/confirm', 'cap:points.manage', 'admin/developer only in effect; not own purchase', 'purchase', 'points/ledger/audit/notification once'),
  row('POST', '/api/admin/point-purchases/:id/reject', 'cap:points.manage', 'admin/developer only in effect; not own purchase; reason required', 'purchase', 'purchase state/audit/notification'),
  row('POST', '/api/admin/point-purchases/:id/fail', 'cap:points.manage', 'admin/developer only in effect; not own purchase; reason required', 'purchase', 'purchase state/audit/notification'),
  row('POST', '/api/admin/point-purchases/:id/expire', 'cap:points.manage', 'admin/developer only in effect; not own purchase', 'purchase', 'purchase state/audit/notification'),
  row('POST', '/api/admin/point-purchases/:id/refund', 'cap:points.manage', 'admin/developer only in effect; not own purchase; reason required', 'purchase', 'refund/dispute/ledger/audit/notification'),
  row('POST', '/api/admin/point-purchases/:id/dispute', 'cap:points.manage', 'admin/developer only in effect; not own purchase; reason required', 'purchase', 'purchase dispute/audit/notification'),
  row('POST', '/api/admin/point-purchases/:id/resolve', 'cap:points.manage', 'admin/developer only in effect; not own purchase; reason required; credited dispute only', 'purchase', 're-credit clawed points, clear hold, audit/notification'),
  row('POST', '/api/admin/fee-tiers', 'cap:fees.tiers', 'admin/developer only in effect; support hard-denied; reason required', 'fee tier', 'tier/audit'),
  row('POST', '/api/admin/fee-tiers/:id/deactivate', 'cap:fees.tiers', 'admin/developer only in effect; support hard-denied; reason required', 'fee tier', 'tier deactivate/audit'),
  row('POST', '/api/admin/users/:id/documents', 'cap:documents.upload', 'developer/admin/support; captain target; not self; however sent outside system', 'document metadata + document state', 'upload on behalf/audit/notification; verification reset'),
  row('DELETE', '/api/admin/users/:id/documents/:id', 'cap:documents.upload', 'developer/admin/support; document belongs to captain; not self', 'ok or 404', 'delete on behalf/audit; verification reset'),
  row('GET', '/api/admin/documents/:id', 'cap:documents.view', 'captain document; image only here', 'document + image data', 'audit view'),
  row('POST', '/api/admin/documents/:id/review', 'cap:documents.review', 'captain document; rejection reason required', 'document metadata', 'review/audit/notification; offer invalidation'),
  row('POST', '/api/admin/incidents', 'cap:trust.manage', 'customer/captain target; order party=target if linked', 'incident/limited user unless users.view', 'incident/audit'),
  row('POST', '/api/admin/incidents/:id/review', 'cap:trust.manage', 'incident target; decision rules', 'incident/limited user unless users.view', 'incident/probation/audit/notification'),
  row('POST', '/api/admin/fraud-flags/:id/review', 'cap:trust.manage', 'flag target; never self; reason required; no automatic penalty', 'flag status only', 'flag/audit'),
  row('POST', '/api/admin/complaints/:id/status', 'cap:complaints.manage', 'support scoped to own/unassigned complaint; outcome rules for disputes', 'complaint/limited order for support', 'complaint/order/incident/audit/notifications'),
];

// Namespace guards are not endpoints; they are recorded so extraction does
// not silently lose the privileged-role gate in front of each family.
const NAMESPACE_GUARDS = [
  { prefix: '/api/admin/power/', access: PRIV, note: 'then route capability; unknown power route 404' },
  { prefix: '/api/admin/', access: PRIV, note: 'then mapped capability; unknown admin route requires dashboard.view then 404' },
  { prefix: '/api/admin/export/', access: 'cap:exports.*', note: 'dataset capability derived from suffix' },
  { prefix: '/api/admin/coupons', access: 'role+cap:admin,developer:coupons.*', note: 'support hard-denied before capability check' },
  { prefix: '/api/admin/documents', access: 'cap:documents.view', note: 'review subroute upgrades to documents.review' },
  { prefix: '/api/admin/point-purchases', access: 'cap:points.manage', note: 'support hard-denied in handler' },
  { prefix: '/api/admin/fee-tiers', access: 'cap:fees.tiers', note: 'support hard-denied in handler' },
  { prefix: '/api/admin/incidents', access: 'cap:trust.manage', note: 'customer/captain targets only' },
  { prefix: '/api/admin/complaints', access: 'cap:complaints.manage', note: 'support complaint scope in handler' },
];

function normalizeRegexPattern(raw) {
  if (raw.includes('me\\/sessions') && raw.includes('[a-f0-9]')) return '/api/me/sessions/:sessionId';
  let pattern = raw.replaceAll('\\/', '/').replaceAll('\\.', '.');
  pattern = pattern
    .replace(/\(\?:\/\([a-z-]+(?:\|[a-z-]+)+\)\)\?/g, '/:action?')
    .replace('(?:/([^/]+))?', '/:action?')
    .replace(/\(\?:[^)]*\)/g, '')
    .replace(/\((?:orders\|users\|ledger\|complaints)\)\.csv/g, ':dataset.csv')
    .replace(/\((?:[a-z-]+(?:\|[a-z-]+)+)\)/g, ':action')
    .replace(/\(\[\^\/\]\+\)/g, ':id')
    .replace(/\(\[a-z0-9_-\]\+\)/gi, ':provider')
    .replace(/\[[^\]]+\]\+/g, ':id');
  // Session ids are a constrained hex group with a nested optional group;
  // the generic replacements above leave its tail behind.
  pattern = pattern.replace(/\/api\/me\/sessions\/:id.*$/, '/api/me/sessions/:sessionId');
  return pattern;
}

// Extract canonical route patterns from a server source file. Literal paths
// come from pathname comparisons/includes arrays in the API handler; dynamic
// patterns come from pathname.match regexes and the coupon .test regex.
// Returns { patterns:Set<string>, guards:Set<string>, actions:Map } where
// actions maps a dynamic pattern to its literal action alternatives.
function extractRoutePatterns(source) {
  const handlerStart = source.indexOf("pathname === '/api/health'");
  const src = handlerStart >= 0 ? source.slice(handlerStart) : source;
  const patterns = new Set();
  const guards = new Set();
  const actions = new Map();

  for (const match of src.matchAll(/pathname\.startsWith\('(\/api\/[^']*)'\)/g)) guards.add(match[1]);
  const namespaceOnly = new Set(['/api/admin/documents', '/api/admin/point-purchases', '/api/admin/complaints']);
  for (const match of src.matchAll(/['"](\/api\/[A-Za-z0-9_.\/-]+)['"]/g)) {
    const path = match[1];
    if (path.endsWith('/') || namespaceOnly.has(path)) { guards.add(path); continue; }
    patterns.add(path);
  }
  // Scan regex literals by hand: character classes such as [^/] contain a
  // slash that must not terminate the literal.
  const regexLiterals = [];
  for (const start of src.matchAll(/pathname\.match\(\/\^/g)) {
    let i = start.index + start[0].length;
    let inClass = false;
    let raw = '';
    while (i < src.length) {
      const ch = src[i];
      if (ch === '\\') { raw += ch + (src[i + 1] || ''); i += 2; continue; }
      if (ch === '[') inClass = true;
      if (ch === ']') inClass = false;
      if (ch === '/' && !inClass) break;
      if (ch === '\n') break;
      raw += ch; i += 1;
    }
    if (raw.endsWith('$')) regexLiterals.push(raw.slice(0, -1));
  }
  for (const raw of regexLiterals) {
    const pattern = normalizeRegexPattern(raw);
    patterns.add(pattern);
    const alternatives = [...raw.matchAll(/\(([a-z-]+(?:\|[a-z-]+)+)\)/g)]
      .flatMap((m) => m[1].split('|'));
    if (alternatives.length) actions.set(pattern, [...new Set(alternatives)].sort());
  }
  for (const start of src.matchAll(/\/\^(?=\\\/api)/g)) {
    let i = start.index + 2;
    let inClass = false;
    let raw = '';
    while (i < src.length) {
      const ch = src[i];
      if (ch === '\\') { raw += ch + (src[i + 1] || ''); i += 2; continue; }
      if (ch === '[') inClass = true;
      if (ch === ']') inClass = false;
      if (ch === '/' && !inClass) break;
      if (ch === '\n') break;
      raw += ch; i += 1;
    }
    if (!raw.endsWith('$') || !src.slice(i).startsWith('/.test(pathname)')) continue;
    // A literal order action in a helper regex (body-size caps) is the
    // same dynamic route, not a separate pattern.
    const pattern = normalizeRegexPattern(raw.slice(0, -1))
      .replace(/^\/api\/orders\/:id\/[a-z-]+$/, '/api/orders/:id/:action?');
    if (pattern.startsWith('/api/') && pattern.includes(':')) patterns.add(pattern);
  }
  // The order/support dynamic action is a bare ([^/]+) group; its literal
  // alternatives live in action === comparisons inside each handler block.
  const orderActions = [...src.matchAll(/action === '([a-z-]+)'/g)].map((m) => m[1]);
  const knownOrder = ['offers', 'accept-offer', 'reject-offer', 'transition', 'purchase',
    'price-approval', 'confirm-receipt', 'delivery-code', 'delivery-code-verify',
    'cancel', 'dispute', 'rating', 'complaint'];
  actions.set('/api/orders/:id/:action?', knownOrder.filter((a) => orderActions.includes(a)).sort());
  return { patterns, guards, actions };
}

function registryPatterns() {
  const patterns = new Set();
  for (const route of ROUTES) {
    let pattern = route.path
      .replace('/:sessionId', '/:sessionId')
      .replace(/\/:(id|provider|dataset|action)(?=\/|$|\.)/g, '/:$1');
    // Expanded action rows collapse back to their dynamic parent pattern.
    pattern = pattern
      .replace(/^\/api\/orders\/:id(?:\/[a-z-]+)?$/, '/api/orders/:id/:action?')
      .replace(/^\/api\/support\/threads\/:id(?:\/[a-z-]+)?$/, '/api/support/threads/:id/:action?')
      .replace(/^\/api\/team\/tasks\/:id\/[a-z]+$/, '/api/team/tasks/:id/:action')
      .replace(/^\/api\/admin\/users\/:id\/(?!multi-role$|documents$)[a-z-]+$/, '/api/admin/users/:id/:action')
      .replace(/^\/api\/admin\/export\/(?:orders|users|ledger|complaints)\.csv$/, '/api/admin/export/:dataset.csv')
      .replace(/^\/api\/admin\/users\/:id\/phone-verification\/[a-z]+$/, '/api/admin/users/:id/phone-verification/:action')
      .replace(/^\/api\/admin\/point-purchases\/:id\/[a-z]+$/, '/api/admin/point-purchases/:id/:action')
      .replace(/^\/api\/admin\/coupons\/:id$/, '/api/admin/coupons/:id');
    patterns.add(pattern);
  }
  return patterns;
}

module.exports = { ROUTES, NAMESPACE_GUARDS, extractRoutePatterns, registryPatterns, normalizeRegexPattern };
