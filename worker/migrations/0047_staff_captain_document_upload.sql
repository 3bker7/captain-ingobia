-- Staff upload captain documents on his behalf (احمد, 2027-01-02 11:14):
-- developer/admin/support put the captain's documents from their panel
-- however he sent them outside the system (no channel integration); who uploaded is
-- recorded. Runtime ensure in Node/Worker adds the same columns; do not
-- apply blindly to production without reconciling the D1 migration ledger.
ALTER TABLE captain_documents ADD COLUMN uploaded_by TEXT;
ALTER TABLE captain_documents ADD COLUMN submission_source TEXT NOT NULL DEFAULT 'captain' CHECK(submission_source IN ('captain','staff'));
