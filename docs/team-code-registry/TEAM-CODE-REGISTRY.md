# Team Code Registry — Captain Ingobia

Rule (احمد, 2026-12-31): team members also write code; بيرو inspects it, records it on GitHub, then assembles/integrates what passes. Problems and their solutions are recorded so recurrence can be solved from the record.

| Date | Owner | Task | Link/files | Status | Inspection/tests | Error |
|---|---|---|---|---|---|---|
| 2026-12-31 | ChatGPT | Account index UX | ChatGPT conversation 6b354cbe | inspected, integrated locally | profile-index tests | none |
| 2026-12-31 | ChatGPT | Delivery code, Rank, coupon economy logic + security review | ChatGPT conversation 6b354cbe | inspected, integrated locally (atomic Worker completion + ledger repair, effective-order ranking eligibility, production secret fail-closed, coupon idempotency), no push | tests/review-fixes.test.js + delivery-code/coupons/activity-rank | Developer coupon authority kept per احمد explicit rule; production DELIVERY_CODE_SECRET must be set before deploy |
| 2026-12-31 | Instinct + Gemini/Flow | UX review4, account/logo review | Telegram @Ingobia | inspected, review4 integrated locally | review4 tests | logo still awaits احمد choice |
| 2026-12-31 | Qwen | Rank review + rank_security.test.js | Qwen conversation 28077814; docs/team-code-registry/incoming/qwen-rank-security.test.js | received, inspected, rejected as integration | mock CaptainRankSystem, not a test of Ingobia code; wrong activityRank signature; unconfirmed matching-priority copy rejected | Qwen admitted no live browsing/clone |
| 2026-12-31 | DeepSeek | Coupon logic + delivery-code code | DeepSeek chat | received as text, inspected, not merged as-is (reference only) | بيرو implementation already existed and was hardened instead | first code: 43-char code, plaintext storage, missing column/id, wrong D1 transaction use; corrected version still not integrated verbatim |

No merge without literal text/code and passing tests. No duplication of already implemented work.
| 2026-12-31 | Instinct + Gemini/Flow | UX zip captain-ingobia-ux-d97a28bc.zip | docs/team-code-registry/incoming/captain-ingobia-ux-d97a28bc.zip | inspected in sandbox (48/48 acceptance), sound parts integrated locally, no push | tests/instinct-ux.test.js | Rejected: rank levels promising priority/fee exemptions, duplicate coupon logic, fake onboarding/captain data, theme key mismatch |
| 2026-12-31 | ChatGPT | Multi-role security review 7448476 | ChatGPT conversation 6b361541 | inspected, integrated locally (support reviewing-only+assignment+minimal DTO, developer no PII/financial export, admin-only order PII/export), no push | tests/role-security.test.js + multi-role/coupons | Developer coupon authority kept per احمد explicit rule; dual-approval/session-revocation/audit hash-chain not implemented (needs احمد decision) |
| 2026-12-31 | بيرو | Point purchase safety | src/server.js, worker/src/index.js, public/app.js, worker/migrations/0016_point_purchase_safety.sql | implemented locally, no push, no provider activation | tests/point-purchase-safety.test.js + providers/api | manual/provider lifecycle only until a real adapter is contracted and tested |
| 2026-12-31 | بيرو | Durable rate limits | src/server.js, worker/src/index.js, worker/schema.sql, db/schema.sql, worker/migrations/0018_rate_limits.sql, .env.example | implemented locally, no push | tests/rate-limits.test.js + hardening/captain-documents | XFF/TRUST_PROXY removed; coupon/complaint/FCM/export buckets added |

