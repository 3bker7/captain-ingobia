'use strict';

const MIN_CAPTAIN_FARE = 30;
// Explicit operational bounds (M-02): fare/purchase caps are far above
// ordinary orders but keep every stored amount inside exact cent
// precision; promised minutes are a wish, capped at seven days.
const MAX_MONEY_EGP = 90000000000000;
const MAX_FARE_EGP = 100000;
const MAX_PURCHASE_EGP = 1000000;
const MAX_PROMISED_MINUTES = 10080;
const FREE_NEGOTIATIONS_PER_DAY = 3;
const EXTRA_NEGOTIATION_PRICE = 5;
const REFERRAL_EXEMPT_ORDERS = 15;
const RANKING_MIN_COMPLETED = 50;
// A captain offer is a real, server-timestamped commitment for ten
// minutes. The countdown is derived only from this stored expiry; it
// never creates urgency copy, paid priority or nearest-first ordering.
const OFFER_TTL_MINUTES = 10;
const RIDE_VEHICLE_CAPACITY = { taxi: 4, private_car: 4, microbus: 14, motorcycle: 1 };
const WASLNY_SAFETY_REASON = 'الموتسيكل في وصلني لنفس النوع فقط: الراكب مع كابتن راجل والراكبة مع كابتن ست';
const LEGAL_DOCUMENTS = {
  privacy: { version: '2026-12-31.1', updatedAt: '2026-12-31' },
  customerTerms: { version: '2027-01-02.1', updatedAt: '2027-01-02' },
  captainGuide: { version: '2027-01-02.2', updatedAt: '2027-01-02' },
};
const COMPLAINT_SLA_HOURS = 72;

// Incident kill switches (developer-only, stored in system_settings so a
// pause needs no deploy): each switch stops ONE write path while the rest
// of the app keeps running. A missing row means open; a corrupt row fails
// CLOSED (paused) because a switch that cannot be read must stop the
// bleeding, not silently reopen it. Safety actions that reduce harm
// (deactivate a coupon, revoke an exemption, reject a purchase, cancel or
// dispute an order, read anything) are never blocked by these switches.
// General settings catalog: ONLY keys the server actually consumes may
// enter here, each with a plain Arabic label, a value type and declared
// bounds. Today no general key is consumed: incident switches are the
// developer-only path above, and the remaining system_settings rows are
// internal caches/cursors. Stored rows outside this catalog are never
// shown raw to staff; they are only counted as hidden.
const GENERAL_SETTINGS_CATALOG = [];
function generalSettingsView(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const byKey = new Map(list.map((row) => [row && row.key, row]));
  const settings = [];
  for (const def of GENERAL_SETTINGS_CATALOG) {
    const row = byKey.get(def.key);
    if (!row) continue;
    let value = null; let valueValid = true;
    try { value = JSON.parse(row.value); } catch { valueValid = false; }
    settings.push({ key: def.key, label: def.label, type: def.type,
      value: valueValid ? value : null, valueValid,
      updatedAt: row.updated_at || null });
  }
  const known = new Set(GENERAL_SETTINGS_CATALOG.map((def) => def.key));
  return { settings,
    hiddenCount: list.filter((row) => row && !known.has(row.key)).length };
}
function validateGeneralSettingValue(key, value) {
  const def = GENERAL_SETTINGS_CATALOG.find((item) => item.key === key);
  if (!def) return null;
  if (def.type === 'boolean' && typeof value !== 'boolean')
    return 'قيمة الإعداد لازم تكون تشغيل أو إيقاف';
  if (def.type === 'number' && (typeof value !== 'number'
      || !Number.isFinite(value)
      || (def.min !== undefined && value < def.min)
      || (def.max !== undefined && value > def.max)))
    return 'قيمة الإعداد الرقمية خارج الحد المسموح';
  if (def.type === 'text' && (typeof value !== 'string'
      || value.trim().length < 1
      || value.length > (def.maxLength || 200)))
    return 'قيمة الإعداد النصية غير صالحة';
  if (def.type === 'select' && !(def.options || []).includes(value))
    return 'قيمة الإعداد مش من الاختيارات المسموحة';
  return null;
}
const INCIDENT_SWITCHES = {
  money: {
    key: 'incident.kill.money', label: 'كتابة المال',
    message: 'عمليات المال متوقفة مؤقتًا للمراجعة. ما اتخصمش ولا اتسجل أي مبلغ، وحاول تاني بعد شوية أو كلّم خدمة العملاء.',
  },
  coupons: {
    key: 'incident.kill.coupons', label: 'الكوبونات',
    message: 'الكوبونات متوقفة مؤقتًا للمراجعة. الكوبون ما اتفعلش وما اتخصمش منك حاجة، وحاول تاني بعد شوية.',
  },
  notifications: {
    key: 'incident.kill.notifications', label: 'إرسال إشعارات الجهاز',
    message: 'إرسال إشعارات الجهاز متوقف مؤقتًا للمراجعة. الإشعار محفوظ داخل انجوبيا وهيتبعت بعد إعادة التشغيل لو لسه صالح.',
  },
  newOrders: {
    key: 'incident.kill.new_orders', label: 'الطلبات الجديدة',
    message: 'استقبال طلبات جديدة متوقف مؤقتًا للمراجعة. اللي كتبته محفوظ، وحاول تبعت تاني بعد شوية.',
  },
};
function incidentSwitchState(name, row) {
  const def = INCIDENT_SWITCHES[name];
  if (!def) return null;
  if (!row) return { name, label: def.label, paused: false, reason: null, updatedBy: null, updatedAt: null, corrupt: false };
  let parsed = null;
  try { parsed = JSON.parse(row.value); } catch { parsed = null; }
  if (!parsed || typeof parsed !== 'object' || typeof parsed.paused !== 'boolean') {
    return { name, label: def.label, paused: true, reason: null,
      updatedBy: row.updated_by || null, updatedAt: row.updated_at || null, corrupt: true };
  }
  return { name, label: def.label, paused: parsed.paused,
    reason: typeof parsed.reason === 'string' ? parsed.reason : null,
    updatedBy: row.updated_by || parsed.updatedBy || null,
    updatedAt: row.updated_at || parsed.updatedAt || null, corrupt: false };
}
// Required captain verification set: national ID front AND back, three
// selfies (front/left/right), driving + vehicle licences, vehicle photo.
const CAPTAIN_DOCUMENT_TYPES = ['national_id_front','national_id_back','selfie_front','selfie_left','selfie_right','driving_license','vehicle_license','vehicle_photo'];
// Legacy single national-id upload: captains approved before the front/back
// split keep that row accepted AS the front (never as the back or a selfie),
// so an already-approved captain is not broken by the new required set; the
// remaining new documents are still required. New uploads of the legacy type
// are still accepted and count the same way (old clients keep working).
const CAPTAIN_LEGACY_DOCUMENT_TYPES = ['national_id'];
const CAPTAIN_LEGACY_DOCUMENT_ALIASES = { national_id: 'national_id_front' };
// Optional documents never block verification. The operation documents stay
// optional until a documented Egyptian legal determination makes them
// mandatory for a vehicle/service class; profile_photo is the captain's
// optional public-profile picture (shown only when approved AND the owner
// set profile_photo_visibility='public').
const CAPTAIN_OPTIONAL_DOCUMENT_TYPES = ['driver_operation_card','vehicle_operation_permit','profile_photo'];
const CAPTAIN_ALL_DOCUMENT_TYPES = [...CAPTAIN_DOCUMENT_TYPES, ...CAPTAIN_OPTIONAL_DOCUMENT_TYPES, ...CAPTAIN_LEGACY_DOCUMENT_TYPES];
const PROFILE_PHOTO_VISIBILITIES = ['public','hidden'];
// Profile presentation patch: only the two presentation fields, at least
// one present, no unknown keys. avatar3dId is an opaque catalogue id (or
// null to clear); visibility defaults to 'hidden' in storage so a photo is
// never public until the owner opts in.
function validateProfilePresentationInput(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, code: 'profile_presentation_invalid' };
  }
  const patch = {};
  for (const [key, item] of Object.entries(value)) {
    if (key === 'profilePhotoVisibility') {
      if (!PROFILE_PHOTO_VISIBILITIES.includes(item)) return { ok: false, code: 'profile_presentation_invalid' };
      patch.profilePhotoVisibility = item;
    } else if (key === 'avatar3dId') {
      if (item !== null && (typeof item !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(item))) {
        return { ok: false, code: 'profile_presentation_invalid' };
      }
      patch.avatar3dId = item;
    } else return { ok: false, code: 'profile_presentation_invalid' };
  }
  if (!Object.keys(patch).length) return { ok: false, code: 'profile_presentation_invalid' };
  return { ok: true, patch };
}
const TRUST_NEW_COMPLETED = 3;
const TRUST_LIMITED_PURCHASE_EGP = 500;
const TRUST_INCIDENT_TYPES = ['theft','fraud','safety','damage','delay','no_show','abuse','payment','quality','other'];
const TRUST_SEVERITIES = ['minor','medium','serious'];

const RATING_WINDOW_DAYS = 7;
const RATING_COMMENT_MAX_LENGTH = 500;
const RATING_TAGS_MAX = 5;
const RATING_DISPLAY_MIN_COUNT = 3;
const RATING_ALLOWED_TAGS = ['الالتزام', 'الاحترام', 'سرعة التنفيذ', 'وضوح التفاصيل', 'التعامل الجيد'];

