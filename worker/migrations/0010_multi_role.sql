-- Multi-role owner/staff switching. Base users.role is unchanged; only
-- explicitly granted accounts may persist an active_role.
ALTER TABLE users ADD COLUMN multi_role_enabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN granted_roles TEXT;
ALTER TABLE users ADD COLUMN active_role TEXT;
CREATE INDEX IF NOT EXISTS idx_users_multi_role ON users(multi_role_enabled, active_role);
