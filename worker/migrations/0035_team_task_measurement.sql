-- Team task measurement: support lifecycle events (cycle/reopen), first
-- response / assignment / resolution / SLA indicators, and staff task
-- sessions (start/pause/resume/close). Runtime ensure creates the same
-- objects; do not apply blindly to production — reconcile the D1
-- migration ledger and actual schema first (docs/DEPLOYMENT.md).
ALTER TABLE support_threads ADD COLUMN resolved_at TEXT;
ALTER TABLE support_threads ADD COLUMN cycle_no INTEGER NOT NULL DEFAULT 1;
ALTER TABLE support_threads ADD COLUMN reopened_count INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS support_thread_events (
  id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, actor_id TEXT, actor_role TEXT,
  event_type TEXT NOT NULL CHECK(event_type IN ('created','assigned','claimed','transferred','first_response','staff_reply','customer_reply','internal_note','status_changed','resolved','closed','reopened')),
  from_status TEXT, to_status TEXT, assignee_id TEXT,
  cycle_no INTEGER NOT NULL DEFAULT 1, metadata TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS team_task_sessions (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'support' CHECK(category IN ('support','orders','verification','accounting','development','other')),
  thread_id TEXT, order_id TEXT,
  status TEXT NOT NULL DEFAULT 'running' CHECK(status IN ('running','paused','closed')),
  started_at TEXT NOT NULL, last_resumed_at TEXT, paused_at TEXT,
  closed_at TEXT, closed_by TEXT,
  accumulated_seconds INTEGER NOT NULL DEFAULT 0 CHECK(accumulated_seconds>=0),
  note TEXT, idempotency_key TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_support_events_thread_created
  ON support_thread_events(thread_id, created_at, id);
CREATE INDEX IF NOT EXISTS idx_support_events_type_created
  ON support_thread_events(event_type, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_support_events_actor_created
  ON support_thread_events(actor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_team_tasks_user_status
  ON team_task_sessions(user_id, status, updated_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_team_tasks_one_running
  ON team_task_sessions(user_id) WHERE status='running';
CREATE UNIQUE INDEX IF NOT EXISTS idx_team_tasks_idempotency
  ON team_task_sessions(user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

-- Backfill only facts already stored on the thread row (creation, first
-- response, assignment, close). No invented actor for first response.
INSERT OR IGNORE INTO support_thread_events
  (id,thread_id,actor_id,actor_role,event_type,to_status,assignee_id,cycle_no,metadata,created_at)
SELECT 'sev_backfill_created_' || id, id, user_id, NULL, 'created', 'open', assigned_to, 1,
  '{"backfilled":true}', created_at FROM support_threads;
INSERT OR IGNORE INTO support_thread_events
  (id,thread_id,actor_id,actor_role,event_type,to_status,assignee_id,cycle_no,metadata,created_at)
SELECT 'sev_backfill_first_' || id, id, assigned_to, NULL, 'first_response', NULL, assigned_to, 1,
  '{"backfilled":true}', first_response_at FROM support_threads WHERE first_response_at IS NOT NULL;
INSERT OR IGNORE INTO support_thread_events
  (id,thread_id,actor_id,actor_role,event_type,to_status,assignee_id,cycle_no,metadata,created_at)
SELECT 'sev_backfill_assign_' || id, id, assigned_to, NULL, 'assigned', NULL, assigned_to, 1,
  '{"backfilled":true}', assigned_at FROM support_threads
WHERE assigned_at IS NOT NULL AND assigned_to IS NOT NULL;
INSERT OR IGNORE INTO support_thread_events
  (id,thread_id,actor_id,actor_role,event_type,to_status,assignee_id,cycle_no,metadata,created_at)
SELECT 'sev_backfill_closed_' || id, id, assigned_to, NULL, 'closed', 'closed', assigned_to, 1,
  '{"backfilled":true}', closed_at FROM support_threads WHERE closed_at IS NOT NULL;