// One Arabic search normalization for every role: diacritics/tatweel are
// dropped, hamza/ya/ta-marbuta variants fold together, and Arabic-Indic
// or Persian digits become Latin digits. Search never ranks by distance
// or paid priority; it only matches text the caller is already allowed
// to see (server capability checks still decide that).
function normalizeArabicSearch(value) {
  return String(value || '').normalize('NFKD').toLowerCase()
    .replace(/[\u064b-\u065f\u0670\u0640]/g, '')
    .replace(/[إأآٱ]/g, 'ا').replace(/ؤ/g, 'و').replace(/[ئى]/g, 'ي')
    .replace(/ة/g, 'ه').replace(/[\u0660-\u0669]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\s+/g, ' ').trim();
}
// SQL twin of normalizeArabicSearch for LIKE matching in SQLite/D1.
// Only a plain table.column identifier is accepted, never user input.
function arabicSearchSql(column) {
  if (!/^[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*$/.test(String(column || ''))) {
    throw new Error('arabicSearchSql column must be table.column');
  }
  let expr = `lower(COALESCE(${column},''))`;
  const drop = [];
  for (let code = 0x064b; code <= 0x065f; code += 1) drop.push(String.fromCharCode(code));
  drop.push('\u0670', '\u0640');
  for (const ch of drop) expr = `replace(${expr},'${ch}','')`;
  const fold = [['إ','ا'],['أ','ا'],['آ','ا'],['ٱ','ا'],['ؤ','و'],['ئ','ي'],['ى','ي'],['ة','ه']];
  for (let d = 0; d <= 9; d += 1) {
    fold.push([String.fromCharCode(0x0660 + d), String(d)]);
    fold.push([String.fromCharCode(0x06f0 + d), String(d)]);
  }
  for (const [from, to] of fold) expr = `replace(${expr},'${from}','${to}')`;
  return expr;
}

function offerExpiresAt(createdAt) {
  const created = new Date(createdAt);
  if (!createdAt || Number.isNaN(created.getTime())) return null;
  return new Date(created.getTime() + OFFER_TTL_MINUTES * 60000).toISOString();
}
function isOfferExpired(offer, now = new Date()) {
  if (!offer || offer.status !== 'pending' || !offer.expiresAt) return false;
  const expiry = new Date(offer.expiresAt).getTime();
  const current = now instanceof Date ? now.getTime() : new Date(now).getTime();
  return Number.isFinite(expiry) && Number.isFinite(current) && expiry <= current;
}
function publicOfferCaptainName(name) {
  return String(name || '').trim().split(/\s+/).filter(Boolean)[0] || 'كابتن';
}
// Why a captain can no longer offer on an order, in plain words with no
// pressure and no blame. Null while the order is still open for offers.
// «اتاخد» is said only when another captain is actually executing it;
// a cancelled/completed/disputed order is simply no longer available.
// Either way no negotiation point is spent on a refused offer, and the
// message says so instead of leaving the captain guessing.
const OFFER_OPEN_STATUSES = ['published', 'offers_available', 'negotiating'];
const OFFER_TAKEN_STATUSES = ['captain_selected', 'en_route_pickup', 'arrived_pickup',
  'awaiting_price_approval', 'purchased_or_received', 'en_route_customer', 'delivered'];
function offerUnavailableReason(order, captainId) {
  const status = order?.status || '';
  if (OFFER_OPEN_STATUSES.includes(status)) return null;
  const captain = order?.captain_id ?? order?.captainId ?? null;
  if (OFFER_TAKEN_STATUSES.includes(status) && captain && captain !== captainId) {
    return { code: 'order_taken', message: 'الأوردر ده اتاخد خلاص. ما اتخصمتش نقطة.' };
  }
  return { code: 'order_not_available', message: 'الطلب ده ما بقاش متاح للعروض. ما اتخصمتش نقطة.' };
}

function ratingDeadline(completedAt) {
  const completed = new Date(completedAt);
  if (!completedAt || Number.isNaN(completed.getTime())) return null;
  return new Date(completed.getTime() + RATING_WINDOW_DAYS * 86400000).toISOString();
}

function isRatingRevealed(completedAt, ratingsForOrder = 0, now = new Date()) {
  if (Number(ratingsForOrder || 0) >= 2) return true;
  const deadline = ratingDeadline(completedAt);
  const current = now instanceof Date ? now : new Date(now);
  return Boolean(deadline && !Number.isNaN(current.getTime()) && current.getTime() >= new Date(deadline).getTime());
}

// Instinct rating proposal, inspected: the blind window stays 7 days from
// completion (the proposed 48 hours is rejected), a rating is asked once
// per party per order with a no-nag skip, and an abusive comment is
// filtered before it can be stored or shown anywhere. Filtering drops
// only the comment text (stars/tags still count once); the filtered text
// itself is never stored, audited or returned. Phone numbers, emails and
// links in a comment are filtered the same way so a rating can never
// become a contact-exchange or spam channel.
const RATING_COMMENT_BLOCKED = [
  'شرموطه', 'قحبه', 'عاهره', 'منيوك', 'متناك', 'خول', 'عرص', 'كسمك', 'كسم',
  'زبي', 'طيز', 'بزاز', 'نيك', 'ابن الكلب', 'يلعن دينك', 'يلعن ابوك',
  'fuck', 'shit', 'bitch', 'asshole', 'bastard', 'dick', 'pussy', 'whore',
  'slut', 'nigger', 'motherfucker',
];
function filterRatingComment(comment) {
  if (!comment) return { comment: null, filtered: false };
  const raw = String(comment);
  const digits = raw.replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
  if (/\S+@\S+\.\S+/.test(raw) || /https?:\/\/|www\./i.test(raw)
    || /(?:^|\s)@[A-Za-z0-9_.-]{3,}/.test(raw)
    || /\b[\w.+-]+\s*(?:@|\(at\)|\[at\])\s*[\w-]+\s*(?:\.|\(dot\)|\[dot\])\s*(?:com|net|org|io|me|eg)\b/i.test(raw)
    || /(?:\+?\d[\s\-()./_]*){10,}/.test(digits)) {
    return { comment: null, filtered: true };
  }
  const normalized = normalizeArabicSearch(raw);
  const collapsed = normalized.split(' ')
    .map((token) => token.replace(/(.)\1+/g, '$1')).join(' ');
  const tokens = new Set([...normalized.split(' '), ...collapsed.split(' ')]);
  const blocked = RATING_COMMENT_BLOCKED.some((word) => (word.includes(' ')
    ? normalized.includes(word) || collapsed.includes(word)
    : tokens.has(word)));
  return blocked ? { comment: null, filtered: true } : { comment: raw, filtered: false };
}

function validateRatingInput(input = {}) {
  const errors = [];
  const stars = input.stars;
  if (typeof stars !== 'number' || !Number.isInteger(stars) || stars < 1 || stars > 5) errors.push('التقييم من 1 إلى 5 نجوم');

  let comment = null;
  if (input.comment !== undefined && input.comment !== null) {
    if (typeof input.comment !== 'string') errors.push('تعليق التقييم غير صحيح');
    else {
      comment = input.comment.trim() || null;
      if (comment && comment.length > RATING_COMMENT_MAX_LENGTH) {
        errors.push(`تعليق التقييم أطول من ${RATING_COMMENT_MAX_LENGTH} حرف`);
      }
    }
  }

  const tags = [];
  if (input.tags !== undefined) {
    if (!Array.isArray(input.tags)) errors.push('وسوم التقييم غير صحيحة');
    else if (input.tags.length > RATING_TAGS_MAX) errors.push(`اختر ${RATING_TAGS_MAX} وسوم تقييم بالكثير`);
    else {
      for (const rawTag of input.tags) {
        const tag = typeof rawTag === 'string' ? rawTag.trim() : '';
        if (!RATING_ALLOWED_TAGS.includes(tag)) {
          errors.push('وسم التقييم غير صحيح');
          break;
        }
        if (!tags.includes(tag)) tags.push(tag);
      }
    }
  }
  const filteredComment = errors.length === 0 ? filterRatingComment(comment)
    : { comment, filtered: false };
  return { ok: errors.length === 0, errors, stars, tags,
    comment: filteredComment.comment, commentFiltered: filteredComment.filtered };
}

const DEFAULT_FEE_TIERS = [
  { minFare: 30, maxFare: 49, fee: 0 },
  { minFare: 50, maxFare: 100, fee: 10 },
  { minFare: 101, maxFare: 200, fee: 15 },
];

const ORDER_STATUSES = [
  'published', 'offers_available', 'negotiating', 'awaiting_customer_approval',
  'captain_selected', 'en_route_pickup', 'arrived_pickup', 'awaiting_price_approval',
  'purchased_or_received', 'en_route_customer', 'delivered', 'completed',
  'cancelled', 'disputed',
];

// Customer-facing stage name for notifications: the recorded server
// status is a key, never copy. Unknown statuses stay unconfirmed
// instead of leaking the raw English key to the customer.
function orderStageLabel(type, status) {
  if (type === 'ride') return {
    published: 'مستني عروض', offers_available: 'وصلت عروض', negotiating: 'في تفاوض',
    awaiting_customer_approval: 'مستني موافقتك', captain_selected: 'اتختار الكابتن',
    en_route_pickup: 'الكابتن في الطريق إليك', arrived_pickup: 'الكابتن وصل',
    awaiting_price_approval: 'مستني موافقة السعر', purchased_or_received: 'ركبت مع الكابتن',
    en_route_customer: 'في الطريق للوجهة', delivered: 'وصلت — أكّد الوصول',
    completed: 'خلص وصلني', cancelled: 'اتلغى', disputed: 'في نزاع',
  }[status] || 'بنتأكد من حالة الطلب';
  return {
    published: 'مستني عروض', offers_available: 'وصلت عروض', negotiating: 'في تفاوض',
    awaiting_customer_approval: 'مستني موافقتك', captain_selected: 'اتختار الكابتن',
    en_route_pickup: 'رايح يستلم', arrived_pickup: 'وصل للمكان',
    awaiting_price_approval: 'مستني موافقة السعر',
    purchased_or_received: type === 'pickup_delivery' ? 'استلم الشحنة' : 'استلم طلبك',
    en_route_customer: 'في الطريق ليك', delivered: 'وصل — كود التأكيد مطلوب',
    completed: 'خلص', cancelled: 'اتلغى', disputed: 'في نزاع',
  }[status] || 'بنتأكد من حالة الطلب';
}

// Admin order-action state matrix (M-07/M-08/DB-02): the single source of
// truth for which order statuses an admin/support action may start from.
// Reassignment is only safe before purchase/pickup execution begins and
// after a captain (and therefore a final fare + fee snapshot) exists:
// from published/offers/negotiating there is no agreed fare to hand over,
// from awaiting_price_approval a customer decision is pending, from
// purchased_or_received/en_route_customer the goods or passenger are with
// the current captain, from delivered a delivery code is live, and from
// disputed the dispute must be resolved first. Cancel is allowed from
// every non-terminal status except disputed (resolve the dispute instead
// of silently cancelling around its open complaint).
// Party-facing state matrix (state-matrix contract): allowlists, never
// denylists, so an unknown/legacy status fails closed instead of being
// cancellable/disputable by omission. awaiting_customer_approval is a
// customer-decision status: the customer can still accept/reject the
// pending offer (reject recomputes to published/offers/negotiating),
// while new captain offers stay closed until that decision lands.
// Party cancellation stops once purchase/pickup/boarding has happened;
// dispute stays open to a party from every non-terminal active status
// because danger can appear before delivery, not only at delivered.
const CUSTOMER_DECISION_STATUSES = [
  'published', 'offers_available', 'negotiating', 'awaiting_customer_approval',
];
const PARTY_CANCELLABLE_STATUSES = [
  ...CUSTOMER_DECISION_STATUSES,
  'captain_selected', 'en_route_pickup', 'arrived_pickup', 'awaiting_price_approval',
];
// Assigned-captain cancel before purchase/pickup/boarding reopens the
// order for new offers instead of killing it; once execution started
// (awaiting_price_approval onward) the captain uses dispute/support.
const CAPTAIN_REOPEN_STATUSES = [
  'captain_selected', 'en_route_pickup', 'arrived_pickup',
];
const DISPUTABLE_STATUSES = [
  ...PARTY_CANCELLABLE_STATUSES,
  'purchased_or_received', 'en_route_customer', 'delivered',
];
function orderTransitionAllowed(action, status) {
  if (action === 'customer_decision') return CUSTOMER_DECISION_STATUSES.includes(status);
  if (action === 'party_cancel') return PARTY_CANCELLABLE_STATUSES.includes(status);
  if (action === 'captain_reopen') return CAPTAIN_REOPEN_STATUSES.includes(status);
  if (action === 'dispute') return DISPUTABLE_STATUSES.includes(status);
  return false;
}
const ADMIN_REASSIGNABLE_STATUSES = ['captain_selected', 'en_route_pickup', 'arrived_pickup'];
const ADMIN_CANCELLABLE_STATUSES = [
  'published', 'offers_available', 'negotiating', 'awaiting_customer_approval',
  'captain_selected', 'en_route_pickup', 'arrived_pickup', 'awaiting_price_approval',
  'purchased_or_received', 'en_route_customer', 'delivered',
];
function adminOrderActionAllowed(action, status) {
  if (action === 'cancel') return ADMIN_CANCELLABLE_STATUSES.includes(status);
  if (action === 'reassign') return ADMIN_REASSIGNABLE_STATUSES.includes(status);
  return false;
}

function cairoDateKey(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(date);
}

// Earnings periods are Cairo calendar periods, not rolling UTC windows:
// today, the last 7 Cairo calendar days (today included), and the current
// Cairo calendar month. Boundaries are the UTC instants of Cairo midnight
// so Node and Worker aggregate identical rows regardless of server zone.
const cairoMidnightCache = new Map();
function cairoMidnightUtc(year, month, day) {
  const key = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  if (cairoMidnightCache.has(key)) return cairoMidnightCache.get(key);
  // First instant whose Cairo calendar date is the target date. Binary
  // search stays correct on DST days when Cairo midnight itself is
  // skipped or repeated; cached per date so polling stays cheap.
  let lo = Date.UTC(year, month - 1, day) - 2 * 86400000;
  let hi = Date.UTC(year, month - 1, day) + 2 * 86400000;
  while (hi - lo > 1000) {
    const mid = lo + Math.floor((hi - lo) / 2000) * 1000;
    if (cairoDateKey(new Date(mid)) < key) lo = mid; else hi = mid;
  }
  const iso = new Date(hi).toISOString();
  if (cairoMidnightCache.size > 512) cairoMidnightCache.clear();
  cairoMidnightCache.set(key, iso);
  return iso;
}
function cairoEarningsPeriods(now = new Date()) {
  const at = now instanceof Date ? now : new Date(now);
  const { year, month, day } = cairoWallParts(at);
  const shift = (days) => {
    const d = new Date(Date.UTC(year, month - 1, day + days));
    return cairoMidnightUtc(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  };
  return {
    timezone: 'Africa/Cairo',
    todayFrom: shift(0),
    last7DaysFrom: shift(-6),
    monthFrom: cairoMidnightUtc(year, month, 1),
  };
}

// Cairo calendar month as a half-open UTC range [from, to) for monthly
// platform-economy measurement. Invalid month keys return null; the
// caller rejects them instead of silently reporting a different month.
function cairoMonthRange(monthKey) {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(String(monthKey || ''));
  if (!match) return null;
  const year = Number(match[1]); const month = Number(match[2]);
  if (year < 2000 || year > 2100) return null;
  const next = month === 12 ? [year + 1, 1] : [year, month + 1];
  return {
    month: `${match[1]}-${match[2]}`, timezone: 'Africa/Cairo',
    from: cairoMidnightUtc(year, month, 1),
    to: cairoMidnightUtc(next[0], next[1], 1),
  };
}

// Accounting date filters are Africa/Cairo calendar dates when written
// date-only (YYYY-MM-DD): `to=2026-01-31` includes the whole Cairo day
// instead of excluding it by text comparison against UTC timestamps.
// Full timestamps keep instant semantics (inclusive `to`). Internally
// every range is half-open [fromInstant, toExclusive).
function accountingDateRange(from = null, to = null) {
  const parse = (value, isTo) => {
    if (value === null || value === undefined || value === '') return { instant: null, dateOnly: false };
    const text = String(value).trim();
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
    if (match) {
      const year = Number(match[1]); const month = Number(match[2]); const day = Number(match[3]);
      const probe = new Date(Date.UTC(year, month - 1, day));
      if (year < 2000 || year > 2100 || probe.getUTCFullYear() !== year
        || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) return null;
      if (!isTo) return { instant: cairoMidnightUtc(year, month, day), dateOnly: true };
      const next = new Date(Date.UTC(year, month - 1, day + 1));
      return { instant: cairoMidnightUtc(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate()), dateOnly: true };
    }
    const ms = Date.parse(text);
    if (Number.isNaN(ms)) return null;
    return { instant: new Date(isTo ? ms + 1 : ms).toISOString(), dateOnly: false };
  };
  const start = parse(from, false); const end = parse(to, true);
  if (!start || !end) return { error: 'invalid' };
  if (start.instant && end.instant && start.instant >= end.instant) return { error: 'range' };
  return { timezone: 'Africa/Cairo', fromInstant: start.instant, toExclusive: end.instant,
    fromDateOnly: start.dateOnly, toDateOnly: end.dateOnly };
}

// Cairo calendar period buckets (daily/monthly) as half-open UTC ranges,
// DST-correct via cairoMidnightUtc. Without a range: the most recent
// `cap` periods ending today/this month in Cairo. With a range: periods
// intersecting it, keeping the most recent `cap` and reporting
// truncation explicitly instead of silently dropping older periods.
function cairoPeriodBuckets(kind, range = null, now = new Date(), cap = 62) {
  const monthly = kind === 'monthly';
  const limit = Math.max(1, Math.min(366, Math.floor(cap) || 62));
  const at = now instanceof Date ? now : new Date(now);
  const todayKey = cairoDateKey(Number.isNaN(at.getTime()) ? new Date() : at);
  const keyOf = (instant) => {
    const key = cairoDateKey(new Date(instant));
    return monthly ? key.slice(0, 7) : key;
  };
  const endKey = range?.toExclusive
    ? keyOf(new Date(Date.parse(range.toExclusive) - 1).toISOString())
    : (monthly ? todayKey.slice(0, 7) : todayKey);
  const shiftKey = (key, steps) => {
    if (monthly) {
      const d = new Date(Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1 + steps, 1));
      return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    }
    const d = new Date(Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, Number(key.slice(8, 10)) + steps));
    return d.toISOString().slice(0, 10);
  };
  const distance = (a, b) => monthly
    ? (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7))
    : Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
  let startKey = range?.fromInstant ? keyOf(range.fromInstant) : shiftKey(endKey, -(limit - 1));
  if (startKey > endKey) startKey = endKey;
  const totalPeriods = distance(startKey, endKey) + 1;
  const truncated = totalPeriods > limit;
  if (truncated) startKey = shiftKey(endKey, -(limit - 1));
  const buckets = [];
  for (let i = 0, key = startKey; i < Math.min(totalPeriods, limit); i += 1, key = shiftKey(key, 1)) {
    if (monthly) {
      const monthRange = cairoMonthRange(key);
      buckets.push({ period: key, from: monthRange.from, to: monthRange.to });
    } else {
      const next = shiftKey(key, 1);
      buckets.push({ period: key,
        from: cairoMidnightUtc(Number(key.slice(0, 4)), Number(key.slice(5, 7)), Number(key.slice(8, 10))),
        to: cairoMidnightUtc(Number(next.slice(0, 4)), Number(next.slice(5, 7)), Number(next.slice(8, 10))) });
    }
  }
  return { timezone: 'Africa/Cairo', kind: monthly ? 'monthly' : 'daily',
    buckets, truncated, totalPeriods, cap: limit };
}

