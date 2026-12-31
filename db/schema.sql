-- كابتن انجوبيا — PostgreSQL production schema
-- Local/dev runtime currently uses SQLite with the same logical tables.
-- Money is stored as numeric(12,2); all financial writes must run in transactions.

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('customer','captain','admin')),
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  email TEXT UNIQUE,
  password_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  verification_status TEXT NOT NULL DEFAULT 'not_required',
  vehicle_type TEXT,
  vehicle_plate TEXT,
  gender TEXT CHECK(gender IS NULL OR gender IN ('male','female')),
  order_suspended_until TIMESTAMPTZ,
  suspension_reason TEXT,
  verification_document_reference TEXT, verification_note TEXT, verification_reviewed_at TIMESTAMPTZ, verification_reviewed_by TEXT REFERENCES users(id),
  referral_code TEXT UNIQUE,
  referred_by TEXT REFERENCES users(id),
  fee_exempt_orders INTEGER NOT NULL DEFAULT 0 CHECK (fee_exempt_orders >= 0),
  fare_credit_balance NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (fare_credit_balance >= 0),
  phone_verified_at TIMESTAMPTZ,
  phone_verification_status TEXT NOT NULL DEFAULT 'unverified', deleted_at TIMESTAMPTZ,
  trust_probation_until TIMESTAMPTZ,
  trust_restriction TEXT NOT NULL DEFAULT 'none' CHECK(trust_restriction IN ('none','monitoring','limited_value','orders_paused')),
  trust_restriction_reason TEXT,
  multi_role_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  granted_roles JSONB,
  granted_role_expiries JSONB,
  active_role TEXT CHECK(active_role IS NULL OR active_role IN ('customer','captain','admin','support','developer')),
  ban_until TIMESTAMPTZ, ban_reason TEXT, closed_at TIMESTAMPTZ, force_profile_completion BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);


