# Problems and Solutions — Captain Ingobia

Record every problem, cause, solution, and preventive check so recurrence is solved from this record (احمد, 2026-12-31).

## Google return lands as guest / slow completion
- Cause: pending attempt only in sessionStorage; Worker schema/seed checks on every API request.
- Solution: mirror pending attempt to local+session storage, URL return marker, auth landing; schema init once per isolate, batched checks, JWKS cache.
- Prevention: google-return and google-speed tests.

## Blank home
- Cause: boot awaited API before first render; blocked localStorage crashed startup.
- Solution: render shell first, API timeout, safe storage, visible fallback.
- Prevention: blank-page regression test.

## android/local.properties published
- Cause: publish manifest included a gitignored local file.
- Solution: scripts/check-publish-manifest.mjs rejects local/secret paths.
- Prevention: publish-guard test; run checker before every push.

## Direct /trust returned home
- Cause: no physical route page/rewrite for direct load.
- Solution: public/trust/index.html, account-deletion page, redirects, route parser.
- Prevention: direct-route tests.

## Team idle / incomplete
- Cause: only one member tasked; replies without next task.
- Solution: different timed task per member, next task immediately on reply, silent self-check.
- Prevention: captain-ingobia-self-check schedule.

## وصلني unreadable in dark / bottom nav covers step 3 / auth empty space
- Cause: hero-ride inherited white text while dark `--primary-dark` is near-white (#cff7ec); wrap bottom padding did not clear nav + sticky actions; auth card floated centred in a full-height void; secondary text small/low contrast.
- Solution: explicit hero-ride colours both themes (dark #163a30/#123f35, text #f3f6f4, small #c9dcd4, all ≥4.5); `--safe-bottom` + scroll-padding 168px; sticky actions with live sticky total above nav; step 3 grouped المبلغ/مين ينفّذ/الملخص; auth surface card + benefits strip; muted #4d5f59 light / #c2d0c9 dark, body 17px, secondary .94rem. Home kept rich, rhythm tightened.
- Prevention: tests/instinct-ux.test.js contrast + safe-bottom + grouping assertions.

## ChatGPT review: completed order could miss ledger / raw ranking / secret fallback / coupon retry
- Cause: Worker completion ran sequential statements after claiming `completed` (failure left completed order without ledger/balance effects, code already consumed); captain ranking eligibility used raw `completedOrders` while activity rank used effective orders (50 farmed orders with one customer qualified); production silently fell back to scrypt/PBKDF2 without `DELIVERY_CODE_SECRET`; coupon redemption had no idempotency key, so a retry could grant twice within limits.
- Solution: one conditional D1 batch consumes the code, claims completion computing fee/exemption/fare-credit in SQL, debits balances, and inserts ledger/audit/notifications together; retry on a completed order repairs missing ledger rows from stored order fields without re-debiting balances. Ranking eligibility uses `effectiveCompletedOrders >= 50` in Node, Worker and UI copy. Production requires `DELIVERY_CODE_SECRET` (min 16 chars, `SESSION_SECRET` is not a substitute) and fails closed with `503 delivery_code_secret_not_configured`; no-secret fallback only for explicit local/test. Coupon redemption accepts `Idempotency-Key`/`idempotencyKey` with a unique `(user_id, idempotency_key)` index; same key+code returns the original redemption, same key+different code is `409`. Developer coupon creation/definition/editing authority kept per احمد explicit rule; support remains denied.
- Prevention: tests/review-fixes.test.js (batch-failure rollback + retry, concurrent verify once, missing-ledger repair, raw-vs-effective ranking Node+Worker+UI, missing-secret Node+Worker+local fallback, coupon idempotency Node+Worker concurrent). Before deploying: set/verify a strong `DELIVERY_CODE_SECRET` in Worker secrets, otherwise delivery-code flows correctly fail closed.

## ChatGPT multi-role review: support final decisions / general PII / developer export
- Cause: PRIVILEGED_ROLES (admin+support+developer) shared order PII reads and dashboard payload; support could post terminal complaint status + dispute outcome affecting order/trust; developer could export users/orders/ledger/complaints CSV and received unredacted dashboard.
- Solution: support complaint status is reviewing-only (no proven/rejected/resolved/outcome, no trust-incident decision), claims assignment (complaints.assigned_to/assigned_at, migration 0014), dashboard shows only assigned-or-unassigned-open complaints with separate minimal DTOs (no phones/addresses/passenger/recipient/invoice). Support/developer direct order read is party-or-admin only; orderView PII is admin/party only. Developer dashboard is technical aggregates + sanitized provider/audit rows, no users/orders/complaints/ledger/PII, and all CSV export is admin-only. Developer coupon CRUD kept per احمد explicit rule; support coupon access remains denied.
- Prevention: tests/role-security.test.js (Node+Worker IDOR, reviewing-only matrix, DTO PII scan, export matrix, developer coupon kept, admin full) + updated multi-role tests.

## ChatGPT FCM review: sensitive lock-screen payload / device rebind leak
- Cause: FCM payload carried real notification title/body plus orderId/notificationId; outbox join did not require `d.user_id=p.user_id`; re-binding a shared-device token to a new account left the prior owner's pending deliveries queued; client cached only the FCM token so account switch did not re-register; logout did not unregister; channel visibility was public; account deletion deleted devices before deliveries.
- Solution: generic payload only (`انجوبيا` / `عندك تحديث جديد`, `data={type:update}`) in Node+Worker builders and foreground local notification; Android `visibility=PRIVATE`, channel `VISIBILITY_PRIVATE` (0). Ownership `d.user_id=p.user_id` + `n.user_id=d.user_id` on select and atomic claim, conditional final updates. Token rebind cancels prior owner's pending in the same batch/transaction before rebind; unregister-by-token and logout `pushToken` disable + cancel; client re-registers on `ingobia:auth-changed`/storage auth change and unregisters before logout. Account deletion order: notification_deliveries → push_devices → notifications.
- Prevention: tests/fcm-privacy.test.js (generic/private payload Node+Worker, rebind cancellation, mismatched ownership never sends, logout disable/cancel, deletion order, client auth-change/unregister/visibility assertions).

## Account export truncation/PII and deletion guards
- Cause: personal export silently stopped at 1000 rows (100 for coupon redemptions), omitted balances/purchases/usage/referrals/safety/delivery-code/push/audit collections, and reused party order/complaint/rating views that exposed counterparty id/name/phone/plate; deletion only blocked active orders, so open complaints, pending point purchases and positive fare-credit/fee-exemption/point balances could be stranded; CSV formula guard missed whitespace/tab/control prefixes.
- Solution: Node+Worker page internally at 1000 rows until complete with `exportMeta.complete/truncated/counts`; export-specific DTOs replace counterparties with role/isSelf and direction, exclude document images and password/session/push/delivery-code/payment secrets; deletion returns all blockers (`active_order`, `open_complaint`, `pending_point_purchase`, `positive_balance`) and deletes notification deliveries first (FK), then notifications/devices/sessions/identities/saved data/documents before anonymizing; Worker personal/CSV exports explicitly send `Cache-Control: no-store`; CSV guard prefixes cells whose first non-whitespace/control character is `= + - @`.
- Prevention: tests/account-export-deletion.test.js (Node+Worker >1000 notifications, collection completeness, counterparty/secret scan, blocker matrix, FK check after deletion, CSV whitespace/tab formula + no-store) and launch-readiness open-complaint deletion assertions. Retention periods are proposals only in docs/DATA-RETENTION-PROPOSALS.md until legal/owner approval.

## Captain documents could verify without approved documents / replacement kept approval
- Cause: admin account `verify` never checked `captain_documents`; uploading a replacement left the old approved row current and only set the account pending, with no superseded/expired states, no self-review block, no upload quota/rate limit, and image validation checked magic bytes only (a 12-byte fake PNG passed).
- Solution: account verification requires every required document (national id, driving licence, vehicle licence, vehicle photo for every known vehicle; unknown vehicle fail-closed with all four) to be currently `approved` and unexpired, else `409 captain_documents_incomplete` with missing/status detail. Replacement marks prior same-type rows `superseded` and returns the account to `pending` until re-review; deleting an approved/pending document does the same. Review accepts optional future `expiresAt`; expired pending/approved documents transition to `expired`, un-verify the account, notify the captain and audit the transition. Admin view/review/account-verify of one's own documents/account is `403 self_review_forbidden`; document review is pending-only so decisions cannot flip. Uploads are rate-limited (12/hour/captain) with retained quota (24 documents / 16MB), and structural PNG/JPEG/WebP dimension parsing (no decoder dependency) enforces 300x200 minimum and 8000px/20MP maximum. Every view, decision, upload (with superseded ids), deletion and expiry is audited. Schema/migration 0015 adds superseded/expired states, expiry and dimensions (table rebuild for old CHECK constraints).
- Prevention: tests/captain-documents.test.js (Node+Worker verify gate, small-image rejection, pending-only review, replacement supersede + re-review, expiry un-verify, audit actions, self-review block, quota, rate limit, schema/migration states); existing verification tests now upload and approve all four documents via tests/helpers/captain-documents.js. Storage encryption/R2 remains a proposal only in docs/CAPTAIN-DOCUMENT-STORAGE-PROPOSAL.md; current data-URL storage must not be claimed as secure.

## Point purchase fulfillment / manual confirm safety
- Cause: Worker confirm claimed `confirmed` before a separate wallet/ledger batch and notification, so failure could leave a confirmed purchase without points/ledger; idempotency was optional; manual confirm needed no transfer reference and a multi-role owner could confirm their own purchase; fulfillment did not re-check that the captain account was still active; provider webhooks could confirm with an unstored checkout id; expired/failed/refunded/disputed had no lifecycle handling.
- Solution: required validated idempotency key (UI retains one attempt key), 24-hour expiry with lazy + Worker Cron sweep, active-account guard at creation and fulfillment, self-review forbidden for every manual purchase action, unique required manual transfer reference matching the captain-supplied reference when present, provider checkout/provider/amount/currency exact match, and lifecycle `pending/confirmed/rejected/failed/expired/disputed/refunded` in Node+Worker without activating any provider. Worker fulfillment/refund/transitions are one conditional D1 batch gated by a per-attempt `fulfillment_token` (claim + wallet + ledger + audit + notification/outbox); refund debits points with a negative ledger row or moves to `disputed` if points were already spent. Migration `0016_point_purchase_safety.sql` adds transfer/status/refund/dispute/token columns and unique transfer/provider-checkout indexes.
- Prevention: tests/point-purchase-safety.test.js (Node required key/reference, self-review, suspended account, unique reference, dispute/refund/fail/expire, webhook checkout mismatch + chargeback/refund/failed; Worker forced batch-failure rollback, concurrent confirms credit once, Cron expiry; schema/UI contract). Before deploy, check existing duplicate non-null transfer references/provider checkout ids before creating the unique indexes; no real provider is activated by this work.