function money(value) {
  // Strict type: a JSON number, or a plain decimal string from a form.
  // Booleans, arrays, objects, exponent/hex strings and empty values are
  // never silently coerced into money (M-02: [50] and true used to pass).
  let n;
  if (typeof value === 'number') n = value;
  else if (typeof value === 'string') {
    // Arabic-Indic/Persian digits, Arabic decimal separator and
    // thousands separator are how Egyptian keyboards write money;
    // they read as the same amount, never as corrupt input.
    const latin = value.trim()
      .replace(/[\u0660-\u0669]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
      .replace(/[\u06f0-\u06f9]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
      .replace(/\u066b/g, '.').replace(/\u066c/g, '');
    n = /^-?\d+(\.\d+)?$/.test(latin) ? Number(latin) : null;
    if (n === null) return null;
  } else return null;
  if (!Number.isFinite(n) || Math.abs(n) > MAX_MONEY_EGP) return null;
  const rounded = Math.round(n * 100) / 100;
  return Number.isFinite(rounded) && Math.abs(rounded) <= MAX_MONEY_EGP ? rounded : null;
}

function pinCoordinate(value) {
  if (value === undefined || value === null || value === '') return null;
  // GPS integrity: only a JSON number or a plain numeric string is a
  // coordinate/accuracy. Booleans, arrays and objects must not coerce
  // (true -> 1, [30.5] -> 30.5) into a plausible-looking pin.
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && /^[+-]?\d+(\.\d+)?$/.test(value.trim())) return Number(value.trim());
  return NaN;
}
function validatePin(input, prefix, label, errors) {
  const lat = pinCoordinate(input[`${prefix}Lat`]);
  const lng = pinCoordinate(input[`${prefix}Lng`]);
  const accuracy = pinCoordinate(input[`${prefix}Accuracy`]);
  const confirmed = [true, 1, '1', 'true'].includes(input[`${prefix}PinConfirmed`]);
  if (accuracy !== null && (!Number.isFinite(accuracy) || accuracy <= 0 || accuracy > 100000)) {
    errors.push(`دقة موقع ${label} غير صحيحة`);
  }
  if (lat === null && lng === null) {
    if (accuracy !== null) errors.push(`دقة موقع ${label} تحتاج إحداثيات`);
    // pinConfirmed is only the customer's own confirmation, never proof
    // of location; claiming it without coordinates is fabricated input.
    if (confirmed) errors.push(`تأكيد دبوس ${label} يحتاج إحداثيات فعلية`);
    return { lat: null, lng: null, accuracy: null, pinConfirmed: false };
  }
  if (lat === null || lng === null || !Number.isFinite(lat) || !Number.isFinite(lng)
    || lat < -90 || lat > 90 || lng < -180 || lng > 180 || (lat === 0 && lng === 0)) {
    errors.push(`إحداثيات ${label} غير صحيحة`);
    return { lat: null, lng: null, accuracy: null, pinConfirmed: false };
  }
  if (!confirmed) errors.push(`أكّد دبوس ${label} قبل إرسال الطلب`);
  return { lat, lng, accuracy: accuracy === null || !Number.isFinite(accuracy) || accuracy <= 0 || accuracy > 100000 ? null : Math.round(accuracy * 10) / 10, pinConfirmed: confirmed };
}
// Egyptian names/addresses arrive with double spaces, tabs and NBSP from
// phone keyboards and paste; one collapsed form is stored and compared,
// so the same person/place never duplicates over spacing alone.
function collapseSpaces(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}
// One contact-phone form for recipient/passenger numbers: Arabic-Indic
// digits, spaces/dashes/parentheses/dots, and +20 / 0020 / bare 20
// spellings and the trunkless 10-digit form (1012345678) all become the
// local 01 form the captain dials. A non-Egyptian
// number keeps its stripped international form for the caller to judge.
function normalizeContactPhone(value) {
  const raw = String(typeof value === 'string' ? value : '')
    .replace(/[\u0660-\u0669]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/[\s().-]/g, '');
  if (!raw) return null;
  const egypt = raw.match(/^(?:\+20|0020|20)(1\d{9})$/) || raw.match(/^0(1\d{9})$/) || raw.match(/^(1[0125]\d{8})$/);
  return egypt ? `0${egypt[1]}` : raw;
}
function validateSavedAddress(input = {}) {
  const errors = [];
  // Strict field types: a non-string label/address/kind/notes is
  // rejected, never coerced (['home'] -> 'home') or silently dropped.
  const label = typeof input.label === 'string' ? collapseSpaces(input.label) : '';
  const address = typeof input.address === 'string' ? collapseSpaces(input.address) : '';
  const kind = input.kind === undefined || input.kind === null || input.kind === ''
    ? 'other' : (typeof input.kind === 'string' ? input.kind.trim() : '');
  const notes = (typeof input.notes === 'string' ? collapseSpaces(input.notes) : '') || null;
  if (input.notes !== undefined && input.notes !== null && typeof input.notes !== 'string') errors.push('ملحوظة العنوان غير صحيحة');
  if (![undefined, null, '', true, false, 1, 0, '1', '0', 'true', 'false'].includes(input.isDefault)) errors.push('اختيار العنوان الأساسي غير صحيح');
  if (![undefined, null, '', true, false, 1, 0, '1', '0', 'true', 'false'].includes(input.pinConfirmed)) errors.push('تأكيد دبوس العنوان المحفوظ غير صحيح');
  if (label.length < 2 || label.length > 60) errors.push('اكتب اسمًا واضحًا للعنوان');
  if (address.length < 3 || address.length > 300) errors.push('اكتب العنوان كاملًا');
  if (!['home', 'work', 'other'].includes(kind)) errors.push('نوع العنوان غير صحيح');
  if (notes && notes.length > 200) errors.push('ملحوظة العنوان طويلة جدًا');
  const pin = validatePin({ savedLat: input.lat, savedLng: input.lng, savedPinConfirmed: input.pinConfirmed }, 'saved', 'العنوان المحفوظ', errors);
  return {
    ok: errors.length === 0, errors, label, address, kind, notes,
    lat: pin.lat, lng: pin.lng, pinConfirmed: pin.pinConfirmed,
    isDefault: [true, 1, '1', 'true'].includes(input.isDefault),
  };
}
function validateOrderInput(input = {}, feeTiers = DEFAULT_FEE_TIERS) {
  const errors = [];
  const type = input.type;
  if (!['purchase', 'pickup_delivery', 'ride'].includes(type)) errors.push('نوع الطلب غير صحيح');
  if (input.preferredCaptainGender !== undefined && !['any','male','female'].includes(input.preferredCaptainGender)) errors.push('اختيار نوع الكابتن غير صحيح');
  const isRide = type === 'ride';
  // C-13 type/length schema: scalar text fields must be strings (an
  // object/array/boolean is never coerced to "[object Object]"/"true"
  // and stored), each with a hard length cap. Normalized values are
  // returned so callers store exactly what was validated.
  const textField = (value, max, label) => {
    if (value === undefined || value === null) return '';
    if (typeof value !== 'string') { errors.push(`${label} غير صحيح`); return ''; }
    const text = collapseSpaces(value);
    if (text.length > max) errors.push(`${label} طويل جدًا (الحد ${max} حرفًا)`);
    return text;
  };
  const placeName = textField(input.placeName, 120, 'اسم المكان');
  const pickupAddress = textField(input.pickupAddress, 300, 'عنوان الاستلام');
  const dropoffAddress = textField(input.dropoffAddress, 300, 'عنوان التسليم');
  const details = textField(input.details, 1000, 'تفاصيل الغرض');
  const notes = textField(input.notes, 500, 'الملاحظات') || null;
  let quantity = null;
  if (input.quantity !== undefined && input.quantity !== null && input.quantity !== '') {
    if (typeof input.quantity === 'string') quantity = input.quantity.trim() || null;
    else if (typeof input.quantity === 'number' && Number.isFinite(input.quantity)
      && input.quantity > 0 && input.quantity <= 100000) quantity = String(input.quantity);
    else errors.push('الكمية غير صحيحة');
    if (quantity && quantity.length > 50) errors.push('الكمية طويلة جدًا');
  }
  if (!isRide && !placeName) errors.push('اسم المكان مطلوب');
  if (!pickupAddress) errors.push(isRide ? 'مكان الركوب مطلوب' : 'عنوان الاستلام مطلوب');
  if (!dropoffAddress) errors.push(isRide ? 'الوجهة مطلوبة' : 'عنوان التسليم مطلوب');
  // Pickup delivery and وصلني need two genuinely different places: the
  // same normalized address text, or the exact same pin, is a typing
  // mistake, not a shipment or a ride. No size/weight pricing is
  // invented; the customer still sets the fare and captains accept or
  // negotiate.
  if (type === 'pickup_delivery' || isRide) {
    const pickupText = normalizeArabicSearch(pickupAddress);
    const dropoffText = normalizeArabicSearch(dropoffAddress);
    const pin = (lat, lng) => {
      const a = Number(lat), b = Number(lng);
      return String(lat ?? '').trim() !== '' && String(lng ?? '').trim() !== ''
        && Number.isFinite(a) && Number.isFinite(b) ? [a, b] : null;
    };
    const pickupPin = pin(input.pickupLat, input.pickupLng);
    const dropoffPin = pin(input.dropoffLat, input.dropoffLng);
    const samePin = pickupPin && dropoffPin
      && Math.abs(pickupPin[0] - dropoffPin[0]) < 0.000001
      && Math.abs(pickupPin[1] - dropoffPin[1]) < 0.000001;
    if ((pickupText && pickupText === dropoffText) || samePin) {
      errors.push(isRide ? 'الركوب والوجهة نفس المكان. راجع العنوانين'
        : 'الاستلام والتسليم نفس المكان. راجع العنوانين');
    }
  }
  if (!isRide && !details) errors.push('تفاصيل الغرض مطلوبة');
  // اشتريلي has one explicit customer-authorized purchase limit. The
  // legacy field name stays purchaseEstimate for stored/API compatibility,
  // and purchaseLimit is its clear alias; a blank/missing limit is never
  // silently treated as zero (zero itself must be written by the customer).
  const purchaseLimitRaw = input.purchaseLimit ?? input.purchaseEstimate;
  const purchaseLimitMissing = type === 'purchase'
    && (purchaseLimitRaw === undefined || purchaseLimitRaw === null || String(purchaseLimitRaw).trim() === '');
  const purchaseEstimate = type === 'purchase' && !purchaseLimitMissing ? money(purchaseLimitRaw) : 0;
  const proposedFare = money(input.proposedFare);
  if (purchaseLimitMissing) errors.push('اكتب حد مبلغ المشتريات، أو 0 بنفسك لو مفيش مبلغ شراء');
  else if (purchaseEstimate === null || purchaseEstimate < 0) errors.push('حد مبلغ المشتريات غير صحيح');
  else if (purchaseEstimate > MAX_PURCHASE_EGP) errors.push(`حد مبلغ المشتريات أكبر من الحد المسموح ${MAX_PURCHASE_EGP} جنيهًا`);
  if (type === 'purchase' && input.purchaseLimit !== undefined && input.purchaseEstimate !== undefined
      && money(input.purchaseLimit) !== money(input.purchaseEstimate)) {
    errors.push('حد مبلغ المشتريات مكتوب بقيمتين مختلفتين');
  }
  if (proposedFare === null || proposedFare < MIN_CAPTAIN_FARE) {
    errors.push(`الحد الأدنى لأجرة الكابتن ${MIN_CAPTAIN_FARE} جنيهًا`);
  } else if (proposedFare > MAX_FARE_EGP) {
    errors.push(`الأجرة أكبر من الحد المسموح ${MAX_FARE_EGP} جنيهًا`);
  } else if (feeForFare(proposedFare, feeTiers) === null) {
    // No active fee tier covers this fare (above 200 without an admin
    // tier, or a custom gap): refuse at creation instead of publishing
    // an order no captain can ever be assigned to (M-01).
    errors.push(feeTierUnavailableMessage(proposedFare));
  }
  // Optional wished-for completion time. It is not an ETA or a captain
  // promise; it must still be a real whole number of minutes when sent.
  const promisedRaw = input.promisedMinutes;
  const promisedMissing = promisedRaw === undefined || promisedRaw === null
    || (typeof promisedRaw === 'string' && promisedRaw.trim() === '');
  const promisedMinutes = promisedMissing ? null
    : (typeof promisedRaw === 'number' ? promisedRaw
      : (typeof promisedRaw === 'string' && /^\d+$/.test(promisedRaw.trim())
        ? Number(promisedRaw.trim()) : NaN));
  if (!promisedMissing && (!Number.isInteger(promisedMinutes) || promisedMinutes < 1
      || promisedMinutes > MAX_PROMISED_MINUTES)) {
    errors.push(`الوقت اللي تتمنى الطلب يخلص فيه لازم يكون دقائق صحيحة من 1 إلى ${MAX_PROMISED_MINUTES}`);
  }
  let passengerCount = null;
  let vehiclePreference = null;
  let vehicleType = null;
  let stops = null;
  let passengerGender = null;
  let passengerRelationship = null;
  let passengerName = null;
  let passengerPhone = null;
  let recipientName = textField(input.recipientName, 80, 'اسم المستلم') || null;
  // Recipient stays optional as a pair (privacy/terms promise), but a
  // half-filled pair is useless to the captain: name without a number
  // cannot be called, and a number without a name cannot be verified.
  // Egyptian numbers normalize from Arabic digits and +20/0020 spellings
  // to the local 01 form the captain actually dials.
  if (input.recipientPhone !== undefined && input.recipientPhone !== null
      && typeof input.recipientPhone !== 'string') errors.push('رقم المستلم غير صحيح');
  let recipientPhone = normalizeContactPhone(input.recipientPhone);
  if (!isRide && recipientName && !recipientPhone) errors.push('اكتب رقم المستلم أو امسح اسم المستلم');
  if (!isRide && recipientPhone && !recipientName) errors.push('اكتب اسم المستلم أو امسح رقم المستلم');
  if (recipientPhone && !/^01[0125]\d{8}$/.test(recipientPhone)) {
    errors.push('رقم المستلم لازم 11 رقم ويبدأ بـ01');
  }
  if (isRide) { recipientName = null; recipientPhone = null; }
  if (isRide) {
    vehicleType = textField(input.vehicleType ?? input.rideVehicleType, 30, 'نوع المركبة') || 'taxi';
    if (!Object.hasOwn(RIDE_VEHICLE_CAPACITY, vehicleType)) errors.push('نوع المركبة غير صحيح');
    // Passenger count must be stated, never silently assumed: a captain
    // arriving for one passenger when three are waiting is a failed ride.
    passengerCount = (typeof input.passengerCount === 'number'
        || (typeof input.passengerCount === 'string' && /^\d+$/.test(input.passengerCount.trim())))
      ? Number(input.passengerCount) : null;
    if (passengerCount === null) errors.push('حدد عدد الركاب');
    const capacity = RIDE_VEHICLE_CAPACITY[vehicleType] || 4;
    if (passengerCount !== null
        && (!Number.isInteger(passengerCount) || passengerCount < 1 || passengerCount > capacity)) {
      errors.push(vehicleType === 'motorcycle' ? 'الموتسيكل لراكب واحد فقط' : `عدد الركاب من 1 إلى ${capacity}`);
    }
    vehiclePreference = textField(input.vehiclePreference, 30, 'تفضيل السيارة') || 'standard';
    if (!['standard', 'comfort', 'family'].includes(vehiclePreference)) {
      errors.push('تفضيل السيارة غير صحيح');
    }
    stops = textField(input.stops, 300, 'محطات التوقف') || null;
    passengerGender = ['male','female'].includes(input.passengerGender) ? input.passengerGender : null;
    if (input.passengerGender && !passengerGender) errors.push('اختر مين اللي هيركب: راجل أو ست');
    if (vehicleType === 'motorcycle' && !passengerGender) errors.push('مين اللي هيركب؟ اختر راجل أو ست للموتسيكل');
    passengerRelationship = textField(input.passengerRelationship, 30, 'صلة الراكب') || null;
    if (passengerRelationship && !['self','son','daughter','husband','wife','relative','other'].includes(passengerRelationship)) errors.push('اختار صلة الراكب من القائمة');
    // The declared relationship and actual passenger gender must agree:
    // a son/husband is male, a daughter/wife is female. 'self' is checked
    // against the account at order creation, where the account is known.
    const relationshipGender = { son: 'male', husband: 'male', daughter: 'female', wife: 'female' }[passengerRelationship];
    if (relationshipGender && passengerGender && passengerGender !== relationshipGender) {
      errors.push('نوع الراكب لا يطابق صلته؛ راجع مين اللي هيركب فعليًا');
    }
    passengerName = textField(input.passengerName, 80, 'اسم الراكب') || null;
    if (input.passengerPhone !== undefined && input.passengerPhone !== null
        && typeof input.passengerPhone !== 'string') errors.push('اكتب رقم هاتف الراكب صحيحًا أو سيبه فاضي');
    passengerPhone = normalizeContactPhone(input.passengerPhone);
    if (passengerPhone && !/^\+?\d{10,15}$/.test(passengerPhone)) errors.push('اكتب رقم هاتف الراكب صحيحًا أو سيبه فاضي');
  }
  const pickupPin = validatePin(input, 'pickup', isRide ? 'مكان الركوب' : 'مكان الاستلام', errors);
  const dropoffPin = validatePin(input, 'dropoff', isRide ? 'الوجهة' : 'مكان التوصيل', errors);
  // A pickup/dropoff pair farther apart than any in-country trip is a
  // fabricated or swapped pin, not a deliverable order.
  if (pickupPin.lat !== null && dropoffPin.lat !== null) {
    const pinDistanceKm = haversineKm(pickupPin.lat, pickupPin.lng, dropoffPin.lat, dropoffPin.lng);
    if (pinDistanceKm !== null && pinDistanceKm > 2000) {
      errors.push('دبوسا الاستلام والتسليم بعيدان جدًا عن بعضهما؛ راجع الموقعين');
    }
  }
  return { ok: errors.length === 0, errors, placeName, pickupAddress, dropoffAddress, details, notes, quantity: isRide ? null : quantity, purchaseEstimate, purchaseLimit: purchaseEstimate, proposedFare, promisedMinutes, passengerCount, vehiclePreference, vehicleType, stops, passengerGender, passengerRelationship, passengerName, passengerPhone, recipientName, recipientPhone, pickupLat: pickupPin.lat, pickupLng: pickupPin.lng, pickupPinConfirmed: pickupPin.pinConfirmed, pickupAccuracy: pickupPin.accuracy, dropoffLat: dropoffPin.lat, dropoffLng: dropoffPin.lng, dropoffPinConfirmed: dropoffPin.pinConfirmed, dropoffAccuracy: dropoffPin.accuracy, preferredCaptainGender: isRide && vehicleType === 'motorcycle' && passengerGender
        ? passengerGender
        : (['any','male','female'].includes(input.preferredCaptainGender) ? input.preferredCaptainGender : 'any') };
}


// One purchase-limit rule for Node and Worker. A captain may record a
// final purchase only within the customer's original limit, or within a
// higher amount/substitute the customer explicitly approved before the
// purchase. Anything above that, or a different substitute, is only a
// proposal awaiting approval — never a completed purchase.
function purchaseApprovalDecision(input = {}) {
  const purchaseLimit = money(input.purchaseLimit ?? input.purchaseEstimate) ?? 0;
  const approvedLimit = money(input.approvedPurchaseLimit);
  const authorizedLimit = Math.max(purchaseLimit, approvedLimit ?? purchaseLimit);
  const amount = money(input.actualPurchaseAmount);
  const substituteText = String(input.substituteText || '').trim();
  const approvedSubstituteText = String(input.approvedSubstituteText || '').trim();
  const substituteChanged = Boolean(substituteText) && substituteText !== approvedSubstituteText;
  const overBy = amount === null ? null : money(Math.max(0, amount - authorizedLimit));
  return {
    purchaseLimit,
    authorizedLimit,
    overBy,
    substituteChanged,
    needsApproval: amount === null || overBy > 0 || substituteChanged,
  };
}

function feeForFare(fare, tiers = DEFAULT_FEE_TIERS) {
  const amount = money(fare);
  if (amount === null || amount < MIN_CAPTAIN_FARE || amount > MAX_FARE_EGP) return null;
  // Stored tiers name whole-pound ranges (30-49, 50-100, 101-200), but
  // fares carry piasters: a tier runs half-open up to the next tier's
  // minimum when that minimum is exactly maxFare+1, so 49.99 pays the
  // 30-49 fee and 100.99 pays the 50-100 fee instead of falling into a
  // fractional gap no captain could accept (M-01). The last tier stays
  // closed at its maxFare: above 200 still needs an admin tier, and a
  // custom gap stays uncovered so it is refused before any point burns.
  const sorted = [...(Array.isArray(tiers) ? tiers : [])]
    .filter((t) => money(t?.minFare) !== null && Number.isInteger(money(t?.fee))
      && (t.maxFare === null || money(t.maxFare) !== null))
    .sort((a, b) => a.minFare - b.minFare);
  const index = sorted.findIndex((t, i) => amount >= t.minFare && (t.maxFare === null
    || amount <= t.maxFare
    || (sorted[i + 1] && sorted[i + 1].minFare === t.maxFare + 1 && amount < sorted[i + 1].minFare && (t.maxFare > 200 || amount <= 200))));
  return index === -1 ? null : money(sorted[index].fee);
}
function feeTierUnavailableMessage(fare) {
  const amount = money(fare);
  return amount !== null && amount > 200
    ? 'أجرة أعلى من 200 جنيه تحتاج إعداد شريحة رسوم من الإدارة قبل التفعيل'
    : 'الأجرة دي مفيش لها شريحة رسوم مفعلة دلوقتي. غيّر الأجرة أو كلّم خدمة العملاء';
}

// Customer platform fee law (احمد, 2027-01-02): the customer pays a
// platform fee on top of the captain fare + actual purchase amount.
// Base < 200 EGP: 0. Base 200..300 inclusive: 5 EGP flat. Base > 300:
// 2.5% of the base, rounded to piasters. No gaps at the boundaries.
// The captain collects the whole amount in cash and owes the platform
// his own fee + the customer fee as a debt he must settle to keep
// receiving new orders (Talabat/inDrive/Careem/Uber style). The debt
// limit below is احمد's confirmed cap (50 EGP, 2027-01-02 10:51);
// exceeding it blocks only NEW offers/acceptance, never an ongoing
// order, and settling back to/under the cap reopens receiving.
const CUSTOMER_FEE_FREE_UNDER_EGP = 200;
const CUSTOMER_FEE_FLAT_EGP = 5;
const CUSTOMER_FEE_FLAT_UP_TO_EGP = 300;
const CUSTOMER_FEE_RATE_ABOVE = 0.025;
const CAPTAIN_DEBT_LIMIT_EGP = 50;
const CAPTAIN_DEBT_BLOCKED_MESSAGE = 'عليك مبلغ لانجوبيا لازم تسدده الأول عشان تستقبل طلبات جديدة. طلبك اللي شغال هيكمل عادي.';
function customerFeeForBase(base) {
  const amount = money(base);
  if (amount === null || amount < 0) return null;
  if (amount < CUSTOMER_FEE_FREE_UNDER_EGP) return 0;
  if (amount <= CUSTOMER_FEE_FLAT_UP_TO_EGP) return CUSTOMER_FEE_FLAT_EGP;
  return money(amount * CUSTOMER_FEE_RATE_ABOVE);
}
// Fee base = final captain fare + actual purchase amount at completion;
// before completion the shown estimate uses the expected/limit purchase
// amount. Non-purchase orders have no purchase part.
function customerFeeBase(fare, purchaseAmount = 0) {
  const f = money(fare); const p = money(purchaseAmount ?? 0);
  if (f === null || p === null || f < 0 || p < 0) return null;
  return money(f + p);
}
function customerFeeEstimate(fare, purchaseAmount = 0) {
  const base = customerFeeBase(fare, purchaseAmount);
  return base === null ? null : { base, fee: customerFeeForBase(base) };
}
// First-3-free (احمد, 2027-01-02): a customer's first 3 COMPLETED
// orders carry no customer platform fee whatever the price — the
// customer pays only the captain fare (+ purchase amount). A free slot
// is consumed only by an actual completion, in completion order, never
// by creating/cancelling an order and never twice for one order. From
// the 4th completed order the 0 / 5 / 2.5% law applies again. The
// captain's own fee has its own daily-free rule below.
const CUSTOMER_FREE_FEE_ORDERS = 3;
function customerFeeForOrder(base, priorCompletedOrders = 0) {
  const lawFee = customerFeeForBase(base);
  if (lawFee === null) return null;
  const prior = Number.isInteger(Number(priorCompletedOrders))
    ? Math.max(0, Number(priorCompletedOrders)) : 0;
  const freeApplied = prior < CUSTOMER_FREE_FEE_ORDERS;
  return { base: money(base), lawFee, fee: freeApplied ? 0 : lawFee,
    freeApplied, freeOrdersTotal: CUSTOMER_FREE_FEE_ORDERS,
    freeOrdersRemainingAfter: Math.max(0, CUSTOMER_FREE_FEE_ORDERS - prior - 1) };
}
const CAPTAIN_DAILY_FREE_FEE_ORDERS = 3;
function captainDailyFreeFeeState(priorCompletedToday = 0, total = CAPTAIN_DAILY_FREE_FEE_ORDERS) {
  const prior = Number.isInteger(Number(priorCompletedToday))
    ? Math.max(0, Number(priorCompletedToday)) : 0;
  const limit = Number.isInteger(Number(total)) && Number(total) >= 0
    && Number(total) <= CAPTAIN_DAILY_FREE_FEE_ORDERS ? Number(total) : CAPTAIN_DAILY_FREE_FEE_ORDERS;
  return { total: limit, usedToday: Math.min(prior, limit),
    remainingToday: Math.max(0, limit - prior),
    freeApplied: prior < limit, timezone: 'Africa/Cairo' };
}
function captainDebtState(debt) {
  const amount = money(debt ?? 0);
  const balance = amount === null ? 0 : amount;
  const blocked = balance > CAPTAIN_DEBT_LIMIT_EGP;
  return { debt: balance, limit: CAPTAIN_DEBT_LIMIT_EGP, blocked,
    remainingBeforeBlock: money(Math.max(0, CAPTAIN_DEBT_LIMIT_EGP - balance)),
    message: blocked ? CAPTAIN_DEBT_BLOCKED_MESSAGE : null };
}

function haversineKm(aLat, aLng, bLat, bLng) {
  const nums = [aLat, aLng, bLat, bLng].map(Number);
  if (nums.some((n) => !Number.isFinite(n)) || nums[0] < -90 || nums[0] > 90 || nums[2] < -90 || nums[2] > 90 || nums[1] < -180 || nums[1] > 180 || nums[3] < -180 || nums[3] > 180) return null;
  const [lat1, lng1, lat2, lng2] = nums;
  const rad = (deg) => (deg * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(6371 * 2 * Math.asin(Math.sqrt(h)) * 100) / 100;
}

function approximateArea(address, fallback) {
  const parts = String(address || '').split(/[,،]/).map((part) => part.trim()).filter(Boolean)
    .filter((part) => !/^(مصر|egypt)$/i.test(part) && !/^\d+$/.test(part));
  if (parts.length < 3) return fallback;
  const area = parts.slice(-2).map((part) => part.replace(/[0-9٠-٩]/g, ' ').replace(/\s+/g, ' ').trim())
    .filter((part) => part && !/(شارع|طريق|ميدان|كوبري|عمارة|برج|شقة|دور|street|road|avenue|building)/i.test(part));
  return area.length ? `منطقة ${area.join('، ')} تقريبًا` : fallback;
}
function trustIncidentClassification(category = '') {
  const value = String(category || '').trim().toLowerCase();
  if (['theft','steal','stolen','سرقة','سرقه'].includes(value)) return { type: 'theft', severity: 'serious' };
  if (['fraud','scam','احتيال','نصب'].includes(value)) return { type: 'fraud', severity: 'serious' };
  if (['safety','danger','سلامة','خطر'].includes(value)) return { type: 'safety', severity: 'serious' };
  if (['damage','broken','تلف','كسر'].includes(value)) return { type: 'damage', severity: 'medium' };
  if (['delay','late','تأخير','تاخير'].includes(value)) return { type: 'delay', severity: 'medium' };
  if (['no_show','noshow','absence','غياب','لم يحضر'].includes(value)) return { type: 'no_show', severity: 'medium' };
  if (['abuse','behavior','behaviour','تعامل','إساءة','اساءة'].includes(value)) return { type: 'abuse', severity: 'medium' };
  if (['payment','price','دفع','سعر'].includes(value)) return { type: 'payment', severity: 'medium' };
  if (['quality','جودة'].includes(value)) return { type: 'quality', severity: 'minor' };
  return { type: 'other', severity: 'minor' };
}

function trustProbationPolicy(type, severity) {
  const serious = severity === 'serious' || ['theft','fraud','safety'].includes(type);
  if (serious) return { probationDays: 90, restriction: 'orders_paused', pauseDays: 30, scoreCap: 49 };
  if (severity === 'medium') return { probationDays: 30, restriction: 'limited_value', pauseDays: 0, scoreCap: 64 };
  return { probationDays: 14, restriction: 'monitoring', pauseDays: 0, scoreCap: 79 };
}

function trustProfile(stats = {}, role = 'customer', now = new Date()) {
  const completed = Math.max(0, Number(stats.roleCompletedOrders ?? stats.completedOrders ?? 0));
  const effectiveCompleted = Math.max(0, Math.min(completed,
    Number(stats.effectiveCompletedOrders ?? completed)));
  const ratingsCount = Math.max(0, Number(stats.ratingsCount || 0));
  // ratingSum is already repeat-weighted (first 3 from one rater full,
  // later ones 0.25), so its denominator must be the effective count,
  // never the raw count: 50 five-star ratings from one counterparty
  // used to average 1.69 and drag trust, badges and ranking down as
  // more five-star ratings arrived (M-03). Raw count is display only.
  const effectiveRatingsCount = Math.max(0, Math.min(ratingsCount,
    Number(stats.effectiveRatingsCount ?? ratingsCount) || 0));
  const ratingSum = Number(stats.ratingSum
    ?? (Number(stats.averageRating || 0) * effectiveRatingsCount));
  // Bayesian shrinkage: a few 5-star ratings cannot look like a long record.
  const adjustedRating = effectiveRatingsCount
    ? (ratingSum + 3.8 * 5) / (effectiveRatingsCount + 5) : null;
  const cancellationRate = Math.min(1, Math.max(0, Number(stats.cancellationRate || 0)));
  const timedOrders = Math.max(0, Number(stats.timedOrders || 0));
  const onTimeRate = timedOrders ? Math.min(1, Math.max(0, Number(stats.onTimeRate ?? 1))) : null;
  const accountAgeDays = Math.max(0, Number(stats.accountAgeDays || 0));
  const incidents = stats.provenIncidents || {};
  const minor = Math.max(0, Number(incidents.minor || 0));
  const medium = Math.max(0, Number(incidents.medium || 0));
  const serious = Math.max(0, Number(incidents.serious || 0));
  const provenTotal = Math.max(Number(stats.provenComplaints || 0), minor + medium + serious);
  const probationUntil = stats.probationUntil || stats.trustProbationUntil || null;
  const probationActive = Boolean(probationUntil && new Date(probationUntil) > now);
  const restriction = probationActive ? (stats.trustRestriction || 'monitoring') : 'none';
  const verifiedIdentity = Boolean(stats.verifiedIdentity);
  const phoneVerified = Boolean(stats.phoneVerified);
  const experiencePoints = 25 * Math.min(1, Math.log1p(effectiveCompleted) / Math.log1p(100));
  const ratingPoints = adjustedRating === null ? 12 : 30 * (adjustedRating / 5);
  const reliabilityPoints = 20 * (1 - cancellationRate);
  const punctualityPoints = onTimeRate === null ? 5 : 10 * onTimeRate;
  const verificationPoints = (verifiedIdentity ? 5 : 0) + (phoneVerified ? 3 : 0)
    + 2 * Math.min(1, accountAgeDays / 180);
  const cleanPoints = provenTotal ? 0 : 5;
  const incidentPenalty = Math.min(45, minor * 4 + medium * 10 + serious * 25);
  let rawScore = experiencePoints + ratingPoints + reliabilityPoints + punctualityPoints
    + verificationPoints + cleanPoints - incidentPenalty;
  if (probationActive) {
    const cap = restriction === 'orders_paused' ? 49 : restriction === 'limited_value' ? 64 : 79;
    rawScore = Math.min(rawScore, cap);
  }
  const isNew = completed < TRUST_NEW_COMPLETED;
  const score = isNew ? null : Math.max(0, Math.min(100, Math.round(rawScore)));
  let level = 'new'; let label = 'جديد';
  if (!isNew) {
    if (probationActive) { level = 'probation'; label = 'تحت المتابعة'; }
    else if (score >= 90 && completed >= 50 && serious === 0) { level = 'elite'; label = 'نخبة الثقة'; }
    else if (score >= 82 && completed >= 25) { level = 'very_trusted'; label = 'موثوق جدًا'; }
    else if (score >= 70 && completed >= 10) { level = 'trusted'; label = 'موثوق'; }
    else { level = 'building'; label = 'يبني الثقة'; }
  }
  const badges = [];
  if (isNew) badges.push({ key: 'new', label: 'جديد', detail: 'لسه بيبني سجل طلبات حقيقي' });
  if (verifiedIdentity) badges.push({ key: 'identity_verified', label: 'هوية موثقة', detail: 'الإدارة راجعت بيانات التحقق' });
  if (phoneVerified) badges.push({ key: 'phone_verified', label: 'هاتف موثق', detail: 'رقم الهاتف مؤكد' });
  if (completed >= 50) badges.push({ key: 'experienced', label: 'خبرة 50+ طلب', detail: `${completed} طلب مكتمل` });
  if (effectiveRatingsCount >= 10 && adjustedRating >= 4.7) badges.push({ key: 'top_rated', label: 'تقييم ممتاز', detail: `${ratingsCount} تقييم بعد طلبات مكتملة` });
  if (timedOrders >= 10 && onTimeRate >= 0.9) badges.push({ key: 'on_time', label: 'ملتزم بالوقت', detail: `${Math.round(onTimeRate * 100)}٪ في الوقت` });
  if (completed >= 20 && cancellationRate <= 0.03 && !probationActive) badges.push({ key: 'reliable', label: 'قليل الإلغاء', detail: 'إلغاءات ذاتية منخفضة' });
  if (probationActive) badges.push({ key: 'probation', label: 'تحت المتابعة', detail: 'بعد واقعة مثبتة ومراجعة إدارة' });
  const factors = [
    { key: 'completed', label: 'طلبات مكتملة', value: completed, detail: `${completed} طلب خلص فعلًا مع ${Number(stats.distinctCounterparties || 0)} طرف مختلف` },
    { key: 'rating', label: 'التقييم', value: adjustedRating === null ? null : Math.round(adjustedRating * 100) / 100,
      detail: ratingsCount ? `${ratingsCount} تقييم، ومتوسط معدل يمنع تضخيم العينات الصغيرة` : 'لا تقييمات بعد' },
    { key: 'cancellations', label: 'الإلغاء الذاتي', value: Math.round(cancellationRate * 100),
      detail: `${Number(stats.selfCancellations || 0)} إلغاء من صاحب الحساب` },
    { key: 'punctuality', label: 'الالتزام بالوقت', value: onTimeRate === null ? null : Math.round(onTimeRate * 100),
      detail: timedOrders ? `${timedOrders} طلب موقوت موثق` : 'لا توجد طلبات موقوتة كافية' },
    { key: 'verification', label: 'التحقق وعمر الحساب', value: accountAgeDays,
      detail: `${verifiedIdentity ? 'هوية موثقة' : 'هوية غير موثقة'} · ${phoneVerified ? 'هاتف موثق' : 'هاتف غير موثق'} · حساب عمره ${accountAgeDays} يوم` },
    { key: 'incidents', label: 'وقائع مثبتة', value: provenTotal,
      detail: provenTotal ? `${serious} خطيرة · ${medium} متوسطة · ${minor} بسيطة. الشكوى غير المثبتة لا تخفض النقاط` : 'لا وقائع مثبتة' },
    { key: 'anti_gaming', label: 'منع التلاعب', value: null,
      detail: 'النقاط المشتراة لا تدخل الثقة، وتكرار نفس الطرف له سقف في الخبرة والتقييم' },
  ];
  return {
    score, level, label, isNew, role,
    confidence: completed >= 25 && effectiveRatingsCount >= 10 ? 'high' : completed >= 10 ? 'medium' : 'low',
    completedOrders: completed, effectiveCompletedOrders: Math.round(effectiveCompleted * 100) / 100,
    distinctCounterparties: Number(stats.distinctCounterparties || 0),
    ratingsCount, effectiveRatingsCount: Math.round(effectiveRatingsCount * 100) / 100, adjustedRating: adjustedRating === null ? null : Math.round(adjustedRating * 100) / 100,
    badges, factors,
    probation: probationActive ? { active: true, until: probationUntil, restriction,
      reason: stats.trustRestrictionReason || null,
      limitedPurchaseEgp: restriction === 'limited_value' ? TRUST_LIMITED_PURCHASE_EGP : null } : { active: false, until: null, restriction: 'none' },
    explanation: isNew
      ? 'حساب جديد: لا توجد نقاط ثقة بعد حتى يكتمل 3 طلبات حقيقية.'
      : 'النقاط من طلبات مكتملة وتقييم وإلغاء ووقت وتحقق ووقائع مثبتة فقط؛ شراء نقاط التفاوض لا يرفعها.',
  };
}

function publicTrustStats(stats = {}) {
  return {
    completedOrders: Number(stats.completedOrders || 0),
    customerCompletedOrders: Number(stats.customerCompletedOrders || 0),
    roleCompletedOrders: Number(stats.roleCompletedOrders || 0),
    averageRating: Number(stats.ratingsCount || 0) >= RATING_DISPLAY_MIN_COUNT
      ? Number(stats.averageRating || 0) : null,
    ratingsCount: Number(stats.ratingsCount || 0),
    effectiveRatingsCount: Number(stats.effectiveRatingsCount ?? stats.ratingsCount ?? 0),
  };
}
function publicTrustProfile(trust = {}) {
  const badgeDetails = {
    new: 'لسه بيبني سجل طلبات حقيقي', identity_verified: 'تحقق مكتمل',
    phone_verified: 'تحقق مكتمل', experienced: 'خبرة موثقة بطلبات مكتملة',
    top_rated: 'تقييمات بعد طلبات مكتملة', on_time: 'التزام موثق بالوقت',
    reliable: 'سجل إلغاء منخفض', probation: 'متابعة إدارية مؤقتة',
  };
  const factorDetails = {
    completed: 'طلبات مكتملة فعلًا',
    rating: 'تقييمات بعد طلبات مكتملة، بمتوسط يمنع تضخيم العينات الصغيرة',
    cancellations: 'الإلغاء الذاتي داخل الحساب',
    punctuality: 'الالتزام بالوقت والمراحل الموثقة',
    verification: 'حالة التحقق دون بيانات خاصة',
    incidents: 'الوقائع المثبتة فقط؛ الشكوى غير المثبتة لا تخفض النقاط',
    anti_gaming: 'النقاط المشتراة لا تدخل الثقة، وتكرار نفس الطرف له سقف في الخبرة والتقييم',
  };
  const { effectiveCompletedOrders, distinctCounterparties, ...rest } = trust;
  const ratingsCount = Number(trust.ratingsCount || 0);
  return {
    ...rest,
    adjustedRating: ratingsCount >= RATING_DISPLAY_MIN_COUNT
      ? (trust.adjustedRating ?? null) : null,
    badges: (trust.badges || []).map((badge) => ({ ...badge, detail: badgeDetails[badge.key] || 'شارة من سجل حقيقي' })),
    factors: (trust.factors || []).map((factor) => ({
      ...factor,
      value: factor.key === 'rating' && ratingsCount < RATING_DISPLAY_MIN_COUNT
        ? null : ['completed', 'rating'].includes(factor.key) ? factor.value : null,
      detail: factor.key === 'rating' && ratingsCount > 0 && ratingsCount < RATING_DISPLAY_MIN_COUNT
        ? `${ratingsCount} تقييم ظاهر، والمتوسط يظهر بعد ${RATING_DISPLAY_MIN_COUNT} تقييمات`
        : factorDetails[factor.key] || 'عامل من سجل حقيقي',
    })),
    probation: {
      active: Boolean(trust.probation?.active), until: null, restriction: 'none',
      reason: null, limitedPurchaseEgp: null,
    },
  };
}

const ACTIVITY_RANK_LEVELS = {
  customer: [
    { key: 'start', label: 'بداية', min: 0, max: 2 },
    { key: 'active', label: 'نشيط', min: 3, max: 7 },
    { key: 'steady', label: 'مستمر', min: 8, max: 19 },
    { key: 'experienced', label: 'متمرس', min: 20, max: 49 },
    { key: 'distinguished', label: 'مميز', min: 50, max: null },
  ],
  captain: [
    { key: 'start', label: 'بداية', min: 0, max: 4 },
    { key: 'committed', label: 'ملتزم', min: 5, max: 19 },
    { key: 'professional', label: 'محترف', min: 20, max: 49 },
    { key: 'expert', label: 'خبير', min: 50, max: 99 },
    { key: 'elite', label: 'نخبة', min: 100, max: null },
  ],
};

function activityRank(stats = {}, role = 'customer', now = new Date()) {
  const rankRole = role === 'captain' ? 'captain' : 'customer';
  const levels = ACTIVITY_RANK_LEVELS[rankRole];
  const completedOrders = Math.max(0, Math.floor(Number(stats.roleCompletedOrders ?? stats.completedOrders ?? 0)));
  // Same anti-gaming weight as trust: first 3 orders with one counterparty count
  // fully, later repeats count 0.25. Raw completed count is still shown.
  const weightedOrders = Math.max(0, Math.min(completedOrders,
    Number(stats.effectiveCompletedOrders ?? completedOrders)));
  const levelIndex = levels.reduce((found, level, index) => weightedOrders >= level.min ? index : found, 0);
  const level = levels[levelIndex];
  const nextLevel = levels[levelIndex + 1] || null;
  const progressPercent = nextLevel
    ? Math.max(0, Math.min(100, Math.round(((weightedOrders - level.min) / (nextLevel.min - level.min)) * 100)))
    : 100;
  const recentCompletedOrders90d = Math.max(0, Math.floor(Number(stats.recentCompletedOrders90d || 0)));
  const lastCompletedAt = stats.lastCompletedAt || null;
  const recentByDate = lastCompletedAt
    ? (now.getTime() - new Date(lastCompletedAt).getTime()) <= 90 * 86400000
    : recentCompletedOrders90d > 0;
  const activeLast90Days = recentCompletedOrders90d > 0 || recentByDate;
  return {
    role: rankRole,
    level: level.key, label: level.label, levelIndex, levels,
    completedOrders,
    weightedOrders: Math.round(weightedOrders * 100) / 100,
    distinctCounterparties: Number(stats.distinctCounterparties || 0),
    nextLevel: nextLevel ? { key: nextLevel.key, label: nextLevel.label, min: nextLevel.min } : null,
    ordersToNextLevel: nextLevel ? Math.max(0, Math.ceil(nextLevel.min - weightedOrders)) : 0,
    progressPercent,
    retained: true,
    recentCompletedOrders90d,
    lastCompletedAt,
    activityBadge: activeLast90Days
      ? { key: 'active_90d', label: 'نشط آخر 90 يوم', detail: `${recentCompletedOrders90d} طلب مكتمل في آخر 90 يوم` }
      : null,
    purchasable: false,
    affectsFare: false, affectsFees: false, affectsPriority: false, affectsTrust: false,
    explanation: 'مستوى النشاط من طلبات حقيقية مكتملة فقط، ويبقى محفوظًا. تكرار نفس الطرف بعد أول 3 طلبات له وزن أقل. لا يُشترى ولا يؤثر في الأجرة أو الرسوم أو الأولوية أو الثقة.',
  };
}

function captainScore(stats = {}) {
  const completed = Number(stats.completedOrders || 0);
  if (completed < RANKING_MIN_COMPLETED) return null;
  return trustProfile({ ...stats, roleCompletedOrders: completed }, 'captain').score;
}

// Captain ranking is a record, never a paid placement: no subscription,
// featured flag, point purchase or fare can move a captain. Eligibility
// stays at 50 effective completed orders (Instinct's proposed 20 was
// rejected); ties resolve by a fixed, disclosed order so two refreshes of
// the same data cannot flip captains.
function compareCaptainRanking(a = {}, b = {}) {
  const value = (captain, read) => {
    const number = Number(read(captain));
    return Number.isFinite(number) ? number : -Infinity;
  };
  const descending = [
    (captain) => captain.rankingScore ?? captain.trust?.score,
    (captain) => captain.effectiveCompletedOrders ?? captain.activityRank?.weightedOrders
      ?? captain.trust?.effectiveCompletedOrders,
    (captain) => captain.trust?.adjustedRating ?? captain.stats?.adjustedRating
      ?? captain.stats?.averageRating,
    (captain) => captain.stats?.effectiveRatingsCount ?? captain.trust?.effectiveRatingsCount
      ?? captain.stats?.ratingsCount ?? captain.trust?.ratingsCount,
    (captain) => captain.stats?.completedOrders ?? captain.trust?.completedOrders,
  ];
  for (const read of descending) {
    const difference = value(b, read) - value(a, read);
    if (difference) return difference;
  }
  const nameA = publicOfferCaptainName(a.name);
  const nameB = publicOfferCaptainName(b.name);
  if (nameA !== nameB) return nameA < nameB ? -1 : 1;
  const idA = String(a.id || '');
  const idB = String(b.id || '');
  return idA === idB ? 0 : (idA < idB ? -1 : 1);
}

// Whitelist, not blacklist: the public ranking row carries only what the
// card shows. Phone, email, plate, address, earnings, balances,
// capabilities, notification preferences and account metadata never leave
// through this endpoint, whatever publicUser grows later.
function publicCaptainRanking(captain = {}) {
  const stats = captain.stats || {};
  const trust = captain.trust || {};
  return {
    id: String(captain.id || ''),
    name: publicOfferCaptainName(captain.name),
    stats: {
      completedOrders: Number(stats.completedOrders || 0),
      averageRating: Number(stats.ratingsCount || 0) >= RATING_DISPLAY_MIN_COUNT
        ? Number(stats.averageRating || 0) : null,
      ratingsCount: Number(stats.ratingsCount || 0),
    },
    trust: {
      score: trust.score ?? captain.rankingScore ?? null,
      label: String(trust.label || ''),
      ratingsCount: Number(trust.ratingsCount ?? stats.ratingsCount ?? 0),
      adjustedRating: Number(trust.ratingsCount ?? stats.ratingsCount ?? 0) >= RATING_DISPLAY_MIN_COUNT
        ? (trust.adjustedRating ?? null) : null,
      badges: (Array.isArray(trust.badges) ? trust.badges : [])
        .map((badge) => ({ key: String(badge?.key || ''), label: String(badge?.label || '') })),
    },
    rankingScore: captain.rankingScore ?? trust.score ?? null,
    rankingEligible: Boolean(captain.rankingEligible),
  };
}

function publicCustomerRanking(customer = {}) {
  const stats = customer.stats || {};
  const trust = customer.trust || {};
  const activity = customer.activityRank || {};
  return {
    id: String(customer.id || ''),
    name: publicOfferCaptainName(customer.name),
    stats: {
      completedOrders: Number(stats.completedOrders ?? stats.customerCompletedOrders ?? 0),
      customerCompletedOrders: Number(stats.customerCompletedOrders ?? stats.completedOrders ?? 0),
      averageRating: Number(stats.ratingsCount || 0) >= RATING_DISPLAY_MIN_COUNT
        ? Number(stats.averageRating || 0) : null,
      ratingsCount: Number(stats.ratingsCount || 0),
    },
    trust: {
      score: trust.score ?? customer.rankingScore ?? null,
      label: String(trust.label || ''),
      ratingsCount: Number(trust.ratingsCount ?? stats.ratingsCount ?? 0),
      adjustedRating: Number(trust.ratingsCount ?? stats.ratingsCount ?? 0) >= RATING_DISPLAY_MIN_COUNT
        ? (trust.adjustedRating ?? null) : null,
      badges: (Array.isArray(trust.badges) ? trust.badges : [])
        .map((badge) => ({ key: String(badge?.key || ''), label: String(badge?.label || '') })),
    },
    activityRank: {
      level: String(activity.level || ''),
      label: String(activity.label || ''),
      completedOrders: Number(activity.completedOrders || 0),
    },
    rankingScore: customer.rankingScore ?? trust.score ?? null,
  };
}

function customerScore(stats = {}) {
  const completed = Number(stats.roleCompletedOrders ?? stats.customerCompletedOrders ?? stats.completedOrders ?? 0);
  return trustProfile({ ...stats, roleCompletedOrders: completed }, 'customer').score ?? 0;
}

// Notification governance (Instinct proposal, inspected): account/security/
// financial and critical order notifications are essential and can never be
// quieted, batched, capped or switched off. Routine updates for the same
// order are coalesced and capped per recipient so offer/stage bursts cannot
// spam the device; the in-app notification is always kept. Support push has
// its own switch and the same one-minute coalescing.
// Rewards and marketing are non-essential: marketing is opt-in (off by
// default), both respect quiet hours (21:00-09:00 Africa/Cairo), a 15-minute
// batch window and a daily cap. The in-app notification is always kept;
// only the device push is deferred/batched/suppressed. There is no
// nearby-order push: captains are never alerted by proximity, range or
// availability, and no live location is used to order or target orders.
const NOTIFICATION_CATEGORIES = ['orders', 'support', 'account', 'rewards', 'marketing'];
const NOTIFICATION_ESSENTIAL_CATEGORIES = ['orders', 'account'];
const NOTIFICATION_QUIET_START_HOUR = 21;
const NOTIFICATION_QUIET_END_HOUR = 9;
const NOTIFICATION_BATCH_MINUTES = 15;
const NOTIFICATION_DAILY_NONESSENTIAL_CAP = 6;
const NOTIFICATION_ORDER_COALESCE_SECONDS = 60;
const NOTIFICATION_ORDER_PUSH_CAP = 20;
const NOTIFICATION_SUPPORT_COALESCE_SECONDS = 60;
const NOTIFICATION_CRITICAL_ORDER_TITLES = [
  'اكتمل الطلب', 'اتلغى الطلب', 'اتفتح نزاع على طلبك', 'كود التأكيد اتقفل',
  'مراجعة دعم على التسليم', 'موافقة مطلوبة قبل الشراء', 'تم اختيارك لتنفيذ طلب',
  'اتعينت على طلب من خدمة العملاء', 'الكابتن وصل',
];
const DEFAULT_NOTIFICATION_PREFERENCES = { support: true, rewards: true, marketing: false, quietHours: true };

function normalizeNotificationPreferences(value) {
  let parsed = value;
  if (typeof value === 'string') {
    try { parsed = JSON.parse(value); } catch { parsed = null; }
  }
  const source = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  const preferences = { ...DEFAULT_NOTIFICATION_PREFERENCES };
  for (const key of Object.keys(DEFAULT_NOTIFICATION_PREFERENCES)) {
    if (typeof source[key] === 'boolean') preferences[key] = source[key];
  }
  return preferences;
}

function validateNotificationPreferencesInput(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, code: 'notification_preferences_invalid' };
  }
  const patch = {};
  for (const [key, item] of Object.entries(value)) {
    if (!Object.prototype.hasOwnProperty.call(DEFAULT_NOTIFICATION_PREFERENCES, key)
      || typeof item !== 'boolean') {
      return { ok: false, code: 'notification_preferences_invalid' };
    }
    patch[key] = item;
  }
  return { ok: true, patch };
}