CREATE TABLE IF NOT EXISTS auth_identities (
  provider TEXT NOT NULL,
  subject TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY(provider, subject),
  UNIQUE(provider, user_id)
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  active_role TEXT CHECK(active_role IS NULL OR active_role IN ('customer','captain','admin','support','developer')),
  last_seen_at TIMESTAMPTZ, refresh_hash TEXT, prev_refresh_hash TEXT, refresh_expires_at TIMESTAMPTZ, device_label TEXT, revoked_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES users(id),
  captain_id TEXT REFERENCES users(id),
  type TEXT NOT NULL CHECK (type IN ('purchase','pickup_delivery','ride')),
  place_name TEXT NOT NULL,
  pickup_address TEXT NOT NULL,
  dropoff_address TEXT NOT NULL,
  pickup_lat DOUBLE PRECISION,
  pickup_lng DOUBLE PRECISION,
  dropoff_lat DOUBLE PRECISION,
  dropoff_lng DOUBLE PRECISION,
  pickup_pin_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  dropoff_pin_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  pickup_accuracy DOUBLE PRECISION CHECK (pickup_accuracy IS NULL OR (pickup_accuracy > 0 AND pickup_accuracy <= 100000)),
  dropoff_accuracy DOUBLE PRECISION CHECK (dropoff_accuracy IS NULL OR (dropoff_accuracy > 0 AND dropoff_accuracy <= 100000)),
  details TEXT NOT NULL,
  quantity TEXT,
  notes TEXT,
  purchase_estimate NUMERIC(12,2) NOT NULL CHECK (purchase_estimate >= 0),
  proposed_fare NUMERIC(12,2) NOT NULL CHECK (proposed_fare >= 30),
  final_fare NUMERIC(12,2) CHECK (final_fare IS NULL OR final_fare >= 30),
  passenger_count INTEGER CHECK (passenger_count IS NULL OR passenger_count BETWEEN 1 AND 14),
  vehicle_preference TEXT,
  ride_vehicle_type TEXT CHECK (ride_vehicle_type IS NULL OR ride_vehicle_type IN ('taxi','private_car','microbus','motorcycle')),
  preferred_captain_gender TEXT NOT NULL DEFAULT 'any' CHECK (preferred_captain_gender IN ('any','male','female')),
  passenger_gender TEXT CHECK(passenger_gender IS NULL OR passenger_gender IN ('male','female')),
  passenger_relationship TEXT CHECK(passenger_relationship IS NULL OR passenger_relationship IN ('self','son','daughter','husband','wife','relative','other')),
  passenger_name TEXT, passenger_phone TEXT, recipient_name TEXT, recipient_phone TEXT,
  stops TEXT,
  actual_purchase_amount NUMERIC(12,2),
  invoice_object_key TEXT,
  substitute_text TEXT,
  price_approval_status TEXT NOT NULL DEFAULT 'not_needed',
  status TEXT NOT NULL DEFAULT 'published',
  promised_minutes INTEGER,
  platform_fee NUMERIC(12,2),
  standard_platform_fee NUMERIC(12,2),
  fee_exempt_applied BOOLEAN NOT NULL DEFAULT FALSE,
  fare_credit_applied NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (fare_credit_applied >= 0),
  cancelled_by TEXT REFERENCES users(id), pre_dispute_status TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS orders_status_created_idx ON orders(status, created_at DESC);
CREATE INDEX IF NOT EXISTS orders_customer_idx ON orders(customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS orders_captain_idx ON orders(captain_id, created_at DESC);

CREATE TABLE IF NOT EXISTS saved_passengers (
  id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  relationship TEXT NOT NULL CHECK(relationship IN ('self','son','daughter','husband','wife','relative','other')),
  gender TEXT NOT NULL CHECK(gender IN ('male','female')), phone TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_saved_passengers_owner ON saved_passengers(owner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS saved_addresses (
  id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'other' CHECK(kind IN ('home','work','other')),
  address TEXT NOT NULL,
  lat DOUBLE PRECISION CHECK(lat IS NULL OR (lat BETWEEN -90 AND 90)),
  lng DOUBLE PRECISION CHECK(lng IS NULL OR (lng BETWEEN -180 AND 180)),
  pin_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  notes TEXT, is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK((lat IS NULL AND lng IS NULL) OR (lat IS NOT NULL AND lng IS NOT NULL)),
  CHECK(NOT pin_confirmed OR (lat IS NOT NULL AND lng IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_saved_addresses_owner ON saved_addresses(owner_id, is_default DESC, updated_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_saved_addresses_one_default ON saved_addresses(owner_id) WHERE is_default;

CREATE TABLE IF NOT EXISTS offers (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id),
  captain_id TEXT NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL CHECK (kind IN ('accept','negotiate')),
  fare NUMERIC(12,2) NOT NULL CHECK (fare >= 30),
  status TEXT NOT NULL DEFAULT 'pending',
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS one_pending_offer_per_captain_order
  ON offers(order_id, captain_id) WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS safety_violations (
  id TEXT PRIMARY KEY, captain_id TEXT NOT NULL REFERENCES users(id), order_id TEXT REFERENCES orders(id),
  type TEXT NOT NULL, reason TEXT NOT NULL, suspended_until TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS negotiation_usage (
  captain_id TEXT NOT NULL REFERENCES users(id),
  date_key DATE NOT NULL,
  free_used INTEGER NOT NULL DEFAULT 0 CHECK (free_used BETWEEN 0 AND 3),
  paid_used INTEGER NOT NULL DEFAULT 0 CHECK (paid_used >= 0),
  PRIMARY KEY (captain_id, date_key)
);

CREATE TABLE IF NOT EXISTS point_wallets (
  captain_id TEXT PRIMARY KEY REFERENCES users(id),
  balance INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0)
);

CREATE TABLE IF NOT EXISTS point_purchases (
  id TEXT PRIMARY KEY,
  captain_id TEXT NOT NULL REFERENCES users(id),
  points INTEGER NOT NULL CHECK (points > 0),
  amount NUMERIC(12,2) NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  payment_reference TEXT,
  confirmed_by TEXT REFERENCES users(id),
  provider TEXT, provider_checkout_id TEXT, provider_status TEXT,
  currency TEXT NOT NULL DEFAULT 'EGP', idempotency_key TEXT UNIQUE,
  checkout_url TEXT, expires_at TIMESTAMPTZ, confirmed_at TIMESTAMPTZ,
  transfer_reference TEXT, status_reason TEXT, refunded_at TIMESTAMPTZ, disputed_at TIMESTAMPTZ, fulfillment_token TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ledger (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id),
  order_id TEXT REFERENCES orders(id),
  type TEXT NOT NULL,
  amount NUMERIC(12,2) NOT NULL,
  reference TEXT NOT NULL UNIQUE,
  metadata JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY,
  actor_id TEXT REFERENCES users(id),
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  action TEXT NOT NULL,
  metadata JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  order_id TEXT REFERENCES orders(id),
  is_read BOOLEAN NOT NULL DEFAULT FALSE, read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ratings (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id),
  rater_id TEXT NOT NULL REFERENCES users(id),
  ratee_id TEXT NOT NULL REFERENCES users(id),
  stars INTEGER NOT NULL CHECK (stars BETWEEN 1 AND 5),
  tags JSONB,
  comment TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(order_id, rater_id)
);

CREATE TABLE IF NOT EXISTS complaints (
  id TEXT PRIMARY KEY,
  order_id TEXT REFERENCES orders(id),
  reporter_id TEXT NOT NULL REFERENCES users(id),
  against_id TEXT REFERENCES users(id),
  category TEXT NOT NULL,
  details TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open', resolution_note TEXT, resolution_outcome TEXT CHECK(resolution_outcome IS NULL OR resolution_outcome IN ('resume','cancel')), resolved_by TEXT REFERENCES users(id), resolved_at TIMESTAMPTZ, sla_due_at TIMESTAMPTZ, first_response_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS fee_tiers (
  id TEXT PRIMARY KEY,
  min_fare NUMERIC(12,2) NOT NULL CHECK (min_fare >= 30),
  max_fare NUMERIC(12,2),
  fee NUMERIC(12,2) NOT NULL CHECK (fee >= 0),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (max_fare IS NULL OR max_fare >= min_fare)
);

CREATE TABLE IF NOT EXISTS referral_rewards (
  id TEXT PRIMARY KEY,
  referrer_id TEXT NOT NULL REFERENCES users(id),
  referred_id TEXT NOT NULL UNIQUE REFERENCES users(id),
  exempt_orders INTEGER NOT NULL DEFAULT 15,
  status TEXT NOT NULL DEFAULT 'granted',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS fraud_flags (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id),
  order_id TEXT REFERENCES orders(id),
  reason TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'medium',
  status TEXT NOT NULL DEFAULT 'open',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);


CREATE TABLE IF NOT EXISTS provider_events (
  id TEXT PRIMARY KEY, provider TEXT NOT NULL, event_id TEXT NOT NULL,
  event_type TEXT NOT NULL, entity_type TEXT, entity_id TEXT,
  payload_hash TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'received',
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(), processed_at TIMESTAMPTZ,
  UNIQUE(provider, event_id)
);
CREATE TABLE IF NOT EXISTS phone_verification_challenges (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
  phone_e164 TEXT NOT NULL, phone_hash TEXT NOT NULL, code_hash TEXT,
  provider TEXT, provider_message_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending_provider',
  attempts INTEGER NOT NULL DEFAULT 0, max_attempts INTEGER NOT NULL DEFAULT 5,
  expires_at TIMESTAMPTZ NOT NULL, verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS push_devices (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
  provider TEXT NOT NULL DEFAULT 'fcm', platform TEXT NOT NULL,
  token TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active',
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(), created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS notification_deliveries (
  id TEXT PRIMARY KEY, notification_id TEXT NOT NULL REFERENCES notifications(id),
  user_id TEXT NOT NULL REFERENCES users(id), device_id TEXT REFERENCES push_devices(id),
  channel TEXT NOT NULL DEFAULT 'fcm', status TEXT NOT NULL DEFAULT 'pending_provider',
  provider_message_id TEXT, attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TIMESTAMPTZ, last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(notification_id, device_id, channel)
);
CREATE INDEX IF NOT EXISTS idx_provider_events_entity ON provider_events(entity_type, entity_id, received_at DESC);
CREATE INDEX IF NOT EXISTS idx_phone_challenges_user ON phone_verification_challenges(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_push_devices_user ON push_devices(user_id, status);
CREATE INDEX IF NOT EXISTS idx_notification_deliveries_status ON notification_deliveries(status, next_attempt_at);

CREATE TABLE IF NOT EXISTS consent_records (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), document TEXT NOT NULL,
  version TEXT NOT NULL, source TEXT NOT NULL, accepted_at TIMESTAMPTZ NOT NULL,
  UNIQUE(user_id,document,version)
);
CREATE TABLE IF NOT EXISTS captain_documents (
  id TEXT PRIMARY KEY, captain_id TEXT NOT NULL REFERENCES users(id),
  document_type TEXT NOT NULL CHECK(document_type IN ('national_id','driving_license','vehicle_license','vehicle_photo')),
  file_name TEXT, mime_type TEXT NOT NULL, size_bytes INTEGER NOT NULL, sha256 TEXT NOT NULL,
  data_url TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','superseded','expired')),
  review_note TEXT, reviewed_by TEXT, reviewed_at TIMESTAMPTZ, expires_at TIMESTAMPTZ, superseded_at TIMESTAMPTZ,
  image_width INTEGER, image_height INTEGER,
  created_at TIMESTAMPTZ NOT NULL, updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_consent_user ON consent_records(user_id,document,accepted_at DESC);
CREATE INDEX IF NOT EXISTS idx_captain_documents_captain ON captain_documents(captain_id,status,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_complaints_sla ON complaints(status,sla_due_at);

CREATE TABLE IF NOT EXISTS trust_incidents (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), reporter_id TEXT REFERENCES users(id),
  order_id TEXT REFERENCES orders(id), complaint_id TEXT UNIQUE REFERENCES complaints(id),
  type TEXT NOT NULL CHECK(type IN ('theft','fraud','safety','damage','delay','no_show','abuse','payment','quality','other')),
  severity TEXT NOT NULL DEFAULT 'minor' CHECK(severity IN ('minor','medium','serious')),
  status TEXT NOT NULL DEFAULT 'reported' CHECK(status IN ('reported','under_review','proven','rejected','resolved')),
  details TEXT NOT NULL, evidence_note TEXT, review_note TEXT, reviewed_by TEXT REFERENCES users(id), reviewed_at TIMESTAMPTZ,
  probation_until TIMESTAMPTZ,
  restriction TEXT NOT NULL DEFAULT 'none' CHECK(restriction IN ('none','monitoring','limited_value','orders_paused')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_trust_incidents_user_status ON trust_incidents(user_id,status,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_trust_incidents_status_created ON trust_incidents(status,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_trust_incidents_order ON trust_incidents(order_id);
CREATE INDEX IF NOT EXISTS idx_ratings_ratee_rater ON ratings(ratee_id,rater_id);
CREATE INDEX IF NOT EXISTS idx_orders_cancelled_by ON orders(cancelled_by,status);

CREATE TABLE IF NOT EXISTS coupons (
  id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, title TEXT NOT NULL,
  audience TEXT NOT NULL CHECK(audience IN ('customer','captain','both')),
  reward_type TEXT NOT NULL CHECK(reward_type IN ('fee_exempt_orders','negotiation_points','fare_credit')),
  amount NUMERIC(12,2) NOT NULL CHECK(amount > 0), max_redemptions INTEGER CHECK(max_redemptions IS NULL OR max_redemptions > 0),
  per_user_limit INTEGER NOT NULL DEFAULT 1 CHECK(per_user_limit > 0),
  starts_at TIMESTAMPTZ, expires_at TIMESTAMPTZ, active BOOLEAN NOT NULL DEFAULT TRUE,
  redemption_count INTEGER NOT NULL DEFAULT 0 CHECK(redemption_count >= 0),
  created_by TEXT REFERENCES users(id), created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK(expires_at IS NULL OR starts_at IS NULL OR expires_at > starts_at)
);
CREATE TABLE IF NOT EXISTS coupon_redemptions (
  id TEXT PRIMARY KEY, coupon_id TEXT NOT NULL REFERENCES coupons(id), user_id TEXT NOT NULL REFERENCES users(id),
  reward_type TEXT NOT NULL, amount NUMERIC(12,2) NOT NULL CHECK(amount > 0), idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_coupon_redemptions_idempotency ON coupon_redemptions(user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_coupon_redemptions_user ON coupon_redemptions(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_coupon_redemptions_coupon_user ON coupon_redemptions(coupon_id, user_id);

CREATE TABLE IF NOT EXISTS delivery_confirmation_codes (
  id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id),
  customer_id TEXT NOT NULL REFERENCES users(id), captain_id TEXT REFERENCES users(id),
  code_hash TEXT NOT NULL, code_salt TEXT NOT NULL, hash_algo TEXT NOT NULL, code_ciphertext TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','consumed','locked','expired','superseded','frozen')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts >= 0), max_attempts INTEGER NOT NULL DEFAULT 5 CHECK(max_attempts > 0),
  expires_at TIMESTAMPTZ NOT NULL, consumed_at TIMESTAMPTZ, locked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_delivery_codes_one_active ON delivery_confirmation_codes(order_id) WHERE status='active';
CREATE INDEX IF NOT EXISTS idx_delivery_codes_order_created ON delivery_confirmation_codes(order_id, created_at DESC);

CREATE TABLE IF NOT EXISTS rate_limit_counters (
  bucket TEXT NOT NULL, key_hash TEXT NOT NULL,
  window_start BIGINT NOT NULL, count INTEGER NOT NULL DEFAULT 0 CHECK(count >= 0),
  reset_at BIGINT NOT NULL, updated_at BIGINT NOT NULL,
  PRIMARY KEY(bucket, key_hash, window_start)
);
CREATE INDEX IF NOT EXISTS idx_rate_limit_counters_reset ON rate_limit_counters(reset_at);

-- Power/support/accounting (0019)
CREATE TABLE IF NOT EXISTS capability_grants (id TEXT PRIMARY KEY, subject_type TEXT NOT NULL, subject_id TEXT NOT NULL, capability TEXT NOT NULL, granted_by TEXT, reason TEXT, expires_at TEXT, revoked_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(subject_type,subject_id,capability));
CREATE TABLE IF NOT EXISTS support_threads (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, order_id TEXT, subject TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'general', status TEXT NOT NULL DEFAULT 'open', assigned_to TEXT, assigned_at TEXT, sla_due_at TEXT, first_response_at TEXT, last_message_at TEXT, user_unread INTEGER NOT NULL DEFAULT 0, staff_unread INTEGER NOT NULL DEFAULT 0, closed_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS support_messages (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, sender_id TEXT NOT NULL, sender_role TEXT NOT NULL, body TEXT NOT NULL, is_internal INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS fee_exemptions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, kind TEXT NOT NULL, amount NUMERIC(12,2) NOT NULL DEFAULT 0, orders_total INTEGER NOT NULL DEFAULT 0, orders_remaining INTEGER NOT NULL DEFAULT 0, starts_at TEXT, expires_at TEXT, status TEXT NOT NULL DEFAULT 'active', reason TEXT NOT NULL, created_by TEXT, revoked_by TEXT, revoked_at TEXT, idempotency_key TEXT UNIQUE, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS system_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_by TEXT, updated_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id,last_seen_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_refresh ON sessions(refresh_hash) WHERE refresh_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_capability_subject ON capability_grants(subject_type,subject_id,revoked_at,expires_at);
CREATE INDEX IF NOT EXISTS idx_support_threads_user ON support_threads(user_id,updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_support_threads_status ON support_threads(status,assigned_to,updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_support_messages_thread ON support_messages(thread_id,created_at);
CREATE INDEX IF NOT EXISTS idx_fee_exemptions_user ON fee_exemptions(user_id,status,expires_at);
-- Keyset pagination (0021)
CREATE INDEX IF NOT EXISTS idx_orders_created_id ON orders(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_users_created_id ON users(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_offers_captain_order ON offers(captain_id, order_id);
CREATE INDEX IF NOT EXISTS idx_support_threads_page ON support_threads(status, updated_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_support_messages_thread_page ON support_messages(thread_id, created_at, id);
-- Performance indexes (0023, EXPLAIN-chosen)
CREATE INDEX IF NOT EXISTS idx_orders_customer_created_id ON orders(customer_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_orders_captain_created_id ON orders(captain_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_orders_captain_earnings ON orders(captain_id, final_fare, platform_fee) WHERE status = 'completed';
CREATE INDEX IF NOT EXISTS idx_support_threads_priority_page ON support_threads((CASE status WHEN 'open' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END), updated_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_support_threads_user_priority_page ON support_threads(user_id, (CASE status WHEN 'open' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END), updated_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_support_threads_assigned_priority_page ON support_threads(assigned_to, (CASE status WHEN 'open' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END), updated_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_support_messages_thread_visible_page ON support_messages(thread_id, is_internal, created_at, id);
CREATE INDEX IF NOT EXISTS idx_support_threads_snapshot_page ON support_threads(updated_at DESC, id DESC);
