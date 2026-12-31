# Captain document storage proposal — NOT implemented

Current state: when `CAPTAIN_DOCUMENT_UPLOADS_ENABLED=1`, document images are
stored as data URLs in `captain_documents.data_url` (Node SQLite / Worker D1).
That is acceptable only for controlled pre-launch testing. It is **not**
encrypted at the application layer, bloats database backups, and must not be
described to users or captains as secure document storage.

## Proposed production design (needs احمد + legal approval before enabling)

1. **Private Cloudflare R2 bucket** (no public access, no public URL) bound to
   the Worker only. Object key: random UUID, never captain id/document type in
   a guessable path. D1 keeps metadata only: key, SHA-256, MIME, dimensions,
   status, expiry, reviewer, audit references.
2. **Envelope encryption before upload**: per-object random AES-GCM data key;
   data key wrapped by a KMS/secret-held master key rotated on a schedule.
   Store only ciphertext in R2. Decryption happens in the Worker for an
   authorized admin view and is never cached (`Cache-Control: no-store`).
3. **Access**: admin-only, no self-review (already enforced), every view and
   decision audited (already enforced), short-lived signed access only if a
   direct download is ever required; default is Worker-proxied bytes.
4. **Lifecycle**: superseded/expired/rejected images follow the retention
   proposal in `docs/DATA-RETENTION-PROPOSALS.md` (not approved policy);
   deletion removes object + wrapped key and audits the deletion. Backups of
   R2/D1 must age out on the same schedule; legal hold overrides purge.
5. **Migration**: dual-write new uploads to R2, backfill existing data URLs,
   verify SHA-256 per object, then null `data_url` and drop the column in a
   later migration. Rollback keeps D1 metadata authoritative.
6. **Abuse controls already in code**: 2MB/image, 12 uploads/hour/captain,
   24 retained documents / 16MB retained per captain, structural image
   dimension validation (300×200 minimum, 8000px / 20MP maximum) without a
   decoder dependency. A real decoder/re-encode step (strip EXIF, normalize
   format) should be added with the R2 move.

Open decisions: R2/KMS provider and cost, master-key custody/rotation owner,
retention periods, Egyptian legal/licensing requirements for identity and
vehicle documents, and whether uploads stay disabled until this lands.