function notificationCategory(title, orderId) {
  const text = String(title || '');
  // Critical order events stay essential even when their wording mentions
  // support. Otherwise an explicit support/reward/marketing title keeps
  // its own preference, quiet-hours and channel rules even when linked
  // to an order; attaching an orderId must not turn a promo/reward/support
  // alert into an ungoverned essential order push.
  if (NOTIFICATION_CRITICAL_ORDER_TITLES.includes(text)) return 'orders';
  if (/عرض خاص|عرض تسويقي|رسالة تسويقية/.test(text)) return 'marketing';
  if (/كوبون|مكافأة دعوة|إعفاء من رسوم|إعفاء رسوم|رصيد أجرة/.test(text)) return 'rewards';
  if (/خدمة العملاء|محادثة دعم|رد من خدمة|دعم انجوبيا/.test(text)) return 'support';
  if (orderId) return 'orders';
  return 'account';
}

function cairoWallParts(date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type) => Number(parts.find((part) => part.type === type)?.value || 0);
  return { year: get('year'), month: get('month'), day: get('day'),
    hour: get('hour') % 24, minute: get('minute'), second: get('second') };
}

function cairoWallToUtc(year, month, day, hour) {
  let guess = Date.UTC(year, month - 1, day, hour, 0, 0);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const wall = cairoWallParts(new Date(guess));
    const wallAsUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second);
    const target = Date.UTC(year, month - 1, day, hour, 0, 0);
    if (wallAsUtc === target) break;
    guess += target - wallAsUtc;
  }
  return new Date(guess);
}

