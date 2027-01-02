'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const domain = require('./domain');
const { verifyFirebaseGoogleIdToken } = require('./firebase-auth');
const providers = require('./providers');

const ROOT = path.join(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const nowIso = () => new Date().toISOString();
const id = (prefix) => `${prefix}_${crypto.randomUUID()}`;
const sha256 = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');
function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  return `{${Object.keys(value).sort().filter((key) => value[key] !== undefined)
    .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
}
function orderCreationInput(body = {}, headerKey = '') {
  const key = String(body.idempotencyKey || headerKey || '').trim();
  if (key && (key.length < 8 || key.length > 160 || /[\u0000-\u001f\u007f]/.test(key))) {
    throw httpError(422, 'مفتاح منع تكرار إنشاء الطلب غير صحيح', 'order_idempotency_key_invalid');
  }
  const { idempotencyKey: _ignored, ...payload } = body || {};
  return { key: key || null, fingerprint: key ? sha256(stableStringify(payload)) : null };
}
const CANCELLATION_CATEGORIES = ['changed_mind','wrong_details','captain_delay','customer_unavailable','captain_unavailable','safety','other'];
function cancellationInput(body = {}) {
  // Strict JSON types: an object/array reason must never coerce to
  // "[object Object]"/joined text and cancel a real order.
  const reason = typeof body.reason === 'string' ? body.reason.trim().replace(/\s+/g, ' ') : '';
  const category = body.category === undefined || body.category === null || body.category === ''
    ? 'other' : typeof body.category === 'string' ? body.category.trim() : '';
  if (reason.length < 3 || reason.length > 500 || reason === 'إلغاء من المستخدم') {
    throw httpError(422, 'اكتب سبب الإلغاء الحقيقي باختصار', 'cancellation_reason_required');
  }
  if (!CANCELLATION_CATEGORIES.includes(category)) {
    throw httpError(422, 'تصنيف سبب الإلغاء غير صحيح', 'cancellation_category_invalid');
  }
  return { reason, category };
}
// Keyset (cursor) pagination: the cursor is the last row's sort key + id,
// so pages stay stable and index-backed while new rows arrive — no OFFSET
// scan and no skipped/duplicated rows between pages.
function encodeCursor(values) {
  return Buffer.from(JSON.stringify(values), 'utf8').toString('base64url');
}
function decodeCursor(raw, arity) {
  if (!raw) return null;
  try {
    const values = JSON.parse(Buffer.from(String(raw), 'base64url').toString('utf8'));
    if (!Array.isArray(values) || values.length !== arity
      || values.some((v) => !['string', 'number'].includes(typeof v) || String(v).length > 128)) throw new Error('bad cursor');
    return values;
  } catch { throw httpError(422, 'مؤشر الصفحة غير صحيح', 'invalid_cursor'); }
}
function pageParams(url, { limitParam = 'limit', cursorParam = 'cursor', defaultLimit = 50, maxLimit = 100, arity = 2 } = {}) {
  const rawLimit = Number(url.searchParams.get(limitParam));
  const limit = Number.isFinite(rawLimit) && rawLimit > 0
    ? Math.min(maxLimit, Math.max(1, Math.floor(rawLimit))) : defaultLimit;
  return { limit, cursor: arity ? decodeCursor(url.searchParams.get(cursorParam), arity) : null };
}
// Rows are fetched limit+1; the extra row only proves another page exists.
function pageSlice(rows, limit, keyOf) {
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  return { page, pagination: { limit, hasMore,
    nextCursor: hasMore && page.length ? encodeCursor(keyOf(page[page.length - 1])) : null } };
}
// Admin dashboard contract: home/overview are summary-only; every list
// lives behind its own section and is keyset-paginated there. The
// unscoped request remains the legacy full payload for old clients.
const ADMIN_DASHBOARD_SECTIONS = ['home', 'overview', 'users', 'orders',
  'complaints', 'documents', 'captain-applications', 'purchases', 'coupons',
  'fee-tiers', 'fraud', 'trust', 'safety', 'providers', 'provider-events',
  'phone-challenges', 'notification-deliveries', 'audit', 'ledger'];
const ADMIN_STATS_CACHE_TTL_MS = 5000;
// Readiness is a schema contract, not liveness: every table in the current
// schema, the columns later migrations/runtime code depend on, and the
// correctness/operational indexes whose absence can break idempotency,
// sessions, support pagination, or fee accounting. It still does not prove
// the d1_migrations ledger, CHECK/FK definitions, or data integrity; those
// require the read-only reconciliation in docs/DEPLOYMENT.md.
const READINESS_TABLES = ["users","auth_identities","sessions","orders","saved_passengers","saved_addresses","offers","safety_violations","negotiation_usage","point_wallets","negotiation_point_uses","point_purchases","ledger","audit_log","notifications","ratings","complaints","fee_tiers","referral_rewards","fraud_flags","account_risk_signals","provider_events","phone_verification_challenges","push_devices","notification_deliveries","consent_records","captain_documents","trust_incidents","coupons","coupon_redemptions","delivery_confirmation_codes","rate_limit_counters","capability_grants","support_threads","support_messages","fee_exemptions","fee_exemption_uses","system_settings","support_thread_events","team_task_sessions","deleted_identity_hashes","rank_history"];
// Full column contract from worker/schema.sql (DB-05): every table/column
// the code depends on, not a hand-picked subset.
const READINESS_COLUMNS = {
  users: ["id","role","name","phone","email","password_hash","status","verification_status","vehicle_type","vehicle_plate","gender","order_suspended_until","suspension_reason","trust_order_suspended_until","trust_order_suspension_reason","verification_document_reference","verification_note","verification_reviewed_at","verification_reviewed_by","referral_code","referred_by","fee_exempt_orders","fare_credit_balance","phone_verified_at","phone_verification_status","deleted_at","trust_probation_until","trust_restriction","trust_restriction_reason","multi_role_enabled","granted_roles","granted_role_expiries","active_role","ban_until","ban_reason","closed_at","force_profile_completion","notification_preferences","profile_photo_visibility","avatar3d_id","captain_debt_balance","captain_debt_updated_at","created_at"],
  auth_identities: ["provider","subject","user_id","email","created_at","updated_at"],
  sessions: ["token_hash","user_id","expires_at","created_at","active_role","last_seen_at","refresh_hash","prev_refresh_hash","refresh_expires_at","device_label","revoked_at","session_id"],
  orders: ["id","customer_id","captain_id","type","place_name","pickup_address","dropoff_address","pickup_lat","pickup_lng","dropoff_lat","dropoff_lng","pickup_pin_confirmed","dropoff_pin_confirmed","pickup_accuracy","dropoff_accuracy","details","quantity","notes","purchase_estimate","proposed_fare","final_fare","passenger_count","vehicle_preference","ride_vehicle_type","stops","preferred_captain_gender","passenger_gender","passenger_relationship","passenger_name","passenger_phone","recipient_name","recipient_phone","actual_purchase_amount","invoice_data","substitute_text","approved_purchase_limit","approved_substitute_text","price_approval_status","status","promised_minutes","platform_fee","standard_platform_fee","fee_exempt_applied","fare_credit_applied","customer_fee","customer_fee_base","customer_fee_free_applied","captain_daily_free_applied","debt_applied_at","cancelled_by","pre_dispute_status","idempotency_key","creation_fingerprint","assignment_token","cancellation_token","completion_token","cancellation_reason","cancellation_category","cancelled_at","created_at","updated_at","completed_at"],
  saved_passengers: ["id","owner_id","name","relationship","gender","phone","created_at","updated_at"],
  saved_addresses: ["id","owner_id","label","kind","address","lat","lng","pin_confirmed","notes","is_default","created_at","updated_at"],
  offers: ["id","order_id","captain_id","kind","fare","status","idempotency_key","expires_at","created_at","updated_at"],
  safety_violations: ["id","captain_id","order_id","type","reason","suspended_until","created_at"],
  negotiation_usage: ["captain_id","date_key","free_used","paid_used"],
  point_wallets: ["captain_id","balance"],
  negotiation_point_uses: ["id","offer_id","captain_id","order_id","date_key","source","idempotency_key","created_at"],
  point_purchases: ["id","captain_id","points","amount","status","payment_reference","confirmed_by","provider","provider_checkout_id","provider_status","currency","idempotency_key","checkout_url","expires_at","confirmed_at","transfer_reference","status_reason","refunded_at","disputed_at","fulfillment_token","clawed_points","held_points","created_at","updated_at"],
  ledger: ["id","user_id","order_id","type","amount","reference","metadata","created_at"],
  audit_log: ["id","actor_id","entity","entity_id","action","metadata","created_at"],
  notifications: ["id","user_id","title","body","order_id","category","is_read","read_at","created_at"],
  ratings: ["id","order_id","rater_id","ratee_id","stars","tags","comment","created_at"],
  complaints: ["id","order_id","reporter_id","against_id","category","details","status","resolution_note","resolution_outcome","resolved_by","resolved_at","sla_due_at","first_response_at","assigned_to","assigned_at","created_at","updated_at"],
  fee_tiers: ["id","min_fare","max_fare","fee","active","created_by","created_at"],
  referral_rewards: ["id","referrer_id","referred_id","exempt_orders","status","created_at","granted_at","grant_token","updated_at","risk_review_status","risk_reasons","risk_reviewed_by","risk_reviewed_at","risk_review_note"],
  fraud_flags: ["id","user_id","order_id","reason","severity","status","created_at"],
  account_risk_signals: ["id","user_id","related_user_id","signal_type","signal_hash","severity","status","details","created_at","reviewed_by","reviewed_at","review_note"],
  provider_events: ["id","provider","event_id","event_type","entity_type","entity_id","payload_hash","status","claim_token","claim_expires_at","attempts","last_error","received_at","processed_at"],
  phone_verification_challenges: ["id","user_id","phone_e164","phone_hash","code_hash","provider","provider_message_id","status","attempts","max_attempts","expires_at","verified_at","created_at","updated_at"],
  push_devices: ["id","user_id","provider","platform","token","token_hash","status","last_seen_at","created_at","updated_at"],
  notification_deliveries: ["id","notification_id","user_id","device_id","channel","status","provider_message_id","attempts","next_attempt_at","last_error","created_at","updated_at"],
  consent_records: ["id","user_id","document","version","source","accepted_at"],
  captain_documents: ["id","captain_id","document_type","file_name","mime_type","size_bytes","sha256","data_url","status","review_note","reviewed_by","reviewed_at","expires_at","superseded_at","image_width","image_height","image_destroyed_at","image_destroyed_reason","uploaded_by","submission_source","created_at","updated_at"],
  trust_incidents: ["id","user_id","reporter_id","order_id","complaint_id","type","severity","status","details","evidence_note","review_note","reviewed_by","reviewed_at","probation_until","restriction","created_at","updated_at"],
  coupons: ["id","code","title","audience","reward_type","amount","max_redemptions","per_user_limit","starts_at","expires_at","active","redemption_count","created_by","created_at","updated_at"],
  coupon_redemptions: ["id","coupon_id","user_id","reward_type","amount","idempotency_key","created_at"],
  delivery_confirmation_codes: ["id","order_id","customer_id","captain_id","code_hash","code_salt","hash_algo","code_ciphertext","status","attempts","max_attempts","expires_at","consumed_at","locked_at","created_at","updated_at"],
  rate_limit_counters: ["bucket","key_hash","window_start","count","reset_at","updated_at"],
  capability_grants: ["id","subject_type","subject_id","capability","effect","granted_by","reason","expires_at","revoked_at","created_at","updated_at"],
  support_threads: ["id","user_id","order_id","subject","category","status","assigned_to","assigned_at","sla_due_at","first_response_at","last_message_at","user_unread","staff_unread","closed_at","resolved_at","cycle_no","reopened_count","created_at","updated_at"],
  support_messages: ["id","thread_id","sender_id","sender_role","body","is_internal","created_at"],
  fee_exemptions: ["id","user_id","kind","amount","orders_total","orders_remaining","starts_at","expires_at","status","reason","created_by","revoked_by","revoked_at","idempotency_key","created_at","updated_at"],
  fee_exemption_uses: ["id","source","exemption_id","order_id","user_id","kind","standard_fee","charged_fee","debited_at","created_at"],
  system_settings: ["key","value","updated_by","updated_at"],
  support_thread_events: ["id","thread_id","actor_id","actor_role","event_type","from_status","to_status","assignee_id","cycle_no","metadata","created_at"],
  team_task_sessions: ["id","user_id","title","category","thread_id","order_id","status","started_at","last_resumed_at","paused_at","closed_at","closed_by","accumulated_seconds","note","idempotency_key","created_at","updated_at"],
  deleted_identity_hashes: ["identity_hash","reason","restricted_until","created_at","updated_at"],
  rank_history: ["id","captain_id","order_id","level","level_index","weighted_orders","created_at"],
};
// Named-index contract: normalized CREATE INDEX signature (table, columns
// in order with direction, UNIQUE, partial predicate). A same-named index
// on wrong columns or without its predicate fails readiness (DB-05).
const READINESS_INDEX_DEFS = {
  idx_account_risk_signals_pair: "createindexidx_account_risk_signals_paironaccount_risk_signals(user_id,related_user_id,status)",
  idx_account_risk_signals_status_created: "createindexidx_account_risk_signals_status_createdonaccount_risk_signals(status,created_atdesc,iddesc)",
  idx_admin_complaints_page: "createindexidx_admin_complaints_pageoncomplaints((casewhenstatusin(open,reviewing)then0else1end),coalesce(sla_due_at,created_at),id)",
  idx_audit_created_id: "createindexidx_audit_created_idonaudit_log(created_atdesc,iddesc)",
  idx_audit_entity_created: "createindexidx_audit_entity_createdonaudit_log(entity,entity_id,created_atdesc)",
  idx_capability_subject: "createindexidx_capability_subjectoncapability_grants(subject_type,subject_id,revoked_at,expires_at)",
  idx_captain_documents_captain: "createindexidx_captain_documents_captainoncaptain_documents(captain_id,status,created_atdesc)",
  idx_captain_documents_created_id: "createindexidx_captain_documents_created_idoncaptain_documents(created_atdesc,iddesc)",
  idx_complaints_one_open_dispute: "createuniqueindexidx_complaints_one_open_disputeoncomplaints(order_id)wherecategory=disputeandstatusin(open,reviewing)",
  idx_complaints_sla: "createindexidx_complaints_slaoncomplaints(status,sla_due_at)",
  idx_complaints_status_created: "createindexidx_complaints_status_createdoncomplaints(status,created_atdesc)",
  idx_consent_user: "createindexidx_consent_useronconsent_records(user_id,document,accepted_atdesc)",
  idx_coupon_redemptions_coupon_user: "createindexidx_coupon_redemptions_coupon_useroncoupon_redemptions(coupon_id,user_id)",
  idx_coupon_redemptions_idempotency: "createuniqueindexidx_coupon_redemptions_idempotencyoncoupon_redemptions(user_id,idempotency_key)whereidempotency_keyisnotnull",
  idx_coupon_redemptions_user: "createindexidx_coupon_redemptions_useroncoupon_redemptions(user_id,created_atdesc)",
  idx_coupons_created_id: "createindexidx_coupons_created_idoncoupons(created_atdesc,iddesc)",
  idx_delivery_codes_one_active: "createuniqueindexidx_delivery_codes_one_activeondelivery_confirmation_codes(order_id)wherestatus=active",
  idx_delivery_codes_order_created: "createindexidx_delivery_codes_order_createdondelivery_confirmation_codes(order_id,created_atdesc)",
  idx_fee_exemption_uses_exemption: "createindexidx_fee_exemption_uses_exemptiononfee_exemption_uses(exemption_id,created_at)",
  idx_fee_exemption_uses_user: "createindexidx_fee_exemption_uses_useronfee_exemption_uses(user_id,created_atdesc)",
  idx_fee_exemptions_user: "createindexidx_fee_exemptions_useronfee_exemptions(user_id,status,expires_at)",
  idx_fee_tiers_active_min: "createindexidx_fee_tiers_active_minonfee_tiers(active,min_fare,id)",
  idx_fraud_flags_created_id: "createindexidx_fraud_flags_created_idonfraud_flags(created_atdesc,iddesc)",
  idx_fraud_flags_status_created: "createindexidx_fraud_flags_status_createdonfraud_flags(status,created_atdesc,iddesc)",
  idx_ledger_created_id: "createindexidx_ledger_created_idonledger(created_atdesc,iddesc)",
  idx_ledger_order: "createindexidx_ledger_orderonledger(order_id)",
  idx_ledger_type_amount: "createindexidx_ledger_type_amountonledger(type,amount)",
  idx_ledger_user_created: "createindexidx_ledger_user_createdonledger(user_id,created_atdesc)",
  idx_negotiation_point_uses_captain_date: "createindexidx_negotiation_point_uses_captain_dateonnegotiation_point_uses(captain_id,date_key,created_atdesc)",
  idx_notification_deliveries_created_id: "createindexidx_notification_deliveries_created_idonnotification_deliveries(created_atdesc,iddesc)",
  idx_notification_deliveries_status: "createindexidx_notification_deliveries_statusonnotification_deliveries(status,next_attempt_at)",
  idx_notification_deliveries_user_created: "createindexidx_notification_deliveries_user_createdonnotification_deliveries(user_id,created_atdesc)",
  idx_notifications_user_category_created: "createindexidx_notifications_user_category_createdonnotifications(user_id,category,created_atdesc)",
  idx_notifications_user_created: "createindexidx_notifications_user_createdonnotifications(user_id,created_atdesc)",
  idx_offers_captain_created: "createindexidx_offers_captain_createdonoffers(captain_id,created_atdesc)",
  idx_offers_captain_order: "createindexidx_offers_captain_orderonoffers(captain_id,order_id)",
  idx_offers_one_pending: "createuniqueindexidx_offers_one_pendingonoffers(order_id,captain_id)wherestatus=pending",
  idx_offers_order_created: "createindexidx_offers_order_createdonoffers(order_id,created_at)",
  idx_offers_pending_expiry: "createindexidx_offers_pending_expiryonoffers(status,expires_at)",
  idx_orders_cancelled_by: "createindexidx_orders_cancelled_byonorders(cancelled_by,status)",
  idx_orders_captain_created: "createindexidx_orders_captain_createdonorders(captain_id,created_atdesc)",
  idx_orders_captain_created_id: "createindexidx_orders_captain_created_idonorders(captain_id,created_atdesc,iddesc)",
  idx_orders_captain_earnings: "createindexidx_orders_captain_earningsonorders(captain_id,final_fare,platform_fee)wherestatus=completed",
  idx_orders_completion_token: "createuniqueindexidx_orders_completion_tokenonorders(completion_token)wherecompletion_tokenisnotnull",
  idx_orders_created_id: "createindexidx_orders_created_idonorders(created_atdesc,iddesc)",
  idx_orders_customer_created: "createindexidx_orders_customer_createdonorders(customer_id,created_atdesc)",
  idx_orders_customer_created_id: "createindexidx_orders_customer_created_idonorders(customer_id,created_atdesc,iddesc)",
  idx_orders_customer_idempotency: "createuniqueindexidx_orders_customer_idempotencyonorders(customer_id,idempotency_key)whereidempotency_keyisnotnull",
  idx_orders_status_created: "createindexidx_orders_status_createdonorders(status,created_atdesc)",
  idx_phone_challenges_created_id: "createindexidx_phone_challenges_created_idonphone_verification_challenges(created_atdesc,iddesc)",
  idx_phone_challenges_user: "createindexidx_phone_challenges_useronphone_verification_challenges(user_id,created_atdesc)",
  idx_point_purchases_captain: "createindexidx_point_purchases_captainonpoint_purchases(captain_id,created_atdesc)",
  idx_point_purchases_created_id: "createindexidx_point_purchases_created_idonpoint_purchases(created_atdesc,iddesc)",
  idx_point_purchases_idempotency: "createuniqueindexidx_point_purchases_idempotencyonpoint_purchases(idempotency_key)whereidempotency_keyisnotnull",
  idx_point_purchases_provider_checkout: "createuniqueindexidx_point_purchases_provider_checkoutonpoint_purchases(provider,provider_checkout_id)whereproviderisnotnullandprovider_checkout_idisnotnull",
  idx_point_purchases_status_created: "createindexidx_point_purchases_status_createdonpoint_purchases(status,created_atdesc,iddesc)",
  idx_point_purchases_transfer_reference: "createuniqueindexidx_point_purchases_transfer_referenceonpoint_purchases(transfer_reference)wheretransfer_referenceisnotnull",
  idx_provider_events_entity: "createindexidx_provider_events_entityonprovider_events(entity_type,entity_id,received_atdesc)",
  idx_provider_events_received_id: "createindexidx_provider_events_received_idonprovider_events(received_atdesc,iddesc)",
  idx_push_devices_user: "createindexidx_push_devices_useronpush_devices(user_id,status)",
  idx_rate_limit_counters_reset: "createindexidx_rate_limit_counters_resetonrate_limit_counters(reset_at)",
  idx_ratings_ratee: "createindexidx_ratings_rateeonratings(ratee_id)",
  idx_rank_history_captain_created: "createindexidx_rank_history_captain_createdonrank_history(captain_id,created_atdesc,iddesc)",
  idx_ratings_ratee_rater: "createindexidx_ratings_ratee_rateronratings(ratee_id,rater_id)",
  idx_referral_rewards_grant_token: "createuniqueindexidx_referral_rewards_grant_tokenonreferral_rewards(grant_token)wheregrant_tokenisnotnull",
  idx_referral_rewards_status_referrer: "createindexidx_referral_rewards_status_referreronreferral_rewards(status,referrer_id,created_atdesc)",
  idx_safety_violations_created_id: "createindexidx_safety_violations_created_idonsafety_violations(created_atdesc,iddesc)",
  idx_saved_addresses_one_default: "createuniqueindexidx_saved_addresses_one_defaultonsaved_addresses(owner_id)whereis_default=1",
  idx_saved_addresses_owner: "createindexidx_saved_addresses_owneronsaved_addresses(owner_id,is_defaultdesc,updated_atdesc)",
  idx_saved_passengers_owner: "createindexidx_saved_passengers_owneronsaved_passengers(owner_id,created_atdesc)",
  idx_sessions_expires: "createindexidx_sessions_expiresonsessions(expires_at)",
  idx_sessions_refresh: "createuniqueindexidx_sessions_refreshonsessions(refresh_hash)whererefresh_hashisnotnull",
  idx_sessions_session_id: "createuniqueindexidx_sessions_session_idonsessions(session_id)wheresession_idisnotnull",
  idx_sessions_user: "createindexidx_sessions_useronsessions(user_id,last_seen_atdesc)",
  idx_support_one_open_appeal: "createuniqueindexidx_support_one_open_appealonsupport_threads(user_id)wherecategory=appealandstatusin(open,pending,assigned,waiting_customer,waiting_staff)",
  idx_support_events_actor_created: "createindexidx_support_events_actor_createdonsupport_thread_events(actor_id,created_atdesc)",
  idx_support_events_thread_created: "createindexidx_support_events_thread_createdonsupport_thread_events(thread_id,created_at,id)",
  idx_support_events_type_created: "createindexidx_support_events_type_createdonsupport_thread_events(event_type,created_atdesc,iddesc)",
  idx_support_messages_thread: "createindexidx_support_messages_threadonsupport_messages(thread_id,created_at)",
  idx_support_messages_thread_page: "createindexidx_support_messages_thread_pageonsupport_messages(thread_id,created_at,id)",
  idx_support_messages_thread_visible_page: "createindexidx_support_messages_thread_visible_pageonsupport_messages(thread_id,is_internal,created_at,id)",
  idx_support_threads_assigned_priority_page: "createindexidx_support_threads_assigned_priority_pageonsupport_threads(assigned_to,(casestatuswhenopenthen0whenpendingthen1else2end),updated_atdesc,iddesc)",
  idx_support_threads_page: "createindexidx_support_threads_pageonsupport_threads(status,updated_atdesc,iddesc)",
  idx_support_threads_priority_page: "createindexidx_support_threads_priority_pageonsupport_threads((casestatuswhenopenthen0whenpendingthen1else2end),updated_atdesc,iddesc)",
  idx_support_threads_snapshot_page: "createindexidx_support_threads_snapshot_pageonsupport_threads(updated_atdesc,iddesc)",
  idx_support_threads_status: "createindexidx_support_threads_statusonsupport_threads(status,assigned_to,updated_atdesc)",
  idx_support_threads_user: "createindexidx_support_threads_useronsupport_threads(user_id,updated_atdesc)",
  idx_support_threads_user_priority_page: "createindexidx_support_threads_user_priority_pageonsupport_threads(user_id,(casestatuswhenopenthen0whenpendingthen1else2end),updated_atdesc,iddesc)",
  idx_team_tasks_idempotency: "createuniqueindexidx_team_tasks_idempotencyonteam_task_sessions(user_id,idempotency_key)whereidempotency_keyisnotnull",
  idx_team_tasks_one_running: "createuniqueindexidx_team_tasks_one_runningonteam_task_sessions(user_id)wherestatus=running",
  idx_team_tasks_user_status: "createindexidx_team_tasks_user_statusonteam_task_sessions(user_id,status,updated_atdesc)",
  idx_trust_incidents_order: "createindexidx_trust_incidents_orderontrust_incidents(order_id)",
  idx_trust_incidents_priority_page: "createindexidx_trust_incidents_priority_pageontrust_incidents((casewhenstatusin(reported,under_review)then0else1end),created_atdesc,iddesc)",
  idx_trust_incidents_status_created: "createindexidx_trust_incidents_status_createdontrust_incidents(status,created_atdesc)",
  idx_trust_incidents_user_status: "createindexidx_trust_incidents_user_statusontrust_incidents(user_id,status,created_atdesc)",
  idx_users_created_id: "createindexidx_users_created_idonusers(created_atdesc,iddesc)",
  idx_users_multi_role: "createindexidx_users_multi_roleonusers(multi_role_enabled,active_role)",
  idx_users_role_status: "createindexidx_users_role_statusonusers(role,status)",
  idx_orders_completed_captain_customer: "createindexidx_orders_completed_captain_customeronorders(status,captain_id,customer_id)",
  idx_orders_completed_customer_captain: "createindexidx_orders_completed_customer_captainonorders(status,customer_id,captain_id)",
  idx_complaints_against_status: "createindexidx_complaints_against_statusoncomplaints(against_id,status)",
  idx_audit_actor_entity_action: "createindexidx_audit_actor_entity_actiononaudit_log(actor_id,entity,action)",
};
// Inline UNIQUE/PK constraints (autoindexes have no SQL text): verified via
// pragma_index_list/index_info as a non-partial unique index on exactly
// these columns, so a table recreated without the constraint fails closed.
const READINESS_UNIQUE_CONSTRAINTS = [
  ['users',['phone']],['users',['email']],['users',['referral_code']],
  ['auth_identities',['provider','subject']],['auth_identities',['provider','user_id']],
  ['sessions',['token_hash']],
  ['offers',['idempotency_key']],
  ['negotiation_usage',['captain_id','date_key']],
  ['point_wallets',['captain_id']],
  ['negotiation_point_uses',['offer_id']],['negotiation_point_uses',['idempotency_key']],
  ['point_purchases',['idempotency_key']],
  ['ledger',['reference']],
  ['ratings',['order_id','rater_id']],
  ['referral_rewards',['referred_id']],
  ['provider_events',['provider','event_id']],
  ['push_devices',['token_hash']],
  ['notification_deliveries',['notification_id','device_id','channel']],
  ['consent_records',['user_id','document','version']],
  ['trust_incidents',['complaint_id']],
  ['coupons',['code']],
  ['capability_grants',['subject_type','subject_id','capability']],
  ['fee_exemptions',['idempotency_key']],
  ['fee_exemption_uses',['order_id']],
  ['rate_limit_counters',['bucket','key_hash','window_start']],
  ['system_settings',['key']],
  ['account_risk_signals',['user_id','related_user_id','signal_type','signal_hash']],
  ['deleted_identity_hashes',['identity_hash']],
];
const normalizeIndexSql = (sql) => String(sql || '').toLowerCase()
  .replace(/if not exists/g, '').replace(/[\s"'`\[\];]/g, '').replace(/\basc\b/g, '');
// DB-05: readiness is a contract check in 3 queries total - every table and
// column, every named index by exact normalized definition (columns, order,
// direction, UNIQUE, partial predicate), and every inline UNIQUE/PK
// constraint by exact columns. Anything weaker reports schema=missing.
function readinessSchemaOk(tableColumnRows, indexRows, uniqueRows) {
  const columnsByTable = new Map();
  for (const row of tableColumnRows) {
    if (!columnsByTable.has(row.tbl)) columnsByTable.set(row.tbl, new Set());
    columnsByTable.get(row.tbl).add(row.col);
  }
  for (const table of READINESS_TABLES) {
    const columns = columnsByTable.get(table);
    if (!columns || !READINESS_COLUMNS[table].every((column) => columns.has(column))) return false;
  }
  const indexDefs = new Map(indexRows.map((row) => [row.name, normalizeIndexSql(row.sql)]));
  for (const [name, signature] of Object.entries(READINESS_INDEX_DEFS)) {
    if (indexDefs.get(name) !== signature) return false;
  }
  const uniqueByTable = new Map();
  const grouped = new Map();
  for (const row of uniqueRows) {
    const key = row.tbl + '|' + row.idx;
    if (!grouped.has(key)) grouped.set(key, { tbl: row.tbl, cols: [] });
    grouped.get(key).cols[Number(row.seqno)] = row.col;
  }
  for (const entry of grouped.values()) {
    if (!uniqueByTable.has(entry.tbl)) uniqueByTable.set(entry.tbl, []);
    uniqueByTable.get(entry.tbl).push(entry.cols.join(','));
  }
  return READINESS_UNIQUE_CONSTRAINTS.every(([table, columns]) =>
    (uniqueByTable.get(table) || []).includes(columns.join(',')));
}
// D1 rejects pragma_table_info/pragma_index_list queries (SQLITE_AUTH via
// the API authorizer), which once made runtime schema ensure throw before
// its ALTERs and turned every API route into database_unavailable while
// health stayed ok. Column/unique facts are therefore parsed from the
// CREATE TABLE / CREATE INDEX text in sqlite_master, which D1 allows.
const SCHEMA_MASTER_SQL = "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE sql IS NOT NULL";
function splitTopLevelSql(body) {
  const parts = []; let depth = 0; let cur = ''; let quote = null;
  for (const ch of body) {
    if (quote) { cur += ch; if (ch === quote) quote = null; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { quote = ch; cur += ch; continue; }
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; } else cur += ch;
  }
  if (cur.trim()) parts.push(cur);
  return parts;
}
function sqlIdentifier(token) {
  return String(token || '').trim().replace(/^["'`\[]|["'`\]]$/g, '').toLowerCase();
}
function schemaRowsFromMaster(masterRows) {
  const tableColumns = []; const indexRows = []; const uniqueRows = [];
  let uniqueSeq = 0;
  const addUnique = (tbl, cols) => {
    const clean = cols.map(sqlIdentifier).filter(Boolean);
    if (!clean.length || clean.some((c) => !/^[a-z_][a-z0-9_]*$/.test(c))) return;
    const idx = 'parsed_unique_' + (uniqueSeq += 1);
    clean.forEach((col, seqno) => uniqueRows.push({ tbl, idx, seqno, col }));
  };
  for (const row of masterRows) {
    const sql = String(row.sql || '');
    if (row.type === 'index') {
      indexRows.push({ name: row.name, sql });
      const uniqueIndex = sql.match(/^\s*CREATE\s+UNIQUE\s+INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?["'`\[]?[\w]+["'`\]]?\s+ON\s+["'`\[]?(\w+)["'`\]]?\s*\(([^)]*)\)(\s+WHERE\b[\s\S]*)?$/i);
      const uniqueCols = uniqueIndex ? uniqueIndex[2].split(',').map((c) => c.trim().split(/\s+/)[0]) : [];
      // A partial unique index WHERE col IS NOT NULL enforces the same
      // non-null uniqueness as an inline UNIQUE on a nullable column
      // (production point_purchases.idempotency_key predates the inline
      // constraint and carries exactly that index from runtime ensure).
      const partialNotNull = uniqueIndex && uniqueIndex[3]
        && uniqueCols.length === 1
        && new RegExp('^\\s+WHERE\\s+["\'`\\[]?' + sqlIdentifier(uniqueCols[0]) + '["\'`\\]]?\\s+IS\\s+NOT\\s+NULL\\s*$', 'i').test(uniqueIndex[3]);
      if (uniqueIndex && (!uniqueIndex[3] || partialNotNull)) addUnique(uniqueIndex[1].toLowerCase(), uniqueCols);
      continue;
    }
    if (row.type !== 'table') continue;
    const tbl = String(row.name).toLowerCase();
    const open = sql.indexOf('('); const close = sql.lastIndexOf(')');
    if (open < 0 || close <= open) continue;
    for (const part of splitTopLevelSql(sql.slice(open + 1, close))) {
      const text = part.trim();
      if (!text) continue;
      const constraint = text.match(/^(?:CONSTRAINT\s+\S+\s+)?(UNIQUE|PRIMARY\s+KEY)\s*\(([^)]*)\)/i);
      if (constraint) { addUnique(tbl, constraint[2].split(',').map((c) => c.trim().split(/\s+/)[0])); continue; }
      if (/^(FOREIGN\s+KEY|CHECK)\b/i.test(text)) continue;
      const col = sqlIdentifier(text.split(/\s+/)[0]);
      if (!/^[a-z_][a-z0-9_]*$/.test(col)) continue;
      tableColumns.push({ tbl, col });
      if (/\bUNIQUE\b/i.test(text) || /\bPRIMARY\s+KEY\b/i.test(text)) addUnique(tbl, [col]);
    }
  }
  return { tableColumns, indexRows, uniqueRows };
}

const CAPTAIN_ACCOUNT_SQL = `(role='captain' OR (multi_role_enabled=1
  AND granted_roles LIKE '%"captain"%'
  AND (CASE WHEN granted_role_expiries IS NULL THEN 1
    WHEN NOT json_valid(granted_role_expiries) OR json_type(granted_role_expiries)<>'object' THEN 0
    WHEN json_type(granted_role_expiries,'$.captain') IS NULL THEN 1
    WHEN json_type(granted_role_expiries,'$.captain')<>'text' THEN 0
    WHEN strftime('%Y-%m-%dT%H:%M:%fZ',json_extract(granted_role_expiries,'$.captain')) > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1
    ELSE 0 END)=1))`;
const APP_VERSION = process.env.APP_VERSION || require('../package.json').version || '1.3';
const BUILD_SHA = process.env.BUILD_SHA || process.env.GIT_SHA || process.env.CF_PAGES_COMMIT_SHA || null;
const androidAppConfig = () => ({
  latestVersionCode: Number(process.env.ANDROID_LATEST_VERSION_CODE || 4),
  latestVersionName: process.env.ANDROID_LATEST_VERSION_NAME || '1.3',
  // Server-decided update floor: only a bundled build below this code is
  // required to update. Default 0 means every update stays optional.
  minimumSupportedVersionCode: Number(process.env.ANDROID_MIN_SUPPORTED_VERSION_CODE || 0),
  downloadUrl: process.env.ANDROID_DOWNLOAD_URL || 'https://ingobia.pages.dev/download/captain-ingobia.apk',
});
const clientUpdateConfig = () => ({
  latestVersion: APP_VERSION,
  // Same floor for web/PWA clients; default keeps updates optional.
  minimumSupportedVersion: process.env.MIN_SUPPORTED_CLIENT_VERSION || '0.0',
});
const RATE_LIMITS = {
  register: { limit: 30, windowMs: 15 * 60 * 1000 },
  login: { limit: 20, windowMs: 15 * 60 * 1000 },
  'login-identity': { limit: 10, windowMs: 15 * 60 * 1000 },
  google: { limit: 30, windowMs: 15 * 60 * 1000 },
  orders: { limit: 30, windowMs: 60 * 60 * 1000 },
  'order-cancel': { limit: 20, windowMs: 60 * 60 * 1000 },
  offers: { limit: 120, windowMs: 60 * 60 * 1000 },
  'point-purchase': { limit: 20, windowMs: 60 * 60 * 1000 },
  'phone-verification': { limit: 10, windowMs: 15 * 60 * 1000 },
  'register-phone': { limit: 3, windowMs: 24 * 60 * 60 * 1000 },
  'phone-verification-target': { limit: 3, windowMs: 60 * 60 * 1000 },
  'phone-verification-target-daily': { limit: 10, windowMs: 24 * 60 * 60 * 1000 },
  webhook: { limit: 300, windowMs: 15 * 60 * 1000 },
  places: { limit: 60, windowMs: 15 * 60 * 1000 },
  admin: { limit: 300, windowMs: 15 * 60 * 1000 },
  'delivery-code': { limit: 15, windowMs: 15 * 60 * 1000 },
  'delivery-code-verify': { limit: 15, windowMs: 15 * 60 * 1000 },
  'captain-document-upload': { limit: 24, windowMs: 60 * 60 * 1000 },
  'coupon-redeem': { limit: 10, windowMs: 15 * 60 * 1000 },
  complaint: { limit: 10, windowMs: 60 * 60 * 1000 },
  'fcm-device': { limit: 30, windowMs: 60 * 60 * 1000 },
  export: { limit: 5, windowMs: 60 * 60 * 1000 },
  'account-delete': { limit: 5, windowMs: 60 * 60 * 1000 },
  'step-up': { limit: 10, windowMs: 15 * 60 * 1000 },
  'admin-export': { limit: 10, windowMs: 60 * 60 * 1000 },
  'support-chat': { limit: 60, windowMs: 60 * 60 * 1000 },
  'ban-appeal': { limit: 5, windowMs: 60 * 60 * 1000 },
  'ban-appeal-network': { limit: 15, windowMs: 60 * 60 * 1000 },
  'manual-notification': { limit: 20, windowMs: 60 * 60 * 1000 },
  'places-reverse': { limit: 30, windowMs: 60 * 60 * 1000 },
  refresh: { limit: 120, windowMs: 15 * 60 * 1000 },
  // C-11: public unauthenticated reads are rate-limited too; rankings
  // and readiness are additionally served from short caches below.
  'public-rankings': { limit: 120, windowMs: 15 * 60 * 1000 },
  'public-captain-profile': { limit: 60, windowMs: 15 * 60 * 1000 },
  'public-config': { limit: 120, windowMs: 15 * 60 * 1000 },
  'public-health': { limit: 600, windowMs: 15 * 60 * 1000 },
  // C-18: failed webhook signatures charge this separate bucket, so a
  // flood of forged events cannot consume the legitimate quota.
  'webhook-invalid': { limit: 300, windowMs: 15 * 60 * 1000 },
};
const API_CSP = "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const WEB_CSP = [
  "default-src 'self'", "base-uri 'self'", "object-src 'none'", "frame-ancestors 'none'",
  "form-action 'self' https://accounts.google.com https://captain-ingobia.firebaseapp.com",
  "script-src 'self' https://www.gstatic.com https://apis.google.com 'sha256-/e5ItZXNs5MnOMcr4rVZklnEyFDjGNN6tSo0MhwWa5g='",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src 'self' data: blob:",
  "connect-src 'self' https://captain-ingobia-api.a7med3bker.workers.dev https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.googleapis.com https://apis.google.com https://captain-ingobia.firebaseapp.com",
  "frame-src 'self' https://accounts.google.com https://captain-ingobia.firebaseapp.com",
  "worker-src 'self'", "manifest-src 'self'", "upgrade-insecure-requests",
].join('; ');
// Explicit origins only: no wildcard/preview-subdomain trust. Extra exact
// origins (e.g. a named preview) go in CORS_ALLOWED_ORIGINS, comma-separated.
// https://localhost + capacitor://localhost are the Capacitor Android/iOS
// WebView origins (Bearer auth); http://localhost:* is development only.
const EXPLICIT_CORS_ORIGINS = new Set([
  'https://ingobia.pages.dev', 'https://localhost', 'capacitor://localhost',
]);
function isExactOrigin(value) {
  if (value === 'capacitor://localhost') return true; // opaque URL origin
  try {
    const url = new URL(value);
    if (url.origin !== value) return false;
    return url.protocol === 'https:' || url.protocol === 'capacitor:'
      || (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname));
  } catch { return false; }
}
function allowedCorsOrigin(origin) {
  if (!origin || !isExactOrigin(origin)) return null;
  if (EXPLICIT_CORS_ORIGINS.has(origin)) return origin;
  const configured = String(process.env.CORS_ALLOWED_ORIGINS || '').split(',').map((v) => v.trim()).filter(Boolean);
  if (configured.includes(origin)) return origin;
  if (process.env.NODE_ENV !== 'production') {
    const url = new URL(origin);
    if (['localhost', '127.0.0.1'].includes(url.hostname)
      && ['http:', 'https:'].includes(url.protocol)) return origin;
  }
  return null;
}
// CSRF-style guard: a browser mutation carrying a disallowed Origin is
// rejected outright (CORS alone only hides the response). Requests without
// Origin (Android Bearer, server-to-server) and signed payment webhooks pass.
function mutationOriginAllowed(method, pathname, origin) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return true;
  if (!origin) return true;
  if (/^\/api\/webhooks\//.test(pathname)) return true;
  return Boolean(allowedCorsOrigin(origin));
}
const CORS_ALLOWED_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];
const CORS_ALLOWED_HEADERS = ['content-type', 'authorization', 'x-request-id', 'idempotency-key', 'x-ingobia-client'];
// A preflight is only honoured for the exact methods/headers the API
// actually serves; anything else (TRACE, CONNECT, custom headers) is
// rejected instead of answered with a blanket 204.
function validatePreflight(requestMethod, requestHeaders) {
  if (requestMethod != null && String(requestMethod).trim() !== ''
    && !CORS_ALLOWED_METHODS.includes(String(requestMethod).trim().toUpperCase())) return false;
  if (requestHeaders != null && String(requestHeaders).trim() !== '') {
    const requested = String(requestHeaders).split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
    if (!requested.every((h) => CORS_ALLOWED_HEADERS.includes(h))) return false;
  }
  return true;
}
// Operational logs are a whitelist, never a dump: no error.message, query
// string, body, headers, ids, or PII/secrets can reach the log line. Path
// segments that look like record ids collapse to :id so routes stay
// countable without identifying a user/order/device.
const OPERATIONAL_ALERT_TITLE = 'تنبيه تشغيل داخلي';
// Zero-tolerance observability invariants. Counts only: this query never
// selects an id, address, coordinate, token, or any user content, so its
// result is safe to log and to put in an internal alert body.
const OBSERVABILITY_INVARIANT_SQL = `
SELECT
 (SELECT COUNT(*) FROM orders WHERE status='completed' AND (
   final_fare IS NULL OR platform_fee IS NULL OR final_fare<0 OR platform_fee<0
   OR platform_fee>final_fare+0.005)) AS negative_net,
 ((SELECT COUNT(*) FROM (
    SELECT 1 FROM coupon_redemptions r JOIN coupons c ON c.id=r.coupon_id
    GROUP BY r.coupon_id,r.user_id,c.per_user_limit
    HAVING COUNT(*)>c.per_user_limit))
  + (SELECT COUNT(*) FROM coupons c WHERE c.redemption_count <>
      (SELECT COUNT(*) FROM coupon_redemptions r WHERE r.coupon_id=c.id))
  + (SELECT COUNT(*) FROM (
      SELECT 1 FROM ledger WHERE type='coupon_fare_credit_applied' AND order_id IS NOT NULL
      GROUP BY order_id HAVING COUNT(*)>1))
  + (SELECT COUNT(*) FROM orders WHERE fare_credit_applied<0
      OR (final_fare IS NOT NULL AND fare_credit_applied>final_fare+0.005))
 ) AS duplicate_coupon,
 (SELECT COUNT(*) FROM orders o WHERE o.status='completed' AND (
   NOT EXISTS (SELECT 1 FROM ledger l WHERE l.order_id=o.id AND l.type='captain_net_fare')
   OR NOT EXISTS (SELECT 1 FROM ledger l WHERE l.order_id=o.id AND l.type='platform_fee')
   OR ABS(COALESCE((SELECT SUM(amount) FROM ledger l WHERE l.order_id=o.id AND l.type='captain_net_fare'),0)
        - COALESCE((SELECT SUM(amount) FROM ledger l WHERE l.order_id=o.id AND l.type='platform_fee'),0)
        - COALESCE(o.final_fare,0))>0.01)) AS conservation_orders,
 (SELECT COUNT(*) FROM audit_log WHERE action='login_failed' AND created_at>=?) AS auth_failures_1h,
 (SELECT COUNT(*) FROM notification_deliveries WHERE channel='fcm' AND status='failed' AND updated_at>=?) AS fcm_failed_1h,
 (SELECT COUNT(*) FROM notification_deliveries WHERE channel='fcm'
   AND status IN ('pending','pending_provider') AND created_at<?
   AND (next_attempt_at IS NULL OR next_attempt_at<=?)) AS fcm_stale_pending,
 (SELECT COUNT(*) FROM orders WHERE
   (status IN ('published','offers_available','negotiating','awaiting_customer_approval','awaiting_price_approval','delivered','disputed') AND updated_at<?)
   OR (status IN ('captain_selected','en_route_pickup','arrived_pickup','purchased_or_received','en_route_customer') AND updated_at<?)
 ) AS stuck_orders,
 (SELECT COUNT(*) FROM support_threads WHERE status IN ('open','pending','waiting_staff','assigned')
   AND sla_due_at IS NOT NULL AND sla_due_at<?) AS support_sla_overdue,
 (SELECT COUNT(*) FROM complaints WHERE status IN ('open','reviewing')
   AND sla_due_at IS NOT NULL AND sla_due_at<?) AS complaint_sla_overdue`;
const OBSERVABILITY_THRESHOLDS = { authFailures1h: 50, fcmFailed1h: 20, fcmStalePending: 20 };
function observabilityViolations(metrics) {
  const violations = [];
  if (metrics.negativeNet > 0) violations.push('negative_captain_net');
  if (metrics.duplicateCoupon > 0) violations.push('duplicate_coupon_effect');
  if (metrics.conservationOrders > 0) violations.push('money_conservation_diff');
  if (metrics.authFailures1h >= OBSERVABILITY_THRESHOLDS.authFailures1h) violations.push('auth_failure_spike');
  if (metrics.fcmFailed1h >= OBSERVABILITY_THRESHOLDS.fcmFailed1h) violations.push('fcm_failure_spike');
  if (metrics.fcmStalePending >= OBSERVABILITY_THRESHOLDS.fcmStalePending) violations.push('fcm_stale_pending');
  if (metrics.stuckOrders > 0) violations.push('stuck_order');
  if (metrics.supportSlaOverdue > 0) violations.push('support_sla_overdue');
  if (metrics.complaintSlaOverdue > 0) violations.push('complaint_sla_overdue');
  return violations;
}
function observabilityParams(nowMs = Date.now()) {
  const iso = (ms) => new Date(ms).toISOString();
  return [iso(nowMs - 3600000), iso(nowMs - 3600000), iso(nowMs - 900000), iso(nowMs),
    iso(nowMs - 86400000), iso(nowMs - 21600000), iso(nowMs), iso(nowMs)];
}
function observabilityMetrics(row = {}) {
  const n = (v) => Math.max(0, Number(v) || 0);
  return { negativeNet: n(row.negative_net), duplicateCoupon: n(row.duplicate_coupon),
    conservationOrders: n(row.conservation_orders), authFailures1h: n(row.auth_failures_1h),
    fcmFailed1h: n(row.fcm_failed_1h), fcmStalePending: n(row.fcm_stale_pending),
    stuckOrders: n(row.stuck_orders), supportSlaOverdue: n(row.support_sla_overdue),
    complaintSlaOverdue: n(row.complaint_sla_overdue) };
}
function sanitizeOperationalCode(value, fallback = 'internal_error') {
  const code = String(value || '');
  return /^[A-Za-z0-9_.:-]{1,80}$/.test(code) ? code : fallback;
}
function sanitizeOperationalPath(pathname) {
  const clean = String(pathname || '/').split('?')[0].slice(0, 300);
  return clean.split('/').map((segment) => {
    if (!segment) return segment;
    if (/^[a-z][a-z0-9-]{0,40}$/.test(segment)) return segment;
    return ':id';
  }).join('/').slice(0, 160) || '/';
}
function operationalLog(level, event, fields = {}) {
  const entry = {
    level: ['info', 'warn', 'error'].includes(level) ? level : 'info',
    event: sanitizeOperationalCode(event, 'operational_event'),
    at: nowIso(),
  };
  if (/^[A-Za-z0-9._-]{8,80}$/.test(String(fields.requestId || ''))) entry.requestId = String(fields.requestId);
  if (CORS_ALLOWED_METHODS.includes(fields.method) || fields.method === 'HEAD') entry.method = fields.method;
  if (fields.path) entry.path = sanitizeOperationalPath(fields.path);
  if (fields.task) entry.task = sanitizeOperationalCode(fields.task, 'scheduled_task');
  if (fields.code) entry.code = sanitizeOperationalCode(fields.code);
  for (const key of ['status', 'durationMs', 'claimed', 'sent', 'failed', 'invalidToken', 'deleted', 'expired', 'count', 'negativeNet', 'duplicateCoupon', 'conservationOrders', 'authFailures1h', 'fcmFailed1h', 'fcmStalePending', 'stuckOrders', 'supportSlaOverdue', 'complaintSlaOverdue', 'violations']) {
    const value = Number(fields[key]);
    if (Number.isFinite(value) && value >= 0) entry[key] = Math.round(value);
  }
  const line = JSON.stringify(entry);
  if (entry.level === 'error') console.error(line);
  else if (entry.level === 'warn') console.warn(line);
  else console.log(line);
  return entry;
}

// Refresh-token transport split: browsers only ever receive the refresh
// credential as an HttpOnly cookie (never JSON/localStorage, so XSS cannot
// read it). The Android app (Capacitor WebView origin, or a non-browser
// client declaring itself with no Origin to forge) uses the Bearer path and
// stores the refresh token in the Android Keystore. A browser fetch always
// carries its real Origin, so page script cannot impersonate the app by
// adding the header.
const NATIVE_CLIENT_ORIGINS = new Set(['https://localhost', 'capacitor://localhost']);
function isNativeTokenClient(origin, clientHeader) {
  return NATIVE_CLIENT_ORIGINS.has(origin) || (!origin && clientHeader === 'android');
}
function nativeTokenClient(req) {
  return isNativeTokenClient(req?.headers?.origin, req?.headers?.['x-ingobia-client']);
}
// A rotated-out refresh token replayed inside this window is treated as a
// concurrent-refresh race (two tabs/devices), not theft: the loser gets a
// retryable 409 and the device session survives. After the window it is a
// theft signal and only that device session is revoked.
const REFRESH_REUSE_GRACE_MS = 60 * 1000;
const SESSION_IDLE_MS = 1000 * 60 * 60 * 24 * 30;
// Short-lived access credential (2027-01-01): 15 minutes, silently rotated
// via the HttpOnly refresh cookie (web) or Keystore refresh (Android).
// Idle (30d) and absolute (180d) session bounds are unchanged, so the
// account stays signed in; a stolen access token dies in minutes.
const ACCESS_TOKEN_MS = 15 * 60 * 1000;
const SESSION_ABSOLUTE_MS = 1000 * 60 * 60 * 24 * 180;
const REFRESH_ABSOLUTE_MS = SESSION_ABSOLUTE_MS;
const REFRESH_COOKIE = '__Host-ingobia_refresh';
const LEGACY_REFRESH_COOKIE = 'ingobia_refresh';
const CAPABILITY_CATALOG = [
  ['dashboard.view','لوحة المتابعة','عام'],['users.view','عرض المستخدمين','المستخدمون'],['users.view_limited','عرض محدود للمستخدمين','المستخدمون'],
  ['users.manage','إدارة الحسابات','المستخدمون'],['users.mode','تبديل وضع الحساب','المستخدمون'],['users.ban','الحظر والإغلاق','المستخدمون'],
  ['users.sessions','إنهاء جلسات المستخدمين','المستخدمون'],['verification.review','مراجعة التحقق','التحقق'],['documents.view','عرض المستندات','التحقق'],['documents.review','مراجعة المستندات','التحقق'],['documents.upload','رفع مستندات كابتن نيابة عنه','التحقق'],
  ['orders.view','عرض الطلبات','الطلبات'],['orders.view_limited','عرض محدود للطلبات','الطلبات'],['orders.manage','إدارة الطلبات','الطلبات'],
  ['complaints.view','عرض الشكاوى','الدعم'],['complaints.manage','معالجة الشكاوى','الدعم'],['support.view','صندوق شات الدعم','الدعم'],['support.reply','الرد في شات الدعم','الدعم'],['support.assign','تعيين وتحويل المحادثات','الدعم'],['support.notes','ملاحظات داخلية','الدعم'],['support.manage','إدارة شات الدعم','الدعم'],['support.contact','التواصل الاستباقي مع العملاء والكباتن','الدعم'],['support.escalate','تصعيد للمدير','الدعم'],['team.metrics.view','قياس أداء الفريق','الفريق'],['team.tasks.use','جلسات مهام الفريق','الفريق'],['team.tasks.manage','إدارة جلسات مهام الفريق','الفريق'],
  ['accounting.view','عرض المحاسبة','المحاسبة'],['accounting.adjust','تسويات محاسبية','المحاسبة'],['accounting.export','تصدير المحاسبة','المحاسبة'],
  ['fees.view','عرض الرسوم','الرسوم'],['fees.exempt','منح إعفاءات الرسوم','الرسوم'],['fees.adjust','تعديل رسم طلب','الرسوم'],['fees.tiers','شرائح الرسوم','الرسوم'],
  ['points.manage','إدارة النقاط والشراء','النقاط'],['coupons.view','عرض الكوبونات','الكوبونات'],['coupons.manage','إنشاء وتعديل الكوبونات','الكوبونات'],
  ['referrals.manage','إدارة الدعوات','الدعوات'],['trust.manage','الثقة والوقائع','الثقة'],['rank.view','عرض المستويات','الثقة'],
  ['notifications.send','إرسال إشعارات','الإشعارات'],['notifications.manage','إعادة إرسال الإشعارات الفاشلة','الإشعارات'],['exports.users','تصدير المستخدمين','التصدير'],['exports.orders','تصدير الطلبات','التصدير'],['exports.ledger','تصدير السجل المالي','التصدير'],['exports.complaints','تصدير الشكاوى','التصدير'],
  ['audit.view','عرض سجل التدقيق','النظام'],['settings.view','عرض إعدادات النظام','النظام'],['settings.manage','تعديل إعدادات النظام','النظام'],['capabilities.manage','منح الصلاحيات','النظام'],['system.manage','إدارة النظام','النظام'],
];
const CAPABILITY_KEYS = CAPABILITY_CATALOG.map(([key]) => key);
const ROLE_CAPABILITY_DEFAULTS = {
  admin: CAPABILITY_KEYS.filter((k) => !['capabilities.manage','system.manage','settings.manage'].includes(k)),
  support: ['dashboard.view','users.view_limited','users.ban','orders.view_limited','orders.manage','complaints.view','complaints.manage','support.view','support.reply','support.assign','support.notes','support.manage','support.contact','support.escalate','team.metrics.view','team.tasks.use','fees.adjust','notifications.send','rank.view','verification.review','documents.view','documents.review','documents.upload'],
  developer: CAPABILITY_KEYS,
};
const CAPABILITY_GRANT_MAX_MS = 90 * 24 * 60 * 60 * 1000;
const MAX_ACTIVE_PUSH_DEVICES = 5;
const MAX_SAVED_PASSENGERS = 20;
// C-08/C-20: sensitive actions (phone change, export, account deletion)
// need proof fresher than the long-lived session: a session created in
// the last STEP_UP_MAX_AGE_MS, the account password, or a Google ID token
// whose auth_time is equally recent.
const STEP_UP_MAX_AGE_MS = 15 * 60 * 1000;
// C-20: bounded live sessions per account; the oldest are pruned at login.
const MAX_SESSIONS_PER_USER = 10;
// C-20: account export is capped per collection and in total; hitting a
// cap is reported honestly as truncated instead of fetching unboundedly.
const EXPORT_MAX_ROWS_PER_COLLECTION = 10000;
const EXPORT_MAX_TOTAL_ROWS = 50000;
const FINANCIAL_SINGLE_ACTOR_CAP_EGP = 1000;
const FEE_RELIEF_LEDGER_TYPES = ['fee_waiver','fee_reduction','fee_refund','fee_adjustment','fee_exemption_applied'];

const SESSION_COOKIE = '__Host-ingobia_session';
const LEGACY_SESSION_COOKIE = 'ingobia_session';

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt:${salt}:${hash}`;
}
function verifyPassword(password, stored) {
  const [scheme, salt, expected] = String(stored || '').split(':');
  if (scheme !== 'scrypt' || !salt || !/^[0-9a-f]{128}$/i.test(expected || '')) return false;
  const actual = crypto.scryptSync(String(password), salt, 64);
  const expectedBuf = Buffer.from(expected, 'hex');
  return actual.length === expectedBuf.length && crypto.timingSafeEqual(actual, expectedBuf);
}
function referralCode() {
  // 48-bit (was 32-bit): birthday collisions at scale turned a random
  // code clash into a failed registration. Legacy 8-hex codes stay valid.
  return `ING-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
}
function uniqueReferralCode(lookup) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const code = referralCode();
    if (!lookup(code)) return code;
  }
  throw new Error('referral_code_collision');
}
// One canonical account-phone form, so 010…, +2010…, 002010… and spaced
// spellings are the same identity for uniqueness, login and rate limits.
// Egyptian mobiles become E.164; other already-accepted international
// digit strings keep their digits (00… becomes +…) instead of inventing a
// country code.
const latinDigits = (value) => String(value || '')
  .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
  .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0));
function normalizeAccountPhone(value) {
  const raw = latinDigits(value).trim().replace(/[\s().-]/g, '');
  const egypt = providers.normalizeEgyptPhone(raw);
  if (egypt) return egypt;
  const international = raw.startsWith('00') ? `+${raw.slice(2)}` : raw;
  return /^\+?\d{10,15}$/.test(international) ? international.replace(/^\+/, '') : null;
}
function accountPhoneVariants(value) {
  const canonical = normalizeAccountPhone(value);
  if (!canonical) return [];
  const variants = new Set([canonical, latinDigits(value).trim().replace(/[\s().-]/g, '')]);
  if (/^\+20(10|11|12|15)\d{8}$/.test(canonical)) {
    const national = `0${canonical.slice(3)}`;
    variants.add(national); variants.add(canonical.slice(1)); variants.add(canonical.slice(3));
    variants.add(`00${canonical.slice(1)}`); variants.add(canonical);
  } else {
    variants.add(`+${canonical}`); variants.add(`00${canonical}`);
  }
  return [...variants].filter(Boolean);
}
function normalizedEmailVariant(value) {
  const email = String(value || '').trim().toLowerCase();
  const match = email.match(/^([^@]+)@(gmail\.com|googlemail\.com)$/);
  if (!match) return email || null;
  return `${match[1].split('+')[0].replace(/\./g, '')}@gmail.com`;
}
// Login rate-limit identity: every spelling of the same account (010…,
// +2010…, 002010…, spaced/dashed/parenthesised, Arabic-Indic digits, and
// Gmail dot/plus variants) must land in ONE bucket, or rotating spellings
// multiplies the per-identity limit. The subject is hashed by the caller.
function normalizeLoginIdentity(value) {
  const identifier = latinDigits(value).trim();
  if (identifier.includes('@')) return `email:${normalizedEmailVariant(identifier) || identifier.toLowerCase()}`;
  const phone = normalizeAccountPhone(identifier);
  if (phone) return `phone:${phone}`;
  return `id:${identifier.toLowerCase().replace(/[\s().-]/g, '')}`;
}
const phoneRateSubject = (phone) => `phone:${sha256(phone).slice(0, 32)}`;
const SWITCHABLE_ROLES = ['customer', 'captain', 'admin', 'support', 'developer'];
const PRIVILEGED_ROLES = ['admin', 'support', 'developer'];
const ROLE_GRANT_MAX_MS = 90 * 24 * 60 * 60 * 1000;
function rawGrantedRoles(user) {
  if (!user || !(user.multi_role_enabled === 1 || user.multi_role_enabled === true)) return [];
  let parsed = [];
  try { parsed = Array.isArray(user.granted_roles) ? user.granted_roles : JSON.parse(user.granted_roles || '[]'); } catch { parsed = []; }
  if (!Array.isArray(parsed)) return [];
  return [...new Set(parsed.filter((role) => SWITCHABLE_ROLES.includes(role)))];
}
// Expiry-map state. Absent record (NULL column) or an absent per-role key
// is the intended permanent grant and stays permanent. Anything present
// but unreadable — corrupt JSON, a non-object top level, or a per-role
// value that is not a parseable date string — is corruption, not
// permanence: it fails closed for every additional (non-base) role it
// touches, so a damaged temporary grant can never silently become
// permanent. The base role (users.role) is never affected.
function roleGrantExpiryState(user) {
  const raw = user?.granted_role_expiries;
  if (raw === null || raw === undefined) return { corrupt: false, expiries: {}, invalid: new Set() };
  let parsed;
  if (typeof raw === 'object') parsed = raw;
  else if (typeof raw === 'string') {
    try { parsed = JSON.parse(raw); } catch { return { corrupt: true, expiries: {}, invalid: new Set() }; }
  } else return { corrupt: true, expiries: {}, invalid: new Set() };
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { corrupt: true, expiries: {}, invalid: new Set() };
  }
  const expiries = {};
  const invalid = new Set();
  for (const [role, value] of Object.entries(parsed)) {
    if (!SWITCHABLE_ROLES.includes(role)) continue;
    if (typeof value === 'string' && value && Number.isFinite(Date.parse(value))) expiries[role] = value;
    else invalid.add(role);
  }
  return { corrupt: false, expiries, invalid };
}
function roleGrantExpiries(user) {
  return roleGrantExpiryState(user).expiries;
}
// Temporary role grants: an expiry entry applies to every granted role except
// the account base role (users.role), which is the permanent identity. An
// expired (or malformed) expiry fails closed: the role stops being granted
// immediately, so effectiveRole demotes live sessions to the fallback role
// instead of letting a stale session active_role keep privileged access.
function grantedRoles(user, now = Date.now()) {
  const { corrupt, expiries, invalid } = roleGrantExpiryState(user);
  return rawGrantedRoles(user).filter((role) => {
    if (role === baseRole(user)) return true;
    if (corrupt || invalid.has(role)) return false;
    if (!expiries[role]) return true;
    return Date.parse(expiries[role]) > now;
  });
}
function activeRoleGrantExpiries(user, roles = grantedRoles(user)) {
  const expiries = roleGrantExpiries(user);
  const out = {};
  for (const role of roles) {
    if (role !== baseRole(user) && expiries[role] && Date.parse(expiries[role]) > Date.now()) {
      out[role] = new Date(expiries[role]).toISOString();
    }
  }
  return out;
}
function expiredGrantedRoles(user, now = Date.now()) {
  const granted = new Set(grantedRoles(user, now));
  return rawGrantedRoles(user).filter((role) => role !== baseRole(user) && !granted.has(role));
}
// Build the expiry map for a mode/multi-role reshape. A NEW privileged
// (admin/support/developer) role beyond the account base always needs an
// explicit decision: a future expiry at most 90 days out, or an explicit
// null (permanent) that only a developer actor may choose. Omitting expiry
// on a reshape preserves an already-active grant exactly as it is — an
// unexpired temporary grant keeps its original date (never silently
// extended or made permanent) and an existing permanent grant stays —
// while expiresAt applies to every non-base role and roleExpiresAt
// overrides it per role.
function roleGrantExpiryPlan(body, target, roles, base, actorRole) {
  const now = Date.now();
  const existingState = roleGrantExpiryState(target);
  const existing = existingState.expiries;
  const activeGranted = new Set(grantedRoles(target, now));
  const plan = {};
  for (const role of roles) {
    if (role !== base && existing[role] && Date.parse(existing[role]) > now) {
      plan[role] = new Date(existing[role]).toISOString();
    }
  }
  if (body && body.roleExpiresAt !== undefined
    && (!body.roleExpiresAt || typeof body.roleExpiresAt !== 'object' || Array.isArray(body.roleExpiresAt))) {
    throw httpError(422, 'بيانات انتهاء منح الأدوار غير صحيحة', 'role_grant_expiry_invalid');
  }
  const hasGlobal = Boolean(body && Object.prototype.hasOwnProperty.call(body, 'expiresAt') && body.expiresAt !== undefined);
  const explicitFor = (role) => {
    if (body?.roleExpiresAt && Object.prototype.hasOwnProperty.call(body.roleExpiresAt, role)
      && body.roleExpiresAt[role] !== undefined) return { explicit: true, value: body.roleExpiresAt[role] };
    if (hasGlobal) return { explicit: true, value: body.expiresAt };
    return { explicit: false, value: undefined };
  };
  for (const role of roles) {
    if (role === base) continue;
    const { explicit, value } = explicitFor(role);
    if (!explicit) {
      // A corrupt/invalid stored expiry must never be silently rewritten
      // as a permanent grant by a reshape: require an explicit decision
      // (a future expiry, or explicit null where the actor may grant it).
      if (existingState.corrupt || existingState.invalid.has(role)) {
        throw httpError(422, 'بيانات انتهاء منح الدور الحالية غير صالحة؛ حدد تاريخ انتهاء أو منحًا دائمًا صريحًا', 'role_grant_expiry_invalid');
      }
      if (PRIVILEGED_ROLES.includes(role) && !activeGranted.has(role)) {
        throw httpError(422, 'حدد تاريخ انتهاء الدور الإداري الإضافي خلال 90 يومًا', 'role_grant_expiry_required');
      }
      continue;
    }
    if (value === null) {
      if (PRIVILEGED_ROLES.includes(role) && actorRole !== 'developer') {
        throw httpError(403, 'منح دور إداري دائم للمطور فقط', 'role_grant_permanent_developer_only');
      }
      delete plan[role];
      continue;
    }
    const ms = Date.parse(value);
    if (!(ms > now)) throw httpError(422, 'تاريخ انتهاء منح الدور غير صحيح', 'role_grant_expiry_invalid');
    if (ms > now + ROLE_GRANT_MAX_MS) throw httpError(422, 'منح الدور المؤقت بحد أقصى 90 يومًا', 'role_grant_expiry_too_long');
    plan[role] = new Date(ms).toISOString();
  }
  return Object.keys(plan).length ? JSON.stringify(plan) : null;
}
function baseRole(user) { return user?.base_role || user?.role || 'customer'; }
// Admin-operations audit (2026-12-31): a privileged actor must never
// grant/renew their OWN privileged role. Adding a non-privileged mode
// (captain/customer) while keeping an existing privileged grant with its
// original expiry is allowed; a NEW privileged role, or any explicit
// expiry/permanent decision for a privileged role, is self-escalation
// and must come from another authorized actor.
function selfPrivilegedGrantAttempt(body, target, roles) {
  const held = new Set([baseRole(target), ...grantedRoles(target)]);
  const privileged = roles.filter((role) => PRIVILEGED_ROLES.includes(role));
  if (privileged.some((role) => !held.has(role))) return true;
  const hasGlobal = Boolean(body && Object.prototype.hasOwnProperty.call(body, 'expiresAt') && body.expiresAt !== undefined);
  return privileged.some((role) => role !== baseRole(target)
    && ((body?.roleExpiresAt && Object.prototype.hasOwnProperty.call(body.roleExpiresAt, role)
      && body.roleExpiresAt[role] !== undefined) || hasGlobal));
}
function maskEmail(email) {
  const raw = String(email || '').trim();
  const at = raw.indexOf('@');
  if (at < 1) return raw ? '•••' : null;
  return `${raw.slice(0, 1)}•••${raw.slice(at)}`;
}
// List DTOs never carry raw contact/identity fields, even for users.view:
// full detail stays on the explicit single-user path.
function maskListUserView(view) {
  if (!view) return view;
  view.phone = view.phoneMasked || '';
  view.email = maskEmail(view.email);
  view.referralCode = null;
  view.verificationNote = null;
  view.verificationDocumentReference = null;
  view.banReason = null;
  view.vehiclePlate = view.vehiclePlate ? '•••' : null;
  view.capabilities = [];
  return view;
}

function effectiveRole(user, sessionRole) {
  if (!user) return null;
  const granted = grantedRoles(user);
  // Per-session role wins; it must still be granted (or the base role), so a
  // revoked grant demotes live sessions immediately instead of lingering.
  if (SWITCHABLE_ROLES.includes(sessionRole)
    && (sessionRole === baseRole(user) || granted.includes(sessionRole))) return sessionRole;
  return granted.includes(user.active_role) ? user.active_role : baseRole(user);
}
function withEffectiveRole(user, sessionRole) {
  if (!user) return null;
  const role = effectiveRole(user, sessionRole);
  return { ...user, base_role: baseRole(user), role, active_role: role };
}
function hasGrantedRole(user, role) {
  return baseRole(user) === role || grantedRoles(user).includes(role);
}
// The base role is always switchable back to, even when a legacy grant
// list contains only the additional roles. Server DTOs expose this same
// normalized list so the switcher never strands the account in a mode.
function switchableRoles(user) {
  return [...new Set([baseRole(user), ...grantedRoles(user)])]
    .filter((role) => SWITCHABLE_ROLES.includes(role));
}

function initDb(dbPath, options = {}) {
  if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, role TEXT NOT NULL CHECK(role IN ('customer','captain','admin')),
      name TEXT NOT NULL, phone TEXT NOT NULL UNIQUE, email TEXT UNIQUE,
      password_hash TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active',
      verification_status TEXT NOT NULL DEFAULT 'not_required',
      vehicle_type TEXT, vehicle_plate TEXT, gender TEXT CHECK(gender IS NULL OR gender IN ('male','female')), order_suspended_until TEXT, suspension_reason TEXT, trust_order_suspended_until TEXT, trust_order_suspension_reason TEXT, verification_document_reference TEXT, verification_note TEXT, verification_reviewed_at TEXT, verification_reviewed_by TEXT, referral_code TEXT UNIQUE, referred_by TEXT,
      fee_exempt_orders INTEGER NOT NULL DEFAULT 0, fare_credit_balance REAL NOT NULL DEFAULT 0,
      phone_verified_at TEXT, phone_verification_status TEXT NOT NULL DEFAULT 'unverified', deleted_at TEXT, trust_probation_until TEXT, trust_restriction TEXT NOT NULL DEFAULT 'none', trust_restriction_reason TEXT,
      multi_role_enabled INTEGER NOT NULL DEFAULT 0 CHECK(multi_role_enabled IN (0,1)), granted_roles TEXT, granted_role_expiries TEXT, active_role TEXT CHECK(active_role IS NULL OR active_role IN ('customer','captain','admin','support','developer')),
      notification_preferences TEXT,
      profile_photo_visibility TEXT NOT NULL DEFAULT 'hidden' CHECK(profile_photo_visibility IN ('public','hidden')),
      avatar3d_id TEXT,
      captain_debt_balance REAL NOT NULL DEFAULT 0, captain_debt_updated_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS auth_identities (
      provider TEXT NOT NULL, subject TEXT NOT NULL,
      user_id TEXT NOT NULL REFERENCES users(id), email TEXT NOT NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      PRIMARY KEY(provider, subject), UNIQUE(provider, user_id)
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
      expires_at TEXT NOT NULL, created_at TEXT NOT NULL,
      active_role TEXT CHECK(active_role IS NULL OR active_role IN ('customer','captain','admin','support','developer')), last_seen_at TEXT, session_id TEXT
    );
    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY, customer_id TEXT NOT NULL REFERENCES users(id), captain_id TEXT REFERENCES users(id),
      type TEXT NOT NULL CHECK(type IN ('purchase','pickup_delivery','ride')), place_name TEXT NOT NULL, pickup_address TEXT NOT NULL, dropoff_address TEXT NOT NULL,
      pickup_lat REAL, pickup_lng REAL, dropoff_lat REAL, dropoff_lng REAL,
      pickup_pin_confirmed INTEGER NOT NULL DEFAULT 0 CHECK(pickup_pin_confirmed IN (0,1)), dropoff_pin_confirmed INTEGER NOT NULL DEFAULT 0 CHECK(dropoff_pin_confirmed IN (0,1)), pickup_accuracy REAL CHECK(pickup_accuracy IS NULL OR (pickup_accuracy>0 AND pickup_accuracy<=100000)), dropoff_accuracy REAL CHECK(dropoff_accuracy IS NULL OR (dropoff_accuracy>0 AND dropoff_accuracy<=100000)),
      details TEXT NOT NULL, quantity TEXT, notes TEXT,
      purchase_estimate REAL NOT NULL, proposed_fare REAL NOT NULL, final_fare REAL,
      actual_purchase_amount REAL, invoice_data TEXT, substitute_text TEXT, approved_purchase_limit REAL CHECK(approved_purchase_limit IS NULL OR approved_purchase_limit >= 0), approved_substitute_text TEXT,
      price_approval_status TEXT NOT NULL DEFAULT 'not_needed',
      status TEXT NOT NULL DEFAULT 'published', promised_minutes INTEGER,
      passenger_count INTEGER, vehicle_preference TEXT, ride_vehicle_type TEXT CHECK(ride_vehicle_type IS NULL OR ride_vehicle_type IN ('taxi','private_car','microbus','motorcycle')), preferred_captain_gender TEXT NOT NULL DEFAULT 'any' CHECK(preferred_captain_gender IN ('any','male','female')), passenger_gender TEXT CHECK(passenger_gender IS NULL OR passenger_gender IN ('male','female')), passenger_relationship TEXT CHECK(passenger_relationship IS NULL OR passenger_relationship IN ('self','son','daughter','husband','wife','relative','other')), passenger_name TEXT, passenger_phone TEXT, recipient_name TEXT, recipient_phone TEXT, stops TEXT,
      platform_fee REAL, standard_platform_fee REAL, fee_exempt_applied INTEGER NOT NULL DEFAULT 0, fare_credit_applied REAL NOT NULL DEFAULT 0,
      customer_fee REAL, customer_fee_base REAL, customer_fee_free_applied INTEGER NOT NULL DEFAULT 0, captain_daily_free_applied INTEGER NOT NULL DEFAULT 0, debt_applied_at TEXT,
      cancelled_by TEXT, pre_dispute_status TEXT, idempotency_key TEXT, creation_fingerprint TEXT, assignment_token TEXT, cancellation_token TEXT, completion_token TEXT, cancellation_reason TEXT, cancellation_category TEXT, cancelled_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, completed_at TEXT
    );
    CREATE TABLE IF NOT EXISTS saved_passengers (
      id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id), name TEXT NOT NULL,
      relationship TEXT NOT NULL CHECK(relationship IN ('self','son','daughter','husband','wife','relative','other')), gender TEXT NOT NULL CHECK(gender IN ('male','female')), phone TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS saved_addresses (
      id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id),
      label TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'other' CHECK(kind IN ('home','work','other')),
      address TEXT NOT NULL, lat REAL CHECK(lat IS NULL OR (lat BETWEEN -90 AND 90)), lng REAL CHECK(lng IS NULL OR (lng BETWEEN -180 AND 180)),
      pin_confirmed INTEGER NOT NULL DEFAULT 0 CHECK(pin_confirmed IN (0,1)), notes TEXT,
      is_default INTEGER NOT NULL DEFAULT 0 CHECK(is_default IN (0,1)), created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      CHECK((lat IS NULL AND lng IS NULL) OR (lat IS NOT NULL AND lng IS NOT NULL)),
      CHECK(pin_confirmed = 0 OR (lat IS NOT NULL AND lng IS NOT NULL))
    );
    CREATE INDEX IF NOT EXISTS idx_saved_addresses_owner ON saved_addresses(owner_id, is_default DESC, updated_at DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_saved_addresses_one_default ON saved_addresses(owner_id) WHERE is_default = 1;
    CREATE TABLE IF NOT EXISTS offers (
      id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id), captain_id TEXT NOT NULL REFERENCES users(id),
      kind TEXT NOT NULL CHECK(kind IN ('accept','negotiate')), fare REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending', idempotency_key TEXT NOT NULL UNIQUE, expires_at TEXT,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS safety_violations (
      id TEXT PRIMARY KEY, captain_id TEXT NOT NULL REFERENCES users(id), order_id TEXT REFERENCES orders(id),
      type TEXT NOT NULL, reason TEXT NOT NULL, suspended_until TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS negotiation_usage (
      captain_id TEXT NOT NULL, date_key TEXT NOT NULL, free_used INTEGER NOT NULL DEFAULT 0,
      paid_used INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(captain_id,date_key)
    );
    CREATE TABLE IF NOT EXISTS point_wallets (
      captain_id TEXT PRIMARY KEY, balance INTEGER NOT NULL DEFAULT 0 CHECK(balance >= 0)
    );
    CREATE TABLE IF NOT EXISTS negotiation_point_uses (
      id TEXT PRIMARY KEY, offer_id TEXT NOT NULL UNIQUE REFERENCES offers(id),
      captain_id TEXT NOT NULL REFERENCES users(id), order_id TEXT NOT NULL REFERENCES orders(id),
      date_key TEXT NOT NULL, source TEXT NOT NULL CHECK(source IN ('free','paid')),
      idempotency_key TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_negotiation_point_uses_captain_date
      ON negotiation_point_uses(captain_id, date_key, created_at DESC);
    CREATE TABLE IF NOT EXISTS point_purchases (
      id TEXT PRIMARY KEY, captain_id TEXT NOT NULL, points INTEGER NOT NULL, amount REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending', payment_reference TEXT, confirmed_by TEXT,
      provider TEXT, provider_checkout_id TEXT, provider_status TEXT,
      currency TEXT NOT NULL DEFAULT 'EGP', idempotency_key TEXT UNIQUE,
      checkout_url TEXT, expires_at TEXT, confirmed_at TEXT,
      transfer_reference TEXT, status_reason TEXT, refunded_at TEXT, disputed_at TEXT, fulfillment_token TEXT,
      clawed_points INTEGER NOT NULL DEFAULT 0, held_points INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS provider_events (
      id TEXT PRIMARY KEY, provider TEXT NOT NULL, event_id TEXT NOT NULL,
      event_type TEXT NOT NULL, entity_type TEXT, entity_id TEXT,
      payload_hash TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'received',
      claim_token TEXT, claim_expires_at TEXT,
      attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT,
      received_at TEXT NOT NULL, processed_at TEXT, UNIQUE(provider,event_id)
    );
    CREATE TABLE IF NOT EXISTS phone_verification_challenges (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
      phone_e164 TEXT NOT NULL, phone_hash TEXT NOT NULL, code_hash TEXT,
      provider TEXT, provider_message_id TEXT,
      status TEXT NOT NULL DEFAULT 'pending_provider',
      attempts INTEGER NOT NULL DEFAULT 0, max_attempts INTEGER NOT NULL DEFAULT 5,
      expires_at TEXT NOT NULL, verified_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS push_devices (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
      provider TEXT NOT NULL DEFAULT 'fcm', platform TEXT NOT NULL,
      token TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'active', last_seen_at TEXT NOT NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS notification_deliveries (
      id TEXT PRIMARY KEY, notification_id TEXT NOT NULL REFERENCES notifications(id),
      user_id TEXT NOT NULL REFERENCES users(id), device_id TEXT REFERENCES push_devices(id),
      channel TEXT NOT NULL DEFAULT 'fcm', status TEXT NOT NULL DEFAULT 'pending_provider',
      provider_message_id TEXT, attempts INTEGER NOT NULL DEFAULT 0,
      next_attempt_at TEXT, last_error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      UNIQUE(notification_id,device_id,channel)
    );
    CREATE TABLE IF NOT EXISTS ledger (
      id TEXT PRIMARY KEY, user_id TEXT, order_id TEXT, type TEXT NOT NULL, amount REAL NOT NULL,
      reference TEXT NOT NULL UNIQUE, metadata TEXT, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS audit_log (
      id TEXT PRIMARY KEY, actor_id TEXT, entity TEXT NOT NULL, entity_id TEXT NOT NULL,
      action TEXT NOT NULL, metadata TEXT, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
      order_id TEXT, category TEXT NOT NULL DEFAULT 'account' CHECK(category IN ('orders','support','account','rewards','marketing')),
      is_read INTEGER NOT NULL DEFAULT 0, read_at TEXT, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ratings (
      id TEXT PRIMARY KEY, order_id TEXT NOT NULL, rater_id TEXT NOT NULL, ratee_id TEXT NOT NULL,
      stars INTEGER NOT NULL CHECK(stars BETWEEN 1 AND 5), tags TEXT, comment TEXT,
      created_at TEXT NOT NULL, UNIQUE(order_id,rater_id)
    );
    CREATE TABLE IF NOT EXISTS complaints (
      id TEXT PRIMARY KEY, order_id TEXT, reporter_id TEXT NOT NULL, against_id TEXT,
      category TEXT NOT NULL, details TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', resolution_note TEXT, resolution_outcome TEXT, resolved_by TEXT, resolved_at TEXT, sla_due_at TEXT, first_response_at TEXT, assigned_to TEXT, assigned_at TEXT,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS consent_records (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), document TEXT NOT NULL,
      version TEXT NOT NULL, source TEXT NOT NULL, accepted_at TEXT NOT NULL,
      UNIQUE(user_id,document,version)
    );
    CREATE TABLE IF NOT EXISTS captain_documents (
      id TEXT PRIMARY KEY, captain_id TEXT NOT NULL REFERENCES users(id), document_type TEXT NOT NULL CHECK(document_type IN ('national_id_front','national_id_back','selfie_front','selfie_left','selfie_right','driving_license','vehicle_license','vehicle_photo','driver_operation_card','vehicle_operation_permit','profile_photo','national_id')),
      file_name TEXT, mime_type TEXT NOT NULL, size_bytes INTEGER NOT NULL, sha256 TEXT NOT NULL,
      data_url TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','superseded','expired')), review_note TEXT,
      reviewed_by TEXT, reviewed_at TEXT, expires_at TEXT, superseded_at TEXT,
      image_width INTEGER, image_height INTEGER, image_destroyed_at TEXT, image_destroyed_reason TEXT, uploaded_by TEXT, submission_source TEXT NOT NULL DEFAULT 'captain' CHECK(submission_source IN ('captain','staff')),
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS rank_history (
      id TEXT PRIMARY KEY, captain_id TEXT NOT NULL REFERENCES users(id),
      order_id TEXT UNIQUE REFERENCES orders(id),
      level TEXT NOT NULL, level_index INTEGER NOT NULL CHECK(level_index >= 0),
      weighted_orders REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS fee_tiers (
      id TEXT PRIMARY KEY, min_fare REAL NOT NULL, max_fare REAL, fee REAL NOT NULL,
      active INTEGER NOT NULL DEFAULT 1, created_by TEXT, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS referral_rewards (
      id TEXT PRIMARY KEY, referrer_id TEXT NOT NULL, referred_id TEXT NOT NULL UNIQUE,
      exempt_orders INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','granted')),
      created_at TEXT NOT NULL, granted_at TEXT, grant_token TEXT, updated_at TEXT,
      risk_review_status TEXT NOT NULL DEFAULT 'clear'
        CHECK(risk_review_status IN ('clear','pending_review','approved','rejected')),
      risk_reasons TEXT, risk_reviewed_by TEXT, risk_reviewed_at TEXT, risk_review_note TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_referral_rewards_grant_token
      ON referral_rewards(grant_token) WHERE grant_token IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_referral_rewards_status_referrer
      ON referral_rewards(status, referrer_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS trust_incidents (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), reporter_id TEXT REFERENCES users(id),
      order_id TEXT REFERENCES orders(id), complaint_id TEXT UNIQUE REFERENCES complaints(id),
      type TEXT NOT NULL, severity TEXT NOT NULL DEFAULT 'minor', status TEXT NOT NULL DEFAULT 'reported',
      details TEXT NOT NULL, evidence_note TEXT, review_note TEXT, reviewed_by TEXT, reviewed_at TEXT,
      probation_until TEXT, restriction TEXT NOT NULL DEFAULT 'none', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS coupons (
      id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, title TEXT NOT NULL,
      audience TEXT NOT NULL CHECK(audience IN ('customer','captain','both')),
      reward_type TEXT NOT NULL CHECK(reward_type IN ('fee_exempt_orders','negotiation_points','fare_credit')),
      amount REAL NOT NULL CHECK(amount > 0), max_redemptions INTEGER, per_user_limit INTEGER NOT NULL DEFAULT 1,
      starts_at TEXT, expires_at TEXT, active INTEGER NOT NULL DEFAULT 1,
      redemption_count INTEGER NOT NULL DEFAULT 0, created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS coupon_redemptions (
      id TEXT PRIMARY KEY, coupon_id TEXT NOT NULL REFERENCES coupons(id), user_id TEXT NOT NULL REFERENCES users(id),
      reward_type TEXT NOT NULL, amount REAL NOT NULL, idempotency_key TEXT, created_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_coupon_redemptions_idempotency ON coupon_redemptions(user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_coupon_redemptions_user ON coupon_redemptions(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_coupon_redemptions_coupon_user ON coupon_redemptions(coupon_id, user_id);
    CREATE TABLE IF NOT EXISTS delivery_confirmation_codes (
      id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id),
      customer_id TEXT NOT NULL REFERENCES users(id), captain_id TEXT REFERENCES users(id),
      code_hash TEXT NOT NULL, code_salt TEXT NOT NULL, hash_algo TEXT NOT NULL, code_ciphertext TEXT,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','consumed','locked','expired','superseded','frozen')),
      attempts INTEGER NOT NULL DEFAULT 0, max_attempts INTEGER NOT NULL DEFAULT 5,
      expires_at TEXT NOT NULL, consumed_at TEXT, locked_at TEXT,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_delivery_codes_one_active ON delivery_confirmation_codes(order_id) WHERE status='active';
    CREATE INDEX IF NOT EXISTS idx_delivery_codes_order_created ON delivery_confirmation_codes(order_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS rate_limit_counters (
      bucket TEXT NOT NULL, key_hash TEXT NOT NULL,
      window_start INTEGER NOT NULL, count INTEGER NOT NULL DEFAULT 0,
      reset_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
      PRIMARY KEY(bucket, key_hash, window_start)
    );

    CREATE TABLE IF NOT EXISTS capability_grants (id TEXT PRIMARY KEY, subject_type TEXT NOT NULL, subject_id TEXT NOT NULL, capability TEXT NOT NULL, effect TEXT NOT NULL DEFAULT 'grant' CHECK(effect IN ('grant','deny')), granted_by TEXT, reason TEXT, expires_at TEXT, revoked_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(subject_type,subject_id,capability));
    CREATE TABLE IF NOT EXISTS support_threads (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, order_id TEXT, subject TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'general', status TEXT NOT NULL DEFAULT 'open', assigned_to TEXT, assigned_at TEXT, sla_due_at TEXT, first_response_at TEXT, last_message_at TEXT, user_unread INTEGER NOT NULL DEFAULT 0, staff_unread INTEGER NOT NULL DEFAULT 0, closed_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS support_messages (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, sender_id TEXT NOT NULL, sender_role TEXT NOT NULL, body TEXT NOT NULL, is_internal INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS support_thread_events (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, actor_id TEXT, actor_role TEXT, event_type TEXT NOT NULL CHECK(event_type IN ('created','assigned','claimed','transferred','first_response','staff_reply','customer_reply','internal_note','status_changed','resolved','closed','reopened')), from_status TEXT, to_status TEXT, assignee_id TEXT, cycle_no INTEGER NOT NULL DEFAULT 1, metadata TEXT, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS team_task_sessions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, title TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'support' CHECK(category IN ('support','orders','verification','accounting','development','other')), thread_id TEXT, order_id TEXT, status TEXT NOT NULL DEFAULT 'running' CHECK(status IN ('running','paused','closed')), started_at TEXT NOT NULL, last_resumed_at TEXT, paused_at TEXT, closed_at TEXT, closed_by TEXT, accumulated_seconds INTEGER NOT NULL DEFAULT 0 CHECK(accumulated_seconds>=0), note TEXT, idempotency_key TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    -- C-20 anti-abuse: hashes (never plaintext) of phone/email/Google
    -- subject of a deleted account that was under suspension/trust
    -- restriction, so deletion cannot launder the restriction away.
    CREATE TABLE IF NOT EXISTS deleted_identity_hashes (
      identity_hash TEXT PRIMARY KEY, reason TEXT NOT NULL,
      restricted_until TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS fee_exemptions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, kind TEXT NOT NULL, amount REAL NOT NULL DEFAULT 0, orders_total INTEGER NOT NULL DEFAULT 0, orders_remaining INTEGER NOT NULL DEFAULT 0, starts_at TEXT, expires_at TEXT, status TEXT NOT NULL DEFAULT 'active', reason TEXT NOT NULL, created_by TEXT, revoked_by TEXT, revoked_at TEXT, idempotency_key TEXT UNIQUE, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS fee_exemption_uses (
      id TEXT PRIMARY KEY, source TEXT NOT NULL CHECK(source IN ('grant','counter')),
      exemption_id TEXT REFERENCES fee_exemptions(id), order_id TEXT NOT NULL UNIQUE REFERENCES orders(id),
      user_id TEXT NOT NULL REFERENCES users(id), kind TEXT NOT NULL,
      standard_fee REAL NOT NULL, charged_fee REAL NOT NULL, debited_at TEXT, created_at TEXT NOT NULL,
      CHECK((source='grant' AND exemption_id IS NOT NULL) OR (source='counter' AND exemption_id IS NULL))
    );
    CREATE TABLE IF NOT EXISTS system_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_by TEXT, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS fraud_flags (
      id TEXT PRIMARY KEY, user_id TEXT, order_id TEXT, reason TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'medium', status TEXT NOT NULL DEFAULT 'open', created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS account_risk_signals (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, related_user_id TEXT NOT NULL,
      signal_type TEXT NOT NULL, signal_hash TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'high' CHECK(severity IN ('low','medium','high')),
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','dismissed','confirmed')),
      details TEXT, created_at TEXT NOT NULL, reviewed_by TEXT, reviewed_at TEXT, review_note TEXT,
      UNIQUE(user_id, related_user_id, signal_type, signal_hash)
    );
    CREATE INDEX IF NOT EXISTS idx_account_risk_signals_status_created
      ON account_risk_signals(status, created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_account_risk_signals_pair
      ON account_risk_signals(user_id, related_user_id, status);
  `);

  const orderColumns = db.prepare('PRAGMA table_info(orders)').all().map((c) => c.name);
  for (const [name, definition] of [
    ['passenger_count', 'INTEGER'], ['vehicle_preference', 'TEXT'], ['ride_vehicle_type', "TEXT CHECK(ride_vehicle_type IS NULL OR ride_vehicle_type IN ('taxi','private_car','microbus','motorcycle'))"], ['preferred_captain_gender', "TEXT NOT NULL DEFAULT 'any' CHECK(preferred_captain_gender IN ('any','male','female'))"], ['passenger_gender',"TEXT CHECK(passenger_gender IS NULL OR passenger_gender IN ('male','female'))"], ['passenger_relationship',"TEXT CHECK(passenger_relationship IS NULL OR passenger_relationship IN ('self','son','daughter','husband','wife','relative','other'))"], ['passenger_name','TEXT'], ['passenger_phone','TEXT'], ['recipient_name','TEXT'], ['recipient_phone','TEXT'], ['stops', 'TEXT'], ['pre_dispute_status','TEXT'], ['pickup_pin_confirmed',"INTEGER NOT NULL DEFAULT 0 CHECK(pickup_pin_confirmed IN (0,1))"], ['dropoff_pin_confirmed',"INTEGER NOT NULL DEFAULT 0 CHECK(dropoff_pin_confirmed IN (0,1))"], ['pickup_accuracy','REAL CHECK(pickup_accuracy IS NULL OR (pickup_accuracy>0 AND pickup_accuracy<=100000))'], ['dropoff_accuracy','REAL CHECK(dropoff_accuracy IS NULL OR (dropoff_accuracy>0 AND dropoff_accuracy<=100000))'], ['fare_credit_applied',"REAL NOT NULL DEFAULT 0"], ['idempotency_key','TEXT'], ['creation_fingerprint','TEXT'], ['assignment_token','TEXT'], ['cancellation_token','TEXT'], ['completion_token','TEXT'], ['cancellation_reason','TEXT'], ['cancellation_category','TEXT'], ['cancelled_at','TEXT'],
    ['customer_fee','REAL'], ['customer_fee_base','REAL'],
    ['customer_fee_free_applied',"INTEGER NOT NULL DEFAULT 0"], ['captain_daily_free_applied',"INTEGER NOT NULL DEFAULT 0"], ['debt_applied_at','TEXT'],
  ]) {
    if (!orderColumns.includes(name)) db.exec(`ALTER TABLE orders ADD COLUMN ${name} ${definition}`);
  }
  const userColumns = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
  for (const [name, definition] of [
    ['gender', "TEXT CHECK(gender IS NULL OR gender IN ('male','female'))"], ['order_suspended_until', 'TEXT'], ['suspension_reason', 'TEXT'], ['trust_order_suspended_until', 'TEXT'], ['trust_order_suspension_reason', 'TEXT'], ['phone_verified_at','TEXT'], ['phone_verification_status',"TEXT NOT NULL DEFAULT 'unverified'"], ['verification_document_reference','TEXT'], ['verification_note','TEXT'], ['verification_reviewed_at','TEXT'], ['verification_reviewed_by','TEXT'], ['deleted_at','TEXT'], ['trust_probation_until','TEXT'], ['trust_restriction',"TEXT NOT NULL DEFAULT 'none'"], ['trust_restriction_reason','TEXT'], ['multi_role_enabled',"INTEGER NOT NULL DEFAULT 0"], ['granted_roles','TEXT'], ['granted_role_expiries','TEXT'], ['active_role','TEXT'], ['fare_credit_balance',"REAL NOT NULL DEFAULT 0"], ['notification_preferences','TEXT'], ['profile_photo_visibility',"TEXT NOT NULL DEFAULT 'hidden' CHECK(profile_photo_visibility IN ('public','hidden'))"], ['avatar3d_id','TEXT'],
    ['captain_debt_balance',"REAL NOT NULL DEFAULT 0"], ['captain_debt_updated_at','TEXT'],
  ]) {
    if (!userColumns.includes(name)) db.exec(`ALTER TABLE users ADD COLUMN ${name} ${definition}`);
  }
  for (const [table, name, definition] of [
    ['notifications','read_at','TEXT'], ['notifications','category',"TEXT NOT NULL DEFAULT 'account'"], ['complaints','resolution_note','TEXT'],
    ['complaints','resolution_outcome','TEXT'], ['complaints','resolved_by','TEXT'], ['complaints','resolved_at','TEXT'], ['complaints','sla_due_at','TEXT'], ['complaints','first_response_at','TEXT'], ['complaints','assigned_to','TEXT'], ['complaints','assigned_at','TEXT'],
    ['coupon_redemptions','idempotency_key','TEXT'],
    ['capability_grants','effect',"TEXT NOT NULL DEFAULT 'grant' CHECK(effect IN ('grant','deny'))"],
    ['sessions','active_role','TEXT'], ['sessions','last_seen_at','TEXT'], ['sessions','refresh_hash','TEXT'], ['sessions','prev_refresh_hash','TEXT'], ['sessions','refresh_expires_at','TEXT'], ['sessions','device_label','TEXT'], ['sessions','revoked_at','TEXT'], ['sessions','session_id','TEXT'], ['users','ban_until','TEXT'], ['users','ban_reason','TEXT'], ['users','closed_at','TEXT'], ['users','force_profile_completion',"INTEGER NOT NULL DEFAULT 0"],
    ['captain_documents','expires_at','TEXT'], ['captain_documents','superseded_at','TEXT'],
    ['captain_documents','image_width','INTEGER'], ['captain_documents','image_height','INTEGER'],
    ['captain_documents','image_destroyed_at','TEXT'], ['captain_documents','image_destroyed_reason','TEXT'],
    ['captain_documents','uploaded_by','TEXT'], ['captain_documents','submission_source',"TEXT NOT NULL DEFAULT 'captain' CHECK(submission_source IN ('captain','staff'))"],
    ['provider_events','claim_token','TEXT'], ['provider_events','claim_expires_at','TEXT'],
    ['provider_events','attempts',"INTEGER NOT NULL DEFAULT 0"], ['provider_events','last_error','TEXT'],
    ['referral_rewards','granted_at','TEXT'], ['referral_rewards','grant_token','TEXT'],
    ['referral_rewards','updated_at','TEXT'],
    ['referral_rewards','risk_review_status',"TEXT NOT NULL DEFAULT 'clear' CHECK(risk_review_status IN ('clear','pending_review','approved','rejected'))"],
    ['referral_rewards','risk_reasons','TEXT'], ['referral_rewards','risk_reviewed_by','TEXT'],
    ['referral_rewards','risk_reviewed_at','TEXT'], ['referral_rewards','risk_review_note','TEXT'],
    ['support_threads','resolved_at','TEXT'],['support_threads','cycle_no',"INTEGER NOT NULL DEFAULT 1"],['support_threads','reopened_count',"INTEGER NOT NULL DEFAULT 0"],
    ['offers','expires_at','TEXT'],
    ['orders','approved_purchase_limit','REAL CHECK(approved_purchase_limit IS NULL OR approved_purchase_limit >= 0)'],
    ['orders','approved_substitute_text','TEXT'],
  ]) {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
    if (!cols.includes(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
  }
  db.exec(`
    UPDATE referral_rewards SET granted_at=COALESCE(granted_at, created_at),
      updated_at=COALESCE(updated_at, created_at) WHERE status='granted';
    UPDATE referral_rewards SET updated_at=COALESCE(updated_at, created_at);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_referral_rewards_grant_token
      ON referral_rewards(grant_token) WHERE grant_token IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_referral_rewards_status_referrer
      ON referral_rewards(status, referrer_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_account_risk_signals_status_created
      ON account_risk_signals(status, created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_account_risk_signals_pair
      ON account_risk_signals(user_id, related_user_id, status);
    CREATE INDEX IF NOT EXISTS idx_negotiation_point_uses_captain_date
      ON negotiation_point_uses(captain_id, date_key, created_at DESC);
  `);
  // Legacy sessions: idle clock starts at creation, idle expiry capped at
  // now+7d so pre-hardening 30-day tokens cannot outlive the new policy.
  db.prepare(`UPDATE sessions SET last_seen_at=COALESCE(last_seen_at,created_at),
    refresh_expires_at=COALESCE(refresh_expires_at,?) WHERE refresh_expires_at IS NULL OR last_seen_at IS NULL`)
    .run(new Date(Date.now() + REFRESH_ABSOLUTE_MS).toISOString());
  // Stable device-session id: token_hash rotates, session_id does not, so
  // the sessions list/delete id keeps pointing at the same device row.
  db.prepare(`UPDATE sessions SET session_id=substr(token_hash,1,32)
    WHERE session_id IS NULL OR session_id=''`).run();
  const purchaseColumns = db.prepare('PRAGMA table_info(point_purchases)').all().map((c) => c.name);
  for (const [name, definition] of [
    ['provider','TEXT'], ['provider_checkout_id','TEXT'], ['provider_status','TEXT'],
    ['currency',"TEXT NOT NULL DEFAULT 'EGP'"], ['idempotency_key','TEXT'],
    ['checkout_url','TEXT'], ['expires_at','TEXT'], ['confirmed_at','TEXT'],
    ['transfer_reference','TEXT'], ['status_reason','TEXT'], ['refunded_at','TEXT'], ['disputed_at','TEXT'], ['fulfillment_token','TEXT'],
    ['clawed_points','INTEGER NOT NULL DEFAULT 0'], ['held_points','INTEGER NOT NULL DEFAULT 0'],
  ]) if (!purchaseColumns.includes(name)) db.exec(`ALTER TABLE point_purchases ADD COLUMN ${name} ${definition}`);
  // Widen the captain_documents document_type CHECK on a pre-0043 local
  // DB: CREATE TABLE IF NOT EXISTS cannot change it, and SQLite has no
  // ALTER for CHECKs, so rebuild preserving every row (migration 0043).
  try {
    const docTableSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='captain_documents'").get()?.sql || '';
    if (docTableSql && !docTableSql.includes('national_id_front')) {
      db.exec(`
        PRAGMA foreign_keys=OFF;
        CREATE TABLE captain_documents_new (
          id TEXT PRIMARY KEY, captain_id TEXT NOT NULL REFERENCES users(id),
          document_type TEXT NOT NULL CHECK(document_type IN ('national_id_front','national_id_back','selfie_front','selfie_left','selfie_right','driving_license','vehicle_license','vehicle_photo','driver_operation_card','vehicle_operation_permit','profile_photo','national_id')),
          file_name TEXT, mime_type TEXT NOT NULL, size_bytes INTEGER NOT NULL, sha256 TEXT NOT NULL,
          data_url TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','superseded','expired')), review_note TEXT,
          reviewed_by TEXT, reviewed_at TEXT, expires_at TEXT, superseded_at TEXT,
          image_width INTEGER, image_height INTEGER, image_destroyed_at TEXT, image_destroyed_reason TEXT,
          created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        INSERT INTO captain_documents_new
          (id,captain_id,document_type,file_name,mime_type,size_bytes,sha256,data_url,status,
           review_note,reviewed_by,reviewed_at,expires_at,superseded_at,image_width,image_height,
           image_destroyed_at,image_destroyed_reason,created_at,updated_at)
        SELECT id,captain_id,document_type,file_name,mime_type,size_bytes,sha256,data_url,status,
           review_note,reviewed_by,reviewed_at,expires_at,superseded_at,image_width,image_height,
           image_destroyed_at,image_destroyed_reason,created_at,updated_at
        FROM captain_documents;
        DROP TABLE captain_documents;
        ALTER TABLE captain_documents_new RENAME TO captain_documents;
        CREATE INDEX IF NOT EXISTS idx_captain_documents_captain
          ON captain_documents(captain_id,status,created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_captain_documents_created_id
          ON captain_documents(created_at DESC, id DESC);
        PRAGMA foreign_keys=ON;
      `);
    }
  } catch { /* readiness surfaces a still-narrow document CHECK via upload failures */ }
  // Repair stale same-named indexes (Node parity with Worker): CREATE IF
  // NOT EXISTS cannot fix an older shorter definition; drop differing
  // contract indexes so the block below recreates them correctly.
  try {
    const existing = new Map(db.prepare("SELECT name, sql FROM sqlite_master WHERE type='index' AND sql IS NOT NULL").all()
      .map((row) => [row.name, normalizeIndexSql(row.sql)]));
    for (const [name, signature] of Object.entries(READINESS_INDEX_DEFS)) {
      if (existing.has(name) && existing.get(name) !== signature) db.exec(`DROP INDEX IF EXISTS ${name}`);
    }
  } catch { /* readiness surfaces any unrepaired index */ }
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_point_purchases_idempotency ON point_purchases(idempotency_key) WHERE idempotency_key IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_point_purchases_transfer_reference ON point_purchases(transfer_reference) WHERE transfer_reference IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_point_purchases_provider_checkout ON point_purchases(provider, provider_checkout_id) WHERE provider IS NOT NULL AND provider_checkout_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_coupon_redemptions_idempotency ON coupon_redemptions(user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_provider_events_entity ON provider_events(entity_type,entity_id,received_at DESC);
    CREATE INDEX IF NOT EXISTS idx_phone_challenges_user ON phone_verification_challenges(user_id,created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_push_devices_user ON push_devices(user_id,status);
    CREATE INDEX IF NOT EXISTS idx_notification_deliveries_status ON notification_deliveries(status,next_attempt_at);
    CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_session_id ON sessions(session_id) WHERE session_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_audit_entity_created ON audit_log(entity, entity_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_orders_customer_created ON orders(customer_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_orders_captain_created ON orders(captain_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_orders_status_created ON orders(status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_notifications_user_created ON notifications(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_notifications_user_category_created ON notifications(user_id, category, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_notification_deliveries_user_created ON notification_deliveries(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_consent_user ON consent_records(user_id,document,accepted_at DESC);
    CREATE INDEX IF NOT EXISTS idx_captain_documents_captain ON captain_documents(captain_id,status,created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_complaints_sla ON complaints(status,sla_due_at);
    CREATE INDEX IF NOT EXISTS idx_trust_incidents_user_status ON trust_incidents(user_id,status,created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_trust_incidents_status_created ON trust_incidents(status,created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_trust_incidents_order ON trust_incidents(order_id);
    CREATE INDEX IF NOT EXISTS idx_ratings_ratee_rater ON ratings(ratee_id,rater_id);
    CREATE INDEX IF NOT EXISTS idx_orders_cancelled_by ON orders(cancelled_by,status);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_customer_idempotency ON orders(customer_id,idempotency_key) WHERE idempotency_key IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_completion_token ON orders(completion_token) WHERE completion_token IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_users_multi_role ON users(multi_role_enabled, active_role);
    CREATE INDEX IF NOT EXISTS idx_rate_limit_counters_reset ON rate_limit_counters(reset_at);
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id,last_seen_at DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_refresh ON sessions(refresh_hash) WHERE refresh_hash IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_capability_subject ON capability_grants(subject_type,subject_id,revoked_at,expires_at);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_support_one_open_appeal ON support_threads(user_id) WHERE category='appeal' AND status IN ('open','pending','assigned','waiting_customer','waiting_staff');
    CREATE INDEX IF NOT EXISTS idx_support_threads_user ON support_threads(user_id,updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_support_threads_status ON support_threads(status,assigned_to,updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_support_messages_thread ON support_messages(thread_id,created_at);
    CREATE INDEX IF NOT EXISTS idx_fee_exemptions_user ON fee_exemptions(user_id,status,expires_at);
    CREATE INDEX IF NOT EXISTS idx_fee_exemption_uses_exemption ON fee_exemption_uses(exemption_id,created_at);
    CREATE INDEX IF NOT EXISTS idx_fee_exemption_uses_user ON fee_exemption_uses(user_id,created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_orders_created_id ON orders(created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_users_created_id ON users(created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_orders_completed_captain_customer ON orders(status, captain_id, customer_id);
    CREATE INDEX IF NOT EXISTS idx_orders_completed_customer_captain ON orders(status, customer_id, captain_id);
    CREATE INDEX IF NOT EXISTS idx_complaints_against_status ON complaints(against_id, status);
    CREATE INDEX IF NOT EXISTS idx_audit_actor_entity_action ON audit_log(actor_id, entity, action);
    CREATE INDEX IF NOT EXISTS idx_users_role_status ON users(role, status);
    CREATE INDEX IF NOT EXISTS idx_saved_passengers_owner ON saved_passengers(owner_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_offers_order_created ON offers(order_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_offers_captain_created ON offers(captain_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_point_purchases_captain ON point_purchases(captain_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_ledger_user_created ON ledger(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_ledger_order ON ledger(order_id);
    CREATE INDEX IF NOT EXISTS idx_ratings_ratee ON ratings(ratee_id);
    CREATE INDEX IF NOT EXISTS idx_rank_history_captain_created ON rank_history(captain_id, created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_rank_history_captain_level ON rank_history(captain_id, level_index DESC);
    CREATE INDEX IF NOT EXISTS idx_complaints_status_created ON complaints(status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_offers_captain_order ON offers(captain_id, order_id);
    CREATE INDEX IF NOT EXISTS idx_offers_pending_expiry ON offers(status, expires_at);
    CREATE INDEX IF NOT EXISTS idx_support_threads_page ON support_threads(status, updated_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_support_messages_thread_page ON support_messages(thread_id, created_at, id);
    CREATE INDEX IF NOT EXISTS idx_orders_customer_created_id ON orders(customer_id, created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_orders_captain_created_id ON orders(captain_id, created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_orders_captain_earnings ON orders(captain_id, final_fare, platform_fee) WHERE status='completed';
    CREATE INDEX IF NOT EXISTS idx_support_threads_priority_page ON support_threads((CASE status WHEN 'open' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END), updated_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_support_threads_user_priority_page ON support_threads(user_id, (CASE status WHEN 'open' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END), updated_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_support_threads_assigned_priority_page ON support_threads(assigned_to, (CASE status WHEN 'open' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END), updated_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_support_messages_thread_visible_page ON support_messages(thread_id, is_internal, created_at, id);
    CREATE INDEX IF NOT EXISTS idx_support_threads_snapshot_page ON support_threads(updated_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_support_events_thread_created ON support_thread_events(thread_id, created_at, id);
    CREATE INDEX IF NOT EXISTS idx_support_events_type_created ON support_thread_events(event_type, created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_support_events_actor_created ON support_thread_events(actor_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_team_tasks_user_status ON team_task_sessions(user_id, status, updated_at DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_team_tasks_one_running ON team_task_sessions(user_id) WHERE status='running';
    CREATE UNIQUE INDEX IF NOT EXISTS idx_team_tasks_idempotency ON team_task_sessions(user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_admin_complaints_page
  ON complaints((CASE WHEN status IN ('open','reviewing') THEN 0 ELSE 1 END),
    COALESCE(sla_due_at, created_at), id);
CREATE INDEX IF NOT EXISTS idx_captain_documents_created_id
  ON captain_documents(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_point_purchases_created_id
  ON point_purchases(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_point_purchases_status_created
  ON point_purchases(status, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_coupons_created_id
  ON coupons(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_fee_tiers_active_min
  ON fee_tiers(active, min_fare, id);
CREATE INDEX IF NOT EXISTS idx_fraud_flags_created_id
  ON fraud_flags(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_fraud_flags_status_created
  ON fraud_flags(status, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_trust_incidents_priority_page
  ON trust_incidents((CASE WHEN status IN ('reported','under_review') THEN 0 ELSE 1 END),
    created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_safety_violations_created_id
  ON safety_violations(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_provider_events_received_id
  ON provider_events(received_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_phone_challenges_created_id
  ON phone_verification_challenges(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_notification_deliveries_created_id
  ON notification_deliveries(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_audit_created_id
  ON audit_log(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_ledger_created_id
  ON ledger(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_ledger_type_amount
  ON ledger(type, amount);
  `);
  // Correctness index, isolated so legacy duplicate pending offers cannot
  // stop startup: readiness reports schema=missing until data is reconciled.
  try {
    db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_offers_one_pending ON offers(order_id, captain_id) WHERE status='pending'");
  } catch { /* readiness surfaces the missing index */ }
  try {
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_complaints_one_open_dispute
      ON complaints(order_id) WHERE category='dispute' AND status IN ('open','reviewing')`);
  } catch { /* legacy duplicate open disputes: readiness surfaces it */ }
  const tierCount = db.prepare('SELECT COUNT(*) AS c FROM fee_tiers').get().c;
  if (!tierCount) {
    const insert = db.prepare('INSERT INTO fee_tiers(id,min_fare,max_fare,fee,active,created_by,created_at) VALUES(?,?,?,?,1,?,?)');
    for (const tier of domain.DEFAULT_FEE_TIERS) insert.run(id('tier'), tier.minFare, tier.maxFare, tier.fee, 'system', nowIso());
  }

  const adminExists = db.prepare("SELECT id FROM users WHERE role='admin' LIMIT 1").get();
  if (!adminExists) {
    const email = String(options.adminEmail || process.env.ADMIN_EMAIL || 'admin@ingobia.local').trim().toLowerCase();
    const configuredPassword = options.adminPassword || process.env.ADMIN_PASSWORD || '';
    const allowDevBootstrap = options.allowDevAdminBootstrap === true
      || process.env.INGOBIA_ALLOW_DEV_ADMIN === '1';
    const password = configuredPassword || (allowDevBootstrap && process.env.NODE_ENV !== 'production'
      ? 'ChangeMe123!' : '');
    if (password && password.length < 12) {
      console.warn('[انجوبيا] لم يتم إنشاء حساب إدارة: كلمة مرور الإدارة يجب أن تكون 12 حرفًا على الأقل.');
    } else if (password && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      console.warn('[انجوبيا] لم يتم إنشاء حساب إدارة: ADMIN_EMAIL غير صحيح.');
    } else if (password) {
      const existing = db.prepare('SELECT id, role FROM users WHERE email=? OR phone=?').get(email, `admin:${email}`);
      if (existing) {
        console.warn('[انجوبيا] لم يتم إنشاء حساب إدارة: البريد مستخدم لحساب قائم؛ رقِّ الحساب يدويًا بعد التحقق.');
      } else {
        const adminId = id('usr');
        db.prepare(`INSERT INTO users(id,role,name,phone,email,password_hash,status,verification_status,referral_code,created_at)
          VALUES(?,?,?,?,?,?,?,?,?,?)`).run(adminId, 'admin', 'إدارة انجوبيا', `admin:${email}`, email,
          hashPassword(password), 'active', 'verified',
          uniqueReferralCode((code) => db.prepare('SELECT id FROM users WHERE referral_code=?').get(code)), nowIso());
        db.prepare('INSERT INTO audit_log VALUES(?,?,?,?,?,?,?)').run(
          id('aud'), adminId, 'user', adminId, 'admin_bootstrapped',
          JSON.stringify(domain.sanitizeMetadata({ method: configuredPassword ? 'configured_secret' : 'explicit_dev_bootstrap' })), nowIso());
      }
    } else {
      console.warn('[انجوبيا] لم يتم إنشاء حساب إدارة: عيّن ADMIN_PASSWORD قوية (12 حرفًا على الأقل) في بيئة التشغيل.');
    }
  }
  return db;
}

function createApp(options = {}) {
  const env = { ...process.env, ...(options.env || {}) };
  const providerAdapters = providers.createProviderAdapters(env, options.providerAdapters || {});
  const dbPath = options.dbPath || process.env.DATABASE_PATH || path.join(ROOT, 'data', 'ingobia.sqlite');
  const db = initDb(dbPath === ':memory:' ? ':memory:' : path.resolve(ROOT, dbPath), options);
  let readinessCache = null;
  // C-11: rankings are public and identical for everyone; serve a 60s
  // in-process cache so repeated hits never re-run the aggregation.
  const rankingsCache = { captains: null, customers: null };

  const one = (sql, ...params) => db.prepare(sql).get(...params);
  const all = (sql, ...params) => db.prepare(sql).all(...params);
  // Per-database short cache for global admin summary counts only. Lists
  // and role-redacted payloads are never cached; callers get a clone.
  const adminStatsCache = { home: null, overview: null };
  const run = (sql, ...params) => db.prepare(sql).run(...params);
  // Re-entrant immediate transaction: nested calls (e.g. referral granting
  // inside order completion) run under a savepoint, so the inner unit can
  // roll back alone while the outer transaction still decides the whole.
  let txDepth = 0;
  const tx = (fn) => {
    const depth = txDepth;
    db.exec(depth === 0 ? 'BEGIN IMMEDIATE' : `SAVEPOINT ingobia_tx_${depth}`);
    txDepth = depth + 1;
    try {
      const result = fn();
      txDepth = depth;
      db.exec(depth === 0 ? 'COMMIT' : `RELEASE SAVEPOINT ingobia_tx_${depth}`);
      return result;
    } catch (error) {
      txDepth = depth;
      try {
        if (depth === 0) db.exec('ROLLBACK');
        else { db.exec(`ROLLBACK TO SAVEPOINT ingobia_tx_${depth}`); db.exec(`RELEASE SAVEPOINT ingobia_tx_${depth}`); }
      } catch { /* preserve the original error */ }
      throw error;
    }
  };
  const audit = (actorId, entity, entityId, action, metadata = {}) =>
    run('INSERT INTO audit_log VALUES(?,?,?,?,?,?,?)', id('aud'), actorId, entity, entityId, action, JSON.stringify(domain.sanitizeMetadata(metadata)), nowIso());
  // Incident kill switches: read fresh from system_settings on every
  // guarded write (no cache), so a developer pause takes effect on the
  // next request without a deploy or restart.
  const incidentSwitch = (name) => domain.incidentSwitchState(name,
    one('SELECT value,updated_by,updated_at FROM system_settings WHERE key=?', domain.INCIDENT_SWITCHES[name].key));
  const incidentSwitches = () => Object.keys(domain.INCIDENT_SWITCHES).map((name) => incidentSwitch(name));
  const assertIncidentOpen = (name) => {
    const state = incidentSwitch(name);
    if (state.paused) {
      const error = httpError(503, domain.INCIDENT_SWITCHES[name].message, `incident_${name}_paused`);
      error.incidentSwitch = name; throw error;
    }
    return state;
  };
  // Unregister/logout/cap-prune/provider-invalid deletes the push token
  // row itself (token + hash), not merely status='disabled'. Queued
  // deliveries are cancelled and historical deliveries are detached
  // (device_id/provider_message_id nulled) so the FK never blocks it.
  const deletePushDevice = (deviceId, userId, lastError = 'device_unregistered') => {
    if (!one('SELECT id FROM push_devices WHERE id=? AND user_id=?', deviceId, userId)) {
      return { changes: 0 };
    }
    // A rebound token can still be referenced by the prior owner's queued
    // deliveries; deleting the token row must cancel/detach every row
    // pointing at it, after the ownership check above.
    run(`UPDATE notification_deliveries SET status='cancelled', next_attempt_at=NULL,
      last_error=?, updated_at=? WHERE device_id=?
      AND status IN ('pending','pending_provider')`, lastError, nowIso(), deviceId);
    run('UPDATE notification_deliveries SET device_id=NULL, provider_message_id=NULL WHERE device_id=?', deviceId);
    return run('DELETE FROM push_devices WHERE id=? AND user_id=?', deviceId, userId);
  };
  const ledgerMetadata = (metadata = {}) => {
    const { idempotencyKey, ...rest } = metadata || {};
    return JSON.stringify(domain.sanitizeMetadata({
      ...rest,
      ...(idempotencyKey ? { idempotencyKeyHash: sha256(idempotencyKey) } : {}),
    }));
  };
  const ledgerIdempotencyReference = (prefix, key) => `${prefix}:${sha256(key)}`;
  const findLedgerByIdempotencyKey = (prefix, key) =>
    one('SELECT * FROM ledger WHERE reference IN (?,?)',
      ledgerIdempotencyReference(prefix, key), `${prefix}:${key}`);
  // A temporary ban must actually end (P0 A3, Worker parity): banning
  // deletes every session, so reactivation cannot live only in
  // authenticate/refresh — those need a live session that no longer exists,
  // and the ban became a permanent lockout until an admin intervened.
  // Every entry path (login, Google, authenticate, refresh) calls this
  // before its status check. Closed/deleted accounts are never
  // resurrected, and the guarded UPDATE loses safely to a concurrent
  // close/ban.
  const reactivateIfBanExpired = (account) => {
    if (!account || account.status !== 'suspended' || !account.ban_until
      || account.closed_at || account.deleted_at) return account;
    const banUntilMs = Date.parse(account.ban_until);
    if (!Number.isFinite(banUntilMs)) {
      // A corrupt ban_until proves nothing about expiry: never reactivate
      // on NaN (NaN > now is false, which used to lift the ban). Keep the
      // account suspended and audit once for an admin to repair.
      if (!one("SELECT 1 x FROM audit_log WHERE entity='user' AND entity_id=? AND action='ban_until_corrupt' LIMIT 1", account.id)) {
        audit(account.id, 'user', account.id, 'ban_until_corrupt', {});
      }
      return account;
    }
    if (banUntilMs > Date.now()) return account;
    const changed = run(
      "UPDATE users SET status='active', ban_until=NULL, ban_reason=NULL WHERE id=? AND status='suspended' AND ban_until=? AND closed_at IS NULL AND deleted_at IS NULL",
      account.id, account.ban_until,
    );
    if (Number(changed?.changes || 0)) {
      account.status = 'active'; account.ban_until = null; account.ban_reason = null;
      audit(account.id, 'user', account.id, 'ban_expired_reactivated', {});
    }
    return account;
  };
  const notify = (userId, title, body, orderId = null) => {
    if (!userId) return null;
    const notificationId = id('ntf');
    const createdAt = nowIso();
    const category = domain.notificationCategory(title, orderId);
    // In-app notification is always kept. Only the device push is governed:
    // critical order/account push always sends; routine same-order and
    // support updates coalesce for one minute and routine order push is
    // capped per recipient/order; rewards and marketing (opt-in) respect
    // quiet hours, batching and the daily cap. Counts are distinct
    // notifications, never delivery rows, so five devices cannot burn a
    // one-notification allowance five times. No nearby-order push exists.
    const recipient = one('SELECT notification_preferences FROM users WHERE id=?', userId);
    const now = new Date(createdAt);
    const pushStats = (condition, ...params) => one(`SELECT MAX(d.created_at) recent_at,
        COUNT(DISTINCT d.notification_id) c
      FROM notification_deliveries d JOIN notifications n ON n.id=d.notification_id
      WHERE d.user_id=? AND d.status IN ('pending','pending_provider','sent','skipped_provider_not_configured')
        AND ${condition}`, userId, ...params) || {};
    const orderStats = category === 'orders' && orderId
      ? pushStats('n.order_id=?', orderId) : {};
    const supportStats = category === 'support'
      ? pushStats("n.category='support'") : {};
    const nonEssentialStats = ['rewards', 'marketing'].includes(category)
      ? pushStats("n.category IN ('rewards','marketing') AND d.created_at>=?",
        domain.cairoDayStartUtc(now)) : {};
    const nonEssentialRecent = ['rewards', 'marketing'].includes(category)
      ? pushStats("n.category IN ('rewards','marketing')") : {};
    const decision = domain.notificationPushDecision({
      category, title, preferences: recipient?.notification_preferences, now,
      recentOrderPushAt: orderStats.recent_at || null,
      orderPushCount: orderStats.c || 0,
      recentSupportPushAt: supportStats.recent_at || null,
      recentNonEssentialAt: nonEssentialRecent.recent_at || null,
      todayNonEssentialCount: nonEssentialStats.c || 0,
    });
    run('INSERT INTO notifications(id,user_id,title,body,order_id,category,is_read,created_at) VALUES(?,?,?,?,?,?,0,?)',
      notificationId, userId, title, body, orderId, category, createdAt);
    // FCM outbox: queue first; only the sender marks a row sent after FCM
    // replies. Deferred quiet-hours rows stay pending_provider with a
    // future next_attempt_at; batched/suppressed rows stay in-app only.
    let deliveryStatus; let nextAttemptAt = null; let lastError = null;
    if (decision.action === 'batch') { deliveryStatus = 'batched'; lastError = decision.reason; }
    else if (decision.action === 'suppress') { deliveryStatus = 'suppressed'; lastError = decision.reason; }
    else if (!providerAdapters.status.push.configured) deliveryStatus = 'skipped_provider_not_configured';
    else {
      deliveryStatus = 'pending_provider';
      if (decision.action === 'defer') { nextAttemptAt = decision.deferUntil; lastError = 'quiet_hours'; }
    }
    for (const device of all("SELECT id FROM push_devices WHERE user_id=? AND status='active'", userId)) {
      run(`INSERT OR IGNORE INTO notification_deliveries
        (id,notification_id,user_id,device_id,channel,status,attempts,next_attempt_at,last_error,created_at,updated_at)
        VALUES(?,?,?,?, 'fcm', ?,0,?,?,?,?)`, id('dlv'), notificationId, userId, device.id,
        deliveryStatus, nextAttemptAt, lastError, createdAt, createdAt);
    }
    return notificationId;
  };
  // Internal operational alert: in-app notification to active
  // admin/developer accounts only (base or unexpired granted role), with a
  // generic body — no error text, ids, or user data. Deduped through the
  // audit log so a failing minute-cron cannot spam the inbox; there is no
  // external webhook (that would need a secret this code does not hold).
  const operationalAlertRecipients = () => all(`SELECT id FROM users
    WHERE status='active' AND deleted_at IS NULL AND (role IN ('admin','developer')
      OR (multi_role_enabled=1 AND (
        (granted_roles LIKE '%"admin"%' AND (CASE WHEN granted_role_expiries IS NULL THEN 1
          WHEN NOT json_valid(granted_role_expiries) OR json_type(granted_role_expiries)<>'object' THEN 0
          WHEN json_type(granted_role_expiries,'$.admin') IS NULL THEN 1
          WHEN json_type(granted_role_expiries,'$.admin')<>'text' THEN 0
          WHEN strftime('%Y-%m-%dT%H:%M:%fZ',json_extract(granted_role_expiries,'$.admin')) > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1)
        OR (granted_roles LIKE '%"developer"%' AND (CASE WHEN granted_role_expiries IS NULL THEN 1
          WHEN NOT json_valid(granted_role_expiries) OR json_type(granted_role_expiries)<>'object' THEN 0
          WHEN json_type(granted_role_expiries,'$.developer') IS NULL THEN 1
          WHEN json_type(granted_role_expiries,'$.developer')<>'text' THEN 0
          WHEN strftime('%Y-%m-%dT%H:%M:%fZ',json_extract(granted_role_expiries,'$.developer')) > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1)
      ))) LIMIT 50`);
  function alertOperationalFailure({ entity, entityId, action, code, dedupeMs = 60 * 60 * 1000, body }) {
    try {
      const since = new Date(Date.now() - dedupeMs).toISOString();
      const recent = one(`SELECT id FROM audit_log WHERE entity=? AND entity_id=? AND action=?
        AND created_at>? ORDER BY created_at DESC LIMIT 1`, entity, entityId, action, since);
      if (recent) return { alerted: false, deduped: true };
      audit(null, entity, entityId, action, { code: sanitizeOperationalCode(code) });
      let alerted = 0;
      for (const recipient of operationalAlertRecipients()) {
        notify(recipient.id, OPERATIONAL_ALERT_TITLE,
          body || 'في مهمة تشغيل فشلت واتسجلت للمراجعة. افتح لوحة الإدارة وحالة الخدمات.');
        alerted += 1;
      }
      return { alerted: alerted > 0, recipients: alerted };
    } catch (alertError) {
      operationalLog('error', 'operational_alert_failed', { code: alertError?.code || 'operational_alert_failed' });
      return { alerted: false, deduped: false };
    }
  }
  // Scheduled work logs start outcome + duration + whitelisted counts,
  // alerts internally on failure, and rethrows — callers (timers) decide
  // whether the process survives, the failure is never silently swallowed.
  async function runOperationalTask(task, fn) {
    const startedAt = Date.now();
    try {
      const result = await fn();
      const counts = typeof result === 'number' ? { count: result }
        : result && typeof result === 'object'
          ? { claimed: result.claimed, sent: result.sent, failed: result.failed, invalidToken: result.invalidToken }
          : {};
      operationalLog('info', 'scheduled_task_completed', { task, durationMs: Date.now() - startedAt, ...counts });
      return result;
    } catch (error) {
      const code = sanitizeOperationalCode(error?.code, `${sanitizeOperationalCode(task, 'scheduled_task')}_failed`);
      operationalLog('error', 'scheduled_task_failed', { task, durationMs: Date.now() - startedAt, code });
      alertOperationalFailure({ entity: 'operational_task', entityId: sanitizeOperationalCode(task, 'scheduled_task'),
        action: 'operational_alert', code });
      throw error;
    }
  }

  // Local fault-injection seam + scheduled invariant sweep. A D1/SQLite
  // failure here throws into runOperationalTask, which logs sanitized and
  // alerts admins: a broken invariant query is itself an alert, never a
  // silent "all zero".
  function checkObservabilityInvariants(nowMs = Date.now()) {
    const metrics = observabilityMetrics(one(OBSERVABILITY_INVARIANT_SQL, ...observabilityParams(nowMs)));
    const violations = observabilityViolations(metrics);
    operationalLog(violations.length ? 'error' : 'info', 'observability_invariants',
      { ...metrics, violations: violations.length,
        code: violations[0] || 'invariants_ok' });
    for (const code of violations) {
      alertOperationalFailure({ entity: 'observability_invariant', entityId: code,
        action: 'observability_alert', code,
        body: `ثابت مراقبة اتكسر: ${code}. افتح لوحة الإدارة وحالة الخدمات وراجع آخر قياس. مفيش بيانات مستخدم في التنبيه.` });
    }
    return { metrics, violations };
  }

  let pushWorkerRunning = false;
  const processNotificationDeliveries = async ({ limit = 50 } = {}) => {
    if (incidentSwitch('notifications').paused) {
      return { configured: providerAdapters.status.push.configured, paused: true, claimed: 0, sent: 0, failed: 0, invalidToken: 0 };
    }
    if (!providerAdapters.status.push.configured || pushWorkerRunning) {
      return { configured: providerAdapters.status.push.configured, claimed: 0, sent: 0, failed: 0, invalidToken: 0 };
    }
    pushWorkerRunning = true;
    const result = { configured: true, claimed: 0, sent: 0, failed: 0, invalidToken: 0 };
    try {
      const maxAttempts = Math.min(10, Math.max(1, Number(env.FCM_MAX_ATTEMPTS || 5) || 5));
      const rows = all(`SELECT d.*, p.token, p.platform, n.title AS notification_title,
          n.category AS notification_category, u.notification_preferences
        FROM notification_deliveries d
        JOIN notifications n ON n.id=d.notification_id AND n.user_id=d.user_id
        JOIN push_devices p ON p.id=d.device_id AND p.status='active' AND d.user_id=p.user_id
        LEFT JOIN users u ON u.id=d.user_id
        WHERE d.channel='fcm' AND d.status IN ('pending','pending_provider')
          AND (d.next_attempt_at IS NULL OR d.next_attempt_at<=?)
        ORDER BY d.created_at ASC LIMIT ?`, nowIso(), Math.min(200, Math.max(1, Number(limit) || 50)));
      for (const row of rows) {
        // Preferences are re-checked at send time, not only at queue time:
        // opting out (or entering quiet hours) after a row was queued or
        // manually re-queued must still stop/defer the device push. The
        // in-app notification always remains. A burst of deferred
        // non-essential rows becoming due together is batched per device
        // after the first send inside the batch window.
        const category = row.notification_category || 'account';
        const preferences = domain.normalizeNotificationPreferences(row.notification_preferences);
        let hold = null;
        if (['support', 'rewards', 'marketing'].includes(category) && !preferences[category]) {
          hold = { status: 'suppressed', nextAttemptAt: null, lastError: 'opt_out' };
        } else if (['rewards', 'marketing'].includes(category) && preferences.quietHours) {
          const quietEndsAt = domain.notificationQuietEndsAt(new Date());
          if (quietEndsAt) {
            hold = { status: 'pending_provider', nextAttemptAt: quietEndsAt, lastError: 'quiet_hours' };
          }
        }
        if (!hold && ['rewards', 'marketing'].includes(category)) {
          const threshold = new Date(Date.now()
            - domain.NOTIFICATION_BATCH_MINUTES * 60000).toISOString();
          const recentSent = one(`SELECT d.id FROM notification_deliveries d
            JOIN notifications n ON n.id=d.notification_id
            WHERE d.device_id=? AND d.notification_id<>? AND d.status='sent'
              AND n.category IN ('rewards','marketing') AND d.updated_at>?
            LIMIT 1`, row.device_id, row.notification_id, threshold);
          if (recentSent) hold = { status: 'batched', nextAttemptAt: null, lastError: 'batch_window' };
        }
        if (!hold && Number(row.attempts || 0) >= maxAttempts) {
          // A crash after claiming the final attempt must not become a
          // sixth send when the lease expires.
          hold = { status: 'failed', nextAttemptAt: null, lastError: 'attempts_exhausted' };
        }
        if (hold) {
          const held = run(`UPDATE notification_deliveries
            SET status=?, next_attempt_at=?, last_error=?, updated_at=?
            WHERE id=? AND status IN ('pending','pending_provider')
              AND (next_attempt_at IS NULL OR next_attempt_at<=?)`,
            hold.status, hold.nextAttemptAt, hold.lastError, nowIso(), row.id, nowIso());
          if (held.changes && hold.status === 'failed') {
            result.failed += 1;
            if (row.notification_title !== OPERATIONAL_ALERT_TITLE) {
              alertOperationalFailure({ entity: 'notification_delivery', entityId: row.id,
                action: 'fcm_failed_alert', code: hold.lastError, dedupeMs: 0,
                body: 'في إشعار فشل إرساله بعد كل المحاولات. افتح حالة الخدمات في الإدارة لإعادة إرساله بصلاحية إدارة الإشعارات.' });
            }
          }
          continue;
        }
        const leaseUntil = new Date(Date.now() + 5 * 60 * 1000).toISOString();
        const claimed = run(`UPDATE notification_deliveries
          SET attempts=attempts+1, next_attempt_at=?, updated_at=?
          WHERE id=? AND status IN ('pending','pending_provider')
            AND (next_attempt_at IS NULL OR next_attempt_at<=?)
            AND EXISTS (SELECT 1 FROM push_devices p WHERE p.id=notification_deliveries.device_id AND p.status='active' AND notification_deliveries.user_id=p.user_id)
            AND EXISTS (SELECT 1 FROM notifications n WHERE n.id=notification_deliveries.notification_id AND n.user_id=notification_deliveries.user_id)`,
          leaseUntil, nowIso(), row.id, nowIso());
        if (!claimed.changes) continue;
        result.claimed += 1;
        const attempt = Number(row.attempts || 0) + 1;
        try {
          const sent = await providerAdapters.push.send({
            token: row.token, platform: row.platform, category, data: { type: 'update', category },
            idempotencyKey: row.id,
          });
          run(`UPDATE notification_deliveries SET status='sent', provider_message_id=?,
            next_attempt_at=NULL, last_error=NULL, updated_at=? WHERE id=? AND status IN ('pending','pending_provider') AND user_id=?`,
            sent.providerMessageId || null, nowIso(), row.id, row.user_id);
          run("UPDATE push_devices SET last_seen_at=?, updated_at=? WHERE id=? AND user_id=?", nowIso(), nowIso(), row.device_id, row.user_id);
          result.sent += 1;
        } catch (error) {
          const code = String(error?.code || 'fcm_send_failed').slice(0, 120);
          if (error?.invalidToken || code === 'UNREGISTERED') {
            run(`UPDATE notification_deliveries SET status='invalid_token', next_attempt_at=NULL,
              last_error=?, updated_at=? WHERE id=? AND status IN ('pending','pending_provider') AND user_id=?`, code, nowIso(), row.id, row.user_id);
            deletePushDevice(row.device_id, row.user_id, 'invalid_token');
            result.invalidToken += 1;
          } else if (error?.retryable && attempt < maxAttempts) {
            const backoffSeconds = Math.min(3600, Math.max(Number(error.retryAfterSeconds || 0), 30 * (2 ** (attempt - 1))));
            run(`UPDATE notification_deliveries SET status='pending_provider', next_attempt_at=?,
              last_error=?, updated_at=? WHERE id=? AND status IN ('pending','pending_provider') AND user_id=?`,
              new Date(Date.now() + backoffSeconds * 1000).toISOString(), code, nowIso(), row.id, row.user_id);
          } else {
            const failed = run(`UPDATE notification_deliveries SET status='failed', next_attempt_at=NULL,
              last_error=?, updated_at=? WHERE id=? AND status IN ('pending','pending_provider') AND user_id=?`, code, nowIso(), row.id, row.user_id);
            if (failed.changes) {
              result.failed += 1;
              operationalLog('warn', 'fcm_delivery_failed', { code, count: attempt });
              // Alert once per failed transition; an operational alert's own
              // delivery failing must not alert about itself in a loop.
              if (row.notification_title !== OPERATIONAL_ALERT_TITLE) {
                alertOperationalFailure({ entity: 'notification_delivery', entityId: row.id,
                  action: 'fcm_failed_alert', code, dedupeMs: 0,
                  body: 'في إشعار فشل إرساله بعد كل المحاولات. افتح حالة الخدمات في الإدارة لإعادة إرساله بصلاحية إدارة الإشعارات.' });
              }
            }
          }
        }
      }
      return result;
    } finally {
      pushWorkerRunning = false;
    }
  };
  const purchaseView = (purchase) => {
    if (!purchase) return null;
    // fulfillment_token is an internal claim guard, never client data.
    const { fulfillment_token: _fulfillmentToken, ...safePurchase } = purchase;
    return {
    ...safePurchase,
    checkout: {
      // pending_provider is only honest when a real provider checkout
      // exists; legacy rows created from credentials alone (no checkout
      // id/url) read as manual review, never as awaiting a gateway.
      status: purchase.status === 'pending'
        ? ((purchase.provider_status === 'pending_provider'
            && !purchase.provider_checkout_id && !purchase.checkout_url)
          ? 'pending_manual_review'
          : (purchase.provider_status
            || ((purchase.provider_checkout_id || purchase.checkout_url)
              ? 'pending_provider' : 'pending_manual_review')))
        : purchase.status,
      provider: purchase.provider || null,
      providerCheckoutId: purchase.provider_checkout_id || null,
      checkoutUrl: purchase.checkout_url || null,
      currency: purchase.currency || 'EGP',
      expiresAt: purchase.expires_at || null,
      nextAction: purchase.status !== 'pending' ? 'none'
        : purchase.checkout_url ? 'redirect_to_provider' : 'awaiting_confirmation',
    },
    };
  };
  const cleanPurchaseReference = (value) => String(value || '').trim().replace(/\s+/g, ' ').slice(0, 120);
  // Card privacy: a transfer reference must never carry a full card
  // number (13-19 digits passing Luhn) or a CVV/CVC label, for any role.
  const looksLikeCardSecret = (value) => {
    const text = String(value || '');
    if (/\b(cvv|cvc)\b/i.test(text)) return true;
    const digits = text.replace(/[\s-]/g, '');
    if (!/^\d{13,19}$/.test(digits)) return false;
    let sum = 0;
    for (let i = 0; i < digits.length; i += 1) {
      let d = Number(digits[digits.length - 1 - i]);
      if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
      sum += d;
    }
    return sum % 10 === 0;
  };
  const validPurchaseReference = (value) => value.length >= 4 && value.length <= 120
    && !/[\u0000-\u001f\u007f]/.test(value) && !looksLikeCardSecret(value);
  const expirePointPurchases = (purchaseId = null) => {
    const stamp = nowIso();
    const rows = purchaseId
      ? all("SELECT id,captain_id FROM point_purchases WHERE id=? AND status='pending' AND expires_at IS NOT NULL AND expires_at<=?", purchaseId, stamp)
      : all("SELECT id,captain_id FROM point_purchases WHERE status='pending' AND expires_at IS NOT NULL AND expires_at<=? LIMIT 200", stamp);
    for (const row of rows) {
      const changed = run(`UPDATE point_purchases SET status='expired', provider_status='expired',
        status_reason='purchase_expired', updated_at=? WHERE id=? AND status='pending' AND expires_at<=?`, stamp, row.id, stamp);
      if (changed.changes) {
        audit(null, 'point_purchase', row.id, 'expired', { reason: 'purchase_expired' });
        notify(row.captain_id, 'انتهى طلب شراء النقاط', 'انتهت مهلة طلب شراء النقاط دون تأكيد دفع، ولم تُضف نقاط.');
      }
    }
    return rows.length;
  };
  // Disputed/refunded point purchases: unused points are clawed back at
  // once; points already spent become an explicit held amount on the
  // purchase (never a silent negative wallet) and are settled from the
  // next point credit (purchase confirmation or coupon points) before
  // that credit becomes spendable. Resolving a dispute back to confirmed
  // re-credits everything clawed and clears the hold.
  const offsetHeldPoints = (captainId, creditPoints, actorId, sourceReference) => {
    let remaining = Math.max(0, Math.floor(Number(creditPoints) || 0));
    if (!remaining) return 0;
    const held = all(`SELECT id, held_points FROM point_purchases
      WHERE captain_id=? AND held_points>0 ORDER BY created_at ASC, id ASC`, captainId);
    let settled = 0;
    for (const row of held) {
      if (!remaining) break;
      const take = Math.min(remaining, Number(row.held_points) || 0);
      if (!take) continue;
      const changed = run(`UPDATE point_purchases
        SET held_points=held_points-?, clawed_points=clawed_points+?, updated_at=?
        WHERE id=? AND held_points>=?`, take, take, nowIso(), row.id, take);
      if (!changed.changes) continue;
      const walletChanged = run('UPDATE point_wallets SET balance=balance-? WHERE captain_id=? AND balance>=?',
        take, captainId, take);
      if (!walletChanged.changes) throw httpError(409, 'تعذر تسوية النقاط المعلقة', 'held_points_offset_failed');
      run('INSERT INTO ledger VALUES(?,?,?,?,?,?,?,?)', id('led'), captainId, null,
        'negotiation_points_held_offset', 0, `point_purchase_held_offset:${row.id}:${id('off')}`,
        ledgerMetadata({ points: take, sourceReference, unit: 'EGP', pointsUnit: 'negotiation_points' }), nowIso());
      audit(actorId, 'point_purchase', row.id, 'held_points_settled',
        { captainId, settledPoints: take, sourceReference });
      remaining -= take; settled += take;
    }
    if (settled) notify(captainId, 'تسوية نقاط معلقة',
      `اتسوّت ${settled} نقطة كانت معلقة من شراء متنازع عليه أو مسترد من نقاطك الجديدة.`);
    return settled;
  };
  // Callers wrap fulfillment/transitions in tx(); the conditional claim plus
  // active-account and unique-reference guards make retries credit once only.
  const confirmPointPurchase = (purchase, actorId, method, reference = null) => {
    expirePointPurchases(purchase.id);
    const current = one('SELECT * FROM point_purchases WHERE id=?', purchase.id);
    if (!current || !['pending', 'disputed'].includes(current.status) || current.confirmed_at) return false;
    const transferReference = method === 'manual_admin_fallback' ? cleanPurchaseReference(reference) : null;
    if (method === 'manual_admin_fallback' && !validPurchaseReference(transferReference)) {
      throw httpError(422, 'مرجع التحويل مطلوب لتأكيد الشراء يدويًا', 'transfer_reference_required');
    }
    if (transferReference && current.payment_reference && cleanPurchaseReference(current.payment_reference) !== transferReference) {
      throw httpError(409, 'مرجع التحويل لا يطابق مرجع طلب الشراء', 'transfer_reference_mismatch');
    }
    const stamp = nowIso();
    const changed = run(`UPDATE point_purchases
      SET status='confirmed', confirmed_by=?, payment_reference=COALESCE(payment_reference,?),
          transfer_reference=COALESCE(?,transfer_reference), provider_status=?, confirmed_at=?, updated_at=?,
          status_reason=NULL, disputed_at=NULL, fulfillment_token=?
      WHERE id=? AND status IN ('pending','disputed') AND confirmed_at IS NULL
        AND (expires_at IS NULL OR expires_at>?)
        AND EXISTS (SELECT 1 FROM users WHERE id=point_purchases.captain_id AND status='active' AND deleted_at IS NULL)
        AND (? IS NULL OR NOT EXISTS (SELECT 1 FROM point_purchases other WHERE other.transfer_reference=? AND other.id<>point_purchases.id))`,
      actorId, transferReference || reference, transferReference, method, stamp, stamp, id('ful'),
      purchase.id, stamp, transferReference, transferReference);
    if (!changed.changes) {
      const captain = one('SELECT status,deleted_at FROM users WHERE id=?', current.captain_id);
      if (!captain || captain.status !== 'active' || captain.deleted_at) {
        throw httpError(403, 'لا يمكن إضافة نقاط لحساب غير نشط', 'account_not_active');
      }
      if (transferReference && one('SELECT id FROM point_purchases WHERE transfer_reference=? AND id<>?', transferReference, purchase.id)) {
        throw httpError(409, 'مرجع التحويل مستخدم في طلب شراء آخر', 'transfer_reference_reused');
      }
      return false;
    }
    run('INSERT INTO point_wallets VALUES(?,?) ON CONFLICT(captain_id) DO UPDATE SET balance=balance+excluded.balance', current.captain_id, current.points);
    run('INSERT INTO ledger VALUES(?,?,?,?,?,?,?,?)', id('led'), current.captain_id, null,
      'negotiation_points_purchase', -current.amount, `point_purchase:${current.id}`,
      ledgerMetadata({ points: current.points, method, unit: 'EGP', pointsUnit: 'negotiation_points' }), stamp);
    const settledHeld = offsetHeldPoints(current.captain_id, current.points, actorId, `point_purchase:${current.id}`);
    notify(current.captain_id, 'تمت إضافة نقاط التفاوض', settledHeld
      ? `أُضيفت ${current.points} نقطة، واتسوّت منها ${settledHeld} نقطة معلقة.`
      : `أُضيفت ${current.points} نقطة إلى رصيدك.`);
    return true;
  };
  const transitionPointPurchase = (purchase, actorId, action, { reason = null, reference = null, method = 'manual_admin_fallback' } = {}) => {
    expirePointPurchases(purchase.id);
    const current = one('SELECT * FROM point_purchases WHERE id=?', purchase.id);
    if (!current) return { changed: false, purchase: null };
    const stamp = nowIso();
    const cleanReason = String(reason || '').trim().slice(0, 500) || null;
    const clawedBefore = Number(current.clawed_points) || 0;
    // Claw back whatever of this purchase is still unused in the wallet;
    // the spent remainder stays explicitly held on the purchase.
    const clawUnused = () => {
      const wallet = one('SELECT balance FROM point_wallets WHERE captain_id=?', current.captain_id) || { balance: 0 };
      const remaining = Math.max(0, current.points - clawedBefore);
      const claw = Math.min(Math.max(0, Number(wallet.balance) || 0), remaining);
      return { claw, held: remaining - claw };
    };
    if (action === 'refund') {
      const transferReference = method === 'manual_admin_fallback' ? cleanPurchaseReference(reference) : null;
      if (method === 'manual_admin_fallback' && !validPurchaseReference(transferReference)) {
        throw httpError(422, 'مرجع تحويل الاسترداد مطلوب', 'transfer_reference_required');
      }
      if (!['confirmed', 'disputed'].includes(current.status) || !current.confirmed_at) return { changed: false, purchase: current };
      const { claw, held } = clawUnused();
      const changed = run(`UPDATE point_purchases SET status='refunded', provider_status=?,
        status_reason=?, refunded_at=?, disputed_at=NULL, clawed_points=?, held_points=?,
        updated_at=?, fulfillment_token=?
        WHERE id=? AND status IN ('confirmed','disputed') AND confirmed_at IS NOT NULL
          AND clawed_points=?`,
        method === 'provider_webhook' ? 'provider_refunded' : 'manual_refunded', cleanReason, stamp,
        clawedBefore + claw, held, stamp, id('ful'), current.id, clawedBefore);
      if (!changed.changes) return { changed: false, purchase: one('SELECT * FROM point_purchases WHERE id=?', current.id) };
      if (claw) {
        const walletChanged = run('UPDATE point_wallets SET balance=balance-? WHERE captain_id=? AND balance>=?',
          claw, current.captain_id, claw);
        if (!walletChanged.changes) throw httpError(409, 'تعذر خصم النقاط المستردة', 'refund_clawback_failed');
      }
      run('INSERT INTO ledger VALUES(?,?,?,?,?,?,?,?)', id('led'), current.captain_id, null,
        'negotiation_points_refund', current.amount, `point_purchase_refund:${current.id}`,
        ledgerMetadata({ points: claw, totalPoints: current.points, heldPoints: held, method, transferReference, unit: 'EGP', pointsUnit: 'negotiation_points' }), stamp);
      audit(actorId, 'point_purchase', current.id, 'refunded',
        { captainId: current.captain_id, points: current.points, amount: current.amount,
          clawedPoints: clawedBefore + claw, heldPoints: held, method, reason: cleanReason });
      notify(current.captain_id, 'تم استرداد شراء النقاط', held
        ? `خُصمت ${claw} نقطة غير مستخدمة بعد استرداد مبلغ الشراء، و${held} نقطة مستخدمة معلقة هتتسوى من نقاطك الجاية.`
        : `خُصمت ${claw} نقطة بعد استرداد مبلغ الشراء.`);
      return { changed: true, purchase: one('SELECT * FROM point_purchases WHERE id=?', current.id), heldPoints: held };
    }
    if (action === 'dispute' && current.status === 'confirmed' && current.confirmed_at) {
      const { claw, held } = clawUnused();
      const changed = run(`UPDATE point_purchases SET status='disputed', provider_status=?,
        status_reason=?, disputed_at=COALESCE(disputed_at,?), clawed_points=?, held_points=?, updated_at=?
        WHERE id=? AND status='confirmed' AND confirmed_at IS NOT NULL AND clawed_points=?`,
        method === 'provider_webhook' ? 'provider_disputed' : 'manual_disputed', cleanReason, stamp,
        clawedBefore + claw, held, stamp, current.id, clawedBefore);
      if (!changed.changes) return { changed: false, purchase: one('SELECT * FROM point_purchases WHERE id=?', current.id) };
      if (claw) {
        const walletChanged = run('UPDATE point_wallets SET balance=balance-? WHERE captain_id=? AND balance>=?',
          claw, current.captain_id, claw);
        if (!walletChanged.changes) throw httpError(409, 'تعذر خصم النقاط المتنازع عليها', 'dispute_clawback_failed');
        run('INSERT INTO ledger VALUES(?,?,?,?,?,?,?,?)', id('led'), current.captain_id, null,
          'negotiation_points_clawback', 0, `point_purchase_clawback:${current.id}:${stamp}`,
          ledgerMetadata({ points: claw, totalPoints: current.points, heldPoints: held, method, unit: 'EGP', pointsUnit: 'negotiation_points' }), stamp);
      }
      audit(actorId, 'point_purchase', current.id, 'disputed',
        { captainId: current.captain_id, points: current.points, amount: current.amount,
          clawedPoints: clawedBefore + claw, heldPoints: held, method, reason: cleanReason });
      notify(current.captain_id, 'مراجعة شراء النقاط', held
        ? `شراء النقاط قيد المراجعة بسبب نزاع على الدفع. اتخصمت ${claw} نقطة غير مستخدمة، و${held} نقطة مستخدمة معلقة لحد قرار المراجعة.`
        : `شراء النقاط قيد المراجعة بسبب نزاع على الدفع، واتخصمت ${claw} نقطة غير مستخدمة لحد قرار المراجعة.`);
      return { changed: true, purchase: one('SELECT * FROM point_purchases WHERE id=?', current.id), heldPoints: held };
    }
    if (action === 'resolve') {
      // Return path from a credited dispute to confirmed: re-credit every
      // clawed point and clear the hold; no new money moves.
      if (current.status !== 'disputed' || !current.confirmed_at) return { changed: false, purchase: current };
      const heldBefore = Number(current.held_points) || 0;
      const changed = run(`UPDATE point_purchases SET status='confirmed', provider_status=?,
        status_reason=NULL, disputed_at=NULL, clawed_points=0, held_points=0, updated_at=?
        WHERE id=? AND status='disputed' AND confirmed_at IS NOT NULL AND clawed_points=? AND held_points=?`,
        method === 'provider_webhook' ? 'provider_confirmed' : 'manual_resolved', stamp,
        current.id, clawedBefore, heldBefore);
      if (!changed.changes) return { changed: false, purchase: one('SELECT * FROM point_purchases WHERE id=?', current.id) };
      if (clawedBefore) {
        run('INSERT INTO point_wallets VALUES(?,?) ON CONFLICT(captain_id) DO UPDATE SET balance=balance+excluded.balance',
          current.captain_id, clawedBefore);
        run('INSERT INTO ledger VALUES(?,?,?,?,?,?,?,?)', id('led'), current.captain_id, null,
          'negotiation_points_release', 0, `point_purchase_release:${current.id}:${stamp}`,
          ledgerMetadata({ points: clawedBefore, heldPointsCleared: heldBefore, method, unit: 'EGP', pointsUnit: 'negotiation_points' }), stamp);
      }
      audit(actorId, 'point_purchase', current.id, 'dispute_resolved_confirmed',
        { captainId: current.captain_id, points: current.points, amount: current.amount,
          releasedPoints: clawedBefore, heldPointsCleared: heldBefore, method, reason: cleanReason });
      notify(current.captain_id, 'اتأكد شراء النقاط',
        `خلصت مراجعة نزاع شراء النقاط ورجع الشراء مؤكدًا${clawedBefore ? `، ورجعت ${clawedBefore} نقطة لرصيدك` : ''}.`);
      return { changed: true, purchase: one('SELECT * FROM point_purchases WHERE id=?', current.id) };
    }
    const rules = {
      reject: { from: ['pending', 'disputed'], credited: false, status: 'rejected', providerStatus: method === 'provider_webhook' ? 'provider_rejected' : 'admin_rejected' },
      fail: { from: ['pending', 'disputed'], credited: false, status: 'failed', providerStatus: method === 'provider_webhook' ? 'provider_failed' : 'admin_failed' },
      expire: { from: ['pending'], credited: false, status: 'expired', providerStatus: 'expired' },
      dispute: { from: ['pending'], credited: false, status: 'disputed', providerStatus: method === 'provider_webhook' ? 'provider_disputed' : 'manual_disputed' },
    };
    const rule = rules[action];
    if (!rule || !rule.from.includes(current.status)) return { changed: false, purchase: current };
    if (rule.credited === false && current.confirmed_at) return { changed: false, purchase: current };
    const changed = run(`UPDATE point_purchases SET status=?, provider_status=?, status_reason=?,
      disputed_at=CASE WHEN ?='disputed' THEN COALESCE(disputed_at,?) ELSE disputed_at END, updated_at=?
      WHERE id=? AND status IN (${rule.from.map(() => '?').join(',')})
        AND (? IS NULL OR (?=0 AND confirmed_at IS NULL))`,
      rule.status, rule.providerStatus, cleanReason, rule.status, stamp, stamp, current.id,
      ...rule.from, rule.credited, rule.credited);
    if (changed.changes) {
      const messages = {
        rejected: ['رُفض طلب شراء النقاط', 'لم تُضف نقاط لأن طلب الشراء رُفض بعد المراجعة.'],
        failed: ['فشل شراء النقاط', 'لم يكتمل دفع نقاط التفاوض ولم تُضف نقاط.'],
        expired: ['انتهى طلب شراء النقاط', 'انتهت مهلة طلب شراء النقاط دون تأكيد دفع.'],
        disputed: ['مراجعة شراء النقاط', 'طلب شراء النقاط قيد المراجعة بسبب نزاع على الدفع.'],
      }[rule.status];
      audit(actorId, 'point_purchase', current.id, rule.status,
        { captainId: current.captain_id, points: current.points, amount: current.amount, method, reason: cleanReason });
      notify(current.captain_id, messages[0], messages[1]);
    }
    return { changed: Boolean(changed.changes), purchase: one('SELECT * FROM point_purchases WHERE id=?', current.id) };
  };
  const flag = (userId, orderId, reason, severity = 'medium') =>
    run('INSERT INTO fraud_flags VALUES(?,?,?,?,?,?,?)', id('flg'), userId, orderId, reason, severity, 'open', nowIso());
  // Fraud review signals: strong-identity/pattern evidence for a human
  // decision, never an automatic ban/block and never based on a shared
  // device, network or IP (families share phones legitimately). Only a
  // SHA-256 of the shared value is stored; the flag is deduped per
  // user+reason per day so a burst cannot flood the review queue.
  function recordFraudSignal({ userId, relatedUserId = null, type, hashValue = null,
    severity = 'medium', details = {}, flagReason = null, orderId = null }) {
    if (relatedUserId && hashValue) {
      run(`INSERT OR IGNORE INTO account_risk_signals
        (id,user_id,related_user_id,signal_type,signal_hash,severity,status,details,created_at)
        VALUES(?,?,?,?,?,?,'open',?,?)`,
        id('risk'), userId, relatedUserId, type, sha256(`${type}:${hashValue}`),
        severity, JSON.stringify(details), nowIso());
    }
    if (flagReason) {
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const open = one(`SELECT id FROM fraud_flags WHERE user_id=? AND reason=?
        AND status='open' AND created_at>=? LIMIT 1`, userId, flagReason, since);
      if (!open) flag(userId, orderId, flagReason, severity);
    }
  }

  const csvCell = (value) => {
    let text = value === null || value === undefined ? '' : String(value);
    if (/^[\s\u0000-\u001f\u007f]*[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return `"${text.replaceAll('"', '""')}"`;
  };
  const toCsv = (rows, columns) => [columns.join(','), ...rows.map((row) => columns.map((c) => csvCell(row[c])).join(','))].join('\n');
  function feeTiers() {
    return all('SELECT * FROM fee_tiers WHERE active=1 ORDER BY min_fare').map((t) => ({
      id: t.id, minFare: t.min_fare, maxFare: t.max_fare, fee: t.fee, createdAt: t.created_at,
    }));
  }
  function userStats(userId, role = null) {
    const account = one('SELECT * FROM users WHERE id=?', userId) || {};
    const effectiveRole = role || account.role || 'customer';
    const completed = one("SELECT COUNT(*) c FROM orders WHERE captain_id=? AND status='completed'", userId).c;
    const customerCompleted = one("SELECT COUNT(*) c FROM orders WHERE customer_id=? AND status='completed'", userId).c;
    const roleCompletedOrders = effectiveRole === 'captain' ? completed : customerCompleted;
    const assigned = one('SELECT COUNT(*) c FROM orders WHERE captain_id=?', userId).c;
    const createdOrders = one('SELECT COUNT(*) c FROM orders WHERE customer_id=?', userId).c;
    const partyCol = effectiveRole === 'captain' ? 'captain_id' : 'customer_id';
    const selfCancellations = one(`SELECT COUNT(*) c FROM orders WHERE cancelled_by=? AND ${partyCol}=? AND status='cancelled'`, userId, userId).c;
    const lateCancellations = one(`SELECT COUNT(*) c FROM orders WHERE cancelled_by=? AND ${partyCol}=? AND status='cancelled' AND captain_id IS NOT NULL`, userId, userId).c;
    const cancelled = one("SELECT COUNT(*) c FROM orders WHERE captain_id=? AND status='cancelled'", userId).c;
    const counterpartyRows = effectiveRole === 'captain'
      ? all("SELECT customer_id counterparty, COUNT(*) c FROM orders WHERE captain_id=? AND status='completed' GROUP BY customer_id", userId)
      : all("SELECT captain_id counterparty, COUNT(*) c FROM orders WHERE customer_id=? AND status='completed' AND captain_id IS NOT NULL GROUP BY captain_id", userId);
    // Anti-gaming: repeated work with one counterparty helps, but with a cap.
    const effectiveCompletedOrders = counterpartyRows.reduce((sum, row) =>
      sum + Math.min(row.c, 3) + Math.max(0, row.c - 3) * 0.25, 0);
    const recentActivity = one(`SELECT COUNT(*) c, MAX(completed_at) last_completed_at FROM orders
      WHERE ${effectiveRole === 'captain' ? 'captain_id' : 'customer_id'}=? AND status='completed'
      AND completed_at IS NOT NULL AND completed_at>=?`, userId, new Date(Date.now() - 90 * 86400000).toISOString());
    // Ratings belong to the role played in that order: stars earned as a
    // customer never lift captain trust/ranking, and vice versa.
    const ratingRows = all(`SELECT r.rater_id, COUNT(*) c, SUM(r.stars) total
      FROM ratings r JOIN orders o ON o.id=r.order_id
      WHERE r.ratee_id=? AND o.status='completed'
        AND ${effectiveRole === 'captain' ? 'o.captain_id' : 'o.customer_id'}=r.ratee_id
        AND ((SELECT COUNT(*) FROM ratings pair WHERE pair.order_id=r.order_id) >= 2
          OR datetime(COALESCE(o.completed_at,o.updated_at,o.created_at), '+7 days') <= datetime(?))
      GROUP BY r.rater_id`, userId, nowIso());
    const ratingsCount = ratingRows.reduce((sum, row) => sum + row.c, 0);
    const rawRatingSum = ratingRows.reduce((sum, row) => sum + Number(row.total || 0), 0);
    const weightedRating = ratingRows.reduce((acc, row) => {
      const full = Math.min(row.c, 3); const extra = Math.max(0, row.c - 3);
      const average = row.c ? Number(row.total || 0) / row.c : 0;
      acc.sum += average * (full + extra * 0.25); acc.count += full + extra * 0.25; return acc;
    }, { sum: 0, count: 0 });
    const provenComplaints = one("SELECT COUNT(*) c FROM complaints WHERE against_id=? AND status='proven'", userId).c;
    const incidentRows = all("SELECT severity, COUNT(*) c FROM trust_incidents WHERE user_id=? AND status='proven' GROUP BY severity", userId);
    const provenIncidents = { minor: 0, medium: 0, serious: 0 };
    for (const row of incidentRows) if (Object.hasOwn(provenIncidents, row.severity)) provenIncidents[row.severity] = row.c;
    // Legacy proven complaints without an incident row still count, as medium.
    const incidentTotal = provenIncidents.minor + provenIncidents.medium + provenIncidents.serious;
    if (provenComplaints > incidentTotal) provenIncidents.medium += provenComplaints - incidentTotal;
    const pendingIncidents = one("SELECT COUNT(*) c FROM trust_incidents WHERE user_id=? AND status IN ('reported','under_review')", userId).c;
    // promised_minutes is the customer's wished-for time, not a captain
    // promise or ETA, so it never feeds trust punctuality.
    const timed = [];
    const onTimeOrders = timed.filter((o) => (new Date(o.completed_at) - new Date(o.created_at)) / 60000 <= o.promised_minutes).length;
    const stageTransitions = effectiveRole === 'captain'
      ? one("SELECT COUNT(*) c FROM audit_log WHERE actor_id=? AND entity='order' AND action LIKE 'status:%'", userId).c : 0;
    const denominator = roleCompletedOrders + selfCancellations;
    return {
      completedOrders: completed, customerCompletedOrders: customerCompleted, roleCompletedOrders,
      effectiveCompletedOrders: Math.round(effectiveCompletedOrders * 100) / 100,
      distinctCounterparties: counterpartyRows.length,
      recentCompletedOrders90d: recentActivity.c, lastCompletedAt: recentActivity.last_completed_at || null,
      assignedOrders: assigned, createdOrders,
      averageRating: ratingsCount ? Math.round((rawRatingSum / ratingsCount) * 100) / 100 : 0,
      ratingsCount, effectiveRatingsCount: Math.round(weightedRating.count * 100) / 100,
      ratingSum: Math.round(weightedRating.sum * 100) / 100, distinctRaters: ratingRows.length,
      selfCancellations, lateCancellations,
      cancellationRate: denominator ? selfCancellations / denominator : 0,
      timedOrders: timed.length, onTimeOrders, lateOrders: timed.length - onTimeOrders,
      onTimeRate: timed.length ? onTimeOrders / timed.length : null, stageTransitions,
      provenComplaints, provenIncidents, pendingIncidents,
      verifiedIdentity: account.verification_status === 'verified',
      phoneVerified: Boolean(account.phone_verified_at),
      accountAgeDays: account.created_at ? Math.max(0, Math.floor((Date.now() - new Date(account.created_at)) / 86400000)) : 0,
      probationUntil: account.trust_probation_until || null,
      trustRestriction: account.trust_restriction || 'none',
      trustRestrictionReason: account.trust_restriction_reason || null,
      purchasedPointsExcluded: true,
    };
  }
  // DB-11/DB-12: batch stats for many users in a constant number of queries
  // (json_each carries the id list in one bind, so D1's variable limit is
  // never approached). Same formulas as userStats; keyed `${id}|${role}`.
  function userStatsBatch(entries) {
    const wanted = new Map();
    for (const entry of entries || []) {
      if (!entry?.user?.id) continue;
      const role = entry.role === 'captain' ? 'captain' : 'customer';
      wanted.set(`${entry.user.id}|${role}`, { user: entry.user, role });
    }
    const result = new Map();
    if (!wanted.size) return result;
    const ids = [...new Set([...wanted.values()].map((e) => e.user.id))];
    const idsJson = JSON.stringify(ids);
    const inIds = 'IN (SELECT value FROM json_each(?))';
    const coreRows =
      all(`SELECT u.id uid,
        (SELECT COUNT(*) FROM orders WHERE captain_id=u.id AND status='completed') completed,
        (SELECT COUNT(*) FROM orders WHERE customer_id=u.id AND status='completed') customer_completed,
        (SELECT COUNT(*) FROM orders WHERE captain_id=u.id) assigned,
        (SELECT COUNT(*) FROM orders WHERE customer_id=u.id) created_orders,
        (SELECT COUNT(*) FROM orders WHERE cancelled_by=u.id AND captain_id=u.id AND status='cancelled') captain_self_cancelled,
        (SELECT COUNT(*) FROM orders WHERE cancelled_by=u.id AND customer_id=u.id AND status='cancelled') customer_self_cancelled,
        (SELECT COUNT(*) FROM orders WHERE cancelled_by=u.id AND captain_id=u.id AND status='cancelled') captain_late_cancelled,
        (SELECT COUNT(*) FROM orders WHERE cancelled_by=u.id AND customer_id=u.id AND status='cancelled' AND captain_id IS NOT NULL) customer_late_cancelled,
        (SELECT COUNT(*) FROM complaints WHERE against_id=u.id AND status='proven') proven_complaints,
        (SELECT COUNT(*) FROM trust_incidents WHERE user_id=u.id AND status IN ('reported','under_review')) pending_incidents,
        (SELECT COUNT(*) FROM audit_log WHERE actor_id=u.id AND entity='order' AND action LIKE 'status:%') stage_transitions
        FROM users u WHERE u.id ${inIds}`, idsJson);
    const captainCounterparties = all(`SELECT captain_id uid, customer_id counterparty, COUNT(*) c FROM orders
        WHERE captain_id ${inIds} AND status='completed' GROUP BY captain_id, customer_id`, idsJson);
    const customerCounterparties = all(`SELECT customer_id uid, captain_id counterparty, COUNT(*) c FROM orders
        WHERE customer_id ${inIds} AND status='completed' AND captain_id IS NOT NULL GROUP BY customer_id, captain_id`, idsJson);
    const ratingRows = all(`SELECT r.ratee_id uid, r.rater_id,
          CASE WHEN o.captain_id=r.ratee_id THEN 'captain' ELSE 'customer' END ratee_role,
          COUNT(*) c, SUM(r.stars) total
        FROM ratings r JOIN orders o ON o.id=r.order_id
        WHERE r.ratee_id ${inIds} AND o.status='completed'
          AND ((SELECT COUNT(*) FROM ratings pair WHERE pair.order_id=r.order_id) >= 2
            OR datetime(COALESCE(o.completed_at,o.updated_at,o.created_at), '+7 days') <= datetime(?))
        GROUP BY r.ratee_id, ratee_role, r.rater_id`, idsJson, nowIso());
    const incidentRows = all(`SELECT user_id uid, severity, COUNT(*) c FROM trust_incidents
        WHERE user_id ${inIds} AND status='proven' GROUP BY user_id, severity`, idsJson);
    const timedRows = all(`SELECT captain_id uid, 0 timed,
          0 on_time
        FROM orders WHERE captain_id ${inIds} AND status='completed' AND 0 GROUP BY captain_id`, idsJson);
    const recentCaptain = all(`SELECT captain_id uid, COUNT(*) c, MAX(completed_at) last_completed_at FROM orders
        WHERE captain_id ${inIds} AND status='completed' AND completed_at IS NOT NULL AND completed_at>=?
        GROUP BY captain_id`, idsJson, new Date(Date.now() - 90 * 86400000).toISOString());
    const recentCustomer = all(`SELECT customer_id uid, COUNT(*) c, MAX(completed_at) last_completed_at FROM orders
        WHERE customer_id ${inIds} AND status='completed' AND completed_at IS NOT NULL AND completed_at>=?
        GROUP BY customer_id`, idsJson, new Date(Date.now() - 90 * 86400000).toISOString());
    const group = (rows) => {
      const map = new Map();
      for (const row of rows) { if (!map.has(row.uid)) map.set(row.uid, []); map.get(row.uid).push(row); }
      return map;
    };
    const coreById = new Map(coreRows.map((r) => [r.uid, r]));
    const counterByRole = { captain: group(captainCounterparties), customer: group(customerCounterparties) };
    const ratingsById = group(ratingRows); const incidentsById = group(incidentRows);
    const timedById = new Map(timedRows.map((r) => [r.uid, r]));
    const recentByRole = { captain: new Map(recentCaptain.map((r) => [r.uid, r])),
      customer: new Map(recentCustomer.map((r) => [r.uid, r])) };
    for (const [key, { user, role }] of wanted) {
      const core = coreById.get(user.id) || {};
      const counterpartyRows = counterByRole[role].get(user.id) || [];
      const userRatingRows = (ratingsById.get(user.id) || []).filter((row) => row.ratee_role === role);
      const effectiveCompletedOrders = counterpartyRows.reduce((sum, row) =>
        sum + Math.min(row.c, 3) + Math.max(0, row.c - 3) * 0.25, 0);
      const ratingsCount = userRatingRows.reduce((sum, row) => sum + row.c, 0);
      const rawRatingSum = userRatingRows.reduce((sum, row) => sum + Number(row.total || 0), 0);
      const weightedRating = userRatingRows.reduce((acc, row) => {
        const full = Math.min(row.c, 3); const extra = Math.max(0, row.c - 3);
        const average = row.c ? Number(row.total || 0) / row.c : 0;
        acc.sum += average * (full + extra * 0.25); acc.count += full + extra * 0.25; return acc;
      }, { sum: 0, count: 0 });
      const provenIncidents = { minor: 0, medium: 0, serious: 0 };
      for (const row of incidentsById.get(user.id) || []) {
        if (Object.hasOwn(provenIncidents, row.severity)) provenIncidents[row.severity] = row.c;
      }
      const incidentTotal = provenIncidents.minor + provenIncidents.medium + provenIncidents.serious;
      if ((core.proven_complaints || 0) > incidentTotal) provenIncidents.medium += core.proven_complaints - incidentTotal;
      const timed = role === 'captain' ? (timedById.get(user.id) || { timed: 0, on_time: 0 }) : { timed: 0, on_time: 0 };
      const recent = recentByRole[role].get(user.id) || {};
      const roleCompletedOrders = role === 'captain' ? (core.completed || 0) : (core.customer_completed || 0);
      const selfCancelled = role === 'captain' ? (core.captain_self_cancelled || 0) : (core.customer_self_cancelled || 0);
      const denominator = roleCompletedOrders + selfCancelled;
      result.set(key, {
        completedOrders: core.completed || 0, customerCompletedOrders: core.customer_completed || 0,
        roleCompletedOrders, effectiveCompletedOrders: Math.round(effectiveCompletedOrders * 100) / 100,
        distinctCounterparties: counterpartyRows.length,
        recentCompletedOrders90d: recent.c || 0, lastCompletedAt: recent.last_completed_at || null,
        assignedOrders: core.assigned || 0, createdOrders: core.created_orders || 0,
        averageRating: ratingsCount ? Math.round((rawRatingSum / ratingsCount) * 100) / 100 : 0,
        ratingsCount, effectiveRatingsCount: Math.round(weightedRating.count * 100) / 100,
        ratingSum: Math.round(weightedRating.sum * 100) / 100, distinctRaters: userRatingRows.length,
        selfCancellations: selfCancelled, lateCancellations: role === 'captain' ? (core.captain_late_cancelled || 0) : (core.customer_late_cancelled || 0),
        cancellationRate: denominator ? selfCancelled / denominator : 0,
        timedOrders: timed.timed || 0, onTimeOrders: timed.on_time || 0,
        lateOrders: (timed.timed || 0) - (timed.on_time || 0),
        onTimeRate: timed.timed ? timed.on_time / timed.timed : null,
        stageTransitions: role === 'captain' ? (core.stage_transitions || 0) : 0,
        provenComplaints: core.proven_complaints || 0, provenIncidents,
        pendingIncidents: core.pending_incidents || 0,
        verifiedIdentity: user.verification_status === 'verified',
        phoneVerified: Boolean(user.phone_verified_at),
        accountAgeDays: user.created_at ? Math.max(0, Math.floor((Date.now() - new Date(user.created_at)) / 86400000)) : 0,
        probationUntil: user.trust_probation_until || null,
        trustRestriction: user.trust_restriction || 'none',
        trustRestrictionReason: user.trust_restriction_reason || null,
        purchasedPointsExcluded: true,
      });
    }
    return result;
  }
  function trustForUser(user, stats = userStats(user.id, user.role), audience = 'counterparty') {
    const trust = domain.trustProfile(stats, user.role);
    return audience === 'private' ? trust : domain.publicTrustProfile(trust);
  }
  function activeTrustRestriction(user) {
    if (!user?.trust_probation_until || new Date(user.trust_probation_until) <= new Date()) return null;
    return { until: user.trust_probation_until, restriction: user.trust_restriction || 'monitoring',
      reason: user.trust_restriction_reason || null, limitedPurchaseEgp: domain.TRUST_LIMITED_PURCHASE_EGP };
  }
  function assertTrustAllowsOrderValue(user, purchaseEstimate, actorLabel = 'الحساب') {
    const restriction = activeTrustRestriction(user);
    if (!restriction) return;
    if (restriction.restriction === 'orders_paused') {
      const error = httpError(403, `${actorLabel} تحت المتابعة وموقوف مؤقتًا عن الطلبات حتى ${restriction.until}`);
      error.code = 'trust_orders_paused'; error.trustRestriction = restriction; throw error;
    }
    if (restriction.restriction === 'limited_value' && Number(purchaseEstimate || 0) > domain.TRUST_LIMITED_PURCHASE_EGP) {
      const error = httpError(403, `أثناء فترة المتابعة الحد الأقصى لقيمة المشتريات ${domain.TRUST_LIMITED_PURCHASE_EGP} جنيه حتى ${restriction.until}`);
      error.code = 'trust_limited_value'; error.trustRestriction = restriction; throw error;
    }
  }
  function trustIncidentView(row) {
    return row ? { id: row.id, userId: row.user_id, reporterId: row.reporter_id, orderId: row.order_id,
      complaintId: row.complaint_id, type: row.type, severity: row.severity, status: row.status,
      details: row.details, evidenceNote: row.evidence_note, reviewNote: row.review_note,
      reviewedBy: row.reviewed_by, reviewedAt: row.reviewed_at, probationUntil: row.probation_until,
      restriction: row.restriction, createdAt: row.created_at, updatedAt: row.updated_at,
      ...(row.user_name !== undefined ? { userName: row.user_name,
        reporterName: row.reporter_name || null,
        orderStatus: row.order_status || null } : {}) } : null;
  }
  function createTrustIncidentFromComplaint(complaint, detailCategory = null) {
    if (!complaint?.against_id) return null;
    const existing = one('SELECT * FROM trust_incidents WHERE complaint_id=?', complaint.id);
    if (existing) return existing;
    const classified = domain.trustIncidentClassification(detailCategory || complaint.category);
    const incidentId = id('inc');
    run(`INSERT INTO trust_incidents(id,user_id,reporter_id,order_id,complaint_id,type,severity,status,details,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,'reported',?,?,?)`, incidentId, complaint.against_id, complaint.reporter_id,
      complaint.order_id || null, complaint.id, classified.type, classified.severity, complaint.details, nowIso(), nowIso());
    audit(complaint.reporter_id, 'trust_incident', incidentId, 'reported', { complaintId: complaint.id, type: classified.type, severity: classified.severity });
    if (classified.type === 'safety') applySafetyHold(complaint, incidentId);
    return one('SELECT * FROM trust_incidents WHERE id=?', incidentId);
  }
  const TRUST_ORDER_SUSPENSION_REASON = 'إيقاف مؤقت بعد واقعة ثقة خطيرة مثبتة ومراجعة إدارة';
  // Safety path differs from money/fraud: an explicit safety report
  // pauses NEW orders immediately for the complaint-review window
  // (72h), before proof. It is not a ban, not a trust penalty, does
  // not strand an assigned active order, never extends by repeat
  // reports, and never overwrites a longer independent suspension.
  const SAFETY_HOLD_REASON = 'إيقاف احتياطي مؤقت عن الطلبات الجديدة بعد بلاغ سلامة، لحد ما الإدارة تراجعه';
  const SAFETY_HOLD_HOURS = 72;
  function applySafetyHold(complaint, incidentId) {
    const target = one('SELECT * FROM users WHERE id=?', complaint.against_id);
    if (!target || target.status !== 'active') return null;
    const now = Date.now();
    const existingUntil = target.order_suspended_until
      && new Date(target.order_suspended_until).getTime() > now
      ? target.order_suspended_until : null;
    if (existingUntil && target.suspension_reason === SAFETY_HOLD_REASON) return existingUntil;
    // Repeat without new evidence must not restart the 72h hold: the
    // same event (same order) already reported, or the same reporter
    // whose safety report against this target was rejected/resolved in
    // the last 30 days. The complaint/incident still go to review and
    // staff can suspend manually; a different reporter or a proven
    // history still holds at once.
    const repeat = one(`SELECT id FROM trust_incidents WHERE user_id=? AND type='safety' AND id<>?
      AND ((? IS NOT NULL AND order_id=?) OR (reporter_id=? AND status IN ('rejected','resolved')
        AND created_at>=?)) LIMIT 1`, target.id, incidentId,
      complaint.order_id || null, complaint.order_id || null, complaint.reporter_id,
      new Date(now - 30 * 86400000).toISOString());
    if (repeat) {
      audit(complaint.reporter_id, 'user', target.id, 'safety_hold_skipped_repeat',
        { complaintId: complaint.id, trustIncidentId: incidentId, priorIncidentId: repeat.id });
      return null;
    }
    const holdUntil = new Date(now + SAFETY_HOLD_HOURS * 3600000).toISOString();
    const until = existingUntil && existingUntil > holdUntil ? existingUntil : holdUntil;
    if (!existingUntil || existingUntil <= holdUntil) {
      run('UPDATE users SET order_suspended_until=?, suspension_reason=? WHERE id=?',
        until, SAFETY_HOLD_REASON, target.id);
    }
    audit(complaint.reporter_id, 'user', target.id, 'safety_hold_applied',
      { complaintId: complaint.id, trustIncidentId: incidentId, until });
    notify(target.id, 'إيقاف احتياطي مؤقت عن الطلبات الجديدة',
      `${SAFETY_HOLD_REASON}. الإيقاف لحد ${until} أو قرار المراجعة أيهما أقرب، ومش حظر حساب ولا خصم ثقة قبل الإثبات. تقدر ترد وتتظلم من خدمة العملاء داخل حسابك.`,
      complaint.order_id || null);
    return until;
  }
  function clearSafetyHoldIfNoOpenSafety(userId) {
    const open = one(`SELECT id FROM trust_incidents WHERE user_id=? AND type='safety'
      AND status IN ('reported','under_review') LIMIT 1`, userId);
    if (open) return;
    run(`UPDATE users SET order_suspended_until=NULL, suspension_reason=NULL
      WHERE id=? AND suspension_reason=?`, userId, SAFETY_HOLD_REASON);
  }
  // Trust order suspension is a separate column from the independent
  // safety/admin order suspension: rejecting/lifting a trust incident
  // recomputes only the trust column and can never clear (or be blocked
  // by) an independent suspension, and vice versa.
  function recomputeTrustProbation(userId) {
    const rows = all(`SELECT * FROM trust_incidents WHERE user_id=? AND status='proven'
      AND probation_until IS NOT NULL AND probation_until>? ORDER BY probation_until DESC`, userId, nowIso());
    const paused = all("SELECT id FROM trust_incidents WHERE user_id=? AND status='proven' AND restriction='orders_paused'", userId);
    // The trust pause deadline lives in its own column and may outlive
    // probation; it is cleared only when no proven orders_paused
    // incident remains (reject/resolve/lift), never by probation expiry.
    if (!paused.length) {
      run('UPDATE users SET trust_order_suspended_until=NULL, trust_order_suspension_reason=NULL WHERE id=?', userId);
      // Legacy rows stored the trust pause in the shared column.
      run('UPDATE users SET order_suspended_until=NULL, suspension_reason=NULL WHERE id=? AND suspension_reason=?',
        userId, TRUST_ORDER_SUSPENSION_REASON);
    }
    if (!rows.length) {
      run("UPDATE users SET trust_probation_until=NULL, trust_restriction='none', trust_restriction_reason=NULL WHERE id=?", userId);
      return null;
    }
    const rank = { monitoring: 1, limited_value: 2, orders_paused: 3 };
    const strongest = [...rows].sort((a, b) => (rank[b.restriction] || 0) - (rank[a.restriction] || 0))[0];
    const until = rows[0].probation_until;
    run('UPDATE users SET trust_probation_until=?, trust_restriction=?, trust_restriction_reason=? WHERE id=?',
      until, strongest.restriction, strongest.review_note || 'فترة متابعة بعد واقعة مثبتة', userId);
    return { until, restriction: strongest.restriction };
  }
  function applyTrustIncidentDecision(incident, admin, decision, body = {}) {
    // Trust transitions: reported -> under_review/terminal,
    // under_review -> terminal. A terminal decision may only be corrected
    // to a different terminal decision with a written note (new evidence);
    // reopening/repeating would duplicate probation/notifications.
    const terminalIncident = ['proven','rejected','resolved'].includes(incident.status);
    const allowedIncident = incident.status === 'reported'
      ? ['under_review','proven','rejected','resolved'].includes(decision)
      : incident.status === 'under_review'
        ? ['proven','rejected','resolved'].includes(decision)
        // Written correction on new evidence may flip one terminal trust
        // decision to another (lifting/applying probation), but never
        // reopen it or repeat the same decision/notifications.
        : terminalIncident && ['proven','rejected','resolved'].includes(decision) && decision !== incident.status;
    if (!allowedIncident) throw httpError(409,
      terminalIncident ? 'الواقعة اتحسمت قبل كده؛ التصحيح يكون لقرار نهائي مختلف بسبب مكتوب، مش إعادة فتح أو تكرار' : 'حالة الواقعة لا تسمح بالقرار ده',
      terminalIncident ? 'trust_incident_already_decided' : 'trust_incident_transition_invalid');
    if (body.type !== undefined && body.type !== null && body.type !== ''
      && !domain.TRUST_INCIDENT_TYPES.includes(body.type)) throw httpError(422, 'نوع الواقعة غير صحيح');
    if (body.severity !== undefined && body.severity !== null && body.severity !== ''
      && !domain.TRUST_SEVERITIES.includes(body.severity)) throw httpError(422, 'خطورة الواقعة غير صحيحة');
    const type = domain.TRUST_INCIDENT_TYPES.includes(body.type) ? body.type : incident.type;
    const severity = domain.TRUST_SEVERITIES.includes(body.severity) ? body.severity : incident.severity;
    const rawNote = body.note !== undefined && body.note !== null && body.note !== '' ? body.note : body.reviewNote;
    if (rawNote !== undefined && rawNote !== null && typeof rawNote !== 'string')
      throw httpError(422, 'اكتب ملخص مراجعة الواقعة', 'trust_decision_note_invalid');
    const note = typeof rawNote === 'string' ? rawNote.trim() : '';
    if (note.length > 1000) throw httpError(422, 'ملخص مراجعة الواقعة طويل جدًا', 'trust_decision_note_too_long');
    if (body.evidenceNote !== undefined && body.evidenceNote !== null && typeof body.evidenceNote !== 'string')
      throw httpError(422, 'ملاحظة الدليل غير صحيحة', 'trust_evidence_note_invalid');
    const evidenceNote = typeof body.evidenceNote === 'string' ? body.evidenceNote.trim() : '';
    if (evidenceNote.length > 1000) throw httpError(422, 'ملاحظة الدليل طويلة جدًا', 'trust_evidence_note_too_long');
    if (['proven','rejected','resolved'].includes(decision) && note.length < 3) throw httpError(422, 'اكتب ملخص مراجعة الواقعة');
    let probationUntil = null; let restriction = 'none';
    if (decision === 'proven') {
      const policy = domain.trustProbationPolicy(type, severity);
      if (body.probationDays !== undefined && body.probationDays !== null
        && (!Number.isInteger(body.probationDays) || body.probationDays < 0 || body.probationDays > 365))
        throw httpError(422, 'مدة المتابعة غير صحيحة', 'trust_probation_days_invalid');
      if (body.restriction !== undefined && body.restriction !== null && body.restriction !== ''
        && !['monitoring','limited_value','orders_paused'].includes(body.restriction))
        throw httpError(422, 'قيد المتابعة غير صحيح', 'trust_restriction_invalid');
      const days = Number.isInteger(body.probationDays) ? body.probationDays : policy.probationDays;
      restriction = ['monitoring','limited_value','orders_paused'].includes(body.restriction) ? body.restriction : policy.restriction;
      probationUntil = new Date(Date.now() + days * 86400000).toISOString();
      if (restriction === 'orders_paused') {
        if (body.pauseDays !== undefined && body.pauseDays !== null
          && (!Number.isInteger(body.pauseDays) || body.pauseDays < 1 || body.pauseDays > 90))
          throw httpError(422, 'مدة إيقاف الطلبات غير صحيحة', 'trust_pause_days_invalid');
        const pauseDays = Number.isInteger(body.pauseDays) ? body.pauseDays : policy.pauseDays || 30;
        const pauseUntil = new Date(Date.now() + pauseDays * 86400000).toISOString();
        const target = one('SELECT * FROM users WHERE id=?', incident.user_id);
        if (!target?.trust_order_suspended_until || new Date(target.trust_order_suspended_until) < new Date(pauseUntil)) {
          run('UPDATE users SET trust_order_suspended_until=?, trust_order_suspension_reason=? WHERE id=?', pauseUntil,
            TRUST_ORDER_SUSPENSION_REASON, incident.user_id);
        }
      }
    }
    const changedIncident = run(`UPDATE trust_incidents SET type=?, severity=?, status=?, evidence_note=COALESCE(?,evidence_note),
      review_note=?, reviewed_by=?, reviewed_at=?, probation_until=?, restriction=?, updated_at=? WHERE id=? AND status=?`,
      type, severity, decision, evidenceNote || null,
      note || null, admin.id, nowIso(), probationUntil, restriction, nowIso(), incident.id, incident.status);
    if (!changedIncident.changes) throw httpError(409, 'الواقعة اتغيرت بقرار آخر؛ حدّث الصفحة وراجعها من جديد', 'trust_incident_changed');
    const probation = recomputeTrustProbation(incident.user_id);
    if (['proven','rejected','resolved'].includes(decision)) clearSafetyHoldIfNoOpenSafety(incident.user_id);
    audit(admin.id, 'trust_incident', incident.id, `review:${decision}`, { userId: incident.user_id, type, severity, note, probation });
    notify(incident.user_id, decision === 'proven' ? 'قرار مراجعة واقعة الثقة' : 'انتهت مراجعة واقعة الثقة',
      decision === 'proven' ? `${note} فترة المتابعة حتى ${probationUntil}.` : note, incident.order_id);
    if (incident.reporter_id && incident.reporter_id !== incident.user_id) {
      notify(incident.reporter_id, 'قرار مراجعة الشكوى', note, incident.order_id);
    }
    return trustIncidentView(one('SELECT * FROM trust_incidents WHERE id=?', incident.id));
  }
  function suspendedAccountMessage(account) {
    const reason = account?.ban_reason || 'سبب غير مسجل';
    const until = account?.ban_until ? ` لحد ${account.ban_until}` : ' من غير تاريخ انتهاء مسجل';
    return `الحساب موقوف${until}. السبب: ${reason}. تقدر تقدم اعتراض من «حسابك موقوف؟» في شاشة الدخول.`;
  }
  const validGender = (value) => ['male', 'female'].includes(value) ? value : null;
  const orderSuspension = (captain) => {
    const candidates = [
      { until: captain?.order_suspended_until, reason: captain?.suspension_reason, source: 'safety_or_admin' },
      { until: captain?.trust_order_suspended_until, reason: captain?.trust_order_suspension_reason, source: 'trust' },
    ].filter((c) => c.until && new Date(c.until) > new Date())
      .sort((a, b) => new Date(b.until) - new Date(a.until));
    return candidates[0] || null;
  };
  const normalizeCaptainVehicle = (value) => {
    const text = String(value || '').trim().toLowerCase();
    if (Object.hasOwn(domain.RIDE_VEHICLE_CAPACITY, text)) return text;
    if (/موتوسيكل|موتسيكل|motorcycle|bike/.test(text)) return 'motorcycle';
    if (/ميكروباص|microbus|minibus/.test(text)) return 'microbus';
    if (/تاكسي|taxi/.test(text)) return 'taxi';
    if (/ملاكي|عربية|سيارة|private|car/.test(text)) return 'private_car';
    return null;
  };
  // Actual passenger only: never fall back to the account holder. A
  // legacy motorcycle order without passenger_gender fails closed below
  // (hidden + ineligible) instead of guessing from who booked it.
  const passengerGenderOf = (order) => validGender(order?.passenger_gender || order?.passengerGender);
  const isProhibitedMotorcycleRide = (order, customer, captain) => {
    const passengerGender = passengerGenderOf(order);
    return order?.type === 'ride'
      && (order.ride_vehicle_type || order.vehicleType || 'taxi') === 'motorcycle'
      && passengerGender && validGender(captain?.gender) && captain.gender !== passengerGender;
  };
  const effectivePreferredGender = (order, customer) => (
    order?.type === 'ride' && (order.ride_vehicle_type || order.vehicleType || 'taxi') === 'motorcycle' && passengerGenderOf(order)
      ? passengerGenderOf(order) : (order?.preferred_captain_gender || order?.preferredCaptainGender || 'any'));
  const savedPassengerView = (row) => row ? { id: row.id, name: row.name, relationship: row.relationship, gender: row.gender, phone: row.phone || '', createdAt: row.created_at, updatedAt: row.updated_at } : null;
  const validateSavedPassenger = (body) => {
    const name = (boundedTextInput(body.name, 80) ?? '').replace(/\s+/g, ' ').trim();
    const relationship = body.relationship === undefined ? 'other' : (boundedTextInput(body.relationship, 30) ?? '');
    const gender = validGender(body.gender);
    if (body.phone !== undefined && body.phone !== null && typeof body.phone !== 'string') throw httpError(422, 'اكتب رقم هاتف الراكب صحيحًا أو سيبه فاضي');
    const phone = domain.normalizeContactPhone(body.phone);
    if (name.length < 2) throw httpError(422, 'اكتب اسم الراكب');
    if (!['self','son','daughter','husband','wife','relative','other'].includes(relationship)) throw httpError(422, 'اختار صلة الراكب من القائمة');
    if (!gender) throw httpError(422, 'اختر نوع الراكب: راجل أو ست');
    if (phone && !/^\+?\d{10,15}$/.test(phone)) throw httpError(422, 'اكتب رقم هاتف الراكب صحيحًا أو سيبه فاضي');
    return { name, relationship, gender, phone };
  };
  const savedAddressView = (row) => row ? {
    id: row.id, label: row.label, kind: row.kind, address: row.address,
    lat: row.lat, lng: row.lng, pinConfirmed: Boolean(row.pin_confirmed),
    notes: row.notes || '', isDefault: Boolean(row.is_default),
    createdAt: row.created_at, updatedAt: row.updated_at,
  } : null;
  const recentPlacesFromOrders = (rows, limit = 8) => {
    const byKey = new Map();
    const add = (entry) => {
      if (!entry.address) return;
      const key = [entry.kind, entry.name, entry.address, entry.lat ?? '', entry.lng ?? ''].join('|').toLocaleLowerCase('ar-EG');
      const existing = byKey.get(key);
      if (existing) { existing.useCount += 1; return; }
      byKey.set(key, { ...entry, useCount: 1 });
    };
    for (const order of rows) {
      add({
        kind: 'pickup', name: order.type === 'ride' ? order.pickup_address : order.place_name,
        address: order.pickup_address, lat: order.pickup_lat, lng: order.pickup_lng,
        pinConfirmed: Boolean(order.pickup_pin_confirmed), accuracy: order.pickup_accuracy ?? null, orderId: order.id,
        orderType: order.type, lastUsedAt: order.created_at,
      });
      add({
        kind: 'dropoff', name: order.dropoff_address, address: order.dropoff_address,
        lat: order.dropoff_lat, lng: order.dropoff_lng,
        pinConfirmed: Boolean(order.dropoff_pin_confirmed), accuracy: order.dropoff_accuracy ?? null, orderId: order.id,
        orderType: order.type, lastUsedAt: order.created_at,
      });
    }
    return [...byKey.values()]
      .sort((a, b) => String(b.lastUsedAt).localeCompare(String(a.lastUsedAt)) || b.useCount - a.useCount)
      .slice(0, Math.max(1, Math.min(12, Number(limit) || 8)));
  };
  const captainMatchesPreference = (order, customer, captain) => {
    const pref = effectivePreferredGender(order, customer);
    return pref === 'any' || captain?.gender === pref;
  };
  const parseCaptainVehicleInput = (value) => {
    if (value === undefined || value === null || String(value).trim() === '') return null;
    const vehicle = normalizeCaptainVehicle(value);
    if (!vehicle) {
      const error = httpError(422, 'اختر وسيلة نقل صحيحة: تاكسي أو عربية ملاكي أو ميكروباص أو موتسيكل');
      error.code = 'captain_vehicle_invalid';
      throw error;
    }
    return vehicle;
  };
  const invalidatePendingCaptainOffers = (captainId) => run(
    "UPDATE offers SET status='rejected', updated_at=? WHERE captain_id=? AND status='pending'",
    nowIso(), captainId,
  ).changes;
  // Eligibility is rechecked from the captain's current row at offer,
  // acceptance and every stage transition. A vehicle/gender/verification
  // change after an offer therefore fails closed instead of letting the
  // stale offer or assignment continue. Unknown legacy vehicle values are
  // never treated as a wildcard.
  const ASSIGNED_ORDER_STATUSES = ['captain_selected','en_route_pickup','arrived_pickup',
    'awaiting_price_approval','purchased_or_received','en_route_customer','delivered'];
  function captainDocumentsExpiredOnly(captain) {
    if (!captain) return false;
    const state = captainDocumentState(captain);
    return state.required.every((type) => ['approved','expired'].includes(state.statuses[type]))
      && state.required.some((type) => state.statuses[type] === 'expired');
  }
  const assertCaptainEligibleForOrder = (order, customer, captain, options = {}) => {
    if (!captain || captain.status !== 'active' || !hasGrantedRole(captain, 'captain')) {
      const error = httpError(403, 'هذا الكابتن غير مؤهل لتنفيذ الطلب الآن');
      error.code = 'captain_not_eligible';
      throw error;
    }
    // Observing expiry here stops new work even if no document endpoint or
    // cleanup ran first. An already-assigned order may finish only when an
    // expired required document is the sole verification problem; pending,
    // rejected, missing, gender, vehicle and safety checks still fail closed.
    const expiredOnly = captainDocumentsExpiredOnly(captain);
    const mayFinishAssigned = options.allowExpiredDocumentContinuation === true
      && order?.captain_id === captain.id
      && ASSIGNED_ORDER_STATUSES.includes(order.status)
      && expiredOnly;
    if ((captain.verification_status !== 'verified' || expiredOnly) && !mayFinishAssigned) {
      const error = httpError(403, 'حساب الكابتن بانتظار التحقق من الهوية');
      error.code = 'captain_not_verified';
      throw error;
    }
    if (order.type === 'ride' && (order.ride_vehicle_type || order.vehicleType || 'taxi') === 'motorcycle'
        && !passengerGenderOf(order)) {
      const error = httpError(422, 'الطلب ناقص نوع الراكب الفعلي للموتسيكل؛ لا يمكن تنفيذه قبل تصحيحه');
      error.code = 'passenger_gender_missing';
      throw error;
    }
    if (!captainMatchesPreference(order, customer, captain)) {
      const error = httpError(403, 'هذا العرض لا يطابق نوع الكابتن الذي اخترته');
      error.code = 'captain_gender_preference_mismatch';
      throw error;
    }
    if (order.type === 'ride') {
      if (!validGender(captain.gender)) {
        const error = httpError(422, 'أكمل النوع في حسابك قبل قبول وصلني');
        error.code = 'captain_gender_missing';
        throw error;
      }
      const captainVehicle = normalizeCaptainVehicle(captain.vehicle_type);
      if (!captainVehicle || !captain.vehicle_plate) {
        const error = httpError(403, 'أضف وسيلة نقل صحيحة ورقم اللوحة قبل قبول وصلني');
        error.code = 'captain_vehicle_invalid';
        throw error;
      }
      if (captainVehicle !== (order.ride_vehicle_type || 'taxi')) {
        const error = httpError(403, 'الطلب ده محتاج مركبة تانية؛ اختار طلب يناسب مركبتك المسجلة');
        error.code = 'captain_vehicle_mismatch';
        throw error;
      }
    }
  };
  function recordSafetyViolation(captain, order, action) {
    const reason = domain.WASLNY_SAFETY_REASON;
    // A repeat attempt during the same safety suspension does not extend
    // it; but a shorter trust/admin suspension must not swallow the
    // violation — the attempt still records and imposes its full week.
    const safetyUntil = captain?.order_suspended_until
      && captain?.suspension_reason === reason
      && new Date(captain.order_suspended_until) > new Date()
      ? captain.order_suspended_until : null;
    if (safetyUntil) return { until: safetyUntil, reason };
    const weekUntil = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const existingOrderUntil = captain?.order_suspended_until
      && new Date(captain.order_suspended_until) > new Date(weekUntil)
      ? captain.order_suspended_until : null;
    const until = existingOrderUntil || weekUntil;
    run('INSERT INTO safety_violations VALUES(?,?,?,?,?,?,?)', id('vio'), captain.id, order?.id || null,
      'waslny_motorcycle_gender', reason, until, nowIso());
    if (!existingOrderUntil) {
      run('UPDATE users SET order_suspended_until=?, suspension_reason=? WHERE id=?', until, reason, captain.id);
    }
    audit(captain.id, 'safety_violation', order?.id || captain.id, action, { reason, suspendedUntil: until });
    flag(captain.id, order?.id || null, reason, 'high');
    notify(captain.id, 'إيقاف استقبال الطلبات أسبوعًا', `${reason}. لن تستقبل أو تقبل أي طلب حتى ${until}.`, order?.id || null);
    return { until, reason };
  }

  const legalVersions = () => domain.LEGAL_DOCUMENTS;
  function consentState(user) {
    const required = user.role === 'captain' ? ['privacy','captainGuide'] : user.role === 'customer' ? ['privacy','customerTerms'] : [];
    const rows = all('SELECT document,version,accepted_at FROM consent_records WHERE user_id=? ORDER BY accepted_at DESC', user.id);
    const accepted = {};
    for (const row of rows) if (!accepted[row.document]) accepted[row.document] = { version: row.version, acceptedAt: row.accepted_at };
    // Missing means NO record of the current version — not merely that
    // the latest row differs. After a rollback to an older current
    // version (or same-millisecond acceptances), the latest row can be a
    // newer version while the current one was already accepted; keying
    // on latest-only would gate the account forever because re-accepting
    // inserts nothing (UNIQUE user/document/version).
    const missing = required.filter((doc) => !rows.some((row) => row.document === doc && row.version === domain.LEGAL_DOCUMENTS[doc].version));
    return { required, accepted, missing, needsConsent: missing.length > 0, currentVersions: domain.LEGAL_DOCUMENTS };
  }
  function recordConsent(userId, role, source) {
    const docs = role === 'captain' ? ['privacy','captainGuide'] : role === 'customer' ? ['privacy','customerTerms'] : [];
    for (const doc of docs) run('INSERT OR IGNORE INTO consent_records VALUES(?,?,?,?,?,?)', id('con'), userId, doc, domain.LEGAL_DOCUMENTS[doc].version, source, nowIso());
  }
  // Legal-consent gate: a customer/captain who has not accepted the current
  // document versions may still read everything (including the terms
  // themselves), consent, export, delete the account, sign out / revoke
  // sessions, remove their own saved data, contact support, and exit or
  // dispute an active order — but may not use the service (create orders,
  // offer/accept, run stages, buy points, redeem coupons, upload
  // documents, edit profile, ...) until they consent. Privileged roles
  // have no required documents and are never gated here.
  function legalConsentExempt(method, pathname) {
    if (['GET', 'HEAD', 'OPTIONS', 'DELETE'].includes(method)) return true;
    if (pathname.startsWith('/api/auth/') || pathname.startsWith('/api/support/')) return true;
    if (['/api/me/consent', '/api/me/consent/withdraw', '/api/me/active-role', '/api/me/delete-account', '/api/me/export',
      '/api/me/sessions/revoke-others', '/api/me/sessions/revoke-all', '/api/me/push-devices/unregister',
      '/api/me/notifications/read-all', '/api/me/notification-preferences'].includes(pathname)) return true;
    if (/^\/api\/me\/notifications\/[^/]+\/read$/.test(pathname)) return true;
    if (/^\/api\/orders\/[^/]+\/(cancel|dispute|complaint)$/.test(pathname)) return true;
    return false;
  }
  function requireLegalConsent(user, method, pathname) {
    if (!user || !['customer', 'captain'].includes(user.role)) return;
    if (legalConsentExempt(method, pathname)) return;
    const consent = consentState(user);
    if (!consent.needsConsent) return;
    const error = httpError(403,
      'في تحديث للبنود محتاج موافقتك. افتح حسابك وراجع النسخة الحالية ووافق قبل متابعة استخدام الخدمة.',
      'legal_consent_required');
    error.consent = consent;
    throw error;
  }
  function complaintView(c) {
    if (!c) return null;
    const terminal = ['proven','rejected','resolved'].includes(c.status);
    const due = c.sla_due_at || new Date(new Date(c.created_at).getTime() + domain.COMPLAINT_SLA_HOURS*3600000).toISOString();
    const ms = new Date(due).getTime() - Date.now();
    return { ...c, slaDueAt: due, firstResponseAt: c.first_response_at || null,
      slaState: terminal ? 'closed' : ms < 0 ? 'overdue' : ms <= 24*3600000 ? 'due_soon' : 'on_time' };
  }
  // Separate least-privilege DTOs: support/developer never receive the admin payload.
  function supportUserView(u) { return u ? { id: u.id, name: u.name, role: baseRole(u), status: u.status, verificationStatus: u.verification_status } : null; }
  // Full private DTO only for self or users.view; narrower capabilities
  // (ban/mode/verification/trust/accounting) get a limited row.
  function actorUserView(actor, row, { list = false } = {}) {
    if (!row) return null;
    // rank.view gates the INTERNAL activity/ranking fields for other
    // people. Public rankings stay public; one's own rank is always own.
    const canRank = Boolean(actor && (actor.id === row.id || hasCap(actor, 'rank.view')));
    if (actor && ((!list && actor.id === row.id) || hasCap(actor, 'users.view'))) {
      const view = publicUser(row);
      if (!canRank) { view.activityRank = null; view.rankingScore = null; view.rankingEligible = false; }
      return list && actor.id !== row.id ? maskListUserView(view) : view;
    }
    const view = { ...supportUserView(row), activeRole: row.active_role || baseRole(row),
      grantedRoles: switchableRoles(row), banUntil: row.ban_until || null, activityRank: null };
    if (canRank) view.activityRank = publicUser(row).activityRank;
    return view;
  }
  const SUPPORT_MESSAGE_MAX = 4000;
  const SUPPORT_SUBJECT_MAX = 140;
  const SUPPORT_NOTIFY_BODY = 'افتح محادثة خدمة العملاء لعرض التفاصيل.';
  function supportText(value, { min = 1 } = {}) {
    if (typeof value !== 'string') throw httpError(422, 'اكتب رسالتك', 'support_message_required');
    const text = value.trim();
    if (text.length > SUPPORT_MESSAGE_MAX) throw httpError(422, `الرسالة أطول من الحد المسموح (${SUPPORT_MESSAGE_MAX} حرف)`, 'support_message_too_long');
    if (text.length < min) throw httpError(422, 'اكتب رسالتك', 'support_message_required');
    return text;
  }
  // Chat context is always least-privilege for staff, even admin/developer
  // with orders.view: no party ids/names/phones/addresses/details.
  // Free OpenStreetMap/Nominatim only: one atomic DB gate shared by search
  // and reverse for the whole app (<=1 upstream request/second), cache
  // first, identifying UA + attribution, no bulk/autocomplete/tracking.
  const NOMINATIM_GATE_MS = 1100;
  const NOMINATIM_REVERSE_CACHE_MS = 30 * 24 * 60 * 60 * 1000;
  const NOMINATIM_SEARCH_CACHE_MS = 60 * 60 * 1000;
  const NOMINATIM_CACHE_CLEANUP_MS = 5 * 60 * 1000;
  const NOMINATIM_CACHE_CLEANUP_BATCH = 500;
  const NOMINATIM_CACHE_CLEANUP_MAX_BATCHES = 100;
  let nominatimCacheCleanupAt = 0;
  // C-19: cache keys are HMAC-SHA256 (v3) when a dedicated
  // CACHE_HMAC_SECRET (>=16 chars) is configured, so a leaked DB does
  // not allow dictionary reversal of the user/query/coordinate cells.
  // Without it the legacy unsalted v2 hashes remain (documented
  // residual); whichever version is current, the other is purged.
  const cacheHmacSecret = () => {
    const value = String(env.CACHE_HMAC_SECRET || '');
    return value.length >= 16 ? value : '';
  };
  const nominatimCacheFingerprint = (value) => crypto
    .createHmac('sha256', cacheHmacSecret())
    .update(`ingobia:nominatim-cache:v3:${value}`).digest('hex');
  // Safe-batch periodic purge: each DELETE is bounded, but a run keeps
  // draining full batches (up to a high safety cap; the next 5-minute run
  // continues) so expired rows cannot accumulate behind a one-batch limit.
  // Search entries live one hour; reverse entries 30 days. Every pre-v2
  // search/reverse key is legacy (shared and/or raw query/coordinates) and
  // is purged at any age so private text/locations cannot linger.
  function cleanupExpiredNominatimCache(force = false) {
    const now = Date.now();
    if (!force && now - nominatimCacheCleanupAt < NOMINATIM_CACHE_CLEANUP_MS) return 0;
    nominatimCacheCleanupAt = now;
    const searchCutoff = new Date(now - NOMINATIM_SEARCH_CACHE_MS).toISOString();
    const reverseCutoff = new Date(now - NOMINATIM_REVERSE_CACHE_MS).toISOString();
    const legacySearchKey = cacheHmacSecret() ? "key NOT LIKE 'search:v3:%'" : "key NOT LIKE 'search:v2:%'";
    const legacyReverseKey = cacheHmacSecret() ? "key NOT LIKE 'reverse:v3:%'" : "key NOT LIKE 'reverse:v2:%'";
    let deleted = 0;
    for (let batch = 0; batch < NOMINATIM_CACHE_CLEANUP_MAX_BATCHES; batch += 1) {
      const result = run(`WITH expired AS (
             SELECT key FROM system_settings
             WHERE (key LIKE 'search:%'
                    AND (${legacySearchKey} OR updated_at IS NULL OR updated_at <= ?))
                OR (key LIKE 'reverse:%'
                    AND (${legacyReverseKey} OR updated_at IS NULL OR updated_at <= ?))
             ORDER BY updated_at LIMIT ${NOMINATIM_CACHE_CLEANUP_BATCH})
           DELETE FROM system_settings WHERE key IN (SELECT key FROM expired)`,
      searchCutoff, reverseCutoff);
      const changes = Number(result.changes || 0);
      deleted += changes;
      if (changes < NOMINATIM_CACHE_CLEANUP_BATCH) break;
    }
    return deleted;
  }
  function nominatimCacheGet(key, ttlMs = NOMINATIM_REVERSE_CACHE_MS) {
    cleanupExpiredNominatimCache();
    const row = one('SELECT value,updated_at FROM system_settings WHERE key=?', key);
    if (!row) return null;
    const updatedAt = Date.parse(row.updated_at || '');
    if (!Number.isFinite(updatedAt) || Date.now() - updatedAt > ttlMs) {
      run('DELETE FROM system_settings WHERE key=?', key);
      return null;
    }
    try { return JSON.parse(row.value); } catch {
      run('DELETE FROM system_settings WHERE key=?', key);
      return null;
    }
  }
  function nominatimCacheSet(key, payload) {
    cleanupExpiredNominatimCache();
    run('INSERT INTO system_settings VALUES(?,?,NULL,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at',
      key, JSON.stringify(payload), nowIso());
  }
  // Reverse results are private to one account: the key is opaque hashes of
  // the user and a fine 5-decimal cell (~1m), never the raw user id or
  // coordinates. A nearby point in a different 5-decimal cell misses instead
  // of being served the neighbouring point's address as its own; no anchor
  // coordinates are stored for a distance check.
  function reverseCacheKey(userId, lat, lng) {
    const cell = `${lat.toFixed(5)},${lng.toFixed(5)}`;
    return cacheHmacSecret()
      ? `reverse:v3:${nominatimCacheFingerprint(userId)}:${nominatimCacheFingerprint(cell)}`
      : `reverse:v2:${sha256(userId)}:${sha256(cell)}`;
  }
  // Search results are likewise private to one account. The key carries only
  // opaque hashes: the user, and a fingerprint of the normalized query plus
  // the 2-decimal bias cell — never the raw search text or coordinates.
  function searchCacheKey(userId, query, bias) {
    const normalized = String(query || '').normalize('NFKC').trim()
      .replace(/\s+/g, ' ').toLocaleLowerCase('ar-EG')
      .replace(/[\u0640\u064B-\u065F\u0670]/g, '');
    const biasCell = bias.lat === null ? 'eg' : `${bias.lat.toFixed(2)},${bias.lng.toFixed(2)}`;
    return cacheHmacSecret()
      ? `search:v3:${nominatimCacheFingerprint(userId)}:${nominatimCacheFingerprint(`${normalized}\0${biasCell}`)}`
      : `search:v2:${sha256(userId)}:${sha256(`${normalized}\0${biasCell}`)}`;
  }
  // Search distances depend on this request's exact bias, while the cache
  // cell is only 2 decimals: never serve a stored distance. Cached places
  // carry no distance; every response recomputes it from the current bias.
  function withSearchDistances(payload, bias) {
    const places = Array.isArray(payload?.places) ? payload.places : [];
    return { ...payload, places: places.map((place) => ({
      ...place,
      distanceKm: bias.lat === null ? null : domain.haversineKm(bias.lat, bias.lng, place.lat, place.lng),
      distanceKind: bias.lat === null ? null : 'straight_line_estimate',
    })) };
  }
  function claimNominatimGate() {
    const now = Date.now();
    // Seed from the legacy reverse-only key once, then a single conditional
    // upsert is the atomic claim: concurrent search/reverse cannot both win.
    run("INSERT OR IGNORE INTO system_settings(key,value,updated_by,updated_at) SELECT 'nominatim:gate',value,NULL,updated_at FROM system_settings WHERE key='nominatim:last_call'");
    const claimed = one(`INSERT INTO system_settings(key,value,updated_by,updated_at) VALUES('nominatim:gate',?,NULL,?)
      ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at
      WHERE CAST(system_settings.value AS INTEGER) <= ? RETURNING value`,
      JSON.stringify(now), nowIso(), now - NOMINATIM_GATE_MS);
    return Boolean(claimed);
  }
// Captain debt (احمد fee law 2027-01-02): the captain collects the
  // whole cash amount and owes his own charged fee + the customer fee.
  // The balance is DERIVED from completed orders that entered the debt
  // system (debt_applied_at set at completion; legacy orders never
  // enter retroactively) minus recorded settlements, so a later fee
  // reduction automatically lowers what he owes and nothing can be
  // double-counted. users.captain_debt_balance is a synced mirror for
  // admin lists; the derived value is the truth for gates and views.
  function captainDebtTotals(captainId) {
    const accrued = one(`SELECT COALESCE(SUM(COALESCE(platform_fee,0)+COALESCE(customer_fee,0)),0) total,
        COALESCE(SUM(COALESCE(customer_fee,0)),0) customer_fees,
        COALESCE(SUM(COALESCE(platform_fee,0)),0) captain_fees
      FROM orders WHERE captain_id=? AND status='completed' AND debt_applied_at IS NOT NULL`, captainId);
    const settled = one(`SELECT COALESCE(SUM(amount),0) total, COUNT(*) c, MAX(created_at) last_at
      FROM ledger WHERE user_id=? AND type='captain_debt_settlement'`, captainId);
    const accruedTotal = domain.money(accrued?.total || 0);
    const settledTotal = domain.money(settled?.total || 0);
    return { accrued: accruedTotal, captainFees: domain.money(accrued?.captain_fees || 0),
      customerFees: domain.money(accrued?.customer_fees || 0),
      settled: settledTotal, settlementsCount: Number(settled?.c || 0),
      lastSettlementAt: settled?.last_at || null,
      debt: domain.money(Math.max(0, accruedTotal - settledTotal)) };
  }
  function captainDailyFreeView(captainId, at = new Date()) {
    const periods = domain.cairoEarningsPeriods(at);
    const prior = Number(one(`SELECT COUNT(*) c FROM orders
      WHERE captain_id=? AND status='completed' AND completed_at>=?`,
      captainId, periods.todayFrom)?.c || 0);
    return { ...domain.captainDailyFreeFeeState(prior, env.CAPTAIN_DAILY_FREE_FEE_ORDERS), dateKey: domain.cairoDateKey(at) };
  }
  function captainDebtView(captainId) {
    const totals = captainDebtTotals(captainId);
    return { ...domain.captainDebtState(totals.debt), dailyFree: captainDailyFreeView(captainId),
      accrued: totals.accrued,
      captainFees: totals.captainFees, customerFees: totals.customerFees,
      settled: totals.settled, settlementsCount: totals.settlementsCount,
      lastSettlementAt: totals.lastSettlementAt };
  }
  function syncCaptainDebt(captainId) {
    const view = captainDebtView(captainId);
    run('UPDATE users SET captain_debt_balance=?, captain_debt_updated_at=? WHERE id=?',
      view.debt, nowIso(), captainId);
    return view;
  }
  // Exceeding the documented debt limit blocks only NEW work (offer /
  // acceptance / reassignment); an ongoing order always continues.
  function assertCaptainDebtAllowsNewOrder(captainId) {
    const view = captainDebtView(captainId);
    if (view.blocked) {
      const error = httpError(403, view.message, 'captain_debt_limit');
      error.captainDebt = view;
      throw error;
    }
    return view;
  }
  function customerCompletedOrders(customerId) {
    return Number(one("SELECT COUNT(*) c FROM orders WHERE customer_id=? AND status='completed'",
      customerId)?.c || 0);
  }
  function supportOrderView(o) { return o ? { id: o.id, type: o.type, status: o.status, proposedFare: o.proposed_fare, finalFare: o.final_fare, platformFee: o.platform_fee, customerFee: o.customer_fee ?? null, customerFeeFreeApplied: Boolean(o.customer_fee_free_applied), createdAt: o.created_at, updatedAt: o.updated_at } : null; }
  // Support sees only unassigned or own-assigned threads; admin/developer
  // oversight sees all. The thread owner always keeps access to their own.
  function supportCanAccess(user, thread, staff) {
    if (!thread) return false;
    if (thread.user_id === user.id) return true;
    if (!staff) return false;
    if (user.role === 'support') return !thread.assigned_to || thread.assigned_to === user.id;
    return true;
  }
  function supportComplaintView(c) { const v = complaintView(c); return v ? { id: v.id, orderId: v.order_id, reporterId: v.reporter_id, againstId: v.against_id, category: v.category, details: v.details, status: v.status, assignedTo: v.assigned_to || null, slaDueAt: v.slaDueAt, firstResponseAt: v.firstResponseAt, slaState: v.slaState, createdAt: v.created_at, updatedAt: v.updated_at } : null; }
  const CAPTAIN_DOCUMENT_MAX_RETAINED = 24;
  const CAPTAIN_DOCUMENT_MAX_RETAINED_BYTES = 16_000_000;
  function captainDocumentImageDimensions(bytes, mimeType) {
    const u16be = (o) => (bytes[o] << 8) | bytes[o + 1];
    const u32be = (o) => ((bytes[o] << 24) >>> 0) + (bytes[o + 1] << 16) + (bytes[o + 2] << 8) + bytes[o + 3];
    const u24le = (o) => bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16);
    const u16le = (o) => bytes[o] | (bytes[o + 1] << 8);
    if (mimeType === 'image/png') {
      // Structural PNG validation without a decoder dependency: signature,
      // a leading 13-byte IHDR, sane dimensions, and an IEND trailer.
      if (bytes.length < 45 || u32be(8) !== 13 || bytes.subarray(12, 16).toString() !== 'IHDR'
        || !bytes.subarray(bytes.length - 12).equals(Buffer.from([0,0,0,0,73,69,78,68,174,66,96,130]))) return null;
      return { width: u32be(16), height: u32be(20) };
    }
    if (mimeType === 'image/jpeg') {
      if (bytes.length < 4 || bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) return null;
      let offset = 2;
      while (offset + 9 < bytes.length) {
        if (bytes[offset] !== 0xff) return null;
        let marker = bytes[offset + 1];
        while (marker === 0xff && offset + 2 < bytes.length) { offset += 1; marker = bytes[offset + 1]; }
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue; }
        if (offset + 4 > bytes.length) return null;
        const length = u16be(offset + 2);
        if (length < 2 || offset + 2 + length > bytes.length) return null;
        if ([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)) {
          if (length < 7) return null;
          return { width: u16be(offset + 7), height: u16be(offset + 5) };
        }
        if (marker === 0xda) return null; // scan data before any frame header
        offset += 2 + length;
      }
      return null;
    }
    if (mimeType === 'image/webp') {
      if (bytes.length < 21) return null;
      const riffSize = bytes[4] | (bytes[5] << 8) | (bytes[6] << 16) | (bytes[7] << 24);
      if (riffSize + 8 !== bytes.length) return null;
      const chunk = bytes.subarray(12, 16).toString();
      if (chunk === 'VP8X' && bytes.length >= 30) return { width: u24le(24) + 1, height: u24le(27) + 1 };
      if (chunk === 'VP8L' && bytes.length >= 25 && bytes[20] === 0x2f) {
        const bits = bytes[21] | (bytes[22] << 8) | (bytes[23] << 16) | (bytes[24] << 24);
        return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
      }
      if (chunk === 'VP8 ' && bytes.length >= 30 && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
        return { width: u16le(26) & 0x3fff, height: u16le(28) & 0x3fff };
      }
      return null;
    }
    return null;
  }
  // One raster-image content validator for captain documents AND purchase
  // invoices: declared type must be JPEG/PNG/WebP, base64 must be strict
  // and canonical, magic bytes must match the declared type, and the
  // container structure/dimensions must parse with no trailing payload
  // (HTML/SVG renamed to .png and polyglots fail here, never stored).
  function validateRasterImageDataUrl(dataUrl, { minWidth = 1, minHeight = 1, label = 'الصورة' } = {}) {
    const match = String(dataUrl || '').match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/);
    if (!match || match[2].length % 4 !== 0) {
      throw httpError(422, `${label} غير صالحة؛ ارفع صورة JPG أو PNG أو WebP حقيقية`, 'invalid_image');
    }
    const bytes = Buffer.from(match[2], 'base64');
    if (!bytes.length || bytes.toString('base64') !== match[2]) {
      throw httpError(422, `${label} غير صالحة؛ ارفع صورة JPG أو PNG أو WebP حقيقية`, 'invalid_image');
    }
    if (bytes.length > 2_000_000) throw httpError(413, `${label} أكبر من 2 ميجا. اختار صورة أصغر.`, 'image_too_large');
    const magicOk = (match[1]==='image/jpeg' && bytes[0]===0xff && bytes[1]===0xd8)
      || (match[1]==='image/png' && bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))
      || (match[1]==='image/webp' && bytes.subarray(0,4).toString()==='RIFF' && bytes.subarray(8,12).toString()==='WEBP');
    if (!magicOk) throw httpError(422, `محتوى ${label} لا يطابق نوعها؛ ارفع صورة JPG أو PNG أو WebP حقيقية`, 'invalid_image');
    const dimensions = captainDocumentImageDimensions(bytes, match[1]);
    if (!dimensions || dimensions.width < minWidth || dimensions.height < minHeight
      || dimensions.width > 8000 || dimensions.height > 8000
      || dimensions.width * dimensions.height > 20_000_000) {
      throw httpError(422, `${label} غير صالحة أو أبعادها صغيرة؛ ارفع صورة واضحة لا تقل عن ${minWidth}×${minHeight}`, 'invalid_image');
    }
    const sanitized = domain.sanitizeRasterImageBytes(bytes, match[1]);
    if (!sanitized) throw httpError(422, `${label} غير صالحة أو بنيتها غير مكتملة؛ ارفع صورة JPG أو PNG أو WebP حقيقية`, 'invalid_image');
    const cleanBytes = Buffer.from(sanitized);
    return { bytes: cleanBytes, mimeType: match[1], width: dimensions.width, height: dimensions.height,
      dataUrl: `data:${match[1]};base64,${cleanBytes.toString('base64')}` };
  }
  function validateCaptainDocument(body) {
    const type = String(body.documentType || '');
    if (!domain.CAPTAIN_ALL_DOCUMENT_TYPES.includes(type)) throw httpError(422, 'نوع المستند غير صحيح', 'captain_document_type_invalid');
    const dataUrl = String(body.dataUrl || '');
    let image;
    try {
      image = validateRasterImageDataUrl(dataUrl, { minWidth: 300, minHeight: 200, label: 'صورة المستند' });
    } catch (error) {
      // Preserve the document-specific error codes the UI/tests rely on.
      if (error.status === 413) error.code = 'captain_document_too_large';
      else if (!/^data:image\/(?:jpeg|png|webp);base64,/.test(dataUrl)) error.code = 'captain_document_file_type_invalid';
      else error.code = 'invalid_document_image';
      throw error;
    }
    const { bytes } = image;
    const extension = image.mimeType === 'image/jpeg' ? 'jpg' : image.mimeType.split('/')[1];
    return { type, dataUrl: image.dataUrl, mimeType: image.mimeType, sizeBytes: bytes.length,
      width: image.width, height: image.height,
      // The original filename can carry a person's name; store only a
      // generic type-based name. Bytes/hash/size are post-sanitization.
      fileName: `${type}.${extension}`,
      sha256: crypto.createHash('sha256').update(bytes).digest('hex') };
  }
  function captainDocumentDuplicateError(existing, type) {
    let message;
    if (existing.document_type !== type) {
      message = 'الصورة دي مرفوعة بالفعل لمستند تاني؛ كل مستند لازم له صورته الخاصة.';
    } else if (existing.status === 'rejected') {
      message = `المستند ده مرفوع بالفعل واترفض${existing.review_note ? `: ${existing.review_note}` : ''}. اختار صورة مختلفة أوضح.`;
    } else if (existing.status === 'approved') {
      message = 'المستند ده مرفوع بالفعل ومقبول؛ ما اترفعش تاني واعتمادك زي ما هو.';
    } else if (existing.status === 'pending') {
      message = 'المستند ده مرفوع بالفعل وقيد المراجعة؛ ما اترفعش تاني.';
    } else {
      message = 'المستند ده مرفوع بالفعل؛ ما اترفعش تاني.';
    }
    const e = httpError(409, message, 'captain_document_duplicate');
    e.documentStatus = existing.status;
    e.documentType = existing.document_type;
    return e;
  }
  const captainDocumentUploadsEnabled = () => options.captainDocumentUploadsEnabled === true || process.env.CAPTAIN_DOCUMENT_UPLOADS_ENABLED === '1';
  const captainDocumentView = (d) => d ? ({ id:d.id,captainId:d.captain_id,documentType:d.document_type,fileName:d.file_name,mimeType:d.mime_type,sizeBytes:d.size_bytes,sha256:d.sha256,status:d.status,reviewNote:d.review_note,reviewedBy:d.reviewed_by,reviewedAt:d.reviewed_at,expiresAt:d.expires_at||null,supersededAt:d.superseded_at||null,imageWidth:d.image_width||null,imageHeight:d.image_height||null,imageDestroyedAt:d.image_destroyed_at||null,imageDestroyedReason:d.image_destroyed_reason||null,uploadedBy:d.uploaded_by||null,submissionSource:d.submission_source||'captain',duplicateAcrossAccounts:Boolean(d.duplicate_across_accounts),createdAt:d.created_at,updatedAt:d.updated_at }) : null;
  function requiredCaptainDocuments(vehicleType) {
    // Every ride vehicle needs identity, driving and vehicle licensing plus
    // a vehicle photo. Unknown vehicle is fail-closed with the same full set.
    const vehicle = normalizeCaptainVehicle(vehicleType);
    const byVehicle = {
      taxi: domain.CAPTAIN_DOCUMENT_TYPES,
      private_car: domain.CAPTAIN_DOCUMENT_TYPES,
      microbus: domain.CAPTAIN_DOCUMENT_TYPES,
      motorcycle: domain.CAPTAIN_DOCUMENT_TYPES,
    };
    return [...(byVehicle[vehicle] || domain.CAPTAIN_DOCUMENT_TYPES)];
  }
  // A legacy national_id row/upload counts as the required front, so it
  // resets verification on upload/delete/expiry exactly like the front.
  function isRequiredCaptainDocumentType(vehicleType, type) {
    const canonical = domain.CAPTAIN_LEGACY_DOCUMENT_ALIASES[type] || type;
    return requiredCaptainDocuments(vehicleType).includes(canonical);
  }
  // Event-driven image destruction (no invented day-count retention):
  // a superseded or expired document's image is destroyed as soon as the
  // transition is observed; only metadata + an audit record without any
  // image content remain. Idempotent: already-destroyed rows are skipped.
  function destroyCaptainDocumentImages(captainId = null) {
    const rows = captainId
      ? all("SELECT id,captain_id,document_type,status,size_bytes FROM captain_documents WHERE captain_id=? AND status IN ('superseded','expired') AND data_url<>''", captainId)
      : all("SELECT id,captain_id,document_type,status,size_bytes FROM captain_documents WHERE status IN ('superseded','expired') AND data_url<>''");
    let destroyed = 0;
    for (const doc of rows) {
      const stamp = nowIso();
      const changed = run(`UPDATE captain_documents SET data_url='',file_name=NULL,sha256='',size_bytes=0,
        image_destroyed_at=?,image_destroyed_reason=?,updated_at=?
        WHERE id=? AND status IN ('superseded','expired') AND data_url<>''`, stamp, doc.status, stamp, doc.id);
      if (!changed.changes) continue;
      destroyed += 1;
      audit(null, 'captain_document', doc.id, 'image_destroyed',
        { captainId: doc.captain_id, documentType: doc.document_type, previousStatus: doc.status, reason: doc.status, sizeBytes: doc.size_bytes });
    }
    return destroyed;
  }
  function expireCaptainDocuments(captainId = null) {
    const now = nowIso();
    const rows = captainId
      ? all("SELECT * FROM captain_documents WHERE captain_id=? AND status IN ('pending','approved') AND expires_at IS NOT NULL AND expires_at<=?", captainId, now)
      : all("SELECT * FROM captain_documents WHERE status IN ('pending','approved') AND expires_at IS NOT NULL AND expires_at<=?", now);
    for (const doc of rows) {
      const changed = run("UPDATE captain_documents SET status='expired',updated_at=? WHERE id=? AND status IN ('pending','approved')", now, doc.id);
      if (!changed.changes) continue;
      audit(null, 'captain_document', doc.id, 'expired', { captainId: doc.captain_id, documentType: doc.document_type, expiresAt: doc.expires_at });
      const captain = one('SELECT verification_status,vehicle_type FROM users WHERE id=?', doc.captain_id);
      const requiredDocument = captain && isRequiredCaptainDocumentType(captain.vehicle_type, doc.document_type);
      if (requiredDocument && captain?.verification_status === 'verified') {
        run("UPDATE users SET verification_status='pending',verification_note=?,verification_reviewed_at=NULL,verification_reviewed_by=NULL WHERE id=? AND verification_status='verified'",
          'انتهت صلاحية مستند تحقق مطلوب؛ ارفع نسخة حديثة للمراجعة', doc.captain_id);
        invalidatePendingCaptainOffers(doc.captain_id);
      }
      notify(doc.captain_id, 'انتهت صلاحية مستند التحقق', requiredDocument
        ? 'ارفع نسخة حديثة من المستند المنتهي حتى تكتمل مراجعة حسابك.'
        : 'انتهت صلاحية مستند اختياري؛ اعتماد حسابك لم يتغير، ويمكنك رفع نسخة حديثة وقت ما تحب.');
    }
    destroyCaptainDocumentImages(captainId);
    return rows.length;
  }
  function captainDocumentState(captain) {
    expireCaptainDocuments(captain.id);
    const required = requiredCaptainDocuments(captain.vehicle_type);
    const rows = all('SELECT * FROM captain_documents WHERE captain_id=? ORDER BY created_at DESC,id DESC', captain.id);
    const current = {};
    for (const row of rows) if (row.status !== 'superseded' && !current[row.document_type]) current[row.document_type] = row;
    // Legacy national_id counts as the front only while no explicit front
    // row exists; an explicit front (pending/rejected/expired) takes over.
    const effective = { ...current };
    for (const [legacy, canonical] of Object.entries(domain.CAPTAIN_LEGACY_DOCUMENT_ALIASES)) {
      if (!effective[canonical] && current[legacy]) effective[canonical] = current[legacy];
    }
    const missing = required.filter((type) => effective[type]?.status !== 'approved');
    const optional = [...domain.CAPTAIN_OPTIONAL_DOCUMENT_TYPES];
    return { required, optional, current, missing, complete: missing.length === 0,
      statuses: Object.fromEntries(required.map((type) => [type, effective[type]?.status || 'missing'])),
      optionalStatuses: Object.fromEntries(optional.map((type) => [type, current[type]?.status || 'missing'])) };
  }
  function assertCaptainDocumentsApproved(captain) {
    const state = captainDocumentState(captain);
    if (!state.complete) {
      const e = httpError(409, 'لا يمكن اعتماد الكابتن قبل قبول كل مستندات التحقق المطلوبة وعدم انتهاء صلاحيتها');
      e.code = 'captain_documents_incomplete'; e.missingDocuments = state.missing; e.documentStatuses = state.statuses;
      throw e;
    }
    return state;
  }
  // Atomic guard for the verify UPDATE itself: every required document's
  // CURRENT row (latest non-superseded; legacy national_id only while no
  // explicit front exists) must be approved and unexpired at the instant
  // of the update, so a replacement landing between the pre-check and the
  // update can never produce verified-with-pending (Node/Worker parity).
  function captainDocumentsApprovedCondition(captain, now) {
    const params = [];
    const currentApproved = (type, tag) => {
      params.push(type, now);
      return `EXISTS (SELECT 1 FROM captain_documents ${tag}
        WHERE ${tag}.captain_id=users.id AND ${tag}.document_type=?
          AND ${tag}.status='approved'
          AND (${tag}.expires_at IS NULL OR ${tag}.expires_at>?)
          AND NOT EXISTS (SELECT 1 FROM captain_documents ${tag}n
            WHERE ${tag}n.captain_id=${tag}.captain_id
              AND ${tag}n.document_type=${tag}.document_type
              AND ${tag}n.status<>'superseded'
              AND (${tag}n.created_at>${tag}.created_at
                OR (${tag}n.created_at=${tag}.created_at AND ${tag}n.id>${tag}.id))))`;
    };
    const parts = requiredCaptainDocuments(captain.vehicle_type).map((type, i) => {
      const legacy = Object.keys(domain.CAPTAIN_LEGACY_DOCUMENT_ALIASES)
        .find((key) => domain.CAPTAIN_LEGACY_DOCUMENT_ALIASES[key] === type);
      if (!legacy) return currentApproved(type, `d${i}`);
      const explicit = currentApproved(type, `d${i}`);
      params.push(type);
      const noExplicit = `NOT EXISTS (SELECT 1 FROM captain_documents x${i}
        WHERE x${i}.captain_id=users.id AND x${i}.document_type=?
          AND x${i}.status<>'superseded')`;
      return `(${explicit} OR (${noExplicit} AND ${currentApproved(legacy, `l${i}`)}))`;
    });
    return { sql: parts.join(' AND '), params };
  }
  // Activity-rank history: recorded when the captain's activity level
  // CHANGES after a completed order. Tracking starts at this feature's
  // deployment (migration 0043): the first completion afterwards records
  // the then-current level as the baseline row, and nothing is backfilled
  // for earlier orders. The insert is one atomic statement gated on the
  // latest recorded level, and order_id is UNIQUE, so a completion retry
  // or repair can never double-record.
  function recordCaptainRankHistory(captainId, orderId) {
    const rank = domain.activityRank(userStats(captainId, 'captain'), 'captain');
    run(`INSERT OR IGNORE INTO rank_history(id,captain_id,order_id,level,level_index,weighted_orders,created_at)
      SELECT ?,?,?,?, ?,?,?
      WHERE COALESCE((SELECT level_index FROM rank_history WHERE captain_id=?
        ORDER BY created_at DESC,id DESC LIMIT 1), -1) <> ?`,
      id('rank'), captainId, orderId, rank.level, rank.levelIndex, rank.weightedOrders, nowIso(),
      captainId, rank.levelIndex);
  }
  // Public captain profile: strict allowlist DTO. First name only; the
  // profile photo leaves only when the owner set visibility='public' AND
  // the profile_photo document is approved (and unexpired); ratings are
  // the revealed ones only (both rated, or the 7-day blind window passed)
  // with no rater identity; the average follows the existing fairness
  // rule (hidden below RATING_DISPLAY_MIN_COUNT visible ratings).
  // Completed-order periods are Africa/Cairo: monthly = calendar month
  // to date, weekly = last 7 Cairo days (same periods as earnings).
  function publicCaptainProfile(captain) {
    const stats = userStats(captain.id, 'captain');
    const rank = domain.activityRank(stats, 'captain');
    const periods = domain.cairoEarningsPeriods();
    const moment = 'COALESCE(completed_at, updated_at)';
    const counts = one(`SELECT COUNT(*) total,
        COALESCE(SUM(CASE WHEN ${moment}>=? THEN 1 ELSE 0 END),0) monthly,
        COALESCE(SUM(CASE WHEN ${moment}>=? THEN 1 ELSE 0 END),0) weekly
      FROM orders WHERE captain_id=? AND status='completed'`,
      periods.monthFrom, periods.last7DaysFrom, captain.id);
    const photo = captain.profile_photo_visibility === 'public'
      ? one(`SELECT data_url FROM captain_documents
          WHERE captain_id=? AND document_type='profile_photo' AND status='approved'
            AND data_url<>'' AND (expires_at IS NULL OR expires_at>?)
          ORDER BY created_at DESC,id DESC LIMIT 1`, captain.id, nowIso())
      : null;
    const visibleRating = `FROM ratings r JOIN orders o ON o.id=r.order_id
      WHERE r.ratee_id=? AND o.captain_id=r.ratee_id AND o.status='completed'
        AND ((SELECT COUNT(*) FROM ratings pair WHERE pair.order_id=r.order_id) >= 2
          OR datetime(COALESCE(o.completed_at,o.updated_at,o.created_at), '+7 days') <= datetime(?))`;
    const ratingAgg = one(`SELECT COUNT(*) c, AVG(r.stars) avg ${visibleRating}`, captain.id, nowIso());
    const ratings = all(`SELECT r.stars, r.tags, r.comment, r.created_at ${visibleRating}
      ORDER BY r.created_at DESC, r.id DESC LIMIT 20`, captain.id, nowIso())
      .map((row) => {
        let tags = [];
        try { tags = JSON.parse(row.tags || '[]'); } catch { tags = []; }
        return { stars: row.stars,
          tags: (Array.isArray(tags) ? tags : []).filter((tag) => domain.RATING_ALLOWED_TAGS.includes(tag)),
          comment: row.comment || null, createdAt: row.created_at };
      });
    const history = one(`SELECT MAX(level_index) max_level,
        (SELECT COUNT(*) FROM rank_history h2 WHERE h2.captain_id=rank_history.captain_id
          AND h2.level_index=(SELECT MAX(level_index) FROM rank_history h3 WHERE h3.captain_id=rank_history.captain_id)) reached
      FROM rank_history WHERE captain_id=?`, captain.id);
    const highestLevel = history?.max_level === null || history?.max_level === undefined
      ? null : domain.ACTIVITY_RANK_LEVELS.captain[history.max_level] || null;
    return {
      id: captain.id,
      firstName: domain.publicOfferCaptainName(captain.name),
      profilePhotoDataUrl: photo?.data_url || null,
      avatar3dId: captain.avatar3d_id || null,
      activityRank: { level: rank.level, label: rank.label, levelIndex: rank.levelIndex,
        completedOrders: rank.completedOrders, progressPercent: rank.progressPercent,
        nextLevel: rank.nextLevel, ordersToNextLevel: rank.ordersToNextLevel },
      completedOrders: { total: counts.total || 0, monthly: counts.monthly || 0, weekly: counts.weekly || 0 },
      rating: { averageRating: (ratingAgg.c || 0) >= domain.RATING_DISPLAY_MIN_COUNT
          ? Math.round(Number(ratingAgg.avg || 0) * 100) / 100 : null,
        ratingsCount: ratingAgg.c || 0 },
      ratings,
      highestActivityRank: highestLevel ? { level: highestLevel.key, label: highestLevel.label,
        levelIndex: history.max_level, reachedCount: history.reached || 0 } : null,
      timezone: 'Africa/Cairo',
    };
  }
  function publicUser(user, options = {}) {
    if (!user) return null;
    const accountBaseRole = baseRole(user);
    const activeRole = effectiveRole(user);
    const granted = switchableRoles(user);
    const statsRole = options.roleOverride || (['customer','captain'].includes(activeRole) ? activeRole : (['customer','captain'].includes(accountBaseRole) ? accountBaseRole : 'customer'));
    const stats = userStats(user.id, statsRole);
    const trust = trustForUser({ ...user, role: statsRole }, stats, options.trustAudience || 'private');
    return {
      id: user.id, role: options.roleOverride || activeRole, baseRole: accountBaseRole, activeRole,
      multiRoleEnabled: granted.length > 1, grantedRoles: granted, grantedRoleExpiries: activeRoleGrantExpiries(user, granted), name: user.name,
      phone: String(user.phone || '').startsWith('google:') ? '' : user.phone,
      phoneMasked: domain.maskPhone(user.phone),
      accountSections: domain.accountSectionsForRole(options.roleOverride || activeRole),
      needsPhone: String(user.phone || '').startsWith('google:'),
      phoneVerified: Boolean(user.phone_verified_at),
      phoneVerificationStatus: user.phone_verification_status || 'unverified',
      phoneVerifiedAt: user.phone_verified_at || null,
      authProvider: one("SELECT provider FROM auth_identities WHERE user_id=?", user.id)?.provider || 'password',
      email: user.email,
      status: user.status, verificationStatus: user.verification_status, verificationNote: user.verification_note || null, verificationDocumentReference: user.verification_document_reference || null, verificationReviewedAt: user.verification_reviewed_at || null,
      vehicleType: user.vehicle_type, vehiclePlate: user.vehicle_plate,
      gender: user.gender || null, needsGender: !validGender(user.gender),
      orderSuspension: orderSuspension(user),
      referralCode: user.referral_code, feeExemptOrders: feeExemptOrdersTotal(user), fareCreditBalance: user.fare_credit_balance || 0,
      captainDebt: switchableRoles(user).includes('captain') ? captainDebtView(user.id) : null,
      customerFreeFeeOrdersRemaining: Math.max(0, domain.CUSTOMER_FREE_FEE_ORDERS - customerCompletedOrders(user.id)), consent: consentState({ ...user, role: activeRole }), captainDocumentUploadsEnabled: captainDocumentUploadsEnabled(),
      createdAt: user.created_at, stats: options.trustAudience === 'counterparty' ? domain.publicTrustStats(stats) : stats, trust, activityRank: domain.activityRank(stats, statsRole),
      rankingScore: statsRole === 'captain' ? domain.captainScore(stats) : trust.score,
      rankingEligible: statsRole === 'captain' && (stats.effectiveCompletedOrders ?? stats.completedOrders) >= domain.RANKING_MIN_COMPLETED,
      notificationPreferences: domain.normalizeNotificationPreferences(user.notification_preferences),
      profilePhotoVisibility: domain.PROFILE_PHOTO_VISIBILITIES.includes(user.profile_photo_visibility) ? user.profile_photo_visibility : 'hidden',
      avatar3dId: user.avatar3d_id || null,
      capabilities: capabilitiesFor({ ...user, role: activeRole }), banUntil: user.ban_until || null, banReason: user.ban_reason || null, closedAt: user.closed_at || null, forceProfileCompletion: Boolean(user.force_profile_completion),
    };
  }

  function couponView(c) { return c ? { id:c.id, code:c.code, title:c.title, audience:c.audience, rewardType:c.reward_type, amount:c.amount, maxRedemptions:c.max_redemptions, perUserLimit:c.per_user_limit, startsAt:c.starts_at, expiresAt:c.expires_at, active:Boolean(c.active), redemptionCount:c.redemption_count, createdBy:c.created_by, createdAt:c.created_at, updatedAt:c.updated_at } : null; }
  function couponInput(body, existing = {}) {
    const code = String(body.code ?? existing.code ?? '').trim().toUpperCase();
    const title = String(body.title ?? existing.title ?? '').trim();
    const audience = String(body.audience ?? existing.audience ?? 'both');
    const rewardType = String(body.rewardType ?? body.reward_type ?? existing.reward_type ?? '');
    const strictNum = (v) => (typeof v === 'number' ? v
      : (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim()) ? Number(v.trim()) : NaN));
    const amount = strictNum(body.amount ?? existing.amount);
    const maxRedemptions = body.maxRedemptions === undefined && body.max_redemptions === undefined ? (existing.max_redemptions ?? null) : (body.maxRedemptions ?? body.max_redemptions);
    const perUserLimit = strictNum(body.perUserLimit ?? body.per_user_limit ?? existing.per_user_limit ?? 1);
    const startsAtRaw = body.startsAt ?? body.starts_at ?? existing.starts_at ?? null;
    const expiresAtRaw = body.expiresAt ?? body.expires_at ?? existing.expires_at ?? null;
    // Coupon windows are instants, stored normalized to UTC ISO. Offset or
    // legacy local strings must never reach SQL string comparisons, where
    // they would disagree with the JS instant check (Worker redeem guard).
    const couponDate = (value) => {
      if (value === null || value === '') return null;
      if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
        throw httpError(422, 'تاريخ الكوبون غير صحيح', 'coupon_date_invalid');
      }
      return new Date(Date.parse(value)).toISOString();
    };
    const startsAt = couponDate(startsAtRaw);
    const expiresAt = couponDate(expiresAtRaw);
    if (body.active !== undefined && ![true, false, 0, 1].includes(body.active)) {
      throw httpError(422, 'حالة الكوبون غير صحيحة', 'coupon_active_invalid');
    }
    const active = body.active === undefined ? (existing.active ?? 1) : (body.active ? 1 : 0);
    if (!/^[A-Z0-9][A-Z0-9_-]{2,39}$/.test(code)) throw httpError(422, 'كود الكوبون من 3 إلى 40 حرفًا أو رقمًا');
    if (title.length < 2 || title.length > 120) throw httpError(422, 'اكتب عنوانًا واضحًا للكوبون');
    if (!['customer','captain','both'].includes(audience)) throw httpError(422, 'جمهور الكوبون غير صحيح');
    if (!['fee_exempt_orders','negotiation_points','fare_credit'].includes(rewardType)) throw httpError(422, 'نوع مكافأة الكوبون غير صحيح');
    // A reward must be spendable by its named audience: fare credit is
    // customer money, while fee exemptions and negotiation points are
    // captain tools. "both" stays available for multi-role accounts,
    // and redeem below refuses the unusable active mode. A legacy
    // mismatched row can still be toggled off without touching these
    // fields; changing either field into a mismatch is refused.
    const rewardAudienceTouched = body.audience !== undefined || body.rewardType !== undefined || body.reward_type !== undefined;
    if ((!existing.id || rewardAudienceTouched)
      && ((rewardType === 'fare_credit' && audience === 'captain')
        || (rewardType !== 'fare_credit' && audience === 'customer'))) {
      throw httpError(422, 'اختر جمهورًا يقدر يستخدم المكافأة: رصيد الأجرة للعملاء، والإعفاء والنقاط للكباتن', 'coupon_reward_audience_mismatch');
    }
    if (!Number.isFinite(amount) || amount <= 0 || (rewardType === 'fare_credit' && domain.money(amount) <= 0) || amount > (rewardType === 'fare_credit' ? FINANCIAL_SINGLE_ACTOR_CAP_EGP : 100) || (rewardType !== 'fare_credit' && !Number.isInteger(amount))) throw httpError(422, 'قيمة مكافأة الكوبون غير صحيحة');
    if (maxRedemptions !== null && maxRedemptions !== '' && (!Number.isInteger(strictNum(maxRedemptions)) || strictNum(maxRedemptions) < 1 || strictNum(maxRedemptions) > 100000)) throw httpError(422, 'الحد الأقصى للاستخدام غير صحيح');
    if (!Number.isInteger(perUserLimit) || perUserLimit < 1 || perUserLimit > 10) throw httpError(422, 'حد الاستخدام لكل حساب غير صحيح');
    if (startsAt && expiresAt && Date.parse(expiresAt) <= Date.parse(startsAt)) throw httpError(422, 'انتهاء الكوبون لازم يكون بعد بدايته');
    return { code, title, audience, rewardType, amount: rewardType === 'fare_credit' ? domain.money(amount) : amount, maxRedemptions: maxRedemptions === '' || maxRedemptions === null ? null : strictNum(maxRedemptions), perUserLimit, startsAt: startsAt || null, expiresAt: expiresAt || null, active };
  }
  function myCoupons(userId) {
    const u = one('SELECT id, fare_credit_balance, fee_exempt_orders FROM users WHERE id=?', userId);
    return { fareCreditBalance: u?.fare_credit_balance || 0, feeExemptOrders: feeExemptOrdersTotal(u),
      redemptions: all(`SELECT r.id,r.reward_type,r.amount,r.created_at,c.code,c.title FROM coupon_redemptions r JOIN coupons c ON c.id=r.coupon_id WHERE r.user_id=? ORDER BY r.created_at DESC LIMIT 100`, userId)
        .map((r) => ({ id:r.id, code:r.code, title:r.title, rewardType:r.reward_type, amount:r.amount, createdAt:r.created_at })) };
  }
  // Aggregate-only referral status for the code owner: counts by stage,
  // never the invited captain's name, phone, earnings or order count.
  function myReferralSummary(userId) {
    const invited = one('SELECT COUNT(*) c FROM users WHERE referred_by=?', userId).c;
    const rows = all(`SELECT status, risk_review_status, COUNT(*) c FROM referral_rewards
      WHERE referrer_id=? GROUP BY status, risk_review_status`, userId);
    let granted = 0, inReview = 0, rejected = 0;
    for (const r of rows) {
      if (r.status === 'granted') granted += r.c;
      else if (r.risk_review_status === 'pending_review') inReview += r.c;
      else if (r.risk_review_status === 'rejected') rejected += r.c;
    }
    return { invited, awaiting: Math.max(0, invited - granted - inReview - rejected),
      inReview, granted, rejected, exemptOrders: domain.REFERRAL_EXEMPT_ORDERS };
  }
  // Fee-relief options the captain actually holds right now. The preview
  // and completion share this shape: counter/orders are consumable full
  // exemptions, time is full but not consumable, percent/fixed reduce the
  // standard fee without consuming an exempt order. No grant id/reason is
  // exposed to the captain surface.
  function feeReliefOptions(captainId, stamp = nowIso()) {
    const options = [];
    const dailyFree = captainDailyFreeView(captainId, new Date(stamp));
    if (dailyFree.remainingToday > 0) {
      options.push({ source: 'daily_free', kind: 'daily_free', amount: null,
        ordersRemaining: dailyFree.remainingToday, expiresAt: null, consumable: false });
    }
    const captain = one('SELECT fee_exempt_orders FROM users WHERE id=?', captainId);
    if (Number(captain?.fee_exempt_orders || 0) > 0) {
      options.push({ source: 'counter', kind: 'counter', amount: null,
        ordersRemaining: Number(captain.fee_exempt_orders), expiresAt: null, consumable: true });
    }
    for (const grant of all(`SELECT * FROM fee_exemptions WHERE user_id=? AND status='active'
        AND (starts_at IS NULL OR starts_at<=?) AND (expires_at IS NULL OR expires_at>?)
        AND (kind<>'orders' OR orders_remaining>0) ORDER BY created_at ASC, id ASC`,
      captainId, stamp, stamp)) {
      options.push({ source: 'grant', kind: grant.kind, amount: grant.amount,
        ordersRemaining: grant.kind === 'orders' ? grant.orders_remaining : null,
        expiresAt: grant.expires_at || null, consumable: grant.kind === 'orders',
        createdAt: grant.created_at });
    }
    return options;
  }
  function chargedFeeForRelief(standardFee, option) {
    if (!option) return standardFee;
    if (['counter', 'orders', 'time', 'daily_free'].includes(option.kind)) return 0;
    if (option.kind === 'percent') {
      return domain.money(standardFee * Math.max(0, 100 - Math.min(100, Number(option.amount) || 0)) / 100);
    }
    if (option.kind === 'fixed') return domain.money(Math.max(0, standardFee - (Number(option.amount) || 0)));
    return standardFee;
  }
  // Best relief wins; on a tie a non-consumable relief (time/percent/fixed)
  // is spent before a consumable exempt order, so a fixed grant larger
  // than the fee never silently burns a full exempt order for nothing.
  function bestFeeRelief(standardFee, options) {
    if (!(standardFee > 0) || !options.length) return null;
    return [...options].sort((a, b) =>
      chargedFeeForRelief(standardFee, a) - chargedFeeForRelief(standardFee, b)
      || Number(b.kind === 'daily_free') - Number(a.kind === 'daily_free')
      || Number(a.consumable) - Number(b.consumable)
      || String(a.expiresAt || '9999').localeCompare(String(b.expiresAt || '9999'))
      || String(a.createdAt || '').localeCompare(String(b.createdAt || '')))[0];
  }
  function pointState(captainId) {
    const at = new Date();
    const dateKey = domain.cairoDateKey(at);
    const usage = one('SELECT * FROM negotiation_usage WHERE captain_id=? AND date_key=?', captainId, dateKey)
      || { free_used: 0, paid_used: 0 };
    const wallet = one('SELECT balance FROM point_wallets WHERE captain_id=?', captainId) || { balance: 0 };
    const freeRemaining = Math.max(0, domain.FREE_NEGOTIATIONS_PER_DAY - usage.free_used);
    return {
      dateKey, timezone: 'Africa/Cairo',
      freeTotal: domain.FREE_NEGOTIATIONS_PER_DAY,
      freeUsed: usage.free_used,
      freeRemaining,
      // The free allowance returns at the next Cairo midnight, DST-safe.
      freeResetsAt: domain.cairoPeriodBuckets('daily', null, at, 1).buckets[0].to,
      paidUsedToday: usage.paid_used, paidBalance: wallet.balance,
      heldPoints: Number(one('SELECT COALESCE(SUM(held_points),0) total FROM point_purchases WHERE captain_id=? AND held_points>0', captainId)?.total || 0),
      extraPointPrice: domain.EXTRA_NEGOTIATION_PRICE,
      // Exact cost of the NEXT negotiation, stated before sending: a free
      // attempt, one already-paid point from the wallet (no new charge),
      // or unavailable until the reset / a purchase.
      nextNegotiationCost: freeRemaining > 0
        ? { kind: 'free', points: 1, moneyNow: 0 }
        : wallet.balance > 0
          ? { kind: 'paid', points: 1, moneyNow: 0, pointPrice: domain.EXTRA_NEGOTIATION_PRICE }
          : { kind: 'unavailable', points: 1, moneyNow: 0, pointPrice: domain.EXTRA_NEGOTIATION_PRICE },
      feeRelief: { options: feeReliefOptions(captainId) },
    };
  }
  // Lazy, truthful expiry: only a stored server expiry can expire an
  // offer. Legacy offers without expires_at are never given an invented
  // deadline. Expiring the last pending offer returns an open order to
  // published; remaining negotiations keep the negotiating state.
  function expirePendingOffers(orderId = null) {
    const stamp = nowIso();
    // Capture the exact offers first so expiry can be announced to BOTH
    // parties once, inside the same transaction as the status change.
    // The global run is capped; the next minute continues the rest.
    const expiring = orderId
      ? all(`SELECT offers.id, offers.order_id, offers.captain_id, offers.fare, orders.customer_id
          FROM offers JOIN orders ON orders.id=offers.order_id
          WHERE offers.order_id=? AND offers.status='pending'
            AND offers.expires_at IS NOT NULL AND offers.expires_at<=?
          ORDER BY offers.expires_at ASC, offers.id ASC`, orderId, stamp)
      : all(`SELECT offers.id, offers.order_id, offers.captain_id, offers.fare, orders.customer_id
          FROM offers JOIN orders ON orders.id=offers.order_id
          WHERE offers.status='pending'
            AND offers.expires_at IS NOT NULL AND offers.expires_at<=?
          ORDER BY offers.expires_at ASC, offers.id ASC LIMIT 500`, stamp);
    if (!expiring.length) return 0;
    return tx(() => {
      let changed = 0;
      const affectedOrderIds = new Set();
      for (const offer of expiring) {
        const result = run(`UPDATE offers SET status='expired', updated_at=?
          WHERE id=? AND status='pending' AND expires_at IS NOT NULL AND expires_at<=?`,
          stamp, offer.id, stamp);
        if (!result.changes) continue;
        changed += result.changes;
        affectedOrderIds.add(offer.order_id);
        notify(offer.customer_id, 'انتهى عرض كابتن',
          `عرض الأجرة ${offer.fare} جنيهًا انتهى. اختار عرضًا تاني أو استنى عرض جديد.`,
          offer.order_id);
        notify(offer.captain_id, 'انتهى عرضك',
          `عرضك بأجرة ${offer.fare} جنيهًا انتهى. ما اتبعتش عرض جديد تلقائيًا؛ لو الطلب لسه مفتوح تقدر تبعت بنفسك.`,
          offer.order_id);
      }
      for (const affectedOrderId of affectedOrderIds) {
        const remaining = one(`SELECT COUNT(*) pending,
          COALESCE(SUM(CASE WHEN kind='negotiate' THEN 1 ELSE 0 END),0) negotiating
          FROM offers WHERE order_id=? AND status='pending'`, affectedOrderId);
        const nextStatus = !remaining.pending ? 'published'
          : remaining.negotiating ? 'negotiating' : 'offers_available';
        run(`UPDATE orders SET status=?, updated_at=? WHERE id=?
          AND status IN ('published','offers_available','negotiating','awaiting_customer_approval')`,
          nextStatus, stamp, affectedOrderId);
      }
      return changed;
    });
  }
  function expireOffersAndCodes() {
    const expiredOffers = expirePendingOffers();
    const codes = run(`UPDATE delivery_confirmation_codes SET status='expired', updated_at=?
      WHERE rowid IN (SELECT rowid FROM delivery_confirmation_codes
        WHERE status='active' AND expires_at<=? LIMIT 500)`, nowIso(), nowIso());
    return { expiredOffers, expiredDeliveryCodes: codes.changes };
  }
  function offerView(offer, viewer = null, order = null, prefetched = null) {
    const captain = prefetched ? (prefetched.users.get(offer.captain_id) || null)
      : one('SELECT * FROM users WHERE id=?', offer.captain_id);
    const fee = domain.feeForFare(offer.fare, prefetched ? prefetched.feeTiers : feeTiers());
    const status = domain.isOfferExpired(
      { status: offer.status, expiresAt: offer.expires_at },
    ) ? 'expired' : offer.status;
    // Before selection the customer compares fare, vehicle, rating and
    // trust only: first name, no plate, phone or address. The captain
    // who made the offer and staff with order access keep the full row;
    // after acceptance the selected captain is exposed via order.captain.
    const fullIdentity = Boolean(viewer && (
      viewer.id === offer.captain_id || hasCap(viewer, 'orders.view')
      || (status === 'accepted' && order && viewer.id === order.customer_id)
    ));
    // Captain economics and activity/ranking statistics are the captain's
    // own business: only the captain and orders.view staff see them. The
    // customer compares the same public fields on every offer — first
    // name, vehicle, rating/count, completed orders and public trust —
    // plus the fare and the clear customer total. Keys stay present with
    // null/false so every offer keeps one unified shape.
    const captainPrivateVisible = Boolean(viewer && (
      viewer.id === offer.captain_id || hasCap(viewer, 'orders.view')));
    const purchaseLimit = order?.type === 'purchase'
      ? Math.max(Number(order.purchase_estimate || 0),
        Number(order.approved_purchase_limit ?? 0),
        order.price_approval_status === 'approved'
          ? Number(order.actual_purchase_amount || 0) : 0)
      : 0;
    // Customer fee estimate on this offer's fare (first 3 completed
    // orders free); the final fee is fixed at completion on the actual
    // purchase amount. The captain sees what he will owe the platform.
    const customerFeeCalc = order ? domain.customerFeeForOrder(
      domain.customerFeeBase(offer.fare, purchaseLimit),
      (prefetched ? (prefetched.customerCompletedCounts.get(order.customer_id) ?? 0) : undefined)
        ?? customerCompletedOrders(order.customer_id)) : null;
    return {
      id: offer.id, orderId: offer.order_id, captainId: offer.captain_id,
      captain: captain ? (() => { const stats = prefetched ? prefetched.stats.get(`${captain.id}|captain`) : userStats(captain.id, 'captain');
        const publicStats = domain.publicTrustStats(stats);
        return {
        id: captain.id,
        name: fullIdentity ? captain.name : domain.publicOfferCaptainName(captain.name),
        vehicleType: captain.vehicle_type,
        vehiclePlate: fullIdentity ? captain.vehicle_plate : null,
        verificationStatus: captain.verification_status,
        stats: captainPrivateVisible ? publicStats : {
          completedOrders: publicStats.completedOrders,
          averageRating: publicStats.averageRating,
          ratingsCount: publicStats.ratingsCount,
        },
        trust: trustForUser(captain, stats),
        activityRank: captainPrivateVisible ? domain.activityRank(stats, 'captain') : null,
        rankingEligible: captainPrivateVisible
          && (stats.effectiveCompletedOrders ?? stats.completedOrders) >= domain.RANKING_MIN_COMPLETED,
      }; })() : null,
      kind: offer.kind, fare: offer.fare, status,
      customerPurchaseLimit: order ? purchaseLimit : null,
      customerFee: customerFeeCalc ? customerFeeCalc.fee : null,
      customerFeeBase: customerFeeCalc ? customerFeeCalc.base : null,
      customerFeeFreeApplied: customerFeeCalc ? customerFeeCalc.freeApplied : false,
      customerFeeEstimated: Boolean(customerFeeCalc),
      customerTotalBeforeFareCredit: order
        ? domain.money(purchaseLimit + Number(offer.fare || 0) + (customerFeeCalc?.fee || 0)) : null,
      platformFee: captainPrivateVisible ? fee : null,
      captainDebtDueEstimate: captainPrivateVisible && fee !== null && customerFeeCalc
        ? domain.money(fee + customerFeeCalc.fee) : null,
      captainNet: captainPrivateVisible && fee !== null
        ? domain.money(offer.fare - fee) : null,
      feeNeedsAdminConfig: captainPrivateVisible ? fee === null : null,
      createdAt: offer.created_at,
      expiresAt: offer.expires_at || null,
    };
  }
  // DB-12: reading an order never writes; expiry persists via timer +
  // mutation paths, display derives from stored expires_at.
  function orderView(order, viewer = null, prefetched = null, { includeInvoiceData = true } = {}) {
    const customer = prefetched ? (prefetched.users.get(order.customer_id) || null)
      : one('SELECT * FROM users WHERE id=?', order.customer_id);
    const captain = order.captain_id
      ? (prefetched ? (prefetched.users.get(order.captain_id) || null)
        : one('SELECT * FROM users WHERE id=?', order.captain_id)) : null;
    // Arrival order only: no distance, rating, rank or paid-priority sort.
    // A captain sees only their own offers; the customer and staff see all.
    const ordersViewCap = prefetched ? prefetched.ordersViewCap
      : Boolean(viewer && hasCap(viewer, 'orders.view'));
    const offerRows = (prefetched ? (prefetched.offersByOrder.get(order.id) || [])
      : all('SELECT * FROM offers WHERE order_id=? ORDER BY created_at ASC, id ASC', order.id))
      .filter((offer) => viewer && (
        viewer.id === order.customer_id || viewer.id === offer.captain_id
        || ordersViewCap
      ));
    const offers = offerRows.map((offer) => offerView(offer, viewer, order, prefetched));
    const customerStats = customer
      ? (prefetched ? prefetched.stats.get(`${customer.id}|customer`) : userStats(customer.id, 'customer')) : null;
    const captainStats = captain
      ? (prefetched ? prefetched.stats.get(`${captain.id}|captain`) : userStats(captain.id, 'captain')) : null;
    const exactDistanceKm = domain.haversineKm(order.pickup_lat, order.pickup_lng, order.dropoff_lat, order.dropoff_lng);
    const activeCaptainStages = ['captain_selected','en_route_pickup','arrived_pickup','awaiting_price_approval','purchased_or_received','en_route_customer','delivered'];
    // Whitelist window for free-text/identity fields (details, invoice,
    // substitute, customer name, passenger/recipient identity, exact
    // location): the owner, an explicit orders.view holder, or the
    // SELECTED captain only while the order is active. An unselected or
    // losing captain — before acceptance and after another captain wins —
    // gets the decision fields only (type, areas, fare, limits, trust).
    const privilegedViewer = Boolean(viewer && (viewer.id === order.customer_id
      || ordersViewCap
      || (viewer.id === order.captain_id && activeCaptainStages.includes(order.status))));
    const canSeePassengerDetails = privilegedViewer;
    const exactLocation = privilegedViewer;
    const canSeeCaptainIdentity = Boolean(viewer && (viewer.id === order.customer_id
      || viewer.id === order.captain_id || ordersViewCap));
    // C-19 field matrix by viewer x stage:
    // - decision (any eligible captain, pre-acceptance): type, areas,
    //   1-decimal coordinates, distance rounded up to 0.5km, fare,
    //   purchase limit, trust, motorcycle passenger gender while open.
    // - privileged (owner / orders.view / selected captain while
    //   active): exact address/coords, details, notes, stops, invoice,
    //   substitute, passenger/recipient identity, customer contact.
    // - captain party after the end keeps his own money record
    //   (amounts/fees) but loses customer/passenger/recipient contact,
    //   exact location, details and invoice (privileged window closed).
    // - customer after completed/cancelled keeps captain name (rating/
    //   history) but loses captain phone and plate; orders.view staff
    //   keep contact for disputes. Losing captains never see actual/
    //   approved/proposed purchase amounts, fees or customer totals.
    const terminalOrder = ['completed', 'cancelled'].includes(order.status);
    const viewerIsCustomer = Boolean(viewer && viewer.id === order.customer_id);
    const viewerIsCaptainParty = Boolean(viewer && order.captain_id
      && viewer.id === order.captain_id);
    const canSeeCaptainContact = Boolean(viewer && (ordersViewCap
      || viewerIsCaptainParty || (viewerIsCustomer && !terminalOrder)));
    const moneyViewer = privilegedViewer || viewerIsCaptainParty;
    // The platform fee is the captain's only: the customer owner is
    // privileged for his own amounts, but fee fields stay with the
    // captain party and orders.view staff, never the customer.
    const feeViewer = ordersViewCap || viewerIsCaptainParty;
    const genderDecisionWindow = privilegedViewer
      || ['published', 'offers_available', 'negotiating', ...activeCaptainStages].includes(order.status);
    const pickupArea = domain.approximateArea(order.pickup_address, 'منطقة الاستلام تقريبًا');
    const dropoffArea = domain.approximateArea(order.dropoff_address, 'منطقة التوصيل تقريبًا');
    const passengerGender = passengerGenderOf(order);
    return {
      id: order.id, type: order.type, status: order.status,
      customer: customer ? { id: privilegedViewer ? customer.id : null, name: privilegedViewer ? customer.name : null, phone: privilegedViewer ? (String(customer.phone||'').startsWith('google:') ? '' : customer.phone) : undefined, stats: domain.publicTrustStats(customerStats), trust: trustForUser(customer, customerStats), activityRank: domain.activityRank(customerStats, 'customer') } : null,
      captain: captain ? { id: canSeeCaptainIdentity ? captain.id : null, name: canSeeCaptainIdentity ? captain.name : null, phone: canSeeCaptainContact ? (String(captain.phone||'').startsWith('google:') ? '' : captain.phone) : undefined, vehicleType: captain.vehicle_type, vehiclePlate: canSeeCaptainContact ? captain.vehicle_plate : null, verificationStatus: captain.verification_status, stats: domain.publicTrustStats(captainStats), trust: trustForUser(captain, captainStats), activityRank: domain.activityRank(captainStats, 'captain') } : null,
      placeName: exactLocation ? order.place_name : pickupArea,
      pickupAddress: exactLocation ? order.pickup_address : pickupArea,
      dropoffAddress: exactLocation ? order.dropoff_address : dropoffArea,
      pickupArea, dropoffArea, locationExact: exactLocation,
      ...(() => {
        const mask = (v) => (v === null || v === undefined ? null : Math.round(Number(v) * 10) / 10);
        return exactLocation
          ? { pickupLat: order.pickup_lat, pickupLng: order.pickup_lng, dropoffLat: order.dropoff_lat, dropoffLng: order.dropoff_lng, pickupAccuracy: order.pickup_accuracy ?? null, dropoffAccuracy: order.dropoff_accuracy ?? null, coordinatesExact: true }
          : { pickupLat: mask(order.pickup_lat), pickupLng: mask(order.pickup_lng), dropoffLat: mask(order.dropoff_lat), dropoffLng: mask(order.dropoff_lng), pickupAccuracy: null, dropoffAccuracy: null, coordinatesExact: false };
      })(),
      pickupPinConfirmed: Boolean(order.pickup_pin_confirmed), dropoffPinConfirmed: Boolean(order.dropoff_pin_confirmed),
      distanceKm: exactDistanceKm === null ? null : (privilegedViewer ? exactDistanceKm : Math.ceil(exactDistanceKm * 2) / 2), distanceKind: exactDistanceKm === null ? null : 'straight_line_estimate',
      distanceLabel: exactDistanceKm === null ? null : 'مسافة مستقيمة تقريبية، ليست مسافة الطريق أو وقت الوصول', details: privilegedViewer ? order.details : null, quantity: order.quantity, notes: exactLocation ? order.notes : null,
      passengerCount: order.passenger_count, vehiclePreference: order.vehicle_preference, vehicleType: order.ride_vehicle_type || (order.type === 'ride' ? 'taxi' : null), preferredCaptainGender: order.preferred_captain_gender || 'any',
      passengerGender: order.type === 'ride' && (((order.ride_vehicle_type || 'taxi') === 'motorcycle' && genderDecisionWindow) || canSeePassengerDetails) ? passengerGender : null,
      passengerRelationship: canSeePassengerDetails ? order.passenger_relationship : null,
      passengerName: canSeePassengerDetails ? order.passenger_name : null,
      passengerPhone: canSeePassengerDetails ? order.passenger_phone : null,
      // Recipient identity follows the exact-location window: owner or
      // admin, or the selected captain only while the order is active.
      // An unselected captain and a captain after completion/cancel see
      // neither the name nor the number.
      recipientName: privilegedViewer ? order.recipient_name : null,
      recipientPhone: privilegedViewer ? order.recipient_phone : null, stops: exactLocation ? order.stops : null,
      ...(() => {
        const isPurchase = order.type === 'purchase';
        const purchaseLimit = isPurchase ? order.purchase_estimate : 0;
        const authorizedPurchaseLimit = isPurchase
          ? Math.max(purchaseLimit, order.approved_purchase_limit ?? (order.price_approval_status === 'approved' ? (order.actual_purchase_amount ?? purchaseLimit) : purchaseLimit))
          : 0;
        const finalPurchaseAmount = isPurchase && moneyViewer
          && ['purchased_or_received', 'en_route_customer', 'delivered', 'completed'].includes(order.status)
          ? order.actual_purchase_amount : null;
        const proposedPurchaseAmount = isPurchase && moneyViewer && order.status === 'awaiting_price_approval'
          ? order.actual_purchase_amount : null;
        const invoiceStage = ['purchased_or_received', 'en_route_customer', 'delivered', 'completed']
          .includes(order.status === 'disputed' ? order.pre_dispute_status : order.status);
        const publicAuthorizedLimit = moneyViewer ? authorizedPurchaseLimit : purchaseLimit;
        const fare = order.final_fare || order.proposed_fare;
        // Customer platform fee: stored final value once completed
        // (legacy completed orders: 0, never retroactive), otherwise an
        // estimate on fare + expected/limit purchase amount with the
        // first-3-completed-orders-free rule. Cancelled: no fee.
        const priorCompleted = (prefetched ? (prefetched.customerCompletedCounts.get(order.customer_id) ?? 0) : undefined)
          ?? customerCompletedOrders(order.customer_id);
        const dueBase = domain.customerFeeBase(fare,
          isPurchase ? (finalPurchaseAmount ?? publicAuthorizedLimit) : 0);
        const dueCalc = domain.customerFeeForOrder(dueBase, priorCompleted);
        const estCalc = domain.customerFeeForOrder(
          domain.customerFeeBase(fare, isPurchase ? publicAuthorizedLimit : 0), priorCompleted);
        const feeFinal = order.status === 'completed';
        const customerFee = feeFinal ? (order.customer_fee ?? 0)
          : order.status === 'cancelled' ? 0 : (dueCalc?.fee ?? 0);
        const customerFeeVisible = moneyViewer || !terminalOrder;
        return {
          purchaseEstimate: purchaseLimit, purchaseLimit, authorizedPurchaseLimit: publicAuthorizedLimit,
          approvedPurchaseLimit: isPurchase && moneyViewer ? (order.approved_purchase_limit ?? null) : null,
          approvedSubstituteText: isPurchase && privilegedViewer ? (order.approved_substitute_text ?? null) : null,
          proposedPurchaseAmount, finalPurchaseAmount,
          purchaseOverBy: proposedPurchaseAmount === null ? null
            : domain.money(Math.max(0, proposedPurchaseAmount - authorizedPurchaseLimit)),
          proposedFare: order.proposed_fare, finalFare: order.final_fare,
          actualPurchaseAmount: isPurchase && moneyViewer ? order.actual_purchase_amount : null,
          // Lists/polls carry only hasInvoice: a full raster data URL per
          // row (up to 30 rows) would swamp weak phones. The single-order
          // detail/action response still returns the image on demand.
          hasInvoice: Boolean(isPurchase && privilegedViewer && invoiceStage && order.invoice_data),
          invoiceData: includeInvoiceData && isPurchase && privilegedViewer && invoiceStage ? order.invoice_data : null,
          substituteText: isPurchase && privilegedViewer ? order.substitute_text : null,
          priceApprovalStatus: isPurchase ? order.price_approval_status : null,
          platformFee: feeViewer ? order.platform_fee : null,
          standardPlatformFee: feeViewer ? order.standard_platform_fee : null,
          feeExemptApplied: feeViewer ? Boolean(order.fee_exempt_applied) : false,
          captainDailyFreeApplied: feeViewer ? Boolean(order.captain_daily_free_applied) : false,
          fareCreditApplied: moneyViewer ? (order.fare_credit_applied || 0) : 0,
          customerFee: customerFeeVisible ? customerFee : null,
          customerFeeBase: customerFeeVisible
            ? (feeFinal ? (order.customer_fee_base ?? dueBase) : dueBase) : null,
          customerFeeFreeApplied: customerFeeVisible
            ? (feeFinal ? Boolean(order.customer_fee_free_applied)
              : order.status !== 'cancelled' && Boolean(dueCalc?.freeApplied)) : false,
          customerFeeEstimated: !feeFinal && order.status !== 'cancelled',
          customerFreeFeeOrdersRemaining: Math.max(0,
            domain.CUSTOMER_FREE_FEE_ORDERS - priorCompleted),
          captainDebtDue: feeViewer
            ? domain.money((order.platform_fee ?? order.standard_platform_fee ?? 0) + customerFee)
            : null,
          estimatedCustomerTotal: domain.money(publicAuthorizedLimit + fare
            + (order.status === 'cancelled' ? 0 : (estCalc?.fee ?? 0))),
          customerDueTotal: domain.money((finalPurchaseAmount ?? publicAuthorizedLimit) + fare
            + customerFee - (moneyViewer ? (order.fare_credit_applied || 0) : 0)),
        };
      })(),
      deliveryConfirmation: deliveryConfirmationView(order, viewer,
        prefetched ? (prefetched.deliveryCodes.get(order.id) ?? null) : undefined, ordersViewCap),
      cancellation: order.status === 'cancelled' && viewer
        && (viewer.id === order.customer_id || viewer.id === order.captain_id || ordersViewCap)
        ? { by: order.cancelled_by,
            // The individual reason stays with the canceller and staff:
            // the other party is told the order was cancelled, never why.
            reason: (viewer.id === order.cancelled_by || ordersViewCap)
              ? order.cancellation_reason || null : null,
            category: (viewer.id === order.cancelled_by || ordersViewCap)
              ? order.cancellation_category || null : null,
            at: order.cancelled_at || null } : null,
      myRatingSubmitted: Boolean(viewer && (viewer.id === order.customer_id || viewer.id === order.captain_id)
        && (prefetched ? prefetched.myRatings.has(order.id)
          : one('SELECT 1 found FROM ratings WHERE order_id=? AND rater_id=?', order.id, viewer.id))),
      ratingWindowEndsAt: order.status === 'completed'
        ? domain.ratingDeadline(order.completed_at || order.updated_at || order.created_at) : null,
      promisedMinutes: order.promised_minutes ?? null,
      offers, createdAt: order.created_at, updatedAt: order.updated_at, completedAt: order.completed_at,
    };
  }
  // DB-12: one page of orders in a constant number of queries.
  function orderListViews(orders, viewer = null) {
    if (!orders.length) return [];
    const orderIdsJson = JSON.stringify(orders.map((o) => o.id));
    const inIds = 'IN (SELECT value FROM json_each(?))';
    const offerRows = all(`SELECT * FROM offers WHERE order_id ${inIds} ORDER BY created_at ASC, id ASC`, orderIdsJson);
    const offersByOrder = new Map();
    for (const offer of offerRows) {
      if (!offersByOrder.has(offer.order_id)) offersByOrder.set(offer.order_id, []);
      offersByOrder.get(offer.order_id).push(offer);
    }
    const userIds = new Set();
    for (const order of orders) {
      userIds.add(order.customer_id);
      if (order.captain_id) userIds.add(order.captain_id);
    }
    for (const offer of offerRows) userIds.add(offer.captain_id);
    const users = new Map(all(`SELECT * FROM users WHERE id ${inIds}`,
      JSON.stringify([...userIds])).map((u) => [u.id, u]));
    const statEntries = [];
    for (const order of orders) {
      const customer = users.get(order.customer_id);
      if (customer) statEntries.push({ user: customer, role: 'customer' });
      const captain = order.captain_id ? users.get(order.captain_id) : null;
      if (captain) statEntries.push({ user: captain, role: 'captain' });
    }
    for (const offer of offerRows) {
      const captain = users.get(offer.captain_id);
      if (captain) statEntries.push({ user: captain, role: 'captain' });
    }
    const prefetched = {
      users, offersByOrder, stats: userStatsBatch(statEntries), feeTiers: feeTiers(),
      ordersViewCap: Boolean(viewer && hasCap(viewer, 'orders.view')),
      deliveryCodes: new Map(all(`SELECT * FROM delivery_confirmation_codes WHERE order_id ${inIds}
        AND rowid IN (SELECT MAX(rowid) FROM delivery_confirmation_codes
          WHERE order_id ${inIds} GROUP BY order_id)`, orderIdsJson, orderIdsJson)
        .map((r) => [r.order_id, r])),
      myRatings: new Set(viewer ? all(`SELECT order_id FROM ratings WHERE rater_id=? AND order_id ${inIds}`,
        viewer.id, orderIdsJson).map((r) => r.order_id) : []),
      customerCompletedCounts: new Map(all(`SELECT customer_id, COUNT(*) c FROM orders
        WHERE status='completed' AND customer_id ${inIds} GROUP BY customer_id`,
        JSON.stringify([...new Set(orders.map((o) => o.customer_id))]))
        .map((r) => [r.customer_id, Number(r.c || 0)])),
    };
    return orders.map((order) => orderView(order, viewer, prefetched, { includeInvoiceData: false }));
  }
  function requireRole(user, roles) {
    if (!user) throw httpError(401, 'سجّل الدخول أولًا', 'authentication_required');
    if (!roles.includes(user.role)) throw httpError(403, 'ليس لديك صلاحية لهذا الإجراء', 'role_forbidden');
    if (user.status !== 'active') throw httpError(403, 'الحساب موقوف', 'account_suspended');
  }
  // C-08/C-20 step-up: a long-lived session alone must not change the
  // login phone, export all data, or delete the account. Accept a session
  // created within STEP_UP_MAX_AGE_MS (fresh login/registration), the
  // account password (body.password or x-current-password header for GET
  // export), or a Google ID token (body.idToken / x-google-id-token) that
  // belongs to this account AND whose auth_time is equally recent.
  async function requireStepUp(req, user, body = {}) {
    const sessionAge = Date.now() - Date.parse(user.sessionCreatedAt || '');
    if (Number.isFinite(sessionAge) && sessionAge >= 0 && sessionAge <= STEP_UP_MAX_AGE_MS) return 'recent_session';
    const password = body.password || req.headers['x-current-password'] || '';
    const idToken = body.idToken || req.headers['x-google-id-token'] || '';
    if (password || idToken) rateLimit(req, 'step-up', user.id);
    if (password && verifyPassword(password, user.password_hash)) return 'password';
    if (idToken) {
      let identity = null;
      try {
        identity = await (options.verifyGoogleIdToken || verifyFirebaseGoogleIdToken)(idToken, {
          projectId: options.firebaseProjectId || process.env.FIREBASE_PROJECT_ID || 'captain-ingobia',
          jwks: options.firebaseJwks,
        });
      } catch { identity = null; }
      const authAgeMs = identity && Number.isFinite(identity.authTime)
        ? Date.now() - identity.authTime * 1000 : Infinity;
      const linked = identity && one(
        'SELECT user_id FROM auth_identities WHERE provider=? AND subject=?', 'google', identity.subject);
      const belongs = identity && ((linked && linked.user_id === user.id)
        || (user.email && identity.email === user.email.toLowerCase()));
      if (belongs && authAgeMs >= 0 && authAgeMs <= STEP_UP_MAX_AGE_MS) return 'google_recent';
    }
    throw httpError(401, 'لحماية حسابك، سجّل الدخول من جديد أو أكّد كلمة المرور قبل هذا الإجراء', 'step_up_required');
  }
  // C-20 anti-abuse identity hashes. The pepper (when configured) keeps
  // the small phone-number space from being dictionary-reversed from a
  // leaked table; without one the value is still only a SHA-256 hash.
  function deletedIdentityHash(kind, value) {
    const pepper = env.DELETED_IDENTITY_PEPPER || env.SESSION_SECRET || env.PHONE_VERIFICATION_PEPPER || '';
    return sha256(`deleted-identity:${pepper}:${kind}:${value}`);
  }
  function assertIdentityNotRestricted(kind, value) {
    if (!value) return;
    const row = one('SELECT restricted_until FROM deleted_identity_hashes WHERE identity_hash=?',
      deletedIdentityHash(kind, value));
    if (row && (!row.restricted_until || Date.parse(row.restricted_until) > Date.now())) {
      throw httpError(403, 'لا يمكن استخدام هذه البيانات لحساب جديد الآن؛ تواصل مع خدمة العملاء للمراجعة',
        'account_reregistration_review');
    }
  }
  // C-08 atomic canonical-phone guard for UPDATEs: the NOT EXISTS over
  // every legacy spelling is evaluated inside the same statement, so a
  // concurrent claim of the same number in another spelling cannot slip
  // between a JS pre-check and the write (and never surfaces as a 500
  // UNIQUE error). Returns {sql, params} to append to a WHERE clause.
  function phoneUniquenessGuard(phone, exceptUserId) {
    const variants = accountPhoneVariants(phone);
    return {
      sql: ` AND NOT EXISTS (SELECT 1 FROM users WHERE phone IN (${variants.map(() => '?').join(',')}) AND id<>?)`,
      params: [...variants, exceptUserId],
    };
  }
  function capabilitiesFor(user) {
    if (!user || !PRIVILEGED_ROLES.includes(user.role)) return [];
    const caps = new Set(ROLE_CAPABILITY_DEFAULTS[user.role] || []);
    const grants = all(`SELECT * FROM capability_grants WHERE revoked_at IS NULL
      AND ((COALESCE(effect,'grant')='deny' AND (expires_at IS NULL OR expires_at>?))
        OR (COALESCE(effect,'grant')='grant' AND expires_at IS NOT NULL AND expires_at>?
          AND julianday(expires_at)-julianday(created_at)<=90.000001))
      AND ((subject_type='role' AND subject_id=?) OR (subject_type='user' AND subject_id=?))`, nowIso(), nowIso(), user.role, user.id);
    for (const g of grants) if (CAPABILITY_KEYS.includes(g.capability) && g.effect !== 'deny') caps.add(g.capability);
    // C-04: an explicit deny (individual first-class) removes even a
    // role-default capability; denies are applied last and win.
    for (const g of grants) if (g.effect === 'deny') caps.delete(g.capability);
    // Hard role boundaries, even via a grant: support never sees/creates
    // coupons, never lists/views/reviews captain document images, and
    // never manages trust incidents (admin/developer only).
    if (user.role === 'support') {
      caps.delete('coupons.view'); caps.delete('coupons.manage');
      caps.delete('trust.manage');
      caps.delete('fees.view'); caps.delete('fees.tiers');
    }
    return [...caps];
  }
  function hasCap(user, cap) { return Boolean(user && capabilitiesFor(user).includes(cap)); }
  function requireCap(user, cap) {
    requireRole(user, PRIVILEGED_ROLES);
    if (!hasCap(user, cap)) {
      // Failed privileged attempts are audit evidence, not silent 403s.
      try { audit(user.id, 'capability', cap, 'denied', { capability: cap, actorRole: user.role }); } catch { /* never mask the 403 */ }
      const e = httpError(403, 'هذا الإجراء خارج صلاحياتك الممنوحة'); e.code = 'capability_required'; e.capability = cap; throw e;
    }
  }
  function dashboardStats(kind) {
    const now = Date.now();
    const cached = adminStatsCache[kind];
    if (cached && cached.expiresAt > now) return { ...cached.value };
    if (kind === 'home' && adminStatsCache.overview?.expiresAt > now) {
      const { pendingCaptains, orders, openComplaints, waitingSupportThreads } = adminStatsCache.overview.value;
      return { pendingCaptains, orders, openComplaints, waitingSupportThreads };
    }
    // One aggregate pass per table (conditional SUM) instead of a COUNT
    // scan per card; the 5s cache absorbs admin polling/concurrent opens.
    const row = kind === 'home' ? one(`WITH u AS (
        SELECT COALESCE(SUM(verification_status='pending' AND ${CAPTAIN_ACCOUNT_SQL}),0) pendingCaptains FROM users),
      o AS (SELECT COUNT(*) orders FROM orders),
      c AS (SELECT COALESCE(SUM(status IN ('open','reviewing')),0) openComplaints FROM complaints),
      t AS (SELECT COALESCE(SUM(status IN ('open','pending','waiting_staff','assigned')),0) waitingSupportThreads FROM support_threads)
      SELECT * FROM u,o,c,t`) : one(`WITH u AS (
        SELECT COALESCE(SUM(role='customer'),0) customers,
          COALESCE(SUM(${CAPTAIN_ACCOUNT_SQL}),0) captains,
          COALESCE(SUM(verification_status='pending' AND ${CAPTAIN_ACCOUNT_SQL}),0) pendingCaptains,
          COALESCE(SUM(verification_status='changes_requested' AND ${CAPTAIN_ACCOUNT_SQL}),0) verificationChangesRequested,
          COALESCE(SUM(verification_status='rejected' AND ${CAPTAIN_ACCOUNT_SQL}),0) verificationRejected,
          COALESCE(SUM(trust_probation_until>datetime('now')),0) probationUsers FROM users),
      o AS (SELECT COUNT(*) orders,
          COALESCE(SUM(status='completed'),0) completedOrders,
          COALESCE(SUM(status='disputed'),0) disputedOrders FROM orders),
      c AS (SELECT COALESCE(SUM(status IN ('open','reviewing')),0) openComplaints,
          COALESCE(SUM(status IN ('open','reviewing')
            AND COALESCE(sla_due_at, datetime(created_at,'+72 hours')) < datetime('now')),0) overdueComplaints
        FROM complaints),
      x AS (SELECT
          (SELECT COALESCE(SUM(status IN ('open','pending','waiting_staff','assigned')),0) FROM support_threads) waitingSupportThreads,
          (SELECT COALESCE(SUM(-amount),0) FROM ledger WHERE type='platform_fee') platformFees,
          (SELECT COUNT(*) FROM point_purchases WHERE status IN ('pending','disputed')) pendingPointPurchases,
          (SELECT COUNT(*) FROM fraud_flags WHERE status='open') openFraudFlags,
          (SELECT COUNT(*) FROM trust_incidents WHERE status IN ('reported','under_review')) openTrustIncidents)
      SELECT * FROM u,o,c,x`);
    const value = Object.fromEntries(Object.entries(row || {}).map(([key, v]) => [key, Number(v || 0)]));
    adminStatsCache[kind] = { value, expiresAt: now + ADMIN_STATS_CACHE_TTL_MS };
    return { ...value };
  }
  // Each dashboard section is gated by ITS OWN capability — never by a
  // proxy like accounting.view. Granting support accounting.view opens
  // the ledger/accounting only; users/orders/audit/trust/etc. stay shut
  // until their own capability is granted. Support hard blocks (coupons,
  // point purchases, fee tiers) hold even if a grant is attempted.
  const DASHBOARD_SECTION_CAPS = {
    complaints: 'complaints.view', documents: 'documents.view',
    'captain-applications': 'verification.review',
    purchases: 'points.manage', coupons: 'coupons.view',
    'fee-tiers': 'fees.view', fraud: 'trust.manage', trust: 'trust.manage',
    safety: 'trust.manage', providers: 'settings.view',
    'provider-events': 'settings.view', 'phone-challenges': 'users.view',
    'notification-deliveries': 'notifications.manage', audit: 'audit.view',
    ledger: 'accounting.view',
  };
  function dashboardListSection(section, url, user) {
    const caps = new Set(capabilitiesFor(user));
    const supportScoped = user.role === 'support';
    const forbidden = () => { throw httpError(403, 'القسم ده مش متاح لصلاحيات حسابك', 'dashboard_section_forbidden'); };
    if (section === 'coupons' && user.role === 'support') {
      throw httpError(403, 'الكوبونات للمطور والمدير فقط', 'coupon_support_forbidden');
    }
    if (user.role === 'support' && ['purchases', 'fee-tiers'].includes(section)) forbidden();
    const needed = DASHBOARD_SECTION_CAPS[section];
    if (needed && !caps.has(needed)) forbidden();
    if (section === 'providers') {
      return { section, stats: {}, providers: providerAdapters.status, pagination: {} };
    }

    const descPage = (key, table, columns, tsColumn, mapRow = (row) => row) => {
      const page = pageParams(url, { arity: 2 });
      const rows = all(`SELECT ${columns} FROM ${table}
        ${page.cursor ? `WHERE (${tsColumn}<? OR (${tsColumn}=? AND id<?))` : ''}
        ORDER BY ${tsColumn} DESC, id DESC LIMIT ?`,
        ...(page.cursor ? [page.cursor[0], page.cursor[0], page.cursor[1]] : []), page.limit + 1);
      const sliced = pageSlice(rows, page.limit, (row) => [row[tsColumn], row.id]);
      return { section, stats: {}, [key]: sliced.page.map(mapRow),
        pagination: { [key]: sliced.pagination } };
    };

    if (section === 'captain-applications') {
      // Dedicated hiring queue (P1-2): pending captains oldest-first,
      // each with ALL of their own document metadata. Assembling this
      // screen from the generic newest-30 users/documents pages hid any
      // applicant older than those pages and falsely marked their
      // documents missing. Metadata only here; image bytes stay behind
      // the audited documents.view route, and metadata itself is only
      // included for documents.view holders.
      const page = pageParams(url, { arity: 2 });
      const rows = all(`SELECT * FROM users
        WHERE verification_status='pending' AND ${CAPTAIN_ACCOUNT_SQL}
        ${page.cursor ? 'AND (created_at>? OR (created_at=? AND id>?))' : ''}
        ORDER BY created_at ASC, id ASC LIMIT ?`,
        ...(page.cursor ? [page.cursor[0], page.cursor[0], page.cursor[1]] : []),
        page.limit + 1);
      const sliced = pageSlice(rows, page.limit, (row) => [row.created_at, row.id]);
      const canViewDocuments = caps.has('documents.view');
      const captainApplications = sliced.page.map((row) => {
        const docState = captainDocumentState(row);
        return {
          id: row.id, name: row.name, role: row.role, baseRole: baseRole(row),
          grantedRoles: switchableRoles(row), status: row.status,
          verificationStatus: row.verification_status,
          verificationNote: row.verification_note || null,
          verificationDocumentReference: row.verification_document_reference || null,
          gender: row.gender || null, vehicleType: row.vehicle_type,
          vehiclePlate: row.vehicle_plate,
          phone: String(row.phone || '').startsWith('google:') ? '' : row.phone,
          createdAt: row.created_at,
          documents: canViewDocuments
            ? all(`SELECT id,captain_id,document_type,file_name,mime_type,size_bytes,sha256,status,
                 review_note,reviewed_by,reviewed_at,expires_at,superseded_at,image_width,
                 image_height,image_destroyed_at,image_destroyed_reason,uploaded_by,submission_source,created_at,updated_at,
                 EXISTS (SELECT 1 FROM captain_documents other WHERE other.sha256=captain_documents.sha256
                   AND other.captain_id<>captain_documents.captain_id
                   AND other.status NOT IN ('superseded','expired')) AS duplicate_across_accounts
               FROM captain_documents WHERE captain_id=? ORDER BY created_at DESC,id DESC`, row.id)
              .map(captainDocumentView)
            : [],
          documentsHidden: !canViewDocuments,
          missingDocuments: docState.missing,
          documentStatuses: docState.statuses,
          documentsComplete: docState.complete,
        };
      });
      return { section, stats: {}, captainApplications,
        pagination: { captainApplications: sliced.pagination } };
    }
    if (section === 'complaints') {
      const page = pageParams(url, { arity: 3 });
      const priority = "CASE WHEN status IN ('open','reviewing') THEN 0 ELSE 1 END";
      const due = 'COALESCE(sla_due_at,created_at)';
      const scope = supportScoped
        ? "WHERE (assigned_to=? OR (assigned_to IS NULL AND status IN ('open','reviewing')))" : '';
      const cursorWhere = page.cursor
        ? `${scope ? 'AND' : 'WHERE'} (${priority}>? OR (${priority}=? AND (${due}>? OR (${due}=? AND id>?))))` : '';
      const rows = all(`SELECT * FROM complaints ${scope} ${cursorWhere}
        ORDER BY ${priority} ASC, ${due} ASC, id ASC LIMIT ?`,
        ...(supportScoped ? [user.id] : []),
        ...(page.cursor ? [page.cursor[0], page.cursor[0], page.cursor[1], page.cursor[1], page.cursor[2]] : []),
        page.limit + 1);
      const sliced = pageSlice(rows, page.limit, (row) => [
        ['open', 'reviewing'].includes(row.status) ? 0 : 1,
        row.sla_due_at || row.created_at, row.id]);
      return { section, stats: {},
        complaints: sliced.page.map(supportScoped ? supportComplaintView : complaintView),
        pagination: { complaints: sliced.pagination } };
    }
    if (section === 'documents') {
      // Listing metadata needs documents.view; deciding needs the separate
      // documents.review capability on the review route. View alone can
      // never approve/reject.
      requireCap(user, 'documents.view');
      expireCaptainDocuments();
      return descPage('captainDocuments', 'captain_documents',
        `id,captain_id,document_type,file_name,mime_type,size_bytes,sha256,status,
         review_note,reviewed_by,reviewed_at,expires_at,superseded_at,image_width,
         image_height,image_destroyed_at,image_destroyed_reason,uploaded_by,submission_source,created_at,updated_at,
         EXISTS (SELECT 1 FROM captain_documents other WHERE other.sha256=captain_documents.sha256
           AND other.captain_id<>captain_documents.captain_id
           AND other.status NOT IN ('superseded','expired')) AS duplicate_across_accounts`,
        'created_at', captainDocumentView);
    }
    if (section === 'purchases') {
      // Captain name travels with the purchase so a money decision is
      // never made blind on a raw account id; points.manage gates the
      // section above and support is hard-blocked from it.
      const page = pageParams(url, { arity: 2 });
      const rows = all(`SELECT p.*, u.name AS captain_name
        FROM point_purchases p LEFT JOIN users u ON u.id=p.captain_id
        ${page.cursor ? 'WHERE (p.created_at<? OR (p.created_at=? AND p.id<?))' : ''}
        ORDER BY p.created_at DESC, p.id DESC LIMIT ?`,
        ...(page.cursor ? [page.cursor[0], page.cursor[0], page.cursor[1]] : []),
        page.limit + 1);
      const sliced = pageSlice(rows, page.limit, (row) => [row.created_at, row.id]);
      return { section, stats: {},
        pointPurchases: sliced.page.map(purchaseView),
        pagination: { pointPurchases: sliced.pagination } };
    }
    if (section === 'coupons') return descPage('coupons', 'coupons', '*', 'created_at', couponView);
    if (section === 'fee-tiers') {
      const page = pageParams(url, { arity: 2 });
      const rows = all(`SELECT * FROM fee_tiers WHERE active=1
        ${page.cursor ? 'AND (min_fare>? OR (min_fare=? AND id>?))' : ''}
        ORDER BY min_fare ASC, id ASC LIMIT ?`,
        ...(page.cursor ? [page.cursor[0], page.cursor[0], page.cursor[1]] : []), page.limit + 1);
      const sliced = pageSlice(rows, page.limit, (row) => [row.min_fare, row.id]);
      return { section, stats: {},
        feeTiers: sliced.page.map((t) => ({ id: t.id, minFare: t.min_fare,
          maxFare: t.max_fare, fee: t.fee, createdAt: t.created_at })),
        pagination: { feeTiers: sliced.pagination } };
    }
    if (section === 'fraud') {
      // Human review queue: the account name travels with the flag so a
      // reviewer never decides blind on a raw account id. Raw flag
      // fields stay for the legacy screen; trust.manage gates the
      // whole section above.
      const page = pageParams(url, { arity: 2 });
      const rows = all(`SELECT f.*, u.name AS user_name
        FROM fraud_flags f LEFT JOIN users u ON u.id=f.user_id
        ${page.cursor ? 'WHERE (f.created_at<? OR (f.created_at=? AND f.id<?))' : ''}
        ORDER BY f.created_at DESC, f.id DESC LIMIT ?`,
        ...(page.cursor ? [page.cursor[0], page.cursor[0], page.cursor[1]] : []),
        page.limit + 1);
      const sliced = pageSlice(rows, page.limit, (row) => [row.created_at, row.id]);
      return { section, stats: {}, fraudFlags: sliced.page,
        pagination: { fraudFlags: sliced.pagination } };
    }
    if (section === 'trust') {
      // Account/reporter names and the linked order status travel with
      // each incident so a trust decision is never made blind on raw
      // ids, and a disputed order's required outcome is visible before
      // deciding. trust.manage gates the section; support is hard-blocked.
      const page = pageParams(url, { arity: 3 });
      const priority = "CASE WHEN ti.status IN ('reported','under_review') THEN 0 ELSE 1 END";
      const rows = all(`SELECT ti.*, u.name AS user_name,
          r.name AS reporter_name, o.status AS order_status
        FROM trust_incidents ti
        LEFT JOIN users u ON u.id=ti.user_id
        LEFT JOIN users r ON r.id=ti.reporter_id
        LEFT JOIN complaints c ON c.id=ti.complaint_id
        LEFT JOIN orders o ON o.id=COALESCE(ti.order_id, c.order_id)
        ${page.cursor ? `WHERE (${priority}>? OR (${priority}=?
          AND (ti.created_at<? OR (ti.created_at=? AND ti.id<?))))` : ''}
        ORDER BY ${priority} ASC, ti.created_at DESC, ti.id DESC LIMIT ?`,
        ...(page.cursor ? [page.cursor[0], page.cursor[0], page.cursor[1], page.cursor[1], page.cursor[2]] : []),
        page.limit + 1);
      const sliced = pageSlice(rows, page.limit, (row) => [
        ['reported', 'under_review'].includes(row.status) ? 0 : 1, row.created_at, row.id]);
      return { section, stats: {}, trustIncidents: sliced.page.map(trustIncidentView),
        pagination: { trustIncidents: sliced.pagination } };
    }
    if (section === 'safety') return descPage('safetyViolations', 'safety_violations', '*', 'created_at');
    if (section === 'provider-events') {
      return descPage('providerEvents', 'provider_events',
        'id,provider,event_id,event_type,entity_type,entity_id,status,received_at,processed_at',
        'received_at');
    }
    if (section === 'phone-challenges') {
      return descPage('phoneVerificationChallenges', 'phone_verification_challenges',
        'id,user_id,phone_e164,provider,status,attempts,max_attempts,expires_at,verified_at,created_at',
        'created_at');
    }
    if (section === 'notification-deliveries') {
      // Recipient name, notification title and the manual-retry count
      // travel with each delivery so a resend decision is never made
      // blind on raw ids and the 3-retry cap is visible before acting.
      // notifications.manage gates the whole section above.
      const page = pageParams(url, { arity: 2 });
      const rows = all(`SELECT d.id,d.notification_id,d.user_id,d.device_id,
          d.channel,d.status,d.attempts,d.next_attempt_at,d.last_error,
          d.created_at,d.updated_at,u.name AS user_name,
          n.title AS notification_title,
          (SELECT COUNT(*) FROM audit_log a
            WHERE a.entity='notification_delivery' AND a.entity_id=d.id
              AND a.action='notification_delivery_retry') AS manual_retries
        FROM notification_deliveries d
        LEFT JOIN users u ON u.id=d.user_id
        LEFT JOIN notifications n ON n.id=d.notification_id
        ${page.cursor ? 'WHERE (d.created_at<? OR (d.created_at=? AND d.id<?))' : ''}
        ORDER BY d.created_at DESC, d.id DESC LIMIT ?`,
        ...(page.cursor ? [page.cursor[0], page.cursor[0], page.cursor[1]] : []),
        page.limit + 1);
      const sliced = pageSlice(rows, page.limit, (row) => [row.created_at, row.id]);
      return { section, stats: {}, notificationDeliveries: sliced.page,
        pagination: { notificationDeliveries: sliced.pagination } };
    }
    if (section === 'audit') {
      return descPage('audit', 'audit_log', '*', 'created_at');
    }
    if (section === 'ledger') return descPage('ledger', 'ledger', '*', 'created_at');
    return null;
  }
  // Net relief: relief rows plus reversals OF relief rows (a reversal is
  // negative, so reversing a 5 reduction restores 5 of cap headroom).
  function feeReliefTotal(orderId) {
    return Number(one(`SELECT COALESCE(SUM(amount),0) total FROM ledger WHERE order_id=?
      AND (type IN (${FEE_RELIEF_LEDGER_TYPES.map(() => '?').join(',')})
        OR (type='reversal' AND EXISTS (SELECT 1 FROM ledger original
          WHERE original.reference=json_extract(ledger.metadata,'$.reversesReference')
            AND original.type IN (${FEE_RELIEF_LEDGER_TYPES.map(() => '?').join(',')}))))`,
      orderId, ...FEE_RELIEF_LEDGER_TYPES, ...FEE_RELIEF_LEDGER_TYPES)?.total || 0);
  }
  function feeCapPlan(order, currentFee) {
    const priorRelief = feeReliefTotal(order.id);
    const originalFee = domain.money(order.standard_platform_fee ?? (currentFee + priorRelief));
    const supportFloor = Math.ceil(originalFee * 50) / 100;
    return { priorRelief, originalFee, supportFloor, supportMaxRelief: domain.money(originalFee - supportFloor) };
  }
  function assertFeeReductionWithinCap(user, plan, currentFee, reduction) {
    if (user.role === 'support') {
      if (reduction > plan.supportMaxRelief + 0.001 || plan.priorRelief + reduction > plan.supportMaxRelief + 0.001
        || currentFee - reduction < plan.supportFloor - 0.001) {
        throw httpError(403, 'خصم خدمة العملاء تراكميًا بحد أقصى 50% من رسوم المنصة الأصلية، والأكتر يحتاج مدير أو مطور', 'support_fee_discount_limit');
      }
    } else if (plan.priorRelief + reduction > plan.originalFee + 0.001) {
      throw httpError(409, 'تعديل الرسوم يتعارض مع تخفيضات مسجلة سابقة على الطلب', 'fee_adjustment_conflict');
    }
  }
  // One calculation for preview AND execution, so what staff see is what
  // the server will do. Support percent is of the ORIGINAL fee and prior
  // relief counts toward the cumulative 50% cap; admin/developer percent
  // is of the current fee. Preview never writes; execution re-runs this
  // and re-validates inside its transaction/conditional update.
  function feeAdjustmentCalculation(user, order, body = {}) {
    const mode = String(body.mode || 'waive');
    if (!['waive','reduce','refund','percent','fixed'].includes(mode)) {
      throw httpError(422, 'نوع تعديل الرسوم غير صحيح');
    }
    const currentFee = domain.money(Number(order.platform_fee
      ?? order.standard_platform_fee
      ?? domain.feeForFare(order.final_fare || order.proposed_fare, feeTiers()) ?? 0));
    const plan = feeCapPlan(order, currentFee);
    const percentInput = body.percent ?? (mode === 'percent' ? body.amount : undefined);
    if (percentInput !== undefined && percentInput !== null
      && (typeof percentInput !== 'number' || !Number.isFinite(percentInput) || percentInput < 0 || percentInput > 100)) {
      throw httpError(422, 'نسبة تعديل الرسوم غير صحيحة', 'fee_adjustment_percent_invalid');
    }
    if (body.amount !== undefined && body.amount !== null
      && (typeof body.amount !== 'number' || !Number.isFinite(body.amount) || body.amount < 0)) {
      throw httpError(422, 'قيمة تعديل الرسوم غير صحيحة', 'fee_adjustment_amount_invalid');
    }
    const percent = Number(percentInput || 0);
    // refund with an entered amount is a partial refund of exactly
    // that amount (capped at the current fee); refund without an
    // amount keeps the legacy full-fee meaning. The UI always sends
    // an amount for refund, so what staff type is what happens.
    const amount = ['reduce','fixed'].includes(mode) ? Number(body.amount || 0)
      : mode === 'refund' && body.amount !== undefined && body.amount !== null ? Number(body.amount) : null;
    let reduction = currentFee;
    if (mode === 'percent') reduction = domain.money((user.role === 'support' ? plan.originalFee : currentFee) * percent / 100);
    if (['reduce','fixed'].includes(mode) || (mode === 'refund' && amount !== null)) reduction = domain.money(Math.min(currentFee, Math.max(0, amount)));
    const reliefCap = user.role === 'support' ? plan.supportMaxRelief : plan.originalFee;
    const remainingRelief = domain.money(Math.max(0, reliefCap - plan.priorRelief));
    const maxReduction = domain.money(Math.min(currentFee, remainingRelief));
    const percentBase = user.role === 'support' ? plan.originalFee : currentFee;
    const maxPercent = percentBase > 0
      ? Math.min(100, Math.floor((maxReduction / percentBase) * 10000) / 100) : 0;
    let code = null; let message = '';
    // M-04: fee relief only exists once the fee was actually charged at
    // completion. Adjusting earlier wrote a credit that completion then
    // overwrote (double relief) or credited a captain-less/cancelled order.
    if (order.status !== 'completed' || !order.captain_id
      || order.platform_fee === null || order.platform_fee === undefined) {
      code = 'fee_adjustment_order_not_completed';
      message = 'تعديل الرسوم متاح بس بعد اكتمال الطلب وتحصيل الرسوم فعليًا.';
    }
    else if (!(reduction > 0)) { code = 'fee_adjustment_invalid'; message = 'اكتب قيمة خصم أكبر من صفر.'; }
    else if (user.role === 'support' && mode === 'percent' && percent > 50) {
      code = 'support_fee_discount_limit';
      message = 'خدمة العملاء تخفض لحد 50٪ من الرسوم الأصلية بس؛ الأكتر يحتاج مدير أو مطور.';
    } else if (reduction > maxReduction + 0.001) {
      code = user.role === 'support' ? 'support_fee_discount_limit' : 'fee_adjustment_conflict';
      message = user.role === 'support'
        ? `الخصم المطلوب أكبر من المتبقي لخدمة العملاء (${remainingRelief} ج) بعد خصومات سابقة ${plan.priorRelief} ج؛ قلّل النسبة لحد ${maxPercent}٪ أو اطلب مديرًا.`
        : 'تعديل الرسوم يتعارض مع تخفيضات مسجلة سابقة على الطلب.';
    }
    return { orderId: order.id, orderStatus: order.status, eligible: order.status === 'completed' && Boolean(order.captain_id) && order.platform_fee !== null && order.platform_fee !== undefined, mode, percent: mode === 'percent' ? percent : null, amount,
      currentFee, originalFee: plan.originalFee, priorRelief: plan.priorRelief,
      supportMaxRelief: plan.supportMaxRelief, supportFloor: plan.supportFloor,
      remainingRelief, maxReduction, maxPercent,
      requestedReduction: reduction, reduction, nextFee: domain.money(currentFee - reduction),
      allowed: !code, code, message };
  }
  function captainFeeOrderView(order, priorRelief = 0) {
    const currentFee = domain.money(Number(order.platform_fee
      ?? order.standard_platform_fee
      ?? domain.feeForFare(order.final_fare || order.proposed_fare, feeTiers()) ?? 0));
    const originalFee = domain.money(order.standard_platform_fee ?? (currentFee + priorRelief));
    const supportFloor = Math.ceil(originalFee * 50) / 100;
    const supportMaxRelief = domain.money(originalFee - supportFloor);
    return { id: order.id, captainId: order.captain_id, type: order.type, status: order.status,
      details: order.details, proposedFare: order.proposed_fare, finalFare: order.final_fare,
      platformFee: currentFee, standardPlatformFee: originalFee,
      customerFee: order.customer_fee ?? null,
      customerFeeFreeApplied: Boolean(order.customer_fee_free_applied),
      captainDailyFreeApplied: Boolean(order.captain_daily_free_applied),
      debtDue: order.debt_applied_at
        ? domain.money(currentFee + Number(order.customer_fee || 0)) : null,
      createdAt: order.created_at, completedAt: order.completed_at,
      feeAdjustmentPreview: { orderId: order.id, currentFee, originalFee, priorRelief,
        supportMaxRelief, supportFloor,
        remainingRelief: domain.money(Math.max(0, supportMaxRelief - priorRelief)) } };
  }
  function isSuperAccount(target) { return Boolean(target && (baseRole(target) === 'developer' || grantedRoles(target).includes('developer'))); }
  const privilegedRolesOf = (target) => [...new Set([baseRole(target), ...grantedRoles(target)])]
    .filter((role) => PRIVILEGED_ROLES.includes(role));
  // C-01 hierarchy: support never disciplines/reactivates/lifts a
  // privileged account or itself and never bans permanently; nobody
  // lifts/reactivates their own suspension (maker-checker); only a
  // developer acts on a developer account.
  function assertUserDisciplineAllowed(actor, target, action, body = {}) {
    if (!['ban','close','reactivate','suspend','activate','lift-order-suspension','lift-trust-probation','revoke_sessions','force_profile'].includes(action)) return;
    const deny = (message, code) => { audit(actor.id, 'user', target.id, 'discipline_denied', { action, code }); throw httpError(403, message, code); };
    if (target.id === actor.id) deny('لا يمكنك حظر أو إغلاق أو رفع إيقاف حسابك بنفسك؛ يحتاج مسؤولًا آخر', 'discipline_self_forbidden');
    if (isSuperAccount(target) && actor.role !== 'developer') deny('حساب المطور محمي؛ الإجراء للمطور فقط', 'super_account_protected');
    if (actor.role === 'support' && privilegedRolesOf(target).length)
      deny('خدمة العملاء لا تحظر أو تغلق أو ترفع إيقاف حساب له صلاحيات إدارية', 'support_privileged_target_forbidden');
    if (actor.role === 'support' && action === 'close')
      deny('إغلاق الحساب للمدير والمطور فقط؛ خدمة العملاء تحظر مؤقتًا بمدة محددة', 'support_close_forbidden');
    if (actor.role === 'support' && action === 'ban' && body.permanent === true)
      deny('الحظر الدائم للمدير والمطور فقط', 'support_permanent_ban_forbidden');
    if (actor.role === 'support' && ['ban','suspend'].includes(action)
      && (typeof body.durationHours !== 'number' || !Number.isFinite(body.durationHours)
        || body.durationHours <= 0 || body.durationHours > 720))
      deny('حظر خدمة العملاء مؤقت بمدة محددة لا تزيد عن شهر؛ الأطول يحتاج مديرًا أو مطورًا', 'support_ban_duration_limit');
  }
  // C-09: the actor may not be the beneficiary or a party to the order
  // whose money they are moving.
  function assertNotSelfDealing(actor, beneficiaryId, order = null) {
    if (beneficiaryId && beneficiaryId === actor.id)
      throw httpError(403, 'لا يمكنك منح أو تسوية قيمة مالية لنفسك؛ يحتاج مسؤولًا آخر', 'financial_self_dealing_forbidden');
    if (order && [order.customer_id, order.captain_id].includes(actor.id))
      throw httpError(403, 'لا يمكنك تعديل رسوم أو تسوية طلب أنت طرف فيه؛ يحتاج مسؤولًا آخر', 'financial_self_dealing_forbidden');
  }
  function cleanReason(body, required = true) {
    const raw = body?.reason ?? body?.note;
    if (raw !== undefined && raw !== null && typeof raw !== 'string')
      throw httpError(422, 'اكتب سببًا واضحًا للإجراء', 'reason_invalid');
    const reason = String(raw || '').trim();
    if (reason.length > 500) throw httpError(422, 'السبب أطول من الحد المسموح (500 حرف)', 'reason_too_long');
    if (required && reason.length < 3) throw httpError(422, 'اكتب سببًا واضحًا للإجراء', 'reason_required');
    return reason || null;
  }
  function cleanManagerNote(body, required = false) {
    const raw = body?.managerNote;
    if (raw !== undefined && raw !== null && typeof raw !== 'string')
      throw httpError(422, 'ملاحظة المدير غير صحيحة', 'manager_note_invalid');
    const note = String(raw || '').trim();
    if (note.length > 500) throw httpError(422, 'ملاحظة المدير أطول من الحد المسموح (500 حرف)', 'manager_note_too_long');
    if (required && note.length < 3) throw httpError(422, 'ملاحظة للمدير إلزامية مع خصم خدمة العملاء', 'manager_note_required');
    return note || null;
  }
  function supportPreviewText(value) {
    const text = String(value || '').replace(/\s+/g, ' ').trim();
    return text.length > 120 ? `${text.slice(0, 119)}…` : text;
  }
  function supportThreadView(t, viewer) {
    if (!t) return null;
    const isOwner = viewer && viewer.id === t.user_id;
    const staffViewer = viewer && PRIVILEGED_ROLES.includes(viewer.role) && !isOwner;
    // List queries JOIN owner/assignee (owner_* / assignee_* columns) so an
    // inbox page costs one query, not two per thread; single-thread callers
    // without the JOIN fall back to the point lookups.
    const owner = !staffViewer ? null
      : t.owner_id !== undefined ? (t.owner_id ? { id: t.owner_id, name: t.owner_name, role: t.owner_role, status: t.owner_status, verification_status: t.owner_verification_status } : null)
      : one('SELECT id,name,role,status,verification_status FROM users WHERE id=?', t.user_id);
    const assignee = !staffViewer || !t.assigned_to ? null
      : t.assignee_id !== undefined ? (t.assignee_id ? { id: t.assignee_id, name: t.assignee_name, role: t.assignee_role } : null)
      : one('SELECT id,name,role FROM users WHERE id=?', t.assigned_to);
    const ordinarySupport = staffViewer && viewer.role === 'support';
    // Preview privacy: always the latest PUBLIC message, truncated, for
    // every viewer. Internal notes never surface in an inbox preview,
    // even for staff who may read them inside the thread.
    const previewRow = t.last_message_preview !== undefined
      ? { body: t.last_message_preview, created_at: t.last_message_preview_at, sender_role: t.last_message_preview_role }
      : one(`SELECT body,created_at,sender_role FROM support_messages
          WHERE thread_id=? AND is_internal=0 ORDER BY created_at DESC, id DESC LIMIT 1`, t.id);
    const lastMessage = supportPreviewText(previewRow?.body);
    return { id: t.id, userId: isOwner || (staffViewer && !ordinarySupport) ? t.user_id : null,
      user: owner ? (ordinarySupport
        ? { name: owner.name, role: owner.role, status: owner.status }
        : { id: owner.id, name: owner.name, role: owner.role, status: owner.status, verificationStatus: owner.verification_status }) : null,
      orderId: t.order_id, subject: t.subject, category: t.category, status: t.status,
      assignedTo: staffViewer ? t.assigned_to : null,
      assignee: assignee ? { id: assignee.id, name: assignee.name, role: assignee.role } : null,
      assigneeName: assignee?.name || null,
      slaDueAt: t.sla_due_at, firstResponseAt: t.first_response_at,
      lastMessage, preview: lastMessage,
      lastMessageAt: previewRow?.created_at || t.last_message_at,
      lastMessageSenderRole: previewRow?.sender_role || null,
      unread: isOwner ? t.user_unread : t.staff_unread,
      closedAt: t.closed_at, resolvedAt: t.resolved_at || null, assignedAt: t.assigned_at || null,
      cycleNo: Number(t.cycle_no || 1), reopenedCount: Number(t.reopened_count || 0),
      createdAt: t.created_at, updatedAt: t.updated_at };
  }
  // ---- Team task measurement: support lifecycle events + task sessions ----
  const SUPPORT_STATUSES = ['open', 'pending', 'assigned', 'waiting_customer', 'waiting_staff', 'resolved', 'closed'];
  const SUPPORT_TERMINAL_STATUSES = ['resolved', 'closed'];
  const TEAM_TASK_CATEGORIES = ['support', 'orders', 'verification', 'accounting', 'development', 'other'];
  function recordSupportEvent(threadId, actor, eventType, { fromStatus = null, toStatus = null, assigneeId = null, cycleNo = 1, metadata = {}, at = null } = {}) {
    run(`INSERT INTO support_thread_events(id,thread_id,actor_id,actor_role,event_type,from_status,to_status,assignee_id,cycle_no,metadata,created_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`, id('sev'), threadId, actor?.id || null, actor?.role || null,
      eventType, fromStatus, toStatus, assigneeId, Math.max(1, Number(cycleNo) || 1),
      JSON.stringify(metadata || {}), at || nowIso());
  }
  function durationStats(values) {
    const clean = values.filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b);
    if (!clean.length) return { count: 0, averageSeconds: null, medianSeconds: null, p90Seconds: null };
    const pick = (q) => clean[Math.min(clean.length - 1, Math.floor(q * clean.length))];
    return { count: clean.length,
      averageSeconds: Math.round(clean.reduce((a, b) => a + b, 0) / clean.length),
      medianSeconds: Math.round(pick(0.5)), p90Seconds: Math.round(pick(0.9)) };
  }
  const secondsBetween = (from, to) => {
    const a = Date.parse(from || ''); const b = Date.parse(to || '');
    return Number.isFinite(a) && Number.isFinite(b) && b >= a ? (b - a) / 1000 : null;
  };
  function teamTaskView(row, now = Date.now()) {
    if (!row) return null;
    const runningSeconds = row.status === 'running' && row.last_resumed_at
      ? Math.max(0, Math.floor((now - Date.parse(row.last_resumed_at)) / 1000)) : 0;
    return { id: row.id, userId: row.user_id, userName: row.user_name || null,
      title: row.title, category: row.category, threadId: row.thread_id, orderId: row.order_id,
      status: row.status, startedAt: row.started_at, lastResumedAt: row.last_resumed_at,
      pausedAt: row.paused_at, closedAt: row.closed_at, closedBy: row.closed_by || null,
      accumulatedSeconds: Number(row.accumulated_seconds || 0),
      elapsedSeconds: Number(row.accumulated_seconds || 0) + runningSeconds,
      stale: row.status === 'running' && runningSeconds > 8 * 3600,
      note: row.note || null, createdAt: row.created_at, updatedAt: row.updated_at };
  }
  function buildTeamMetrics({ threads, events, tasks, days, scope, now = Date.now(), viewerId = null, truncated = {}, periodStart = null }) {
    const decisionMinimumSample = 30;
    const supportTruncated = Boolean(truncated.threads || truncated.events);
    const byThread = new Map();
    for (const e of events) {
      if (!byThread.has(e.thread_id)) byThread.set(e.thread_id, []);
      byThread.get(e.thread_id).push(e);
    }
    const firstResponse = []; const assignment = []; const resolution = [];
    let slaMet = 0; let slaBreached = 0; let slaPendingOverdue = 0;
    let closedWithoutReply = 0; let terminalCycles = 0; let escalated = 0;
    const closedWithoutReplyActors = [];
    for (const t of threads) {
      const evs = (byThread.get(t.id) || []).slice().sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)) || String(a.id).localeCompare(String(b.id)));
      const firstAssign = evs.find((e) => ['assigned', 'claimed', 'transferred'].includes(e.event_type));
      const assignAt = firstAssign?.created_at || t.assigned_at;
      const as = secondsBetween(t.created_at, assignAt);
      if (as !== null) assignment.push(as);
      // SLA is per cycle: a reopen starts a fresh 24h clock and needs a
      // fresh staff reply. Closing a cycle with no staff reply is a
      // breach, never a met SLA (anti-gaming: close != solve).
      let cycleStart = t.created_at; let cycleResponseAt = null; let sawResolutionEvent = false;
      const settleCycle = (terminalEvent) => {
        const due = Date.parse(cycleStart) + 24 * 3600 * 1000;
        if (cycleResponseAt) {
          const fr = secondsBetween(cycleStart, cycleResponseAt);
          if (fr !== null) firstResponse.push(fr);
          if (Date.parse(cycleResponseAt) <= due) slaMet += 1; else slaBreached += 1;
        } else if (terminalEvent) {
          slaBreached += 1; closedWithoutReply += 1;
          closedWithoutReplyActors.push({ actorId: terminalEvent.actor_id, actorName: terminalEvent.actor_name,
            actorRole: terminalEvent.actor_role || null });
        } else if (now > due) slaPendingOverdue += 1;
      };
      for (const e of evs) {
        let meta = null; try { meta = e.metadata ? JSON.parse(e.metadata) : null; } catch { meta = null; }
        if (meta?.escalated) escalated += 1;
        if (e.event_type === 'created' && meta?.proactive) cycleResponseAt = cycleResponseAt || e.created_at;
        if (['first_response', 'staff_reply'].includes(e.event_type)) cycleResponseAt = cycleResponseAt || e.created_at;
        if (['resolved', 'closed'].includes(e.event_type)) {
          sawResolutionEvent = true; terminalCycles += 1;
          const rs = secondsBetween(cycleStart, e.created_at);
          if (rs !== null) resolution.push(rs);
          settleCycle(e); cycleResponseAt = null;
        }
        if (e.event_type === 'reopened') { cycleStart = e.created_at; cycleResponseAt = null; }
      }
      if (!evs.length) {
        // Legacy thread without events: fall back to thread timestamps.
        if (SUPPORT_TERMINAL_STATUSES.includes(t.status)) {
          terminalCycles += 1;
          const rs = secondsBetween(t.created_at, t.resolved_at || t.closed_at);
          if (rs !== null) resolution.push(rs);
          cycleResponseAt = t.first_response_at || null;
          settleCycle({ actor_id: null, actor_name: null });
        } else {
          cycleResponseAt = t.first_response_at || null;
          settleCycle(null);
        }
      } else if (!SUPPORT_TERMINAL_STATUSES.includes(t.status)) {
        settleCycle(null);
      }
    }
    const countType = (type) => events.filter((e) => e.event_type === type).length;
    const resolvedEvents = countType('resolved') + countType('closed');
    const reopened = countType('reopened');
    const staffMap = new Map();
    const staffRow = (uid, name) => {
      if (!uid) return null;
      if (!staffMap.has(uid)) staffMap.set(uid, { userId: uid, name: name || null, assigned: 0,
        firstResponses: 0, staffReplies: 0, resolved: 0, reopened: 0, closedWithoutReply: 0, escalated: 0, taskSessions: 0, taskSeconds: 0, runningTasks: 0 });
      const row = staffMap.get(uid); if (name && !row.name) row.name = name; return row;
    };
    for (const e of events) {
      const staffActor = !e.actor_role || ['support', 'admin', 'developer'].includes(e.actor_role);
      if (['assigned', 'claimed'].includes(e.event_type)) { const r = staffRow(e.assignee_id || e.actor_id, e.assignee_name || e.actor_name); if (r) r.assigned += 1; }
      if (e.event_type === 'transferred') { const r = staffRow(e.assignee_id, e.assignee_name); if (r) r.assigned += 1; }
      if (staffActor && e.event_type === 'first_response') { const r = staffRow(e.actor_id, e.actor_name); if (r) r.firstResponses += 1; }
      if (staffActor && e.event_type === 'staff_reply') { const r = staffRow(e.actor_id, e.actor_name); if (r) r.staffReplies += 1; }
      if (staffActor && ['resolved', 'closed'].includes(e.event_type)) { const r = staffRow(e.actor_id, e.actor_name); if (r) r.resolved += 1; }
      if (staffActor && e.event_type === 'reopened') { const r = staffRow(e.actor_id, e.actor_name); if (r) r.reopened += 1; }
      let eMeta = null; try { eMeta = e.metadata ? JSON.parse(e.metadata) : null; } catch { eMeta = null; }
      if (staffActor && eMeta?.escalated) { const r = staffRow(e.actor_id, e.actor_name); if (r) r.escalated += 1; }
    }
    for (const a of closedWithoutReplyActors) {
      if (a.actorRole && !['support', 'admin', 'developer'].includes(a.actorRole)) continue;
      const r = staffRow(a.actorId, a.actorName); if (r) r.closedWithoutReply += 1;
    }
    let taskSeconds = 0; let runningTasks = 0; let pausedTasks = 0; let closedTasks = 0; let staleTasks = 0;
    const byCategory = {};
    for (const task of tasks) {
      const view = teamTaskView(task, now);
      taskSeconds += view.elapsedSeconds;
      if (task.status === 'running') runningTasks += 1;
      if (task.status === 'paused') pausedTasks += 1;
      if (task.status === 'closed') closedTasks += 1;
      if (view.stale) staleTasks += 1;
      byCategory[task.category] = byCategory[task.category] || { sessions: 0, seconds: 0 };
      byCategory[task.category].sessions += 1; byCategory[task.category].seconds += view.elapsedSeconds;
      const r = staffRow(task.user_id, task.user_name);
      if (r) { r.taskSessions += 1; r.taskSeconds += view.elapsedSeconds; if (task.status === 'running') r.runningTasks += 1; }
    }
    const byStatus = {}; const byThreadCategory = {};
    for (const t of threads) {
      byStatus[t.status] = (byStatus[t.status] || 0) + 1;
      byThreadCategory[t.category || 'general'] = (byThreadCategory[t.category || 'general'] || 0) + 1;
    }
    const slaTotal = slaMet + slaBreached;
    return { days, scope, generatedAt: new Date(now).toISOString(),
      measurement: { definition: 'support_threads_created_in_rolling_period_with_all_recorded_cycle_events',
        taskDefinition: 'task_sessions_created_in_period_or_still_open_elapsed_to_generated_at',
        source: 'existing_support_thread_events_and_team_task_sessions',
        periodStart, periodEnd: new Date(now).toISOString(), rollingDays: days,
        decisionMinimumSample, truncated: { threads: Boolean(truncated.threads),
          events: Boolean(truncated.events), tasks: Boolean(truncated.tasks) } },
      support: { threads: threads.length,
        open: threads.filter((t) => !SUPPORT_TERMINAL_STATUSES.includes(t.status)).length,
        unassigned: threads.filter((t) => !t.assigned_to && !SUPPORT_TERMINAL_STATUSES.includes(t.status)).length,
        resolved: threads.filter((t) => t.status === 'resolved').length,
        closed: threads.filter((t) => t.status === 'closed').length,
        reopened, reopenDenominator: resolvedEvents,
        reopenDecisionReady: !supportTruncated && resolvedEvents >= decisionMinimumSample,
        reopenRate: resolvedEvents ? Math.round((reopened / resolvedEvents) * 1000) / 10 : null,
        closedWithoutReply, terminalCycles, escalated,
        closedWithoutReplyDecisionReady: !supportTruncated && terminalCycles >= decisionMinimumSample,
        closedWithoutReplyRate: terminalCycles ? Math.round((closedWithoutReply / terminalCycles) * 1000) / 10 : null,
        firstResponse: durationStats(firstResponse), assignment: durationStats(assignment),
        resolution: durationStats(resolution),
        sla: { targetHours: 24, met: slaMet, breached: slaBreached, pendingOverdue: slaPendingOverdue,
          denominator: slaTotal, decisionReady: !supportTruncated && slaTotal >= decisionMinimumSample,
          rate: slaTotal ? Math.round((slaMet / slaTotal) * 1000) / 10 : null },
        byStatus, byCategory: byThreadCategory },
      tasks: { sessions: tasks.length, running: runningTasks, paused: pausedTasks,
        closed: closedTasks, staleRunning: staleTasks, totalSeconds: taskSeconds, byCategory },
      staff: [...staffMap.values()]
        .filter((row) => scope !== 'own' || row.userId === viewerId)
        .sort((a, b) => (b.resolved + b.firstResponses) - (a.resolved + a.firstResponses)) };
  }
  // First-use measurement from existing account/order/offer rows only:
  // aggregate counts/rates/medians, no IDs or personal data in the
  // result, no app-open tracking and no step drop-off claim (that would
  // need behavioural events we deliberately do not collect). Time is
  // account creation -> first recorded action, not app open -> publish.
  // Cohorts under 5 accounts are suppressed whole. The cohort is mature:
  // accounts created [2*days, days) ago, each followed for exactly days,
  // so a just-created account cannot dilute the rate. Rates under 30
  // accounts are shown with counts but marked not decision-ready.
  function onboardingCohort(rows, field, { withMedian = true, followUpDays = null, decisionBlocked = false } = {}) {
    if (rows.length < 5) {
      return { suppressed: true, accounts: null, completed: null, completionRate: null,
        medianSeconds: null, decisionReady: false };
    }
    const completedRows = rows.filter((row) => {
      if (!row[field]) return false;
      if (!followUpDays) return true;
      const elapsed = secondsBetween(row.created_at, row[field]);
      return elapsed !== null && elapsed <= followUpDays * 86400;
    });
    const durations = withMedian
      ? completedRows.map((row) => secondsBetween(row.created_at, row[field])).filter((v) => v !== null)
      : [];
    return { suppressed: false, accounts: rows.length, completed: completedRows.length,
      completionRate: Math.round((completedRows.length / rows.length) * 1000) / 10,
      decisionReady: !decisionBlocked && rows.length >= 30,
      medianSeconds: withMedian ? durationStats(durations).medianSeconds : null };
  }
  function onboardingMetricsFor(days, nowMs = Date.now()) {
    const cap = 20000;
    const cohortStart = new Date(nowMs - days * 2 * 86400000).toISOString();
    const cohortEnd = new Date(nowMs - days * 86400000).toISOString();
    const customerFetched = all(`SELECT u.created_at, MIN(o.created_at) first_order_at
      FROM users u LEFT JOIN orders o ON o.customer_id=u.id
      WHERE u.role='customer' AND u.deleted_at IS NULL AND u.created_at>=? AND u.created_at<?
      GROUP BY u.id, u.created_at ORDER BY u.created_at DESC LIMIT ?`, cohortStart, cohortEnd, cap + 1);
    const captainFetched = all(`SELECT u.created_at, u.verification_status,
        MIN(of.created_at) first_offer_at,
        MIN(CASE WHEN of.status='accepted' THEN of.updated_at END) first_accepted_at
      FROM users u LEFT JOIN offers of ON of.captain_id=u.id
      WHERE u.role='captain' AND u.deleted_at IS NULL AND u.created_at>=? AND u.created_at<?
      GROUP BY u.id, u.created_at, u.verification_status ORDER BY u.created_at DESC LIMIT ?`, cohortStart, cohortEnd, cap + 1);
    const customers = customerFetched.slice(0, cap);
    const captains = captainFetched.slice(0, cap);
    const truncated = customerFetched.length > cap || captainFetched.length > cap;
    return {
      definition: 'mature_account_cohort_equal_follow_up_to_first_recorded_action',
      source: 'existing_account_order_offer_rows', cohortStart, cohortEnd,
      followUpDays: days, causalClaim: false, decisionMinimumSample: 30,
      captainVerifiedDefinition: 'currently_verified_snapshot_of_mature_cohort',
      truncated,
      customer: onboardingCohort(customers, 'first_order_at', { followUpDays: days, decisionBlocked: truncated }),
      captainFirstOffer: onboardingCohort(captains, 'first_offer_at', { followUpDays: days, decisionBlocked: truncated }),
      captainFirstAccepted: onboardingCohort(captains, 'first_accepted_at', { followUpDays: days, decisionBlocked: truncated }),
      captainVerified: onboardingCohort(
        captains.map((row) => ({ ...row, verified_at: row.verification_status === 'verified' ? row.created_at : null })),
        'verified_at', { withMedian: false, decisionBlocked: truncated }),
    };
  }
  // Retention measurement only (no new reward, no causal claim): a
  // mature cohort whose first completed order / first coupon redemption
  // fell in the prior window, followed for the same number of days as
  // the selected period, compared with the equal window before it.
  // Existing order/redemption rows only, aggregate-only, cohorts under
  // 5 suppressed whole. A difference here never proves a coupon caused
  // a return; that would need a pre-registered control group.
  function retentionCohort(row) {
    const accounts = Number(row?.accounts || 0);
    const returned = Number(row?.returned || 0);
    if (accounts < 5) {
      return { suppressed: true, accounts: null, returned: null, returnRate: null, decisionReady: false };
    }
    return { suppressed: false, accounts, returned, decisionReady: accounts >= 30,
      returnRate: Math.round((returned / accounts) * 1000) / 10 };
  }
  function retentionComparison(current, previous) {
    const decisionReady = Boolean(current.decisionReady && previous.decisionReady);
    return { current, previous, decisionReady,
      deltaPercentagePoints: !decisionReady || current.returnRate === null || previous.returnRate === null
        ? null : Math.round((current.returnRate - previous.returnRate) * 10) / 10 };
  }
  function retentionRoleCohort(column, start, end, days) {
    return retentionCohort(one(`WITH firsts AS (
        SELECT ${column} user_id, MIN(completed_at) first_at FROM orders
        WHERE status='completed' AND completed_at IS NOT NULL AND ${column} IS NOT NULL
        GROUP BY ${column})
      SELECT COUNT(*) accounts,
        COALESCE(SUM(CASE WHEN EXISTS (
          SELECT 1 FROM orders o WHERE o.${column}=firsts.user_id
            AND o.status='completed' AND o.completed_at>firsts.first_at
            AND o.completed_at<=strftime('%Y-%m-%dT%H:%M:%fZ', firsts.first_at, ?)
        ) THEN 1 ELSE 0 END),0) returned
      FROM firsts WHERE first_at>=? AND first_at<?`,
    `+${days} days`, start, end));
  }
  function retentionCouponCohort(start, end, days) {
    return retentionCohort(one(`WITH firsts AS (
        SELECT r.user_id, r.reward_type, r.created_at first_at
        FROM coupon_redemptions r
        WHERE NOT EXISTS (
          SELECT 1 FROM coupon_redemptions earlier
          WHERE earlier.user_id=r.user_id
            AND (earlier.created_at<r.created_at
              OR (earlier.created_at=r.created_at AND earlier.id<r.id))))
      SELECT COUNT(DISTINCT user_id) accounts,
        COUNT(DISTINCT CASE WHEN EXISTS (
          SELECT 1 FROM orders o
          WHERE o.status='completed' AND o.completed_at>firsts.first_at
            AND o.completed_at<=strftime('%Y-%m-%dT%H:%M:%fZ', firsts.first_at, ?)
            AND ((firsts.reward_type='fare_credit' AND o.customer_id=firsts.user_id)
              OR (firsts.reward_type<>'fare_credit' AND o.captain_id=firsts.user_id))
        ) THEN user_id END) returned
      FROM firsts WHERE first_at>=? AND first_at<?`,
    `+${days} days`, start, end));
  }
  function retentionMetricsFor(days, nowMs = Date.now()) {
    const dayMs = 86400000;
    const at = (offsetDays) => new Date(nowMs - offsetDays * dayMs).toISOString();
    const currentStart = at(days * 2); const currentEnd = at(days);
    const previousStart = at(days * 3); const previousEnd = currentStart;
    return {
      definition: 'mature_first_event_cohort_equal_follow_up_previous_period_descriptive',
      source: 'existing_completed_order_and_coupon_redemption_rows',
      currentCohortStart: currentStart, currentCohortEnd: currentEnd,
      previousCohortStart: previousStart, previousCohortEnd: previousEnd,
      followUpDays: days, decisionMinimumSample: 30,
      causalClaim: false,
      customer: retentionComparison(
        retentionRoleCohort('customer_id', currentStart, currentEnd, days),
        retentionRoleCohort('customer_id', previousStart, previousEnd, days)),
      captain: retentionComparison(
        retentionRoleCohort('captain_id', currentStart, currentEnd, days),
        retentionRoleCohort('captain_id', previousStart, previousEnd, days)),
      coupon: retentionComparison(
        retentionCouponCohort(currentStart, currentEnd, days),
        retentionCouponCohort(previousStart, previousEnd, days)),
    };
  }
  function teamMetricsFor(user, days) {
    const now = Date.now();
    const since = new Date(now - days * 86400000).toISOString();
    const manage = hasCap(user, 'team.tasks.manage') || ['admin', 'developer'].includes(user.role);
    const scope = manage ? 'team' : 'own';
    const threadCap = 5000; const eventCap = 20000; const taskCap = 2000;
    const threadsFetched = manage
      ? all('SELECT * FROM support_threads WHERE created_at>=? ORDER BY created_at DESC LIMIT ?', since, threadCap + 1)
      : all(`SELECT DISTINCT t.* FROM support_threads t LEFT JOIN support_thread_events e ON e.thread_id=t.id
          WHERE t.created_at>=? AND (t.assigned_to=? OR e.actor_id=? OR e.assignee_id=?) ORDER BY t.created_at DESC LIMIT ?`,
          since, user.id, user.id, user.id, threadCap + 1);
    const threads = threadsFetched.slice(0, threadCap);
    const threadIds = new Set(threads.map((t) => t.id));
    // Events belong to the same created-in-period thread cohort. Fetching
    // by event date alone mixed old threads into reopen/escalation/staff
    // counts while excluding later cycle events of period threads.
    const eventsFetched = manage
      ? all(`SELECT e.*, actor.name actor_name, assignee.name assignee_name FROM support_thread_events e
          JOIN support_threads t ON t.id=e.thread_id
          LEFT JOIN users actor ON actor.id=e.actor_id LEFT JOIN users assignee ON assignee.id=e.assignee_id
          WHERE t.created_at>=? ORDER BY e.created_at DESC, e.id DESC LIMIT ?`, since, eventCap + 1)
      : all(`SELECT e.*, actor.name actor_name, assignee.name assignee_name FROM support_thread_events e
          JOIN support_threads t ON t.id=e.thread_id
          LEFT JOIN users actor ON actor.id=e.actor_id LEFT JOIN users assignee ON assignee.id=e.assignee_id
          WHERE t.created_at>=? AND (t.assigned_to=? OR EXISTS (
            SELECT 1 FROM support_thread_events mine WHERE mine.thread_id=t.id
              AND (mine.actor_id=? OR mine.assignee_id=?)))
          ORDER BY e.created_at DESC, e.id DESC LIMIT ?`,
          since, user.id, user.id, user.id, eventCap + 1);
    const events = eventsFetched.slice(0, eventCap)
      .filter((e) => threadIds.has(e.thread_id)).reverse();
    const tasksFetched = manage
      ? all(`SELECT s.*, u.name user_name FROM team_task_sessions s LEFT JOIN users u ON u.id=s.user_id
          WHERE s.created_at>=? OR s.status IN ('running','paused') ORDER BY s.updated_at DESC LIMIT ?`, since, taskCap + 1)
      : all(`SELECT s.*, u.name user_name FROM team_task_sessions s LEFT JOIN users u ON u.id=s.user_id
          WHERE s.user_id=? AND (s.created_at>=? OR s.status IN ('running','paused')) ORDER BY s.updated_at DESC LIMIT ?`,
          user.id, since, taskCap + 1);
    const tasks = tasksFetched.slice(0, taskCap);
    return { ...buildTeamMetrics({ threads, events, tasks, days, scope, now,
        viewerId: user.id, periodStart: since,
        truncated: { threads: threadsFetched.length > threadCap,
          events: eventsFetched.length > eventCap, tasks: tasksFetched.length > taskCap } }),
      onboarding: manage ? onboardingMetricsFor(days, now) : null,
      retention: manage ? retentionMetricsFor(days, now) : null };
  }
  // captain_net_fare is already fare minus the charged platform fee. The
  // platform_fee and fee_exemption_applied rows are explanatory breakdowns of
  // that same net amount, so counting them in a user balance/statement would
  // deduct (or credit) the fee a second time.
  const INFORMATIONAL_LEDGER_TYPES = ['platform_fee', 'fee_exemption_applied', 'customer_fee', 'captain_debt_accrued', 'captain_debt_settlement'];
  // Non-money coupon rewards (points / exempt orders) are zero-EGP ledger
  // rows with the quantity in metadata; legacy rows carried the quantity in
  // amount, so they (and reversals of them) never enter a money balance.
  const NON_MONETARY_LEDGER_TYPES = ['coupon_negotiation_points', 'coupon_fee_exempt_orders', 'negotiation_points_clawback', 'negotiation_points_release', 'negotiation_points_held_offset'];
  const ledgerBalanceSql = `type NOT IN (${[...INFORMATIONAL_LEDGER_TYPES, ...NON_MONETARY_LEDGER_TYPES].map((t) => `'${t}'`).join(',')})
    AND NOT (type='reversal' AND EXISTS (SELECT 1 FROM ledger original
      WHERE original.reference=json_extract(ledger.metadata,'$.reversesReference')
        AND original.type IN (${[...INFORMATIONAL_LEDGER_TYPES, ...NON_MONETARY_LEDGER_TYPES].map((t) => `'${t}'`).join(',')})))`;
  function feeExemptOrdersTotal(user) {
    if (!user) return 0;
    const stamp = nowIso();
    const granted = one(`SELECT COALESCE(SUM(orders_remaining),0) total FROM fee_exemptions
      WHERE user_id=? AND kind='orders' AND status='active' AND orders_remaining>0
        AND (starts_at IS NULL OR starts_at<=?) AND (expires_at IS NULL OR expires_at>?)`, user.id, stamp, stamp);
    return Number(user.fee_exempt_orders || 0) + Number(granted?.total || 0);
  }
  function accountingSummary(from = null, to = null, userId = null) {
    // Date-only filters are Cairo calendar days; grouping below is Cairo
    // daily/monthly, never UTC substr (a Cairo Jan-1 entry used to land
    // in December, and to=2026-01-31 excluded that whole day).
    const range = domain.accountingDateRange(from, to);
    if (range.error === 'invalid') throw httpError(422, 'تاريخ التصفية غير صحيح', 'invalid_accounting_date');
    if (range.error === 'range') throw httpError(422, 'نطاق تاريخ المحاسبة غير صحيح', 'invalid_accounting_date_range');
    const where = ['1=1']; const params = [];
    if (range.fromInstant) { where.push('created_at>=?'); params.push(range.fromInstant); }
    if (range.toExclusive) { where.push('created_at<?'); params.push(range.toExclusive); }
    if (userId) { where.push('user_id=?'); params.push(userId); }
    const w = where.join(' AND ');
    const byType = all(`SELECT type, COUNT(*) c, COALESCE(SUM(amount),0) total FROM ledger WHERE ${w} GROUP BY type ORDER BY type`, ...params);
    const get = (types) => byType.filter((r) => types.includes(r.type)).reduce((a, r) => a + Number(r.total || 0), 0);
    // Effective totals: a reversal counts against its ORIGINAL type, so
    // reversing a fee reduction / fare-credit grant nets that category to
    // zero instead of leaving it overstated with a stray reversal row.
    const lw = where.map((clause) => clause.replaceAll('created_at', 'l.created_at').replaceAll('user_id', 'l.user_id')).join(' AND ');
    const effective = all(`SELECT CASE WHEN l.type='reversal' AND original.id IS NOT NULL THEN original.type ELSE l.type END type,
        COALESCE(SUM(l.amount),0) total
      FROM ledger l LEFT JOIN ledger original
        ON l.type='reversal' AND original.reference=json_extract(l.metadata,'$.reversesReference')
      WHERE ${lw} GROUP BY 1`, ...params);
    const getEff = (types) => effective.filter((r) => types.includes(r.type)).reduce((a, r) => a + Number(r.total || 0), 0);
    const rewardRows = all(`SELECT l.type, l.amount, l.metadata, original.type original_type,
        original.amount original_amount, original.metadata original_metadata
      FROM ledger l LEFT JOIN ledger original
        ON l.type='reversal' AND original.reference=json_extract(l.metadata,'$.reversesReference')
      WHERE ${lw} AND (l.type IN (${NON_MONETARY_LEDGER_TYPES.map((t) => `'${t}'`).join(',')})
        OR original.type IN (${NON_MONETARY_LEDGER_TYPES.map((t) => `'${t}'`).join(',')}))`, ...params);
    const nonMonetaryCouponRewards = { negotiationPoints: 0, feeExemptOrders: 0 };
    for (const row of rewardRows) {
      const type = row.type === 'reversal' ? row.original_type : row.type;
      const meta = parseLedgerMetadata(row.type === 'reversal' ? { metadata: row.original_metadata } : row);
      const quantity = Number(meta.rewardAmount ?? (row.type === 'reversal' ? row.original_amount : row.amount) ?? 0);
      const signed = row.type === 'reversal' ? -quantity : quantity;
      if (type === 'coupon_negotiation_points') nonMonetaryCouponRewards.negotiationPoints += signed;
      if (type === 'coupon_fee_exempt_orders') nonMonetaryCouponRewards.feeExemptOrders += signed;
    }
    const monetaryRow = one(`SELECT COUNT(*) c, COALESCE(SUM(amount),0) total FROM ledger WHERE ${w} AND ${ledgerBalanceSql}`, ...params);
    const monetaryTotal = Number(monetaryRow?.total || 0);
    const periodRows = (kind, cap) => {
      const meta = domain.cairoPeriodBuckets(kind, range, new Date(), cap);
      const cases = meta.buckets.map(() => 'WHEN created_at>=? AND created_at<? THEN ?').join(' ');
      const caseParams = meta.buckets.flatMap((b) => [b.from, b.to, b.period]);
      const rows = all(`SELECT period, COUNT(*) c, COALESCE(SUM(amount),0) total FROM (
          SELECT CASE ${cases} END period, amount FROM ledger WHERE ${w} AND ${ledgerBalanceSql})
        WHERE period IS NOT NULL GROUP BY period ORDER BY period DESC`, ...caseParams, ...params);
      return { rows, meta };
    };
    const dailyResult = periodRows('daily', 62);
    const monthlyResult = periodRows('monthly', 24);
    const day = dailyResult.rows; const month = monthlyResult.rows;
    const balancesFetched = all(`SELECT user_id, COALESCE(SUM(amount),0) balance, COUNT(*) entries FROM ledger WHERE ${w} AND ${ledgerBalanceSql} AND user_id IS NOT NULL GROUP BY user_id ORDER BY ABS(balance) DESC LIMIT 201`, ...params);
    const balances = balancesFetched.slice(0, 200);
    const balancesTotalUsers = Number(one(`SELECT COUNT(DISTINCT user_id) c FROM ledger WHERE ${w} AND ${ledgerBalanceSql} AND user_id IS NOT NULL`, ...params)?.c || 0);
    // exemptionsGranted follows the same user/date filters as the rest of
    // the summary and counts only grants in force now: a captain statement
    // must not show the whole platform's grants, nor expired/future ones.
    const stamp = nowIso();
    const exWhere = ["status='active'", '(starts_at IS NULL OR starts_at<=?)', '(expires_at IS NULL OR expires_at>?)'];
    const exParams = [stamp, stamp];
    if (userId) { exWhere.push('user_id=?'); exParams.push(userId); }
    if (range.fromInstant) { exWhere.push('created_at>=?'); exParams.push(range.fromInstant); }
    if (range.toExclusive) { exWhere.push('created_at<?'); exParams.push(range.toExclusive); }
    const exemptionsGranted = one(`SELECT COUNT(*) c FROM fee_exemptions WHERE ${exWhere.join(' AND ')}`, ...exParams).c;
    // Explicit units/signs (EGP): standardPlatformFees is the fee before
    // grant relief; feeExemptionRelief + feeAdjustments (net of reversals)
    // reduce it to netPlatformFees. platformFees is the net alias.
    const standardPlatformFees = domain.money(-getEff(['platform_fee']) + getEff(['fee_exemption_applied']));
    const feeExemptionRelief = domain.money(getEff(['fee_exemption_applied']));
    const feeAdjustments = domain.money(getEff(['fee_waiver','fee_reduction','fee_refund','fee_adjustment']));
    const netPlatformFees = domain.money(standardPlatformFees - feeExemptionRelief - feeAdjustments);
    const couponFareCreditGranted = domain.money(getEff(['coupon_fare_credit']));
    const couponFareCreditApplied = domain.money(-getEff(['coupon_fare_credit_applied']));
    const shownTotal = (rows) => domain.money(rows.reduce((a, r) => a + Number(r.total || 0), 0));
    const shownEntries = (rows) => rows.reduce((a, r) => a + Number(r.c || 0), 0);
    const dailyShown = shownTotal(day); const monthlyShown = shownTotal(month);
    const balancesShown = domain.money(balances.reduce((a, r) => a + Number(r.balance || 0), 0));
    return { byType, daily: day, monthly: month, balances, unit: 'EGP',
      timezone: 'Africa/Cairo',
      range: { from, to, fromInstant: range.fromInstant, toExclusive: range.toExclusive,
        fromDateOnly: range.fromDateOnly, toDateOnly: range.toDateOnly },
      // Truncation is explicit, never silent: shown + outside = total.
      periodMeta: {
        daily: { cap: dailyResult.meta.cap, totalPeriods: dailyResult.meta.totalPeriods,
          truncated: dailyResult.meta.truncated, shownTotal: dailyShown,
          outsideShownTotal: domain.money(monetaryTotal - dailyShown),
          shownEntries: shownEntries(day),
          outsideShownEntries: Number(monetaryRow?.c || 0) - shownEntries(day) },
        monthly: { cap: monthlyResult.meta.cap, totalPeriods: monthlyResult.meta.totalPeriods,
          truncated: monthlyResult.meta.truncated, shownTotal: monthlyShown,
          outsideShownTotal: domain.money(monetaryTotal - monthlyShown),
          shownEntries: shownEntries(month),
          outsideShownEntries: Number(monetaryRow?.c || 0) - shownEntries(month) },
        balances: { cap: 200, totalUsers: balancesTotalUsers,
          truncated: balancesFetched.length > 200, shownTotal: balancesShown,
          outsideShownTotal: domain.money(monetaryTotal - balancesShown) },
      },
      standardPlatformFees, feeExemptionRelief, feeAdjustments, netPlatformFees,
      platformFees: netPlatformFees,
      customerFees: domain.money(-getEff(['customer_fee'])),
      captainDebtAccrued: domain.money(-getEff(['captain_debt_accrued'])),
      captainDebtSettled: domain.money(getEff(['captain_debt_settlement'])),
      captainDebtOutstanding: domain.money(Math.max(0,
        Number(one(`SELECT COALESCE(SUM(COALESCE(platform_fee,0)+COALESCE(customer_fee,0)),0) total
          FROM orders WHERE status='completed' AND debt_applied_at IS NOT NULL
          ${userId ? 'AND captain_id=?' : ''}`, ...(userId ? [userId] : []))?.total || 0)
        - Number(one(`SELECT COALESCE(SUM(amount),0) total FROM ledger
          WHERE type='captain_debt_settlement' ${userId ? 'AND user_id=?' : ''}`,
          ...(userId ? [userId] : []))?.total || 0))),
      couponFareCreditGranted, couponFareCreditApplied,
      couponFareCreditLiability: domain.money(couponFareCreditGranted - couponFareCreditApplied),
      fareCredits: couponFareCreditApplied,
      // Purchase rows are negative in the captain balance (he paid the
      // platform); magnitude is platform revenue. ABS keeps legacy
      // positive-signed rows readable without rewriting history.
      pointPurchases: domain.money(Math.abs(getEff(['negotiation_points_purchase']))),
      pointRefunds: domain.money(Math.abs(getEff(['negotiation_points_refund']))),
      couponCosts: couponFareCreditApplied, nonMonetaryCouponRewards,
      exemptionsGranted, monetaryLedgerTotal: domain.money(monetaryTotal),
      totalLedger: domain.money(monetaryTotal) };
  }

  // Monthly platform-economy measurement (Africa/Cairo calendar month).
  // Measurement only: no price, fee tier or reward value changes here.
  // Standard = fee before relief, collected = charged fee on completed
  // orders, waived = standard - collected explained per exemption source
  // (counter = referral/coupon balance, grant = admin grant by kind).
  // Waived is forgone revenue, never subtracted again as a cash cost.
  // Contribution = net collected fees + net point revenue
  //              - applied fare credit - operator-entered operating costs.
  // Reconciliation compares orders, fee_exemption_uses and ledger; any
  // gap is reported as a named discrepancy, never silently absorbed.
  function platformEconomyReport(monthKey, operatingCostsInput = 0) {
    const range = domain.cairoMonthRange(monthKey);
    if (!range) throw httpError(422, 'الشهر غير صحيح، اكتبه بصيغة 2026-12', 'invalid_economy_month');
    const operatingCosts = domain.money(operatingCostsInput ?? 0);
    if (operatingCosts === null || operatingCosts < 0 || operatingCosts > 10000000)
      throw httpError(422, 'تكاليف التشغيل غير صحيحة', 'invalid_operating_costs');
    const { from, to } = range;
    const orders = one(`SELECT COUNT(*) completed,
        COALESCE(SUM(final_fare),0) gross_fares,
        COALESCE(SUM(COALESCE(standard_platform_fee,0)),0) standard_fees,
        COALESCE(SUM(COALESCE(platform_fee,0)),0) collected_fees,
        COALESCE(SUM(COALESCE(fare_credit_applied,0)),0) fare_credit_applied,
        SUM(CASE WHEN standard_platform_fee IS NULL THEN 1 ELSE 0 END) missing_standard
      FROM orders WHERE status='completed' AND completed_at>=? AND completed_at<?`, from, to);
    const waivedRows = all(`SELECT u.source, u.kind, COUNT(*) uses,
        COALESCE(SUM(u.standard_fee-u.charged_fee),0) waived
      FROM fee_exemption_uses u JOIN orders o ON o.id=u.order_id
      WHERE o.status='completed' AND o.completed_at>=? AND o.completed_at<?
      GROUP BY u.source, u.kind ORDER BY u.source, u.kind`, from, to);
    const waivedBySource = waivedRows.map((r) => ({
      source: r.source, kind: r.kind, uses: Number(r.uses), waived: domain.money(r.waived),
    }));
    const waivedExplained = domain.money(waivedBySource.reduce((a, r) => a + r.waived, 0));
    const effective = all(`SELECT CASE WHEN l.type='reversal' AND original.id IS NOT NULL THEN original.type ELSE l.type END type,
        COALESCE(SUM(l.amount),0) total, COUNT(*) entries
      FROM ledger l LEFT JOIN ledger original
        ON l.type='reversal' AND original.reference=json_extract(l.metadata,'$.reversesReference')
      WHERE l.created_at>=? AND l.created_at<? GROUP BY 1`, from, to);
    const getEff = (types) => effective.filter((r) => types.includes(r.type))
      .reduce((a, r) => a + Number(r.total || 0), 0);
    const quantityRows = all(`SELECT l.type, l.amount, l.metadata, original.type original_type,
        original.amount original_amount, original.metadata original_metadata
      FROM ledger l LEFT JOIN ledger original
        ON l.type='reversal' AND original.reference=json_extract(l.metadata,'$.reversesReference')
      WHERE l.created_at>=? AND l.created_at<?
        AND (l.type IN ('negotiation_points_purchase','negotiation_points_refund',
                        'negotiation_points_clawback','negotiation_points_release','negotiation_points_held_offset',
                        'coupon_negotiation_points','coupon_fee_exempt_orders')
          OR original.type IN ('negotiation_points_purchase','negotiation_points_refund',
                        'negotiation_points_clawback','negotiation_points_release','negotiation_points_held_offset',
                        'coupon_negotiation_points','coupon_fee_exempt_orders'))`, from, to);
    const quantities = { purchasedPoints: 0, refundedPoints: 0, clawedPoints: 0, releasedPoints: 0, heldOffsetPoints: 0, couponPoints: 0, couponExemptOrders: 0 };
    for (const row of quantityRows) {
      const type = row.type === 'reversal' ? row.original_type : row.type;
      const meta = parseLedgerMetadata(row.type === 'reversal' ? { metadata: row.original_metadata } : row);
      const quantity = Number(meta.points ?? meta.rewardAmount
        ?? (row.type === 'reversal' ? row.original_amount : row.amount) ?? 0);
      const signed = row.type === 'reversal' ? -quantity : quantity;
      if (type === 'negotiation_points_purchase') quantities.purchasedPoints += signed;
      if (type === 'negotiation_points_refund') quantities.refundedPoints += signed;
      if (type === 'negotiation_points_clawback') quantities.clawedPoints += signed;
      if (type === 'negotiation_points_release') quantities.releasedPoints += signed;
      if (type === 'negotiation_points_held_offset') quantities.heldOffsetPoints += signed;
      if (type === 'coupon_negotiation_points') quantities.couponPoints += signed;
      if (type === 'coupon_fee_exempt_orders') quantities.couponExemptOrders += signed;
    }
    const redemptions = all(`SELECT reward_type, COUNT(*) c, COALESCE(SUM(amount),0) total
      FROM coupon_redemptions WHERE created_at>=? AND created_at<? GROUP BY reward_type`, from, to);
    const referral = one(`SELECT
        SUM(CASE WHEN status='granted' AND granted_at>=? AND granted_at<? THEN 1 ELSE 0 END) granted_rewards,
        COALESCE(SUM(CASE WHEN status='granted' AND granted_at>=? AND granted_at<? THEN exempt_orders ELSE 0 END),0) exempt_per_side,
        SUM(CASE WHEN status='pending' THEN 1 ELSE 0 END) pending_rewards,
        COALESCE(SUM(CASE WHEN status='pending' THEN exempt_orders ELSE 0 END),0) pending_exempt_per_side
      FROM referral_rewards`, from, to, from, to);
    // Outstanding reward liability at report time (not month-scoped):
    // exempt orders already credited but unspent (counter + active grant
    // remainders), referral exempt orders still pending grant, and fare
    // credit balances. Without this the forgone-fee commitment is invisible.
    const outstandingBalances = one(`SELECT
        COALESCE(SUM(fee_exempt_orders),0) counter_exempt,
        COALESCE(SUM(fare_credit_balance),0) fare_credit
      FROM users WHERE deleted_at IS NULL`);
    const outstandingGrants = one(`SELECT COALESCE(SUM(orders_remaining),0) grant_exempt
      FROM fee_exemptions WHERE kind='orders' AND status='active'`);
    const standardFees = domain.money(orders.standard_fees);
    const collectedFees = domain.money(orders.collected_fees);
    const waivedFees = domain.money(standardFees - collectedFees);
    const feeAdjustments = domain.money(getEff(['fee_waiver', 'fee_reduction', 'fee_refund', 'fee_adjustment']));
    const netCollectedFees = domain.money(collectedFees - feeAdjustments);
    const pointPurchaseRevenue = domain.money(Math.abs(getEff(['negotiation_points_purchase'])));
    const pointRefundAmount = domain.money(Math.abs(getEff(['negotiation_points_refund'])));
    const fareCreditGranted = domain.money(getEff(['coupon_fare_credit']));
    const fareCreditAppliedLedger = domain.money(-getEff(['coupon_fare_credit_applied']));
    const revenue = domain.money(netCollectedFees + pointPurchaseRevenue - pointRefundAmount);
    const directCosts = domain.money(fareCreditAppliedLedger + operatingCosts);
    const check = (name, expected, actual) => {
      const difference = domain.money(actual - expected);
      return { name, expected: domain.money(expected), actual: domain.money(actual),
        difference, ok: difference === 0 };
    };
    const checks = [
      check('standard_equals_collected_plus_waived_explained', standardFees,
        domain.money(collectedFees + waivedExplained)),
      check('ledger_platform_fee_equals_collected', collectedFees,
        domain.money(-getEff(['platform_fee']))),
      check('ledger_exemption_relief_equals_waived_explained', waivedExplained,
        domain.money(getEff(['fee_exemption_applied']))),
      check('ledger_captain_net_equals_gross_minus_collected',
        domain.money(orders.gross_fares - collectedFees),
        domain.money(getEff(['captain_net_fare']))),
      check('ledger_fare_credit_equals_orders_applied',
        domain.money(orders.fare_credit_applied), fareCreditAppliedLedger),
    ];
    const discrepancies = checks.filter((c) => !c.ok)
      .map((c) => ({ code: c.name, difference: c.difference }));
    if (Number(orders.missing_standard || 0) > 0)
      discrepancies.push({ code: 'completed_orders_missing_standard_fee',
        count: Number(orders.missing_standard) });
    return {
      month: range.month, timezone: range.timezone, from, to, unit: 'EGP',
      orders: { completed: Number(orders.completed), grossFares: domain.money(orders.gross_fares),
        missingStandardFee: Number(orders.missing_standard || 0) },
      fees: { standard: standardFees, collected: collectedFees, waived: waivedFees,
        waivedExplained, waivedBySource, adjustments: feeAdjustments, netCollected: netCollectedFees },
      points: { purchasedPoints: quantities.purchasedPoints, purchaseRevenue: pointPurchaseRevenue,
        refundedPoints: quantities.refundedPoints, refundAmount: pointRefundAmount,
        clawedPoints: quantities.clawedPoints, releasedPoints: quantities.releasedPoints,
        heldOffsetPoints: quantities.heldOffsetPoints,
        netRevenue: domain.money(pointPurchaseRevenue - pointRefundAmount) },
      coupons: { fareCreditGranted, fareCreditApplied: fareCreditAppliedLedger,
        fareCreditNetGrantedMinusApplied: domain.money(fareCreditGranted - fareCreditAppliedLedger),
        negotiationPointsGranted: quantities.couponPoints,
        feeExemptOrdersGranted: quantities.couponExemptOrders,
        redemptions: redemptions.map((r) => ({ rewardType: r.reward_type,
          count: Number(r.c), total: domain.money(r.total) })) },
      referral: { grantedRewards: Number(referral.granted_rewards || 0),
        exemptOrdersCredited: Number(referral.exempt_per_side || 0) * 2,
        pendingRewards: Number(referral.pending_rewards || 0),
        pendingExemptOrders: Number(referral.pending_exempt_per_side || 0) * 2 },
      outstanding: {
        counterExemptOrders: Number(outstandingBalances.counter_exempt || 0),
        grantExemptOrdersRemaining: Number(outstandingGrants.grant_exempt || 0),
        totalExemptOrders: Number(outstandingBalances.counter_exempt || 0)
          + Number(outstandingGrants.grant_exempt || 0),
        pendingReferralExemptOrders: Number(referral.pending_exempt_per_side || 0) * 2,
        fareCreditBalance: domain.money(outstandingBalances.fare_credit),
      },
      costs: { operatingCosts },
      contribution: { revenue, directCosts, contribution: domain.money(revenue - directCosts),
        waivedForgoneRevenue: waivedFees },
      reconciliation: { balanced: discrepancies.length === 0, checks, discrepancies },
    };
  }

  const ACCOUNTING_SETTLEMENT_TYPES = ['adjustment_credit','adjustment_debit','fee_waiver','fee_reduction','fee_refund','fee_adjustment','reversal'];
  const parseLedgerMetadata = (row) => { try { return JSON.parse(row?.metadata || '{}') || {}; } catch { return {}; } };
  function accountingFilters(url) {
    const filters = { userId: url.searchParams.get('userId') || null, type: url.searchParams.get('type') || null,
      from: url.searchParams.get('from') || null, to: url.searchParams.get('to') || null };
    filters.range = domain.accountingDateRange(filters.from, filters.to);
    if (filters.range.error === 'invalid')
      throw httpError(422, 'تاريخ التصفية غير صحيح', 'invalid_accounting_date');
    if (filters.range.error === 'range')
      throw httpError(422, 'نطاق تاريخ المحاسبة غير صحيح', 'invalid_accounting_date_range');
    if (filters.userId && !one('SELECT id FROM users WHERE id=?', filters.userId))
      throw httpError(404, 'الحساب غير موجود', 'accounting_user_not_found');
    return filters;
  }
  function accountingLedgerPage(url, { defaultLimit = 500, maxLimit = 500 } = {}) {
    const filters = accountingFilters(url);
    const { limit, cursor } = pageParams(url, { defaultLimit, maxLimit });
    const where = ['1=1']; const params = [];
    if (filters.userId) { where.push('user_id=?'); params.push(filters.userId); }
    if (filters.type) { where.push('type=?'); params.push(filters.type); }
    if (filters.range.fromInstant) { where.push('created_at>=?'); params.push(filters.range.fromInstant); }
    if (filters.range.toExclusive) { where.push('created_at<?'); params.push(filters.range.toExclusive); }
    if (cursor) { where.push('(created_at<? OR (created_at=? AND id<?))'); params.push(cursor[0], cursor[0], cursor[1]); }
    const fetched = all(`SELECT * FROM ledger WHERE ${where.join(' AND ')} ORDER BY created_at DESC, id DESC LIMIT ?`, ...params, limit + 1);
    const { page, pagination } = pageSlice(fetched, limit, (row) => [row.created_at, row.id]);
    return { filters, rows: page, pagination: { ...pagination, rowCount: page.length,
      isComplete: !pagination.hasMore, cursor: url.searchParams.get('cursor') || null } };
  }
  function accountingLegacyReport() {
    const stamp = nowIso();
    const possibleDoubleExemptions = all(`SELECT u.id user_id, u.fee_exempt_orders counter_orders,
        COALESCE(SUM(f.orders_remaining),0) active_grant_orders, COUNT(f.id) active_grants
      FROM users u JOIN fee_exemptions f ON f.user_id=u.id AND f.kind='orders' AND f.status='active'
        AND f.orders_remaining>0 AND (f.starts_at IS NULL OR f.starts_at<=?) AND (f.expires_at IS NULL OR f.expires_at>?)
      WHERE u.fee_exempt_orders>0 GROUP BY u.id,u.fee_exempt_orders ORDER BY u.id LIMIT 501`, stamp, stamp);
    const orphanUser = all(`SELECT l.id,l.user_id,l.order_id,l.type,l.amount,l.reference,l.created_at FROM ledger l
      LEFT JOIN users u ON u.id=l.user_id WHERE l.user_id IS NOT NULL AND u.id IS NULL ORDER BY l.created_at DESC,l.id DESC LIMIT 501`);
    const orphanOrder = all(`SELECT l.id,l.user_id,l.order_id,l.type,l.amount,l.reference,l.created_at FROM ledger l
      LEFT JOIN orders o ON o.id=l.order_id WHERE l.order_id IS NOT NULL AND o.id IS NULL ORDER BY l.created_at DESC,l.id DESC LIMIT 501`);
    const unrelated = all(`SELECT l.id,l.user_id,l.order_id,l.type,l.amount,l.reference,l.created_at FROM ledger l
      JOIN orders o ON o.id=l.order_id WHERE l.user_id IS NOT NULL AND l.user_id<>o.customer_id
        AND (o.captain_id IS NULL OR l.user_id<>o.captain_id) ORDER BY l.created_at DESC,l.id DESC LIMIT 501`);
    const reversals = all("SELECT * FROM ledger WHERE type='reversal' ORDER BY created_at DESC,id DESC LIMIT 5001");
    const reversalIssues = []; const seenOriginals = new Map();
    for (const row of reversals) {
      const meta = parseLedgerMetadata(row); const originalReference = meta.reversesReference || null;
      const original = originalReference ? one('SELECT * FROM ledger WHERE reference=?', originalReference) : null;
      const issues = [];
      if (!originalReference) issues.push('missing_original_reference');
      else if (!original) issues.push('original_not_found');
      else {
        if (seenOriginals.has(originalReference)) issues.push('duplicate_reversal');
        seenOriginals.set(originalReference, row.id);
        if (Math.abs(Number(row.amount) + Number(original.amount)) > 0.005) issues.push('amount_mismatch');
        if ((row.user_id || null) !== (original.user_id || null)) issues.push('user_mismatch');
        if ((row.order_id || null) !== (original.order_id || null)) issues.push('order_mismatch');
        if (original.type === 'reversal') issues.push('reverses_reversal');
        if (INFORMATIONAL_LEDGER_TYPES.includes(original.type)) issues.push('reverses_informational_entry');
      }
      if (issues.length) reversalIssues.push({ id: row.id, reference: row.reference, reversesReference: originalReference, issues });
    }
    const informational = one(`SELECT COUNT(*) entries, COALESCE(SUM(amount),0) total FROM ledger WHERE type IN ('platform_fee','fee_exemption_applied')`);

    // Data-quality reconciliation (read-only): ledger vs orders/wallets,
    // orphans, duplicates, NULL/invalid money, cancelled-order money and
    // reversal netting. Every gap is a named count + capped sample; no
    // balance is repaired here and no settlement is performed.
    const effOrderSum = (type) => `COALESCE((SELECT SUM(l.amount) FROM ledger l WHERE l.order_id=o.id
      AND (l.type='${type}' OR (l.type='reversal' AND EXISTS (SELECT 1 FROM ledger orig
        WHERE orig.reference=json_extract(l.metadata,'$.reversesReference') AND orig.type='${type}')))),0)`;
    const duplicateReferences = all(`SELECT reference, COUNT(*) c, COALESCE(SUM(amount),0) total
      FROM ledger GROUP BY reference HAVING c>1 ORDER BY c DESC, reference LIMIT 501`);
    const duplicateOrderEntries = all(`SELECT order_id, type, COUNT(*) c, COALESCE(SUM(amount),0) total
      FROM ledger WHERE order_id IS NOT NULL
        AND type IN ('captain_net_fare','platform_fee','fee_exemption_applied','coupon_fare_credit_applied')
      GROUP BY order_id, type HAVING c>1 ORDER BY c DESC, order_id LIMIT 501`);
    const invalidMoney = one(`SELECT
      (SELECT COUNT(*) FROM ledger WHERE amount IS NULL OR typeof(amount) NOT IN ('integer','real')) ledger_invalid_amount,
      (SELECT COUNT(*) FROM orders WHERE status='completed' AND (
        final_fare IS NULL OR typeof(final_fare) NOT IN ('integer','real') OR final_fare<0
        OR platform_fee IS NULL OR typeof(platform_fee) NOT IN ('integer','real') OR platform_fee<0
        OR standard_platform_fee IS NULL OR typeof(standard_platform_fee) NOT IN ('integer','real')
        OR standard_platform_fee<0 OR fare_credit_applied IS NULL
        OR typeof(fare_credit_applied) NOT IN ('integer','real') OR fare_credit_applied<0)) completed_order_invalid_money,
      (SELECT COUNT(*) FROM users WHERE fare_credit_balance IS NULL
        OR typeof(fare_credit_balance) NOT IN ('integer','real') OR fare_credit_balance<0
        OR fee_exempt_orders IS NULL OR typeof(fee_exempt_orders) NOT IN ('integer','real')
        OR fee_exempt_orders<0) user_invalid_balance,
      (SELECT COUNT(*) FROM point_wallets WHERE balance IS NULL OR typeof(balance)<>'integer'
        OR balance<0) wallet_invalid_balance`);
    const invalidLedgerRows = all(`SELECT id,user_id,order_id,type,amount,reference,created_at
      FROM ledger WHERE amount IS NULL OR typeof(amount) NOT IN ('integer','real')
      ORDER BY created_at DESC,id DESC LIMIT 501`);
    const orderLedgerMismatch = all(`SELECT * FROM (
        SELECT o.id order_id, o.final_fare, o.platform_fee, o.fare_credit_applied,
          ${effOrderSum('captain_net_fare')} net_ledger,
          ${effOrderSum('platform_fee')} fee_ledger,
          ${effOrderSum('coupon_fare_credit_applied')} credit_ledger
        FROM orders o WHERE o.status='completed')
      WHERE ABS(net_ledger-(final_fare-platform_fee))>0.005
        OR ABS(fee_ledger+platform_fee)>0.005
        OR ABS(credit_ledger+fare_credit_applied)>0.005
      ORDER BY order_id LIMIT 501`);
    const cancelledWithMoney = all(`SELECT * FROM (
        SELECT o.id order_id,
          ${effOrderSum('captain_net_fare')} net_ledger,
          ${effOrderSum('platform_fee')} fee_ledger,
          ${effOrderSum('coupon_fare_credit_applied')} credit_ledger
        FROM orders o WHERE o.status='cancelled')
      WHERE ABS(net_ledger)>0.005 OR ABS(fee_ledger)>0.005 OR ABS(credit_ledger)>0.005
      ORDER BY order_id LIMIT 501`);
    const fareCreditMismatch = all(`SELECT * FROM (
        SELECT u.id user_id, u.fare_credit_balance balance,
          COALESCE((SELECT SUM(l.amount) FROM ledger l WHERE l.user_id=u.id
            AND (l.type IN ('coupon_fare_credit','coupon_fare_credit_applied')
              OR (l.type='reversal' AND EXISTS (SELECT 1 FROM ledger orig
                WHERE orig.reference=json_extract(l.metadata,'$.reversesReference')
                  AND orig.type IN ('coupon_fare_credit','coupon_fare_credit_applied'))))),0) ledger_balance
        FROM users u)
      WHERE ABS(balance-ledger_balance)>0.005 ORDER BY user_id LIMIT 501`);
    const pointWalletMismatch = all(`SELECT * FROM (
        SELECT w.captain_id user_id, w.balance,
          COALESCE((SELECT SUM((CASE WHEN l.type='reversal' THEN -1 ELSE 1 END)
              * (CASE WHEN COALESCE(orig.type,l.type) IN ('negotiation_points_refund','negotiation_points_clawback','negotiation_points_held_offset') THEN -1 ELSE 1 END)
              * COALESCE(json_extract(CASE WHEN l.type='reversal' THEN orig.metadata ELSE l.metadata END,'$.points'),
                         json_extract(CASE WHEN l.type='reversal' THEN orig.metadata ELSE l.metadata END,'$.rewardAmount'),0))
            FROM ledger l LEFT JOIN ledger orig
              ON l.type='reversal' AND orig.reference=json_extract(l.metadata,'$.reversesReference')
            WHERE l.user_id=w.captain_id
              AND COALESCE(orig.type,l.type) IN ('negotiation_points_purchase','negotiation_points_refund','negotiation_points_clawback','negotiation_points_release','negotiation_points_held_offset','coupon_negotiation_points')),0) ledger_points,
          (SELECT COUNT(*) FROM negotiation_point_uses u
            WHERE u.captain_id=w.captain_id AND u.source='paid') paid_uses
        FROM point_wallets w)
      WHERE balance <> ledger_points-paid_uses ORDER BY user_id LIMIT 501`);
    const missingPointWallets = all(`SELECT DISTINCT l.user_id FROM ledger l
      LEFT JOIN point_wallets w ON w.captain_id=l.user_id
      WHERE l.user_id IS NOT NULL AND w.captain_id IS NULL
        AND l.type IN ('negotiation_points_purchase','coupon_negotiation_points')
      ORDER BY l.user_id LIMIT 501`);
    const sections = {
      possibleDoubleOrdersExemptions: possibleDoubleExemptions.slice(0, 500),
      orphanUserLedger: orphanUser.slice(0, 500), orphanOrderLedger: orphanOrder.slice(0, 500),
      unrelatedUserOrderLedger: unrelated.slice(0, 500), reversalIssues: reversalIssues.slice(0, 500),
      duplicateReferences: duplicateReferences.slice(0, 500),
      duplicateOrderEntries: duplicateOrderEntries.slice(0, 500),
      invalidLedgerRows: invalidLedgerRows.slice(0, 500),
      orderLedgerMismatch: orderLedgerMismatch.slice(0, 500),
      cancelledWithMoney: cancelledWithMoney.slice(0, 500),
      fareCreditMismatch: fareCreditMismatch.slice(0, 500),
      pointWalletMismatch: pointWalletMismatch.slice(0, 500),
      missingPointWallets: missingPointWallets.slice(0, 500),
    };
    const invalidMoneyCounts = {
      ledgerInvalidAmount: Number(invalidMoney?.ledger_invalid_amount || 0),
      completedOrderInvalidMoney: Number(invalidMoney?.completed_order_invalid_money || 0),
      userInvalidBalance: Number(invalidMoney?.user_invalid_balance || 0),
      walletInvalidBalance: Number(invalidMoney?.wallet_invalid_balance || 0),
    };
    const reconciliationChecks = [
      ['orphan_user_ledger', sections.orphanUserLedger.length],
      ['orphan_order_ledger', sections.orphanOrderLedger.length],
      ['unrelated_user_order_ledger', sections.unrelatedUserOrderLedger.length],
      ['reversal_issues', sections.reversalIssues.length],
      ['duplicate_references', sections.duplicateReferences.length],
      ['duplicate_order_entries', sections.duplicateOrderEntries.length],
      ['invalid_money', Object.values(invalidMoneyCounts).reduce((a, b) => a + b, 0)],
      ['order_ledger_mismatch', sections.orderLedgerMismatch.length],
      ['cancelled_with_money', sections.cancelledWithMoney.length],
      ['fare_credit_mismatch', sections.fareCreditMismatch.length],
      ['point_wallet_mismatch', sections.pointWalletMismatch.length],
      ['missing_point_wallets', sections.missingPointWallets.length],
    ].map(([code, count]) => ({ code, count, ok: count === 0 }));
    const truncated = possibleDoubleExemptions.length > 500 || orphanUser.length > 500 || orphanOrder.length > 500
      || unrelated.length > 500 || reversalIssues.length > 500 || reversals.length > 5000
      || duplicateReferences.length > 500 || duplicateOrderEntries.length > 500
      || invalidLedgerRows.length > 500 || orderLedgerMismatch.length > 500
      || cancelledWithMoney.length > 500 || fareCreditMismatch.length > 500
      || pointWalletMismatch.length > 500 || missingPointWallets.length > 500;
    return { readOnly: true, productionSettlementPerformed: false, generatedAt: stamp,
      requiresOwnerApprovalBeforeSettlement: true,
      note: 'تقرير فحص فقط؛ لم يتم تعديل أي رصيد أو إعفاء أو قيد.',
      summary: { possibleDoubleOrdersExemptions: sections.possibleDoubleOrdersExemptions.length,
        orphanUserLedger: sections.orphanUserLedger.length, orphanOrderLedger: sections.orphanOrderLedger.length,
        unrelatedUserOrderLedger: sections.unrelatedUserOrderLedger.length, reversalIssues: sections.reversalIssues.length,
        duplicateReferences: sections.duplicateReferences.length,
        duplicateOrderEntries: sections.duplicateOrderEntries.length,
        invalidMoney: invalidMoneyCounts,
        orderLedgerMismatch: sections.orderLedgerMismatch.length,
        cancelledWithMoney: sections.cancelledWithMoney.length,
        fareCreditMismatch: sections.fareCreditMismatch.length,
        pointWalletMismatch: sections.pointWalletMismatch.length,
        missingPointWallets: sections.missingPointWallets.length,
        informationalEntries: informational.entries, informationalTotal: informational.total },
      reconciliation: { balanced: reconciliationChecks.every((c) => c.ok) && !truncated,
        checks: reconciliationChecks,
        note: 'احتمال إعفاء مكرر بعدد الطلبات يحتاج مراجعة، ولا يدخل في حكم توازن المطابقة.' },
      ...sections, metadata: { rowLimitPerSection: 500, isComplete: !truncated, truncated } };
  }
  function validateAccountingSettlement(actor, body, reason, rawAmount) {
    const type = body.type === undefined || body.type === null || body.type === '' ? 'adjustment_credit' : body.type;
    if (!ACCOUNTING_SETTLEMENT_TYPES.includes(type)) throw httpError(422, 'نوع التسوية غير صحيح', 'invalid_accounting_type');
    if (actor.role === 'support')
      throw httpError(403, 'التسويات وتعديل المبالغ يدويًا للمدير والمطور فقط؛ خدمة العملاء تخفض رسوم طلب محدد حتى 50% تراكميًا وبملاحظة للمدير', 'support_fee_discount_limit');
    if ((body.userId !== undefined && body.userId !== null && body.userId !== '' && typeof body.userId !== 'string')
      || (body.orderId !== undefined && body.orderId !== null && body.orderId !== '' && typeof body.orderId !== 'string'))
      throw httpError(422, 'بيانات التسوية غير صحيحة', 'accounting_target_invalid');
    let userId = typeof body.userId === 'string' && body.userId ? body.userId : null;
    let orderId = typeof body.orderId === 'string' && body.orderId ? body.orderId : null;
    let amount = rawAmount; let original = null; let reversesReference = null;
    if (type === 'reversal') {
      if ((body.reversesReference !== undefined && body.reversesReference !== null && typeof body.reversesReference !== 'string')
        || (body.reversesEntryId !== undefined && body.reversesEntryId !== null && typeof body.reversesEntryId !== 'string'))
        throw httpError(422, 'مرجع القيد الأصلي غير صحيح', 'reversal_original_invalid');
      reversesReference = typeof body.reversesReference === 'string' ? body.reversesReference.trim() || null : null;
      const reversesEntryId = typeof body.reversesEntryId === 'string' ? body.reversesEntryId.trim() || null : null;
      if (!reversesReference && !reversesEntryId)
        throw httpError(422, 'حدد مرجع القيد الأصلي للعكس', 'reversal_original_required');
      original = reversesEntryId ? one('SELECT * FROM ledger WHERE id=?', reversesEntryId)
        : one('SELECT * FROM ledger WHERE reference=?', reversesReference);
      if (!original) throw httpError(404, 'القيد الأصلي غير موجود', 'reversal_original_not_found');
      if (reversesReference && original.reference !== reversesReference)
        throw httpError(409, 'مرجع القيد الأصلي لا يطابق القيد المحدد', 'reversal_original_mismatch');
      reversesReference = original.reference;
      if (original.type === 'reversal') throw httpError(409, 'لا يمكن عكس قيد عكس', 'reversal_of_reversal_forbidden');
      if (INFORMATIONAL_LEDGER_TYPES.includes(original.type))
        throw httpError(409, 'هذا قيد توضيحي للرسوم ولا يُعكس كتسوية رصيد', 'reversal_informational_forbidden');
      if (actor.role === 'support' && original.type.startsWith('fee_'))
        throw httpError(403, 'عكس قيود الرسوم للمدير والمطور فقط', 'support_fee_discount_limit');
      if (amount !== null && amount !== undefined && Math.abs(Math.abs(amount) - Math.abs(Number(original.amount))) > 0.005)
        throw httpError(422, 'قيمة العكس يجب أن تساوي قيمة القيد الأصلي', 'reversal_amount_mismatch');
      if (userId && userId !== (original.user_id || null))
        throw httpError(422, 'حساب العكس لا يطابق حساب القيد الأصلي', 'reversal_user_mismatch');
      if (orderId && orderId !== (original.order_id || null))
        throw httpError(422, 'طلب العكس لا يطابق طلب القيد الأصلي', 'reversal_order_mismatch');
      userId = original.user_id || null; orderId = original.order_id || null;
      amount = domain.money(-Number(original.amount));
      const prior = all("SELECT * FROM ledger WHERE type='reversal'").find((row) => parseLedgerMetadata(row).reversesReference === reversesReference);
      if (prior) {
        const meta = parseLedgerMetadata(prior);
        return { type, userId, orderId, amount, original, reversesReference, priorReversal: prior, priorIdempotencyKey: meta.idempotencyKey || null, priorIdempotencyKeyHash: meta.idempotencyKeyHash || null };
      }
    } else {
      if (amount === null || amount === undefined || !(amount > 0))
        throw httpError(422, 'مبلغ التسوية يجب أن يكون أكبر من صفر', 'invalid_accounting_amount');
      amount = type === 'adjustment_debit' ? -Math.abs(amount) : Math.abs(amount);
    }
    let target = null; let order = null;
    if (userId) {
      target = one('SELECT * FROM users WHERE id=?', userId);
      if (!target) throw httpError(404, 'الحساب غير موجود', 'accounting_user_not_found');
      if (target.status === 'deleted') throw httpError(409, 'لا يمكن تسوية حساب محذوف', 'accounting_user_deleted');
    }
    if (orderId) {
      order = one('SELECT * FROM orders WHERE id=?', orderId);
      if (!order) throw httpError(404, 'الطلب غير موجود', 'accounting_order_not_found');
      if (userId && userId !== order.customer_id && userId !== order.captain_id)
        throw httpError(422, 'الحساب لا يخص هذا الطلب', 'accounting_user_order_mismatch');
    }
    if (type.startsWith('fee_') && (!userId || !orderId))
      throw httpError(422, 'تسوية الرسوم تحتاج حسابًا وطلبًا مرتبطين', 'accounting_fee_target_required');
    // M-05: a manual fee settlement is a real fee reduction, not a bare
    // ledger credit: completed order, its captain, capped by the charged
    // fee and by cumulative net relief vs the standard fee. Execution
    // lowers orders.platform_fee in the same transaction.
    let feeSettlement = null;
    if (type.startsWith('fee_')) {
      if (order.status !== 'completed' || order.captain_id !== userId
        || order.platform_fee === null || order.platform_fee === undefined)
        throw httpError(409, 'تسوية الرسوم متاحة بس لكابتن طلب مكتمل اتحصّلت رسومه', 'accounting_fee_order_not_completed');
      const priorRelief = feeReliefTotal(order.id);
      const originalFee = domain.money(order.standard_platform_fee ?? (Number(order.platform_fee) + priorRelief));
      if (amount > Number(order.platform_fee) + 0.001 || priorRelief + amount > originalFee + 0.001)
        throw httpError(409, 'مبلغ تسوية الرسوم أكبر من الرسوم المحصلة المتبقية على الطلب', 'accounting_fee_exceeds_charged_fee');
      feeSettlement = { currentFee: domain.money(order.platform_fee),
        expectedFee: domain.money(Number(order.platform_fee) - amount), originalFee, priorRelief };
    }
    // M-05: reversal must carry its operational counterpart atomically, or
    // be refused toward its dedicated flow (point-purchase refund, fee
    // adjustment). Ledger-only reversal of captain_net_fare / purchases /
    // grants would desync orders, wallets and earnings.
    let reversalEffect = null;
    if (type === 'reversal') {
      const meta = parseLedgerMetadata(original);
      const quantity = Number(meta.rewardAmount ?? Math.abs(Number(original.amount)) ?? 0);
      const unsupported = () => { throw httpError(409,
        'عكس النوع ده من القيود مش متاح كتسوية عامة عشان له أثر تشغيلي لازم يتم من مساره المخصص',
        'reversal_operational_effect_unsupported'); };
      if (['adjustment_credit','adjustment_debit'].includes(original.type)) {
        reversalEffect = { kind: 'ledger_only', quantity: Math.abs(Number(original.amount)), unit: 'EGP' };
      } else if (['fee_waiver','fee_reduction','fee_refund','fee_adjustment'].includes(original.type)) {
        if (!order || order.status !== 'completed' || order.captain_id !== userId
          || order.platform_fee === null || order.platform_fee === undefined
          || !(Number(original.amount) > 0))
          throw httpError(409, 'عكس تخفيض الرسوم يحتاج طلبًا مكتملًا لكابتنه', 'reversal_fee_order_not_completed');
        const cap = domain.money(order.standard_platform_fee
          ?? (Number(order.platform_fee) + feeReliefTotal(order.id)));
        if (Number(order.platform_fee) + Number(original.amount) > cap + 0.001)
          throw httpError(409, 'عكس تخفيض الرسوم هيتجاوز الرسوم الأصلية للطلب', 'reversal_fee_exceeds_standard_fee');
        reversalEffect = { kind: 'restore_fee', quantity: Number(original.amount), unit: 'EGP',
          currentFee: domain.money(order.platform_fee),
          expectedFee: domain.money(Number(order.platform_fee) + Number(original.amount)) };
      } else if (original.type === 'coupon_fare_credit') {
        if (!target || Number(target.fare_credit_balance || 0) < Number(original.amount) - 0.001)
          throw httpError(409, 'رصيد الأجرة اتصرف جزئيًا أو كليًا، فمش ممكن عكس منحه كاملًا', 'reversal_balance_insufficient');
        reversalEffect = { kind: 'debit_fare_credit', quantity: Number(original.amount), unit: 'EGP' };
      } else if (original.type === 'coupon_fare_credit_applied') {
        if (!order || order.status !== 'completed' || order.customer_id !== userId
          || Number(order.fare_credit_applied || 0) < quantity - 0.001)
          throw httpError(409, 'رصيد الأجرة المطبق على الطلب مش مطابق للقيد', 'reversal_fare_credit_applied_mismatch');
        reversalEffect = { kind: 'restore_fare_credit_applied', quantity, unit: 'EGP' };
      } else if (original.type === 'coupon_negotiation_points') {
        const wallet = one('SELECT balance FROM point_wallets WHERE captain_id=?', userId);
        if (!wallet || Number(wallet.balance) < quantity)
          throw httpError(409, 'نقاط الكوبون اتصرفت جزئيًا أو كليًا، فمش ممكن عكس منحها كاملًا', 'reversal_balance_insufficient');
        reversalEffect = { kind: 'debit_points', quantity, unit: 'negotiation_points' };
      } else if (original.type === 'coupon_fee_exempt_orders') {
        if (!target || Number(target.fee_exempt_orders || 0) < quantity)
          throw httpError(409, 'طلبات الإعفاء اتصرفت جزئيًا أو كليًا، فمش ممكن عكس منحها كاملًا', 'reversal_balance_insufficient');
        reversalEffect = { kind: 'debit_exempt_orders', quantity, unit: 'fee_exempt_orders' };
      } else unsupported();
    }
    assertNotSelfDealing(actor, userId, order);
    if (type !== 'reversal' && Math.abs(amount) > FINANCIAL_SINGLE_ACTOR_CAP_EGP)
      throw httpError(422, `تسوية المسؤول الواحد بحد أقصى ${FINANCIAL_SINGLE_ACTOR_CAP_EGP} جنيه؛ الأكبر يحتاج تقسيمًا معتمدًا من مسؤول آخر`, 'financial_single_actor_cap');
    return { type, userId, orderId, orderStatus: order?.status || null, amount, original, reversesReference,
      priorReversal: null, reason, feeSettlement, reversalEffect };
  }
  function accountingIdempotencyMatches(existing, plan, key, reason) {
    const meta = parseLedgerMetadata(existing);
    return existing.type === plan.type && Math.abs(Number(existing.amount) - Number(plan.amount)) <= 0.005
      && (existing.user_id || null) === (plan.userId || null) && (existing.order_id || null) === (plan.orderId || null)
      && meta.reason === domain.sanitizeMetadata({ reason }).reason && (meta.idempotencyKey === key || meta.idempotencyKeyHash === sha256(key) || existing.reference === ledgerIdempotencyReference('accounting_adjustment', key) || existing.reference === `accounting_adjustment:${key}`)
      && (meta.reversesReference || null) === (plan.reversesReference || null);
  }
  // Fee-adjustment / refund_fee idempotency: the key is bound to the exact
  // operation (endpoint, mode, percent/amount INPUT, order, ledger type,
  // reason, manager note, executor). Reusing the key for anything else is a
  // 409 conflict, never a false duplicatePrevented success. Inputs (not the
  // derived reduction) are compared so an exact retry still matches after
  // platform_fee has moved. Legacy rows written before the fingerprint was
  // stored are matched from the fields they do carry (mode/reason/note/by
  // plus the amount the recorded base fee implies for that input).
  function feeAdjustmentIdempotencyMatches(existing, op) {
    const meta = parseLedgerMetadata(existing);
    const normNote = (v) => { const text = String(v || '').trim(); return text || null; };
    const numEq = (a, b) => (a == null && b == null)
      || (a != null && b != null && Math.abs(Number(a) - Number(b)) <= 0.005);
    if ((existing.order_id || null) !== op.orderId || existing.type !== op.type) return false;
    const cleanOp = domain.sanitizeMetadata({ reason: op.reason, managerNote: op.managerNote });
    if (meta.reason !== cleanOp.reason || normNote(meta.managerNote) !== normNote(cleanOp.managerNote)) return false;
    if (meta.by && meta.by !== op.by) return false;
    if (meta.operation) {
      return meta.operation === op.operation && (meta.mode || null) === (op.mode || null)
        && numEq(meta.percent ?? null, op.percent) && numEq(meta.amount ?? null, op.amount);
    }
    const legacyMode = meta.mode || 'refund_fee';
    if (legacyMode !== op.mode) return false;
    const amount = Number(existing.amount);
    if (op.mode === 'percent' || op.mode === 'refund_fee') {
      const base = meta.byRole === 'support' ? Number(meta.originalFee)
        : op.mode === 'percent' ? Number(meta.currentFee)
        : Number(meta.originalFee) - Number(meta.priorRelief || 0);
      if (!Number.isFinite(base)) return false;
      return Math.abs(amount - domain.money(base * Number(op.percent || 0) / 100)) <= 0.005;
    }
    if (op.mode === 'reduce' || op.mode === 'fixed') {
      // Landed amount was min(amountInput, fee then); a larger input only
      // matches when the fee itself capped it.
      if (Number(op.amount) < amount - 0.005) return false;
      return Number(op.amount) <= amount + 0.005 || Number(meta.currentFee) <= amount + 0.005;
    }
    return true; // waive/refund: mode+order+reason+note+executor is the operation
  }
  function assertFeeAdjustmentIdempotency(existing, op) {
    if (existing && !feeAdjustmentIdempotencyMatches(existing, op))
      throw httpError(409, 'مفتاح منع التكرار مستخدم لتعديل رسوم مختلف', 'idempotency_conflict');
    return Boolean(existing);
  }
  // Fee-exemption grant idempotency: the key is bound to the exact grant
  // operation (user, kind, amount/orders inputs, starts/expires, reason).
  // The input fingerprint lives in the grant ledger metadata; grants made
  // before it existed are matched from the stored row itself. Reusing the
  // key for a different grant is a 409, never a false duplicate success.
  function feeExemptionDate(value) {
    if (value === undefined || value === null || value === '') return null;
    const text = String(value).trim();
    if (!text) return null;
    const parsed = Date.parse(text);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : text;
  }
  function feeExemptionOperation(body, kind, reason) {
    const inputNumber = (value, floor = false) => {
      if (value === undefined || value === null || value === '') return null;
      const number = Number(value);
      return floor && Number.isFinite(number) ? Math.floor(number) : number;
    };
    const amountInput = inputNumber(body.amount);
    const ordersInput = inputNumber(body.orders, true);
    const orders = Math.floor(Number(body.orders || body.amount || 0));
    return {
      userId: String(body.userId || ''), kind, reason,
      amountInput, ordersInput,
      amount: kind === 'orders' ? orders : (amountInput ?? 0),
      orders: kind === 'orders' ? orders : 0,
      startsAt: feeExemptionDate(body.startsAt), expiresAt: feeExemptionDate(body.expiresAt),
    };
  }
  function feeExemptionIdempotencyMatches(existing, ledgerRow, op) {
    const numEq = (a, b) => (a == null && b == null)
      || (a != null && b != null && Number.isFinite(Number(a)) && Number.isFinite(Number(b))
        && Math.abs(Number(a) - Number(b)) <= 0.005);
    if (!existing || existing.user_id !== op.userId || existing.kind !== op.kind
      || !numEq(existing.amount, op.amount) || Number(existing.orders_total) !== op.orders
      || feeExemptionDate(existing.starts_at) !== op.startsAt
      || feeExemptionDate(existing.expires_at) !== op.expiresAt
      || existing.reason !== op.reason) return false;
    const meta = parseLedgerMetadata(ledgerRow);
    if (meta.operation !== 'fee_exemption_grant') return true; // legacy grant
    return meta.userId === op.userId && meta.kind === op.kind
      && numEq(meta.amountInput ?? null, op.amountInput)
      && numEq(meta.ordersInput ?? null, op.ordersInput)
      && feeExemptionDate(meta.startsAt) === op.startsAt
      && feeExemptionDate(meta.expiresAt) === op.expiresAt
      && meta.reason === domain.sanitizeMetadata({ reason: op.reason }).reason;
  }
  function assertFeeExemptionIdempotency(existing, op) {
    if (!existing) return false;
    const ledgerRow = one('SELECT * FROM ledger WHERE reference=?', `fee_exemption:${existing.id}`);
    if (!feeExemptionIdempotencyMatches(existing, ledgerRow, op))
      throw httpError(409, 'مفتاح منع التكرار مستخدم لمنح إعفاء رسوم مختلف', 'idempotency_conflict');
    return true;
  }
  function getOrder(orderId) {
    const order = one('SELECT * FROM orders WHERE id=?', orderId);
    if (!order) throw httpError(404, 'الطلب غير موجود', 'order_not_found');
    return order;
  }
  function setOrderStatus(order, status, actorId, metadata = {}) {
    run('UPDATE orders SET status=?, updated_at=? WHERE id=?', status, nowIso(), order.id);
    audit(actorId, 'order', order.id, `status:${order.status}->${status}`, metadata);
    return getOrder(order.id);
  }
  const DELIVERY_CODE_TTL_MS = 30 * 60 * 1000;
  const isProductionEnv = ['production','prod'].includes(String(env.NODE_ENV || env.ENVIRONMENT || '').toLowerCase());
  // Production must use its own delivery-code secret. SESSION_SECRET/scrypt are
  // local/test fallbacks only, so a missing production secret fails closed.
  const deliveryCodeSecret = () => isProductionEnv
    ? String(env.DELIVERY_CODE_SECRET || '')
    : String(env.DELIVERY_CODE_SECRET || env.SESSION_SECRET || '');
  const deliveryCodeConfigured = () => !isProductionEnv || deliveryCodeSecret().length >= 16;
  const requireDeliveryCodeSecret = () => {
    if (deliveryCodeConfigured()) return;
    const error = httpError(503, 'إعداد كود التسليم غير مكتمل في الإنتاج: عيّن DELIVERY_CODE_SECRET بقيمة قوية لا تقل عن 16 حرفًا في مخزن الأسرار.', 'delivery_code_secret_not_configured');
    error.config = 'DELIVERY_CODE_SECRET';
    throw error;
  };
  function deliveryCodeHash(orderId, salt, code, algo) {
    if (algo === 'hmac-sha256') return crypto.createHmac('sha256', deliveryCodeSecret()).update(`${orderId}:${salt}:${code}`).digest('hex');
    return crypto.scryptSync(String(code), `${orderId}:${salt}`, 64).toString('hex');
  }
  function encryptDeliveryCode(code) {
    const secret = deliveryCodeSecret(); if (!secret) return null;
    const key = crypto.createHash('sha256').update(secret).digest();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const data = Buffer.concat([cipher.update(String(code), 'utf8'), cipher.final()]);
    return [iv, cipher.getAuthTag(), data].map((b) => b.toString('base64url')).join('.');
  }
  function decryptDeliveryCode(ciphertext) {
    const secret = deliveryCodeSecret(); if (!secret || !ciphertext) return null;
    try {
      const [iv, tag, data] = String(ciphertext).split('.').map((v) => Buffer.from(v, 'base64url'));
      const key = crypto.createHash('sha256').update(secret).digest();
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
    } catch { return null; }
  }
  function latestDeliveryCode(orderId) {
    return one('SELECT * FROM delivery_confirmation_codes WHERE order_id=? ORDER BY created_at DESC, rowid DESC LIMIT 1', orderId);
  }
  function expireDeliveryCode(row) {
    if (row && row.status === 'active' && Date.parse(row.expires_at) <= Date.now()) {
      run("UPDATE delivery_confirmation_codes SET status='expired', updated_at=? WHERE id=? AND status='active'", nowIso(), row.id);
      return { ...row, status: 'expired' };
    }
    return row;
  }
  function deliveryConfirmationView(order, viewer, prefetchedRow = undefined, canViewOrders = false) {
    if (!viewer || (viewer.id !== order.customer_id && viewer.id !== order.captain_id && !canViewOrders)) return null;
    const stored = prefetchedRow === undefined ? latestDeliveryCode(order.id) : prefetchedRow;
    const row = stored && stored.status === 'active' && Date.parse(stored.expires_at) <= Date.now()
      ? { ...stored, status: 'expired' } : stored;
    if (!row && order.status !== 'delivered') return null;
    return {
      required: order.status === 'delivered',
      status: row?.status || 'pending',
      expiresAt: row?.expires_at || null,
      attemptsRemaining: row ? Math.max(0, row.max_attempts - row.attempts) : 5,
      locked: row?.status === 'locked',
      supportReview: row?.status === 'locked' || order.status === 'disputed',
    };
  }
  function createDeliveryCode(order, actorId, reason) {
    requireDeliveryCodeSecret();
    // Never mint a live code for an order that is no longer delivered
    // (completed/disputed/cancelled between the caller's read and here).
    const freshOrder = one('SELECT status, customer_id, captain_id FROM orders WHERE id=?', order.id);
    if (!freshOrder || freshOrder.status !== 'delivered')
      throw httpError(409, 'كود التأكيد بيظهر بعد الوصول؛ حدّث الطلب وجرّب تاني', 'order_status_changed');
    order = { ...order, customer_id: freshOrder.customer_id, captain_id: freshOrder.captain_id };
    const code = String(crypto.randomInt(0, 10000)).padStart(4, '0');
    const salt = crypto.randomBytes(16).toString('hex');
    const algo = deliveryCodeSecret() ? 'hmac-sha256' : 'scrypt';
    const stamp = nowIso();
    run("UPDATE delivery_confirmation_codes SET status='superseded', updated_at=? WHERE order_id=? AND status IN ('active','locked','frozen','expired')", stamp, order.id);
    const rowId = id('dcc');
    run(`INSERT INTO delivery_confirmation_codes
      (id,order_id,customer_id,captain_id,code_hash,code_salt,hash_algo,code_ciphertext,status,attempts,max_attempts,expires_at,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,'active',0,5,?,?,?)`,
      rowId, order.id, order.customer_id, order.captain_id,
      deliveryCodeHash(order.id, salt, code, algo), salt, algo, encryptDeliveryCode(code),
      new Date(Date.now() + DELIVERY_CODE_TTL_MS).toISOString(), stamp, stamp);
    audit(actorId, 'order', order.id, 'delivery_code_created', { reason, expiresInMinutes: 30 });
    return { code, row: one('SELECT * FROM delivery_confirmation_codes WHERE id=?', rowId) };
  }
  function freezeDeliveryCode(orderId, actorId, reason) {
    const changed = run("UPDATE delivery_confirmation_codes SET status='frozen', updated_at=? WHERE order_id=? AND status IN ('active','locked')", nowIso(), orderId);
    if (changed.changes) audit(actorId, 'order', orderId, 'delivery_code_frozen', { reason });
    return changed.changes;
  }
  // Repair a completed order whose ledger rows are missing (legacy partial
  // completion) from TRUSTED stored sources only: the acceptance snapshot
  // (standard_platform_fee), the stored charged fee (platform_fee), a
  // fee_exemption_uses reservation, or existing ledger/audit metadata.
  // Current fee tiers are NEVER used to infer a historical fee. When no
  // trusted source proves the charged fee, no guessed ledger is written;
  // the order is queued for financial review (open fraud flag + audit,
  // recorded once) instead. Balances are never re-debited here.
  function repairCompletedOrderFinancials(order, actorId) {
    const stamp = nowIso();
    const feeUse = one('SELECT * FROM fee_exemption_uses WHERE order_id=?', order.id);
    const ledgerRows = all('SELECT * FROM ledger WHERE order_id=?', order.id);
    const auditMetas = all(`SELECT metadata FROM audit_log WHERE entity='order' AND entity_id=?
      AND action IN ('completed','offer_accepted') ORDER BY created_at DESC`, order.id)
      .map((r) => { try { return JSON.parse(r.metadata || '{}'); } catch { return {}; } });
    const metaOf = (row) => { try { return JSON.parse(row?.metadata || '{}'); } catch { return {}; } };
    const feeLedger = ledgerRows.find((r) => r.type === 'platform_fee');
    const netLedger = ledgerRows.find((r) => r.type === 'captain_net_fare');
    const exemptionLedger = ledgerRows.find((r) => r.type === 'fee_exemption_applied');
    const finite = (v) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : domain.money(v));
    const auditStandard = auditMetas.map((m) => finite(m.standardFee ?? m.standardPlatformFee)).find((v) => v !== null);
    const auditCharged = auditMetas.map((m) => finite(m.chargedFee)).find((v) => v !== null);
    const standardFee = finite(order.standard_platform_fee)
      ?? finite(feeUse?.standard_fee)
      ?? finite(metaOf(feeLedger).standardFee)
      ?? finite(metaOf(exemptionLedger).standardFee)
      ?? auditStandard ?? null;
    const chargedFee = finite(order.platform_fee)
      ?? finite(feeUse?.charged_fee)
      ?? (feeLedger ? finite(-feeLedger.amount) : null)
      ?? finite(metaOf(netLedger).chargedFee)
      ?? finite(metaOf(exemptionLedger).chargedFee)
      // Legacy full exemption: fee_exempt_applied is only ever set for a
      // counter/orders/time relief that charged 0, so a completed order
      // carrying it with platform_fee NULL proves a 0 charged fee — above
      // any audit inference. Repair must never re-impose the standard
      // fee on it (Worker parity).
      ?? (order.fee_exempt_applied ? 0 : null)
      ?? auditCharged ?? null;
    if (chargedFee === null) {
      const alreadyQueued = one(`SELECT id FROM fraud_flags WHERE order_id=?
        AND reason='completed_financials_review_required' AND status='open'`, order.id);
      if (!alreadyQueued) {
        flag(order.captain_id, order.id, 'completed_financials_review_required', 'high');
        audit(actorId, 'order', order.id, 'completed_financials_review_required',
          { reason: 'no_trusted_fee_source', finalFare: order.final_fare });
      }
      return getOrder(order.id);
    }
    // Backfill only what a trusted source proved; never invent the standard
    // fee from the charged fee (exemptions/discounts make them differ).
    run(`UPDATE orders SET platform_fee=COALESCE(platform_fee, ?),
      standard_platform_fee=COALESCE(standard_platform_fee, ?),
      completed_at=COALESCE(completed_at, ?), updated_at=?
      WHERE id=? AND status='completed'`, chargedFee, standardFee, stamp, stamp, order.id);
    let repaired = 0;
    const insertLedger = (userId, type, amount, reference, metadata) => {
      const r = run('INSERT OR IGNORE INTO ledger VALUES(?,?,?,?,?,?,?,?)',
        id('led'), userId, order.id, type, amount, reference, ledgerMetadata(metadata), stamp);
      repaired += r.changes;
    };
    insertLedger(order.captain_id, 'platform_fee', -chargedFee, `order:${order.id}:platform_fee`,
      { finalFare: order.final_fare, standardFee, exemptApplied: order.fee_exempt_applied, repaired: true, feeSource: 'trusted_stored_record' });
    insertLedger(order.captain_id, 'captain_net_fare', domain.money(order.final_fare - chargedFee),
      `order:${order.id}:captain_net`, { finalFare: order.final_fare, chargedFee, repaired: true });
    if (order.debt_applied_at) {
      insertLedger(order.customer_id, 'customer_fee', -domain.money(order.customer_fee || 0),
        `order:${order.id}:customer_fee`,
        { base: order.customer_fee_base, freeApplied: Boolean(order.customer_fee_free_applied), repaired: true });
      insertLedger(order.captain_id, 'captain_debt_accrued',
        -domain.money(chargedFee + (order.customer_fee || 0)),
        `order:${order.id}:captain_debt`,
        { captainFee: chargedFee, customerFee: order.customer_fee || 0, repaired: true });
    }
    if ((order.fare_credit_applied || 0) > 0) {
      insertLedger(order.customer_id, 'coupon_fare_credit_applied', -order.fare_credit_applied,
        `order:${order.id}:fare_credit`,
        { finalFare: order.final_fare, platformFunded: true, captainFareUnchanged: true, repaired: true });
    }
    if (feeUse && standardFee !== null && chargedFee < standardFee) {
      insertLedger(order.captain_id, 'fee_exemption_applied', domain.money(standardFee - chargedFee),
        `order:${order.id}:fee_exemption:${feeUse.exemption_id || (feeUse.kind === 'daily_free' ? 'daily_free' : 'counter')}`,
        { exemptionId: feeUse.exemption_id, source: feeUse.kind === 'daily_free' ? 'daily_free' : feeUse.source, kind: feeUse.kind, standardFee, chargedFee, repaired: true });
    }
    if (repaired > 0) {
      audit(actorId, 'order', order.id, 'completed_financials_repaired',
        { deliveryCodeVerified: true, standardFee, chargedFee, feeSource: 'trusted_stored_record' });
      const fresh = getOrder(order.id);
      notify(fresh.captain_id, 'اكتمل الطلب', `صافي أجرتك ${domain.money(fresh.final_fare - fresh.platform_fee)} جنيهًا بعد رسوم المنصة.`, order.id);
      notify(fresh.customer_id, 'اكتمل الطلب', 'تم تأكيد التسليم بالكود واكتمل الطلب.', order.id);
    }
    maybeGrantReferral(order.captain_id);
    return getOrder(order.id);
  }
  function completeOrderWithDeliveryCode(order, actorId) {
    // The standard fee is fixed at offer acceptance (standard_platform_fee
    // snapshot). A later fee-tier change must never reprice an accepted
    // order. Only a legacy order accepted before the snapshot existed has
    // no stored fee; for that transition case alone the current tiers are
    // used at completion and the source is recorded in the audit metadata.
    const hasFeeSnapshot = order.standard_platform_fee !== null && order.standard_platform_fee !== undefined;
    const standardFee = hasFeeSnapshot
      ? domain.money(order.standard_platform_fee)
      : domain.feeForFare(order.final_fare, feeTiers());
    if (standardFee === null) throw httpError(422, 'شريحة رسوم هذه الأجرة غير مهيأة إداريًا');
    const captain = one('SELECT * FROM users WHERE id=?', order.captain_id);
    const stamp = nowIso();
    const dailyFree = captainDailyFreeView(captain.id, new Date(stamp));
    let chargedFee = standardFee; let exemptApplied = 0;
    // Reserve the relief in fee_exemption_uses (unique per order) inside
    // this immediate transaction before claiming completion. The insert
    // itself re-checks the counter / grant active window / remaining
    // orders, and the source decrement re-checks them again, so an
    // expired or revoked grant — or a second order spending the last
    // exempt order — can never also land at the reduced fee. The order
    // claim below reads the fee from this reservation row (Worker parity).
    let feeUse = standardFee > 0
      ? one('SELECT * FROM fee_exemption_uses WHERE order_id=?', order.id) : null;
    if (standardFee > 0 && !feeUse && dailyFree.freeApplied) {
      // Daily-free wins before any discount/gift/coupon relief, so a
      // consumable coupon/exemption is never burned on a free order.
      // Source 'counter' satisfies the legacy table CHECK; kind carries
      // the real source and no counter balance is debited.
      const periods = domain.cairoEarningsPeriods(new Date(stamp));
      run(`INSERT OR IGNORE INTO fee_exemption_uses
          (id,source,exemption_id,order_id,user_id,kind,standard_fee,charged_fee,debited_at,created_at)
        SELECT ?,'counter',NULL,o.id,o.captain_id,'daily_free',?,0,?,?
        FROM orders o WHERE o.id=? AND o.status='delivered'
          AND (SELECT COUNT(*) FROM orders prior WHERE prior.captain_id=o.captain_id
            AND prior.status='completed' AND prior.completed_at>=?) < ?`,
        id('feeuse'), standardFee, stamp, stamp, order.id, periods.todayFrom,
        dailyFree.total);
      feeUse = one('SELECT * FROM fee_exemption_uses WHERE order_id=?', order.id);
    }
    if (standardFee > 0 && !feeUse) {
      // Best relief, not counter-first / earliest-grant: a small percent
      // grant must not block a full exemption, and a fixed grant covering
      // the whole fee must not burn a consumable exempt order.
      const grantRows = all(`SELECT * FROM fee_exemptions WHERE user_id=? AND status='active'
        AND (starts_at IS NULL OR starts_at<=?) AND (expires_at IS NULL OR expires_at>?)
        AND (kind<>'orders' OR orders_remaining>0) ORDER BY created_at ASC, id ASC`,
        captain.id, stamp, stamp);
      const candidates = [
        ...(Number(captain.fee_exempt_orders || 0) > 0
          ? [{ source: 'counter', kind: 'counter', amount: null, consumable: true, expiresAt: null, createdAt: '' }] : []),
        ...grantRows.map((grant) => ({ source: 'grant', kind: grant.kind, amount: grant.amount,
          consumable: grant.kind === 'orders', expiresAt: grant.expires_at || null,
          createdAt: grant.created_at, grant })),
      ];
      const best = bestFeeRelief(standardFee, candidates);
      if (best?.source === 'counter') {
        const counterUseId = id('feeuse');
        const reservedCounter = run(`INSERT OR IGNORE INTO fee_exemption_uses
            (id,source,exemption_id,order_id,user_id,kind,standard_fee,charged_fee,created_at)
          SELECT ?,'counter',NULL,o.id,o.captain_id,'counter',?,0,?
          FROM orders o JOIN users u ON u.id=o.captain_id
          WHERE o.id=? AND o.status='delivered' AND u.fee_exempt_orders>0`,
          counterUseId, standardFee, stamp, order.id);
        if (reservedCounter.changes) {
          const debited = run(`UPDATE users SET fee_exempt_orders=fee_exempt_orders-1
            WHERE id=? AND fee_exempt_orders>0
              AND EXISTS (SELECT 1 FROM fee_exemption_uses WHERE id=? AND order_id=?)`,
            captain.id, counterUseId, order.id);
          if (!debited.changes) run('DELETE FROM fee_exemption_uses WHERE id=?', counterUseId);
          else run('UPDATE fee_exemption_uses SET debited_at=? WHERE id=? AND debited_at IS NULL', stamp, counterUseId);
        }
      } else if (best?.source === 'grant') {
        const grant = best.grant;
        const candidateFee = Math.min(standardFee, Math.max(0, chargedFeeForRelief(standardFee, best)));
        const grantUseId = id('feeuse');
        const reservedGrant = run(`INSERT OR IGNORE INTO fee_exemption_uses
            (id,source,exemption_id,order_id,user_id,kind,standard_fee,charged_fee,debited_at,created_at)
          SELECT ?,'grant',g.id,o.id,o.captain_id,g.kind,?,?,?,?
          FROM orders o JOIN fee_exemptions g ON g.id=? AND g.user_id=o.captain_id
          WHERE o.id=? AND o.status='delivered' AND g.status='active'
            AND (g.starts_at IS NULL OR g.starts_at<=?)
            AND (g.expires_at IS NULL OR g.expires_at>?)
            AND (g.kind<>'orders' OR g.orders_remaining>0)`,
          grantUseId, standardFee, candidateFee, grant.kind === 'orders' ? null : stamp, stamp, grant.id, order.id, stamp, stamp);
        if (reservedGrant.changes && grant.kind === 'orders') {
          const debited = run(`UPDATE fee_exemptions
            SET orders_remaining=orders_remaining-1,
                status=CASE WHEN orders_remaining-1<=0 THEN 'exhausted' ELSE status END,
                updated_at=?
            WHERE id=? AND status='active' AND orders_remaining>0
              AND (starts_at IS NULL OR starts_at<=?)
              AND (expires_at IS NULL OR expires_at>?)
              AND EXISTS (SELECT 1 FROM fee_exemption_uses WHERE id=? AND order_id=?)`,
            stamp, grant.id, stamp, stamp, grantUseId, order.id);
          if (!debited.changes) run('DELETE FROM fee_exemption_uses WHERE id=?', grantUseId);
          else run('UPDATE fee_exemption_uses SET debited_at=? WHERE id=? AND debited_at IS NULL', stamp, grantUseId);
        }
      }
      feeUse = one('SELECT * FROM fee_exemption_uses WHERE order_id=?', order.id);
    }
    if (feeUse) {
      chargedFee = domain.money(feeUse.charged_fee);
      exemptApplied = feeUse.source === 'counter' || ['orders', 'time', 'daily_free'].includes(feeUse.kind) ? 1 : 0;
    }
    const captainDailyFreeApplied = dailyFree.freeApplied
      && (!feeUse || feeUse.kind === 'daily_free') ? 1 : 0;
    if (captainDailyFreeApplied) { chargedFee = 0; exemptApplied = standardFee > 0 ? 1 : exemptApplied; }
    const customer = one('SELECT * FROM users WHERE id=?', order.customer_id);
    // Customer fee fixed HERE, once, on final fare + actual purchase
    // amount (estimate/limit only as a legacy fallback when no actual
    // amount was recorded). First 3 completed orders of this customer
    // are free; the slot is consumed by this completion alone.
    const actualPurchase = order.type === 'purchase'
      ? (order.actual_purchase_amount ?? order.purchase_estimate ?? 0) : 0;
    const customerFeeCalc = domain.customerFeeForOrder(
      domain.customerFeeBase(order.final_fare, actualPurchase),
      customerCompletedOrders(order.customer_id));
    const customerFee = customerFeeCalc?.fee ?? 0;
    const fareCreditApplied = domain.money(Math.min(customer.fare_credit_balance || 0, order.final_fare));
    // DB-04: per-attempt completion token written by the claim; the fare
    // credit debit below is gated on THIS token, never on completed_at.
    const completionToken = id('completion');
    const claimed = run(`UPDATE orders SET status='completed', platform_fee=?, standard_platform_fee=?, fee_exempt_applied=?, fare_credit_applied=?, customer_fee=?, customer_fee_base=?, customer_fee_free_applied=?, captain_daily_free_applied=?, debt_applied_at=?, completion_token=?, completed_at=?, updated_at=? WHERE id=? AND status='delivered'`,
      chargedFee, standardFee, exemptApplied, fareCreditApplied, customerFee,
      customerFeeCalc?.base ?? null, customerFeeCalc?.freeApplied ? 1 : 0, captainDailyFreeApplied, stamp,
      completionToken, stamp, stamp, order.id);
    if (!claimed.changes) throw httpError(409, 'حدّث الطلب وشوف مرحلته الحالية قبل الإكمال');
    if (fareCreditApplied > 0) {
      const debited = run(`UPDATE users SET fare_credit_balance=fare_credit_balance-?
        WHERE id=? AND fare_credit_balance>=?
          AND EXISTS (SELECT 1 FROM orders WHERE id=? AND completion_token=?)`,
        fareCreditApplied, customer.id, fareCreditApplied, order.id, completionToken);
      if (!debited.changes) throw httpError(409, 'رصيد الأجرة اتغير أثناء الإكمال، حاول تاني', 'fare_credit_balance_changed');
    }
    // Counter (referral/coupon) relief is recorded too, not only grants:
    // waived platform revenue must be measurable per source, otherwise
    // standard fees are understated by every counter exemption.
    if (feeUse && chargedFee < standardFee) run('INSERT OR IGNORE INTO ledger VALUES(?,?,?,?,?,?,?,?)', id('led'), captain.id, order.id, 'fee_exemption_applied', domain.money(standardFee - chargedFee), `order:${order.id}:fee_exemption:${feeUse.exemption_id || (feeUse.kind === 'daily_free' ? 'daily_free' : 'counter')}`, ledgerMetadata({ exemptionId: feeUse.exemption_id, source: feeUse.kind === 'daily_free' ? 'daily_free' : feeUse.source, kind: feeUse.kind, standardFee, chargedFee }), stamp);
    if (fareCreditApplied > 0) run('INSERT OR IGNORE INTO ledger VALUES(?,?,?,?,?,?,?,?)', id('led'), customer.id, order.id,
      'coupon_fare_credit_applied', -fareCreditApplied, `order:${order.id}:fare_credit`,
      ledgerMetadata({ finalFare: order.final_fare, platformFunded: true, captainFareUnchanged: true }), nowIso());
    run('INSERT OR IGNORE INTO ledger VALUES(?,?,?,?,?,?,?,?)', id('led'), captain.id, order.id,
      'platform_fee', -chargedFee, `order:${order.id}:platform_fee`,
      ledgerMetadata({ finalFare: order.final_fare, standardFee, exemptApplied }), nowIso());
    run('INSERT OR IGNORE INTO ledger VALUES(?,?,?,?,?,?,?,?)', id('led'), captain.id, order.id,
      'captain_net_fare', domain.money(order.final_fare - chargedFee), `order:${order.id}:captain_net`,
      ledgerMetadata({ finalFare: order.final_fare, chargedFee }), nowIso());
    // Customer fee + captain debt accrual, once: unique ledger
    // references and the delivered->completed claim above make a
    // replayed completion unable to charge or accrue a second time.
    run('INSERT OR IGNORE INTO ledger VALUES(?,?,?,?,?,?,?,?)', id('led'), customer.id, order.id,
      'customer_fee', -customerFee, `order:${order.id}:customer_fee`,
      ledgerMetadata({ base: customerFeeCalc?.base ?? null, lawFee: customerFeeCalc?.lawFee ?? null,
        freeApplied: Boolean(customerFeeCalc?.freeApplied) }), nowIso());
    run('INSERT OR IGNORE INTO ledger VALUES(?,?,?,?,?,?,?,?)', id('led'), captain.id, order.id,
      'captain_debt_accrued', -domain.money(chargedFee + customerFee),
      `order:${order.id}:captain_debt`,
      ledgerMetadata({ captainFee: chargedFee, customerFee,
        total: domain.money(chargedFee + customerFee) }), nowIso());
    const debtAfter = syncCaptainDebt(captain.id);
    audit(actorId, 'order', order.id, 'completed', { finalFare: order.final_fare, standardFee, standardFeeSource: hasFeeSnapshot ? 'acceptance_snapshot' : 'legacy_current_tiers_transition', chargedFee, exemptApplied, fareCreditApplied, customerFee, customerFeeBase: customerFeeCalc?.base ?? null, customerFeeFreeApplied: Boolean(customerFeeCalc?.freeApplied), captainDailyFreeApplied: Boolean(captainDailyFreeApplied), captainDebtAfter: debtAfter.debt, deliveryCodeVerified: true });
    notify(captain.id, 'اكتمل الطلب', `صافي أجرتك ${domain.money(order.final_fare - chargedFee)} جنيهًا بعد رسومك.${captainDailyFreeApplied ? ' الطلب ده من أول 3 طلبات مجانية النهارده من غير رسوم كابتن.' : ''} عليك لانجوبيا ${debtAfter.debt} جنيهًا (رسومك ورسوم العميل) تسددها عشان تكمل استلام طلبات.`, order.id);
    notify(customer.id, 'اكتمل الطلب', customerFeeCalc?.freeApplied
      ? 'تم تأكيد التسليم بالكود واكتمل الطلب. الطلب ده من أول 3 طلبات من غير رسوم تطبيق.'
      : `تم تأكيد التسليم بالكود واكتمل الطلب. رسوم التطبيق ${customerFee} جنيهًا.`, order.id);
    maybeGrantReferral(captain.id);
    recordCaptainRankHistory(captain.id, order.id);
    return getOrder(order.id);
  }
  // Referral reward, Node parity with Worker: once the invited captain is
  // verified and has completed an order, a pending reward row is recorded
  // (unique per invited captain). The pending -> granted transition, both
  // 15-order credits, audit and notifications then land in ONE transaction
  // guarded by a per-attempt grant_token. A failure anywhere rolls the
  // whole grant back and leaves the pending row for a safe retry; a
  // concurrent retry loses the transition and credits nothing. The code
  // owner must be an active, verified captain at grant time — suspended,
  // closed, deleted or unverified owners keep the reward pending.
  function referralReferrerEligible(referrer) {
    if (!referrer || !hasGrantedRole(referrer, 'captain')) return false;
    if (referrer.verification_status !== 'verified') return false;
    if (referrer.deleted_at || referrer.closed_at) return false;
    if (referrer.status === 'active') return true;
    return referrer.status === 'suspended' && referrer.ban_until
      && Date.parse(referrer.ban_until) <= Date.now();
  }
  // Account-link risk signals for referral review. Only strong identity
  // links count: the same normalized phone/email variant, the same
  // verification reference, the same national-id/driving-license file, the
  // referrer personally being the customer on a completed order, or a
  // burst of referred accounts. A shared IP/network or device is NEVER a
  // signal (families and shared phones are legitimate) and no raw shared
  // value is stored — only its SHA-256. A signal holds the reward for a
  // human decision; it never bans or suspends anyone by itself.
  function referralRiskSignals(referrer, captain) {
    const signals = [];
    const add = (type, value, severity, details = {}) => {
      if (value) signals.push({ type, hash: sha256(`${type}:${value}`), severity, details });
    };
    const referrerPhone = normalizeAccountPhone(referrer.phone);
    const captainPhone = normalizeAccountPhone(captain.phone);
    if (referrerPhone && referrerPhone === captainPhone) {
      add('shared_normalized_phone', captainPhone, 'high');
    }
    const referrerEmail = normalizedEmailVariant(referrer.email);
    const captainEmail = normalizedEmailVariant(captain.email);
    if (referrerEmail && referrerEmail === captainEmail) {
      add('shared_email_variant', captainEmail, 'high');
    }
    const cleanRef = (v) => String(v || '').trim().toLowerCase().replace(/[\s-]/g, '');
    const referrerRef = cleanRef(referrer.verification_document_reference);
    const captainRef = cleanRef(captain.verification_document_reference);
    if (referrerRef.length >= 4 && referrerRef === captainRef) {
      add('shared_verification_reference', captainRef, 'high');
    }
    for (const doc of all(`SELECT d1.document_type, d1.sha256 FROM captain_documents d1
        JOIN captain_documents d2 ON d2.captain_id=? AND d2.document_type=d1.document_type
          AND d2.sha256=d1.sha256 AND d2.status NOT IN ('superseded','expired')
        WHERE d1.captain_id=? AND d1.status NOT IN ('superseded','expired')
          AND d1.document_type IN ('national_id','national_id_front','national_id_back','selfie_front','selfie_left','selfie_right','driving_license')`,
      referrer.id, captain.id)) {
      add('shared_identity_document', `${doc.document_type}:${doc.sha256}`, 'high',
        { documentType: doc.document_type });
    }
    const direct = one(`SELECT COUNT(*) c FROM orders
      WHERE captain_id=? AND customer_id=? AND status='completed'`, captain.id, referrer.id).c;
    if (direct > 0) {
      add('referrer_was_customer', `${referrer.id}:${captain.id}`, 'medium',
        { completedOrders: direct });
    }
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const burst = one(`SELECT COUNT(*) c FROM users
      WHERE referred_by=? AND created_at>=?`, referrer.id, since).c;
    if (burst >= 5) {
      add('referral_burst_24h', referrer.id, 'medium', { referredAccounts24h: burst });
    }
    return signals;
  }
  function holdReferralForRiskReview(reward, referrer, captain, stamp) {
    if (reward.risk_review_status === 'approved') return false;
    if (reward.risk_review_status === 'rejected') return true;
    const signals = referralRiskSignals(referrer, captain);
    for (const signal of signals) {
      run(`INSERT OR IGNORE INTO account_risk_signals
        (id,user_id,related_user_id,signal_type,signal_hash,severity,status,details,created_at)
        VALUES(?,?,?,?,?,?,'open',?,?)`,
        id('risk'), captain.id, referrer.id, signal.type, signal.hash,
        signal.severity, JSON.stringify(signal.details), stamp);
    }
    const open = all(`SELECT signal_type FROM account_risk_signals
      WHERE user_id=? AND related_user_id=? AND status='open' ORDER BY signal_type`,
      captain.id, referrer.id);
    if (!open.length) {
      if (reward.risk_review_status === 'pending_review') {
        run(`UPDATE referral_rewards SET risk_review_status='clear', risk_reasons=NULL,
          updated_at=? WHERE id=? AND status='pending'`, stamp, reward.id);
      }
      return false;
    }
    const reasons = [...new Set(open.map((row) => row.signal_type))];
    const wasPending = reward.risk_review_status === 'pending_review';
    run(`UPDATE referral_rewards SET risk_review_status='pending_review',
        risk_reasons=?, updated_at=? WHERE id=? AND status='pending'`,
      JSON.stringify(reasons), stamp, reward.id);
    if (!wasPending) {
      audit(captain.id, 'referral', reward.id, 'risk_review_required',
        { referrerId: referrer.id, reasons });
      alertOperationalFailure({ entity: 'referral_reward', entityId: reward.id,
        action: 'risk_review_alert', code: 'referral_risk_review',
        dedupeMs: 24 * 60 * 60 * 1000,
        body: 'في مكافأة دعوة كابتن محتاجة مراجعة بشرية قبل الصرف. افتح إدارة الدعوات في لوحة الإدارة.' });
    }
    return true;
  }
  function maybeGrantReferral(captainId) {
    return tx(() => {
      const captain = one('SELECT * FROM users WHERE id=?', captainId);
      if (!captain || !captain.referred_by || captain.referred_by === captain.id) return false;
      if (captain.verification_status !== 'verified') return false;
      const completed = one("SELECT COUNT(*) c FROM orders WHERE captain_id=? AND status='completed'", captainId).c;
      if (completed < 1) return false;
      const referrer = one('SELECT * FROM users WHERE id=?', captain.referred_by);
      if (!referrer || !hasGrantedRole(referrer, 'captain')) return false;
      const stamp = nowIso();
      run(`INSERT OR IGNORE INTO referral_rewards
        (id,referrer_id,referred_id,exempt_orders,status,created_at,updated_at)
        VALUES(?,?,?,?, 'pending', ?, ?)`,
        id('ref'), referrer.id, captain.id, domain.REFERRAL_EXEMPT_ORDERS, stamp, stamp);
      const reward = one('SELECT * FROM referral_rewards WHERE referred_id=?', captainId);
      if (!reward || reward.status !== 'pending' || reward.referrer_id !== referrer.id) return false;
      if (holdReferralForRiskReview(reward, referrer, captain, stamp)) return false;
      if (!referralReferrerEligible(referrer)) return false;
      const grantToken = id('refgrant');
      const claimed = run(`UPDATE referral_rewards
        SET status='granted', granted_at=?, grant_token=?, updated_at=?
        WHERE id=? AND status='pending'
          AND risk_review_status IN ('clear','approved')
          AND EXISTS (SELECT 1 FROM users referred
            WHERE referred.id=referral_rewards.referred_id
              AND referred.verification_status='verified'
              AND referred.referred_by=referral_rewards.referrer_id)
          AND EXISTS (SELECT 1 FROM orders
            WHERE captain_id=referral_rewards.referred_id AND status='completed')
          AND EXISTS (SELECT 1 FROM users owner
            WHERE owner.id=referral_rewards.referrer_id
              AND owner.verification_status='verified'
              AND owner.deleted_at IS NULL AND owner.closed_at IS NULL
              AND (owner.status='active'
                OR (owner.status='suspended' AND owner.ban_until IS NOT NULL AND owner.ban_until<=?))
              AND ${CAPTAIN_ACCOUNT_SQL.replace(/\brole\b/g, 'owner.role')
                .replace(/\bmulti_role_enabled\b/g, 'owner.multi_role_enabled')
                .replace(/\bgranted_roles\b/g, 'owner.granted_roles')
                .replace(/\bgranted_role_expiries\b/g, 'owner.granted_role_expiries')})`,
        stamp, grantToken, stamp, reward.id, stamp);
      if (!claimed.changes) return false;
      const credited = run(`UPDATE users SET fee_exempt_orders=fee_exempt_orders+?
        WHERE id IN (?,?)
          AND EXISTS (SELECT 1 FROM referral_rewards WHERE id=? AND status='granted' AND grant_token=?)`,
        domain.REFERRAL_EXEMPT_ORDERS, referrer.id, captain.id, reward.id, grantToken);
      if (credited.changes !== 2) throw httpError(409, 'تعذر منح مكافأة الدعوة الآن');
      audit(captain.id, 'referral', captain.id, 'reward_granted',
        { referrerId: referrer.id, exemptOrders: domain.REFERRAL_EXEMPT_ORDERS, rewardId: reward.id });
      notify(referrer.id, 'مكافأة دعوة كابتن', 'حصلت على إعفاء رسوم 15 طلبًا.');
      notify(captain.id, 'مكافأة دعوة كابتن', 'حصلت على إعفاء رسوم 15 طلبًا.');
      return true;
    });
  }


  const EXPORT_PAGE_SIZE = 1000;
  // C-20 export cap state for the in-flight synchronous accountExport.
  let exportCapState = null;
  function exportRows(sql, ...params) {
    const state = exportCapState;
    const allowance = state
      ? Math.max(0, Math.min(EXPORT_MAX_ROWS_PER_COLLECTION, EXPORT_MAX_TOTAL_ROWS - state.totalRows))
      : Infinity;
    const rows = [];
    for (let offset = 0; ; offset += EXPORT_PAGE_SIZE) {
      // Fetch one row past the allowance to detect truncation honestly
      // without loading the whole collection.
      const want = Math.min(EXPORT_PAGE_SIZE, allowance - rows.length + 1);
      if (want <= 0) { if (state) state.truncated = true; break; }
      const page = all(`${sql} LIMIT ? OFFSET ?`, ...params, want, offset);
      if (rows.length + page.length > allowance) {
        rows.push(...page.slice(0, allowance - rows.length));
        if (state) state.truncated = true;
        break;
      }
      rows.push(...page);
      if (page.length < want) break;
    }
    if (state) state.totalRows += rows.length;
    return rows;
  }
  function exportOrderView(order, user) {
    const view = orderView(order, user);
    const party = (id, role) => id ? { role, isSelf: id === user.id } : null;
    return { ...view, invoiceData: null,
      customer: party(order.customer_id, 'customer'), captain: party(order.captain_id, 'captain'),
      passengerName: order.customer_id === user.id ? view.passengerName : null,
      passengerPhone: order.customer_id === user.id ? view.passengerPhone : null,
      recipientName: order.customer_id === user.id ? view.recipientName : null,
      recipientPhone: order.customer_id === user.id ? view.recipientPhone : null,
      offers: (view.offers || []).map((offer) => ({ id: offer.id, orderId: offer.orderId,
        captain: { role: 'captain', isSelf: offer.captainId === user.id }, kind: offer.kind, fare: offer.fare,
        status: offer.status, platformFee: offer.platformFee, captainNet: offer.captainNet,
        feeNeedsAdminConfig: offer.feeNeedsAdminConfig, createdAt: offer.createdAt })),
      deliveryConfirmation: view.deliveryConfirmation ? { required: view.deliveryConfirmation.required,
        status: view.deliveryConfirmation.status, expiresAt: view.deliveryConfirmation.expiresAt,
        attemptsRemaining: view.deliveryConfirmation.attemptsRemaining, locked: view.deliveryConfirmation.locked } : null,
    };
  }
  function accountExport(user) {
    exportCapState = { truncated: false, totalRows: 0,
      maxRowsPerCollection: EXPORT_MAX_ROWS_PER_COLLECTION, maxTotalRows: EXPORT_MAX_TOTAL_ROWS };
    const exportOrderRows = exportRows('SELECT * FROM orders WHERE customer_id=? OR captain_id=? ORDER BY created_at DESC,id DESC', user.id, user.id);
    const collections = {
      consentRecords: exportRows('SELECT document,version,source,accepted_at FROM consent_records WHERE user_id=? ORDER BY accepted_at,id', user.id),
      orders: exportOrderRows.map((o) => exportOrderView(o, user)),
      offers: exportRows('SELECT id,order_id,kind,fare,status,created_at,updated_at FROM offers WHERE captain_id=? ORDER BY created_at DESC,id DESC', user.id),
      complaints: exportRows('SELECT id,order_id,reporter_id,against_id,category,details,status,resolution_note,resolution_outcome,sla_due_at,first_response_at,created_at,updated_at,resolved_at FROM complaints WHERE reporter_id=? OR against_id=? ORDER BY created_at DESC,id DESC', user.id, user.id)
        .map((c) => ({ id:c.id, orderId:c.order_id, direction:c.reporter_id===user.id?'reported_by_me':'against_me', category:c.category, details:c.details, status:c.status, resolutionNote:c.resolution_note, resolutionOutcome:c.resolution_outcome, slaDueAt:c.sla_due_at, firstResponseAt:c.first_response_at, createdAt:c.created_at, updatedAt:c.updated_at, resolvedAt:c.resolved_at })),
      ratings: exportRows(`SELECT r.id,r.order_id,r.rater_id,r.ratee_id,r.stars,r.tags,r.comment,r.created_at
        FROM ratings r JOIN orders o ON o.id=r.order_id
        WHERE (r.rater_id=? OR r.ratee_id=?) AND o.status='completed'
          AND (r.rater_id=?
            OR (SELECT COUNT(*) FROM ratings pair WHERE pair.order_id=r.order_id) >= 2
            OR datetime(COALESCE(o.completed_at,o.updated_at,o.created_at), '+7 days') <= datetime(?))
        ORDER BY r.created_at DESC,r.id DESC`, user.id, user.id, user.id, nowIso())
        .map((r) => ({ id:r.id, orderId:r.order_id, direction:r.rater_id===user.id?'given_by_me':'received_by_me', stars:r.stars, tags:r.tags, comment:r.comment, createdAt:r.created_at })),
      trustIncidents: exportRows('SELECT id,user_id,order_id,complaint_id,type,severity,status,details,evidence_note,review_note,reviewed_at,probation_until,restriction,created_at,updated_at FROM trust_incidents WHERE user_id=? OR reporter_id=? ORDER BY created_at DESC,id DESC', user.id, user.id)
        .map((r) => ({ id:r.id, direction:r.user_id===user.id?'about_me':'reported_by_me', orderId:r.order_id, complaintId:r.complaint_id,
          type:r.type, severity:r.severity, status:r.status,
          details:r.user_id===user.id?r.details:null, evidenceNote:r.user_id===user.id?r.evidence_note:null,
          reviewNote:r.user_id===user.id?r.review_note:null, reviewedAt:r.reviewed_at,
          probationUntil:r.probation_until, restriction:r.restriction, createdAt:r.created_at, updatedAt:r.updated_at })),
      notifications: exportRows('SELECT id,title,body,order_id,category,is_read,read_at,created_at FROM notifications WHERE user_id=? ORDER BY created_at DESC,id DESC', user.id),
      savedPassengers: exportRows('SELECT id,name,relationship,gender,phone,created_at,updated_at FROM saved_passengers WHERE owner_id=? ORDER BY created_at,id', user.id),
      savedAddresses: exportRows('SELECT id,label,kind,address,lat,lng,pin_confirmed,notes,is_default,created_at,updated_at FROM saved_addresses WHERE owner_id=? ORDER BY is_default DESC,updated_at DESC,id', user.id),
      ledger: exportRows('SELECT id,order_id,type,amount,reference,metadata,created_at FROM ledger WHERE user_id=? ORDER BY created_at DESC,id DESC', user.id)
        .map((r) => ({ id:r.id, orderId:r.order_id, type:r.type, amount:r.amount,
          referenceCategory:String(r.reference || '').split(':')[0] || null,
          metadata:domain.sanitizeMetadata((() => { try { return JSON.parse(r.metadata || '{}'); } catch { return {}; } })(), { forExport:true }),
          createdAt:r.created_at })),
      couponRedemptions: exportRows(`SELECT r.id,r.reward_type,r.amount,r.created_at,c.code,c.title FROM coupon_redemptions r JOIN coupons c ON c.id=r.coupon_id WHERE r.user_id=? ORDER BY r.created_at DESC,r.id DESC`, user.id)
        .map((r) => ({ id:r.id, code:r.code, title:r.title, rewardType:r.reward_type, amount:r.amount, createdAt:r.created_at })),
      captainDocuments: exportRows('SELECT id,document_type,mime_type,size_bytes,status,review_note,reviewed_at,expires_at,superseded_at,image_width,image_height,image_destroyed_at,image_destroyed_reason,uploaded_by,submission_source,created_at,updated_at FROM captain_documents WHERE captain_id=? ORDER BY created_at,id', user.id),
      authIdentities: exportRows('SELECT provider,email,created_at,updated_at FROM auth_identities WHERE user_id=? ORDER BY created_at,provider', user.id),
      sessions: exportRows('SELECT created_at,expires_at FROM sessions WHERE user_id=? ORDER BY created_at DESC,expires_at DESC', user.id),
      pointPurchases: exportRows('SELECT id,points,amount,currency,status,provider,provider_status,expires_at,confirmed_at,created_at,updated_at FROM point_purchases WHERE captain_id=? ORDER BY created_at DESC,id DESC', user.id),
      negotiationUsage: exportRows('SELECT date_key,free_used,paid_used FROM negotiation_usage WHERE captain_id=? ORDER BY date_key DESC', user.id),
      negotiationPointUses: exportRows('SELECT id,offer_id,order_id,date_key,source,created_at FROM negotiation_point_uses WHERE captain_id=? ORDER BY created_at DESC,id DESC', user.id),
      referralRewards: exportRows('SELECT id,referrer_id,referred_id,exempt_orders,status,created_at,granted_at FROM referral_rewards WHERE referrer_id=? OR referred_id=? ORDER BY created_at DESC,id DESC', user.id, user.id)
        .map((r) => ({ id:r.id, direction:r.referrer_id===user.id?'referrer':'referred', exemptOrders:r.exempt_orders, status:r.status, createdAt:r.created_at })),
      safetyViolations: exportRows('SELECT id,order_id,type,reason,suspended_until,created_at FROM safety_violations WHERE captain_id=? ORDER BY created_at DESC,id DESC', user.id),
      fraudFlags: exportRows('SELECT id,order_id,reason,severity,status,created_at FROM fraud_flags WHERE user_id=? ORDER BY created_at DESC,id DESC', user.id),
      deliveryConfirmationCodes: exportRows('SELECT id,order_id,status,attempts,max_attempts,expires_at,consumed_at,locked_at,created_at,updated_at FROM delivery_confirmation_codes WHERE customer_id=? OR captain_id=? ORDER BY created_at DESC,id DESC', user.id, user.id),
      pushDevices: exportRows('SELECT id,provider,platform,status,last_seen_at,created_at,updated_at FROM push_devices WHERE user_id=? ORDER BY created_at DESC,id DESC', user.id),
      notificationDeliveries: exportRows('SELECT id,notification_id,channel,status,attempts,next_attempt_at,created_at,updated_at FROM notification_deliveries WHERE user_id=? ORDER BY created_at DESC,id DESC', user.id),
      supportThreads: exportRows('SELECT id,order_id,subject,category,status,first_response_at,last_message_at,closed_at,created_at,updated_at FROM support_threads WHERE user_id=? ORDER BY created_at DESC,id DESC', user.id)
        .map((t) => ({ id:t.id, orderId:t.order_id, subject:t.subject, category:t.category, status:t.status,
          firstResponseAt:t.first_response_at, lastMessageAt:t.last_message_at, closedAt:t.closed_at, createdAt:t.created_at, updatedAt:t.updated_at,
          messages: exportRows('SELECT sender_id,sender_role,body,created_at FROM support_messages WHERE thread_id=? AND is_internal=0 ORDER BY created_at,id', t.id)
            .map((m) => ({ direction:m.sender_id===user.id?'sent_by_me':'support', senderRole:m.sender_role, body:m.body, createdAt:m.created_at })) })),
      supportMessagesSent: exportRows(`SELECT m.id,m.thread_id,m.sender_role,m.body,m.is_internal,m.created_at FROM support_messages m
        JOIN support_threads t ON t.id=m.thread_id WHERE m.sender_id=? AND t.user_id<>? ORDER BY m.created_at DESC,m.id DESC`, user.id, user.id)
        .map((m) => ({ id:m.id, threadId:m.thread_id, senderRole:m.sender_role, body:m.body, internal:Boolean(m.is_internal), createdAt:m.created_at })),
      auditLog: exportRows('SELECT id,entity,entity_id,action,metadata,created_at FROM audit_log WHERE actor_id=? ORDER BY created_at DESC,id DESC', user.id)
        .map((r) => ({ id:r.id, actor:'self', entity:r.entity,
          entityId:(r.entity==='user' && r.entity_id===user.id) || (r.entity==='order' && exportOrderRows.some((o) => o.id===r.entity_id)) ? r.entity_id : null,
          action:r.action,
          metadata:domain.sanitizeMetadata((() => { try { return JSON.parse(r.metadata || '{}'); } catch { return {}; } })(), { forExport:true }),
          createdAt:r.created_at })),
    };
    const balances = one('SELECT fare_credit_balance,fee_exempt_orders FROM users WHERE id=?', user.id) || {};
    const wallet = one('SELECT balance FROM point_wallets WHERE captain_id=?', user.id);
    return { exportedAt: nowIso(), account: publicUser(user),
      balances: { fareCreditBalance: balances.fare_credit_balance || 0, feeExemptOrders: feeExemptOrdersTotal({ id: user.id, fee_exempt_orders: balances.fee_exempt_orders }), negotiationPoints: wallet?.balance || 0 },
      ...collections,
      exportMeta: domain.exportCompletenessMeta(
        Object.fromEntries(Object.entries(collections).map(([k, v]) => [k, v.length])), EXPORT_PAGE_SIZE,
        (() => { const s = exportCapState; exportCapState = null; return s; })()) };
  }
  function deletionBlockers(user) {
    const blockers = [];
    if (one(`SELECT COUNT(*) c FROM orders WHERE (customer_id=? OR captain_id=?) AND status NOT IN ('completed','cancelled')`, user.id, user.id).c)
      blockers.push({ code:'active_order', message:'لا يمكن حذف الحساب أثناء وجود طلب نشط أو نزاع مفتوح' });
    if (one(`SELECT COUNT(*) c FROM complaints WHERE (reporter_id=? OR against_id=?) AND status NOT IN ('proven','rejected','resolved')`, user.id, user.id).c)
      blockers.push({ code:'open_complaint', message:'لا يمكن حذف الحساب أثناء وجود شكوى مفتوحة؛ انتظر قرارها أو تواصل مع الدعم' });
    if (one(`SELECT COUNT(*) c FROM support_threads WHERE user_id=? AND status<>'closed'`, user.id).c)
      blockers.push({ code:'open_support_thread', message:'لا يمكن حذف الحساب أثناء وجود محادثة دعم مفتوحة؛ انتظر إغلاقها أو اطلب إغلاقها من خدمة العملاء' });
    if (one(`SELECT COUNT(*) c FROM point_purchases WHERE captain_id=? AND status IN ('pending','disputed')`, user.id).c)
      blockers.push({ code:'pending_point_purchase', message:'لا يمكن حذف الحساب أثناء وجود عملية شراء نقاط معلقة' });
    const balances = one('SELECT fare_credit_balance,fee_exempt_orders FROM users WHERE id=?', user.id) || {};
    const wallet = one('SELECT balance FROM point_wallets WHERE captain_id=?', user.id);
    const stamp = nowIso();
    const activeExemptionGrants = one(`SELECT COUNT(*) c FROM fee_exemptions
      WHERE user_id=? AND status='active'
        AND (expires_at IS NULL OR expires_at>?)
        AND (kind<>'orders' OR orders_remaining>0)`, user.id, stamp).c;
    if (Number(balances.fare_credit_balance || 0) !== 0 || feeExemptOrdersTotal({ id: user.id, fee_exempt_orders: balances.fee_exempt_orders }) !== 0 || activeExemptionGrants > 0 || Number(wallet?.balance || 0) !== 0)
      blockers.push({ code:'positive_balance', message:'لا يمكن حذف الحساب ولديك رصيد أو نقاط أو إعفاءات متبقية أو قادمة أو مبلغ مستحق؛ استخدمها أو سوّها أو تواصل مع الدعم' });
    return blockers;
  }

  async function handleApi(req, res, url) {
    const method = req.method;
    const pathname = url.pathname;
    if (!mutationOriginAllowed(method, pathname, req.headers.origin)) {
      throw httpError(403, 'مصدر الطلب غير مسموح', 'origin_not_allowed');
    }
    const rawBody = ['POST', 'PUT', 'PATCH'].includes(method) ? await readRawBody(req, bodyLimitForPath(pathname)) : '';
    let body = rawBody.trim() ? parseJsonBody(rawBody) : {};
    const user = authenticate(req);
    requireLegalConsent(user, method, pathname);

    if (method === 'GET' && (pathname === '/api/health' || pathname === '/api/version' || pathname === '/api/readiness')) {
      // C-11: unauthenticated and polled; cap it. Fail open only when the
      // counter store itself is unavailable (readiness then reports the
      // degradation instead of masking it behind a limiter error).
      try { rateLimit(req, 'public-health'); }
      catch (error) { if (error.code === 'rate_limited') throw error; }
      const started = Date.now();
      let database = 'ok';
      try { one('SELECT 1 AS ok'); } catch { database = 'error'; }
      let schema = 'ok';
      if (pathname === '/api/readiness' && database === 'ok') {
        if (readinessCache && Date.now() - readinessCache.at < 15000) schema = readinessCache.schema;
        else {
          try {
            const parsed = schemaRowsFromMaster(all(SCHEMA_MASTER_SQL));
            schema = readinessSchemaOk(parsed.tableColumns,
              parsed.indexRows, parsed.uniqueRows) ? 'ok' : 'missing';
          } catch { schema = 'error'; }
          if (schema === 'ok') readinessCache = { at: Date.now(), schema };
        }
      }
      const ready = database === 'ok' && schema === 'ok'
        && (pathname !== '/api/readiness' || deliveryCodeConfigured());
      // C-11: public health/readiness is minimal (no schema, environment,
      // build, latency or provider configuration to reconnoitre); the
      // detailed view stays available to signed-in admin/developer staff.
      const staffDetail = Boolean(user) && (['admin', 'developer'].includes(user.role)
        || hasCap(user, 'settings.view'));
      const payload = {
        ok: ready, status: ready ? 'ok' : 'degraded',
        app: 'انجوبيا', version: APP_VERSION,
        database, time: nowIso(), requestId: req.requestId,
        ...(staffDetail ? {
          build: BUILD_SHA,
          environment: process.env.NODE_ENV || 'development',
          databaseLatencyMs: Date.now() - started, timezone: 'Africa/Cairo',
          ...(pathname === '/api/readiness'
            ? { schema, deliveryCodeConfigured: deliveryCodeConfigured() } : {}),
        } : {}),
      };
      return sendJson(res, ready ? 200 : 503, payload);
    }
    if (method === 'GET' && pathname === '/api/config') {
      rateLimit(req, 'public-config', user?.id || '');
      // C-11: public config carries only what the client renders (fares,
      // fees, versions, legal). Provider topology/configuration and build
      // identity are staff-only detail, not public reconnaissance.
      const staffDetail = Boolean(user) && (['admin', 'developer'].includes(user.role)
        || hasCap(user, 'settings.view'));
      const tiers = feeTiers();
      return sendJson(res, 200, {
        appName: 'انجوبيا', version: APP_VERSION, androidApp: androidAppConfig(), clientUpdate: clientUpdateConfig(), minCaptainFare: domain.MIN_CAPTAIN_FARE,
        freeNegotiationsPerDay: domain.FREE_NEGOTIATIONS_PER_DAY,
        extraNegotiationPrice: domain.EXTRA_NEGOTIATION_PRICE,
        feeTiers: tiers,
        googleSignInConfigured: true, legalDocuments: legalVersions(), complaintSlaHours: domain.COMPLAINT_SLA_HOURS, trust: { newCompletedOrders: domain.TRUST_NEW_COMPLETED, newUserCompletedOrders: domain.TRUST_NEW_COMPLETED, rankingMinCompletedOrders: domain.RANKING_MIN_COMPLETED, limitedPurchaseEgp: domain.TRUST_LIMITED_PURCHASE_EGP, purchasedPointsExcluded: true, explanation: 'الثقة من طلبات مكتملة وتقييم وإلغاء ووقت وتحقق ووقائع مثبتة فقط.' }, activityRank: { levels: domain.ACTIVITY_RANK_LEVELS, retained: true, purchasable: false, affectsFare: false, affectsFees: false, affectsPriority: false, affectsTrust: false, explanation: 'مستوى نشاط مستقل من طلبات حقيقية مكتملة، لا يُشترى ولا يؤثر في الأجرة أو الرسوم أو الأولوية أو الثقة.' }, captainDocumentUploadsEnabled: captainDocumentUploadsEnabled(),
        ...(staffDetail ? {
          build: BUILD_SHA,
          feeAbove200Configured: tiers.some((t) => t.minFare > 200 || t.maxFare === null || t.maxFare > 200),
          mapsProvider: process.env.GOOGLE_MAPS_API_KEY ? 'google-configured' : 'openstreetmap-manual-fallback',
          paymentProviderConfigured: providerAdapters.status.payment.configured,
          phoneVerificationConfigured: providerAdapters.status.phoneVerification.configured,
          pushConfigured: providerAdapters.status.push.configured,
          providers: providerAdapters.status,
          deliveryCodeConfigured: deliveryCodeConfigured(),
        } : {}),
      });
    }


    const paymentWebhook = pathname.match(/^\/api\/webhooks\/payment\/([a-z0-9_-]+)$/i);
    if (method === 'POST' && paymentWebhook) {
      const provider = paymentWebhook[1].toLowerCase();
      // C-18: forged signatures charge the separate webhook-invalid
      // bucket (peeked before verification, charged only on failure), so
      // they cannot exhaust the legitimate provider quota; verified
      // events charge the webhook bucket below.
      rateLimit(req, 'webhook-invalid', provider, { peek: true });
      const status = providerAdapters.status.payment;
      if (!status.configured || status.provider !== provider) {
        rateLimit(req, 'webhook-invalid', provider);
        const error = httpError(503, 'بوابة الدفع غير مفعلة'); error.code = 'provider_not_configured'; throw error;
      }
      if (!providers.verifyHmacWebhook({ rawBody,
        signature: req.headers['x-ingobia-signature'] || req.headers['x-payment-signature'],
        timestamp: req.headers['x-ingobia-timestamp'] || req.headers['x-payment-timestamp'],
        secret: env.PAYMENT_WEBHOOK_SECRET })) {
        rateLimit(req, 'webhook-invalid', provider);
        const error = httpError(401, 'توقيع إشعار الدفع غير صحيح'); error.code = 'invalid_webhook_signature'; throw error;
      }
      rateLimit(req, 'webhook', provider);
      const event = providers.normalizePaymentWebhookEvent(body);
      if (!event.eventId || !event.status) throw httpError(422, 'حدث دفع غير مكتمل');
      const payloadHash = sha256(rawBody);
      const claimToken = id('claim');
      const claimExpiresAt = new Date(Date.now() + 120 * 1000).toISOString();
      // Claim + processing + outcome in one transaction: a crash or error
      // rolls the whole attempt back, so a provider retry reclaims the
      // same event instead of being told "duplicate" for unfinished work.
      // A pre-existing received/processing row (legacy, or written by a
      // crashed Worker sharing the schema) is reclaimable once its claim
      // expires; an active claim answers 409 so the provider retries.
      const result = tx(() => {
        const purchase = event.purchaseId ? one('SELECT * FROM point_purchases WHERE id=?', event.purchaseId)
          : event.providerCheckoutId ? one('SELECT * FROM point_purchases WHERE provider=? AND provider_checkout_id=?', provider, event.providerCheckoutId) : null;
        const existingEvent = one('SELECT * FROM provider_events WHERE provider=? AND event_id=?', provider, event.eventId);
        if (existingEvent && existingEvent.payload_hash !== payloadHash) {
          // Same event id, different signed payload: never a duplicate.
          flag(purchase?.captain_id || null, null,
            'Payment webhook event id reused with different payload', 'high');
          audit(null, 'provider_event', existingEvent.id, 'payment_webhook_payload_conflict',
            { provider, eventId: event.eventId, purchaseId: existingEvent.entity_id || purchase?.id || null });
          return { conflict: true, status: existingEvent.status };
        }
        if (existingEvent && !['received', 'processing'].includes(existingEvent.status)) {
          return { duplicate: true, status: existingEvent.status };
        }
        assertIncidentOpen('money');
        let eventRowId;
        let reclaimed = false;
        if (existingEvent) {
          const claimed = run(`UPDATE provider_events
            SET status='processing', claim_token=?, claim_expires_at=?,
              attempts=attempts+1, last_error=NULL, processed_at=NULL,
              entity_id=COALESCE(entity_id, ?)
            WHERE id=? AND payload_hash=? AND status IN ('received','processing')
              AND (claim_expires_at IS NULL OR claim_expires_at<=?)`,
            claimToken, claimExpiresAt, purchase?.id || null,
            existingEvent.id, payloadHash, nowIso());
          if (!claimed.changes) return { inProgress: true, status: existingEvent.status };
          eventRowId = existingEvent.id;
          reclaimed = true;
        } else {
          eventRowId = id('evt');
          run(`INSERT INTO provider_events
            (id,provider,event_id,event_type,entity_type,entity_id,payload_hash,status,
             claim_token,claim_expires_at,attempts,received_at)
            VALUES(?,?,?,?, 'point_purchase', ?, ?, 'processing', ?, ?, 1, ?)`,
            eventRowId, provider, event.eventId, event.type, purchase?.id || null,
            payloadHash, claimToken, claimExpiresAt, nowIso());
        }
        let outcome = 'ignored';
        if (purchase) {
          expirePointPurchases(purchase.id);
          const current = one('SELECT * FROM point_purchases WHERE id=?', purchase.id);
          const checkoutMatches = Boolean(current.provider_checkout_id && event.providerCheckoutId
            && current.provider === provider && current.provider_checkout_id === event.providerCheckoutId);
          const amountMatches = event.amount !== null && Math.abs(event.amount - current.amount) < 0.005;
          const currencyMatches = event.currency === (current.currency || 'EGP');
          if (!checkoutMatches || !amountMatches || !currencyMatches) {
            outcome = 'rejected_mismatch';
            flag(current.captain_id, null, 'Payment webhook checkout/amount/currency mismatch', 'high');
          } else if (event.status === 'confirmed') {
            try {
              outcome = (current.status === 'disputed' && current.confirmed_at
                ? transitionPointPurchase(current, null, 'resolve', { reason: 'provider_confirmed', method: 'provider_webhook' }).changed
                : confirmPointPurchase(current, null, 'provider_webhook', event.providerCheckoutId)) ? 'processed' : 'ignored';
            } catch (error) {
              if (error.code !== 'account_not_active') throw error;
              outcome = 'ignored_account_not_active';
            }
          } else if (['rejected', 'failed', 'expired', 'disputed', 'refunded'].includes(event.status)) {
            const action = { rejected: 'reject', failed: 'fail', expired: 'expire', disputed: 'dispute', refunded: 'refund' }[event.status];
            const transition = transitionPointPurchase(current, null, action, {
              reason: `provider_${event.status}`, method: 'provider_webhook',
            });
            outcome = transition.changed ? 'processed' : 'ignored';
          } else if (event.status === 'pending' && current.status === 'pending') {
            run("UPDATE point_purchases SET provider_status='pending_provider', updated_at=? WHERE id=? AND status='pending'", nowIso(), current.id);
            outcome = 'processed';
          }
        }
        run(`UPDATE provider_events
          SET status=?, processed_at=?, claim_token=NULL, claim_expires_at=NULL, last_error=NULL
          WHERE id=? AND claim_token=?`, outcome, nowIso(), eventRowId, claimToken);
        audit(null, 'provider_event', eventRowId, `payment_webhook_${outcome}`,
          { provider, eventId: event.eventId, purchaseId: purchase?.id || null, status: event.status, reclaimed });
        return { duplicate: false, status: outcome, purchaseId: purchase?.id || null, reclaimed };
      });
      if (result.conflict) {
        throw httpError(409, 'معرف حدث الدفع مستخدم لمحتوى مختلف', 'provider_event_payload_conflict');
      }
      if (result.inProgress) {
        throw httpError(409, 'حدث الدفع قيد المعالجة، أعد المحاولة', 'provider_event_in_progress');
      }
      return sendJson(res, 200, { ok: true, ...result });

    }

    if (method === 'POST' && pathname === '/api/auth/register') {
      rateLimit(req, 'register');
      const role = body.role;
      if (!['customer', 'captain'].includes(role)) throw httpError(422, 'اختر عميل أو كابتن', 'google_role_invalid');
      const name = (boundedTextInput(body.name, 80) ?? '').replace(/\s+/g, ' ').trim();
      const phone = normalizeAccountPhone(body.phone);
      const emailText = boundedTextInput(body.email, 254);
      const email = emailText ? emailText.toLowerCase() : null;
      if (name.length < 2) throw httpError(422, 'اكتب اسمك بالكامل (حرفين على الأقل، و80 حرفًا كحد أقصى)');
      if (!phone) throw httpError(422, 'اكتب رقم هاتف صحيح، زي 01012345678');
      if (emailText === null || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) throw httpError(422, 'راجع البريد واكتبه كاملًا بعلامة @');
      if (typeof body.password !== 'string' || body.password.length < 8 || body.password.length > 128) throw httpError(422, 'كلمة المرور من 8 إلى 128 حرفًا');
      const gender = validGender(body.gender);
      if (!gender) throw httpError(422, 'اختر النوع لإتمام التسجيل');
      // Per-number limit on the normalized phone, in addition to the
      // per-network bucket above: rotating IPs cannot keep probing or
      // re-registering the same number. The subject is hashed, and the
      // 429 is generic (it does not reveal whether the number exists).
      rateLimit(req, 'register-phone', phoneRateSubject(phone));
      // C-20: a deleted-under-suspension identity cannot re-register
      // until its restriction expires or support clears the hash.
      assertIdentityNotRestricted('phone', phone);
      if (email) assertIdentityNotRestricted('email', normalizedEmailVariant(email));
      const phoneVariants = accountPhoneVariants(phone);
      if (one(`SELECT id FROM users WHERE phone IN (${phoneVariants.map(() => '?').join(',')})
          OR (? IS NOT NULL AND email=?)`, ...phoneVariants, email, email)) {
        throw httpError(409, 'رقم الهاتف أو البريد مسجل بالفعل');
      }
      let referredBy = null;
      if (role === 'captain' && body.referralCode) {
        const referrer = one('SELECT * FROM users WHERE referral_code=?', (boundedTextInput(body.referralCode, 32) || '').toUpperCase());
        if (!referrer || !hasGrantedRole(referrer, 'captain')) throw httpError(422, 'راجع كود الدعوة واكتبه زي ما وصلك، أو سيبه فاضي وكمل', 'google_referral_invalid');
        referredBy = referrer.id;
      }
      const vehicleType = parseCaptainVehicleInput(body.vehicleType);
      const userId = id('usr');
      try {
        tx(() => {
          // C-08: uniqueness is enforced inside the INSERT itself over
          // every legacy phone spelling + email, so a concurrent claim
          // yields a clean 409 instead of a UNIQUE-constraint 500.
          const inserted = run(`INSERT INTO users(id,role,name,phone,email,password_hash,status,verification_status,vehicle_type,vehicle_plate,gender,referral_code,referred_by,created_at)
            SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?
            WHERE NOT EXISTS (SELECT 1 FROM users WHERE phone IN (${phoneVariants.map(() => '?').join(',')})
              OR (? IS NOT NULL AND email=?))`, userId, role, name, phone, email, hashPassword(body.password), 'active',
            role === 'captain' ? 'pending' : 'not_required', vehicleType, vehiclePlateInput(body), gender,
            uniqueReferralCode((code) => one('SELECT id FROM users WHERE referral_code=?', code)), referredBy, nowIso(), ...phoneVariants, email, email);
          if (!inserted.changes) throw httpError(409, 'رقم الهاتف أو البريد مسجل بالفعل');
          if (role === 'captain') run('INSERT INTO point_wallets VALUES(?,0)', userId);
          recordConsent(userId, role, 'register'); audit(userId, 'user', userId, 'registered', { role, referredBy, legalVersions: legalVersions() });
        });
      } catch (error) {
        if (/unique|constraint/i.test(String(error.message || error)) && !error.status) {
          throw httpError(409, 'رقم الهاتف أو البريد مسجل بالفعل');
        }
        throw error;
      }
      return sendAuth(res, one('SELECT * FROM users WHERE id=?', userId), 201, req);
    }

    if (method === 'POST' && pathname === '/api/auth/login') {
      rateLimit(req, 'login');
      const identifier = latinDigits(body.identifier || body.phone || body.email || '').trim();
      rateLimit(req, 'login-identity', sha256(normalizeLoginIdentity(identifier)).slice(0, 24));
      const loginVariants = accountPhoneVariants(identifier);
      const found = loginVariants.length
        ? one(`SELECT * FROM users WHERE phone IN (${loginVariants.map(() => '?').join(',')}) OR email=?`,
            ...loginVariants, identifier.toLowerCase())
        : one('SELECT * FROM users WHERE email=?', identifier.toLowerCase());
      if (!found || !verifyPassword(body.password || '', found.password_hash)) {
        if (found) audit(found.id, 'user', found.id, 'login_failed', { method: 'password' });
        throw httpError(401, 'بيانات الدخول غير صحيحة');
      }
      reactivateIfBanExpired(found);
      if (found.status !== 'active') throw httpError(403, suspendedAccountMessage(found), 'account_suspended');
      audit(found.id, 'user', found.id, 'login_success', { method: 'password' });
      return sendAuth(res, found, 200, req);
    }
    if (method === 'POST' && pathname === '/api/auth/google') {
      rateLimit(req, 'google');
      const identity = await (options.verifyGoogleIdToken || verifyFirebaseGoogleIdToken)(body.idToken, {
        projectId: options.firebaseProjectId || process.env.FIREBASE_PROJECT_ID || 'captain-ingobia',
        jwks: options.firebaseJwks,
      });
      const linked = one('SELECT * FROM auth_identities WHERE provider=? AND subject=?', 'google', identity.subject);
      if (user) {
        if (linked && linked.user_id !== user.id) throw httpError(409, 'حساب Google مرتبط بحساب آخر', 'google_identity_conflict');
        if (user.email && user.email.toLowerCase() !== identity.email) {
          throw httpError(409, 'بريد Google مختلف عن بريد حسابك الحالي', 'google_email_mismatch');
        }
        if (!linked && !user.email
          && one('SELECT id FROM users WHERE email=? AND id<>?', identity.email, user.id)) {
          // Never silently merge into, or steal the email of, the other
          // account just because this signed-in account has no email yet.
          throw httpError(409, 'البريد ده مسجل بحساب تاني. جرّب حساب Google مختلف.', 'google_account_exists');
        }
        if (!linked) {
          // C-08: linking a new login identity is step-up sensitive. The
          // Google token itself counts only when its auth_time is recent;
          // otherwise a fresh session or the account password is required.
          assertIdentityNotRestricted('google', identity.subject);
          assertIdentityNotRestricted('email', normalizedEmailVariant(identity.email));
          const googleAgeMs = Number.isFinite(identity.authTime)
            ? Date.now() - identity.authTime * 1000 : Infinity;
          if (!(googleAgeMs >= 0 && googleAgeMs <= STEP_UP_MAX_AGE_MS)) {
            await requireStepUp(req, user, { password: body.password });
          }
        }
        try {
          tx(() => {
            if (!linked) run('INSERT INTO auth_identities VALUES(?,?,?,?,?,?)',
              'google', identity.subject, user.id, identity.email, nowIso(), nowIso());
            if (!user.email) run('UPDATE users SET email=? WHERE id=?', identity.email, user.id);
            audit(user.id, 'user', user.id, 'google_linked', {});
          });
        } catch (error) {
          if (!/unique|constraint/i.test(String(error.message || error))) throw error;
          const raced = one('SELECT * FROM auth_identities WHERE provider=? AND subject=?', 'google', identity.subject);
          if (raced && raced.user_id !== user.id) {
            throw httpError(409, 'حساب Google مرتبط بحساب آخر', 'google_identity_conflict');
          }
          if (!raced && one('SELECT id FROM users WHERE email=? AND id<>?', identity.email, user.id)) {
            throw httpError(409, 'البريد ده مسجل بحساب تاني. جرّب حساب Google مختلف.', 'google_account_exists');
          }
          if (!raced) throw error;
        }
        return sendAuth(res, one('SELECT * FROM users WHERE id=?', user.id), 200, req);
      }
      if (linked) {
        const found = one('SELECT * FROM users WHERE id=?', linked.user_id);
        reactivateIfBanExpired(found);
        if (!found || found.status !== 'active') throw httpError(403, suspendedAccountMessage(found), 'google_account_suspended');
        run('UPDATE auth_identities SET email=?, updated_at=? WHERE provider=? AND subject=?',
          identity.email, nowIso(), 'google', identity.subject);
        return sendAuth(res, found, 200, req);
      }
      if (one('SELECT id FROM users WHERE email=?', identity.email)) {
        const error = httpError(409, 'البريد ده مسجل بحساب تاني. جرّب حساب Google مختلف.');
        error.code = 'google_account_exists';
        throw error;
      }
      // C-20: deleted-under-suspension Google identity/email cannot
      // re-register until the restriction expires or is cleared.
      assertIdentityNotRestricted('google', identity.subject);
      assertIdentityNotRestricted('email', normalizedEmailVariant(identity.email));
      // Creation requires the explicit customer/captain choice; a missing
      // role must not silently become customer (returning linked accounts
      // above keep their existing role and never reach this branch).
      const role = body.role;
      if (!['customer', 'captain'].includes(role)) throw httpError(422, 'اختر عميل أو كابتن', 'google_role_invalid');
      let referredBy = null;
      if (role === 'captain' && body.referralCode) {
        const referrer = one('SELECT * FROM users WHERE referral_code=?',
          (boundedTextInput(body.referralCode, 32) || '').toUpperCase());
        if (!referrer || !hasGrantedRole(referrer, 'captain')) throw httpError(422, 'راجع كود الدعوة واكتبه زي ما وصلك، أو سيبه فاضي وكمل', 'google_referral_invalid');
        referredBy = referrer.id;
      }
      const vehicleType = parseCaptainVehicleInput(body.vehicleType);
      const userId = id('usr');
      const name = identity.name.length >= 2 ? identity.name : identity.email.split('@')[0];
      try { tx(() => {
        run(`INSERT INTO users(id,role,name,phone,email,password_hash,status,verification_status,vehicle_type,vehicle_plate,gender,referral_code,referred_by,created_at)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, userId, role, name,
          `google:${sha256(identity.subject)}`, identity.email,
          `google-only:${crypto.randomBytes(24).toString('hex')}`, 'active',
          role === 'captain' ? 'pending' : 'not_required',
          vehicleType, vehiclePlateInput(body), validGender(body.gender),
          uniqueReferralCode((code) => one('SELECT id FROM users WHERE referral_code=?', code)), referredBy, nowIso());
        run('INSERT INTO auth_identities VALUES(?,?,?,?,?,?)',
          'google', identity.subject, userId, identity.email, nowIso(), nowIso());
        if (role === 'captain') run('INSERT INTO point_wallets VALUES(?,0)', userId);
        recordConsent(userId, role, 'google_register'); audit(userId, 'user', userId, 'registered_google', { role, referredBy, legalVersions: legalVersions() });
      }); } catch (error) {
        // Duplicate popup/redirect exchanges can race account creation.
        // Resolve to the already-created linked account instead of a 500
        // that sends the user around the sign-in loop again.
        if (!/unique|constraint/i.test(String(error.message || error))) throw error;
        const raced = one('SELECT * FROM auth_identities WHERE provider=? AND subject=?', 'google', identity.subject);
        if (raced) {
          const found = one('SELECT * FROM users WHERE id=?', raced.user_id);
          reactivateIfBanExpired(found);
          if (!found || found.status !== 'active') throw httpError(403, suspendedAccountMessage(found), 'google_account_suspended');
          return sendAuth(res, found, 200, req);
        }
        if (one('SELECT id FROM users WHERE email=?', identity.email)) {
          throw httpError(409, 'البريد ده مسجل بحساب تاني. جرّب حساب Google مختلف.', 'google_account_exists');
        }
        throw httpError(503, 'تعذر إكمال الدخول دلوقتي. جرّب بعد لحظات.', 'google_backend_unavailable');
      }
      return sendAuth(res, one('SELECT * FROM users WHERE id=?', userId), 201, req);
    }
    if ((method === 'PATCH' || method === 'POST') && ['/api/me/phone', '/api/me/profile'].includes(pathname)) {
      requireRole(user, SWITCHABLE_ROLES);
      const phone = body.phone ? normalizeAccountPhone(body.phone) : user.phone;
      if (body.phone && !phone) throw httpError(422, 'اكتب رقم هاتف صحيح، زي 01012345678');
      if (body.phone) {
        const variants = accountPhoneVariants(phone);
        if (one(`SELECT id FROM users WHERE phone IN (${variants.map(() => '?').join(',')}) AND id<>?`,
          ...variants, user.id)) throw httpError(409, 'رقم الهاتف مسجل بالفعل');
      }
      const gender = body.gender === undefined ? user.gender : validGender(body.gender);
      if (body.gender !== undefined && !gender) throw httpError(422, 'اختر النوع');
      const name = body.name === undefined ? user.name : (boundedTextInput(body.name, 80) ?? '').replace(/\s+/g, ' ').trim();
      if (name.length < 2 || name.length > 80) throw httpError(422, 'اكتب اسمك بالكامل');
      const phoneChanged = normalizeAccountPhone(phone) !== normalizeAccountPhone(user.phone);
      const genderChanged = gender !== user.gender;
      // C-08: changing the login phone needs step-up proof, and a number
      // restricted after a suspended account's deletion cannot be claimed.
      if (phoneChanged) {
        await requireStepUp(req, user, body);
        assertIdentityNotRestricted('phone', phone);
      }
      tx(() => {
        const guard = phoneChanged ? phoneUniquenessGuard(phone, user.id) : { sql: '', params: [] };
        const changed = run(`UPDATE users SET name=?, phone=?, gender=?,
          phone_verified_at=CASE WHEN ? THEN NULL ELSE phone_verified_at END,
          phone_verification_status=CASE WHEN ? THEN 'unverified' ELSE phone_verification_status END
          WHERE id=?${guard.sql}`, name, phone, gender, phoneChanged ? 1 : 0, phoneChanged ? 1 : 0, user.id,
          ...guard.params);
        if (!changed.changes) throw httpError(409, 'رقم الهاتف مسجل بالفعل');
        const invalidatedOffers = genderChanged && hasGrantedRole(user, 'captain')
          ? invalidatePendingCaptainOffers(user.id) : 0;
        // C-08: a verified captain who changes gender must be re-reviewed
        // before offering again (pending offers already invalidated above);
        // otherwise gender could be flipped to fit a preferred/motorcycle
        // order and used immediately.
        let reverificationRequired = false;
        if (genderChanged && hasGrantedRole(user, 'captain')) {
          reverificationRequired = run(`UPDATE users SET verification_status='pending',
            verification_note='تغيّر النوع؛ يلزم إعادة مراجعة التحقق', verification_reviewed_at=NULL,
            verification_reviewed_by=NULL WHERE id=? AND verification_status='verified'`, user.id).changes > 0;
        }
        audit(user.id, 'user', user.id, 'profile_updated',
          { genderChanged, phoneChanged, invalidatedOffers, reverificationRequired });
      });
      return sendJson(res, 200, { user: publicUser(one('SELECT * FROM users WHERE id=?', user.id)) });
    }
    if (method === 'POST' && pathname === '/api/auth/logout') {
      if (user && body.pushToken) {
        const device = providers.validatePushDevice({ token: body.pushToken, platform: body.platform || 'android' });
        if (device.ok) {
          const existing = one('SELECT * FROM push_devices WHERE token_hash=? AND user_id=?', device.tokenHash, user.id);
          if (existing) tx(() => deletePushDevice(existing.id, user.id, 'logout'));
        }
      }
      const token = bearerToken(req) || sessionCookieValue(req);
      const refresh = (nativeTokenClient(req) ? body.refreshToken : null) || refreshCookieValue(req);
      const tokenHash = token ? sha256(token) : null;
      const refreshHash = refresh ? sha256(refresh) : null;
      // A concurrent rotation may have moved the presented refresh
      // credential to prev_refresh_hash after this logout was composed;
      // match it too so logout deletes the rotated device session instead
      // of silently leaving it alive.
      if (tokenHash || refreshHash) run(`DELETE FROM sessions
        WHERE (? IS NOT NULL AND token_hash=?)
           OR (? IS NOT NULL AND (refresh_hash=? OR prev_refresh_hash=?))`,
        tokenHash, tokenHash, refreshHash, refreshHash, refreshHash);
      if (user) audit(user.id, 'user', user.id, 'logout', {});
      res.setHeader('Set-Cookie', clearSessionCookies(req));
      return sendJson(res, 200, { ok: true });
    }
    if (method === 'POST' && pathname === '/api/me/active-role') {
      requireRole(user, SWITCHABLE_ROLES);
      const nextRole = String(body.role || '').trim();
      const granted = switchableRoles(user);
      if (!SWITCHABLE_ROLES.includes(nextRole) || !granted.includes(nextRole)) {
        const error = httpError(403, 'هذا الدور غير ممنوح لحسابك');
        error.code = 'role_switch_not_granted';
        throw error;
      }
      const previousRole = user.role;
      let issued;
      tx(() => {
        const current = one('SELECT * FROM sessions WHERE token_hash=?', sha256(sessionToken(req) || ''));
        // Atomic CAS rotation first: if a concurrent refresh/switch already
        // rotated this device session, fail retryable instead of forking it.
        issued = rotateSession({ ...user, role: nextRole }, req, current);
        run('UPDATE users SET active_role=? WHERE id=?', nextRole, user.id);
        if (nextRole === 'captain') {
          run('INSERT OR IGNORE INTO point_wallets VALUES(?,0)', user.id);
          run("UPDATE users SET verification_status='pending' WHERE id=? AND verification_status='not_required'", user.id);
        }
        audit(user.id, 'user', user.id, 'role_switched', { from: previousRole, to: nextRole, baseRole: baseRole(user) });
      });
      const updated = withEffectiveRole(one('SELECT * FROM users WHERE id=?', user.id), nextRole);
      res.setHeader('Set-Cookie', [sessionCookie(req, issued.token), refreshCookie(req, issued.refreshToken)]);
      return sendJson(res, 200, authPayload(req, publicUser(updated), issued.token, issued.refreshToken, updated.role === 'captain' ? pointState(updated.id) : null));
    }
    if (method === 'GET' && pathname === '/api/me') {
      requireRole(user, SWITCHABLE_ROLES);
      // One-time migration: a legacy web client presenting its old
      // localStorage access token as Bearer gets the same credential back
      // as the HttpOnly cookie, so purging localStorage cannot sign the
      // account out. Native Bearer clients are untouched.
      const presentedBearer = bearerToken(req);
      if (presentedBearer && !nativeTokenClient(req) && sessionCookieValue(req) !== presentedBearer) {
        res.setHeader('Set-Cookie', [sessionCookie(req, presentedBearer)]);
      }
      return sendJson(res, 200, {
        user: publicUser(user),
        points: user.role === 'captain' ? pointState(user.id) : null,
        notifications: all('SELECT * FROM notifications WHERE user_id=? ORDER BY created_at DESC LIMIT 30', user.id), unreadNotifications: one('SELECT COUNT(*) c FROM notifications WHERE user_id=? AND is_read=0', user.id).c,
      });
    }


    if (method === 'GET' && pathname === '/api/me/referral') {
      requireRole(user, ['captain']);
      return sendJson(res, 200, myReferralSummary(user.id));
    }
    if (method === 'GET' && pathname === '/api/me/coupons') {
      requireRole(user, ['customer','captain']);
      return sendJson(res, 200, myCoupons(user.id));
    }
    if (method === 'POST' && pathname === '/api/me/coupons/redeem') {
      requireRole(user, ['customer','captain']);
      rateLimit(req, 'coupon-redeem', user.id);
      const code = String(body.code || '').trim().toUpperCase();
      const idempotencyKey = String(req.headers['idempotency-key'] || body.idempotencyKey || '').trim() || null;
      if (idempotencyKey && !/^[A-Za-z0-9._:-]{8,160}$/.test(idempotencyKey)) throw httpError(422, 'مفتاح منع تكرار تفعيل الكوبون غير صحيح', 'idempotency_key_invalid');
      const result = tx(() => {
        if (idempotencyKey) {
          const existing = one(`SELECT r.id, r.coupon_id, c.code FROM coupon_redemptions r
            JOIN coupons c ON c.id=r.coupon_id WHERE r.user_id=? AND r.idempotency_key=?`, user.id, idempotencyKey);
          if (existing) {
            if (existing.code !== code) throw httpError(409, 'مفتاح منع التكرار مستخدم مع كوبون مختلف', 'idempotency_key_conflict');
            return { coupon: couponView(one('SELECT * FROM coupons WHERE id=?', existing.coupon_id)), redemptionId: existing.id, duplicatePrevented: true };
          }
        }
        assertIncidentOpen('coupons');
        const coupon = one('SELECT * FROM coupons WHERE code=?', code);
        const now = Date.now();
        if (!coupon) throw httpError(404, 'راجع كود الكوبون واكتبه زي ما وصلك؛ لو لسه مش شغال كلّم خدمة العملاء', 'coupon_not_found');
        if (coupon.created_by === user.id) throw httpError(403, 'لا يمكنك تفعيل كوبون أنشأته بنفسك', 'financial_self_dealing_forbidden');
        if (!coupon.active) throw httpError(409, 'الكوبون ده متوقف دلوقتي ومش هيتفعل', 'coupon_inactive');
        if (coupon.starts_at && Date.parse(coupon.starts_at) > now) throw httpError(409, 'الكوبون ده لسه ما بدأش', 'coupon_not_started');
        if (coupon.expires_at && Date.parse(coupon.expires_at) <= now) throw httpError(409, 'الكوبون ده انتهى ومش هيتفعل', 'coupon_expired');
        if (coupon.audience !== 'both' && coupon.audience !== user.role) throw httpError(403, 'الكوبون ده مش مخصص لنوع حسابك');
        // Never consume a global/per-account slot for a reward this
        // active mode cannot spend (a "both" fare-credit coupon opened
        // as captain, or captain tools opened as customer).
        const usableRole = coupon.reward_type === 'fare_credit' ? 'customer' : 'captain';
        if (user.role !== usableRole) {
          throw httpError(403, usableRole === 'customer'
            ? 'رصيد الأجرة بيُستخدم في وضع العميل؛ بدّل لوضع العميل لو متاح عندك وفعّل الكوبون هناك'
            : 'المكافأة دي بتُستخدم في وضع الكابتن؛ بدّل لوضع الكابتن لو متاح عندك وفعّل الكوبون هناك',
          'coupon_reward_role_mismatch');
        }
        if (coupon.max_redemptions !== null && coupon.redemption_count >= coupon.max_redemptions) throw httpError(409, 'خلصت مرات استخدام الكوبون', 'coupon_exhausted');
        const mine = one('SELECT COUNT(*) c FROM coupon_redemptions WHERE coupon_id=? AND user_id=?', coupon.id, user.id).c;
        if (mine >= coupon.per_user_limit) throw httpError(409, 'استخدمت الكوبون ده قبل كده', 'coupon_per_user_limit');
        const redemptionId = id('coupon_redemption');
        run('INSERT INTO coupon_redemptions(id,coupon_id,user_id,reward_type,amount,idempotency_key,created_at) VALUES(?,?,?,?,?,?,?)', redemptionId, coupon.id, user.id, coupon.reward_type, coupon.amount, idempotencyKey, nowIso());
        run('UPDATE coupons SET redemption_count=redemption_count+1, updated_at=? WHERE id=?', nowIso(), coupon.id);
        if (coupon.reward_type === 'fee_exempt_orders') run('UPDATE users SET fee_exempt_orders=fee_exempt_orders+? WHERE id=?', coupon.amount, user.id);
        if (coupon.reward_type === 'negotiation_points') {
          run('INSERT INTO point_wallets VALUES(?,?) ON CONFLICT(captain_id) DO UPDATE SET balance=balance+excluded.balance', user.id, coupon.amount);
          offsetHeldPoints(user.id, coupon.amount, user.id, `coupon_redemption:${redemptionId}`);
        }
        if (coupon.reward_type === 'fare_credit') run('UPDATE users SET fare_credit_balance=fare_credit_balance+? WHERE id=?', coupon.amount, user.id);
        run('INSERT INTO ledger VALUES(?,?,?,?,?,?,?,?)', id('led'), user.id, null, `coupon_${coupon.reward_type}`, coupon.reward_type === 'fare_credit' ? coupon.amount : 0, `coupon_redemption:${redemptionId}`, ledgerMetadata({ couponId: coupon.id, code: coupon.code, platformFunded: coupon.reward_type === 'fare_credit', unit: coupon.reward_type === 'fare_credit' ? 'EGP' : coupon.reward_type, rewardAmount: coupon.amount, monetaryAmount: coupon.reward_type === 'fare_credit' ? coupon.amount : 0 }), nowIso());
        audit(user.id, 'coupon', coupon.id, 'redeemed', { redemptionId, rewardType: coupon.reward_type, amount: coupon.amount });
        notify(user.id, 'تم تفعيل الكوبون', coupon.title);
        return { coupon: couponView(one('SELECT * FROM coupons WHERE id=?', coupon.id)), redemptionId, duplicatePrevented: false };
      });
      if (!result.duplicatePrevented) {
        // Per-account limits cannot see one person behind two accounts.
        // A shared normalized phone/email with another redeemer of the
        // same coupon is a review signal only (families share phones);
        // the redemption stands and nobody is auto-penalized.
        const myPhone = normalizeAccountPhone(user.phone);
        const myEmail = normalizedEmailVariant(user.email);
        const linked = all(`SELECT DISTINCT u.id,u.phone,u.email FROM coupon_redemptions r
          JOIN users u ON u.id=r.user_id WHERE r.coupon_id=? AND r.user_id<>? LIMIT 50`,
          result.coupon.id, user.id)
          .find((other) => (myPhone && normalizeAccountPhone(other.phone) === myPhone)
            || (myEmail && normalizedEmailVariant(other.email) === myEmail));
        if (linked) {
          recordFraudSignal({ userId: user.id, relatedUserId: linked.id,
            type: 'coupon_shared_identity', hashValue: `${result.coupon.id}:${myPhone || myEmail}`,
            severity: 'medium', details: { couponId: result.coupon.id },
            flagReason: 'coupon_shared_identity_review' });
        }
      }
      return sendJson(res, 200, { ...result, ...myCoupons(user.id), user: publicUser(one('SELECT * FROM users WHERE id=?', user.id)), points: user.role === 'captain' ? pointState(user.id) : null });
    }
    if (method === 'POST' && pathname === '/api/me/consent') {
      requireRole(user, ['customer','captain']);
      const versions = body.versions || {};
      const stateBefore = consentState(user);
      for (const doc of stateBefore.required) {
        if (versions[doc] !== domain.LEGAL_DOCUMENTS[doc].version) throw httpError(409, 'تغيرت نسخة البنود، راجعها ثم وافق على النسخة الحالية');
      }
      tx(() => { recordConsent(user.id, user.role, 'profile'); audit(user.id,'consent',user.id,'accepted_current_versions',{versions}); });
      return sendJson(res,200,{ consent: consentState(user) });
    }
    // Withdraw one current legal consent (own account only). The reason
    // is optional by product decision: nobody is forced to explain to
    // stop consenting. Withdrawing deletes only the current-version
    // record, so the legal-consent gate stops service use until the
    // owner accepts again; it deletes no account data, and reads,
    // export, account deletion and support stay open through the gate
    // exemptions. Refused while an order is active so a live order is
    // never stranded mid-stage.
    if (method === 'POST' && pathname === '/api/me/consent/withdraw') {
      requireRole(user, ['customer','captain']);
      const document = typeof body.document === 'string' ? body.document : '';
      const reason = body.reason === undefined || body.reason === null ? '' : body.reason;
      if (typeof reason !== 'string' || reason.trim().length > 160) {
        throw httpError(422, 'السبب اختياري، ولو كتبته خليه قصير', 'consent_reason_invalid');
      }
      const state = consentState(user);
      if (!state.required.includes(document)) {
        throw httpError(422, 'الموافقة دي مش من موافقات حسابك', 'consent_document_unknown');
      }
      if (state.missing.includes(document)) {
        throw httpError(409, 'الموافقة دي مش سارية أصلًا', 'consent_not_active');
      }
      const activeOrder = one(
        "SELECT id FROM orders WHERE (customer_id=? OR captain_id=?) AND status NOT IN ('completed','cancelled') LIMIT 1",
        user.id, user.id);
      if (activeOrder) {
        throw httpError(409, 'عندك طلب شغال، خلّصه الأول وبعدين اسحب الموافقة', 'consent_active_order');
      }
      const version = domain.LEGAL_DOCUMENTS[document].version;
      tx(() => {
        run('DELETE FROM consent_records WHERE user_id=? AND document=? AND version=?', user.id, document, version);
        audit(user.id, 'consent', user.id, 'withdrawn_current_version',
          { document, version, ...(reason.trim() ? { reason: reason.trim() } : {}) });
      });
      return sendJson(res, 200, { consent: consentState(user) });
    }
    if (method === 'GET' && pathname === '/api/me/complaints') {
      requireRole(user, SWITCHABLE_ROLES);
      const rows = all('SELECT * FROM complaints WHERE reporter_id=? ORDER BY created_at DESC LIMIT 100', user.id);
      return sendJson(res,200,{ complaints: rows.map(complaintView) });
    }
    if (method === 'GET' && pathname === '/api/me/export') {
      requireRole(user, SWITCHABLE_ROLES);
      rateLimit(req,'export',user.id);
      await requireStepUp(req, user, {});
      const payload = accountExport(user);
      audit(user.id,'user',user.id,'data_exported',
        { orders: payload.orders.length, complete: payload.exportMeta.complete, truncated: payload.exportMeta.truncated });
      res.setHeader('Content-Disposition','attachment; filename="ingobia-my-data.json"');
      res.setHeader('Cache-Control','no-store');
      return sendJson(res,200,payload);
    }
    if (method === 'POST' && pathname === '/api/me/delete-account') {
      requireRole(user, SWITCHABLE_ROLES);
      rateLimit(req, 'account-delete', user.id);
      if (String(body.confirmation || '') !== 'حذف حسابي') throw httpError(422,'اكتب «حذف حسابي» للتأكيد');
      // C-20: a typed phrase from a long-lived (possibly hijacked)
      // session is not enough to destroy an account.
      await requireStepUp(req, user, body);
      const blockers = deletionBlockers(user);
      if (blockers.length) { const e = httpError(409, blockers[0].message, blockers[0].code); e.blockers = blockers; throw e; }
      tx(() => {
        // C-20 atomic guard: blockers are re-checked inside the same
        // transaction that deletes, so an order/complaint/thread/balance
        // created after the pre-check cannot be orphaned by the deletion.
        const freshBlockers = deletionBlockers(user);
        if (freshBlockers.length) {
          const e = httpError(409, freshBlockers[0].message, freshBlockers[0].code);
          e.blockers = freshBlockers; throw e;
        }
        const freshUser = one('SELECT * FROM users WHERE id=?', user.id);
        if (!freshUser || freshUser.status !== 'active') {
          throw httpError(409, 'الحساب لم يعد نشطًا', 'account_not_active');
        }
        // C-20 anti-abuse: if this account is under an order/trust
        // suspension or trust restriction, retain only hashes of its
        // phone/email/Google subjects so deletion cannot launder the
        // restriction into a fresh registration.
        const restrictionUntil = [freshUser.order_suspended_until, freshUser.trust_order_suspended_until,
          freshUser.trust_probation_until, freshUser.ban_until]
          .filter((v) => v && Date.parse(v) > Date.now()).sort().pop() || null;
        if (restrictionUntil || (freshUser.trust_restriction && freshUser.trust_restriction !== 'none')) {
          const stamp = nowIso();
          const identities = [];
          const canonicalPhone = normalizeAccountPhone(freshUser.phone);
          if (canonicalPhone) identities.push(['phone', canonicalPhone]);
          if (freshUser.email) identities.push(['email', normalizedEmailVariant(freshUser.email)]);
          for (const row of all("SELECT subject FROM auth_identities WHERE user_id=? AND provider='google'", user.id)) {
            identities.push(['google', row.subject]);
          }
          for (const [kind, value] of identities) {
            run(`INSERT INTO deleted_identity_hashes(identity_hash,reason,restricted_until,created_at,updated_at)
              VALUES(?,?,?,?,?) ON CONFLICT(identity_hash) DO UPDATE SET
              reason=excluded.reason,
              restricted_until=CASE WHEN deleted_identity_hashes.restricted_until IS NULL
                OR (excluded.restricted_until IS NOT NULL
                  AND excluded.restricted_until>deleted_identity_hashes.restricted_until)
                THEN excluded.restricted_until ELSE deleted_identity_hashes.restricted_until END,
              updated_at=excluded.updated_at`,
              deletedIdentityHash(kind, value), 'deleted_under_restriction', restrictionUntil, stamp, stamp);
          }
        }
        // A deleting captain's pending offers must not stay selectable or
        // keep an order looking covered: reject them and recompute each
        // affected customer-decision order from the offers that remain.
        const pendingOffersRejected = invalidatePendingCaptainOffers(user.id);
        if (pendingOffersRejected) run(`UPDATE orders SET status=CASE
            WHEN EXISTS (SELECT 1 FROM offers WHERE order_id=orders.id AND status='pending' AND kind='negotiate') THEN 'negotiating'
            WHEN EXISTS (SELECT 1 FROM offers WHERE order_id=orders.id AND status='pending') THEN 'offers_available'
            ELSE 'published' END, updated_at=?
          WHERE status IN ('published','offers_available','negotiating','awaiting_customer_approval')
            AND id IN (SELECT order_id FROM offers WHERE captain_id=?)`, nowIso(), user.id);
        // FK order: deliveries reference notifications and push devices, so they go first.
        run('DELETE FROM notification_deliveries WHERE user_id=? OR device_id IN (SELECT id FROM push_devices WHERE user_id=?) OR notification_id IN (SELECT id FROM notifications WHERE user_id=?)',user.id,user.id,user.id);
        run('DELETE FROM notifications WHERE user_id=?',user.id);
        run('DELETE FROM push_devices WHERE user_id=?',user.id);
        run('DELETE FROM sessions WHERE user_id=?',user.id);
        run('DELETE FROM support_messages WHERE thread_id IN (SELECT id FROM support_threads WHERE user_id=?)',user.id);
        run('DELETE FROM support_thread_events WHERE thread_id IN (SELECT id FROM support_threads WHERE user_id=?)',user.id);
        run('DELETE FROM support_threads WHERE user_id=?',user.id);
        run("UPDATE support_thread_events SET actor_id='deleted-account', actor_role='deleted' WHERE actor_id=?",user.id);
        run("UPDATE support_thread_events SET assignee_id=NULL WHERE assignee_id=?",user.id);
        run('DELETE FROM team_task_sessions WHERE user_id=?',user.id);
        run(`UPDATE support_messages SET sender_id='deleted-account', sender_role='deleted', body='[رسالة من حساب محذوف]' WHERE sender_id=?`,user.id);
        run('UPDATE support_threads SET assigned_to=NULL, assigned_at=NULL WHERE assigned_to=?',user.id);
        run('DELETE FROM auth_identities WHERE user_id=?',user.id);
        run('DELETE FROM saved_passengers WHERE owner_id=?',user.id);
        run('DELETE FROM saved_addresses WHERE owner_id=?',user.id);
        run('DELETE FROM captain_documents WHERE captain_id=?',user.id);
        run('DELETE FROM rank_history WHERE captain_id=?',user.id);
        run('DELETE FROM phone_verification_challenges WHERE user_id=?',user.id);
        run('DELETE FROM point_wallets WHERE captain_id=? AND balance=0',user.id);
        // C-20 counterparty-PII redaction, whichever side deletes: exact
        // addresses, coordinates/accuracy/pins, free-text details/notes/
        // stops, passenger/recipient identity and invoice/substitute are
        // removed from every order the deleted account took part in, so a
        // deleting captain does not leave the customer's location/details
        // behind (and vice versa). The financial/operational skeleton
        // (type, status, fares, fees, purchase amounts, dates, ids) stays
        // for accounting, dispute and audit records.
        const ordersRedacted = run(`UPDATE orders SET place_name='[محذوف]',pickup_address='[محذوف]',dropoff_address='[محذوف]',
          pickup_lat=NULL,pickup_lng=NULL,dropoff_lat=NULL,dropoff_lng=NULL,
          pickup_pin_confirmed=0,dropoff_pin_confirmed=0,pickup_accuracy=NULL,dropoff_accuracy=NULL,
          details='[محذوف]',quantity=NULL,notes=NULL,substitute_text=NULL,approved_substitute_text=NULL,stops=NULL,
          passenger_name=NULL,passenger_phone=NULL,passenger_relationship=NULL,
          recipient_name=NULL,recipient_phone=NULL,invoice_data=NULL
          WHERE customer_id=? OR captain_id=?`,user.id,user.id).changes;
        // Free text the deleted user authored elsewhere; stars/outcomes and
        // staff decision records stay for trust/safety history.
        run(`UPDATE complaints SET details='[محذوف]' WHERE reporter_id=?`,user.id);
        run('UPDATE ratings SET comment=NULL,tags=NULL WHERE rater_id=?',user.id);
        run(`UPDATE users SET name='حساب محذوف',phone=?,email=NULL,password_hash=?,status='deleted',deleted_at=?,
          vehicle_type=NULL,vehicle_plate=NULL,gender=NULL,verification_document_reference=NULL,verification_note=NULL,
          verification_reviewed_at=NULL,verification_reviewed_by=NULL,referral_code=NULL,referred_by=NULL,
          order_suspended_until=NULL,suspension_reason=NULL,trust_order_suspended_until=NULL,trust_order_suspension_reason=NULL,trust_probation_until=NULL,trust_restriction='none',trust_restriction_reason=NULL,
          phone_verified_at=NULL,phone_verification_status='unverified',multi_role_enabled=0,granted_roles=NULL,granted_role_expiries=NULL,active_role=NULL,notification_preferences=NULL,profile_photo_visibility='hidden',avatar3d_id=NULL WHERE id=? AND status='active'`,
          `deleted:${user.id}`,`deleted:${crypto.randomBytes(24).toString('hex')}`,nowIso(),user.id);
        audit(user.id,'user',user.id,'account_deleted_anonymized',{retained:'order_financial_audit_records',ordersRedacted,pendingOffersRejected});
      });
      res.setHeader('Set-Cookie', clearSessionCookies(req));
      return sendJson(res,200,{ok:true,deleted:true});
    }
    if (pathname === '/api/me/documents' && method === 'GET') {
      requireRole(user,['captain']);
      const state = captainDocumentState(user);
      return sendJson(res,200,{uploadsEnabled:captainDocumentUploadsEnabled(),requiredDocuments:state.required,optionalDocuments:state.optional,missingDocuments:state.missing,documentStatuses:state.statuses,optionalDocumentStatuses:state.optionalStatuses,documentsComplete:state.complete,documents:all('SELECT * FROM captain_documents WHERE captain_id=? ORDER BY created_at DESC,id DESC',user.id).map(captainDocumentView)});
    }
    if (pathname === '/api/me/documents' && method === 'POST') {
      requireRole(user,['captain']);
      if (!captainDocumentUploadsEnabled()) { const e=httpError(503,'رفع صور المستندات غير مفعل بعد'); e.code='document_uploads_not_enabled'; throw e; }
      rateLimit(req, 'captain-document-upload', user.id);
      const doc=validateCaptainDocument(body); const docId=id('doc');
      expireCaptainDocuments(user.id);
      const duplicate = one("SELECT id,document_type,status,review_note FROM captain_documents WHERE captain_id=? AND sha256=? AND status<>'superseded' ORDER BY created_at DESC,id DESC LIMIT 1", user.id, doc.sha256);
      if (duplicate) throw captainDocumentDuplicateError(duplicate, doc.type);
      // C-12: duplicate + quota are re-checked inside the same
      // BEGIN IMMEDIATE transaction as the insert, so concurrent
      // uploads cannot both pass the retained-count/bytes quota.
      let replaced = [];
      tx(()=>{
        const duplicateInTx = one("SELECT id,document_type,status,review_note FROM captain_documents WHERE captain_id=? AND sha256=? AND status<>'superseded' ORDER BY created_at DESC,id DESC LIMIT 1", user.id, doc.sha256);
        if (duplicateInTx) throw captainDocumentDuplicateError(duplicateInTx, doc.type);
        const quota = one('SELECT COUNT(*) c,COALESCE(SUM(size_bytes),0) bytes FROM captain_documents WHERE captain_id=? AND image_destroyed_at IS NULL', user.id);
        if (quota.c >= CAPTAIN_DOCUMENT_MAX_RETAINED || quota.bytes + doc.sizeBytes > CAPTAIN_DOCUMENT_MAX_RETAINED_BYTES) {
          const e=httpError(413,'وصلت لحد صور المستندات المحفوظة؛ تواصل مع الدعم قبل رفع صور إضافية');
          e.code='captain_document_quota_exceeded'; throw e;
        }
        replaced = all("SELECT id,status FROM captain_documents WHERE captain_id=? AND document_type=? AND status<>'superseded'", user.id, doc.type);
        run("UPDATE captain_documents SET status='superseded',superseded_at=?,updated_at=? WHERE captain_id=? AND document_type=? AND status<>'superseded'", nowIso(), nowIso(), user.id, doc.type);
        destroyCaptainDocumentImages(user.id);
        run(`INSERT INTO captain_documents(id,captain_id,document_type,file_name,mime_type,size_bytes,sha256,data_url,status,image_width,image_height,uploaded_by,submission_source,created_at,updated_at)
             VALUES(?,?,?,?,?,?,?,?, 'pending',?,?,?,?,?,?)`,docId,user.id,doc.type,doc.fileName,doc.mimeType,doc.sizeBytes,doc.sha256,doc.dataUrl,doc.width,doc.height,user.id,'captain',nowIso(),nowIso());
        if (isRequiredCaptainDocumentType(user.vehicle_type, doc.type)) {
          run("UPDATE users SET verification_status='pending',verification_note=NULL,verification_reviewed_at=NULL,verification_reviewed_by=NULL WHERE id=?",user.id);
          invalidatePendingCaptainOffers(user.id);
        }
        audit(user.id,'captain_document',docId,'uploaded',{documentType:doc.type,sizeBytes:doc.sizeBytes,sha256:doc.sha256,imageWidth:doc.width,imageHeight:doc.height,supersededDocumentIds:replaced.map((row)=>row.id),supersededStatuses:replaced.map((row)=>row.status)});
        // The exact same identity-document file on another captain
        // account is a strong link for human review; the upload itself
        // is not blocked and no account is auto-penalized.
        const crossAccount = one(`SELECT captain_id FROM captain_documents
          WHERE sha256=? AND captain_id<>? AND status NOT IN ('superseded','expired')
          ORDER BY created_at LIMIT 1`, doc.sha256, user.id);
        if (crossAccount) {
          recordFraudSignal({ userId: user.id, relatedUserId: crossAccount.captain_id,
            type: 'shared_identity_document', hashValue: doc.sha256, severity: 'high',
            details: { documentType: doc.type, crossAccount: true },
            flagReason: 'captain_document_shared_across_accounts' });
        }
      });
      const state = captainDocumentState(one('SELECT * FROM users WHERE id=?',user.id));
      return sendJson(res,201,{document:captainDocumentView(one('SELECT * FROM captain_documents WHERE id=?',docId)),requiredDocuments:state.required,optionalDocuments:state.optional,missingDocuments:state.missing,documentStatuses:state.statuses,optionalDocumentStatuses:state.optionalStatuses,documentsComplete:state.complete});
    }
    const ownDocument = pathname.match(/^\/api\/me\/documents\/([^/]+)$/);
    if (ownDocument && method === 'DELETE') {
      requireRole(user,['captain']);
      expireCaptainDocuments(user.id);
      const doc = one('SELECT * FROM captain_documents WHERE id=? AND captain_id=?',ownDocument[1],user.id);
      if(!doc) throw httpError(404,'المستند غير موجود');
      tx(()=>{
        run('DELETE FROM captain_documents WHERE id=? AND captain_id=?',doc.id,user.id);
        if (['approved','pending'].includes(doc.status) && isRequiredCaptainDocumentType(user.vehicle_type, doc.document_type)) {
          run("UPDATE users SET verification_status='pending',verification_note=NULL,verification_reviewed_at=NULL,verification_reviewed_by=NULL WHERE id=?",user.id);
          invalidatePendingCaptainOffers(user.id);
        }
        audit(user.id,'captain_document',doc.id,'deleted_by_owner',{documentType:doc.document_type,previousStatus:doc.status});
      });
      return sendJson(res,200,{ok:true});
    }
    if (pathname === '/api/me/notification-preferences' && method === 'PUT') {
      requireRole(user, SWITCHABLE_ROLES);
      const validated = domain.validateNotificationPreferencesInput(body);
      if (!validated.ok) throw httpError(422, 'اختيارات الإشعارات غير صحيحة', validated.code);
      const preferences = { ...domain.normalizeNotificationPreferences(user.notification_preferences), ...validated.patch };
      run('UPDATE users SET notification_preferences=? WHERE id=?', JSON.stringify(preferences), user.id);
      audit(user.id, 'user', user.id, 'notification_preferences_updated', { preferences });
      return sendJson(res, 200, { notificationPreferences: preferences });
    }
    if (pathname === '/api/me/profile-presentation' && method === 'PATCH') {
      requireRole(user, SWITCHABLE_ROLES);
      const validated = domain.validateProfilePresentationInput(body);
      if (!validated.ok) throw httpError(422, 'اختيارات عرض البروفايل غير صحيحة', validated.code);
      const patch = validated.patch;
      tx(() => {
        if (patch.profilePhotoVisibility !== undefined) {
          run('UPDATE users SET profile_photo_visibility=? WHERE id=?', patch.profilePhotoVisibility, user.id);
        }
        if (patch.avatar3dId !== undefined) {
          run('UPDATE users SET avatar3d_id=? WHERE id=?', patch.avatar3dId, user.id);
        }
        audit(user.id, 'user', user.id, 'profile_presentation_updated', { ...patch });
      });
      const fresh = one('SELECT profile_photo_visibility, avatar3d_id FROM users WHERE id=?', user.id);
      return sendJson(res, 200, { profilePresentation: {
        profilePhotoVisibility: domain.PROFILE_PHOTO_VISIBILITIES.includes(fresh.profile_photo_visibility)
          ? fresh.profile_photo_visibility : 'hidden',
        avatar3dId: fresh.avatar3d_id || null } });
    }
    if (pathname === '/api/me/notifications' && method === 'GET') {
      requireRole(user, SWITCHABLE_ROLES);
      const unreadOnly = url.searchParams.get('unread') === '1';
      const rows = all(`SELECT * FROM notifications WHERE user_id=? ${unreadOnly ? 'AND is_read=0' : ''} ORDER BY created_at DESC LIMIT 100`, user.id);
      return sendJson(res, 200, { notifications: rows, unreadNotifications: one('SELECT COUNT(*) c FROM notifications WHERE user_id=? AND is_read=0', user.id).c });
    }
    if (pathname === '/api/me/notifications/read-all' && method === 'POST') {
      requireRole(user, SWITCHABLE_ROLES);
      run('UPDATE notifications SET is_read=1, read_at=COALESCE(read_at,?) WHERE user_id=? AND is_read=0', nowIso(), user.id);
      return sendJson(res, 200, { ok: true, unreadNotifications: 0 });
    }
    const notificationRead = pathname.match(/^\/api\/me\/notifications\/([^/]+)\/read$/);
    if (notificationRead && method === 'POST') {
      requireRole(user, SWITCHABLE_ROLES);
      const row = one('SELECT * FROM notifications WHERE id=? AND user_id=?', notificationRead[1], user.id);
      if (!row) throw httpError(404, 'الإشعار غير موجود');
      run('UPDATE notifications SET is_read=1, read_at=COALESCE(read_at,?) WHERE id=?', nowIso(), row.id);
      return sendJson(res, 200, { ok: true, unreadNotifications: one('SELECT COUNT(*) c FROM notifications WHERE user_id=? AND is_read=0', user.id).c });
    }

    if (method === 'POST' && pathname === '/api/me/phone/verification/start') {
      requireRole(user, SWITCHABLE_ROLES);
      const phoneE164 = providers.normalizeEgyptPhone(body.phone || user.phone);
      if (!phoneE164) throw httpError(422, 'اكتب رقم هاتف مصري صحيح');
      if (phoneE164 !== normalizeAccountPhone(user.phone)) {
        // C-08: verifying a *different* number replaces the login identity;
        // gate challenge creation with step-up so a hijacked long-lived
        // session cannot start the takeover. Same-number verification is
        // proof of possession only and needs no step-up.
        await requireStepUp(req, user, body);
        assertIdentityNotRestricted('phone', phoneE164);
        const variants = accountPhoneVariants(phoneE164);
        if (one(`SELECT id FROM users WHERE phone IN (${variants.map(() => '?').join(',')}) AND id<>?`,
          ...variants, user.id)) throw httpError(409, 'رقم الهاتف مسجل بالفعل');
      }
      rateLimit(req, 'phone-verification', user.id);
      // Target-number limits: many accounts cannot aim OTP sends at one
      // victim number (SMS pumping / harassment), whatever account or
      // network each attempt comes from.
      rateLimit(req, 'phone-verification-target', phoneRateSubject(phoneE164));
      rateLimit(req, 'phone-verification-target-daily', phoneRateSubject(phoneE164));
      const status = providerAdapters.status.phoneVerification;
      const challengeId = id('phv');
      const expiresAt = new Date(Date.now() + status.codeTtlSeconds * 1000).toISOString();
      tx(() => {
        run("UPDATE phone_verification_challenges SET status='expired', updated_at=? WHERE user_id=? AND status IN ('pending','pending_provider')", nowIso(), user.id);
        run(`INSERT INTO phone_verification_challenges
          (id,user_id,phone_e164,phone_hash,code_hash,provider,status,attempts,max_attempts,expires_at,created_at,updated_at)
          VALUES(?,?,?,?,NULL,?,'pending_provider',0,?,?,?,?)`,
          challengeId, user.id, phoneE164, providers.hashSecretValue(phoneE164, env.PHONE_VERIFICATION_PEPPER || ''),
          status.provider, status.maxAttempts, expiresAt, nowIso(), nowIso());
        run("UPDATE users SET phone_verification_status='pending_provider' WHERE id=?", user.id);
        audit(user.id, 'phone_verification', challengeId, 'created_pending_provider', { provider: status.provider, configured: status.configured });
      });
      return sendJson(res, 202, { challenge: { id: challengeId, status: 'pending_provider', expiresAt, provider: status.provider },
        message: status.configured ? 'طلب التحقق مسجل بانتظار تفعيل مزود الرسائل.' : 'طلب التحقق مسجل بانتظار مراجعة الإدارة؛ لم يُرسل رمز بعد.' });
    }
    if (method === 'POST' && pathname === '/api/me/phone/verification/verify') {
      requireRole(user, SWITCHABLE_ROLES); rateLimit(req, 'phone-verification', user.id);
      const challenge = one('SELECT * FROM phone_verification_challenges WHERE id=? AND user_id=?', String(body.challengeId || ''), user.id);
      if (!challenge) throw httpError(404, 'طلب التحقق غير موجود');
      if (challenge.status === 'verified'
        && normalizeAccountPhone(user.phone) === challenge.phone_e164 && user.phone_verified_at) {
        return sendJson(res, 200, { ok: true, status: 'verified' });
      }
      if (!['pending', 'pending_provider'].includes(challenge.status)) {
        throw httpError(409, 'طلب التحقق لم يعد مفتوحًا؛ ابدأ طلبًا جديدًا', 'phone_challenge_not_pending');
      }
      if (!challenge.code_hash) { const e = httpError(409, 'لم يُرسل رمز تحقق بعد'); e.code = 'verification_not_sent'; throw e; }
      if (new Date(challenge.expires_at) <= new Date()) {
        run("UPDATE phone_verification_challenges SET status='expired', updated_at=? WHERE id=?", nowIso(), challenge.id);
        throw httpError(410, 'انتهت صلاحية رمز التحقق');
      }
      if (challenge.attempts >= challenge.max_attempts) throw httpError(429, 'تجاوزت محاولات التحقق');
      const ok = providers.verifyPhoneCodeHash({ challengeId: challenge.id, phoneE164: challenge.phone_e164,
        code: body.code, expectedHash: challenge.code_hash, pepper: env.PHONE_VERIFICATION_PEPPER || '' });
      if (!ok) {
        // Atomic attempt accounting: parallel guesses cannot exceed the cap.
        run(`UPDATE phone_verification_challenges SET attempts=attempts+1,
          status=CASE WHEN attempts+1>=max_attempts THEN 'failed' ELSE status END, updated_at=?
          WHERE id=? AND status IN ('pending','pending_provider') AND attempts<max_attempts`,
          nowIso(), challenge.id);
        throw httpError(422, 'اكتب رمز التحقق زي ما وصلك في الرسالة');
      }
      assertIdentityNotRestricted('phone', challenge.phone_e164);
      tx(() => {
        const claimed = run(`UPDATE phone_verification_challenges SET status='verified', verified_at=?, updated_at=?
          WHERE id=? AND user_id=? AND status IN ('pending','pending_provider') AND expires_at>?`,
          nowIso(), nowIso(), challenge.id, user.id, nowIso());
        if (!claimed.changes) throw httpError(409, 'طلب التحقق لم يعد مفتوحًا؛ ابدأ طلبًا جديدًا', 'phone_challenge_not_pending');
        // C-08: canonical uniqueness inside the same statement; a number
        // claimed by another account (any spelling) rejects cleanly with
        // 409 and rolls the challenge claim back, never a UNIQUE 500.
        const guard = phoneUniquenessGuard(challenge.phone_e164, user.id);
        const changed = run(`UPDATE users SET phone=?, phone_verified_at=?, phone_verification_status='verified'
          WHERE id=?${guard.sql}`, challenge.phone_e164, nowIso(), user.id, ...guard.params);
        if (!changed.changes) throw httpError(409, 'رقم الهاتف مسجل بالفعل');
        audit(user.id, 'phone_verification', challenge.id, 'verified', { method: 'otp' });
      });
      return sendJson(res, 200, { ok: true, status: 'verified', user: publicUser(one('SELECT * FROM users WHERE id=?', user.id)) });
    }
    if (method === 'POST' && pathname === '/api/me/push-devices') {
      requireRole(user, SWITCHABLE_ROLES);
      const device = providers.validatePushDevice(body);
      if (!device.ok) throw httpError(422, device.error);
      rateLimit(req, 'fcm-device', user.id);
      const existing = one('SELECT * FROM push_devices WHERE token_hash=?', device.tokenHash);
      const deviceId = existing?.id || id('dev');
      // C-10: at most MAX_ACTIVE_PUSH_DEVICES active devices per user;
      // registering beyond the cap disables the oldest (and its queued
      // deliveries) in the same transaction as the new registration.
      const pruneOldestDevices = () => {
        const active = all("SELECT id FROM push_devices WHERE user_id=? AND status='active' AND id<>? ORDER BY last_seen_at ASC, created_at ASC, id ASC", user.id, deviceId);
        for (const old of active.slice(0, Math.max(0, active.length - (MAX_ACTIVE_PUSH_DEVICES - 1)))) {
          deletePushDevice(old.id, user.id, 'device_cap_pruned');
        }
      };
      if (existing && existing.user_id !== user.id) {
        tx(() => {
          pruneOldestDevices();
          run(`UPDATE notification_deliveries SET status='cancelled', next_attempt_at=NULL,
            last_error='device_rebound', updated_at=? WHERE device_id=? AND user_id<>?
            AND status IN ('pending','pending_provider')`, nowIso(), deviceId, user.id);
          run("UPDATE push_devices SET user_id=?, platform=?, token=?, status='active', last_seen_at=?, updated_at=? WHERE id=?",
            user.id, device.platform, device.token, nowIso(), nowIso(), deviceId);
        });
      } else if (existing) tx(() => { pruneOldestDevices(); run("UPDATE push_devices SET user_id=?, platform=?, token=?, status='active', last_seen_at=?, updated_at=? WHERE id=?",
        user.id, device.platform, device.token, nowIso(), nowIso(), deviceId); });
      else tx(() => { pruneOldestDevices(); run(`INSERT INTO push_devices (id,user_id,provider,platform,token,token_hash,status,last_seen_at,created_at,updated_at)
        VALUES(?,?,'fcm',?,?,?,'active',?,?,?)`, deviceId, user.id, device.platform, device.token, device.tokenHash, nowIso(), nowIso(), nowIso()); });
      audit(user.id, 'push_device', deviceId, existing ? 'refreshed' : 'registered', { platform: device.platform });
      return sendJson(res, existing ? 200 : 201, { device: { id: deviceId, provider: 'fcm', platform: device.platform, status: 'active' }, push: providerAdapters.status.push });
    }
    if (method === 'POST' && pathname === '/api/me/push-devices/unregister') {
      requireRole(user, SWITCHABLE_ROLES);
      const device = providers.validatePushDevice(body);
      if (!device.ok) throw httpError(422, device.error);
      rateLimit(req, 'fcm-device', user.id);
      const existing = one('SELECT * FROM push_devices WHERE token_hash=? AND user_id=?', device.tokenHash, user.id);
      if (existing) tx(() => {
        deletePushDevice(existing.id, user.id, 'device_unregistered');
        audit(user.id, 'push_device', existing.id, 'unregistered', {});
      });
      return sendJson(res, 200, { ok: true, unregistered: Boolean(existing) });
    }
    const pushDeviceMatch = pathname.match(/^\/api\/me\/push-devices\/([^/]+)$/);
    if (method === 'DELETE' && pushDeviceMatch) {
      requireRole(user, SWITCHABLE_ROLES);
      rateLimit(req, 'fcm-device', user.id);
      const changed = tx(() => deletePushDevice(pushDeviceMatch[1], user.id, 'device_unregistered'));
      if (!changed.changes) throw httpError(404, 'جهاز الإشعارات غير موجود');
      audit(user.id, 'push_device', pushDeviceMatch[1], 'deleted', {});
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/me/addresses' && method === 'GET') {
      requireRole(user, ['customer']);
      const rows = all('SELECT * FROM saved_addresses WHERE owner_id=? ORDER BY is_default DESC, updated_at DESC', user.id);
      return sendJson(res, 200, { addresses: rows.map(savedAddressView) });
    }
    if (pathname === '/api/me/addresses' && method === 'POST') {
      requireRole(user, ['customer']);
      const data = domain.validateSavedAddress(body);
      if (!data.ok) throw httpError(422, data.errors.join('، '));
      // Duplicate prevention + merge: the same normalized address is
      // one saved place. The same pin alone is NOT identity — flats in
      // one building share a pin but are different addresses — unless
      // one side is only a generic GPS label, which the exact text
      // then replaces. A merge enriches the row (latest label/kind,
      // a newly supplied pin/notes/default) instead of silently
      // discarding what the customer just typed.
      const genericSavedAddress = (value) => /^(موقعي الحالي|موقع gps.*)$/i.test(domain.normalizeArabicSearch(value));
      const findSavedAddressDuplicate = () => all('SELECT * FROM saved_addresses WHERE owner_id=?', user.id).find((row) =>
        domain.normalizeArabicSearch(row.address) === domain.normalizeArabicSearch(data.address)
        || (data.lat !== null && row.lat !== null
          && Math.round(row.lat * 1e5) === Math.round(data.lat * 1e5)
          && Math.round(row.lng * 1e5) === Math.round(data.lng * 1e5)
          && (genericSavedAddress(row.address) || genericSavedAddress(data.address))));
      const mergeSavedAddress = (existingAddress) => {
        const merged = {
          label: data.label, kind: data.kind,
          address: genericSavedAddress(data.address) && !genericSavedAddress(existingAddress.address)
            ? existingAddress.address : data.address,
          lat: data.lat !== null ? data.lat : existingAddress.lat,
          lng: data.lng !== null ? data.lng : existingAddress.lng,
          pinConfirmed: data.lat !== null ? data.pinConfirmed : Boolean(existingAddress.pin_confirmed),
          notes: data.notes || existingAddress.notes || null,
          isDefault: data.isDefault || Boolean(existingAddress.is_default),
        };
        tx(() => {
          if (merged.isDefault) run('UPDATE saved_addresses SET is_default=0 WHERE owner_id=? AND id<>?', user.id, existingAddress.id);
          run(`UPDATE saved_addresses SET label=?,kind=?,address=?,lat=?,lng=?,pin_confirmed=?,notes=?,is_default=?,updated_at=?
            WHERE id=? AND owner_id=?`, merged.label, merged.kind, merged.address, merged.lat, merged.lng,
            merged.pinConfirmed ? 1 : 0, merged.notes, merged.isDefault ? 1 : 0, nowIso(), existingAddress.id, user.id);
          audit(user.id, 'saved_address', existingAddress.id, 'merged',
            { kind: merged.kind, hasPin: merged.lat !== null, isDefault: merged.isDefault });
        });
        return one('SELECT * FROM saved_addresses WHERE id=? AND owner_id=?', existingAddress.id, user.id);
      };
      const existingAddress = findSavedAddressDuplicate();
      if (existingAddress) {
        return sendJson(res, 200, { address: savedAddressView(mergeSavedAddress(existingAddress)), duplicatePrevented: true, merged: true });
      }
      const count = one('SELECT COUNT(*) c FROM saved_addresses WHERE owner_id=?', user.id).c;
      if (count >= 20) throw httpError(422, 'وصلت لحد العناوين المحفوظة. احذف عنوانًا قديمًا أولًا');
      const addressId = id('adr');
      const makeDefault = data.isDefault || count === 0;
      let racedAddress = null;
      tx(() => {
        // Re-check inside the write transaction: a concurrent save of
        // the same place merges into the winner instead of copying it.
        racedAddress = findSavedAddressDuplicate();
        if (racedAddress) return;
        if (one('SELECT COUNT(*) c FROM saved_addresses WHERE owner_id=?', user.id).c >= 20)
          throw httpError(422, 'وصلت لحد العناوين المحفوظة. احذف عنوانًا قديمًا أولًا');
        if (makeDefault) run('UPDATE saved_addresses SET is_default=0 WHERE owner_id=?', user.id);
        run(`INSERT INTO saved_addresses(id,owner_id,label,kind,address,lat,lng,pin_confirmed,notes,is_default,created_at,updated_at)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`, addressId, user.id, data.label, data.kind, data.address,
          data.lat, data.lng, data.pinConfirmed ? 1 : 0, data.notes, makeDefault ? 1 : 0, nowIso(), nowIso());
        audit(user.id, 'saved_address', addressId, 'created', { kind: data.kind, hasPin: data.lat !== null, isDefault: makeDefault });
      });
      if (racedAddress) {
        return sendJson(res, 200, { address: savedAddressView(mergeSavedAddress(racedAddress)), duplicatePrevented: true, merged: true });
      }
      return sendJson(res, 201, { address: savedAddressView(one('SELECT * FROM saved_addresses WHERE id=?', addressId)) });
    }
    const savedAddressDefaultMatch = pathname.match(/^\/api\/me\/addresses\/([^/]+)\/default$/);
    if (savedAddressDefaultMatch && method === 'POST') {
      requireRole(user, ['customer']);
      const row = one('SELECT * FROM saved_addresses WHERE id=? AND owner_id=?', savedAddressDefaultMatch[1], user.id);
      if (!row) throw httpError(404, 'العنوان المحفوظ غير موجود');
      tx(() => {
        run('UPDATE saved_addresses SET is_default=0 WHERE owner_id=?', user.id);
        run('UPDATE saved_addresses SET is_default=1, updated_at=? WHERE id=?', nowIso(), row.id);
        audit(user.id, 'saved_address', row.id, 'made_default', { kind: row.kind });
      });
      return sendJson(res, 200, { address: savedAddressView(one('SELECT * FROM saved_addresses WHERE id=?', row.id)) });
    }
    const savedAddressMatch = pathname.match(/^\/api\/me\/addresses\/([^/]+)$/);
    if (savedAddressMatch && method === 'PATCH') {
      requireRole(user, ['customer']);
      const row = one('SELECT * FROM saved_addresses WHERE id=? AND owner_id=?', savedAddressMatch[1], user.id);
      if (!row) throw httpError(404, 'العنوان المحفوظ غير موجود');
      // Edit keeps what the form does not send: kind and the default
      // flag stay, and the pin stays only while the address text is
      // unchanged — a changed address with no new pin drops the old
      // pin instead of pointing at the previous place.
      const addressChanged = typeof body.address === 'string'
        && domain.normalizeArabicSearch(body.address) !== domain.normalizeArabicSearch(row.address);
      const data = domain.validateSavedAddress({
        ...body,
        kind: body.kind === undefined ? row.kind : body.kind,
        lat: body.lat === undefined ? (addressChanged ? null : row.lat) : body.lat,
        lng: body.lng === undefined ? (addressChanged ? null : row.lng) : body.lng,
        pinConfirmed: body.pinConfirmed === undefined
          ? (addressChanged ? false : Boolean(row.pin_confirmed)) : body.pinConfirmed,
        isDefault: body.isDefault === undefined ? Boolean(row.is_default) : body.isDefault,
      });
      if (!data.ok) throw httpError(422, data.errors.join('، '));
      const duplicate = all('SELECT * FROM saved_addresses WHERE owner_id=? AND id<>?', user.id, row.id)
        .some((other) => domain.normalizeArabicSearch(other.address)
          === domain.normalizeArabicSearch(data.address));
      if (duplicate) throw httpError(422, 'عندك مكان محفوظ بنفس العنوان. عدّل المكان التاني أو احذفه الأول');
      tx(() => {
        if (data.isDefault) run('UPDATE saved_addresses SET is_default=0 WHERE owner_id=? AND id<>?', user.id, row.id);
        run(`UPDATE saved_addresses SET label=?,kind=?,address=?,lat=?,lng=?,pin_confirmed=?,notes=?,is_default=?,updated_at=?
          WHERE id=? AND owner_id=?`, data.label, data.kind, data.address, data.lat, data.lng,
          data.pinConfirmed ? 1 : 0, data.notes, data.isDefault ? 1 : 0, nowIso(), row.id, user.id);
        audit(user.id, 'saved_address', row.id, 'updated',
          { kind: data.kind, hasPin: data.lat !== null, isDefault: data.isDefault });
      });
      return sendJson(res, 200, { address: savedAddressView(one('SELECT * FROM saved_addresses WHERE id=? AND owner_id=?', row.id, user.id)) });
    }
    if (savedAddressMatch && method === 'DELETE') {
      requireRole(user, ['customer']);
      const row = one('SELECT * FROM saved_addresses WHERE id=? AND owner_id=?', savedAddressMatch[1], user.id);
      if (!row) throw httpError(404, 'العنوان المحفوظ غير موجود');
      // Hard delete, owner-scoped in the DELETE itself, with its audit
      // row in the same transaction: a second delete is a clean 404,
      // never a second "deleted" audit for a row already gone.
      const deleted = tx(() => {
        const changed = run('DELETE FROM saved_addresses WHERE id=? AND owner_id=?', row.id, user.id);
        if (changed.changes) audit(user.id, 'saved_address', row.id, 'deleted', { kind: row.kind });
        return changed;
      });
      if (!deleted.changes) throw httpError(404, 'العنوان المحفوظ غير موجود');
      return sendJson(res, 200, { ok: true });
    }
    if (pathname === '/api/me/recent-places' && method === 'GET') {
      requireRole(user, ['customer']);
      const rows = all("SELECT * FROM orders WHERE customer_id=? AND status<>'cancelled' ORDER BY created_at DESC LIMIT 100", user.id);
      return sendJson(res, 200, { places: recentPlacesFromOrders(rows, url.searchParams.get('limit')), source: 'customer_orders' });
    }
    if (pathname === '/api/me/passengers' && method === 'GET') {
      // Owner-only in every mode: an admin/developer acting as customer
      // sees only their own saved passengers, never a bulk PII list.
      requireRole(user, ['customer']);
      const rows = all('SELECT * FROM saved_passengers WHERE owner_id=? ORDER BY created_at DESC', user.id);
      return sendJson(res, 200, { passengers: rows.map(savedPassengerView) });
    }
    if (pathname === '/api/me/passengers' && method === 'POST') {
      requireRole(user, ['customer']);
      const data = validateSavedPassenger(body);
      // Merge identity: same normalized name + gender, and either the
      // same phone (strong identity; relationship may be corrected) or
      // one side has no phone yet and the relationship also matches.
      // Two different phones are two passengers even with one name.
      // A merge enriches a missing phone / corrected relationship
      // instead of creating a near-duplicate or discarding the update.
      const findSavedPassengerDuplicate = () => all('SELECT * FROM saved_passengers WHERE owner_id=?', user.id)
        .filter((row) => domain.normalizeArabicSearch(row.name) === domain.normalizeArabicSearch(data.name)
          && row.gender === data.gender
          && ((row.phone && data.phone && row.phone === data.phone)
            || ((!row.phone || !data.phone) && row.relationship === data.relationship)))
        .sort((a, b) => Number(Boolean(b.phone && data.phone)) - Number(Boolean(a.phone && data.phone)))[0] || null;
      const mergeSavedPassenger = (existingPassenger) => {
        tx(() => {
          run(`UPDATE saved_passengers SET relationship=?,phone=?,updated_at=? WHERE id=? AND owner_id=?`,
            data.relationship, data.phone || existingPassenger.phone || null, nowIso(), existingPassenger.id, user.id);
          audit(user.id, 'saved_passenger', existingPassenger.id, 'merged', { relationship: data.relationship });
        });
        return one('SELECT * FROM saved_passengers WHERE id=? AND owner_id=?', existingPassenger.id, user.id);
      };
      const existingPassenger = findSavedPassengerDuplicate();
      if (existingPassenger) {
        return sendJson(res, 200, { passenger: savedPassengerView(mergeSavedPassenger(existingPassenger)), duplicatePrevented: true, merged: true });
      }
      const passengerId = id('pas');
      let racedPassenger = null;
      tx(() => {
        racedPassenger = findSavedPassengerDuplicate();
        if (racedPassenger) return;
        if (one('SELECT COUNT(*) c FROM saved_passengers WHERE owner_id=?', user.id).c >= MAX_SAVED_PASSENGERS)
          throw httpError(422, 'وصلت لحد الركاب المحفوظين. احذف راكبًا قديمًا أولًا', 'saved_passenger_limit');
        run('INSERT INTO saved_passengers VALUES(?,?,?,?,?,?,?,?)', passengerId, user.id, data.name, data.relationship, data.gender, data.phone, nowIso(), nowIso());
        audit(user.id, 'saved_passenger', passengerId, 'created', { relationship: data.relationship });
      });
      if (racedPassenger) {
        return sendJson(res, 200, { passenger: savedPassengerView(mergeSavedPassenger(racedPassenger)), duplicatePrevented: true, merged: true });
      }
      return sendJson(res, 201, { passenger: savedPassengerView(one('SELECT * FROM saved_passengers WHERE id=?', passengerId)) });
    }
    const savedPassengerMatch = pathname.match(/^\/api\/me\/passengers\/([^/]+)$/);
    if (savedPassengerMatch && method === 'DELETE') {
      requireRole(user, ['customer']);
      const row = one('SELECT * FROM saved_passengers WHERE id=? AND owner_id=?', savedPassengerMatch[1], user.id);
      if (!row) throw httpError(404, 'الراكب المحفوظ غير موجود');
      const deleted = tx(() => {
        const changed = run('DELETE FROM saved_passengers WHERE id=? AND owner_id=?', row.id, user.id);
        if (changed.changes) audit(user.id, 'saved_passenger', row.id, 'deleted', {});
        return changed;
      });
      if (!deleted.changes) throw httpError(404, 'الراكب المحفوظ غير موجود');
      return sendJson(res, 200, { ok: true });
    }
    if (method === 'POST' && pathname === '/api/me/verification') {
      requireRole(user, ['captain']);
      const submittedVehicleType = parseCaptainVehicleInput(body.vehicleType);
      const vehicleType = submittedVehicleType || parseCaptainVehicleInput(user.vehicle_type);
      const gender = body.gender === undefined ? user.gender : validGender(body.gender);
      if (!gender) throw httpError(422, 'اختر النوع لإتمام التحقق');
      let phone = null; let phoneChanged = false;
      if (body.phone) {
        phone = normalizeAccountPhone(body.phone);
        if (!phone) throw httpError(422, 'اكتب رقم هاتف صحيح، زي 01012345678');
        phoneChanged = phone !== normalizeAccountPhone(user.phone);
        if (phoneChanged) {
          // C-08: phone change here is a login-identity change: step-up,
          // anti-abuse restriction, and verified reset (in the tx below).
          await requireStepUp(req, user, body);
          assertIdentityNotRestricted('phone', phone);
          const variants = accountPhoneVariants(phone);
          if (one(`SELECT id FROM users WHERE phone IN (${variants.map(() => '?').join(',')}) AND id<>?`,
            ...variants, user.id)) throw httpError(409, 'رقم الهاتف مسجل بالفعل');
        }
      }
      if (String(phoneChanged ? phone : user.phone).startsWith('google:')) {
        throw httpError(422, 'أضف رقم هاتفك لإتمام التحقق');
      }
      const documentReferenceText = boundedTextInput(body.documentReference, 120);
      if (documentReferenceText === null) throw httpError(422, 'مرجع المستند غير صحيح');
      const documentReference = documentReferenceText || null;
      tx(() => {
        if (phoneChanged) {
          const guard = phoneUniquenessGuard(phone, user.id);
          const changed = run(`UPDATE users SET phone=?, phone_verified_at=NULL,
            phone_verification_status='unverified' WHERE id=?${guard.sql}`, phone, user.id, ...guard.params);
          if (!changed.changes) throw httpError(409, 'رقم الهاتف مسجل بالفعل');
        }
        // Vehicle/plate/gender submission always returns a captain to
        // pending review and invalidates pending offers (C-08).
        run(`UPDATE users SET vehicle_type=?, vehicle_plate=COALESCE(?,vehicle_plate), gender=?, verification_status='pending',
          verification_document_reference=COALESCE(?,verification_document_reference), verification_note=NULL, verification_reviewed_at=NULL, verification_reviewed_by=NULL WHERE id=?`,
          vehicleType, vehiclePlateInput(body), gender, documentReference, user.id);
        const invalidatedOffers = invalidatePendingCaptainOffers(user.id);
        audit(user.id, 'user', user.id, 'verification_submitted', {
          hasDocumentReference: Boolean(body.documentReference), vehicleType, invalidatedOffers, phoneChanged,
        });
      });
      return sendJson(res, 200, { user: publicUser(one('SELECT * FROM users WHERE id=?', user.id)), message: 'تم إرسال طلب التحقق للإدارة' });
    }

    if (method === 'POST' && pathname === '/api/orders') {
      requireRole(user, ['customer']);
      const creation = orderCreationInput(body, req.headers['idempotency-key']);
      if (creation.key) {
        const existing = one('SELECT * FROM orders WHERE customer_id=? AND idempotency_key=?', user.id, creation.key);
        if (existing) {
          if (existing.creation_fingerprint !== creation.fingerprint) {
            throw httpError(409, 'مفتاح منع التكرار مستخدم لإنشاء طلب مختلف', 'order_idempotency_conflict');
          }
          return sendJson(res, 200, { order: orderView(existing, user), duplicatePrevented: true });
        }
      }
      assertIncidentOpen('newOrders');
      rateLimit(req, 'orders', user.id);
      if (String(user.phone || '').startsWith('google:')) throw httpError(422, 'أضف رقم هاتفك قبل إرسال الطلب');
      if (!validGender(user.gender)) throw httpError(422, 'اختر النوع قبل إرسال الطلب');
      if (providerAdapters.status.phoneVerification.required && !user.phone_verified_at) throw httpError(422, 'وثّق رقم هاتفك قبل إرسال الطلب');
      // A saved id must describe the same person/place as any fields
      // submitted with it. Mixing a saved home pin with different text
      // (or a saved passenger with a different name/phone) would build
      // a hybrid order nobody chose; the customer edits by deselecting
      // the saved row first (the UI does this on edit). Malformed ids
      // are a clean 422, never a bind error.
      if (body.savedPassengerId !== undefined && body.savedPassengerId !== null && body.savedPassengerId !== ''
        && typeof body.savedPassengerId !== 'string') {
        throw httpError(422, 'اختار راكبًا محفوظًا من قائمتك أو اكتب بياناته من جديد', 'saved_passenger_invalid');
      }
      if (body.type === 'ride' && body.savedPassengerId) {
        const saved = one('SELECT * FROM saved_passengers WHERE id=? AND owner_id=?', body.savedPassengerId, user.id);
        if (!saved) throw httpError(404, 'الراكب المحفوظ غير موجود');
        if (body.passengerGender && body.passengerGender !== saved.gender) {
          throw httpError(422, 'نوع الراكب لا يطابق الراكب المحفوظ؛ راجع مين اللي هيركب فعليًا', 'saved_passenger_gender_mismatch');
        }
        const nameMismatch = typeof body.passengerName === 'string' && body.passengerName.trim()
          && domain.normalizeArabicSearch(body.passengerName) !== domain.normalizeArabicSearch(saved.name);
        const phoneMismatch = typeof body.passengerPhone === 'string' && body.passengerPhone.trim()
          && domain.normalizeContactPhone(body.passengerPhone) !== (saved.phone || null);
        const relationshipMismatch = body.passengerRelationship
          && body.passengerRelationship !== saved.relationship;
        if (nameMismatch || phoneMismatch || relationshipMismatch) {
          throw httpError(422, 'بيانات الراكب لا تطابق الراكب المحفوظ؛ اختر الراكب المحفوظ كما هو أو اكتب راكبًا جديدًا', 'saved_passenger_mismatch');
        }
        body = { ...body, passengerGender: saved.gender, passengerRelationship: saved.relationship, passengerName: saved.name, passengerPhone: saved.phone || '' };
      }
      const savedAddressNotes = [];
      for (const [idKey, prefix] of [['pickupSavedAddressId', 'pickup'], ['dropoffSavedAddressId', 'dropoff']]) {
        if (body[idKey] !== undefined && body[idKey] !== null && body[idKey] !== ''
          && typeof body[idKey] !== 'string') {
          throw httpError(422, 'اختار عنوانًا محفوظًا من قائمتك أو اكتبه من جديد', 'saved_address_invalid');
        }
        if (!body[idKey]) continue;
        const saved = one('SELECT * FROM saved_addresses WHERE id=? AND owner_id=?', body[idKey], user.id);
        if (!saved) throw httpError(404, 'العنوان المحفوظ غير موجود');
        const submittedAddress = body[`${prefix}Address`];
        const addressMismatch = typeof submittedAddress === 'string' && submittedAddress.trim()
          && domain.normalizeArabicSearch(submittedAddress) !== domain.normalizeArabicSearch(saved.address);
        const pinValue = (value) => (value === '' || value === undefined || value === null ? null : Number(value));
        const submittedLat = pinValue(body[`${prefix}Lat`]);
        const submittedLng = pinValue(body[`${prefix}Lng`]);
        const pinMismatch = (submittedLat !== null || submittedLng !== null)
          && (saved.lat === null || saved.lng === null
            || Math.round(submittedLat * 1e5) !== Math.round(saved.lat * 1e5)
            || Math.round(submittedLng * 1e5) !== Math.round(saved.lng * 1e5));
        if (addressMismatch || pinMismatch) {
          throw httpError(422, 'العنوان لا يطابق العنوان المحفوظ؛ اختر العنوان المحفوظ كما هو أو اكتب عنوانًا جديدًا', 'saved_address_mismatch');
        }
        if (saved.notes) savedAddressNotes.push(`${prefix === 'pickup' ? 'الاستلام' : 'التوصيل'}: ${saved.notes}`);
        body = {
          ...body,
          [`${prefix}Address`]: saved.address,
          [`${prefix}Lat`]: saved.lat,
          [`${prefix}Lng`]: saved.lng,
          [`${prefix}PinConfirmed`]: Boolean(saved.pin_confirmed),
          [`${prefix}Accuracy`]: '',
        };
      }
      // The saved access note (gate/building) is part of choosing the
      // saved place; carry it into the order notes when the customer
      // wrote none of their own. Notes stay masked before selection.
      if (savedAddressNotes.length && !(typeof body.notes === 'string' && body.notes.trim())) {
        body = { ...body, notes: savedAddressNotes.join('؛ ').slice(0, 500) };
      }
      const validation = domain.validateOrderInput(body, feeTiers());
      if (!validation.ok) throw httpError(422, validation.errors.join('، '), 'order_validation_failed');
      if (validation.passengerRelationship === 'self' && validation.passengerGender
          && validation.passengerGender !== validGender(user.gender)) {
        throw httpError(422, 'اخترت أنك الراكب لكن نوع الراكب مختلف عن حسابك؛ راجع مين اللي هيركب فعليًا', 'passenger_self_gender_mismatch');
      }
      assertTrustAllowsOrderValue(user, validation.purchaseEstimate, 'حسابك');
      const creationSuspension = orderSuspension(user);
      if (creationSuspension) {
        const error = httpError(403, `حسابك موقوف مؤقتًا عن الطلبات الجديدة حتى ${creationSuspension.until}. ${creationSuspension.reason || ''}`);
        error.code = 'order_suspended'; error.orderSuspension = creationSuspension; throw error;
      }
      const prohibited = /(سلاح|مخدر|حشيش|هيروين|كوكايين|خمر|كحول|weapon|drug|cocaine|heroin|alcohol)/i;
      if (prohibited.test(`${validation.details} ${validation.notes || ''}`)) throw httpError(422, 'هذا النوع من الطلبات غير مسموح');
      const orderId = id('ord');
      let duplicateOrder = null;
      tx(() => {
        if (creation.key) {
          const existing = one('SELECT * FROM orders WHERE customer_id=? AND idempotency_key=?', user.id, creation.key);
          if (existing) {
            if (existing.creation_fingerprint !== creation.fingerprint) {
              throw httpError(409, 'مفتاح منع التكرار مستخدم لإنشاء طلب مختلف', 'order_idempotency_conflict');
            }
            duplicateOrder = existing;
            return;
          }
        }
        const isRide = body.type === 'ride';
        run(`INSERT INTO orders(id,customer_id,type,place_name,pickup_address,dropoff_address,pickup_lat,pickup_lng,dropoff_lat,dropoff_lng,pickup_pin_confirmed,dropoff_pin_confirmed,pickup_accuracy,dropoff_accuracy,details,quantity,notes,purchase_estimate,proposed_fare,passenger_count,vehicle_preference,ride_vehicle_type,preferred_captain_gender,passenger_gender,passenger_relationship,passenger_name,passenger_phone,recipient_name,recipient_phone,stops,idempotency_key,creation_fingerprint,status,promised_minutes,created_at,updated_at)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, orderId, user.id, body.type,
          isRide ? (validation.placeName || validation.pickupAddress) : validation.placeName,
          validation.pickupAddress, validation.dropoffAddress, validation.pickupLat, validation.pickupLng,
          validation.dropoffLat, validation.dropoffLng, validation.pickupPinConfirmed ? 1 : 0, validation.dropoffPinConfirmed ? 1 : 0, validation.pickupAccuracy, validation.dropoffAccuracy,
          isRide ? (validation.details || `وصلني · ${validation.passengerCount} راكب`) : validation.details,
          validation.quantity, validation.notes,
          validation.purchaseEstimate, validation.proposedFare,
          validation.passengerCount, validation.vehiclePreference, validation.vehicleType, validation.preferredCaptainGender, validation.passengerGender, validation.passengerRelationship, validation.passengerName, validation.passengerPhone, validation.recipientName, validation.recipientPhone, validation.stops, creation.key, creation.fingerprint, 'published',
          validation.promisedMinutes, nowIso(), nowIso());
        audit(user.id, 'order', orderId, 'created', { proposedFare: validation.proposedFare, purchaseEstimate: validation.purchaseEstimate, idempotent: Boolean(creation.key) });
        const recent = one("SELECT COUNT(*) c FROM orders WHERE customer_id=? AND created_at>=datetime('now','-1 hour')", user.id).c;
        if (recent > 5) flag(user.id, orderId, 'عدد طلبات مرتفع خلال ساعة');
      });
      if (duplicateOrder) return sendJson(res, 200, { order: orderView(duplicateOrder, user), duplicatePrevented: true });
      return sendJson(res, 201, { order: orderView(getOrder(orderId), user) });
    }

    if (method === 'GET' && pathname === '/api/orders/mine') {
      requireRole(user, SWITCHABLE_ROLES);
      const { limit, cursor } = pageParams(url);
      const where = []; const params = [];
      if (user.role === 'customer') { where.push('customer_id=?'); params.push(user.id); }
      else if (user.role === 'captain') {
        // UNION of the captain's own + offered order ids (both indexed)
        // instead of scanning every order with a correlated EXISTS;
        // EXPLAIN showed the old form SCANs orders in created order.
        // Captain mode never returns the same account's customer trips,
        // and the earnings summary below is captain-only.
        where.push('id IN (SELECT id FROM orders WHERE captain_id=? UNION SELECT order_id FROM offers WHERE captain_id=?)');
        params.push(user.id, user.id);
      } else if (!(['admin', 'developer'].includes(user.role) && hasCap(user, 'orders.view'))) {
        // Staff mode: only this account's OWN orders under either hat,
        // so an active order stays first after switching to support/
        // developer; no earnings summary is attached in staff mode.
        where.push('(customer_id=? OR id IN (SELECT id FROM orders WHERE captain_id=? UNION SELECT order_id FROM offers WHERE captain_id=?))');
        params.push(user.id, user.id, user.id);
      }
      if (cursor) { where.push('(created_at<? OR (created_at=? AND id<?))'); params.push(cursor[0], cursor[0], cursor[1]); }
      const rows = all(`SELECT * FROM orders ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
        ORDER BY created_at DESC, id DESC LIMIT ?`, ...params, limit + 1);
      const { page, pagination } = pageSlice(rows, limit, (o) => [o.created_at, o.id]);
      // Captain earnings are a SQL aggregate over ALL completed orders, so
      // paging the list never understates the totals on home/points.
      const summary = user.role === 'captain' ? (() => {
        // Periods are Cairo calendar periods (today / last 7 days /
        // this month / total) over the completion moment; legacy rows
        // without completed_at fall back to updated_at.
        const periods = domain.cairoEarningsPeriods();
        const moment = 'COALESCE(completed_at, updated_at)';
        const agg = one(`SELECT COUNT(*) total_c, COALESCE(SUM(final_fare),0) total_gross,
            COALESCE(SUM(platform_fee),0) total_fees,
            COALESCE(SUM(COALESCE(standard_platform_fee,platform_fee)),0) total_standard_fees,
            COALESCE(SUM(fare_credit_applied),0) total_fare_credit,
            COALESCE(SUM(COALESCE(customer_fee,0)),0) total_customer_fees,
            COALESCE(SUM(CASE WHEN debt_applied_at IS NOT NULL THEN COALESCE(platform_fee,0)+COALESCE(customer_fee,0) END),0) total_debt_accrued,
            COALESCE(SUM(CASE WHEN ${moment}>=? THEN 1 ELSE 0 END),0) today_c,
            COALESCE(SUM(CASE WHEN ${moment}>=? THEN final_fare END),0) today_gross,
            COALESCE(SUM(CASE WHEN ${moment}>=? THEN platform_fee END),0) today_fees,
            COALESCE(SUM(CASE WHEN ${moment}>=? THEN COALESCE(standard_platform_fee,platform_fee) END),0) today_standard_fees,
            COALESCE(SUM(CASE WHEN ${moment}>=? THEN fare_credit_applied END),0) today_fare_credit,
            COALESCE(SUM(CASE WHEN ${moment}>=? THEN COALESCE(customer_fee,0) END),0) today_customer_fees,
            COALESCE(SUM(CASE WHEN ${moment}>=? AND debt_applied_at IS NOT NULL THEN COALESCE(platform_fee,0)+COALESCE(customer_fee,0) END),0) today_debt_accrued,
            COALESCE(SUM(CASE WHEN ${moment}>=? THEN 1 ELSE 0 END),0) week_c,
            COALESCE(SUM(CASE WHEN ${moment}>=? THEN final_fare END),0) week_gross,
            COALESCE(SUM(CASE WHEN ${moment}>=? THEN platform_fee END),0) week_fees,
            COALESCE(SUM(CASE WHEN ${moment}>=? THEN COALESCE(standard_platform_fee,platform_fee) END),0) week_standard_fees,
            COALESCE(SUM(CASE WHEN ${moment}>=? THEN fare_credit_applied END),0) week_fare_credit,
            COALESCE(SUM(CASE WHEN ${moment}>=? THEN COALESCE(customer_fee,0) END),0) week_customer_fees,
            COALESCE(SUM(CASE WHEN ${moment}>=? AND debt_applied_at IS NOT NULL THEN COALESCE(platform_fee,0)+COALESCE(customer_fee,0) END),0) week_debt_accrued,
            COALESCE(SUM(CASE WHEN ${moment}>=? THEN 1 ELSE 0 END),0) month_c,
            COALESCE(SUM(CASE WHEN ${moment}>=? THEN final_fare END),0) month_gross,
            COALESCE(SUM(CASE WHEN ${moment}>=? THEN platform_fee END),0) month_fees,
            COALESCE(SUM(CASE WHEN ${moment}>=? THEN COALESCE(standard_platform_fee,platform_fee) END),0) month_standard_fees,
            COALESCE(SUM(CASE WHEN ${moment}>=? THEN fare_credit_applied END),0) month_fare_credit,
            COALESCE(SUM(CASE WHEN ${moment}>=? THEN COALESCE(customer_fee,0) END),0) month_customer_fees,
            COALESCE(SUM(CASE WHEN ${moment}>=? AND debt_applied_at IS NOT NULL THEN COALESCE(platform_fee,0)+COALESCE(customer_fee,0) END),0) month_debt_accrued
          FROM orders WHERE captain_id=? AND status='completed'`,
          ...Array(7).fill(periods.todayFrom), ...Array(7).fill(periods.last7DaysFrom),
          ...Array(7).fill(periods.monthFrom), user.id);
        // Ledger equation per period: a fee adjustment/reversal dated in
        // this period on an order completed BEFORE it is real money in
        // this period; without this line it silently rewrote the
        // completion day and today's net never showed it. Adjustments on
        // orders completed inside the period are already inside
        // platformFees, so they are excluded here (no double count), and
        // the total period adds 0 for the same reason.
        const adjTypes = ['fee_waiver','fee_reduction','fee_refund','fee_adjustment'];
        const adjAgg = one(`SELECT
            COALESCE(SUM(CASE WHEN l.created_at>=? AND COALESCE(o.completed_at,o.updated_at)<? THEN l.amount END),0) today_adj,
            COALESCE(SUM(CASE WHEN l.created_at>=? AND COALESCE(o.completed_at,o.updated_at)<? THEN l.amount END),0) week_adj,
            COALESCE(SUM(CASE WHEN l.created_at>=? AND COALESCE(o.completed_at,o.updated_at)<? THEN l.amount END),0) month_adj
          FROM ledger l JOIN orders o ON o.id=l.order_id
          WHERE l.user_id=? AND o.captain_id=? AND o.status='completed'
            AND (l.type IN (${adjTypes.map(() => '?').join(',')})
              OR (l.type='reversal' AND EXISTS (SELECT 1 FROM ledger original
                WHERE original.reference=json_extract(l.metadata,'$.reversesReference')
                  AND original.type IN (${adjTypes.map(() => '?').join(',')}))))`,
          periods.todayFrom, periods.todayFrom, periods.last7DaysFrom, periods.last7DaysFrom,
          periods.monthFrom, periods.monthFrom, user.id, user.id, ...adjTypes, ...adjTypes);
        // Negotiation points used in the period: visible beside earnings
        // (paid points are a real cost already paid for; they are shown,
        // never silently deducted from net a second time).
        const pointsAgg = one(`SELECT
            COALESCE(SUM(CASE WHEN source='free' THEN 1 ELSE 0 END),0) total_free,
            COALESCE(SUM(CASE WHEN source='paid' THEN 1 ELSE 0 END),0) total_paid,
            COALESCE(SUM(CASE WHEN created_at>=? AND source='free' THEN 1 ELSE 0 END),0) today_free,
            COALESCE(SUM(CASE WHEN created_at>=? AND source='paid' THEN 1 ELSE 0 END),0) today_paid,
            COALESCE(SUM(CASE WHEN created_at>=? AND source='free' THEN 1 ELSE 0 END),0) week_free,
            COALESCE(SUM(CASE WHEN created_at>=? AND source='paid' THEN 1 ELSE 0 END),0) week_paid,
            COALESCE(SUM(CASE WHEN created_at>=? AND source='free' THEN 1 ELSE 0 END),0) month_free,
            COALESCE(SUM(CASE WHEN created_at>=? AND source='paid' THEN 1 ELSE 0 END),0) month_paid
          FROM negotiation_point_uses WHERE captain_id=?`,
          periods.todayFrom, periods.todayFrom, periods.last7DaysFrom, periods.last7DaysFrom,
          periods.monthFrom, periods.monthFrom, user.id);
        const period = (prefix, from) => {
          const priorOrderFeeAdjustments = prefix === 'total' ? 0 : domain.money(adjAgg[`${prefix}_adj`] || 0);
          return { completedOrders: agg[`${prefix}_c`],
            grossFare: agg[`${prefix}_gross`], platformFees: agg[`${prefix}_fees`],
            standardPlatformFees: agg[`${prefix}_standard_fees`],
            feeRelief: domain.money(agg[`${prefix}_standard_fees`] - agg[`${prefix}_fees`]),
            fareCreditApplied: agg[`${prefix}_fare_credit`],
            customerFees: agg[`${prefix}_customer_fees`],
            debtAccrued: agg[`${prefix}_debt_accrued`],
            priorOrderFeeAdjustments,
            negotiationPointsUsed: { free: pointsAgg[`${prefix}_free`] || 0,
              paid: pointsAgg[`${prefix}_paid`] || 0 },
            netEarnings: domain.money(agg[`${prefix}_gross`] - agg[`${prefix}_fees`] + priorOrderFeeAdjustments), from };
        };
        const total = period('total', null);
        return { ...total, captainDebt: captainDebtView(user.id),
          timezone: periods.timezone,
          periods: { today: period('today', periods.todayFrom),
            last7Days: period('week', periods.last7DaysFrom),
            month: period('month', periods.monthFrom), total } };
      })() : null;
      return sendJson(res, 200, { orders: orderListViews(page, user), pagination, summary,
        nextCursor: pagination.nextCursor, hasMore: pagination.hasMore });
    }

    if (method === 'GET' && pathname === '/api/orders/open') {
      requireRole(user, ['captain']);
      expireCaptainDocuments(user.id);
      // Refresh only the field expiry may have changed: `user` is const
      // and carries the effective role/session authenticate() attached.
      user.verification_status = one('SELECT verification_status FROM users WHERE id=?', user.id)?.verification_status;
      if (user.verification_status !== 'verified') throw httpError(403, 'حساب الكابتن بانتظار التحقق من الهوية');
      const suspension = orderSuspension(user);
      const trustRestriction = activeTrustRestriction(user);
      const captainDebt = captainDebtView(user.id);
      if (suspension || trustRestriction?.restriction === 'orders_paused' || captainDebt.blocked) return sendJson(res, 200, { orders: [], points: pointState(user.id), orderSuspension: suspension, trustRestriction, captainDebt, pagination: { limit: 0, hasMore: false, nextCursor: null } });
      const { limit, cursor } = pageParams(url);
      // Gender/vehicle/trust eligibility is filtered in SQL with the
      // customer JOINed once, so a page is full of eligible orders and no
      // per-order gender lookup (N+1) runs. The effective preference mirrors
      // captainMatchesPreference/isProhibitedMotorcycleRide: a motorcycle
      // ride follows the actual passenger's gender only — never the
      // account holder's. A legacy motorcycle order without a stated
      // passenger gender matches nobody ('invalid'), everything else
      // follows the stated preference; 'any' matches every captain.
      const passengerGenderSql = `CASE WHEN o.passenger_gender IN ('male','female') THEN o.passenger_gender END`;
      const effectivePrefSql = `CASE WHEN o.type='ride' AND COALESCE(o.ride_vehicle_type,'taxi')='motorcycle'
          THEN COALESCE((${passengerGenderSql}),'invalid')
        ELSE COALESCE(NULLIF(o.preferred_captain_gender,''),'any') END`;
      const where = [`o.status IN ('published','offers_available','negotiating')`, 'o.customer_id<>?',
        `((${effectivePrefSql})='any' OR (${effectivePrefSql})=?)`];
      const params = [user.id, validGender(user.gender)];
      const captainVehicle = normalizeCaptainVehicle(user.vehicle_type);
      if (!captainVehicle || !user.vehicle_plate || !validGender(user.gender)) where.push(`o.type<>'ride'`);
      else { where.push(`(o.type<>'ride' OR COALESCE(o.ride_vehicle_type,'taxi')=?)`); params.push(captainVehicle); }
      if (trustRestriction?.restriction === 'limited_value') {
        where.push('COALESCE(o.purchase_estimate,0)<=?'); params.push(domain.TRUST_LIMITED_PURCHASE_EGP);
      }
      if (cursor) { where.push('(o.created_at<? OR (o.created_at=? AND o.id<?))'); params.push(cursor[0], cursor[0], cursor[1]); }
      const rows = all(`SELECT o.* FROM orders o JOIN users customer ON customer.id=o.customer_id
        WHERE ${where.join(' AND ')} ORDER BY o.created_at DESC, o.id DESC LIMIT ?`, ...params, limit + 1);
      const { page, pagination } = pageSlice(rows, limit, (o) => [o.created_at, o.id]);
      // No captain-location ordering: lat/lng query params are ignored,
      // orders stay newest-first on the (created_at,id) cursor.
      const orders = orderListViews(page, user);
      return sendJson(res, 200, { orders, points: pointState(user.id), trustRestriction, captainDebt, pagination,
        nextCursor: pagination.nextCursor, hasMore: pagination.hasMore });
    }

    const orderMatch = pathname.match(/^\/api\/orders\/([^/]+)(?:\/([^/]+))?$/);
    if (orderMatch) {
      const [, orderId, action] = orderMatch;
      if (method === 'GET' && !action) {
        requireRole(user, SWITCHABLE_ROLES);
        // Truthful read: a stored-expired offer must not leave the order
        // claiming offers_available/awaiting_customer_approval with no
        // live offer behind it.
        expirePendingOffers(orderId);
        const order = getOrder(orderId);
        let canView = hasCap(user, 'orders.view') || order.customer_id === user.id || order.captain_id === user.id;
        if (!canView && user.role === 'captain'
          && ['published', 'offers_available', 'negotiating'].includes(order.status)) {
          // Direct read must pass the SAME eligibility gates as the open
          // list: verified, not order-suspended/trust-paused, not own
          // order, gender preference + motorcycle safety, ride vehicle,
          // and the trust limited-value ceiling. Knowing the id is not
          // a bypass around any of them.
          const trustRestriction = activeTrustRestriction(user);
          canView = order.customer_id !== user.id
            && !orderSuspension(user)
            && trustRestriction?.restriction !== 'orders_paused'
            && !(trustRestriction?.restriction === 'limited_value'
              && Number(order.purchase_estimate || 0) > domain.TRUST_LIMITED_PURCHASE_EGP);
          if (canView) {
            try {
              assertCaptainEligibleForOrder(order, one('SELECT * FROM users WHERE id=?', order.customer_id),
                one('SELECT * FROM users WHERE id=?', user.id));
            } catch { canView = false; }
          }
        }
        if (!canView) throw httpError(403, 'لا يمكنك عرض هذا الطلب', 'order_view_forbidden');
        return sendJson(res, 200, { order: orderView(order, user) });
      }

      if (method === 'POST' && action === 'offers') {
        requireRole(user, ['captain']);
        rateLimit(req, 'offers', user.id);
        expireCaptainDocuments(user.id);
        user.verification_status = one('SELECT verification_status FROM users WHERE id=?', user.id)?.verification_status;
        const kind = body.kind;
        if (!['accept', 'negotiate'].includes(kind)) throw httpError(422, 'نوع العرض غير صحيح');
        const idempotencyKey = String(body.idempotencyKey || '').trim();
        if (idempotencyKey.length < 8) throw httpError(422, 'مفتاح منع التكرار مطلوب');
        const existing = one('SELECT * FROM offers WHERE idempotency_key=?', idempotencyKey);
        if (existing) {
          const requestedFare = kind === 'negotiate' ? domain.money(body.fare) : null;
          if (existing.captain_id !== user.id || existing.order_id !== orderId || existing.kind !== kind ||
              (kind === 'negotiate' && Number(existing.fare) !== requestedFare)) {
            throw httpError(409, 'مفتاح منع التكرار مستخدم في عملية أخرى', 'offer_idempotency_conflict');
          }
          expirePendingOffers(orderId);
          return sendJson(res, 200, { offer: offerView(one('SELECT * FROM offers WHERE id=?', existing.id), user), points: pointState(user.id), duplicatePrevented: true });
        }
        const preOrder = getOrder(orderId);
        const preCustomer = one('SELECT * FROM users WHERE id=?', preOrder.customer_id);
        // A detected prohibited attempt suspends even if the captain is
        // unverified or negotiation money is incident-paused: those gates
        // must not swallow the safety violation. An exact idempotent
        // replay above is not a new attempt.
        if (isProhibitedMotorcycleRide(preOrder, preCustomer, user)) {
          const suspension = recordSafetyViolation(user, preOrder, 'prohibited_motorcycle_offer_attempt');
          const error = httpError(403, `${domain.WASLNY_SAFETY_REASON}. تم إيقاف استقبال الطلبات أسبوعًا حتى ${suspension.until}.`);
          error.code = 'waslny_motorcycle_prohibited'; error.orderSuspension = suspension; throw error;
        }
        if (user.verification_status !== 'verified') throw httpError(403, 'حساب الكابتن بانتظار التحقق من الهوية');
        if (kind === 'negotiate') assertIncidentOpen('money');
        const suspension = orderSuspension(user);
        if (suspension) throw httpError(403, `حسابك موقوف عن استقبال الطلبات حتى ${suspension.until}. ${suspension.reason || ''}`);
        assertCaptainDebtAllowsNewOrder(user.id);
        assertTrustAllowsOrderValue(user, preOrder.type === 'purchase' ? preOrder.purchase_estimate : 0, 'حسابك');
        if (!captainMatchesPreference(preOrder, preCustomer, user)) {
          const error = httpError(403, 'العميل اختار نوع كابتن مختلف لهذا الطلب');
          error.code = 'captain_gender_preference_mismatch'; throw error;
        }
        expirePendingOffers(orderId);
        const result = tx(() => {
          const order = getOrder(orderId);
          if (one("SELECT 1 FROM offers WHERE order_id=? AND captain_id=? AND status='captain_cancelled'", orderId, user.id)) {
            throw httpError(409, 'انت لغيت الطلب ده بعد ما اتختارت، فمش هتقدر تقدم عليه تاني.', 'captain_cancelled_order');
          }
          const unavailable = domain.offerUnavailableReason(order, user.id);
          if (unavailable) throw httpError(409, unavailable.message, unavailable.code);
          if (order.customer_id === user.id) throw httpError(422, 'لا يمكنك تقديم عرض على طلبك');
          const captain = one('SELECT * FROM users WHERE id=?', user.id);
          const customer = one('SELECT * FROM users WHERE id=?', order.customer_id);
          assertCaptainEligibleForOrder(order, customer, captain);
          const pending = one("SELECT * FROM offers WHERE order_id=? AND captain_id=? AND status='pending'", orderId, user.id);
          if (pending) throw httpError(409, 'عندك عرض شغال على الأوردر ده بالفعل. ما اتخصمتش نقطة تانية.', 'offer_already_pending');
          const fare = kind === 'accept' ? order.proposed_fare : domain.money(body.fare);
          if (fare === null || fare < domain.MIN_CAPTAIN_FARE) throw httpError(422, `اكتب أجرة ${domain.MIN_CAPTAIN_FARE} جنيهًا أو أكتر. ما اتخصمتش نقطة.`, 'fare_below_minimum');
          if (fare > domain.MAX_FARE_EGP) throw httpError(422, `الأجرة أكبر من الحد المسموح ${domain.MAX_FARE_EGP} جنيهًا. ما اتخصمتش نقطة.`, 'fare_too_large');
          if (domain.feeForFare(fare, feeTiers()) === null) {
            throw httpError(422, `${domain.feeTierUnavailableMessage(fare)}. ما اتخصمتش نقطة.`, 'fare_fee_tier_unconfigured');
          }
          let pointSource = 'none';
          let pointDateKey = null;
          if (kind === 'negotiate') {
            // Conditional debits inside this immediate transaction: the
            // free slot or paid balance is claimed by the UPDATE itself,
            // never by a pre-read, and the durable consumption record
            // below lands or rolls back with the offer.
            const state = pointState(user.id);
            pointDateKey = state.dateKey;
            run(`INSERT INTO negotiation_usage(captain_id,date_key,free_used,paid_used) VALUES(?,?,0,0)
              ON CONFLICT(captain_id,date_key) DO NOTHING`, user.id, pointDateKey);
            const free = run(`UPDATE negotiation_usage SET free_used=free_used+1
              WHERE captain_id=? AND date_key=? AND free_used<?`,
              user.id, pointDateKey, domain.FREE_NEGOTIATIONS_PER_DAY);
            if (free.changes) {
              pointSource = 'free';
            } else {
              const paid = run('UPDATE point_wallets SET balance=balance-1 WHERE captain_id=? AND balance>0', user.id);
              if (!paid.changes) {
                throw httpError(402, 'خلصت مفاوضاتك المجانية النهارده ومفيش نقاط مدفوعة. تقدر تقبل أجرة العميل مباشرة من غير نقاط، أو تزود نقطة بـ5 جنيهات.', 'negotiation_points_exhausted');
              }
              run('UPDATE negotiation_usage SET paid_used=paid_used+1 WHERE captain_id=? AND date_key=?', user.id, pointDateKey);
              pointSource = 'paid';
            }
          }
          const offerId = id('off');
          const createdAt = nowIso();
          const expiresAt = domain.offerExpiresAt(createdAt);
          run(`INSERT INTO offers(id,order_id,captain_id,kind,fare,status,idempotency_key,expires_at,created_at,updated_at)
            VALUES(?,?,?,?,?,?,?,?,?,?)`, offerId, orderId, user.id, kind, fare, 'pending', idempotencyKey, expiresAt, createdAt, createdAt);
          if (kind === 'negotiate') {
            run(`INSERT INTO negotiation_point_uses
              (id,offer_id,captain_id,order_id,date_key,source,idempotency_key,created_at)
              VALUES(?,?,?,?,?,?,?,?)`,
              id('npu'), offerId, user.id, orderId, pointDateKey, pointSource, idempotencyKey, nowIso());
          }
          const nextStatus = kind === 'negotiate' ? 'negotiating' : 'offers_available';
          run('UPDATE orders SET status=?, updated_at=? WHERE id=?', nextStatus, nowIso(), orderId);
          audit(user.id, 'offer', offerId, kind === 'accept' ? 'direct_accept_offer' : 'negotiation_offer', { orderId, fare, pointSource, expiresAt });
          notify(order.customer_id, 'عرض جديد على طلبك', kind === 'accept' ? `كابتن قبل أجرتك ${fare} جنيهًا.` : `كابتن عرض أجرة ${fare} جنيهًا.`, orderId);
          return one('SELECT * FROM offers WHERE id=?', offerId);
        });
        return sendJson(res, 201, { offer: offerView(result, user), points: pointState(user.id) });
      }

      if (method === 'POST' && action === 'accept-offer') {
        requireRole(user, ['customer']);
        expirePendingOffers(orderId);
        const preOrder = getOrder(orderId);
        const preOffer = one("SELECT * FROM offers WHERE id=? AND order_id=? AND status='pending'", body.offerId, orderId);
        if (preOrder.customer_id === user.id && preOffer) {
          const preCaptain = one('SELECT * FROM users WHERE id=?', preOffer.captain_id);
          if (isProhibitedMotorcycleRide(preOrder, user, preCaptain)) {
            run("UPDATE offers SET status='rejected', updated_at=? WHERE id=?", nowIso(), preOffer.id);
            recordSafetyViolation(preCaptain, preOrder, 'prohibited_motorcycle_offer_selected');
            throw httpError(403, domain.WASLNY_SAFETY_REASON);
          }
          if (orderSuspension(preCaptain)) throw httpError(403, 'هذا الكابتن موقوف مؤقتًا عن استقبال الطلبات');
          assertTrustAllowsOrderValue(preCaptain, preOrder.type === 'purchase' ? preOrder.purchase_estimate : 0, 'هذا الكابتن');
          try {
            assertCaptainEligibleForOrder(preOrder, user, preCaptain);
          } catch (error) {
            run("UPDATE offers SET status='rejected', updated_at=? WHERE id=? AND status='pending'", nowIso(), preOffer.id);
            throw error;
          }
        }
        const updated = tx(() => {
          const order = getOrder(orderId);
          if (order.customer_id !== user.id) throw httpError(403, 'هذا ليس طلبك');
          if (!domain.orderTransitionAllowed('customer_decision', order.status)) throw httpError(409, 'تم اختيار كابتن بالفعل أو أُغلق الطلب');
          const offer = one(`SELECT * FROM offers WHERE id=? AND order_id=? AND status='pending'
            AND (expires_at IS NULL OR expires_at>?)`, body.offerId, orderId, nowIso());
          if (!offer) {
            const expired = one("SELECT id FROM offers WHERE id=? AND order_id=? AND status='expired'", body.offerId, orderId);
            if (expired) throw httpError(409, 'انتهى العرض. اختار عرضًا تاني أو استنى عرض جديد', 'offer_expired');
            throw httpError(404, 'العرض غير متاح');
          }
          const captain = one('SELECT * FROM users WHERE id=?', offer.captain_id);
          if (orderSuspension(captain)) throw httpError(403, 'هذا الكابتن موقوف مؤقتًا عن استقبال الطلبات');
          assertCaptainDebtAllowsNewOrder(captain.id);
          assertTrustAllowsOrderValue(captain, order.type === 'purchase' ? order.purchase_estimate : 0, 'هذا الكابتن');
          assertCaptainEligibleForOrder(order, user, captain);
          const fee = domain.feeForFare(offer.fare, feeTiers());
          if (fee === null) throw httpError(422, domain.feeTierUnavailableMessage(offer.fare), 'fare_fee_tier_unconfigured');
          run("UPDATE offers SET status='accepted', updated_at=? WHERE id=?", nowIso(), offer.id);
          run("UPDATE offers SET status='rejected', updated_at=? WHERE order_id=? AND id<>? AND status='pending'", nowIso(), orderId, offer.id);
          run('UPDATE orders SET captain_id=?, final_fare=?, standard_platform_fee=?, assignment_token=?, status=?, updated_at=? WHERE id=?',
            offer.captain_id, offer.fare, fee, id('asg'), 'captain_selected', nowIso(), orderId);
          audit(user.id, 'order', orderId, 'offer_accepted', { offerId: offer.id, captainId: offer.captain_id, finalFare: offer.fare, standardPlatformFee: fee });
          notify(offer.captain_id, 'تم اختيارك لتنفيذ طلب', `الأجرة النهائية ${offer.fare} جنيهًا.`, orderId);
          return getOrder(orderId);
        });
        return sendJson(res, 200, { order: orderView(updated, user) });
      }

      if (method === 'POST' && action === 'reject-offer') {
        requireRole(user, ['customer']);
        expirePendingOffers(orderId);
        const updated = tx(() => {
          const order = getOrder(orderId);
          if (order.customer_id !== user.id) throw httpError(403, 'هذا ليس طلبك');
          if (!domain.orderTransitionAllowed('customer_decision', order.status)) {
            throw httpError(409, 'الطلب لم يعد مفتوحًا للعروض');
          }
          const stamp = nowIso();
          const rejectedOffer = one('SELECT captain_id, fare FROM offers WHERE id=? AND order_id=?',
            body.offerId, orderId);
          const changed = run(`UPDATE offers SET status='rejected', updated_at=?
            WHERE id=? AND order_id=? AND status='pending'
              AND (expires_at IS NULL OR expires_at>?)`, stamp, body.offerId, orderId, stamp);
          if (!changed.changes) {
            const expired = one("SELECT id FROM offers WHERE id=? AND order_id=? AND status='expired'", body.offerId, orderId);
            if (expired) throw httpError(409, 'انتهى العرض بالفعل', 'offer_expired');
            throw httpError(404, 'العرض غير متاح');
          }
          // Recompute from the offers that remain: rejecting the last
          // pending offer returns the order to published (waiting), a
          // remaining negotiation keeps negotiating, otherwise offers.
          const remaining = one(`SELECT COUNT(*) pending,
            COALESCE(SUM(CASE WHEN kind='negotiate' THEN 1 ELSE 0 END),0) negotiating
            FROM offers WHERE order_id=? AND status='pending'`, orderId);
          const nextStatus = !remaining.pending ? 'published'
            : remaining.negotiating ? 'negotiating' : 'offers_available';
          run('UPDATE orders SET status=?, updated_at=? WHERE id=? AND status IN (?,?,?,?)',
            nextStatus, nowIso(), orderId, ...domain.CUSTOMER_DECISION_STATUSES);
          audit(user.id, 'offer', body.offerId, 'rejected_by_customer', { orderId, nextStatus });
          if (rejectedOffer) {
            notify(rejectedOffer.captain_id, 'العميل رفض عرضك',
              `عرضك بأجرة ${rejectedOffer.fare} جنيهًا اترفض. ما اتبعتش عرض جديد تلقائيًا؛ لو الطلب لسه مفتوح تقدر تقرر بنفسك تبعت عرض تاني.`,
              orderId);
          }
          return getOrder(orderId);
        });
        return sendJson(res, 200, { order: orderView(updated, user) });
      }

      if (method === 'POST' && action === 'transition') {
        requireRole(user, ['captain']);
        const transitions = {
          en_route_pickup: ['captain_selected'],
          arrived_pickup: ['en_route_pickup'],
          purchased_or_received: ['arrived_pickup'],
          en_route_customer: ['purchased_or_received'],
          delivered: ['en_route_customer'],
        };
        const next = body.status;
        if (!transitions[next]) throw httpError(422, 'مرحلة غير صحيحة');
        const order = getOrder(orderId);
        if (order.captain_id !== user.id) throw httpError(403, 'هذا الطلب ليس مسندًا إليك');
        const rideCustomer = one('SELECT * FROM users WHERE id=?', order.customer_id);
        const captain = one('SELECT * FROM users WHERE id=?', user.id);
        if (isProhibitedMotorcycleRide(order, rideCustomer, captain)
            && !['completed', 'cancelled'].includes(order.status)) {
          recordSafetyViolation(captain, order, 'prohibited_motorcycle_transition_attempt');
          if (['delivered', 'disputed'].includes(order.status)) {
            // Already arrived / under review: freeze for support instead
            // of cancelling away the delivery code and money record.
            tx(() => {
              freezeDeliveryCode(orderId, user.id, 'waslny_safety');
              if (order.status === 'delivered') {
                run("UPDATE orders SET pre_dispute_status='delivered', status='disputed', updated_at=? WHERE id=? AND status='delivered'", nowIso(), orderId);
              }
            });
            audit(user.id, 'order', orderId, 'disputed_waslny_safety', {});
          } else {
            run("UPDATE orders SET status='cancelled', cancelled_by=?, updated_at=? WHERE id=? AND status NOT IN ('completed','cancelled','delivered','disputed')", user.id, nowIso(), orderId);
            run("UPDATE offers SET status='rejected', updated_at=? WHERE order_id=? AND status='pending'", nowIso(), orderId);
            audit(user.id, 'order', orderId, 'cancelled_waslny_safety', {});
          }
          throw httpError(403, domain.WASLNY_SAFETY_REASON);
        }
        // Offline queue retry: if the first send landed but its
        // response was lost, repeating an already-reached stage
        // succeeds without a second notification, audit transition,
        // or delivery code. Backward/invalid moves still fail below.
        const stageChain = ['captain_selected', 'en_route_pickup', 'arrived_pickup', 'purchased_or_received', 'en_route_customer', 'delivered'];
        if (stageChain.includes(order.status)
          && stageChain.indexOf(order.status) >= stageChain.indexOf(next)) {
          return sendJson(res, 200, { order: orderView(order, user), duplicatePrevented: true });
        }
        if (next === 'purchased_or_received' && order.type === 'purchase') throw httpError(422, 'سجّل الشراء من نموذج الشراء');
        if (!transitions[next].includes(order.status)) throw httpError(409, 'لا يمكن الانتقال لهذه المرحلة الآن');
        assertCaptainEligibleForOrder(order, rideCustomer, captain, { allowExpiredDocumentContinuation: true });
        if (next === 'delivered') requireDeliveryCodeSecret();
        let updated;
        try {
          updated = tx(() => {
            const currentOrder = getOrder(orderId);
            const currentCaptain = one('SELECT * FROM users WHERE id=?', user.id);
            const currentCustomer = one('SELECT * FROM users WHERE id=?', currentOrder.customer_id);
            if (currentOrder.captain_id !== user.id || !transitions[next].includes(currentOrder.status)) {
              throw httpError(409, 'لا يمكن الانتقال لهذه المرحلة الآن');
            }
            assertCaptainEligibleForOrder(currentOrder, currentCustomer, currentCaptain, { allowExpiredDocumentContinuation: true });
            const moved = setOrderStatus(currentOrder, next, user.id);
            if (next === 'delivered') createDeliveryCode(moved, user.id, 'captain_marked_delivered');
            return moved;
          });
        } catch (error) {
          const currentOrder = getOrder(orderId);
          if (error?.status === 409 && currentOrder.captain_id === user.id
            && stageChain.includes(currentOrder.status)
            && stageChain.indexOf(currentOrder.status) >= stageChain.indexOf(next)) {
            return sendJson(res, 200, { order: orderView(currentOrder, user), duplicatePrevented: true });
          }
          throw error;
        }
        notify(order.customer_id, next === 'delivered' ? 'الكابتن وصل' : 'تحديث حالة الطلب',
          next === 'delivered' ? 'افتح طلبك وادّي الكابتن كود التأكيد المكوّن من 4 أرقام.' : `الحالة الآن: ${domain.orderStageLabel(order.type, next)}`, orderId);
        return sendJson(res, 200, { order: orderView(updated, user) });
      }

      if (method === 'POST' && action === 'purchase') {
        requireRole(user, ['captain']);
        const order = getOrder(orderId);
        if (order.captain_id !== user.id) throw httpError(403, 'هذا الطلب ليس مسندًا إليك');
        if (order.type !== 'purchase') throw httpError(422, 'تسجيل الشراء والفاتورة لطلبات اشتريلي فقط');
        if (order.status !== 'arrived_pickup') throw httpError(409, 'سجّل الوصول لمكان الاستلام أولًا');
        assertCaptainEligibleForOrder(order, one('SELECT * FROM users WHERE id=?', order.customer_id),
          one('SELECT * FROM users WHERE id=?', user.id), { allowExpiredDocumentContinuation: true });
        const actual = domain.money(body.actualPurchaseAmount);
        if (actual === null || actual < 0 || actual > domain.MAX_PURCHASE_EGP) throw httpError(422, `سعر الشراء غير صحيح أو أكبر من الحد المسموح ${domain.MAX_PURCHASE_EGP} جنيهًا`);
        // Real content validation, not a prefix regex: HTML/SVG renamed
        // to .png, javascript:/https URLs and polyglots are rejected and
        // never stored. The UI renders the stored value as an <img>.
        const invoiceImage = body.invoiceData
          ? validateRasterImageDataUrl(String(body.invoiceData), { label: 'صورة الفاتورة' }) : null;
        let substituteText = boundedTextInput(body.substituteText, 500);
        if (substituteText === null) throw httpError(422, 'نص البديل غير صحيح أو طويل جدًا');
        substituteText = substituteText || null;
        const decision = domain.purchaseApprovalDecision({
          purchaseLimit: order.purchase_estimate,
          approvedPurchaseLimit: order.approved_purchase_limit ?? (order.price_approval_status === 'approved' ? order.actual_purchase_amount : null),
          approvedSubstituteText: order.approved_substitute_text ?? (order.price_approval_status === 'approved' ? order.substitute_text : null),
          actualPurchaseAmount: actual, substituteText,
        });
        const needsApproval = decision.needsApproval;
        const updated = tx(() => {
          const changed = run(`UPDATE orders SET actual_purchase_amount=?, invoice_data=?, substitute_text=?, price_approval_status=?, status=?, updated_at=? WHERE id=? AND status='arrived_pickup' AND captain_id=?`,
            actual, needsApproval ? null : (invoiceImage?.dataUrl || null),
            substituteText || order.approved_substitute_text || (order.price_approval_status === 'approved' ? order.substitute_text : null),
            needsApproval ? 'pending' : 'approved',
            needsApproval ? 'awaiting_price_approval' : 'purchased_or_received', nowIso(), orderId, user.id);
          if (!changed.changes) throw httpError(409, 'سجّل الوصول لمكان الاستلام أولًا');
          audit(user.id, 'order', orderId, needsApproval ? 'price_approval_requested' : 'purchase_recorded',
            { actualPurchaseAmount: actual, purchaseLimit: decision.purchaseLimit,
              authorizedLimit: decision.authorizedLimit, overBy: decision.overBy,
              substitute: substituteText, substituteChanged: decision.substituteChanged,
              beforePurchase: needsApproval });
          notify(order.customer_id, needsApproval ? 'موافقة مطلوبة قبل الشراء' : 'تم الشراء',
            needsApproval
              ? `الكابتن لقى السعر ${actual} جنيهًا، وحدك ${decision.authorizedLimit} جنيهًا${decision.overBy > 0 ? `، الفرق ${decision.overBy} جنيهًا` : ''}${substituteText ? `، والبديل المقترح: ${substituteText}` : ''}. وافق قبل ما يشتري أو ارفض.`
              : 'الكابتن اشترى وسجّل السعر النهائي.', orderId);
          return getOrder(orderId);
        });
        return sendJson(res, 200, { order: orderView(updated, user), needsApproval,
          purchaseLimit: decision.purchaseLimit, authorizedLimit: decision.authorizedLimit, overBy: decision.overBy });
      }

      if (method === 'POST' && action === 'price-approval') {
        requireRole(user, ['customer']);
        const order = getOrder(orderId);
        if (order.customer_id !== user.id) throw httpError(403, 'هذا ليس طلبك');
        if (order.type !== 'purchase') throw httpError(422, 'موافقة السعر لطلبات اشتريلي فقط');
        if (order.status !== 'awaiting_price_approval') throw httpError(409, 'لا توجد موافقة سعر معلقة');
        if (typeof body.approved !== 'boolean') throw httpError(422, 'اختر الموافقة أو الرفض بوضوح');
        const approved = body.approved;
        const updated = tx(() => {
          // Approval authorizes the proposed amount/substitute BEFORE the
          // captain buys; it is not itself a completed purchase. The
          // captain returns to arrived_pickup and records the final price
          // within the approved limit. Rejection clears the proposal so
          // it can never enter the customer's total.
          const changed = approved
            ? run(`UPDATE orders SET approved_purchase_limit=actual_purchase_amount,
                   approved_substitute_text=substitute_text,
                   price_approval_status='approved', status='arrived_pickup', updated_at=?
                   WHERE id=? AND status='awaiting_price_approval' AND customer_id=?`, nowIso(), orderId, user.id)
            : run(`UPDATE orders SET actual_purchase_amount=approved_purchase_limit, invoice_data=NULL,
                   substitute_text=approved_substitute_text,
                   price_approval_status=CASE WHEN approved_purchase_limit IS NOT NULL OR approved_substitute_text IS NOT NULL THEN 'approved' ELSE 'rejected' END,
                   status='arrived_pickup', updated_at=?
                   WHERE id=? AND status='awaiting_price_approval' AND customer_id=?`, nowIso(), orderId, user.id);
          if (!changed.changes) throw httpError(409, 'لا توجد موافقة سعر معلقة');
          audit(user.id, 'order', orderId, approved ? 'price_approved' : 'price_rejected',
            { proposedPurchaseAmount: order.actual_purchase_amount, purchaseLimit: order.purchase_estimate,
              overBy: domain.money(Math.max(0, (order.actual_purchase_amount || 0) - Math.max(order.purchase_estimate, order.approved_purchase_limit || 0))),
              substitute: order.substitute_text || null, beforePurchase: true });
          notify(order.captain_id, approved ? 'العميل وافق قبل الشراء' : 'العميل رفض الزيادة أو البديل',
            approved ? `تقدر تشتري لحد ${order.actual_purchase_amount} جنيهًا، وبعدها سجّل السعر النهائي.`
              : 'ما تشتريش بالسعر أو البديل المرفوض.', orderId);
          return getOrder(orderId);
        });
        return sendJson(res, 200, { order: orderView(updated, user) });
      }

      if (method === 'POST' && (action === 'confirm-receipt' || action === 'delivery-code')) {
        requireRole(user, ['customer']);
        rateLimit(req, 'delivery-code', `${user.id}:${orderId}`);
        const requested = body.action === undefined || body.action === null || body.action === '' ? 'display' : body.action;
        if (!['display', 'renew', 'support'].includes(requested)) throw httpError(422, 'إجراء كود التأكيد غير صحيح', 'delivery_code_action_invalid');
        if (requested === 'support' && body.reason !== undefined && body.reason !== null
          && (typeof body.reason !== 'string' || body.reason.trim().length > 2000))
          throw httpError(422, 'اكتب سبب طلب مراجعة الدعم باختصار', 'delivery_code_support_reason_invalid');
        const preOrder = getOrder(orderId);
        if (preOrder.customer_id !== user.id) throw httpError(403, 'هذا ليس طلبك');
        if (preOrder.status === 'completed') return sendJson(res, 200, { order: orderView(preOrder, user), deliveryConfirmation: deliveryConfirmationView(preOrder, user) });
        if (preOrder.status === 'disputed') {
          const error = httpError(409, 'الكود متوقف أثناء مراجعة الدعم للنزاع'); error.code = 'delivery_code_frozen'; throw error;
        }
        if (preOrder.status !== 'delivered') throw httpError(409, 'كود التأكيد يظهر بعد وصول الكابتن');
        const preCaptain = one('SELECT * FROM users WHERE id=?', preOrder.captain_id);
        if (isProhibitedMotorcycleRide(preOrder, user, preCaptain)) {
          tx(() => {
            recordSafetyViolation(preCaptain, preOrder, 'prohibited_motorcycle_completion_attempt');
            freezeDeliveryCode(orderId, user.id, 'waslny_safety');
            run("UPDATE orders SET pre_dispute_status='delivered', status='disputed', updated_at=? WHERE id=?", nowIso(), orderId);
          });
          throw httpError(403, domain.WASLNY_SAFETY_REASON);
        }
        if (requested !== 'support') requireDeliveryCodeSecret();
        if (requested === 'support') {
          rateLimit(req, 'complaint', `${user.id}:${orderId}`);
          const result = tx(() => {
            const order = getOrder(orderId);
            if (order.status !== 'delivered') throw httpError(409, 'لا يمكن فتح مراجعة دعم الآن');
            freezeDeliveryCode(orderId, user.id, 'owner_support_exception');
            run("UPDATE orders SET pre_dispute_status='delivered', status='disputed', updated_at=? WHERE id=?", nowIso(), orderId);
            const complaintId = id('cmp');
            run('INSERT INTO complaints(id,order_id,reporter_id,against_id,category,details,status,sla_due_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
              complaintId, orderId, user.id, order.captain_id, 'dispute',
              (typeof body.reason === 'string' && body.reason.trim()) || 'طلب مراجعة دعم لإتمام التسليم بدون كود', 'open',
              new Date(Date.now() + domain.COMPLAINT_SLA_HOURS * 3600000).toISOString(), nowIso(), nowIso());
            createTrustIncidentFromComplaint(one('SELECT * FROM complaints WHERE id=?', complaintId));
            audit(user.id, 'order', orderId, 'delivery_code_support_exception', { complaintId });
            notify(order.captain_id, 'مراجعة دعم على التسليم', 'توقف كود التأكيد مؤقتًا لمراجعة الدعم.', orderId);
            return { order: getOrder(orderId), complaintId };
          });
          return sendJson(res, 200, { order: orderView(result.order, user), complaintId: result.complaintId, supportReview: true });
        }
        const result = tx(() => {
          const order = getOrder(orderId);
          if (order.customer_id !== user.id || order.status !== 'delivered') throw httpError(409, 'كود التأكيد بيظهر بعد الوصول؛ حدّث الطلب وجرّب تاني');
          let row = expireDeliveryCode(latestDeliveryCode(orderId));
          if (row?.status === 'locked') {
            const error = httpError(423, 'الكود اتقفل بعد محاولات كتير. اطلب مراجعة الدعم من الطلب.');
            error.code = 'delivery_code_locked'; throw error;
          }
          if (requested === 'display' && row?.status === 'active') {
            const existing = decryptDeliveryCode(row.code_ciphertext);
            if (existing) {
              audit(user.id, 'order', orderId, 'delivery_code_displayed', { renewed: false });
              return { order, code: existing, row };
            }
          }
          const created = createDeliveryCode(order, user.id, requested === 'renew' ? 'owner_renewal' : 'owner_display');
          audit(user.id, 'order', orderId, 'delivery_code_displayed', { renewed: true });
          return { order, code: created.code, row: created.row };
        });
        return sendJson(res, 200, {
          order: orderView(result.order, user),
          deliveryCode: result.code,
          deliveryConfirmation: { ...deliveryConfirmationView(result.order, user), expiresAt: result.row.expires_at },
        });
      }

      if (method === 'POST' && action === 'delivery-code-verify') {
        requireRole(user, ['captain']);
        rateLimit(req, 'delivery-code-verify', `${user.id}:${orderId}`);
        const submitted = typeof body.code === 'string' ? body.code.trim() : '';
        if (!/^\d{4}$/.test(submitted)) throw httpError(422, 'اكتب كود التأكيد المكوّن من 4 أرقام', 'delivery_code_format_invalid');
        const preOrder = getOrder(orderId);
        if (preOrder.captain_id !== user.id) throw httpError(403, 'هذا الطلب ليس مسندًا إليك');
        if (preOrder.status === 'completed') {
          const repaired = tx(() => repairCompletedOrderFinancials(getOrder(orderId), user.id));
          return sendJson(res, 200, { order: orderView(repaired, user), alreadyCompleted: true, duplicatePrevented: true });
        }
        assertIncidentOpen('money');
        requireDeliveryCodeSecret();
        const rideCustomer = one('SELECT * FROM users WHERE id=?', preOrder.customer_id);
        if (isProhibitedMotorcycleRide(preOrder, rideCustomer, user)) {
          tx(() => {
            recordSafetyViolation(user, preOrder, 'prohibited_motorcycle_completion_attempt');
            freezeDeliveryCode(orderId, user.id, 'waslny_safety');
            run("UPDATE orders SET pre_dispute_status=?, status='disputed', updated_at=? WHERE id=?", preOrder.status, nowIso(), orderId);
          });
          throw httpError(403, domain.WASLNY_SAFETY_REASON);
        }
        let failure = null;
        const updated = tx(() => {
          const order = getOrder(orderId);
          if (order.captain_id !== user.id) throw httpError(403, 'هذا الطلب ليس مسندًا إليك');
          // Re-verify contract (Worker parity): a repeat verify on a
          // completed order — including losing a concurrent-completion
          // race — repairs any missing ledger from trusted stored sources
          // and answers 200 alreadyCompleted/duplicatePrevented, never a
          // second completion, fee, or notification set.
          if (order.status === 'completed') {
            return { order: repairCompletedOrderFinancials(order, user.id), alreadyCompleted: true };
          }
          if (order.status === 'disputed' || order.status === 'cancelled') {
            const error = httpError(409, 'الكود متوقف لأن الطلب في نزاع أو ملغي'); error.code = 'delivery_code_frozen'; throw error;
          }
          if (order.status !== 'delivered') throw httpError(409, 'الكود يتأكد بعد الوصول فقط');
          const row = expireDeliveryCode(latestDeliveryCode(orderId));
          if (!row || row.status === 'expired' || row.status === 'superseded' || row.status === 'consumed') {
            const error = httpError(410, 'الكود انتهى أو اتبدل. اطلب من العميل يعرض كودًا جديدًا.'); error.code = 'delivery_code_expired'; throw error;
          }
          if (row.status === 'locked') {
            const error = httpError(423, 'الكود اتقفل ومراجعة الدعم مطلوبة.'); error.code = 'delivery_code_locked'; throw error;
          }
          if (row.status !== 'active') {
            const error = httpError(409, 'الكود متوقف مؤقتًا.'); error.code = 'delivery_code_frozen'; throw error;
          }
          const actual = Buffer.from(deliveryCodeHash(orderId, row.code_salt, submitted, row.hash_algo), 'hex');
          const expected = Buffer.from(row.code_hash, 'hex');
          const matches = actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
          if (!matches) {
            const attempts = row.attempts + 1;
            const locked = attempts >= row.max_attempts;
            run(`UPDATE delivery_confirmation_codes SET attempts=?, status=?, locked_at=?, updated_at=? WHERE id=? AND status='active'`,
              attempts, locked ? 'locked' : 'active', locked ? nowIso() : null, nowIso(), row.id);
            audit(user.id, 'order', orderId, locked ? 'delivery_code_locked' : 'delivery_code_rejected', { attempts, attemptsRemaining: Math.max(0, row.max_attempts - attempts) });
            if (locked) notify(order.customer_id, 'كود التأكيد اتقفل', 'اطلب مراجعة الدعم من الطلب لإتمام التسليم.', orderId);
            failure = { attemptsRemaining: Math.max(0, row.max_attempts - attempts), locked };
            return null;
          }
          const consumed = run(`UPDATE delivery_confirmation_codes SET status='consumed', consumed_at=?, updated_at=?
            WHERE id=? AND status='active' AND attempts<? AND expires_at>?`, nowIso(), nowIso(), row.id, row.max_attempts, nowIso());
          if (!consumed.changes) throw httpError(409, 'الكود لم يعد متاحًا');
          audit(user.id, 'order', orderId, 'delivery_code_verified', { attempts: row.attempts });
          return { order: completeOrderWithDeliveryCode(order, user.id), alreadyCompleted: false };
        });
        if (failure) {
          const error = httpError(failure.locked ? 423 : 422,
            failure.locked ? 'الكود اتقفل بعد 5 محاولات. مراجعة الدعم مطلوبة.' : `الكود غير صحيح. باقي ${failure.attemptsRemaining} محاولة.`);
          error.code = failure.locked ? 'delivery_code_locked' : 'delivery_code_invalid';
          error.attemptsRemaining = failure.attemptsRemaining;
          error.deliveryConfirmation = { required: true, status: failure.locked ? 'locked' : 'active', attemptsRemaining: failure.attemptsRemaining, locked: failure.locked, supportReview: failure.locked };
          throw error;
        }
        return sendJson(res, 200, {
          order: orderView(updated.order, user),
          alreadyCompleted: updated.alreadyCompleted,
          duplicatePrevented: updated.alreadyCompleted,
        });
      }

      if (method === 'POST' && action === 'cancel') {
        requireRole(user, SWITCHABLE_ROLES);
        rateLimit(req, 'order-cancel', user.id);
        const cancellation = cancellationInput(body);
        const updated = tx(() => {
          const order = getOrder(orderId);
          const isParty = order.customer_id === user.id || order.captain_id === user.id;
          if (!isParty && !hasCap(user, 'orders.manage')) {
            throw httpError(403, 'لا يمكنك إلغاء هذا الطلب', 'order_cancel_forbidden');
          }
          // Assigned captain cancelling before execution started
          // reopens the order for new offers: assignment and the fee
          // snapshot clear atomically, the accepted offer closes as
          // captain_cancelled (he cannot re-offer on it), the reason
          // stays in the internal audit only, and the customer is told
          // we are finding another captain — never the individual
          // reason, and no fee/points/penalty is decided here.
          if (order.captain_id === user.id && order.customer_id !== user.id
            && domain.orderTransitionAllowed('captain_reopen', order.status)) {
            const stamp = nowIso();
            const changed = run(`UPDATE orders SET status='published', captain_id=NULL,
              final_fare=NULL, standard_platform_fee=NULL, assignment_token=NULL,
              promised_minutes=NULL, updated_at=?
              WHERE id=? AND status=? AND captain_id=?`,
              stamp, orderId, order.status, user.id);
            if (!changed.changes) throw httpError(409, 'حالة الطلب اتغيرت؛ حدّث الصفحة وحاول تاني', 'order_status_changed');
            run("UPDATE offers SET status='captain_cancelled', updated_at=? WHERE order_id=? AND captain_id=? AND status='accepted'",
              stamp, orderId, user.id);
            freezeDeliveryCode(orderId, user.id, 'captain_cancelled_reopened');
            audit(user.id, 'order', orderId, 'captain_cancelled_reopened', {
              reason: cancellation.reason, category: cancellation.category,
              previousStatus: order.status,
            });
            const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
            const reopens = one(`SELECT COUNT(*) c FROM audit_log
              WHERE actor_id=? AND action='captain_cancelled_reopened' AND created_at>=?`,
              user.id, dayAgo).c;
            if (reopens >= 4) {
              recordFraudSignal({ userId: user.id, type: 'cancellation_burst',
                severity: 'medium',
                details: { captainReopens24h: reopens, previousStatus: order.status },
                flagReason: 'cancellation_burst_review', orderId });
            }
            notify(order.customer_id, 'بندور على كابتن تاني',
              'الكابتن اللي اخترته مش هيقدر يكمل. طلبك رجع مفتوح لعروض كباتن تانيين، ومفيش سبب مرفق.', orderId);
            return getOrder(orderId);
          }
          if (order.captain_id === user.id && order.customer_id !== user.id
            && !domain.CUSTOMER_DECISION_STATUSES.includes(order.status)) {
            throw httpError(409, 'الطلب بدأ خلاص. كلم الدعم.', 'captain_cancel_started');
          }
          if (!domain.orderTransitionAllowed('party_cancel', order.status)) {
            throw httpError(409, order.status === 'disputed'
              ? 'الطلب في نزاع مفتوح؛ الإدارة تقرر استكماله أو إلغاءه بعد المراجعة'
              : 'لا يمكن الإلغاء في هذه المرحلة؛ افتح نزاعًا عند الحاجة');
          }
          const stamp = nowIso();
          const pendingCaptainIds = all(
            "SELECT DISTINCT captain_id FROM offers WHERE order_id=? AND status='pending'", orderId,
          ).map((row) => row.captain_id);
          const changed = run(`UPDATE orders SET status='cancelled', cancelled_by=?,
              cancellation_token=?, cancellation_reason=?, cancellation_category=?,
              cancelled_at=?, updated_at=?
            WHERE id=? AND status=?`,
            user.id, id('can'), cancellation.reason, cancellation.category, stamp, stamp,
            orderId, order.status);
          if (!changed.changes) throw httpError(409, 'حالة الطلب اتغيرت؛ حدّث الصفحة وحاول تاني', 'order_status_changed');
          run("UPDATE offers SET status='rejected', updated_at=? WHERE order_id=? AND status='pending'", stamp, orderId);
          freezeDeliveryCode(orderId, user.id, 'order_cancelled');
          audit(user.id, 'order', orderId, 'cancelled', {
            reason: cancellation.reason, category: cancellation.category,
            previousStatus: order.status, cancelledByRole: user.role,
          });
          // Stage-aware burst review: many self-cancellations in a day,
          // or several after a captain was already assigned, go to a
          // human. Cancellation alone still creates no trust incident
          // or automatic penalty.
          if (isParty) {
            const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
            const burst = one(`SELECT COUNT(*) c,
              SUM(CASE WHEN captain_id IS NOT NULL THEN 1 ELSE 0 END) late
              FROM orders WHERE cancelled_by=? AND status='cancelled' AND cancelled_at>=?`,
              user.id, dayAgo);
            if (burst.c >= 8 || (burst.late || 0) >= 4) {
              recordFraudSignal({ userId: user.id, type: 'cancellation_burst',
                severity: 'medium',
                details: { cancellations24h: burst.c, lateCancellations24h: burst.late || 0,
                  previousStatus: order.status },
                flagReason: 'cancellation_burst_review', orderId });
            }
          }
          // Notify the other party (and captains whose pending offers were
          // just rejected) in the same transaction/outbox. Cancellation
          // alone creates no trust incident or automatic penalty.
          const actorLabel = !isParty ? 'الإدارة'
            : user.id === order.customer_id ? 'العميل' : 'الكابتن';
          const recipients = [...new Set([
            order.customer_id, order.captain_id, ...pendingCaptainIds,
          ].filter((recipientId) => recipientId && recipientId !== user.id))];
          for (const recipientId of recipients) {
            notify(recipientId, 'اتلغى الطلب',
              isParty ? `${actorLabel} لغى الطلب، ومفيش سبب مرفق.`
              : `${actorLabel} لغى الطلب. السبب: ${cancellation.reason}`, orderId);
          }
          return getOrder(orderId);
        });
        return sendJson(res, 200, { order: orderView(updated, user) });
      }

      if (method === 'POST' && action === 'dispute') {
        requireRole(user, ['customer', 'captain']);
        const disputeReason = typeof body.reason === 'string' ? body.reason.trim().replace(/\s+/g, ' ') : '';
        if (disputeReason.length < 3 || disputeReason.length > 500) {
          throw httpError(422, 'اكتب سبب النزاع باختصار', 'dispute_reason_required');
        }
        if (body.category !== undefined && body.category !== null && body.category !== ''
          && !domain.TRUST_INCIDENT_TYPES.includes(body.category))
          throw httpError(422, 'تصنيف النزاع غير صحيح', 'dispute_category_invalid');
        const order = getOrder(orderId);
        if (order.customer_id !== user.id && order.captain_id !== user.id) throw httpError(403, 'لست طرفًا في هذا الطلب');
        rateLimit(req, 'complaint', `${user.id}:${orderId}`);
        // One transaction: order transition + code freeze + complaint
        // (category always 'dispute'; the detailed type only classifies
        // the trust incident) + incident. Any failure rolls all back, so
        // a disputed order never exists without its complaint file.
        const result = tx(() => {
          const fresh = getOrder(orderId);
          if (fresh.customer_id !== user.id && fresh.captain_id !== user.id) throw httpError(403, 'لست طرفًا في هذا الطلب');
          if (!domain.orderTransitionAllowed('dispute', fresh.status)) throw httpError(409, 'لا يمكن فتح نزاع على طلب منتهي أو متنازع عليه بالفعل');
          const moved = run("UPDATE orders SET pre_dispute_status=?, status='disputed', updated_at=? WHERE id=? AND status=?",
            fresh.status, nowIso(), orderId, fresh.status);
          if (!moved.changes) throw httpError(409, 'حالة الطلب اتغيرت؛ حدّث الصفحة وحاول تاني', 'order_status_changed');
          audit(user.id, 'order', orderId, `status:${fresh.status}->disputed`, { reason: disputeReason });
          freezeDeliveryCode(orderId, user.id, 'order_disputed');
          const disputeComplaintId = id('cmp');
          run('INSERT INTO complaints(id,order_id,reporter_id,against_id,category,details,status,sla_due_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)', disputeComplaintId, orderId, user.id,
            user.id === fresh.customer_id ? fresh.captain_id : fresh.customer_id,
            'dispute', disputeReason, 'open', new Date(Date.now()+domain.COMPLAINT_SLA_HOURS*3600000).toISOString(), nowIso(), nowIso());
          const incident = createTrustIncidentFromComplaint(
            one('SELECT * FROM complaints WHERE id=?', disputeComplaintId),
            domain.TRUST_INCIDENT_TYPES.includes(body.category) ? body.category : null);
          return { order: getOrder(orderId), complaintId: disputeComplaintId, trustIncidentId: incident?.id || null };
        });
        return sendJson(res, 200, { order: orderView(result.order, user), complaintId: result.complaintId, trustIncidentId: result.trustIncidentId });
      }

      if (method === 'POST' && action === 'rating') {
        requireRole(user, ['customer', 'captain']);
        const order = getOrder(orderId);
        if (order.customer_id !== user.id && order.captain_id !== user.id) throw httpError(403, 'لست طرفًا في هذا الطلب');
        if (order.status !== 'completed') throw httpError(409, 'التقييم بعد اكتمال الطلب فقط');
        const ratingWindowEndsAt = domain.ratingDeadline(order.completed_at || order.updated_at || order.created_at);
        if (!ratingWindowEndsAt || Date.now() >= new Date(ratingWindowEndsAt).getTime()) {
          const error = httpError(409, 'انتهت مدة التقييم بعد 7 أيام من اكتمال الطلب');
          error.code = 'rating_window_closed';
          throw error;
        }
        const rating = domain.validateRatingInput(body);
        if (!rating.ok) throw httpError(422, rating.errors[0]);
        const rateeId = user.id === order.customer_id ? order.captain_id : order.customer_id;
        if (!rateeId || rateeId === user.id) throw httpError(409, 'لا يوجد طرف آخر لتقييمه في هذا الطلب');
        try {
          run('INSERT INTO ratings VALUES(?,?,?,?,?,?,?,?)', id('rat'), orderId, user.id, rateeId, rating.stars,
            JSON.stringify(rating.tags), rating.comment, nowIso());
        } catch (error) {
          if (/unique|constraint/i.test(String(error?.message || error))) throw httpError(409, 'قيّمت هذا الطلب بالفعل');
          throw error;
        }
        // A revealed pair must not stay stale in the 60s public ranking
        // cache; the first blind rating also invalidates harmlessly.
        rankingsCache.captains = null; rankingsCache.customers = null;
        // Collusion pattern for human review: a long all-5-star history
        // between the same pair, or one rater supplying almost all of
        // the ratee's ratings. Repeat weighting already discounts the
        // score; this never changes trust by itself.
        const pair = one(`SELECT COUNT(*) c,
          SUM(CASE WHEN stars=5 THEN 1 ELSE 0 END) five FROM ratings
          WHERE (rater_id=? AND ratee_id=?) OR (rater_id=? AND ratee_id=?)`,
          user.id, rateeId, rateeId, user.id);
        const concentrated = one(`SELECT COUNT(*) total,
          SUM(CASE WHEN rater_id=? THEN 1 ELSE 0 END) from_rater
          FROM ratings WHERE ratee_id=?`, user.id, rateeId);
        if ((pair.c >= 6 && pair.five === pair.c)
          || (rating.stars === 5 && concentrated.total >= 5
            && concentrated.from_rater / concentrated.total >= 0.8)) {
          recordFraudSignal({ userId: rateeId, relatedUserId: user.id,
            type: 'rating_collusion_pattern',
            hashValue: [user.id, rateeId].sort().join(':'), severity: 'medium',
            details: { pairRatings: pair.c, pairFiveStar: pair.five,
              rateeRatings: concentrated.total, fromThisRater: concentrated.from_rater },
            flagReason: 'rating_collusion_review', orderId });
        }
        // Blind until both parties rate or the window ends: no notification,
        // no stars/comment/tags in audit metadata, and no automatic penalty.
        audit(user.id, 'rating', orderId, 'created', { rateeId, commentFiltered: Boolean(rating.commentFiltered) });
        return sendJson(res, 201, { ok: true, myRatingSubmitted: true, ratingWindowEndsAt,
          commentFiltered: Boolean(rating.commentFiltered) });
      }

      if (method === 'POST' && action === 'complaint') {
        requireRole(user, ['customer', 'captain']);
        const order = getOrder(orderId);
        if (order.customer_id !== user.id && order.captain_id !== user.id) throw httpError(403, 'لست طرفًا في هذا الطلب');
        rateLimit(req, 'complaint', `${user.id}:${orderId}`);
        const category = body.category === undefined || body.category === null || body.category === ''
          ? 'other' : typeof body.category === 'string' ? body.category.trim().toLowerCase() : '';
        // 'dispute' is not a complaint category here (M-10): an open
        // dispute-category complaint would occupy the one-open-dispute
        // slot without moving the order to disputed or freezing its
        // code, blocking the real dispute path later.
        if (category === 'dispute') throw httpError(422, 'افتح نزاعًا من زر النزاع في الطلب بدل تصنيف الشكوى كنزاع', 'complaint_dispute_use_dispute_endpoint');
        if (![...domain.TRUST_INCIDENT_TYPES, 'general','price','behavior','quality'].includes(category)) throw httpError(422, 'نوع المشكلة غير صحيح');
        const details = typeof body.details === 'string' ? body.details.trim() : '';
        if (details.length < 3 || details.length > 2000) throw httpError(422, 'احكي المشكلة باختصار', 'complaint_details_invalid');
        const complaintId = id('cmp');
        const incident = tx(() => {
          run('INSERT INTO complaints(id,order_id,reporter_id,against_id,category,details,status,sla_due_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)', complaintId, orderId, user.id,
            user.id === order.customer_id ? order.captain_id : order.customer_id,
            category, details, 'open', new Date(Date.now()+domain.COMPLAINT_SLA_HOURS*3600000).toISOString(), nowIso(), nowIso());
          const created = createTrustIncidentFromComplaint(one('SELECT * FROM complaints WHERE id=?', complaintId));
          audit(user.id, 'complaint', complaintId, 'created', { orderId, category, trustIncidentId: created?.id || null });
          return created;
        });
        const heldRow = category === 'safety' && incident
          ? one('SELECT order_suspended_until, suspension_reason FROM users WHERE id=?', incident.user_id) : null;
        const heldNow = heldRow?.order_suspended_until && new Date(heldRow.order_suspended_until) > new Date()
          && heldRow.suspension_reason === SAFETY_HOLD_REASON;
        return sendJson(res, 201, { complaintId, trustIncidentId: incident?.id || null, message: category === 'safety'
          ? (heldNow ? 'وصل بلاغ السلامة. الطرف التاني موقوف احتياطيًا عن الطلبات الجديدة لحد مراجعة الإدارة، من غير أثر على الثقة قبل الإثبات.'
            : 'وصل بلاغ السلامة للإدارة للمراجعة، من غير أثر على الثقة قبل الإثبات.')
          : 'وصلت الشكوى للإدارة. لا تؤثر في الثقة إلا إذا ثبتت بعد المراجعة.' });
      }
    }

    if (method === 'GET' && pathname === '/api/captain/points') {
      requireRole(user, ['captain']);
      tx(() => expirePointPurchases());
      return sendJson(res, 200, {
        points: pointState(user.id),
        purchases: all('SELECT * FROM point_purchases WHERE captain_id=? ORDER BY created_at DESC', user.id).map(purchaseView),
        ledger: all('SELECT * FROM ledger WHERE user_id=? ORDER BY created_at DESC LIMIT 100', user.id),
      });
    }
    if (method === 'POST' && pathname === '/api/captain/points/purchase') {
      requireRole(user, ['captain']);
      rateLimit(req, 'point-purchase', user.id);
      // Strict JSON types: [2], true and "2" must never coerce into a
      // quantity the captain did not actually confirm.
      const points = body.points === undefined ? 1 : body.points;
      if (typeof points !== 'number' || !Number.isInteger(points) || points < 1 || points > 100) {
        throw httpError(422, 'عدد النقاط من 1 إلى 100', 'points_invalid');
      }
      const amount = points * domain.EXTRA_NEGOTIATION_PRICE;
      const rawIdempotencyKey = req.headers['idempotency-key'] || body.idempotencyKey;
      const idempotencyKey = typeof rawIdempotencyKey === 'string' ? rawIdempotencyKey.trim() : '';
      if (!/^[A-Za-z0-9._:-]{8,160}$/.test(idempotencyKey)) {
        throw httpError(422, 'مفتاح عدم التكرار مطلوب لشراء النقاط', 'idempotency_key_required');
      }
      const rawPaymentReference = body.paymentReference || body.transferReference;
      if (rawPaymentReference !== undefined && rawPaymentReference !== null
        && rawPaymentReference !== '' && typeof rawPaymentReference !== 'string') {
        throw httpError(422, 'مرجع التحويل غير صحيح', 'transfer_reference_invalid');
      }
      const paymentReference = cleanPurchaseReference(rawPaymentReference);
      if (paymentReference && looksLikeCardSecret(paymentReference)) {
        throw httpError(422, 'متكتبش رقم الكارت ولا رمزه. اكتب رقم عملية التحويل بس.', 'card_data_forbidden');
      }
      if (paymentReference && !validPurchaseReference(paymentReference)) {
        throw httpError(422, 'مرجع التحويل غير صحيح', 'transfer_reference_invalid');
      }
      // Amount lock: the total the captain saw is the total that may be
      // created. A price change since the screen loaded stops the
      // purchase instead of silently creating it at another amount.
      const expectedAmount = body.expectedAmount === undefined || body.expectedAmount === null
        ? null : body.expectedAmount;
      if (expectedAmount !== null
        && (typeof expectedAmount !== 'number' || !Number.isFinite(expectedAmount))) {
        throw httpError(422, 'المبلغ غير صحيح', 'expected_amount_invalid');
      }
      const existing = one('SELECT * FROM point_purchases WHERE idempotency_key=?', idempotencyKey);
      if (existing) {
        if (existing.captain_id !== user.id || existing.points !== points
          || (expectedAmount !== null && expectedAmount !== existing.amount)
          || (paymentReference && cleanPurchaseReference(existing.payment_reference) !== paymentReference)) {
          throw httpError(409, 'مفتاح عدم التكرار مستخدم لطلب مختلف', 'idempotency_key_conflict');
        }
        tx(() => expirePointPurchases(existing.id));
        return sendJson(res, 200, { purchase: purchaseView(one('SELECT * FROM point_purchases WHERE id=?', existing.id)), duplicatePrevented: true, message: 'طلب الشراء مسجل بالفعل.' });
      }
      if (expectedAmount !== null && expectedAmount !== amount) {
        throw httpError(409, 'المبلغ اتغير عن اللي شفته. راجع الإجمالي وأكّد من جديد.', 'amount_changed');
      }
      assertIncidentOpen('money');
      const purchaseId = id('pay');
      const payment = providerAdapters.status.payment;
      // Credentials without a checkout adapter cannot create a provider
      // checkout, so the purchase waits for manual review, not a gateway.
      const providerStatus = payment.checkoutAvailable ? 'pending_provider' : 'pending_manual_review';
      const stamp = nowIso();
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      tx(() => {
        run(`INSERT INTO point_purchases
          (id,captain_id,points,amount,status,payment_reference,provider,provider_status,currency,idempotency_key,expires_at,created_at,updated_at)
          VALUES(?,?,?,?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?)`,
          purchaseId, user.id, points, amount, paymentReference || null,
          payment.checkoutAvailable ? payment.provider : null,
          providerStatus, payment.currency, idempotencyKey, expiresAt, stamp, stamp);
        audit(user.id, 'point_purchase', purchaseId, 'created_pending_payment', { points, amount, provider: payment.provider, credentialsConfigured: payment.credentialsConfigured, adapterImplemented: payment.adapterImplemented, checkoutAvailable: payment.checkoutAvailable, providerStatus, expiresAt });
      });
      return sendJson(res, 201, { purchase: purchaseView(one('SELECT * FROM point_purchases WHERE id=?', purchaseId)),
        message: payment.checkoutAvailable ? 'تم إنشاء طلب الشراء بانتظار تأكيد بوابة الدفع.'
          : 'تم تسجيل طلب شراء النقاط. ستُضاف النقاط بعد تأكيد الدفع أو مراجعة الإدارة.' });
    }

    const captainProfile = pathname.match(/^\/api\/captains\/([^/]+)\/profile$/);
    if (method === 'GET' && captainProfile) {
      rateLimit(req, 'public-captain-profile', user?.id || '');
      let captainId = captainProfile[1];
      try { captainId = decodeURIComponent(captainId); } catch { /* malformed id simply matches nobody */ }
      const captain = one('SELECT * FROM users WHERE id=?', captainId);
      if (!captain || captain.status !== 'active' || captain.deleted_at || captain.closed_at
        || !hasGrantedRole(captain, 'captain')) {
        throw httpError(404, 'الكابتن غير موجود', 'captain_not_found');
      }
      return sendJson(res, 200, { captain: publicCaptainProfile(captain) });
    }
    if (method === 'GET' && pathname === '/api/rankings/captains') {
      rateLimit(req, 'public-rankings', user?.id || '');
      if (rankingsCache.captains && Date.now() - rankingsCache.captains.at < 60000) {
        return sendJson(res, 200, rankingsCache.captains.payload);
      }
      const rows = all(`WITH per_counterparty AS (
          SELECT captain_id, customer_id, COUNT(*) c FROM orders
          WHERE status='completed' AND captain_id IS NOT NULL GROUP BY captain_id, customer_id),
        eff AS (SELECT captain_id,
            SUM(MIN(c,3) + MAX(c-3,0)*0.25) effective, SUM(c) completed
          FROM per_counterparty GROUP BY captain_id)
        SELECT u.* FROM users u JOIN eff ON eff.captain_id=u.id
        WHERE u.status='active' AND eff.effective>=?
          AND (u.role='captain' OR (u.multi_role_enabled=1 AND (u.granted_roles LIKE '%"captain"%' AND (CASE WHEN u.granted_role_expiries IS NULL THEN 1 WHEN NOT json_valid(u.granted_role_expiries) OR json_type(u.granted_role_expiries)<>'object' THEN 0 WHEN json_type(u.granted_role_expiries,'$.captain') IS NULL THEN 1 WHEN json_type(u.granted_role_expiries,'$.captain')<>'text' THEN 0 WHEN strftime('%Y-%m-%dT%H:%M:%fZ',json_extract(u.granted_role_expiries,'$.captain')) > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1)))
          AND (u.order_suspended_until IS NULL OR u.order_suspended_until<=?)
          AND (u.trust_order_suspended_until IS NULL OR u.trust_order_suspended_until<=?)
        ORDER BY eff.effective DESC, eff.completed DESC, u.id ASC LIMIT 300`,
        domain.RANKING_MIN_COMPLETED, nowIso(), nowIso());
      const statsByKey = userStatsBatch(rows.map((row) => ({ user: row, role: 'captain' })));
      const captains = rows.map((row) => {
        const stats = statsByKey.get(`${row.id}|captain`);
        return { id: row.id, name: row.name, stats: domain.publicTrustStats(stats),
          trust: trustForUser({ ...row, role: 'captain' }, stats),
          effectiveCompletedOrders: stats.effectiveCompletedOrders,
          rankingScore: domain.captainScore(stats),
          rankingEligible: (stats.effectiveCompletedOrders ?? stats.completedOrders) >= domain.RANKING_MIN_COMPLETED };
      }).filter((c) => c.rankingEligible)
        .sort(domain.compareCaptainRanking).slice(0, 100).map(domain.publicCaptainRanking);
      const payload = { captains, minimumCompletedOrders: domain.RANKING_MIN_COMPLETED, minimumEffectiveCompletedOrders: domain.RANKING_MIN_COMPLETED };
      rankingsCache.captains = { at: Date.now(), payload };
      return sendJson(res, 200, payload);
    }
    if (method === 'GET' && pathname === '/api/rankings/customers') {
      rateLimit(req, 'public-rankings', user?.id || '');
      if (rankingsCache.customers && Date.now() - rankingsCache.customers.at < 60000) {
        return sendJson(res, 200, rankingsCache.customers.payload);
      }
      const rows = all(`SELECT u.* FROM users u
        JOIN (SELECT customer_id, COUNT(*) completed FROM orders
          WHERE status='completed' GROUP BY customer_id) done ON done.customer_id=u.id
        WHERE u.role='customer' AND u.status='active' AND done.completed>=?
        ORDER BY done.completed DESC, u.id ASC LIMIT 300`, domain.TRUST_NEW_COMPLETED);
      const statsByKey = userStatsBatch(rows.map((row) => ({ user: row, role: 'customer' })));
      const customers = rows.map((row) => {
        const stats = statsByKey.get(`${row.id}|customer`);
        const trust = trustForUser({ ...row, role: 'customer' }, stats);
        return domain.publicCustomerRanking({ id: row.id, name: row.name,
          stats: domain.publicTrustStats(stats), trust,
          activityRank: domain.activityRank(stats, 'customer'), rankingScore: trust.score });
      }).filter((c) => c.stats.customerCompletedOrders >= domain.TRUST_NEW_COMPLETED && c.trust.score !== null)
        .sort((a, b) => b.rankingScore - a.rankingScore || (a.id < b.id ? -1 : 1)).slice(0, 100);
      const payload = { customers, minimumCompletedOrders: domain.TRUST_NEW_COMPLETED };
      rankingsCache.customers = { at: Date.now(), payload };
      return sendJson(res, 200, payload);
    }
    if (method === 'GET' && pathname === '/api/places/search') {
      requireRole(user, SWITCHABLE_ROLES);
      rateLimit(req, 'places', user.id);
      const q = String(url.searchParams.get('q') || '').trim();
      if (q.length < 2 || q.length > 120) throw httpError(422, 'اكتب اسم المكان');
      const biasLat = url.searchParams.get('lat'); const biasLng = url.searchParams.get('lng');
      const bias = domain.validatePin({ biasLat, biasLng, biasPinConfirmed: true }, 'bias', 'موقع البحث', []);
      const cacheKey = searchCacheKey(user.id, q, bias);
      const cachedSearch = nominatimCacheGet(cacheKey, NOMINATIM_SEARCH_CACHE_MS);
      if (cachedSearch) return sendJson(res, 200, { ...withSearchDistances(cachedSearch, bias), cached: true });
      if (!claimNominatimGate()) return sendJson(res, 200, { places: [], cached: false, fallback: 'manual', fallbackReason: 'rate_limited', attribution: '© OpenStreetMap contributors' });
      const params = new URLSearchParams({ format: 'jsonv2', limit: '6', 'accept-language': 'ar', countrycodes: 'eg', q });
      if (bias.lat !== null) {
        // C-19: upstream sees only the 2-decimal bias cell, never the
        // exact GPS fix, in the viewbox.
        const biasLat = Math.round(bias.lat * 100) / 100;
        const biasLng = Math.round(bias.lng * 100) / 100;
        params.set('viewbox', `${biasLng - 0.35},${biasLat + 0.35},${biasLng + 0.35},${biasLat - 0.35}`);
      }
      // Public OpenStreetMap fallback; no paid key and no invented places. Manual entry remains available.
      const response = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
        headers: { 'User-Agent': 'CaptainIngobia/0.1 (https://ingobia.pages.dev)' },
        signal: AbortSignal.timeout(6000),
      }).catch(() => null);
      if (!response || !response.ok) return sendJson(res, 200, { places: [], cached: false, fallback: 'manual', fallbackReason: 'place_search_unavailable' });
      // Chaos: a malformed/partial upstream body is "unavailable", never a
      // 500 and never a silently wrong coordinate sent to a captain.
      const rawPlaces = await response.json().catch(() => null);
      if (!Array.isArray(rawPlaces)) return sendJson(res, 200, { places: [], cached: false, fallback: 'manual', fallbackReason: 'place_search_unavailable' });
      const seen = new Set();
      const places = rawPlaces.map((place) => ({
        name: typeof place?.display_name === 'string' ? place.display_name : '',
        shortName: String(place?.display_name || '').split(',')[0].trim(),
        lat: Number(place?.lat), lng: Number(place?.lon), provider: 'OpenStreetMap',
      })).filter((place) => {
        const key = `${place.name}|${place.lat}|${place.lng}`;
        if (!place.name || !Number.isFinite(place.lat) || !Number.isFinite(place.lng)
          || place.lat < -90 || place.lat > 90 || place.lng < -180 || place.lng > 180 || seen.has(key)) return false;
        seen.add(key); return true;
      });
      const payload = { places, attribution: '© OpenStreetMap contributors', fallback: places.length ? null : 'manual' };
      nominatimCacheSet(cacheKey, payload);
      return sendJson(res, 200, { ...withSearchDistances(payload, bias), cached: false });
    }

    if (method === 'GET' && pathname === '/api/places/reverse') {
      requireRole(user, SWITCHABLE_ROLES);
      rateLimit(req, 'places-reverse', user.id);
      const lat = Number(url.searchParams.get('lat')); const lng = Number(url.searchParams.get('lng'));
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) throw httpError(422, 'إحداثيات الموقع غير صحيحة');
      const cacheKey = reverseCacheKey(user.id, lat, lng);
      const cached = nominatimCacheGet(cacheKey);
      // The stored value holds no coordinates; echo this request's own.
      if (cached) return sendJson(res, 200, { address: cached.address || null, lat, lng,
        provider: cached.provider || 'OpenStreetMap', cached: true, attribution: '© OpenStreetMap contributors' });
      if (!claimNominatimGate()) {
        return sendJson(res, 200, { address: null, cached: false, fallback: 'manual', fallbackReason: 'rate_limited', attribution: '© OpenStreetMap contributors' });
      }
      // C-19: 4 decimals (~11m) is enough for a street address; the
      // exact GPS fix never leaves the server.
      const params = new URLSearchParams({ format: 'jsonv2', lat: lat.toFixed(4), lon: lng.toFixed(4), 'accept-language': 'ar', zoom: '18' });
      const response = await fetch(`https://nominatim.openstreetmap.org/reverse?${params}`, {
        headers: { 'User-Agent': 'CaptainIngobia/0.1 (https://ingobia.pages.dev)' },
        signal: AbortSignal.timeout(6000),
      }).catch(() => null);
      if (!response || !response.ok) return sendJson(res, 200, { address: null, cached: false, fallback: 'manual', fallbackReason: 'reverse_unavailable', attribution: '© OpenStreetMap contributors' });
      const data = await response.json().catch(() => ({}));
      const payload = { address: typeof data?.display_name === 'string' && data.display_name ? data.display_name : null, lat, lng, provider: 'OpenStreetMap' };
      // Cache the address only: precise coordinates are never persisted.
      if (payload.address) nominatimCacheSet(cacheKey, { address: payload.address, provider: payload.provider });
      return sendJson(res, 200, { ...payload, cached: false, attribution: '© OpenStreetMap contributors', fallback: payload.address ? null : 'manual' });
    }
    if (method === 'POST' && pathname === '/api/auth/refresh') {
      rateLimit(req, 'refresh');
      // CSRF: a cross-site cookie refresh is rejected even though SameSite=Lax
      // already withholds the cookie; the Origin guard above covers browsers
      // that send Origin, Sec-Fetch-Site covers the rest.
      if (String(req.headers['sec-fetch-site'] || '') === 'cross-site') {
        throw httpError(403, 'مصدر الطلب غير مسموح', 'origin_not_allowed');
      }
      // Browsers refresh from the HttpOnly cookie only; a body token from a
      // browser is ignored so page script can never present a stolen one.
      const presented = String((nativeTokenClient(req) ? body.refreshToken : null) || refreshCookieValue(req) || '');
      if (!presented) throw httpError(401, 'انتهت الجلسة، سجّل الدخول مرة أخرى', 'session_expired');
      const hash = sha256(presented);
      const session = one('SELECT * FROM sessions WHERE refresh_hash=?', hash);
      if (!session) {
        const reused = one('SELECT * FROM sessions WHERE prev_refresh_hash=?', hash);
        if (reused) {
          // Concurrent-refresh race: the winner rotated moments ago and the
          // shared cookie jar / Keystore already holds the new credential.
          if (Date.now() - Date.parse(reused.last_seen_at || reused.created_at) <= REFRESH_REUSE_GRACE_MS) {
            throw httpError(409, 'جاري تحديث الجلسة، حاول مرة أخرى', 'session_rotation_conflict');
          }
          // Theft signal: revoke only this device session, never every
          // session the account holds on other devices.
          run('DELETE FROM sessions WHERE token_hash=?', reused.token_hash);
          audit(reused.user_id, 'user', reused.user_id, 'refresh_reuse_detected', { session: reused.token_hash.slice(0, 16) });
        }
        throw httpError(401, 'انتهت الجلسة، سجّل الدخول مرة أخرى', 'session_revoked');
      }
      if (Date.parse(session.refresh_expires_at || session.created_at) <= Date.now()
        || Date.parse(session.created_at) + SESSION_ABSOLUTE_MS <= Date.now()
        || Date.now() - Date.parse(session.last_seen_at || session.created_at) > SESSION_IDLE_MS) {
        run('DELETE FROM sessions WHERE token_hash=?', session.token_hash);
        throw httpError(401, 'انتهت الجلسة، سجّل الدخول مرة أخرى', 'session_expired');
      }
      let account = one('SELECT * FROM users WHERE id=?', session.user_id);
      reactivateIfBanExpired(account);
      if (!account || account.status !== 'active' || account.deleted_at || account.closed_at) {
        run('DELETE FROM sessions WHERE token_hash=?', session.token_hash);
        throw httpError(403, 'الحساب موقوف أو مغلق', 'account_banned');
      }
      account = pruneExpiredRoleGrants(account);
      const authed = withEffectiveRole(account, session.active_role);
      const issued = tx(() => rotateSession(authed, req, session));
      res.setHeader('Set-Cookie', [sessionCookie(req, issued.token), refreshCookie(req, issued.refreshToken)]);
      return sendJson(res, 200, authPayload(req, publicUser(authed), issued.token, issued.refreshToken, authed.role === 'captain' ? pointState(authed.id) : null));
    }
    if (pathname === '/api/me/sessions' && method === 'GET') {
      requireRole(user, SWITCHABLE_ROLES);
      const currentHash = sha256(sessionToken(req) || '');
      return sendJson(res, 200, { sessions: all('SELECT * FROM sessions WHERE user_id=? ORDER BY last_seen_at DESC', user.id).map((s) => ({
        id: s.session_id || s.token_hash.slice(0, 16), deviceLabel: s.device_label || 'جهاز', activeRole: s.active_role,
        createdAt: s.created_at, lastSeenAt: s.last_seen_at, expiresAt: s.expires_at,
        refreshExpiresAt: s.refresh_expires_at, current: s.token_hash === currentHash })) });
    }
    if (pathname === '/api/me/sessions/revoke-others' && method === 'POST') {
      requireRole(user, SWITCHABLE_ROLES);
      const currentHash = sha256(sessionToken(req) || '');
      const changed = run('DELETE FROM sessions WHERE user_id=? AND token_hash<>?', user.id, currentHash);
      audit(user.id, 'user', user.id, 'sessions_revoked_others', { count: changed.changes });
      return sendJson(res, 200, { ok: true, revoked: changed.changes });
    }
    if (pathname === '/api/me/sessions/revoke-all' && method === 'POST') {
      requireRole(user, SWITCHABLE_ROLES);
      // Every session including the current one dies server-side in
      // one delete; the cookies are cleared so this device is out too.
      const changed = run('DELETE FROM sessions WHERE user_id=?', user.id);
      audit(user.id, 'user', user.id, 'sessions_revoked_all', { count: changed.changes });
      res.setHeader('Set-Cookie', clearSessionCookies(req));
      return sendJson(res, 200, { ok: true, revoked: changed.changes });
    }
    const ownSession = pathname.match(/^\/api\/me\/sessions\/([a-f0-9]{16}(?:[a-f0-9]{16})?)$/);
    if (ownSession && method === 'DELETE') {
      requireRole(user, SWITCHABLE_ROLES);
      // Stable session_id survives rotation; the legacy 16-char token
      // prefix is still accepted for ids issued before it existed.
      const target = all('SELECT * FROM sessions WHERE user_id=?', user.id)
        .find((s) => s.session_id === ownSession[1] || s.token_hash.startsWith(ownSession[1]));
      if (!target) throw httpError(404, 'الجلسة غير موجودة');
      run('DELETE FROM sessions WHERE token_hash=?', target.token_hash);
      audit(user.id, 'user', user.id, 'session_revoked', { session: ownSession[1] });
      return sendJson(res, 200, { ok: true });
    }
    // ---- Support chat ----
    if (method === 'POST' && pathname === '/api/support/appeal') {
      // C-06: authenticated + limited. Ownership proof is the account
      // password or a linked Google ID token (a banned account has no
      // live session); identifier spellings share one canonical bucket,
      // plus a network bucket. One open appeal per account, queued for
      // staff without notifying every employee.
      const identifier = latinDigits(body.identifier || '').trim();
      rateLimit(req, 'ban-appeal', sha256(normalizeLoginIdentity(identifier)).slice(0, 24));
      rateLimit(req, 'ban-appeal-network', '');
      const text = supportText(body.body || body.message, { min: 5 });
      if (!identifier) throw httpError(422, 'اكتب بريدك أو رقمك وسبب الاعتراض');
      const appealVariants = accountPhoneVariants(identifier);
      const target = appealVariants.length
        ? one(`SELECT * FROM users WHERE email=? OR phone IN (${appealVariants.map(() => '?').join(',')})`,
            identifier.toLowerCase(), ...appealVariants)
        : one('SELECT * FROM users WHERE email=?', identifier.toLowerCase());
      let proofMethod = null;
      if (user && target && user.id === target.id) proofMethod = 'session';
      else if (body.password) {
        const ok = target ? verifyPassword(body.password, target.password_hash)
          : verifyPassword(body.password, `${'0'.repeat(32)}:${'0'.repeat(128)}`);
        if (ok && target) proofMethod = 'password';
      } else if (body.idToken) {
        try {
          const identity = await (options.verifyGoogleIdToken || verifyFirebaseGoogleIdToken)(body.idToken, {
            projectId: options.firebaseProjectId || process.env.FIREBASE_PROJECT_ID || 'captain-ingobia',
            jwks: options.firebaseJwks,
          });
          const linked = one('SELECT * FROM auth_identities WHERE provider=? AND subject=?', 'google', identity.subject);
          if (target && linked && linked.user_id === target.id) proofMethod = 'google';
        } catch { /* generic proof failure below */ }
      }
      if (!proofMethod) throw httpError(401, 'أثبت ملكية الحساب بكلمة المرور أو حساب Google المرتبط عشان تقدم الاعتراض', 'appeal_proof_required');
      let duplicatePrevented = false;
      if (target && ['suspended','closed'].includes(target.status)) {
        const threadId = id('sup'); const stamp = nowIso();
        tx(() => {
          const openAppeal = one(`SELECT id FROM support_threads WHERE user_id=? AND category='appeal'
            AND status IN ('open','pending','assigned','waiting_customer','waiting_staff') LIMIT 1`, target.id);
          if (openAppeal) { duplicatePrevented = true; return; }
          run(`INSERT INTO support_threads(id,user_id,subject,category,status,sla_due_at,last_message_at,staff_unread,created_at,updated_at)
            VALUES(?,?,'اعتراض على إيقاف الحساب','appeal','open',?,?,?,?,?)`, threadId, target.id,
            new Date(Date.now() + 24 * 3600 * 1000).toISOString(), stamp, 1, stamp, stamp);
          run('INSERT INTO support_messages VALUES(?,?,?,?,?,?,?)', id('msg'), threadId, target.id, baseRole(target), text, 0, stamp);
          recordSupportEvent(threadId, { id: target.id, role: baseRole(target) }, 'created', { toStatus: 'open', metadata: { category: 'appeal', proofMethod }, at: stamp });
          audit(target.id, 'support_thread', threadId, 'ban_appeal_created', { banUntil: target.ban_until || null, proofMethod });
        });
      }
      return sendJson(res, 200, { ok: true, duplicatePrevented, message: 'لو الحساب موقوف، الاعتراض وصل لفريق الدعم للمراجعة.' });
    }
    if (pathname === '/api/support/threads' && method === 'GET') {
      requireRole(user, SWITCHABLE_ROLES);
      const staff = PRIVILEGED_ROLES.includes(user.role) && hasCap(user, 'support.view');
      const { limit } = pageParams(url, { arity: null });
      // Stable snapshot keyset: the cursor carries the first page's
      // snapshot instant; later pages only see threads created/updated
      // at or before it, so a thread updated mid-pagination can neither
      // duplicate nor jump the queue (polling's first page surfaces it).
      // Legacy 3-part cursors are accepted with a fresh snapshot.
      let cursor = null;
      const rawCursor = url.searchParams.get('cursor');
      if (rawCursor) {
        try { cursor = decodeCursor(rawCursor, 4); } catch { cursor = [...decodeCursor(rawCursor, 3), nowIso()]; }
        if (![0, 1, 2].includes(cursor[0]) || !Number.isFinite(Date.parse(cursor[1]))
          || !String(cursor[2] || '') || !Number.isFinite(Date.parse(cursor[3]))) {
          throw httpError(422, 'مؤشر الصفحة غير صحيح', 'invalid_cursor');
        }
      }
      const snapshotAt = cursor ? cursor[3] : nowIso();
      const prioritySql = `CASE t.status WHEN 'open' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END`;
      // Ordinary support sees unassigned + own-assigned + own threads.
      // Three indexed branches (assigned / user / priority indexes)
      // instead of one OR that defeats every index; UNION de-duplicates.
      const accessBranches = staff && user.role === 'support'
        ? [['t.assigned_to IS NULL', []], ['t.assigned_to=?', [user.id]], ['t.user_id=?', [user.id]]]
        : !staff ? [['t.user_id=?', [user.id]]] : [['1=1', []]];
      const branchParams = [];
      const branches = accessBranches.map(([access, accessParams]) => {
        const where = [access, 't.created_at<=?', 't.updated_at<=?'];
        branchParams.push(...accessParams, snapshotAt, snapshotAt);
        if (cursor) {
          where.push(`((${prioritySql})>? OR ((${prioritySql})=? AND (t.updated_at<? OR (t.updated_at=? AND t.id<?))))`);
          branchParams.push(cursor[0], cursor[0], cursor[1], cursor[1], cursor[2]);
        }
        branchParams.push(limit + 1);
        return `SELECT * FROM (SELECT t.*, ${prioritySql} AS _priority FROM support_threads t
          WHERE ${where.join(' AND ')} ORDER BY _priority ASC, t.updated_at DESC, t.id DESC LIMIT ?)`;
      });
      const rows = all(`SELECT page.*,
          owner.id AS owner_id, owner.name AS owner_name, owner.role AS owner_role,
          owner.status AS owner_status, owner.verification_status AS owner_verification_status,
          assignee.id AS assignee_id, assignee.name AS assignee_name, assignee.role AS assignee_role,
          (SELECT m.body FROM support_messages m WHERE m.thread_id=page.id AND m.is_internal=0
            ORDER BY m.created_at DESC, m.id DESC LIMIT 1) AS last_message_preview,
          (SELECT m.created_at FROM support_messages m WHERE m.thread_id=page.id AND m.is_internal=0
            ORDER BY m.created_at DESC, m.id DESC LIMIT 1) AS last_message_preview_at,
          (SELECT m.sender_role FROM support_messages m WHERE m.thread_id=page.id AND m.is_internal=0
            ORDER BY m.created_at DESC, m.id DESC LIMIT 1) AS last_message_preview_role
        FROM (SELECT * FROM (${branches.join(' UNION ')})
          ORDER BY _priority ASC, updated_at DESC, id DESC LIMIT ?) page
        LEFT JOIN users owner ON owner.id=page.user_id
        LEFT JOIN users assignee ON assignee.id=page.assigned_to
        ORDER BY page._priority ASC, page.updated_at DESC, page.id DESC`, ...branchParams, limit + 1);
      const { page, pagination } = pageSlice(rows, limit, (t) => [t._priority, t.updated_at, t.id, snapshotAt]);
      return sendJson(res, 200, { threads: page.map((t) => supportThreadView(t, user)), pagination,
        nextCursor: pagination.nextCursor, hasMore: pagination.hasMore,
        cannedReplies: staff ? ['أهلًا بيك، بنراجع طلبك دلوقتي.', 'محتاجين توضيح أكتر عشان نقدر نساعدك.', 'تم حل المشكلة، لو احتجت حاجة تانية احنا موجودين.'] : [] });
    }
    if (pathname === '/api/support/threads' && method === 'POST') {
      requireRole(user, SWITCHABLE_ROLES);
      rateLimit(req, 'support-chat', user.id);
      if (typeof body.subject !== 'string') throw httpError(422, 'اكتب عنوانًا ورسالتك لخدمة العملاء', 'support_subject_required');
      const subject = body.subject.trim();
      if (subject.length > SUPPORT_SUBJECT_MAX) throw httpError(422, `العنوان أطول من الحد المسموح (${SUPPORT_SUBJECT_MAX} حرف)`, 'support_subject_too_long');
      const text = supportText(body.body ?? body.message, { min: 2 });
      if (subject.length < 3) throw httpError(422, 'اكتب عنوانًا ورسالتك لخدمة العملاء', 'support_subject_required');
      const category = body.category === undefined || body.category === null ? 'general' : body.category;
      if (!['general','order','account','payment','safety','other'].includes(category))
        throw httpError(422, 'نوع المشكلة غير صحيح', 'support_category_invalid');
      if (body.userId !== undefined && body.userId !== null && typeof body.userId !== 'string')
        throw httpError(422, 'المستخدم غير صحيح', 'support_user_invalid');
      if (body.orderId !== undefined && body.orderId !== null && typeof body.orderId !== 'string')
        throw httpError(422, 'الطلب غير صحيح', 'support_order_invalid');
      let ownerId = user.id; let proactive = false;
      if (body.userId && body.userId !== user.id) {
        requireCap(user, 'support.contact');
        const target = one('SELECT * FROM users WHERE id=? AND deleted_at IS NULL', body.userId);
        if (!target) throw httpError(404, 'المستخدم غير موجود');
        if (user.role === 'support' && privilegedRolesOf(target).length)
          throw httpError(403, 'خدمة العملاء تتواصل مع العملاء والكباتن فقط', 'support_contact_privileged_forbidden');
        ownerId = body.userId; proactive = true;
      }
      const orderId = body.orderId || null;
      if (orderId) { const o = getOrder(orderId); if (![o.customer_id, o.captain_id].includes(ownerId)) throw httpError(403, 'الطلب ده مش مرتبط بصاحب المحادثة'); }
      const threadId = id('sup'); const stamp = nowIso();
      tx(() => {
        run(`INSERT INTO support_threads(id,user_id,order_id,subject,category,status,assigned_to,sla_due_at,last_message_at,user_unread,staff_unread,created_at,updated_at)
          VALUES(?,?,?,?,?,'open',?,?,?,?,?,?,?)`, threadId, ownerId, orderId, subject, category,
          proactive ? user.id : null, new Date(Date.now() + 24 * 3600 * 1000).toISOString(), stamp, proactive ? 1 : 0, proactive ? 0 : 1, stamp, stamp);
        if (proactive) notify(ownerId, 'رسالة من خدمة العملاء', SUPPORT_NOTIFY_BODY);
        run('INSERT INTO support_messages VALUES(?,?,?,?,?,?,?)', id('msg'), threadId, user.id, user.role, text, 0, stamp);
        recordSupportEvent(threadId, user, 'created', { toStatus: 'open', assigneeId: proactive ? user.id : null, metadata: { orderId, proactive }, at: stamp });
        if (proactive) recordSupportEvent(threadId, user, 'assigned', { toStatus: 'open', assigneeId: user.id, metadata: { proactive: true }, at: stamp });
        audit(user.id, 'support_thread', threadId, 'created', { orderId, ownerId, proactive, actorRole: user.role });
        if (!proactive) for (const staff of all("SELECT id FROM users WHERE status='active' AND (role IN ('admin','support','developer') OR (multi_role_enabled=1 AND ((granted_roles LIKE '%\"support\"%' AND (CASE WHEN granted_role_expiries IS NULL THEN 1 WHEN NOT json_valid(granted_role_expiries) OR json_type(granted_role_expiries)<>'object' THEN 0 WHEN json_type(granted_role_expiries,'$.support') IS NULL THEN 1 WHEN json_type(granted_role_expiries,'$.support')<>'text' THEN 0 WHEN strftime('%Y-%m-%dT%H:%M:%fZ',json_extract(granted_role_expiries,'$.support')) > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1) OR (granted_roles LIKE '%\"admin\"%' AND (CASE WHEN granted_role_expiries IS NULL THEN 1 WHEN NOT json_valid(granted_role_expiries) OR json_type(granted_role_expiries)<>'object' THEN 0 WHEN json_type(granted_role_expiries,'$.admin') IS NULL THEN 1 WHEN json_type(granted_role_expiries,'$.admin')<>'text' THEN 0 WHEN strftime('%Y-%m-%dT%H:%M:%fZ',json_extract(granted_role_expiries,'$.admin')) > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1) OR (granted_roles LIKE '%\"developer\"%' AND (CASE WHEN granted_role_expiries IS NULL THEN 1 WHEN NOT json_valid(granted_role_expiries) OR json_type(granted_role_expiries)<>'object' THEN 0 WHEN json_type(granted_role_expiries,'$.developer') IS NULL THEN 1 WHEN json_type(granted_role_expiries,'$.developer')<>'text' THEN 0 WHEN strftime('%Y-%m-%dT%H:%M:%fZ',json_extract(granted_role_expiries,'$.developer')) > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1)))) LIMIT 50")) {
          if (staff.id !== user.id) notify(staff.id, 'محادثة دعم جديدة', SUPPORT_NOTIFY_BODY);
        }
      });
      return sendJson(res, 201, { thread: supportThreadView(one('SELECT * FROM support_threads WHERE id=?', threadId), user) });
    }
    const supportThreadMatch = pathname.match(/^\/api\/support\/threads\/([^/]+)(?:\/(messages|claim|transfer|status|read|escalate|appeal-decision))?$/);
    if (supportThreadMatch) {
      requireRole(user, SWITCHABLE_ROLES);
      const [, threadId, action] = supportThreadMatch;
      const thread = one('SELECT * FROM support_threads WHERE id=?', threadId);
      if (!thread) throw httpError(404, 'المحادثة غير موجودة');
      const staff = PRIVILEGED_ROLES.includes(user.role) && hasCap(user, 'support.view');
      if (!supportCanAccess(user, thread, staff)) throw httpError(403, 'المحادثة دي مش متاحة لحسابك', 'support_thread_forbidden');
      if (!action && method === 'GET') {
        // Light polling: ?after=<cursor> returns only messages newer than
        // the client's last one. Without it, the latest page (default 100)
        // is returned oldest-first; ?before=<cursor> pages further back.
        const msgLimit = pageParams(url, { limitParam: 'messagesLimit', defaultLimit: 100 }).limit;
        const after = decodeCursor(url.searchParams.get('after'), 2);
        const before = decodeCursor(url.searchParams.get('before'), 2);
        // Reading internal notes needs support.notes AND not being the
        // thread owner: support.view alone (or owning the thread while
        // holding a privileged role) never exposes them.
        const canViewInternalNotes = staff && thread.user_id !== user.id && hasCap(user, 'support.notes');
        const visibleSql = canViewInternalNotes ? '' : ' AND is_internal=0';
        let rows; let hasOlder = false; let hasNewer = false;
        if (after) {
          rows = all(`SELECT * FROM support_messages WHERE thread_id=?${visibleSql}
            AND (created_at>? OR (created_at=? AND id>?)) ORDER BY created_at ASC, id ASC LIMIT ?`,
            threadId, after[0], after[0], after[1], msgLimit + 1);
          hasOlder = false;
          hasNewer = rows.length > msgLimit;
          if (hasNewer) rows = rows.slice(0, msgLimit);
        } else {
          const beforeSql = before ? ' AND (created_at<? OR (created_at=? AND id<?))' : '';
          const beforeParams = before ? [before[0], before[0], before[1]] : [];
          rows = all(`SELECT * FROM support_messages WHERE thread_id=?${visibleSql}${beforeSql}
            ORDER BY created_at DESC, id DESC LIMIT ?`, threadId, ...beforeParams, msgLimit + 1);
          hasOlder = rows.length > msgLimit;
          rows = rows.slice(0, msgLimit).reverse();
        }
        const messages = rows.map((m) => ({ id: m.id, mine: m.sender_id === user.id, senderRole: m.sender_role, body: m.body, internal: Boolean(m.is_internal), createdAt: m.created_at }));
        const order = thread.order_id ? one('SELECT * FROM orders WHERE id=?', thread.order_id) : null;
        return sendJson(res, 200, { thread: supportThreadView(thread, user), messages,
          messagesPagination: { limit: msgLimit, hasOlder, hasNewer, canViewInternalNotes,
            olderCursor: hasOlder && rows.length ? encodeCursor([rows[0].created_at, rows[0].id]) : null,
            latestCursor: rows.length ? encodeCursor([rows[rows.length - 1].created_at, rows[rows.length - 1].id]) : (url.searchParams.get('after') || null) },
          order: order ? (staff && thread.user_id !== user.id ? supportOrderView(order) : orderView(order, user)) : null,
          cannedReplies: staff && thread.user_id !== user.id ? ['أهلًا بيك، بنراجع طلبك دلوقتي.', 'محتاجين توضيح أكتر عشان نقدر نساعدك.', 'تم حل المشكلة، لو احتجت حاجة تانية احنا موجودين.'] : [] });
      }
      if (action === 'messages' && method === 'POST') {
        rateLimit(req, 'support-chat', user.id);
        const text = supportText(body.body ?? body.message);
        if (body.internal !== undefined && typeof body.internal !== 'boolean')
          throw httpError(422, 'حدد هل الرسالة داخلية أم للعميل', 'support_internal_invalid');
        const internal = body.internal === true;
        const asStaff = staff && thread.user_id !== user.id;
        if (internal && !(asStaff && hasCap(user, 'support.notes'))) throw httpError(403, 'الملاحظات الداخلية لفريق الدعم فقط');
        // Closed: public replies never silently reopen; staff must reopen
        // explicitly via status. Internal notes stay allowed after close
        // for the audit trail and never reopen or notify the owner.
        if (!internal && thread.status === 'closed') throw httpError(409, 'المحادثة مغلقة، افتح محادثة جديدة أو اطلب إعادة فتحها', 'support_thread_closed');
        if (asStaff && !internal) requireCap(user, 'support.reply');
        const stamp = nowIso();
        tx(() => {
          // Re-check assignment/status inside the transaction: a concurrent
          // transfer/close after the pre-check must not let this message,
          // its audit row, or any notification land.
          const fresh = one('SELECT * FROM support_threads WHERE id=?', threadId);
          if (!fresh || !supportCanAccess(user, fresh, staff))
            throw httpError(403, 'المحادثة دي مش متاحة لحسابك', 'support_thread_forbidden');
          if (!internal && fresh.status === 'closed')
            throw httpError(409, 'المحادثة مغلقة، افتح محادثة جديدة أو اطلب إعادة فتحها', 'support_thread_closed');
          const barrier = asStaff && user.role === 'support' ? ' AND (assigned_to IS NULL OR assigned_to=?)' : '';
          const barrierParams = barrier ? [user.id] : [];
          const reopening = !asStaff && !internal && fresh.status === 'resolved';
          const nextCycle = Number(fresh.cycle_no || 1) + (reopening ? 1 : 0);
          let updated;
          if (asStaff && !internal) {
            updated = run(`UPDATE support_threads SET status='waiting_customer',
              first_response_at=COALESCE(first_response_at,?), assigned_to=COALESCE(assigned_to,?),
              assigned_at=CASE WHEN assigned_to IS NULL THEN ? ELSE assigned_at END,
              user_unread=user_unread+1, last_message_at=?, updated_at=? WHERE id=?${barrier} AND status<>'closed'`, stamp, user.id, stamp, stamp, stamp, threadId, ...barrierParams);
          } else if (!asStaff) {
            updated = run(`UPDATE support_threads SET status='waiting_staff', staff_unread=staff_unread+1,
              cycle_no=?, reopened_count=reopened_count+?, resolved_at=CASE WHEN ? THEN NULL ELSE resolved_at END,
              sla_due_at=CASE WHEN ? THEN ? ELSE sla_due_at END,
              last_message_at=?, updated_at=? WHERE id=? AND user_id=? AND status<>'closed'`,
              nextCycle, reopening ? 1 : 0, reopening ? 1 : 0, reopening ? 1 : 0,
              new Date(Date.now() + 24 * 3600 * 1000).toISOString(), stamp, stamp, threadId, user.id);
          } else {
            updated = run(`UPDATE support_threads SET updated_at=? WHERE id=?${barrier}`, stamp, threadId, ...barrierParams);
          }
          if (!updated.changes) throw httpError(409, 'المحادثة اتغيرت، حدّث الصفحة وحاول تاني', 'support_thread_changed');
          run('INSERT INTO support_messages VALUES(?,?,?,?,?,?,?)', id('msg'), threadId, user.id, user.role, text, internal ? 1 : 0, stamp);
          if (asStaff && !internal) {
            if (fresh.user_id !== user.id) notify(fresh.user_id, 'رد من خدمة العملاء', SUPPORT_NOTIFY_BODY);
          } else if (!asStaff) {
            if (fresh.assigned_to && fresh.assigned_to !== user.id) notify(fresh.assigned_to, 'رسالة دعم جديدة', SUPPORT_NOTIFY_BODY);
          }
          if (internal) {
            recordSupportEvent(threadId, user, 'internal_note', { fromStatus: fresh.status, toStatus: fresh.status, cycleNo: nextCycle, at: stamp });
          } else if (asStaff) {
            if (!fresh.assigned_to) recordSupportEvent(threadId, user, 'assigned', { fromStatus: fresh.status, toStatus: 'waiting_customer', assigneeId: user.id, cycleNo: nextCycle, metadata: { via: 'first_reply' }, at: stamp });
            if (!fresh.first_response_at) recordSupportEvent(threadId, user, 'first_response', { fromStatus: fresh.status, toStatus: 'waiting_customer', assigneeId: user.id, cycleNo: nextCycle, at: stamp });
            recordSupportEvent(threadId, user, 'staff_reply', { fromStatus: fresh.status, toStatus: 'waiting_customer', assigneeId: fresh.assigned_to || user.id, cycleNo: nextCycle, at: stamp });
          } else {
            if (reopening) recordSupportEvent(threadId, user, 'reopened', { fromStatus: fresh.status, toStatus: 'waiting_staff', assigneeId: fresh.assigned_to, cycleNo: nextCycle, metadata: { via: 'customer_reply' }, at: stamp });
            recordSupportEvent(threadId, user, 'customer_reply', { fromStatus: fresh.status, toStatus: 'waiting_staff', assigneeId: fresh.assigned_to, cycleNo: nextCycle, at: stamp });
          }
          audit(user.id, 'support_thread', threadId, internal ? 'internal_note' : 'message', {});
        });
        return sendJson(res, 201, { ok: true, thread: supportThreadView(one('SELECT * FROM support_threads WHERE id=?', threadId), user) });
      }
      if (action === 'read' && method === 'POST') {
        if (thread.user_id === user.id) run('UPDATE support_threads SET user_unread=0 WHERE id=?', threadId);
        else if (staff) run('UPDATE support_threads SET staff_unread=0 WHERE id=?', threadId);
        return sendJson(res, 200, { ok: true });
      }
      if (['escalate','appeal-decision'].includes(action) && method === 'POST') {
        if (!staff || thread.user_id === user.id) throw httpError(403, 'الإجراء ده لفريق الدعم');
        if (action === 'escalate') {
          requireCap(user, 'support.escalate');
          const reason = cleanReason(body);
          if (SUPPORT_TERMINAL_STATUSES.includes(thread.status))
            throw httpError(409, 'المحادثة مقفولة؛ افتحها الأول قبل التصعيد', 'support_thread_closed');
          const recent = one(`SELECT id FROM support_thread_events WHERE thread_id=? AND actor_id=?
            AND metadata LIKE '%"escalated":true%' AND created_at>=? ORDER BY created_at DESC LIMIT 1`,
            threadId, user.id, new Date(Date.now() - 3600 * 1000).toISOString());
          if (recent) return sendJson(res, 200, { ok: true, duplicatePrevented: true,
            thread: supportThreadView(one('SELECT * FROM support_threads WHERE id=?', threadId), user) });
          const stamp = nowIso();
          tx(() => {
            const barrier = user.role === 'support' ? ' AND (assigned_to IS NULL OR assigned_to=?)' : '';
            const updated = run(`UPDATE support_threads SET status='waiting_staff', staff_unread=staff_unread+1, updated_at=?
              WHERE id=?${barrier} AND status NOT IN ('resolved','closed')`, stamp, threadId, ...(barrier ? [user.id] : []));
            if (!updated.changes) throw httpError(409, 'المحادثة اتغيرت، حدّث الصفحة وحاول تاني', 'support_thread_changed');
            recordSupportEvent(threadId, user, 'status_changed', { fromStatus: thread.status, toStatus: 'waiting_staff',
              assigneeId: thread.assigned_to, cycleNo: thread.cycle_no, metadata: { escalated: true, reason }, at: stamp });
            for (const mgr of all("SELECT id FROM users WHERE status='active' AND role IN ('admin','developer') AND id<>? LIMIT 50", user.id))
              notify(mgr.id, 'تصعيد محادثة دعم', reason);
            audit(user.id, 'support_thread', threadId, 'support_escalated', { reason });
          });
          return sendJson(res, 200, { ok: true, thread: supportThreadView(one('SELECT * FROM support_threads WHERE id=?', threadId), user) });
        }
        // Appeal decision: closing an appeal thread must record whether
        // the ban was lifted or kept, by whom and why — and actually
        // apply the lift. Generic status close is blocked below.
        requireCap(user, 'support.manage'); requireCap(user, 'users.ban');
        if (thread.category !== 'appeal') throw httpError(422, 'المحادثة دي مش اعتراض على حظر', 'not_an_appeal');
        if (SUPPORT_TERMINAL_STATUSES.includes(thread.status))
          throw httpError(409, 'الاعتراض ده اتقرر بالفعل', 'appeal_already_decided');
        const decision = String(body.decision || '');
        if (!['lifted','kept'].includes(decision)) throw httpError(422, 'اختر قرار الاعتراض: رفع الحظر أو استمراره', 'appeal_decision_required');
        const reason = cleanReason(body);
        const target = one('SELECT * FROM users WHERE id=?', thread.user_id);
        if (!target || target.deleted_at) throw httpError(409, 'الحساب غير متاح للقرار', 'account_not_reactivatable');
        assertUserDisciplineAllowed(user, target, 'activate', body);
        const stamp = nowIso();
        tx(() => {
          if (decision === 'lifted')
            run("UPDATE users SET status='active', ban_until=NULL, ban_reason=NULL, closed_at=NULL WHERE id=? AND status IN ('suspended','closed') AND deleted_at IS NULL", target.id);
          const barrier = user.role === 'support' ? ' AND (assigned_to IS NULL OR assigned_to=?)' : '';
          const updated = run(`UPDATE support_threads SET status='resolved', resolved_at=?, user_unread=user_unread+1,
            first_response_at=COALESCE(first_response_at,?), last_message_at=?, updated_at=?
            WHERE id=?${barrier} AND status NOT IN ('resolved','closed')`,
            stamp, stamp, stamp, stamp, threadId, ...(barrier ? [user.id] : []));
          if (!updated.changes) throw httpError(409, 'الاعتراض ده اتقرر بالفعل', 'appeal_already_decided');
          const text = decision === 'lifted'
            ? `تم قبول اعتراضك ورفع الحظر عن حسابك. السبب: ${reason}`
            : `تمت مراجعة اعتراضك والحظر مستمر. السبب: ${reason}`;
          run('INSERT INTO support_messages VALUES(?,?,?,?,?,?,?)', id('msg'), threadId, user.id, user.role, text, 0, stamp);
          if (!thread.first_response_at) recordSupportEvent(threadId, user, 'first_response', { fromStatus: thread.status, toStatus: 'resolved', assigneeId: thread.assigned_to, cycleNo: thread.cycle_no, at: stamp });
          recordSupportEvent(threadId, user, 'staff_reply', { fromStatus: thread.status, toStatus: 'resolved', assigneeId: thread.assigned_to, cycleNo: thread.cycle_no, metadata: { appealDecision: decision }, at: stamp });
          recordSupportEvent(threadId, user, 'resolved', { fromStatus: thread.status, toStatus: 'resolved', assigneeId: thread.assigned_to, cycleNo: thread.cycle_no, metadata: { appealDecision: decision, reason, targetUserId: target.id }, at: stamp });
          notify(target.id, decision === 'lifted' ? 'تم رفع الحظر عن حسابك' : 'قرار مراجعة الاعتراض', reason);
          audit(user.id, 'support_thread', threadId, 'ban_appeal_decided', { decision, reason, targetUserId: target.id });
        });
        return sendJson(res, 200, { ok: true, decision, thread: supportThreadView(one('SELECT * FROM support_threads WHERE id=?', threadId), user) });
      }
      if (['claim','transfer','status'].includes(action) && method === 'POST') {
        if (!staff) throw httpError(403, 'الإجراء ده لفريق الدعم');
        if (action === 'claim') {
          requireCap(user, 'support.assign');
          const stamp = nowIso();
          tx(() => {
            const fresh = one('SELECT * FROM support_threads WHERE id=?', threadId);
            if (!fresh || !supportCanAccess(user, fresh, staff))
              throw httpError(403, 'المحادثة دي مش متاحة لحسابك', 'support_thread_forbidden');
            const reopening = SUPPORT_TERMINAL_STATUSES.includes(fresh.status);
            const nextCycle = Number(fresh.cycle_no || 1) + (reopening ? 1 : 0);
            const nextStatus = reopening || ['open', 'pending', 'waiting_staff'].includes(fresh.status) ? 'assigned' : fresh.status;
            const barrier = user.role === 'support' ? ' AND (assigned_to IS NULL OR assigned_to=?)' : '';
            const claimed = run(`UPDATE support_threads SET assigned_to=?, assigned_at=?, status=?, cycle_no=?,
              reopened_count=reopened_count+?, resolved_at=CASE WHEN ? THEN NULL ELSE resolved_at END,
              closed_at=CASE WHEN ? THEN NULL ELSE closed_at END,
              sla_due_at=CASE WHEN ? THEN ? ELSE sla_due_at END, updated_at=? WHERE id=?${barrier}`,
              user.id, stamp, nextStatus, nextCycle, reopening ? 1 : 0, reopening ? 1 : 0, reopening ? 1 : 0,
              reopening ? 1 : 0, new Date(Date.now() + 24 * 3600 * 1000).toISOString(), stamp, threadId,
              ...(barrier ? [user.id] : []));
            if (!claimed.changes) throw httpError(409, 'المحادثة اتسندت لزميل تاني', 'support_thread_assigned');
            if (reopening) recordSupportEvent(threadId, user, 'reopened', { fromStatus: fresh.status, toStatus: nextStatus, assigneeId: user.id, cycleNo: nextCycle, metadata: { via: 'claim' }, at: stamp });
            recordSupportEvent(threadId, user, 'claimed', { fromStatus: fresh.status, toStatus: nextStatus, assigneeId: user.id, cycleNo: nextCycle, at: stamp });
          });
        } else if (action === 'transfer') {
          requireCap(user, 'support.assign');
          const assignee = one('SELECT * FROM users WHERE id=? AND status=\'active\'', String(body.assigneeId || ''));
          if (!assignee || !(PRIVILEGED_ROLES.includes(baseRole(assignee)) || grantedRoles(assignee).some((r) => PRIVILEGED_ROLES.includes(r)))) throw httpError(422, 'اختر عضو فريق صحيح');
          tx(() => {
            const fresh = one('SELECT * FROM support_threads WHERE id=?', threadId);
            if (!fresh || !supportCanAccess(user, fresh, staff))
              throw httpError(403, 'المحادثة دي مش متاحة لحسابك', 'support_thread_forbidden');
            const barrier = user.role === 'support' ? ' AND (assigned_to IS NULL OR assigned_to=?)' : '';
            const updated = run(`UPDATE support_threads SET assigned_to=?, assigned_at=?, updated_at=? WHERE id=?${barrier}`,
              assignee.id, nowIso(), nowIso(), threadId, ...(barrier ? [user.id] : []));
            if (!updated.changes) throw httpError(409, 'المحادثة اتسندت لزميل تاني', 'support_thread_assigned');
            notify(assignee.id, 'اتحولت ليك محادثة دعم', SUPPORT_NOTIFY_BODY);
            recordSupportEvent(threadId, user, 'transferred', { fromStatus: fresh.status, toStatus: fresh.status, assigneeId: assignee.id, cycleNo: fresh.cycle_no, metadata: { fromAssigneeId: fresh.assigned_to || null } });
            audit(user.id, 'support_thread', threadId, action, { status: null, assigneeId: assignee.id });
          });
          return sendJson(res, 200, { ok: true, thread: supportThreadView(one('SELECT * FROM support_threads WHERE id=?', threadId), user) });
        } else {
          requireCap(user, 'support.manage');
          const status = String(body.status || '');
          if (!SUPPORT_STATUSES.includes(status)) throw httpError(422, 'حالة المحادثة غير صحيحة');
          if (thread.category === 'appeal' && SUPPORT_TERMINAL_STATUSES.includes(status))
            throw httpError(409, 'اعتراض الحظر لازم يتقفل بقرار: رفع الحظر أو استمراره مع السبب', 'appeal_decision_required');
          tx(() => {
            const fresh = one('SELECT * FROM support_threads WHERE id=?', threadId);
            if (!fresh || !supportCanAccess(user, fresh, staff))
              throw httpError(403, 'المحادثة دي مش متاحة لحسابك', 'support_thread_forbidden');
            const stamp = nowIso();
            const reopening = SUPPORT_TERMINAL_STATUSES.includes(fresh.status) && !SUPPORT_TERMINAL_STATUSES.includes(status);
            const nextCycle = Number(fresh.cycle_no || 1) + (reopening ? 1 : 0);
            const barrier = user.role === 'support' ? ' AND (assigned_to IS NULL OR assigned_to=?)' : '';
            const updated = run(`UPDATE support_threads SET status=?,
              closed_at=CASE WHEN ?='closed' THEN ? WHEN ? THEN NULL ELSE closed_at END,
              resolved_at=CASE WHEN ?='resolved' THEN ? WHEN ? THEN NULL ELSE resolved_at END,
              cycle_no=?, reopened_count=reopened_count+?,
              sla_due_at=CASE WHEN ? THEN ? ELSE sla_due_at END, updated_at=? WHERE id=?${barrier}`,
              status, status, stamp, reopening ? 1 : 0, status, stamp, reopening ? 1 : 0,
              nextCycle, reopening ? 1 : 0, reopening ? 1 : 0,
              new Date(Date.now() + 24 * 3600 * 1000).toISOString(), stamp, threadId,
              ...(barrier ? [user.id] : []));
            if (!updated.changes) throw httpError(409, 'المحادثة اتسندت لزميل تاني', 'support_thread_assigned');
            const eventType = reopening ? 'reopened' : status === 'resolved' ? 'resolved'
              : status === 'closed' ? 'closed' : 'status_changed';
            recordSupportEvent(threadId, user, eventType, { fromStatus: fresh.status, toStatus: status,
              assigneeId: fresh.assigned_to, cycleNo: nextCycle, at: stamp });
            if (fresh.user_id !== user.id) notify(fresh.user_id, status === 'closed' ? 'اتقفلت محادثة الدعم' : status === 'resolved' ? 'اتحلت مشكلتك في خدمة العملاء' : 'اتفتحت محادثة الدعم تاني', SUPPORT_NOTIFY_BODY);
            audit(user.id, 'support_thread', threadId, action, { status, assigneeId: null, cycleNo: nextCycle, reopened: reopening });
          });
          return sendJson(res, 200, { ok: true, thread: supportThreadView(one('SELECT * FROM support_threads WHERE id=?', threadId), user) });
        }
        audit(user.id, 'support_thread', threadId, action, { status: body.status || null, assigneeId: body.assigneeId || null });
        return sendJson(res, 200, { ok: true, thread: supportThreadView(one('SELECT * FROM support_threads WHERE id=?', threadId), user) });
      }
    }
    // ---- Team task sessions + metrics ----
    if (pathname === '/api/admin/power/team-metrics' && method === 'GET') {
      requireCap(user, 'team.metrics.view');
      rateLimit(req, 'admin', user.id);
      const days = [7, 30, 90].includes(Number(url.searchParams.get('days')))
        ? Number(url.searchParams.get('days')) : 30;
      return sendJson(res, 200, { metrics: teamMetricsFor(user, days) });
    }
    if (pathname === '/api/team/tasks' && method === 'GET') {
      requireCap(user, 'team.tasks.use');
      const manage = hasCap(user, 'team.tasks.manage');
      const rows = manage
        ? all(`SELECT s.*, u.name user_name FROM team_task_sessions s LEFT JOIN users u ON u.id=s.user_id
            ORDER BY CASE s.status WHEN 'running' THEN 0 WHEN 'paused' THEN 1 ELSE 2 END, s.updated_at DESC LIMIT 201`)
        : all(`SELECT s.*, u.name user_name FROM team_task_sessions s LEFT JOIN users u ON u.id=s.user_id
            WHERE s.user_id=? ORDER BY CASE s.status WHEN 'running' THEN 0 WHEN 'paused' THEN 1 ELSE 2 END, s.updated_at DESC LIMIT 201`, user.id);
      return sendJson(res, 200, { tasks: rows.slice(0, 200).map((r) => teamTaskView(r)),
        truncated: rows.length > 200, canManage: manage });
    }
    if (pathname === '/api/team/tasks' && method === 'POST') {
      requireCap(user, 'team.tasks.use');
      rateLimit(req, 'admin', user.id);
      const title = String(body.title || '').trim().slice(0, 120);
      if (title.length < 3) throw httpError(422, 'اكتب اسم المهمة', 'team_task_title_required');
      const category = TEAM_TASK_CATEGORIES.includes(body.category) ? body.category : 'support';
      const threadId = body.threadId ? String(body.threadId) : null;
      const orderId = body.orderId ? String(body.orderId) : null;
      if (threadId) {
        const thread = one('SELECT * FROM support_threads WHERE id=?', threadId);
        if (!thread) throw httpError(404, 'محادثة الدعم غير موجودة');
        const staff = PRIVILEGED_ROLES.includes(user.role) && hasCap(user, 'support.view');
        if (!supportCanAccess(user, thread, staff) || thread.user_id === user.id)
          throw httpError(403, 'المحادثة دي مش متاحة لحسابك', 'support_thread_forbidden');
      }
      if (orderId) {
        // Linking is access: without an order-view capability the caller
        // must not learn whether the order exists.
        if (!hasCap(user, 'orders.view') && !hasCap(user, 'orders.view_limited'))
          throw httpError(403, 'ربط مهمة بطلب يحتاج صلاحية عرض الطلبات', 'team_task_order_forbidden');
        if (!one('SELECT id FROM orders WHERE id=?', orderId))
          throw httpError(404, 'الطلب غير موجود', 'order_not_found');
      }
      const idempotencyKey = String(body.idempotencyKey || '').trim().slice(0, 120) || null;
      if (idempotencyKey) {
        const existing = one('SELECT * FROM team_task_sessions WHERE user_id=? AND idempotency_key=?', user.id, idempotencyKey);
        if (existing) return sendJson(res, 200, { task: teamTaskView(existing), duplicatePrevented: true });
      }
      if (one("SELECT id FROM team_task_sessions WHERE user_id=? AND status='running'", user.id))
        throw httpError(409, 'عندك مهمة شغالة بالفعل؛ أوقفها أو اقفلها الأول', 'team_task_already_running');
      const taskId = id('task'); const stamp = nowIso();
      try {
        tx(() => {
          run(`INSERT INTO team_task_sessions(id,user_id,title,category,thread_id,order_id,status,started_at,last_resumed_at,accumulated_seconds,note,idempotency_key,created_at,updated_at)
            VALUES(?,?,?,?,?,?,'running',?,?,0,?,?,?,?)`, taskId, user.id, title, category, threadId, orderId,
            stamp, stamp, String(body.note || '').trim().slice(0, 500) || null, idempotencyKey, stamp, stamp);
          audit(user.id, 'team_task', taskId, 'started', { title, category, threadId, orderId });
        });
      } catch (error) {
        if (String(error?.message || '').includes('idx_team_tasks_one_running'))
          throw httpError(409, 'عندك مهمة شغالة بالفعل؛ أوقفها أو اقفلها الأول', 'team_task_already_running');
        throw error;
      }
      return sendJson(res, 201, { task: teamTaskView(one('SELECT * FROM team_task_sessions WHERE id=?', taskId)) });
    }
    const teamTaskMatch = pathname.match(/^\/api\/team\/tasks\/([^/]+)\/(pause|resume|close)$/);
    if (teamTaskMatch && method === 'POST') {
      requireCap(user, 'team.tasks.use');
      rateLimit(req, 'admin', user.id);
      const [, taskId, action] = teamTaskMatch;
      const manage = hasCap(user, 'team.tasks.manage');
      const stamp = nowIso(); let result = null;
      tx(() => {
        const task = one('SELECT * FROM team_task_sessions WHERE id=?', taskId);
        if (!task) throw httpError(404, 'جلسة المهمة غير موجودة');
        if (task.user_id !== user.id && !manage)
          throw httpError(403, 'جلسة المهمة دي مش بتاعتك', 'team_task_forbidden');
        if (task.status === 'closed')
          throw httpError(409, 'جلسة المهمة مقفولة بالفعل', 'team_task_closed');
        const segment = task.status === 'running' && task.last_resumed_at
          ? Math.max(0, Math.floor((Date.parse(stamp) - Date.parse(task.last_resumed_at)) / 1000)) : 0;
        if (action === 'pause') {
          if (task.status !== 'running') throw httpError(409, 'المهمة مش شغالة دلوقتي', 'team_task_not_running');
          run(`UPDATE team_task_sessions SET status='paused', accumulated_seconds=accumulated_seconds+?,
            paused_at=?, last_resumed_at=NULL, updated_at=? WHERE id=? AND status='running'`, segment, stamp, stamp, taskId);
        } else if (action === 'resume') {
          if (task.status !== 'paused') throw httpError(409, 'المهمة مش موقوفة دلوقتي', 'team_task_not_paused');
          if (one("SELECT id FROM team_task_sessions WHERE user_id=? AND status='running' AND id<>?", task.user_id, taskId))
            throw httpError(409, 'عندك مهمة تانية شغالة؛ أوقفها أو اقفلها الأول', 'team_task_already_running');
          try {
            run(`UPDATE team_task_sessions SET status='running', last_resumed_at=?, paused_at=NULL, updated_at=?
              WHERE id=? AND status='paused'`, stamp, stamp, taskId);
          } catch (error) {
            if (String(error?.message || '').includes('idx_team_tasks_one_running'))
              throw httpError(409, 'عندك مهمة تانية شغالة؛ أوقفها أو اقفلها الأول', 'team_task_already_running');
            throw error;
          }
        } else {
          run(`UPDATE team_task_sessions SET status='closed', accumulated_seconds=accumulated_seconds+?,
            closed_at=?, closed_by=?, last_resumed_at=NULL, note=COALESCE(?,note), updated_at=?
            WHERE id=? AND status<>'closed'`, segment, stamp, user.id,
            String(body.note || '').trim().slice(0, 500) || null, stamp, taskId);
        }
        result = one('SELECT * FROM team_task_sessions WHERE id=?', taskId);
        audit(user.id, 'team_task', taskId, action === 'pause' ? 'paused' : action === 'resume' ? 'resumed' : 'closed',
          { ownerId: task.user_id, elapsedSeconds: teamTaskView(result).elapsedSeconds, managed: task.user_id !== user.id });
      });
      return sendJson(res, 200, { task: teamTaskView(result) });
    }
    // ---- Power: capabilities / users / accounting / fees ----
    if (pathname.startsWith('/api/admin/power/')) {
      requireRole(user, PRIVILEGED_ROLES);
      rateLimit(req, 'admin', user.id);
      if (method === 'GET' && pathname === '/api/admin/power/overview') {
        requireCap(user, 'dashboard.view');
        // Section-scoped loading: ?section= returns only that admin
        // section's slice (queries for other sections never run).
        // No section = legacy full payload for compatibility.
        const section = url.searchParams.get('section');
        const POWER_SECTION_SLICES = {
          overview: ['support', 'audit'],
          users: ['users'], orders: ['users'], support: ['users', 'support'],
          capabilities: ['capabilities', 'grants', 'users'],
          accounting: ['users'], exemptions: ['users', 'feeExemptions'],
        };
        if (section && !POWER_SECTION_SLICES[section]) throw httpError(422, 'قسم الإدارة غير صحيح', 'invalid_admin_section');
        const want = (slice) => !section || POWER_SECTION_SLICES[section].includes(slice);
        const canUsers = want('users') && (hasCap(user, 'users.view') || hasCap(user, 'users.view_limited'));
        const powerUsersParams = pageParams(url, { limitParam: 'usersLimit', cursorParam: 'usersCursor' });
        // Server-side user search (admin/developer audit): searching only
        // the loaded first page silently reported «no results» for older
        // accounts and captains. Every word must match; phone/email are
        // searchable only with full users.view, never as an oracle for
        // the limited view whose list masks them.
        const usersQuery = String(url.searchParams.get('usersQuery') || '').trim();
        const usersRole = String(url.searchParams.get('usersRole') || '').trim();
        if (usersRole && !SWITCHABLE_ROLES.includes(usersRole))
          throw httpError(422, 'دور البحث غير صحيح', 'invalid_users_role');
        const userWords = domain.normalizeArabicSearch(usersQuery).split(' ').filter(Boolean);
        if (usersQuery.length > 100 || userWords.length > 6)
          throw httpError(422, 'البحث طويل؛ اكتب لحد 6 كلمات', 'search_query_too_long');
        const userRoleLabelSql = `CASE u.role WHEN 'customer' THEN 'عميل راكب' WHEN 'captain' THEN 'كابتن'
          WHEN 'admin' THEN 'مدير اداره' WHEN 'support' THEN 'خدمه عملاء دعم' WHEN 'developer' THEN 'مطور' ELSE '' END`;
        const userStatusLabelSql = `CASE u.status WHEN 'active' THEN 'نشط' WHEN 'suspended' THEN 'موقوف'
          WHEN 'banned' THEN 'محظور' WHEN 'closed' THEN 'مغلق' WHEN 'disabled' THEN 'معطل' ELSE '' END`;
        const userSearchColumns = ['u.name', 'u.id',
          ...(hasCap(user, 'users.view') ? ['u.phone', 'u.email'] : [])]
          .map((column) => domain.arabicSearchSql(column));
        userSearchColumns.push(userRoleLabelSql, userStatusLabelSql,
          domain.arabicSearchSql('u.granted_roles'));
        const userSearchSql = userWords.map(() =>
          ` AND (${userSearchColumns.map((column) => `${column} LIKE ?`).join(' OR ')})`).join('');
        const userSearchParams = userWords.flatMap((word) =>
          userSearchColumns.map(() => `%${word}%`));
        const userRoleSql = usersRole
          ? ` AND (u.role=? OR u.active_role=? OR u.granted_roles LIKE ?)` : '';
        const userRoleParams = usersRole ? [usersRole, usersRole, `%"${usersRole}"%`] : [];
        const usersTotal = canUsers ? Number(one(`SELECT COUNT(*) c FROM users u
          WHERE 1=1${userRoleSql}${userSearchSql}`, ...userRoleParams, ...userSearchParams)?.c || 0) : 0;
        const powerUsersPage = pageSlice(canUsers ? all(`SELECT u.* FROM users u
          WHERE 1=1${userRoleSql}${userSearchSql}
          ${powerUsersParams.cursor ? 'AND (u.created_at<? OR (u.created_at=? AND u.id<?))' : ''}
          ORDER BY u.created_at DESC, u.id DESC LIMIT ?`,
          ...userRoleParams, ...userSearchParams,
          ...(powerUsersParams.cursor ? [powerUsersParams.cursor[0], powerUsersParams.cursor[0], powerUsersParams.cursor[1]] : []),
          powerUsersParams.limit + 1) : [], powerUsersParams.limit, (u) => [u.created_at, u.id]);
        if (canUsers) powerUsersPage.pagination = { ...powerUsersPage.pagination,
          total: usersTotal, query: usersQuery, role: usersRole || null };
        const payload = { section: section || 'all', myCapabilities: capabilitiesFor(user) };
        if (user.role === 'developer' && hasCap(user, 'system.manage')) payload.incidentSwitches = incidentSwitches();
        if (want('capabilities')) payload.capabilities = CAPABILITY_CATALOG.map(([key, label, group]) => ({ key, label, group }));
        if (want('grants')) payload.grants = hasCap(user, 'capabilities.manage')
          ? all('SELECT * FROM capability_grants ORDER BY updated_at DESC LIMIT 500') : [];
        if (want('users')) {
          payload.users = canUsers ? powerUsersPage.page.map((u) => actorUserView(user, u, { list: true })) : [];
          payload.pagination = { users: canUsers ? powerUsersPage.pagination : null };
        }
        if (!section) {
          payload.accounting = hasCap(user, 'accounting.view') ? accountingSummary(url.searchParams.get('from'), url.searchParams.get('to'), url.searchParams.get('userId')) : null;
          payload.ledger = hasCap(user, 'accounting.view') ? all('SELECT * FROM ledger ORDER BY created_at DESC LIMIT 200') : [];
          const settingsView = hasCap(user, 'settings.view')
            ? domain.generalSettingsView(all("SELECT * FROM system_settings WHERE key NOT LIKE 'reverse:%' AND key NOT LIKE 'search:%' AND key NOT LIKE 'privacy:%' AND key NOT LIKE 'incident.kill.%' AND key NOT IN ('nominatim:gate','nominatim:last_call') ORDER BY key"))
            : { settings: [], hiddenCount: 0 };
          payload.settings = settingsView.settings;
          payload.settingsHiddenCount = settingsView.hiddenCount;
        }
        if (want('feeExemptions')) payload.feeExemptions = hasCap(user, 'fees.view') || hasCap(user, 'fees.exempt') ? all('SELECT * FROM fee_exemptions ORDER BY created_at DESC LIMIT 200') : [];
        if (want('support')) payload.support = one(`SELECT
          COALESCE(SUM(status='open'),0) open, COALESCE(SUM(status='pending'),0) pending,
          COALESCE(SUM(assigned_to IS NULL AND status<>'closed'),0) unassigned FROM support_threads`);
        if (want('audit')) payload.audit = hasCap(user, 'audit.view') ? all('SELECT * FROM audit_log ORDER BY created_at DESC,id DESC LIMIT 12') : [];
        return sendJson(res, 200, payload);
      }
      if (pathname === '/api/admin/power/incident-switches' && ['GET', 'POST'].includes(method)) {
        requireCap(user, 'system.manage');
        if (user.role !== 'developer') throw httpError(403, 'مفاتيح إيقاف الحوادث للمطور فقط', 'incident_switch_developer_only');
        if (method === 'GET') { const switches = incidentSwitches(); return sendJson(res, 200, { ok: true, incidentSwitches: switches, switches }); }
        const name = String(body.name || '');
        if (!domain.INCIDENT_SWITCHES[name]) throw httpError(422, 'مفتاح الإيقاف غير صحيح', 'incident_switch_invalid');
        if (typeof body.paused !== 'boolean') throw httpError(422, 'حدد إيقاف أو تشغيل المفتاح', 'incident_switch_paused_required');
        const reason = cleanReason(body);
        const before = incidentSwitch(name);
        const stamp = nowIso();
        tx(() => {
          run(`INSERT INTO system_settings VALUES(?,?,?,?) ON CONFLICT(key) DO UPDATE
            SET value=excluded.value, updated_by=excluded.updated_by, updated_at=excluded.updated_at`,
            domain.INCIDENT_SWITCHES[name].key,
            JSON.stringify({ paused: body.paused, reason }), user.id, stamp);
          audit(user.id, 'incident_switch', name, body.paused ? 'paused' : 'resumed',
            { reason, fromPaused: before.paused, toPaused: body.paused, corrupt: before.corrupt });
        });
        const switches = incidentSwitches(); return sendJson(res, 200, { ok: true, incidentSwitch: incidentSwitch(name), switch: incidentSwitch(name), incidentSwitches: switches, switches });
      }
      if (method === 'POST' && pathname === '/api/admin/power/capabilities') {
        requireCap(user, 'capabilities.manage');
        const subjectType = String(body.subjectType || ''); const subjectId = String(body.subjectId || '');
        const capability = String(body.capability || ''); const action = String(body.action || 'grant');
        const reason = cleanReason(body);
        if (!['role','user'].includes(subjectType) || !CAPABILITY_KEYS.includes(capability) || !['grant','revoke','deny'].includes(action)) throw httpError(422, 'بيانات الصلاحية غير صحيحة');
        if (subjectType === 'role' && !PRIVILEGED_ROLES.includes(subjectId)) throw httpError(422, 'الدور غير صحيح');
        const subjectUser = subjectType === 'user' ? one('SELECT * FROM users WHERE id=?', subjectId) : null;
        if (subjectType === 'user' && !subjectUser) throw httpError(404, 'المستخدم غير موجود');
        if (action === 'grant' && capability.startsWith('coupons.') && ((subjectType === 'role' && subjectId === 'support')
          || (subjectUser && [baseRole(subjectUser), ...grantedRoles(subjectUser)].includes('support')
            && ![baseRole(subjectUser), ...grantedRoles(subjectUser)].some((role) => ['admin','developer'].includes(role))))) {
          throw httpError(403, 'الكوبونات للمطور والمدير فقط', 'coupon_support_forbidden');
        }
        if (user.role !== 'developer' && !hasCap(user, capability)) throw httpError(403, 'لا يمكنك منح صلاحية لا تملكها');
        if (action === 'grant' && user.role !== 'developer') {
          const ownRoles = new Set([user.role, baseRole(user), ...grantedRoles(user)]);
          if (capability === 'capabilities.manage' || (subjectType === 'user' && subjectId === user.id)
            || (subjectType === 'role' && ownRoles.has(subjectId))) {
            throw httpError(403, 'لا يمكنك منح نفسك أو دورك صلاحيات، ومنح إدارة الصلاحيات للمطور فقط', 'capability_self_grant_forbidden');
          }
        }
        // C-04: 'deny' is a first-class individual override; a plain
        // 'revoke' of a role-default capability (no grant row to revoke)
        // also lands as a deny, so the UI toggle actually restricts.
        let effectiveAction = action;
        const existingGrant = one('SELECT * FROM capability_grants WHERE subject_type=? AND subject_id=? AND capability=?', subjectType, subjectId, capability);
        const subjectRoles = subjectType === 'role' ? [subjectId] : privilegedRolesOf(subjectUser);
        const isDefaultCap = subjectRoles.some((role) => (ROLE_CAPABILITY_DEFAULTS[role] || []).includes(capability));
        if (action === 'revoke' && isDefaultCap && !(existingGrant && !existingGrant.revoked_at)) effectiveAction = 'deny';
        if (effectiveAction === 'deny' && user.role !== 'developer'
          && (subjectId === 'developer' || (subjectUser && isSuperAccount(subjectUser))))
          throw httpError(403, 'حجب صلاحيات المطور للمطور فقط', 'capability_deny_developer_forbidden');
        if (effectiveAction === 'deny' && ['capabilities.manage','system.manage','settings.manage'].includes(capability)
          && ((subjectType === 'user' && subjectId === user.id)
            || (subjectType === 'role' && [user.role, baseRole(user), ...grantedRoles(user)].includes(subjectId))))
          throw httpError(403, 'لا يمكنك حجب صلاحية إدارة النظام عن نفسك أو دورك', 'capability_deny_self_lockout_forbidden');
        const expiresAt = ['grant','deny'].includes(effectiveAction) ? (body.expiresAt || null) : null;
        if (action === 'grant' && !expiresAt) throw httpError(422, 'تاريخ انتهاء المنح الاستثنائي إلزامي', 'capability_expiry_required');
        if (expiresAt && !(Date.parse(expiresAt) > Date.now())) throw httpError(422, 'تاريخ انتهاء الصلاحية غير صحيح', 'capability_expiry_invalid');
        if (expiresAt && Date.parse(expiresAt) > Date.now() + CAPABILITY_GRANT_MAX_MS) throw httpError(422, 'المنح الاستثنائي بحد أقصى 90 يومًا', 'capability_expiry_too_long');
        tx(() => {
          if (effectiveAction === 'revoke'
            && !(existingGrant && !existingGrant.revoked_at)) {
            throw httpError(409, 'لا توجد صلاحية ممنوحة لإلغائها', 'capability_grant_not_found');
          }
          if (effectiveAction !== 'revoke') run(`INSERT INTO capability_grants(id,subject_type,subject_id,capability,effect,granted_by,reason,expires_at,revoked_at,created_at,updated_at)
            VALUES(?,?,?,?,?,?,?,?,NULL,?,?) ON CONFLICT(subject_type,subject_id,capability)
            DO UPDATE SET effect=excluded.effect, granted_by=excluded.granted_by, reason=excluded.reason, expires_at=excluded.expires_at, revoked_at=NULL, created_at=excluded.created_at, updated_at=excluded.updated_at`,
            id('cap'), subjectType, subjectId, capability, effectiveAction, user.id, reason, expiresAt, nowIso(), nowIso());
          else run('UPDATE capability_grants SET revoked_at=?, reason=?, updated_at=? WHERE subject_type=? AND subject_id=? AND capability=?', nowIso(), reason, nowIso(), subjectType, subjectId, capability);
          audit(user.id, 'capability', `${subjectType}:${subjectId}`, effectiveAction, { capability, effect: effectiveAction === 'revoke' ? null : effectiveAction, reason, expiresAt, grantedByRole: user.role, subjectType, subjectId });
          if (subjectType === 'user') notify(subjectId, 'تحديث صلاحيات حسابك', effectiveAction === 'grant' ? 'اتضافت ليك صلاحية جديدة.' : 'اتسحبت منك صلاحية.');
        });
        return sendJson(res, 200, { ok: true, grants: all('SELECT * FROM capability_grants ORDER BY updated_at DESC LIMIT 500') });
      }
      const powerUser = pathname.match(/^\/api\/admin\/power\/users\/([^/]+)\/action$/);
      if (method === 'POST' && powerUser) {
        const target = one('SELECT * FROM users WHERE id=?', powerUser[1]);
        if (!target) throw httpError(404, 'المستخدم غير موجود');
        const action = String(body.action || ''); const reason = cleanReason(body);
        const capFor = { mode: 'users.mode', ban: 'users.ban', close: 'users.ban', reactivate: 'users.ban', revoke_sessions: 'users.sessions', force_profile: 'users.manage' }[action];
        if (!capFor) throw httpError(422, 'الإجراء غير صحيح');
        requireCap(user, capFor);
        assertUserDisciplineAllowed(user, target, action, body);
        if (action === 'mode' && target.id === user.id) {
          const requestedRoles = [...new Set((Array.isArray(body.roles) ? body.roles : [body.activeRole || body.role]).filter((r) => SWITCHABLE_ROLES.includes(r)))];
          if (selfPrivilegedGrantAttempt(body, target, requestedRoles)) {
            audit(user.id, 'user', target.id, 'mode_self_grant_denied', { reason, roles: requestedRoles, actorRole: user.role });
            if (requestedRoles.includes('developer') && user.role !== 'developer') {
              throw httpError(403, 'منح وضع المطور للمطور فقط', 'developer_grant_forbidden');
            }
            throw httpError(403, 'لا يمكنك منح أو تجديد وضعك الإداري بنفسك', 'mode_self_escalation_forbidden');
          }
        }
        tx(() => {
          if (action === 'mode') {
            const roles = [...new Set((Array.isArray(body.roles) ? body.roles : [body.activeRole || body.role]).filter((r) => SWITCHABLE_ROLES.includes(r)))];
            if (!roles.length) throw httpError(422, 'اختر وضع الحساب');
            if (roles.includes('developer') && user.role !== 'developer') throw httpError(403, 'منح وضع المطور للمطور فقط', 'developer_grant_forbidden');
            if (roles.includes('admin') && !['admin','developer'].includes(user.role)) throw httpError(403, 'منح وضع المدير للمدير والمطور فقط', 'admin_grant_forbidden');
            if (user.role === 'support' && roles.some((r) => PRIVILEGED_ROLES.includes(r))) throw httpError(403, 'منح أي وضع إداري للمدير والمطور فقط', 'privileged_grant_forbidden');
            // Mode scope: nobody escalates their own account through the
            // power action, and only a developer may reshape an account that
            // already holds admin/developer modes (no demoting the owner
            // from a lesser privileged session).
            const targetRoles = grantedRoles(target);
            if (target.id === user.id && selfPrivilegedGrantAttempt(body, target, roles)) {
              throw httpError(403, 'لا يمكنك منح أو تجديد وضعك الإداري بنفسك', 'mode_self_escalation_forbidden');
            }
            if (target.id !== user.id && user.role !== 'developer'
              && (targetRoles.includes('developer') || targetRoles.includes('admin') || ['developer','admin'].includes(baseRole(target)))) {
              throw httpError(403, 'تعديل وضع حساب إداري للمطور فقط', 'mode_admin_target_forbidden');
            }
            const activeRole = roles.includes(body.activeRole) ? body.activeRole : roles[0];
            const expiryPlan = roleGrantExpiryPlan(body, target, roles, baseRole(target), user.role);
            const temporaryRoles = expiryPlan ? Object.keys(JSON.parse(expiryPlan)) : [];
            // A temporary role must never be promoted to the permanent base
            // role; expiry then falls back to the account's real base.
            const base = ['customer','captain','admin'].includes(roles[0]) && !temporaryRoles.includes(roles[0]) ? roles[0] : baseRole(target);
            run('UPDATE users SET role=?, multi_role_enabled=?, granted_roles=?, granted_role_expiries=?, active_role=?, verification_status=CASE WHEN ? THEN (CASE WHEN verification_status=\'not_required\' THEN \'pending\' ELSE verification_status END) ELSE verification_status END WHERE id=?',
              base, roles.length > 1 || PRIVILEGED_ROLES.includes(activeRole) || temporaryRoles.length ? 1 : 0, JSON.stringify(roles), expiryPlan, activeRole, roles.includes('captain') ? 1 : 0, target.id);
            if (roles.includes('captain')) run('INSERT OR IGNORE INTO point_wallets VALUES(?,0)', target.id);
            // Privilege reshape revokes the target's device sessions: live
            // tokens must never silently gain or keep a changed mode; the
            // next sign-in issues the new scope explicitly.
            run('DELETE FROM sessions WHERE user_id=?', target.id);
          } else if (action === 'ban') {
            if (body.permanent !== undefined && typeof body.permanent !== 'boolean')
              throw httpError(422, 'حدد هل الحظر دائم أم مؤقت', 'ban_permanent_invalid');
            const permanent = body.permanent === true;
            const hours = body.durationHours;
            if (!permanent && (typeof hours !== 'number' || !Number.isFinite(hours)
              || !(hours > 0 && hours <= 24 * 365))) throw httpError(422, 'حدد مدة الحظر بالساعات أو اختر دائم', 'ban_duration_invalid');
            // ban_reason is the ban's own column: never overwrite
            // suspension_reason, which may carry a safety-hold reason
            // that must survive the ban and its lifting.
            run("UPDATE users SET status='suspended', ban_until=?, ban_reason=?, closed_at=NULL WHERE id=?",
              permanent ? null : new Date(Date.now() + hours * 3600 * 1000).toISOString(), reason, target.id);
            run('DELETE FROM sessions WHERE user_id=?', target.id);
          } else if (action === 'close') {
            run("UPDATE users SET status='closed', closed_at=?, ban_until=NULL, ban_reason=? WHERE id=?", nowIso(), reason, target.id);
            run('DELETE FROM sessions WHERE user_id=?', target.id);
          } else if (action === 'reactivate') {
            const changed = run("UPDATE users SET status='active', ban_until=NULL, ban_reason=NULL, closed_at=NULL WHERE id=? AND status IN ('suspended','closed') AND deleted_at IS NULL", target.id);
            if (!changed.changes) throw httpError(409, 'الحساب ده مش مؤهل لإعادة التفعيل؛ الحساب المحذوف لا يرجع', 'account_not_reactivatable');
          } else if (action === 'revoke_sessions') {
            run('DELETE FROM sessions WHERE user_id=?', target.id);
          } else if (action === 'force_profile') {
            run('UPDATE users SET force_profile_completion=? WHERE id=?', body.enabled === false ? 0 : 1, target.id);
          }
          audit(user.id, 'user', target.id, `power_${action}`, { reason, actorRole: user.role, before: { status: target.status, roles: grantedRoles(target), activeRole: target.active_role || baseRole(target), banUntil: target.ban_until || null, forceProfileCompletion: Boolean(target.force_profile_completion) }, roles: action === 'mode' ? [...new Set((Array.isArray(body.roles) ? body.roles : [body.activeRole || body.role]).filter((r) => SWITCHABLE_ROLES.includes(r)))] : (body.roles || null), activeRole: body.activeRole || null, roleExpiresAt: action === 'mode' ? roleGrantExpiries(one('SELECT granted_role_expiries FROM users WHERE id=?', target.id)) : null, durationHours: body.durationHours || null, permanent: Boolean(body.permanent) });
          if (target.id !== user.id) notify(target.id, 'تحديث على حسابك', action === 'ban' ? `اتوقف حسابك${body.permanent === true ? ' من غير تاريخ انتهاء مسجل' : ` لحد ${new Date(Date.now() + body.durationHours * 3600000).toISOString()}`}. السبب: ${reason}. تقدر تقدم اعتراض من «حسابك موقوف؟» في شاشة الدخول.` : { mode: 'اتغير وضع حسابك.', close: `اتقفل حسابك. السبب: ${reason}. تقدر تقدم اعتراض من «حسابك موقوف؟» في شاشة الدخول.`, reactivate: 'رجع حسابك نشطًا.', revoke_sessions: 'اتقفلت جلسات حسابك على الأجهزة.', force_profile: 'محتاج تكمل بيانات حسابك.' }[action]);
        });
        return sendJson(res, 200, { ok: true, user: actorUserView(user, one('SELECT * FROM users WHERE id=?', target.id)) });
      }
      if (method === 'POST' && pathname === '/api/admin/power/fee-exemptions') {
        requireCap(user, 'fees.exempt');
        if (user.role === 'support') throw httpError(403, 'إعفاءات الرسوم للمدير والمطور فقط؛ خدمة العملاء تخفض رسوم طلب محدد حتى 50% بملاحظة للمدير', 'support_fee_discount_limit');
        const kind = String(body.kind || 'orders'); const reason = cleanReason(body);
        if (!['orders','time','percent','fixed'].includes(kind)) throw httpError(422, 'نوع الإعفاء غير صحيح');
        const op = feeExemptionOperation(body, kind, reason);
        const orders = op.orders; const amount = op.amount;
        if ((op.amountInput !== null && !Number.isFinite(op.amountInput))
          || (op.ordersInput !== null && !Number.isFinite(op.ordersInput)))
          throw httpError(422, 'قيم الإعفاء غير صحيحة');
        if (kind === 'orders' && !(orders > 0 && orders <= 100)) throw httpError(422, 'عدد طلبات الإعفاء غير صحيح');
        if (kind === 'percent' && !(amount > 0 && amount <= 100)) throw httpError(422, 'نسبة الإعفاء من 1 إلى 100');
        if (kind === 'fixed' && !(amount > 0 && amount <= FINANCIAL_SINGLE_ACTOR_CAP_EGP)) throw httpError(422, 'مبلغ الإعفاء غير صحيح');
        const key = String(req.headers['idempotency-key'] || body.idempotencyKey || '').trim() || null;
        // Exact retry wins over target/expiry re-validation; a different
        // operation under the same key is a 409, never a false duplicate.
        if (key && assertFeeExemptionIdempotency(one('SELECT * FROM fee_exemptions WHERE idempotency_key=?', key), op))
          return sendJson(res, 200, { ok: true, exemption: one('SELECT * FROM fee_exemptions WHERE idempotency_key=?', key), duplicatePrevented: true });
        assertIncidentOpen('money');
        const target = one('SELECT * FROM users WHERE id=?', op.userId);
        if (!target) throw httpError(404, 'المستخدم غير موجود');
        assertNotSelfDealing(user, target.id);
        if (kind === 'time' && !(op.expiresAt && Date.parse(op.expiresAt) > Date.now())) throw httpError(422, 'حدد تاريخ انتهاء الإعفاء');
        if (kind === 'time' && Date.parse(op.expiresAt) > Date.now() + 90 * 24 * 60 * 60 * 1000) throw httpError(422, 'إعفاء الفترة بحد أقصى 90 يومًا للمنح الواحد');
        const exemptionId = id('feeex');
        // Recheck inside the immediate transaction: a concurrent grant with
        // the same key either matches exactly (duplicate, no second grant,
        // ledger, audit or notification) or conflicts with 409.
        const outcome = tx(() => {
          if (key) {
            const existing = one('SELECT * FROM fee_exemptions WHERE idempotency_key=?', key);
            if (assertFeeExemptionIdempotency(existing, op)) return { exemption: existing, duplicatePrevented: true };
          }
          run(`INSERT INTO fee_exemptions(id,user_id,kind,amount,orders_total,orders_remaining,starts_at,expires_at,status,reason,created_by,idempotency_key,created_at,updated_at)
            VALUES(?,?,?,?,?,?,?,?, 'active',?,?,?,?,?)`, exemptionId, target.id, kind, amount,
            orders, orders, op.startsAt, op.expiresAt, reason, user.id, key, nowIso(), nowIso());
          run('INSERT INTO ledger VALUES(?,?,?,?,?,?,?,?)', id('led'), target.id, null, 'fee_exemption_granted', 0, `fee_exemption:${exemptionId}`,
            ledgerMetadata({ operation: 'fee_exemption_grant', idempotencyKey: key, userId: target.id, kind,
              amountInput: op.amountInput, ordersInput: op.ordersInput, amount, orders,
              startsAt: op.startsAt, expiresAt: op.expiresAt, reason }), nowIso());
          audit(user.id, 'fee_exemption', exemptionId, 'granted', { userId: target.id, kind, amount, orders, startsAt: op.startsAt, expiresAt: op.expiresAt, reason });
          notify(target.id, 'إعفاء من رسوم المنصة', kind === 'orders' ? `حصلت على إعفاء رسوم ${orders} طلب.` : 'حصلت على إعفاء من رسوم المنصة لفترة محددة.');
          return { exemption: one('SELECT * FROM fee_exemptions WHERE id=?', exemptionId), duplicatePrevented: false };
        });
        return sendJson(res, outcome.duplicatePrevented ? 200 : 201,
          { ok: true, exemption: outcome.exemption, ...(outcome.duplicatePrevented ? { duplicatePrevented: true } : {}) });
      }
      const feeExRevoke = pathname.match(/^\/api\/admin\/power\/fee-exemptions\/([^/]+)\/revoke$/);
      if (method === 'POST' && feeExRevoke) {
        requireCap(user, 'fees.exempt');
        if (user.role === 'support') throw httpError(403, 'إعفاءات الرسوم للمدير والمطور فقط؛ خدمة العملاء تخفض رسوم طلب محدد حتى 50% بملاحظة للمدير', 'support_fee_discount_limit');
        const grant = one('SELECT * FROM fee_exemptions WHERE id=?', feeExRevoke[1]);
        if (!grant) throw httpError(404, 'الإعفاء غير موجود');
        const reason = cleanReason(body);
        let duplicatePrevented = false;
        tx(() => {
          const changed = run("UPDATE fee_exemptions SET status='revoked', revoked_by=?, revoked_at=?, updated_at=? WHERE id=? AND status='active'", user.id, nowIso(), nowIso(), grant.id);
          duplicatePrevented = !changed.changes;
          if (changed.changes) audit(user.id, 'fee_exemption', grant.id, 'revoked', {
            reason, userId: grant.user_id, kind: grant.kind, amount: grant.amount,
            ordersRemaining: grant.orders_remaining, fromStatus: grant.status, toStatus: 'revoked',
            effect: 'stops_future_fee_exemption_without_deleting_history',
          });
        });
        return sendJson(res, 200, { ok: true, duplicatePrevented, exemption: one('SELECT * FROM fee_exemptions WHERE id=?', grant.id) });
      }
      const captainFeeOrders = pathname.match(/^\/api\/admin\/power\/captains\/([^/]+)\/orders$/);
      if (method === 'GET' && captainFeeOrders) {
        requireCap(user, 'fees.adjust');
        const captain = one('SELECT * FROM users WHERE id=?', decodeURIComponent(captainFeeOrders[1]));
        if (!captain || !hasGrantedRole(captain, 'captain')) throw httpError(404, 'الكابتن غير موجود');
        const page = pageParams(url, { defaultLimit: 30, maxLimit: 50 });
        const query = String(url.searchParams.get('q') || '').trim();
        // Arabic-normalized word search: «ابره» finds «إبرة» and Arabic
        // digits find Latin digits. Every word must match somewhere in
        // the fields this capability already exposes; no distance or
        // priority ordering is introduced.
        const words = domain.normalizeArabicSearch(query).split(' ').filter(Boolean);
        if (query.length > 100 || words.length > 6)
          throw httpError(422, 'البحث طويل؛ اكتب لحد 6 كلمات', 'search_query_too_long');
        // Status/type are stored in English but shown in Arabic, so the
        // Arabic labels staff actually see are searchable too («خلص»
        // finds completed, «اشتريلي» finds purchase). Labels are written
        // pre-normalized to match the normalized query words.
        const statusLabelSql = `CASE o.status
          WHEN 'published' THEN 'مستني عروض منشور' WHEN 'offers_available' THEN 'وصلت عروض'
          WHEN 'negotiating' THEN 'في تفاوض' WHEN 'awaiting_customer_approval' THEN 'مستني موافقه العميل'
          WHEN 'captain_selected' THEN 'اتختار الكابتن' WHEN 'en_route_pickup' THEN 'رايح يستلم'
          WHEN 'arrived_pickup' THEN 'وصل للمكان' WHEN 'awaiting_price_approval' THEN 'مستني موافقه السعر'
          WHEN 'purchased_or_received' THEN 'استلم طلبك' WHEN 'en_route_customer' THEN 'في الطريق ليك'
          WHEN 'delivered' THEN 'اتسلم كود التاكيد مطلوب' WHEN 'completed' THEN 'خلص مكتمل منتهي'
          WHEN 'cancelled' THEN 'اتلغي ملغي الغاء' WHEN 'disputed' THEN 'في نزاع' ELSE '' END`;
        const typeLabelSql = `CASE o.type WHEN 'ride' THEN 'وصلني رحله مشوار'
          WHEN 'purchase' THEN 'اشتريلي شراء' WHEN 'pickup_delivery' THEN 'وصل حاجه توصيل' ELSE '' END`;
        const searchColumns = [...['o.id', 'o.details', 'o.status', 'o.type']
          .map((column) => domain.arabicSearchSql(column)), statusLabelSql, typeLabelSql];
        const searchSql = words.map(() =>
          ` AND (${searchColumns.map((column) => `${column} LIKE ?`).join(' OR ')})`).join('');
        const searchParams = words.flatMap((word) =>
          searchColumns.map(() => `%${word}%`));
        const total = Number(one(`SELECT COUNT(*) c FROM orders o WHERE o.captain_id=?${searchSql}`,
          captain.id, ...searchParams)?.c || 0);
        const rows = all(`SELECT o.id,o.captain_id,o.type,o.status,o.details,o.proposed_fare,o.final_fare,
            o.platform_fee,o.standard_platform_fee,o.customer_fee,o.customer_fee_free_applied,o.debt_applied_at,o.created_at,o.completed_at,
            COALESCE((SELECT SUM(l.amount) FROM ledger l WHERE l.order_id=o.id
              AND (l.type IN (${FEE_RELIEF_LEDGER_TYPES.map(() => '?').join(',')})
                OR (l.type='reversal' AND EXISTS (SELECT 1 FROM ledger original
                  WHERE original.reference=json_extract(l.metadata,'$.reversesReference')
                    AND original.type IN (${FEE_RELIEF_LEDGER_TYPES.map(() => '?').join(',')}))))),0) prior_relief
          FROM orders o WHERE o.captain_id=?${searchSql}
          ${page.cursor ? 'AND (o.created_at<? OR (o.created_at=? AND o.id<?))' : ''}
          ORDER BY o.created_at DESC, o.id DESC LIMIT ?`,
          ...FEE_RELIEF_LEDGER_TYPES, ...FEE_RELIEF_LEDGER_TYPES, captain.id, ...searchParams,
          ...(page.cursor ? [page.cursor[0], page.cursor[0], page.cursor[1]] : []), page.limit + 1);
        const sliced = pageSlice(rows, page.limit, (row) => [row.created_at, row.id]);
        return sendJson(res, 200, { ok: true, captain: { id: captain.id, name: captain.name },
          captainDebt: captainDebtView(captain.id),
          orders: sliced.page.map((row) => captainFeeOrderView(row, Number(row.prior_relief || 0))),
          total, pagination: { ...sliced.pagination, total } });
      }
const captainDebtSettlement = pathname.match(/^\/api\/admin\/power\/captains\/([^/]+)\/debt-settlements$/);
      if (method === 'POST' && captainDebtSettlement) {
        requireCap(user, 'accounting.adjust');
        assertIncidentOpen('money');
        const captain = one('SELECT * FROM users WHERE id=?', decodeURIComponent(captainDebtSettlement[1]));
        if (!captain || !hasGrantedRole(captain, 'captain')) throw httpError(404, 'الكابتن غير موجود');
        assertNotSelfDealing(user, captain.id);
        const amount = domain.money(body.amount);
        if (amount === null || amount <= 0) throw httpError(422, 'اكتب مبلغ سداد صحيح أكبر من صفر', 'debt_settlement_amount_invalid');
        const methodName = ['cash','instapay','wallet','bank','other'].includes(body.method) ? body.method : 'other';
        const referenceText = String(body.reference || '').trim().slice(0, 120) || null;
        const note = cleanReason(body, false);
        const key = String(req.headers['idempotency-key'] || body.idempotencyKey || '').trim();
        if (key.length < 8) throw httpError(422, 'مفتاح منع التكرار مطلوب', 'idempotency_key_required');
        const reference = ledgerIdempotencyReference('captain_debt_settlement', key);
        const existing = one('SELECT * FROM ledger WHERE reference=?', reference);
        if (existing) {
          if (existing.user_id !== captain.id || Number(existing.amount) !== amount
            || existing.type !== 'captain_debt_settlement')
            throw httpError(409, 'مفتاح منع التكرار مستخدم في عملية أخرى', 'debt_settlement_idempotency_conflict');
          return sendJson(res, 200, { ok: true, duplicatePrevented: true,
            captainDebt: captainDebtView(captain.id) });
        }
        let result = null;
        tx(() => {
          const before = captainDebtView(captain.id);
          if (amount > before.debt + 0.001)
            throw httpError(422, `مبلغ السداد أكبر من مديونية الكابتن الحالية (${before.debt} جنيهًا)`, 'debt_settlement_exceeds_debt');
          const stamp = nowIso();
          run('INSERT INTO ledger VALUES(?,?,?,?,?,?,?,?)', id('led'), captain.id, null,
            'captain_debt_settlement', amount, reference,
            ledgerMetadata({ method: methodName, reference: referenceText, note,
              idempotencyKey: key, debtBefore: before.debt,
              debtAfter: domain.money(before.debt - amount), by: user.id, byRole: user.role }), stamp);
          const after = syncCaptainDebt(captain.id);
          audit(user.id, 'user', captain.id, 'captain_debt_settlement',
            { amount, method: methodName, reference: referenceText, note,
              debtBefore: before.debt, debtAfter: after.debt });
          notify(captain.id, 'اتسجل سداد من مديونيتك',
            `اتسجل سداد ${amount} جنيهًا. اللي عليك لانجوبيا دلوقتي ${after.debt} جنيهًا.`);
          result = after;
        });
        return sendJson(res, 201, { ok: true, duplicatePrevented: false,
          amount, captainDebt: result });
      }
      const feeAdjustPreview = pathname.match(/^\/api\/admin\/power\/orders\/([^/]+)\/fee-adjustment\/preview$/);
      if (method === 'POST' && feeAdjustPreview) {
        requireCap(user, 'fees.adjust');
        const order = getOrder(decodeURIComponent(feeAdjustPreview[1]));
        assertNotSelfDealing(user, null, order);
        return sendJson(res, 200, { ok: true,
          feeAdjustmentPreview: feeAdjustmentCalculation(user, order, body) });
      }
      const feeAdjust = pathname.match(/^\/api\/admin\/power\/orders\/([^/]+)\/fee-adjustment$/);
      if (method === 'POST' && feeAdjust) {
        requireCap(user, 'fees.adjust');
        const order = getOrder(feeAdjust[1]);
        assertNotSelfDealing(user, null, order);
        const reason = cleanReason(body);
        const preview = feeAdjustmentCalculation(user, order, body);
        const { mode, percent, currentFee, reduction } = preview;
        const plan = preview;
        const managerNote = cleanManagerNote(body, user.role === 'support') || '';
        if (user.role === 'support' && mode === 'percent' && percent > 50) throw httpError(403, 'خصم خدمة العملاء بحد أقصى 50% من رسوم المنصة الأصلية، والأكتر يحتاج مدير أو مطور', 'support_fee_discount_limit');
        const key = String(req.headers['idempotency-key'] || body.idempotencyKey || '').trim();
        if (!key) throw httpError(422, 'مفتاح منع التكرار مطلوب', 'idempotency_key_required');
        const reference = ledgerIdempotencyReference('fee_adjustment', key);
        const legacyReference = `fee_adjustment:${key}`;
        const operation = { operation: 'fee_adjustment', mode,
          percent: mode === 'percent' ? percent : null,
          amount: ['reduce','fixed'].includes(mode) ? Number(body.amount || 0)
            : mode === 'refund' && body.amount !== undefined && body.amount !== null ? Number(body.amount) : null,
          reason, managerNote: managerNote || null, by: user.id, orderId: order.id,
          type: mode === 'refund' ? 'fee_refund' : mode === 'waive' ? 'fee_waiver' : 'fee_reduction' };
        // Exact retry matches the landed operation (even when the fee is now
        // zero); the same key for a different operation is a 409 conflict.
        if (assertFeeAdjustmentIdempotency(findLedgerByIdempotencyKey('fee_adjustment', key), operation))
          return sendJson(res, 200, { ok: true, duplicatePrevented: true, order: orderView(getOrder(order.id), user) });
        assertIncidentOpen('money');
        if (!preview.eligible) throw httpError(409, preview.message, preview.code);
        if (body.expectedCurrentFee !== undefined && body.expectedCurrentFee !== null
          && Math.abs(Number(body.expectedCurrentFee) - currentFee) > 0.001)
          throw httpError(409, 'رسوم الطلب اتغيرت بعد المعاينة، راجعها وحاول تاني', 'fee_adjustment_conflict');
        if (!(reduction > 0)) throw httpError(422, 'قيمة تعديل الرسوم غير صحيحة');
        assertFeeReductionWithinCap(user, plan, currentFee, reduction);
        let duplicatePrevented = false;
        tx(() => {
          const floor = user.role === 'support' ? plan.supportFloor : 0;
          const changed = run(`UPDATE orders SET platform_fee=platform_fee-?, updated_at=? WHERE id=?
            AND status='completed' AND captain_id IS NOT NULL AND platform_fee IS NOT NULL
            AND ABS(platform_fee-?)<0.001 AND platform_fee>=? AND platform_fee-?>=?-0.001
            AND NOT EXISTS (SELECT 1 FROM ledger WHERE reference IN (?,?))`,
            reduction, nowIso(), order.id, currentFee, reduction, reduction, floor, reference, legacyReference);
          if (!changed.changes) {
            if (assertFeeAdjustmentIdempotency(findLedgerByIdempotencyKey('fee_adjustment', key), operation)) { duplicatePrevented = true; return; }
            if (user.role === 'support') throw httpError(403, 'خصم خدمة العملاء تراكميًا بحد أقصى 50% من رسوم المنصة الأصلية، والأكتر يحتاج مدير أو مطور', 'support_fee_discount_limit');
            throw httpError(409, 'رسوم الطلب اتغيرت، راجعها وحاول تاني', 'fee_adjustment_conflict');
          }
          run('INSERT INTO ledger VALUES(?,?,?,?,?,?,?,?)', id('led'), order.captain_id, order.id,
            operation.type, reduction, reference,
            ledgerMetadata({ operation: operation.operation, mode, percent: operation.percent, amount: operation.amount, idempotencyKey: key, currentFee, originalFee: plan.originalFee, priorRelief: plan.priorRelief, cumulativeRelief: domain.money(plan.priorRelief + reduction), reduction, reason, managerNote: managerNote || null, by: user.id, byRole: user.role }), nowIso());
          audit(user.id, 'order', order.id, 'fee_adjustment', { mode, reduction, originalFee: plan.originalFee, priorRelief: plan.priorRelief, cumulativeRelief: domain.money(plan.priorRelief + reduction), reason, managerNote: managerNote || null });
          if (user.role === 'support') for (const mgr of all("SELECT id FROM users WHERE status='active' AND (role IN ('admin','developer') OR (multi_role_enabled=1 AND ((granted_roles LIKE '%\"admin\"%' AND (CASE WHEN granted_role_expiries IS NULL THEN 1 WHEN NOT json_valid(granted_role_expiries) OR json_type(granted_role_expiries)<>'object' THEN 0 WHEN json_type(granted_role_expiries,'$.admin') IS NULL THEN 1 WHEN json_type(granted_role_expiries,'$.admin')<>'text' THEN 0 WHEN strftime('%Y-%m-%dT%H:%M:%fZ',json_extract(granted_role_expiries,'$.admin')) > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1) OR (granted_roles LIKE '%\"developer\"%' AND (CASE WHEN granted_role_expiries IS NULL THEN 1 WHEN NOT json_valid(granted_role_expiries) OR json_type(granted_role_expiries)<>'object' THEN 0 WHEN json_type(granted_role_expiries,'$.developer') IS NULL THEN 1 WHEN json_type(granted_role_expiries,'$.developer')<>'text' THEN 0 WHEN strftime('%Y-%m-%dT%H:%M:%fZ',json_extract(granted_role_expiries,'$.developer')) > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1)))) LIMIT 50")) if (mgr.id !== user.id) notify(mgr.id, 'خصم رسوم من خدمة العملاء', `خصم ${reduction} جنيه على طلب. ملاحظة: ${managerNote}`, order.id);
          if (order.captain_id) notify(order.captain_id, 'تعديل رسوم طلب', `اتعدلت رسوم طلب بمقدار ${reduction} جنيه.`);
        });
        const freshOrder = getOrder(order.id);
        return sendJson(res, 200, { ok: true, duplicatePrevented, reduction: duplicatePrevented ? 0 : reduction,
          feeAdjustmentPreview: preview,
          order: hasCap(user, 'orders.view') || freshOrder.customer_id === user.id || freshOrder.captain_id === user.id
            ? orderView(freshOrder, user) : supportOrderView(freshOrder) });
      }
      const powerOrder = pathname.match(/^\/api\/admin\/power\/orders\/([^/]+)\/action$/);
      if (method === 'POST' && powerOrder) {
        const action = body.action;
        if (!['cancel','dispute','reassign','escalate','refund_fee'].includes(action)) throw httpError(422, 'إجراء الطلب غير صحيح', 'power_order_action_invalid');
        requireCap(user, action === 'refund_fee' ? 'fees.adjust'
          : action === 'escalate' ? 'support.escalate' : 'orders.manage');
        const order = getOrder(powerOrder[1]);
        if (action !== 'escalate') assertNotSelfDealing(user, null, order);
        const reason = cleanReason(body);
        let duplicatePrevented = false;
        const actionEffect = { fromStatus: order.status,
          toStatus: action === 'cancel' ? 'cancelled' : action === 'dispute' ? 'disputed' : action === 'reassign' ? 'captain_selected' : order.status,
          orderType: order.type, actualPurchaseAmount: order.actual_purchase_amount ?? null,
          finalFare: order.final_fare ?? null,
          fromCaptainId: order.captain_id || null,
          captainId: action === 'reassign' ? (typeof body.captainId === 'string' ? body.captainId : null) : order.captain_id || null };
        tx(() => {
          if (action === 'cancel') {
            // Fresh read + state matrix + CAS inside the transaction: an
            // order that completed (or entered dispute) after the admin
            // opened the screen can never be cancelled around its ledger
            // or its open dispute complaint (M-07/DB-02).
            const fresh = getOrder(order.id);
            if (!domain.adminOrderActionAllowed('cancel', fresh.status)) {
              throw httpError(409, fresh.status === 'disputed'
                ? 'الطلب في نزاع مفتوح؛ احسم النزاع أولًا بدل إلغائه من هنا'
                : 'لا يمكن إلغاء طلب مكتمل أو ملغي', 'order_status_changed');
            }
            actionEffect.fromStatus = fresh.status;
            const stamp = nowIso();
            const changed = run(`UPDATE orders SET status='cancelled', cancelled_by=?, cancellation_token=?,
              cancellation_reason=?, cancelled_at=?, updated_at=? WHERE id=? AND status=?`,
              user.id, id('can'), reason, stamp, stamp, order.id, fresh.status);
            if (!changed.changes) throw httpError(409, 'حالة الطلب اتغيرت؛ حدّث الصفحة وحاول تاني', 'order_status_changed');
            run("UPDATE offers SET status='rejected', updated_at=? WHERE order_id=? AND status='pending'", stamp, order.id);
            run("UPDATE delivery_confirmation_codes SET status='superseded', updated_at=? WHERE order_id=? AND status IN ('active','locked','frozen')", stamp, order.id);
          } else if (action === 'dispute') {
            // Staff freeze/review path: support/admin with orders.manage
            // can stop execution without cancelling or inventing a money
            // settlement. Reporter is staff and against_id stays NULL, so
            // opening review creates no trust incident against either party.
            const fresh = getOrder(order.id);
            if (!domain.orderTransitionAllowed('dispute', fresh.status)) {
              throw httpError(409, fresh.status === 'disputed'
                ? 'النزاع مفتوح بالفعل على الطلب ده'
                : 'لا يمكن فتح نزاع على طلب منتهي', 'order_status_changed');
            }
            actionEffect.fromStatus = fresh.status;
            actionEffect.actualPurchaseAmount = fresh.actual_purchase_amount ?? null;
            actionEffect.finalFare = fresh.final_fare ?? null;
            const stamp = nowIso();
            const changed = run("UPDATE orders SET pre_dispute_status=?, status='disputed', updated_at=? WHERE id=? AND status=?",
              fresh.status, stamp, order.id, fresh.status);
            if (!changed.changes) throw httpError(409, 'حالة الطلب اتغيرت؛ حدّث الصفحة وحاول تاني', 'order_status_changed');
            freezeDeliveryCode(order.id, user.id, 'staff_dispute');
            const complaintId = id('cmp');
            run('INSERT INTO complaints(id,order_id,reporter_id,against_id,category,details,status,sla_due_at,created_at,updated_at) VALUES(?,?,?,NULL,?,?,?,?,?,?)',
              complaintId, order.id, user.id, 'dispute', reason, 'open',
              new Date(Date.now() + domain.COMPLAINT_SLA_HOURS * 3600000).toISOString(), stamp, stamp);
            actionEffect.complaintId = complaintId;
          } else if (action === 'reassign') {
            const captain = typeof body.captainId === 'string' ? one('SELECT * FROM users WHERE id=?', body.captainId) : null;
            if (!captain || !hasGrantedRole(captain, 'captain') || captain.verification_status !== 'verified') throw httpError(422, 'اختر كابتن موثق لإعادة التعيين');
            if (captain.status !== 'active' || captain.deleted_at
              || [captain.order_suspended_until, captain.trust_order_suspended_until, captain.ban_until]
                .some((until) => until && Date.parse(until) > Date.now()))
              throw httpError(409, 'الكابتن موقوف دلوقتي؛ اختر كابتن تاني', 'captain_suspended');
            const fresh = getOrder(order.id);
            assertCaptainEligibleForOrder(fresh, one('SELECT * FROM users WHERE id=?', fresh.customer_id), captain);
            // State matrix (M-08): only pre-execution assigned states may
            // change captain. Published has no agreed fare to hand over,
            // awaiting_price_approval has a pending customer decision,
            // purchased/en_route means goods or passenger are with the
            // current captain, delivered has a live code, and disputed
            // must be resolved first.
            if (!domain.adminOrderActionAllowed('reassign', fresh.status)) {
              throw httpError(409, fresh.status === 'disputed'
                ? 'الطلب في نزاع مفتوح؛ احسم النزاع أولًا قبل إعادة الإسناد'
                : 'لا يمكن إعادة إسناد الطلب في حالته الحالية', 'order_status_changed');
            }
            if (captain.id === fresh.captain_id) throw httpError(409, 'الكابتن ده مسند للطلب بالفعل', 'captain_already_assigned');
            assertCaptainDebtAllowsNewOrder(captain.id);
            if (!(Number(fresh.final_fare) > 0)) throw httpError(409, 'لا توجد أجرة متفق عليها لإعادة الإسناد', 'reassign_fare_missing');
            actionEffect.fromStatus = fresh.status;
            actionEffect.fromCaptainId = fresh.captain_id || null;
            const stamp = nowIso();
            const changed = run(`UPDATE orders SET captain_id=?, status='captain_selected', assignment_token=?,
              pre_dispute_status=NULL, actual_purchase_amount=NULL, invoice_data=NULL, substitute_text=NULL,
              approved_purchase_limit=NULL, approved_substitute_text=NULL, price_approval_status='not_needed',
              updated_at=? WHERE id=? AND status=? AND captain_id IS ?`,
              captain.id, id('asg'), stamp, order.id, fresh.status, fresh.captain_id || null);
            if (!changed.changes) throw httpError(409, 'حالة الطلب اتغيرت؛ حدّث الصفحة وحاول تاني', 'order_status_changed');
            run("UPDATE offers SET status='rejected', updated_at=? WHERE order_id=? AND status='pending'", stamp, order.id);
            run("UPDATE delivery_confirmation_codes SET status='superseded', updated_at=? WHERE order_id=? AND status IN ('active','locked','frozen')", stamp, order.id);
            // Notification rows land in the same transaction as the claim,
            // so they exist only if the reassignment committed.
            notify(captain.id, 'اتعينت على طلب من خدمة العملاء', reason, order.id);
            if (fresh.captain_id && fresh.captain_id !== user.id)
              notify(fresh.captain_id, 'اتنقل الطلب لكابتن تاني', reason, order.id);
          } else if (action === 'escalate') {
            if (one(`SELECT id FROM audit_log WHERE actor_id=? AND entity='order' AND entity_id=?
              AND action='power_escalate' AND created_at>=? LIMIT 1`,
              user.id, order.id, new Date(Date.now() - 3600 * 1000).toISOString())) duplicatePrevented = true;
            else for (const mgr of all("SELECT id FROM users WHERE status='active' AND (role IN ('admin','developer') OR (multi_role_enabled=1 AND ((granted_roles LIKE '%\"admin\"%' AND (CASE WHEN granted_role_expiries IS NULL THEN 1 WHEN NOT json_valid(granted_role_expiries) OR json_type(granted_role_expiries)<>'object' THEN 0 WHEN json_type(granted_role_expiries,'$.admin') IS NULL THEN 1 WHEN json_type(granted_role_expiries,'$.admin')<>'text' THEN 0 WHEN strftime('%Y-%m-%dT%H:%M:%fZ',json_extract(granted_role_expiries,'$.admin')) > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1) OR (granted_roles LIKE '%\"developer\"%' AND (CASE WHEN granted_role_expiries IS NULL THEN 1 WHEN NOT json_valid(granted_role_expiries) OR json_type(granted_role_expiries)<>'object' THEN 0 WHEN json_type(granted_role_expiries,'$.developer') IS NULL THEN 1 WHEN json_type(granted_role_expiries,'$.developer')<>'text' THEN 0 WHEN strftime('%Y-%m-%dT%H:%M:%fZ',json_extract(granted_role_expiries,'$.developer')) > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1) ))) LIMIT 50")) {
              if (mgr.id !== user.id) notify(mgr.id, 'تصعيد طلب للمدير', reason, order.id);
            }
          } else if (action === 'refund_fee') {
            const fee = Number(order.platform_fee || 0);
            const plan = feeCapPlan(order, fee);
            const percentInput = body.percent ?? (user.role === 'support' ? 50 : 100);
            if (typeof percentInput !== 'number' || !Number.isFinite(percentInput) || percentInput < 0 || percentInput > 100)
              throw httpError(422, 'نسبة تخفيض الرسوم غير صحيحة', 'fee_adjustment_percent_invalid');
            const rawPercent = percentInput;
            if (user.role === 'support' && rawPercent > 50) throw httpError(403, 'خصم خدمة العملاء بحد أقصى 50% من رسوم المنصة الأصلية', 'support_fee_discount_limit');
            const pct = rawPercent;
            const managerNote = cleanManagerNote(body, user.role === 'support') || '';
            const reduction = domain.money((user.role === 'support' ? plan.originalFee : fee) * pct / 100);
            Object.assign(actionEffect, { percent: rawPercent, reduction, originalFee: plan.originalFee,
              currentFee: fee, nextFee: domain.money(fee - reduction), priorRelief: plan.priorRelief,
              cumulativeRelief: domain.money(plan.priorRelief + reduction), managerNote: managerNote || null });
            const key = String(body.idempotencyKey || '').trim();
            if (!key) throw httpError(422, 'مفتاح منع التكرار مطلوب', 'idempotency_key_required');
            const reference = ledgerIdempotencyReference('fee_adjustment', key);
        const legacyReference = `fee_adjustment:${key}`;
            const operation = { operation: 'refund_fee', mode: 'refund_fee', percent: rawPercent, amount: null,
              reason, managerNote: managerNote || null, by: user.id, orderId: order.id, type: 'fee_refund' };
            const existingFeeEntry = findLedgerByIdempotencyKey('fee_adjustment', key);
            if (assertFeeAdjustmentIdempotency(existingFeeEntry, operation)) {
              duplicatePrevented = true;
            } else {
              assertIncidentOpen('money');
              if (order.status !== 'completed' || !order.captain_id
                || order.platform_fee === null || order.platform_fee === undefined)
                throw httpError(409, 'استرداد الرسوم متاح بس بعد اكتمال الطلب وتحصيل الرسوم فعليًا', 'fee_adjustment_order_not_completed');
          if (body.expectedCurrentFee !== undefined && body.expectedCurrentFee !== null
            && Math.abs(Number(body.expectedCurrentFee) - fee) > 0.001)
            throw httpError(409, 'رسوم الطلب اتغيرت بعد المعاينة، راجعها وحاول تاني', 'fee_adjustment_conflict');
              if (!(reduction > 0)) throw httpError(422, 'لا توجد رسوم لاستردادها');
              assertFeeReductionWithinCap(user, plan, fee, reduction);
              const floor = user.role === 'support' ? plan.supportFloor : 0;
              const changed = run(`UPDATE orders SET platform_fee=platform_fee-?, updated_at=? WHERE id=?
                AND status='completed' AND captain_id IS NOT NULL AND platform_fee IS NOT NULL
                AND ABS(platform_fee-?)<0.001 AND platform_fee>=? AND platform_fee-?>=?-0.001
                AND NOT EXISTS (SELECT 1 FROM ledger WHERE reference IN (?,?))`,
                reduction, nowIso(), order.id, fee, reduction, reduction, floor, reference, legacyReference);
              if (!changed.changes) {
                if (assertFeeAdjustmentIdempotency(findLedgerByIdempotencyKey('fee_adjustment', key), operation)) duplicatePrevented = true;
                else if (user.role === 'support') throw httpError(403, 'خصم خدمة العملاء تراكميًا بحد أقصى 50% من رسوم المنصة الأصلية', 'support_fee_discount_limit');
                else throw httpError(409, 'رسوم الطلب اتغيرت، راجعها وحاول تاني', 'fee_adjustment_conflict');
              } else {
                run('INSERT INTO ledger VALUES(?,?,?,?,?,?,?,?)', id('led'), order.captain_id, order.id, 'fee_refund', reduction, reference,
                  ledgerMetadata({ operation: operation.operation, mode: operation.mode, percent: operation.percent, amount: null, idempotencyKey: key, reason, managerNote: managerNote || null, originalFee: plan.originalFee, priorRelief: plan.priorRelief, cumulativeRelief: domain.money(plan.priorRelief + reduction), by: user.id, byRole: user.role }), nowIso());
              if (user.role === 'support') for (const mgr of all("SELECT id FROM users WHERE status='active' AND (role IN ('admin','developer') OR (multi_role_enabled=1 AND ((granted_roles LIKE '%\"admin\"%' AND (CASE WHEN granted_role_expiries IS NULL THEN 1 WHEN NOT json_valid(granted_role_expiries) OR json_type(granted_role_expiries)<>'object' THEN 0 WHEN json_type(granted_role_expiries,'$.admin') IS NULL THEN 1 WHEN json_type(granted_role_expiries,'$.admin')<>'text' THEN 0 WHEN strftime('%Y-%m-%dT%H:%M:%fZ',json_extract(granted_role_expiries,'$.admin')) > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1) OR (granted_roles LIKE '%\"developer\"%' AND (CASE WHEN granted_role_expiries IS NULL THEN 1 WHEN NOT json_valid(granted_role_expiries) OR json_type(granted_role_expiries)<>'object' THEN 0 WHEN json_type(granted_role_expiries,'$.developer') IS NULL THEN 1 WHEN json_type(granted_role_expiries,'$.developer')<>'text' THEN 0 WHEN strftime('%Y-%m-%dT%H:%M:%fZ',json_extract(granted_role_expiries,'$.developer')) > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1)))) LIMIT 50")) if (mgr.id !== user.id) notify(mgr.id, 'استرداد رسوم من خدمة العملاء', managerNote, order.id);
              }
            }
          }
          if (!duplicatePrevented) {
            audit(user.id, 'order', order.id, `power_${action}`, { reason, ...actionEffect });
            const notifyTitle = action === 'dispute' ? 'اتفتح نزاع على طلبك' : 'تحديث على طلبك من خدمة العملاء';
            if (order.customer_id !== user.id) notify(order.customer_id, notifyTitle, reason, order.id);
            // Reassign already notified the previous captain specifically.
            if (action !== 'reassign' && order.captain_id && order.captain_id !== user.id) notify(order.captain_id, notifyTitle, reason, order.id);
          }
        });
        const freshOrder = getOrder(order.id);
        return sendJson(res, 200, { ok: true, duplicatePrevented, complaintId: actionEffect.complaintId || null,
          order: hasCap(user, 'orders.view') || freshOrder.customer_id === user.id || freshOrder.captain_id === user.id
            ? orderView(freshOrder, user) : supportOrderView(freshOrder) });
      }
      if (method === 'GET' && pathname === '/api/admin/power/accounting/legacy-report') {
        requireCap(user, 'accounting.view');
        return sendJson(res, 200, { report: accountingLegacyReport() });
      }
      if (method === 'GET' && pathname === '/api/admin/power/accounting/economy') {
        requireCap(user, 'accounting.view');
        const month = url.searchParams.get('month')
          || domain.cairoDateKey().slice(0, 7);
        return sendJson(res, 200, { report: platformEconomyReport(
          month, url.searchParams.get('operatingCosts') ?? 0) });
      }
      if (method === 'GET' && pathname === '/api/admin/power/accounting') {
        requireCap(user, 'accounting.view');
        const { filters, rows, pagination } = accountingLedgerPage(url);
        const statementBalance = filters.userId ? one(`SELECT COALESCE(SUM(amount),0) balance FROM ledger
          WHERE user_id=? AND ${ledgerBalanceSql}
            AND (? IS NULL OR type=?) AND (? IS NULL OR created_at>=?) AND (? IS NULL OR created_at<=?)`,
          filters.userId, filters.type, filters.type, filters.from, filters.from, filters.to, filters.to).balance : 0;
        return sendJson(res, 200, { summary: accountingSummary(filters.from, filters.to, filters.userId), ledger: rows,
          pagination, metadata: { generatedAt: nowIso(), filters, rowCount: rows.length,
            isComplete: pagination.isComplete, nextCursor: pagination.nextCursor },
          statement: filters.userId ? { user: supportUserView(one('SELECT * FROM users WHERE id=?', filters.userId)), balance: statementBalance } : null });
      }
      if (method === 'GET' && pathname === '/api/admin/power/accounting/export.csv') {
        requireCap(user, 'accounting.export');
        rateLimit(req, 'admin-export', `${user.id}:accounting`);
        const { filters, rows, pagination } = accountingLedgerPage(url, { defaultLimit: 1000, maxLimit: 5000 });
        const generatedAt = nowIso();
        audit(user.id, 'ledger', 'export', 'accounting_exported', { rows: rows.length, filters,
          cursor: pagination.cursor, nextCursor: pagination.nextCursor, isComplete: pagination.isComplete });
        const headers = { 'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="ingobia-accounting.csv"', 'Cache-Control': 'no-store',
          'X-Accounting-Export-Generated-At': generatedAt, 'X-Accounting-Export-Row-Count': String(rows.length),
          'X-Accounting-Export-Is-Complete': String(pagination.isComplete),
          'Access-Control-Expose-Headers': 'X-Accounting-Export-Generated-At,X-Accounting-Export-Row-Count,X-Accounting-Export-Is-Complete,X-Accounting-Export-Next-Cursor' };
        if (pagination.nextCursor) headers['X-Accounting-Export-Next-Cursor'] = pagination.nextCursor;
        res.writeHead(200, headers);
        return res.end('\ufeff' + toCsv(rows, ['id','user_id','order_id','type','amount','reference','created_at']));
      }
      if (method === 'POST' && pathname === '/api/admin/power/accounting/adjustments') {
        requireCap(user, 'accounting.adjust');
        const reason = cleanReason(body);
        const key = String(req.headers['idempotency-key'] || body.idempotencyKey || '').trim();
        if (!key || key.length > 200) throw httpError(422, 'مفتاح منع التكرار مطلوب', 'idempotency_key_required');
        const rawAmount = body.amount === '' || body.amount === null || body.amount === undefined ? null : domain.money(body.amount);
        const plan = validateAccountingSettlement(user, body, reason, rawAmount);
        const reference = ledgerIdempotencyReference('accounting_adjustment', key);
        let entry = null; let duplicatePrevented = false;
        tx(() => {
          // Re-validate inside the write transaction so user/order/reversal
          // state cannot change between the check and the ledger insert.
          const freshPlan = validateAccountingSettlement(user, body, reason, rawAmount);
          const existing = findLedgerByIdempotencyKey('accounting_adjustment', key);
          if (existing) {
            if (!accountingIdempotencyMatches(existing, freshPlan, key, reason))
              throw httpError(409, 'مفتاح منع التكرار مستخدم لتسوية مختلفة', 'idempotency_conflict');
            entry = existing; duplicatePrevented = true; return;
          }
          if (freshPlan.priorReversal) {
            if ((freshPlan.priorIdempotencyKey === key || freshPlan.priorIdempotencyKeyHash === sha256(key)) && accountingIdempotencyMatches(freshPlan.priorReversal, freshPlan, key, reason)) {
              entry = freshPlan.priorReversal; duplicatePrevented = true; return;
            }
            throw httpError(409, 'القيد الأصلي تم عكسه بالفعل', 'reversal_already_exists');
          }
          // Money stays frozen while its order dispute is open: a manual
          // order-linked settlement would pre-decide compensation/payer,
          // which Ahmed has not settled. Exact retries above still return
          // the already-landed entry; after the decision this lifts.
          if (freshPlan.orderId && freshPlan.orderStatus === 'disputed')
            throw httpError(409, 'الطلب في نزاع مفتوح؛ التسوية المرتبطة به تتسجل بعد قرار النزاع', 'dispute_money_frozen');
          assertIncidentOpen('money');
          // Operational counterpart first, inside the same immediate
          // transaction: any guard miss throws and rolls back the ledger.
          const stamp = nowIso();
          const effect = freshPlan.reversalEffect;
          const mustChange = (result) => {
            if (!result.changes) throw httpError(409,
              'حالة الحساب أو الطلب اتغيرت، فالتسوية ما اتسجلتش', 'accounting_settlement_conflict');
          };
          if (freshPlan.feeSettlement) {
            mustChange(run(`UPDATE orders SET platform_fee=platform_fee-?, updated_at=? WHERE id=?
              AND status='completed' AND captain_id=? AND ABS(platform_fee-?)<0.001`,
              freshPlan.amount, stamp, freshPlan.orderId, freshPlan.userId,
              freshPlan.feeSettlement.currentFee));
          } else if (effect?.kind === 'restore_fee') {
            mustChange(run(`UPDATE orders SET platform_fee=platform_fee+?, updated_at=? WHERE id=?
              AND status='completed' AND captain_id=? AND ABS(platform_fee-?)<0.001`,
              effect.quantity, stamp, freshPlan.orderId, freshPlan.userId, effect.currentFee));
          } else if (effect?.kind === 'debit_fare_credit') {
            mustChange(run('UPDATE users SET fare_credit_balance=fare_credit_balance-? WHERE id=? AND fare_credit_balance>=?-0.001',
              effect.quantity, freshPlan.userId, effect.quantity));
          } else if (effect?.kind === 'restore_fare_credit_applied') {
            mustChange(run(`UPDATE orders SET fare_credit_applied=fare_credit_applied-?, updated_at=?
              WHERE id=? AND status='completed' AND customer_id=? AND fare_credit_applied>=?-0.001`,
              effect.quantity, stamp, freshPlan.orderId, freshPlan.userId, effect.quantity));
            mustChange(run('UPDATE users SET fare_credit_balance=fare_credit_balance+? WHERE id=?',
              effect.quantity, freshPlan.userId));
          } else if (effect?.kind === 'debit_points') {
            mustChange(run('UPDATE point_wallets SET balance=balance-? WHERE captain_id=? AND balance>=?',
              effect.quantity, freshPlan.userId, effect.quantity));
          } else if (effect?.kind === 'debit_exempt_orders') {
            mustChange(run('UPDATE users SET fee_exempt_orders=fee_exempt_orders-? WHERE id=? AND fee_exempt_orders>=?',
              effect.quantity, freshPlan.userId, effect.quantity));
          }
          const entryId = id('led');
          run('INSERT INTO ledger VALUES(?,?,?,?,?,?,?,?)', entryId, freshPlan.userId, freshPlan.orderId, freshPlan.type,
            freshPlan.amount, reference,
            ledgerMetadata({ reason, by: user.id, byRole: user.role, idempotencyKey: key,
              reversesReference: freshPlan.reversesReference || null,
              reversesEntryId: freshPlan.original?.id || null,
              originalType: freshPlan.original?.type || null,
              unit: effect?.unit || 'EGP', rewardAmount: effect?.quantity ?? null,
              operationalEffect: freshPlan.feeSettlement ? 'reduce_platform_fee' : effect?.kind || null,
              feeSettlement: freshPlan.feeSettlement || null }), stamp);
          audit(user.id, 'ledger', entryId, 'accounting_adjustment', { type: freshPlan.type, amount: freshPlan.amount,
            reason, userId: freshPlan.userId, orderId: freshPlan.orderId, reversesReference: freshPlan.reversesReference || null });
          if (freshPlan.userId) notify(freshPlan.userId, 'تسوية على حسابك', 'اتسجلت تسوية محاسبية على حسابك، راجع كشف حسابك أو كلم خدمة العملاء.', freshPlan.orderId);
          entry = one('SELECT * FROM ledger WHERE id=?', entryId);
        });
        return sendJson(res, duplicatePrevented ? 200 : 201, { ok: true, duplicatePrevented, entry, summary: accountingSummary() });
      }
      const notificationRetry = pathname.match(/^\/api\/admin\/power\/notification-deliveries\/([^/]+)\/retry$/);
      if (method === 'POST' && notificationRetry) {
        requireCap(user, 'notifications.manage');
        assertIncidentOpen('notifications');
        const reason = cleanReason(body);
        let deliveryId = notificationRetry[1];
        try { deliveryId = decodeURIComponent(deliveryId); } catch { /* malformed id reads as not found */ }
        let delivery = null;
        tx(() => {
          const row = one('SELECT * FROM notification_deliveries WHERE id=?', deliveryId);
          if (!row) throw httpError(404, 'تسليم الإشعار غير موجود', 'notification_delivery_not_found');
          if (row.status === 'sent') throw httpError(409, 'الإشعار اتبعت بالفعل ومش هيتبعت تاني', 'notification_delivery_already_sent');
          if (row.status !== 'failed' || row.channel !== 'fcm') {
            throw httpError(409, 'إعادة الإرسال متاحة بس لتسليم FCM فاشل', 'notification_delivery_not_retryable');
          }
          const target = one(`SELECT d.id FROM notification_deliveries d
            JOIN notifications n ON n.id=d.notification_id AND n.user_id=d.user_id
            JOIN push_devices p ON p.id=d.device_id AND p.user_id=d.user_id AND p.status='active'
            WHERE d.id=?`, deliveryId);
          if (!target) throw httpError(409, 'جهاز الإشعار أو الإشعار نفسه مش متاح دلوقتي', 'notification_delivery_target_unavailable');
          const manualRetries = one(`SELECT COUNT(*) c FROM audit_log
            WHERE entity='notification_delivery' AND entity_id=?
              AND action='notification_delivery_retry'`, deliveryId)?.c || 0;
          if (manualRetries >= 3) {
            throw httpError(409, 'وصلت إعادة إرسال الإشعار ده لحدها الأقصى', 'notification_delivery_retry_limit');
          }
          const stamp = nowIso();
          const updated = run(`UPDATE notification_deliveries
            SET status='pending_provider', attempts=0, next_attempt_at=?, provider_message_id=NULL, updated_at=?
            WHERE id=? AND status='failed' AND channel='fcm'`, stamp, stamp, deliveryId);
          if (!updated.changes) throw httpError(409, 'حالة تسليم الإشعار اتغيرت؛ حدّث الصفحة', 'notification_delivery_changed');
          audit(user.id, 'notification_delivery', deliveryId, 'notification_delivery_retry',
            { reason, userId: row.user_id, channel: row.channel, fromStatus: row.status,
              toStatus: 'pending_provider', effect: 'queues_one_retry_for_failed_delivery_only',
              previousAttempts: Number(row.attempts || 0), previousError: sanitizeOperationalCode(row.last_error, 'fcm_send_failed') });
          delivery = one('SELECT id,notification_id,user_id,device_id,channel,status,attempts,next_attempt_at,last_error,created_at,updated_at FROM notification_deliveries WHERE id=?', deliveryId);
        });
        operationalLog('info', 'fcm_delivery_retry_queued', { count: 1 });
        return sendJson(res, 200, { ok: true, delivery });
      }
      if (method === 'GET' && pathname === '/api/admin/power/referral-reviews') {
        requireCap(user, 'referrals.manage');
        const reviews = all(`SELECT r.id, r.referrer_id, r.referred_id, r.exempt_orders,
            r.status, r.risk_review_status, r.risk_reasons, r.created_at, r.updated_at,
            referrer.name AS referrer_name, referred.name AS referred_name
          FROM referral_rewards r
          JOIN users referrer ON referrer.id=r.referrer_id
          JOIN users referred ON referred.id=r.referred_id
          WHERE r.status='pending' AND r.risk_review_status='pending_review'
          ORDER BY r.updated_at DESC, r.id DESC LIMIT 100`).map((row) => ({
          ...row,
          risk_reasons: (() => { try { return JSON.parse(row.risk_reasons || '[]'); } catch { return []; } })(),
          signals: all(`SELECT id, signal_type, severity, status, details, created_at
            FROM account_risk_signals WHERE user_id=? AND related_user_id=? AND status='open'
            ORDER BY created_at, id`, row.referred_id, row.referrer_id)
            .map((signal) => ({ ...signal,
              details: (() => { try { return JSON.parse(signal.details || '{}'); } catch { return {}; } })() })),
        }));
        return sendJson(res, 200, { reviews });
      }
      const referralReview = pathname.match(/^\/api\/admin\/power\/referral-reviews\/([^/]+)\/review$/);
      if (method === 'POST' && referralReview) {
        requireCap(user, 'referrals.manage');
        const decision = String(body.decision || '');
        if (!['approve', 'reject'].includes(decision)) {
          throw httpError(422, 'اختر اعتماد أو رفض مكافأة الدعوة', 'referral_review_decision_invalid');
        }
        const reason = cleanReason(body);
        const reward = one('SELECT * FROM referral_rewards WHERE id=?', referralReview[1]);
        if (!reward) throw httpError(404, 'مكافأة الدعوة غير موجودة');
        if (reward.status !== 'pending' || reward.risk_review_status !== 'pending_review') {
          throw httpError(409, 'المكافأة دي مش مستنية مراجعة دلوقتي', 'referral_review_not_pending');
        }
        if ([reward.referrer_id, reward.referred_id].includes(user.id)) {
          throw httpError(403, 'لا يمكنك مراجعة مكافأة دعوة أنت طرف فيها', 'referral_review_self_forbidden');
        }
        if (decision === 'approve') assertIncidentOpen('money');
        const stamp = nowIso();
        tx(() => {
          const updated = run(`UPDATE referral_rewards
            SET risk_review_status=?, risk_reviewed_by=?, risk_reviewed_at=?,
              risk_review_note=?, updated_at=?
            WHERE id=? AND status='pending' AND risk_review_status='pending_review'`,
            decision === 'approve' ? 'approved' : 'rejected', user.id, stamp, reason, stamp, reward.id);
          if (!updated.changes) {
            throw httpError(409, 'حالة المراجعة اتغيرت؛ حدّث الصفحة', 'referral_review_changed');
          }
          run(`UPDATE account_risk_signals SET status=?, reviewed_by=?, reviewed_at=?, review_note=?
            WHERE user_id=? AND related_user_id=? AND status='open'`,
            decision === 'approve' ? 'dismissed' : 'confirmed', user.id, stamp, reason,
            reward.referred_id, reward.referrer_id);
          audit(user.id, 'referral', reward.id,
            decision === 'approve' ? 'risk_review_approved' : 'risk_review_rejected',
            { referrerId: reward.referrer_id, referredId: reward.referred_id, reason });
        });
        const granted = decision === 'approve' ? maybeGrantReferral(reward.referred_id) : false;
        return sendJson(res, 200, { ok: true, decision, granted,
          reward: one('SELECT * FROM referral_rewards WHERE id=?', reward.id) });
      }
      if (method === 'POST' && pathname === '/api/admin/power/notifications/send') {
        requireCap(user, 'notifications.send');
        assertIncidentOpen('notifications');
        rateLimit(req, 'manual-notification', user.id);
        const reason = cleanReason(body);
        const target = one('SELECT * FROM users WHERE id=?', String(body.userId || ''));
        if (!target || target.deleted_at) throw httpError(404, 'المستخدم غير موجود', 'notification_target_not_found');
        if (target.id === user.id) throw httpError(422, 'لا يمكنك إرسال إشعار يدوي لنفسك', 'notification_target_self');
        if (user.role === 'support' && PRIVILEGED_ROLES.some((role) => [baseRole(target), ...grantedRoles(target)].includes(role))) {
          throw httpError(403, 'خدمة العملاء ترسل للعملاء والكباتن فقط', 'notification_target_privileged');
        }
        const text = boundedTextInput(body.body, 500);
        if (!text || text.trim().length < 3) throw httpError(422, 'اكتب نص الإشعار', 'notification_body_required');
        let notificationId = null;
        tx(() => {
          notificationId = notify(target.id, 'رسالة من خدمة العملاء', text.trim());
          audit(user.id, 'notification', notificationId, 'manual_send', { userId: target.id, reason, actorRole: user.role, bodyLength: text.trim().length });
        });
        return sendJson(res, 201, { ok: true, notificationId, userId: target.id });
      }
      if (pathname === '/api/admin/power/settings' && ['GET', 'POST'].includes(method)) {
        if (method === 'GET') {
          requireCap(user, 'settings.view');
          const view = domain.generalSettingsView(all("SELECT * FROM system_settings WHERE key NOT LIKE 'reverse:%' AND key NOT LIKE 'search:%' AND key NOT LIKE 'privacy:%' AND key NOT LIKE 'incident.kill.%' AND key NOT IN ('nominatim:gate','nominatim:last_call') ORDER BY key"));
          return sendJson(res, 200, { ok: true, settings: view.settings,
            hiddenCount: view.hiddenCount, canManage: hasCap(user, 'settings.manage') });
        }
        requireCap(user, 'settings.manage');
        const key = boundedTextInput(body.key, 80) ?? '';
        if (!/^[a-z0-9_.-]+$/i.test(key) || key.startsWith('reverse:') || key.startsWith('search:') || key.startsWith('nominatim:')) throw httpError(422, 'اسم الإعداد غير صحيح');
        if (Object.values(domain.INCIDENT_SWITCHES).some((item) => item.key === key))
          throw httpError(403, 'مفاتيح إيقاف الحوادث للمطور فقط من مسارها المخصص', 'incident_switch_developer_only');
        if (key.startsWith('incident.kill.')) requireCap(user, 'system.manage');
        const valueError = domain.validateGeneralSettingValue(key, body.value ?? null);
        if (valueError) throw httpError(422, valueError, 'setting_value_invalid');
        const settingValue = JSON.stringify(body.value ?? null);
        if (settingValue.length > 4096) throw httpError(422, 'قيمة الإعداد كبيرة جدًا');
        const reason = cleanReason(body);
        const beforeRow = one('SELECT value FROM system_settings WHERE key=?', key);
        const auditValue = (raw) => raw === null || raw === undefined ? null
          : (String(raw).length <= 500 ? String(raw) : { truncated: true, length: String(raw).length });
        tx(() => {
          run(`INSERT INTO system_settings VALUES(?,?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_by=excluded.updated_by, updated_at=excluded.updated_at`,
            key, settingValue, user.id, nowIso());
          audit(user.id, 'system_setting', key, 'updated',
            { reason, actorRole: user.role, before: auditValue(beforeRow?.value ?? null), after: auditValue(settingValue) });
        });
        const view = domain.generalSettingsView(all("SELECT * FROM system_settings WHERE key NOT LIKE 'reverse:%' AND key NOT LIKE 'search:%' AND key NOT LIKE 'privacy:%' AND key NOT LIKE 'incident.kill.%' AND key NOT IN ('nominatim:gate','nominatim:last_call') ORDER BY key"));
        return sendJson(res, 200, { ok: true, settings: view.settings, hiddenCount: view.hiddenCount });
      }
      throw httpError(404, 'المسار غير موجود');
    }
    if (pathname.startsWith('/api/admin/')) {
      requireRole(user, PRIVILEGED_ROLES);
      rateLimit(req, 'admin', user.id);
      const capNeeded = pathname === '/api/admin/dashboard' ? 'dashboard.view'
        : pathname.startsWith('/api/admin/coupons') ? (method === 'GET' ? 'coupons.view' : 'coupons.manage')
        : pathname.startsWith('/api/admin/export/') ? `exports.${pathname.split('/').pop().replace('.csv','')}`
        : /\/multi-role$/.test(pathname) ? 'users.mode'
        : (pathname.includes('/users/') && pathname.includes('/documents')) ? 'documents.upload'
        : /\/documents\/[^/]+\/review$/.test(pathname) ? 'documents.review'
        : pathname.startsWith('/api/admin/documents') ? 'documents.view'
        : pathname.startsWith('/api/admin/point-purchases') ? 'points.manage'
        : pathname.startsWith('/api/admin/fee-tiers') ? 'fees.tiers'
        : pathname.startsWith('/api/admin/incidents') || /^\/api\/admin\/fraud-flags\/[^/]+\/review$/.test(pathname) ? 'trust.manage'
        : pathname.startsWith('/api/admin/complaints') ? 'complaints.manage'
        : /\/(verify|reject-verification|request-verification-changes)$/.test(pathname) ? 'verification.review'
        : /\/(suspend|activate|lift-order-suspension|lift-trust-probation)$/.test(pathname) ? 'users.ban'
        : pathname.includes('/phone-verification/') ? 'verification.review'
        : 'dashboard.view';
      if (pathname.startsWith('/api/admin/coupons') && !['admin','developer'].includes(user.role)) {
        throw httpError(403, 'الكوبونات للمطور والمدير فقط', 'coupon_support_forbidden');
      }
      if (pathname.startsWith('/api/admin/fee-tiers') && user.role === 'support') {
        throw httpError(403, 'شرائح رسوم المنصة للمدير والمطور فقط', 'support_fee_tiers_forbidden');
      }
      requireCap(user, capNeeded);
      const multiRoleGrant = pathname.match(/^\/api\/admin\/users\/([^/]+)\/multi-role$/);
      if (method === 'POST' && multiRoleGrant) {
        if (!['admin','developer'].includes(user.role)) throw httpError(403, 'منح الأدوار للإدارة والمطور فقط');
        const target = one('SELECT * FROM users WHERE id=?', multiRoleGrant[1]);
        if (!target) throw httpError(404, 'المستخدم غير موجود');
        const enabled = body.enabled !== false;
        const requested = Array.isArray(body.roles) ? body.roles : [];
        const roles = [...new Set([baseRole(target), ...requested.filter((role) => SWITCHABLE_ROLES.includes(role))])];
        const removedRoles = grantedRoles(target).filter((role) => !enabled || !roles.includes(role));
        // Legacy multi-role must not bypass mode scope: only a developer
        // grants developer, and only a developer reshapes another account
        // that already holds admin/developer.
        if (enabled && roles.includes('developer') && user.role !== 'developer') {
          throw httpError(403, 'منح وضع المطور للمطور فقط', 'developer_grant_forbidden');
        }
        if (enabled && target.id === user.id && selfPrivilegedGrantAttempt(body, target, roles)) {
          audit(user.id, 'user', target.id, 'mode_self_grant_denied', { roles, actorRole: user.role });
          throw httpError(403, 'لا يمكنك منح أو تجديد وضعك الإداري بنفسك', 'mode_self_escalation_forbidden');
        }
        if (target.id !== user.id && user.role !== 'developer'
          && (grantedRoles(target).includes('developer') || grantedRoles(target).includes('admin')
            || ['developer','admin'].includes(baseRole(target)))) {
          throw httpError(403, 'تعديل وضع حساب إداري للمطور فقط', 'mode_admin_target_forbidden');
        }
        if (enabled && roles.length < 2) throw httpError(422, 'اختر دورًا إضافيًا واحدًا على الأقل');
        const expiryPlan = enabled ? roleGrantExpiryPlan(body, target, roles, baseRole(target), user.role) : null;
        const nextActiveRole = roles.includes(target.active_role) ? target.active_role : baseRole(target);
        tx(() => {
          if (enabled) {
            run('UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=?, active_role=? WHERE id=?',
              JSON.stringify(roles), expiryPlan, nextActiveRole, target.id);
            if (roles.includes('captain')) {
              run('INSERT OR IGNORE INTO point_wallets VALUES(?,0)', target.id);
              run("UPDATE users SET verification_status='pending' WHERE id=? AND verification_status='not_required'", target.id);
            }
          } else {
            run('UPDATE users SET multi_role_enabled=0, granted_roles=NULL, granted_role_expiries=NULL, active_role=NULL WHERE id=?', target.id);
          }
          // Role revocation kills existing sessions (force fresh sign-in);
          // pure additions keep sessions, demoted by grant check if needed.
          if (removedRoles.length) run('DELETE FROM sessions WHERE user_id=?', target.id);
          audit(user.id, 'user', target.id, enabled ? 'multi_role_granted' : 'multi_role_revoked', { actorRole: user.role, reason: String(body.reason || '').trim().slice(0, 300) || null, before: { roles: grantedRoles(target), activeRole: target.active_role || baseRole(target) }, roles: enabled ? roles : [], roleExpiresAt: expiryPlan ? JSON.parse(expiryPlan) : null });
          if (target.id !== user.id) notify(target.id, 'تحديث على حسابك', enabled ? 'اتغيرت أوضاع حسابك المتاحة.' : 'اتلغت أوضاع حسابك الإضافية.');
        });
        return sendJson(res, 200, { user: actorUserView(user, one('SELECT * FROM users WHERE id=?', target.id)) });
      }
      const adminExport = pathname.match(/^\/api\/admin\/export\/(orders|users|ledger|complaints)\.csv$/);
      if (method === 'GET' && adminExport) {
        rateLimit(req, 'admin-export', `${user.id}:${adminExport[1]}`);
        if (adminExport[1] === 'ledger') {
          // Legacy ledger export: same keyset cursor + completeness contract
          // as /api/admin/power/accounting/export.csv, never a silent cut.
          const { filters, rows, pagination } = accountingLedgerPage(url, { defaultLimit: 5000, maxLimit: 5000 });
          const generatedAt = nowIso();
          audit(user.id, 'export', 'ledger', 'csv_exported', { rows: rows.length, filters,
            cursor: pagination.cursor, nextCursor: pagination.nextCursor, isComplete: pagination.isComplete });
          const headers = { 'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': 'attachment; filename="ingobia-ledger.csv"', 'Cache-Control': 'no-store',
            'X-Accounting-Export-Generated-At': generatedAt, 'X-Accounting-Export-Row-Count': String(rows.length),
            'X-Accounting-Export-Is-Complete': String(pagination.isComplete),
            'Access-Control-Expose-Headers': 'X-Accounting-Export-Generated-At,X-Accounting-Export-Row-Count,X-Accounting-Export-Is-Complete,X-Accounting-Export-Next-Cursor' };
          if (pagination.nextCursor) headers['X-Accounting-Export-Next-Cursor'] = pagination.nextCursor;
          res.writeHead(200, headers);
          return res.end('\ufeff' + toCsv(rows, ['id','user_id','order_id','type','amount','reference','created_at']));
        }
        const datasets = {
          orders: ['SELECT id,customer_id,captain_id,type,status,purchase_estimate,proposed_fare,final_fare,platform_fee,created_at,completed_at FROM orders ORDER BY created_at DESC LIMIT 5001',
            ['id','customer_id','captain_id','type','status','purchase_estimate','proposed_fare','final_fare','platform_fee','created_at','completed_at']],
          users: ['SELECT id,role,active_role,multi_role_enabled,granted_roles,granted_role_expiries,name,phone,email,status,verification_status,vehicle_type,vehicle_plate,fee_exempt_orders,created_at FROM users ORDER BY created_at DESC LIMIT 5001',
            ['id','role','active_role','multi_role_enabled','granted_roles','granted_role_expiries','name','phone','email','status','verification_status','vehicle_type','vehicle_plate','fee_exempt_orders','created_at']],
          complaints: ['SELECT id,order_id,reporter_id,against_id,category,details,status,resolution_note,resolution_outcome,created_at,updated_at,resolved_at FROM complaints ORDER BY created_at DESC LIMIT 5001',
            ['id','order_id','reporter_id','against_id','category','details','status','resolution_note','resolution_outcome','created_at','updated_at','resolved_at']],
        };
        const [sql, columns] = datasets[adminExport[1]];
        const fetched = all(sql);
        const truncated = fetched.length > 5000;
        const rows = truncated ? fetched.slice(0, 5000) : fetched;
        audit(user.id, 'export', adminExport[1], 'csv_exported', { rows: rows.length, truncated, limit: 5000 });
        res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="ingobia-${adminExport[1]}.csv"`, 'Cache-Control': 'no-store',
          'X-Export-Row-Count': String(rows.length), 'X-Export-Limit': '5000',
          'X-Export-Truncated': String(truncated), 'X-Export-Is-Complete': String(!truncated),
          'Access-Control-Expose-Headers': 'X-Export-Row-Count,X-Export-Limit,X-Export-Truncated,X-Export-Is-Complete' });
        return res.end(`\ufeff${toCsv(rows, columns)}`);
      }

      if (pathname === '/api/admin/coupons' || /^\/api\/admin\/coupons\/[^/]+$/.test(pathname)) {
        if (!['admin','developer'].includes(user.role)) throw httpError(403, 'إدارة الكوبونات للمدير والمطور فقط');
        const couponId = pathname.split('/')[4] || null;
        if (method === 'GET' && !couponId) return sendJson(res, 200, { coupons: all('SELECT * FROM coupons ORDER BY created_at DESC LIMIT 200').map(couponView) });
        if (method === 'POST' && !couponId) {
          assertIncidentOpen('coupons');
          const input = couponInput(body); const newCouponId = id('coupon');
          try { tx(() => { run('INSERT INTO coupons VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', newCouponId, input.code, input.title, input.audience, input.rewardType, input.amount, input.maxRedemptions, input.perUserLimit, input.startsAt, input.expiresAt, input.active, 0, user.id, nowIso(), nowIso()); audit(user.id, 'coupon', newCouponId, 'created', { coupon: input.code, actorRole: user.role, after: input }); }); }
          catch (e) { if (String(e.message).includes('UNIQUE')) throw httpError(409, 'كود الكوبون مستخدم قبل كده'); throw e; }
          return sendJson(res, 201, { coupon: couponView(one('SELECT * FROM coupons WHERE id=?', newCouponId)) });
        }
        const existing = couponId ? one('SELECT * FROM coupons WHERE id=?', couponId) : null;
        if (!existing) throw httpError(404, 'الكوبون غير موجود');
        if (method === 'PATCH') {
          const input = couponInput(body, existing);
          if (input.active) assertIncidentOpen('coupons');
          if (input.maxRedemptions !== null && input.maxRedemptions < existing.redemption_count) throw httpError(422, 'الحد الأقصى أقل من مرات الاستخدام الحالية');
          if (existing.redemption_count > 0 && (input.code !== existing.code || input.audience !== existing.audience
            || input.rewardType !== existing.reward_type || Number(input.amount) !== Number(existing.amount)
            || input.perUserLimit > existing.per_user_limit
            || (existing.max_redemptions !== null && (input.maxRedemptions === null || input.maxRedemptions > existing.max_redemptions))))
            throw httpError(409, 'الكوبون استُخدم بالفعل؛ لا يمكن رفع قيمته أو حدوده، يمكن إيقافه أو تقليل حدوده فقط', 'coupon_economic_fields_frozen');
          try { tx(() => { run('UPDATE coupons SET code=?,title=?,audience=?,reward_type=?,amount=?,max_redemptions=?,per_user_limit=?,starts_at=?,expires_at=?,active=?,updated_at=? WHERE id=?', input.code, input.title, input.audience, input.rewardType, input.amount, input.maxRedemptions, input.perUserLimit, input.startsAt, input.expiresAt, input.active, nowIso(), couponId); audit(user.id, 'coupon', couponId, 'updated', { coupon: existing.code, actorRole: user.role, before: couponView(existing), after: input, redemptionCount: existing.redemption_count }); }); }
          catch (e) { if (String(e.message).includes('UNIQUE')) throw httpError(409, 'كود الكوبون مستخدم قبل كده'); throw e; }
          return sendJson(res, 200, { coupon: couponView(one('SELECT * FROM coupons WHERE id=?', couponId)) });
        }
        if (method === 'DELETE') {
          tx(() => {
            if (existing.redemption_count > 0) run('UPDATE coupons SET active=0, updated_at=? WHERE id=?', nowIso(), couponId);
            else run('DELETE FROM coupons WHERE id=?', couponId);
            audit(user.id, 'coupon', couponId, existing.redemption_count > 0 ? 'deactivated' : 'deleted', { coupon: existing.code, actorRole: user.role, before: couponView(existing) });
          });
          return sendJson(res, 200, { ok: true, deactivated: existing.redemption_count > 0 });
        }
        throw httpError(405, 'طريقة غير مدعومة');
      }
      if (method === 'GET' && pathname === '/api/admin/dashboard') {
        // Section-scoped: home/overview=summary only, each list behind
        // its own paginated section. No-section stays the legacy full
        // payload for old clients; the web UI never requests it.
        const dashSection = url.searchParams.get('section');
        if (dashSection && !ADMIN_DASHBOARD_SECTIONS.includes(dashSection)) {
          throw httpError(422, 'قسم الإدارة غير صحيح', 'invalid_admin_section');
        }
        const dashCaps = new Set(capabilitiesFor(user));
        const redactStats = (stats) => {
          if (!dashCaps.has('accounting.view')) delete stats.platformFees;
          if (!dashCaps.has('points.manage') || user.role === 'support') delete stats.pendingPointPurchases;
          return stats;
        };
        if (dashSection === 'home' || dashSection === 'overview') {
          return sendJson(res, 200, { section: dashSection, stats: redactStats(dashboardStats(dashSection)), pagination: {} });
        }
        if (dashSection && !['users', 'orders'].includes(dashSection)) {
          return sendJson(res, 200, dashboardListSection(dashSection, url, user));
        }
        // users/orders sections: full view needs the full capability, the
        // limited DTO needs the limited one; neither means forbidden —
        // accounting.view (or any other grant) does not substitute.
        if (dashSection === 'users' && !dashCaps.has('users.view') && !dashCaps.has('users.view_limited')) {
          throw httpError(403, 'القسم ده مش متاح لصلاحيات حسابك', 'dashboard_section_forbidden');
        }
        if (dashSection === 'orders' && !dashCaps.has('orders.view') && !dashCaps.has('orders.view_limited')) {
          throw httpError(403, 'القسم ده مش متاح لصلاحيات حسابك', 'dashboard_section_forbidden');
        }
        const dashFull = !dashSection;
        const dashWantUsers = dashFull || dashSection === 'users';
        const dashWantOrders = dashFull || dashSection === 'orders';
        const ordersPage = pageParams(url, { limitParam: 'ordersLimit', cursorParam: 'ordersCursor' });
        const usersPage = pageParams(url, { limitParam: 'usersLimit', cursorParam: 'usersCursor' });
        const dashboardUserRows = !dashWantUsers ? [] : all(`SELECT * FROM users
          ${usersPage.cursor ? 'WHERE (created_at<? OR (created_at=? AND id<?))' : ''}
          ORDER BY created_at DESC, id DESC LIMIT ?`,
          ...(usersPage.cursor ? [usersPage.cursor[0], usersPage.cursor[0], usersPage.cursor[1]] : []), usersPage.limit + 1);
        // Support scope (section path must match the full payload):
        // without orders.view, support sees only orders linked to its
        // visible complaints (assigned to it, or unassigned and open),
        // never every order in a limited DTO. Admin/developer with
        // orders.view keep the full list.
        const supportOrdersScope = dashSection === 'orders' && user.role === 'support' && !dashCaps.has('orders.view');
        const dashboardOrderRows = !dashWantOrders ? [] : supportOrdersScope
          ? (dashCaps.has('complaints.view') ? all(`SELECT * FROM orders
              WHERE id IN (SELECT order_id FROM complaints WHERE order_id IS NOT NULL
                AND (assigned_to=? OR (assigned_to IS NULL AND status IN ('open','reviewing'))))
              ${ordersPage.cursor ? 'AND (created_at<? OR (created_at=? AND id<?))' : ''}
              ORDER BY created_at DESC, id DESC LIMIT ?`,
              user.id,
              ...(ordersPage.cursor ? [ordersPage.cursor[0], ordersPage.cursor[0], ordersPage.cursor[1]] : []), ordersPage.limit + 1) : [])
          : all(`SELECT * FROM orders
          ${ordersPage.cursor ? 'WHERE (created_at<? OR (created_at=? AND id<?))' : ''}
          ORDER BY created_at DESC, id DESC LIMIT ?`,
          ...(ordersPage.cursor ? [ordersPage.cursor[0], ordersPage.cursor[0], ordersPage.cursor[1]] : []), ordersPage.limit + 1);
        const dashboardUsers = pageSlice(dashboardUserRows, usersPage.limit, (u) => [u.created_at, u.id]);
        const dashboardOrders = pageSlice(dashboardOrderRows, ordersPage.limit, (o) => [o.created_at, o.id]);
        const dashboardPayload = {
          section: dashSection || 'all',
          stats: dashFull ? redactStats(dashboardStats('overview')) : {},
          users: (dashCaps.has('users.view') || dashCaps.has('users.view_limited'))
            ? dashboardUsers.page.map((u) => actorUserView(user, u, { list: true })) : [],
          orders: dashCaps.has('orders.view') ? orderListViews(dashboardOrders.page, user)
            : dashCaps.has('orders.view_limited') ? dashboardOrders.page.map(supportOrderView) : [],
          pagination: { users: dashboardUsers.pagination, orders: dashboardOrders.pagination },
          complaints: !dashFull ? [] : all('SELECT * FROM complaints ORDER BY CASE WHEN status IN (\'open\',\'reviewing\') THEN 0 ELSE 1 END, COALESCE(sla_due_at,created_at) ASC LIMIT 100').map(complaintView), captainDocuments: !dashFull ? [] : (expireCaptainDocuments(), all(`SELECT id,captain_id,document_type,file_name,mime_type,size_bytes,sha256,status,review_note,reviewed_by,reviewed_at,expires_at,superseded_at,image_width,image_height,image_destroyed_at,image_destroyed_reason,uploaded_by,submission_source,created_at,updated_at,
          EXISTS (SELECT 1 FROM captain_documents other WHERE other.sha256=captain_documents.sha256
            AND other.captain_id<>captain_documents.captain_id
            AND other.status NOT IN ('superseded','expired')) AS duplicate_across_accounts
          FROM captain_documents ORDER BY created_at DESC,id DESC LIMIT 100`).map(captainDocumentView)),
          fraudFlags: !dashFull ? [] : all('SELECT * FROM fraud_flags ORDER BY created_at DESC LIMIT 100'), trustIncidents: !dashFull ? [] : all('SELECT * FROM trust_incidents ORDER BY CASE WHEN status IN (\'reported\',\'under_review\') THEN 0 ELSE 1 END, created_at DESC LIMIT 100').map(trustIncidentView),
          safetyViolations: !dashFull ? [] : all('SELECT * FROM safety_violations ORDER BY created_at DESC LIMIT 100'),
          pointPurchases: !dashFull ? [] : all('SELECT * FROM point_purchases ORDER BY created_at DESC LIMIT 100').map(purchaseView),
          providers: providerAdapters.status,
          providerEvents: !dashFull ? [] : all('SELECT id,provider,event_id,event_type,entity_type,entity_id,status,received_at,processed_at FROM provider_events ORDER BY received_at DESC LIMIT 100'),
          phoneVerificationChallenges: !dashFull ? [] : all(`SELECT id,user_id,phone_e164,provider,status,attempts,max_attempts,expires_at,verified_at,created_at FROM phone_verification_challenges ORDER BY created_at DESC LIMIT 100`),
          notificationDeliveries: !dashFull ? [] : all(`SELECT id,notification_id,user_id,device_id,channel,status,attempts,next_attempt_at,last_error,created_at,updated_at FROM notification_deliveries ORDER BY created_at DESC LIMIT 100`),
          feeTiers: dashFull ? feeTiers() : [], coupons: !dashFull ? [] : all('SELECT * FROM coupons ORDER BY created_at DESC LIMIT 200').map(couponView),
          audit: !dashFull ? [] : all('SELECT * FROM audit_log ORDER BY created_at DESC LIMIT 100'),
          ledger: all('SELECT * FROM ledger ORDER BY created_at DESC LIMIT 100'),
        };
        if (!dashFull) {
          for (const key of ['complaints','captainDocuments','fraudFlags','trustIncidents','safetyViolations','pointPurchases','providers','providerEvents','phoneVerificationChallenges','notificationDeliveries','feeTiers','coupons','audit','ledger']) delete dashboardPayload[key];
          if (!dashWantUsers) { delete dashboardPayload.users; delete dashboardPayload.pagination.users; }
          if (!dashWantOrders) { delete dashboardPayload.orders; delete dashboardPayload.pagination.orders; }
        } else {
          // Full payload: every key survives only with its own capability.
          const keyCaps = { captainDocuments: 'documents.view', pointPurchases: 'points.manage',
            providers: 'settings.view', providerEvents: 'settings.view',
            phoneVerificationChallenges: 'users.view',
            notificationDeliveries: 'notifications.manage', feeTiers: 'fees.view',
            coupons: 'coupons.view', audit: 'audit.view', ledger: 'accounting.view',
            fraudFlags: 'trust.manage', trustIncidents: 'trust.manage', safetyViolations: 'trust.manage' };
          for (const [key, cap] of Object.entries(keyCaps)) if (!dashCaps.has(cap)) delete dashboardPayload[key];
          if (user.role === 'support') {
            for (const key of ['coupons', 'pointPurchases', 'feeTiers', 'captainDocuments']) delete dashboardPayload[key];
            // Ordinary support scope: only own/unassigned complaints and
            // their parties/orders, in limited DTOs — regardless of any
            // accounting grant. Full users/orders need their own caps.
            const visibleComplaints = dashCaps.has('complaints.view')
              ? all("SELECT * FROM complaints WHERE assigned_to=? OR (assigned_to IS NULL AND status IN ('open','reviewing')) ORDER BY COALESCE(sla_due_at,created_at) ASC LIMIT 100", user.id) : [];
            dashboardPayload.complaints = visibleComplaints.map(supportComplaintView);
            if (!dashCaps.has('orders.view')) {
              const orderIds = [...new Set(visibleComplaints.map((c) => c.order_id).filter(Boolean))];
              dashboardPayload.orders = dashCaps.has('orders.view_limited') && orderIds.length
                ? all(`SELECT * FROM orders WHERE id IN (${orderIds.map(() => '?').join(',')})`, ...orderIds).map(supportOrderView) : [];
            }
            if (!dashCaps.has('users.view')) {
              const partyIds = [...new Set(visibleComplaints.flatMap((c) => [c.reporter_id, c.against_id]).filter(Boolean))];
              dashboardPayload.users = dashCaps.has('users.view_limited') && partyIds.length
                ? all(`SELECT * FROM users WHERE id IN (${partyIds.map(() => '?').join(',')})`, ...partyIds).map(supportUserView) : [];
            }
            dashboardPayload.pagination = {};
          } else if (!dashCaps.has('complaints.view')) {
            delete dashboardPayload.complaints;
          }
          if (!dashCaps.has('users.view') && !dashCaps.has('users.view_limited')) delete dashboardPayload.users;
          if (!dashCaps.has('orders.view') && !dashCaps.has('orders.view_limited')) delete dashboardPayload.orders;
        }
        return sendJson(res, 200, dashboardPayload);
      }
      const adminUser = pathname.match(/^\/api\/admin\/users\/([^/]+)\/(verify|reject-verification|request-verification-changes|suspend|activate|lift-order-suspension|lift-trust-probation)$/);
      if (method === 'POST' && adminUser) {
        const [, userId, action] = adminUser;
        const target = one('SELECT * FROM users WHERE id=?', userId);
        if (!target) throw httpError(404, 'المستخدم غير موجود');
        if (['verify','reject-verification','request-verification-changes'].includes(action)) {
          if (target.id === user.id) { const e=httpError(403,'لا يمكن مراجعة تحقق حسابك بنفسك'); e.code='self_review_forbidden'; throw e; }
          if (!hasGrantedRole(target, 'captain')) throw httpError(422, 'التحقق للكباتن فقط');
          if (target.verification_status !== 'pending') throw httpError(409, 'لا يوجد طلب تحقق بانتظار المراجعة');
          if (action === 'verify') assertCaptainDocumentsApproved(target);
          const note = String(body.note || '').trim().slice(0, 500);
          if (action !== 'verify' && note.length < 3) throw httpError(422, 'اكتب سبب الرفض أو التعديل المطلوب');
          const next = action === 'verify' ? 'verified' : action === 'reject-verification' ? 'rejected' : 'changes_requested';
          const reviewedAt = nowIso();
          const guard = next === 'verified' ? captainDocumentsApprovedCondition(target, reviewedAt) : null;
          const changed = run(`UPDATE users SET verification_status=?, verification_note=?, verification_reviewed_at=?, verification_reviewed_by=?
            WHERE id=? AND verification_status='pending'${guard ? ` AND ${guard.sql}` : ''}`,
            next, note || null, reviewedAt, user.id, userId, ...(guard ? guard.params : []));
          if (!changed.changes) {
            // A required document was replaced/expired between the
            // pre-check and this atomic update (or the request moved):
            // re-assert so the captain sees the precise incomplete error.
            if (next === 'verified') assertCaptainDocumentsApproved(target);
            throw httpError(409, 'لا يوجد طلب تحقق بانتظار المراجعة');
          }
          if (next !== 'verified') invalidatePendingCaptainOffers(userId);
          notify(userId, next === 'verified' ? 'تم اعتماد حسابك ككابتن' : next === 'rejected' ? 'لم يتم اعتماد التحقق' : 'مطلوب تعديل بيانات التحقق', note || 'يمكنك الآن استقبال الطلبات.');
          if (next === 'verified') maybeGrantReferral(userId);
        }
        if (['suspend','activate','lift-order-suspension','lift-trust-probation'].includes(action)) {
          assertUserDisciplineAllowed(user, target, action, body);
        }
        if (action === 'suspend') {
          if (privilegedRolesOf(target).length) {
            throw httpError(422, 'لا يمكن إيقاف حساب له صلاحيات إدارية من هنا');
          }
          const reason = cleanReason(body);
          if (body.durationHours !== undefined && body.durationHours !== null
            && (typeof body.durationHours !== 'number' || !Number.isFinite(body.durationHours)
              || body.durationHours <= 0 || body.durationHours > 24 * 365))
            throw httpError(422, 'مدة الإيقاف غير صحيحة', 'ban_duration_invalid');
          const banUntil = body.durationHours
            ? new Date(Date.now() + body.durationHours * 3600 * 1000).toISOString() : null;
          tx(() => {
            run("UPDATE users SET status='suspended', ban_until=?, ban_reason=?, closed_at=NULL WHERE id=? AND role<>'admin'", banUntil, reason, userId);
            run('DELETE FROM sessions WHERE user_id=?', userId);
            notify(userId, 'إيقاف الحساب', `${reason}. يمكنك الاعتراض من خدمة العملاء.`);
          });
        }
        if (action === 'activate') {
          const changed = run("UPDATE users SET status='active', ban_until=NULL, ban_reason=NULL, closed_at=NULL WHERE id=? AND status IN ('suspended','closed') AND deleted_at IS NULL", userId);
          if (!changed.changes) throw httpError(409, 'الحساب ده مش مؤهل للتفعيل؛ الحساب المحذوف لا يرجع', 'account_not_reactivatable');
        }
        if (action === 'lift-order-suspension') {
          run('UPDATE users SET order_suspended_until=NULL, suspension_reason=NULL, trust_order_suspended_until=NULL, trust_order_suspension_reason=NULL WHERE id=?', userId);
        }
        if (action === 'lift-trust-probation') {
          const note = String(body.note || '').trim();
          if (note.length < 3) throw httpError(422, 'اكتب سبب رفع فترة المتابعة');
          tx(() => {
            run("UPDATE trust_incidents SET probation_until=NULL, restriction='none', updated_at=? WHERE user_id=? AND status='proven'", nowIso(), userId);
            // Recompute clears probation AND the trust order suspension;
            // an independent safety/admin suspension stays untouched.
            recomputeTrustProbation(userId);
            notify(userId, 'تم رفع متابعة الثقة', note);
          });
        }
        audit(user.id, 'user', userId, `admin_${action}`, { note: String(body.note || '').trim().slice(0, 500) || null });
        return sendJson(res, 200, { user: actorUserView(user, one('SELECT * FROM users WHERE id=?', userId)) });
      }

      const adminPhone = pathname.match(/^\/api\/admin\/users\/([^/]+)\/phone-verification\/(confirm|reject)$/);
      if (method === 'POST' && adminPhone) {
        const [, userId, action] = adminPhone;
        const target = one('SELECT * FROM users WHERE id=?', userId);
        if (!target) throw httpError(404, 'المستخدم غير موجود');
        const note = String(body.note || '').trim().slice(0, 500);
        if (note.length < 3) throw httpError(422, 'اكتب سبب التأكيد أو الرفض اليدوي');
        // C-08: manual confirm/reject is bound to one open challenge owned
        // by the target account. The confirmed number is the challenge's
        // number only; an arbitrary body.phone can no longer be verified
        // (or substituted) without a matching challenge.
        const challenge = body.challengeId
          ? one('SELECT * FROM phone_verification_challenges WHERE id=? AND user_id=?',
            String(body.challengeId), userId)
          : one(`SELECT * FROM phone_verification_challenges WHERE user_id=?
              AND status IN ('pending','pending_provider') ORDER BY created_at DESC,id DESC LIMIT 1`, userId);
        if (!challenge || !['pending', 'pending_provider'].includes(challenge.status)
          || Date.parse(challenge.expires_at) <= Date.now()) {
          throw httpError(409, 'لا يوجد طلب تحقق هاتف مفتوح مرتبط بهذا الحساب', 'phone_challenge_required');
        }
        if (body.phone && providers.normalizeEgyptPhone(body.phone) !== challenge.phone_e164) {
          throw httpError(422, 'الرقم لا يطابق طلب التحقق المفتوح', 'phone_challenge_mismatch');
        }
        const phoneE164 = challenge.phone_e164;
        if (action === 'confirm') assertIdentityNotRestricted('phone', phoneE164);
        tx(() => {
          if (action === 'confirm') {
            const guard = phoneUniquenessGuard(phoneE164, userId);
            const changed = run(`UPDATE users SET phone=?, phone_verified_at=?, phone_verification_status='verified'
              WHERE id=?${guard.sql}`, phoneE164, nowIso(), userId, ...guard.params);
            if (!changed.changes) throw httpError(409, 'رقم الهاتف مسجل بالفعل');
            const claimed = run(`UPDATE phone_verification_challenges SET status='verified', verified_at=?, updated_at=?
              WHERE id=? AND user_id=? AND status IN ('pending','pending_provider')`,
              nowIso(), nowIso(), challenge.id, userId);
            if (!claimed.changes) throw httpError(409, 'طلب التحقق لم يعد مفتوحًا', 'phone_challenge_not_pending');
            run(`UPDATE phone_verification_challenges SET status='expired', updated_at=?
              WHERE user_id=? AND id<>? AND status IN ('pending','pending_provider')`, nowIso(), userId, challenge.id);
          } else {
            const claimed = run(`UPDATE phone_verification_challenges SET status='failed', updated_at=?
              WHERE id=? AND user_id=? AND status IN ('pending','pending_provider')`,
              nowIso(), challenge.id, userId);
            if (!claimed.changes) throw httpError(409, 'طلب التحقق لم يعد مفتوحًا', 'phone_challenge_not_pending');
            // Only un-verify when the rejected number is the account's
            // current one; rejecting a change request must not strip the
            // verified status of the number still in use.
            const variants = accountPhoneVariants(phoneE164);
            run(`UPDATE users SET phone_verified_at=NULL, phone_verification_status='failed'
              WHERE id=? AND phone IN (${variants.map(() => '?').join(',')})`, userId, ...variants);
          }
          audit(user.id, 'phone_verification', userId, `admin_${action}`,
            { note, method: 'manual_admin_fallback', challengeId: challenge.id });
          notify(userId, action === 'confirm' ? 'تم توثيق رقم هاتفك' : 'لم يتم توثيق رقم هاتفك', note);
        });
        return sendJson(res, 200, { user: actorUserView(user, one('SELECT * FROM users WHERE id=?', userId)) });
      }

      const adminPurchase = pathname.match(/^\/api\/admin\/point-purchases\/([^/]+)\/(confirm|reject|fail|expire|refund|dispute|resolve)$/);
      if (method === 'POST' && adminPurchase) {
        if (user.role === 'support') throw httpError(403, 'مراجعة شراء النقاط واستردادها للمدير والمطور فقط', 'support_purchase_review_forbidden');
        const [, purchaseId, action] = adminPurchase;
        const result = tx(() => {
          expirePointPurchases(purchaseId);
          const purchase = one('SELECT * FROM point_purchases WHERE id=?', purchaseId);
          if (!purchase) throw httpError(404, 'طلب الشراء غير موجود');
          if (purchase.captain_id === user.id) {
            throw httpError(403, 'لا يمكنك تأكيد أو مراجعة شراء نقاطك بنفسك', 'self_purchase_review_forbidden');
          }
          if ((action === 'confirm' && purchase.status !== 'confirmed')
            || (action === 'refund' && purchase.status !== 'refunded')) assertIncidentOpen('money');
          const note = String(body.note || '').trim().slice(0, 500);
          const reference = body.transferReference || body.paymentReference || null;
          let changed = false;
          if (action === 'confirm') {
            if (purchase.status === 'confirmed') {
              const transferReference = cleanPurchaseReference(reference);
              if (!validPurchaseReference(transferReference)) throw httpError(422, 'مرجع التحويل مطلوب لتأكيد الشراء يدويًا', 'transfer_reference_required');
              if (purchase.transfer_reference && purchase.transfer_reference !== transferReference) throw httpError(409, 'مرجع التحويل لا يطابق التأكيد السابق', 'transfer_reference_mismatch');
            } else changed = confirmPointPurchase(purchase, user.id, 'manual_admin_fallback', reference);
          } else {
            if (['reject', 'fail', 'dispute', 'refund', 'resolve'].includes(action) && note.length < 3) {
              throw httpError(422, 'اكتب سبب الإجراء', 'purchase_action_reason_required');
            }
            changed = transitionPointPurchase(purchase, user.id, action, { reason: note, reference }).changed;
          }
          const after = one('SELECT * FROM point_purchases WHERE id=?', purchaseId);
          if (changed) audit(user.id, 'point_purchase', purchaseId, `admin_${action}`, { captainId: purchase.captain_id,
            points: purchase.points, amount: purchase.amount, fromStatus: purchase.status, toStatus: after?.status || null,
            effect: action === 'refund' ? 'claws_back_unused_points_holds_spent_and_records_refund_ledger'
              : action === 'dispute' && purchase.confirmed_at ? 'claws_back_unused_points_and_holds_spent'
              : action === 'resolve' ? 'recredits_clawed_points_and_clears_hold'
              : action === 'confirm' ? 'credits_points_once' : 'changes_purchase_status_without_crediting_points',
            clawedPoints: after?.clawed_points ?? null, heldPoints: after?.held_points ?? null,
            method: 'manual_admin_fallback', note: note || null });
          return after;
        });
        return sendJson(res, 200, { purchase: purchaseView(result) });
      }
      if (method === 'POST' && pathname === '/api/admin/fee-tiers') {
        if (user.role === 'support') throw httpError(403, 'شرائح رسوم المنصة للمدير والمطور فقط', 'support_fee_tiers_forbidden');
        assertIncidentOpen('money');
        const reason = cleanReason(body);
        const minFare = domain.money(body.minFare); const maxFare = body.maxFare === null || body.maxFare === '' ? null : domain.money(body.maxFare);
        const fee = domain.money(body.fee);
        if (minFare === null || fee === null || !Number.isInteger(fee) || minFare < domain.MIN_CAPTAIN_FARE || fee < 0 || fee > minFare || minFare > domain.MAX_FARE_EGP || (maxFare !== null && (maxFare < minFare || maxFare > domain.MAX_FARE_EGP))) {
          throw httpError(422, 'بيانات شريحة الرسوم غير صحيحة');
        }
        const overlap = feeTiers().some((t) => minFare <= (t.maxFare ?? Infinity) && (maxFare ?? Infinity) >= t.minFare);
        if (overlap) throw httpError(409, 'الشريحة تتداخل مع شريحة نشطة');
        const tierId = id('tier');
        run('INSERT INTO fee_tiers VALUES(?,?,?,?,1,?,?)', tierId, minFare, maxFare, fee, user.id, nowIso());
        audit(user.id, 'fee_tier', tierId, 'created', { reason, minFare, maxFare, fee,
          fromStatus: null, toStatus: 'active', effect: 'applies_to_future_accepted_orders_only' });
        return sendJson(res, 201, { feeTiers: feeTiers() });
      }
      const adminFeeTier = pathname.match(/^\/api\/admin\/fee-tiers\/([^/]+)\/deactivate$/);
      if (method === 'POST' && adminFeeTier) {
        if (user.role === 'support') throw httpError(403, 'شرائح رسوم المنصة للمدير والمطور فقط', 'support_fee_tiers_forbidden');
        const reason = cleanReason(body);
        const tier = one('SELECT * FROM fee_tiers WHERE id=? AND active=1', adminFeeTier[1]);
        if (!tier) throw httpError(404, 'شريحة الرسوم غير موجودة أو غير نشطة');
        const changed = run('UPDATE fee_tiers SET active=0 WHERE id=? AND active=1', tier.id);
        if (!changed.changes) throw httpError(409, 'حالة شريحة الرسوم اتغيرت؛ حدّث الصفحة', 'fee_tier_changed');
        audit(user.id, 'fee_tier', tier.id, 'deactivated', { reason, minFare: tier.min_fare, maxFare: tier.max_fare, fee: tier.fee,
          fromStatus: 'active', toStatus: 'inactive', effect: 'future_orders_in_range_need_another_tier' });
        return sendJson(res, 200, { feeTiers: feeTiers() });
      }


      // Ahmed 2027-01-02: developer/admin/support may upload a captain's
      // documents from their panel, however the captain sent them outside
      // the system (any app, a relative, in person), so a
      // non-technical captain need not submit them himself. Activation
      // still requires every required document approved + قبول وتعيين.
      const adminCaptainDocuments = pathname.match(/^\/api\/admin\/users\/([^/]+)\/documents$/);
      if (adminCaptainDocuments && method === 'POST') {
        const target = one('SELECT * FROM users WHERE id=?', adminCaptainDocuments[1]);
        if (!target) throw httpError(404, 'الكابتن غير موجود');
        if (target.id === user.id) { const e=httpError(403,'ارفع مستنداتك من حسابك ككابتن، مش من لوحة الفريق'); e.code='self_document_upload_forbidden'; throw e; }
        if (!hasGrantedRole(target, 'captain') || target.deleted_at || target.status === 'deleted') throw httpError(422, 'الحساب ده مش كابتن', 'document_target_not_captain');
        if (!captainDocumentUploadsEnabled()) { const e=httpError(503,'رفع صور المستندات غير مفعل بعد'); e.code='document_uploads_not_enabled'; throw e; }
        const source = 'staff';
        const visibility = body.profilePhotoVisibility === undefined ? null : String(body.profilePhotoVisibility);
        if (visibility !== null && !['public','hidden'].includes(visibility)) throw httpError(422, 'اختر الصورة الشخصية عامة أو مخفية', 'profile_photo_visibility_invalid');
        rateLimit(req, 'captain-document-upload', `${user.id}:${target.id}`);
        const doc=validateCaptainDocument(body); const docId=id('doc');
        expireCaptainDocuments(target.id);
        let replaced = [];
        tx(()=>{
          const duplicateInTx = one("SELECT id,document_type,status,review_note FROM captain_documents WHERE captain_id=? AND sha256=? AND status<>'superseded' ORDER BY created_at DESC,id DESC LIMIT 1", target.id, doc.sha256);
          if (duplicateInTx) throw captainDocumentDuplicateError(duplicateInTx, doc.type);
          const quota = one('SELECT COUNT(*) c,COALESCE(SUM(size_bytes),0) bytes FROM captain_documents WHERE captain_id=? AND image_destroyed_at IS NULL', target.id);
          if (quota.c >= CAPTAIN_DOCUMENT_MAX_RETAINED || quota.bytes + doc.sizeBytes > CAPTAIN_DOCUMENT_MAX_RETAINED_BYTES) {
            const e=httpError(413,'وصل لحد صور المستندات المحفوظة للكابتن ده');
            e.code='captain_document_quota_exceeded'; throw e;
          }
          replaced = all("SELECT id,status FROM captain_documents WHERE captain_id=? AND document_type=? AND status<>'superseded'", target.id, doc.type);
          run("UPDATE captain_documents SET status='superseded',superseded_at=?,updated_at=? WHERE captain_id=? AND document_type=? AND status<>'superseded'", nowIso(), nowIso(), target.id, doc.type);
          destroyCaptainDocumentImages(target.id);
          run(`INSERT INTO captain_documents(id,captain_id,document_type,file_name,mime_type,size_bytes,sha256,data_url,status,image_width,image_height,uploaded_by,submission_source,created_at,updated_at)
               VALUES(?,?,?,?,?,?,?,?, 'pending',?,?,?,?,?,?)`,docId,target.id,doc.type,doc.fileName,doc.mimeType,doc.sizeBytes,doc.sha256,doc.dataUrl,doc.width,doc.height,user.id,source,nowIso(),nowIso());
          if (doc.type === 'profile_photo' && visibility) run('UPDATE users SET profile_photo_visibility=? WHERE id=?', visibility, target.id);
          if (isRequiredCaptainDocumentType(target.vehicle_type, doc.type)) {
            run("UPDATE users SET verification_status='pending',verification_note=NULL,verification_reviewed_at=NULL,verification_reviewed_by=NULL WHERE id=?",target.id);
            invalidatePendingCaptainOffers(target.id);
          }
          audit(user.id,'captain_document',docId,'uploaded_on_behalf',{captainId:target.id,documentType:doc.type,submissionSource:source,actorRole:user.role,sizeBytes:doc.sizeBytes,sha256:doc.sha256,supersededDocumentIds:replaced.map((row)=>row.id)});
          const crossAccount = one(`SELECT captain_id FROM captain_documents
            WHERE sha256=? AND captain_id<>? AND status NOT IN ('superseded','expired')
            ORDER BY created_at LIMIT 1`, doc.sha256, target.id);
          if (crossAccount) recordFraudSignal({ userId: target.id, relatedUserId: crossAccount.captain_id,
            type: 'shared_identity_document', hashValue: doc.sha256, severity: 'high',
            details: { documentType: doc.type, crossAccount: true, uploadedBy: user.id },
            flagReason: 'captain_document_shared_across_accounts' });
        });
        notify(target.id, 'اترفع مستند لحسابك', 'فريق انجوبيا رفع مستند من اللي بعتّه، وهيتراجع قبل تفعيل حسابك ككابتن.');
        const state = captainDocumentState(one('SELECT * FROM users WHERE id=?',target.id));
        return sendJson(res,201,{document:captainDocumentView(one('SELECT * FROM captain_documents WHERE id=?',docId)),requiredDocuments:state.required,optionalDocuments:state.optional,missingDocuments:state.missing,documentStatuses:state.statuses,optionalDocumentStatuses:state.optionalStatuses,documentsComplete:state.complete});
      }
      const adminCaptainDocumentDelete = pathname.match(/^\/api\/admin\/users\/([^/]+)\/documents\/([^/]+)$/);
      if (adminCaptainDocumentDelete && method === 'DELETE') {
        const target = one('SELECT * FROM users WHERE id=?', adminCaptainDocumentDelete[1]);
        if (!target) throw httpError(404, 'الكابتن غير موجود');
        if (target.id === user.id) { const e=httpError(403,'احذف مستنداتك من حسابك ككابتن'); e.code='self_document_upload_forbidden'; throw e; }
        expireCaptainDocuments(target.id);
        const doc = one('SELECT * FROM captain_documents WHERE id=? AND captain_id=?',adminCaptainDocumentDelete[2],target.id);
        if(!doc) throw httpError(404,'المستند غير موجود');
        tx(()=>{
          run('DELETE FROM captain_documents WHERE id=? AND captain_id=?',doc.id,target.id);
          if (['approved','pending'].includes(doc.status) && isRequiredCaptainDocumentType(target.vehicle_type, doc.document_type)) {
            run("UPDATE users SET verification_status='pending',verification_note=NULL,verification_reviewed_at=NULL,verification_reviewed_by=NULL WHERE id=?",target.id);
            invalidatePendingCaptainOffers(target.id);
          }
          audit(user.id,'captain_document',doc.id,'deleted_on_behalf',{captainId:target.id,documentType:doc.document_type,previousStatus:doc.status,actorRole:user.role});
        });
        return sendJson(res,200,{ok:true});
      }

      const adminDocument = pathname.match(/^\/api\/admin\/documents\/([^/]+)$/);
      if (adminDocument && method === 'GET') {
        let doc = one('SELECT * FROM captain_documents WHERE id=?',adminDocument[1]);
        if (!doc) throw httpError(404,'المستند غير موجود');
        if (doc.captain_id === user.id) { const e=httpError(403,'لا يمكن مراجعة مستندات حسابك بنفسك'); e.code='self_review_forbidden'; throw e; }
        expireCaptainDocuments(doc.captain_id);
        doc = one('SELECT * FROM captain_documents WHERE id=?',doc.id);
        audit(user.id,'captain_document',doc.id,'viewed_by_admin',{captainId:doc.captain_id,documentType:doc.document_type,status:doc.status});
        const duplicateAcrossAccounts = Boolean(one(`SELECT 1 x FROM captain_documents
          WHERE sha256=? AND captain_id<>? AND status NOT IN ('superseded','expired') LIMIT 1`,
          doc.sha256, doc.captain_id));
        return sendJson(res, 200, { document: { ...captainDocumentView(doc), duplicateAcrossAccounts, dataUrl: doc.data_url || null } });
      }
      const adminDocumentReview = pathname.match(/^\/api\/admin\/documents\/([^/]+)\/review$/);
      if (adminDocumentReview && method === 'POST') {
        let doc = one('SELECT * FROM captain_documents WHERE id=?',adminDocumentReview[1]);
        if (!doc) throw httpError(404,'المستند غير موجود');
        if (doc.captain_id === user.id) { const e=httpError(403,'لا يمكن مراجعة مستندات حسابك بنفسك'); e.code='self_review_forbidden'; throw e; }
        expireCaptainDocuments(doc.captain_id);
        doc = one('SELECT * FROM captain_documents WHERE id=?',doc.id);
        if (doc.status !== 'pending') { const e=httpError(409,'هذا المستند لم يعد بانتظار المراجعة'); e.code='document_not_pending'; throw e; }
        const status = String(body.status || '');
        if (!['approved','rejected'].includes(status)) throw httpError(422,'حالة مراجعة المستند غير صحيحة');
        const note = String(body.note || '').trim().slice(0,500) || null;
        if (status==='rejected' && !note) throw httpError(422,'اكتب سبب رفض المستند');
        let expiresAt = null;
        if (body.expiresAt !== undefined && body.expiresAt !== null && body.expiresAt !== '') {
          const parsed = new Date(body.expiresAt);
          if (!Number.isFinite(parsed.getTime()) || parsed.getTime() <= Date.now()) throw httpError(422,'تاريخ انتهاء المستند يجب أن يكون في المستقبل');
          expiresAt = parsed.toISOString();
        }
        if (status === 'rejected') expiresAt = null;
        tx(()=>{ const changed=run("UPDATE captain_documents SET status=?,review_note=?,reviewed_by=?,reviewed_at=?,expires_at=?,updated_at=? WHERE id=? AND status='pending'",status,note,user.id,nowIso(),expiresAt,nowIso(),doc.id);
          if (!changed.changes) { const e=httpError(409,'هذا المستند لم يعد بانتظار المراجعة'); e.code='document_not_pending'; throw e; }
          audit(user.id,'captain_document',doc.id,`review:${status}`,{captainId:doc.captain_id,documentType:doc.document_type,previousStatus:'pending',note,expiresAt});
          notify(doc.captain_id,'مراجعة مستند التحقق',status==='approved'?'تم قبول مستند التحقق.':`تم رفض مستند التحقق: ${note}`); });
        return sendJson(res, 200, { document: captainDocumentView(one('SELECT * FROM captain_documents WHERE id=?',doc.id)) });
      }
      if (method === 'POST' && pathname === '/api/admin/incidents') {
        if (typeof body.userId !== 'string' || !body.userId
          || (body.orderId !== undefined && body.orderId !== null && body.orderId !== '' && typeof body.orderId !== 'string'))
          throw httpError(422, 'اختر عميلًا أو كابتنًا صحيحًا', 'incident_target_invalid');
        const target = one('SELECT * FROM users WHERE id=?', body.userId);
        if (!target || PRIVILEGED_ROLES.includes(baseRole(target)) || grantedRoles(target).some((role) => PRIVILEGED_ROLES.includes(role))) throw httpError(422, 'اختر عميلًا أو كابتنًا صحيحًا');
        const type = domain.TRUST_INCIDENT_TYPES.includes(body.type) ? body.type : null;
        const severity = domain.TRUST_SEVERITIES.includes(body.severity) ? body.severity : null;
        const details = typeof body.details === 'string' ? body.details.trim() : '';
        if (body.evidenceNote !== undefined && body.evidenceNote !== null && typeof body.evidenceNote !== 'string')
          throw httpError(422, 'ملاحظة الدليل غير صحيحة', 'trust_evidence_note_invalid');
        const evidenceNote = typeof body.evidenceNote === 'string' ? body.evidenceNote.trim() : '';
        if (!type || !severity || details.length < 3 || details.length > 2000 || evidenceNote.length > 1000)
          throw httpError(422, 'بيانات الواقعة غير مكتملة');
        const order = body.orderId ? one('SELECT * FROM orders WHERE id=?', body.orderId) : null;
        if (body.orderId && !order) throw httpError(404, 'الطلب غير موجود', 'order_not_found');
        if (order && order.customer_id !== target.id && order.captain_id !== target.id) {
          throw httpError(422, 'الطلب ده مش بتاع المستخدم المستهدف؛ لا يمكن ربط واقعة بطلب لا يخصه', 'incident_order_not_party');
        }
        const incidentId = id('inc');
        const result = tx(() => {
          run(`INSERT INTO trust_incidents(id,user_id,reporter_id,order_id,type,severity,status,details,evidence_note,created_at,updated_at)
            VALUES(?,?,?,?,?,?,'reported',?,?,?,?)`, incidentId, target.id, user.id, body.orderId || null, type, severity,
            details, evidenceNote || null, nowIso(), nowIso());
          audit(user.id, 'trust_incident', incidentId, 'created_by_admin', { userId: target.id, type, severity });
          const incident = one('SELECT * FROM trust_incidents WHERE id=?', incidentId);
          return body.decision === 'proven' ? applyTrustIncidentDecision(incident, user, 'proven', body) : trustIncidentView(incident);
        });
        return sendJson(res, 201, { incident: result, user: actorUserView(user, one('SELECT * FROM users WHERE id=?', target.id)) });
      }
      const adminIncidentReview = pathname.match(/^\/api\/admin\/incidents\/([^/]+)\/review$/);
      if (method === 'POST' && adminIncidentReview) {
        const incident = one('SELECT * FROM trust_incidents WHERE id=?', adminIncidentReview[1]);
        if (!incident) throw httpError(404, 'الواقعة غير موجودة');
        const decision = body.decision !== undefined && body.decision !== null && body.decision !== '' ? body.decision : body.status;
        if (!['under_review','proven','rejected','resolved'].includes(decision)) throw httpError(422, 'قرار مراجعة الواقعة غير صحيح', 'trust_decision_invalid');
        const linkedComplaint = incident.complaint_id ? one('SELECT * FROM complaints WHERE id=?', incident.complaint_id) : null;
        const linkedOrder = linkedComplaint?.order_id ? one('SELECT * FROM orders WHERE id=?', linkedComplaint.order_id) : null;
        const outcome = body.outcome || null;
        if (outcome && !['resume','cancel'].includes(outcome)) throw httpError(422, 'نتيجة النزاع غير صحيحة', 'dispute_outcome_invalid');
        if (outcome && (!['proven','rejected','resolved'].includes(decision) || linkedOrder?.status !== 'disputed'))
          throw httpError(422, 'نتيجة النزاع تتسجل مع القرار النهائي لطلب متنازع عليه فقط', 'dispute_outcome_not_allowed');
        if (['proven','rejected','resolved'].includes(decision) && linkedOrder?.status === 'disputed' && !outcome) {
          throw httpError(422, 'اختر نتيجة النزاع صراحة: استكمال الطلب أو إلغاؤه', 'dispute_outcome_required');
        }
        const result = tx(() => {
          const reviewed = applyTrustIncidentDecision(incident, user, decision, body);
          if (incident.complaint_id && ['proven','rejected','resolved'].includes(decision)) {
            run('UPDATE complaints SET status=?, resolution_note=?, resolution_outcome=?, resolved_by=?, resolved_at=?, updated_at=? WHERE id=? AND status IN (\'open\',\'reviewing\')',
              decision, reviewed.reviewNote || '', outcome, user.id, nowIso(), nowIso(), incident.complaint_id);
            if (linkedOrder?.status === 'disputed') {
              const nextStatus = outcome === 'cancel' ? 'cancelled'
                : (linkedOrder.pre_dispute_status || (linkedOrder.captain_id ? 'captain_selected' : 'published'));
              const moved = run("UPDATE orders SET status=?, cancelled_by=?, pre_dispute_status=NULL, updated_at=? WHERE id=? AND status='disputed'",
                nextStatus, nextStatus === 'cancelled' ? user.id : linkedOrder.cancelled_by, nowIso(), linkedOrder.id);
              if (!moved.changes) throw httpError(409, 'حالة الطلب اتغيرت؛ حدّث الصفحة وراجع النزاع من جديد', 'order_status_changed');
              if (nextStatus === 'cancelled') run("UPDATE offers SET status='rejected', updated_at=? WHERE order_id=? AND status='pending'", nowIso(), linkedOrder.id);
              run("UPDATE delivery_confirmation_codes SET status='superseded', updated_at=? WHERE order_id=? AND status IN ('frozen','locked')", nowIso(), linkedOrder.id);
              audit(user.id, 'order', linkedOrder.id, 'dispute_resolved', { complaintId: incident.complaint_id, status: decision, outcome, nextStatus });
            }
          }
          return reviewed;
        });
        return sendJson(res, 200, { incident: result, user: actorUserView(user, one('SELECT * FROM users WHERE id=?', incident.user_id)) });
      }
      const adminFraudReview = pathname.match(/^\/api\/admin\/fraud-flags\/([^/]+)\/review$/);
      if (method === 'POST' && adminFraudReview) {
        const flagRow = one('SELECT * FROM fraud_flags WHERE id=?', adminFraudReview[1]);
        if (!flagRow) throw httpError(404, 'تنبيه الاحتيال غير موجود');
        if (flagRow.user_id === user.id) throw httpError(403, 'لا يمكنك مراجعة تنبيه احتيال يخص حسابك؛ يحتاج مسؤولًا آخر', 'fraud_review_self_forbidden');
        const decision = String(body.decision || '');
        if (!['dismissed','confirmed'].includes(decision)) throw httpError(422, 'اختر قرار مراجعة التنبيه: استبعاد أو تأكيد', 'fraud_review_decision_required');
        const reason = cleanReason(body);
        const result = tx(() => {
          const changed = run("UPDATE fraud_flags SET status=? WHERE id=? AND status='open'", decision, flagRow.id);
          if (!changed.changes) throw httpError(409, 'التنبيه ده اتراجع بالفعل', 'fraud_flag_already_reviewed');
          audit(user.id, 'fraud_flag', flagRow.id, `review:${decision}`,
            { userId: flagRow.user_id, flagReason: flagRow.reason, severity: flagRow.severity, reason });
          return one('SELECT * FROM fraud_flags WHERE id=?', flagRow.id);
        });
        return sendJson(res, 200, { ok: true, fraudFlag: result });
      }
      const adminComplaint = pathname.match(/^\/api\/admin\/complaints\/([^/]+)\/status$/);
      if (method === 'POST' && adminComplaint) {
        const status = body.status;
        if (!['open', 'reviewing', 'proven', 'rejected', 'resolved'].includes(status)) throw httpError(422, 'حالة شكوى غير صحيحة');
        const complaint = one('SELECT * FROM complaints WHERE id=?', adminComplaint[1]);
        if (!complaint) throw httpError(404, 'الشكوى غير موجودة');
        if (user.role === 'support' && !(hasCap(user, 'trust.manage')) && (status !== 'reviewing' || body.outcome)) throw httpError(403, 'خدمة العملاء تراجع الشكوى فقط، والقرار النهائي للإدارة');
        if (user.role === 'support' && complaint.assigned_to && complaint.assigned_to !== user.id) throw httpError(403, 'الشكوى مسندة لموظف دعم آخر');
        const terminal = ['proven','rejected','resolved'].includes(status);
        // Transition matrix: open -> reviewing/terminal, reviewing ->
        // terminal, terminal immutable. A decided complaint cannot be
        // reopened/flipped against its order outcome or re-notify parties.
        const complaintTerminal = ['proven','rejected','resolved'].includes(complaint.status);
        const allowedComplaint = complaint.status === 'open'
          ? ['reviewing','proven','rejected','resolved'].includes(status)
          : complaint.status === 'reviewing' && terminal;
        if (!allowedComplaint) throw httpError(409,
          complaintTerminal ? 'الشكوى اتحسمت قبل كده ومش هتتفتح أو تتغير من هنا' : 'حالة الشكوى لا تسمح بالخطوة دي',
          complaintTerminal ? 'complaint_already_decided' : 'complaint_transition_invalid');
        if (body.note !== undefined && body.note !== null && typeof body.note !== 'string')
          throw httpError(422, 'اكتب ملخص قرار الإدارة', 'complaint_decision_note_invalid');
        const note = typeof body.note === 'string' ? body.note.trim() : '';
        if (note.length > 1000) throw httpError(422, 'ملخص قرار الإدارة طويل جدًا', 'complaint_decision_note_too_long');
        if (terminal && note.length < 3) throw httpError(422, 'اكتب ملخص قرار الإدارة');
        const outcome = body.outcome || null;
        if (outcome && !['resume','cancel'].includes(outcome)) throw httpError(422, 'نتيجة النزاع غير صحيحة', 'dispute_outcome_invalid');
        const disputedOrder = complaint.order_id ? one('SELECT * FROM orders WHERE id=?', complaint.order_id) : null;
        if (outcome && (!terminal || disputedOrder?.status !== 'disputed'))
          throw httpError(422, 'نتيجة النزاع تتسجل مع القرار النهائي لطلب متنازع عليه فقط', 'dispute_outcome_not_allowed');
        if (terminal && disputedOrder?.status === 'disputed' && !outcome) {
          throw httpError(422, 'اختر نتيجة النزاع صراحة: استكمال الطلب أو إلغاؤه', 'dispute_outcome_required');
        }
        const result = tx(() => {
          const changedComplaint = run(`UPDATE complaints SET status=?, resolution_note=?, resolution_outcome=?, resolved_by=?, resolved_at=?, first_response_at=COALESCE(first_response_at,?), assigned_to=COALESCE(assigned_to,?), assigned_at=COALESCE(assigned_at,?), updated_at=? WHERE id=? AND status=?`,
            status, terminal ? note : complaint.resolution_note, terminal ? outcome : complaint.resolution_outcome, terminal ? user.id : complaint.resolved_by,
            terminal ? nowIso() : complaint.resolved_at, nowIso(), user.role === 'support' ? user.id : complaint.assigned_to,
            user.role === 'support' ? nowIso() : complaint.assigned_at, nowIso(), complaint.id, complaint.status);
          if (!changedComplaint.changes) throw httpError(409, 'الشكوى اتغيرت بقرار آخر؛ حدّث الصفحة وراجعها من جديد', 'complaint_changed');
          let order = complaint.order_id ? one('SELECT * FROM orders WHERE id=?', complaint.order_id) : null;
          if (terminal && order?.status === 'disputed') {
            const nextStatus = outcome === 'cancel' ? 'cancelled' : (order.pre_dispute_status || (order.captain_id ? 'captain_selected' : 'published'));
            run('UPDATE orders SET status=?, cancelled_by=?, pre_dispute_status=NULL, updated_at=? WHERE id=?',
              nextStatus, nextStatus === 'cancelled' ? user.id : order.cancelled_by, nowIso(), order.id);
            if (nextStatus === 'cancelled') run("UPDATE offers SET status='rejected', updated_at=? WHERE order_id=? AND status='pending'", nowIso(), order.id);
            run("UPDATE delivery_confirmation_codes SET status='superseded', updated_at=? WHERE order_id=? AND status IN ('frozen','locked')", nowIso(), order.id);
            audit(user.id, 'order', order.id, 'dispute_resolved', { complaintId: complaint.id, status, outcome, nextStatus, note,
              fromStatus: order.pre_dispute_status || null, orderType: order.type,
              actualPurchaseAmount: order.actual_purchase_amount ?? null, finalFare: order.final_fare ?? null });
            order = one('SELECT * FROM orders WHERE id=?', order.id);
          }
          audit(user.id, 'complaint', complaint.id, `status:${status}`, { note: note || null, outcome });
          if (complaint.against_id && (user.role !== 'support' || hasCap(user, 'trust.manage'))) {
            const incident = createTrustIncidentFromComplaint(complaint);
            if (incident && terminal && incident.status !== status) applyTrustIncidentDecision(incident, user, status, { ...body, note });
            else if (incident && status === 'reviewing' && incident.status === 'reported') applyTrustIncidentDecision(incident, user, 'under_review', { ...body, note: note || 'قيد مراجعة الإدارة' });
          }
          if (status === 'reviewing') notify(complaint.reporter_id, 'بدأت مراجعة الشكوى', 'شكواك قيد المراجعة الآن.', complaint.order_id);
          if (terminal) {
            // Staff-opened disputes have a staff reporter and no against_id;
            // both order parties still receive the written decision once.
            for (const recipientId of [...new Set([complaint.reporter_id, complaint.against_id,
              order?.customer_id, order?.captain_id].filter(Boolean))]) {
              notify(recipientId, 'قرار الإدارة في الشكوى', note, complaint.order_id);
            }
          }
          return user.role === 'support' ? { complaint: supportComplaintView(one('SELECT * FROM complaints WHERE id=?', complaint.id)), order: order ? supportOrderView(order) : null } : { complaint: complaintView(one('SELECT * FROM complaints WHERE id=?', complaint.id)), order: order ? orderView(order, user) : null };
        });
        return sendJson(res, 200, { ok: true, ...result });
      }
    }

    throw httpError(404, 'المسار غير موجود');
  }

  // Expired temporary role grants are pruned on first authenticated use:
  // granted_roles/active_role are rewritten to the fallback and every device
  // session sitting in an expired role is demoted in place (the account
  // stays signed in as its base role; persistent-session rule preserved).
  function pruneExpiredRoleGrants(account) {
    if (!account) return account;
    const expired = expiredGrantedRoles(account);
    if (!expired.length) return account;
    const remaining = grantedRoles(account);
    const fallback = remaining.includes(account.active_role) ? account.active_role : baseRole(account);
    const expiries = activeRoleGrantExpiries(account, remaining);
    tx(() => {
      run('UPDATE users SET granted_roles=?, granted_role_expiries=?, active_role=?, multi_role_enabled=? WHERE id=?',
        remaining.length ? JSON.stringify(remaining) : null,
        Object.keys(expiries).length ? JSON.stringify(expiries) : null,
        fallback, remaining.length ? 1 : 0, account.id);
      run(`UPDATE sessions SET active_role=? WHERE user_id=? AND active_role IN (${expired.map(() => '?').join(',')})`,
        fallback, account.id, ...expired);
      audit(account.id, 'user', account.id, 'role_grant_expired', { roles: expired, fallbackRole: fallback });
    });
    return one('SELECT * FROM users WHERE id=?', account.id);
  }
  function authenticate(req) {
    const token = sessionToken(req);
    if (!token) return null;
    const session = one('SELECT * FROM sessions WHERE token_hash=?', sha256(token));
    if (!session || session.revoked_at) return null;
    const now = Date.now();
    const absoluteExpiry = Date.parse(session.created_at) + SESSION_ABSOLUTE_MS;
    if (absoluteExpiry <= now) { run('DELETE FROM sessions WHERE token_hash=?', session.token_hash); return null; }
    // Access expiry and 30-day idle are enforced here: the access credential
    // stops working and the client silently rotates it via the refresh
    // cookie/Keystore. The row survives access expiry so refresh can rotate;
    // refresh itself enforces idle + absolute before issuing anything.
    const accessExpiry = Date.parse(session.expires_at || session.last_seen_at || session.created_at);
    if (!(accessExpiry > now)) return null;
    // Legacy sessions issued with a 30-day access expiry are clamped to the
    // short access window on first use, so the long-lived credential does
    // not survive the upgrade; refresh then rotates normally.
    if (accessExpiry > now + ACCESS_TOKEN_MS) {
      run('UPDATE sessions SET expires_at=? WHERE token_hash=?',
        new Date(Math.min(now + ACCESS_TOKEN_MS, absoluteExpiry)).toISOString(), session.token_hash);
    }
    if (now - Date.parse(session.last_seen_at || session.created_at) > SESSION_IDLE_MS) return null;
    let account = one('SELECT * FROM users WHERE id=?', session.user_id);
    reactivateIfBanExpired(account);
    if (!account || account.status !== 'active' || account.deleted_at || account.closed_at) {
      run('DELETE FROM sessions WHERE token_hash=?', session.token_hash);
      return null;
    }
    account = pruneExpiredRoleGrants(account);
    if (!session.last_seen_at || now - Date.parse(session.last_seen_at) > 60 * 60 * 1000) {
      // Idle clock only: access expiry is fixed at issuance/rotation and
      // never slides, otherwise a stolen token would renew itself.
      run('UPDATE sessions SET last_seen_at=? WHERE token_hash=?', nowIso(), session.token_hash);
    }
    const authed = withEffectiveRole(account, session.active_role);
    authed.sessionId = session.session_id || session.token_hash.slice(0, 16);
    authed.sessionCreatedAt = session.created_at;
    return authed;
  }
  function issueSession(user, req) {
    const token = crypto.randomBytes(32).toString('base64url');
    const refreshToken = crypto.randomBytes(48).toString('base64url');
    const createdAt = nowIso();
    const absolute = Date.parse(createdAt) + SESSION_ABSOLUTE_MS;
    const deviceLabel = String(req?.headers?.['x-device-label'] || req?.headers?.['user-agent'] || 'جهاز').slice(0, 120);
    const tokenHash = sha256(token);
    tx(() => {
      run(`INSERT INTO sessions(token_hash,user_id,expires_at,created_at,active_role,last_seen_at,refresh_hash,prev_refresh_hash,refresh_expires_at,device_label,session_id)
        VALUES(?,?,?,?,?,?,?,?,?,?,?)`, tokenHash, user.id,
        new Date(Math.min(Date.now() + ACCESS_TOKEN_MS, absolute)).toISOString(), createdAt, user.role, nowIso(),
        sha256(refreshToken), null, new Date(absolute).toISOString(), deviceLabel,
        crypto.randomBytes(16).toString('hex'));
      // C-20 session cap: prune the oldest sessions beyond the cap in the
      // same transaction (the just-issued session is never pruned).
      run(`DELETE FROM sessions WHERE user_id=? AND token_hash<>? AND token_hash IN (
          SELECT token_hash FROM sessions WHERE user_id=?
          ORDER BY COALESCE(last_seen_at,created_at) DESC, created_at DESC, token_hash DESC
          LIMIT -1 OFFSET ?)`, user.id, tokenHash, user.id, MAX_SESSIONS_PER_USER - 1);
    });
    return { token, refreshToken };
  }
  // Atomic compare-and-swap rotation of one device session: the row only
  // changes if it still holds exactly the access+refresh pair the caller
  // presented, so concurrent refresh/role-switch cannot fork the session or
  // resurrect a revoked one. The loser gets a retryable 409; the account
  // stays signed in and the client retries with the winner's credential.
  function rotateSession(user, req, existing) {
    if (!existing) throw httpError(409, 'جاري تحديث الجلسة، حاول مرة أخرى', 'session_rotation_conflict');
    const token = crypto.randomBytes(32).toString('base64url');
    const refreshToken = crypto.randomBytes(48).toString('base64url');
    const absolute = Date.parse(existing.created_at) + SESSION_ABSOLUTE_MS;
    const changed = run(`UPDATE sessions SET token_hash=?, refresh_hash=?, prev_refresh_hash=refresh_hash,
        session_id=COALESCE(session_id, substr(token_hash,1,32)),
        expires_at=?, last_seen_at=?, active_role=?, refresh_expires_at=?
      WHERE token_hash=? AND refresh_hash IS ? AND user_id=?`,
      sha256(token), sha256(refreshToken),
      new Date(Math.min(Date.now() + ACCESS_TOKEN_MS, absolute)).toISOString(), nowIso(), user.role,
      new Date(absolute).toISOString(), existing.token_hash, existing.refresh_hash || null, user.id);
    if (!changed.changes) throw httpError(409, 'جاري تحديث الجلسة، حاول مرة أخرى', 'session_rotation_conflict');
    return { token, refreshToken };
  }
  // Browser JSON never carries the refresh credential; only the native
  // Bearer/Keystore path receives it in the body.
  function authPayload(req, user, token, refreshToken, points) {
    // The 15-minute access token may transit auth JSON (the web client
    // keeps it in memory only and never persists it; the HttpOnly cookie
    // is the stored credential). The long-lived refresh credential never
    // reaches browser JSON: native Bearer/Keystore only.
    return { user, token, ...(nativeTokenClient(req) ? { refreshToken } : {}), points };
  }
  function sendAuth(res, rawUser, status, req) {
    const user = withEffectiveRole(pruneExpiredRoleGrants(rawUser));
    const { token, refreshToken } = issueSession(user, req);
    res.setHeader('Set-Cookie', [sessionCookie(req, token), refreshCookie(req, refreshToken)]);
    return sendJson(res, status, authPayload(req, publicUser(user), token, refreshToken, user.role === 'captain' ? pointState(user.id) : null));
  }
  // Scheduled expiry purge for rate-limit counters: bounded batches that
  // keep draining (high safety cap; the next timer run continues), active
  // counters are never cleared. Runs on an interval, never per request.
  function cleanupExpiredRateLimitCounters(now = Date.now()) {
    let deleted = 0;
    for (let batch = 0; batch < 100; batch += 1) {
      const result = run(`WITH expired AS (
             SELECT bucket, key_hash, window_start FROM rate_limit_counters
             WHERE reset_at <= ? ORDER BY reset_at LIMIT 100)
           DELETE FROM rate_limit_counters
           WHERE (bucket, key_hash, window_start) IN (SELECT bucket, key_hash, window_start FROM expired)`, now);
      const changes = Number(result.changes || 0);
      deleted += changes;
      if (changes < 100) break;
    }
    return deleted;
  }
  // Scheduled purge of fully-expired sessions: a session row whose
  // refresh window (or, for legacy rows, access expiry) has passed is a
  // dead credential that would otherwise accumulate forever when the
  // device never returns. Bounded batches; live sessions never touched.
  function cleanupExpiredSessions(now = new Date().toISOString()) {
    let deleted = 0;
    for (let batch = 0; batch < 100; batch += 1) {
      const result = run(`DELETE FROM sessions WHERE token_hash IN (
             SELECT token_hash FROM sessions
             WHERE COALESCE(refresh_expires_at, expires_at) <= ?
             ORDER BY COALESCE(refresh_expires_at, expires_at) LIMIT 500)`, now);
      const changes = Number(result.changes || 0);
      deleted += changes;
      if (changes < 500) break;
    }
    return deleted;
  }
  // C-18: weighted sliding window over durable counters. The previous
  // window still counts in proportion to how much of it overlaps the last
  // windowMs, so a burst straddling a fixed-window boundary cannot spend
  // twice the limit. Dimensions: subject (survives IP rotation),
  // subject+network, and a pure network dimension at 10x the subject limit
  // (one network hammering many subjects is capped without punishing
  // shared NATs); anonymous buckets are network-only. Keys are hashed; no
  // raw IP or subject is stored. options.peek checks without charging
  // (webhook: only failed signatures are charged, see webhook-invalid).
  // Event/expiry-driven privacy retention only. No invented day-count
  // deletion for orders, ledger, audit, complaints, notifications, or
  // rejected documents: those periods remain a legal/owner decision in
  // docs/DATA-RETENTION-PROPOSALS.md. This job removes only data whose
  // purpose has already ended by an event or its own expiry, plus a
  // bounded cursor scan that strips legacy image/metadata PII.
  function cleanupPrivacyRetention(now = nowIso()) {
    const counts = {
      expiredDocuments: 0, destroyedDocumentImages: 0, deletedPushDevices: 0,
      scrubbedPhoneChallenges: 0, scrubbedDeliveryCodes: 0,
      scrubbedProviderMessageIds: 0, sanitizedDocumentImages: 0,
      sanitizedInvoiceImages: 0, sanitizedLedgerMetadata: 0,
      sanitizedAuditMetadata: 0,
    };
    counts.expiredDocuments = expireCaptainDocuments();
    counts.destroyedDocumentImages = destroyCaptainDocumentImages();
    for (let batch = 0; batch < 20; batch += 1) {
      const disabled = all("SELECT id,user_id FROM push_devices WHERE status='disabled' ORDER BY id LIMIT 500");
      for (const device of disabled) {
        counts.deletedPushDevices += Number(deletePushDevice(device.id, device.user_id, 'device_unregistered').changes || 0);
      }
      if (disabled.length < 500) break;
    }
    const boundedUpdate = (sql, ...params) => {
      let total = 0;
      for (let batch = 0; batch < 20; batch += 1) {
        const changed = Number(run(sql, ...params).changes || 0);
        total += changed;
        if (changed < 500) break;
      }
      return total;
    };
    counts.scrubbedPhoneChallenges = boundedUpdate(
      `UPDATE phone_verification_challenges
       SET status=CASE WHEN status IN ('pending','pending_provider') AND expires_at<=? THEN 'expired' ELSE status END,
           code_hash='', provider_message_id=NULL, updated_at=?
       WHERE rowid IN (SELECT rowid FROM phone_verification_challenges
         WHERE (status IN ('verified','failed','expired')
           OR (status IN ('pending','pending_provider') AND expires_at<=?))
           AND (code_hash<>'' OR provider_message_id IS NOT NULL)
         ORDER BY rowid LIMIT 500)`, now, now, now);
    counts.scrubbedDeliveryCodes = boundedUpdate(
      `UPDATE delivery_confirmation_codes
       SET code_hash='', code_salt='', code_ciphertext='', updated_at=?
       WHERE rowid IN (SELECT rowid FROM delivery_confirmation_codes
         WHERE status IN ('consumed','expired','superseded')
           AND (code_hash<>'' OR code_salt<>'' OR code_ciphertext<>'')
         ORDER BY rowid LIMIT 500)`, now);
    counts.scrubbedProviderMessageIds = boundedUpdate(
      `UPDATE notification_deliveries SET provider_message_id=NULL, updated_at=?
       WHERE rowid IN (SELECT rowid FROM notification_deliveries
         WHERE status IN ('sent','failed','cancelled','invalid_token')
           AND provider_message_id IS NOT NULL
         ORDER BY rowid LIMIT 500)`, now);
    const cursorFor = (key) => {
      const row = one('SELECT value FROM system_settings WHERE key=?', key);
      try { return String(JSON.parse(row?.value || '""') || ''); } catch { return ''; }
    };
    const saveCursor = (key, value) => run(
      'INSERT INTO system_settings VALUES(?,?,NULL,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at',
      key, JSON.stringify(value), now);
    const sanitizeStoredImage = (dataUrl) => {
      const match = String(dataUrl || '').match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/);
      if (!match) return null;
      const bytes = Buffer.from(match[2], 'base64');
      if (bytes.toString('base64') !== match[2]) return null;
      const clean = domain.sanitizeRasterImageBytes(bytes, match[1]);
      if (!clean) return null;
      const cleanBytes = Buffer.from(clean);
      return { bytes: cleanBytes, mimeType: match[1],
        dataUrl: `data:${match[1]};base64,${cleanBytes.toString('base64')}` };
    };
    const docCursorKey = 'privacy:document-image-cursor';
    const docCursor = cursorFor(docCursorKey);
    const docs = all(`SELECT id,document_type,mime_type,data_url FROM captain_documents
      WHERE data_url<>'' AND id>? ORDER BY id LIMIT 20`, docCursor);
    for (const doc of docs) {
      const clean = sanitizeStoredImage(doc.data_url);
      if (!clean) continue;
      const extension = clean.mimeType === 'image/jpeg' ? 'jpg' : clean.mimeType.split('/')[1];
      const changed = run(`UPDATE captain_documents
        SET data_url=?, file_name=?, mime_type=?, size_bytes=?, sha256=?, updated_at=?
        WHERE id=? AND data_url=?`,
        clean.dataUrl, `${doc.document_type}.${extension}`, clean.mimeType,
        clean.bytes.length, crypto.createHash('sha256').update(clean.bytes).digest('hex'),
        now, doc.id, doc.data_url);
      if (changed.changes && clean.dataUrl !== doc.data_url) counts.sanitizedDocumentImages += 1;
    }
    saveCursor(docCursorKey, docs.length === 20 ? docs[docs.length - 1].id : '');
    const invoiceCursorKey = 'privacy:invoice-image-cursor';
    const invoiceCursor = cursorFor(invoiceCursorKey);
    const invoices = all(`SELECT id,invoice_data FROM orders
      WHERE invoice_data IS NOT NULL AND invoice_data<>'' AND id>? ORDER BY id LIMIT 20`, invoiceCursor);
    for (const order of invoices) {
      const clean = sanitizeStoredImage(order.invoice_data);
      if (!clean || clean.dataUrl === order.invoice_data) continue;
      const changed = run('UPDATE orders SET invoice_data=?, updated_at=? WHERE id=? AND invoice_data=?',
        clean.dataUrl, now, order.id, order.invoice_data);
      counts.sanitizedInvoiceImages += Number(changed.changes || 0);
    }
    saveCursor(invoiceCursorKey, invoices.length === 20 ? invoices[invoices.length - 1].id : '');
    const scrubMetadataTable = (table, cursorKey, rewrite) => {
      const cursor = cursorFor(cursorKey);
      const rows = all(`SELECT id,metadata FROM ${table} WHERE id>? ORDER BY id LIMIT 500`, cursor);
      let changedCount = 0;
      for (const row of rows) {
        let parsed = {};
        try { parsed = JSON.parse(row.metadata || '{}') || {}; } catch { parsed = {}; }
        const next = rewrite(parsed);
        if (next === row.metadata) continue;
        const changed = run(`UPDATE ${table} SET metadata=? WHERE id=? AND metadata IS ?`, next, row.id, row.metadata);
        changedCount += Number(changed.changes || 0);
      }
      saveCursor(cursorKey, rows.length === 500 ? rows[rows.length - 1].id : '');
      return changedCount;
    };
    counts.sanitizedLedgerMetadata = scrubMetadataTable(
      'ledger', 'privacy:ledger-metadata-cursor', (metadata) => ledgerMetadata(metadata));
    counts.sanitizedAuditMetadata = scrubMetadataTable(
      'audit_log', 'privacy:audit-metadata-cursor',
      (metadata) => JSON.stringify(domain.sanitizeMetadata(metadata)));
    return { ...counts, count: Object.values(counts).reduce((sum, value) => sum + value, 0) };
  }
  function rateLimit(req, bucket, subject = '', options = {}) {
    const config = RATE_LIMITS[bucket] || { limit: 100, windowMs: 15 * 60 * 1000 };
    // Forwarded headers are never trusted: only the socket peer counts as
    // the network dimension, so X-Forwarded-For cannot mint fresh buckets.
    const ip = String(req.socket?.remoteAddress || 'unknown').replace(/^::ffff:/, '');
    const subjectText = String(subject || '').trim().slice(0, 200);
    const dimensions = subjectText
      ? [{ key: `subject:${subjectText}`, limit: config.limit },
        { key: `network:${ip}:${subjectText}`, limit: config.limit },
        { key: `ip:${ip}`, limit: config.limit * 10 }]
      : [{ key: `network:${ip}:anonymous`, limit: config.limit }];
    const now = Date.now();
    const windowStart = Math.floor(now / config.windowMs) * config.windowMs;
    const resetAt = windowStart + config.windowMs;
    const prevWeight = 1 - (now - windowStart) / config.windowMs;
    const peek = options.peek === true;
    // No expiry DELETE on the request path: cleanupExpiredRateLimitCounters
    // runs on a timer, so a rate-limited request pays only for its own
    // counter increments (plus one previous-window read per dimension).
    let highestRatio = 0;
    for (const dimension of dimensions) {
      const keyHash = sha256(`${bucket}:${dimension.key}`);
      let count;
      if (peek) {
        count = Number(one(`SELECT count FROM rate_limit_counters
          WHERE bucket=? AND key_hash=? AND window_start=?`,
          bucket, keyHash, windowStart)?.count || 0);
      } else {
        count = Number(one(`INSERT INTO rate_limit_counters(bucket,key_hash,window_start,count,reset_at,updated_at)
          VALUES(?,?,?,1,?,?)
          ON CONFLICT(bucket,key_hash,window_start)
          DO UPDATE SET count=count+1, updated_at=excluded.updated_at
          RETURNING count`, bucket, keyHash, windowStart, resetAt, now).count);
      }
      const prev = Number(one(`SELECT count FROM rate_limit_counters
        WHERE bucket=? AND key_hash=? AND window_start=?`,
        bucket, keyHash, windowStart - config.windowMs)?.count || 0);
      const effective = count + prev * prevWeight + (peek ? 1 : 0);
      highestRatio = Math.max(highestRatio, effective / dimension.limit);
    }
    req.rateLimit = {
      limit: config.limit,
      remaining: Math.max(0, Math.floor(config.limit * (1 - highestRatio))),
      reset: Math.ceil(resetAt / 1000),
    };
    if (highestRatio > 1) {
      const error = httpError(429, 'محاولات كثيرة، حاول لاحقًا');
      error.code = 'rate_limited';
      error.retryAfter = Math.max(1, Math.ceil((resetAt - now) / 1000));
      error.rateLimit = req.rateLimit;
      throw error;
    }
    return req.rateLimit;
  }

  const server = http.createServer(async (req, res) => {
    req.requestId = /^[A-Za-z0-9._-]{8,80}$/.test(String(req.headers['x-request-id'] || ''))
      ? String(req.headers['x-request-id']) : crypto.randomUUID();
    req.startedAt = Date.now();
    res.once('finish', () => {
      const pathname = String(req.url || '').split('?')[0];
      if (!pathname.startsWith('/api/')) return;
      const status = res.statusCode || 500;
      operationalLog(status >= 500 ? 'error' : [401, 403, 429].includes(status) ? 'warn' : 'info',
        'http_request_completed', { requestId: req.requestId, method: req.method, path: pathname,
          status, durationMs: Date.now() - req.startedAt, code: req.operationalCode });
    });
    try {
      setSecurityHeaders(req, res);
      if (req.method === 'OPTIONS') {
        if (req.headers.origin && !allowedCorsOrigin(req.headers.origin)) return sendJson(res, 403, { error: 'مصدر الطلب غير مسموح', code: 'origin_not_allowed' });
        if (!validatePreflight(req.headers['access-control-request-method'], req.headers['access-control-request-headers'])) {
          return sendJson(res, 403, { error: 'طلب غير مسموح', code: 'preflight_not_allowed' });
        }
        res.writeHead(204); return res.end();
      }
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
      return serveStatic(req, res, url.pathname);
    } catch (error) {
      markDatabaseUnavailable(error);
      const status = error.status || 500;
      if (error.retryAfter) res.setHeader('Retry-After', String(error.retryAfter));
      if (error.rateLimit) {
        res.setHeader('X-RateLimit-Limit', String(error.rateLimit.limit));
        res.setHeader('X-RateLimit-Remaining', String(error.rateLimit.remaining));
        res.setHeader('X-RateLimit-Reset', String(error.rateLimit.reset));
      }
      req.operationalCode = sanitizeOperationalCode(error.code, status >= 500 ? 'internal_error' : 'request_rejected');
      return sendJson(res, status, { error: publicErrorMessage(error, status), requestId: req.requestId, ...(error.code ? { code: error.code } : {}), ...(error.orderSuspension ? { orderSuspension: error.orderSuspension } : {}), ...(error.deliveryConfirmation ? { deliveryConfirmation: error.deliveryConfirmation } : {}), ...(error.config ? { config: error.config } : {}), ...(error.blockers ? { blockers: error.blockers } : {}), ...(error.consent ? { consent: error.consent } : {}), ...(error.missingDocuments ? { missingDocuments: error.missingDocuments, documentStatuses: error.documentStatuses } : {}) , ...(error.documentStatus ? { documentStatus: error.documentStatus, documentType: error.documentType } : {}) });
    }
  });
  server.db = db;
  server.cleanupExpiredNominatimCache = cleanupExpiredNominatimCache;
  server.cleanupExpiredRateLimitCounters = cleanupExpiredRateLimitCounters;
  server.cleanupExpiredSessions = cleanupExpiredSessions;
  server.cleanupPrivacyRetention = cleanupPrivacyRetention;
  server.processNotificationDeliveries = processNotificationDeliveries;
  server.runOperationalTask = runOperationalTask;
  server.checkObservabilityInvariants = checkObservabilityInvariants;
  // Timers catch only to keep the process alive: runOperationalTask has
  // already logged the sanitized failure and alerted admins internally,
  // and it rethrows for any caller that can act on the failure.
  const nominatimCleanupTimer = setInterval(() => {
    runOperationalTask('nominatim_cache_cleanup', () => cleanupExpiredNominatimCache(true)).catch(() => {});
  }, NOMINATIM_CACHE_CLEANUP_MS);
  nominatimCleanupTimer.unref?.();
  server.once('close', () => clearInterval(nominatimCleanupTimer));
  const rateLimitCleanupTimer = setInterval(() => {
    runOperationalTask('rate_limit_cleanup', () => cleanupExpiredRateLimitCounters()).catch(() => {});
    runOperationalTask('expired_session_cleanup', () => cleanupExpiredSessions()).catch(() => {});
  }, NOMINATIM_CACHE_CLEANUP_MS);
  rateLimitCleanupTimer.unref?.();
  server.once('close', () => clearInterval(rateLimitCleanupTimer));
  const offerExpiryTimer = setInterval(() => {
    runOperationalTask('offer_expiry', () => expireOffersAndCodes()).catch(() => {});
  }, 60000);
  offerExpiryTimer.unref?.();
  server.once('close', () => clearInterval(offerExpiryTimer));
  const privacyRetentionTimer = setInterval(() => {
    runOperationalTask('privacy_retention_cleanup', () => cleanupPrivacyRetention()).catch(() => {});
  }, 5 * 60000);
  privacyRetentionTimer.unref?.();
  server.once('close', () => clearInterval(privacyRetentionTimer));
  const observabilityTimer = setInterval(() => {
    runOperationalTask('observability_invariants', () => checkObservabilityInvariants()).catch(() => {});
  }, 5 * 60000);
  observabilityTimer.unref?.();
  server.once('close', () => clearInterval(observabilityTimer));
  server.expireOffersAndCodes = expireOffersAndCodes;
  const pushWorkerIntervalMs = Number(options.pushWorkerIntervalMs ?? env.FCM_WORKER_INTERVAL_MS ?? 60000);
  if (providerAdapters.status.push.configured && pushWorkerIntervalMs > 0) {
    const timer = setInterval(() => {
      runOperationalTask('fcm_outbox', () => processNotificationDeliveries()).catch(() => {});
    }, Math.max(5000, pushWorkerIntervalMs));
    timer.unref?.();
    server.once('close', () => clearInterval(timer));
  }
  return server;
}

function publicErrorMessage(error, status) {
  const text = String(error?.message || '').trim();
  const technical = /(auth\/|firebase|internal-error|typeerror|referenceerror|syntaxerror|failed to fetch|networkerror|load failed|undefined|\bnull\b|\bnan\b|\[object|stack|sql|sqlite|d1_|(?:http|error|status|خطأ|كود)\s*:?\s*[45]\d\d\b|request ?id|token|bearer|authorization|cookie|exception|not-object|unexpected token|constraint|foreign key|\bunique\b|cannot read|is not a function|\b[a-z]+_[a-z_]+\b)/i;
  const incidentPause = /^incident_(money|coupons|notifications|newOrders)_paused$/.test(String(error?.code || ''));
  if ((status >= 500 && !incidentPause) || !text || technical.test(text) || !/[\u0600-\u06FF]/.test(text)) {
    return status >= 500 ? 'الخدمة مش متاحة دلوقتي. جرّب تاني بعد لحظات.' : 'حصلت مشكلة. جرّب تاني.';
  }
  return text.slice(0, 220);
}
// Chaos: a full/locked/unavailable database is a retryable 503 with a
// bounded Retry-After, not an opaque 500. The client already retries 5xx a
// bounded number of times and never clears the session for it. Nothing is
// auto-deleted to free space; accounting rows are never cleanup fodder.
function markDatabaseUnavailable(error) {
  if (!error || error.status) return error;
  const text = `${error.code || ''} ${error.message || ''}`;
  if (/(database or disk is full|SQLITE_FULL|SQLITE_BUSY|SQLITE_LOCKED|database is locked|database table is locked|readonly database|D1_ERROR|no such table)/i.test(text)) {
    error.status = 503;
    error.code = 'database_unavailable';
    error.retryAfter = 5;
  }
  return error;
}
function httpError(status, message, code) { const error = new Error(message); error.status = status; if (code) error.code = code; return error; }
function bearerToken(req) {
  const header = req.headers.authorization || '';
  return header.startsWith('Bearer ') ? header.slice(7) : null;
}
function cookieValue(req, name) {
  const cookies = String(req.headers.cookie || '').split(';').map((c) => c.trim());
  const found = cookies.find((c) => c.startsWith(`${name}=`));
  if (!found) return null;
  // C-20: a malformed %-escape in a cookie must read as "no credential"
  // (401), never throw URIError into a 500.
  try { return decodeURIComponent(found.slice(name.length + 1)); } catch { return null; }
}
function sessionCookieValue(req) {
  return cookieValue(req, SESSION_COOKIE) || cookieValue(req, LEGACY_SESSION_COOKIE);
}
function sessionToken(req) { return bearerToken(req) || sessionCookieValue(req); }
function requestIsSecure(req) {
  // Forwarded proto headers are not trusted; production is HTTPS by policy.
  return process.env.NODE_ENV === 'production' || Boolean(req?.socket?.encrypted);
}
// __Host- prefix (Secure + Path=/ + no Domain) wherever the transport is
// HTTPS; plain name only for local HTTP development, where __Host- is
// rejected by browsers. Legacy cookie is still read once for migration.
function sessionCookie(req, token) {
  const secure = requestIsSecure(req);
  const name = secure ? SESSION_COOKIE : LEGACY_SESSION_COOKIE;
  return `${name}=${token}; HttpOnly; Path=/; Max-Age=${ACCESS_TOKEN_MS / 1000}; SameSite=Lax${secure ? '; Secure' : ''}`;
}
function refreshCookieValue(req) { return cookieValue(req, REFRESH_COOKIE) || cookieValue(req, LEGACY_REFRESH_COOKIE); }
function refreshCookie(req, token) {
  const secure = requestIsSecure(req);
  const name = secure ? REFRESH_COOKIE : LEGACY_REFRESH_COOKIE;
  return `${name}=${token}; HttpOnly; Path=/; Max-Age=${REFRESH_ABSOLUTE_MS / 1000}; SameSite=Lax${secure ? '; Secure' : ''}`;
}
function clearSessionCookies(req) {
  const secure = requestIsSecure(req);
  return [
    `${SESSION_COOKIE}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax; Secure`,
    `${LEGACY_SESSION_COOKIE}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax${secure ? '; Secure' : ''}`,
    `${REFRESH_COOKIE}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax; Secure`,
    `${LEGACY_REFRESH_COOKIE}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax${secure ? '; Secure' : ''}`,
  ];
}
// C-13 per-route body caps, enforced while streaming (before auth or
// JSON parsing): only the two raster-image routes may carry a base64
// image (2MB binary -> ~2.67MB base64); every other JSON body is small.
function bodyLimitForPath(pathname) {
  if (pathname === '/api/me/documents'
    || /^\/api\/orders\/[^/]+\/purchase$/.test(pathname)) return 2_900_000;
  if (pathname.startsWith('/api/webhooks/')) return 262_144;
  return 65_536;
}
// C-13 scalar text schema: returns the trimmed string, '' when absent,
// or null when the value is not a string / exceeds the cap (never a
// coerced "[object Object]").
function boundedTextInput(value, max) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text.length > max ? null : text;
}
function vehiclePlateInput(body) {
  const plate = boundedTextInput(body?.vehiclePlate, 20);
  if (plate === null) throw httpError(422, 'رقم اللوحة غير صحيح');
  return plate || null;
}
async function readRawBody(req, maxBytes = 65_536) {
  const declared = Number(req.headers['content-length'] || 0);
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw httpError(413, 'حجم الطلب كبير جدًا', 'body_too_large');
  }
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = []; let rejected = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes && !rejected) { rejected = true; reject(httpError(413, 'حجم الطلب كبير جدًا', 'body_too_large')); }
      else if (!rejected) chunks.push(chunk);
    });
    req.on('end', () => { if (!rejected) resolve(Buffer.concat(chunks).toString('utf8')); });
    req.on('error', reject);
  });
}
function parseJsonBody(rawBody) {
  try {
    const parsed = JSON.parse(rawBody);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not-object');
    return parsed;
  } catch { throw httpError(400, 'البيانات المرسلة غير صحيحة'); }
}
function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  // Cache-Control is forced last: no caller may make an API (personal)
  // response cacheable by passing its own header.
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), ...extraHeaders, 'Cache-Control': 'no-store' });
  res.end(body);
}
function setSecurityHeaders(req, res) {
  const isApi = String(req.url || '').startsWith('/api/');
  res.setHeader('X-Request-Id', req.requestId || crypto.randomUUID());
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(self), camera=(self), microphone=(), payment=(), usb=()');
  res.setHeader('Content-Security-Policy', isApi ? API_CSP : WEB_CSP);
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  if (req.socket?.encrypted || process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  const origin = allowedCorsOrigin(req.headers.origin);
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Request-Id, Idempotency-Key, X-Ingobia-Client');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Expose-Headers', 'X-Request-Id, Retry-After, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset');
    res.setHeader('Vary', 'Origin, Access-Control-Request-Method, Access-Control-Request-Headers');
  }
}

function serveStatic(req, res, pathname) {
  const clean = pathname === '/' ? '/index.html' : pathname;
  const filePath = path.normalize(path.join(PUBLIC_DIR, clean));
  if (!filePath.startsWith(PUBLIC_DIR)) return sendJson(res, 403, { error: 'ممنوع' });
  const target = fs.existsSync(filePath) && fs.statSync(filePath).isFile() ? filePath : path.join(PUBLIC_DIR, 'index.html');
  const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
  const content = fs.readFileSync(target);
  // Match Cloudflare Pages (_headers): only content-hashed build assets
  // are immutable for a year; shells/SW revalidate, other files stay short.
  const hashedAsset = /^\/assets\/(?:app|styles)\.[a-f0-9]{12}\.min\.(?:js|css)$/.test(clean);
  const cacheControl = hashedAsset ? 'public, max-age=31536000, immutable'
    : target.endsWith('index.html') || target.endsWith('sw.js') ? 'no-cache'
      : 'public, max-age=3600, stale-while-revalidate=86400';
  res.writeHead(200, { 'Content-Type': types[path.extname(target)] || 'application/octet-stream', 'Cache-Control': cacheControl });
  res.end(req.method === 'HEAD' ? undefined : content);
}

if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '0.0.0.0';
  createApp().listen(port, host, () => console.log(`انجوبيا تعمل على http://${host}:${port}`));
}

module.exports = { createApp, initDb, verifyFirebaseGoogleIdToken, allowedCorsOrigin, mutationOriginAllowed, validatePreflight, operationalLog, sanitizeOperationalPath, sanitizeOperationalCode, WEB_CSP, isNativeTokenClient, ACCESS_TOKEN_MS, SESSION_IDLE_MS, SESSION_ABSOLUTE_MS, REFRESH_ABSOLUTE_MS, CAPABILITY_CATALOG, ROLE_CAPABILITY_DEFAULTS, APP_VERSION, RATE_LIMITS, providers, normalizeLoginIdentity, latinDigits };
