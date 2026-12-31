# Data retention proposals — NOT policy

These periods are engineering proposals for Egyptian legal/owner review. They are **not approved policy**, are not promised to users, and no automatic purge job implements them yet. Do not publish these numbers as commitments until legal counsel and احمد approve them and deletion jobs/audit are built and tested.

| Data | Proposed retention | Rationale / note |
| --- | --- | --- |
| Expired sessions | Delete 30 days after expiry | Security forensics without keeping dead credentials |
| Phone verification challenges | Delete 30 days after expiry/verification | OTP abuse review window |
| Push devices inactive | Disable after 180 days unseen; delete token after 1 year | Avoid stale-device notifications |
| Notification deliveries | 1 year | Delivery dispute/debugging window |
| Notifications | 1 year after read; 2 years unread | User history vs minimization |
| Delivery confirmation codes | 90 days after terminal state | Dispute window; hashes only, never plaintext |
| Captain document images | While verification active + 1 year after rejection/deletion | Identity fraud review; needs secure object storage decision |
| Complaints and trust incidents | 3 years after terminal decision | Repeat-abuse and dispute evidence |
| Safety violations / fraud flags | 3 years after closure | Repeat-abuse prevention |
| Orders, ledger, point purchases, coupon redemptions | 5 years after completion | Financial/tax/audit proposal; confirm Egyptian requirements |
| Consent records | Account life + 5 years | Prove terms accepted |
| Audit log | 5 years, append-only/exported copy | Accountability; tamper-evidence still open |
| Deleted-account anonymized shell | Until linked order/financial/audit retention expires, then hard-delete review | FK integrity for retained records |

Open decisions: exact Egyptian consumer/tax/transport retention duties, document-image storage and access logging, backup expiry (backups must age out on the same schedule), legal holds, and user-facing wording after approval.