function notificationQuietEndsAt(now = new Date()) {
  const current = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(current.getTime())) return null;
  const wall = cairoWallParts(current);
  if (wall.hour >= NOTIFICATION_QUIET_START_HOUR) {
    const next = new Date(Date.UTC(wall.year, wall.month - 1, wall.day + 1));
    return cairoWallToUtc(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(),
      NOTIFICATION_QUIET_END_HOUR).toISOString();
  }
  if (wall.hour < NOTIFICATION_QUIET_END_HOUR) {
    return cairoWallToUtc(wall.year, wall.month, wall.day, NOTIFICATION_QUIET_END_HOUR).toISOString();
  }
  return null;
}

function cairoDayStartUtc(now = new Date()) {
  const current = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(current.getTime())) return null;
  const wall = cairoWallParts(current);
  return cairoWallToUtc(wall.year, wall.month, wall.day, 0).toISOString();
}

function notificationPushDecision(input = {}) {
  const category = NOTIFICATION_CATEGORIES.includes(input.category) ? input.category : 'account';
  const preferences = normalizeNotificationPreferences(input.preferences);
  const now = input.now instanceof Date ? input.now : new Date(input.now || Date.now());
  if (category === 'orders') {
    const critical = input.critical === true
      || NOTIFICATION_CRITICAL_ORDER_TITLES.includes(String(input.title || ''));
    if (critical) return { category, action: 'send', reason: 'essential_critical', deferUntil: null };
    if (Number(input.orderPushCount || 0) >= NOTIFICATION_ORDER_PUSH_CAP) {
      return { category, action: 'suppress', reason: 'order_cap', deferUntil: null };
    }
    const recentOrder = input.recentOrderPushAt ? new Date(input.recentOrderPushAt).getTime() : NaN;
    const orderAgeMs = now.getTime() - recentOrder;
    if (Number.isFinite(recentOrder) && orderAgeMs >= 0
      && orderAgeMs < NOTIFICATION_ORDER_COALESCE_SECONDS * 1000) {
      return { category, action: 'batch', reason: 'order_coalesce', deferUntil: null };
    }
    return { category, action: 'send', reason: 'essential', deferUntil: null };
  }
  if (category === 'account') {
    return { category, action: 'send', reason: 'essential', deferUntil: null };
  }
  if (category === 'support') {
    if (!preferences.support) {
      return { category, action: 'suppress', reason: 'opt_out', deferUntil: null };
    }
    const recentSupport = input.recentSupportPushAt
      ? new Date(input.recentSupportPushAt).getTime() : NaN;
    const supportAgeMs = now.getTime() - recentSupport;
    if (Number.isFinite(recentSupport) && supportAgeMs >= 0
      && supportAgeMs < NOTIFICATION_SUPPORT_COALESCE_SECONDS * 1000) {
      return { category, action: 'batch', reason: 'support_coalesce', deferUntil: null };
    }
    return { category, action: 'send', reason: 'support', deferUntil: null };
  }
  if (!preferences[category]) {
    return { category, action: 'suppress', reason: 'opt_out', deferUntil: null };
  }
  const quietEndsAt = preferences.quietHours ? notificationQuietEndsAt(now) : null;
  if (quietEndsAt) {
    return { category, action: 'defer', reason: 'quiet_hours', deferUntil: quietEndsAt };
  }
  if (Number(input.todayNonEssentialCount || 0) >= NOTIFICATION_DAILY_NONESSENTIAL_CAP) {
    return { category, action: 'suppress', reason: 'daily_cap', deferUntil: null };
  }
  const recent = input.recentNonEssentialAt ? new Date(input.recentNonEssentialAt).getTime() : NaN;
  const ageMs = now.getTime() - recent;
  if (Number.isFinite(recent) && ageMs >= 0 && ageMs < NOTIFICATION_BATCH_MINUTES * 60000) {
    return { category, action: 'batch', reason: 'batch_window', deferUntil: null };
  }
  return { category, action: 'send', reason: 'nonessential', deferUntil: null };
}

// Account sections are decided by the server from the effective role, not
// guessed by the client from a cached role string. The client only groups
// and labels the sections it is given; an unknown role gets no account
// sections at all. Staff never receive customer/captain-only sections
// (coupons, referral, earnings) in a staff mode, but downloading or
// deleting one's OWN account is a right of the account, not of a role:
// exportData stays available in every mode so a staff-only account (or
// the owner in a staff mode) is never stranded without a deletion path.
function accountSectionsForRole(role) {
  const common = ['support', 'notifications', 'sessions', 'helpPolicies', 'theme', 'logout'];
  if (role === 'customer') {
    return ['profileData', 'profileAddresses', 'profilePassengers', ...common.slice(0, 3),
      'myComplaints', 'myTrust', 'coupons', 'helpPolicies', 'exportData', 'theme', 'logout'];
  }
  if (role === 'captain') {
    return ['profileData', 'referral', 'coupons', 'points', 'notifications', 'support',
      'sessions', 'myComplaints', 'myTrust', 'helpPolicies', 'exportData', 'theme', 'logout'];
  }
  if (['support', 'admin', 'developer'].includes(role)) {
    return ['admin', 'support', 'notifications', 'sessions', 'helpPolicies', 'exportData', 'theme', 'logout'];
  }
  return [];
}

// Display masking only: the full number stays available to its owner in
// the editable profile form and to authorized staff, but account headers
// and cached profile data never need to show or store it whole.
function maskPhone(phone) {
  const raw = String(phone || '').trim();
  if (!raw || raw.startsWith('google:') || raw.startsWith('deleted:')) return '';
  const latin = raw.replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 1632))
    .replace(/[\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) - 1776));
  let digits = latin.replace(/\D/g, '');
  if (digits.startsWith('0020')) digits = digits.slice(4);
  else if (digits.startsWith('20') && digits.length === 12) digits = digits.slice(2);
  if (digits.length === 10 && digits.startsWith('1')) digits = `0${digits}`;
  if (digits.length < 7) return '';
  return `${digits.slice(0, 3)}${'\u2022'.repeat(Math.max(4, digits.length - 5))}${digits.slice(-2)}`;
}


// Privacy boundary for audit/ledger metadata. Storage keeps operational
// facts needed for accountability and idempotency matching, but never
// direct identifiers, bearer values, payment references, filenames, or
// document fingerprints. Free text that has a real operational purpose
// (a staff reason / manager note) is pattern-redacted and capped; names
// or addresses typed into prose cannot be detected reliably, so export
// mode is stricter and drops free text and other-party/staff identifiers.
const METADATA_DROP_KEYS = new Set([
  'password', 'passwordhash', 'token', 'accesstoken', 'refreshtoken',
  'pushtoken', 'devicetoken', 'secret', 'authorization', 'cookie',
  'session', 'sessionid', 'sessiontokenhash', 'tokenhash', 'codehash',
  'codesalt', 'codeciphertext', 'deliverycode', 'couponcode', 'code', 'coupon',
  'phone', 'phonee164', 'phonenumber', 'passengerphone', 'recipientphone',
  'email', 'address', 'pickupaddress', 'dropoffaddress', 'name',
  'customername', 'captainname', 'username', 'passengername',
  'recipientname', 'plate', 'vehicleplate', 'nationalid', 'filename',
  'sha256', 'fingerprint', 'creationfingerprint', 'checkoutid',
  'providercheckoutid', 'checkouturl', 'transferreference',
  'paymentreference', 'providermessageid', 'idempotencykey', 'cursor', 'nextcursor',
]);
const METADATA_EXPORT_DROP_KEYS = new Set([
  ...METADATA_DROP_KEYS,
  'reason', 'managernote', 'note', 'reviewnote', 'title', 'subject',
  'details', 'body', 'message', 'comment', 'search', 'query', 'filters',
  'filter', 'input', 'before', 'after', 'substitute', 'substitutetext',
  'by', 'actorid', 'userid', 'captainid', 'customerid', 'ownerid',
  'assigneeid', 'assignedto', 'reviewedby', 'createdby', 'referredby',
  'executorid', 'staffid', 'adminid', 'supportid', 'managerid',
  'referrerid', 'referredid', 'reporterid', 'againstid', 'idempotencykeyhash',
  'reversesreference', 'reference', 'cursor', 'nextcursor',
]);
function redactMetadataText(value) {
  return String(value)
    .replace(/https?:\/\/\S+/gi, '[redacted-url]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted-email]')
    .replace(/(?:\+?20|0020)?[\s-]?1[0125](?:[\s-]?\d){8}\b/g, '[redacted-phone]')
    .replace(/\b(?:\d[\s-]?){12,19}\b/g, '[redacted-number]')
    .replace(/\bBearer\s+\S+/gi, 'Bearer [redacted]')
    .slice(0, 500);
}
function sanitizeMetadata(value, options = {}) {
  const forExport = options?.forExport === true;
  const drop = forExport ? METADATA_EXPORT_DROP_KEYS : METADATA_DROP_KEYS;
  // Operational identifiers/hashes are not prose: pattern redaction
  // would corrupt a hex hash containing a long digit run and break
  // reversal/idempotency matching.
  const safeIdKeys = new Set(['idempotencykeyhash', 'reversesreference',
    'reversesentryid', 'by', 'userid', 'captainid', 'customerid',
    'actorid', 'executorid', 'orderid', 'entityid']);
  const clean = (item, depth, key = '') => {
    if (item === null || typeof item === 'boolean') return item;
    if (typeof item === 'number') return Number.isFinite(item) ? item : null;
    if (typeof item === 'string') {
      return safeIdKeys.has(key) ? item.slice(0, 200) : redactMetadataText(item);
    }
    if (Array.isArray(item)) {
      if (depth >= 6) return [];
      return item.slice(0, 50).map((entry) => clean(entry, depth + 1));
    }
    if (item && typeof item === 'object') {
      if (depth >= 6) return {};
      const out = {};
      for (const [key, entry] of Object.entries(item).slice(0, 100)) {
        const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, '');
        if (drop.has(normalized) || entry === undefined) continue;
        out[key] = clean(entry, depth + 1, normalized);
      }
      return out;
    }
    return null;
  };
  const cleaned = clean(value && typeof value === 'object' ? value : {}, 0);
  return cleaned && typeof cleaned === 'object' && !Array.isArray(cleaned) ? cleaned : {};
}

// Container-level image metadata stripping without a decoder dependency.
// JPEG APPn/COM segments, PNG ancillary metadata chunks, and WebP
// EXIF/XMP/ICC chunks are removed before storage; image-coded data is
// copied byte-for-byte. This removes EXIF/GPS/XMP/text metadata, but it
// is not a decode/re-encode: pixel content itself is unchanged, and a
// JPEG that relied on EXIF orientation will display in stored-pixel
// orientation. Returns null for a malformed container (fail closed).
function sanitizeRasterImageBytes(input, mimeType) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input || []);
  const concat = (parts) => {
    const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let offset = 0;
    for (const part of parts) { out.set(part, offset); offset += part.length; }
    return out;
  };
  if (mimeType === 'image/jpeg') {
    if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8
      || bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) return null;
    const parts = [bytes.subarray(0, 2)];
    let offset = 2;
    while (offset < bytes.length) {
      if (bytes[offset] !== 0xff) return null;
      let markerAt = offset + 1;
      while (markerAt < bytes.length && bytes[markerAt] === 0xff) markerAt += 1;
      if (markerAt >= bytes.length) return null;
      const marker = bytes[markerAt];
      if (marker === 0xd9) {
        if (markerAt !== bytes.length - 1) return null;
        parts.push(bytes.subarray(offset));
        return concat(parts);
      }
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
        parts.push(bytes.subarray(offset, markerAt + 1));
        offset = markerAt + 1;
        continue;
      }
      if (markerAt + 3 > bytes.length) return null;
      const length = (bytes[markerAt + 1] << 8) | bytes[markerAt + 2];
      if (length < 2 || markerAt + 1 + length > bytes.length) return null;
      const segmentEnd = markerAt + 1 + length;
      const payload = bytes.subarray(markerAt + 3, segmentEnd);
      const startsWith = (text) => payload.length >= text.length
        && [...text].every((ch, i) => payload[i] === ch.charCodeAt(0));
      // APP0 JFIF and APP14 Adobe carry coding/colour-transform facts,
      // not identity metadata; every other APPn (EXIF/XMP/ICC/MPF/etc.)
      // and COM comment is dropped.
      const keep = marker === 0xda
        || (marker === 0xe0 && startsWith('JFIF\0'))
        || (marker === 0xee && startsWith('Adobe'));
      if (marker >= 0xe0 && marker <= 0xef || marker === 0xfe) {
        if (keep) parts.push(bytes.subarray(offset, segmentEnd));
      } else {
        parts.push(bytes.subarray(offset, segmentEnd));
      }
      offset = segmentEnd;
      if (marker === 0xda) {
        // Entropy-coded scan data: FF00 is a stuffed data byte and
        // FFD0-D7 are restart markers; any other FFxx ends the scan and
        // re-enters the segment loop (progressive JPEGs carry several
        // scans, and APPn/COM between scans is stripped like the rest).
        // Copying blindly to a final FFD9 would let a trailing/polyglot
        // payload hide inside the scan before a forged EOI.
        let scan = offset;
        while (scan < bytes.length) {
          if (bytes[scan] !== 0xff) { scan += 1; continue; }
          let next = scan + 1;
          while (next < bytes.length && bytes[next] === 0xff) next += 1;
          if (next >= bytes.length) return null;
          const code = bytes[next];
          if (code === 0x00 || (code >= 0xd0 && code <= 0xd7)) { scan = next + 1; continue; }
          break;
        }
        if (scan >= bytes.length) return null;
        parts.push(bytes.subarray(offset, scan));
        offset = scan;
      }
    }
    return null;
  }
  if (mimeType === 'image/png') {
    const signature = [137, 80, 78, 71, 13, 10, 26, 10];
    if (bytes.length < 45 || !signature.every((v, i) => bytes[i] === v)) return null;
    // Allowlist, not denylist: only structural/colour chunks survive;
    // eXIf/tEXt/iTXt/zTXt/tIME/iCCP and any future metadata chunk drop.
    const keepChunks = new Set(['IHDR', 'PLTE', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'sBIT', 'IDAT', 'IEND']);
    const parts = [bytes.subarray(0, 8)];
    let offset = 8;
    let sawIhdr = false;
    let sawIdat = false;
    let sawIend = false;
    while (offset + 12 <= bytes.length) {
      const length = ((bytes[offset] << 24) >>> 0) + (bytes[offset + 1] << 16)
        + (bytes[offset + 2] << 8) + bytes[offset + 3];
      const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
      const end = offset + 12 + length;
      if (end > bytes.length) return null;
      if (!/^[A-Za-z]{4}$/.test(type)) return null;
      if (!sawIhdr && type !== 'IHDR') return null;
      if (type === 'IHDR') { if (sawIhdr || length !== 13) return null; sawIhdr = true; }
      if (type === 'IDAT') sawIdat = true;
      if (type === 'IEND' && length !== 0) return null;
      if (keepChunks.has(type)) parts.push(bytes.subarray(offset, end));
      offset = end;
      if (type === 'IEND') { sawIend = true; break; }
    }
    if (!sawIhdr || !sawIdat || !sawIend || offset !== bytes.length) return null;
    return concat(parts);
  }
  if (mimeType === 'image/webp') {
    if (bytes.length < 21
      || String.fromCharCode(...bytes.subarray(0, 4)) !== 'RIFF'
      || String.fromCharCode(...bytes.subarray(8, 12)) !== 'WEBP') return null;
    const riffSize = (bytes[4] | (bytes[5] << 8) | (bytes[6] << 16) | (bytes[7] << 24)) >>> 0;
    if (riffSize + 8 !== bytes.length) return null;
    const keepChunks = new Set(['VP8 ', 'VP8L', 'VP8X', 'ANIM', 'ANMF', 'ALPH']);
    const chunks = [];
    let offset = 12;
    let sawImage = false;
    while (offset + 8 <= bytes.length) {
      const type = String.fromCharCode(...bytes.subarray(offset, offset + 4));
      const length = (bytes[offset + 4] | (bytes[offset + 5] << 8)
        | (bytes[offset + 6] << 16) | (bytes[offset + 7] << 24)) >>> 0;
      const end = offset + 8 + length + (length % 2);
      if (end > bytes.length) return null;
      if (['VP8 ', 'VP8L', 'VP8X', 'ANIM', 'ANMF'].includes(type)) sawImage = true;
      if (keepChunks.has(type)) {
        const chunk = new Uint8Array(bytes.subarray(offset, end));
        if (type === 'VP8X' && chunk.length >= 18) {
          // Clear ICC (0x20), EXIF (0x08), and XMP (0x04) feature flags.
          chunk[8] &= ~(0x20 | 0x08 | 0x04);
        }
        chunks.push(chunk);
      }
      offset = end;
    }
    if (!sawImage || offset !== bytes.length) return null;
    const body = concat([bytes.subarray(8, 12), ...chunks]);
    const out = new Uint8Array(8 + body.length);
    out.set(bytes.subarray(0, 4), 0);
    const size = body.length;
    out[4] = size & 0xff; out[5] = (size >> 8) & 0xff;
    out[6] = (size >> 16) & 0xff; out[7] = (size >> 24) & 0xff;
    out.set(body, 8);
    return out;
  }
  return null;
}

// Export completeness is scoped, never a claim that literally every
// byte held about a person is included: collections below are complete
// (all pages), while secrets, other people's data, document/invoice
// image bytes, and internal staff material are excluded by design.
const EXPORT_DATA_DICTIONARY = {
  account: 'بيانات الحساب الحالية كما تظهر لصاحبه',
  balances: 'أرصدة الإعفاء ورصيد الأجرة ونقاط التفاوض الحالية',
  consentRecords: 'موافقات الخصوصية والشروط ودليل الكابتن',
  orders: 'طلبات صاحب الحساب مع إخفاء بيانات الطرف الآخر',
  offers: 'عروض الكابتن صاحب الحساب',
  complaints: 'شكاوى صاحب الحساب أو ضده مع اتجاه الشكوى فقط',
  ratings: 'تقييمات صاحب الحساب الظاهرة وفق قاعدة الإخفاء المؤقت',
  trustIncidents: 'وقائع الثقة المسجلة على صاحب الحساب أو ببلاغه',
  notifications: 'إشعارات داخل التطبيق لصاحب الحساب',
  savedPassengers: 'الركاب المحفوظون لدى صاحب الحساب',
  savedAddresses: 'العناوين المحفوظة لدى صاحب الحساب',
  ledger: 'قيود صاحب الحساب المالية مع بيانات وصفية منقاة',
  couponRedemptions: 'استخدامات الكوبونات ومكافآتها',
  captainDocuments: 'بيانات مستندات الكابتن الوصفية فقط دون الصور أو اسم الملف أو البصمة',
  authIdentities: 'مزود تسجيل الدخول والبريد المرتبط',
  sessions: 'تواريخ إنشاء وانتهاء الجلسات فقط',
  pointPurchases: 'مشتريات نقاط التفاوض دون مراجع دفع أو روابط دفع',
  negotiationUsage: 'استخدام التفاوض اليومي',
  negotiationPointUses: 'استخدامات نقاط التفاوض المدفوعة والمجانية',
  referralRewards: 'مكافآت الإحالة باتجاهها فقط دون هوية الطرف الآخر',
  safetyViolations: 'مخالفات السلامة المسجلة على الكابتن',
  fraudFlags: 'علامات مراجعة الاحتيال المسجلة على صاحب الحساب',
  deliveryConfirmationCodes: 'حالة أكواد تأكيد التسليم فقط دون القيمة أو البصمة',
  pushDevices: 'بيانات أجهزة الإشعار الوصفية دون رمز الجهاز',
  notificationDeliveries: 'حالة تسليم الإشعارات دون معرف مزود أو رمز جهاز',
  supportThreads: 'محادثات دعم صاحب الحساب ورسائلها العامة',
  supportMessagesSent: 'رسائل الدعم التي أرسلها صاحب الحساب كموظف إن وجدت',
  auditLog: 'أحداث تدقيق صاحب الحساب مع بيانات وصفية منقاة',
};
const EXPORT_EXCLUDED_DETAILS = [
  { category: 'counterparty_personal_data', reason: 'بيانات أشخاص آخرين لا تخص صاحب الحساب' },
  { category: 'document_and_invoice_images', reason: 'صور المستندات والفواتير لا تُصدّر؛ البيانات الوصفية فقط' },
  { category: 'passwords_and_tokens', reason: 'كلمات المرور ورموز الجلسات والإشعارات أسرار مصادقة' },
  { category: 'delivery_code_secrets', reason: 'قيم أكواد التسليم وبصماتها ومفاتيحها لا تُصدّر' },
  { category: 'payment_references', reason: 'مراجع التحويل وروابط الدفع ومعرفات المزود لا تُصدّر' },
  { category: 'internal_support_notes', reason: 'ملاحظات داخلية كتبها موظفون آخرون' },
  { category: 'staff_and_owner_identities', reason: 'هويات الموظفين وأصحاب محادثات الدعم الآخرين' },
  { category: 'free_text_audit_ledger_metadata', reason: 'أسباب وملاحظات حرة داخل البيانات الوصفية للتدقيق والقيود لا تُصدّر' },
  { category: 'document_filename_and_fingerprint', reason: 'اسم ملف المستند وبصمته لا يُصدّران' },
];
function exportCompletenessMeta(counts, pageSize, capState = null) {
  // C-20: export is capped per collection and in total. When a cap is
  // hit the export says so (complete=false, truncated=true) instead of
  // silently presenting a partial file as complete.
  const truncated = Boolean(capState && capState.truncated);
  return {
    complete: !truncated,
    completeWithinIncludedCollections: !truncated,
    truncated,
    maxRowsPerCollection: capState ? capState.maxRowsPerCollection : null,
    maxTotalRows: capState ? capState.maxTotalRows : null,
    totalRows: capState ? capState.totalRows : null,
    pageSize,
    counts,
    includedCollections: Object.keys(EXPORT_DATA_DICTIONARY),
    dataDictionary: EXPORT_DATA_DICTIONARY,
    excluded: EXPORT_EXCLUDED_DETAILS.map((item) => item.category),
    excludedDetails: EXPORT_EXCLUDED_DETAILS,
    completenessNote: 'الاكتمال يعني كل الصفحات داخل المجموعات المدرجة فقط، وليس الأسرار أو بيانات أشخاص آخرين أو صور المستندات والفواتير أو المواد الداخلية المستبعدة صراحة.',
  };
}

module.exports = {
  MIN_CAPTAIN_FARE, MAX_MONEY_EGP, MAX_FARE_EGP, MAX_PURCHASE_EGP, MAX_PROMISED_MINUTES,
  FREE_NEGOTIATIONS_PER_DAY,
  EXTRA_NEGOTIATION_PRICE,
  REFERRAL_EXEMPT_ORDERS,
  RANKING_MIN_COMPLETED, OFFER_TTL_MINUTES,
  offerExpiresAt, isOfferExpired, publicOfferCaptainName,
  OFFER_OPEN_STATUSES, OFFER_TAKEN_STATUSES, offerUnavailableReason,
  RIDE_VEHICLE_CAPACITY,
  WASLNY_SAFETY_REASON, LEGAL_DOCUMENTS, COMPLAINT_SLA_HOURS, INCIDENT_SWITCHES, incidentSwitchState, GENERAL_SETTINGS_CATALOG, generalSettingsView, validateGeneralSettingValue, CAPTAIN_DOCUMENT_TYPES, CAPTAIN_OPTIONAL_DOCUMENT_TYPES, CAPTAIN_ALL_DOCUMENT_TYPES, CAPTAIN_LEGACY_DOCUMENT_TYPES, CAPTAIN_LEGACY_DOCUMENT_ALIASES, PROFILE_PHOTO_VISIBILITIES, validateProfilePresentationInput,
  TRUST_NEW_COMPLETED, TRUST_LIMITED_PURCHASE_EGP, TRUST_INCIDENT_TYPES, TRUST_SEVERITIES,
  RATING_WINDOW_DAYS, RATING_COMMENT_MAX_LENGTH, RATING_TAGS_MAX, RATING_ALLOWED_TAGS, RATING_DISPLAY_MIN_COUNT,
  ratingDeadline, isRatingRevealed, validateRatingInput, filterRatingComment, RATING_COMMENT_BLOCKED,
  normalizeArabicSearch, arabicSearchSql,
  DEFAULT_FEE_TIERS,
  ORDER_STATUSES, orderStageLabel, CUSTOMER_DECISION_STATUSES, PARTY_CANCELLABLE_STATUSES, CAPTAIN_REOPEN_STATUSES, DISPUTABLE_STATUSES, orderTransitionAllowed, ADMIN_REASSIGNABLE_STATUSES, ADMIN_CANCELLABLE_STATUSES, adminOrderActionAllowed,
  cairoDateKey,
  cairoEarningsPeriods, cairoMonthRange, accountingDateRange, cairoPeriodBuckets,
  money,
  validateOrderInput, purchaseApprovalDecision,
  validatePin,
  validateSavedAddress, collapseSpaces, normalizeContactPhone,
  feeForFare, feeTierUnavailableMessage,
  CUSTOMER_FEE_FREE_UNDER_EGP, CUSTOMER_FEE_FLAT_EGP, CUSTOMER_FEE_FLAT_UP_TO_EGP,
  CUSTOMER_FEE_RATE_ABOVE, CAPTAIN_DEBT_LIMIT_EGP, CAPTAIN_DEBT_BLOCKED_MESSAGE,
  customerFeeForBase, customerFeeBase, customerFeeEstimate, captainDebtState,
  CUSTOMER_FREE_FEE_ORDERS, customerFeeForOrder,
  CAPTAIN_DAILY_FREE_FEE_ORDERS, captainDailyFreeFeeState,
  haversineKm,
  approximateArea,
  captainScore, compareCaptainRanking, publicCaptainRanking, publicCustomerRanking,
  customerScore,
  trustProfile, publicTrustProfile, publicTrustStats,
  ACTIVITY_RANK_LEVELS,
  activityRank,
  trustIncidentClassification,
  trustProbationPolicy,
  NOTIFICATION_CATEGORIES, NOTIFICATION_ESSENTIAL_CATEGORIES,
  NOTIFICATION_QUIET_START_HOUR, NOTIFICATION_QUIET_END_HOUR,
  NOTIFICATION_BATCH_MINUTES, NOTIFICATION_DAILY_NONESSENTIAL_CAP,
  NOTIFICATION_ORDER_COALESCE_SECONDS, NOTIFICATION_ORDER_PUSH_CAP,
  NOTIFICATION_SUPPORT_COALESCE_SECONDS, NOTIFICATION_CRITICAL_ORDER_TITLES,
  DEFAULT_NOTIFICATION_PREFERENCES, normalizeNotificationPreferences,
  validateNotificationPreferencesInput, notificationCategory,
  notificationQuietEndsAt, cairoDayStartUtc, notificationPushDecision,
  accountSectionsForRole, maskPhone,
  sanitizeMetadata, sanitizeRasterImageBytes,
  EXPORT_DATA_DICTIONARY, EXPORT_EXCLUDED_DETAILS, exportCompletenessMeta,
};
